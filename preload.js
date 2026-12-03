'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('hud', {
  onState: (cb) => ipcRenderer.on('state', (_e, s) => cb(s)),
  onEmblems: (cb) => ipcRenderer.on('emblems', (_e, m) => cb(m)),
  onFrames: (cb) => ipcRenderer.on('frames', (_e, m) => cb(m)),
  ready: () => ipcRenderer.send('ready'),
  embedPage: (i) => ipcRenderer.send('hud:embedPage', i),
  toggleHud: () => ipcRenderer.send('hud:toggle'),
  onToggleState: (cb) => ipcRenderer.on('toggle:state', (_e, v) => cb(v)),
  // uygulama penceresi (şampiyon seçimi + profil)
  onApp: (cb) => ipcRenderer.on('app:cs', (_e, s) => cb(s)),
  onTab: (cb) => ipcRenderer.on('app:tab', (_e, t) => cb(t)),
  appReady: () => ipcRenderer.send('app:ready'),
  searchProfile: (q) => ipcRenderer.invoke('profile:search', q),
  matchDetail: (a) => ipcRenderer.invoke('match:detail', a),
  moreMatches: (m) => ipcRenderer.invoke('profile:more', m),
  mmr: (a) => ipcRenderer.invoke('profile:mmr', a),
  metaTier: (a) => ipcRenderer.invoke('meta:tier', a),
  liveGame: (a) => ipcRenderer.invoke('profile:live', a),
  watchLive: (a) => ipcRenderer.invoke('profile:watch', a),
  unwatch: () => ipcRenderer.send('profile:unwatch'),
  tabNow: (t) => ipcRenderer.send('app:tabnow', t),
  pastRanks: (a) => ipcRenderer.invoke('hud:past', a),
  openProfile: (rid) => ipcRenderer.send('hud:openprofile', rid),
  onOpenProfile: (cb) => ipcRenderer.on('app:openprofile', (_e, a) => cb(a)),
  cachedProfile: (q) => ipcRenderer.invoke('profile:cached', q),
  profileExtras: (a) => ipcRenderer.invoke('profile:extras', a),
  champRanks: (a) => ipcRenderer.invoke('profile:champRanks', a),
  lobby: (a) => ipcRenderer.invoke('profile:lobby', a),
  suggest: (a) => ipcRenderer.invoke('profile:suggest', a),
  defaultRegion: () => ipcRenderer.invoke('app:region'),
  accounts: {
    list: () => ipcRenderer.invoke('accounts:list'),
    add: (a) => ipcRenderer.invoke('accounts:add', a),
    remove: (k) => ipcRenderer.invoke('accounts:remove', k),
    main: (k) => ipcRenderer.invoke('accounts:main', k)
  },
  win: (cmd) => ipcRenderer.send('win:cmd', cmd),
  onWinState: (cb) => ipcRenderer.on('win:state', (_e, s) => cb(s)),
  onRuneMeta: (cb) => ipcRenderer.on('app:runemeta', (_e, m) => cb(m)),
  applyRunes: (a) => ipcRenderer.invoke('runes:apply', a),
  applyItems: () => ipcRenderer.invoke('items:apply'),
  setConfig: (key, value) => ipcRenderer.invoke('cfg:set', { key, value }),
  getConfig: () => ipcRenderer.invoke('cfg:all'),
  setHotkey: (key, accel) => ipcRenderer.invoke('cfg:hotkey', { key, accel }),
  action: (a) => ipcRenderer.invoke('app:action', a)
});
