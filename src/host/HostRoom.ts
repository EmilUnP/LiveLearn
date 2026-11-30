// The host's browser *is* the room server. It claims a PeerJS id derived from
// the room code, accepts a direct WebRTC data connection from each participant,
// checks the password, and pushes whatever is on stage to everyone.

import { Peer, type DataConnection } from 'peerjs';
import { hostPeerId, MAX_PARTICIPANTS, peerOptions } from '../lib/config';
import { idbDel, idbGet, idbSet } from '../lib/idb';
import { randomId } from '../lib/ids';
import type { PreparedImage } from '../lib/image';
import {
  Assembler,
  PROTOCOL_VERSION,
  sendMessage,
  type AnswerValue,
  type Ask,
  type BoardItem,
  type ClientMsg,
  type HostMsg,
  type ImageItem,
  type Item,
  type MissedSheet,
  type QuestionItem,
  type QuestionResults,
  type RejectReason,
  type Signal,
  type StageView,
  type Stroke,
} from '../lib/protocol';
import { BLANK_BOARD_H, BOARD_W, MAX_STROKES, upsertStroke } from '../lib/board';
import { forgetHostConfig, type RoomConfig } from '../lib/hostConfig';
import { Store } from '../lib/store';

export { loadHostConfig, saveHostConfig, type RoomConfig } from '../lib/hostConfig';

export interface Participant {
  clientId: string;
  name: string;
  online: boolean;
  joinedAt: number;
  /** While offline: the last time we heard from them, so sheets shown since can be caught up. */
  awaySince?: number;
}

/** One moment a sheet went live. */
export interface ShownEntry {
  itemId: string;
  at: number;
}

const MAX_SHOWN_LOG = 500;
/** Sheets shown this long before the last message heard still count as possibly missed. */
const MISSED_SLACK_MS = 2000;
const MAX_MISSED = 40;

export type HostStatus = 'starting' | 'online' | 'reconnecting' | 'error' | 'ended';

export interface HostState {
  loaded: boolean;
  status: HostStatus;
  error: string | null;
  config: RoomConfig;
  items: Item[];
  liveId: string | null;
  participants: Participant[];
  /** answers[itemId][clientId] */
  answers: Record<string, Record<string, AnswerValue>>;
  /** signals[itemId][clientId]: anonymous "lost" / "got it" marks */
  signals: Record<string, Record<string, Signal>>;
  /** Deleted sheet ids, re-sent on join so learners who were away drop them too. */
  removedIds: string[];
  /** Every time a sheet went live, oldest first, so people who drop out can catch up. */
  shownLog: ShownEntry[];
  /** Questions learners sent to the host, oldest first. */
  asks: Ask[];
  /** What is happening in the room, oldest first. Kept in memory only. */
  activity: ActivityEvent[];
}

export type ActivityKind = 'join' | 'back' | 'leave' | 'answer' | 'change' | 'lost' | 'ok' | 'ask' | 'shown';

export interface ActivityEvent {
  id: number;
  at: number;
  kind: ActivityKind;
  /** Who did it. Never set for "lost" / "got it" (learners are told those are anonymous); null for an anonymous question. */
  name?: string | null;
  itemId?: string;
  /** Short extra text: the answer given, or the start of a question. */
  detail?: string;
}

const MAX_ACTIVITY = 200;
const LETTERS = 'ABCDEFGHIJ';
const shorten = (s: string, n = 80) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

const MAX_REMOVED_IDS = 500;
const MAX_ASKS = 300;
const MAX_ASKS_PER_PERSON = 30;

interface Link {
  key: string;
  conn: DataConnection;
  clientId: string | null;
  sentImages: Set<string>;
  assembler: Assembler;
  lastStage: string | null;
  lastSeen: number;
}

interface Persisted {
  items: Item[];
  liveId: string | null;
  answers: HostState['answers'];
  signals?: HostState['signals'];
  removedIds?: string[];
  shownLog?: ShownEntry[];
  asks?: Ask[];
  participants: Participant[];
}

export interface RemovedSheet {
  item: Item;
  index: number;
  answers: Record<string, AnswerValue> | undefined;
  signals: Record<string, Signal> | undefined;
  wasLive: boolean;
}

const dataKey = (code: string) => `room:${code}`;

