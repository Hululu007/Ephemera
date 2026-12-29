'use strict';
// 统一结果结构（与 TVBox Result/Vod 字段对应）
// cheerio 加载较慢，用到 XML 解析时再载入，不拖慢启动
let cheerioMod = null;
const cheerio = { load: (...a) => (cheerioMod || (cheerioMod = require('cheerio'))).load(...a) };
const { tryJson } = require('../util');

function s(v) {
  if (v === undefined || v === null) return '';
  return String(v).trim();
}

function stripHtml(t) {
  return s(t).replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n').replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n').trim();
}

function normVod(v) {
  if (!v || typeof v !== 'object') return null;
  return {
    vod_id: s(v.vod_id ?? v.id),
    vod_name: stripHtml(v.vod_name ?? v.name),
    vod_pic: s(v.vod_pic ?? v.pic),
    vod_remarks: s(v.vod_remarks ?? v.note ?? v.remarks),
    type_name: s(v.type_name ?? v.type),
    type_id: s(v.type_id ?? v.tid),
    vod_time: s(v.vod_time ?? v.last),
    vod_hits: s(v.vod_hits),
    vod_class: s(v.vod_class),
    vod_year: s(v.vod_year ?? v.year),
    vod_area: s(v.vod_area ?? v.area),
    vod_lang: s(v.vod_lang ?? v.lang),
    vod_director: stripHtml(v.vod_director ?? v.director),
    vod_actor: stripHtml(v.vod_actor ?? v.actor),
    vod_content: stripHtml(v.vod_content ?? v.des ?? v.content),
    vod_play_from: s(v.vod_play_from),
    vod_play_url: s(v.vod_play_url),
    vod_tag: s(v.vod_tag),
    style: v.style && typeof v.style === 'object' ? v.style : null,
  };
}

function normFilters(filters) {
  if (!filters || typeof filters !== 'object') return {};
  const out = {};
  for (const [tid, list] of Object.entries(filters)) {
    if (!Array.isArray(list)) continue;
    out[tid] = list.filter((f) => f && Array.isArray(f.value)).map((f) => ({
      key: s(f.key), name: s(f.name),
      init: f.init !== undefined ? s(f.init) : undefined,
      value: f.value.map((x) => ({ n: s(x.n ?? x.name), v: s(x.v ?? x.value) })),
    }));
  }
  return out;
}

function fromJson(input) {
  let o = typeof input === 'string' ? tryJson(input.trim(), null) : input;
  if (!o || typeof o !== 'object') o = {};
  if (Array.isArray(o)) o = { list: o };
  const classes = Array.isArray(o.class) ? o.class : [];
  const res = {
    class: classes.map((c) => ({ type_id: s(c.type_id ?? c.id), type_name: s(c.type_name ?? c.name), type_flag: s(c.type_flag), type_pid: s(c.type_pid) })).filter((c) => c.type_name || c.type_id),
    list: (Array.isArray(o.list) ? o.list : []).map(normVod).filter(Boolean),
    filters: normFilters(o.filters),
    page: parseInt(o.page, 10) || 0,
    pagecount: parseInt(o.pagecount, 10) || 0,
    limit: parseInt(o.limit, 10) || 0,
    total: parseInt(o.total, 10) || 0,
    msg: s(o.msg),
  };
  return res;
}

function fromXml(text) {
  const $ = cheerio.load(String(text || ''), { xml: { xmlMode: true, decodeEntities: true } });
  const res = { class: [], list: [], filters: {}, page: 0, pagecount: 0, limit: 0, total: 0, msg: '' };
  $('class ty').each((_, el) => {
    res.class.push({ type_id: s($(el).attr('id')), type_name: s($(el).text()) });
  });
  const list = $('list').first();
  res.page = parseInt(list.attr('page'), 10) || 0;
  res.pagecount = parseInt(list.attr('pagecount'), 10) || 0;
  res.limit = parseInt(list.attr('pagesize'), 10) || 0;
  res.total = parseInt(list.attr('recordcount'), 10) || 0;
  $('list video').each((_, el) => {
    const v = $(el);
    const t = (name) => s(v.children(name).first().text());
    const flags = [];
    const urls = [];
    v.find('dl dd').each((__, dd) => {
      flags.push(s($(dd).attr('flag')) || ('线路' + (flags.length + 1)));
      urls.push(s($(dd).text()));
    });
    res.list.push(normVod({
      vod_id: t('id'), vod_name: t('name'), type_name: t('type'), type_id: t('tid'), vod_time: t('last'), vod_pic: t('pic'), vod_remarks: t('note'),
      vod_year: t('year'), vod_area: t('area'), vod_director: t('director'), vod_actor: t('actor'), vod_content: t('des'),
      vod_lang: t('lang'), vod_play_from: flags.join('$$$'), vod_play_url: urls.join('$$$'),
    }));
  });
  return res;
}

function fromType(type, text) {
  return type === 0 ? fromXml(text) : fromJson(text);
}

/** 解析播放线路/剧集 */
function parseEpisodes(vod) {
  const from = s(vod.vod_play_from).split('$$$');
  const urls = s(vod.vod_play_url).split('$$$');
  const flags = [];
  for (let i = 0; i < from.length; i++) {
    const flag = from[i].trim() || ('线路' + (i + 1));
    const raw = urls[i];
    if (!raw) continue;
    const eps = raw.split('#').map((x) => x.trim()).filter(Boolean).map((item, j) => {
      const k = item.indexOf('$');
      if (k < 0) return { name: '第' + (j + 1) + '集', url: item };
      const name = item.slice(0, k).trim();
      return { name: name || ('第' + (j + 1) + '集'), url: item.slice(k + 1).trim() };
    }).filter((e) => e.url);
    if (eps.length) flags.push({ flag, episodes: eps });
  }
  return flags;
}

/** 规范化播放结果 */
function playResult(input) {
  let o = typeof input === 'string' ? tryJson(input.trim(), null) : input;
  if (!o || typeof o !== 'object') o = { url: typeof input === 'string' ? input : '' };
  let header = o.header ?? o.headers;
  if (typeof header === 'string') header = tryJson(header, {});
  let url = o.url;
  let qualities = null;
  if (Array.isArray(url)) {
    qualities = [];
    for (let i = 0; i + 1 < url.length; i += 2) qualities.push({ name: s(url[i]), url: s(url[i + 1]) });
    url = qualities.length ? qualities[0].url : '';
  }
  return {
    parse: parseInt(o.parse, 10) || 0,
    jx: parseInt(o.jx, 10) || 0,
    url: s(url),
    qualities,
    header: header && typeof header === 'object' ? header : {},
    playUrl: s(o.playUrl),
    flag: s(o.flag),
    click: s(o.click),
    format: s(o.format),
    subs: Array.isArray(o.subs) ? o.subs : [],
    danmaku: s(o.danmaku),
    msg: s(o.msg),
  };
}

module.exports = { fromJson, fromXml, fromType, normVod, parseEpisodes, playResult, stripHtml };
