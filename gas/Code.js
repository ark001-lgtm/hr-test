/**
 * 학급 앱 시험판 — 홈 화면 설치와 휴대폰 알림(웹 푸시)이 되는지 보는 시험용 Apps Script.
 *  · 학생 · 학부모 정보는 다루지 않는다. 시험 기기 목록과 시험 알림 글만 스크립트 속성에 둔다.
 *  · 화면은 https://ark001-lgtm.github.io/hr-test/ 에 있고, 여기는 자료만 주고받는다 (JSON).
 *    Apps Script 화면(HtmlService)을 iframe 으로 띄우면 구글 계정 여러 개로 로그인한 기기에서 열리지 않아서.
 *  · 알림을 보낼 때 VAPID 서명은 Push.js 가 한다. 열쇠는 처음 쓸 때 여기서 만들어 스크립트 속성에만 둔다.
 */

const APP_TITLE = '학급 앱 시험판';
const SHELL_URL = 'https://ark001-lgtm.github.io/hr-test/';   // VAPID 연락처 (개인 정보 대신 껍데기 주소)
const MAX_DEVICES = 30;
const PUSH_HOSTS = /^https:\/\/(fcm\.googleapis\.com|web\.push\.apple\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com)\//;

/** Apps Script 의 바이트(-128~127) ↔ 0~255 */
function toSigned_(bytes) { return bytes.map(function (b) { return b > 127 ? b - 256 : b; }); }
function toUnsigned_(bytes) { return bytes.map(function (b) { return b & 255; }); }

PUSH_CRYPTO = {
  sha256: function (bytes) { return toUnsigned_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, toSigned_(bytes))); },
  hmac: function (key, msg) { return toUnsigned_(Utilities.computeHmacSha256Signature(toSigned_(msg), toSigned_(key))); },
};

function props_() { return PropertiesService.getScriptProperties(); }
function str_(v, max) { return String(v === null || v === undefined ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max || 200); }
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

/** VAPID 열쇠 (없으면 만든다) */
function keys_() {
  const p = props_();
  let raw = p.getProperty('vapid');
  if (raw) return JSON.parse(raw);
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    raw = p.getProperty('vapid');
    if (raw) return JSON.parse(raw);
    let seed = [];
    for (let i = 0; i < 4; i++) seed = seed.concat(ecAscii_(Utilities.getUuid()));
    seed = seed.concat(ecAscii_(String(Date.now())));
    const k = pushNewKeys_(seed);
    p.setProperty('vapid', JSON.stringify(k));
    return k;
  } finally {
    lock.releaseLock();
  }
}

function devices_() {
  const raw = props_().getProperty('devices');
  return raw ? JSON.parse(raw) : [];
}

function message_() {
  const raw = props_().getProperty('msg');
  return raw ? JSON.parse(raw) : { title: '학급 앱', body: '새 소식이 있습니다.', at: 0 };
}

/** 처음 한 번 : 편집기에서 이 함수를 [실행]해 권한을 허용한다 (열쇠도 만든다) */
function setup() {
  const k = keys_();
  Logger.log('준비 끝. 알림 열쇠(공개) : ' + k.pub);
  return k.pub;
}

function doGet(e) {
  const api = e && e.parameter ? e.parameter.api : '';
  if (api === 'vapid') return json_({ key: keys_().pub });
  if (api === 'latest') {
    const m = message_();
    // now : 서버 시각. 기기 시계가 틀려도(선생님 PC 는 53초 늦었다, 12-18) 몇 초 만에 왔는지 잴 수 있게
    return json_({ title: m.title, body: m.body, at: m.at, now: Date.now() });
  }
  if (api === 'status') return json_(status());
  return json_({ ok: true, app: APP_TITLE, note: '학급 앱 시험판이 자료를 주고받는 주소입니다. 화면은 ' + SHELL_URL });
}

/** 앱 껍데기가 보내는 요청 (본문은 JSON 글) */
function doPost(e) {
  let req;
  try { req = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, error: '요청을 읽지 못했습니다' }); }
  if (req && req.action === 'subscribe') return json_(saveDevice_(req.sub, req.label));
  if (req && req.action === 'send') return json_(sendTest(req.text, req.wait));
  if (req && req.action === 'clear') return json_(clearDevices());
  if (req && req.action === 'ack') return json_(ack_(req));
  return json_({ ok: false, error: '모르는 요청입니다' });
}

/** 알림 받을 기기 등록 */
function saveDevice_(sub, label) {
  if (!sub || typeof sub !== 'object') return { ok: false, error: '알림 정보가 없습니다' };
  const endpoint = str_(sub.endpoint, 1000);
  const keys = sub.keys || {};
  if (!PUSH_HOSTS.test(endpoint)) return { ok: false, error: '알 수 없는 알림 서비스입니다' };
  if (!/^[A-Za-z0-9_-]{80,100}$/.test(str_(keys.p256dh, 200)) || !/^[A-Za-z0-9_-]{16,30}$/.test(str_(keys.auth, 60))) {
    return { ok: false, error: '알림 열쇠가 올바르지 않습니다' };
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const list = devices_().filter(function (d) { return d.endpoint !== endpoint; });
    if (list.length >= MAX_DEVICES) return { ok: false, error: '시험 기기는 ' + MAX_DEVICES + '대까지입니다' };
    list.push({ endpoint: endpoint, label: str_(label, 30) || '기기', at: Date.now() });
    props_().setProperty('devices', JSON.stringify(list));
    return { ok: true, count: list.length };
  } finally {
    lock.releaseLock();
  }
}

