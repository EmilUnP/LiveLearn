// A participant's connection to the host. Reconnects on its own when the host
// reloads the page or someone's Wi-Fi drops for a moment. Also keeps the
// learner's notes: every sheet they have seen, saved on their own device.

import { Peer, type DataConnection } from 'peerjs';
import { hostPeerId, peerOptions } from '../lib/config';
import { idbDel, idbGet, idbSet } from '../lib/idb';
import { randomId } from '../lib/ids';
import {
  Assembler,
  PROTOCOL_VERSION,
  sendMessage,
  type AnswerValue,
  type ClientMsg,
  type HostMsg,
  type MissedSheet,
  type RejectReason,
  type Signal,
  type StageView,
  stageImageId,
} from '../lib/protocol';
import { cleanStroke, upsertStroke } from '../lib/board';
import { readJson, removeKey, writeJson } from '../lib/storage';
import { Store } from '../lib/store';

export type ClientStatus =
  | 'connecting'
  | 'waiting-host'
  | 'joined'
  | 'reconnecting'
  | 'rejected'
  | 'replaced'
  | 'ended'
  | 'error';

/** One sheet this learner has seen, kept on their device. */
export interface NoteEntry {
  itemId: string;
  firstShownAt: number;
  stage: Exclude<StageView, { kind: 'empty' }>;
  imageUrl: string | null;
  signal: Signal | null;
}

interface SavedNotes {
  roomName: string;
  learnerName: string;
  savedAt: number;
  notes: NoteEntry[];
}

export interface ClientState {
  status: ClientStatus;
  reason: RejectReason | null;
  roomName: string;
  name: string;
  stage: StageView;
  imageUrl: string | null;
  /** Bumps each time new content lands, so the UI can mark the moment. */
  stageVersion: number;
  /** Every sheet seen in this room, oldest first. */
  notes: NoteEntry[];
  /** How many sheets the host has deleted from these notes this session. */
  removedCount: number;
  /** The last batch of sheets that arrived after a reconnect because they were missed. */
  catchUp: { ids: string[]; at: number } | null;
  /** Answers given offline that could not be sent, because the question closed meanwhile. */
  droppedAnswers: number;
}

/** How long a deleted sheet is kept hidden (so the host's Undo can bring it back) before it is wiped. */
const PURGE_AFTER_MS = 10000;

export interface SavedJoin {
  name: string;
  password: string;
}

const CLIENT_ID_KEY = 'livelearn.clientId';
const NAME_KEY = 'livelearn.name';
const joinKey = (code: string) => `livelearn.join.${code}`;
const notesKey = (code: string) => `notes:${code}`;
const NOTES_INDEX_KEY = 'livelearn.notesIndex';
const NOTES_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export function clientId(): string {
  let id = readJson<string>(CLIENT_ID_KEY);
  if (!id || !/^[a-z0-9]{6,40}$/.test(id)) {
    id = randomId(16);
    writeJson(CLIENT_ID_KEY, id);
  }
  return id;
}

export const loadSavedJoin = (code: string) => readJson<SavedJoin>(joinKey(code));
export const lastUsedName = () => readJson<string>(NAME_KEY) ?? '';
export const forgetJoin = (code: string) => removeKey(joinKey(code));

/** Notes are deleted from the device 30 days after they were last updated. */
function pruneOldNotes(): void {
  const index = readJson<Record<string, number>>(NOTES_INDEX_KEY) ?? {};
  const now = Date.now();
  let changed = false;
  for (const [code, savedAt] of Object.entries(index)) {
    if (now - savedAt > NOTES_TTL_MS) {
      void idbDel(notesKey(code)).catch(() => undefined);
      delete index[code];
      changed = true;
    }
  }
  if (changed) writeJson(NOTES_INDEX_KEY, index);
}

function touchNotesIndex(code: string, remove = false): void {
  const index = readJson<Record<string, number>>(NOTES_INDEX_KEY) ?? {};
  if (remove) delete index[code];
  else index[code] = Date.now();
  writeJson(NOTES_INDEX_KEY, index);
}

/**
 * A countdown's end comes in the host's clock. Phones' clocks can be minutes off,
 * so move it onto this device's clock using the host time sent with the stage.
 */
