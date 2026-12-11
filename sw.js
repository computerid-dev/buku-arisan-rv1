'use strict';

const VERSION = 'bukuarisan-v2';
const CORE = [
  './',
  './index.html',
  './app.js',
  './zip.js',
  './store.js',
  './core.js',
  './pwa.js',
  './style.css',
  './logo.png',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  './icons/favicon-48.png'
];

self.addEventListener('install', (event) => {
  // cache: 'reload' memastikan file terbaru yang disimpan, bukan salinan lama dari cache browser
  event.waitUntil(
    caches.open(VERSION)
      .then((cache) => cache.addAll(CORE.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Offline-first: file langsung diambil dari cache (cepat, tanpa menunggu sinyal),
// lalu diperbarui di belakang layar kalau ada koneksi.
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  if (new URL(req.url).origin !== self.location.origin) return;

  const key = req.mode === 'navigate' ? './index.html' : req;
  event.respondWith(
    caches.match(key).then((cached) => {
      const network = fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(VERSION).then((cache) => cache.put(key, copy));
          }
          return res;
        })
        .catch(() => null);
      if (cached) {
        event.waitUntil(network);
        return cached;
      }
      return network.then((res) => res || caches.match('./index.html'));
    })
  );
});
