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

/** fetchCode(url, n) : 그 주소에 n 번째(1부터) 보낼 때의 응답 번호. 'throw' 면 연결 오류.
 *  fetchAllThrows : true 면 fetchAll 이 통째로 실패한다 (한 곳의 연결 오류) */
function gas(fetchCode = () => 201, opt = {}) {
  const props = new Map();
  const cache = new Map();
  const fetched = [];
  const tries = new Map();
  let now = Date.UTC(2026, 11, 18, 5, 0, 0);
  const checkSize = (k, v) => assert.ok(String(v).length < 9000, '스크립트 속성 하나는 9KB 아래 : ' + k);
  const answer = (r) => {
    const n = (tries.get(r.url) || 0) + 1; tries.set(r.url, n);
    fetched.push(r);
    const c = fetchCode(r.url, n);
    if (c === 'throw') throw new Error('연결 오류');
    return { getResponseCode: () => c, getContentText: () => (c >= 300 ? 'gone' : '') };
  };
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
      getProperties: () => Object.fromEntries(props),
      setProperty: (k, v) => { checkSize(k, v); props.set(k, String(v)); },
      setProperties: (o) => { for (const [k, v] of Object.entries(o)) { checkSize(k, v); props.set(k, String(v)); } },
      deleteProperty: (k) => props.delete(k),
    }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    CacheService: { getScriptCache: () => ({ get: (k) => cache.get(k) || null, put: (k, v) => cache.set(k, v) }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (s) => ({ text: s, setMimeType() { return this; } }) },
    UrlFetchApp: {
      fetchAll: (reqs) => {
        if (opt.fetchAllThrows) throw new Error('묶음 연결 오류');
        return reqs.map((r) => { try { return answer(r); } catch (e) { return { getResponseCode: () => 0, getContentText: () => '' }; } });
      },
      fetch: (url, r) => answer({ ...r, url }),
    },
    Logger: { log() {} },
    Date: class extends Date { constructor(...a) { super(...(a.length ? a : [now])); } static now() { return now; } },
  };
  vm.createContext(ctx);
  vm.runInContext(read('Push.js'), ctx, { filename: 'Push.js' });
  vm.runInContext(read('Code.js'), ctx, { filename: 'Code.js' });
  // Apps Script 처럼 Code.js 를 먼저 읽어도 PUSH_CRYPTO 가 지워지지 않는지
  vm.runInContext(read('Push.js'), ctx, { filename: 'Push.js (다시)' });
  const post = (o) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(o) } }).text);
  const get = (p) => JSON.parse(ctx.doGet({ parameter: p }).text);
  const devs = () => [...props.keys()].filter((k) => k.startsWith('dev:')).map((k) => JSON.parse(props.get(k)));
  return { ctx, props, fetched, run: (code) => vm.runInContext(code, ctx), post, get, devs };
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

test('알림 받기 등록 : 맞는 것만, 같은 기기는 한 줄 (아이디 그대로), 기기마다 속성 하나', () => {
  const g = gas();
  const a = fakeSubscription();
  const r1 = g.post({ action: 'subscribe', sub: a, label: 'Android 폰 · 홈 화면 앱', name: '선생님 폰' });
  assert.equal(r1.ok, true); assert.equal(r1.count, 1);
  const r2 = g.post({ action: 'subscribe', sub: a, label: 'Android 폰 · 홈 화면 앱' });
  assert.equal(r2.id, r1.id, '앱을 다시 열어도 같은 기기');
  assert.equal(g.devs()[0].name, '선생님 폰', '이름을 안 보내면 그대로');
  assert.equal(g.post({ action: 'subscribe', sub: fakeSubscription('https://web.push.apple.com/'), label: 'iPhone' }).count, 2);
  assert.equal(g.post({ action: 'subscribe', sub: fakeSubscription('https://evil.example.com/'), label: 'x' }).ok, false);
  assert.equal(g.post({ action: 'subscribe', sub: { ...a, keys: { p256dh: 'short', auth: 'x' } } }).ok, false);
  assert.equal(g.post({ action: 'nope' }).ok, false);
  assert.equal(JSON.parse(g.ctx.doPost({ postData: { contents: '{깨짐' } }).text).ok, false);
  for (let i = 0; i < 160; i++) g.post({ action: 'subscribe', sub: fakeSubscription(), label: 'x' + i });
  assert.equal(g.devs().length, 150, '150대까지 (한 반 학생 + 학부모)');
  assert.equal(g.props.has('devices'), false, '목록 하나에 모으지 않는다 (9KB 넘침)');
  const st = g.get({ api: 'status' });
  assert.equal(st.devices[1].kind, '애플 알림 (아이폰 · 아이패드 · 맥)');
  assert.ok(!JSON.stringify(st).includes('fcm.googleapis.com/fcm/send/'), '화면에는 푸시 주소를 보내지 않는다');
});

