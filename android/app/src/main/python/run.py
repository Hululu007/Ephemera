# -*- coding: utf-8 -*-
# 在安卓上运行一个 Python 脚本或模块：标准输入输出接到主程序给的两条本机连接上，写法和电脑上一样
import io
import json
import os
import runpy
import socket
import sys
import traceback


def connect(port, secret, ident, kind):
    s = socket.create_connection(('127.0.0.1', port), 15)
    s.settimeout(None)
    s.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
    s.sendall(('%s %s %s\n' % (secret, ident, kind)).encode())
    return s


def main(port, secret, ident, args, home):
    args = json.loads(args)
    main_io = connect(port, secret, ident, 'io')
    err = connect(port, secret, ident, 'err')
    sys.stdin = io.TextIOWrapper(main_io.makefile('rb'), encoding='utf-8')
    sys.stdout = io.TextIOWrapper(main_io.makefile('wb'), encoding='utf-8', line_buffering=True)
    sys.stderr = io.TextIOWrapper(err.makefile('wb'), encoding='utf-8', line_buffering=True)
    # 脚本会把它们再包一层换掉：原来的要有人拿着，不然被回收时会顺手把连接关掉
    sys.__stdin__, sys.__stdout__, sys.__stderr__ = sys.stdin, sys.stdout, sys.stderr
    err_out = sys.stderr
    os.environ['HOME'] = home
    os.environ['PYTHONUTF8'] = '1'
    while args and args[0] in ('-E', '-s', '-B', '-u'):
        args.pop(0)
    code = 0
    try:
        if args[0] == '-m':
            sys.argv = args[1:]
            runpy.run_module(args[1], run_name='__main__', alter_sys=True)
        else:
            sys.argv = args
            runpy.run_path(args[0], run_name='__main__')
    except SystemExit as e:
        code = e.code if isinstance(e.code, int) else (0 if e.code is None else 1)
    except BaseException:
        code = 1
        try:
            err_out.write(traceback.format_exc())
        except Exception:
            pass
    for f in (sys.stdout, sys.stderr, err_out):
        try:
            f.flush()
        except Exception:
            pass
    try:
        err.sendall(('\x01exit %d\n' % code).encode())
    except Exception:
        pass
    for s in (main_io, err):
        try:
            s.shutdown(socket.SHUT_RDWR)
        except Exception:
            pass
    return code
