// 시험 : 알림 서명(Push.js)과 시험판 서버(Code.js)를 가짜 Apps Script 위에서 돌린다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import vm from 'node:vm';

const read = (f) => fs.readFileSync(new URL('../gas/' + f, import.meta.url), 'utf8');

/** Apps Script 처럼 바이트를 -128~127 로만 받고 돌려준다 */
function signedOnly(bytes) {
  for (const b of bytes) if (!Number.isInteger(b) || b < -128 || b > 127) throw new Error('Apps Script 바이트가 아님 : ' + b);
  return Buffer.from(bytes.map((b) => b & 255));
}
const toSigned = (buf) => [...buf].map((b) => (b > 127 ? b - 256 : b));

function gas(fetchCode = () => 201) {
  const props = new Map();
  const cache = new Map();
  const fetched = [];
  let now = Date.UTC(2026, 11, 18, 5, 0, 0);
  const ctx = {
    console,
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' },
      computeDigest: (alg, bytes) => toSigned(crypto.createHash(alg).update(signedOnly(bytes)).digest()),
      computeHmacSha256Signature: (value, key) => toSigned(crypto.createHmac('sha256', signedOnly(key)).update(signedOnly(value)).digest()),
      getUuid: () => crypto.randomUUID(),
      sleep: (ms) => { now += ms; },
    },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: (k) => (props.has(k) ? props.get(k) : null),
      setProperty: (k, v) => { assert.ok(String(v).length < 9000, '스크립트 속성 하나는 9KB 아래'); props.set(k, String(v)); },
      deleteProperty: (k) => props.delete(k),
    }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    CacheService: { getScriptCache: () => ({ get: (k) => cache.get(k) || null, put: (k, v) => cache.set(k, v) }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (s) => ({ text: s, setMimeType() { return this; } }) },
    HtmlService: {
      XFrameOptionsMode: { ALLOWALL: 'ALLOWALL' },
      createHtmlOutputFromFile: (f) => ({ file: f, meta: {}, setTitle(t) { this.title = t; return this; }, addMetaTag(k, v) { this.meta[k] = v; return this; }, setXFrameOptionsMode(m) { this.xfo = m; return this; } }),
    },
    UrlFetchApp: { fetchAll: (reqs) => reqs.map((r) => { fetched.push(r); const c = fetchCode(r.url); return { getResponseCode: () => c, getContentText: () => (c >= 300 ? 'gone' : '') }; }) },
    Logger: { log() {} },
    Date: class extends Date { constructor(...a) { super(...(a.length ? a : [now])); } static now() { return now; } },
  };
  vm.createContext(ctx);
  vm.runInContext(read('Push.js'), ctx, { filename: 'Push.js' });
  vm.runInContext(read('Code.js'), ctx, { filename: 'Code.js' });
  // Apps Script 처럼 Code.js 를 먼저 읽어도 PUSH_CRYPTO 가 지워지지 않는지
  vm.runInContext(read('Push.js'), ctx, { filename: 'Push.js (다시)' });
  return { ctx, props, fetched, run: (code) => vm.runInContext(code, ctx) };
}

const ascii = (s) => [...Buffer.from(s, 'ascii')];
const hex = (bytes) => Buffer.from(bytes).toString('hex');