function toLocalClock(stage: StageView, hostNow: unknown): StageView {
  if (stage?.kind !== 'question' || !stage.timer || typeof hostNow !== 'number') return stage;
  const skew = hostNow - Date.now();
  return { ...stage, timer: { ...stage.timer, endsAt: stage.timer.endsAt - skew } };
}

const IMAGE_CACHE_SIZE = 30;
/** At most this many missed sheets are taken in one catch-up. */
const MAX_MISSED = 40;
const terminal: ClientStatus[] = ['rejected', 'replaced', 'ended', 'error'];

export class ClientRoom extends Store<ClientState> {
  private peer: Peer | null = null;
  private conn: DataConnection | null = null;
  private stopped = false;
  private redialTimer: ReturnType<typeof setTimeout> | undefined;
  private openTimer: ReturnType<typeof setTimeout> | undefined;
  private pingTimer: ReturnType<typeof setInterval> | undefined;
  private notesTimer: ReturnType<typeof setTimeout> | undefined;
  private purgeTimer: ReturnType<typeof setTimeout> | undefined;
  /** Sheets the host deleted, hidden but kept briefly in case the host presses Undo. */
  private pendingRemoval = new Map<string, NoteEntry>();
  /** Every sheet id the host has deleted, so saved notes never bring one back. */
  private tombstones = new Set<string>();
  /** Questions for the host that it has not confirmed yet. */
  private pendingAsks = new Map<string, Extract<ClientMsg, { t: 'ask' }>>();
  /** The latest answer the host has not confirmed yet. */
  private unconfirmed: { itemId: string; value: AnswerValue } | null = null;
  /** Set on rejoin: the first stage after it decides what happens to an unconfirmed answer. */
  private settleAnswerOnStage = false;
  private lastHeard = 0;
  private attempts = 0;
  private everJoined = false;
  private images = new Map<string, string>();
  private requested = new Set<string>();
  private readonly id = clientId();

  constructor(
    private readonly code: string,
    private readonly join: SavedJoin,
  ) {
    super({
      status: 'connecting',
      reason: null,
      roomName: '',
      name: join.name,
      stage: { kind: 'empty' },
      imageUrl: null,
      stageVersion: 0,
      notes: [],
      removedCount: 0,
      catchUp: null,
      droppedAnswers: 0,
    });
  }

  start(): void {
    pruneOldNotes();
    void this.loadNotes();
    this.openPeer();
    document.addEventListener('visibilitychange', this.onWake);
    window.addEventListener('online', this.onWake);
    window.addEventListener('pageshow', this.onWake);
  }

  /**
   * A phone that was locked or switched to another app usually comes back with a dead
   * connection that still looks open. Check it straight away instead of waiting for the
   * ping timeout, and redial at once if it is gone.
   */
  private onWake = (): void => {
    if (this.stopped || document.visibilityState !== 'visible' || terminal.includes(this.state.status)) return;
    if (!this.conn) {
      this.redialNow();
      return;
    }
    if (!this.conn.open) return; // still dialling
    if (this.peer?.disconnected && !this.peer.destroyed) this.peer.reconnect();
    const conn = this.conn;
    const askedAt = Date.now();
    this.send({ t: 'ping' });
    setTimeout(() => {
      if (!this.stopped && this.conn === conn && this.lastHeard < askedAt) conn.close();
    }, 4000);
  };

  private redialNow(): void {
    clearTimeout(this.redialTimer);
    this.redialTimer = undefined;
    this.attempts = 0;
    this.dial();
  }

  /** Stop without forgetting the saved name/password (page closed). */
  stop(): void {
    if (this.notesTimer) {
      clearTimeout(this.notesTimer);
      void this.saveNotes();
    }
    this.stopped = true;
    document.removeEventListener('visibilitychange', this.onWake);
    window.removeEventListener('online', this.onWake);
    window.removeEventListener('pageshow', this.onWake);
    this.purgeRemoved();
    clearTimeout(this.redialTimer);
    clearTimeout(this.openTimer);
    clearInterval(this.pingTimer);
    this.conn?.close();
    this.peer?.destroy();
    this.peer = null;
  }

  leave(): void {
    forgetJoin(this.code);
    this.stop();
  }

