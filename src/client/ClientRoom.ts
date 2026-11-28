// A participant's connection to the host. Reconnects on its own when the host
// reloads the page or someone's Wi-Fi drops for a moment.

import { Peer, type DataConnection } from 'peerjs';
import { hostPeerId, peerOptions } from '../lib/config';
import { randomId } from '../lib/ids';
import {
  Assembler,
  PROTOCOL_VERSION,
  sendMessage,
  type AnswerValue,
  type ClientMsg,
  type HostMsg,
  type RejectReason,
  type StageView,
} from '../lib/protocol';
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

export interface ClientState {
  status: ClientStatus;
  reason: RejectReason | null;
  roomName: string;
  name: string;
  stage: StageView;
  imageUrl: string | null;
  /** Bumps each time new content lands, so the UI can mark the moment. */
  stageVersion: number;
}

export interface SavedJoin {
  name: string;
  password: string;
}

const CLIENT_ID_KEY = 'livelearn.clientId';
const NAME_KEY = 'livelearn.name';
const joinKey = (code: string) => `livelearn.join.${code}`;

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

const IMAGE_CACHE_SIZE = 30;
const terminal: ClientStatus[] = ['rejected', 'replaced', 'ended', 'error'];

export class ClientRoom extends Store<ClientState> {
  private peer: Peer | null = null;
  private conn: DataConnection | null = null;
  private stopped = false;
  private redialTimer: ReturnType<typeof setTimeout> | undefined;
  private openTimer: ReturnType<typeof setTimeout> | undefined;
  private pingTimer: ReturnType<typeof setInterval> | undefined;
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
    });
  }

  start(): void {
    this.openPeer();
  }

  /** Stop without forgetting the saved name/password (page closed). */
  stop(): void {
    this.stopped = true;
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

  answer(itemId: string, value: AnswerValue): boolean {
    if (!this.conn?.open || this.state.status !== 'joined') return false;
    this.send({ t: 'answer', itemId, value });
    return true;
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
        break;
      case 'reject':
        this.setState({ status: 'rejected', reason: msg.reason });
        if (msg.reason === 'password') forgetJoin(this.code);
        this.stop();
        break;
      case 'image':
        this.cacheImage(msg.imageId, msg.dataUrl);
        if (this.state.stage.kind === 'image' && this.state.stage.imageId === msg.imageId) {
          this.setState({ imageUrl: msg.dataUrl });
        }
        break;
      case 'stage':
        this.applyStage(msg.stage);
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
    }
  }

  private applyStage(stage: StageView): void {
    const prev = this.state.stage;
    const isNew = !('itemId' in prev) || !('itemId' in stage) || prev.itemId !== stage.itemId ||
      (prev.kind === 'image' && stage.kind === 'image' && prev.imageId !== stage.imageId);
    let imageUrl: string | null = null;
    if (stage.kind === 'image') {
      imageUrl = this.images.get(stage.imageId) ?? null;
      if (!imageUrl && !this.requested.has(stage.imageId)) {
        this.requested.add(stage.imageId);
        this.send({ t: 'need', imageId: stage.imageId });
      }
    }
    this.setState({
      stage,
      imageUrl,
      stageVersion: isNew ? this.state.stageVersion + 1 : this.state.stageVersion,
    });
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
}
