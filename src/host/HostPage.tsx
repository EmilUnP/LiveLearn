import { useEffect, useState, type FormEvent } from 'react';
import { APP_NAME } from '../lib/config';
import { randomCode, randomPassword } from '../lib/ids';
import { navigate } from '../router';
import { Wordmark } from '../ui';
import { HostConsole } from './HostConsole';
import { loadHostConfig, saveHostConfig, type RoomConfig } from './HostRoom';

export function HostPage() {
  const [config, setConfig] = useState<RoomConfig | null>(loadHostConfig);
  // "Start a new room" on the home page links to /host?new: end the saved room first,
  // then go straight to a fresh one.
  const [startingNew, setStartingNew] = useState(() => new URLSearchParams(window.location.search).has('new'));
  useEffect(() => {
    if (window.location.search) window.history.replaceState(null, '', '/host');
  }, []);

  if (!config) {
    return (
      <CreateRoom
        onCreate={(c) => {
          saveHostConfig(c);
          setStartingNew(false);
          setConfig(c);
        }}
      />
    );
  }
  return (
    <HostConsole
      key={config.code}
      config={config}
      startingNew={startingNew}
      onKeepRoom={() => setStartingNew(false)}
      onEnded={() => {
        setConfig(null);
        if (!startingNew) navigate('/');
      }}
    />
  );
}

function CreateRoom({ onCreate }: { onCreate: (c: RoomConfig) => void }) {
  const [name, setName] = useState('');
  const [password, setPassword] = useState(randomPassword);

  useEffect(() => {
    document.title = `Start a room | ${APP_NAME}`;
  }, []);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !password.trim()) return;
    onCreate({ code: randomCode(), name: name.trim(), password: password.trim(), createdAt: Date.now() });
  };

  return (
    <div className="center-page">
      <Wordmark />
      <form className="form-card" onSubmit={submit}>
        <h1>Start a room</h1>
        <p className="lede">This computer runs the room. Keep this tab open while you teach.</p>
        <label className="field">
          <span className="field-label">Room name</span>
          <input
            className="input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Biology, week 3"
            maxLength={60}
            autoFocus
            required
          />
        </label>
        <label className="field">
          <span className="field-label">Password</span>
          <input
            className="input code"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            maxLength={40}
            autoComplete="off"
            spellCheck={false}
            required
          />
          <span className="field-hint">People type this once to get in. Short is fine.</span>
        </label>
        <button className="btn btn-primary btn-lg btn-block" type="submit" disabled={!name.trim() || !password.trim()}>
          Open room
        </button>
      </form>
    </div>
  );
}
