// Turns a learner's notes into a PDF they can keep: every sheet they saw, with
// their own answers and their "I'm lost" / "Got it" marks.

import { BOARD_W, strokePath } from '../lib/board';
import { buildPdf, canvasToPage, type PdfPage } from '../lib/pdf';
import type { NoteEntry } from './ClientRoom';

const PAGE_W = 1240; // A4 at 150 dpi
const PAGE_H = 1754;
const MARGIN = 96;
const FOOTER = 70;
const CW = PAGE_W - MARGIN * 2;
const GAP = 56;

const FONT = '"Atkinson Hyperlegible Next", "Atkinson Hyperlegible", system-ui, sans-serif';
const C = {
  ink: '#172033',
  ink2: '#4e5a6e',
  ink3: '#7c8699',
  line: '#dfe4eb',
  wash: '#f4f6f9',
  blue: '#2148d0',
  blueWash: '#e8edfc',
  green: '#12805a',
  greenWash: '#e2f3eb',
  amber: '#a35f00',
  amberWash: '#fdf1dc',
};
const LETTERS = 'ABCDEFGHIJ';

const time = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    const words = para.split(/(\s+)/);
    let line = '';
    for (const word of words) {
      const next = line + word;
      if (ctx.measureText(next).width <= maxWidth || !line.trim()) {
        line = next;
      } else {
        out.push(line.trimEnd());
        line = word.trimStart();
      }
      // A single word wider than the line (long URL, text without spaces): break by character.
      while (ctx.measureText(line).width > maxWidth && line.length > 1) {
        let cut = line.length - 1;
        while (cut > 1 && ctx.measureText(line.slice(0, cut)).width > maxWidth) cut--;
        out.push(line.slice(0, cut));
        line = line.slice(cut);
      }
    }
    out.push(line.trimEnd());
  }
  return out;
}

