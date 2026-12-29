# -*- coding: utf-8 -*-
import sys
sys.path.append('..')
from base.spider import Spider
import json


class Spider(Spider):
    def getName(self):
        return "py演示"

    def init(self, extend=""):
        self.host = 'http://127.0.0.1:18080'
        self.ext = extend
        self.setCache('k', 'v1')

    def homeContent(self, filter):
        return {'class': [{'type_id': '1', 'type_name': '电影'}]}

    def homeVideoContent(self):
        r = self.fetch(self.host + '/cms/json?ac=detail&t=1&pg=1')
        return {'list': r.json()['list']}

    def categoryContent(self, tid, pg, filter, extend):
        r = self.fetch(self.host + '/cms/json', params={'ac': 'detail', 't': tid, 'pg': pg})
        lst = r.json()['list']
        for v in lst:
            v['vod_remarks'] = 'py:' + self.getCache('k') + ':' + str(self.ext)
        return {'list': lst, 'page': int(pg)}

    def detailContent(self, ids):
        r = self.fetch(self.host + '/cms/json', params={'ac': 'detail', 'ids': ids[0]})
        return {'list': r.json()['list']}

    def searchContent(self, key, quick, pg="1"):
        r = self.fetch(self.host + '/cms/json', params={'wd': key})
        return {'list': r.json()['list']}

    def playerContent(self, flag, id, vipFlags):
        return {'parse': 0, 'url': self.getProxyUrl() + '&url=' + id}

    def localProxy(self, param):
        r = self.fetch(param['url'])
        return [200, 'application/vnd.apple.mpegurl', r.text.replace('seg', self.host + '/video/seg')]
