#!/usr/bin/env python3
# 生成应用图标：把设计稿（build/icon-source.png，深色圆角方块上的米白色盘龙与碑）描成矢量图，再出各种尺寸。
# 用法：python3 scripts/make-icon.py   需要 rsvg-convert、Pillow、opencv-python、potracer（pip install potracer）
# 输出：build/icon.svg（矢量原稿）、icon-small.svg（16–32 像素和托盘用：同一个图，线条略加粗，小了也看得清）、
#       icon.png（1024）、tray.png（64）、icon.ico（16–256）、ios/res/icon.png（1024）
import os, subprocess, sys, tempfile
import numpy as np, cv2, potrace

def tile_path(tile, x0, y0, k):
    """圆角方块是规整图形，不描边（设计稿的圆角可能带锯齿，描出来会有小波浪），
    用四个一样的圆滑转角去拟合：转角从离顶点 a 处开始，控制点离顶点 b，取和设计稿最贴的一组"""
    pts = []
    n = tile.shape[0]
    for y in range(0, int(300 / k), 4):  # 每一行最左、最右的深色，四个角折到一起
        for row in (y, n - 1 - y):
            xs = np.where(tile[row])[0]
            if len(xs):
                v = (row + 0.5 - y0) * k; v = min(v, 1024 - v)
                l, r = (xs[0] - x0) * k, (x0 + 1024 / k - xs[-1] - 1) * k
                pts += [(l, v), (r, v)]
    pts = np.array([q for q in pts if q[0] > 2 and q[1] > 2])
    t = np.linspace(0, 1, 400)
    best = None
    for a in np.arange(180, 361, 4):
        for b in np.arange(0, a * 0.7, 4):
            cx = 3 * (1 - t) * t ** 2 * b + a * t ** 3 ; cy = cx[::-1]
            # 控制点：(0,a) (0,b) (b,0) (a,0)
            err = np.abs(np.interp(pts[:, 1], cy[::-1], cx[::-1]) - pts[:, 0])
            e = np.sort(np.minimum(err, np.abs(np.interp(pts[:, 0], cx, cy) - pts[:, 1]))).mean()
            if best is None or e < best[0]: best = (e, a, b)
    e, a, b = best
    print(f'圆角 a={a} b={b}，平均偏差 {e:.2f}/1024')
    A, B = 1024 - a, 1024 - b
    return (f'M0 {a}C0 {b} {b} 0 {a} 0L{A} 0C{B} 0 1024 {b} 1024 {a}L1024 {A}C1024 {B} {B} 1024 {A} 1024'
            f'L{a} 1024C{b} 1024 0 {B} 0 {A}Z')

def trace(src):
    """返回 (底色, 图案的颜色, 圆角方块的路径, 图案的路径)，坐标落在 1024×1024 里，方块撑满"""
    im = cv2.imread(src)
    S = 4  # 放大了再描，边缘更顺
    big = cv2.resize(im, None, fx=S, fy=S, interpolation=cv2.INTER_CUBIC)
    gray = cv2.GaussianBlur(cv2.cvtColor(big, cv2.COLOR_BGR2GRAY), (0, 0), 1.6)
    light = (gray > 128).astype(np.uint8)
    # 外面那圈白底：从四个角灌进去的亮色。剩下的就是深色方块（连同里面的白线）
    h, w = light.shape
    ff = light.copy(); mask = np.zeros((h + 2, w + 2), np.uint8)
    for p in [(0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1)]: cv2.floodFill(ff, mask, p, 2)
    tile = ff != 2
    ys, xs = np.where(tile)
    side = max(xs.max() + 1 - xs.min(), ys.max() + 1 - ys.min())
    x0 = (xs.min() + xs.max() + 1) / 2 - side / 2
    y0 = (ys.min() + ys.max() + 1) / 2 - side / 2
    k = 1024 / side
    # 底色和图案的颜色都照设计稿取：各往里收几像素再取中间值，避开边缘和外面那圈白
    def color(area):
        core = cv2.erode(area.astype(np.uint8), np.ones((25, 25), np.uint8))
        core = cv2.resize(core, (im.shape[1], im.shape[0]), interpolation=cv2.INTER_NEAREST).astype(bool)
        return '#%02x%02x%02x' % tuple(int(v) for v in np.median(im[core], axis=0)[::-1])
    bg, fg = color((light == 0) & tile), color((light == 1) & tile)
    def path(bitmap, turd):
        bm = potrace.Bitmap(~bitmap.astype(bool))  # potracer 把「暗」当成要描的部分，所以反过来给
        pl = bm.trace(turdsize=turd, turnpolicy=potrace.POTRACE_TURNPOLICY_MINORITY, alphamax=1.0, opticurve=True, opttolerance=0.3)
        f = lambda p: f'{(p.x - x0) * k:.1f} {(p.y - y0) * k:.1f}'
        d = []
        for c in pl:
            d.append('M' + f(c.start_point))
            for s in c.segments:
                d.append(('L' + f(s.c) + 'L' + f(s.end_point)) if s.is_corner else ('C' + f(s.c1) + ' ' + f(s.c2) + ' ' + f(s.end_point)))
            d.append('Z')
        return ''.join(d)
    return bg, fg, tile_path(tile, x0, y0, k), path((light == 1) & tile, 60)

