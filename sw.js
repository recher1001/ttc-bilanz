// Offline-Unterstützung: App-Dateien aus dem Cache, Daten immer zuerst frisch aus dem Netz.
const CACHE = "ttc-bilanz-v17";
const SHELL = ["./", "index.html", "style.css?v=17", "app.js?v=17", "logo.png", "manifest.webmanifest", "fx.js?v=17", "fonts/chakra-600.woff2", "fonts/chakra-700.woff2"];
self.addEventListener("install", (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener("activate", (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  const key = url.pathname.includes("/data/") ? url.origin + url.pathname : e.request;
  e.respondWith(fetch(e.request, { cache: "no-cache" }).then((r) => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(key, copy)); }
    return r;
  }).catch(() => caches.match(key)));
});