  /**
   * Sends an answer, or holds it while reconnecting. Either way it is kept until the host
   * echoes it back, because a phone that just woke up can send into a dead connection.
   */
  answer(itemId: string, value: AnswerValue): boolean {
    const connected = !!this.conn?.open && this.state.status === 'joined';
    if (!connected && this.state.status !== 'reconnecting') return false;
    this.unconfirmed = { itemId, value };
    if (connected) this.send({ t: 'answer', itemId, value });
    return true;
  }

  /**
   * Sends a question to the host. While offline it waits and goes out after reconnecting;
   * it is kept until the host confirms it. Returns whether it went out right away.
   */
  ask(text: string, anonymous: boolean): boolean {
    const msg: Extract<ClientMsg, { t: 'ask' }> = { t: 'ask', id: randomId(16), text: text.trim().slice(0, 300), anonymous };
    this.pendingAsks.set(msg.id, msg);
    const connected = !!this.conn?.open && this.state.status === 'joined';
    if (connected) this.send(msg);
    return connected;
  }

  /** Mark a sheet "I'm lost" / "Got it" (or clear it). Kept locally even when offline. */
  signal(itemId: string, value: Signal | null): void {
    this.setState({
      notes: this.state.notes.map((n) => (n.itemId === itemId ? { ...n, signal: value } : n)),
    });
    this.saveNotesSoon();
    if (this.conn?.open && this.state.status === 'joined') this.send({ t: 'signal', itemId, value });
  }

  async deleteNotes(): Promise<void> {
    clearTimeout(this.notesTimer);
    this.notesTimer = undefined;
    this.setState({ notes: [] });
    touchNotesIndex(this.code, true);
    await idbDel(notesKey(this.code)).catch(() => undefined);
  }

  // ------------------------------------------------------------- connection

  private openPeer(): void {
    if (this.stopped) return;
    const peer = new Peer(peerOptions());
    this.peer = peer;

    peer.on('open', () => {
      if (this.peer !== peer) return;
      if (!this.conn?.open) this.dial();
    });
    peer.on('disconnected', () => {
      // Signalling dropped. An open data connection keeps working without it.
      if (this.stopped || this.peer !== peer) return;
      setTimeout(() => {
        if (!this.stopped && this.peer === peer && peer.disconnected && !peer.destroyed) peer.reconnect();
      }, 1500);
    });
    peer.on('error', (err) => {
      if (this.peer !== peer) return;
      const type = (err as { type?: string }).type ?? 'unknown';
      if (type === 'peer-unavailable') {
        // The host is not online right now (not started yet, or reloading).
        clearTimeout(this.openTimer);
        if (!this.everJoined) this.setStatus('waiting-host');
        this.scheduleRedial();
        return;
      }
      if (type === 'browser-incompatible') {
        this.setState({ status: 'error' });
        return;
      }
      console.warn('[client] peer error:', type, err);
      if (peer.destroyed) {
        this.peer = null;
        this.scheduleRedial();
      }
    });
  }

  private dial(): void {
    if (this.stopped) return;
    const peer = this.peer;
    if (!peer || peer.destroyed) {
      this.openPeer();
      return;
    }
    if (peer.disconnected) {
      peer.reconnect();
      return; // 'open' fires again and dials.
    }

    this.conn?.close();
    const conn = peer.connect(hostPeerId(this.code), { reliable: true, serialization: 'json' });
    this.conn = conn;
    const assembler = new Assembler(4000);

    clearTimeout(this.openTimer);
    this.openTimer = setTimeout(() => {
      if (this.conn === conn && !conn.open) {
        conn.close();
        this.scheduleRedial();
      }
    }, 12000);

    conn.on('open', () => {
      if (this.conn !== conn) return;
      clearTimeout(this.openTimer);
      this.attempts = 0;
      this.lastHeard = Date.now();
      this.send({ t: 'join', v: PROTOCOL_VERSION, clientId: this.id, name: this.join.name, password: this.join.password });
      clearInterval(this.pingTimer);
      this.pingTimer = setInterval(() => {
        if (this.conn !== conn) return;
        if (Date.now() - this.lastHeard > 16000) {
          conn.close(); // host went silent: treat as dropped and redial
          return;
        }
        this.send({ t: 'ping' });
      }, 5000);
    });
    conn.on('data', (raw) => {
      if (this.conn !== conn) return;
      this.lastHeard = Date.now();
      const msg = assembler.accept(raw);
      if (msg) this.handle(msg as HostMsg);
    });
    conn.on('close', () => {
      if (this.conn !== conn) return;
      this.conn = null;
      clearInterval(this.pingTimer);
      if (this.stopped || terminal.includes(this.state.status)) return;
      this.setStatus(this.everJoined ? 'reconnecting' : 'connecting');
      this.scheduleRedial();
    });
    conn.on('error', (err) => console.warn('[client] connection error', err));
  }

