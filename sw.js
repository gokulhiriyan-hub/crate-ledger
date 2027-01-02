const CACHE_NAME = 'vg-sellers-v1.8.0';
const APP_SHELL = [
  './',
  './index.html',
  './styles.css?v=1.8.0',
  './manifest.json?v=1.7.2',
  './icons/icon-192.png?v=1.7.2',
  './icons/icon-512.png?v=1.7.2',
  './icons/icon-maskable-512.png?v=1.7.2',
  './icons/icon.svg?v=1.7.2',
  './icons/icon-maskable.svg',
  './js/auth.js?v=1.2.0',
  './js/qr.js?v=1.7.2',
  './js/seed-data.js?v=1.7.2',
  './js/store.js?v=1.8.0',
  './js/ai-tamil.js?v=1.7.2',
  './js/sync.js?v=1.8.0',
  './js/app.js?v=1.8.0'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put('./index.html', clone));
          return response;
        })
        .catch(() => caches.match('./index.html'))
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) {
        fetch(request)
          .then((fresh) => {
            if (fresh && fresh.ok) {
              caches.open(CACHE_NAME).then((cache) => cache.put(request, fresh));
            }
          })
          .catch(() => {});
        return cached;
      }
      return fetch(request).then((fresh) => {
        if (fresh && fresh.ok) {
          const clone = fresh.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
        }
        return fresh;
      });
    })
  );
});
