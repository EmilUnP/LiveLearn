// Shared types for everything that travels between the host and participants.
// The transport (PeerJS today, maybe a WebSocket server on Render later) only
// ever sees these messages, so swapping it out does not touch the UI.

import { randomId } from './ids';

export const PROTOCOL_VERSION = 1;

export type QuestionType = 'choice' | 'open';
export type AnswerValue = number | string;
/** A learner's own "I'm lost" / "Got it" mark on a sheet. Anonymous to the host. */
export type Signal = 'lost' | 'ok';

export interface ImageItem {
  id: string;
  kind: 'image';
  createdAt: number;
  /** Changes every time the picture changes, so participants know to fetch it. */
  imageId: string;
  dataUrl: string;
  width: number;
  height: number;
  caption: string;
  /** 'screen' is the single sheet that live screen updates keep overwriting. */
  source: 'file' | 'snap' | 'screen';
}

export interface TextItem {
  id: string;
  kind: 'text';
  createdAt: number;
  text: string;
}

export interface QuestionItem {
  id: string;
  kind: 'question';
  createdAt: number;
  prompt: string;
  qtype: QuestionType;
  options: string[];
  /** Index of the correct option, if the host marked one. */
  correct: number | null;
  showResults: boolean;
  locked: boolean;
  /** Answers close by themselves at this time (host clock). */
  closesAt?: number | null;
  /** Length of the running timer, for the countdown bar. */
  timerMs?: number | null;
  /** An open answer the host shows to everyone, without the name. */
  spotlight?: string | null;
}

/** One pen stroke on a board, in board units (the board is BOARD_W wide). */
export interface Stroke {
  id: string;
  /** Colour as #rrggbb. */
  c: string;
  /** Line width. */
  w: number;
  /** Highlighter: see-through, drawn under the pen strokes. */
  hl?: boolean;
  /** Points: x1, y1, x2, y2, ... as whole numbers. */
  p: number[];
}

/** A whiteboard: blank, or a picture to draw on. The host draws; everyone sees it live. */
export interface BoardItem {
  id: string;
  kind: 'board';
  createdAt: number;
  title: string;
  /** Height in board units; the width is always BOARD_W. */
  h: number;
  strokes: Stroke[];
  background: { imageId: string; dataUrl: string; width: number; height: number } | null;
}

export type Item = ImageItem | TextItem | QuestionItem | BoardItem;

/** A question a learner sent to the host. */
export interface Ask {
  id: string;
  clientId: string;
  /** Null when sent anonymously. */
  name: string | null;
  text: string;
  at: number;
  done: boolean;
}

export interface QuestionResults {
  total: number;
  counts: number[];
  texts: string[];
}

export type StageView =
  | { kind: 'empty' }
  | {
      kind: 'image';
      itemId: string;
      imageId: string;
      caption: string;
      width: number;
      height: number;
    }
  | { kind: 'text'; itemId: string; text: string }
  | { kind: 'board'; itemId: string; title: string; h: number; strokes: Stroke[]; imageId: string | null }
  | {
      kind: 'question';
      itemId: string;
      prompt: string;
      qtype: QuestionType;
      options: string[];
      locked: boolean;
      myAnswer: AnswerValue | null;
      results: QuestionResults | null;
      correct: number | null;
      /** Countdown. endsAt is in the receiving device's clock once it arrives. */
      timer?: { endsAt: number; totalMs: number } | null;
      spotlight?: string | null;
    };

export type ClientMsg =
  | { t: 'join'; v: number; clientId: string; name: string; password: string }
  | { t: 'answer'; itemId: string; value: AnswerValue }
  | { t: 'need'; imageId: string }
  | { t: 'signal'; itemId: string; value: Signal | null }
  /** A question for the host. `id` lets a resend after reconnecting count once. */
  | { t: 'ask'; id: string; text: string; anonymous: boolean }
  | { t: 'ping' };

export type RejectReason = 'password' | 'full' | 'version' | 'name';

