'use strict';
/*
 * 本文件移植自 zyfun (https://github.com/Hiram-Wong/zyfun) v3.4.7，原作者 Hiram-Wong，AGPL-3.0 许可。
 * 改动：从打包产物中还原为独立模块，网络请求、日志与工具函数改接到本项目的实现（见 ./shim.js）。
 */
const JSON5 = require('json5');
const base64 = { decode: ({ src }) => Buffer.from(String(src), 'base64').toString('utf8') };
const splitWithEscapedDelimiter = (str, delimiter) => {
	const parts = [];
	let buffer$3 = "";
	const len = str.length;
	let i$6 = 0;
	while (i$6 < len) if (str.slice(i$6, i$6 + delimiter.length) === delimiter) if (i$6 > 0 && str[i$6 - 1] === "\\") {
		buffer$3 += delimiter;
		i$6 += delimiter.length;
	} else {
		parts.push(buffer$3);
		buffer$3 = "";
		i$6 += delimiter.length;
	}
	else {
		buffer$3 += str[i$6];
		i$6++;
	}
	parts.push(buffer$3);
	for (let j = 0; j < parts.length; j++) {
		const first$1 = delimiter[0];
		parts[j] = parts[j].replaceAll(`\\${first$1}`, first$1);
	}
	return parts;
};
const customSort = (arr, order) => {
	const orderMap = /* @__PURE__ */ new Map();
	order.forEach((keyword, index$2) => {
		orderMap.set(keyword, index$2);
	});
	function compareStrings(a, b) {
		for (const [keyword, _index] of orderMap) {
			const aIndex = a.indexOf(keyword);
			const bIndex = b.indexOf(keyword);
			if (aIndex !== -1 && bIndex === -1) return -1;
			if (bIndex !== -1 && aIndex === -1) return 1;
			if (aIndex !== -1 && bIndex !== -1) return aIndex - bIndex;
		}
		return 0;
	}
	arr.sort(compareStrings);
	return arr;
};
const carryInstructionForText = (rtext, instruction, arrindex = void 0) => {
	instruction.forEach((cd) => {
		if (cd.startsWith("替换:")) {
			cd = cd.replace("替换:", "");
			splitWithEscapedDelimiter(cd, "#").forEach((cdr) => {
				const index$2 = cdr.lastIndexOf(">>");
				let [oT, nT] = [cdr.slice(0, index$2), cdr.slice(index$2 + 2)];
				if (nT === "空") nT = "";
				if (nT.includes("<序号>") && arrindex !== void 0) nT = nT.replace(/<序号>/g, `${arrindex}`);
				rtext = rtext.split(getSplitRule(oT)).join(nT);
			});
		} else if (cd === "Base64") rtext = base64.decode({ src: rtext });
	});
	return rtext;
};
const carryInstructionForArray = (array, instruction) => {
	instruction.forEach((cd) => {
		if (cd.startsWith("排序:")) {
			cd = cd.replace("排序:", "");
			const order = cd.split(">");
			array = customSort(array, order);
		} else if (cd.startsWith("不包含:")) {
			cd = cd.replace("不包含:", "");
			cd = splitWithEscapedDelimiter(cd, "#");
			array = array.filter((_) => {
				return !cd.some((v) => _.includes(v));
			});
		} else if (cd.startsWith("包含:")) {
			cd = cd.replace("包含:", "");
			cd = splitWithEscapedDelimiter(cd, "#");
			array = array.filter((_) => {
				return cd.some((v) => _.includes(v));
			});
		} else if (cd.startsWith("不含序号:")) {
			cd = cd.replace("不含序号:", "");
			cd = splitWithEscapedDelimiter(cd, "#");
			array = array.filter((_, i$6) => {
				return !cd.some((v) => {
					if (!Number.isNaN(Number(v))) {
						v = Number(v);
						return v === i$6;
					} else if (/^\d*-\d*$/.test(v)) {
						const [s$2, e] = v.split("-");
						return i$6 >= s$2 && i$6 <= e;
					}
					return false;
				});
			});
		} else if (cd.startsWith("含序号:")) {
			cd = cd.replace("含序号:", "");
			cd = splitWithEscapedDelimiter(cd, "#");
			array = array.filter((_, i$6) => {
				return cd.some((v) => {
					if (!Number.isNaN(Number(v))) return Number(v) === i$6;
					else if (/^\d*-\d*$/.test(v)) {
						const [s$2, e] = v.split("-");
						return i$6 >= s$2 && i$6 <= e;
					}
					return false;
				});
			});
		}
	});
	return array;
};
const getInstructionAndClear = (str) => {
	const instruction = splitWithEscapedDelimiter(str, "[").map((v, _i) => {
		return splitWithEscapedDelimiter(v, "]")[0].replaceAll("\\&", "&");
	});
	str = instruction.shift();
	if (/^Base64\((.*?)\)$/.test(str)) {
		str = RegExp.$1;
		instruction.push("Base64");
	}
	return [str, instruction];
};
const getSplitRule = (rule) => {
	if (rule.includes("*") && !rule.includes("\\*")) return new RegExp(rule.replace(/[.+?^${}()|[\]]/g, "\\$&").replace("*", ".*?"));
	return rule;
};
const getSplitStr = (text$2, rule, host = "") => {
	if (!rule) return "";
	const rules = splitWithEscapedDelimiter(rule, "+");
	let res = "";
	rules.forEach((r) => {
		if (!r.includes("&&")) {
			res += r;
			return;
		}
		let [rulec, instruction] = getInstructionAndClear(r);
		if (!rulec.includes("&&")) return null;
		rulec = dealWithRule(rulec);
		const rindex = Number(rulec[0]);
		const lindex = Number(rulec[1]);
		if (!Number.isNaN(rindex) && !Number.isNaN(lindex)) res += carryInstructionForText(text$2.slice(rindex, lindex), instruction);
		else {
			const rtext = (text$2.split(getSplitRule(rulec[0]))[1] || "").split(getSplitRule(rulec[1]))[0] || "";
			res += carryInstructionForText(rtext, instruction);
		}
	});
	if (host && !res.startsWith("http") && res) res = host + res;
	return res;
};
const dealWithRule = (rule) => {
	return splitWithEscapedDelimiter(rule, "&&");
};
const getHasRuleSplitStr = (text$2, rule, host = "", complete = false) => {
	if (!rule) return "";
	const rules = splitWithEscapedDelimiter(rule, "+");
	let res = "";
	for (const r of rules) {
		if (!r.includes("&&")) {
			res += r;
			continue;
		}
		let [rulec, instruction] = getInstructionAndClear(r);
		if (!rulec.includes("&&")) return null;
		rulec = dealWithRule(rulec);
		const rindex = Number(rulec[0]);
		const lindex = Number(rulec[1]);
		if (!Number.isNaN(rindex) && !Number.isNaN(lindex)) res += carryInstructionForText(text$2.slice(rindex, lindex), instruction);
		else {
			const rrule = getSplitRule(rulec[0]);
			const rtext = text$2.split(rrule);
			const fix = typeof rrule === "string" ? rrule : "";
			if (rtext.length < 2) return null;
			const lrule = getSplitRule(rulec[1]);
			let ltext;
			for (let i$6 = 1; i$6 < rtext.length; i$6++) {
				ltext = (rtext[i$6] + fix).split(lrule);
				if (ltext.length > 1) break;
			}
			if (ltext.length === 1) ltext = [rtext[1]];
			if (complete && ltext.length < 2) return null;
			res += carryInstructionForText(ltext[0], instruction);
		}
	}
	if (host && !res.startsWith("http") && res) res = host + res;
	return res;
};
const getSplitArray = (text$2, rule, complete = false) => {
	if (!rule) return [];
	let [rulec, instruction] = getInstructionAndClear(rule);
	rulec = dealWithRule(rulec);
	const res = [];
	const arr = text$2.split(getSplitRule(rulec[0]));
	arr.shift();
	arr.forEach((rtext, i$6) => {
		const stext = rtext.split(getSplitRule(rulec[1]));
		if (complete && stext[0] === rtext) return;
		res.push(carryInstructionForText(stext[0], instruction, i$6));
	});
	return carryInstructionForArray(res, instruction);
};
const splitAndMapToStr = (text$2, rule, strRule) => {
	return getSplitArray(text$2, rule).map((v) => getHasRuleSplitStr(v, strRule)).filter((v) => v !== null);
};
const isParseJson = (inputText, arrrule) => {
	const trimmedText = inputText.trim();
	return (trimmedText.startsWith("{") && trimmedText.endsWith("}") || trimmedText.startsWith("[") && trimmedText.endsWith("]")) && !arrrule.includes("&&");
};
const toPath = (value) => {
	if (typeof value !== "string") return [];
	const pathSegments = [];
	let buffer$3 = "";
	let inBrackets = false;
	let escapeCharacter = false;
	for (const char of value) if (escapeCharacter) {
		buffer$3 += char;
		escapeCharacter = false;
	} else if (char === "\\") escapeCharacter = true;
	else if (char === "." && !inBrackets) {
		pathSegments.push(buffer$3);
		buffer$3 = "";
	} else if (char === "[") inBrackets = true;
	else if (char === "]") inBrackets = false;
	else buffer$3 += char;
	if (buffer$3) pathSegments.push(buffer$3);
	return pathSegments;
};
const getJson = (obj, path$14) => {
	if (!obj) return void 0;
	return (Array.isArray(path$14) ? path$14 : toPath(path$14)).reduce((currentObject, key$3) => currentObject && typeof currentObject === "object" ? currentObject[key$3] : void 0, obj);
};
const getJsonArray = (json, rule) => {
	if (!rule || !json) return [];
	try {
		return getJson(typeof json === "string" ? JSON5.parse(json) : json, rule);
	} catch {
		return [];
	}
};
const getJsonStr = (json, rule) => {
	if (!rule || !json) return "";
	try {
		const parsedJson = typeof json === "string" ? JSON5.parse(json) : json;
		return splitWithEscapedDelimiter(rule, "+").reduce((result, part) => {
			if (part.startsWith("\"") && part.endsWith("\"") || part.startsWith("'") && part.endsWith("'")) return result + part.slice(1, -1);
			else {
				const [ruleCondition, instructions] = getInstructionAndClear(part);
				return result + carryInstructionForText(String(getJson(parsedJson, ruleCondition)), instructions);
			}
		}, "");
	} catch {
		return "";
	}
};

module.exports = { getSplitStr, getHasRuleSplitStr, getSplitArray, getJsonArray, getJsonStr, splitWithEscapedDelimiter };
