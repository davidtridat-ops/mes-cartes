// Sert l'app depuis le cache. À chaque mise à jour de l'app, augmenter VERSION :
// tous les fichiers sont alors repris ensemble, et l'app propose d'afficher la nouvelle version.
const VERSION = 6;
const CACHE = 'mes-cartes-v' + VERSION;
const FILES = ['./', 'style.css', 'app.js', 'manifest.webmanifest', 'icon-180.png', 'icon-512.png', 'vendor/zxing.js', 'vendor/zxing_full.wasm'];
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))); });
self.addEventListener('activate', e => e.waitUntil((async () => {
  const old = (await caches.keys()).filter(n => n.startsWith('mes-cartes-') && n !== CACHE);
  await Promise.all(old.map(n => caches.delete(n)));
  await self.clients.claim();
  // Les versions 1 à 3 pouvaient rester affichées : on recharge la page une fois. Sans attendre la fin, sinon l'activation se bloque.
  if (old.some(n => /-v[123]$/.test(n))) for (const c of await self.clients.matchAll({ type: 'window' })) c.navigate(c.url).catch(() => {});
})()));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  const key = e.request.mode === 'navigate' ? './' : e.request;
  e.respondWith(caches.open(CACHE).then(c => c.match(key)).then(r => r || fetch(e.request)));
});
