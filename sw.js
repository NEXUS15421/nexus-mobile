const CACHE = "nexus-mobile-reader-v1";
const assets = ["index.html","reader.css","reader.js","manifest.webmanifest","icon.svg"]
  .map(name => new URL(name, self.registration.scope).href);
self.addEventListener("install", event => event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(assets))));
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;
  const url = event.request.mode === "navigate" && event.request.url === self.registration.scope
    ? assets[0] : event.request.url;
  if (assets.includes(url)) event.respondWith(fetch(event.request).catch(()=>caches.match(url)));
});