test('브라우저가 등록을 바꾸면(old) 같은 아이디 · 이름 · 알림함을 이어받는다', () => {
  const g = gas();
  const a = fakeSubscription(), b = fakeSubscription();
  const id = g.post({ action: 'subscribe', sub: a, label: '폰', name: '민지' }).id;
  g.post({ action: 'send', text: '공지 1', to: 'all' });
  const r = g.post({ action: 'subscribe', sub: b, label: '', old: a.endpoint });
  assert.equal(r.id, id);
  assert.equal(g.devs().length, 1);
  assert.equal(g.devs()[0].name, '민지');
  assert.equal(g.devs()[0].label, '폰');
  assert.equal(g.post({ action: 'inbox', endpoint: b.endpoint }).msgs[0].body, '공지 1');
  assert.equal(g.post({ action: 'inbox', endpoint: a.endpoint }).ok, false, '예전 주소로는 못 가져간다');
});

test('모두에게 : 모든 기기에 푸시 · 기기마다 알림함 · 서비스마다 맞는 VAPID · 7일 TTL', () => {
  const g = gas();
  const fcm = fakeSubscription(), apple = fakeSubscription('https://web.push.apple.com/');
  g.post({ action: 'subscribe', sub: fcm, label: '안드로이드' });
  g.post({ action: 'subscribe', sub: apple, label: '아이폰' });
  const r = g.post({ action: 'send', text: '새 가정통신문 : 겨울방학 안내', to: 'all', wait: 10 });
  assert.equal(r.ok, true); assert.equal(r.sent, 2); assert.equal(r.failed, 0);
  assert.equal(g.fetched.length, 2);
  const pub = JSON.parse(g.props.get('vapid')).pub;
  for (const req of g.fetched) {
    assert.equal(req.headers.TTL, String(7 * 24 * 3600));
    assert.equal(req.payload, undefined, '알림 글은 푸시에 싣지 않는다');
    const { body } = verifyJwt(req.headers.Authorization, pub);
    assert.equal(body.aud, new URL(req.url).origin);
    assert.equal(body.sub, 'https://ark001-lgtm.github.io/hr-test/');
  }
  for (const s of [fcm, apple]) {
    const box = g.post({ action: 'inbox', endpoint: s.endpoint });
    assert.equal(box.msgs[0].body, '새 가정통신문 : 겨울방학 안내');
    assert.equal(box.msgs[0].mid, r.mid);
  }
  assert.equal(g.get({ api: 'status' }).lastSend.mid, r.mid);
  assert.ok(!JSON.stringify(g.get({ api: 'status' })).includes('겨울방학'), '상태에는 알림 글을 싣지 않는다');
});

test('골라서 : 고른 기기에만 푸시 · 다른 기기 알림함에는 없다 (섞이지 않음)', () => {
  const g = gas();
  const subs = [fakeSubscription(), fakeSubscription(), fakeSubscription('https://web.push.apple.com/')];
  const ids = subs.map((s, i) => g.post({ action: 'subscribe', sub: s, label: 'L', name: '학생' + i }).id);
  g.post({ action: 'send', text: '모두 공지', to: 'all' });
  g.fetched.length = 0;
  const r = g.post({ action: 'send', text: '학생1 · 학생2 에게만', to: [ids[1], ids[2]] });
  assert.equal(r.sent, 2);
  assert.deepEqual(g.fetched.map((x) => x.url).sort(), [subs[1].endpoint, subs[2].endpoint].sort());
  assert.deepEqual(g.post({ action: 'inbox', endpoint: subs[0].endpoint }).msgs.map((m) => m.body), ['모두 공지']);
  assert.deepEqual(g.post({ action: 'inbox', endpoint: subs[1].endpoint }).msgs.map((m) => m.body), ['학생1 · 학생2 에게만', '모두 공지']);
  assert.equal(g.post({ action: 'send', text: 'x', to: [] }).ok, false, '아무도 안 고르면 막는다');
  assert.equal(g.post({ action: 'send', text: 'x', to: '학생1' }).ok, false, '목록이 아니면 모두에게로 보내지 않는다');
  assert.equal(g.post({ action: 'send', text: 'x', to: { a: 1 } }).ok, false);
  assert.equal(g.post({ action: 'send', text: 'x', to: ['없는아이디'] }).ok, false);
  assert.equal(g.post({ action: 'send', text: '   ', to: 'all' }).ok, false, '빈 글은 막는다');
  for (let i = 0; i < 8; i++) g.post({ action: 'send', text: '공지 ' + i, to: 'all' });
  assert.equal(g.post({ action: 'inbox', endpoint: subs[0].endpoint }).msgs.length, 5, '알림함은 최근 5개');
});

