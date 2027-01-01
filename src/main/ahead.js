'use strict';
// 点播的分片提前取：播放器是一片取完再要下一片，遇到单条连接慢的服务器（离得远、按连接限速），带宽明明够也会卡。
// 这里在取当前这一片的同时，多开一两条连接把后面的先取回来，播放器要的时候直接给。
// 不是一律这么做，量过才开：
//  · 一条连接就够快（比播放快三倍以上）：不用
//  · 两条一起取并不比一条快（瓶颈在自己的网络）：不用，免得后面的和眼前这一片抢带宽
//  · 服务器不让多开（提前取的失败两回）：这部片子不再试
const http = require('./http');

const KEEP = 4; // 记着最近几份播放列表
const TTL = 120000; // 这么久没人要分片了（暂停、退出）：放掉提前取的
const MAX_SEG = 24 * 1024 * 1024; // 一片太大的不提前取，省内存
const ENOUGH = 3;
const GAIN = 1.25;
const REST = 180000; // 试过不划算：隔这么久再试
const lists = [];

/** 提前取的一片 */
class Piece {
  constructor(list, i) {
    this.list = list;
    this.i = i;
    this.chunks = [];
    this.done = false;
    this.err = null;
    this.out = null;
    this.ac = new AbortController();
    this.head = this.run();
    this.head.catch(() => {});
  }

  async run() {
    const { list } = this;
    list.begin();
    let over = false;
    const end = (e) => {
      if (over) return;
      over = true;
      list.finish();
      if (e) { this.err = e; if (!this.ac.signal.aborted) list.fails++; } else { this.done = true; list.learn(this.i, this.size); }
      if (this.out) { if (e) this.out.fail(e); else this.out.end(); }
    };
    try {
      const r = await http.stream(list.segs[this.i].url, { headers: list.headers, timeout: 30000, signal: this.ac.signal });
      const enc = r.headers['content-encoding'];
      if (r.code !== 200 || (enc && enc !== 'identity') || Number(r.headers['content-length'] || 0) > MAX_SEG) { r.res.on('error', () => {}); r.res.destroy(); throw new Error('不能提前取'); }
      this.size = 0;
      r.res.on('data', (c) => {
        this.size += c.length;
        list.count(c.length);
        if (this.out) this.out.write(c);
        else if (this.size > MAX_SEG) { this.chunks = []; r.res.destroy(new Error('太大')); } else this.chunks.push(c);
      });
      r.res.on('end', () => end(r.res.complete === false ? new Error('连接中断') : null));
      r.res.on('error', (e) => end(e));
      r.res.on('close', () => end(new Error('连接中断')));
      return { code: r.code, headers: r.headers };
    } catch (e) { end(e); throw e; }
  }

  /** 交给播放器：已经到的先给，后面的到一点给一点 */
  async open() {
    const h = await this.head;
    if (this.err) throw this.err;
    const { Readable } = require('stream');
    const res = new Readable({ read() {} });
    for (const c of this.chunks) res.push(c);
    this.chunks = [];
    if (this.done) res.push(null);
    else this.out = { write: (c) => { if (!res.destroyed) res.push(c); }, end: () => { if (!res.destroyed) res.push(null); }, fail: (e) => res.destroy(e) };
    return { code: h.code, headers: h.headers, res };
  }

  drop() { this.chunks = []; this.ac.abort(); }
}

class List {
  constructor(key, segs, headers) {
    this.key = key;
    this.segs = segs;
    this.headers = headers;
    this.at = new Map(segs.map((s, i) => [s.url, i]));
    this.got = new Map();
    this.last = -2;
    this.fails = 0;
    this.restUntil = 0;
    this.timer = null;
    // 同时在取的条数，以及只有一条、有两条以上时各自花了多久、取了多少
    this.active = 0;
    this.mark = 0;
    this.time = [0, 0];
    this.bytes = [0, 0];
    this.size = 0; // 取完的各片一共多大、一共多长（毫秒）：算得出这部片子的码率
    this.dur = 0;
    this.n = 0;
    this.startAt = 0;
    this.served = 0;
  }

  lap() {
    const now = Date.now();
    if (this.active > 0) this.time[this.active > 1 ? 1 : 0] += now - this.mark;
    this.mark = now;
  }

