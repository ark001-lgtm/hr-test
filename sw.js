// 서비스 워커 : 알림을 받아 띄우고, 껍데기 파일을 기억해 둔다 (인터넷이 잠깐 끊겨도 껍데기는 뜨게).
importScripts('config.js');

var CACHE = 'hr-test-v6';
var FILES = ['./', 'index.html', 'app.js', 'config.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/badge-72.png'];

self.addEventListener('install', function (e) {
  // cache: 'reload' : 브라우저에 남은 옛 파일이 아니라 서버의 새 파일을 담는다
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(FILES.map(function (f) { return new Request(f, { cache: 'reload' }); })); }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

// 화면 파일은 새것을 먼저, 안 되면 기억해 둔 것.
// no-cache : 브라우저가 따로 기억해 둔 옛 파일(GitHub Pages 는 10분)을 그냥 쓰지 말고 바뀌었는지 묻게 한다.
//            안 그러면 새 index.html 에 옛 app.js 가 섞여 화면이 멈춘다 (2026-12-18 크롬에서 겪음).
self.addEventListener('fetch', function (e) {
  var url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  e.respondWith(fetch(e.request.url, { cache: 'no-cache' }).then(function (res) {
    var copy = res.clone();
    caches.open(CACHE).then(function (c) { c.put(e.request, copy); });
    return res;
  }).catch(function () { return caches.match(e.request, { ignoreSearch: true }); }));
});

// 알림 : 푸시에는 글이 없으므로 구글 서버에서 최근 알림 글을 가져와 띄운다
self.addEventListener('push', function (e) {
  e.waitUntil(fetch(self.HR_EXEC + '?api=latest&t=' + Date.now(), { cache: 'no-store' })
    .then(function (r) { return r.json(); })
    .catch(function () { return {}; })
    .then(function (m) {
      return self.registration.showNotification(m.title || '학급 앱', {
        body: m.body || '새 소식이 있습니다.',
        icon: 'icons/icon-192.png',
        badge: 'icons/badge-72.png',
        tag: 'hr-test',
        renotify: true,
        data: { url: './' },
      });
    }));
});

self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
    for (var i = 0; i < list.length; i++) if ('focus' in list[i]) return list[i].focus();
    return self.clients.openWindow('./');
  }));
});
