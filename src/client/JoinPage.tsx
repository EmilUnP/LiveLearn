import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { APP_NAME } from '../lib/config';
import { formatCode, isValidCode } from '../lib/ids';
import type { RejectReason } from '../lib/protocol';
import { useStore } from '../lib/store';
import { navigate } from '../router';
import { useWakeLock } from '../lib/wakeLock';
import { Icon, Modal, useToast, Wordmark } from '../ui';
import { ClientRoom, lastUsedName, loadSavedJoin, type ClientStatus, type SavedJoin } from './ClientRoom';
import { NotesPage, SignalButtons, Timeline, useSaveNotes } from './Notes';
import { Stage } from './Stage';

/** States where the person is no longer in the room. */
const terminalStatuses: ClientStatus[] = ['rejected', 'replaced', 'ended', 'error'];

const shownAt = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** Reads a password passed as #k=... once, then removes it from the address bar. */
function takeHashPassword(): string {
  const m = window.location.hash.match(/(?:^#|&)k=([^&]*)/);
  if (!m) return '';
  window.history.replaceState(null, '', window.location.pathname + window.location.search);
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return '';
  }
}

const rejectMessages: Record<RejectReason, string> = {
  password: 'That password does not match this room. Check it with the host and try again.',
  name: 'Enter your name to join.',
  full: 'This room is full. Ask the host to make space, then try again.',
  version: 'The host is using a newer version. Reload this page and join again.',
};

export function JoinPage({ code }: { code: string }) {
  const initial = useMemo(() => {
    const hashPassword = takeHashPassword();
    const saved = loadSavedJoin(code);
    const name = saved?.name ?? lastUsedName();
    const password = hashPassword || saved?.password || '';
    // Rejoin straight away when this device has joined this room before.
    const auto: SavedJoin | null = saved ? { name: saved.name, password } : null;
    return { name, password, auto };
  }, [code]);

  const [creds, setCreds] = useState<SavedJoin | null>(initial.auto);
  // What they typed last, so a wrong password does not wipe their name too.
  const [lastTried, setLastTried] = useState<SavedJoin | null>(null);
  const [formError, setFormError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    document.title = `Join ${formatCode(code)} | ${APP_NAME}`;
  }, [code]);

  if (!isValidCode(code)) {
    return (
      <div className="center-page">
        <Wordmark />
        <div className="form-card notice">
          <h1>This link is not a room</h1>
          <p>Room links end in a 6-character code, like /r/K7MQ2P. Ask the host to send the link again.</p>
          <button className="btn" onClick={() => navigate('/')}>
            Enter a code instead
          </button>
        </div>
      </div>
    );
  }

  if (!creds) {
    return (
      <JoinForm
        code={code}
        initialName={lastTried?.name ?? initial.name}
        initialPassword={lastTried?.password ?? initial.password}
        error={formError}
        onSubmit={(c) => {
          setFormError('');
          setLastTried(c);
          setCreds(c);
          setAttempt((a) => a + 1);
        }}
      />
    );
  }

  return (
    <LiveRoom
      key={attempt}
      code={code}
      creds={creds}
      onRetry={() => setAttempt((a) => a + 1)}
      onRejected={(reason) => {
        setFormError(rejectMessages[reason]);
        setCreds(null);
      }}
    />
  );
}

function JoinForm({
  code,
  initialName,
  initialPassword,
  error,
  onSubmit,
}: {
  code: string;
  initialName: string;
  initialPassword: string;
  error: string;
  onSubmit: (c: SavedJoin) => void;
}) {
  const [name, setName] = useState(initialName);
  const [password, setPassword] = useState(initialPassword);
  // A QR code or "link with password" already carries the password: no need to show the field.
  const [editPassword, setEditPassword] = useState(!initialPassword || !!error);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    onSubmit({ name: name.trim(), password: password.trim() });
  };

  return (
    <div className="center-page">
      <Wordmark />
      <form className="form-card" onSubmit={submit}>
        <div>
          <p className="field-label">Joining room</p>
          <p className="code-big">{formatCode(code)}</p>
        </div>
        <label className="field">
          <span className="field-label">Your name</span>
          <input
            className="input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={40}
            autoComplete="name"
            autoCapitalize="words"
            enterKeyHint={editPassword ? 'next' : 'go'}
            autoFocus={!initialName}
            required
          />
          <span className="field-hint">The host sees this name next to your answers.</span>
        </label>
        {editPassword ? (
          <label className="field">
            <span className="field-label">Room password</span>
            <input
              className="input code"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              autoFocus={!!initialName && (!initialPassword || !!error)}
              enterKeyHint="go"
              spellCheck={false}
            />
          </label>
        ) : (
          <p className="password-note">
            <Icon name="check" size={16} />
            <span>Password included in your link</span>
            <button type="button" className="btn btn-quiet btn-sm" onClick={() => setEditPassword(true)}>
              Change
            </button>
          </p>
        )}
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        <button className="btn btn-primary btn-lg btn-block" type="submit" disabled={!name.trim()}>
          Join room
        </button>
      </form>
    </div>
  );
}

