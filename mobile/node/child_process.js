'use strict';
// 手机上不能起别的程序。Python 爬虫照样是「一个独立进程 + 标准输入输出」：
// 由系统那一侧起（安卓是单独的进程，iPhone 是同一个进程里的线程），标准输入输出换成两条本机连接，别的代码不用改。
const net = require('net');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { PassThrough } = require('stream');
const native = require('./native');

const secret = crypto.randomBytes(16).toString('hex');
const kids = new Map();
let seq = 0;
let server = null;

function listen() {
  if (!server) {
    server = new Promise((resolve, reject) => {
      const s = net.createServer((sock) => {
        sock.setNoDelay(true);
        sock.on('error', () => {});
        // 第一行报上口令、编号和这条连接的用途（io 或 err）
        let head = Buffer.alloc(0);
        const first = (chunk) => {
          head = Buffer.concat([head, chunk]);
          const i = head.indexOf(10);
          if (i < 0) { if (head.length > 200) sock.destroy(); return; }
          sock.removeListener('data', first);
          const [key, id, kind] = head.slice(0, i).toString('utf8').split(' ');
          const kid = key === secret ? kids.get(id) : null;
          if (!kid) { sock.destroy(); return; }
          kid._attach(kind, sock, head.slice(i + 1));
        };
        sock.on('data', first);
      });
      s.on('error', reject);
      s.listen(0, '127.0.0.1', () => resolve(s.address().port));
    });
  }
  return server;
}

class Child extends EventEmitter {
  constructor(args) {
    super();
    this.id = String(++seq);
    this.stdin = new PassThrough();
    this.stdout = new PassThrough();
    this.stderr = new PassThrough();
    this.exitCode = null;
    this.killed = false;
    this.left = 2;
    kids.set(this.id, this);
    listen().then((port) => native.call('py.start', { id: this.id, port, secret, args }, 60000)).catch((e) => this._end(-1, e));
  }

  _attach(kind, sock, rest) {
    if (this.exitCode !== null) { sock.destroy(); return; }
    const out = kind === 'io' ? this.stdout : this.stderr;
    if (kind === 'io') { this.io = sock; this.stdin.pipe(sock); }
    if (kind === 'err') this.err = sock;
    let tail = '';
    const feed = (b) => {
      if (kind === 'err') {
        // 退出码也从这条连接来：单独一行，开头是一个 \x01
        tail = (tail + b.toString('latin1')).slice(-64);
        const m = /\x01exit (-?\d+)\n$/.exec(tail);
        if (m) { this.code = Number(m[1]); const cut = b.lastIndexOf(1); b = cut >= 0 ? b.slice(0, cut) : Buffer.alloc(0); }
      }
      if (b.length) out.write(b);
    };
    if (rest.length) feed(rest);
    sock.on('data', feed);
    sock.on('close', () => { out.end(); if (--this.left === 0) this._end(this.code === undefined ? (this.killed ? null : 1) : this.code); });
  }

  _end(code, err) {
    if (this.exitCode !== null || this.done) return;
    this.done = true;
    this.exitCode = code;
    kids.delete(this.id);
    if (err) this.emit('error', err);
    this.emit('exit', code, this.killed ? 'SIGTERM' : null);
    this.emit('close', code);
  }

  kill() {
    if (this.done) return false;
    this.killed = true;
    for (const s of [this.io, this.err]) if (s) s.destroy();
    native.notify('py.stop', { id: this.id });
    if (!this.io && !this.err) this._end(null);
    return true;
  }

  unref() {}
}

/** 系统那一侧报告 Python 进程没了（崩溃、被系统收走） */
native.on('py.gone', ({ id }) => { const k = kids.get(String(id)); if (k) k._end(k.code === undefined ? 1 : k.code); });

function spawn(cmd, args = []) {
  if (cmd !== 'python') { const e = new EventEmitter(); e.unref = () => {}; setImmediate(() => e.emit('error', new Error('手机上不能运行：' + cmd))); return e; }
  return new Child(args);
}

function execFileSync(cmd) {
  if (cmd === 'python') return Buffer.from('3\n'); // 只用来问「是不是 Python 3」
  throw new Error('手机上不能运行：' + cmd);
}

module.exports = { spawn, execFileSync };
