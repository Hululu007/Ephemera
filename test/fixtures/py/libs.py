# -*- coding: utf-8 -*-
# 手机上检查：自带的几个要编译的依赖能不能用，没带的能不能自动装上
import json
import sys

from base.spider import Spider
from bs4 import BeautifulSoup
from Crypto.Cipher import AES
from Crypto.Util.Padding import pad, unpad
from Cryptodome.Hash import SHA256
from lxml import etree
from pyquery import PyQuery
import ujson
import xmltodict


class Spider(Spider):
    def init(self, extend=''):
        pass

    def homeContent(self, filter):
        key = b'0123456789abcdef'
        enc = AES.new(key, AES.MODE_CBC, key).encrypt(pad('浮生缀影录'.encode(), 16))
        dec = unpad(AES.new(key, AES.MODE_CBC, key).decrypt(enc), 16).decode()
        got = {
            'lxml': etree.HTML('<ul><li>甲</li><li>乙</li></ul>').xpath('//li[2]/text()')[0],
            'aes': dec,
            'sha': SHA256.new(b'a').hexdigest()[:8],
            'bs4': BeautifulSoup('<p class="x">丙</p>', 'lxml').select_one('p.x').text,
            'pq': PyQuery('<div><a href="/1">丁</a></div>')('a').attr('href'),
            'ujson': ujson.loads(ujson.dumps({'a': [1, 2]}))['a'][1],
            'xml': xmltodict.parse('<a><b>1</b></a>')['a']['b'],
            'py': sys.version.split()[0],
        }
        return {'class': [{'type_id': '1', 'type_name': json.dumps(got, ensure_ascii=False)}]}
