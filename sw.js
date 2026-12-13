/* Veldheer — service worker: de app werkt ook zonder internet (alleen spelen).
   Eigen bestanden: eerst het netwerk (zodat updates meteen binnenkomen), anders de kopie.
   Bibliotheken van andere sites (Three.js, lettertypes, Firebase): eerst de kopie. */
const CACHE = 'veldheer-v3-1';
const SHELL = ['./', 'index.html', 'engine.js', 'scene.js', 'ui.js', 'net.js', 'mp.js', 'config.js', 'manifest.webmanifest', 'icon.svg'];
const LIBS = ['https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js'];
const LIB_HOSTS = ['cdnjs.cloudflare.com', 'www.gstatic.com', 'fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await c.addAll(SHELL).catch(() => {});
    for (const u of LIBS) { try { await c.add(new Request(u, { mode: 'cors' })); } catch (err) { /* later */ } }
    self.skipWaiting();
  })());
});
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE && k.startsWith('veldheer-')) await caches.delete(k);
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === self.location.origin) {
    e.respondWith((async () => {
      const c = await caches.open(CACHE);
      try {
        const res = await fetch(req, { cache: 'no-cache' });
        if (res && res.ok) c.put(req, res.clone());
        return res;
      } catch (err) {
        return (await c.match(req, { ignoreSearch: true })) || (await c.match('index.html')) || Response.error();
      }
    })());
    return;
  }
  if (!LIB_HOSTS.includes(url.hostname)) return; // database en inloggen: nooit via de cache
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    const hit = await c.match(req);
    const net = fetch(req).then(res => { if (res && (res.ok || res.type === 'opaque')) c.put(req, res.clone()); return res; }).catch(() => null);
    return hit || (await net) || Response.error();
  })());
});
