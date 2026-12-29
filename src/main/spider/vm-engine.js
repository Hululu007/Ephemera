'use strict';
// JS 爬虫沙箱的另一种实现：不用 WebAssembly 的 QuickJS，改用 Node 自带的独立运行环境（vm）。
// 只在没有 WebAssembly 的地方用——iPhone 不让程序自己生成机器码。
// 接口只做 worker.js 用到的那几样，写法和 quickjs-emscripten 一致。
//
// 脚本碰不到外面：交进去的函数都在里面包了一层，进出只有字符串、数字和在里面重新解析出来的对象；
// 外面的错误也先变成里面的 Error 再抛，不把外面的对象漏进去。
const nodeVm = require('vm');

// 脚本里没人接的异步错误（QuickJS 里也只是没了下文）：不让它结束整个 worker
if (!require('worker_threads').isMainThread) process.on('unhandledRejection', () => {});

class Handle {
  constructor(v) { this.v = v; this.alive = true; }
  dispose() { this.alive = false; }
}

const SETUP = `(() => {
  'use strict';
  const { stringify } = JSON;
  const { apply } = Reflect;
  const Err = Error;
  const Str = String;
  const then = Promise.prototype.then;
  return {
    fn: (name, host) => { const f = { [name](...a) { try { return apply(host, undefined, a); } catch (e) { throw new Err(Str(e && e.message)); } } }[name]; return f; },
    // 取一份内容：对象变成 JSON，错误变成名字、说明和位置
    dump: (v) => {
      try {
        if (v instanceof Err || (v && typeof v === 'object' && typeof v.stack === 'string' && 'message' in v)) return stringify({ name: Str(v.name), message: Str(v.message), stack: Str(v.stack) });
        return stringify(v);
      } catch (e) { return stringify(Str(v)); }
    },
    watch: (p, box) => { apply(then, p, [(v) => { box.s = 1; box.v = v; }, (e) => { box.s = 2; box.v = e; }]); },
    box: () => ({ __proto__: null, s: 0, v: undefined }),
    err: (m) => new Err(m),
    isPromise: (v) => v instanceof Promise,
  };
})()`;

class Context {
  constructor(rt) {
    this.rt = rt;
    // 里面的异步任务单独排队：什么时候往下走由 executePendingJobs 决定，和 QuickJS 一样
    this.ctx = nodeVm.createContext(Object.create(null), { name: 'spider', microtaskMode: 'afterEvaluate' });
    this.in = this.run(SETUP, 'setup.js');
    this.undefined = new Handle(undefined);
    this.null = new Handle(null);
    this.true = new Handle(true);
    this.false = new Handle(false);
    this.global = new Handle(this.run('globalThis', 'global.js'));
    this.boxes = new WeakMap();
    rt.contexts.push(this);
  }

  run(code, name) { return new nodeVm.Script(code, { filename: name }).runInContext(this.ctx); }

  attempt(fn) { try { return { value: new Handle(fn()) }; } catch (e) { return { error: new Handle(e) }; } }

  newString(s) { return new Handle(String(s)); }
  newNumber(n) { return new Handle(Number(n)); }
  newFunction(name, fn) {
    return new Handle(this.in.fn(name, (...args) => { const r = fn(...args.map((a) => new Handle(a))); return r ? r.v : undefined; }));
  }

  typeof(h) { return typeof h.v; }
  getString(h) { return String(h.v); }
  getNumber(h) { return Number(h.v); }
  dump(h) {
    const v = h.v;
    if (v === null || (typeof v !== 'object' && typeof v !== 'function')) return v;
    const s = this.in.dump(v);
    return s === undefined ? undefined : JSON.parse(s);
  }

  getProp(h, name) { return new Handle(h.v[name]); }
  setProp(h, name, value) { h.v[name] = value.v; }
  callFunction(fn, self, ...args) { return this.attempt(() => Reflect.apply(fn.v, self.v, args.map((a) => a.v))); }
  evalCode(code, name = 'eval.js') { return this.attempt(() => this.run(code, name)); }
  unwrapResult(r) {
    if (r.error) { const d = this.dump(r.error); throw new Error(d && typeof d === 'object' ? d.message : String(d)); }
    return r.value;
  }

  getPromiseState(h) {
    if (!this.in.isPromise(h.v)) return { type: 'fulfilled', value: h, notAPromise: true };
    let box = this.boxes.get(h.v);
    if (!box) { box = this.in.box(); this.boxes.set(h.v, box); this.in.watch(h.v, box); this.rt.executePendingJobs(); }
    if (box.s === 1) return { type: 'fulfilled', value: new Handle(box.v) };
    if (box.s === 2) return { type: 'rejected', error: new Handle(box.v) };
    return { type: 'pending' };
  }

  /** 模块里的代码是当场跑完的。evaluate 返回的 promise 在单独排队的环境里等不到，看状态就行 */
  evaluate(m) {
    m.evaluate().catch(() => {});
    this.rt.executePendingJobs();
    if (m.status === 'errored') throw m.error;
  }

  /** 按模块运行一段代码；import 的东西照样经过 setModuleLoader 给的两个函数去找 */
  async evalModule(code, name) {
    const { load, normalize } = this.rt;
    const mods = new Map();
    const make = (src, id) => {
      const m = new nodeVm.SourceTextModule(src, { context: this.ctx, identifier: id, importModuleDynamically: (req) => link(req, { identifier: id }).then(async (x) => { if (x.status === 'unlinked') await x.link(link); if (x.status === 'linked') this.evaluate(x); return x; }).catch((e) => { throw this.in.err(e.message); }) });
      mods.set(id, m);
      return m;
    };
    const link = async (req, from) => {
      const id = normalize(from.identifier, req);
      if (mods.has(id)) return mods.get(id);
      const src = load(id);
      if (src && src.error) throw src.error;
      return make(src, id);
    };
    try {
      const m = make(code, name);
      await m.link(link);
      this.evaluate(m);
      return { value: this.undefined };
    } catch (e) { return { error: new Handle(e) }; }
  }
}

class Runtime {
  constructor() { this.contexts = []; this.tick = new nodeVm.Script('0', { filename: 'tick.js' }); }
  setMemoryLimit() { /* 由 worker 的 resourceLimits 管 */ }
  setInterruptHandler() { /* 卡死的由 manager.js 到时间结束整个 worker */ }
  setModuleLoader(load, normalize) { this.load = load; this.normalize = normalize; }
  newContext() { return new Context(this); }
  executePendingJobs() { for (const c of this.contexts) this.tick.runInContext(c.ctx); return { value: 0 }; }
}

module.exports = { newRuntime: () => new Runtime() };