export function resultsFor(item: QuestionItem, answers: HostState['answers']): QuestionResults {
  const counts = item.options.map(() => 0);
  const texts: string[] = [];
  const byClient = answers[item.id] ?? {};
  let total = 0;
  for (const value of Object.values(byClient)) {
    if (item.qtype === 'choice' && typeof value === 'number' && value < counts.length) {
      counts[value] += 1;
      total += 1;
    } else if (item.qtype === 'open' && typeof value === 'string') {
      texts.push(value);
      total += 1;
    }
  }
  return { total, counts, texts: texts.slice(-150) };
}

/** How many people marked a sheet "I'm lost" or "Got it". */
export function signalCounts(signals: HostState['signals'], itemId: string): { lost: number; ok: number } {
  let lost = 0;
  let ok = 0;
  for (const v of Object.values(signals[itemId] ?? {})) {
    if (v === 'lost') lost += 1;
    else ok += 1;
  }
  return { lost, ok };
}

/** What one person sees for a given sheet. `clientId` null = host preview. */
export function buildStage(item: Item | null, answers: HostState['answers'], clientId: string | null): StageView {
  if (!item) return { kind: 'empty' };
  switch (item.kind) {
    case 'image':
      return {
        kind: 'image',
        itemId: item.id,
        imageId: item.imageId,
        caption: item.caption,
        width: item.width,
        height: item.height,
      };
    case 'text':
      return { kind: 'text', itemId: item.id, text: item.text };
    case 'board':
      return {
        kind: 'board',
        itemId: item.id,
        title: item.title,
        h: item.h,
        strokes: item.strokes,
        imageId: item.background?.imageId ?? null,
      };
    case 'question':
      return {
        kind: 'question',
        itemId: item.id,
        prompt: item.prompt,
        qtype: item.qtype,
        options: item.options,
        locked: item.locked,
        myAnswer: clientId ? (answers[item.id]?.[clientId] ?? null) : null,
        results: item.showResults ? resultsFor(item, answers) : null,
        correct: item.showResults ? item.correct : null,
        timer: item.closesAt && !item.locked ? { endsAt: item.closesAt, totalMs: item.timerMs ?? 0 } : null,
        spotlight: item.qtype === 'open' ? (item.spotlight ?? null) : null,
      };
  }
}

/** Short label for a sheet in lists. */
export function itemLabel(item: Item): string {
  switch (item.kind) {
    case 'image': {
      if (item.caption) return item.caption;
      if (item.source === 'screen') return 'Live screen';
      // Seconds included: snapshots taken in the same minute need to be told apart.
      const time = new Date(item.createdAt).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      return `${item.source === 'snap' ? 'Screen snapshot' : 'Picture'}, ${time}`;
    }
    case 'text':
      return item.text.trim().split('\n')[0] || '';
    case 'board':
      return item.title.trim() || (item.background ? 'Drawing on a picture' : 'Board');
    case 'question':
      return item.prompt.trim() || '';
  }
}

/** The picture a sheet carries, if any: a picture sheet, or a board drawn on a picture. */
export function itemPicture(item: Item | null | undefined): { imageId: string; dataUrl: string } | null {
  if (item?.kind === 'image') return { imageId: item.imageId, dataUrl: item.dataUrl };
  if (item?.kind === 'board' && item.background) return item.background;
  return null;
}

/** A question can go live once it has a prompt (and two filled options for choice). */
export function isShowable(item: Item): boolean {
  if (item.kind === 'text') return item.text.trim().length > 0;
  if (item.kind === 'question') {
    if (!item.prompt.trim()) return false;
    return item.qtype === 'open' || item.options.filter((o) => o.trim()).length >= 2;
  }
  return true;
}

