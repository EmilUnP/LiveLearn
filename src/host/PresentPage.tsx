// The projector window. The host opens it from the console, drags it to the
// projector and presses F. It shows exactly what learners see, big, plus how to
// join. It follows the host tab over a BroadcastChannel, so it only works in the
// same browser on the same computer.

import { useCallback, useEffect, useRef, useState } from 'react';
import { Stage } from '../client/Stage';
import { cleanStroke, upsertStroke } from '../lib/board';
import { APP_NAME } from '../lib/config';
import { stageImageId } from '../lib/protocol';
import { formatCode } from '../lib/ids';
import { PRESENT_CHANNEL, presentSupported, type PresentState, type ToHost, type ToPresenter } from '../lib/presentFeed';
import { Icon, Wordmark } from '../ui';

const MAX_IMAGES = 8;
const shortUrl = (url: string) => url.replace(/^https?:\/\//, '');

export function PresentPage() {
  const [feed, setFeed] = useState<PresentState | null>(null);
  const [images, setImages] = useState<Record<string, string>>({});
  const [showJoin, setShowJoin] = useState(true);
  const [idle, setIdle] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [qr, setQr] = useState('');
  const channel = useRef<BroadcastChannel | null>(null);
  const feedRef = useRef<PresentState | null>(null);
  const asked = useRef(new Set<string>());
  feedRef.current = feed;

  // Listen to the host tab, and keep saying hello until a room answers.
  useEffect(() => {
    if (!presentSupported()) return;
    const ch = new BroadcastChannel(PRESENT_CHANNEL);
    channel.current = ch;
    const send = (m: ToHost) => ch.postMessage(m);
    ch.onmessage = (e: MessageEvent<ToPresenter>) => {
      const m = e.data;
      if (m?.t === 'state') setFeed(m);
      else if (m?.t === 'bye') setFeed(null);
      else if (m?.t === 'ink') {
        const stroke = cleanStroke(m.stroke);
        if (stroke) {
          setFeed((f) =>
            f && f.stage.kind === 'board' && f.stage.itemId === m.itemId
              ? { ...f, stage: { ...f.stage, strokes: upsertStroke(f.stage.strokes, stroke) } }
              : f,
          );
        }
      }
      else if (m?.t === 'image') {
        asked.current.delete(m.imageId);
        setImages((prev) => {
          const kept = Object.entries(prev).filter(([id]) => id !== m.imageId).slice(-(MAX_IMAGES - 1));
          return { ...Object.fromEntries(kept), [m.imageId]: m.dataUrl };
        });
      }
    };
    send({ t: 'hello' });
    const timer = setInterval(() => {
      if (!feedRef.current) send({ t: 'hello' });
    }, 2000);
    return () => {
      clearInterval(timer);
      ch.close();
      channel.current = null;
    };
  }, []);

  // Ask for a picture this window has not received yet.
  const stage = feed?.stage;
  const imageId = stage ? stageImageId(stage) : null;
  useEffect(() => {
    if (!imageId || images[imageId] || asked.current.has(imageId)) return;
    asked.current.add(imageId);
    channel.current?.postMessage({ t: 'need', imageId } satisfies ToHost);
  }, [imageId, images]);

  const roomName = feed?.room.name;
  useEffect(() => {
    document.title = roomName ? `${roomName} (projector) | ${APP_NAME}` : `Projector | ${APP_NAME}`;
  }, [roomName]);

  // QR code that also fills in the password, like the one in the console.
  const qrUrl = feed?.room.joinUrlWithPassword;
  useEffect(() => {
    if (!qrUrl) return;
    let cancelled = false;
    import('qrcode')
      .then(({ default: QRCode }) =>
        QRCode.toDataURL(qrUrl, { margin: 1, width: 640, errorCorrectionLevel: 'M', color: { dark: '#172033', light: '#ffffff' } }),
      )
      .then((d) => !cancelled && setQr(d))
      .catch(() => !cancelled && setQr(''));
    return () => {
      cancelled = true;
    };
  }, [qrUrl]);

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.().catch(() => undefined);
  }, []);

  useEffect(() => {
    const onChange = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  // F: full screen. J: join details on or off.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'f' || e.key === 'F') toggleFullscreen();
      if (e.key === 'j' || e.key === 'J') setShowJoin((v) => !v);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggleFullscreen]);

  // Controls and cursor fade away when the mouse is still.
  const idleTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const wake = useCallback(() => {
    setIdle(false);
    clearTimeout(idleTimer.current);
    idleTimer.current = setTimeout(() => setIdle(true), 2500);
  }, []);
  useEffect(() => {
    wake();
    return () => clearTimeout(idleTimer.current);
  }, [wake]);

  if (!presentSupported()) {
    return (
      <div className="present present-waiting">
        <div className="present-wait-card">
          <h1>This browser cannot show the projector view</h1>
          <p>Open your room in a recent Chrome, Edge, Firefox or Safari.</p>
        </div>
      </div>
    );
  }

  if (!feed) {
    return (
      <div className="present present-waiting">
        <Wordmark />
        <div className="present-wait-card" role="status">
          <div className="spinner" aria-hidden="true" />
          <h1>Waiting for your room</h1>
          <p>
            Keep your room open in another tab of this browser. This window then shows whatever you put on the
            screen. Drag it to the projector and press <kbd>F</kbd> for full screen.
          </p>
        </div>
      </div>
    );
  }

  const { room } = feed;
  const empty = feed.stage.kind === 'empty';
  const imageUrl = imageId ? (images[imageId] ?? null) : null;

  return (
    <div className={`present${idle ? ' is-idle' : ''}`} onMouseMove={wake}>
      {empty ? (
        <main className="present-join">
          <p className="present-join-kicker">Join the class</p>
          {qr && <img className="present-join-qr" src={qr} alt={`QR code to join ${room.name}`} />}
          <p className="present-join-url">{shortUrl(room.joinUrl)}</p>
          <p className="present-join-code code">{formatCode(room.code)}</p>
          <p className="present-join-pass">
            Password <span className="code">{room.password}</span>
          </p>
        </main>
      ) : (
        <main className="present-stage">
          <div className="glass">
            <Stage
              view={feed.stage}
              imageUrl={imageUrl}
              enterKey={'itemId' in feed.stage ? `${feed.stage.itemId}-${imageId ?? ''}` : 'empty'}
              mode="present"
            />
          </div>
        </main>
      )}

      <footer className="present-bar">
        <span className="present-room">{room.name}</span>
        <span>
          {feed.online} {feed.online === 1 ? 'person' : 'people'} here
        </span>
        {feed.answered !== null && <span>{feed.answered} answered</span>}
        {!empty && showJoin && (
          <span className="present-corner">
            {qr && <img src={qr} alt="" />}
            <span>
              Join at <strong>{shortUrl(room.joinUrl)}</strong>
              <br />
              Password <strong className="code">{room.password}</strong>
            </span>
          </span>
        )}
      </footer>

      <div className="present-controls">
        <button className="btn btn-sm" onClick={() => setShowJoin((v) => !v)} title="Shortcut: J">
          <Icon name="qr" size={16} />
          {showJoin ? 'Hide join info' : 'Show join info'}
        </button>
        <button className="btn btn-sm" onClick={toggleFullscreen} title="Shortcut: F">
          <Icon name="present" size={16} />
          {fullscreen ? 'Exit full screen' : 'Full screen'}
        </button>
      </div>
    </div>
  );
}