  begin() { this.lap(); this.active++; }
  finish() { this.lap(); this.active = Math.max(0, this.active - 1); }
  count(n) { this.bytes[this.active > 1 ? 1 : 0] += n; }
  learn(i, n) { this.size += n; this.dur += this.segs[i].dur * 1000; this.n++; }

  /** 接下来该提前取几片 */
  want() {
    if (this.fails >= 2 || Date.now() < this.restUntil || !this.dur) return 0;
    this.lap();
    const [t1, t2] = this.time;
    const [b1, b2] = this.bytes;
    if (t1 < 200 || !b1) return 0; // 还不知道一条连接有多快
    const v1 = b1 / t1;
    const ratio = v1 / (this.size / this.dur); // 一条连接取的速度是播放的几倍
    if (ratio >= ENOUGH) return 0;
    const avg = this.dur / Math.max(1, this.n);
    if (t2 > 3000 && b2 > 0) {
      if (b2 / t2 < v1 * GAIN) { this.restUntil = Date.now() + REST; this.time = [0, 0]; this.bytes = [0, 0]; return 0; }
      return 2;
    }
    // 先多开一条试试：已经攒下两片以上，试的时候慢一点也断不了；或者一条本来就跟不上播放
    return ratio < 1 || this.served - (Date.now() - this.startAt) >= avg * 2 ? 1 : 0;
  }

  plan() {
    const n = this.want();
    for (const [i, p] of this.got) if (i <= this.last || i > this.last + 3) { this.got.delete(i); p.drop(); }
    for (let i = this.last + 1; i <= this.last + n && i < this.segs.length; i++) if (!this.got.has(i)) this.got.set(i, new Piece(this, i));
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.clear(), TTL);
    if (this.timer.unref) this.timer.unref();
  }

  clear() { clearTimeout(this.timer); for (const p of this.got.values()) p.drop(); this.got.clear(); }
}

/** 记下一份点播的播放列表。segs: [{ url, dur }]，按播放顺序 */
function remember(key, segs, headers) {
  const old = lists.find((l) => l.key === key);
  if (old && old.segs.length === segs.length && old.segs[0].url === segs[0].url && old.segs[segs.length - 1].url === segs[segs.length - 1].url) return;
  if (old) { old.clear(); lists.splice(lists.indexOf(old), 1); }
  if (segs.length < 3 || segs.some((s) => !(s.dur > 0))) return;
  const list = new List(key, segs, headers);
  if (list.at.size !== segs.length) return; // 同一个地址出现好几回：认不出现在放到哪儿
  lists.unshift(list);
  for (const l of lists.splice(KEEP)) l.clear();
}

/** 播放器要一片。返回 null 表示不归这里管；否则 piece 是提前取好的那一片（没有就是 null），其余几个是自己去取时报进度用的 */
function take(url, hkey) {
  const list = lists.find((l) => l.at.has(url) && l.key.startsWith(hkey + '|'));
  if (!list) return null;
  const i = list.at.get(url);
  if (i !== list.last + 1 && i !== list.last) { list.startAt = Date.now(); list.served = 0; } // 拖动过：重新算攒了多少
  list.last = i;
  const piece = list.got.get(i) || null;
  list.got.delete(i);
  let open = false;
  let size = 0;
  return {
    piece,
    /** 播放器中途不要这一片了（拖动、退出） */
    drop() { if (piece) piece.drop(); },
    begin() { open = true; list.begin(); },
    count(n) { size += n; list.count(n); },
    /** 这一片结束了；ok：完整取到了 */
    end(ok, direct = true) {
      if (direct && open) { open = false; list.finish(); if (ok) { list.learn(i, size); } }
      if (ok) { list.served += list.segs[i].dur * 1000; list.plan(); }
    },
    plan: () => list.plan(),
    /** 服务器嫌连接多，把播放器正要的这一片拒了：提前取的全停掉，以后也不提前取。返回有没有停掉什么 */
    yield() { const had = list.got.size > 0; list.fails = 2; list.clear(); return had; },
  };
}

function clear() { for (const l of lists.splice(0)) l.clear(); }

module.exports = { remember, take, clear, _lists: lists };
