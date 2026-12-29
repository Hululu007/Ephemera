# -*- coding: utf-8 -*-
# TVBox 桌面版 Python 爬虫桥：通过标准输入输出与主程序通讯（JSON Lines）
import sys
import os
import io
import json
import base64
import traceback
import urllib.request
import ssl

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', line_buffering=True)
sys.stderr = io.TextIOWrapper(sys.stderr.buffer, encoding='utf-8', line_buffering=True)
OUT = sys.stdout
sys.stdout = sys.stderr  # 爬虫里的 print 输出到日志

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

try:
    import urllib3
    urllib3.disable_warnings()
except Exception:
    pass

from importlib.machinery import SourceFileLoader
from base import spider as base_spider


def send(obj):
    OUT.write(json.dumps(obj, ensure_ascii=False) + '\n')
    OUT.flush()


def download(url, path):
    if url.startswith('http'):
        ctx = ssl.create_default_context()
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
        req = urllib.request.Request(url, headers={'User-Agent': 'okhttp/3.12.13'})
        data = urllib.request.urlopen(req, context=ctx, timeout=30).read()
    elif url.startswith('file://'):
        with open(urllib.request.url2pathname(url[7:]), 'rb') as f:
            data = f.read()
    else:
        with open(url, 'rb') as f:
            data = f.read()
    with open(path, 'wb') as f:
        f.write(data)


def main():
    args = json.loads(sys.argv[1])
    cache = args['cacheDir']
    os.makedirs(cache, exist_ok=True)
    sys.path.insert(0, cache)
    if args.get('libDir'):
        sys.path.append(args['libDir'])  # 程序自动补装的模块
    env = {'port': args['port'], 'siteKey': args['siteKey'], 'cacheDir': cache, 'apiBase': args['api']}
    base_spider._set_env(**env)
    api = args['api']
    name = os.path.basename(api.split('?')[0]) or 'spider.py'
    if not name.endswith('.py'):
        name += '.py'
    path = os.path.join(cache, name)
    sp = None
    try:
        download(api, path)
        sp = SourceFileLoader(args.get('module') or name[:-3], path).load_module().Spider()
        sp._env = env
        try:
            deps = sp.getDependence() or []
        except Exception:
            deps = []
        base_url = api[:api.rfind('/') + 1]
        for d in deps:
            try:
                download(base_url + d + '.py', os.path.join(cache, d + '.py'))
            except Exception as e:
                print('依赖下载失败', d, e)
        ext = args.get('ext', '')
        sp.extend = ext if isinstance(ext, str) else json.dumps(ext, ensure_ascii=False)  # hipy 脚本从 self.extend 读配置
        sp.init(ext)
        send({'id': 0, 'ok': True, 'value': None})
    except Exception as e:
        send({'id': 0, 'ok': False, 'error': '%s: %s' % (type(e).__name__, e), 'stack': traceback.format_exc()})
        return

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        msg = json.loads(line)
        mid = msg.get('id')
        try:
            m = msg['method']
            a = msg.get('args', [])
            if m == 'home':
                v = sp.homeContent(a[0])
            elif m == 'homeVod':
                v = sp.homeVideoContent()
            elif m == 'category':
                v = sp.categoryContent(a[0], a[1], a[2], a[3] or {})
            elif m == 'detail':
                v = sp.detailContent([a[0]])
            elif m == 'search':
                v = sp.searchContent(a[0], a[1], a[2]) if len(a) > 2 else sp.searchContent(a[0], a[1])
            elif m == 'play':
                v = sp.playerContent(a[0], a[1], a[2])
            elif m == 'sniffer':
                v = bool(sp.manualVideoCheck())
            elif m == 'isVideo':
                v = bool(sp.isVideoFormat(a[0]))
            elif m == 'live':
                v = sp.liveContent(a[0])
            elif m == 'action':
                v = sp.action(a[0])
            elif m == 'proxy':
                r = list(sp.localProxy(a[0]) or [404, 'text/plain', ''])
                body = r[2] if len(r) > 2 else b''
                b64flag = len(r) > 4 and int(r[4] or 0) == 1
                if isinstance(body, (bytes, bytearray)):
                    data = bytes(body)
                elif body is None:
                    data = b''
                else:
                    s = str(body)
                    if b64flag:
                        if 'base64,' in s:
                            s = s.split('base64,')[1]
                        data = base64.b64decode(s)
                    else:
                        data = s.encode('utf-8')
                headers = r[3] if len(r) > 3 and isinstance(r[3], dict) else {}
                v = {'code': int(r[0]), 'mime': str(r[1]), 'body': base64.b64encode(data).decode(), 'headers': headers}
            else:
                v = None
            if isinstance(v, (dict, list)) and m != 'proxy':
                v = json.dumps(v, ensure_ascii=False)
            send({'id': mid, 'ok': True, 'value': v})
        except Exception as e:
            send({'id': mid, 'ok': False, 'error': '%s: %s' % (type(e).__name__, e), 'stack': traceback.format_exc()})


if __name__ == '__main__':
    main()
