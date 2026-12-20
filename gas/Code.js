/**
 * 학급 앱 시험판 — 홈 화면 설치와 휴대폰 알림(웹 푸시)이 되는지 보는 시험용 Apps Script.
 *  · 학생 · 학부모 정보는 다루지 않는다. 시험 기기와 시험 알림 글만 스크립트 속성에 둔다.
 *  · 화면은 https://ark001-lgtm.github.io/hr-test/ 에 있고, 여기는 자료만 주고받는다 (JSON).
 *    Apps Script 화면(HtmlService)을 iframe 으로 띄우면 구글 계정 여러 개로 로그인한 기기에서 열리지 않아서.
 *  · 알림을 보낼 때 VAPID 서명은 Push.js 가 한다. 열쇠는 처음 쓸 때 여기서 만들어 스크립트 속성에만 둔다.
 *
 * 알림이 빠짐없이 가도록 (2026-12-21 선생님 : "속도보다, 앱을 가진 사람 모두에게 오류 없이. 골라서도 보낼 수 있게")
 *  · 기기마다 스크립트 속성 하나 ('dev:아이디'). 한 속성은 9KB 까지라 기기 목록 하나에 모으면 기기가 많을 때 넘친다.
 *  · 기기마다 알림함(최근 몇 개). 푸시에는 글을 싣지 않고, 기기가 자기 알림함을 가져와 띄운다.
 *    "가장 최근 알림 하나"를 모두가 가져가면, 골라서 보낸 알림이 다른 사람에게 보이거나 글이 섞일 수 있어서.
 *    알림함은 그 기기의 푸시 주소(그 기기와 이 서버만 아는 긴 주소)로만 가져갈 수 있다.
 *  · 알림 서비스가 잠깐 안 받으면(429 · 5xx · 연결 오류) 한 번 더 보낸다. 사라진 등록(404 · 410)은 지우고,
 *    그 기기에서 앱을 다시 열면 저절로 다시 등록된다 (app.js).
 *  · 폰이 꺼져 있어도 7일 동안은 켜지면 받는다 (TTL).
 */

const APP_TITLE = '학급 앱 시험판';
const NOTICE_TITLE = '학급 앱 (시험)';
const SHELL_URL = 'https://ark001-lgtm.github.io/hr-test/';   // VAPID 연락처 (개인 정보 대신 껍데기 주소)
const MAX_DEVICES = 150;
const INBOX_KEEP = 5;            // 기기마다 남겨 두는 최근 알림 수
const PUSH_TTL = 7 * 24 * 3600;  // 꺼져 있던 기기가 켜지면 받을 수 있는 시간 (초)
const DEV = 'dev:';              // 기기 속성 이름 앞머리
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
function newId_() { return Utilities.getUuid().replace(/-/g, '').slice(0, 16); }
function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return fn(); } finally { lock.releaseLock(); }
}

/** VAPID 열쇠 (없으면 만든다) */
function keys_() {
  const p = props_();
  let raw = p.getProperty('vapid');
  if (raw) return JSON.parse(raw);
  return withLock_(function () {
    raw = p.getProperty('vapid');
    if (raw) return JSON.parse(raw);
    let seed = [];
    for (let i = 0; i < 4; i++) seed = seed.concat(ecAscii_(Utilities.getUuid()));
    seed = seed.concat(ecAscii_(String(Date.now())));
    const k = pushNewKeys_(seed);
    p.setProperty('vapid', JSON.stringify(k));
    return k;
  });
}

/* ───────── 기기 ───────── */

/** 등록된 기기 모두 (등록한 차례) */
function devices_() {
  const all = props_().getProperties();
  const list = [];
  Object.keys(all).forEach(function (k) {
    if (k.indexOf(DEV) !== 0) return;
    try { list.push(JSON.parse(all[k])); } catch (e) { /* 깨진 것은 건너뛴다 */ }
  });
  return list.sort(function (a, b) { return a.at - b.at; });
}

