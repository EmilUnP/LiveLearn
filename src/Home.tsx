import { useEffect, useState, type FormEvent } from 'react';
import { APP_NAME, FEEDBACK_URL, MAX_PARTICIPANTS } from './lib/config';
import { loadHostConfig } from './lib/hostConfig';
import { formatCode, isValidCode, normalizeCode } from './lib/ids';
import { navigate } from './router';
import { Wordmark } from './ui';

export function Home() {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const saved = loadHostConfig();

  useEffect(() => {
    document.title = `${APP_NAME}: live lessons on everyone's phone`;
  }, []);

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

      <section className="home-section" aria-labelledby="how-title">
        <h2 id="how-title" className="home-h2">
          How it works
        </h2>
        <ol className="home-steps">
          <li>
            <span className="home-step-num" aria-hidden="true">
              1
            </span>
            <h3>Open a room on your laptop</h3>
            <p>Give it a name. You get a link, a QR code and a short password.</p>
          </li>
          <li>
            <span className="home-step-num" aria-hidden="true">
              2
            </span>
            <h3>Everyone joins on their phone</h3>
            <p>They scan the QR code and type their name. No app to install, no account.</p>
          </li>
          <li>
            <span className="home-step-num" aria-hidden="true">
              3
            </span>
            <h3>Show what you need, when you need it</h3>
            <p>
              Paste a screenshot, share your screen, drop a picture or ask a question. It is on every phone at once,
              and answers come straight back to you.
            </p>
          </li>
        </ol>
        <ul className="home-points">
          <li>
            <strong>Nothing to prepare.</strong> Teach from whatever is already on your screen.
          </li>
          <li>
            <strong>Private by design.</strong> No accounts. Lessons stay on your laptop, notes stay on each phone.
          </li>
          <li>
            <strong>Free.</strong> Works on any phone, tablet or laptop with a browser.
          </li>
        </ul>
      </section>

      <section className="home-section" aria-labelledby="faq-title">
        <h2 id="faq-title" className="home-h2">
          Questions
        </h2>
        <div className="home-faq">
          {FAQ.map(([q, a]) => (
            <details key={q}>
              <summary>{q}</summary>
              <p>{a}</p>
            </details>
          ))}
        </div>
      </section>

      <SiteFooter />
    </div>
  );
}

const FAQ: [string, string][] = [
  [
    'What do learners need?',
    'A phone, tablet or laptop with a recent browser and internet. No app and no sign-up: they scan the QR code or open the link and type their name.',
  ],
  ['How many people can join?', `Up to ${MAX_PARTICIPANTS} at a time in one room.`],
  [
    'Can I show it on a projector?',
    'Yes. Press "Projector view" in your room and drag the window to the projector. It shows the QR code to join until you show something, then the live sheet, big. Your console with names and answers stays on your laptop.',
  ],
  [
    'Where are my lessons stored?',
    'Only in the browser on your laptop. Nothing is kept on a server. Ending the room deletes it, so download the results first if you want to keep the answers. Learners keep their own notes on their phone and can save them as a PDF.',
  ],
  [
    "What if someone's connection drops?",
    'They reconnect on their own, and any sheets they missed while away are added to their notes.',
  ],
  [
    'Does it cost anything?',
    'No. It is free to use.',
  ],
];

/** Footer shared by the home and privacy pages. */
export function SiteFooter() {
  return (
    <footer className="site-foot">
      <span>
        {APP_NAME}, free for teachers and trainers
      </span>
      <a
        href="/privacy"
        onClick={(e) => {
          e.preventDefault();
          navigate('/privacy');
        }}
      >
        Privacy
      </a>
      {FEEDBACK_URL && (
        <a href={FEEDBACK_URL} target="_blank" rel="noreferrer">
          Send feedback
        </a>
      )}
    </footer>
  );
}
