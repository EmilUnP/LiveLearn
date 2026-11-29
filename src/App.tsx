import { Analytics } from '@vercel/analytics/react';
import { lazy, Suspense, useEffect } from 'react';
import { Home } from './Home';
import { APP_NAME } from './lib/config';
import { normalizeCode } from './lib/ids';
import { usePathname } from './router';

// Each side loads only its own code: a learner's phone never downloads the host
// console, and the home page needs neither.
const HostPage = lazy(() => import('./host/HostPage').then((m) => ({ default: m.HostPage })));
const JoinPage = lazy(() => import('./client/JoinPage').then((m) => ({ default: m.JoinPage })));

export function App() {
  const path = usePathname();
  const roomMatch = path.match(/^\/r\/([A-Za-z0-9-]+)\/?$/);

  useEffect(() => {
    if (!roomMatch && path !== '/host') document.title = APP_NAME;
  }, [path, roomMatch]);

  let page = <Home />;
  if (path === '/host' || path === '/host/') page = <HostPage />;
  else if (roomMatch) page = <JoinPage key={roomMatch[1]} code={normalizeCode(roomMatch[1])} />;

  return (
    <>
      <Suspense fallback={<PageLoading />}>{page}</Suspense>
      <Analytics
        beforeSend={(event) => ({
          ...event,
          // Room codes are the join secret; count the page without storing them.
          url: event.url.replace(/\/r\/[^/?#]+/g, '/r/[code]'),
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
