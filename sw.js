// 서비스 워커 : 알림을 받아 띄우고, 껍데기 파일을 기억해 둔다 (인터넷이 잠깐 끊겨도 껍데기는 뜨게).
importScripts('config.js');

var CACHE = 'hr-test-v14';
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

// 알림 : 푸시에는 글이 없다. 이 기기의 알림함을 구글 서버에서 가져와, 아직 안 띄운 것을 띄운다.
// (모두가 "가장 최근 알림"을 가져가면 골라서 보낸 알림이 섞이므로, 기기마다 자기 알림함만 가져온다 — 2026-12-21)
// 알림함을 못 가져와도 알림은 반드시 띄운다 ("새 소식이 있습니다"). 안 띄우면 브라우저가 알림 권한을 거둘 수 있다.
var GENERIC = { title: '학급 앱', body: '새 소식이 있습니다. 앱을 열어 확인하세요.' };

function post(body) {
  return fetch(self.HR_EXEC, { method: 'POST', body: JSON.stringify(body) }).then(function (r) { return r.json(); });
}

/** 알림함 가져오기 (안 되면 1.5초 뒤 한 번 더) */
function fetchInbox(endpoint) {
  var ask = function () { return post({ action: 'inbox', endpoint: endpoint }).then(function (j) { if (!j.ok) throw new Error(j.error || '알림함'); return j.msgs || []; }); };
  return ask().catch(function () { return new Promise(function (ok) { setTimeout(ok, 1500); }).then(ask); });
}

/** 이 기기에서 이미 띄운 알림 번호 (같은 알림을 두 번 띄우지 않게) */
function seenList() {
  return caches.open(LOG).then(function (c) { return c.match('seen'); }).then(function (r) { return r ? r.json() : []; }).catch(function () { return []; });
}
function saveSeen(list) {
  return caches.open(LOG).then(function (c) { return c.put('seen', new Response(JSON.stringify(list.slice(0, 30)))); }).catch(function () {});
}

function show(m) {
  return self.registration.showNotification(m.title || GENERIC.title, {
    body: m.body || GENERIC.body,
    icon: 'icons/icon-192.png',
    badge: 'icons/badge-72.png',
    tag: m.mid ? 'hr-' + m.mid : 'hr-test',
    renotify: true,
    timestamp: m.at || Date.now(),
    data: { url: './' },
  });
}

self.addEventListener('push', function (e) {
  e.waitUntil(logEvent('알림이 이 기기에 도착함').then(function () {
    return self.registration.pushManager.getSubscription();
  }).then(function (sub) {
    if (!sub) return show(GENERIC).then(function () { return logEvent('알림함을 못 가져옴 (등록 없음) → "새 소식" 으로 띄움'); });
    return Promise.all([fetchInbox(sub.endpoint), seenList()]).then(function (r) {
      var msgs = r[0], seen = r[1];
      var fresh = msgs.filter(function (m) { return seen.indexOf(m.mid) < 0; }).slice(0, 3);
      // 새것이 없으면(같은 푸시가 두 번 온 경우 등) 가장 최근 것을 다시 띄운다 : 푸시마다 알림 하나는 꼭 띄워야 해서
      var list = fresh.length ? fresh : msgs.slice(0, 1);
      if (!list.length) return show(GENERIC).then(function () { return logEvent('알림함이 비어 있음 → "새 소식" 으로 띄움'); });
      return Promise.all(list.slice().reverse().map(show)).then(function () {
        var mids = list.map(function (m) { return m.mid; });
        return saveSeen(mids.concat(seen.filter(function (x) { return mids.indexOf(x) < 0; })))
          .then(function () { return post({ action: 'ack', endpoint: sub.endpoint, mids: mids, shown: true }).catch(function () {}); })
          .then(function () { return logEvent('화면에 띄움 : ' + list.map(function (m) { return m.body; }).join(' / ')); });
      });
    }, function (err) {
      return show(GENERIC).then(function () { return logEvent('알림함을 못 가져옴 (' + ((err && err.message) || err) + ') → "새 소식" 으로 띄움'); });
    });
  }).catch(function (err) {
    return show(GENERIC).then(function () { return logEvent('오류 (' + ((err && err.message) || err) + ') → "새 소식" 으로 띄움'); });
  }));
});

// 브라우저가 알림 등록을 새것으로 바꾸면 (드물다) 서버에 새 주소를 알린다. 예전 주소를 같이 보내 이름 · 알림함을 이어받는다
self.addEventListener('pushsubscriptionchange', function (e) {
  var oldEndpoint = e.oldSubscription && e.oldSubscription.endpoint;
  e.waitUntil(fetch(self.HR_EXEC + '?api=vapid').then(function (r) { return r.json(); }).then(function (j) {
    var key = j.key.replace(/-/g, '+').replace(/_/g, '/');
    var bin = atob(key + '==='.slice((key.length + 3) % 4));
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes });
  }).then(function (sub) {
    return post({ action: 'subscribe', sub: sub.toJSON(), label: '', old: oldEndpoint });
  }).then(function () { return logEvent('알림 등록이 바뀌어 다시 등록함'); }, function (err) { return logEvent('알림 등록을 다시 하지 못함 : ' + ((err && err.message) || err)); }));
});

self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
    for (var i = 0; i < list.length; i++) if ('focus' in list[i]) return list[i].focus();
    return self.clients.openWindow('./');
  }));
});