const cleanName = (s: unknown) =>
  typeof s === 'string' ? s.replace(/[\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40) : '';

export class HostRoom extends Store<HostState> {
  private peer: Peer | null = null;
  private links = new Map<string, Link>();
  private destroyed = false;
  private retries = 0;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  private broadcastTimer: ReturnType<typeof setTimeout> | undefined;
  private heartbeat: ReturnType<typeof setInterval> | undefined;
  /** Question id -> timer that closes its answers. */
  private closeTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private inkListeners = new Set<(itemId: string, stroke: Stroke) => void>();
  private lastErrorHint = '';

  constructor(config: RoomConfig) {
    super({
      loaded: false,
      status: 'starting',
      error: null,
      config,
      items: [],
      liveId: null,
      participants: [],
      answers: {},
      signals: {},
      removedIds: [],
      shownLog: [],
      asks: [],
      activity: [],
    });
  }

  private activitySeq = 0;

  /** Adds a line to the live activity feed in the host's side panel. */
  private log(event: Omit<ActivityEvent, 'id' | 'at'>): void {
    const entry: ActivityEvent = { ...event, id: ++this.activitySeq, at: Date.now() };
    this.setState({ activity: [...this.state.activity, entry].slice(-MAX_ACTIVITY) });
  }

  private nameOf(clientId: string): string {
    return this.state.participants.find((p) => p.clientId === clientId)?.name ?? 'Someone';
  }

  /** Sends to everyone who has joined (not to connections still at the password step). */
  private sendToJoined(msg: HostMsg): void {
    for (const link of this.links.values()) if (link.clientId) this.send(link, msg);
  }

  // ---------------------------------------------------------------- lifecycle

  async start(): Promise<void> {
    try {
      const saved = await idbGet<Persisted>(dataKey(this.state.config.code));
      if (saved && !this.destroyed) {
        this.setState({
          items: saved.items ?? [],
          liveId: saved.liveId ?? null,
          answers: saved.answers ?? {},
          signals: saved.signals ?? {},
          removedIds: saved.removedIds ?? [],
          shownLog: saved.shownLog ?? [],
          asks: saved.asks ?? [],
          participants: (saved.participants ?? []).map((p) => ({ ...p, online: false })),
        });
      }
    } catch (err) {
      console.warn('[host] could not restore saved sheets', err);
    }
    if (this.destroyed) return;
    this.setState({ loaded: true });
    // Timers that were running when the page closed: close now, or keep counting.
    for (const item of this.state.items) if (item.kind === 'question' && item.closesAt) this.scheduleClose(item.id);
    this.openPeer();
    this.heartbeat = setInterval(() => this.reapSilentLinks(), 5000);
  }

  /** Tear down this tab's connection without ending the room (page unmount). */
  destroy(): void {
    this.destroyed = true;
    clearTimeout(this.retryTimer);
    clearTimeout(this.broadcastTimer);
    clearInterval(this.heartbeat);
    for (const t of this.closeTimers.values()) clearTimeout(t);
    this.closeTimers.clear();
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      void this.persistNow();
    }
    this.peer?.destroy();
    this.peer = null;
  }

  /** Close the room for everyone and forget it on this device. */
  async end(): Promise<void> {
    for (const link of this.links.values()) this.send(link, { t: 'ended' });
    clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    forgetHostConfig();
    await idbDel(dataKey(this.state.config.code)).catch(() => undefined);
    // Give the "ended" messages a moment to leave before the connections drop.
    await new Promise((r) => setTimeout(r, 400));
    this.destroy();
    this.setState({ status: 'ended' });
  }

  private openPeer(): void {
    if (this.destroyed) return;
    const peer = new Peer(hostPeerId(this.state.config.code), peerOptions());
    this.peer = peer;

    peer.on('open', () => {
      if (this.peer !== peer) return;
      this.retries = 0;
      this.setState({ status: 'online', error: null });
    });
    peer.on('connection', (conn) => this.accept(conn));
    peer.on('disconnected', () => this.recover(peer));
    peer.on('error', (err) => {
      if (this.peer !== peer) return;
      const type = (err as { type?: string }).type ?? 'unknown';
      if (type === 'peer-unavailable') return;
      console.warn('[host] peer error:', type, err);
      if (type === 'browser-incompatible') {
        this.setState({
          status: 'error',
          error: 'This browser cannot host a room. Open it in a recent Chrome, Edge or Firefox.',
        });
        return;
      }
      this.lastErrorHint =
        type === 'unavailable-id'
          ? 'This room is already open in another tab or window. Close it there, then reload this page.'
          : 'Cannot reach the connection server. Check your internet connection.';
      this.recover(peer);
    });
  }

  private recover(peer: Peer): void {
    if (this.destroyed || this.peer !== peer) return;
    clearTimeout(this.retryTimer);
    const delay = Math.min(10000, 1500 * 2 ** Math.min(this.retries, 3));
    this.retries += 1;
    this.setState({ status: 'reconnecting', error: this.retries > 4 ? this.lastErrorHint : null });
    this.retryTimer = setTimeout(() => {
      if (this.destroyed || this.peer !== peer) return;
      if (peer.destroyed) this.openPeer();
      else if (peer.disconnected) peer.reconnect();
    }, delay);
  }

  // -------------------------------------------------------------- connections

  private accept(conn: DataConnection): void {
    const link: Link = {
      key: conn.connectionId,
      conn,
      clientId: null,
      sentImages: new Set(),
      assembler: new Assembler(16),
      lastStage: null,
      lastSeen: Date.now(),
    };
    this.links.set(link.key, link);
    conn.on('data', (raw) => {
      link.lastSeen = Date.now();
      const msg = link.assembler.accept(raw);
      if (msg) this.handle(link, msg as ClientMsg);
    });
    conn.on('close', () => this.drop(link));
    conn.on('error', (err) => console.warn('[host] connection error', err));
  }

  private reapSilentLinks(): void {
    const now = Date.now();
    for (const link of this.links.values()) {
      const limit = link.clientId ? 20000 : 15000;
      if (now - link.lastSeen > limit) {
        link.conn.close();
        this.drop(link);
      }
    }
  }

  private drop(link: Link): void {
    if (!this.links.has(link.key)) return;
    this.links.delete(link.key);
    const { clientId } = link;
    if (!clientId) return;
    const stillHere = [...this.links.values()].some((l) => l.clientId === clientId);
    if (stillHere) return;
    // A phone that locked goes quiet well before we notice, so "away" starts at the
    // last message heard, not now.
    this.setState({
      participants: this.state.participants.map((p) =>
        p.clientId === clientId ? { ...p, online: false, awaySince: link.lastSeen } : p,
      ),
    });
    this.persistSoon();
    this.log({ kind: 'leave', name: this.nameOf(clientId) });
  }

  /** Sheets that went live since `since`, minus the live one and deleted ones, oldest first. */
  private shownSince(since: number, clientId: string): MissedSheet[] {
    const seen = new Set<string>();
    const sheets: MissedSheet[] = [];
    for (const entry of this.state.shownLog) {
      if (entry.at < since - MISSED_SLACK_MS || entry.itemId === this.state.liveId || seen.has(entry.itemId)) continue;
      const item = this.state.items.find((i) => i.id === entry.itemId);
      if (!item) continue;
      const stage = buildStage(item, this.state.answers, clientId);
      if (stage.kind === 'empty') continue;
      seen.add(entry.itemId);
      sheets.push({ stage, shownAt: entry.at });
    }
    return sheets.slice(-MAX_MISSED);
  }

  private send(link: Link, msg: HostMsg): void {
    if (!link.conn.open) return;
    try {
      sendMessage(link.conn, msg);
    } catch (err) {
      console.warn('[host] send failed', err);
    }
  }

  private reject(link: Link, reason: RejectReason): void {
    this.send(link, { t: 'reject', reason });
    setTimeout(() => link.conn.close(), 500);
  }

  private handle(link: Link, msg: ClientMsg): void {
    switch (msg?.t) {
      case 'join':
        this.onJoin(link, msg);
        break;
      case 'answer':
        this.onAnswer(link, msg);
        break;
      case 'need':
        this.onNeedImage(link, msg.imageId);
        break;
      case 'signal':
        this.onSignal(link, msg);
        break;
      case 'ask':
        this.onAsk(link, msg);
        break;
      case 'ping':
        this.send(link, { t: 'pong' });
        break;
    }
  }

  private onJoin(link: Link, msg: Extract<ClientMsg, { t: 'join' }>): void {
    if (msg.v !== PROTOCOL_VERSION) return this.reject(link, 'version');
    const clientId = typeof msg.clientId === 'string' && /^[a-z0-9]{6,40}$/.test(msg.clientId) ? msg.clientId : null;
    const name = cleanName(msg.name);
    if (!clientId || !name) return this.reject(link, 'name');
    if (msg.password !== this.state.config.password) return this.reject(link, 'password');

    const online = this.state.participants.filter((p) => p.online && p.clientId !== clientId).length;
    if (online >= MAX_PARTICIPANTS) return this.reject(link, 'full');

    const existing = this.state.participants.find((p) => p.clientId === clientId);
    // Coming back after a drop: catch them up from the last time we heard from them.
    let awaySince = existing && !existing.online ? existing.awaySince : undefined;

    // Same person joining again (new tab, reload, or a phone back before we noticed it
    // had gone): the newest connection wins.
    for (const other of this.links.values()) {
      if (other !== link && other.clientId === clientId) {
        awaySince = Math.min(awaySince ?? Infinity, other.lastSeen);
        this.send(other, { t: 'replaced' });
        other.clientId = null;
        setTimeout(() => other.conn.close(), 300);
      }
    }

    link.clientId = clientId;
    const participant: Participant = {
      clientId,
      name,
      online: true,
      joinedAt: existing?.joinedAt ?? Date.now(),
    };
    this.setState({
      participants: existing
        ? this.state.participants.map((p) => (p.clientId === clientId ? participant : p))
        : [...this.state.participants, participant],
    });
    this.persistSoon();
    // A second tab of someone already here is not news.
    if (!existing) this.log({ kind: 'join', name });
    else if (!existing.online) this.log({ kind: 'back', name });
    this.send(link, { t: 'welcome', roomName: this.state.config.name, name });
    if (this.state.removedIds.length) this.send(link, { t: 'removed', itemIds: this.state.removedIds });
    if (awaySince !== undefined) {
      const sheets = this.shownSince(awaySince, clientId);
      if (sheets.length) this.send(link, { t: 'missed', sheets });
    }
    this.pushStage(link);
  }

  private onAnswer(link: Link, msg: Extract<ClientMsg, { t: 'answer' }>): void {
    const clientId = link.clientId;
    if (!clientId) return;
    const item = this.state.items.find((i) => i.id === msg.itemId);
    if (!item || item.kind !== 'question' || item.locked || this.state.liveId !== item.id) return;
    // The timer ran out (its close may be a moment late while this tab is in the background).
    if (item.closesAt && Date.now() > item.closesAt + 1000) return;

    let value: AnswerValue;
    if (item.qtype === 'choice') {
      if (!Number.isInteger(msg.value) || (msg.value as number) < 0 || (msg.value as number) >= item.options.length) return;
      value = msg.value as number;
    } else {
      if (typeof msg.value !== 'string') return;
      value = msg.value.replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, 300);
      if (!value) return;
    }

    const previous = this.state.answers[item.id]?.[clientId];
    this.setState({
      answers: {
        ...this.state.answers,
        [item.id]: { ...this.state.answers[item.id], [clientId]: value },
      },
    });
    this.persistSoon();
    if (item.showResults) this.broadcastSoon();
    else this.pushStage(link);
    if (previous !== value) {
      this.log({
        kind: previous === undefined ? 'answer' : 'change',
        name: this.nameOf(clientId),
        itemId: item.id,
        detail: typeof value === 'number' ? LETTERS[value] : shorten(value),
      });
    }
  }

  /** A learner's question for the host. Resends after a reconnect carry the same id. */
  private onAsk(link: Link, msg: Extract<ClientMsg, { t: 'ask' }>): void {
    const clientId = link.clientId;
    if (!clientId || typeof msg.id !== 'string' || !/^[a-z0-9]{6,40}$/.test(msg.id) || typeof msg.text !== 'string') return;
    // Already have it (a resend): just confirm again.
    if (this.state.asks.some((a) => a.id === msg.id)) return this.send(link, { t: 'asked', id: msg.id });
    const text = msg.text.replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, 300);
    if (!text) return;
    if (this.state.asks.filter((a) => a.clientId === clientId).length >= MAX_ASKS_PER_PERSON) return;
    const name = this.state.participants.find((p) => p.clientId === clientId)?.name ?? 'Someone';
    const ask: Ask = { id: msg.id, clientId, name: msg.anonymous ? null : name, text, at: Date.now(), done: false };
    this.setState({ asks: [...this.state.asks, ask].slice(-MAX_ASKS) });
    this.persistSoon();
    this.send(link, { t: 'asked', id: msg.id });
    this.log({ kind: 'ask', name: ask.name, detail: shorten(text) });
  }

  private onSignal(link: Link, msg: Extract<ClientMsg, { t: 'signal' }>): void {
    const clientId = link.clientId;
    if (!clientId || typeof msg.itemId !== 'string') return;
    if (!this.state.items.some((i) => i.id === msg.itemId)) return;
    if (msg.value !== null && msg.value !== 'lost' && msg.value !== 'ok') return;
    const previous = this.state.signals[msg.itemId]?.[clientId];
    const forItem = { ...this.state.signals[msg.itemId] };
    if (msg.value) forItem[clientId] = msg.value;
    else delete forItem[clientId];
    this.setState({ signals: { ...this.state.signals, [msg.itemId]: forItem } });
    this.persistSoon();
    // Phones re-send their marks after reconnecting: only a real change is news. No name: it is anonymous.
    if (msg.value && msg.value !== previous) this.log({ kind: msg.value, itemId: msg.itemId });
  }

  private onNeedImage(link: Link, imageId: unknown): void {
    if (!link.clientId || typeof imageId !== 'string') return;
    const picture = this.state.items.map(itemPicture).find((p) => p?.imageId === imageId);
    if (!picture) return;
    this.send(link, { t: 'image', imageId: picture.imageId, dataUrl: picture.dataUrl });
    link.sentImages.add(picture.imageId);
  }

  // -------------------------------------------------------------------- stage

  private liveItem(): Item | null {
    return this.state.items.find((i) => i.id === this.state.liveId) ?? null;
  }

  private stageFor(clientId: string): StageView {
    return buildStage(this.liveItem(), this.state.answers, clientId);
  }

  private pushStage(link: Link): void {
    if (!link.clientId || !link.conn.open) return;
    const picture = itemPicture(this.liveItem());
    if (picture && !link.sentImages.has(picture.imageId)) {
      this.send(link, { t: 'image', imageId: picture.imageId, dataUrl: picture.dataUrl });
      link.sentImages.add(picture.imageId);
    }
    const stage = this.stageFor(link.clientId);
    const json = JSON.stringify(stage);
    if (json === link.lastStage) return;
    link.lastStage = json;
    this.send(link, { t: 'stage', stage, now: Date.now() });
  }

  private broadcast(): void {
    clearTimeout(this.broadcastTimer);
    this.broadcastTimer = undefined;
    for (const link of this.links.values()) this.pushStage(link);
  }

  private broadcastSoon(): void {
    if (this.broadcastTimer) return;
    this.broadcastTimer = setTimeout(() => this.broadcast(), 150);
  }

  // ------------------------------------------------------------ content API

  addItem(item: Item, show: boolean): void {
    this.setState({ items: [...this.state.items, item] });
    if (show) this.setLive(item.id);
    else this.persistSoon();
  }

  addImage(image: PreparedImage, source: ImageItem['source'], show: boolean): ImageItem {
    const item: ImageItem = {
      id: randomId(),
      kind: 'image',
      createdAt: Date.now(),
      imageId: randomId(),
      caption: '',
      source,
      ...image,
    };
    this.addItem(item, show);
    return item;
  }

  /** Live screen updates overwrite one sheet instead of piling up new ones. */
  updateScreenImage(image: PreparedImage, show: boolean): void {
    const existing = this.state.items.find((i): i is ImageItem => i.kind === 'image' && i.source === 'screen');
    if (!existing) {
      this.addImage(image, 'screen', show);
      return;
    }
    this.replaceItem({ ...existing, ...image, imageId: randomId() });
    if (show && this.state.liveId !== existing.id) this.setLive(existing.id);
  }

  replaceItem(next: Item): void {
    const prev = this.state.items.find((i) => i.id === next.id);
    if (!prev) return;
    let answers = this.state.answers;
    if (prev.kind === 'question' && next.kind === 'question' && answers[next.id]) {
      const typeChanged = prev.qtype !== next.qtype;
      const kept: Record<string, AnswerValue> = {};
      for (const [cid, v] of Object.entries(answers[next.id])) {
        if (!typeChanged && (typeof v === 'string' || v < next.options.length)) kept[cid] = v;
      }
      answers = { ...answers, [next.id]: kept };
    }
    this.setState({ items: this.state.items.map((i) => (i.id === next.id ? next : i)), answers });
    this.persistSoon();
    if (this.state.liveId === next.id) this.broadcastSoon();
  }

  duplicateItem(id: string): Item | null {
    const item = this.state.items.find((i) => i.id === id);
    if (!item) return null;
    const copy: Item = {
      ...item,
      id: randomId(),
      createdAt: Date.now(),
      ...(item.kind === 'image' ? { source: item.source === 'screen' ? 'snap' : item.source } : {}),
      ...(item.kind === 'question'
        ? { locked: false, showResults: false, closesAt: null, timerMs: null, spotlight: null }
        : {}),
    } as Item;
    const index = this.state.items.findIndex((i) => i.id === id);
    const items = [...this.state.items];
    items.splice(index + 1, 0, copy);
    this.setState({ items });
    this.persistSoon();
    return copy;
  }

  /** Deletes a sheet and returns everything needed to undo it. */
  removeItem(id: string): RemovedSheet | null {
    const index = this.state.items.findIndex((i) => i.id === id);
    if (index < 0) return null;
    const removed: RemovedSheet = {
      item: this.state.items[index],
      index,
      answers: this.state.answers[id],
      signals: this.state.signals[id],
      wasLive: this.state.liveId === id,
    };
    const answers = { ...this.state.answers };
    delete answers[id];
    const signals = { ...this.state.signals };
    delete signals[id];
    this.setState({
      items: this.state.items.filter((i) => i.id !== id),
      liveId: removed.wasLive ? null : this.state.liveId,
      answers,
      signals,
      removedIds: [...this.state.removedIds.filter((r) => r !== id), id].slice(-MAX_REMOVED_IDS),
    });
    this.persistSoon();
    if (removed.wasLive) this.broadcast();
    // Learners keep every sheet they saw, so tell them to drop this one too.
    this.sendToJoined({ t: 'removed', itemIds: [id] });
    return removed;
  }

  /** Puts a deleted sheet back where it was, with its answers and marks. */
  restoreItem(removed: RemovedSheet): void {
    const { item } = removed;
    if (this.state.items.some((i) => i.id === item.id)) return;
    const items = [...this.state.items];
    items.splice(Math.min(removed.index, items.length), 0, item);
    this.setState({
      items,
      answers: removed.answers ? { ...this.state.answers, [item.id]: removed.answers } : this.state.answers,
      signals: removed.signals ? { ...this.state.signals, [item.id]: removed.signals } : this.state.signals,
      removedIds: this.state.removedIds.filter((r) => r !== item.id),
    });
    this.sendToJoined({ t: 'restored', itemIds: [item.id] });
    // Only take the screen back if nothing else was shown in the meantime.
    if (removed.wasLive && this.state.liveId === null) this.setLive(item.id);
    else this.persistSoon();
  }

  moveItem(id: string, delta: -1 | 1): void {
    const items = [...this.state.items];
    const from = items.findIndex((i) => i.id === id);
    const to = from + delta;
    if (from < 0 || to < 0 || to >= items.length) return;
    [items[from], items[to]] = [items[to], items[from]];
    this.setState({ items });
    this.persistSoon();
  }

  setLive(id: string | null): void {
    const changed = !!id && id !== this.state.liveId;
    const shownLog = changed
      ? [...this.state.shownLog, { itemId: id, at: Date.now() }].slice(-MAX_SHOWN_LOG)
      : this.state.shownLog;
    this.setState({ liveId: id, shownLog });
    this.persistSoon();
    this.broadcast();
    if (changed) this.log({ kind: 'shown', itemId: id });
  }

  // -------------------------------------------------------------- whiteboard

  /** A new board: blank, or with a picture to draw on. Selected but not shown yet. */
  addBoard(from?: ImageItem): BoardItem {
    const item: BoardItem = {
      id: randomId(),
      kind: 'board',
      createdAt: Date.now(),
      title: from?.caption ?? '',
      h: from ? Math.max(200, Math.min(3000, Math.round((BOARD_W * from.height) / from.width))) : BLANK_BOARD_H,
      strokes: [],
      background: from
        ? { imageId: randomId(), dataUrl: from.dataUrl, width: from.width, height: from.height }
        : null,
    };
    this.addItem(item, false);
    return item;
  }

  /** A stroke still being drawn: goes straight to everyone watching, without saving. */
  inkStroke(itemId: string, stroke: Stroke): void {
    if (this.state.liveId === itemId) this.sendToJoined({ t: 'ink', itemId, stroke });
    for (const listener of this.inkListeners) listener(itemId, stroke);
  }

  /** Hears every stroke as it is drawn (the projector window uses this). */
  onInk(listener: (itemId: string, stroke: Stroke) => void): () => void {
    this.inkListeners.add(listener);
    return () => this.inkListeners.delete(listener);
  }

  /** A finished stroke: saved with the board and sent to everyone with the stage. */
  addStroke(itemId: string, stroke: Stroke): void {
    const item = this.state.items.find((i) => i.id === itemId);
    if (item?.kind !== 'board' || item.strokes.length >= MAX_STROKES) return;
    this.replaceItem({ ...item, strokes: upsertStroke(item.strokes, stroke) });
  }

  /** Replaces all strokes (undo, clear, and undoing a clear). */
  setStrokes(itemId: string, strokes: Stroke[]): void {
    const item = this.state.items.find((i) => i.id === itemId);
    if (item?.kind !== 'board') return;
    this.replaceItem({ ...item, strokes });
  }

  /** Starts a countdown on a question; answers close by themselves at zero. Null stops it. */
  setTimer(itemId: string, seconds: number | null): void {
    const item = this.state.items.find((i) => i.id === itemId);
    if (item?.kind !== 'question') return;
    if (seconds === null) {
      this.replaceItem({ ...item, closesAt: null, timerMs: null });
    } else {
      const ms = Math.round(seconds * 1000);
      this.replaceItem({ ...item, locked: false, closesAt: Date.now() + ms, timerMs: ms });
    }
    this.scheduleClose(itemId);
  }

  private scheduleClose(itemId: string): void {
    clearTimeout(this.closeTimers.get(itemId));
    this.closeTimers.delete(itemId);
    const item = this.state.items.find((i) => i.id === itemId);
    if (item?.kind !== 'question' || !item.closesAt || item.locked) return;
    const closesAt = item.closesAt;
    const timer = setTimeout(
      () => {
        this.closeTimers.delete(itemId);
        const now = this.state.items.find((i) => i.id === itemId);
        if (now?.kind === 'question' && now.closesAt === closesAt) {
          this.replaceItem({ ...now, locked: true, closesAt: null, timerMs: null });
        }
      },
      Math.max(0, closesAt - Date.now()),
    );
    this.closeTimers.set(itemId, timer);
  }

  /** Shows one open answer to everyone (without the name), or clears it. */
  setSpotlight(itemId: string, text: string | null): void {
    const item = this.state.items.find((i) => i.id === itemId);
    if (item?.kind !== 'question') return;
    this.replaceItem({ ...item, spotlight: text });
  }

  /** Marks a learner's question as dealt with, or brings it back. */
  setAskDone(id: string, done: boolean): void {
    this.setState({ asks: this.state.asks.map((a) => (a.id === id ? { ...a, done } : a)) });
    this.persistSoon();
  }

  /** Puts a learner's question on everyone's screen as a text sheet. Returns the new sheet. */
  showAsk(id: string): Item | null {
    const ask = this.state.asks.find((a) => a.id === id);
    if (!ask) return null;
    const item: Item = {
      id: randomId(),
      kind: 'text',
      createdAt: Date.now(),
      text: `${ask.name ? `${ask.name} asks:` : 'A question from the room:'}\n${ask.text}`,
    };
    this.setAskDone(id, true);
    this.addItem(item, true);
    return item;
  }

  clearAnswers(id: string): void {
    const answers = { ...this.state.answers };
    delete answers[id];
    this.setState({ answers });
    this.persistSoon();
    if (this.state.liveId === id) this.broadcast();
  }

  forgetOffline(): void {
    this.setState({ participants: this.state.participants.filter((p) => p.online) });
    this.persistSoon();
  }

  // -------------------------------------------------------------- persistence

  private persistSoon(): void {
    if (this.destroyed) return;
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => void this.persistNow(), 600);
  }

  private async persistNow(): Promise<void> {
    this.saveTimer = undefined;
    const { items, liveId, answers, signals, removedIds, shownLog, asks, participants, config } = this.state;
    const data: Persisted = { items, liveId, answers, signals, removedIds, shownLog, asks, participants };
    try {
      await idbSet(dataKey(config.code), data);
    } catch (err) {
      console.warn('[host] could not save sheets', err);
    }
  }
}