/** 기기가 알림을 받았다고 알려 옴 (서비스 워커가 보냄). 등록된 기기만 적는다.
 *  shown : 띄우기 함수가 성공했는지, visible : 띄운 뒤 알림 목록에 남아 있는 수
 *  (0 이면 기기가 화면에 안 보여 준 것 : 윈도우 · 안드로이드 알림 설정, 방해 금지 등. 2026-12-18 PC 에서 겪음) */
function ack_(req) {
  const endpoint = str_(req.endpoint, 1000);
  if (!endpoint) return { ok: false };
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const list = devices_();
    const d = list.filter(function (x) { return x.endpoint === endpoint; })[0];
    if (!d) return { ok: false };
    const ms = function (v) { const n = Math.round(Number(v)); return isFinite(n) && n >= 0 && n < 3600000 ? n : null; };
    d.last = { at: Date.now(), shown: req.shown === true, visible: Math.max(0, Math.min(99, Number(req.visible) || 0)), perm: str_(req.perm, 10), err: str_(req.err, 120), arriveMs: ms(req.arriveMs), shownMs: ms(req.shownMs) };
    props_().setProperty('devices', JSON.stringify(list));
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

/** 등록된 기기와 마지막 알림 (푸시 주소는 내보내지 않는다) */
function status() {
  return {
    devices: devices_().map(function (d) { return { label: d.label, at: d.at, kind: kindOf_(d.endpoint), last: d.last || null }; }),
    msg: message_(),
  };
}

function kindOf_(endpoint) {
  if (/web\.push\.apple\.com/.test(endpoint)) return '애플 알림 (아이폰 · 아이패드 · 맥)';
  if (/fcm\.googleapis\.com/.test(endpoint)) return '구글 알림 (안드로이드 · 크롬)';
  if (/mozilla/.test(endpoint)) return '파이어폭스';
  if (/notify\.windows/.test(endpoint)) return '윈도우 엣지';
  return '기타';
}

/** 시험 알림 보내기. waitSec 초 기다렸다가 보낸다 (그 사이 폰 화면을 끄고 기다려 볼 수 있게) */
function sendTest(text, waitSec) {
  const body = str_(text, 80) || '시험 알림입니다.';
  const cache = CacheService.getScriptCache();
  if (!devices_().length) return { ok: false, error: '알림 받기를 누른 기기가 아직 없습니다.' };
  if (cache.get('sending')) return { ok: false, error: '조금 전에 보냈습니다. 20초 뒤에 다시 눌러 주세요.' };
  cache.put('sending', '1', 20);

  const wait = Math.max(0, Math.min(15, Number(waitSec) || 0));
  if (wait) Utilities.sleep(wait * 1000);

  const devices = devices_();
  if (!devices.length) return { ok: false, error: '알림 받기를 누른 기기가 아직 없습니다.' };
  const t0 = Date.now();
  // 보내는 때 : 기기가 "보낸 뒤 몇 초 만에 받았는지" 잴 때 쓴다 (기다린 시간은 빼고)
  props_().setProperty('msg', JSON.stringify({ title: '학급 앱 (시험)', body: body, at: t0 }));
  const k = keys_();
  const now = Math.floor(t0 / 1000);
  const auth = {};
  const requests = devices.map(function (d) {
    const origin = /^https:\/\/[^\/]+/.exec(d.endpoint)[0];
    if (!auth[origin]) auth[origin] = vapidCached_(d.endpoint, k, now);
    return {
      url: d.endpoint,
      method: 'post',
      headers: { Authorization: auth[origin], TTL: '3600', Urgency: 'high' },
      muteHttpExceptions: true,
    };
  });
  const res = UrlFetchApp.fetchAll(requests);

  const gone = {};
  const results = devices.map(function (d, i) {
    const code = res[i].getResponseCode();
    if (code === 404 || code === 410) gone[d.endpoint] = true;
    return { label: d.label, kind: kindOf_(d.endpoint), code: code, ok: code >= 200 && code < 300, text: code >= 300 ? str_(res[i].getContentText(), 200) : '' };
  });
  if (Object.keys(gone).length) {
    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      props_().setProperty('devices', JSON.stringify(devices_().filter(function (d) { return !gone[d.endpoint]; })));
    } finally {
      lock.releaseLock();
    }
  }
  return { ok: true, results: results, ms: Date.now() - t0 };
}

/** VAPID 서명은 12시간 쓸 수 있으므로 알림 서비스마다 6시간 기억해 둔다 (보낼 때마다 서명하지 않게) */
function vapidCached_(endpoint, k, nowSec) {
  const origin = /^https:\/\/[^\/]+/.exec(endpoint)[0];
  const cache = CacheService.getScriptCache();
  const key = 'vapid:' + k.pub.slice(0, 16) + ':' + origin;
  const hit = cache.get(key);
  if (hit) return hit;
  const v = pushVapidAuth_(endpoint, k, nowSec, SHELL_URL);
  cache.put(key, v, 6 * 3600 - 60);
  return v;
}

/** 시험 기기 목록 비우기 */
function clearDevices() {
  props_().deleteProperty('devices');
  return { ok: true };
}
