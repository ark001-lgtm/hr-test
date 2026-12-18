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

  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function when(ms) { var d = new Date(ms); return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + d.getHours() + ':' + ('0' + d.getMinutes()).slice(-2); }

  // Apps Script 에 보내기 (본문은 JSON 글. text/plain 이라 미리 묻는 요청 없이 간다)
  function post(body) {
    return fetch(EXEC, { method: 'POST', body: JSON.stringify(body) }).then(function (r) { return r.json(); });
  }

  function postSub(sub) {
    return post({ action: 'subscribe', sub: sub.toJSON(), label: label() })
      .then(function (j) { if (!j.ok) throw new Error(j.error || '등록하지 못했습니다'); return j; });
  }

  // ① 알림 받을 기기
  function loadDevices() {
    return fetch(EXEC + '?api=status&t=' + Date.now()).then(function (r) { return r.json(); }).then(function (s) {
      var list = s.devices || [];
      $('devices').innerHTML = list.length
        ? list.map(function (d) { return '<li>' + esc(d.label) + ' <span class="sub">(' + esc(d.kind) + ', ' + when(d.at) + ')</span></li>'; }).join('')
        : '<li class="sub">아직 없습니다.</li>';
    }).catch(function () { $('devices').innerHTML = '<li class="bad">불러오지 못했습니다.</li>'; });
  }

  // ② 알림 보내기
  function send(wait) {
    $('now').disabled = $('later').disabled = true;
    $('result').innerHTML = '<span class="sub">' + (wait ? '10초 뒤에 보냅니다. 휴대폰 화면을 꺼 두세요…' : '보내는 중…') + '</span>';
    post({ action: 'send', text: $('text').value, wait: wait }).then(function (r) {
      if (!r.ok) { $('result').innerHTML = '<span class="bad">' + esc(r.error) + '</span>'; return; }
      $('result').innerHTML = r.results.map(function (x) {
        return '<div class="' + (x.ok ? 'ok' : 'bad') + '">' + (x.ok ? '✓ ' : '✗ ') + esc(x.label) + ' (' + esc(x.kind) + ') : ' +
          (x.ok ? '보냈습니다' : '실패 ' + x.code + (x.text ? ' — ' + esc(x.text) : '')) + '</div>';
      }).join('');
      loadDevices();
    }).catch(function () {
      $('result').innerHTML = '<span class="bad">구글 서버에 닿지 못했습니다.</span>';
    }).then(function () { $('now').disabled = $('later').disabled = false; });
  }

  $('now').onclick = function () { send(0); };
  $('later').onclick = function () { send(10); };
  $('clear').onclick = function () { post({ action: 'clear' }).then(loadDevices); };

  function refresh() {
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
    reg.pushManager.getSubscription().then(function (sub) {
      if (sub && Notification.permission === 'granted') {
        say('🔔 이 기기는 알림을 받습니다.', '다시 등록');
      } else {
        say(installEvt && !standalone ? '홈 화면에 설치하면 앱처럼 쓸 수 있습니다. 새 소식은 휴대폰 알림으로 받으세요.' : '새 소식을 휴대폰 알림으로 받으려면 →', '🔔 알림 받기');
      }
    });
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
      say('🔔 알림 받기 완료! 아래 [지금 보내기]를 눌러 시험해 보세요.', '다시 등록');
      loadDevices();
    }).catch(function (e) {
      if (Notification.permission === 'denied') return refresh();
      say('알림을 켜지 못했습니다 : ' + (e && e.message ? e.message : e), '🔔 다시 시도');
    }).then(function () { btn.disabled = false; });
  };

  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); installEvt = e; refresh(); });
  window.addEventListener('appinstalled', function () { installEvt = null; refresh(); });
  $('install').onclick = function () {
    if (!installEvt) return;
    installEvt.prompt();
    installEvt.userChoice.then(function () { installEvt = null; refresh(); });
  };

  refresh();
  loadDevices();
  setInterval(function () { if (!document.hidden) loadDevices(); }, 15000);
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').then(function () { return navigator.serviceWorker.ready; }).then(function (r) { reg = r; refresh(); })
      .catch(function (e) { say('준비하지 못했습니다 : ' + e.message); });
    fetch(EXEC + '?api=vapid').then(function (r) { return r.json(); }).then(function (j) { vapid = j.key; refresh(); })
      .catch(function () { vapidFailed = true; refresh(); });
  }
})();