  private scheduleRedial(): void {
    if (this.stopped || this.redialTimer || terminal.includes(this.state.status)) return;
    this.attempts += 1;
    const delay = this.attempts <= 3 ? 1500 : this.attempts <= 10 ? 3000 : 6000;
    this.redialTimer = setTimeout(() => {
      this.redialTimer = undefined;
      this.dial();
    }, delay);
  }

  private send(msg: ClientMsg): void {
    if (!this.conn?.open) return;
    try {
      sendMessage(this.conn, msg);
    } catch (err) {
      console.warn('[client] send failed', err);
    }
  }

  private setStatus(status: ClientStatus): void {
    if (this.state.status !== status) this.setState({ status });
  }

  // --------------------------------------------------------------- messages

  private handle(msg: HostMsg): void {
    switch (msg?.t) {
      case 'welcome':
        this.everJoined = true;
        writeJson(joinKey(this.code), this.join);
        writeJson(NAME_KEY, this.join.name);
        this.setState({ status: 'joined', roomName: msg.roomName, name: msg.name, reason: null });
        // Re-send marks made while offline so the host's counts stay right.
        for (const n of this.state.notes) {
          if (n.signal) this.send({ t: 'signal', itemId: n.itemId, value: n.signal });
        }
        // Picture requests sent on the old connection may never have been answered.
        this.requested.clear();
        // Questions for the host that have not been confirmed yet.
        for (const ask of this.pendingAsks.values()) this.send(ask);
        this.settleAnswerOnStage = !!this.unconfirmed;
        break;
      case 'reject':
        this.setState({ status: 'rejected', reason: msg.reason });
        if (msg.reason === 'password') forgetJoin(this.code);
        this.stop();
        break;
      case 'image': {
        this.cacheImage(msg.imageId, msg.dataUrl);
        const patch: Partial<ClientState> = {};
        if (stageImageId(this.state.stage) === msg.imageId) {
          patch.imageUrl = msg.dataUrl;
        }
        if (this.state.notes.some((n) => stageImageId(n.stage) === msg.imageId)) {
          patch.notes = this.state.notes.map((n) =>
            stageImageId(n.stage) === msg.imageId ? { ...n, imageUrl: msg.dataUrl } : n,
          );
          this.saveNotesSoon();
        }
        this.setState(patch);
        break;
      }
      case 'stage':
        this.applyStage(toLocalClock(msg.stage, msg.now));
        break;
      case 'ink': {
        // A stroke growing on the live board: draw it now; the saved version comes with the stage.
        const stage = this.state.stage;
        const stroke = cleanStroke(msg.stroke);
        if (stroke && stage.kind === 'board' && stage.itemId === msg.itemId) {
          this.setState({ stage: { ...stage, strokes: upsertStroke(stage.strokes, stroke) } });
        }
        break;
      }
      case 'asked':
        this.pendingAsks.delete(msg.id);
        break;
      case 'replaced':
        this.setState({ status: 'replaced' });
        this.stop();
        break;
      case 'ended':
        forgetJoin(this.code);
        this.setState({ status: 'ended', stage: { kind: 'empty' }, imageUrl: null });
        this.stop();
        break;
      case 'pong':
        break;
      case 'removed':
        if (Array.isArray(msg.itemIds)) this.removeNotes(msg.itemIds);
        break;
      case 'restored':
        if (Array.isArray(msg.itemIds)) this.restoreNotes(msg.itemIds);
        break;
      case 'missed':
        if (Array.isArray(msg.sheets)) this.addMissed(msg.sheets);
        break;
    }
  }