test('잠깐 안 받으면 한 번 더 · 사라진 등록은 지우고 이유를 알려 준다', () => {
  const g = gas((url, n) => (url.includes('gone') ? 410 : url.includes('busy') ? (n === 1 ? 503 : 201) : url.includes('down') ? 500 : url.includes('drop') ? (n === 1 ? 'throw' : 201) : 201));
  const subs = ['ok', 'gone', 'busy', 'down', 'drop'].map((w) => fakeSubscription('https://fcm.googleapis.com/fcm/send/' + w));
  subs.forEach((s, i) => g.post({ action: 'subscribe', sub: s, label: 'L' + i }));
  const r = g.post({ action: 'send', text: '공지', to: 'all' });
  const by = Object.fromEntries(r.results.map((x) => [x.label, x]));
  assert.equal(by.L0.ok, true);
  assert.equal(by.L1.ok, false); assert.match(by.L1.reason, /앱을 한 번 열면 다시 등록/);
  assert.equal(by.L2.ok, true, '503 뒤 다시 보내 성공');
  assert.equal(by.L3.ok, false); assert.match(by.L3.reason, /두 번 시도/);
  assert.equal(by.L4.ok, true, '연결 오류 뒤 다시 보내 성공');
  assert.equal(r.sent, 3); assert.equal(r.failed, 2);
  assert.equal(g.devs().length, 4, '410 기기만 지운다');
});

test('fetchAll 이 통째로 실패하면 하나씩 보낸다', () => {
  const g = gas(() => 201, { fetchAllThrows: true });
  g.post({ action: 'subscribe', sub: fakeSubscription(), label: 'A' });
  g.post({ action: 'subscribe', sub: fakeSubscription(), label: 'B' });
  const r = g.post({ action: 'send', text: '공지', to: 'all' });
  assert.equal(r.sent, 2);
});

test('받았다는 알림(ack) : 받은 알림 번호를 기기에 적는다 (보낸 뒤 "받음" 확인)', () => {
  const g = gas();
  const a = fakeSubscription(), b = fakeSubscription();
  g.post({ action: 'subscribe', sub: a, label: 'A' });
  g.post({ action: 'subscribe', sub: b, label: 'B' });
  const r = g.post({ action: 'send', text: '공지', to: 'all' });
  assert.equal(g.post({ action: 'ack', endpoint: 'https://fcm.googleapis.com/fcm/send/없는기기', mids: [r.mid], shown: true }).ok, false);
  assert.equal(g.post({ action: 'ack' }).ok, false);
  assert.equal(g.post({ action: 'ack', endpoint: a.endpoint, mids: [r.mid], shown: true }).ok, true);
  const st = g.get({ api: 'status' });
  const A = st.devices.find((d) => d.label === 'A'), B = st.devices.find((d) => d.label === 'B');
  assert.deepEqual(A.got, [r.mid]);
  assert.equal(A.last.shown, true);
  assert.deepEqual(B.got, [], 'B 는 아직');
});

test('예전 방식(기기 목록 하나)은 기기마다 나눠 옮긴다', () => {
  const g = gas();
  const a = fakeSubscription(), b = fakeSubscription();
  g.props.set('devices', JSON.stringify([{ endpoint: a.endpoint, label: 'PC', at: 1 }, { endpoint: b.endpoint, label: '폰', at: 2 }]));
  g.props.set('msg', JSON.stringify({ title: 't', body: '예전 글', at: 1 }));
  const st = g.get({ api: 'status' });
  assert.deepEqual(st.devices.map((d) => d.label), ['PC', '폰']);
  assert.equal(g.props.has('devices'), false);
  assert.equal(g.props.has('msg'), false);
  assert.equal(g.post({ action: 'send', text: '새 글', to: 'all' }).sent, 2);
});

test('doGet · doPost : 열쇠는 한 번 만들어 그대로, 모두 JSON, 예전 latest 는 글 없이', () => {
  const g = gas();
  const k1 = g.get({ api: 'vapid' }).key;
  assert.equal(g.get({ api: 'vapid' }).key, k1);
  assert.equal(Buffer.from(k1, 'base64url').length, 65);
  assert.equal(g.ctx.setup(), k1);
  assert.equal(g.get({}).ok, true);
  assert.deepEqual(g.get({ api: 'status' }).devices, []);
  assert.equal(g.post({ action: 'send', text: 'x' }).error, '알림 받기를 누른 기기가 아직 없습니다.');
  g.post({ action: 'subscribe', sub: fakeSubscription(), label: '폰' });
  g.post({ action: 'send', text: '골라서 보낸 비밀 글', to: 'all' });
  assert.doesNotMatch(JSON.stringify(g.get({ api: 'latest' })), /비밀 글/, '예전 서비스 워커에는 글을 주지 않는다');
  assert.equal(g.get({ api: 'status' }).devices.length, 1);
  assert.deepEqual(g.post({ action: 'clear' }), { ok: true });
  assert.equal(g.get({ api: 'status' }).devices.length, 0);
  assert.doesNotMatch(read('Code.js'), /HtmlService\./, 'Apps Script 화면을 쓰지 않는다');
});

test('Apps Script 가 올릴 때 막는 글이 없다 (BigInt 글자 0n 등)', () => {
  for (const f of ['Push.js', 'Code.js']) {
    const code = read(f).replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.doesNotMatch(code, /\b\d+n\b/, f + ' 에 BigInt 글자가 있다');
    assert.doesNotMatch(code, /\*\*|\?\.|\?\?/, f + ' 에 새 문법(**, ?., ??)이 있다');
  }
});
