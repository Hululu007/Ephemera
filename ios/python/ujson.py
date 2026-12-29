# 没有iPhone 版的 ujson：用标准库顶上，常用的四个函数写法一样
from json import dump, load, loads
from json import dumps as _dumps


def dumps(obj, ensure_ascii=True, encode_html_chars=False, escape_forward_slashes=True, indent=0, **kw):
    kw.pop('double_precision', None)
    return _dumps(obj, ensure_ascii=ensure_ascii, indent=indent or None, separators=(',', ':') if not indent else None, **{k: v for k, v in kw.items() if k in ('sort_keys', 'default')})


encode = dumps
decode = loads
