'use strict';
/*
 * 本文件移植自 zyfun (https://github.com/Hiram-Wong/zyfun) v3.4.7，原作者 Hiram-Wong，AGPL-3.0 许可。
 * 改动：从打包产物中还原为独立模块，网络请求、日志与工具函数改接到本项目的实现（见 ./shim.js）。
 */
const { Z, request, logger: mkLogger } = require('./shim');
const logger = mkLogger('xbpq');
function stringex() {
	Object.defineProperties(String.prototype, {
		retag: {
			value() {
				return this.replace(/<[^>]*>/g, "").replace(/[“”']/g, "");
			},
			writable: true,
			enumerable: false
		},
		Split: {
			value(s$1, e$1) {
				if (e$1) return this.split(s$1).filter((item) => item !== "");
				else return this.split(s$1);
			},
			writable: true,
			enumerable: false
		}
	});
}
function removeChars(originalText, charsToRemove) {
	return originalText.split("").reduce((acc, char$1) => {
		return charsToRemove.includes(char$1) ? acc : acc + char$1;
	}, "");
}
function removeTagsExceptList(htmlString, tagList = []) {
	if (htmlString === "") return htmlString;
	if (tagList === void 0) tagList = [];
	const tagPattern = tagList.map((tag) => `</?${tag}(\\s+[^>]*)?>`).join("|");
	const regex$3 = tagList.length > 0 ? new RegExp(`<(?!${tagPattern})[^>]+>|<!--.*?-->`, "gs") : /<[^>]+>|<!--.*?-->/gs;
	return htmlString.replace(regex$3, (match$1) => {
		if (match$1.startsWith("<!--")) return "";
		if (tagList === void 0 || tagList.length === 0) return "";
		if (tagList.some((tag) => match$1.includes(`<${tag}`) || match$1.includes(`</${tag}>`))) return match$1;
		return "";
	});
}
function replaceTagsWithMapping(htmlString, replacementMap) {
	return Object.entries(replacementMap).map(([newTag, oldTags]) => {
		const openTagRegex = new RegExp(`<(${oldTags.join("|")})(\\s+[^>]*)?>`, "g");
		const closeTagRegex = new RegExp(`</(${oldTags.join("|")})>`, "g");
		return (str$1) => {
			return str$1.replace(openTagRegex, `<${newTag}$2>`).replace(closeTagRegex, `</${newTag}>`);
		};
	}).reduce((acc, replace) => {
		return replace(acc);
	}, htmlString);
}
function removeDuplicatesByValue(arr, valueToCheck) {
	const seenValues = /* @__PURE__ */ new Set();
	const uniqueArr = [];
	for (const obj of arr) if (obj[valueToCheck] && !seenValues.has(obj[valueToCheck])) {
		seenValues.add(obj[valueToCheck]);
		uniqueArr.push(obj);
	}
	return uniqueArr;
}
var templates$1 = { 搜索模板: [{
	搜索数组: "module-search-item\">&&<div+1",
	搜索标题: "<a class=\"video-serial\"*alt=\"&&\">",
	搜索副标题: "<a class=\"video-serial\"*>&&</a",
	搜索链接: "<a class=\"video-serial\"*href=\"&&\""
}] };
var autoRule = {
	数组: [
		"hl-list-item&&</li>",
		"myui-vodlist__box&&</div",
		"class=\"stui-vodlist__box\"&&</a",
		"<a&&</a>[包含:module-item-cover#vodlist_thumb]",
		"oneVideo\">&&<div class=\"col",
		"\"video-img-box&&</p",
		"<article&&</article>",
		"<li class=\"clearfix\">&&</li>",
		"module-item\"&&</div+1[不包含:module-item-ru]",
		"module-search-item\">&&<div+1",
		"<a&&</a>"
	],
	图片: [
		"data-src=\"&&\"",
		"original=\"&&\"",
		"<img*src=\"&&\""
	],
	标题: [
		"alt=\"&&\"",
		"title=\"&&\"",
		"name\">&&<"
	],
	链接: ["href=\"&&\"", "href='&&'"],
	副标题: [
		"module-item-text\">&&<",
		"\"v_note\">&&</div",
		"class=\"pic-text*text-right\">&&<",
		"\"v-ins\"><p>&&</p>",
		"module-item-note\">&&<",
		"class=\"*remarks\"&&<",
		"v-item-bottom\">&&</span>",
		"class=\"pic_text*\">&&<",
		"<span class=\"qb\">&&</span>",
		"<span*>&&</span>",
		"<span>&&</span>"
	],
	线路数组: [
		"module-tab-item &&</small>",
		"module-tab-item&&</div>",
		"module-tab-item &&</a>",
		"tabindex=*\"tab\">&&<",
		"\"tab\"*>&&<[不包含:同]",
		"\"hl-text-site\">&&<[不包含:评分#微信#扫一扫]",
		"playfrom*>&&</div>",
		"channelname*>&&</a>",
		"tabs-play*>&&</span>",
		"=\"pull-left\"*>&&<",
		"pay-url*>&&</a>",
		"myui-panel__head&&</h3>[包含:fa-sort][替换:排序>>]",
		"<a&&</a>[包含:class=\"wo\"]",
		"href=\"javascript:void(0);&&</a>[包含:alt]",
		"\"radius1*>&&</a>",
		"href=\"javascript:void(0);\"&&</a>",
		"\"stui-pannel__head*span>&&</div>[包含:线路]",
		"id=\"playlist\">&&</div>",
		"<h3*>&&</h3>[不包含:正片#猜#热#熱#更#介#榜#情#链#表#荐#排#评#留言#讨论#记#同#最新#演#正在#href=#收藏#明星#分享#相关#]",
		"<h4*>&&</h4>[不包含:正片#猜#热#熱#更#介#榜#情#链#表#荐#排#评#留言#讨论#记#同#最新#演#正在#href=#收藏#明星#分享#相关#]",
		"<h2*>&&</h2>[不包含:正片#猜#热#熱#更#介#榜#情#链#表#排#评#留言#讨论#记#同#最新#演#正在#href=#收藏#明星#分享#相关]"
	],
	线路标题: [
		"换线路&&</ul>",
		"选择播放源&&</ul>",
		"节点列表&&</ul>",
		"<ul*tab-title\"&&</ul>",
		"<ul class=\"nav nav-btn&&</ul>[不包含:首页#电影]",
		"\"playname\"&&</ul>",
		"from*list\"&&</ul>",
		"<dt&&</dt>",
		"play_source_tab&&</div>",
		"data-dropdown-value=\"&&\">",
		"alt=\"&&\""
	],
	播放数组: [
		"hl-sort-list&&</ul>",
		"sort-list clearfix&&</ul>",
		"id=\"hl-plays-list&&</ul>",
		"id=\"con_playlist&&</ul>",
		"<ul class=\"stui-play*list&&</ul>",
		"<ul class=\"myui-play*list&&</ul>",
		"<ul class=\"stui-content*playlist&&</ul>",
		"<ul class=\"content*playlist clearfix\"&&</ul>",
		"<div class=\"stui-content*playlist&&</div>",
		"<ul class=\"myui-content*list&&</ul>",
		"<ul id=\"playsx\"&&</ul>",
		"<div class=\"module-play-list&&</div>",
		"<ul class=\"play_list\"&&</ul>",
		"<ul class=\"large_list&&</ul>",
		"\"tab_con\"&&</ul>",
		"<ul class=\"playlist&&</ul>",
		"class=\"scroll-content&&</div></div>",
		"<ul class=\"anthology-list-play&&</ul"
	],
	播放列表: "<a&&</a>[不包含:src=#original=#background#tab-item#节点#线路#福利#推荐#追剧#游客#留言#求片#影视#下载]",
	播放标题: [
		"span>&&<",
		"title=\"&&\"",
		">&&</a>[包含:集#清#版#HD#BD#0P#原画#蓝光#字#正片#0p#TC#TS#DVD#CD#期#季#语#话#1#2#3#4#5#6#7#8#9#]"
	],
	播放链接: "href=\"&&\"[不包含:href=\"/\"#search#show#view#detail#juqing#type#script#Script#read#list#/hot/#index.html#/news/#email#/appxz/#/tags/#.xml#.js#url=http#.app]",
	简介: ["name=\"description\"*content=\"&&\"", "剧情&&</p>[不包含:首页]"],
	影片状态: "状态：&&</div>",
	影片类型: "类型：&&</div>",
	影片地区: "地区：&&</div>",
	主演: ["主演：&&</div>", "演员:&&</div>"],
	导演: ["导演：&&</div>", "导演:&&</div>"],
	剧情: "电影--喜剧&爱情&动作&科幻&剧情&战争&警匪&犯罪&动画&奇幻&武侠&冒险&枪战&恐怖&悬疑&青春&古装&历史&运动&儿童||连续剧--古装&神话&战争&偶像&爱情&喜剧&家庭&犯罪&悬疑&恐怖&武侠&动作&奇幻&剧情&历史||综艺--脱口秀&真人秀&情感&旅游&音乐&舞蹈&美食&纪实&生活||动漫--科幻&热血&搞笑&冒险&校园&动作&运动||纪录片--纪录&历史&传记&音乐&歌舞&短片&科幻",
	地区: "电影--大陆&香港&台湾&美国&法国&英国&日本&韩国&德国&泰国&印度&俄罗斯&意大利&西班牙&加拿大||连续剧--大陆&香港&台湾&美国&法国&英国&日本&韩国&德国&泰国&印度&俄罗斯&意大利&西班牙&加拿大||综艺--大陆&香港&台湾&日本&韩国&美国&英国||动漫--大陆&日本&韩国&美国&英国&法国||纪录片--大陆&香港&台湾&美国&法国&英国&日本&韩国&德国&泰国&印度&俄罗斯&意大利&西班牙&加拿大",
	排序: "时间$time#人气$hits#评分$score",
	年份: ""
};
var extRule = { 搜索: ["<form name=\"search\"*action=\"&&\"", "<form id=\"search\"*action=\"&&\""] };
var searchmap = new Map([
	["/ss/-------------/", "/ss/{wd}----------{pg}---/"],
	["/vsearch/-------------.html", "/vsearch/{wd}----------{pg}---.html"],
	["/vodsearch/-------------.html", "/vodsearch/{wd}----------{pg}---.html"],
	["/index.php/vod/search.html", "/index.php/vod/search/page/{pg}/wd/{wd}.html"]
]);

stringex();
function stringtoJson(obj) {
	const text$3 = obj.ext;
	const regex$3 = /([^:,]+):([^,]+)/g;
	const result = {};
	let match$1;
	while (true) {
		match$1 = regex$3.exec(text$3);
		if (match$1 === null) break;
		result[match$1[1]] = match$1[2];
	}
	delete obj.text;
	return Object.assign(obj, result);
}
function htmlEntitiesToText(htmlString) {
	const entities = {
		"&lt;": "<",
		"&gt;": ">",
		"&amp;": "&",
		"&quot;": "\"",
		"&apos;": "'"
	};
	return htmlString.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (match$1) => {
		if (entities[match$1]) return entities[match$1];
		else {
			const code = match$1.startsWith("&#x") ? match$1.substring(3, match$1.length - 1) : match$1.substring(2, match$1.length - 1);
			if (match$1.startsWith("&#x")) return String.fromCharCode(Number.parseInt(code, 16));
			else if (match$1.startsWith("&#")) return String.fromCharCode(Number.parseInt(code, 10));
			return match$1;
		}
	});
}
function parseStringToObject(inputString) {
	const obj = {};
	inputString.split("#").forEach((pair) => {
		const [key, value] = pair.split("$");
		if (key && value) obj[key] = value.trim();
	});
	return obj;
}
function objToQueryString(obj, shouldEncode) {
	const encode$4 = typeof shouldEncode === "boolean" ? shouldEncode : false;
	return Object.keys(obj).map(function(key) {
		if (encode$4) return `${encodeURIComponent(key)}=${encodeURIComponent(obj[key])}`;
		else return `${key}=${obj[key]}`;
	}).join("&");
}
function findMostCommonStructure(urls) {
	const pathCount = {};
	urls.forEach((url$1) => {
		const path$62 = url$1.split("//")[1].split("/")[1];
		if (!pathCount[path$62]) pathCount[path$62] = 0;
		pathCount[path$62] += 1;
	});
	let maxCount = 0;
	let mostCommonPath = "";
	for (const path$62 in pathCount) if (pathCount[path$62] > maxCount) {
		maxCount = pathCount[path$62];
		mostCommonPath = path$62;
	}
	return mostCommonPath;
}
function findIndicesOfElementsWithNumbers(arr) {
	const regex$3 = /\d/;
	return arr.map((element$1, index$1) => {
		if (typeof element$1 === "string" && !regex$3.test(element$1)) return index$1;
		return null;
	}).filter((index$1) => index$1 !== null);
}
function findMostCommonBaseStructure(urls) {
	const pathCount = {};
	urls.forEach((url$1) => {
		let baseStructure = url$1.split("?")[0].split("/").slice(3, -1).join("/");
		if (baseStructure.includes("-")) {
			const temp = baseStructure.split("-");
			baseStructure = temp[findIndicesOfElementsWithNumbers(temp)[0]];
		}
		if (!pathCount[baseStructure]) pathCount[baseStructure] = 0;
		pathCount[baseStructure] += 1;
	});
	let maxCount = 0;
	let mostCommonBaseStructure = "";
	for (const base in pathCount) if (pathCount[base] > maxCount) {
		maxCount = pathCount[base];
		mostCommonBaseStructure = base;
	}
	return mostCommonBaseStructure;
}
function convertMultipleUnicodeEscapedWords(str$1) {
	return str$1.replace(/\\u[a-fA-F0-9]{4}(?:\\u[a-fA-F0-9]{4})*/g, (match$1) => {
		return match$1.replace(/\\u([a-fA-F0-9]{4})/g, (_seq, p1) => {
			return String.fromCharCode(Number.parseInt(p1, 16));
		});
	});
}
function collapseSpacesAndTrim(str$1) {
	str$1 = str$1.replace(/\r\n|\r|\n/g, "");
	str$1 = str$1.replace(/\s+/g, " ");
	str$1 = str$1.trim();
	str$1 = str$1.replace(/&nbsp;/g, " ");
	str$1 = convertMultipleUnicodeEscapedWords(str$1);
	str$1 = str$1.replace(/\s+/g, " ");
	return str$1;
}
function optimizeHtmlContent(htmlString) {
	htmlString = htmlString.replace(/(<br>\s*){2,}/g, "<br>");
	htmlString = htmlString.replace(/^\s+|\s+$/g, "");
	htmlString = htmlString.replace(/\s{2,}/g, " ");
	return htmlString;
}
function removeSingleAngleBrackets(inputString) {
	return inputString.replace(/<([^>]+)>|<([^>])|([^<])>/g, function(match$1, p1, _p2, p3) {
		if (p1) return match$1;
		if (/[。，]/.test(p3)) return p3;
		return "";
	});
}
function extractUrlParts(url$1) {
	const match$1 = url$1.match(/^(?:([a-z]+):\/\/)?(?:(\w+:\w+)@)?([\w.-]+)(?::(\d+))?(\/[^?#]*)?/i);
	if (match$1) return {
		protocol: match$1[1] || "http",
		auth: match$1[2],
		host: match$1[3],
		port: match$1[4],
		path: match$1[5] || "/"
	};
	return null;
}
function findLongindex(arrays) {
	let maxLength = 0;
	let index$1 = 0;
	arrays.forEach((subArray, i$6) => {
		if (subArray.length > maxLength) {
			maxLength = subArray.length;
			index$1 = i$6;
		}
	});
	return index$1;
}
function isNestedArray(arr) {
	return arr.some((item) => Array.isArray(item));
}
function mergeStringsToJSON(str1, str2, type$2) {
	const sstr2 = str2;
	const arr1 = str1.split("&");
	if (arr1[0] !== "全部" && str2 === "*" && type$2 !== "by") arr1.unshift("全部$");
	if (str2 === "*") str2 = void 0;
	const arr2 = str2 ? str2.split("&") : arr1.map((item) => item.includes("$") ? item.split("$")[1] : item);
	if (str2 && arr1.length !== arr2.length) return;
	if (arr1[0] !== "全部" && arr2[0] !== "" && sstr2 !== "*" && type$2 !== "by") {
		arr1.unshift("全部");
		arr2.unshift("");
	}
	const result = [];
	for (let i$6 = 0; i$6 < arr1.length; i$6++) {
		const item1 = arr1[i$6].split("$")[0];
		const item2 = arr2[i$6] || "";
		result.push({
			n: item1,
			v: item2
		});
	}
	return result;
}
function getFilter(i$6, rule, name$10) {
	const aliasMap = new Map([
		["电影", new Set(["电影", "電影"])],
		["连续剧", new Set([
			"连续剧",
			"連續劇",
			/[剧劇]集/,
			/[电電][视視][剧劇]/
		])],
		["综艺", new Set([
			"综艺",
			"綜藝",
			/综艺/
		])],
		["动漫", new Set(["动漫", "動漫"])],
		["纪录片", new Set(["纪录片"])]
	]);
	function getOriginalByAlias(key) {
		for (const [k, v$2] of aliasMap) for (const it of v$2) if (it instanceof RegExp) {
			if (it.test(key)) return k;
		} else if (it === key) return k;
		return key;
	}
	name$10 = getOriginalByAlias(name$10);
	const items = /* @__PURE__ */ new Map();
	const tempArray = [];
	new Map([
		["类型", "cateId"],
		["剧情", "class"],
		["地区", "area"],
		["年份", "year"],
		["语言", "lang"],
		["字母", "letter"],
		["排序", "by"]
	]).forEach((v$2, k, _m) => {
		let item = rule.getRuleValue([k]);
		const value = rule.getRuleValue([`${k}值`]);
		if (item && item !== "*") {
			if (item.includes("||")) {
				item = item.split("||");
				item.map((n, ni) => {
					if (n.includes("--")) {
						const parts = n.split("--");
						items.set(parts[0], {
							v: parts[1],
							index: ni
						});
					}
				});
				if (items.size > 0) {
					item = items.get(name$10);
					if (typeof item == "object") item = item.v;
				} else item = item[i$6];
			}
			if (item === "空") return;
			if (item && item.includes("#")) {
				item = item.split("#").map((it) => {
					if (it.includes("$")) {
						const parts = it.split("$");
						return {
							n: parts[0],
							v: parts[1]
						};
					} else return {
						n: it,
						v: it
					};
				});
				if (item[0].n !== "全部" && v$2 !== "by") item.unshift({
					n: "全部",
					v: ""
				});
			}
			if (item && /^\d+-\d+$/.test(item)) {
				const [s$1, e$1] = item.split("-").map(Number);
				item = Array.from({ length: e$1 - s$1 + 1 }, (_$3, i$7) => e$1 - i$7).join("&");
			}
			if (item && item.includes("&")) item = mergeStringsToJSON(item, value, v$2);
			if (!item) return;
			tempArray.push({
				key: v$2,
				name: k,
				value: item
			});
		}
	});
	return tempArray;
}
var T3XbpqAdapter = class {
	rule = {};
	source = {};
	XBPQRule = {};
	target = "";
	categories = [];
	constructor(source) {
		this.source = source;
		this.categories = source.categories;
		this.XBPQRule = source.ext;
		if (typeof this.XBPQRule?.ext !== "object") this.XBPQRule = stringtoJson(this.XBPQRule);
		this.rule = {
			name: source.name,
			host: source.api,
			play_parse: true,
			一级: "true",
			推荐: "true",
			类型: "影视",
			switchs: "",
			snifferw: "",
			exsnifferw: ""
		};
	}
	async init() {
		let res = this.source.ext;
		if (this.source.ext.startsWith("http")) {
			const { data } = await request({
				url: this.source.ext,
				method: "GET",
				responseType: "text",
				headers: { "User-Agent": "okhttp/4.12.0" }
			});
			res = data;
		}
		try {
			res = Z.dist_default.parse(res);
			this.XBPQRule = Object.assign(this.XBPQRule, res);
		} catch {}
		this.rule.headers = {};
		const 主页url = this.getRuleValue(["主页url"], "");
		const 分类url = Z.getHome(this.getRuleValue(["分类url"]));
		let url$1 = 主页url;
		if (主页url === "") url$1 = 分类url;
		this.rule.host = Z.getHome(url$1);
		this.rule.URL = extractUrlParts(this.rule.host);
		let turl = this.getRuleValue(["分类url"]);
		turl = this.splitTextWithSingleBracket(turl).filter((e$1) => e$1)[0];
		if (turl.includes(";;")) {
			const temp = turl.split(";;");
			turl = temp[0];
			this.rule.switchs = temp[1];
			this.setSwitchs(this.rule.switchs);
		}
		if (this.getRuleValue(["hikerListCol"])) this.rule.hikerListCol = this.getRuleValue(["hikerListCol"]);
		if (this.getRuleValue(["hikerClassListCol"])) this.rule.hikerClassListCol = this.getRuleValue(["hikerClassListCol"]);
		let 首页 = this.getRuleValue(["首页"]);
		let 分类 = this.getRuleValue(["分类"]);
		if (分类.startsWith("http")) {
			logger.info(`获取远程分类url: ${分类}`);
			const tmp = await this.req(分类);
			try {
				const json$3 = Z.dist_default.parse(tmp);
				if (Object.hasOwn(json$3, "class")) {
					分类 = json$3.class.map((x$1) => {
						return `${x$1.type_name}$${x$1.type_id}`;
					}).join("#");
					this.XBPQRule["分类"] = 分类;
					logger.info(分类);
				}
			} catch {}
		}
		const nowYear = (/* @__PURE__ */ new Date()).getFullYear();
		const years$1 = [];
		for (let i$6 = 0; i$6 < 15; i$6++) years$1[i$6] = `${nowYear - i$6}$${nowYear - i$6}`;
		autoRule["年份"] = years$1.join("#");
		const 主分类 = [];
		if (分类.includes("$")) for (const c$1 of 分类.split("#")) {
			const d = c$1.split("$");
			主分类.push({
				type_name: d[0],
				type_id: d[1]
			});
		}
		else if (分类.includes("&") && this.getRuleValue(["分类值"])) {
			const typenames = 分类.split("&");
			const typeids = this.getRuleValue(["分类值"]).split("&");
			for (const i$6 in typeids) 主分类.push({
				type_name: typenames[i$6],
				type_id: typeids[i$6]
			});
		}
		const 分类数组 = this.getRuleValue(["分类数组"]);
		if (主分类.length === 0 && 分类数组) {
			const autoContent = this.AutoContent();
			logger.info("获取分类中...");
			const mainurl = autoContent.isEmpty(["主页url"]) ? this.getRuleValue(["主页url"]) : this.rule.host;
			logger.info("主页url:", mainurl);
			let html = await this.req(mainurl);
			html = autoContent.splitStr(html, ["分类二次截取"], { twice: true });
			const class数组 = Z.getSplitArray(html, 分类数组);
			const list = [];
			if (class数组.length) {
				class数组.forEach((item) => {
					const 分类标题 = Z.getHasRuleSplitStr(item, this.getRuleValue(["分类标题"], ">&&</a"));
					const 分类id = Z.getHasRuleSplitStr(item, this.getRuleValue(["分类ID"]));
					if (分类id) list.push(`${分类标题}$${分类id}`);
				});
				this.XBPQRule["分类"] = list.join("#");
				logger.info(this.XBPQRule["分类"]);
			}
		}
		const clurl = this.getRuleValue(["分类url"]);
		if (clurl.includes("{class}") && !this.getRuleValue(["剧情"])) this.XBPQRule["剧情"] = autoRule["剧情"];
		if (clurl.includes("{year}") && !this.getRuleValue(["年份"])) this.XBPQRule["年份"] = autoRule["年份"];
		if (clurl.includes("{area}") && !this.getRuleValue(["地区"])) this.XBPQRule["地区"] = autoRule["地区"];
		if (clurl.includes("{by}") && !this.getRuleValue(["排序"])) this.XBPQRule["排序"] = autoRule["排序"];
		if (首页) {
			if (首页.includes("$")) 首页 = 首页.split("$")[0];
			let tid;
			const cid = 主分类.findIndex((x$1) => 首页 === x$1.type_name);
			if (cid !== -1) {
				tid = 主分类[cid].type_id;
				this.rule["主页surl"] = turl.replace("{cateId}", tid).replace("{catePg}", "1");
			}
		}
		let filters = {};
		if (this.getRuleValue(["筛选"]) === "1" || this.getRuleValue(["筛选"]) === "") {
			主分类.forEach((it, i$6) => {
				const tid = it.type_id;
				filters[tid] = getFilter(i$6, this, it.type_name);
			});
			filters = Object.fromEntries(Object.entries(filters).filter(([_key, value]) => value.length > 0));
			this.XBPQRule["筛选"] = filters;
		}
		let ua = this.getRuleValue([
			"请求头",
			"ua",
			"UserAgent"
		], "电脑");
		if (ua === "手机") ua = "Mozilla/5.0 (Linux; Android 11; Ghxi Build/RKQ1.200826.002; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/76.0.3809.89 Mobile Safari/537.36";
		else if (ua === "电脑") ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/94.0.4606.54 Safari/537.36";
		else if (ua.includes("$")) {
			ua = ua.split("$")[1];
			if (ua === "PC_UA") ua = Z.PC_UA;
			if (ua === "MOBILE_UA") ua = Z.MOBILE_UA;
		}
		const playheads = this.getRuleValue(["播放请求头"]);
		if (playheads) this.rule.playheads = parseStringToObject(playheads);
		const lazy$1 = this.getRuleValue(["lazy"]);
		if (lazy$1) this.rule.lazy = lazy$1;
		const click = this.getRuleValue(["click"]);
		if (click) this.rule.js = click;
		const snifferw = this.getRuleValue(["嗅探词"]);
		if (snifferw) this.rule.snifferw = snifferw.replace(/#/g, "|");
		const exsnifferw = this.getRuleValue(["过滤词"]);
		if (exsnifferw) this.rule.exsnifferw = exsnifferw.replace(/#/g, "|");
		this.rule.headers["User-Agent"] = ua;
		if (this.getRuleValue(["Cookie"])) this.rule.headers.Cookie = this.getRuleValue(["Cookie"]);
		if (this.getRuleValue(["Referer"])) this.rule.headers.Referer = this.getRuleValue(["Referer"]);
		if (this.getRuleValue(["头部集合", "User"])) {
			const heads = this.getRuleValue(["头部集合", "User"]).split("#");
			for (const head of heads) {
				const [k, v$2] = head.split("$");
				this.rule.headers[k] = v$2;
			}
		}
		if (this.getRuleValue(["解析"])) {
			const jx = parseStringToObject(this.getRuleValue(["解析"]));
			this.rule["解析"] = jx;
		}
		if (this.getRuleValue(["直接播放"]) === "1") {
			this.rule["二级"] = "*";
			if (!this.rule.playheads) this.rule.playheads = this.rule.headers;
			if (!this.rule.playheads.Referer) this.rule.playheads.Referer = this.rule.host;
		}
	}
	async home() {
		const classData = this.getRuleValue(["分类"]);
		const rawClassList = [];
		if (classData.includes("$")) for (let c$1 of classData.split("#")) {
			c$1 = c$1.split("$");
			rawClassList.push({
				type_id: c$1[1],
				type_name: c$1[0]
			});
		}
		else if (classData.includes("&") && this.getRuleValue(["分类值"])) {
			const typenames = classData.split("&");
			const typeids = this.getRuleValue(["分类值"]).split("&");
			for (const i$6 in typeids) rawClassList.push({
				type_id: typeids[i$6],
				type_name: typenames[i$6]
			});
		}
		const classes = rawClassList.map((item) => ({
			type_id: String(item.type_id ?? "").trim(),
			type_name: item.type_name?.toString().trim() ?? ""
		})).filter((item, index$1, self$1) => item.type_id && item.type_name && !this.categories?.includes(item.type_name) && self$1.findIndex((other) => other.type_id === item.type_id) === index$1);
		const classIds = classes.map((item) => item.type_id);
		const rawFilters = this.getRuleValue(["筛选"], {});
		const rawFiltersObj = rawFilters && Object.keys(rawFilters).length ? rawFilters : {};
		const filters = Object.keys(rawFiltersObj).reduce((acc, key) => {
			if (String(key) && classIds.includes(String(key))) acc[String(key)] = rawFiltersObj[key];
			return acc;
		}, {});
		this.rule.class = {
			class: classes,
			filters
		};
		logger.info(this.rule);
		return {
			class: classes,
			filters
		};
	}
	async homeVod() {
		const 主页url = this.getRuleValue(["主页url"], "");
		const 分类url = Z.getHome(this.getRuleValue(["分类url"]));
		const 主页surl = this.rule["主页surl"] || "";
		let url$1 = 主页url;
		if (主页url === "") url$1 = 分类url;
		if (主页surl !== "") url$1 = 主页surl;
		const list = await this.一级(url$1, "首页") ?? [];
		const videos = (Array.isArray(list) ? list : []).map((v$2) => ({
			vod_id: String(v$2.vod_id ?? ""),
			vod_name: v$2.vod_name ?? "",
			vod_pic: v$2.vod_pic ?? "",
			vod_remarks: v$2.vod_remarks ?? "",
			vod_blurb: (v$2.vod_blurb ?? "")?.trim(),
			vod_tag: [
				"action",
				"file",
				"folder"
			].includes(v$2.vod_tag || "file") ? v$2.vod_tag : "file"
		})).filter((v$2) => v$2.vod_id);
		return {
			page: 1,
			pagecount: videos.length ? 1 : 0,
			total: videos.length,
			list: videos
		};
	}
	async category(doc) {
		const { tid, page: pg = 1, extend: extend$3 = {} } = doc || {};
		let host = Z.getHome(this.getRuleValue(["分类url"]));
		if (!host.startsWith("http")) host = Z.getHome(this.getRuleValue(["主页url"]));
		const urlMap = new Map([
			["{class}", { v: ["/class/{class}"] }],
			["{area}", { v: ["/area/{area}"] }],
			["{year}", { v: ["/year/{year}"] }],
			["{area}", { v: ["/area/{area}"] }],
			["{lang}", { v: ["/lang/{lang}"] }],
			["{letter}", { v: ["/letter/{letter}"] }],
			["{by}", { v: ["/by/{by}"] }]
		]);
		let url$1 = this.getRuleValue(["分类url"]);
		const firstPage = this.getRuleValue([
			"起始页",
			"分类起始页码",
			"qishiye",
			"firstpage"
		], "1");
		if (url$1.includes("[") && (url$1.includes("];") || url$1.endsWith("]")) || url$1.includes("|")) url$1 = String(pg) === firstPage ? url$1.replace(/[^\n\r[|\u2028\u2029]*[[|].*(http[^\]]*).*/g, "$1").replace("firstPage=", "") : url$1.replace(/\|\|/g, "\\|").replace(/(.*)[[|].*/g, "$1");
		const temp_url = this.splitTextWithSingleBracket(url$1);
		const sresult_url = host + url$1.replace(host, "");
		if (temp_url.filter((e$1) => e$1).length > 1) if (pg === 1) url$1 = host + temp_url[1].replace(host, "");
		else url$1 = host + temp_url[0].replace(host, "");
		else url$1 = sresult_url;
		for (const [key, value] of urlMap) if (url$1.includes(key)) {
			const k = key.replace(/[{}]/g, "");
			if (Object.hasOwn(extend$3, k) && extend$3[k] !== "") {} else for (const vv of [...value.v]) if (url$1.includes(vv)) {
				url$1 = url$1.replace(vv, "");
				break;
			}
		}
		url$1 = url$1.replace("{cateId}", extend$3.cateId || tid || "").replace("{class}", extend$3.class || "").replace("{area}", extend$3.area || "").replace("{year}", extend$3.year || "").replace("{by}", extend$3.by || "").replace("{lang}", extend$3.lang || "").replace("{catePg}", String(pg)).replace("{letter}", extend$3.letter || "");
		if (url$1.includes(";;")) url$1 = url$1.split(";;")[0];
		const list = await this.一级(url$1, extend$3.cateId || tid) ?? [];
		const videos = (Array.isArray(list) ? list : []).map((v$2) => ({
			vod_id: String(v$2.vod_id ?? ""),
			vod_name: v$2.vod_name ?? "",
			vod_pic: v$2.vod_pic ?? "",
			vod_remarks: v$2.vod_remarks ?? "",
			vod_blurb: (v$2.vod_blurb ?? "")?.trim(),
			vod_tag: [
				"action",
				"file",
				"folder"
			].includes(v$2.vod_tag || "file") ? v$2.vod_tag : "file"
		})).filter((v$2) => v$2.vod_id);
		return {
			page: 1,
			pagecount: videos.length ? 999 : 0,
			total: videos.length ? 999 : 0,
			list: videos
		};
	}
	async detail(doc) {
		const { ids } = doc || {};
		const idsArray = ids.split(",");
		let vod_url = ids || "";
		function urljoin(fromPath, nowPath) {
			fromPath = fromPath || "";
			nowPath = nowPath || "";
			return Z.urlResolve(fromPath, nowPath);
		}
		let vod_name;
		let vod_pic;
		const orId = vod_url;
		let fyclass = "";
		logger.info(`orId:${orId}`);
		if (vod_url.includes("$")) {
			const tmp = vod_url.split("$");
			fyclass = tmp[0];
			vod_url = tmp[1];
		}
		const detailUrl = vod_url.split("@@")[0];
		logger.info(`detailUrl:${detailUrl}`);
		if (vod_url.includes("@@")) {
			const tmp = vod_url.split("@@");
			vod_name = tmp[1];
			vod_pic = tmp[2];
		}
		logger.info(`vod_name: ${vod_name}`);
		logger.info(`vod_pic: ${vod_pic}`);
		let url$1;
		if (!detailUrl.startsWith("http") && !detailUrl.includes("/")) url$1 = this.rule.detailUrl.replaceAll("fyid", detailUrl).replaceAll("fyclass", fyclass);
		else if (detailUrl.includes("/")) url$1 = urljoin(this.rule.homeUrl, detailUrl);
		else url$1 = detailUrl;
		vod_url = url$1;
		if (this.rule["二级"] === "*") return { list: [{
			vod_id: vod_url,
			vod_name,
			vod_pic,
			vod_remarks: "",
			vod_blurb: "",
			vod_play_url: `播放视频$${vod_url}`,
			vod_play_from: "嗅探"
		}] };
		logger.info(`vod_url:${vod_url}`);
		const html = await this.req(vod_url);
		const host = Z.getHome(vod_url);
		const autoContent = this.AutoContent();
		const lienHtml = autoContent.splitStr(html, ["线路二次截取"], { twice: true });
		const fromle = autoContent.splitArray(lienHtml, ["线路数组"], { key: "线路数组" });
		logger.info("fromle", fromle);
		let from$3 = [];
		fromle.map((v$2) => {
			const t$12 = this.getRuleValue(["线路标题"]);
			let line_title = autoContent.splitStr(v$2, ["线路标题"], "\">&&<", {
				type: "文本",
				key: "线路标题"
			});
			if (t$12 && !/\+|&&/.test(t$12)) line_title = t$12;
			if (line_title != null) from$3.push(line_title);
		});
		if (from$3.length === 0) from$3 = fromle.map((v$2) => {
			return removeTagsExceptList(v$2).replace(/[<>]/g, "").trim();
		});
		from$3 = from$3.filter((e$1) => e$1 && e$1 !== "");
		let 简介 = autoContent.splitStr(html, ["简介"], {
			type: "文本",
			key: "简介"
		}) || "";
		简介 = 简介.replace(/\\\\r\\\\n/g, "<br>").replace(/\\n/g, "<br>");
		简介 = removeSingleAngleBrackets(简介);
		简介 = convertMultipleUnicodeEscapedWords(简介);
		简介 = replaceTagsWithMapping(简介, { br: ["span", "p"] });
		简介 = removeTagsExceptList(简介, ["br"]);
		简介 = optimizeHtmlContent(简介);
		const descs = {
			状态: autoContent.splitStr(html, ["影片状态"], autoRule["影片状态"], { key: "影片状态" }) || "",
			类型: autoContent.splitStr(html, ["影片类型"], autoRule["影片类型"], { key: "影片类型" }) || "",
			主演: autoContent.splitStr(html, ["主演"], autoRule["主演"][0], {
				type: "文本",
				key: "主演"
			}) || "",
			导演: autoContent.splitStr(html, ["导演"], autoRule["导演"][0], {
				type: "文本",
				key: "导演"
			}) || "",
			年代: autoContent.splitStr(html, ["影片年代"], autoRule["影片年代"], { key: "影片年代" }) || "",
			地区: autoContent.splitStr(html, ["影片地区"], autoRule["影片地区"], { key: "影片地区" }) || ""
		};
		for (const key in descs) if (descs[key] !== "") {
			let item = removeTagsExceptList(descs[key]);
			item = collapseSpacesAndTrim(item);
			item = item.replace(/简介[:：].*/, "");
			if (key !== "状态") item = item.replace(/更新[:：].*/, "");
			if (key !== "导演") item = item.replace(/导演[:：].*/, "");
			if (key !== "主演") item = item.replace(/主演[:：].*/, "");
			if (key !== "类型") item = item.replace(/类型[:：].*/, "");
			descs[key] = item;
		}
		logger.info("descs", descs);
		const list = [];
		const resitem = {
			vod_id: vod_url,
			vod_name,
			vod_year: descs.年代,
			vod_pic,
			vod_remarks: descs.状态,
			vod_area: descs.地区,
			vod_content: 简介,
			vod_actor: descs.主演,
			vod_director: descs.导演
		};
		if (!autoContent.isEmpty("跳转数组")) {
			this.XBPQRule["多线数组"] = this.getRuleValue(["跳转数组"]);
			this.XBPQRule["链接数组"] = this.getRuleValue(["链接数组"]);
		}
		const 多线 = autoContent.splitStr(lienHtml, ["多线二次截取"], { twice: true });
		const 多线数组 = (Z.getSplitArray(多线, this.getRuleValue(["多线数组"])) || []).map((v$2) => {
			const { ihost: ithost, getUrl } = this.prefixORsuffix(html, "多线", host);
			let url$2 = Z.getSplitStr(v$2, this.getRuleValue(["多线链接"], "href=\"&&\""), ithost);
			url$2 = getUrl(url$2);
			return url$2;
		});
		if (多线数组.length) logger.info("多线数组", 多线数组);
		let bfs = [];
		let htmls = [];
		const plays = [];
		if (多线数组.length) {
			const start_time = Date.now();
			logger.info("多线程开始");
			const heads = this.rule.headers;
			bfs = 多线数组.map((url$2) => ({
				options: heads,
				url: url$2
			}));
			htmls = await Promise.allSettled(bfs.map(async (u$12) => {
				try {
					const { data } = await request(u$12);
					return data;
				} catch {
					return "";
				}
			}));
			const end_time = Date.now() - start_time;
			logger.info(`多线程结束,耗时: ${end_time}`);
		}
		const surls = /* @__PURE__ */ new Set();
		function getplaylist(html$1, playHtmlArr, i$6, rule) {
			const { ihost: phost, getUrl: pgetUrl } = rule.prefixORsuffix(html$1, "播放", host);
			const playlist = [];
			const tplaylist = autoContent.splitArray(playHtmlArr[i$6], ["播放列表"], autoRule["播放列表"]);
			for (const v$2 of tplaylist) {
				let title$2 = autoContent.splitStr(v$2, ["播放标题"], "title=\"&&\"", {
					type: "文本",
					key: "播放标题"
				});
				if (title$2 == null) {
					title$2 = v$2.replace(/.*>/g, "");
					title$2 = removeChars(title$2, "\n").trim();
				}
				let url$2 = autoContent.splitStr(v$2, ["播放链接"], autoRule["播放链接"], {
					host: phost,
					type: "链接",
					key: "播放链接"
				});
				url$2 = pgetUrl(url$2);
				if (url$2 === "" || url$2?.includes("javascript")) continue;
				const it = `${title$2}$${url$2}`;
				if (!surls.has(url$2)) surls.add(url$2);
				else continue;
				playlist.push(it);
			}
			return playlist;
		}
		if (htmls.length === 0) htmls = [html];
		else htmls = [html, ...htmls];
		htmls.forEach((ithml) => {
			const playHtml = autoContent.splitStr(ithml, ["播放二次截取"], { twice: true });
			const playHtmlArr = autoContent.splitArray(playHtml, ["播放数组"], { key: "播放数组" });
			logger.info("playHtmlArr", playHtmlArr.length);
			for (const i$6 in playHtmlArr) {
				const playlist = getplaylist(ithml, playHtmlArr, i$6, this);
				if (this.rule["倒序"] === "1") playlist.reverse();
				plays.push(playlist.join("#"));
			}
		});
		const lists = plays.filter((e$1) => e$1 && e$1 !== "");
		logger.info(lists.map((x$1) => x$1.split("#").length));
		from$3 = from$3.slice(0, lists.length);
		resitem.vod_play_from = from$3.join("$$$");
		resitem.vod_play_url = lists.join("$$$");
		list.push(resitem);
		logger.info(list);
		const videos = (Array.isArray(list) ? list : []).map((v$2, i$6) => ({
			vod_id: String((v$2.vod_id || idsArray[i$6]) ?? ""),
			vod_name: v$2.vod_name ?? "",
			vod_pic: v$2.vod_pic ?? "",
			vod_remarks: v$2.vod_remarks ?? "",
			vod_year: String(v$2.vod_year ?? ""),
			vod_lang: v$2.vod_lang ?? "",
			vod_area: v$2.vod_area ?? "",
			vod_score: String((v$2.vod_score || v$2.vod_douban_score) ?? "0.0"),
			vod_state: v$2.vod_state ?? "",
			vod_class: v$2.vod_class ?? "",
			vod_actor: v$2.vod_actor ?? "",
			vod_director: v$2.vod_director ?? "",
			vod_content: (v$2.vod_content ?? "")?.trim(),
			vod_blurb: (v$2.vod_blurb ?? "")?.trim(),
			vod_play_from: v$2.vod_play_from ?? "",
			vod_play_url: v$2.vod_play_url ?? "",
			type_name: v$2.type_name ?? ""
		})).filter((v$2) => v$2.vod_id);
		return {
			page: 1,
			pagecount: videos.length ? 1 : 0,
			total: videos.length,
			list: videos
		};
	}
	async search(doc) {
		const { wd, page = 1 } = doc;
		let url$1 = this.getRuleValue(["搜索url"], "/index.php/ajax/suggest?mid=1&wd={wd}&limit=500");
		url$1 = url$1.replace("{wd}", wd).replace("{pg}", String(page)).replace("{catePg}", String(page));
		const host = this.rule.host;
		let surl = url$1;
		if (!surl.startsWith("http")) surl = host + surl;
		logger.info(`${this.rule.name} 'search:'${surl}`);
		let html = await this.req(surl);
		const autoContent = this.AutoContent();
		const ctype = "搜索";
		html = autoContent.splitStr(html, ["搜索二次截取"], { twice: true });
		const htmlList = autoContent.splitArray(html, ["搜索数组", "数组"], {
			key: "数组",
			ctype
		});
		let list = [];
		for (const item of htmlList) {
			const name$10 = autoContent.splitStr(item, ["搜索标题", "标题"], "title=\"&&\"", {
				type: "文本",
				key: "标题",
				ctype
			});
			let remarks = autoContent.splitStr(item, ["搜索副标题", "副标题"], {
				type: "文本",
				key: "标题",
				ctype
			});
			if (remarks) remarks = remarks.replace(/[<>]/g, "");
			if (name$10 == null) continue;
			const vod_pic = autoContent.splitStr(item, ["搜索图片", "图片"], {
				type: "图片",
				key: "图片",
				host,
				ctype
			});
			const { ihost, getUrl } = this.prefixORsuffix(item, "搜索", host);
			let vod_id = autoContent.splitStr(item, ["搜索链接", "链接"], "href=\"&&\"", {
				host: ihost,
				ctype
			});
			if (vod_id) vod_id = getUrl(vod_id);
			if (vod_id?.startsWith("/")) vod_id = host + vod_id;
			list.push({
				vod_id,
				vod_ids: `搜索$${vod_id}@@${name$10}@@${vod_pic}`,
				vod_name: name$10,
				vod_pic,
				vod_remarks: remarks
			});
		}
		list = removeDuplicatesByValue(list, "vod_id").filter((x$1) => x$1.vod_name !== "首页" && !x$1.vod_id.includes(";"));
		if (list.length) list = list.map((x$1) => {
			x$1.vod_id = x$1.vod_ids;
			return x$1;
		});
		const videos = (Array.isArray(list) ? list : []).map((v$2) => ({
			vod_id: String(v$2.vod_id ?? ""),
			vod_name: v$2.vod_name ?? "",
			vod_pic: v$2.vod_pic ?? "",
			vod_remarks: v$2.vod_remarks ?? "",
			vod_blurb: (v$2.vod_blurb ?? "")?.trim(),
			vod_tag: [
				"action",
				"file",
				"folder"
			].includes(v$2.vod_tag || "file") ? v$2.vod_tag : "file"
		})).filter((v$2) => v$2.vod_id);
		return {
			page,
			pagecount: videos.length ? 999 : 0,
			total: videos.length ? 999 : 0,
			list: videos
		};
	}
	async play(doc) {
		const { flag, play } = doc;
		let input = play;
		const headers = this.rule.playheads;
		let parse$33 = this.rule.playParse;
		const jxs = this.rule["解析"];
		const p_exrta = {};
		if (this.rule.snifferw) p_exrta.custom_regex = this.rule.snifferw;
		if (this.rule.exsnifferw) p_exrta.sniffer_exclude = this.rule.exsnifferw;
		objToQueryString(p_exrta);
		const autoContent = this.AutoContent();
		if (jxs && input) {
			if (!input.startsWith("http")) {
				if (Object.hasOwn(jxs, flag)) input = jxs[flag] + input;
				else if (Object.hasOwn(jxs, "默认")) input = jxs["默认"] + input;
			}
		}
		const jumplay = this.getRuleValue(["跳转播放链接"]);
		if (input && jumplay) {
			const h$1 = await this.req(input, {
				...this.rule.headers,
				Referer: Z.getHome(input)
			});
			let temp = autoContent.splitStr(h$1, ["跳转播放链接"], { type: "链接" });
			if (temp && temp.startsWith("http")) {
				if (temp.includes("punish?x5sec")) temp = input;
				input = temp;
				input = this.normalizeUrl(temp);
				if (new RegExp(this.rule.snifferw).test(input)) parse$33 = 0;
			}
		}
		return {
			parse: parse$33 !== void 0 ? parse$33 : 1,
			url: input,
			headers,
			script: Object.keys(p_exrta).length ? {
				...p_exrta.js ? { runScript: this.rule.js } : {},
				...p_exrta.custom_regex ? { customRegex: p_exrta.custom_regex } : {},
				...p_exrta.sniffer_exclude ? { snifferExclude: p_exrta.sniffer_exclude } : {}
			} : {}
		};
	}
	async action(_doc) {
		return "";
	}
	async proxy(_doc) {
		return [];
	}
	async runMain(_doc) {
		return "";
	}
	async req(url$1, headers = {}) {
		if (url$1.includes("时间戳")) url$1 = url$1.replace(/时间戳/g, String(Date.now()));
		if (url$1.includes("md5(")) url$1 = url$1.replace(/md5\((.*?)\)/g, function(_match, p1) {
			return Z.hash["md5-32"]({ src: p1 });
		});
		if (!url$1.startsWith("http")) url$1 = this.rule.host + url$1;
		let res = "";
		if ((url$1.includes(";post") ? "post" : "get") === "post") {
			const postcs = url$1.split(";")[2];
			url$1 = url$1.split(";")[0];
			const { data } = await request({
				url: url$1,
				method: "POST",
				headers: this.rule.headers,
				data: postcs
			});
			res = data;
		} else {
			url$1 = url$1.split(";")[0];
			const { data } = await request({
				url: url$1,
				method: "GET",
				headers: headers || this.rule.headers
			});
			res = data;
		}
		if (res.includes("robot")) {
			logger.info("疑似触发机器人验证,打印日志");
			logger.info("网页源码:", res);
		}
		return res;
	}
	async 一级(url$1, ctype) {
		logger.info(`url:${url$1}`);
		const html = await this.req(url$1);
		const 搜索url = this.getRuleValue(["搜索url"]);
		if (ctype === "首页" && !搜索url) {
			this.target = "ext";
			const s$1 = this.loopTest(html, "文本", "搜索");
			if (s$1) {
				if (searchmap.has(s$1)) {
					logger.info(`搜索url设置: ${searchmap.get(s$1)}`);
					this.XBPQRule["搜索url"] = searchmap.get(s$1);
				}
			}
		}
		const host = Z.getHome(url$1);
		const autoContent = this.AutoContent();
		let ehtml = html;
		if (autoContent.isEmpty(["二次截取", "数组二次截取"])) ehtml = autoContent.splitStr(html, ["二次截取", "数组二次截取"], {
			twice: true,
			ctype
		});
		const { ihost, getUrl } = this.prefixORsuffix(html, "", host);
		logger.info("ihost", ihost);
		let list = [];
		const htmlList = autoContent.splitArray(ehtml, ["数组"], {
			key: "数组",
			ctype
		});
		let hasPic = 0;
		for (const item of htmlList) {
			if (ctype !== "首页") {}
			const vod_name = autoContent.splitStr(item, ["标题"], {
				type: "文本",
				key: "标题",
				ctype
			});
			if (vod_name == null || vod_name === "") continue;
			const vod_remarks = autoContent.splitStr(item, ["副标题"], {
				type: "文本",
				key: "副标题"
			});
			let vod_id = autoContent.splitStr(item, ["链接"], "href=\"&&\"", {
				host: ihost,
				type: "链接",
				key: "链接",
				ctype
			});
			if (vod_id) vod_id = getUrl(vod_id);
			if (vod_id && this.judgeUrl(vod_id, vod_name, host, "一级")) continue;
			let vod_pic = autoContent.splitStr(item, ["图片"], {
				type: "图片",
				key: "图片",
				host,
				ctype
			});
			if (this.getRuleValue(["图片"]) === "" && vod_pic === "") {}
			if (vod_pic) {
				vod_pic = `${vod_pic}@Referer=`;
				hasPic++;
			}
			list.push({
				vod_ids: `${ctype}$${vod_id}@@${vod_name}@@${vod_pic}`,
				vod_id,
				vod_name,
				vod_pic,
				vod_remarks
			});
		}
		if (hasPic > 4) list = list.filter((v$2) => v$2.vod_pic);
		list = removeDuplicatesByValue(list, "vod_id");
		let tlist = list;
		if (list.length && list.every((it) => it.vod_id.includes("http"))) {
			const urlpath = findMostCommonBaseStructure(list.map((x$1) => x$1.vod_id));
			tlist = list.filter((it) => it.vod_id.includes(urlpath));
			if (tlist.length > 10) list = tlist;
		}
		if (list.length === 0) list.push({
			vod_id: "没有数据",
			vod_name: "无数据,防止无限请求",
			vod_pic: "https://ghproxy.net/https://raw.githubusercontent.com/hjdhnx/dr_py/main/404.jpg",
			vod_remarks: "不要点，会崩的"
		});
		if (list.length && list[0].vod_id !== "没有数据") list = list.map((x$1) => {
			x$1.vod_id = x$1.vod_ids;
			return x$1;
		});
		return list;
	}
	getRuleValue(keys$5, def$40 = "") {
		let v$2 = "";
		for (const key of keys$5) {
			v$2 = this.XBPQRule[key];
			if (v$2) break;
		}
		return v$2 || def$40 || "";
	}
	normalizeUrl(url$1) {
		url$1 = url$1.replace(/\\\//g, "/").replace("&#038;", "&");
		const regex$3 = /^((?:[a-z]+:\/\/)?[^\s/]+\.[^\s/]+)(\S*)/i;
		if (url$1.startsWith("//")) if (this.rule.URL != null) url$1 = `${this.rule.URL.protocol}:${url$1}`;
		else url$1 = `https:${url$1}`;
		if (url$1.startsWith("/")) url$1 = this.rule.host + url$1;
		const match$1 = url$1.match(regex$3);
		if (match$1) return match$1[1] + (match$1[2] || "").replace(/\/+/g, "/");
		return url$1;
	}
	judgeUrl(url$1, name$10, host, type$2) {
		let result = false;
		if (type$2 === "一级") {
			if (!url$1) return true;
			if (/^会员中心$/.test(name$10)) return true;
			if (/vod\/type\/id\/\d+\.html|\/label\/(?:hot|down|live|web|top)\.html|user\/login/.test(url$1) || /^#$/.test(url$1)) {
				logger.info(`命中: ${url$1}`);
				result = true;
			}
			if (/index.php\/vod\/show\//.test(url$1) && /\/id\/\d+\.html/.test(url$1)) return true;
			if (/detail\/id\/\d+\.html|voddetail/i.test(url$1)) return false;
			if (/javascript:|\/vod\/?type\/|\/vod\/?show\//.test(url$1)) result = true;
			if (url$1 != null && url$1.replace(/\/$/, "") === host) result = true;
		}
		return result;
	}
	byType(value, ctype) {
		if (value.every((x$1) => x$1.includes("--"))) {
			const filterType = value.map((x$1) => x$1.split("--")[0]).includes(ctype) ? ctype : "默认";
			return value.filter((x$1) => {
				return x$1.split("--")[0] === filterType;
			});
		}
	}
	AutoContent() {
		const self$1 = this;
		return {
			isEmpty(keys$5, def$40 = void 0) {
				const value = self$1.getRuleValue(keys$5, def$40);
				return !(value === void 0 || value === null || value === "" || Array.isArray(value) && value.length === 0);
			},
			splitStr: (html, keys$5, def$40 = void 0, params = {}) => {
				let result = null;
				params = params || {};
				if (typeof def$40 == "object") {
					params = def$40;
					def$40 = params.def || "";
				}
				const { host, type: type$2, key } = params;
				const twice = params.twice || false;
				const skey = params.skey || type$2;
				const ctype = params.ctype || null;
				let temp;
				let value = this.getRuleValue(keys$5, def$40);
				const descs = [
					"影片年代",
					"影片地区",
					"影片状态",
					"影片类型",
					"主演",
					"导演"
				];
				if (keys$5.some((key$1) => descs.includes(key$1)) && !value.includes("&&")) return value;
				if (value.includes("||")) value = value.split("||").filter((e$1) => e$1 && e$1 !== "");
				if (!Array.isArray(value)) value = [value];
				if (value.every((x$1) => x$1.includes("--"))) value = self$1.byType(value, ctype);
				for (let v$2 of value) {
					if (v$2.includes("--")) {
						temp = v$2.split("--");
						temp[0];
						v$2 = temp[1];
					}
					if (v$2 === "空") {
						temp = html;
						break;
					}
					if (type$2 === "链接") {}
					if (v$2 && !v$2.includes("&&")) temp = Z.getJsonStr(html, v$2);
					else if (v$2.includes("含序号:")) {
						let prefix = "";
						if (v$2.includes("+")) {
							const tmp = v$2.split("+");
							prefix = tmp[0];
							v$2 = tmp[1];
						} else {
							let arrtext = Z.getSplitArray(html, v$2)[0];
							logger.info(v$2);
							logger.info(arrtext);
							if (prefix) arrtext = prefix + arrtext;
							if (arrtext) temp = arrtext;
						}
					} else {
						temp = Z.getHasRuleSplitStr(html, v$2, void 0, twice);
						if (!temp) temp = Z.getHasRuleSplitStr(html.replace(/\\"/g, "\""), v$2, void 0, twice);
					}
					if (type$2 === "链接") {}
					if (temp && temp.startsWith("/") && type$2 === "链接") temp = (host || "") + temp;
					if (temp && temp.length) break;
				}
				if (temp != null && temp !== "") result = temp;
				else if (Object.hasOwn(autoRule, key)) result = this.loopTest(html, type$2, key, host);
				if (result == null && twice) result = html;
				if (result) {
					if (!twice) {
						if (skey === "文本") {
							result = removeTagsExceptList(result).replace(/[><]/g, "").trim();
							result = htmlEntitiesToText(result);
						}
					}
					if (skey === "图片") {
						result = result.replace(/\\$/, "");
						result = this.normalizeUrl(result);
					}
					if (skey === "链接") {
						if (/&#x/.test(result)) result = htmlEntitiesToText(result);
						if (result?.startsWith("http")) {
							const uhost = Z.getHome(result);
							if (result.replace(/\/$/, "") === uhost || result.replace(/\/$/, "") === host) return "";
							result = this.normalizeUrl(result);
						}
					}
					if (key === "线路标题") result = result.replace(/\s/g, "").replace(/div|id|class|["=]/g, "");
					if (key === "播放标题") {
						result = result.replace(/&nbsp;/g, "").replace(/\\r/, "");
						result = removeChars(result, "\n").trim();
					}
				}
				return result;
			},
			splitArray: (html, keys$5, def$40, params = {}) => {
				params = params || {};
				if (typeof def$40 == "object") {
					params = def$40;
					def$40 = params.def || "";
				}
				const { key } = params;
				const ctype = params.ctype || null;
				let results = [];
				let value = this.getRuleValue(keys$5, def$40);
				if (value.includes("||")) value = value.split("||").filter((e$1) => e$1 && e$1 !== "");
				let list = [];
				if (!Array.isArray(value)) value = [value];
				logger.info(value);
				if (value.every((x$1) => x$1.includes("--"))) {
					value = self$1.byType(value, ctype);
					logger.info(value);
				}
				for (let v$2 of value) {
					let temp;
					if (v$2.includes("--")) {
						temp = v$2.split("--");
						temp[0];
						v$2 = temp[1];
					}
					if (v$2 === "空") {
						temp = html;
						break;
					}
					if (!v$2.includes("&&")) list = Z.getJsonArray(html, v$2);
					else list = Z.getSplitArray(html, v$2);
					if (v$2 === "list") {}
					if (key === "线路数组") {
						const autoc = this.AutoContent();
						const t$12 = this.getRuleValue(["线路标题"]);
						if (autoc.isEmpty(["线路标题"]) && /&&/.test(t$12)) list = list.map((tx) => {
							return autoc.splitStr(tx, ["线路标题"]);
						}).filter((e$1) => e$1);
					}
					if (list.length) break;
				}
				if (key === "线路数组") {}
				if (list.length > 0) results = list;
				else results = this.loopTest(html, "数组", key);
				return results;
			}
		};
	}
	loopTest(html, type$2, key, host = "") {
		let contents = autoRule[key];
		if (this.target === "ext") {
			contents = extRule[key];
			this.target = "";
		}
		let result = "";
		const results = [];
		if (type$2 === "数组") {
			if (Array.isArray(contents)) for (const content of contents) {
				result = Z.getSplitArray(html, content);
				if (result.length > 0) {
					logger.info(`目标[${key}]:${content}`);
					return result;
				}
			}
		}
		if (type$2 === "文本") {
			let strict$1 = false;
			if (["播放标题"].includes(key)) strict$1 = true;
			if (Array.isArray(contents)) for (const content of contents) {
				if (key === "副标题") {}
				result = Z.getHasRuleSplitStr(html, content, "", strict$1);
				if (key === "副标题") {}
				if (result != null) {
					result = collapseSpacesAndTrim(result);
					break;
				}
			}
		}
		if (type$2 === "图片") {
			const es = /logo.gif/;
			if (Array.isArray(contents)) for (const content of contents) {
				result = Z.getHasRuleSplitStr(html, content);
				if (result != null && !es.test(result)) {
					result = collapseSpacesAndTrim(result);
					if (host) {
						if (result.startsWith("/")) result = host + result;
					}
					break;
				}
			}
		}
		if (type$2 === "链接") {
			const es = /javascript:;/;
			if (Array.isArray(contents)) for (const content of contents) {
				result = Z.getHasRuleSplitStr(html, content);
				if (result != null && !es.test(result)) {
					result = collapseSpacesAndTrim(result);
					if (host) {
						if (result.startsWith("/")) result = host + result;
					}
					break;
				}
			}
		}
		if (results.length > 0) {}
		return result;
	}
	prefixORsuffix(html, input, h$1) {
		let ithost;
		const prefix = Z.getHasRuleSplitStr(html, this.getRuleValue([`${input}链接前缀`]));
		const suffix = Z.getHasRuleSplitStr(html, this.getRuleValue([`${input}链接后缀`]));
		if (!prefix && !suffix) ithost = h$1;
		return {
			getUrl(url$1) {
				if (url$1.includes(prefix)) url$1 = url$1.replace(prefix, "");
				url$1 = (prefix || "") + url$1 + (suffix || "");
				return url$1;
			},
			ihost: ithost
		};
	}
	splitTextWithSingleBracket(text$3) {
		const match$1 = text$3.match(/^([^[]*)\[(.*?)\]$/);
		if (match$1) return [match$1[1] + match$1[3], match$1[2]];
		else return [text$3, ""];
	}
	setSwitchs(switchs) {
		function checkDigit(str$1, key) {
			const pattern = /* @__PURE__ */ new RegExp(`${key}(\\d+)`);
			const match$1 = str$1.match(pattern);
			return match$1 ? Number.parseInt(match$1[1], 10) : null;
		}
		const swMap = new Map([
			["z", (_str) => {
				this.rule["二级"] = "*";
			}],
			["d", (str$1) => {
				const digit$1 = checkDigit(str$1, "d");
				this.rule["倒序"] = digit$1;
			}],
			["v", (_str) => {
				this.rule.playParse = 0;
			}]
		]);
		function processString(str$1) {
			for (const [key, handler$1] of swMap) if (str$1.includes(key)) handler$1(str$1);
		}
		processString(switchs);
	}
};

module.exports = T3XbpqAdapter;
