// Shared whiteboard helpers: the board's size, turning strokes into smooth paths
// (used by the SVG on screen and by the PDF), and checking strokes that arrive.

import type { Stroke } from './protocol';

/** Every board is this many units wide; its height follows its shape. */
export const BOARD_W = 1000;
/** A blank board is 16:10, like most projectors and laptop screens. */
export const BLANK_BOARD_H = 625;

export const MAX_STROKE_POINTS = 6000; // numbers, so 3000 points
export const MAX_STROKES = 2000;

export interface PenChoice {
  label: string;
  c: string;
  w: number;
  hl?: boolean;
}

export const PENS: PenChoice[] = [
  { label: 'Black pen', c: '#172033', w: 5 },
  { label: 'Blue pen', c: '#2148d0', w: 5 },
  { label: 'Red pen', c: '#d7322a', w: 5 },
  { label: 'Green pen', c: '#12805a', w: 5 },
  { label: 'Highlighter', c: '#ffcf33', w: 26, hl: true },
];

/** A smooth SVG path through the points (midpoint curves), or a dot for a single tap. */
export function strokePath(p: number[]): string {
  if (p.length < 2) return '';
  if (p.length < 6) {
    const x2 = p.length >= 4 ? p[2] : p[0] + 0.1;
    const y2 = p.length >= 4 ? p[3] : p[1];
    return `M${p[0]} ${p[1]}L${x2} ${y2}`;
  }
  let d = `M${p[0]} ${p[1]}`;
  for (let i = 2; i < p.length - 2; i += 2) {
    const mx = (p[i] + p[i + 2]) / 2;
    const my = (p[i + 1] + p[i + 3]) / 2;
    d += `Q${p[i]} ${p[i + 1]} ${mx} ${my}`;
  }
  d += `L${p[p.length - 2]} ${p[p.length - 1]}`;
  return d;
}

/** Accepts a stroke from the network only if it is well formed. */
export function cleanStroke(raw: unknown): Stroke | null {
  const s = raw as Partial<Stroke> | null;
  if (!s || typeof s !== 'object') return null;
  if (typeof s.id !== 'string' || s.id.length > 40) return null;
  if (typeof s.c !== 'string' || !/^#[0-9a-f]{6}$/i.test(s.c)) return null;
  if (typeof s.w !== 'number' || !(s.w > 0 && s.w <= 80)) return null;
  if (!Array.isArray(s.p) || s.p.length < 2 || s.p.length > MAX_STROKE_POINTS) return null;
  if (!s.p.every((n) => typeof n === 'number' && Number.isFinite(n))) return null;
  return { id: s.id, c: s.c, w: s.w, hl: s.hl === true || undefined, p: s.p };
}

/** Puts a stroke in the list, replacing an earlier copy of it (it grows while drawn). */
export function upsertStroke(strokes: Stroke[], stroke: Stroke): Stroke[] {
  const i = strokes.findIndex((s) => s.id === stroke.id);
  if (i < 0) return [...strokes, stroke];
  const next = [...strokes];
  next[i] = stroke;
  return next;
}
