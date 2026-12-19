// Keeps the installed app up to date: finds a new version, and switches to it when asked.

const CHECK_EVERY_MS = 60 * 60 * 1000;

/** Calls `onReady` when a new version has been fetched and is waiting. */
export function watchForUpdates(onReady: (use: () => void) => void): () => void {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return () => {};
  let stopped = false;
  let asked = false;
  let stop = () => {};

  const offer = (waiting: ServiceWorker) =>
    onReady(() => {
      asked = true;
      waiting.postMessage("use-new-version");
    });
  // The new version has taken over: load its page.
  const onChange = () => asked && window.location.reload();
  navigator.serviceWorker.addEventListener("controllerchange", onChange);

  navigator.serviceWorker
    .register("/sw.js")
    .then((registration) => {
      if (stopped) return;
      // With nothing in charge yet this is the first visit, not an update.
      const isUpdate = () => navigator.serviceWorker.controller !== null;
      if (registration.waiting && isUpdate()) offer(registration.waiting);
      const onFound = () => {
        const next = registration.installing;
        next?.addEventListener("statechange", () => next.state === "installed" && isUpdate() && offer(next));
      };
      registration.addEventListener("updatefound", onFound);
      let last = Date.now();
      const check = () => {
        if (document.hidden || Date.now() - last < CHECK_EVERY_MS) return;
        last = Date.now();
        registration.update().catch(() => {});
      };
      const timer = window.setInterval(check, CHECK_EVERY_MS);
      document.addEventListener("visibilitychange", check);
      stop = () => {
        registration.removeEventListener("updatefound", onFound);
        window.clearInterval(timer);
        document.removeEventListener("visibilitychange", check);
      };
    })
    .catch(() => {}); // Private browsing, or an old browser: Pots still works.

  return () => {
    stopped = true;
    navigator.serviceWorker.removeEventListener("controllerchange", onChange);
    stop();
  };
}