/** Draws wrapped text and returns the y below it. */
function text(
  ctx: CanvasRenderingContext2D,
  value: string,
  x: number,
  y: number,
  maxWidth: number,
  font: string,
  color: string,
  lineHeight: number,
  maxLines = 60,
): number {
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textBaseline = 'top';
  const lines = wrap(ctx, value, maxWidth);
  const shown = lines.slice(0, maxLines);
  if (lines.length > maxLines) shown[shown.length - 1] += ' …';
  shown.forEach((l, i) => ctx.fillText(l, x, y + i * lineHeight));
  return y + shown.length * lineHeight;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function pill(ctx: CanvasRenderingContext2D, label: string, xRight: number, y: number, fg: string, bg: string) {
  ctx.font = `700 22px ${FONT}`;
  const w = ctx.measureText(label).width + 28;
  roundRect(ctx, xRight - w, y, w, 36, 18);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.fillStyle = fg;
  ctx.textBaseline = 'middle';
  ctx.fillText(label, xRight - w + 14, y + 19);
  ctx.textBaseline = 'top';
  return w;
}

async function loadImage(url: string): Promise<HTMLImageElement | null> {
  const img = new Image();
  img.src = url;
  try {
    await img.decode();
    return img;
  } catch {
    return null;
  }
}

/** Draws one sheet onto the scratch canvas starting at y=0 and returns its height. */
async function drawSheet(ctx: CanvasRenderingContext2D, note: NoteEntry, index: number): Promise<number> {
  let y = 0;
  const { stage } = note;

  // Meta line: sheet number and time, plus the learner's own mark.
  ctx.font = `600 22px ${FONT}`;
  ctx.fillStyle = C.ink3;
  ctx.textBaseline = 'top';
  ctx.fillText(`Sheet ${index + 1}, shown at ${time(note.firstShownAt)}`, 0, y + 6);
  if (note.signal === 'lost') pill(ctx, "You marked: I'm lost", CW, y, C.amber, C.amberWash);
  if (note.signal === 'ok') pill(ctx, 'You marked: Got it', CW, y, C.green, C.greenWash);
  y += 54;

  if (stage.kind === 'image') {
    const img = note.imageUrl ? await loadImage(note.imageUrl) : null;
    if (img) {
      const maxH = PAGE_H - MARGIN * 2 - FOOTER - 220;
      const scale = Math.min(CW / img.naturalWidth, maxH / img.naturalHeight, 2);
      const w = img.naturalWidth * scale;
      const h = img.naturalHeight * scale;
      ctx.drawImage(img, 0, y, w, h);
      ctx.strokeStyle = C.line;
      ctx.lineWidth = 2;
      ctx.strokeRect(1, y + 1, w - 2, h - 2);
      y += h + 18;
    } else {
      y = text(ctx, 'This picture did not finish arriving on your device.', 0, y, CW, `italic 26px ${FONT}`, C.ink3, 36);
    }
    if (stage.caption) y = text(ctx, stage.caption, 0, y, CW, `600 28px ${FONT}`, C.ink, 38, 6) + 4;
  }

  if (stage.kind === 'text') {
    y = text(ctx, stage.text, 0, y, CW, `500 32px ${FONT}`, C.ink, 46, 40);
  }

  if (stage.kind === 'board') {
    // Same order as on screen: picture, highlighter, then pen.
    const maxH = PAGE_H - MARGIN * 2 - FOOTER - 220;
    const scale = Math.min(CW / BOARD_W, maxH / stage.h);
    const w = BOARD_W * scale;
    const h = stage.h * scale;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, y, w, h);
    const img = note.imageUrl ? await loadImage(note.imageUrl) : null;
    if (img) {
      const s = Math.min(w / img.naturalWidth, h / img.naturalHeight);
      const iw = img.naturalWidth * s;
      const ih = img.naturalHeight * s;
      ctx.drawImage(img, (w - iw) / 2, y + (h - ih) / 2, iw, ih);
    }
    ctx.save();
    ctx.translate(0, y);
    ctx.scale(scale, scale);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const s of [...stage.strokes.filter((s) => s.hl), ...stage.strokes.filter((s) => !s.hl)]) {
      ctx.globalAlpha = s.hl ? 0.4 : 1;
      ctx.strokeStyle = s.c;
      ctx.lineWidth = s.w;
      ctx.stroke(new Path2D(strokePath(s.p)));
    }
    ctx.restore();
    ctx.strokeStyle = C.line;
    ctx.lineWidth = 2;
    ctx.strokeRect(1, y + 1, w - 2, h - 2);
    y += h + 18;
    if (stage.title) y = text(ctx, stage.title, 0, y, CW, `600 28px ${FONT}`, C.ink, 38, 6) + 4;
  }

  if (stage.kind === 'question') {
    y = text(ctx, stage.prompt, 0, y, CW, `700 34px ${FONT}`, C.ink, 46, 10) + 16;
    if (stage.qtype === 'choice') {
      const total = stage.results?.total ?? 0;
      stage.options.forEach((opt, i) => {
        const mine = stage.myAnswer === i;
        const correct = stage.correct === i;
        const tags: [string, string, string][] = [];
        if (correct) tags.push(['Correct', '#ffffff', C.green]);
        if (mine) tags.push(['Your answer', '#ffffff', C.ink]);
        const pct = stage.results ? Math.round(((stage.results.counts[i] ?? 0) / (total || 1)) * 100) : null;

        ctx.font = `600 28px ${FONT}`;
        let tagW = 0;
        ctx.font = `700 22px ${FONT}`;
        for (const [label] of tags) tagW += ctx.measureText(label).width + 38;
        const pctW = pct !== null ? 90 : 0;
        ctx.font = `600 28px ${FONT}`;
        const lines = wrap(ctx, opt || `Option ${LETTERS[i]}`, CW - 80 - tagW - pctW);
        const rowH = Math.max(60, lines.length * 36 + 22);

        roundRect(ctx, 0, y, CW, rowH, 12);
        ctx.fillStyle = correct ? C.greenWash : mine ? C.blueWash : C.wash;
        ctx.fill();
        if (pct !== null && pct > 0) {
          roundRect(ctx, 0, y, (CW * pct) / 100, rowH, 12);
          ctx.fillStyle = correct ? 'rgba(18,128,90,0.16)' : 'rgba(33,72,208,0.10)';
          ctx.fill();
        }
        roundRect(ctx, 12, y + (rowH - 40) / 2, 40, 40, 9);
        ctx.fillStyle = correct ? C.green : mine ? C.blue : C.blueWash;
        ctx.fill();
        ctx.fillStyle = correct || mine ? '#ffffff' : C.blue;
        ctx.font = `800 24px ${FONT}`;
        ctx.textBaseline = 'middle';
        ctx.fillText(LETTERS[i], 24, y + rowH / 2 + 1);
        ctx.textBaseline = 'top';

        ctx.font = `600 28px ${FONT}`;
        ctx.fillStyle = C.ink;
        lines.forEach((l, j) => ctx.fillText(l, 68, y + 12 + j * 36));

        let right = CW - 16;
        if (pct !== null) {
          ctx.font = `700 24px ${FONT}`;
          ctx.fillStyle = C.ink2;
          const label = `${pct}%`;
          ctx.fillText(label, right - ctx.measureText(label).width, y + (rowH - 26) / 2);
          right -= pctW;
        }
        for (const [label, fg, bg] of tags) {
          right -= pill(ctx, label, right, y + (rowH - 36) / 2, fg, bg) + 10;
        }
        y += rowH + 10;
      });
      if (stage.myAnswer === null) {
        y = text(ctx, 'You did not answer this question.', 0, y + 4, CW, `italic 24px ${FONT}`, C.ink3, 32);
      }
    } else {
      y = text(ctx, 'Your answer', 0, y, CW, `700 22px ${FONT}`, C.ink3, 30);
      y = text(
        ctx,
        typeof stage.myAnswer === 'string' ? stage.myAnswer : 'You did not answer this question.',
        0,
        y + 4,
        CW,
        typeof stage.myAnswer === 'string' ? `500 28px ${FONT}` : `italic 26px ${FONT}`,
        typeof stage.myAnswer === 'string' ? C.ink : C.ink3,
        38,
        10,
      );
      const others = stage.results?.texts ?? [];
      if (others.length) {
        y = text(ctx, "Everyone's answers", 0, y + 22, CW, `700 22px ${FONT}`, C.ink3, 30);
        for (const t of others.slice(0, 20)) {
          y = text(ctx, `• ${t}`, 0, y + 6, CW, `400 24px ${FONT}`, C.ink2, 32, 3);
        }
      }
    }
  }
  return Math.ceil(y);
}

