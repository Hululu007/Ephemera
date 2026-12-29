'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const CHANNELS = ['search:result', 'search:progress', 'search:done', 'log:line', 'lib:changed', 'download:update', 'win:state', 'boss:hide', 'catalog:changed', 'museum:changed', 'lan:changed', 'sources:item', 'sources:known', 'sources:done'];

contextBridge.exposeInMainWorld('ephemera', {
  invoke: (name, ...args) => ipcRenderer.invoke('api', name, ...args),
  on: (channel, cb) => {
    if (!CHANNELS.includes(channel)) return () => {};
    const fn = (_e, data) => { cb(data); };
    ipcRenderer.on(channel, fn);
    return () => ipcRenderer.removeListener(channel, fn);
  },
  // 拖进窗口的文件在磁盘上的路径
  pathOf: (file) => { try { return webUtils.getPathForFile(file); } catch { return ''; } },
  platform: process.platform,
});
