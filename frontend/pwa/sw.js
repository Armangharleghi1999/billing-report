// Pots' service worker: keeps the app's own files, so it opens quickly and when there's no signal.
// It never keeps anything from /api: no payments are stored outside the server.
//
// The build (pwa/plugin.ts) puts `VERSION` and `FILES` in front of this file.

const CACHE = `pots-${VERSION}`;
// Served by the server itself, not part of the web app.
const NOT_THE_APP = ["/api/", "/docs", "/redoc", "/openapi.json"];

self.addEventListener("install", (event) => {
  // Fetched past the browser's own cache, so a new version never mixes with old files.
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES.map((f) => new Request(f, { cache: "reload" })))));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((n) => n.startsWith("pots-") && n !== CACHE).map((n) => caches.delete(n))))
      .then(() => self.clients.claim())
  );
});

// A new version waits until the person presses Reload, so a page never changes under them.
self.addEventListener("message", (event) => {
  if (event.data === "use-new-version") self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (NOT_THE_APP.some((path) => url.pathname.startsWith(path))) return;
  // Every page is the same file; the address decides what it shows.
  const file = request.mode === "navigate" ? "/index.html" : url.pathname;
  if (!FILES.includes(file)) return;
  event.respondWith(caches.open(CACHE).then(async (cache) => (await cache.match(file)) ?? fetch(request)));
});