function fakeSubscription(host = 'https://fcm.googleapis.com/fcm/send/') {
  const ua = crypto.createECDH('prime256v1'); ua.generateKeys();
  return {
    endpoint: host + crypto.randomBytes(24).toString('base64url'),
    keys: { p256dh: ua.getPublicKey().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') },
  };
}

function verifyJwt(auth, pubB64u) {
  const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(auth);
  assert.ok(m, 'Authorization 모양 : ' + auth);
  assert.equal(m[4], pubB64u);
  const pub = Buffer.from(pubB64u, 'base64url');
  const key = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') }, format: 'jwk' });
  const ok = crypto.verify('sha256', Buffer.from(m[1] + '.' + m[2]), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(m[3], 'base64url'));
  assert.ok(ok, 'VAPID 서명이 맞아야 한다');
  return { head: JSON.parse(Buffer.from(m[1], 'base64url')), body: JSON.parse(Buffer.from(m[2], 'base64url')) };
}

test('RFC 6979 시험값 (P-256, SHA-256, "sample") 과 같은 서명', () => {
  const g = gas();
  g.ctx.msg = ascii('sample');
  const sig = g.run("ecdsaSign_(BigInt('0xC9AFA9D845BA75166B5C215767B1D6934E50C3DB36E89B127B8A622B120F6721'), msg)");
  assert.equal(hex(sig.slice(0, 32)), 'efd48b2aacb6a8fd1140dd9cd45e81d69d2c877b56aaf991c34d0ea84eaf3716');
  assert.equal(hex(sig.slice(32)), 'f7cb1c942d657c41d436c7a1b6e29f65f3e900dbb9aff4064dc4ab2f843acda8');
  g.ctx.msg = ascii('test');
  const sig2 = g.run("ecdsaSign_(BigInt('0xC9AFA9D845BA75166B5C215767B1D6934E50C3DB36E89B127B8A622B120F6721'), msg)");
  assert.equal(hex(sig2.slice(0, 32)), 'f1abb023518351cd71d881567b1ea663ed3efcf6c5132b354f28d3b0b7d38367');
  assert.equal(hex(sig2.slice(32)), '019f4113742a2b14bd25926b49c649155f267e60d3814b4c0cc84250e46f0083');
});

test('공개 열쇠 계산이 Node 와 같다', () => {
  const g = gas();
  for (let i = 0; i < 5; i++) {
    const node = crypto.createECDH('prime256v1'); node.generateKeys();
    const d = node.getPrivateKey('hex');
    const mine = g.run(`(function(){ var Q = ecMul_(BigInt('0x${d}'), EC_G); return ecB64u_([4].concat(ecBigTo32_(Q[0]), ecBigTo32_(Q[1]))); })()`);
    assert.equal(mine, node.getPublicKey().toString('base64url'));
  }
});

test('서명을 Node 가 확인한다 (여러 글, 시간)', () => {
  const g = gas();
  const keys = g.run('pushNewKeys_(ecAscii_("seed-" + Math.random()))');
  const pub = Buffer.from(keys.pub, 'base64url');
  const key = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') }, format: 'jwk' });
  const t0 = Date.now();
  for (let i = 0; i < 10; i++) {
    const msg = crypto.randomBytes(1 + i * 13);
    g.ctx.msg = [...msg];
    g.ctx.keyHex = keys.d;
    const sig = Buffer.from(g.run("ecdsaSign_(BigInt('0x' + keyHex), msg)"));
    assert.ok(crypto.verify('sha256', msg, { key, dsaEncoding: 'ieee-p1363' }, sig), '서명 ' + i);
  }
  console.log('  서명 10번 :', Date.now() - t0, 'ms');
});

test('base64url 이 Node 와 같다', () => {
  const g = gas();
  for (let n = 0; n < 40; n++) {
    const b = crypto.randomBytes(n);
    g.ctx.b = [...b];
    assert.equal(g.run('ecB64u_(b)'), b.toString('base64url'));
    assert.deepEqual([...g.run('ecFromB64u_(' + JSON.stringify(b.toString('base64url')) + ')')], [...b]);
  }
});

test('알림 받기 등록 : 맞는 것만, 같은 기기는 한 줄', () => {
  const g = gas();
  const post = (o) => JSON.parse(g.ctx.doPost({ postData: { contents: JSON.stringify(o) } }).text);
  const a = fakeSubscription();
  assert.deepEqual(post({ action: 'subscribe', sub: a, label: '선생님 폰' }), { ok: true, count: 1 });
  assert.deepEqual(post({ action: 'subscribe', sub: a, label: '선생님 폰' }), { ok: true, count: 1 });
  assert.equal(post({ action: 'subscribe', sub: fakeSubscription('https://web.push.apple.com/'), label: 'iPhone' }).count, 2);
  assert.equal(post({ action: 'subscribe', sub: fakeSubscription('https://evil.example.com/'), label: 'x' }).ok, false);
  assert.equal(post({ action: 'subscribe', sub: { ...a, keys: { p256dh: 'short', auth: 'x' } } }).ok, false);
  assert.equal(post({ action: 'nope' }).ok, false);
  assert.equal(JSON.parse(g.ctx.doPost({ postData: { contents: '{깨짐' } }).text).ok, false);
  for (let i = 0; i < 40; i++) post({ action: 'subscribe', sub: fakeSubscription(), label: 'x' + i });
  assert.equal(JSON.parse(g.props.get('devices')).length, 30);
  const st = JSON.parse(JSON.stringify(g.ctx.status()));
  assert.equal(st.devices[1].kind, '애플 알림 (아이폰 · 아이패드 · 맥)');
  assert.ok(!('endpoint' in st.devices[0]), '화면에는 푸시 주소를 보내지 않는다');
});

test('받았다는 알림(ack) : 등록된 기기만, 화면에 보였는지 적는다', () => {
  const g = gas();
  const post = (o) => JSON.parse(g.ctx.doPost({ postData: { contents: JSON.stringify(o) } }).text);
  const a = fakeSubscription(), b = fakeSubscription();
  post({ action: 'subscribe', sub: a, label: 'Android 폰' });
  post({ action: 'subscribe', sub: b, label: 'PC' });
  assert.equal(post({ action: 'ack', endpoint: 'https://fcm.googleapis.com/fcm/send/없는기기', shown: true, visible: 1 }).ok, false);
  assert.equal(post({ action: 'ack' }).ok, false);
  assert.equal(post({ action: 'ack', endpoint: a.endpoint, shown: true, visible: 0, perm: 'granted', err: '' }).ok, true);
  assert.equal(post({ action: 'ack', endpoint: b.endpoint, shown: 'yes', visible: 'x' }).ok, true);
  const st = JSON.parse(JSON.stringify(g.ctx.status()));
  assert.equal(st.devices[0].last.shown, true);
  assert.equal(st.devices[0].last.visible, 0, '띄웠지만 기기가 안 보여 줌');
  assert.equal(st.devices[0].last.perm, 'granted');
  assert.equal(st.devices[1].last.shown, false, 'true 가 아니면 false');
  assert.equal(st.devices[1].last.visible, 0);
  assert.equal(post({ action: 'ack', endpoint: a.endpoint, shown: true, arriveMs: 1830.4, shownMs: 3120 }).ok, true);
  const st2 = JSON.parse(JSON.stringify(g.ctx.status()));
  assert.equal(st2.devices[0].last.arriveMs, 1830);
  assert.equal(st2.devices[0].last.shownMs, 3120);
  assert.equal(st2.devices[1].last.arriveMs, null, '시간이 없으면 null');
  assert.equal(post({ action: 'ack', endpoint: a.endpoint, shown: true, arriveMs: -5, shownMs: 'x' }).ok, true);
  assert.equal(JSON.parse(JSON.stringify(g.ctx.status())).devices[0].last.arriveMs, null, '이상한 값은 버림');
  assert.ok(st.devices[0].last.at > 0);
  assert.ok(!('endpoint' in st.devices[0]));
});

test('보내기 : 서비스마다 맞는 VAPID, 사라진 기기는 지운다, 20초 안에 두 번은 막는다', () => {
  const g = gas((url) => (url.includes('gone') ? 410 : 201));
  const post = (o) => JSON.parse(g.ctx.doPost({ postData: { contents: JSON.stringify(o) } }).text);
  const fcm = fakeSubscription();
  const apple = fakeSubscription('https://web.push.apple.com/');
  const gone = fakeSubscription('https://fcm.googleapis.com/fcm/send/gone');
  post({ action: 'subscribe', sub: fcm, label: '안드로이드' });
  post({ action: 'subscribe', sub: apple, label: '아이폰' });
  post({ action: 'subscribe', sub: gone, label: '지운 앱' });

  const r = JSON.parse(JSON.stringify(g.ctx.sendTest('새 가정통신문 : 겨울방학 안내', 10)));
  assert.ok(typeof r.ms === 'number' && r.ms >= 0, '서버가 보내는 데 걸린 시간');
  assert.equal(r.ok, true);
  assert.deepEqual(r.results.map((x) => x.ok), [true, true, false]);
  assert.equal(r.results[2].code, 410);
  assert.equal(g.fetched.length, 3);
  const pub = JSON.parse(g.props.get('vapid')).pub;
  for (const req of g.fetched) {
    assert.equal(req.method, 'post');
    assert.equal(req.headers.TTL, '3600');
    assert.equal(req.payload, undefined, '알림 글은 푸시에 싣지 않는다');
    const { head, body } = verifyJwt(req.headers.Authorization, pub);
    assert.equal(head.alg, 'ES256');
    assert.equal(body.aud, new URL(req.url).origin);
    assert.equal(body.sub, 'https://ark001-lgtm.github.io/hr-test/');
    assert.ok(body.exp > Date.UTC(2026, 11, 18, 5) / 1000 && body.exp <= Date.UTC(2026, 11, 18, 5) / 1000 + 13 * 3600);
  }
  assert.equal(JSON.parse(g.props.get('devices')).length, 2, '410 기기는 지운다');
  const latest = JSON.parse(g.ctx.doGet({ parameter: { api: 'latest' } }).text);
  assert.equal(latest.body, '새 가정통신문 : 겨울방학 안내');
  assert.equal(g.ctx.sendTest('또', 0).ok, false, '20초 안에 다시 보내기는 막는다');
});

test('doGet · doPost : 열쇠는 한 번 만들어 그대로, 모두 JSON', () => {
  const g = gas();
  const k1 = JSON.parse(g.ctx.doGet({ parameter: { api: 'vapid' } }).text).key;
  const k2 = JSON.parse(g.ctx.doGet({ parameter: { api: 'vapid' } }).text).key;
  assert.equal(k1, k2);
  assert.equal(Buffer.from(k1, 'base64url').length, 65);
  assert.equal(g.ctx.setup(), k1);
  assert.equal(JSON.parse(g.ctx.doGet({ parameter: {} }).text).ok, true);
  assert.deepEqual(JSON.parse(g.ctx.doGet({ parameter: { api: 'status' } }).text).devices, []);
  const post = (o) => JSON.parse(g.ctx.doPost({ postData: { contents: JSON.stringify(o) } }).text);
  assert.equal(post({ action: 'send', text: 'x' }).error, '알림 받기를 누른 기기가 아직 없습니다.');
  post({ action: 'subscribe', sub: fakeSubscription(), label: '폰' });
  assert.equal(JSON.parse(g.ctx.doGet({ parameter: { api: 'status' } }).text).devices.length, 1);
  assert.deepEqual(post({ action: 'clear' }), { ok: true });
  assert.equal(JSON.parse(g.ctx.doGet({ parameter: { api: 'status' } }).text).devices.length, 0);
  assert.doesNotMatch(read('Code.js'), /HtmlService\./, 'Apps Script 화면을 쓰지 않는다');
  assert.equal(JSON.parse(g.ctx.doGet({ parameter: { api: 'latest' } }).text).title, '학급 앱');
});

test('Apps Script 가 올릴 때 막는 글이 없다 (BigInt 글자 0n 등)', () => {
  for (const f of ['Push.js', 'Code.js']) {
    const code = read(f).replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.doesNotMatch(code, /\b\d+n\b/, f + ' 에 BigInt 글자가 있다');
    assert.doesNotMatch(code, /\*\*|\?\.|\?\?/, f + ' 에 새 문법(**, ?., ??)이 있다');
  }
});
