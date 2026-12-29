'use strict';
// 海阔/drpy 规则 HTML 解析（pdfh/pdfa/pd/pdfl），移植自 FongMi TV 的 Parser.java（GPL-3.0），用 cheerio 代替 jsoup。
const cheerio = require('cheerio');

const URL_RE = /url\((.*?)\)/s;
const NO_ADD = /:eq|:lt|:gt|:first|:last|:not|:even|:odd|:has|:contains|:matches|:empty|^body$|^#/;
const JOIN_URL = /(url|src|href|-original|-src|-play|-url|style)$|^(data-|url-|src-)/im;
const SPEC_URL = /^(ftp|magnet|thunder|ws):/im;
const BLOCK = new Set(['p', 'div', 'br', 'li', 'tr', 'td', 'th', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'table', 'section', 'article', 'header', 'footer', 'dd', 'dt', 'dl', 'form', 'blockquote', 'pre', 'hr']);

function ownText(el) {
  let t = '';
  for (const c of el.children || []) if (c.type === 'text') t += c.data;
  return t;
}

const PSEUDOS = {
  matches: (el, v) => { try { return new RegExp(v).test(textOf(el)); } catch { return false; } },
  matchesOwn: (el, v) => { try { return new RegExp(v).test(ownText(el)); } catch { return false; } },
  containsOwn: (el, v) => ownText(el).toLowerCase().includes(String(v).toLowerCase()),
};

const LOAD_OPTS = { pseudos: PSEUDOS };

function load(html) {
  return cheerio.load(String(html ?? ''), LOAD_OPTS);
}

function textOf(node) {
  // 模拟 jsoup Element.text()：块级元素和 <br> 产生空格，空白折叠
  const parts = [];
  const walk = (n) => {
    if (n.type === 'text') { parts.push(n.data); return; }
    if (n.type === 'comment' || n.name === 'script' || n.name === 'style') return;
    const block = n.name && BLOCK.has(n.name);
    if (block) parts.push(' ');
    for (const c of n.children || []) walk(c);
    if (block) parts.push(' ');
  };
  walk(node);
  return parts.join('').replace(/[\s ]+/g, ' ').trim();
}

function joinUrl(parent, child) {
  if (!parent) return child;
  try {
    let q = new URL(child, parent).href;
    const i = q.indexOf('#');
    if (i >= 0) q = q.slice(0, i);
    return q;
  } catch {
    return child;
  }
}

class Info {
  constructor(rule) {
    this.rule = rule;
    this.index = 0;
    this.excludes = null;
  }

  setInfo(pos) {
    if (this.rule.includes('--')) {
      const rules = this.rule.split('--');
      this.excludes = rules.slice(1);
      this.rule = rules[0];
    } else if (pos.includes('--')) {
      const rules = pos.split('--');
      this.excludes = rules.slice(1);
      pos = rules[0];
    }
    const n = parseInt(pos.replace('eq(', '').replace(')', ''), 10);
    this.index = Number.isNaN(n) ? 0 : n;
  }
}

function getParseInfo(rule) {
  const info = new Info(rule);
  if (rule.includes(':eq')) {
    const parts = rule.split(':');
    info.rule = parts[0];
    info.setInfo(parts[1] || '');
  } else if (rule.includes('--')) {
    const rules = rule.split('--');
    info.excludes = rules.slice(1);
    info.rule = rules[0];
  }
  return info;
}

function parseHikerToJq(parse, first) {
  if (!parse.includes('&&')) {
    const split = parse.split(' ');
    if (!NO_ADD.test(split[split.length - 1]) && first) parse = parse + ':eq(0)';
    return parse;
  }
  const parses = parse.split('&&');
  const items = [];
  for (let i = 0; i < parses.length; i++) {
    const split = parses[i].split(' ');
    if (NO_ADD.test(split[split.length - 1])) items.push(parses[i]);
    else if (!first && i >= parses.length - 1) items.push(parses[i]);
    else items.push(parses[i] + ':eq(0)');
  }
  return items.join(' ');
}

class Parser {
  constructor() {
    this.pdfhHtml = null;
    this.pdfhDoc = null;
    this.pdfaHtml = null;
    this.pdfaDoc = null;
  }

  getPdfh(html) {
    if (this.pdfhHtml !== html || !this.pdfhDoc) { this.pdfhHtml = html; this.pdfhDoc = load(html); }
    return this.pdfhDoc;
  }

