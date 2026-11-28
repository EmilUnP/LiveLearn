import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScreenCapture } from '../lib/screen';
import { Icon } from '../ui';
import type { HostRoom } from './HostRoom';

export interface ScreenShare {
  supported: boolean;
  active: boolean;
  auto: boolean;
  every: number;
  capture: ScreenCapture;
  start: () => Promise<void>;
  stop: () => void;
  snap: () => Promise<string | null>;
  setAuto: (on: boolean) => void;
  setEvery: (seconds: number) => void;
}

export function useScreenShare(room: HostRoom, notify: (msg: string) => void): ScreenShare {
  const capture = useMemo(() => new ScreenCapture(), []);
  const [active, setActive] = useState(false);
  const [auto, setAutoState] = useState(false);
  const [every, setEvery] = useState(4);
  const busy = useRef(false);

  useEffect(() => () => capture.stop(), [capture]);

  const start = useCallback(async () => {
    try {
      capture.onEnded = () => {
        setActive(false);
        setAutoState(false);
      };
      await capture.start();
      setActive(true);
    } catch (err) {
      if ((err as DOMException)?.name !== 'NotAllowedError') {
        notify('Screen sharing did not start. Your browser may not allow it here.');
      }
    }
  }, [capture, notify]);

  const stop = useCallback(() => {
    capture.stop();
    setActive(false);
    setAutoState(false);
  }, [capture]);

  const snap = useCallback(async () => {
    const image = await capture.grab(1920, false);
    if (!image) return null;
    return room.addImage(image, 'snap', true).id;
  }, [capture, room]);

  const setAuto = useCallback(
    (on: boolean) => {
      setAutoState(on);
      if (on) {
        void capture.grab(1600, false).then((image) => image && room.updateScreenImage(image, true));
      }
    },
    [capture, room],
  );

  // Keep sending fresh frames while auto-update is on, but only when the
  // screen actually changed.
  useEffect(() => {
    if (!active || !auto) return;
    const id = setInterval(async () => {
      if (busy.current) return;
      busy.current = true;
      try {
        const image = await capture.grab(1600, true);
        if (image) room.updateScreenImage(image, false);
      } finally {
        busy.current = false;
      }
    }, every * 1000);
    return () => clearInterval(id);
  }, [active, auto, every, capture, room]);

  return { supported: ScreenCapture.supported(), active, auto, every, capture, start, stop, snap, setAuto, setEvery };
}

export function ScreenBar({ share, onSnap }: { share: ScreenShare; onSnap: (id: string) => void }) {
  const holder = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = holder.current;
    if (el && share.capture.video.parentElement !== el) el.appendChild(share.capture.video);
  }, [share.capture, share.active]);

  if (!share.active) return null;
  return (
    <section className="screenbar" aria-label="Screen sharing">
      <div ref={holder} aria-hidden="true" />
      <div className="screenbar-controls">
        <p className="screenbar-title">
          Your screen is connected
          {share.auto && <span className="pill pill-live">Auto-updating</span>}
        </p>
        <button
          className="btn btn-live btn-sm"
          onClick={async () => {
            const id = await share.snap();
            if (id) onSnap(id);
          }}
        >
          <Icon name="camera" size={16} />
          Snap and show
        </button>
        <label className="check">
          <input type="checkbox" checked={share.auto} onChange={(e) => share.setAuto(e.target.checked)} />
          Keep updating every
        </label>
        <select
          className="select"
          value={share.every}
          onChange={(e) => share.setEvery(Number(e.target.value))}
          aria-label="Update interval"
        >
          {[2, 4, 8, 15].map((s) => (
            <option key={s} value={s}>
              {s} seconds
            </option>
          ))}
        </select>
        <button className="btn btn-sm" onClick={share.stop}>
          <Icon name="stop" size={14} />
          Stop sharing
        </button>
        <p className="screenbar-note">
          People get a still picture, never video. With auto-update on, a new picture goes out only when your screen
          changes.
        </p>
      </div>
    </section>
  );
}