def svg(bg, fg, tile_d, line_d, bold=0):
    extra = f' stroke="{fg}" stroke-width="{bold}" stroke-linejoin="round"' if bold else ''
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">'
            f'<path fill="{bg}" d="{tile_d}"/><path fill="{fg}" fill-rule="evenodd"{extra} d="{line_d}"/></svg>\n')

if __name__ == '__main__':
    out = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'build')
    parts = trace(os.path.join(out, 'icon-source.png'))
    files = {'icon.svg': svg(*parts), 'icon-small.svg': svg(*parts, bold=9)}
    for name, text in files.items():
        open(os.path.join(out, name), 'w', encoding='utf-8').write(text)
    def png(src, size, dst):
        subprocess.run(['rsvg-convert', '-w', str(size), '-h', str(size), os.path.join(out, src), '-o', dst], check=True)
    png('icon.svg', 1024, os.path.join(out, 'icon.png'))
    png('icon-small.svg', 64, os.path.join(out, 'tray.png'))
    from PIL import Image
    tmp = tempfile.mkdtemp()
    # iPhone：圆角由系统切，底色铺满整个方块，不能有透明
    import re
    full = re.sub(r'd="[^"]*"', 'd="M0 0H1024V1024H0Z"', files['icon.svg'], count=1)
    full = re.sub(r'(<path [^>]*fill-rule)', r'<g transform="translate(512 512) scale(0.92) translate(-512 -512)">\1', full, count=1).replace('</svg>', '</g></svg>')
    f_ = os.path.join(tmp, 'ios.svg'); open(f_, 'w', encoding='utf-8').write(full)
    subprocess.run(['rsvg-convert', '-w', '1024', '-h', '1024', f_, '-o', f_ + '.png'], check=True)
    Image.open(f_ + '.png').convert('RGB').save(os.path.join(out, '..', 'ios', 'res', 'icon.png'), optimize=True)
    frames_ = []
    for size in (16, 24, 32, 48, 64, 128, 256):
        src = 'icon-small.svg' if size <= 32 else 'icon.svg'
        f_ = os.path.join(tmp, f'{size}.png'); png(src, size, f_)
        frames_.append(Image.open(f_).convert('RGBA'))
    # 自己写 ico：256 用 PNG，其余用 32 位位图，老的图标读取代码也认
    import io, struct
    entries = []
    for im in frames_:
        n = im.width
        if n >= 256:
            buf = io.BytesIO(); im.save(buf, format='PNG'); data = buf.getvalue()
        else:
            px = im.tobytes('raw', 'BGRA')
            rows = [px[y * n * 4:(y + 1) * n * 4] for y in range(n - 1, -1, -1)]
            mask_row = bytes(((n + 31) // 32) * 4)
            data = struct.pack('<IiiHHIIiiII', 40, n, n * 2, 1, 32, 0, n * n * 4, 0, 0, 0, 0) + b''.join(rows) + mask_row * n
        entries.append((n, data))
    head = struct.pack('<HHH', 0, 1, len(entries))
    offset = 6 + 16 * len(entries)
    body = b''
    for n, data in entries:
        head += struct.pack('<BBBBHHII', n % 256, n % 256, 0, 0, 1, 32, len(data), offset + len(body))
        body += data
    open(os.path.join(out, 'icon.ico'), 'wb').write(head + body)
    print('ok', [i.size[0] for i in frames_])