/** 예전 방식(속성 'devices' 하나에 목록)이 남아 있으면 기기마다 나눠 옮긴다. 요청 처음에 (잠금 밖에서) 부른다 */
function migrate_() {
  if (!props_().getProperty('devices')) return;
  withLock_(function () {
    const raw = props_().getProperty('devices');
    if (!raw) return;
    const out = {};
    JSON.parse(raw).forEach(function (d) {
      const id = newId_();
      out[DEV + id] = JSON.stringify({ id: id, endpoint: d.endpoint, label: d.label, name: '', at: d.at, inbox: [], got: [] });
    });
    props_().setProperties(out);
    props_().deleteProperty('devices');
    props_().deleteProperty('msg');
  });
}

function putDevices_(list) {
  const out = {};
  list.forEach(function (d) { out[DEV + d.id] = JSON.stringify(d); });
  if (list.length) props_().setProperties(out);
}

function byEndpoint_(endpoint) {
  return devices_().filter(function (d) { return d.endpoint === endpoint; })[0] || null;
}

/** 알림 받을 기기 등록 (앱을 열 때마다 다시 와도 된다 : 같은 기기는 한 줄, 아이디와 알림함은 그대로).
 *  old : 브라우저가 등록을 새것으로 바꿨을 때(pushsubscriptionchange) 예전 푸시 주소. 그 기기의 이름 · 알림함을 이어받는다 */
function saveDevice_(sub, label, name, old) {
  if (!sub || typeof sub !== 'object') return { ok: false, error: '알림 정보가 없습니다' };
  const endpoint = str_(sub.endpoint, 1000);
  const keys = sub.keys || {};
  if (!PUSH_HOSTS.test(endpoint)) return { ok: false, error: '알 수 없는 알림 서비스입니다' };
  if (!/^[A-Za-z0-9_-]{80,100}$/.test(str_(keys.p256dh, 200)) || !/^[A-Za-z0-9_-]{16,30}$/.test(str_(keys.auth, 60))) {
    return { ok: false, error: '알림 열쇠가 올바르지 않습니다' };
  }
  return withLock_(function () {
    const list = devices_();
    let d = list.filter(function (x) { return x.endpoint === endpoint; })[0];
    const prev = old ? list.filter(function (x) { return x.endpoint === str_(old, 1000) && x.endpoint !== endpoint; })[0] : null;
    if (!d && prev) d = prev;   // 아이디가 같아야 선생님이 고른 목록이 그대로 맞는다
    if (!d) {
      if (list.length >= MAX_DEVICES) return { ok: false, error: '기기는 ' + MAX_DEVICES + '대까지입니다' };
      d = { id: newId_(), inbox: [], got: [] };
      list.push(d);
    }
    d.endpoint = endpoint;
    d.label = str_(label, 30) || d.label || '기기';
    if (name !== undefined && name !== null) d.name = str_(name, 20);
    d.name = d.name || '';
    d.at = d.at || Date.now();
    d.seen = Date.now();
    putDevices_([d]);
    return { ok: true, id: d.id, count: list.length };
  });
}

/** 기기가 알림을 받아 띄웠다고 알려 옴 (서비스 워커가 보냄) */
function ack_(req) {
  const endpoint = str_(req.endpoint, 1000);
  if (!endpoint) return { ok: false };
  return withLock_(function () {
    const d = byEndpoint_(endpoint);
    if (!d) return { ok: false };
    const mids = (Array.isArray(req.mids) ? req.mids : []).map(function (m) { return str_(m, 20); }).filter(String);
    d.got = mids.concat((d.got || []).filter(function (m) { return mids.indexOf(m) < 0; })).slice(0, 20);
    d.last = { at: Date.now(), shown: req.shown === true, err: str_(req.err, 120) };
    putDevices_([d]);
    return { ok: true };
  });
}

/** 기기의 알림함 : 푸시 주소로만 가져간다 (다른 기기의 알림은 보이지 않는다) */
function inbox_(req) {
  const d = byEndpoint_(str_(req.endpoint, 1000));
  if (!d) return { ok: false, error: '등록되지 않은 기기입니다' };
  return { ok: true, msgs: d.inbox || [] };
}

/** 등록된 기기와 마지막으로 보낸 알림 (푸시 주소 · 알림 글은 내보내지 않는다) */
function status() {
  const raw = props_().getProperty('lastSend');
  return {
    devices: devices_().map(function (d) {
      return { id: d.id, name: d.name || '', label: d.label, at: d.at, kind: kindOf_(d.endpoint), last: d.last || null, got: d.got || [] };
    }),
    lastSend: raw ? JSON.parse(raw) : null,
  };
}

