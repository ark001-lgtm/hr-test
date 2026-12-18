/**
 * Push.js — 휴대폰 알림(웹 푸시)을 보내는 데 필요한 서명 (VAPID, P-256 ECDSA).
 *  · 구글 Apps Script 에는 이 서명 기능이 없어서 BigInt 로 직접 계산한다. 바깥 라이브러리 없음.
 *  · 같은 파일을 Node 시험(test/push.test.mjs)에서도 불러 RFC 6979 시험값과 Node 의 crypto 로 확인한다.
 *  · 알림 글은 푸시에 싣지 않는다(빈 푸시). 폰이 받으면 서버에서 최근 알림 글을 가져와 띄운다.
 *  · SHA-256 · HMAC 은 PUSH_CRYPTO 로 받는다 (Apps Script 는 Utilities, Node 는 crypto).
 */

// { sha256(bytes) → bytes, hmac(keyBytes, msgBytes) → bytes } (bytes = 0~255 숫자 배열). Code.js 가 채운다.
// 값을 여기서 넣지 않는다 : Apps Script 가 파일을 어떤 순서로 읽어도 Code.js 가 넣은 값이 지워지지 않게.
var PUSH_CRYPTO;

// Apps Script 는 0n 같은 BigInt 글자를 올릴 때 막으므로(문법 오류) BigInt(0) 처럼 만들어 쓴다
var B0 = BigInt(0), B1 = BigInt(1), B2 = BigInt(2), B3 = BigInt(3);
var EC_P = BigInt('0xffffffff00000001000000000000000000000000ffffffffffffffffffffffff');
var EC_N = BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551');
var EC_G = [
  BigInt('0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296'),
  BigInt('0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5'),
];

function ecMod_(a, m) { var r = a % m; return r < B0 ? r + m : r; }

/** a 의 역수 (mod m), 확장 유클리드 */
function ecInv_(a, m) {
  var lm = B1, hm = B0, low = ecMod_(a, m), high = m;
  while (low > B1) {
    var q = high / low;
    var nm = hm - lm * q, nw = high - low * q;
    hm = lm; high = low; lm = nm; low = nw;
  }
  return ecMod_(lm, m);
}

/** 곡선 위 두 점 더하기 (null = 무한원점). P-256 은 a = -3 */
function ecAdd_(p, q) {
  if (!p) return q;
  if (!q) return p;
  var l;
  if (p[0] === q[0]) {
    if (ecMod_(p[1] + q[1], EC_P) === B0) return null;
    l = ecMod_((B3 * p[0] * p[0] - B3) * ecInv_(B2 * p[1], EC_P), EC_P);
  } else {
    l = ecMod_((q[1] - p[1]) * ecInv_(q[0] - p[0], EC_P), EC_P);
  }
  var x = ecMod_(l * l - p[0] - q[0], EC_P);
  var y = ecMod_(l * (p[0] - x) - p[1], EC_P);
  return [x, y];
}

/** k · 점 */
function ecMul_(k, pt) {
  var r = null, a = pt;
  while (k > B0) {
    if (k & B1) r = ecAdd_(r, a);
    a = ecAdd_(a, a);
    k >>= B1;
  }
  return r;
}

function ecBytesToBig_(b) {
  var h = '';
  for (var i = 0; i < b.length; i++) h += ((b[i] & 255) + 256).toString(16).slice(1);
  return BigInt('0x' + (h || '0'));
}

function ecBigTo32_(n) {
  var h = n.toString(16);
  while (h.length < 64) h = '0' + h;
  var out = [];
  for (var i = 0; i < 64; i += 2) out.push(parseInt(h.substr(i, 2), 16));
  return out;
}

function ecAscii_(s) {
  var out = [];
  for (var i = 0; i < s.length; i++) {
    var c = s.charCodeAt(i);
    if (c > 127) throw new Error('ASCII 가 아닌 글자');
    out.push(c);
  }
  return out;
}

