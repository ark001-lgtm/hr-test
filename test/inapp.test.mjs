// 앱 안 브라우저(카카오톡 등) 알아보기 시험
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const src = fs.readFileSync(new URL('../inapp.js', import.meta.url), 'utf8');
const ctx = { self: {} };   // navigator · document 가 없으면 알아보는 함수만 만든다
vm.runInNewContext(src, ctx);
const inApp = (ua) => { const r = ctx.self.hrInApp(ua); return r ? { ...r } : null; };

const UA = {
  kakaoAndroid: 'Mozilla/5.0 (Linux; Android 14; SM-S921N Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.135 Mobile Safari/537.36;KAKAOTALK 2410870',
  kakaoIOS: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 KAKAOTALK 10.9.0',
  kakaoIPad: 'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 KAKAOTALK 10.8.5',
  naverIOS: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 NAVER(inapp; search; 2000; 12.0.5; 15PRO)',
  instagram: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 312.0.0.32.112 (iPhone14,5; iOS 17_2; ko_KR; ko)',
  otherWebView: 'Mozilla/5.0 (Linux; Android 13; SM-X710N Build/TP1A.220624.014; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.6099.144 Safari/537.36',
  chromeAndroid: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  chromeTab: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  samsung: 'Mozilla/5.0 (Linux; Android 14; SAMSUNG SM-S921N) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36',
  safariIOS: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  safariIPad: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  chromePC: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
};

test('카카오톡 (안드로이드 · 아이폰 · 아이패드) 은 앱 안 브라우저, 바로 열기 됨', () => {
  for (const k of ['kakaoAndroid', 'kakaoIOS', 'kakaoIPad']) assert.deepEqual(inApp(UA[k]), { name: '카카오톡', kakao: true }, k);
});

test('네이버 앱 · 인스타그램 · 다른 앱 안 화면도 알아본다 (안내만)', () => {
  assert.deepEqual(inApp(UA.naverIOS), { name: '네이버 앱', kakao: false });
  assert.deepEqual(inApp(UA.instagram), { name: '인스타그램', kakao: false });
  assert.deepEqual(inApp(UA.otherWebView), { name: '이 앱', kakao: false });
});

test('크롬 · 사파리 · 삼성 인터넷 · PC 는 그대로 (안내 없음)', () => {
  for (const k of ['chromeAndroid', 'chromeTab', 'samsung', 'safariIOS', 'safariIPad', 'chromePC']) assert.equal(inApp(UA[k]), null, k);
});

test('바깥 브라우저 여는 주소 : 카카오톡 openExternal, 처음 한 번만', () => {
  assert.match(src, /kakaotalk:\/\/web\/openExternal\?url=' \+ encodeURIComponent\(location\.href\)/);
  assert.match(src, /sessionStorage\.getItem\('hr-open-outside'\)/);
});

test('index.html : 안내 칸이 맨 위, inapp.js 가 먼저', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(html.indexOf('id="inapp"') < html.indexOf('id="bar"'));
  assert.match(html, /<script src="inapp.js"><\/script>\s*<script src="config.js"><\/script>\s*<script src="app.js"><\/script>/);
});