  /** Sheets shown while this phone was away: add the ones not in the notes yet, in order. */
  private addMissed(sheets: unknown[]): void {
    const have = new Set(this.state.notes.map((n) => n.itemId));
    const added: NoteEntry[] = [];
    for (const raw of sheets.slice(0, MAX_MISSED)) {
      const { stage, shownAt } = (raw ?? {}) as Partial<MissedSheet>;
      if (!stage || typeof stage !== 'object' || !('itemId' in stage) || typeof stage.itemId !== 'string') continue;
      if (have.has(stage.itemId) || this.tombstones.has(stage.itemId)) continue;
      have.add(stage.itemId);
      let imageUrl: string | null = null;
      const imageId = stageImageId(stage);
      if (imageId) {
        imageUrl = this.images.get(imageId) ?? null;
        if (!imageUrl) this.requestImage(imageId);
      }
      const at = typeof shownAt === 'number' && Number.isFinite(shownAt) ? shownAt : Date.now();
      added.push({ itemId: stage.itemId, firstShownAt: at, stage, imageUrl, signal: null });
    }
    if (!added.length) return;
    this.setState({
      notes: [...this.state.notes, ...added],
      catchUp: { ids: added.map((n) => n.itemId), at: Date.now() },
    });
    this.saveNotesSoon();
  }

  private requestImage(imageId: string): void {
    if (this.requested.has(imageId)) return;
    this.requested.add(imageId);
    this.send({ t: 'need', imageId });
  }

  /**
   * Keeps an answer until the host shows it back. Right after a rejoin, the first stage
   * says whether it got through, still needs sending, or can no longer be sent.
   */
  private settleAnswer(stage: StageView): void {
    const pending = this.unconfirmed;
    if (!pending) return;
    const sameQuestion = stage.kind === 'question' && stage.itemId === pending.itemId;
    if (sameQuestion && stage.myAnswer === pending.value) {
      this.unconfirmed = null; // the host has it
      this.settleAnswerOnStage = false;
      return;
    }
    if (!this.settleAnswerOnStage) {
      // Connected all along: a different sheet means this answer was dealt with.
      if (!sameQuestion) this.unconfirmed = null;
      return;
    }
    this.settleAnswerOnStage = false;
    if (sameQuestion && !stage.locked) {
      this.send({ t: 'answer', itemId: pending.itemId, value: pending.value });
      return;
    }
    this.unconfirmed = null;
    this.setState({ droppedAnswers: this.state.droppedAnswers + 1 });
  }

  /** The host deleted sheets: hide them now, wipe them for good shortly after. */
  private removeNotes(itemIds: unknown[]): void {
    const ids = new Set(itemIds.filter((id): id is string => typeof id === 'string'));
    ids.forEach((id) => this.tombstones.add(id));
    const gone = this.state.notes.filter((n) => ids.has(n.itemId));
    if (!gone.length) return;
    for (const n of gone) this.pendingRemoval.set(n.itemId, n);
    this.setState({
      notes: this.state.notes.filter((n) => !ids.has(n.itemId)),
      removedCount: this.state.removedCount + gone.length,
    });
    this.saveNotesSoon();
    clearTimeout(this.purgeTimer);
    this.purgeTimer = setTimeout(() => this.purgeRemoved(), PURGE_AFTER_MS);
  }

  /** The host pressed Undo: put the sheets back in their place. */
  private restoreNotes(itemIds: unknown[]): void {
    let notes = this.state.notes;
    let restored = 0;
    for (const id of itemIds) {
      if (typeof id !== 'string') continue;
      this.tombstones.delete(id);
      const entry = this.pendingRemoval.get(id);
      if (!entry) continue;
      this.pendingRemoval.delete(id);
      if (notes.some((n) => n.itemId === id)) continue;
      const at = notes.findIndex((n) => n.firstShownAt > entry.firstShownAt);
      notes = at < 0 ? [...notes, entry] : [...notes.slice(0, at), entry, ...notes.slice(at)];
      restored += 1;
    }
    if (restored) {
      this.setState({ notes, removedCount: Math.max(0, this.state.removedCount - restored) });
      this.saveNotesSoon();
    }
  }

  /** Forget deleted sheets completely, including their pictures in memory. */
  private purgeRemoved(): void {
    clearTimeout(this.purgeTimer);
    this.purgeTimer = undefined;
    for (const entry of this.pendingRemoval.values()) {
      const imageId = stageImageId(entry.stage);
      if (imageId) this.images.delete(imageId);
    }
    this.pendingRemoval.clear();
  }

