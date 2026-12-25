// Raise VERSION whenever a file changes, so phones fetch the new copy.
const VERSION = 'conn-test-1';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'qrcode.js', 'jsqr.js',
  'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', e => e.waitUntil(
  caches.open(VERSION)
    .then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))
    .then(() => self.skipWaiting())));

self.addEventListener('activate', e => e.waitUntil(
  caches.keys()
    .then(ks => Promise.all(ks.filter(k => k.startsWith('conn-test-') && k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim())));

// Saved copy first: a hotspot without data can leave network requests hanging.
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.searchParams.has('probe')) return;
  e.respondWith(caches.open(VERSION).then(async c =>
    (await c.match(e.request, { ignoreSearch: true })) ||
    (e.request.mode === 'navigate' && await c.match('./')) ||
    fetch(e.request)));
});
