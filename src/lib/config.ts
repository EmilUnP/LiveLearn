import type { PeerOptions } from 'peerjs';

export const APP_NAME = 'LiveLearn';
export const MAX_PARTICIPANTS = 60;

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

export function joinUrl(code: string, password?: string): string {
  const base = `${window.location.origin}/r/${code}`;
  return password ? `${base}#k=${encodeURIComponent(password)}` : base;
}
