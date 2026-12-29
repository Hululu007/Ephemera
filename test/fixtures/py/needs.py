# -*- coding: utf-8 -*-
# 用到一个电脑上没装的模块：程序应当自动补装后再跑
import sys
sys.path.append('..')
from base.spider import Spider
import humanize


class Spider(Spider):
    def getName(self):
        return 'needs'

    def init(self, extend=''):
        self.extend = extend

    def homeContent(self, filter):
        return {'class': [{'type_id': '1', 'type_name': humanize.intcomma(1234567)}], 'list': []}
