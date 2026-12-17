// laRoute: заглушка вместо прежнего service worker.
// Чистит старые кэши и снимает себя с регистрации,
// чтобы после переезда на la-route.ru GitHub Pages не отдавал закэшированную копию приложения.
self.addEventListener('install', function () {
  self.skipWaiting();
});

self.addEventListener('activate', function (event) {
  event.waitUntil((async function () {
    var keys = await caches.keys();
    await Promise.all(keys.map(function (k) {
      return caches.delete(k);
    }));
    await self.registration.unregister();
  })());
});
