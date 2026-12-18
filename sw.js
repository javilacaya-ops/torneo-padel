const CACHE_NAME = 'torneo-padel-v26';
const STATIC_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './css/styles.css',
  './js/scheduler.js',
  './js/scoring.js',
  './js/ranking.js',
  './js/draw.js',
  './js/store.js',
  './js/query.js',
  './js/qrcode.js',
  './js/share.js',
  './js/print.js',
  './js/ui.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((names) =>
      Promise.all(names.filter((n) => n !== CACHE_NAME).map((n) => caches.delete(n)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const isNavigation = req.mode === 'navigate' || req.destination === 'document';
  const isCodeAsset = req.url.endsWith('.js') || req.url.endsWith('.css') || req.url.endsWith('.html') || req.url.endsWith('/');

  if (isNavigation || isCodeAsset) {
    // Red primero para ver actualizaciones al instante con internet; respaldo offline completo.
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
          }
          return res;
        })
        .catch(() =>
          caches.match(req, { ignoreSearch: true }).then((cached) =>
            cached || (isNavigation ? caches.match('./index.html') : undefined)
          )
        )
    );
  } else {
    // Imágenes, iconos y manifest: caché primero.
    event.respondWith(
      caches.match(req, { ignoreSearch: true }).then((cached) =>
        cached || fetch(req).then((res) => {
          if (res && res.ok) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
          }
          return res;
        })
      )
    );
  }
});
