import type { PeerOptions } from 'peerjs';

export const APP_NAME = 'LiveLearn';
export const MAX_PARTICIPANTS = 60;

/** Where "Send feedback" goes (a form, or a mailto: link). The link is hidden when unset. */
export const FEEDBACK_URL = ((import.meta.env.VITE_FEEDBACK_URL as string | undefined) ?? '').trim();

const PEER_PREFIX = 'livelearn-v1-';

/** The host's peer id is derived from the room code, so the link is all anyone needs. */
export const hostPeerId = (code: string) => PEER_PREFIX + code.toLowerCase();

export function peerOptions(): PeerOptions {
  const env = import.meta.env;
  const options: PeerOptions = { debug: 1 };
  if (env.VITE_PEER_HOST) {
    options.host = env.VITE_PEER_HOST;
    options.port = Number(env.VITE_PEER_PORT || 443);
    options.path = env.VITE_PEER_PATH || '/';
    options.secure = env.VITE_PEER_SECURE !== 'false';
  }
  if (env.VITE_ICE_SERVERS) {
    try {
      options.config = { iceServers: JSON.parse(env.VITE_ICE_SERVERS) };
    } catch {
      console.warn('VITE_ICE_SERVERS is not valid JSON; using the defaults.');
    }
  }
  return options;
}

/**
 * Where learners open the room. Usually this page's own address, but when the host runs
 * the app on their laptop (start-livelearn.bat) and opens it at localhost, phones need the
 * laptop's Wi-Fi address instead, which the script passes in as VITE_JOIN_ORIGIN.
 */
function joinOrigin(): string {
  const configured = (import.meta.env.VITE_JOIN_ORIGIN as string | undefined)?.trim().replace(/\/+$/, '');
  return configured || window.location.origin;
}

export function joinUrl(code: string, password?: string): string {
  const base = `${joinOrigin()}/r/${code}`;
  return password ? `${base}#k=${encodeURIComponent(password)}` : base;
}
