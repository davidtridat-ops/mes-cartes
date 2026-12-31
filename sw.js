// Sert l'app depuis le cache. À chaque mise à jour de l'app, augmenter VERSION :
// tous les fichiers sont alors repris ensemble, et la nouvelle version s'affiche à l'ouverture suivante.
const VERSION = 2;
const CACHE = 'mes-cartes-v' + VERSION;
const FILES = ['./', 'style.css', 'app.js', 'manifest.webmanifest', 'icon-180.png', 'icon-512.png', 'vendor/zxing.js', 'vendor/zxing_full.wasm'];
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))); });
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n.startsWith('mes-cartes-') && n !== CACHE).map(n => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  const key = e.request.mode === 'navigate' ? './' : e.request;
  e.respondWith(caches.open(CACHE).then(c => c.match(key)).then(r => r || fetch(e.request)));
});
