# -*- coding: utf-8 -*-
# iPhone 上不能另起进程：每个 Python 爬虫是同一个 Python 里的一个线程。
# 桥接脚本（resources/python/bridge.py）原样运行，只是它眼里的 sys 换成自己那一份，标准输入输出各走各的。
import builtins
import ctypes
import io
import json
import os
import runpy
import socket
import sys
import threading
import traceback
import types

kids = {}
pip_lock = threading.Lock()
threading.stack_size(4 << 20)


class Router(io.TextIOBase):
    """print 出来的东西：归到是哪个爬虫打印的（爬虫自己开的线程归到最近启动的那个）"""
    encoding = 'utf-8'

    def _to(self):
        k = kids.get(getattr(threading.current_thread(), 'kid', None)) or (list(kids.values())[-1] if kids else None)
        return k.err if k else None

    def writable(self):
        return True

    def write(self, s):
        f = self._to()
        if f:
            try:
                f.write(s)
            except Exception:
                pass
        return len(s)

    def flush(self):
        f = self._to()
        if f:
            try:
                f.flush()
            except Exception:
                pass

    def isatty(self):
        return False


sys.stdout = sys.stderr = sys.__stdout__ = sys.__stderr__ = Router()


class Kid(threading.Thread):
    def __init__(self, port, secret, ident, args):
        super().__init__(daemon=True, name='py-' + ident)
        self.kid = ident
        self.args = json.loads(args)
        self.sock_io = self.link(port, secret, ident, 'io')
        self.sock_err = self.link(port, secret, ident, 'err')
        self.inp = io.TextIOWrapper(self.sock_io.makefile('rb'), encoding='utf-8')
        self.out = io.TextIOWrapper(self.sock_io.makefile('wb'), encoding='utf-8', line_buffering=True)
        self.err = io.TextIOWrapper(self.sock_err.makefile('wb'), encoding='utf-8', line_buffering=True)

    @staticmethod
    def link(port, secret, ident, kind):
        s = socket.create_connection(('127.0.0.1', port), 15)
        s.settimeout(None)
        s.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        s.sendall(('%s %s %s\n' % (secret, ident, kind)).encode())
        return s

    def run(self):
        args = self.args
        while args and args[0] in ('-E', '-s', '-B', '-u'):
            args.pop(0)
        code = 0
        try:
            if args[0] == '-m':
                with pip_lock:
                    sys.argv = args[1:]
                    runpy.run_module(args[1], run_name='__main__')
            else:
                self.script(args)
        except SystemExit as e:
            code = e.code if isinstance(e.code, int) else (0 if e.code is None else 1)
        except BaseException:
            code = 1
            try:
                self.err.write(traceback.format_exc())
            except Exception:
                pass
        self.end(code)

    def script(self, args):
        mine = types.ModuleType('sys')
        mine.__dict__.update({k: v for k, v in sys.__dict__.items() if not k.startswith('__')})
        mine.argv, mine.stdin, mine.stdout, mine.stderr = args, self.inp, self.out, self.err
        real = builtins.__import__

        def own_import(name, *a, **kw):
            return mine if name == 'sys' else real(name, *a, **kw)
        own = types.ModuleType('builtins')
        own.__dict__.update(builtins.__dict__)
        own.__import__ = own_import
        with open(args[0], encoding='utf-8') as f:
            code = compile(f.read(), args[0], 'exec')
        exec(code, {'__name__': '__main__', '__file__': args[0], '__builtins__': own})

    def end(self, code):
        kids.pop(self.kid, None)
        for f in (self.out, self.err):
            try:
                f.flush()
            except Exception:
                pass
        try:
            self.sock_err.sendall(('\x01exit %d\n' % code).encode())
        except Exception:
            pass
        self.shut()

    def shut(self):
        for s in (self.sock_io, self.sock_err):
            try:
                s.shutdown(socket.SHUT_RDWR)
            except Exception:
                pass


def start(port, secret, ident, args, home):
    os.environ['HOME'] = home
    k = Kid(port, secret, ident, args)
    kids[ident] = k
    k.start()


def stop(ident):
    k = kids.pop(ident, None)
    if not k:
        return
    k.shut()
    if k.ident:  # 还在算的：在它运行到下一句时让它停下
        ctypes.pythonapi.PyThreadState_SetAsyncExc(ctypes.c_ulong(k.ident), ctypes.py_object(SystemExit))
