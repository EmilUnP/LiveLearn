// The host's whiteboard: draw with a mouse, a pen or a finger. Each line goes out
// to everyone while it is being drawn, and is saved with the board when finished.

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { BoardSvg } from '../client/BoardSvg';
import { BOARD_W, MAX_STROKE_POINTS, PENS } from '../lib/board';
import { randomId } from '../lib/ids';
import type { BoardItem, Stroke } from '../lib/protocol';
import { Icon } from '../ui';
import type { HostRoom } from './HostRoom';

/** How often a line being drawn goes out to everyone. */
const INK_EVERY_MS = 50;

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

export function BoardEditor({ room, item, live }: { room: HostRoom; item: BoardItem; live: boolean }) {
  const [pen, setPen] = useState(0);
  const [thick, setThick] = useState(false);
  const [draft, setDraft] = useState<Stroke | null>(null);
  // What "Clear" removed, so Undo can bring it back.
  const [cleared, setCleared] = useState<Stroke[] | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const drawing = useRef<Stroke | null>(null);
  const lastSent = useRef(0);
  const frame = useRef(0);

  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  useEffect(() => setCleared(null), [item.id]);

  const toBoard = (clientX: number, clientY: number): [number, number] | null => {
    const ctm = svgRef.current?.getScreenCTM();
    if (!ctm) return null;
    const pt = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());
    return [Math.round(clamp(pt.x, 0, BOARD_W)), Math.round(clamp(pt.y, 0, item.h))];
  };

  // Redraw at most once a frame; send at most every INK_EVERY_MS.
  const show = (s: Stroke) => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => setDraft({ ...s, p: [...s.p] }));
  };
  const send = (s: Stroke, force = false) => {
    const now = performance.now();
    if (!force && now - lastSent.current < INK_EVERY_MS) return;
    lastSent.current = now;
    room.inkStroke(item.id, { ...s, p: [...s.p] });
  };

  const down = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const pt = toBoard(e.clientX, e.clientY);
    if (!pt) return;
    e.preventDefault();
    try {
      // Keep receiving the line even if the pen leaves the board.
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Some pointers can't be captured; drawing still works inside the board.
    }
    const choice = PENS[pen];
    const s: Stroke = {
      id: randomId(),
      c: choice.c,
      w: choice.hl ? choice.w : thick ? choice.w * 2.25 : choice.w,
      ...(choice.hl ? { hl: true } : {}),
      p: [...pt],
    };
    drawing.current = s;
    setCleared(null);
    show(s);
    send(s, true);
  };

  const move = (e: ReactPointerEvent<SVGSVGElement>) => {
    const s = drawing.current;
    if (!s) return;
    // Use every point the hardware reported, not just one per frame, for smooth lines.
    const events = e.nativeEvent.getCoalescedEvents?.() ?? [];
    for (const ev of events.length ? events : [e.nativeEvent]) {
      const pt = toBoard(ev.clientX, ev.clientY);
      if (!pt || s.p.length >= MAX_STROKE_POINTS) continue;
      const lx = s.p[s.p.length - 2];
      const ly = s.p[s.p.length - 1];
      if (Math.hypot(pt[0] - lx, pt[1] - ly) >= 1.5) s.p.push(pt[0], pt[1]);
    }
    show(s);
    send(s);
  };

  const up = () => {
    const s = drawing.current;
    if (!s) return;
    drawing.current = null;
    cancelAnimationFrame(frame.current);
    const done = { ...s, p: [...s.p] };
    room.inkStroke(item.id, done);
    room.addStroke(item.id, done);
    setDraft(null);
  };

  const canUndo = item.strokes.length > 0 || !!cleared;
  const undo = () => {
    if (!item.strokes.length && cleared) {
      room.setStrokes(item.id, cleared);
      setCleared(null);
    } else if (item.strokes.length) {
      room.setStrokes(item.id, item.strokes.slice(0, -1));
    }
  };
  const clear = () => {
    if (!item.strokes.length) return;
    setCleared(item.strokes);
    room.setStrokes(item.id, []);
  };

  // Ctrl+Z / Cmd+Z undoes the last line (not while typing in a field).
  const undoRef = useRef(undo);
  undoRef.current = undo;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z' || e.shiftKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      e.preventDefault();
      undoRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <>
      <div className="board-tools" role="toolbar" aria-label="Drawing tools">
        {PENS.map((p, i) => (
          <button
            key={p.label}
            type="button"
            className="pen-btn"
            aria-pressed={pen === i}
            aria-label={p.label}
            title={p.label}
            onClick={() => setPen(i)}
          >
            <span className={`pen-dot${p.hl ? ' is-hl' : ''}`} style={{ background: p.c }} />
          </button>
        ))}
        <div className="segmented" role="group" aria-label="Line width">
          <button type="button" aria-pressed={!thick} onClick={() => setThick(false)} disabled={PENS[pen].hl}>
            Thin
          </button>
          <button type="button" aria-pressed={thick} onClick={() => setThick(true)} disabled={PENS[pen].hl}>
            Thick
          </button>
        </div>
        <span className="spacer" />
        <button type="button" className="btn btn-sm" onClick={undo} disabled={!canUndo} title="Ctrl+Z">
          <Icon name="undo" size={16} />
          Undo
        </button>
        <button type="button" className="btn btn-quiet btn-sm btn-danger" onClick={clear} disabled={!item.strokes.length}>
          Clear
        </button>
      </div>

      <div className={`glass${live ? ' is-live' : ''}`}>
        <div className="glass-frame">
          <BoardSvg
            ref={svgRef}
            className="board-svg board-draw"
            h={item.h}
            strokes={item.strokes}
            background={item.background?.dataUrl ?? null}
            draft={draft}
            label="Whiteboard. Draw with the mouse, a pen or your finger."
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={up}
            onLostPointerCapture={up}
          />
        </div>
      </div>
    </>
  );
}
