# 检查 Mac 程序包的签名是不是完整、和文件对得上（不在 Mac 上时用，代替 codesign --verify）：
# · 包里每个 Mach-O 文件都带签名，且每一页代码的哈希和签名里记的一致；
# · 每个 .app / .framework 的主程序签名里记着 Info.plist 和 _CodeSignature/CodeResources 的哈希，和实际文件一致；
# · CodeResources 里列的每个文件都在，哈希也对得上。
# 用法：python3 scripts/check-macsig.py 某某.app        有问题时退出码非 0，并列出问题
import hashlib
import os
import plistlib
import struct
import sys

HASHES = {1: hashlib.sha1, 2: hashlib.sha256}
problems = []


def slices(data):
    if data[:4] == b'\xca\xfe\xba\xbe':
        n = struct.unpack('>I', data[4:8])[0]
        for i in range(n):
            _, _, off, size, _ = struct.unpack('>5I', data[8 + 20 * i:28 + 20 * i])
            yield data[off:off + size]
    elif data[:4] in (b'\xcf\xfa\xed\xfe', b'\xce\xfa\xed\xfe'):
        yield data


def is_macho(path):
    try:
        with open(path, 'rb') as f:
            head = f.read(4)
    except OSError:
        return False
    return head in (b'\xca\xfe\xba\xbe', b'\xcf\xfa\xed\xfe', b'\xce\xfa\xed\xfe')


def code_directory(sl):
    """返回 (flags, 特殊槽 {编号: 哈希}, 哈希函数, 校验页的结果)；没签名返回 None"""
    ncmds = struct.unpack('<I', sl[16:20])[0]
    p = 32 if sl[:4] == b'\xcf\xfa\xed\xfe' else 28
    sig = None
    for _ in range(ncmds):
        cmd, size = struct.unpack('<II', sl[p:p + 8])
        if cmd == 0x1d:
            sig = struct.unpack('<II', sl[p + 8:p + 16])
        p += size
    if not sig:
        return None
    so = sig[0]
    _, _, count = struct.unpack('>III', sl[so:so + 12])
    best = None
    for i in range(count):
        typ, off = struct.unpack('>II', sl[so + 12 + 8 * i:so + 20 + 8 * i])
        if typ == 0 or 0x1000 <= typ < 0x1005:
            cd = sl[so + off:]
            magic, length, version, flags, hash_off, ident_off, n_special, n_code, code_limit, hash_size, hash_type, _, page_log = struct.unpack('>9I4B', cd[:40])
            if magic != 0xfade0c02:
                continue
            if version >= 0x20300:
                code_limit64 = struct.unpack('>Q', cd[52:60])[0]
                if code_limit64:
                    code_limit = code_limit64
            if best is None or hash_type == 2:
                best = (cd, flags, hash_off, n_special, n_code, code_limit, hash_size, hash_type, page_log)
    if not best:
        return None
    cd, flags, hash_off, n_special, n_code, code_limit, hash_size, hash_type, page_log = best
    h = HASHES[hash_type]
    special = {k: cd[hash_off - k * hash_size:hash_off - (k - 1) * hash_size] for k in range(1, n_special + 1)}
    page = 1 << page_log if page_log else code_limit
    bad = 0
    for i in range(n_code):
        want = cd[hash_off + i * hash_size:hash_off + (i + 1) * hash_size]
        got = h(sl[i * page:min((i + 1) * page, code_limit)]).digest()[:hash_size]
        if want != got:
            bad += 1
    return flags, special, h, hash_size, bad


def check_macho(path, rel, bundle=None):
    with open(path, 'rb') as f:
        data = f.read()
    for sl in slices(data):
        r = code_directory(sl)
        if r is None:
            problems.append(rel + '：没有签名')
            continue
        flags, special, h, hs, bad = r
        if bad:
            problems.append(f'{rel}：有 {bad} 页代码和签名对不上')
        if flags & 0x20000:
            problems.append(rel + '：还是链接器自带的签名（linker-signed），没有重新签')
        if bundle:
            info = os.path.join(bundle, 'Contents', 'Info.plist') if os.path.isdir(os.path.join(bundle, 'Contents')) else os.path.join(bundle, 'Resources', 'Info.plist')
            res = os.path.join(os.path.dirname(os.path.dirname(path)) if os.path.isdir(os.path.join(bundle, 'Contents')) else os.path.dirname(path), '_CodeSignature', 'CodeResources')
            for slot, file, name in ((1, info, 'Info.plist'), (3, res, 'CodeResources')):
                if not os.path.exists(file):
                    problems.append(f'{rel}：缺 {name}')
                elif special.get(slot) != h(open(file, 'rb').read()).digest()[:hs]:
                    problems.append(f'{rel}：签名里记的 {name} 哈希和实际文件不一致')


def check_resources(base, rel):
    res = os.path.join(base, '_CodeSignature', 'CodeResources')
    if not os.path.exists(res):
        return
    pl = plistlib.load(open(res, 'rb'))
    root = os.path.dirname(base) if os.path.basename(base) == 'Contents' else base
    for name, v in pl.get('files2', {}).items():
        if not isinstance(v, dict):
            continue
        p = os.path.join(base, name)
        if 'symlink' in v:
            if not os.path.islink(p) or os.readlink(p) != v['symlink']:
                problems.append(f'{rel}/{name}：链接对不上')
            continue
        if 'hash2' not in v:
            continue
        if not os.path.exists(p):
            problems.append(f'{rel}/{name}：CodeResources 里有，文件没了')
            continue
        if os.path.isdir(p):
            continue  # 嵌套的程序包另外检查
        if hashlib.sha256(open(p, 'rb').read()).digest() != v['hash2']:
            problems.append(f'{rel}/{name}：内容和 CodeResources 里记的不一致')


def main(app):
    app = os.path.abspath(app)
    bundles = []
    for root, dirs, files in os.walk(app):
        for d in dirs:
            if d.endswith('.app') or d.endswith('.framework'):
                bundles.append(os.path.join(root, d))
    bundles.insert(0, app)
    mains = {}
    for b in bundles:
        if b.endswith('.app'):
            info = plistlib.load(open(os.path.join(b, 'Contents', 'Info.plist'), 'rb'))
            mains[os.path.join(b, 'Contents', 'MacOS', info['CFBundleExecutable'])] = b
            check_resources(os.path.join(b, 'Contents'), os.path.relpath(b, os.path.dirname(app)))
        else:
            ver = os.path.join(b, 'Versions', 'A')
            info = plistlib.load(open(os.path.join(ver, 'Resources', 'Info.plist'), 'rb'))
            mains[os.path.join(ver, info['CFBundleExecutable'])] = ver
            check_resources(ver, os.path.relpath(ver, os.path.dirname(app)))
    n = 0
    for root, dirs, files in os.walk(app):
        for f in files:
            p = os.path.join(root, f)
            if os.path.islink(p) or not is_macho(p):
                continue
            n += 1
            check_macho(p, os.path.relpath(p, os.path.dirname(app)), mains.get(p))
    missing = [m for m in mains if not os.path.exists(m)]
    for m in missing:
        problems.append('主程序不存在：' + m)
    print(f'检查了 {len(bundles)} 个程序包、{n} 个可执行文件')
    if problems:
        print('\n'.join(problems[:50]))
        sys.exit(1)
    print('签名完整，和文件全部对得上')


main(sys.argv[1])
