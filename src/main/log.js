'use strict';
// 运行日志（环形缓冲），设置页可查看，方便排查源的问题
const { EventEmitter } = require('events');

const MAX = 1500;
const lines = [];
const bus = new EventEmitter();

function add(level, tag, msg) {
  const item = { t: Date.now(), level, tag: tag || '', msg: String(msg ?? '') };
  lines.push(item);
  if (lines.length > MAX) lines.splice(0, lines.length - MAX);
  bus.emit('line', item);
  if (process.env.TVBOX_DEBUG) console.log(`[${level}] ${tag} ${item.msg}`);
}

module.exports = {
  info: (tag, msg) => add('info', tag, msg),
  warn: (tag, msg) => add('warn', tag, msg),
  error: (tag, msg) => add('error', tag, msg),
  add,
  all: () => lines.slice(),
  clear: () => { lines.length = 0; },
  bus,
};
