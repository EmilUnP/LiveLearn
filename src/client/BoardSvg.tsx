// Draws a whiteboard: optional picture, highlighter strokes, then pen strokes on top.
// One component for phones, the projector, the host's drawing area and thumbnails.

import { forwardRef, memo, type ReactNode, type SVGProps } from 'react';
import { BOARD_W, strokePath } from '../lib/board';
import type { Stroke } from '../lib/protocol';

interface BoardSvgProps extends Omit<SVGProps<SVGSVGElement>, 'ref'> {
  h: number;
  strokes: Stroke[];
  /** The picture under the drawing (data URL), if any. */
  background: string | null;
  /** A stroke being drawn right now, drawn last. */
  draft?: Stroke | null;
  label?: string;
  children?: ReactNode;
}

const StrokePath = memo(function StrokePath({ s }: { s: Stroke }) {
  return (
    <path
      d={strokePath(s.p)}
      fill="none"
      stroke={s.c}
      strokeWidth={s.w}
      strokeLinecap="round"
      strokeLinejoin="round"
      opacity={s.hl ? 0.4 : 1}
    />
  );
});

export const BoardSvg = forwardRef<SVGSVGElement, BoardSvgProps>(function BoardSvg(
  { h, strokes, background, draft, label, children, ...rest },
  ref,
) {
  const all = draft ? [...strokes.filter((s) => s.id !== draft.id), draft] : strokes;
  return (
    <svg
      ref={ref}
      viewBox={`0 0 ${BOARD_W} ${h}`}
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label={label ?? 'Whiteboard'}
      {...rest}
    >
      <rect width={BOARD_W} height={h} fill="#ffffff" />
      {background && <image href={background} width={BOARD_W} height={h} preserveAspectRatio="xMidYMid meet" />}
      {/* A faint edge, so the board shows where it ends on a white page. */}
      <rect x={1} y={1} width={BOARD_W - 2} height={h - 2} fill="none" stroke="#dfe4eb" strokeWidth={2} />
      {children}
      {all.filter((s) => s.hl).map((s) => (
        <StrokePath key={s.id} s={s} />
      ))}
      {all.filter((s) => !s.hl).map((s) => (
        <StrokePath key={s.id} s={s} />
      ))}
    </svg>
  );
});
