// 시험 : 앱 껍데기 파일이 홈 화면 설치 조건에 맞는지
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, root));

function pngSize(buf) {
  assert.equal(buf.subarray(1, 4).toString('ascii'), 'PNG');
  return [buf.readUInt32BE(16), buf.readUInt32BE(20)];
}

test('manifest : 설치에 필요한 칸과 아이콘', () => {
  const m = JSON.parse(read('manifest.webmanifest'));
  for (const k of ['name', 'short_name', 'start_url', 'display', 'icons']) assert.ok(m[k], k);
  assert.equal(m.display, 'standalone');
  const sizes = m.icons.map((i) => i.sizes);
  assert.ok(sizes.includes('192x192') && sizes.includes('512x512'));
  for (const i of m.icons) assert.deepEqual(pngSize(read(i.src)), i.sizes.split('x').map(Number), i.src);
  assert.ok(m.icons.some((i) => i.purpose === 'maskable'));
});

test('manifest : 안드로이드에서 설치 여부를 알 수 있게 (알림 로고 안내)', () => {
  const m = JSON.parse(read('manifest.webmanifest'));
  const web = (m.related_applications || []).find((a) => a.platform === 'webapp');
  assert.ok(web, 'related_applications 에 webapp');
  assert.equal(web.url, 'https://ark001-lgtm.github.io/hr-test/manifest.webmanifest');
  const sw = String(read('sw.js'));
  assert.match(sw, /badge: 'icons\/badge-72.png'/, '알림 작은 아이콘(흰 그림)');
  assert.match(sw, /icon: 'icons\/icon-192.png'/, '알림 큰 아이콘');
});

test('index.html : 아이폰 아이콘 · manifest · 스크립트', () => {
  const html = read('index.html').toString();
  assert.match(html, /rel="manifest" href="manifest.webmanifest"/);
  const apple = /rel="apple-touch-icon" href="([^"]+)"/.exec(html)[1];
  assert.deepEqual(pngSize(read(apple)), [180, 180]);
  assert.match(html, /<script src="config.js"><\/script>\s*<script src="app.js"><\/script>/);
});

test('서비스 워커가 기억해 두는 파일이 모두 있다', () => {
  const sw = read('sw.js').toString();
  const files = JSON.parse(/var FILES = (\[[^\]]+\])/.exec(sw)[1].replace(/'/g, '"'));
  for (const f of files) if (f !== './') assert.ok(fs.existsSync(new URL(f, root)), f);
  new vm.Script(sw); new vm.Script(read('app.js').toString());
  assert.match(sw, /cache: 'no-cache'/, '옛 파일이 섞이지 않게 늘 새것인지 묻는다');
});

test('config.js : Apps Script 웹앱 주소', () => {
  const ctx = { self: {} };
  vm.runInNewContext(read('config.js').toString(), ctx);
  assert.match(ctx.self.HR_EXEC, /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/);
});
