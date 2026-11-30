import { useEffect } from 'react';
import { SiteFooter } from './Home';
import { APP_NAME, FEEDBACK_URL } from './lib/config';
import { Wordmark } from './ui';

/** Plain-language privacy page. Keep it in step with what the app really does. */
export function PrivacyPage() {
  useEffect(() => {
    document.title = `Privacy | ${APP_NAME}`;
    window.scrollTo(0, 0);
  }, []);

  return (
    <div className="doc-page">
      <header className="home-top">
        <Wordmark />
      </header>
      <main className="doc">
        <h1>Privacy</h1>
        <p className="doc-lede">
          {APP_NAME} has no accounts and no server that stores lessons. Here is what is kept, where, and for how long.
        </p>

        <h2>On the host's computer</h2>
        <p>
          The room (its name, code and password), the sheets you show, the answers people give and the list of who
          joined are kept only in the browser you run the room from. Nothing of it is uploaded to us. Ending the room
          deletes all of it from that browser, so download the results first if you want to keep them.
        </p>

        <h2>On learners' devices</h2>
        <p>
          Each learner's notes (the sheets they saw, their own answers and their "I'm lost" / "Got it" marks) are kept
          only on their own device, for 30 days or until they delete them. The name they type is shown to the host
          next to their answers. "I'm lost" and "Got it" are anonymous: the host only sees how many people chose each.
        </p>

        <h2>How devices connect</h2>
        <p>
          Sheets and answers travel straight from the host's computer to each device, encrypted on the way. To find
          each other, devices use a public connection service (PeerJS). When a network blocks direct connections, the
          encrypted traffic can pass through a relay server. These services pass data along; they do not keep your
          lessons.
        </p>

        <h2>Visit counts</h2>
        <p>
          We count page visits with Vercel Web Analytics to see how the site is used. It sets no cookies and does not
          identify you. Room codes and passwords are removed before anything is counted.
        </p>

        <h2>Hosting</h2>
        <p>The website itself is served by Vercel.</p>

        {FEEDBACK_URL && (
          <>
            <h2>Questions</h2>
            <p>
              <a href={FEEDBACK_URL} target="_blank" rel="noreferrer">
                Get in touch
              </a>{' '}
              about anything on this page.
            </p>
          </>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}
