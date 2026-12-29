'use strict';
// 爬虫用加解密：md5X / aesX / desX / rsaX（与 TVBox QuickJS 全局函数签名一致）
const crypto = require('crypto');

function md5X(text) {
  return crypto.createHash('md5').update(String(text ?? ''), 'utf8').digest('hex');
}

function decodeB64(input) {
  return Buffer.from(String(input).replace(/_/g, '/').replace(/-/g, '+').replace(/\s+/g, ''), 'base64');
}

function fitKey(buf, sizes) {
  let size = sizes.find((s) => buf.length <= s) || sizes[sizes.length - 1];
  if (buf.length === size) return buf;
  const out = Buffer.alloc(size);
  buf.copy(out, 0, 0, Math.min(size, buf.length));
  return out;
}

function parseMode(mode) {
  const parts = String(mode || 'AES/CBC/PKCS5').toUpperCase().split('/');
  return { alg: parts[0] || 'AES', mode: parts[1] || 'ECB', padding: parts[2] || 'PKCS5' };
}

function ecbFallback(name, keyBuf, encrypt, data, pad) {
  // 某些引擎不支持 *-ecb：用逐块 CBC(零 IV) 模拟
  const bs = 8;
  let input = data;
  if (encrypt && pad) {
    const n = bs - (input.length % bs);
    input = Buffer.concat([input, Buffer.alloc(n, n)]);
  }
  const out = [];
  for (let i = 0; i < input.length; i += bs) {
    const c = encrypt ? crypto.createCipheriv(name, keyBuf, Buffer.alloc(bs)) : crypto.createDecipheriv(name, keyBuf, Buffer.alloc(bs));
    c.setAutoPadding(false);
    out.push(Buffer.concat([c.update(input.subarray(i, i + bs)), c.final()]));
  }
  let res = Buffer.concat(out);
  if (!encrypt && pad && res.length) res = res.subarray(0, res.length - res[res.length - 1]);
  return res;
}

function symmetric(kind, mode, encrypt, input, inBase64, key, iv, outBase64) {
  try {
    const m = parseMode(mode);
    const pad = !/^NO/.test(m.padding);
    let keyBuf = Buffer.from(String(key ?? ''), 'utf8');
    let name;
    let ivLen = 16;
    if (kind === 'aes') {
      keyBuf = fitKey(keyBuf, [16, 24, 32]);
      name = `aes-${keyBuf.length * 8}-${m.mode.toLowerCase()}`;
      if (m.mode === 'CFB') name = `aes-${keyBuf.length * 8}-cfb`;
    } else {
      ivLen = 8;
      if (m.alg.startsWith('DESEDE') || m.alg.startsWith('TRIPLEDES') || keyBuf.length > 8) {
        keyBuf = fitKey(keyBuf, [24]);
        name = 'des-ede3-' + m.mode.toLowerCase();
        if (m.mode === 'ECB') name = 'des-ede3';
      } else {
        keyBuf = fitKey(keyBuf, [8]);
        name = 'des-' + m.mode.toLowerCase();
      }
    }
    const useIv = m.mode !== 'ECB' && iv !== null && iv !== undefined;
    let ivBuf = null;
    if (useIv) ivBuf = fitKey(Buffer.from(String(iv), 'utf8'), [ivLen]);
    else if (m.mode !== 'ECB') ivBuf = Buffer.alloc(ivLen);
    const data = inBase64 ? decodeB64(input) : Buffer.from(String(input ?? ''), 'utf8');
    let out;
    try {
      const c = encrypt ? crypto.createCipheriv(name, keyBuf, ivBuf) : crypto.createDecipheriv(name, keyBuf, ivBuf);
      c.setAutoPadding(pad);
      out = Buffer.concat([c.update(data), c.final()]);
    } catch (e) {
      if (m.mode !== 'ECB' || kind === 'aes') throw e;
      const cbcName = keyBuf.length === 24 ? 'des-ede3-cbc' : 'des-cbc';
      out = ecbFallback(cbcName, keyBuf, encrypt, data, pad);
    }
    return outBase64 ? out.toString('base64') : out.toString('utf8');
  } catch (e) {
    return '';
  }
}

