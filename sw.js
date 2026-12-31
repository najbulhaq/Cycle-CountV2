/* Cycle Count – service worker: app opens without network. Change V when you want every phone to drop the old copy. */
const V = 'cc2-v12';
const SHELL = ['./', 'index.html', 'app.js', 'dash.js', 'config.js', 'manifest.json', 'icon-192.png', 'icon-512.png',
  'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.min.js',
  'https://cdn.jsdelivr.net/npm/@zxing/library@0.21.3/umd/index.min.js'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(V).then(c => Promise.all(SHELL.map(u => c.add(u).catch(() => null)))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== V).map(x => caches.delete(x)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const r = e.request, url = r.url;
  if (r.method !== 'GET') return;
  if (url.startsWith('https://cdn.jsdelivr.net/')) {           // libraries: cache first
    e.respondWith(caches.match(r).then(hit => hit || fetch(r).then(res => {
      const copy = res.clone(); caches.open(V).then(c => c.put(r, copy)); return res;
    })));
    return;
  }
  if (!url.startsWith(self.location.origin)) return;           // Supabase API: never cached
  e.respondWith(fetch(r, { cache: 'no-cache' }).then(res => {   // own files: network first, cache when offline
    const copy = res.clone(); caches.open(V).then(c => c.put(r, copy)); return res;
  }).catch(() => caches.match(r, { ignoreSearch: true }).then(hit => hit || caches.match('index.html'))));
});
