const CACHE = "nexus-mobile-reader-v29-youtube-translation";
const assets = ["index.html","reader.css","reader.js","organizer.js","notices.js","drive.js","manifest.webmanifest","icon.svg"].map(name=>new URL(name,self.registration.scope).href);
self.addEventListener("install",event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(assets)).then(()=>self.skipWaiting())));
self.addEventListener("activate",event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith("nexus-mobile-reader-")&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener("fetch",event=>{
 if(event.request.method!=="GET"||new URL(event.request.url).origin!==self.location.origin)return;
 const url=event.request.mode==="navigate"&&event.request.url===self.registration.scope?assets[0]:event.request.url;
 if(assets.includes(url))event.respondWith(fetch(event.request).then(response=>{if(response.ok){const copy=response.clone();event.waitUntil(caches.open(CACHE).then(cache=>cache.put(url,copy)));}return response;}).catch(()=>caches.match(url)));
});
