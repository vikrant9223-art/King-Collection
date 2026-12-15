const CACHE_NAME = 'king-collection-pwa-v1';
const APP_ASSETS = [
  './', './index.html', './manifest.webmanifest',
  './icon-192.png', './icon-512.png', './apple-touch-icon.png',
  'https://www.gstatic.com/firebasejs/10.7.1/firebase-app-compat.js',
  'https://www.gstatic.com/firebasejs/10.7.1/firebase-auth-compat.js',
  'https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore-compat.js'
];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE_NAME).then(c => Promise.allSettled(APP_ASSETS.map(u => c.add(u).catch(() => null)))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);
  if (u.hostname.includes('googleapis.com') || u.hostname.includes('accounts.google.com') || u.hostname.includes('firebaseio.com')) return;
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then(r => { const c = r.clone(); caches.open(CACHE_NAME).then(x => x.put('./index.html', c)).catch(() => {}); return r; }).catch(() => caches.match('./index.html')));
    return;
  }
  if (u.origin === location.origin || u.hostname === 'www.gstatic.com') {
    e.respondWith(caches.match(req).then(cached => {
      const nf = fetch(req).then(r => { if (r && r.status === 200) { const c = r.clone(); caches.open(CACHE_NAME).then(x => x.put(req, c)).catch(() => {}); } return r; }).catch(() => cached);
      return cached || nf;
    }));
  }
});
