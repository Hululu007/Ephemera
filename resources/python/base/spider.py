# -*- coding: utf-8 -*-
# TVBox 桌面版的 Python 爬虫基类（兼容 CatVod / FongMi 的 base.spider 接口）
import re
import os
import json
import time
import requests
from abc import abstractmethod, ABCMeta
from importlib.machinery import SourceFileLoader

try:
    from lxml import etree
except Exception:  # lxml 可选
    etree = None

_ENV = {'port': 9978, 'siteKey': '', 'cacheDir': '.', 'apiBase': ''}


def _set_env(**kw):
    _ENV.update(kw)


def _env_of(sp):
    # 同一个进程里跑着几个爬虫时（iPhone），各用各的
    return getattr(sp, '_env', None) or _ENV


class Spider(metaclass=ABCMeta):
    _instance = None

    def __init__(self, *args, **kwargs):
        # 兼容 hipy / drpy-node 写法：Spider(query_params=..., t4_api=...)
        if not hasattr(self, 'extend'):
            self.extend = ''

    def __new__(cls, *args, **kwargs):
        if cls._instance:
            return cls._instance
        cls._instance = super().__new__(cls)
        return cls._instance

    @abstractmethod
    def init(self, extend=""):
        pass

    def homeContent(self, filter):
        pass

    def homeVideoContent(self):
        pass

    def categoryContent(self, tid, pg, filter, extend):
        pass

    def detailContent(self, ids):
        pass

    def searchContent(self, key, quick, pg="1"):
        pass

    def playerContent(self, flag, id, vipFlags):
        pass

    def liveContent(self, url):
        pass

    def localProxy(self, param):
        pass

    def isVideoFormat(self, url):
        pass

    def manualVideoCheck(self):
        pass

    def action(self, action):
        pass

    def destroy(self):
        pass

    def getName(self):
        pass

    def getDependence(self):
        return []

    def loadSpider(self, name):
        return self.loadModule(name).Spider()

    def loadModule(self, name):
        path = os.path.join(_env_of(self)['cacheDir'], f'{name}.py')
        return SourceFileLoader(name, path).load_module()

    def regStr(self, reg, src, group=1):
        m = re.search(reg, src)
        src = ''
        if m:
            src = m.group(group)
        return src

    def removeHtmlTags(self, src):
        return re.sub(re.compile('<.*?>'), '', src)

    def cleanText(self, src):
        return re.sub('[\U0001F600-\U0001F64F\U0001F300-\U0001F5FF\U0001F680-\U0001F6FF\U0001F1E0-\U0001F1FF]', '', src)

    def fetch(self, url, params=None, cookies=None, headers=None, timeout=5, verify=True, stream=False, allow_redirects=True):
        rsp = requests.get(url, params=params, cookies=cookies, headers=headers, timeout=timeout, verify=False, stream=stream, allow_redirects=allow_redirects)
        rsp.encoding = 'utf-8'
        return rsp

    def post(self, url, params=None, data=None, json=None, cookies=None, headers=None, timeout=5, verify=True, stream=False, allow_redirects=True):
        rsp = requests.post(url, params=params, data=data, json=json, cookies=cookies, headers=headers, timeout=timeout, verify=False, stream=stream, allow_redirects=allow_redirects)
        rsp.encoding = 'utf-8'
        return rsp

    def html(self, content):
        if etree is None:
            raise RuntimeError('需要安装 lxml：pip install lxml')
        return etree.HTML(content)

    def str2json(self, str):
        return json.loads(str)

    def json2str(self, str):
        return json.dumps(str, ensure_ascii=False)

    def getProxyUrl(self, local=True):
        env = _env_of(self)
        return f"http://127.0.0.1:{env['port']}/proxy?do=py&siteKey={env['siteKey']}"

    def log(self, msg):
        if isinstance(msg, (dict, list)):
            print(json.dumps(msg, ensure_ascii=False))
        else:
            print(f'{msg}')

    # ---- 缓存（本地文件实现） ----
    def _cache_file(self):
        env = _env_of(self)
        return os.path.join(env['cacheDir'], '_cache_' + re.sub(r'[^\w]', '_', env['siteKey']) + '.json')

    def _cache_load(self):
        try:
            with open(self._cache_file(), 'r', encoding='utf-8') as f:
                return json.load(f)
        except Exception:
            return {}

    def _cache_save(self, data):
        with open(self._cache_file(), 'w', encoding='utf-8') as f:
            json.dump(data, f, ensure_ascii=False)

    def getCache(self, key):
        value = self._cache_load().get(key)
        if isinstance(value, dict) and 'expiresAt' in value and value['expiresAt'] < int(time.time()):
            self.delCache(key)
            return None
        return value

    def setCache(self, key, value):
        data = self._cache_load()
        data[key] = value
        self._cache_save(data)
        return 'succeed'

    def delCache(self, key):
        data = self._cache_load()
        data.pop(key, None)
        self._cache_save(data)
        return 'succeed'


# drpy-node（hipy）脚本里用的名字
BaseSpider = Spider
