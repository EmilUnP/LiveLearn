import { useState, type FormEvent } from 'react';
import { randomCode, randomPassword } from '../lib/ids';
import { navigate } from '../router';
import { Wordmark } from '../ui';
import { HostConsole } from './HostConsole';
import { loadHostConfig, saveHostConfig, type RoomConfig } from './HostRoom';

export function HostPage() {
  const [config, setConfig] = useState<RoomConfig | null>(loadHostConfig);

  if (!config) {
    return (
      <CreateRoom
        onCreate={(c) => {
          saveHostConfig(c);
          setConfig(c);
        }}
      />
    );
  }
  return (
    <HostConsole
      key={config.code}
      config={config}
      onEnded={() => {
        setConfig(null);
        navigate('/');
      }}
    />
  );
}

function CreateRoom({ onCreate }: { onCreate: (c: RoomConfig) => void }) {
  const [name, setName] = useState('');
  const [password, setPassword] = useState(randomPassword);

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
