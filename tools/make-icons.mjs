// 시험판 아이콘(PNG)을 만든다 : 초록 바탕에 흰 집 + 노란 알림 점. 바깥 라이브러리 없이 zlib 만 쓴다.
import fs from 'node:fs';
import zlib from 'node:zlib';

const CRC = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function crc32(buf) { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) { raw[y * (size * 4 + 1)] = 0; rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4); }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

const GREEN = [31, 111, 92], WHITE = [255, 255, 255], YELLOW = [255, 196, 61];

function inTri(x, y, a, b, c) {
  const s = (p, q, r) => (p[0] - r[0]) * (q[1] - r[1]) - (q[0] - r[0]) * (p[1] - r[1]);
  const d1 = s([x, y], a, b), d2 = s([x, y], b, c), d3 = s([x, y], c, a);
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
}
function inRoundRect(x, y, x0, y0, x1, y1, r) {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const cx = Math.min(Math.max(x, x0 + r), x1 - r), cy = Math.min(Math.max(y, y0 + r), y1 - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

/** 0~1 좌표에서 그 점의 색 (null = 투명) */
function paint(x, y, kind) {
  const full = kind === 'maskable';
  const badge = kind === 'badge';
  // 그림 크기 : 마스크용은 가운데 안전 구역(80%) 안에
  const k = full ? 0.78 : 1;
  const u = (x - 0.5) / k + 0.5, v = (y - 0.5) / k + 0.5;
  const house = inTri(u, v, [0.5, 0.19], [0.15, 0.49], [0.85, 0.49]) || (u >= 0.25 && u <= 0.75 && v >= 0.45 && v <= 0.8);
  const door = u >= 0.43 && u <= 0.57 && v >= 0.6 && v <= 0.8;
  const dot = (u - 0.76) ** 2 + (v - 0.27) ** 2 <= 0.105 ** 2;
  if (badge) return (house && !door) || dot ? WHITE : null;
  const bg = full ? true : inRoundRect(x, y, 0, 0, 1, 1, 0.22);
  if (!bg) return null;
  if (dot) return YELLOW;
  if (house && !door) return WHITE;
  return GREEN;
}

function draw(size, kind) {
  const out = Buffer.alloc(size * size * 4);
  const S = 4;   // 가장자리를 부드럽게 (한 칸을 4x4 로 나눠 본다)
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) {
        const c = paint((px + (sx + 0.5) / S) / size, (py + (sy + 0.5) / S) / size, kind);
        if (c) { r += c[0]; g += c[1]; b += c[2]; a++; }
      }
      const i = (py * size + px) * 4;
      if (a) { out[i] = Math.round(r / a); out[i + 1] = Math.round(g / a); out[i + 2] = Math.round(b / a); }
      out[i + 3] = Math.round((a / (S * S)) * 255);
    }
  }
  return png(size, out);
}

const dir = new URL('../icons/', import.meta.url);
fs.mkdirSync(dir, { recursive: true });
const list = [['icon-180.png', 180, 'apple'], ['icon-192.png', 192, 'plain'], ['icon-512.png', 512, 'plain'], ['icon-512-maskable.png', 512, 'maskable'], ['badge-72.png', 72, 'badge']];
for (const [name, size, kind] of list) {
  // 아이폰 아이콘은 투명하면 검게 보이므로 꽉 채운다
  fs.writeFileSync(new URL(name, dir), draw(size, kind === 'apple' ? 'maskable' : kind));
  console.log('만듦', name);
}
