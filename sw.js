/* Service worker: cacheia só os arquivos estáticos (HTML/CSS/JS).
   Os DADOS nunca passam por aqui — ficam no Firebase Realtime Database.
   firebase-config.js NÃO é cacheado: se você trocar a configuração,
   a nova versão precisa chegar na hora. */
const CACHE = 'upe-fazendinha-firebase-v1';
const ASSETS = ['./', './index.html', './style.css', './app.js', './logic.js', './manifest.json', './icon.svg', './furnace-types.json', './discharge-seed.json'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).catch(() => {})); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))); self.clients.claim(); });
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (url.hostname.includes('firebase') || url.hostname.includes('googleapis') || url.pathname.endsWith('firebase-config.js')) return; // Firebase e config: sempre da rede
  if (e.request.method !== 'GET') return;
  e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)).catch(() => {}); }
    return res;
  }).catch(() => caches.match('./index.html'))));
});