function kindOf_(endpoint) {
  if (/web\.push\.apple\.com/.test(endpoint)) return '애플 알림 (아이폰 · 아이패드 · 맥)';
  if (/fcm\.googleapis\.com/.test(endpoint)) return '구글 알림 (안드로이드 · 크롬)';
  if (/mozilla/.test(endpoint)) return '파이어폭스';
  if (/notify\.windows/.test(endpoint)) return '윈도우 엣지';
  return '기타';
}

/* ───────── 보내기 ───────── */

/** 알림 보내기.
 *  to : 'all'(모두) 또는 기기 아이디 목록(골라서). waitSec 초 기다렸다가 보낸다 (폰 화면을 끄고 잠금 화면을 보는 시험용)
 *  돌려줌 : { ok, mid, sent, failed, results: [{ id, name, label, kind, ok, code, reason }] } */
function sendNotice(text, to, waitSec) {
  const body = str_(text, 150);
  if (!body) return { ok: false, error: '알림 글을 적어 주세요.' };
  const all = to === 'all';
  if (!all && !Array.isArray(to)) return { ok: false, error: '받을 사람을 알 수 없습니다.' };
  const pick = all ? [] : to.map(function (x) { return str_(x, 20); });
  if (!all && !pick.length) return { ok: false, error: '받을 사람을 골라 주세요.' };
  if (!devices_().length) return { ok: false, error: '알림 받기를 누른 기기가 아직 없습니다.' };

  const wait = Math.max(0, Math.min(15, Number(waitSec) || 0));
  if (wait) Utilities.sleep(wait * 1000);

  // ① 받을 기기마다 알림함에 넣는다 (푸시보다 먼저 : 기기가 푸시를 받자마자 가져갈 수 있게)
  const msg = { mid: newId_(), title: NOTICE_TITLE, body: body, at: Date.now() };
  const targets = withLock_(function () {
    const list = devices_().filter(function (d) { return all || pick.indexOf(d.id) >= 0; });
    list.forEach(function (d) { d.inbox = [msg].concat(d.inbox || []).slice(0, INBOX_KEEP); });
    putDevices_(list);
    props_().setProperty('lastSend', JSON.stringify({ mid: msg.mid, at: msg.at, to: list.map(function (d) { return d.id; }), all: all }));
    return list;
  });
  if (!targets.length) return { ok: false, error: '고른 기기가 목록에 없습니다. 새로 고쳐 주세요.' };

  // ② 푸시. 잠깐 안 받는 곳은 2초 뒤 한 번 더
  const codes = pushAll_(targets);
  const again = [];
  codes.forEach(function (c, i) { if (retryable_(c)) again.push(i); });
  if (again.length) {
    Utilities.sleep(2000);
    const second = pushAll_(again.map(function (i) { return targets[i]; }));
    again.forEach(function (i, j) { codes[i] = second[j]; });
  }

  // ③ 사라진 등록은 지운다
  const gone = targets.filter(function (d, i) { return codes[i] === 404 || codes[i] === 410; });
  if (gone.length) withLock_(function () { gone.forEach(function (d) { props_().deleteProperty(DEV + d.id); }); });

  const results = targets.map(function (d, i) {
    const c = codes[i];
    const ok = c >= 200 && c < 300;
    return { id: d.id, name: d.name || '', label: d.label, kind: kindOf_(d.endpoint), ok: ok, code: c, reason: ok ? '' : reason_(c) };
  });
  const sent = results.filter(function (r) { return r.ok; }).length;
  return { ok: true, mid: msg.mid, sent: sent, failed: results.length - sent, results: results };
}

/** 예전 화면(10초 뒤 · 지금 보내기)과 같은 이름. 모두에게 */
function sendTest(text, waitSec) { return sendNotice(text, 'all', waitSec); }

function retryable_(code) { return code === 0 || code === 429 || code >= 500; }

