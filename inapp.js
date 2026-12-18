// 앱 안 브라우저 알아보기 : 카카오톡 · 네이버 앱 · 밴드 · 인스타그램 같은 앱 안에서 링크를 열면
// 홈 화면 설치와 알림이 되지 않는다 (그 앱이 만든 작은 브라우저라서). 맨 위에 안내를 띄우고 크롬 · 사파리로 열게 한다.
// 카카오톡은 kakaotalk://web/openExternal 로 바깥 브라우저를 바로 열 수 있어서, 처음 한 번은 저절로 연다.
(function () {
  'use strict';
  var APPS = [
    ['카카오톡', /KAKAOTALK/i],
    ['네이버 앱', /NAVER\(inapp/i],
    ['밴드', /\bBAND\//],
    ['인스타그램', /\bInstagram\b/],
    ['페이스북', /FBAN|FBAV/],
    ['라인', /\bLine\//],
    ['다음 앱', /DaumApps/],
    ['에브리타임', /everytimeApp/i],
  ];

  /** 앱 안 브라우저면 { name, kakao }, 아니면 null */
  function inApp(ua) {
    ua = String(ua || '');
    for (var i = 0; i < APPS.length; i++) if (APPS[i][1].test(ua)) return { name: APPS[i][0], kakao: i === 0 };
    // 그 밖의 안드로이드 앱 안 화면 (WebView 는 '; wv)' 가 붙는다. 크롬 · 설치한 앱 · 삼성 인터넷에는 없다)
    if (/Android/.test(ua) && /; wv\)/.test(ua)) return { name: '이 앱', kakao: false };
    return null;
  }

  function openOutside() {
    location.href = 'kakaotalk://web/openExternal?url=' + encodeURIComponent(location.href);
  }

  function show(app, isIOS) {
    var box = document.getElementById('inapp');
    if (!box || !app) return;
    var where = isIOS ? '사파리로' : '크롬으로';
    var menu = isIOS ? '오른쪽 아래 [⋯] 또는 [공유]' : '오른쪽 위 [⋮]';
    box.innerHTML =
      '<b>' + app.name + ' 안에서는 앱 설치와 알림이 되지 않습니다. ' + where + ' 열어 주세요.</b>' +
      '<div class="row">' +
      (app.kakao ? '<button id="openout" type="button">' + (isIOS ? '사파리로 열기' : '브라우저로 열기') + '</button>' : '') +
      '<button id="copyurl" type="button" class="light">주소 복사</button></div>' +
      '<p id="inappmsg" class="sub">안 되면 화면 ' + menu + ' 메뉴에서 [다른 브라우저로 열기]' + (isIOS ? ' 또는 [Safari로 열기]' : '') + '를 누르세요.</p>';
    box.hidden = false;
    var out = document.getElementById('openout');
    if (out) out.onclick = openOutside;
    document.getElementById('copyurl').onclick = function () {
      var url = location.href.split('#')[0];
      var msg = document.getElementById('inappmsg');
      function manual() {
        msg.textContent = '아래 주소를 길게 눌러 복사한 뒤 ' + where + ' 붙여 넣으세요 : ';
        var input = document.createElement('input');
        input.readOnly = true; input.value = url; msg.appendChild(input); input.select();
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url).then(function () {
          msg.textContent = '주소를 복사했습니다. ' + (isIOS ? '사파리' : '크롬') + ' 주소창에 붙여 넣으세요.';
        }, manual);
      } else manual();
    };
  }

  self.hrInApp = inApp;
  self.hrShowInApp = show;   // 화면 확인용 (크롬에서 안내 모양을 미리 볼 때)
  if (typeof navigator === 'undefined' || typeof document === 'undefined') return;

  var ua = navigator.userAgent;
  var isIOS = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var app = inApp(ua);
  self.HR_INAPP = app;
  if (!app) return;
  show(app, isIOS);
  // 카카오톡 : 처음 한 번은 바로 바깥 브라우저로 연다 (돌아와도 다시 열지 않게 이 창에서 한 번만)
  if (app.kakao) {
    var tried = false;
    try { tried = sessionStorage.getItem('hr-open-outside') === '1'; sessionStorage.setItem('hr-open-outside', '1'); } catch (e) { tried = false; }
    if (!tried) setTimeout(openOutside, 400);
  }
})();
