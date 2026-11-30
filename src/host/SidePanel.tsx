import { useEffect, useState } from 'react';
import { joinUrl } from '../lib/config';
import { formatCode } from '../lib/ids';
import type { Ask } from '../lib/protocol';
import { copyText, Icon, Modal } from '../ui';
import type { HostRoom, HostState } from './HostRoom';

export function InvitePanel({ state, notify, onShowQr }: { state: HostState; notify: (m: string) => void; onShowQr: () => void }) {
  const { code, password } = state.config;
  const [reveal, setReveal] = useState(false);
  const link = joinUrl(code);

  return (
    <section className="invite" aria-labelledby="invite-title">
      <h2 id="invite-title" className="section-title">
        Invite people
      </h2>
      <p className="invite-code" aria-label={`Room code ${code.split('').join(' ')}`}>
        {formatCode(code)}
      </p>
      <p className="muted" style={{ wordBreak: 'break-all' }}>
        {link.replace(/^https?:\/\//, '')}
      </p>
      <p className="invite-pass">
        Password
        <span className="code">{reveal ? password : '•'.repeat(Math.min(password.length, 8))}</span>
        <button
          className="btn btn-quiet btn-sm"
          onClick={() => setReveal((r) => !r)}
          aria-label={reveal ? 'Hide password' : 'Show password'}
        >
          <Icon name={reveal ? 'eyeOff' : 'eye'} size={16} />
        </button>
      </p>
      <div className="invite-actions">
        <button
          className="btn btn-sm"
          onClick={async () => notify((await copyText(link)) ? 'Link copied' : 'Could not copy the link')}
        >
          <Icon name="copy" size={16} />
          Copy link
        </button>
        <button
          className="btn btn-sm"
          onClick={async () =>
            notify((await copyText(joinUrl(code, password))) ? 'Link with password copied' : 'Could not copy the link')
          }
        >
          <Icon name="copy" size={16} />
          Copy link with password
        </button>
        <button className="btn btn-sm" onClick={onShowQr}>
          <Icon name="qr" size={16} />
          QR code
        </button>
      </div>
    </section>
  );
}

export function PeoplePanel({ room, state }: { room: HostRoom; state: HostState }) {
  const live = state.items.find((i) => i.id === state.liveId);
  const answered = live?.kind === 'question' ? (state.answers[live.id] ?? {}) : null;
  const people = [...state.participants].sort(
    (a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name),
  );
  const online = people.filter((p) => p.online).length;
  const offline = people.length - online;

  return (
    <section aria-labelledby="people-title" style={{ display: 'grid', gap: 8 }}>
      <h2 id="people-title" className="section-title">
        People
        <span>{online} here</span>
      </h2>
      {people.length === 0 ? (
        <p className="muted">Nobody has joined yet. Share the link or show the QR code.</p>
      ) : (
        <ul className="people-list">
          {people.map((p) => (
            <li key={p.clientId} className={p.online ? undefined : 'is-offline'}>
              <span className="dot" aria-hidden="true" />
              {p.name}
              {!p.online && <span className="sr-only"> (left)</span>}
              {answered && answered[p.clientId] !== undefined && <span className="answered">Answered</span>}
            </li>
          ))}
        </ul>
      )}
      {offline > 0 && (
        <div>
          <button className="btn btn-quiet btn-sm" onClick={() => room.forgetOffline()}>
            Remove {offline} who left
          </button>
        </div>
      )}
    </section>
  );
}

const askTime = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** Questions learners sent from their phones, newest first. */
export function AsksPanel({ room, state, onShown }: { room: HostRoom; state: HostState; onShown: (itemId: string) => void }) {
  const [showDone, setShowDone] = useState(false);
  const open = state.asks.filter((a) => !a.done).reverse();
  const done = state.asks.filter((a) => a.done).reverse();

  const row = (a: Ask) => (
    <li key={a.id}>
      <p className="ask-text">{a.text}</p>
      <p className="ask-meta">
        {a.name ?? 'Anonymous'} · {askTime(a.at)}
      </p>
      <div className="ask-actions">
        {!a.done && (
          <button
            className="btn btn-sm"
            onClick={() => {
              const item = room.showAsk(a.id);
              if (item) onShown(item.id);
            }}
          >
            <Icon name="eye" size={15} />
            Show to everyone
          </button>
        )}
        <button className="btn btn-quiet btn-sm" onClick={() => room.setAskDone(a.id, !a.done)}>
          {a.done ? 'Bring back' : 'Done'}
        </button>
      </div>
    </li>
  );

  return (
    <section id="asks" className="asks" aria-labelledby="asks-title">
      <h2 id="asks-title" className="section-title">
        Questions from the room
        {open.length > 0 && <span className="pill pill-ask">{open.length} new</span>}
      </h2>
      {open.length === 0 ? (
        <p className="muted">Learners can send you questions from their phone, with their name or anonymously.</p>
      ) : (
        <ul className="ask-list">{open.map(row)}</ul>
      )}
      {done.length > 0 && (
        <div>
          <button className="btn btn-quiet btn-sm" onClick={() => setShowDone((v) => !v)} aria-expanded={showDone}>
            {showDone ? 'Hide' : 'Show'} answered ({done.length})
          </button>
        </div>
      )}
      {showDone && <ul className="ask-list is-done">{done.map(row)}</ul>}
    </section>
  );
}

export function QrModal({ state, onClose }: { state: HostState; onClose: () => void }) {
  const { code, password } = state.config;
  const [withPassword, setWithPassword] = useState(true);
  const [src, setSrc] = useState('');
  const url = joinUrl(code, withPassword ? password : undefined);

  useEffect(() => {
    let cancelled = false;
    import('qrcode')
      .then(({ default: QRCode }) =>
        QRCode.toDataURL(url, { margin: 1, width: 760, errorCorrectionLevel: 'M', color: { dark: '#172033', light: '#ffffff' } }),
      )
      .then((d) => !cancelled && setSrc(d))
      .catch(() => setSrc(''));
    return () => {
      cancelled = true;
    };
  }, [url]);

  return (
    <Modal onClose={onClose} className="qr-modal" labelledBy="qr-title">
      <h2 id="qr-title">Scan to join {state.config.name}</h2>
      {src && <img src={src} alt={`QR code for ${url}`} />}
      <p className="code">{formatCode(code)}</p>
      <p className="qr-url">{joinUrl(code).replace(/^https?:\/\//, '')}</p>
      <label className="check">
        <input type="checkbox" checked={withPassword} onChange={(e) => setWithPassword(e.target.checked)} />
        Let the QR code fill in the password
      </label>
      <button className="btn btn-primary" onClick={onClose}>
        Done
      </button>
    </Modal>
  );
}
