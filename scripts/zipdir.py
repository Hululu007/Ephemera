# 把一个文件夹打成 zip，给 Mac 用：文件名按 UTF-8 存并打上标记（中文名在哪儿解压都不乱码），
# 符号链接原样存成链接（程序包里的框架靠它们组织），可执行文件保留执行权限。
# 用法：python3 scripts/zipdir.py 输出.zip 所在目录 文件夹名
import os
import stat
import sys
import time
import zipfile

out, base, name = sys.argv[1], sys.argv[2], sys.argv[3]


def info(rel, st, is_dir=False):
    zi = zipfile.ZipInfo(rel + ('/' if is_dir else ''), date_time=time.localtime(max(st.st_mtime, 315532800))[:6])
    zi.create_system = 3  # Unix，这样权限位和链接才会被认
    zi.external_attr = (st.st_mode & 0xFFFF) << 16
    if is_dir:
        zi.external_attr |= 0x10
    zi.compress_type = zipfile.ZIP_STORED if is_dir or stat.S_ISLNK(st.st_mode) else zipfile.ZIP_DEFLATED
    return zi


with zipfile.ZipFile(out, 'w', compresslevel=6) as z:
    for root, dirs, files in os.walk(os.path.join(base, name)):
        dirs.sort()
        rel_root = os.path.relpath(root, base)
        z.writestr(info(rel_root, os.lstat(root), True), b'')
        for entry in sorted(dirs + files):
            full = os.path.join(root, entry)
            st = os.lstat(full)
            rel = os.path.join(rel_root, entry)
            if stat.S_ISLNK(st.st_mode):
                if entry in dirs:
                    dirs.remove(entry)  # 指向文件夹的链接：存成链接本身，不往里走
                z.writestr(info(rel, st), os.readlink(full))
            elif stat.S_ISREG(st.st_mode):
                with open(full, 'rb') as f:
                    z.writestr(info(rel, st), f.read())
