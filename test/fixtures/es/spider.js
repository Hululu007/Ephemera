import { compareTwoStrings } from 'assets://js/lib/similarity.js';
import 'assets://js/lib/crypto-js.js';
let host = '__BASE__';
let ext = null;
function init(e) { ext = e; local.set('es', 'inited', 'yes'); console.log('es init', typeof e); }
function home(filter) {
    return JSON.stringify({ class: [{ type_id: '1', type_name: '电影' }], filters: { '1': [{ key: 'k', name: '测试', value: [{ n: '全部', v: '' }, { n: 'A', v: 'a' }] }] } });
}
function homeVod() {
    const r = req(host + '/site/', { headers: { 'User-Agent': 'x' } });
    const items = pdfa(r.content, '.tab-list.active&&a.module-item');
    const list = items.map(it => ({ vod_id: pd(it, 'a&&href', host + '/site/'), vod_name: pdfh(it, '.module-poster-item-title&&Text'), vod_pic: pdfh(it, '.lazyload&&data-original'), vod_remarks: pdfh(it, '.module-item-note&&Text') }));
    return JSON.stringify({ list });
}
async function category(tid, pg, filter, extend) {
    await new Promise(r => setTimeout(r, 50));
    return JSON.stringify({ page: parseInt(pg), list: [{ vod_id: 'x1', vod_name: 'ext:' + JSON.stringify(extend) + ' init:' + JSON.stringify(ext) + ' local:' + local.get('es', 'inited') + ' md5:' + md5X('abc') + ' sim:' + compareTwoStrings('abc', 'abd').toFixed(2) + ' cjs:' + CryptoJS.MD5('abc').toString() }] });
}
function detail(id) { return JSON.stringify({ list: [{ vod_id: id, vod_name: 'ES详情', vod_play_from: 'es', vod_play_url: '播放$' + host + '/video/test.m3u8' + '#代理$proxy' }] }); }
function play(flag, id, flags) {
    if (id === 'proxy') return JSON.stringify({ parse: 0, url: getProxy(true) + '&url=' + encodeURIComponent(host + '/video/test.m3u8') });
    const enc = aesX('AES/CBC/PKCS7', true, id, false, '1234567890abcdef', 'abcdef1234567890', true);
    const dec = aesX('AES/CBC/PKCS7', false, enc, true, '1234567890abcdef', 'abcdef1234567890', false);
    return JSON.stringify({ parse: 0, url: dec, header: { 'X-Test': flags.join(',') } });
}
function search(wd, quick) { return JSON.stringify({ list: [{ vod_id: 'x2', vod_name: wd + '-ES搜索结果' }] }); }
function proxy(params) {
    const r = req(params.url, {});
    return [200, 'application/vnd.apple.mpegurl', r.content.replace(/seg/g, host + '/video/seg')];
}
export default { init, home, homeVod, category, detail, play, search, proxy };
