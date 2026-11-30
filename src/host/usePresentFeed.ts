import { useEffect, useRef } from 'react';
import { joinUrl } from '../lib/config';
import {
  PRESENT_CHANNEL,
  presentSupported,
  type PresentState,
  type ToHost,
  type ToPresenter,
} from '../lib/presentFeed';
import { buildStage, type HostState } from './HostRoom';

/**
 * Keeps any open projector window (/present) in step with the room: what is on
 * screen, the join details, and how many are here and have answered. Pictures go
 * over once each; the projector asks again if it missed one.
 */
export function usePresentFeed(state: HostState): void {
  const channel = useRef<BroadcastChannel | null>(null);
  const sentImages = useRef(new Set<string>());
  const lastSent = useRef('');
  const latest = useRef(state);
  latest.current = state;

  const post = (msg: ToPresenter) => channel.current?.postMessage(msg);

  const sendImage = (imageId: string) => {
    const item = latest.current.items.find((i) => i.kind === 'image' && i.imageId === imageId);
    if (item?.kind !== 'image') return;
    post({ t: 'image', imageId, dataUrl: item.dataUrl });
    sentImages.current.add(imageId);
  };

  const sendState = (force = false) => {
    const s = latest.current;
    const live = s.items.find((i) => i.id === s.liveId) ?? null;
    const stage = buildStage(live, s.answers, null);
    if (stage.kind === 'image' && !sentImages.current.has(stage.imageId)) sendImage(stage.imageId);
    const { code, name, password } = s.config;
    const msg: PresentState = {
      t: 'state',
      room: { name, code, password, joinUrl: joinUrl(code), joinUrlWithPassword: joinUrl(code, password) },
      stage,
      online: s.participants.filter((p) => p.online).length,
      answered: live?.kind === 'question' ? Object.keys(s.answers[live.id] ?? {}).length : null,
    };
    const json = JSON.stringify(msg);
    if (!force && json === lastSent.current) return;
    lastSent.current = json;
    post(msg);
  };

  useEffect(() => {
    if (!presentSupported()) return;
    const ch = new BroadcastChannel(PRESENT_CHANNEL);
    channel.current = ch;
    ch.onmessage = (e: MessageEvent<ToHost>) => {
      const m = e.data;
      if (m?.t === 'hello') {
        sentImages.current.clear();
        sendState(true);
      } else if (m?.t === 'need' && typeof m.imageId === 'string') {
        sendImage(m.imageId);
      }
    };
    const bye = () => ch.postMessage({ t: 'bye' } satisfies ToPresenter);
    window.addEventListener('pagehide', bye);
    // A projector window that is already open picks the room up straight away.
    sendState(true);
    return () => {
      window.removeEventListener('pagehide', bye);
      bye();
      ch.close();
      channel.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- helpers read the latest state through refs
  }, []);

  useEffect(() => {
    sendState();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
}
