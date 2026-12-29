'use strict';
/*
 * 本文件移植自 zyfun (https://github.com/Hiram-Wong/zyfun) v3.4.7，原作者 Hiram-Wong，AGPL-3.0 许可。
 * 改动：从打包产物中还原为独立模块，网络请求、日志与工具函数改接到本项目的实现（见 ./shim.js）。
 */
const { Z, request, logger: mkLogger } = require('./shim');
const logger = mkLogger('appys');
var lienName = {
	bfzym3u8: "暴风",
	"1080zyk": "优质",
	kuaikan: "快看",
	lzm3u8: "量子",
	ffm3u8: "非凡",
	haiwaikan: "海外看",
	gsm3u8: "光速",
	zuidam3u8: "最大",
	bjm3u8: "八戒",
	snm3u8: "索尼",
	wolong: "卧龙",
	xlm3u8: "新浪",
	yhm3u8: "樱花",
	tkm3u8: "天空",
	jsm3u8: "极速",
	wjm3u8: "无尽",
	sdm3u8: "闪电",
	kcm3u8: "快车",
	jinyingm3u8: "金鹰",
	fsm3u8: "飞速",
	tpm3u8: "淘片",
	lem3u8: "鱼乐",
	dbm3u8: "百度",
	tomm3u8: "番茄",
	ukm3u8: "U酷",
	ikm3u8: "爱坤",
	hnzym3u8: "红牛资源",
	hnm3u8: "红牛",
	"68zy_m3u8": "68",
	kdm3u8: "酷点",
	bdxm3u8: "北斗星",
	qhm3u8: "奇虎",
	hhm3u8: "豪华",
	kbm3u8: "快播"
};
var T3AppYsV2Adapter = class {
	api = "";
	type = 1;
	parseApis = {};
	categories = [];
	randomPrefix = "";
	constructor(source) {
		const ext$1 = source.ext;
		this.type = ext$1.includes(".vod") ? 1 : 2;
		this.api = ext$1.endsWith("/") ? ext$1.replace(/\/$/, "") : ext$1;
		this.categories = source.categories;
		this.randomPrefix = `${Date.now() / 1e3}Prefix:`;
	}
	async init() {}
	async home() {
		const { data: resp } = await request({
			url: Z.buildUrl(this.api, this.type === 1 ? "/types" : "/nav"),
			method: "GET"
		});
		const srcList = this.type === 1 ? resp?.data?.typelist || resp?.data?.list : resp?.list || resp?.data;
		const rawList = Array.isArray(srcList) ? srcList : [];
		const keyMap = new Map([
			["class", "类型"],
			["area", "地区"],
			["lang", "语言"],
			["year", "年份"],
			["by", "排序"]
		]);
		const classes = rawList.map((item) => ({
			type_id: String(item.type_id ?? "").trim(),
			type_name: item.type_name?.toString().trim() ?? ""
		})).filter((item, index$1, self$1) => item.type_id && item.type_name && !this.categories?.includes(item.type_name) && self$1.findIndex((other) => other.type_id === item.type_id) === index$1);
		const classIds = classes.map((item) => item.type_id);
		return {
			class: classes,
			filters: rawList.reduce((acc, item) => {
				const rawFiltersObj = item?.type_extend || {};
				const rawKey = String(item?.type_id);
				acc[rawKey] = Object.entries(rawFiltersObj).filter(([k, v$2]) => keyMap.has(k) && v$2 && classIds.includes(rawKey)).map(([k, v$2]) => ({
					key: k,
					name: keyMap.get(k),
					value: [{
						n: "全部",
						v: ""
					}, ...v$2.split(",").filter(Boolean).map((v$3) => ({
						n: v$3,
						v: v$3
					}))]
				}));
				return acc;
			}, {})
		};
	}
	async homeVod() {
		const { data: resp } = await request({
			url: Z.buildUrl(this.api, this.type === 1 ? "/vodPhbAll" : "/index_video"),
			method: "GET"
		});
		const srcList = this.type === 1 ? resp?.data?.list : resp?.list || resp?.data;
		const videos = (Array.isArray(srcList) ? srcList : []).flatMap((it) => {
			return this.type === 1 ? it.vod_list || [] : it.vlist || [];
		}).filter((v$2) => v$2.vod_id).map((v$2) => ({
			vod_id: String(v$2.vod_id ?? ""),
			vod_name: v$2.vod_name ?? "",
			vod_pic: this.fixPic(v$2.vod_pic),
			vod_remarks: v$2.vod_remarks ?? "",
			vod_blurb: (v$2.vod_blurb || v$2.vod_content || "").trim(),
			vod_tag: [
				"action",
				"file",
				"folder"
			].includes(v$2.vod_tag || "file") ? v$2.vod_tag : "file"
		}));
		return {
			page: 1,
			pagecount: videos.length ? 1 : 0,
			total: videos.length,
			list: videos
		};
	}
	async category(doc) {
		const { page, tid, extend: fl = {} } = doc || {};
		const f$2 = `class=${fl.class || ""}&area=${fl.area || ""}&lang=${fl.lang || ""}&letter=${fl.letter || ""}&year=${fl.year || ""}&by=${fl.by || ""}`;
		const { data: resp } = await request({
			url: Z.buildUrl(this.api, this.type === 1 ? `?tid=${tid}&page=${page}&${f$2}` : `/video?tid=${tid}&pg=${page}&${f$2}`),
			method: "GET"
		});
		const srcList = this.type === 1 ? resp?.data?.list : resp?.list || resp?.data;
		const rawTotal = this.type === 1 ? resp?.data?.total : resp?.total;
		const rawPage = this.type === 1 ? resp?.data?.page : resp?.page;
		const rawLimit = this.type === 1 ? resp?.data?.limit : resp?.limit;
		const videos = (Array.isArray(srcList) ? srcList : []).filter((v$2) => v$2.vod_id).map((v$2) => ({
			vod_id: String((v$2.vod_id || this.randomPrefix + v$2.vod_name) ?? ""),
			vod_name: v$2.vod_name ?? "",
			vod_pic: this.fixPic(v$2.vod_pic),
			vod_remarks: v$2.vod_remarks ?? "",
			vod_blurb: (v$2.vod_blurb || v$2.vod_content || "").trim(),
			vod_tag: [
				"action",
				"file",
				"folder"
			].includes(v$2.vod_tag || "file") ? v$2.vod_tag : "file"
		}));
		const pagecurrent = Number(rawPage) || page;
		const total = Number(rawTotal) || 0;
		return {
			page: pagecurrent,
			pagecount: Number(total) ? Number(rawLimit) ? Math.ceil(total / Number(rawLimit)) : videos.length : 0,
			total,
			list: videos
		};
	}
	async detail(doc) {
		const { ids } = doc;
		const idsArray = ids.split(",");
		const realIds = await Promise.all(idsArray.map(async (rawId) => {
			if (!rawId.startsWith(this.randomPrefix)) return rawId;
			const wd = rawId.replace(this.randomPrefix, "");
			const { data: resp } = await request({
				url: this.type === 1 ? `${this.api}?wd=${wd}` : `${this.api}/search?text=${wd}`,
				method: "GET"
			});
			return (this.type === 1 ? resp.data?.list : resp.list || resp.data)?.[0]?.vod_id || rawId;
		}));
		const srcList = await Promise.all(realIds.map(async (id) => {
			const { data: resp } = await request({
				url: Z.buildUrl(this.api, this.type === 1 ? `/detail?vod_id=${id}` : `/video_detail?id=${id}`),
				method: "GET"
			});
			return resp?.data?.vod_info || resp?.data;
		}));
		const videos = (Array.isArray(srcList) ? srcList : []).map((v$2, i$6) => {
			const episodes = this.type === 1 ? v$2.vod_play_list : v$2.vod_url_with_player;
			const episodeList = Array.isArray(episodes) ? episodes : [];
			const playMap = {};
			const parseApis = /* @__PURE__ */ new Map();
			episodeList.forEach((ep) => {
				const from$3 = this.type === 1 ? ep.player_info?.from || ep.player_info?.show || ep.from || ep.show : ep.code || ep.name;
				if (!from$3) return;
				if (!playMap[from$3]) playMap[from$3] = [];
				playMap[from$3].push(ep.url);
				if (ep.parse_api) {
					const flag = lienName[from$3] || from$3;
					parseApis.set(flag, ep.parse_api);
				}
			});
			if (parseApis.size) this.parseApis = Object.fromEntries(parseApis);
			const sortOrder = {
				bfzym3u8: 1,
				"1080zyk": 2,
				kuaikan: 3,
				lzm3u8: 4,
				ffm3u8: 5,
				snm3u8: 6,
				qhm3u8: 7
			};
			const valid$4 = Object.entries(playMap).map(([key, urls]) => ({
				flag: lienName[key] || key,
				url: urls,
				sort: sortOrder[key] || 8
			})).sort((a, b) => a.sort - b.sort).filter(({ flag }) => flag && !flag.includes("undefined"));
			const playFrom = valid$4.map((v$3) => v$3.flag);
			const playUrl = valid$4.map((v$3) => v$3.url);
			if (playFrom.length) v$2.vod_play_from = playFrom.join("$$$");
			if (playUrl.length) v$2.vod_play_url = playUrl.join("$$$");
			return {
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
			};
		}).filter((v$2) => v$2.vod_id);
		return {
			page: 1,
			pagecount: videos.length ? 1 : 0,
			total: videos.length,
			list: videos
		};
	}
	async search(doc) {
		const { wd, page } = doc || {};
		const { data: resp } = await request({
			url: Z.buildUrl(this.api, this.type === 1 ? `?wd=${wd}&page=${page}` : `/search?text=${wd}&pg=${page}`),
			method: "GET"
		});
		const srcList = this.type === 1 ? resp?.data?.list : resp?.list || resp?.data;
		const rawTotal = this.type === 1 ? resp?.data?.total : resp?.total;
		const rawPage = this.type === 1 ? resp?.data?.page : resp?.page;
		const rawLimit = this.type === 1 ? resp?.data?.limit : resp?.limit;
		const videos = (Array.isArray(srcList) ? srcList : []).map((v$2) => ({
			vod_id: String(v$2.vod_id ?? ""),
			vod_name: v$2.vod_name ?? "",
			vod_pic: this.fixPic(v$2.vod_pic),
			vod_remarks: v$2.vod_remarks ?? "",
			vod_blurb: (v$2.vod_blurb || v$2.vod_content || "").trim(),
			vod_tag: [
				"action",
				"file",
				"folder"
			].includes(v$2.vod_tag || "file") ? v$2.vod_tag : "file"
		})).filter((v$2) => v$2.vod_id);
		const pagecurrent = Number(rawPage) || page;
		const total = Number(rawTotal) || 0;
		return {
			page: pagecurrent,
			pagecount: Number(total) ? Number(rawLimit) ? Math.ceil(total / Number(rawLimit)) : videos.length : 0,
			total,
			list: videos
		};
	}
	async play(doc) {
		const { play, flag } = doc;
		return {
			url: this.parseApis?.[flag] && !/\.(?:m3u8|mp4|mpd|flv|mkv)/i.test(play) ? this.parseApis[flag] + play : play,
			parse: +!/\.(?:m3u8|mp4|mpd|flv|mkv)$/i.test(play)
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
	fixPic(pic) {
		if (pic.startsWith("http")) return pic;
		if (pic.startsWith("//")) return `https:${pic}`;
		if (pic.startsWith("/")) return Z.getHome(this.api) + pic;
		return `${Z.getHome(this.api)}/${pic}`;
	}
};

module.exports = T3AppYsV2Adapter;
