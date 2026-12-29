'use strict';
/*
 * 本文件移植自 zyfun (https://github.com/Hiram-Wong/zyfun) v3.4.7，原作者 Hiram-Wong，AGPL-3.0 许可。
 * 改动：从打包产物中还原为独立模块，网络请求、日志与工具函数改接到本项目的实现（见 ./shim.js）。
 */
const { Z, request, logger: mkLogger } = require('./shim');
const logger = mkLogger('xyq');
function getValueByPath(json$3, path$62) {
	return path$62.split(".").reduce((obj, key) => {
		if (obj === void 0 || obj === null) return;
		return obj[key];
	}, json$3);
}
function generateYearArray(startYear, endYear) {
	const years$1 = [];
	for (let year = startYear; year >= endYear; year--) years$1.push(year);
	return years$1;
}
var replacePlaceholders = (url$1, fl) => {
	return Z.jinja_default.render(url$1.replace(/\{(\w+)\}/g, "{{$1}}"), fl);
};
var T3XyqAdapter = class {
	rule = {};
	source = "";
	XYQRULE = {};
	categories = [];
	constructor(source) {
		this.source = source;
		this.categories = source.categories;
		this.XYQRULE = source.ext;
		this.rule = {
			name: source.name,
			host: "",
			一级: "true",
			推荐: "true",
			类型: "影视",
			headers: {}
		};
	}
	async init() {
		let resp = this.source.ext;
		if (this.source.ext.startsWith("http")) {
			const { data } = await request({
				url: this.source.ext,
				method: "GET",
				responseType: "text",
				headers: { "User-Agent": "okhttp/4.12.0" }
			});
			resp = data;
		}
		try {
			resp = Z.dist_default.parse(resp);
			this.XYQRULE = Object.assign(this.XYQRULE, resp);
		} catch {}
		const XYQRULE = this.XYQRULE;
		const headers = this.rule.headers;
		if (XYQRULE["请求头参数"]) if (XYQRULE["请求头参数"].includes("#") || XYQRULE["请求头参数"].includes("$")) XYQRULE["请求头参数"].split("#").forEach((v$2) => headers[v$2.split("$")[0]] = v$2.split("$")[1]);
		else headers["User-Agent"] = XYQRULE["请求头参数"];
		headers["User-Agent"] = headers["User-Agent"] === "电脑" || headers["User-Agent"] === "PC_UA" ? Z.PC_UA : Z.MOBILE_UA;
		if (XYQRULE["首页推荐链接"] || XYQRULE["分类链接"]) {
			const host = Z.getHome(XYQRULE["首页推荐链接"] || XYQRULE["分类链接"]);
			this.rule.host = host;
		}
		if (!XYQRULE["是否开启获取首页数据"] || !XYQRULE["首页列表数组规则"]) this.rule.推荐 = "";
		if (!XYQRULE["分类名称"]) this.rule.一级 = "";
		if (XYQRULE["链接是否直接播放"] === "1") this.rule.二级 = "*";
	}
	async home() {
		const XYQRULE = this.XYQRULE;
		const typenames = XYQRULE["分类名称"] ? XYQRULE["分类名称"].split("&") : [];
		const typeids = XYQRULE["分类名称替换词"] ? XYQRULE["分类名称替换词"].split("&") : [];
		const classes = typenames.map((name$10, i$6) => ({
			type_id: typeids[i$6],
			type_name: name$10
		})).map((item) => ({
			type_id: String(item.type_id ?? "").trim(),
			type_name: item.type_name?.toString().trim() ?? ""
		})).filter((item, index$1, self$1) => item.type_id && item.type_name && !this.categories?.includes(item.type_name) && self$1.findIndex((other) => other.type_id === item.type_id) === index$1);
		const classIds = classes.map((item) => item.type_id);
		let filters = {};
		if (typeof XYQRULE["筛选数据"] == "string" && XYQRULE["筛选数据"] === "ext") {
			if (!XYQRULE["筛选年份名称"] && XYQRULE["分类链接"].includes("{year}")) {
				XYQRULE["筛选年份名称"] = generateYearArray((/* @__PURE__ */ new Date()).getFullYear(), 2004).join("&");
				XYQRULE["筛选年份替换词"] = generateYearArray((/* @__PURE__ */ new Date()).getFullYear(), 2004).join("&");
			}
			if (!XYQRULE["筛选排序名称"] && XYQRULE["分类链接"].includes("{by}")) {
				XYQRULE["筛选排序名称"] = "时间&人气&评分";
				XYQRULE["筛选排序替换词"] = "time&hits&score";
			}
			const filtersTypes = [
				"子分类",
				"类型",
				"地区",
				"年份",
				"语言",
				"排序"
			];
			const filtersIds = [
				"cateId",
				"class",
				"area",
				"year",
				"lang",
				"by"
			];
			const rawFiltersObj = filtersTypes.reduce((acc, it, id) => {
				const ruleName = `筛选${it}名称`;
				const ruleId = `筛选${it}替换词`;
				if (!XYQRULE[ruleName] || !XYQRULE[ruleId]) return acc;
				let catenames = XYQRULE[ruleName].split("||");
				let cateids = (XYQRULE[ruleId] === "*" ? XYQRULE[ruleName] : XYQRULE[ruleId]).split("||");
				if (it === "排序") {
					catenames = Array.from({ length: typeids.length }).fill(catenames[0]);
					cateids = Array.from({ length: typeids.length }).fill(cateids[0]);
				} else if (cateids.length === 1 && catenames.length === 1 && typeids.length > 1) {
					catenames = Array.from({ length: typeids.length }).fill(catenames[0]);
					cateids = Array.from({ length: typeids.length }).fill(cateids[0]);
				}
				cateids.forEach((_x, i$6) => {
					const names$1 = catenames[i$6]?.split("&") ?? [];
					if (names$1.length === 1 && names$1[0] === "空") return;
					const ids = cateids[i$6].split("&");
					const value = names$1.map((n, idx) => ({
						n,
						v: ids[idx] ?? ""
					}));
					if (value.length) {
						if (it !== "排序" && value[0].n !== "全部") value.unshift({
							n: "全部",
							v: ""
						});
						const key = typeids[i$6];
						if (!acc[key]) acc[key] = [];
						acc[key].push({
							key: filtersIds[id],
							name: it,
							value
						});
					}
				});
				return acc;
			}, {});
			filters = Object.keys(rawFiltersObj).reduce((acc, key) => {
				if (String(key) && classIds.includes(String(key))) acc[String(key)] = rawFiltersObj[key];
				return acc;
			}, {});
		}
		return {
			class: classes,
			filters
		};
	}
	async homeVod() {
		const XYQRULE = this.XYQRULE;
		const html = await this.getCode(XYQRULE["首页推荐链接"] || this.rule.host);
		const list = [];
		if (XYQRULE["首页片单是否Jsoup写法"] === "1" || XYQRULE["首页片单是否Jsoup写法"] === "是") {
			const listArr = Z.pdfa(html, XYQRULE["首页列表数组规则"]);
			let ls = XYQRULE["首页片单列表数组规则"];
			if (!ls.includes("body&&")) ls = `body&&${ls}`;
			listArr.forEach((it) => {
				Z.pdfa(it, ls).forEach((v$2) => {
					const vod_id = Z.pd(v$2, XYQRULE["首页片单链接"] || XYQRULE["分类片单链接"], this.rule.host);
					const vod_name = Z.pdfh(v$2, XYQRULE["首页片单标题"] || XYQRULE["分类片单标题"]);
					const vod_pic = Z.pdfh(v$2, XYQRULE["首页片单图片"] || XYQRULE["分类片单图片"]);
					const vod_remarks = Z.pdfh(v$2, XYQRULE["首页片单副标题"] || XYQRULE["分类片单副标题"]);
					if (vod_id && vod_name) list.push({
						vod_id,
						vod_name,
						vod_pic,
						vod_remarks
					});
				});
			});
		}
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
		const { tid, page: pg, extend: extend$3 = {} } = doc;
		const XYQRULE = this.XYQRULE;
		let url$1 = String(XYQRULE["分类链接"].includes("firstPage=") && pg === 1 ? XYQRULE["分类链接"].split("firstPage=")[1].split("]")[0] : XYQRULE["分类链接"].split("[")[0]);
		url$1 = url$1.startsWith("http") ? url$1 : this.rule.host;
		extend$3.cateId = extend$3?.cateId || tid;
		let html = await this.getCode(replacePlaceholders(url$1.replaceAll("{catePg}", `${pg}`), extend$3).replaceAll("{cateId}", tid));
		const list = [];
		if ((XYQRULE["分类片单是否Jsoup写法"] === "1" || XYQRULE["分类片单是否Jsoup写法"] === "是") && XYQRULE["分类列表数组规则"]) Z.pdfa(html, XYQRULE["分类列表数组规则"]).forEach((it) => {
			const vod_name = Z.pdfh(it, XYQRULE["分类片单标题"]);
			const vod_id = Z.pd(it, XYQRULE["分类片单链接"], this.rule.host);
			const vod_pic = Z.pdfh(it, XYQRULE["分类片单图片"]);
			const vod_remarks = Z.pdfh(it, XYQRULE["分类片单副标题"]);
			if (vod_id && vod_name) list.push({
				vod_id,
				vod_name,
				vod_pic,
				vod_remarks
			});
		});
		if (XYQRULE["分类截取模式"] === "0") {
			if (XYQRULE["分类Json数据二次截取"]) html = Z.getHasRuleSplitStr(html, XYQRULE["分类Json数据二次截取"], void 0, true) || html;
			getValueByPath(Z.dist_default.parse(html), XYQRULE["分类列表数组规则"]).forEach((it) => {
				let vod_id = it[XYQRULE["分类片单链接"]];
				const vod_name = it[XYQRULE["分类片单标题"]];
				const vod_pic = it[XYQRULE["分类片单图片"]];
				const vod_remarks = it[XYQRULE["分类片单副标题"]];
				const prefix = XYQRULE["分类片单链接加前缀"] || "";
				let suffix = XYQRULE["分类片单链接加后缀"] || "";
				if (suffix && suffix.includes("'input'")) suffix = suffix.replace("'input'", vod_id);
				vod_id = `${prefix || ""}${vod_id}${suffix || ""}`;
				if (vod_id && vod_name) list.push({
					vod_id,
					vod_name,
					vod_pic,
					vod_remarks
				});
			});
		}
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
		const vod_url = ids || "";
		const XYQRULE = this.XYQRULE;
		if (this.rule["二级"] === "*") return { list: [{
			vod_id: vod_url,
			vod_name: "",
			vod_play_url: vod_url.includes("$") ? vod_url : `直接播放$${vod_url}`,
			vod_play_from: "嗅探"
		}] };
		const html = await this.getCode(vod_url);
		let resitem = {};
		let tabs = [];
		const lists = [];
		try {
			if (XYQRULE["详情是否Jsoup写法"] === "1" || XYQRULE["详情是否Jsoup写法"] === "是") resitem = {
				vod_remarks: Z.pdfh(html, XYQRULE["类型详情"]),
				vod_content: Z.pdfh(html, XYQRULE["简介详情"]),
				vod_actor: Z.pdfh(html, XYQRULE["演员详情"]),
				vod_year: Z.pdfh(html, XYQRULE["年代详情"]),
				vod_area: Z.pdfh(html, XYQRULE["地区详情"])
			};
			else resitem = {
				vod_remarks: Z.pdfh(Z.getHasRuleSplitStr(html, XYQRULE["类型详情"]), "Text"),
				vod_content: Z.pdfh(Z.getHasRuleSplitStr(html, XYQRULE["简介详情"]), "Text"),
				vod_actor: Z.pdfh(Z.getHasRuleSplitStr(html, XYQRULE["演员详情"]), "Text"),
				vod_year: Z.getHasRuleSplitStr(html, XYQRULE["年代详情"]),
				vod_area: Z.getHasRuleSplitStr(html, XYQRULE["地区详情"])
			};
		} catch (error$72) {
			logger.info("xpath获取海报信息失败>", error$72);
		}
		try {
			if (XYQRULE["线路列表数组规则"]) Z.pdfa(html, XYQRULE["线路列表数组规则"]).forEach((it) => {
				let linename = "";
				XYQRULE["线路标题"].split("+").forEach((v$2) => {
					let n;
					if (v$2 === "_") n = v$2;
					else n = Z.pdfh(it, v$2);
					linename = `${linename}${n}`;
				});
				tabs.push(linename);
			});
			else tabs = ["线路1"];
		} catch (error$72) {
			logger.info("XYQ获取线路失败>", error$72);
		}
		try {
			const contlist = Z.pdfa(html, XYQRULE["播放列表数组规则"]);
			for (let i$6 = 0; i$6 < contlist.length; i$6++) {
				let bfline = Z.pdfa(contlist[i$6], `body&&${XYQRULE["选集列表数组规则"]}`);
				if (bfline.length === 0) bfline = [contlist[i$6]];
				const cont = [];
				for (let j = 0; j < bfline.length; j++) {
					let contname, conturl;
					if (XYQRULE["选集标题链接是否Jsoup写法"] === "1" || XYQRULE["选集标题链接是否Jsoup写法"] === "是") {
						contname = Z.pdfh(bfline[j], XYQRULE["选集标题"] || "a&&Text");
						if (!contname) contname = j + 1;
						conturl = (XYQRULE["选集链接加前缀"] || "") + Z.pdfh(bfline[j], XYQRULE["选集链接"] || "a&&href") + (XYQRULE["选集链接加后缀"] || "");
					}
					cont.push(`${contname}$${conturl}`);
				}
				if (XYQRULE["是否反转选集序列"] === "1") cont.reverse();
				lists.push(cont.join("#"));
			}
		} catch (error$72) {
			logger.info("XYQ获取选集列表失败>", error$72);
		}
		resitem.vod_play_from = tabs.join("$$$") || "默认线路";
		resitem.vod_play_url = lists.join("$$$");
		const list = [resitem];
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
		const { wd, page } = doc;
		const XYQRULE = this.XYQRULE;
		const headers = {};
		if (XYQRULE["搜索请求头参数"]) if (XYQRULE["搜索请求头参数"].includes("#") || XYQRULE["搜索请求头参数"].includes("$")) XYQRULE["搜索请求头参数"].split("#").forEach((v$2) => {
			headers[v$2.split("$")[0]] = v$2.split("$")[1];
		});
		else headers["User-Agent"] = XYQRULE["搜索请求头参数"];
		headers["User-Agent"] = headers["User-Agent"] === "电脑" || headers["User-Agent"] === "PC_UA" ? Z.PC_UA : Z.MOBILE_UA;
		let url$1 = XYQRULE["搜索链接"].replaceAll("{wd}", wd).replaceAll("{pg}", page).replaceAll("{SearchPg}", page);
		let host = this.rule.host;
		if (host.includes("undefined") || !host) {
			host = Z.getHome(url$1);
			this.rule.host = host;
		}
		let postData;
		if (XYQRULE["POST请求数据"] !== "") {
			url$1 = url$1.split(";")[0];
			postData = XYQRULE["POST请求数据"].replaceAll("{wd}", wd).replaceAll("{pg}", page);
		}
		let html = "";
		let result;
		if (postData) try {
			result = await request({
				url: url$1,
				headers,
				method: "POST",
				data: postData
			});
			html = result.data;
		} catch {}
		else html = await this.getCode(url$1, headers);
		const list = [];
		const sslist = Z.pdfa(html, XYQRULE["搜索列表数组规则"]);
		for (let i$6 = 0; i$6 < sslist.length; i$6++) {
			const item = sslist[i$6];
			let title$2, href, img, desc$1;
			if (XYQRULE["搜索片单是否Jsoup写法"] === "1" || XYQRULE["搜索片单是否Jsoup写法"] === "是") {
				title$2 = Z.pdfh(sslist[i$6], XYQRULE["搜索片单标题"]);
				href = (XYQRULE["搜索片单链接加前缀"] || "") + Z.pdfh(sslist[i$6], XYQRULE["搜索片单链接"]) + (XYQRULE["搜索片单链接加后缀"] || "");
				img = Z.pdfh(sslist[i$6], XYQRULE["搜索片单图片"]);
				desc$1 = Z.pdfh(sslist[i$6], XYQRULE["搜索片单副标题"]);
			}
			if (XYQRULE["搜索片单是否Jsoup写法"] === "0") {
				title$2 = Z.getHasRuleSplitStr(item, XYQRULE["搜索片单标题"]);
				href = Z.getHasRuleSplitStr(item, XYQRULE["搜索片单链接"]);
				img = Z.getHasRuleSplitStr(item, XYQRULE["搜索片单图片"]);
				if (img && img.startsWith("/")) img = host + img;
			}
			if (href && title$2) list.push({
				vod_id: href,
				vod_name: title$2,
				vod_pic: img,
				vod_remarks: desc$1 || ""
			});
		}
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
		const { play } = doc || {};
		return {
			url: play,
			parse: /\.(?:m3u8|mp4|mpd|flv|mkv)/.test(play) ? 0 : 1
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
	async getCode(url$1, headers = {}) {
		let html = (await request({
			url: url$1,
			method: "GET",
			headers: Object.assign(this.rule.headers, headers)
		})).data;
		try {
			if (html.includes("检测中")) {
				const { data } = await request({
					url: `${url$1}&btwaf${html.match(/btwaf(.*?)"/)[1]}`,
					method: "GET",
					headers
				});
				html = data;
			} else if (html.includes("页面已拦截")) {} else if (html.includes("系统安全验证")) {
				const { data } = await request({
					url: url$1,
					method: "GET",
					headers
				});
				html = data;
			}
		} catch {}
		return html;
	}
};

module.exports = T3XyqAdapter;
