import { load, _ } from 'assets://js/lib/cat.js';
let key = '';
let HOST = '__BASE__';
async function init(cfg) { key = cfg.skey + ':' + cfg.ext; }
async function home(filter) { return JSON.stringify({ class: [{ type_id: '2', type_name: '电视剧' }] }); }
async function homeVod() {
    const res = await req(HOST + '/site/', { method: 'get' });
    const $ = load(res.content);
    const list = [];
    $('.tab-list a.module-item').each((i, el) => {
        list.push({ vod_id: $(el).attr('href'), vod_name: $(el).find('.module-poster-item-title').text(), vod_pic: $(el).find('.lazyload').attr('data-original'), vod_remarks: key });
    });
    return JSON.stringify({ list });
}
async function category(tid, pg, filter, extend) { return JSON.stringify({ list: [{ vod_id: '/voddetail/101.html', vod_name: 'cat分类' + tid }], page: pg }); }
async function detail(id) { return JSON.stringify({ list: [{ vod_id: id, vod_name: 'Cat详情', vod_play_from: 'cat', vod_play_url: '第1集$' + HOST + '/video/test.mp4' }] }); }
async function play(flag, id, flags) { return JSON.stringify({ parse: 0, url: id }); }
async function search(wd, quick) {
    const r = await req(`${HOST}/cms/json?wd=${encodeURIComponent(wd)}`);
    const d = JSON.parse(r.content);
    return JSON.stringify({ list: d.list });
}
export function __jsEvalReturn() { return { init, home, homeVod, category, detail, play, search }; }
