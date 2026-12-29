// 弹幕渲染：DOM + Web Animations，按视频时间同步
export class Danmaku {
  constructor(layer) {
    this.layer = layer;
    this.list = [];
    this.cursor = 0;
    this.last = 0;
    this.tracks = [];
    this.live = new Set();
    this.opts = { opacity: 0.85, area: 0.5, speed: 1, size: 22 };
    this.enabled = true;
  }

  load(list) {
    this.clear();
    this.list = (list || []).slice().sort((a, b) => a.time - b.time);
    this.cursor = 0;
  }

  setOptions(o) {
    Object.assign(this.opts, o);
    this.layer.style.opacity = this.opts.opacity;
  }

  setEnabled(v) {
    this.enabled = v;
    this.layer.style.display = v ? '' : 'none';
    if (!v) this.clear();
  }

  clear() {
    for (const a of this.live) { try { a.cancel(); } catch { /* 忽略 */ } }
    this.live.clear();
    this.layer.replaceChildren();
    this.tracks = [];
  }

  seek(time) {
    this.clear();
    this.last = time;
    let lo = 0;
    let hi = this.list.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (this.list[m].time < time) lo = m + 1; else hi = m; }
    this.cursor = lo;
  }

  /** 每次 timeupdate 调用 */
  tick(time, playing) {
    if (!this.enabled || !this.list.length) { this.last = time; return; }
    if (Math.abs(time - this.last) > 2) this.seek(time);
    this.last = time;
    if (!playing) return;
    let n = 0;
    while (this.cursor < this.list.length && this.list[this.cursor].time <= time) {
      if (n++ < 12) this.emit(this.list[this.cursor]);
      this.cursor++;
    }
  }

  emit(item) {
    const W = this.layer.clientWidth;
    const H = this.layer.clientHeight * this.opts.area;
    const lineH = this.opts.size + 10;
    const rows = Math.max(1, Math.floor(H / lineH));
    const now = performance.now();
    const el = document.createElement('div');
    el.className = 'dm';
    el.textContent = item.text;
    el.style.cssText = `color:${item.color || '#fff'};font-size:${this.opts.size}px;`;
    this.layer.appendChild(el);
    const w = el.offsetWidth;
    let anim;
    if (item.mode === 'top' || item.mode === 'bottom') {
      const key = item.mode;
      const used = this.tracks.filter((t) => t.kind === key && t.free > now).map((t) => t.row);
      let row = 0;
      while (used.includes(row) && row < rows) row++;
      if (row >= rows) { el.remove(); return; }
      el.style.left = `${(W - w) / 2}px`;
      el.style[key === 'top' ? 'top' : 'bottom'] = `${row * lineH + 8}px`;
      this.tracks.push({ kind: key, row, free: now + 4000 });
      anim = el.animate([{ opacity: 0 }, { opacity: 1, offset: 0.08 }, { opacity: 1, offset: 0.9 }, { opacity: 0 }], { duration: 4000 });
    } else {
      const duration = (8000 + Math.min(w, 600) * 4) / this.opts.speed;
      const v = (W + w) / duration;
      let row = -1;
      for (let r = 0; r < rows; r++) {
        const t = this.tracks.find((x) => x.kind === 'scroll' && x.row === r);
        if (!t || t.free <= now) { row = r; break; }
      }
      if (row < 0) { el.remove(); return; }
      this.tracks = this.tracks.filter((x) => !(x.kind === 'scroll' && x.row === row));
      this.tracks.push({ kind: 'scroll', row, free: now + (w + 24) / v });
      el.style.top = `${row * lineH + 8}px`;
      el.style.left = '0px';
      anim = el.animate([{ transform: `translateX(${W}px)` }, { transform: `translateX(${-w}px)` }], { duration, easing: 'linear' });
    }
    this.live.add(anim);
    anim.onfinish = anim.oncancel = () => { this.live.delete(anim); el.remove(); };
    if (this.tracks.length > 200) this.tracks = this.tracks.filter((t) => t.free > now);
  }

  pause() { for (const a of this.live) a.pause(); }
  resume() { for (const a of this.live) a.play(); }
}