function reason_(code) {
  if (code === 404 || code === 410) return '이 기기의 알림 등록이 없어졌습니다. 그 기기에서 앱을 한 번 열면 다시 등록됩니다.';
  if (code === 403 || code === 401) return '알림 열쇠가 맞지 않습니다. 그 기기에서 앱을 열고 [다시 등록]을 눌러 주세요.';
  if (code === 0) return '알림 서비스에 닿지 못했습니다 (두 번 시도). 잠시 뒤 다시 보내 주세요.';
  if (code === 429) return '알림 서비스가 바쁩니다 (두 번 시도). 잠시 뒤 다시 보내 주세요.';
  if (code >= 500) return '알림 서비스 쪽 오류입니다 (두 번 시도). 잠시 뒤 다시 보내 주세요.';
  return '보내지 못했습니다 (' + code + ').';
}

/** 기기들에 푸시를 보내고 응답 번호를 돌려준다 (연결 오류는 0). 50대씩 나눠 보낸다 */
function pushAll_(devices) {
  const k = keys_();
  const now = Math.floor(Date.now() / 1000);
  const auth = {};
  const requests = devices.map(function (d) {
    const origin = /^https:\/\/[^\/]+/.exec(d.endpoint)[0];
    if (!auth[origin]) auth[origin] = vapidCached_(d.endpoint, k, now);
    return {
      url: d.endpoint,
      method: 'post',
      headers: { Authorization: auth[origin], TTL: String(PUSH_TTL), Urgency: 'high' },
      muteHttpExceptions: true,
    };
  });
  const codes = [];
  for (let i = 0; i < requests.length; i += 50) {
    const part = requests.slice(i, i + 50);
    let res;
    try {
      res = UrlFetchApp.fetchAll(part).map(function (r) { return r.getResponseCode(); });
    } catch (e) {
      // 한 곳의 연결 오류로 묶음 전체가 실패하면 하나씩 다시 보낸다
      res = part.map(function (req) {
        try { return UrlFetchApp.fetch(req.url, req).getResponseCode(); } catch (e2) { return 0; }
      });
    }
    Array.prototype.push.apply(codes, res);
  }
  return codes;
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
  withLock_(function () {
    const p = props_();
    Object.keys(p.getProperties()).forEach(function (k) {
      if (k.indexOf(DEV) === 0 || k === 'devices' || k === 'lastSend' || k === 'msg') p.deleteProperty(k);
    });
  });
  return { ok: true };
}

/* ───────── 입구 ───────── */

/** 처음 한 번 : 편집기에서 이 함수를 [실행]해 권한을 허용한다 (열쇠도 만든다) */
function setup() {
  const k = keys_();
  Logger.log('준비 끝. 알림 열쇠(공개) : ' + k.pub);
  return k.pub;
}

function doGet(e) {
  migrate_();
  const api = e && e.parameter ? e.parameter.api : '';
  if (api === 'vapid') return json_({ key: keys_().pub });
  // 예전 서비스 워커용 : 누구에게 간 알림인지 모르므로 글 없이 안내만 (앱을 열면 새 방식으로 바뀐다)
  if (api === 'latest') return json_({ title: '학급 앱', body: '새 소식이 있습니다. 앱을 열어 확인하세요.', at: 0 });
  if (api === 'status') return json_(status());
  return json_({ ok: true, app: APP_TITLE, note: '학급 앱 시험판이 자료를 주고받는 주소입니다. 화면은 ' + SHELL_URL });
}

/** 앱 껍데기가 보내는 요청 (본문은 JSON 글) */
function doPost(e) {
  let req;
  try { req = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, error: '요청을 읽지 못했습니다' }); }
  if (!req || typeof req !== 'object') return json_({ ok: false, error: '요청을 읽지 못했습니다' });
  migrate_();
  if (req.action === 'subscribe') return json_(saveDevice_(req.sub, req.label, req.name, req.old));
  if (req.action === 'send') return json_(sendNotice(req.text, req.to === 'all' || req.to === undefined ? 'all' : req.to, req.wait));
  if (req.action === 'inbox') return json_(inbox_(req));
  if (req.action === 'ack') return json_(ack_(req));
  if (req.action === 'clear') return json_(clearDevices());
  return json_({ ok: false, error: '모르는 요청입니다' });
}
