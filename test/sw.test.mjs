// 서비스 워커(sw.js) 시험 : 가짜 브라우저 위에서 푸시를 받아 알림함 → 띄우기 → 받았다고 알리기
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const src = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');

function browser(server) {
  const handlers = {};
  const shown = [];
  const posts = [];
  const store = new Map();   // 캐시 : 이름 → Map
  const cacheOf = (n) => { if (!store.has(n)) store.set(n, new Map()); const m = store.get(n); return {
    match: async (k) => (m.has(k) ? { json: async () => JSON.parse(m.get(k)) } : undefined),
    put: async (k, r) => { m.set(k, await r.text()); },
    addAll: async () => {},
  }; };
  const sub = server.noSub ? null : { endpoint: 'https://fcm.googleapis.com/fcm/send/me' };
  const self = {
    HR_EXEC: 'https://script.google.com/macros/s/X/exec',
    addEventListener: (t, f) => { handlers[t] = f; },
    registration: {
      pushManager: { getSubscription: async () => sub },
      showNotification: async (title, o) => { shown.push({ title, ...o }); },
    },
    location: { origin: 'https://ark001-lgtm.github.io' },
    skipWaiting() {}, clients: { claim() {} },
  };
  const ctx = {
    self, importScripts() {}, console, URL, JSON, Promise, Date, setTimeout: (f) => setTimeout(f, 1), atob,
    Response: class { constructor(b) { this.b = b; } async text() { return this.b; } },
    caches: { open: async (n) => cacheOf(n), keys: async () => [...store.keys()] },
    fetch: async (url, o) => {
      const body = o && o.body ? JSON.parse(o.body) : null;
      if (body) posts.push(body);
      const j = await server.answer(body, url);
      return { json: async () => j, text: async () => JSON.stringify(j) };
    },
  };
  ctx.addEventListener = self.addEventListener;
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  const push = async () => { let p; handlers.push({ waitUntil: (x) => { p = x; } }); await p; };
  return { push, shown, posts, log: async () => JSON.parse(store.get('hr-test-log').get('log')) };
}

const msg = (mid, body) => ({ mid, title: '학급 앱 (시험)', body, at: 1 });

test('알림함의 새 알림을 띄우고, 받은 번호를 서버에 알린다', async () => {
  const b = browser({ answer: async (q) => (q.action === 'inbox' ? { ok: true, msgs: [msg('m2', '두 번째'), msg('m1', '첫 번째')] } : { ok: true }) });
  await b.push();
  assert.deepEqual(b.shown.map((x) => x.body).sort(), ['두 번째', '첫 번째']);
  assert.equal(b.posts[0].action, 'inbox');
  assert.equal(b.posts[0].endpoint, 'https://fcm.googleapis.com/fcm/send/me');
  const ack = b.posts.find((p) => p.action === 'ack');
  assert.deepEqual(ack.mids, ['m2', 'm1']);
  // 같은 푸시가 또 오면 : 새것이 없으므로 가장 최근 것 하나만 다시 (푸시마다 알림 하나는 꼭)
  b.shown.length = 0;
  await b.push();
  assert.deepEqual(b.shown.map((x) => x.body), ['두 번째']);
});

test('알림함을 못 가져오면(두 번 시도) "새 소식" 으로라도 띄운다', async () => {
  let n = 0;
  const b = browser({ answer: async (q) => { if (q && q.action === 'inbox') { n++; throw new Error('끊김'); } return { ok: true }; } });
  await b.push();
  assert.equal(n, 2, '한 번 더 시도');
  assert.equal(b.shown.length, 1);
  assert.match(b.shown[0].body, /새 소식/);
  assert.match((await b.log())[0].text, /못 가져옴/);
});

test('한 번 실패 뒤 다시 가져오면 진짜 글을 띄운다', async () => {
  let n = 0;
  const b = browser({ answer: async (q) => { if (q && q.action === 'inbox') { if (++n === 1) throw new Error('끊김'); return { ok: true, msgs: [msg('m9', '진짜 공지')] }; } return { ok: true }; } });
  await b.push();
  assert.deepEqual(b.shown.map((x) => x.body), ['진짜 공지']);
});

test('등록이 없거나 알림함이 비어도 알림은 띄운다', async () => {
  const b1 = browser({ noSub: true, answer: async () => ({ ok: true }) });
  await b1.push();
  assert.equal(b1.shown.length, 1);
  const b2 = browser({ answer: async () => ({ ok: true, msgs: [] }) });
  await b2.push();
  assert.equal(b2.shown.length, 1);
  assert.match(b2.shown[0].body, /새 소식/);
});

test('서버가 "등록되지 않은 기기"라고 하면 "새 소식" 으로', async () => {
  const b = browser({ answer: async (q) => (q && q.action === 'inbox' ? { ok: false, error: '등록되지 않은 기기입니다' } : { ok: true }) });
  await b.push();
  assert.equal(b.shown.length, 1);
  assert.match(b.shown[0].body, /새 소식/);
});