var EC_B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** 바이트 → base64url (= 없이) */
function ecB64u_(bytes) {
  var out = '', i;
  for (i = 0; i + 2 < bytes.length; i += 3) {
    var n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out += EC_B64[(n >> 18) & 63] + EC_B64[(n >> 12) & 63] + EC_B64[(n >> 6) & 63] + EC_B64[n & 63];
  }
  var rest = bytes.length - i;
  if (rest === 1) {
    var a = bytes[i] << 16;
    out += EC_B64[(a >> 18) & 63] + EC_B64[(a >> 12) & 63];
  } else if (rest === 2) {
    var b = (bytes[i] << 16) | (bytes[i + 1] << 8);
    out += EC_B64[(b >> 18) & 63] + EC_B64[(b >> 12) & 63] + EC_B64[(b >> 6) & 63];
  }
  return out;
}

/** base64url (또는 base64) → 바이트 */
function ecFromB64u_(s) {
  s = String(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  var out = [], buf = 0, bits = 0;
  for (var i = 0; i < s.length; i++) {
    var v = EC_B64.indexOf(s[i]);
    if (v < 0) throw new Error('base64 글자가 아님');
    buf = (buf << 6) | v; bits += 6;
    if (bits >= 8) { bits -= 8; out.push((buf >> bits) & 255); }
  }
  return out;
}

/** ECDSA P-256 / SHA-256 서명 (k 는 RFC 6979 로 정한다) → r||s 64바이트 */
function ecdsaSign_(d, msg) {
  var C = PUSH_CRYPTO;
  var h1 = C.sha256(msg);
  var e = ecBytesToBig_(h1);
  var x = ecBigTo32_(d);
  var h1o = ecBigTo32_(ecMod_(e, EC_N));
  var V = [], K = [], i;
  for (i = 0; i < 32; i++) { V.push(1); K.push(0); }
  K = C.hmac(K, V.concat([0], x, h1o)); V = C.hmac(K, V);
  K = C.hmac(K, V.concat([1], x, h1o)); V = C.hmac(K, V);
  for (var tries = 0; tries < 100; tries++) {
    V = C.hmac(K, V);
    var k = ecBytesToBig_(V);
    if (k >= B1 && k < EC_N) {
      var R = ecMul_(k, EC_G);
      var r = ecMod_(R[0], EC_N);
      if (r !== B0) {
        var s = ecMod_(ecInv_(k, EC_N) * (e + r * d), EC_N);
        if (s !== B0) return ecBigTo32_(r).concat(ecBigTo32_(s));
      }
    }
    K = C.hmac(K, V.concat([0])); V = C.hmac(K, V);
  }
  throw new Error('서명을 만들지 못했습니다');
}

/** 새 VAPID 열쇠 한 쌍. seed 는 예측할 수 없는 바이트 (Apps Script 는 UUID 여러 개) */
function pushNewKeys_(seed) {
  var d = ecMod_(ecBytesToBig_(PUSH_CRYPTO.sha256(seed)), EC_N - B1) + B1;
  var Q = ecMul_(d, EC_G);
  return { d: d.toString(16), pub: ecB64u_([4].concat(ecBigTo32_(Q[0]), ecBigTo32_(Q[1]))) };
}

/** 푸시 서비스 주소(endpoint)에 보낼 Authorization 머리 (VAPID, RFC 8292) */
function pushVapidAuth_(endpoint, keys, nowSec, sub) {
  var m = /^(https:\/\/[^\/?#]+)/.exec(String(endpoint));
  if (!m) throw new Error('푸시 주소가 https 가 아닙니다');
  var head = ecB64u_(ecAscii_('{"typ":"JWT","alg":"ES256"}'));
  var body = ecB64u_(ecAscii_(JSON.stringify({ aud: m[1], exp: nowSec + 12 * 3600, sub: sub })));
  var input = head + '.' + body;
  var sig = ecdsaSign_(BigInt('0x' + keys.d), ecAscii_(input));
  return 'vapid t=' + input + '.' + ecB64u_(sig) + ', k=' + keys.pub;
}