  private applyStage(stage: StageView): void {
    // A deleted sheet showing up again means the host brought it back.
    if (stage.kind !== 'empty' && this.tombstones.has(stage.itemId)) this.restoreNotes([stage.itemId]);
    const prev = this.state.stage;
    const isNew =
      !('itemId' in prev) ||
      !('itemId' in stage) ||
      prev.itemId !== stage.itemId ||
      (prev.kind === 'image' && stage.kind === 'image' && prev.imageId !== stage.imageId);
    let imageUrl: string | null = null;
    const imageId = stageImageId(stage);
    if (imageId) {
      imageUrl = this.images.get(imageId) ?? null;
      if (!imageUrl) this.requestImage(imageId);
    }
    this.settleAnswer(stage);
    this.setState({
      stage,
      imageUrl,
      stageVersion: isNew ? this.state.stageVersion + 1 : this.state.stageVersion,
      notes: stage.kind === 'empty' ? this.state.notes : this.upsertNote(stage, imageUrl),
    });
    if (stage.kind !== 'empty') this.saveNotesSoon();
  }

  private upsertNote(stage: NoteEntry['stage'], imageUrl: string | null): NoteEntry[] {
    const notes = this.state.notes;
    const i = notes.findIndex((n) => n.itemId === stage.itemId);
    if (i < 0) {
      return [...notes, { itemId: stage.itemId, firstShownAt: Date.now(), stage, imageUrl, signal: null }];
    }
    const prev = notes[i];
    // Keep the old picture until the new one arrives, unless the picture changed.
    const samePicture = stageImageId(prev.stage) !== null && stageImageId(prev.stage) === stageImageId(stage);
    const next = [...notes];
    next[i] = { ...prev, stage, imageUrl: imageUrl ?? (samePicture ? prev.imageUrl : null) };
    return next;
  }

  private cacheImage(imageId: string, dataUrl: string): void {
    this.images.delete(imageId);
    this.images.set(imageId, dataUrl);
    this.requested.delete(imageId);
    while (this.images.size > IMAGE_CACHE_SIZE) {
      const oldest = this.images.keys().next().value as string;
      this.images.delete(oldest);
    }
  }

  // ------------------------------------------------------------------ notes

  private async loadNotes(): Promise<void> {
    try {
      const saved = await idbGet<SavedNotes>(notesKey(this.code));
      if (!saved?.notes?.length) return;
      // A deletion may have arrived before the saved notes finished loading.
      saved.notes = saved.notes.filter((n) => !this.tombstones.has(n.itemId));
      // Anything already received this session wins over the saved copy.
      const fresh = new Map(this.state.notes.map((n) => [n.itemId, n]));
      const merged = saved.notes.map((old) => {
        const now = fresh.get(old.itemId);
        fresh.delete(old.itemId);
        if (!now) return old;
        return {
          ...now,
          firstShownAt: old.firstShownAt,
          signal: now.signal ?? old.signal,
          imageUrl: now.imageUrl ?? old.imageUrl,
        };
      });
      for (const n of saved.notes) {
        const imageId = stageImageId(n.stage);
        if (imageId && n.imageUrl && !this.images.has(imageId)) this.images.set(imageId, n.imageUrl);
      }
      this.setState({
        notes: [...merged, ...fresh.values()],
        roomName: this.state.roomName || saved.roomName,
      });
    } catch (err) {
      console.warn('[client] could not load notes', err);
    }
  }

  private saveNotesSoon(): void {
    clearTimeout(this.notesTimer);
    this.notesTimer = setTimeout(() => void this.saveNotes(), 800);
  }

  private async saveNotes(): Promise<void> {
    this.notesTimer = undefined;
    if (!this.state.notes.length) return;
    const data: SavedNotes = {
      roomName: this.state.roomName,
      learnerName: this.state.name,
      savedAt: Date.now(),
      notes: this.state.notes,
    };
    try {
      await idbSet(notesKey(this.code), data);
      touchNotesIndex(this.code);
    } catch (err) {
      console.warn('[client] could not save notes', err);
    }
  }
}
