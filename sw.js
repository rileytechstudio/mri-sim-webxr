const CACHE_NAME = 'mri-explorer-offline-v31';
const PRECACHE = [
  './',
  './index.html',
  './css/styles.css',
  './src/style/tokens.css',
  './src/style/applyRenderStyle.js',
  './js/app.js',
  './js/audio.js?v=30',
  './js/mri-scene.js?v=30',
  './js/mri-sim-runner.js',
  './js/remote-sync.js',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './assets/models/loungeChairRelax.glb',
  './assets/models/sideTableDrawers.glb',
  './assets/models/lampRoundFloor.glb',
  './assets/models/pottedPlant.glb',
  './assets/models/bookcaseClosedWide.glb',
  './assets/models/bookcaseOpenLow.glb',
  './assets/models/desk.glb',
  './assets/models/chairDesk.glb',
  'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js',
  'https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/loaders/GLTFLoader.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

// Network-first when online; caches both same-origin and CORS (Three.js CDN) for 100% offline headless use
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        if (res && res.status === 200 && (res.type === 'basic' || res.type === 'cors')) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(event.request, { ignoreSearch: true }).then((cached) => cached || caches.match('./index.html')))
  );
});
