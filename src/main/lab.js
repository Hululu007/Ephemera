'use strict';
// 实验室：编解码、哈希、对称/非对称加解密、规则调试
const crypto = require('crypto');
const zlib = require('zlib');
const http = require('./http');

const toBuf = (text, enc) => (enc === 'hex' ? Buffer.from(String(text).replace(/\s+/g, ''), 'hex') : enc === 'base64' ? Buffer.from(String(text), 'base64') : Buffer.from(String(text), enc === 'latin1' ? 'latin1' : 'utf8'));
const fromBuf = (buf, enc) => buf.toString(enc === 'hex' ? 'hex' : enc === 'base64' ? 'base64' : enc === 'latin1' ? 'latin1' : 'utf8');

const CODEC = {
  base64: { encode: (s) => Buffer.from(s, 'utf8').toString('base64'), decode: (s) => Buffer.from(s, 'base64').toString('utf8') },
  url: { encode: (s) => encodeURIComponent(s), decode: (s) => decodeURIComponent(s) },
  hex: { encode: (s) => Buffer.from(s, 'utf8').toString('hex'), decode: (s) => Buffer.from(s.replace(/\s+/g, ''), 'hex').toString('utf8') },
  unicode: { encode: (s) => Array.from(s).map((c) => (c.charCodeAt(0) > 127 ? '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0') : c)).join(''), decode: (s) => s.replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16))) },
  html: { encode: (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])), decode: (s) => s.replace(/&(amp|lt|gt|quot|#39|#x?[0-9a-fA-F]+);/g, (m, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" }[e] || String.fromCodePoint(e.startsWith('#x') ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)))) },
  gzip: { encode: (s) => zlib.gzipSync(Buffer.from(s, 'utf8')).toString('base64'), decode: (s) => zlib.gunzipSync(Buffer.from(s, 'base64')).toString('utf8') },
};

function algorithms() {
  const ciphers = new Set(crypto.getCiphers());
  const pick = (names) => names.filter((n) => ciphers.has(n));
  return {
    codec: Object.keys(CODEC),
    hash: ['md5', 'sha1', 'sha224', 'sha256', 'sha384', 'sha512', 'sha3-256', 'sha512-256', 'ripemd160', 'sm3'].filter((h) => crypto.getHashes().includes(h)),
    cipher: pick(['aes-128-cbc', 'aes-192-cbc', 'aes-256-cbc', 'aes-128-ecb', 'aes-256-ecb', 'aes-128-ctr', 'aes-256-ctr', 'aes-128-cfb', 'aes-128-ofb', 'aes-128-gcm', 'aes-256-gcm', 'des-cbc', 'des-ecb', 'des-ede3-cbc', 'des-ede3', 'rc4', 'sm4-cbc', 'sm4-ecb']),
  };
}

function codec({ algo, op, text }) {
  const c = CODEC[algo];
  if (!c) throw new Error('不支持的编码：' + algo);
  return c[op === 'decode' ? 'decode' : 'encode'](String(text ?? ''));
}

function hash({ algo, text, key, md5Short }) {
  const h = key ? crypto.createHmac(algo, key) : crypto.createHash(algo);
  const hex = h.update(String(text ?? ''), 'utf8').digest('hex');
  return algo === 'md5' && md5Short ? hex.slice(8, 24) : hex;
}

function cipher({ algo, op, text, key, iv, keyEnc = 'utf8', ivEnc = 'utf8', inEnc, outEnc, padding = 'pkcs7' }) {
  const info = crypto.getCipherInfo(algo);
  if (!info) throw new Error('当前环境不支持 ' + algo);
  const fit = (buf, len) => (buf.length === len ? buf : Buffer.concat([buf, Buffer.alloc(len)]).subarray(0, len));
  const k = fit(toBuf(key || '', keyEnc), info.keyLength);
  const v = info.ivLength ? fit(toBuf(iv || '', ivEnc), info.ivLength) : null;
  const enc = op !== 'decrypt';
  let input = toBuf(text ?? '', inEnc || (enc ? 'utf8' : 'base64'));
  const gcm = /gcm$/.test(algo);
  const bs = info.blockSize || 1;
  if (enc) {
    const c = crypto.createCipheriv(algo, k, v);
    if (padding !== 'pkcs7' && bs > 1) {
      c.setAutoPadding(false);
      if (padding === 'zero' && input.length % bs) input = Buffer.concat([input, Buffer.alloc(bs - (input.length % bs))]);
    }
    let out = Buffer.concat([c.update(input), c.final()]);
    if (gcm) out = Buffer.concat([out, c.getAuthTag()]);
    return fromBuf(out, outEnc || 'base64');
  }
  const d = crypto.createDecipheriv(algo, k, v);
  if (gcm) { d.setAuthTag(input.subarray(input.length - 16)); input = input.subarray(0, input.length - 16); }
  if (padding !== 'pkcs7' && bs > 1) d.setAutoPadding(false);
  let out = Buffer.concat([d.update(input), d.final()]);
  if (padding === 'zero') { let e = out.length; while (e > 0 && out[e - 1] === 0) e--; out = out.subarray(0, e); }
  return fromBuf(out, outEnc || 'utf8');
}

function rsa({ op, text, key, padding = 'pkcs1', inEnc, outEnc }) {
  const pem = /-----BEGIN/.test(key) ? key : null;
  const pad = padding === 'oaep' ? crypto.constants.RSA_PKCS1_OAEP_PADDING : crypto.constants.RSA_PKCS1_PADDING;
  if (op === 'decrypt') {
    const k = crypto.createPrivateKey(pem || { key: Buffer.from(key.replace(/\s+/g, ''), 'base64'), format: 'der', type: 'pkcs8' });
    if (padding === 'pkcs1') return require('./spider/crypto').rsaX('RSA/PKCS1', false, false, text, (inEnc || 'base64') === 'base64', k.export({ type: 'pkcs8', format: 'pem' }), false);
    return fromBuf(crypto.privateDecrypt({ key: k, padding: pad }, toBuf(text, inEnc || 'base64')), outEnc || 'utf8');
  }
  const k = crypto.createPublicKey(pem || { key: Buffer.from(key.replace(/\s+/g, ''), 'base64'), format: 'der', type: 'spki' });
  return fromBuf(crypto.publicEncrypt({ key: k, padding: pad }, toBuf(text, inEnc || 'utf8')), outEnc || 'base64');
}

/** 规则测试：pdfa（列表）/ pdfh（节点）/ pd（链接） */
async function rule({ html, url, headers, rule: r, mode }) {
  let source = html || '';
  if (!source && url) source = (await http.text(url, { headers: http.normalizeHeaders(headers || {}), timeout: 15000 })).text;
  const { Parser } = require('./spider/parser');
  const p = new Parser();
  let result = '';
  if (r) result = mode === 'pdfa' ? p.parseDomForArray(source, r) : p.parseDomForUrl(source, r, mode === 'pd' ? (url || '') : '');
  return { html: source, result };
}

module.exports = { algorithms, codec, hash, cipher, rsa, rule };
