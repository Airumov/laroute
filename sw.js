const CACHE_NAME = 'routemap-pwa-v1041c';
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './icon.svg',
  './assets/pattern-1.jpg',
  './assets/pattern-2.jpg',
  './assets/pattern-3.jpg',
  './assets/pattern-4.jpg',
  './assets/pattern-5.jpg',
  './js/app.js',
  './js/pdfParser.js',
  './js/geocoder.js',
  './js/routeAnalyzer.js',
  './js/routeLearner.js',
  './js/rescheduleClients.js',
  './js/osrmRouter.js',
  './js/demoData.js',
  './data/pvz_points.json',
  './data/perm_addresses.json',
  './data/perm_addon.json',
  './data/ufa_addresses.json',
  './data/chelyabinsk_addresses.json',
  './data/ekaterinburg_addresses.json',
  './data/kazan_addresses.json',
  './data/samara_addresses.json',
  './data/nnovgorod_addresses.json'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  // Never intercept external APIs (OSM, Nominatim, Photon, OSRM)
  if (url.origin !== self.location.origin) {
    return;
  }

  // Network-first for app files so Netlify updates apply immediately on phones
  if (event.request.method === 'GET') {
    event.respondWith(
      fetch(event.request, { cache: 'no-cache' })
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          }
          return res;
        })
        .catch(() => caches.match(event.request))
    );
  }
});
