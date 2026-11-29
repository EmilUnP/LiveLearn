import { useState, type FormEvent } from 'react';
import { loadHostConfig } from './lib/hostConfig';
import { formatCode, isValidCode, normalizeCode } from './lib/ids';
import { navigate } from './router';
import { Wordmark } from './ui';

export function Home() {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const saved = loadHostConfig();

  const join = (e: FormEvent) => {
    e.preventDefault();
    const c = normalizeCode(code);
    if (!isValidCode(c)) {
      setError('Room codes have 6 letters and numbers, like K7M Q2P.');
      return;
    }
    navigate(`/r/${c}`);
  };

  return (
    <div className="home">
      <header className="home-top">
        <Wordmark />
      </header>

      <main className="home-main">
        <section>
          <h1 className="home-title">Teach from whatever is on your screen.</h1>
          <p className="home-lede">
            Open a room, share the link, and put any picture, screenshot or question on everyone's device the moment
            you need it. Nothing to prepare, no slides to build first.
          </p>

          <div className="home-actions">
            <button className="btn btn-primary btn-lg" onClick={() => navigate('/host')}>
              {saved ? 'Open my room' : 'Start a room'}
            </button>
            <form className="field" onSubmit={join} noValidate>
              <label className="field-label" htmlFor="home-code">
                Have a code? Join a room
              </label>
              <div className="home-join">
                <input
                  id="home-code"
                  className="input code"
                  value={code}
                  onChange={(e) => {
                    setCode(e.target.value);
                    setError('');
                  }}
                  placeholder="K7M Q2P"
                  autoComplete="off"
                  autoCapitalize="characters"
                  autoCorrect="off"
                  enterKeyHint="go"
                  spellCheck={false}
                  maxLength={9}
                  aria-describedby={error ? 'home-code-error' : undefined}
                />
                <button className="btn btn-lg" type="submit">
                  Join
                </button>
              </div>
              {error && (
                <p id="home-code-error" className="error-text">
                  {error}
                </p>
              )}
            </form>
          </div>

          {saved && (
            <p className="home-resume">
              Your room “{saved.name}” (code <span className="code">{formatCode(saved.code)}</span>) is still open on
              this computer. Opening it keeps the same code and password.{' '}
              <a
                href="/host?new"
                onClick={(e) => {
                  e.preventDefault();
                  navigate('/host?new');
                }}
              >
                Start a new room
              </a>
            </p>
          )}
        </section>

        <div className="mirror" aria-hidden="true">
          <div className="mirror-glass">
            <span className="pill pill-live mirror-tag">Live</span>
            <div className="mirror-sheet">
              <div className="mirror-q" />
              <div className="mirror-q short" />
            </div>
            <div className="mirror-sheet">
              <div className="mirror-opt">
                <span />
                <span />
              </div>
              <div className="mirror-opt">
                <span />
                <span />
              </div>
              <div className="mirror-opt">
                <span />
                <span />
              </div>
            </div>
          </div>
          <div className="mirror-phones">
            {[0, 1, 2].map((n) => (
              <div className="mirror-phone" key={n}>
                <div className="mirror-phone-screen">
                  <i />
                  <i />
                  <b className={n === 1 ? 'on' : undefined} />
                  <b className={n === 0 ? 'on' : undefined} />
                  <b className={n === 2 ? 'on' : undefined} />
                </div>
              </div>
            ))}
          </div>
        </div>
      </main>
    </div>
  );
}
