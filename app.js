// 앱 화면 : 홈 화면 설치 · 알림 받기, 그리고 시험 화면. 자료는 구글 Apps Script 와 바로 주고받는다.
// Apps Script 화면을 iframe 으로 띄우지 않는다 : 구글 계정 여러 개로 로그인한 기기에서 "파일을 열 수 없습니다"가 나서.
// fetch 는 구글 로그인 쿠키를 보내지 않으므로 이 문제가 없다. 이 사이트(GitHub)에는 자료가 남지 않는다.
(function () {
  'use strict';
  var EXEC = self.HR_EXEC;
  var $ = function (id) { return document.getElementById(id); };
  var ua = navigator.userAgent;
  var isIOS = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var isAndroid = /Android/.test(ua);
  var standalone = (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  var reg = null, vapid = null, installEvt = null, vapidFailed = false;
  var installed = false;   // 안드로이드 : 이 기기에 앱으로 설치되어 있는지 (크롬 탭에서 열었어도 알 수 있다)
  var healed = false;      // 앱을 열 때 한 번 : 서버에 이 기기 등록을 다시 알린다
  var devices = [];        // 서버에 등록된 기기 (마지막으로 불러온 것)
  var watch = null;        // 방금 보낸 알림 : { mid, ids, until }

  function say(text, pushBtn) {
    $('msg').textContent = text;
    $('push').hidden = !pushBtn;
    if (pushBtn) $('push').textContent = pushBtn;
    $('install').hidden = !(installEvt && !standalone);
  }

  function b64uToBytes(s) {
    s = s.replace(/-/g, '+').replace(/_/g, '/');
    var bin = atob(s + '==='.slice((s.length + 3) % 4));
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function label() {
    var kind = isIOS ? (/iPad/.test(ua) || !/iPhone/.test(ua) ? 'iPad' : 'iPhone') : isAndroid ? (/Mobile/.test(ua) ? 'Android 폰' : 'Android 태블릿') : /Windows/.test(ua) ? 'PC (Windows)' : /Mac/.test(ua) ? 'Mac' : '기기';
    return kind + (standalone ? ' · 홈 화면 앱' : ' · 브라우저');
  }

  function myName() { try { return localStorage.getItem('hr-test:name') || ''; } catch (e) { return ''; } }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function when(ms) { var d = new Date(ms); return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + d.getHours() + ':' + ('0' + d.getMinutes()).slice(-2); }
  function who(d) { return d.name ? '<b>' + esc(d.name) + '</b> <span class="sub">' + esc(d.label) + '</span>' : esc(d.label); }

  // Apps Script 에 보내기 (본문은 JSON 글. text/plain 이라 미리 묻는 요청 없이 간다)
  function post(body) {
    return fetch(EXEC, { method: 'POST', body: JSON.stringify(body) }).then(function (r) { return r.json(); });
  }

  function postSub(sub) {
    return post({ action: 'subscribe', sub: sub.toJSON(), label: label(), name: myName() })
      .then(function (j) { if (!j.ok) throw new Error(j.error || '등록하지 못했습니다'); return j; });
  }

  // 앱을 열 때마다 : 알림이 허용되어 있으면 서버에 이 기기 등록을 다시 알린다.
  // 등록이 사라졌거나(알림 서비스가 지움) 서버에서 지워졌어도 저절로 다시 받게 된다.
  function heal() {
    if (healed || !reg || !vapid || !('Notification' in window) || Notification.permission !== 'granted') return;
    healed = true;
    reg.pushManager.getSubscription().then(function (sub) {
      return sub || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToBytes(vapid) });
    }).then(postSub).then(function () { loadDevices(); refresh(); }).catch(function () { healed = false; refresh(); });
  }

  // ① 알림 받을 기기
  function loadDevices() {
    return fetch(EXEC + '?api=status&t=' + Date.now()).then(function (r) { return r.json(); }).then(function (s) {
      devices = s.devices || [];
      $('devices').innerHTML = devices.length
        ? devices.map(function (d) {
          return '<li>' + who(d) + ' <span class="sub">(' + esc(d.kind) + ', 등록 ' + when(d.at) + ')</span><br>' +
            (d.last ? '<span class="sub">└ 마지막으로 받아 띄움 ' + when(d.last.at) + '</span>' : '<span class="sub">└ 아직 받은 알림 없음</span>') + '</li>';
        }).join('')
        : '<li class="sub">아직 없습니다.</li>';
      drawPick();
      drawWatch();
    }).catch(function () { $('devices').innerHTML = '<li class="bad">불러오지 못했습니다.</li>'; });
  }

  // ① 이 기기 이름 (선생님이 골라 보낼 때 보이는 이름. 본 앱에서는 학생 로그인 이름이 된다)
  $('name').value = myName();
  $('saveName').onclick = function () {
    var v = $('name').value.trim().slice(0, 20);
    try { localStorage.setItem('hr-test:name', v); } catch (e) { /* 저장 못 해도 서버에는 보낸다 */ }
    if (!reg || Notification.permission !== 'granted') { $('namemsg').textContent = '이름을 기억했습니다. [🔔 알림 받기]를 누르면 이 이름으로 등록됩니다.'; return; }
    reg.pushManager.getSubscription().then(function (sub) {
      if (!sub) throw new Error('먼저 [🔔 알림 받기]를 눌러 주세요');
      return postSub(sub);
    }).then(function () { $('namemsg').textContent = '이름을 바꿨습니다.'; loadDevices(); },
      function (e) { $('namemsg').textContent = e.message; });
  };

  // ① 아래 : 이 기기가 받은 알림 기록 (서비스 워커가 남긴 것)
  function loadLog() {
    if (!('caches' in window)) return;
    caches.open('hr-test-log').then(function (c) { return c.match('log'); }).then(function (r) { return r ? r.json() : []; }).then(function (list) {
      $('log').innerHTML = list.length
        ? list.map(function (x) { return '<li>' + when(x.at) + ' ' + esc(x.text) + '</li>'; }).join('')
        : '<li class="sub">아직 받은 알림이 없습니다.</li>';
    }).catch(function () { /* 기록을 못 읽으면 넘어간다 */ });
  }

  // [이 기기에 바로 띄워 보기] : 알림 서비스를 거치지 않고 이 기기에서 직접 띄운다 (기기 알림 설정 확인용)
  $('local').onclick = function () {
    if (!reg || Notification.permission !== 'granted') return say('먼저 [🔔 알림 받기]를 눌러 허용해 주세요.', '🔔 알림 받기');
    reg.showNotification('학급 앱 (시험)', { body: '이 기기에서 바로 띄운 알림입니다.', icon: 'icons/icon-192.png', badge: 'icons/badge-72.png', tag: 'hr-test-local' })
      .then(function () { $('localmsg').textContent = '띄웠습니다. 화면 구석이나 알림 센터에 보이나요? 안 보이면 기기의 알림 설정 문제입니다.'; },
        function (e) { $('localmsg').textContent = '띄우지 못했습니다 : ' + e.message; });
  };

  // ② 받을 사람 : 모두에게 / 골라서
  function picking() { return $('toPick').checked; }
  var pickSig = '';   // 목록이 그대로면 다시 그리지 않는다 (고르는 중에 칸이 바뀌지 않게)
  function drawPick() {
    $('pickBox').hidden = !picking();
    if (!picking()) return;
    var sig = devices.map(function (d) { return d.id + '|' + d.name + '|' + d.label; }).join('/');
    if (sig === pickSig && $('pickList').childNodes.length) return;
    pickSig = sig;
    var was = {};
    Array.prototype.forEach.call(document.querySelectorAll('#pickList input:checked'), function (c) { was[c.value] = true; });
    $('pickList').innerHTML = devices.length
      ? devices.map(function (d) { return '<label class="pick"><input type="checkbox" value="' + esc(d.id) + '"' + (was[d.id] ? ' checked' : '') + '> ' + who(d) + '</label>'; }).join('')
      : '<p class="sub">등록된 기기가 없습니다.</p>';
  }
  $('toAll').onchange = $('toPick').onchange = drawPick;

  // ② 보낸 뒤 : 기기마다 받았는지 (기기가 띄우고 서버에 알려 온 것)
  function drawWatch() {
    if (!watch) return;
    var byId = {};
    devices.forEach(function (d) { byId[d.id] = d; });
    var got = 0;
    var rows = watch.ids.map(function (id) {
      var d = byId[id];
      if (!d) return '<div class="bad">✗ ' + esc(watch.names[id] || id) + ' : 등록이 없어졌습니다 (그 기기에서 앱을 열면 다시 등록됩니다)</div>';
      var ok = (d.got || []).indexOf(watch.mid) >= 0;
      if (ok) got++;
      return ok ? '<div class="ok">✓ ' + who(d) + ' : 받음</div>'
        : '<div class="sub">… ' + who(d) + ' : 아직 (꺼져 있거나 인터넷이 없으면 켜질 때 받습니다. 7일 동안)</div>';
    });
    $('watch').innerHTML = '<div><b>받음 ' + got + ' / ' + watch.ids.length + '</b></div>' + rows.join('');
    if (got === watch.ids.length || Date.now() > watch.until) watch.done = true;
  }

  function send(wait) {
    var to = 'all';
    if (picking()) {
      to = Array.prototype.map.call(document.querySelectorAll('#pickList input:checked'), function (c) { return c.value; });
      if (!to.length) { $('result').innerHTML = '<span class="bad">받을 기기를 골라 주세요.</span>'; return; }
    }
    $('now').disabled = $('later').disabled = true;
    $('watch').innerHTML = '';
    $('result').innerHTML = '<span class="sub">' + (wait ? '10초 뒤에 보냅니다. 휴대폰 화면을 꺼 두세요…' : '보내는 중…') + '</span>';
    post({ action: 'send', text: $('text').value, to: to, wait: wait }).then(function (r) {
      if (!r.ok) { $('result').innerHTML = '<span class="bad">' + esc(r.error) + '</span>'; return; }
      $('result').innerHTML = '<div><b>보냄 ' + r.sent + '대' + (r.failed ? ' · 못 보냄 ' + r.failed + '대' : '') + '</b></div>' +
        r.results.filter(function (x) { return !x.ok; }).map(function (x) {
          return '<div class="bad">✗ ' + who(x) + ' : ' + esc(x.reason) + '</div>';
        }).join('');
      var names = {};
      r.results.forEach(function (x) { names[x.id] = x.name || x.label; });
      watch = { mid: r.mid, ids: r.results.filter(function (x) { return x.ok; }).map(function (x) { return x.id; }), names: names, until: Date.now() + 90000 };
      // 90초 동안 5초마다 : 기기들이 받았다고 알려 오면 '받음'으로 바뀐다
      var tick = setInterval(function () {
        loadDevices().then(function () { if (!watch || watch.done) clearInterval(tick); });
        loadLog();
      }, 5000);
    }).catch(function () {
      $('result').innerHTML = '<span class="bad">구글 서버에 닿지 못했습니다. 인터넷을 확인하고 다시 보내 주세요.</span>';
    }).then(function () { $('now').disabled = $('later').disabled = false; });
  }

  $('now').onclick = function () { send(0); };
  $('later').onclick = function () { send(10); };
  $('clear').onclick = function () { post({ action: 'clear' }).then(loadDevices); };

  function refresh() {
    if (self.HR_INAPP) return say('위 노란 안내대로 ' + (isIOS ? '사파리' : '크롬') + '에서 열어 주세요.');
    if (isIOS && !standalone) {
      return say('아이폰 · 아이패드 : 사파리의 [공유](네모에 위 화살표) → [홈 화면에 추가] → 홈 화면의 "학급 시험" 아이콘으로 다시 여세요. 알림은 거기서 켤 수 있습니다.');
    }
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      return say(isIOS ? '알림을 받으려면 iOS 16.4 이상이 필요합니다 (설정 → 일반 → 소프트웨어 업데이트).' : '이 브라우저는 알림을 받을 수 없습니다. 크롬으로 열어 주세요.');
    }
    if (vapidFailed) return say('구글 서버에 닿지 못했습니다. 인터넷을 확인하고 새로 고쳐 주세요.');
    if (!reg || !vapid) return say('준비하는 중…');
    if (Notification.permission === 'denied') {
      return say('알림이 꺼져 있습니다. ' + (isIOS ? '설정 → 알림 → 학급 시험' : '주소창 왼쪽 자물쇠(또는 앱 정보) → 알림') + '에서 허용해 주세요.');
    }
    heal();
    reg.pushManager.getSubscription().then(function (sub) {
      if (sub && Notification.permission === 'granted') {
        say('🔔 이 기기는 알림을 받습니다.' + logoHint(), '다시 등록');
      } else {
        say(installEvt && !standalone ? '홈 화면에 설치하면 앱처럼 쓸 수 있습니다. 새 소식은 휴대폰 알림으로 받으세요.' : '새 소식을 휴대폰 알림으로 받으려면 →', '🔔 알림 받기');
      }
    });
  }

  // 안드로이드 알림 로고 : 크롬 탭으로만 쓰면 알림 위에 '크롬'이 나온다. [앱 설치]로 설치하면 '학급 시험' 이름과 로고로 온다.
  // (아이폰 · 아이패드는 홈 화면 앱에서만 알림을 받으므로 늘 학급 앱 아이콘으로 온다)
  function logoHint() {
    if (!isAndroid || standalone) return '';
    if (installed) return ' 이 기기에 앱이 설치되어 있어 알림은 학급 앱 이름과 로고로 옵니다. 다음부터는 홈 화면의 "학급 시험"으로 여세요.';
    if (installEvt) return ' 알림에 크롬 대신 학급 앱 로고가 나오게 하려면 [앱 설치]를 누르세요.';
    return ' 알림에 크롬 대신 학급 앱 로고가 나오게 하려면 크롬 메뉴(⋮) → [앱 설치] (또는 [홈 화면에 추가] → [설치])를 누르세요.';
  }
  if (isAndroid && !standalone && navigator.getInstalledRelatedApps) {
    navigator.getInstalledRelatedApps().then(function (list) { installed = list.length > 0; refresh(); }).catch(function () { /* 모르면 안내만 */ });
  }

  // [알림 받기] : 아이폰은 누른 바로 그 순간에만 허락을 물을 수 있어서, 다른 일보다 subscribe 를 먼저 부른다
  $('push').onclick = function () {
    if (!reg || !vapid) return say('아직 준비 중입니다. 잠시 뒤 다시 눌러 주세요.');
    var btn = $('push');
    btn.disabled = true;
    // 이미 같은 열쇠로 받고 있으면 그 등록을 그대로 돌려준다
    reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToBytes(vapid) }).then(function (sub) {
      say('등록하는 중…');
      return postSub(sub);
    }).then(function () {
      healed = true;
      say('🔔 알림 받기 완료! 아래 [지금 보내기]를 눌러 시험해 보세요.', '다시 등록');
      loadDevices();
    }).catch(function (e) {
      if (Notification.permission === 'denied') return refresh();
      say('알림을 켜지 못했습니다 : ' + (e && e.message ? e.message : e), '🔔 다시 시도');
    }).then(function () { btn.disabled = false; });
  };

  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); installEvt = e; refresh(); });
  window.addEventListener('appinstalled', function () { installEvt = null; installed = true; refresh(); });
  $('install').onclick = function () {
    if (!installEvt) return;
    installEvt.prompt();
    installEvt.userChoice.then(function () { installEvt = null; refresh(); });
  };

  refresh();
  loadDevices();
  loadLog();
  setInterval(function () { if (!document.hidden) { loadDevices(); loadLog(); } }, 15000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) { loadLog(); healed = false; refresh(); } });
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').then(function () { return navigator.serviceWorker.ready; }).then(function (r) { reg = r; refresh(); })
      .catch(function (e) { say('준비하지 못했습니다 : ' + e.message); });
    fetch(EXEC + '?api=vapid').then(function (r) { return r.json(); }).then(function (j) { vapid = j.key; refresh(); })
      .catch(function () { vapidFailed = true; refresh(); });
  }
})();
