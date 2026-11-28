import { useEffect } from 'react';

/**
 * Keeps the screen on while `active`. A phone that dims and locks mid-lesson drops out of
 * the room, and a laptop that sleeps closes the room for everyone. Browsers drop the lock
 * whenever the tab is hidden, so it is asked for again each time the page is shown.
 * Does nothing where the Screen Wake Lock API is missing or refused (e.g. battery saver).
 */
export function useWakeLock(active: boolean): void {
  useEffect(() => {
    if (!active || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let cancelled = false;

    const request = async () => {
      if (cancelled || document.visibilityState !== 'visible' || (lock && !lock.released)) return;
      try {
        const next = await navigator.wakeLock.request('screen');
        if (cancelled) void next.release().catch(() => undefined);
        else lock = next;
      } catch {
        // Not allowed right now. The next visibility change tries again.
      }
    };

    void request();
    document.addEventListener('visibilitychange', request);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', request);
      void lock?.release().catch(() => undefined);
    };
  }, [active]);
}
