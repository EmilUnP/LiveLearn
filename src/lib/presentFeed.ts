// The link between the host console and the projector window. Both are tabs of
// the same browser on the host's laptop, so they talk over a BroadcastChannel:
// nothing leaves the computer.

import type { StageView, Stroke } from './protocol';

export const PRESENT_CHANNEL = 'livelearn-present';

export interface PresentRoom {
  name: string;
  code: string;
  /** Join link without the password, to show as text. */
  joinUrl: string;
  /** Join link that also fills in the password, for the QR code. */
  joinUrlWithPassword: string;
  password: string;
}

export interface PresentState {
  t: 'state';
  room: PresentRoom;
  /** Exactly what learners see, without anyone's own answer. */
  stage: StageView;
  online: number;
  /** For a live question: how many have answered. */
  answered: number | null;
}

/** Projector to host. */
export type ToHost = { t: 'hello' } | { t: 'need'; imageId: string };

/** Host to projector. */
export type ToPresenter =
  | PresentState
  | { t: 'image'; imageId: string; dataUrl: string }
  /** A stroke growing on the live board while the host draws. */
  | { t: 'ink'; itemId: string; stroke: Stroke }
  | { t: 'bye' };

export const presentSupported = () => typeof BroadcastChannel !== 'undefined';
