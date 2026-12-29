'use strict';
const path = require('path');
const os = require('os');
const fs = require('fs');
if (!process.env.MOCK_EXTERNAL) require('./mock-server');
const sites = require('../src/main/sites');
const { PyManager } = require('../src/main/spider/py');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tvbox-py-'));
const mgr = new PyManager({ bridgeDir: path.join(__dirname, '..', 'resources', 'python'), cacheDir: tmp, libDir: path.join(tmp, 'pylib'), getPort: () => 9978, getPythonPath: () => '' });
sites.setManagers(null, mgr);
const site = { key: 'py', name: 'py演示', type: 3, kind: 'py', supported: true, api: 'http://127.0.0.1:18080/py/demo.py', ext: 'EXT', header: {}, categories: [], timeout: 0 };
let failed = 0;
const ok = (c, m) => { if (!c) failed++; console.log((c ? '  ✓ ' : '  ✗ ') + m); };
(async () => {
  await new Promise((r) => setTimeout(r, 300));
  try {
    console.log('Python:', mgr.info());
    const h = await sites.homeContent(site);
    ok(h.class.length === 1 && h.list.length > 0, 'home ' + h.class[0].type_name + ' list=' + h.list.length);
    const c = await sites.categoryContent(site, '1', 1, true, {});
    ok(c.list[0].vod_remarks === 'py:v1:EXT', 'category ' + c.list[0].vod_remarks);
    const d = await sites.detailContent(site, c.list[0].vod_id);
    ok(d.flags.length > 0, 'detail ' + d.vod_name);
    const s = await sites.searchContent(site, '浮生', false, 1);
    ok(s.list.length === 1, 'search ' + s.list.length);
    const p = await sites.playerContent(site, 'm3u8', 'http://127.0.0.1:18080/video/test.m3u8', []);
    ok(p.url.includes('do=py&siteKey=py'), 'play ' + p.url);
    const pr = await mgr.proxy(site, { do: 'py', url: 'http://127.0.0.1:18080/video/test.m3u8' });
    ok(pr.code === 200 && pr.body.toString().includes('/video/seg000.ts'), 'localProxy ' + pr.mime);
    // 脚本用到没装的模块：自动装到数据目录再重试（要能连上 PyPI，连不上就跳过）
    const need = Object.assign({}, site, { key: 'py_needs', api: 'http://127.0.0.1:18080/py/needs.py' });
    try {
      const h2 = await sites.homeContent(need);
      ok(h2.class[0].type_name === '1,234,567' && fs.existsSync(path.join(tmp, 'pylib', 'humanize')), '缺的模块自动补装到 pylib 后重试成功');
    } catch (e) {
      if (/No module named/.test(e.message)) console.log('  - 跳过：连不上 PyPI，没法验证自动补装'); else throw e;
    }
  } catch (e) { failed++; console.log('  ✗ ' + e.stack); }
  mgr.reset();
  console.log(failed ? '失败 ' + failed : '全部通过');
  process.exit(failed ? 1 : 0);
})();
