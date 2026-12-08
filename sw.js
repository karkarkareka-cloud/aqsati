/* «أقساطي» — service worker بسيط: يشغّل التطبيق من الكاش لو النت ضعيف */
var CACHE = 'aqsati-v2';
var ASSETS = ['./', './index.html', './app.js', './style.css', './config.js', './manifest.webmanifest'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(ASSETS); }).catch(function () {}));
  self.skipWaiting();
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }));
  self.clients.claim();
});

self.addEventListener('fetch', function (e) {
  var url = e.request.url;
  if (e.request.method !== 'GET') return;
  if (url.indexOf('supabase.co') >= 0 || url.indexOf('api.telegram.org') >= 0) return;
  var sameOrigin = url.indexOf(location.origin) === 0;
  e.respondWith(
    fetch(e.request, sameOrigin ? { cache: 'no-store' } : undefined).then(function (r) {
      var copy = r.clone();
      caches.open(CACHE).then(function (c) { c.put(e.request, copy); }).catch(function () {});
      return r;
    }).catch(function () { return caches.match(e.request); })
  );
});