export async function makeNotesPdf(roomName: string, learnerName: string, notes: NoteEntry[]): Promise<Blob> {
  await Promise.all(
    ['400', '500', '600', '700', '800'].map((w) => document.fonts.load(`${w} 28px "Atkinson Hyperlegible Next"`).catch(() => [])),
  );

  const pages: PdfPage[] = [];
  let canvas = document.createElement('canvas');
  let ctx = canvas.getContext('2d')!;
  let y = MARGIN;

  const scratch = document.createElement('canvas');
  scratch.width = CW;
  scratch.height = PAGE_H * 2;
  const sctx = scratch.getContext('2d')!;

  const startPage = () => {
    canvas = document.createElement('canvas');
    canvas.width = PAGE_W;
    canvas.height = PAGE_H;
    ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, PAGE_W, PAGE_H);
    y = MARGIN;
  };
  const finishPage = async () => {
    ctx.font = `500 20px ${FONT}`;
    ctx.fillStyle = C.ink3;
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(roomName, MARGIN, PAGE_H - MARGIN / 2);
    const label = `Page ${pages.length + 1}`;
    ctx.fillText(label, PAGE_W - MARGIN - ctx.measureText(label).width, PAGE_H - MARGIN / 2);
    pages.push(await canvasToPage(canvas));
  };
  const bottom = () => PAGE_H - MARGIN - FOOTER;

  startPage();

  // Title block.
  y = text(ctx, roomName || 'Class notes', MARGIN, y, CW, `800 52px ${FONT}`, C.ink, 62, 3);
  const date = new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
  y = text(ctx, `Notes for ${learnerName}, ${date}`, MARGIN, y + 8, CW, `500 26px ${FONT}`, C.ink2, 36);
  const lost = notes.filter((n) => n.signal === 'lost').length;
  if (lost) {
    y = text(
      ctx,
      `You marked ${lost} ${lost === 1 ? 'sheet' : 'sheets'} "I'm lost". They are highlighted below, worth a second look.`,
      MARGIN,
      y + 8,
      CW,
      `500 24px ${FONT}`,
      C.amber,
      34,
    );
  }
  y += 30;
  ctx.fillStyle = C.line;
  ctx.fillRect(MARGIN, y, CW, 3);
  y += 40;

  for (const [i, note] of notes.entries()) {
    sctx.fillStyle = '#ffffff';
    sctx.fillRect(0, 0, scratch.width, scratch.height);
    const h = Math.min(await drawSheet(sctx, note, i), scratch.height);
    const room = bottom() - y;
    const fullPage = bottom() - MARGIN;
    if (h > room && y > MARGIN) {
      await finishPage();
      startPage();
    }
    // A sheet taller than a whole page is scaled down to fit.
    const scale = Math.min(1, fullPage / h);
    ctx.drawImage(scratch, 0, 0, CW, h, MARGIN, y, CW * scale, h * scale);
    y += h * scale + GAP;
    if (i < notes.length - 1 && y < bottom()) {
      ctx.fillStyle = C.line;
      ctx.fillRect(MARGIN, y - GAP / 2, CW, 2);
    }
  }
  await finishPage();

  return buildPdf(pages, `${roomName} notes`);
}

export function notesFileName(roomName: string): string {
  const safe = (roomName || 'LiveLearn').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 60);
  return `${safe} notes.pdf`;
}
