// 서비스 워커 : 알림을 받아 띄우고, 껍데기 파일을 기억해 둔다 (인터넷이 잠깐 끊겨도 껍데기는 뜨게).
importScripts('config.js');

var CACHE = 'hr-test-v13';
var LOG = 'hr-test-log';   // 이 기기가 알림을 받았는지 남기는 기록 (화면 ①에 보인다)
var FILES = ['./', 'index.html', 'inapp.js', 'app.js', 'config.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/badge-72.png'];

self.addEventListener('install', function (e) {
  // cache: 'reload' : 브라우저에 남은 옛 파일이 아니라 서버의 새 파일을 담는다
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(FILES.map(function (f) { return new Request(f, { cache: 'reload' }); })); }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE && k !== LOG; }).map(function (k) { return caches.delete(k); }));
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

/** 기록 남기기 (최근 10개). 알림이 안 보일 때 '폰까지 왔는데 화면에 안 뜬 것'인지 '아예 안 온 것'인지 가린다 */
function logEvent(text) {
  return caches.open(LOG).then(function (c) {
    return c.match('log').then(function (r) { return r ? r.json() : []; }).catch(function () { return []; }).then(function (list) {
      list.unshift({ at: Date.now(), text: String(text).slice(0, 120) });
      return c.put('log', new Response(JSON.stringify(list.slice(0, 10)), { headers: { 'Content-Type': 'application/json' } }));
    });
  }).catch(function () { /* 기록은 못 해도 알림은 띄운다 */ });
}

// 알림 : 푸시에는 글이 없으므로 구글 서버에서 최근 알림 글을 가져와 띄운다
self.addEventListener('push', function (e) {
  var tArrive = Date.now(), sentAt = 0, skew = 0, tAsk = 0;
  e.waitUntil(logEvent('알림이 이 기기에 도착함').then(function () {
    tAsk = Date.now();
    return fetch(self.HR_EXEC + '?api=latest&t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (m) { if (m && m.now) skew = Number(m.now) - (tAsk + Date.now()) / 2; return m; })
      .catch(function () { return {}; });
  }).then(function (m) {
    sentAt = Number(m.at) || 0;
    var body = m.body || '새 소식이 있습니다.';
    return self.registration.showNotification(m.title || '학급 앱', {
      body: body,
      icon: 'icons/icon-192.png',
      badge: 'icons/badge-72.png',
      tag: 'hr-test',
      renotify: true,
      data: { url: './' },
    }).then(function () { return Date.now(); }).then(function (tShown) {
      // 기기 시각 + skew(서버와의 차이) = 서버 시각. 보낸 때(서버 시각)부터 몇 초 걸렸는지
      var t = sentAt ? { arriveMs: Math.max(0, tArrive + skew - sentAt), shownMs: Math.max(0, tShown + skew - sentAt) } : {};
      return report(true, '', t);
    }, function (err) { return report(false, (err && err.message) || String(err), {}); })
      .then(function (r) {
        var sec = r.t.shownMs != null ? ' (보낸 뒤 도착 ' + (r.t.arriveMs / 1000).toFixed(1) + '초 · 화면 ' + (r.t.shownMs / 1000).toFixed(1) + '초)' : '';
        return logEvent((r.shown ? '화면에 띄움 : ' : '띄우지 못함 : ' + r.err + ' : ') + body + sec + ' (서버에 알림 ' + r.ack + ')');
      });
  }));
});

/** 받았다고 구글 서버에 알린다 : PC 의 시험 화면에서 이 기기에 알림이 왔는지 볼 수 있게 */
function report(shown, err, t) {
  return self.registration.getNotifications({ tag: 'hr-test' }).catch(function () { return []; }).then(function (list) {
    var r = { shown: shown, visible: list.length, err: err, ack: '안 함', t: t };
    return self.registration.pushManager.getSubscription().then(function (sub) {
      if (!sub) { r.ack = '못 함 (등록 없음)'; return r; }
      var perm = (typeof Notification !== 'undefined' && Notification.permission) || '';
      return fetch(self.HR_EXEC, { method: 'POST', body: JSON.stringify({ action: 'ack', endpoint: sub.endpoint, shown: shown, visible: list.length, perm: perm, err: err, arriveMs: t.arriveMs, shownMs: t.shownMs }) })
        .then(function (res) { return res.text(); })
        .then(function (t) { r.ack = /"ok":true/.test(t) ? '✓' : '실패 (' + t.slice(0, 40) + ')'; return r; },
          function (e) { r.ack = '실패 (' + ((e && e.message) || e) + ')'; return r; });
    }).catch(function (e) { r.ack = '실패 (' + ((e && e.message) || e) + ')'; return r; });
  });
}

self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
    for (var i = 0; i < list.length; i++) if ('focus' in list[i]) return list[i].focus();
    return self.clients.openWindow('./');
  }));
});
