// goldset service worker.
// - The shell and /lib/ are network-first, with the last copy as the offline fallback,
//   and so are task pages (/t/<id>/ and /t/<id>/ui/): updates arrive, but they still open offline.
// - Task data (/t/<id>/data/) is cache-first: a data file never changes under the same name.
// - /api/ is never cached.
const SHELL = "goldset-shell-v1";
const DATA = "goldset-data-v1";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (![SHELL, DATA].includes(k)) await caches.delete(k);
  await self.clients.claim();
})()));

async function networkFirst(request) {
  try {
    const resp = await fetch(request);
    if (resp.ok) { const copy = resp.clone(); caches.open(SHELL).then((c) => c.put(request, copy)); }
    return resp;
  } catch (e) {
    const hit = await caches.match(request, { ignoreSearch: true });
    if (hit) return hit;
    throw e;
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(DATA);
  const hit = await cache.match(request);
  if (hit) return hit;
  const resp = await fetch(request);
  if (resp.status === 200) cache.put(request, resp.clone());   // not 206 partials
  return resp;
}

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin || e.request.method !== "GET") return;
  const p = url.pathname;
  if (p.startsWith("/api/") || p === "/health") return;
  if (/^\/t\/[^/]+\/data\//.test(p)) {
    // Media requests with a Range header go straight to the network (Safari's player).
    if (e.request.headers.has("range")) return;
    e.respondWith(cacheFirst(e.request));
  } else {
    e.respondWith(networkFirst(e.request));
  }
});
