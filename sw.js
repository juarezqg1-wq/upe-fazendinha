/* Service worker: cacheia só os arquivos estáticos (HTML/CSS/JS).
   Os DADOS nunca passam por aqui — ficam no Firebase Realtime Database.
   firebase-config.js NÃO é cacheado: se você trocar a configuração,
   a nova versão precisa chegar na hora.
   v2: o app shell (index.html, CSS e JS do painel) é buscado NA REDE
   primeiro, com fallback para o cache só quando offline — assim uma
   atualização publicada (ex.: o botão Configurações) chega no celular
   sem precisar limpar o cache. Só os dados estáticos continuam
   cache-first. */
const CACHE = 'upe-fazendinha-firebase-v3';
const SHELL = ['./', './index.html', './style.css', './app.js', './logic.js', './firebase-bridge.js'];
const STATIC_ASSETS = ['./manifest.json', './icon.svg', './furnace-types.json', './discharge-seed.json'];
const ASSETS = SHELL.concat(STATIC_ASSETS);
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).catch(() => {})); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))); self.clients.claim(); });
function isShell(url) {
  return SHELL.some(p => url.pathname === new URL(p, self.location.href).pathname) || url.pathname.endsWith('/upe-fazendinha/') || url.pathname === '/upe-fazendinha';
}
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (url.hostname.includes('firebase') || url.hostname.includes('googleapis') || url.pathname.endsWith('firebase-config.js')) return; // Firebase e config: sempre da rede
  if (e.request.method !== 'GET') return;
  if (isShell(url)) {
    // App shell: network-first, cache fallback só quando offline.
    e.respondWith(fetch(e.request).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)).catch(() => {}); }
      return res;
    }).catch(() => caches.match(e.request).then(hit => hit || caches.match('./index.html'))));
    return;
  }
  // Demais ativos estáticos: cache-first.
  e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)).catch(() => {}); }
    return res;
  }).catch(() => caches.match('./index.html'))));
});