  getPdfa(html) {
    if (this.pdfaHtml !== html || !this.pdfaDoc) { this.pdfaHtml = html; this.pdfaDoc = load(html); }
    return this.pdfaDoc;
  }

  select($, rule, elements) {
    if (!rule) return elements || $.root();
    try {
      if (!elements) return $(rule);
      // jsoup 的 select 会包含自身
      return elements.find(rule).add(elements.filter(rule));
    } catch (e) {
      return $([]);
    }
  }

  parseOneRule($, parse, elements) {
    const info = getParseInfo(parse);
    let els = this.select($, info.rule, elements && elements.length ? elements : null);
    if (parse.includes(':eq')) {
      const idx = info.index < 0 ? els.length + info.index : info.index;
      els = els.eq(idx);
    }
    if (info.excludes && els.length) {
      els = els.clone();
      for (const ex of info.excludes) {
        if (!ex) continue;
        try { els.find(ex).remove(); } catch { /* ignore */ }
      }
    }
    return els;
  }

  elementsText($, els) {
    const out = [];
    els.each((_, el) => { const t = textOf(el); if (t) out.push(t); });
    return out.join(' ');
  }

  elementsHtml($, els) {
    const out = [];
    els.each((_, el) => out.push($(el).html() || ''));
    return out.join('\n');
  }

  elementsOuter($, els) {
    const out = [];
    els.each((_, el) => out.push($.html(el)));
    return out.join('\n');
  }

  elementsAttr($, els, key) {
    let abs = false;
    if (key.startsWith('abs:')) { abs = true; key = key.slice(4); }
    for (let i = 0; i < els.length; i++) {
      const el = els[i];
      if (el.attribs && Object.prototype.hasOwnProperty.call(el.attribs, key)) return abs ? '' : el.attribs[key];
    }
    return '';
  }

  parseDomForUrl(html, rule, addUrl) {
    html = typeof html === 'string' ? html : String(html ?? '');
    rule = String(rule ?? '');
    addUrl = addUrl ? String(addUrl) : '';
    const $ = this.getPdfh(html);
    if (rule === 'body&&Text' || rule === 'Text') return textOf($.root()[0]);
    if (rule === 'body&&Html' || rule === 'Html') return $.html();
    let option = '';
    if (rule.includes('&&')) {
      const rs = rule.split('&&');
      option = rs[rs.length - 1];
      rule = rs.slice(0, -1).join('&&');
    }
    rule = parseHikerToJq(rule, true);
    const parses = rule.split(' ');
    let els = null;
    for (const p of parses) {
      els = this.parseOneRule($, p, els);
      if (!els.length) return '';
    }
    if (!option) return this.elementsOuter($, els);
    if (option === 'Text') return this.elementsText($, els);
    if (option === 'Html') return this.elementsHtml($, els);
    let result = '';
    for (const s of option.split('|')) {
      if (!s) continue;
      result = this.elementsAttr($, els, s);
      if (s.toLowerCase().includes('style') && result.includes('url(')) {
        const m = URL_RE.exec(result);
        if (m) result = m[1];
        result = result.replace(/^['|"](.*)['|"]$/, '$1');
      }
      if (result && addUrl) {
        if (JOIN_URL.test(s) && !SPEC_URL.test(result)) {
          if (result.includes('http')) result = result.slice(result.indexOf('http'));
          else result = joinUrl(addUrl, result);
        }
      }
      if (result) return result;
    }
    return result;
  }

  parseDomForArray(html, rule) {
    html = typeof html === 'string' ? html : String(html ?? '');
    const $ = this.getPdfa(html);
    rule = parseHikerToJq(String(rule ?? ''), false);
    let els = null;
    for (const p of rule.split(' ')) {
      els = this.parseOneRule($, p, els);
      if (!els.length) return [];
    }
    const items = [];
    els.each((_, el) => items.push($.html(el)));
    return items;
  }

  parseDomForList(html, rule, texts, urls, urlKey) {
    html = typeof html === 'string' ? html : String(html ?? '');
    const $ = this.getPdfa(html);
    let els = null;
    for (const p of parseHikerToJq(String(rule ?? ''), false).split(' ')) {
      els = this.parseOneRule($, p, els);
      if (!els.length) return [];
    }
    const items = [];
    const sub = new Parser();
    els.each((_, el) => {
      const h = $.html(el);
      items.push(sub.parseDomForUrl(h, texts, '').trim() + '$' + sub.parseDomForUrl(h, urls, urlKey));
    });
    return items;
  }
}

module.exports = { Parser, joinUrl, textOf };