function LiveRoom({
  code,
  creds,
  onRetry,
  onRejected,
}: {
  code: string;
  creds: SavedJoin;
  onRetry: () => void;
  onRejected: (r: RejectReason) => void;
}) {
  const room = useMemo(() => new ClientRoom(code, creds), [code, creds]);
  const state = useStore(room);

  useEffect(() => {
    room.start();
    return () => room.stop();
  }, [room]);

  useEffect(() => {
    if (state.status !== 'rejected' || !state.reason) return;
    if (state.reason === 'password' || state.reason === 'name') onRejected(state.reason);
  }, [state.status, state.reason, onRejected]);

  useEffect(() => {
    if (state.roomName) document.title = `${state.roomName} | ${APP_NAME}`;
  }, [state.roomName]);

  const [toast, notify] = useToast();
  const [viewingId, setViewingId] = useState<string | null>(null);
  const [showNotes, setShowNotes] = useState(false);
  const roomName = state.roomName || formatCode(code);
  const [saving, save] = useSaveNotes(roomName, state.name, state.notes, notify);

  // Say why a sheet vanished from the timeline.
  const seenRemovals = useRef(state.removedCount);
  useEffect(() => {
    const added = state.removedCount - seenRemovals.current;
    seenRemovals.current = state.removedCount;
    if (added > 0) notify(added === 1 ? 'The host removed a sheet' : `The host removed ${added} sheets`);
  }, [state.removedCount, notify]);

  const liveId = 'itemId' in state.stage ? state.stage.itemId : null;
  const viewing = viewingId && viewingId !== liveId ? state.notes.find((n) => n.itemId === viewingId) : undefined;
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [asking, setAsking] = useState(false);

  // Back after a drop: say what was caught up, and offer to look at it.
  const catchUp = state.catchUp;
  useEffect(() => {
    if (!catchUp) return;
    const n = catchUp.ids.length;
    notify(n === 1 ? 'You missed a sheet while offline. It is in your notes now.' : `You missed ${n} sheets while offline. They are in your notes now.`, {
      label: 'See',
      run: () => setViewingId(catchUp.ids[0]),
    });
  }, [catchUp, notify]);

  const seenDropped = useRef(state.droppedAnswers);
  useEffect(() => {
    if (state.droppedAnswers <= seenDropped.current) return;
    seenDropped.current = state.droppedAnswers;
    notify('Your answer could not be sent: the question closed while you were offline.');
  }, [state.droppedAnswers, notify]);

  // Keep the phone awake while in the room; a locked screen drops the connection.
  useWakeLock(!terminalStatuses.includes(state.status));

  // Something new went live while this person was looking at an earlier sheet.
  const lastLive = useRef(liveId);
  const lookingBack = !!viewing;
  useEffect(() => {
    if (liveId === lastLive.current) return;
    lastLive.current = liveId;
    if (lookingBack && liveId) notify('The host is showing something new', { label: 'Show me', run: () => setViewingId(null) });
  }, [liveId, lookingBack, notify]);

  const notesPage = (title: string, body: string, back?: { label: string; run: () => void }) => (
    <>
      <NotesPage
        roomName={roomName}
        learnerName={state.name}
        notes={state.notes}
        title={title}
        body={body}
        onBack={back?.run}
        backLabel={back?.label}
        onDelete={() => void room.deleteNotes().then(() => notify('Notes deleted from this device'))}
        notify={notify}
      />
      {toast}
    </>
  );

  if (showNotes) {
    return notesPage('Your notes from this room', 'Every sheet you have seen here, kept on this device.', {
      label: 'Back to the room',
      run: () => setShowNotes(false),
    });
  }

  const notice = (
    title: string,
    body: string,
    action?: { label: string; run: () => void },
    busy = false,
  ) => (
    <div className="center-page">
      <Wordmark />
      <div className="form-card notice" role="status">
        {busy && <div className="spinner" aria-hidden="true" />}
        <h1>{title}</h1>
        <p>{body}</p>
        {action && (
          <button className="btn btn-primary" onClick={action.run}>
            {action.label}
          </button>
        )}
        {state.notes.length > 0 && (
          <button className="btn" onClick={() => setShowNotes(true)}>
            Open my notes ({state.notes.length})
          </button>
        )}
      </div>
    </div>
  );

  switch (state.status) {
    case 'connecting':
      return notice(`Connecting to ${formatCode(code)}`, 'This usually takes a second or two.', undefined, true);
    case 'waiting-host':
      return notice(
        'This room is not open right now',
        'It opens as soon as the host starts it. Keep this page open; it keeps trying on its own.',
        undefined,
        true,
      );
    case 'rejected':
      if (state.reason === 'full' || state.reason === 'version') {
        return notice('Could not join', rejectMessages[state.reason], { label: 'Try again', run: onRetry });
      }
      return null;
    case 'replaced':
      return notice('This room is open in another tab', 'You joined from somewhere else on this device.', {
        label: 'Use this tab instead',
        run: onRetry,
      });
    case 'ended':
      if (state.notes.length) {
        return notesPage(
          'The host ended this room',
          'Thanks for joining. Your notes stay on this device for 30 days. Save them as a PDF to keep them for good.',
        );
      }
      return notice('The host ended this room', 'Thanks for joining. You can close this page.', {
        label: `Go to ${APP_NAME}`,
        run: () => navigate('/'),
      });
    case 'error':
      return notice(
        'This browser cannot join rooms',
        'Open the link in a recent Chrome, Safari, Edge or Firefox.',
      );
  }

  const live = state.status === 'joined';
  const current = viewing ?? state.notes.find((n) => n.itemId === liveId);
  return (
    <div className="live">
      <header className="live-bar">
        <h1>{roomName}</h1>
        {live ? <span className="pill pill-ok">Connected</span> : <span className="pill pill-warn">Reconnecting</span>}
        <span className="who">{state.name}</span>
        <button className="btn btn-sm ask-open" onClick={() => setAsking(true)}>
          <Icon name="question" size={15} />
          Ask
        </button>
        <button className="btn btn-quiet btn-sm" onClick={() => setConfirmLeave(true)}>
          Leave
        </button>
      </header>

      <main className="live-stage">
        <div className={`glass${viewing ? ' is-lookback' : ''}`}>
          {viewing ? (
            <div className="lookback">
              <div className="lookback-bar">
                <span>Earlier sheet, shown at {shownAt(viewing.firstShownAt)}</span>
                <button className="btn btn-live btn-sm" onClick={() => setViewingId(null)}>
                  Back to live
                </button>
              </div>
              <Stage
                view={viewing.stage}
                imageUrl={viewing.imageUrl}
                enterKey={`h-${viewing.itemId}`}
                mode="history"
              />
            </div>
          ) : (
            <Stage
              view={state.stage}
              imageUrl={state.imageUrl}
              enterKey={state.stageVersion}
              mode="participant"
              offline={state.status !== 'joined'}
              onAnswer={(value) => (state.stage.kind === 'question' ? room.answer(state.stage.itemId, value) : false)}
            />
          )}
        </div>
      </main>

      <footer className="dock">
        <SignalButtons
          value={current?.signal ?? null}
          disabled={!current}
          onChange={(v) => {
            if (!current) return;
            room.signal(current.itemId, v);
            notify(v === 'lost' ? "Sent anonymously: I'm lost" : v === 'ok' ? 'Sent anonymously: Got it' : 'Mark removed');
          }}
        />
        <Timeline
          notes={state.notes}
          liveId={liveId}
          viewingId={viewing?.itemId ?? null}
          onPick={(id) => setViewingId(id === liveId ? null : id)}
        />
        <div className="dock-actions">
          <button className="btn btn-sm" onClick={() => setShowNotes(true)} disabled={!state.notes.length}>
            All notes
          </button>
          <button className="btn btn-sm btn-primary" onClick={() => void save()} disabled={saving || !state.notes.length}>
            <Icon name="download" size={15} />
            {saving ? 'Saving…' : 'Save PDF'}
          </button>
        </div>
      </footer>
      {asking && (
        <AskModal
          onClose={() => setAsking(false)}
          onSend={(text, anonymous) => {
            const sent = room.ask(text, anonymous);
            setAsking(false);
            notify(sent ? 'Question sent to the host' : "Saved. It sends as soon as you're back online.");
          }}
        />
      )}
      {confirmLeave && (
        <Modal onClose={() => setConfirmLeave(false)} labelledBy="leave-title">
          <h2 id="leave-title">Leave this room?</h2>
          <p>
            You stop getting new sheets. Your notes stay on this device, and you can come back with the same link.
          </p>
          <div className="modal-actions">
            <button className="btn" onClick={() => setConfirmLeave(false)}>
              Stay
            </button>
            <button
              className="btn btn-live"
              onClick={() => {
                room.leave();
                navigate('/');
              }}
            >
              Leave
            </button>
          </div>
        </Modal>
      )}
      {toast}
    </div>
  );
}

/** "Ask the teacher": a short question for the host, anonymous unless they untick it. */
function AskModal({ onSend, onClose }: { onSend: (text: string, anonymous: boolean) => void; onClose: () => void }) {
  const [text, setText] = useState('');
  const [anonymous, setAnonymous] = useState(true);

  const send = (e: FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (t) onSend(t, anonymous);
  };

  return (
    <Modal onClose={onClose} labelledBy="ask-title">
      <form className="ask-form" onSubmit={send}>
        <h2 id="ask-title">Ask the teacher</h2>
        <label className="sr-only" htmlFor="ask-text">
          Your question
        </label>
        <textarea
          id="ask-text"
          className="textarea"
          rows={3}
          maxLength={300}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="What would you like to ask?"
          enterKeyHint="send"
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            e.currentTarget.form?.requestSubmit();
          }}
        />
        <label className="check">
          <input type="checkbox" checked={anonymous} onChange={(e) => setAnonymous(e.target.checked)} />
          Send without my name
        </label>
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={!text.trim()}>
            Send question
          </button>
        </div>
      </form>
    </Modal>
  );
}