export type HostMsg =
  | { t: 'welcome'; roomName: string; name: string }
  | { t: 'reject'; reason: RejectReason }
  | { t: 'image'; imageId: string; dataUrl: string }
  /** `now` is the host's clock when sent, so phones can line up a countdown. */
  | { t: 'stage'; stage: StageView; now?: number }
  /** The host got this question. */
  | { t: 'asked'; id: string }
  /** A stroke on the live board, sent again and again as it grows while the host draws. */
  | { t: 'ink'; itemId: string; stroke: Stroke }
  | { t: 'replaced' }
  | { t: 'ended' }
  | { t: 'pong' }
  /** The host deleted these sheets: remove them from learners' notes too. */
  | { t: 'removed'; itemIds: string[] }
  /** The host pressed Undo: bring these sheets back. */
  | { t: 'restored'; itemIds: string[] }
  /** Sheets shown while this learner was disconnected, oldest first, so their notes have no gaps. */
  | { t: 'missed'; sheets: MissedSheet[] };

/** The picture a sheet shows, if any: a picture sheet, or a board drawn on a picture. */
export function stageImageId(stage: StageView): string | null {
  if (stage.kind === 'image') return stage.imageId;
  if (stage.kind === 'board') return stage.imageId;
  return null;
}

export interface MissedSheet {
  stage: Exclude<StageView, { kind: 'empty' }>;
  /** When the host showed it (host clock). */
  shownAt: number;
}

// ---------------------------------------------------------------------------
// Wire helpers. PeerJS's JSON channel refuses any single message of 16300 bytes
// or more, and pictures are far bigger, so large messages go out in parts.

interface Part {
  t: 'part';
  id: string;
  i: number;
  n: number;
  s: string;
}

const SAFE_BYTES = 15000;
const encoder = new TextEncoder();
const byteLength = (s: string) => encoder.encode(s).length;

export interface Sendable {
  send(data: unknown): unknown;
}

export function sendMessage(conn: Sendable, msg: HostMsg | ClientMsg): void {
  const json = JSON.stringify(msg);
  if (byteLength(json) < SAFE_BYTES) {
    conn.send(msg);
    return;
  }
  const id = randomId(10);
  const parts = splitForWire(json);
  parts.forEach((s, i) => {
    const part: Part = { t: 'part', id, i, n: parts.length, s };
    conn.send(part);
  });
}

function takeSlice(s: string, pos: number, size: number): string {
  let end = Math.min(pos + size, s.length);
  const code = s.charCodeAt(end - 1);
  // Never cut a surrogate pair (emoji etc.) in half.
  if (end < s.length && code >= 0xd800 && code <= 0xdbff) end -= 1;
  return s.slice(pos, end);
}

function splitForWire(json: string): string[] {
  const parts: string[] = [];
  let pos = 0;
  let size = 12000;
  while (pos < json.length) {
    let slice = takeSlice(json, pos, size);
    // The part is JSON-encoded again by PeerJS, which escapes quotes, so check
    // the real encoded size and shrink until it fits.
    while (size > 64 && byteLength(JSON.stringify(slice)) > SAFE_BYTES - 200) {
      size = Math.floor(size / 2);
      slice = takeSlice(json, pos, size);
    }
    parts.push(slice);
    pos += slice.length;
  }
  return parts;
}

/** Reassembles multi-part messages. Hand it every raw message you receive. */
export class Assembler {
  private buffers = new Map<string, { n: number; got: number; parts: string[] }>();

  constructor(private maxParts: number) {}

  accept(raw: unknown): unknown | null {
    if (!raw || typeof raw !== 'object') return null;
    if ((raw as { t?: unknown }).t !== 'part') return raw;
    const p = raw as Partial<Part>;
    if (
      typeof p.id !== 'string' ||
      typeof p.s !== 'string' ||
      !Number.isInteger(p.i) ||
      !Number.isInteger(p.n) ||
      (p.n as number) < 1 ||
      (p.n as number) > this.maxParts ||
      (p.i as number) < 0 ||
      (p.i as number) >= (p.n as number)
    ) {
      return null;
    }
    let buf = this.buffers.get(p.id);
    if (!buf) {
      if (this.buffers.size > 16) this.buffers.clear();
      buf = { n: p.n as number, got: 0, parts: new Array(p.n as number) };
      this.buffers.set(p.id, buf);
    }
    if (buf.n !== p.n) return null;
    if (buf.parts[p.i as number] === undefined) {
      buf.parts[p.i as number] = p.s;
      buf.got += 1;
    }
    if (buf.got < buf.n) return null;
    this.buffers.delete(p.id);
    try {
      return JSON.parse(buf.parts.join(''));
    } catch {
      return null;
    }
  }
}
