// 把一张图事先算成一张很小的虚化图。
//
// 背后那层跟着海报变色的光、首页大图后面的那一片、播放前封面后面的那一片，以前都是「原图 + 大半径的实时虚化」：
// 这一层只要动一下、或者它上面的东西滚一下，显卡每一帧都得把整屏那么大的一块重新虚化一遍，集成显卡和手机上最吃力。
// 虚化完的图里根本没有细节，一张几十像素宽的小图铺满了看是一样的。所以这里一次性算好：
// 逐级缩小 → 在小图上做三遍均值模糊（三遍下来和高斯模糊几乎一样）→ 顺手调好饱和度和明暗 → 交出去当背景。
// 之后这一层就是一张普通的图，移动、淡入淡出都只是贴图，不用再算虚化。
//
// 图读不出来（不是自己这边转发的图、没有跨域许可）就交回 null，调用的地方退回原来的实时虚化，样子不变。

const cache = new Map(); // 键 → Promise<string | null>
const MAX = 40;

/** 这张图该怎么去要，才读得出它的像素 */
function source(url) {
  try {
    const u = new URL(url, location.href);
    if (u.protocol === 'data:' || u.protocol === 'blob:') return { src: url, cors: '' };
    if (u.origin === location.origin) return { src: u.href, cors: '' };
    // 手机上海报走的是电脑旁边那个端口（单独一条通道，不和接口抢）。地址不变，这样用的还是页面上那张海报已经下好的那一份，
    // 不用再下一遍；那个端口认校验过的设备，所以要带上凭据去要
    if (!window.ephemera && /^https?:$/.test(location.protocol) && u.hostname === location.hostname && u.pathname === '/img') return { src: u.href, cors: 'use-credentials' };
    return { src: u.href, cors: 'anonymous' };
  } catch { return null; }
}

/** 一遍横向或纵向的均值模糊，边上按最外面那个点延伸（不会像实时虚化那样四周发虚、露出底色） */
function box(src, dst, w, h, r, horizontal) {
  const n = horizontal ? w : h; // 这一条有多长
  const lines = horizontal ? h : w;
  const step = horizontal ? 4 : w * 4;
  const span = r * 2 + 1;
  for (let l = 0; l < lines; l++) {
    const base = horizontal ? l * w * 4 : l * 4;
    for (let c = 0; c < 3; c++) {
      let sum = 0;
      for (let k = -r; k <= r; k++) sum += src[base + Math.min(n - 1, Math.max(0, k)) * step + c];
      for (let i = 0; i < n; i++) {
        dst[base + i * step + c] = sum / span;
        const add = Math.min(n - 1, i + r + 1);
        const del = Math.max(0, i - r);
        sum += src[base + add * step + c] - src[base + del * step + c];
      }
    }
  }
}

function render(img, o) {
  const iw = img.naturalWidth; const ih = img.naturalHeight;
  if (!iw || !ih) return null;
  const w = o.width;
  const h = Math.max(8, Math.min(w * 3, Math.round((w * ih) / iw)));
  // 逐级减半地缩小：一步缩到位只会隔着取几个点，颜色会跳；一级一级缩才是整块的平均
  let cur = img; let cw = iw; let ch = ih;
  while (cw / 2 >= w * 1.2) {
    const nw = Math.max(w, Math.round(cw / 2)); const nh = Math.max(h, Math.round(ch / 2));
    const c = document.createElement('canvas'); c.width = nw; c.height = nh;
    const g = c.getContext('2d'); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
    g.drawImage(cur, 0, 0, cw, ch, 0, 0, nw, nh);
    cur = c; cw = nw; ch = nh;
  }
  const out = document.createElement('canvas'); out.width = w; out.height = h;
  const g = out.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
  g.drawImage(cur, 0, 0, cw, ch, 0, 0, w, h);
  const data = g.getImageData(0, 0, w, h); // 图要是读不得，这里会抛出来，由调用的地方接住
  let a = new Float32Array(data.data); let b = new Float32Array(a.length);
  // 三遍均值模糊合起来的效果相当于标准差 σ 的高斯模糊：σ² = 3·(k²−1)/12，k 是每遍的宽度
  const sigma = Math.max(0.5, w * o.blur);
  const r = Math.max(1, Math.round((Math.sqrt(4 * sigma * sigma + 1) - 1) / 2));
  for (let pass = 0; pass < 3; pass++) { box(a, b, w, h, r, true); box(b, a, w, h, r, false); }
  const s = o.saturate; const k = o.brightness; const px = data.data;
  for (let i = 0; i < px.length; i += 4) {
    let R = a[i]; let G = a[i + 1]; let B = a[i + 2];
    if (s !== 1) { // 和样式里的 saturate() 用的是同一组系数
      const r2 = (0.213 + 0.787 * s) * R + (0.715 - 0.715 * s) * G + (0.072 - 0.072 * s) * B;
      const g2 = (0.213 - 0.213 * s) * R + (0.715 + 0.285 * s) * G + (0.072 - 0.072 * s) * B;
      const b2 = (0.213 - 0.213 * s) * R + (0.715 - 0.715 * s) * G + (0.072 + 0.928 * s) * B;
      R = r2; G = g2; B = b2;
    }
    px[i] = R * k; px[i + 1] = G * k; px[i + 2] = B * k; px[i + 3] = 255; // 超出 0–255 的由这个数组自己收住
  }
  g.putImageData(data, 0, 0);
  return out.toDataURL('image/png');
}

/**
 * 给一张图的地址，交回一张算好的小虚化图（data: 地址）；算不出来交回 null。
 * blur 是虚化的标准差占图宽的比例（原来样式里的 blur(110px) 除以那一层的宽度）。
 */
export function softImage(url, opts = {}) {
  if (!url) return Promise.resolve(null);
  const o = { width: opts.width || 64, blur: opts.blur || 0.05, saturate: opts.saturate == null ? 1 : opts.saturate, brightness: opts.brightness == null ? 1 : opts.brightness };
  const key = [url, o.width, o.blur, o.saturate, o.brightness].join('\u0001');
  const hit = cache.get(key);
  if (hit) { cache.delete(key); cache.set(key, hit); return hit; } // 用到的挪到最后，满了先扔最久没用的
  const from = source(url);
  const p = !from ? Promise.resolve(null) : new Promise((resolve) => {
    const img = new Image();
    if (from.cors) img.crossOrigin = from.cors;
    img.decoding = 'async';
    const timer = setTimeout(() => { img.onload = img.onerror = null; resolve(null); }, 15000);
    img.onload = () => { clearTimeout(timer); let r = null; try { r = render(img, o); } catch { r = null; } resolve(r); };
    img.onerror = () => { clearTimeout(timer); resolve(null); };
    img.src = from.src;
  });
  cache.set(key, p);
  // 没算出来的不留着：也许只是那一下网络不通，下回再试
  p.then((r) => { if (!r && cache.get(key) === p) cache.delete(key); });
  while (cache.size > MAX) cache.delete(cache.keys().next().value);
  return p;
}
