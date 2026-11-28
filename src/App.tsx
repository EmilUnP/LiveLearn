import { useEffect } from 'react';
import { HostPage } from './host/HostPage';
import { JoinPage } from './client/JoinPage';
import { Home } from './Home';
import { normalizeCode } from './lib/ids';
import { APP_NAME } from './lib/config';
import { usePathname } from './router';

export function App() {
  const path = usePathname();
  const roomMatch = path.match(/^\/r\/([A-Za-z0-9-]+)\/?$/);

  useEffect(() => {
    if (!roomMatch && path !== '/host') document.title = APP_NAME;
  }, [path, roomMatch]);

  if (path === '/host' || path === '/host/') return <HostPage />;
  if (roomMatch) return <JoinPage key={roomMatch[1]} code={normalizeCode(roomMatch[1])} />;
  return <Home />;
}
