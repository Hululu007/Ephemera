'use strict';
// 和系统那一侧通话，一行一条 JSON。安卓是一条只在本机的 TCP 连接，iPhone 是同一个进程里的一对管道（给的是描述符）。
// 请求 { id, m, p }，回复 { re, r } 或 { re, e }，不需要回复的通知没有 id。
const net = require('net');
const readline = require('readline');

const waiting = new Map();
const handlers = new Map();
let sock = null;
let seq = 0;

const write = (o) => { if (sock && !sock.destroyed) sock.write(JSON.stringify(o) + '\n'); };

function connect({ port, fd, token }) {
  return new Promise((resolve, reject) => {
    const hello = () => { write({ token }); resolve(); };
    if (fd) { sock = new net.Socket({ fd, readable: true, writable: true }); setImmediate(hello); } else { sock = net.connect(port, '127.0.0.1', hello); sock.setNoDelay(true); }
    sock.on('error', reject);
    // 系统那一侧没了：程序正在退出
    sock.on('close', () => { for (const w of waiting.values()) w.reject(new Error('和系统的连接断开了')); waiting.clear(); });
    readline.createInterface({ input: sock }).on('line', async (line) => {
      let m;
      try { m = JSON.parse(line); } catch { return; }
      if (m.re) {
        const w = waiting.get(m.re);
        if (!w) return;
        waiting.delete(m.re);
        clearTimeout(w.timer);
        if (m.e !== undefined) w.reject(new Error(m.e)); else w.resolve(m.r);
        return;
      }
      const fn = handlers.get(m.m);
      try {
        const r = fn ? await fn(m.p || {}) : null;
        if (m.id) write({ re: m.id, r: r === undefined ? null : r });
      } catch (e) { if (m.id) write({ re: m.id, e: String((e && e.message) || e) }); }
    });
  });
}

/** 请系统那一侧做一件事，等它的结果；timeout 为 0 表示一直等（比如等人选文件） */
function call(m, p, timeout = 15000) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    const timer = timeout ? setTimeout(() => { waiting.delete(id); reject(new Error('系统没有回应：' + m)); }, timeout) : null;
    waiting.set(id, { resolve, reject, timer });
    write({ id, m, p });
  });
}

module.exports = { connect, call, notify: (m, p) => write({ m, p }), on: (m, fn) => handlers.set(m, fn) };
