import { useEffect, useRef } from "react";
import { SIGNED_OUT } from "../api/request";

const INTERVAL_MS = 5000;

/**
 * Calls `onChange` when data changes anywhere (another device, the phone, a
 * bank sync): polls /api/changes every few seconds while the tab is visible,
 * and straight away when it becomes visible again. While `paused` (editing,
 * a dialog open) it waits, then reloads once it's no longer paused.
 */
export function useLiveRefresh(onChange: () => void, paused = false): void {
  const seen = useRef<string | null>(null);
  const callback = useRef(onChange);
  callback.current = onChange;
  const isPaused = useRef(paused);
  isPaused.current = paused;

  useEffect(() => {
    let stopped = false;
    const check = async () => {
      if (document.hidden) return;
      try {
        const res = await fetch("/api/changes");
        if (res.status === 401) window.dispatchEvent(new Event(SIGNED_OUT));
        if (!res.ok || stopped) return;
        const { version } = (await res.json()) as { version: string };
        if (seen.current === null) {
          seen.current = version;
        } else if (version !== seen.current && !isPaused.current) {
          seen.current = version;
          callback.current();
        }
      } catch {
        // Offline or the server is restarting: try again next time.
      }
    };
    check();
    const timer = window.setInterval(check, INTERVAL_MS);
    const onVisible = () => !document.hidden && check();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
}
