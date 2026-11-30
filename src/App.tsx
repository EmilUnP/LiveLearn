import { Analytics } from '@vercel/analytics/react';
import { lazy, Suspense } from 'react';
import { Home } from './Home';
import { normalizeCode } from './lib/ids';
import { usePathname } from './router';

// Each side loads only its own code: a learner's phone never downloads the host
// console, and the home page needs neither.
const HostPage = lazy(() => import('./host/HostPage').then((m) => ({ default: m.HostPage })));
const PresentPage = lazy(() => import('./host/PresentPage').then((m) => ({ default: m.PresentPage })));
const JoinPage = lazy(() => import('./client/JoinPage').then((m) => ({ default: m.JoinPage })));
const PrivacyPage = lazy(() => import('./PrivacyPage').then((m) => ({ default: m.PrivacyPage })));

export function App() {
  const path = usePathname().replace(/(.)\/$/, '$1');
  const roomMatch = path.match(/^\/r\/([A-Za-z0-9-]+)$/);

  // Each page sets its own title.
  let page = <Home />;
  if (path === '/host') page = <HostPage />;
  else if (path === '/present') page = <PresentPage />;
  else if (path === '/privacy') page = <PrivacyPage />;
  else if (roomMatch) page = <JoinPage key={roomMatch[1]} code={normalizeCode(roomMatch[1])} />;

  return (
    <>
      <Suspense fallback={<PageLoading />}>{page}</Suspense>
      <Analytics
        beforeSend={(event) => ({
          ...event,
          // Count the page without the room code, and never send what follows "#":
          // shared join links carry the room password there (#k=...).
          url: event.url.replace(/#.*$/, '').replace(/\/r\/[^/?#]+/g, '/r/[code]'),
        })}
      />
    </>
  );
}

function PageLoading() {
  return (
    <div className="page-loading" role="status">
      <div className="spinner" aria-hidden="true" />
      <span className="sr-only">Loading</span>
    </div>
  );
}