function aesX(mode, encrypt, input, inBase64, key, iv, outBase64) {
  return symmetric('aes', mode, encrypt, input, inBase64, key, iv, outBase64);
}

function desX(mode, encrypt, input, inBase64, key, iv, outBase64) {
  return symmetric('des', mode, encrypt, input, inBase64, key, iv, outBase64);
}

// ---------- RSA（手工实现 PKCS#1 v1.5，避免 Node 对私钥 PKCS1 解密的限制） ----------
function b64uToBig(s) {
  const hex = Buffer.from(s, 'base64url').toString('hex');
  return BigInt('0x' + (hex || '0'));
}

function modPow(base, exp, mod) {
  let result = 1n;
  base %= mod;
  while (exp > 0n) {
    if (exp & 1n) result = (result * base) % mod;
    exp >>= 1n;
    base = (base * base) % mod;
  }
  return result;
}

function bigToBuf(n, len) {
  let hex = n.toString(16);
  if (hex.length % 2) hex = '0' + hex;
  const b = Buffer.from(hex, 'hex');
  if (b.length >= len) return b.subarray(b.length - len);
  return Buffer.concat([Buffer.alloc(len - b.length), b]);
}

function parseRsaKey(pub, key) {
  let k = String(key || '').trim();
  const isPem = k.includes('-----BEGIN');
  const body = k.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const der = Buffer.from(body, 'base64');
  const tries = [];
  if (isPem) tries.push(() => (pub ? crypto.createPublicKey(k) : crypto.createPrivateKey(k)));
  if (pub) {
    tries.push(() => crypto.createPublicKey({ key: der, format: 'der', type: 'spki' }));
    tries.push(() => crypto.createPublicKey({ key: der, format: 'der', type: 'pkcs1' }));
  } else {
    tries.push(() => crypto.createPrivateKey({ key: der, format: 'der', type: 'pkcs8' }));
    tries.push(() => crypto.createPrivateKey({ key: der, format: 'der', type: 'pkcs1' }));
  }
  for (const t of tries) {
    try {
      const obj = t();
      const jwk = obj.export({ format: 'jwk' });
      const n = b64uToBig(jwk.n);
      const exp = pub ? b64uToBig(jwk.e) : b64uToBig(jwk.d);
      const len = Buffer.from(jwk.n, 'base64url').length;
      return { n, exp, len };
    } catch { /* next */ }
  }
  throw new Error('无法解析 RSA 密钥');
}

function rsaBlock(k, buf) {
  return bigToBuf(modPow(BigInt('0x' + (buf.toString('hex') || '0')), k.exp, k.n), k.len);
}

function rsaX(mode, pub, encrypt, input, inBase64, key, outBase64) {
  try {
    const k = parseRsaKey(!!pub, key);
    const noPad = /NOPADDING/i.test(String(mode || ''));
    const data = inBase64 ? decodeB64(input) : Buffer.from(String(input ?? ''), 'utf8');
    const out = [];
    const blockLen = encrypt ? (noPad ? k.len : k.len - 11) : k.len;
    for (let i = 0; i < data.length; i += blockLen) {
      const chunk = data.subarray(i, Math.min(i + blockLen, data.length));
      if (encrypt) {
        let block;
        if (noPad) block = Buffer.concat([Buffer.alloc(k.len - chunk.length), chunk]);
        else {
          const psLen = k.len - chunk.length - 3;
          const ps = Buffer.alloc(psLen);
          if (pub) {
            const rnd = crypto.randomBytes(psLen);
            for (let j = 0; j < psLen; j++) ps[j] = rnd[j] || 1;
          } else ps.fill(0xff);
          block = Buffer.concat([Buffer.from([0x00, pub ? 0x02 : 0x01]), ps, Buffer.from([0x00]), chunk]);
        }
        out.push(rsaBlock(k, block));
      } else {
        const m = rsaBlock(k, chunk);
        if (noPad) { out.push(m); continue; }
        let idx = 2;
        while (idx < m.length && m[idx] !== 0x00) idx++;
        out.push(m.subarray(idx + 1));
      }
    }
    const res = Buffer.concat(out);
    return outBase64 ? res.toString('base64') : res.toString('utf8');
  } catch (e) {
    return '';
  }
}

module.exports = { md5X, aesX, desX, rsaX };
