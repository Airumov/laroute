const CACHE_NAME = 'routemap-pwa-v153-113';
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
  './data/pvz_points.json',   './data/perm_addresses.json',
  './data/perm_addon.json',
  './data/ufa_addresses.json',
  './data/chelyabinsk_addresses.json',
  './data/ekaterinburg_addresses.json',
  './data/kazan_addresses.json',
  './data/samara_addresses.json',
  './data/nnovgorod_addresses.json',
  './fonts/manrope-cyrillic.woff2',
  './fonts/manrope-cyrillic-ext.woff2',
  './fonts/manrope-latin.woff2'
];

// Отдельный кэш под шрифты Google Fonts (переживает очистку основного кэша)
const FONT_CACHE_NAME = 'routemap-fonts-v1';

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
  const ymUrl = new URL(event.request.url);
  if (ymUrl.hostname === 'mc.yandex.ru' || ymUrl.hostname === 'mc.yandex.com') {
    return; // статистика не перехватывается и не сохраняется в кэш
  }
  const url = new URL(event.request.url);
  // v1.042: шрифт Manrope — cache-first с фоновым обновлением (работает офлайн)
  if (
    url.hostname === 'fonts.googleapis.com' ||
    url.hostname === 'fonts.gstatic.com'
  ) {
    if (event.request.method !== 'GET') return;
    event.respondWith(
      caches.open(FONT_CACHE_NAME).then((cache) => {
        const cached = cache.match(event.request);
        const network = fetch(event.request)
          .then((res) => {
            if (res.ok) cache.put(event.request, res.clone());
            return res;
          })
          .catch(() => cached);
        return cached || network;
      })
    );
    return;
  }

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
