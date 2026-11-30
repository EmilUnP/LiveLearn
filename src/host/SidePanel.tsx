import { useEffect, useState } from 'react';
import { joinUrl } from '../lib/config';
import { formatCode } from '../lib/ids';
import type { Ask } from '../lib/protocol';
import { copyText, Icon, Modal } from '../ui';
import type { HostRoom, HostState } from './HostRoom';

const askTime = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** Questions learners sent from their phones, newest first. */
export function AsksPanel({
  room,
  state,
  onShown,
  titled = true,
}: {
  room: HostRoom;
  state: HostState;
  onShown: (itemId: string) => void;
  /** False when a tab above already names the list. */
  titled?: boolean;
}) {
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
    <section id="asks" className="asks" aria-labelledby={titled ? 'asks-title' : undefined} aria-label={titled ? undefined : 'Questions from the room'}>
      {titled && (
        <h2 id="asks-title" className="section-title">
          Questions from the room
          {open.length > 0 && <span className="pill pill-ask">{open.length} new</span>}
        </h2>
      )}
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

/** Everything people need to get in: code, link, password and QR code, in one place. */
export function InviteDialog({
  state,
  notify,
  onClose,
}: {
  state: HostState;
  notify: (m: string) => void;
  onClose: () => void;
}) {
  const { code, password, name } = state.config;
  const [withPassword, setWithPassword] = useState(true);
  const [reveal, setReveal] = useState(false);
  const [src, setSrc] = useState('');
  const link = joinUrl(code);
  const qrUrl = joinUrl(code, withPassword ? password : undefined);

  useEffect(() => {
    let cancelled = false;
    import('qrcode')
      .then(({ default: QRCode }) =>
        QRCode.toDataURL(qrUrl, { margin: 1, width: 760, errorCorrectionLevel: 'M', color: { dark: '#172033', light: '#ffffff' } }),
      )
      .then((d) => !cancelled && setSrc(d))
      .catch(() => !cancelled && setSrc(''));
    return () => {
      cancelled = true;
    };
  }, [qrUrl]);

  const copy = async (text: string, done: string) => notify((await copyText(text)) ? done : 'Could not copy the link');

  return (
    <Modal onClose={onClose} className="invite-dialog" labelledBy="invite-title">
      <h2 id="invite-title">Invite people to {name}</h2>
      <div className="invite-grid">
        <div className="invite-qr">
          {src && <img src={src} alt={`QR code for ${qrUrl}`} />}
          <label className="check">
            <input type="checkbox" checked={withPassword} onChange={(e) => setWithPassword(e.target.checked)} />
            Let the QR code fill in the password
          </label>
        </div>
        <div className="invite-details">
          <p className="invite-code" aria-label={`Room code ${code.split('').join(' ')}`}>
            {formatCode(code)}
          </p>
          <p className="invite-link">{link.replace(/^https?:\/\//, '')}</p>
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
            <button className="btn btn-sm" onClick={() => void copy(link, 'Link copied')}>
              <Icon name="copy" size={16} />
              Copy link
            </button>
            <button className="btn btn-sm" onClick={() => void copy(joinUrl(code, password), 'Link with password copied')}>
              <Icon name="copy" size={16} />
              Copy link with password
            </button>
          </div>
        </div>
      </div>
      <div className="modal-actions">
        <button className="btn btn-primary" onClick={onClose}>
          Done
        </button>
      </div>
    </Modal>
  );
}
