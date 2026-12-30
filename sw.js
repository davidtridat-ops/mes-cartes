// Sert l'app depuis le cache, puis la met à jour en arrière-plan.
const CACHE = 'mes-cartes-v1';
const FILES = ['./', 'style.css', 'app.js', 'manifest.webmanifest', 'icon-180.png', 'icon-512.png', 'vendor/zxing.js', 'vendor/zxing_full.wasm'];
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES))); });
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n.startsWith('mes-cartes-') && n !== CACHE).map(n => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  const key = e.request.mode === 'navigate' ? './' : e.request;
  const cached = caches.open(CACHE).then(c => c.match(key));
  const fresh = fetch(e.request, { cache: 'no-cache' }).then(async r => { if (r.ok) await (await caches.open(CACHE)).put(key, r.clone()); return r; });
  e.waitUntil(fresh.catch(() => {}));
  e.respondWith(cached.then(r => r || fresh));
});
