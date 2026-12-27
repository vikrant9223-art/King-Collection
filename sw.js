const CACHE = 'king-collection-v12';
const APP_VERSION = 'v12';
const ASSETS = [
  './', './index.html', './order.html', './kc-ext.js', './kc-features.js', './order.js',
  './manifest.webmanifest', './festivals.json',
  './icon-192.png', './icon-512.png', './icon-maskable-512.png', './apple-touch-icon.png'
];
self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS).catch(() => c.addAll(ASSETS.filter(a => !a.endsWith('.png'))))));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin) return;
  e.respondWith(fetch(e.request).then(r => {
    if (r && r.ok) { const cp = r.clone(); caches.open(CACHE).then(c => c.put(e.request, cp)).catch(() => {}); }
    return r;
  }).catch(() => caches.match(e.request).then(r => r || caches.match(url.pathname.includes('/order') ? './order.html' : './index.html'))));
});