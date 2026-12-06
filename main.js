'use strict';
// HMC LoL HUD — ana süreç
// Maç içinde: herkesin rankı, son maçları ve takım analizi (kısayolla açılır).
// Maç sonunda: skor tablosu, kendi istatistiklerin ve olaylar (otomatik açılır).

const { app, BrowserWindow, globalShortcut, screen, ipcMain, Tray, Menu, nativeImage, shell, Notification, clipboard, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const live = require('./lib/live');
const ddragon = require('./lib/ddragon');
const RiotApi = require('./lib/riot');
const Scout = require('./lib/scout');
const { buildModel, playerKey } = require('./lib/model');
const { buildScout, TIER_TR } = require('./lib/scoutModel');
const { fetchProfile, buildProfile, fmtTeams } = require('./lib/profile');
const { fetchMatchBuild, fetchUggSoloRank, fetchOtpList, fetchOtpMatches, fetchLiveGame, fetchChampRanks, fetchUggSeasonChamps, fetchUggProfile, fetchUggLp, fetchUggMatch, fetchUggMatchPage, suggestPlayers } = require('./lib/ugg');
const { fetchPastRanks, peaksOf } = require('./lib/opgg');
const seasonChampsFor = (name, tag, region) => Promise.race([fetchUggSeasonChamps(name, tag, region), new Promise((r) => setTimeout(() => r([]), 9000))]).catch(() => []);
const pastRanksFor = (name, tag, region) => Promise.race([fetchPastRanks(name, tag, region), new Promise((r) => setTimeout(() => r([]), 9000))]).catch(() => []);
const { Lcu, LcuProvider, RiotProvider } = require('./lib/lcu');
const log = require('./lib/log');
const emblems = require('./lib/emblems');
const frames = require('./lib/frames');
const Runes = require('./lib/runes');
const { Updater } = require('./lib/updater');
const installer = require('./lib/installer');
const mmr = require('./lib/mmr');
const { fetchTierList } = require('./lib/meta');
const { counterItems, matchupPage } = require('./lib/karsi');
const { KeyWatch } = require('./lib/keywatch');
const { DiscordPresence } = require('./lib/discord');
const { spawn } = require('child_process');
const PKG = require('./package.json');
const APP_NAME = PKG.productName;
let updater = null;
let updateInfo = null;
let emblemMap = {};
let frameMap = {};

const MOCK = process.argv.includes('--mock') || process.argv.includes('--mock-son') || process.argv.includes('--mock-secim');
const MOCK_END = process.argv.includes('--mock-son');
const MOCK_CS = process.argv.includes('--mock-secim');
const PAGES = {
  oyun: ['oyuncular'], // maçta yalnızca rankların göründüğü oyuncu sayfası
  son: ['skor', 'oyuncular', 'takim', 'ben', 'olaylar']
};

const DEFAULT_CONFIG = {
  kisayollar: {
    hudAcKapat: 'F7',
    sonrakiSayfa: 'F8',
    oncekiSayfa: 'Shift+F8',
    ayarlariYenile: 'Ctrl+Shift+F7'
  },
  riotApiKey: '',
  lolKlasoru: '',
  platform: 'tr1',
  bolge: 'europe',
  sonMacSayisi: 20,
  secimdeAc: true,
  secimBitinceKapat: true, runOnerileri: true, counterOnerileri: true, yasakOnerisi: true, otomatikAktar: true, rakibeGoreEsya: true, windowsIleBaslat: false, otomatikGuncelle: true, acilisAnimasyonu: true, masaustuKisayolu: true, acilistaPencere: true, animasyonlariAzalt: false, discordDurum: false, discordClientId: '',
  dil: 'tr_TR',
  olcek: 1,
  ustBosluk: 60,
  oyunBaslayincaAc: false,
  macSonuOtomatikAc: true,
  yuklemeEkranindaBaslat: true,
  oyundaKoseTusu: true,
  oyundaTusIzle: true,
  yenilemeMs: 1000,
  gizliykenBellekBosalt: true,
  donanimHizlandirma: false,
  apiLimit: { saniye: 20, ikiDakika: 100 }
};

// ---------- ayarlar ----------
function configDir() {
  if (process.env.PORTABLE_EXECUTABLE_DIR) return process.env.PORTABLE_EXECUTABLE_DIR;
  if (app.isPackaged) return path.dirname(process.execPath);
  return __dirname;
}
const CONFIG_PATH = path.join(configDir(), 'config.json');

function readUserConfig() {
  return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8').replace(/^﻿/, ''));
}

function loadConfig() {
  let user = {};
  try {
    user = readUserConfig();
  } catch (e) {
    if (e.code === 'ENOENT') {
      try { fs.writeFileSync(CONFIG_PATH, JSON.stringify(DEFAULT_CONFIG, null, 2), 'utf8'); } catch (_) {}
    } else {
      notify('config.json okunamadı', 'Dosyada yazım hatası var, varsayılan ayarlar kullanılıyor.');
    }
  }
  return {
    ...DEFAULT_CONFIG,
    ...user,
    kisayollar: { ...DEFAULT_CONFIG.kisayollar, ...(user.kisayollar || {}) },
    apiLimit: { ...DEFAULT_CONFIG.apiLimit, ...(user.apiLimit || {}) }
  };
}

function saveConfigKey(k, v) {
  let user;
  try { user = readUserConfig(); } catch (_) { user = { ...DEFAULT_CONFIG }; }
  user[k] = v;
  config[k] = v;
  try { fs.writeFileSync(CONFIG_PATH, JSON.stringify(user, null, 2), 'utf8'); } catch (e) { log('config.json yazılamadı: ' + e.message); }
}

function saveKey(key) {
  let user;
  try { user = readUserConfig(); } catch (_) { user = { ...DEFAULT_CONFIG }; }
  user.riotApiKey = key;
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(user, null, 2), 'utf8');
}

// ---------- durum ----------
let config = DEFAULT_CONFIG;
let win = null;
let tray = null;
let visible = false;
let mode = 'bekleniyor'; // bekleniyor | yukleniyor | oyunda | macsonu
const pageIdx = { oyun: 0, son: 0 };
let staticData = null;
let api = null;
let scout = null;
let lcu = null;
let lcuProv = null;
let provider = null;
let lcuOk = false;
let lastLcuCheck = 0;
let roster = null;
let sig = null;
let liveData = null; // son canlı veri (maç sonu özeti için de tutulur)
let meInfo = { riotId: '', puuid: '' };
let lastSpectator = 0;
let pushTimer = null;
let appWin = null;
let csScout = null;
let csState = { active: false };
let csSig = null;
let csAutoOpened = false;
// şampiyon seçimindeki yasaklar: maç içinde "main'i yasaklandı" etiketi için (seçimden sonra en fazla 25 dk)
let lastBans = { keys: [], at: 0 };
const recentBans = () => (Date.now() - lastBans.at < 25 * 60e3 ? new Set(lastBans.keys) : null);
let csPositions = {};
let queueName = '';
let csTimer = null;
let runes = null;
let csRunes = { key: '', pages: [], build: null, loading: false };
const csMatch = new Map(); // "benimŞampiyon:rol" → eşleşme haritası | 'yukleniyor' | null
let csBans = { key: '', list: null, loading: false };
let csAuto = { key: '', status: null };
const csCounters = new Map(); // "rakipKey:rol" → {list} | 'yukleniyor' | null
let lastRunePages = [];
let lastRuneChamp = null;

const ME_FILE = () => path.join(app.getPath('userData'), 'ben.json');
function loadMe() { try { meInfo = JSON.parse(fs.readFileSync(ME_FILE(), 'utf8')); } catch (_) {} }
function saveMe() { try { fs.writeFileSync(ME_FILE(), JSON.stringify(meInfo)); } catch (_) {} }

function notify(title, body) {
  try { if (Notification.isSupported()) new Notification({ title: `${APP_NAME} — ${title}`, body }).show(); } catch (_) {}
}

// ---------- pencere ----------
function createWindow() {
  // Pencere sadece HUD'un kapladığı alan kadar (tam ekran değil): daha az bellek
  const d = screen.getPrimaryDisplay().bounds;
  const zoom = Number(config.olcek) || 1;
  const width = Math.min(d.width, Math.ceil(1540 * zoom));
  win = new BrowserWindow({
    x: d.x + Math.round((d.width - width) / 2), y: d.y, width, height: d.height,
    transparent: true,
    backgroundColor: '#00000000',
    frame: false,
    resizable: false,
    movable: false,
    focusable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setIgnoreMouseEvents(true);
  win.setVisibleOnAllWorkspaces(true);
  win.loadFile(path.join(__dirname, 'src', 'index.html'));
  win.webContents.on('did-finish-load', () => {
    if (!win) return;
    win.webContents.setZoomFactor(Number(config.olcek) || 1);
    win.webContents.send('emblems', emblemMap);
    win.webContents.send('frames', frameMap);
    push();
    revealWindow();
  });
  win.on('closed', () => { win = null; });
}

// HUD kapalıyken pencere tamamen kapatılır (bellek boşalır), açılınca yeniden oluşturulur.
// Oyunda sol üst köşede küçük HMC tuşu: oyun penceresi öndeyken kısayollar oyuna takılabildiği için fareyle aç/kapat
let toggleWin = null;
// Oyunun üstündeki panel şimdilik kapalı (config.oyunIciPanel: true ile geri açılır); her şey uygulama penceresindeki Canlı maç sekmesinde
const HUD_ON = () => !!(config && config.oyunIciPanel === true);
function ensureToggle(show) {
  if (!show || !HUD_ON() || config.oyundaKoseTusu === false) { if (toggleWin) { try { toggleWin.destroy(); } catch (_) {} toggleWin = null; } return; }
  if (toggleWin) return;
  const d = screen.getPrimaryDisplay().bounds;
  toggleWin = new BrowserWindow({
    x: d.x + 8, y: d.y + 8, width: 40, height: 40, transparent: true, backgroundColor: '#00000000', frame: false, resizable: false, movable: false,
    focusable: false, skipTaskbar: true, alwaysOnTop: true, hasShadow: false, show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false }
  });
  toggleWin.setAlwaysOnTop(true, 'screen-saver');
  toggleWin.loadFile(path.join(__dirname, 'src', 'toggle.html'));
  toggleWin.webContents.on('did-finish-load', () => { if (toggleWin) { toggleWin.showInactive(); toggleWin.webContents.send('toggle:state', visible); } });
  toggleWin.on('closed', () => { toggleWin = null; });
}
ipcMain.on('hud:toggle', () => { log('Köşedeki HMC tuşuna tıklandı'); setVisible(!visible); });
let autoShown = false;
// maç sırasında panel tuşu (oyun kısayolları engellediği için): yalnızca o tuşa bakılır
const keyWatch = new KeyWatch((m) => log(m));
const hotAt = {};
// aynı basış hem Windows kısayolundan hem izleyiciden gelirse bir kez işlensin
function fireHotkey(id, src) {
  if (Date.now() - (hotAt[id] || 0) < 250) return;
  hotAt[id] = Date.now();
  log(`Tuş basıldı (${src}): ${id}`);
  try {
    if (id === 'hud') setVisible(!visible);
    else if (id === 'sonraki') { if (visible) changePage(1); }
    else if (id === 'onceki') { if (visible) changePage(-1); }
  } catch (e) { log('Tuş hatası: ' + e.message); }
}
function updateKeyWatch() {
  const inMatch = mode === 'yukleniyor' || mode === 'oyunda' || mode === 'macsonu';
  const k = (config && config.kisayollar) || {};
  if (inMatch && HUD_ON() && config.oyundaTusIzle !== false) keyWatch.start([{ id: 'hud', acc: k.hudAcKapat }, { id: 'sonraki', acc: k.sonrakiSayfa }, { id: 'onceki', acc: k.oncekiSayfa }].filter((x) => x.acc), (id) => fireHotkey(id, 'maç içi'));
  else keyWatch.stop();
}
function setVisible(v) {
  if (!HUD_ON()) { visible = false; if (win) { try { win.destroy(); } catch (_) {} win = null; } return; }
  if (!v) autoShown = false;
  const caller = (new Error().stack || '').split('\n').slice(2, 4).map((l) => l.trim().replace(/^at /, '').replace(/\(.*[\\/]/, '(')).join(' < ');
  log(`Oyun içi panel ${v ? 'açılıyor' : 'kapanıyor'} (pencere ${win ? 'var' : 'yok'}, durum: ${mode}) ← ${caller}`);
  visible = v;
  if (v) {
    if (!win) createWindow();
    else { revealWindow(); push(); }
  } else if (win) {
    if (config.gizliykenBellekBosalt) { win.destroy(); win = null; } else win.hide();
  }
  updateTray();
  if (toggleWin) { try { toggleWin.webContents.send('toggle:state', visible); toggleWin.moveTop(); } catch (_) {} }
}

function revealWindow() {
  if (!win || !visible) return;
  win.showInactive();
  win.setAlwaysOnTop(true, 'screen-saver');
}

const pageSet = () => (mode === 'macsonu' ? 'son' : 'oyun');

// Uygulama penceresindeki "Canlı maç" sekmesi (oyun içi panelin aynısı, gömülü)
function embedFrames() {
  if (!appWin || appWin.isDestroyed()) return [];
  try { return appWin.webContents.mainFrame.frames.filter((f) => f && !f.isDestroyed?.() && String(f.url || '').includes('index.html')); } catch (_) { return []; }
}
function sendEmbed(ch, data) { for (const f of embedFrames()) { try { f.send(ch, data); } catch (_) {} } }
function push() {
  const hudOn = !!(win && visible);
  const emb = embedFrames().length > 0;
  if (!hudOn && !emb) return;
  if (watch && (mode === 'bekleniyor' || MOCK)) {
    applyUggRanks(watch.roster, watchScout, watch.ranks);
    const players = buildScout(watch.roster, watchScout, staticData, { enabled: true, bans: [] });
    const meta = runes && runes.meta;
    const by = {}; for (const p of watch.roster) by[p.key] = p;
    for (const t of players.teams || []) for (const p of t.players || []) {
      const src = by[p.key]; if (!src) continue;
      p.focus = !!src.focus;
      const n = (src._u.cw || 0) + (src._u.cl || 0);
      if (n && !(p.onChamp && p.onChamp.games)) p.onChamp = { games: n, wr: Math.round((src._u.cw / n) * 100), noKda: true, season: true };
      const ks = meta && src._u.ks ? meta.perks[src._u.ks] : null;
      const ksD = !ks && src._u.ks && staticData && staticData.runes && staticData.runes[src._u.ks] ? { name: staticData.runes[src._u.ks].name || '', icon: staticData.runeIcon(src._u.ks) } : null;
      if (ks || ksD) p.rune = { name: (ks || ksD).name, icon: (ks || ksD).icon, sub: '', subIcon: null };
    }
    for (const t of players.teams || []) t.mine = false;
    for (const t of players.teams || []) t.label = t.players.some((x) => x.focus) ? `${watch.who.split('#')[0]} takımı` : 'Rakip takım';
    const payload = { mode: 'oyunda', page: 'oyuncular', pages: ['oyuncular'], players, post: null, clock: fmtClock(watch.secs + (Date.now() - watch.at) / 1000), mock: MOCK, keys: config.kisayollar, ustBosluk: config.ustBosluk,
      keyOk: true, source: watch.full ? 'LoL istemcisi + u.gg' : 'u.gg', staticOk: !!staticData, sonMacSayisi: config.sonMacSayisi, queue: watch.queue, watch: { who: watch.who } };
    if (emb) sendEmbed('state', payload);
    return;
  }
  const set = pageSet();
  const pages = PAGES[set];
  const page = pages[pageIdx[set] % pages.length];
  let players = null;
  if (roster && ownRanks.sig === sig) applyUggRanks(roster, scout, ownRanks.map);
  if (roster) players = buildScout(roster, scout, staticData, { enabled: MOCK || lcuOk || !!(api && api.enabled), bans: recentBans() });
  if (players && liveData) attachRunes(players);
  let post = null;
  if (mode === 'macsonu' && liveData) post = buildModel(liveData, staticData, {});
  const payload = {
    mode,
    page,
    pages,
    players,
    post,
    clock: liveData && mode === 'oyunda' ? fmtClock(liveData.gameData.gameTime) : (post ? post.time : ''),
    mock: MOCK,
    keys: config.kisayollar,
    ustBosluk: config.ustBosluk,
    keyOk: MOCK || lcuOk || !!(api && api.enabled),
    source: MOCK ? 'örnek veri' : provider ? provider.name : '',
    staticOk: !!staticData,
    sonMacSayisi: config.sonMacSayisi,
    queue: queueName
  };
  if (hudOn) win.webContents.send('state', payload);
  if (emb) sendEmbed('state', payload);
}
// Oyun içi kartlar: her oyuncunun ana rünü + ikincil ağacı (oyunun canlı verisinden)
function attachRunes(players) {
  const meta = runes && runes.meta;
  const byKey = {};
  for (const lp of liveData.allPlayers || []) byKey[playerKey(lp)] = lp.runes;
  for (const t of players.teams || []) for (const p of t.players || []) {
    const r = byKey[p.key];
    if (!r || !r.keystone) continue;
    const ks = meta && meta.perks[r.keystone.id];
    const sub = meta && r.secondaryRuneTree && meta.styles[r.secondaryRuneTree.id];
    p.rune = {
      name: (ks && ks.name) || r.keystone.displayName || '', icon: ks ? ks.icon : null,
      sub: sub ? sub.name : (r.secondaryRuneTree && r.secondaryRuneTree.displayName) || '', subIcon: sub ? sub.icon : null
    };
  }
}
function pushSoon() {
  if (pushTimer) return;
  pushTimer = setTimeout(() => { pushTimer = null; push(); }, 250);
}
const fmtClock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

// ---------- kısayollar ----------
function registerHotkeys() {
  globalShortcut.unregisterAll();
  const failed = [];
  const k = config.kisayollar;
  const inGame = mode === 'oyunda' || mode === 'macsonu';
  const bind = (acc, fn, label) => {
    if (!acc) return;
    // Tab'lı kısayollar (ör. Shift+Tab) her programda kullanılır: yalnızca maç sırasında al
    if (/(^|\+)Tab$/i.test(acc) && !inGame) return;
    const run = () => { try { fn(); } catch (e) { log(`Kısayol hatası (${label}): ${e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e}`); } };
    try { if (!globalShortcut.register(acc, run)) failed.push(`${label} (${acc})`); } catch (_) { failed.push(`${label} (${acc} geçersiz)`); }
  };
  if (HUD_ON()) bind(k.hudAcKapat, () => fireHotkey('hud', 'kısayol'), 'HUD aç/kapat');
  if (HUD_ON()) bind(k.sonrakiSayfa, () => (visible ? fireHotkey('sonraki', 'kısayol') : changePage(1)), 'Sonraki sayfa');
  if (HUD_ON()) bind(k.oncekiSayfa, () => (visible ? fireHotkey('onceki', 'kısayol') : changePage(-1)), 'Önceki sayfa');
  bind(k.ayarlariYenile, reloadConfig, 'Ayarları yenile');
  const got = [k.hudAcKapat, k.sonrakiSayfa, k.oncekiSayfa].filter((a) => a && globalShortcut.isRegistered(a));
  log(`Kısayollar (durum: ${mode}): alınan ${got.join(', ') || 'yok'}${failed.length ? ` · alınamayan ${failed.join(', ')}` : ''}`);
  if (failed.length) notify('Kısayol alınamadı', `Başka bir program kullanıyor olabilir: ${failed.join(', ')}. Ayarlar → Kısayollar'dan değiştirebilirsin.`);
}

// yalnızca örnek veri modunda: ekran görüntüsü almak için sayfa değiştirme
if (MOCK) global.__hmcTest = { changePage: (st) => changePage(st), setVisible: (v) => setVisible(v), openApp: (t) => openAppWindow(t) };
function changePage(step) {
  const set = pageSet();
  const n = PAGES[set].length;
  pageIdx[set] = (pageIdx[set] + step + n) % n;
  if (!visible) setVisible(true); else push();
}

function applyApi() {
  api = new RiotApi(config);
  lcu = new Lcu(config);
  lcuProv = new LcuProvider(lcu);
  if (!runes) runes = new Runes(app.getPath('userData'), lcu);
  runes.lcu = lcu;
  if (!scout) scout = new Scout(app.getPath('userData'), pushSoon);
  if (!csScout) csScout = new Scout(app.getPath('userData'), sendCSSoon, 'riot-cache-secim.json');
}

async function checkLcu(force) {
  if (MOCK) return false;
  if (!force && Date.now() - lastLcuCheck < 4000) return lcuOk;
  lastLcuCheck = Date.now();
  lcuOk = await lcu.available();
  return lcuOk;
}

async function chooseProvider() {
  if (await checkLcu(true)) return lcuProv;
  if (api && api.enabled) return new RiotProvider(api, scout.cache, () => scout.save());
  return null;
}

function reloadConfig() {
  config = loadConfig();
  applyApi();
  registerHotkeys();
  if (win) win.webContents.setZoomFactor(Number(config.olcek) || 1);
  if (roster && sig && !MOCK) { const s = sig; scout.stop(); chooseProvider().then((pv) => { provider = pv; scout.start(s, roster, config.sonMacSayisi, pv); }); }
  updateTray();
  push();
}

function pasteKey() {
  const text = String(clipboard.readText() || '').trim();
  if (!/^RGAPI-[0-9a-f-]{36}$/i.test(text)) {
    notify('Anahtar bulunamadı', 'Panoda "RGAPI-" ile başlayan bir anahtar yok. developer.riotgames.com sayfasından kopyalayıp tekrar dene.');
    return;
  }
  try {
    saveKey(text);
    reloadConfig();
    notify('Anahtar kaydedildi', 'Riot API anahtarı config.json dosyasına yazıldı.');
  } catch (e) {
    notify('Kaydedilemedi', `config.json yazılamadı: ${e.message}`);
  }
}

// ---------- tepsi ----------
function updateTray() {
  if (!tray) return;
  const k = config.kisayollar;
  const st = { bekleniyor: 'maç bekleniyor', yukleniyor: 'maç yükleniyor', oyunda: 'maçta', macsonu: 'maç sonu' }[mode];
  tray.setToolTip(`${APP_NAME} — ${st}\n${k.hudAcKapat}: aç/kapat · ${k.sonrakiSayfa}: sayfa`);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: `${APP_NAME}  ·  ${app.getVersion()}`, enabled: false },
    { type: 'separator' },
    { label: 'Profil', click: () => openAppWindow('profil') },
    { label: 'Şampiyon seçimi', click: () => openAppWindow('secim') },
    { label: 'Canlı maç', click: () => openAppWindow('canli') },
    ...(updateInfo ? [{ type: 'separator' }, updateInfo.file
      ? { label: `Güncelle ve yeniden başlat (${updateInfo.version})`, click: () => updater.install(() => app.quit()) }
      : { label: `Yeni sürüm var (${updateInfo.version})`, click: () => shell.openExternal(updater.page) }] : []),
    { type: 'separator' },
    { label: 'Ayarlar', click: () => openAppWindow('ayarlar') },
    { label: 'Çıkış', click: () => app.quit() }
  ]));
}

// Arkaplansız açılış animasyonu (şeffaf, tıklanamaz, ~2,5 sn)
function showSplash() {
  if (process.argv.includes('--baslangic') || process.argv.includes('--kuruldu')) return;
  try {
    const d = screen.getPrimaryDisplay().workArea;
    const W = 320;
    const H = 240;
    const sp = new BrowserWindow({
      width: W, height: H, x: Math.round(d.x + (d.width - W) / 2), y: Math.round(d.y + (d.height - H) / 2),
      frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false, resizable: false, movable: false,
      skipTaskbar: true, alwaysOnTop: true, focusable: false, show: false,
      webPreferences: { contextIsolation: true, nodeIntegration: false }
    });
    sp.setIgnoreMouseEvents(true);
    sp.loadFile(path.join(__dirname, 'src', 'splash.html'));
    sp.once('ready-to-show', () => sp.showInactive());
    splash = { win: sp, t0: Date.now() };
    // güvenlik: bir şey takılırsa en fazla 12 sn sonra kapanır
    setTimeout(() => hideSplash(true), 12000);
  } catch (e) { log('Açılış animasyonu gösterilemedi: ' + e.message); }
}
// Uygulama hazır olunca logo kaybolur; çizim (~1,7 sn) bitmeden kapanmaz
let splash = null;
function hideSplash(now, after) {
  const done = typeof after === 'function' ? after : () => {};
  if (!splash) { done(); return; }
  const sp = splash.win;
  const wait = now ? 0 : Math.max(0, 2150 - (Date.now() - splash.t0));
  splash = null;
  setTimeout(() => {
    if (sp.isDestroyed()) return;
    sp.webContents.executeJavaScript("document.body.classList.add('bitti')").catch(() => {});
    setTimeout(() => { if (!sp.isDestroyed()) sp.destroy(); done(); }, 480);
  }, wait);
}

// Masaüstü kısayolu: ilk açılışta (ve klasör taşınınca) "HMC Draft" kısayolunu oluşturur.
// Kullanıcı kısayolu silerse tekrar dayatmaz; tepsi menüsünden yeniden oluşturulabilir.
function desktopShortcut(force) {
  if (process.platform !== 'win32' || !app.isPackaged || MOCK) return false;
  try {
    const rec = path.join(app.getPath('userData'), 'kisayol.json');
    let last = {};
    try { last = JSON.parse(fs.readFileSync(rec, 'utf8')); } catch (_) {}
    const ICON_V = 2; // simge değişince kısayol bir kez yenilenir
    if (!force && last.exe === process.execPath && last.v === ICON_V) return false;
    // kısayol simgesi: uygulamanın kendi simgesi (exe'ye dokunmadan güncellenebilsin diye ayrı dosya)
    const ico = path.join(app.getPath('userData'), 'simge.ico');
    try { fs.writeFileSync(ico, fs.readFileSync(path.join(__dirname, 'assets', 'icon.ico'))); } catch (_) {}
    const lnk = path.join(app.getPath('desktop'), `${APP_NAME}.lnk`);
    const keepDeleted = !force && last.exe && !fs.existsSync(lnk) && last.exe === process.execPath;
    if (keepDeleted) { fs.writeFileSync(rec, JSON.stringify({ ...last, v: ICON_V })); return false; }
    const ok = shell.writeShortcutLink(lnk, fs.existsSync(lnk) ? 'replace' : 'create', {
      target: process.execPath, cwd: path.dirname(process.execPath), icon: fs.existsSync(ico) ? ico : process.execPath, iconIndex: 0,
      description: `${APP_NAME} — League of Legends yardımcısı`, appUserModelId: 'com.hmc.lolhud'
    });
    fs.writeFileSync(rec, JSON.stringify({ exe: process.execPath, v: ICON_V, at: Date.now() }));
    log(ok ? `Masaüstü kısayolu oluşturuldu: ${lnk}` : 'Masaüstü kısayolu oluşturulamadı');
    return ok;
  } catch (e) { log('Kısayol hatası: ' + e.message); return false; }
}

// Windows açılınca başlat (taşınabilir exe'nin gerçek yolu kullanılır)
function setAutoStart(on) {
  saveConfigKey('windowsIleBaslat', !!on);
  applyAutoStart();
  updateTray();
}
function applyAutoStart() {
  if (process.platform !== 'win32' || MOCK) return;
  const exe = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
  try { app.setLoginItemSettings({ openAtLogin: !!config.windowsIleBaslat, path: exe, args: ['--baslangic'] }); } catch (e) { log('Başlangıç ayarı yapılamadı: ' + e.message); }
}

// GitHub'dan güncelleme denetimi: açılıştan 20 sn sonra ve 15 dakikada bir
function checkUpdates() {
  if (!updater || config.otomatikGuncelle === false) return;
  updater.check().catch(() => {});
}
function startUpdater() {
  if (MOCK || !PKG.hmc || !PKG.hmc.repo) return;
  updater = new Updater(PKG.hmc.repo, app.getVersion(), (info) => {
    updateInfo = info;
    updateTray();
    try { if (appWin && !appWin.isDestroyed()) appWin.webContents.send('app:update', { version: info.version, ready: !!info.file }); } catch (_) {}
    notify(`Yeni sürüm: ${info.version}`, info.file ? 'İndirildi. Tepsi menüsünden "Güncelle ve yeniden başlat" ile kurabilirsin.' : 'Tepsi menüsünden indirme sayfasını açabilirsin.');
  });
  setTimeout(checkUpdates, 20000);
  setInterval(checkUpdates, 15 * 60e3); // 15 dakikada bir
}

function createTray() {
  const icon = nativeImage.createFromPath(path.join(__dirname, 'assets', 'tray.png')).resize({ width: 16, height: 16, quality: 'best' });
  tray = new Tray(icon);
  tray.on('click', () => { if (HUD_ON()) setVisible(!visible); else openAppWindow(mode === 'bekleniyor' ? (csState.active ? 'secim' : 'profil') : 'canli'); });
  updateTray();
}

// ---------- oyuncu listesi ----------
const sigOf = (r) => r.map((p) => String(p.key).toLowerCase()).sort().join('|');

function rosterFromLive(data) {
  const meKey = playerKey(data.activePlayer);
  const me = data.allPlayers.find((p) => playerKey(p) === meKey);
  const myTeam = me ? me.team : 'ORDER';
  return data.allPlayers.map((p) => {
    const c = staticData ? staticData.champFor(p) : null;
    return {
      key: playerKey(p),
      name: p.riotIdGameName || String(p.summonerName || '').split('#')[0],
      tag: p.riotIdTagLine || '',
      team: p.team,
      me: playerKey(p) === meKey,
      enemy: p.team !== myTeam,
      bot: !!p.isBot || !p.riotIdTagLine,
      champId: c ? c.id : String(p.rawChampionName || '').replace(/^game_character_displayname_/i, '') || null,
      champKey: c ? c.key : null,
      champName: c ? c.name : p.championName
    };
  });
}

function rosterFromSpectator(g) {
  const me = g.participants.find((x) => x.puuid === meInfo.puuid);
  const myTeamId = me ? me.teamId : 100;
  return g.participants.map((x) => {
    const c = staticData ? staticData.champByKey(x.championId) : null;
    const [name, tag] = String(x.riotId || '').split('#');
    return {
      key: x.riotId || x.puuid || String(x.championId),
      name: name || '?',
      tag: tag || '',
      team: x.teamId === 100 ? 'ORDER' : 'CHAOS',
      me: x.puuid === meInfo.puuid,
      enemy: x.teamId !== myTeamId,
      bot: !!x.bot || !x.puuid,
      puuid: x.puuid,
      champId: c ? c.id : null,
      champKey: String(x.championId),
      champName: c ? c.name : ''
    };
  });
}

function newGame(s, r, fromLive) {
  sig = s;
  roster = r;
  mode = fromLive ? 'oyunda' : 'yukleniyor';
  if (watch) { watch = null; if (watchScout) watchScout.stop(); }
  if (!fromLive) liveData = null;
  pageIdx.oyun = 0;
  pageIdx.son = 0;
  if (MOCK) {
    try { scout.players = JSON.parse(fs.readFileSync(path.join(__dirname, 'mock', 'scout.json'), 'utf8')); scout.sig = s; } catch (_) {}
  } else {
    scout.stop();
    (async () => {
      const pv = await chooseProvider();
      if (sig !== s) return;
      provider = pv;
      // Canlı veriden gelen listede puuid yok: LoL istemcisinden şampiyona göre eşleştir
      if (pv === lcuProv && r.some((p) => !p.puuid)) {
        try {
          const lr = await lcuProv.gameRoster(staticData);
          if (lr) for (const p of r) {
            const m = lr.find((q) => q.team === p.team && q.champKey && String(q.champKey) === String(p.champKey));
            if (m && m.puuid) p.puuid = m.puuid;
          }
        } catch (_) {}
      }
      // şampiyon seçimindeki atanmış roller (autofill tespiti için)
      for (const p of r) if (p.puuid && csPositions[p.puuid]) p.position = csPositions[p.puuid];
      if (pv === lcuProv) lcuProv.queueName().then((q) => { if (sig === s) { queueName = q; pushSoon(); } });
      if (sig !== s) return;
      scout.start(s, r, config.sonMacSayisi, pv);
      setTimeout(loadOwnRanks, 20000);
      pushSoon();
    })();
  }
  // yükleme ekranında kendiliğinden açılır; maç başlayınca (oyunda) kendiliğinden kapanır
  if (config.oyunBaslayincaAc && !fromLive) { setVisible(true); autoShown = true; }
  updateTray();
}

function enterPostgame() {
  if (mode === 'macsonu') return;
  if (!liveData) { mode = 'bekleniyor'; return; }
  mode = 'macsonu';
  pageIdx.son = 0;
  if (config.macSonuOtomatikAc) setVisible(true);
  updateTray();
}

function learnMe(data) {
  if (!roster) return;
  const me = roster.find((p) => p.me);
  if (!me) return;
  const st = scout.players[me.key];
  if (st && st.puuid && (meInfo.puuid !== st.puuid || meInfo.riotId !== me.key)) {
    meInfo = { riotId: me.key, puuid: st.puuid };
    saveMe();
  }
}

let pregameBusy = false;
async function checkPregame() {
  if (MOCK || pregameBusy || !config.yuklemeEkranindaBaslat) return;
  pregameBusy = true;
  try {
    if (await checkLcu(false)) {
      await checkChampSelect();
      // LoL istemcisi açık: yükleme ekranında oyuncu listesini buradan al (anahtarsız)
      const r = await lcuProv.gameRoster(staticData);
      if (r && r.length) {
        const s = sigOf(r);
        if (s !== sig && mode !== 'oyunda') newGame(s, r, false);
      } else if (mode === 'yukleniyor') {
        mode = 'bekleniyor'; roster = null; sig = null; scout.stop();
      }
    } else if (api && api.enabled && meInfo.puuid && Date.now() - lastSpectator > 20000) {
      lastSpectator = Date.now();
      const g = await api.activeGame(meInfo.puuid);
      if (g && Array.isArray(g.participants) && g.participants.length) {
        const r = rosterFromSpectator(g);
        const s = sigOf(r);
        if (s !== sig) newGame(s, r, false);
      } else if (mode === 'yukleniyor') {
        mode = 'bekleniyor'; roster = null; sig = null; scout.stop();
      }
    }
  } catch (_) { /* sessizce geç */ }
  pregameBusy = false;
}

// ---------- uygulama penceresi (şampiyon seçimi + profil) ----------
// quiet: pencereyi öne almadan (oyunun odağını çalmadan) aç ya da sekmeyi değiştir
function openAppWindow(tab, quiet) {
  if (appWin) {
    if (!quiet) { if (appWin.isMinimized()) appWin.restore(); appWin.show(); appWin.focus(); }
    else if (!appWin.isVisible()) appWin.showInactive();
    appWin.webContents.send('app:tab', tab);
    return;
  }
  appWin = new BrowserWindow({
    width: 1400, height: 820, minWidth: 1100, minHeight: 600, frame: false, show: false,
    backgroundColor: '#1b222c', title: APP_NAME, autoHideMenuBar: true,
    icon: path.join(__dirname, 'assets', 'app-icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, nodeIntegrationInSubFrames: true }
  });
  appWin.loadFile(path.join(__dirname, 'src', 'app.html'), { query: { tab } });
  appWin.once('ready-to-show', () => { if (!appWin) return; if (quiet) appWin.showInactive(); else { appWin.show(); appWin.focus(); } });
  const ws = () => appWin && appWin.webContents.send('win:state', { max: appWin.isMaximized() });
  appWin.on('maximize', ws);
  appWin.on('unmaximize', ws);
  appWin.on('closed', () => { appWin = null; });
}

function sendCS() {
  if (!appWin) return;
  let state = { active: false, reason: lcuOk || MOCK ? '' : 'LoL istemcisi bulunamadı.' };
  if (csState.active) {
    if (csRanks.sig === csSig) applyUggRanks(csState.roster, csScout, csRanks.map);
    state = { ...csState, players: buildScout(csState.roster, csScout, staticData, { enabled: true, bans: new Set((csState.bans || []).map((b) => String(b.key))) }), runes: buildRunes(), counters: buildCounters(), myPos: myPosition(),
      comp: { ally: compOf((csState.roster || []).map((p) => p.champKey)), enemy: compOf((csState.enemy || []).map((e) => e.champKey)) } };
    delete state.roster;
  }
  appWin.webContents.send('app:cs', state);
}
// ---------- takım dizilimi (şampiyon sınıfları ve hasar türü) ----------
const CLASS_TR = { Tank: 'Tank', Fighter: 'Savaşçı', Assassin: 'Suikastçı', Mage: 'Büyücü', Marksman: 'Nişancı', Support: 'Destek' };
function compOf(keys) {
  const champs = (keys || []).filter(Boolean).map((k) => champOf(k)).filter(Boolean);
  const n = champs.length;
  if (!n) return null;
  const cls = {};
  for (const c of champs) { const t = (c.tags || [])[0]; if (t) cls[t] = (cls[t] || 0) + 1; }
  const front = champs.filter((c) => (c.tags || []).includes('Tank') || (c.tags || [])[0] === 'Fighter').length;
  let wSum = 0; let apSum = 0;
  for (const c of champs) {
    const t = (c.tags || [])[0];
    const w = t === 'Support' ? 0.5 : t === 'Tank' ? 0.6 : 1;
    const atk = Number(c.atk) || 0; const mag = Number(c.mag) || 0;
    wSum += w; apSum += w * (atk + mag > 0 ? mag / (atk + mag) : 0.5);
  }
  const ap = Math.round((apSum / Math.max(0.01, wSum)) * 100);
  const notes = [];
  if (n >= 3) {
    if (front === 0) notes.push({ c: 'bad', t: 'Ön saf yok: savaşı başlatacak ve hasarı karşılayacak kimse yok.' });
    else if (front >= 3) notes.push({ c: 'good', t: 'Sağlam ön saf.' });
    if (ap >= 72) notes.push({ c: 'warn', t: `Hasar ağırlıklı büyü (%${ap} AP): rakip büyü direnci alırsa zorlanır.` });
    else if (ap <= 28) notes.push({ c: 'warn', t: `Hasar ağırlıklı fiziksel (%${100 - ap} AD): rakip zırh alırsa zorlanır.` });
    else notes.push({ c: 'good', t: 'Dengeli hasar (AD ve AP).' });
    if ((cls.Assassin || 0) >= 2) notes.push({ c: 'info', t: 'Suikastçı ağırlıklı: tek tek avlamaya uygun.' });
    if (!cls.Marksman && n >= 4) notes.push({ c: 'info', t: 'Nişancı yok: kuleleri yıkmak yavaş olabilir.' });
  }
  return { n, ap, ad: 100 - ap, front, classes: Object.entries(cls).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ t: CLASS_TR[k] || k, n: v })), notes };
}
// ---------- rün önerileri ----------
const runeKey = (p) => `${p.champKey}:${p.position || ''}`;
function meEntry() { return (csState.roster || []).find((p) => p.me) || null; }
function myMatches() {
  const me = meEntry();
  const st = me && csScout && csScout.players ? csScout.players[me.key] : null;
  return ((st && st.matches) || []).filter(Boolean);
}
const isAram = () => Number(csState.mapId) === 12;
// Rolün: seçim ekranında atanan rol; kör seçimde son maçlarında en çok oynadığın rol
function myPosition() {
  if (isAram()) return '';
  const me = meEntry();
  const p = me ? String(me.position || '').toUpperCase() : '';
  if (p && p !== 'NONE') return p;
  const cnt = {};
  for (const m of myMatches()) if (m.pos) cnt[m.pos] = (cnt[m.pos] || 0) + 1;
  return Object.entries(cnt).sort((a, b) => b[1] - a[1]).map((x) => x[0])[0] || '';
}
const champOf = (k) => (staticData ? staticData.champByKey(k) || staticData.champById(k) : null);
const champLite = (k) => { const c = champOf(k); return { key: c ? c.key : String(k), champ: c ? c.name : String(k), icon: c && staticData ? staticData.champImg(c) : null }; };

// ---------- rakibe göre: koridor rakibi + eşya bloğu ----------
let metaRoles = null; let metaRolesBusy = false;
function ensureMetaRoles() {
  if (metaRoles || metaRolesBusy || MOCK) return;
  metaRolesBusy = true;
  if (staticData && !runes.patch) runes.setPatch(staticData.version);
  fetchTierList(runes.patch || '16_23', 'emerald_plus').then((v) => { metaRoles = v.roles || {}; sendCSSoon(); }).catch(() => {}).finally(() => { metaRolesBusy = false; });
}
// Rakiplerden hangisi benim koridorumda? (şampiyonların oynandığı rollere göre tahmin)
function laneOpp(pos) {
  const en = (csState.enemy || []).filter((e) => e.champKey);
  if (!pos || !en.length) return null;
  const direct = en.find((e) => String(e.position || '').toUpperCase() === pos);
  if (direct) return direct;
  if (MOCK) return en[0];
  if (!metaRoles) { ensureMetaRoles(); return null; }
  let best = null; let bs = 0;
  for (const e of en) {
    const r = metaRoles[e.champKey]; if (!r) continue;
    const tot = Object.values(r).reduce((t, x) => t + x, 0);
    const share = tot ? (r[pos] || 0) / tot : 0;
    if (share > bs) { bs = share; best = e; }
  }
  return bs >= 0.3 ? best : null;
}
function vsRaw(me) {
  if (!staticData || !me || !me.champKey || isAram()) return [];
  const my = champOf(me.champKey);
  return counterItems(my, (csState.enemy || []).map((e) => (e.champKey ? champOf(e.champKey) : null)), (id) => !!staticData.items[id]);
}
const buildWithVs = (me) => (csRunes.build ? { ...csRunes.build, vs: config.rakibeGoreEsya !== false ? vsRaw(me) : [] } : null);
// Rakipler seçtikçe HMC setindeki "Rakibe göre" bloğu yenilenir (yalnızca otomatik aktarma açıksa ve set zaten eklendiyse)
async function autoVs() {
  const me = meEntry();
  if (MOCK || !me || config.otomatikAktar === false || config.rakibeGoreEsya === false || csAuto.key !== runeKey(me) || !csAuto.items || !csRunes.build) return;
  const sig = vsRaw(me).map((x) => x.id).join(',');
  if (sig === csAuto.vsSig) return;
  csAuto.vsSig = sig;
  try { await runes.applyItemSet(buildWithVs(me), me.champName, me.champKey, csState.mapId || 11); log('Eşya seti rakibe göre yenilendi: ' + (sig || 'boş')); } catch (_) {}
}

function buildRunes() {
  if (config.runOnerileri === false || !runes) return null;
  const me = meEntry();
  const pos = myPosition();
  const base = { pos, aram: isAram(), auto: config.otomatikAktar !== false, bans: buildBans() };
  if (!me || !me.champKey) { lastRunePages = []; lastRuneChamp = null; return { ...base, champ: null }; }
  const same = csRunes.key === runeKey(me);
  const web = same ? csRunes.pages : [];
  const mine = runes.personal(myMatches(), me.champKey, me.champId, web[0] ? web[0].perks.slice(6) : null);
  const opp = web[0] && !isAram() ? laneOpp(pos) : null;
  const vsPage = opp ? matchupPage(web[0], { c: champOf(opp.champKey) }) : null;
  const pages = [...(vsPage ? [vsPage] : []), ...web.slice(0, 1), ...(mine ? [mine] : []), ...web.slice(1)];
  lastRunePages = pages;
  lastRuneChamp = me;
  const c = champOf(me.champKey) || champOf(me.champId);
  const bd = same ? csRunes.build : null;
  const item = (id) => ({ id, name: staticData && staticData.items[id] ? staticData.items[id].name : String(id), icon: staticData ? staticData.itemIcon(id) : null });
  const build = bd ? {
    start: bd.start.map(item), startWr: bd.startWr, core: bd.core.map(item), coreWr: bd.coreWr, coreN: bd.coreN,
    opts: bd.opts.map((row) => row.map((x) => ({ ...item(x.id), wr: x.wr, n: x.n }))), skills: bd.skills, prio: bd.prio,
    vs: vsRaw(me).map((x) => ({ ...item(x.id), why: x.why })), vsAuto: config.rakibeGoreEsya !== false
  } : null;
  return {
    ...base, champ: me.champName, champKey: me.champKey, icon: c && staticData ? staticData.champImg(c) : null, locked: !!me.locked,
    pages, build, loading: csRunes.loading && same, meta: !!(runes && runes.meta), opp: opp ? champLite(opp.champKey) : null,
    matchup: buildMatchup(me, pos), autoStatus: csAuto.key === runeKey(me) ? csAuto.status : null
  };
}

// Seçtiğin şampiyonun rakiplere karşı oranı; en çok karşılaşılan rakip = muhtemel koridor rakibi
function buildMatchup(me, pos) {
  if (!pos || !me.champKey) return null;
  const m = csMatch.get(`${me.champKey}:${pos}`);
  if (m === undefined || m === 'yukleniyor') return { loading: true };
  if (!m) return null;
  const list = (csState.enemy || []).filter((e) => e.champKey && m[e.champKey]).map((e) => ({ ...champLite(e.champKey), ...m[e.champKey] }));
  if (!list.length) return { list: [] };
  list.sort((a, b) => b.n - a.n);
  list[0].lane = list[0].n >= 150;
  return { list };
}
function refreshMatchup() {
  const me = meEntry();
  const pos = myPosition();
  if (!runes || !me || !me.champKey || !pos) return;
  const k = `${me.champKey}:${pos}`;
  if (csMatch.has(k)) return;
  csMatch.set(k, 'yukleniyor');
  runes.myMatchups(me.champKey, pos).then((m) => { csMatch.set(k, m); sendCSSoon(); })
    .catch(() => { csMatch.set(k, null); sendCSSoon(); });
}

// Yasak önerisi: bu roldeki şampiyon havuzuna (son maçlar) karşı en güçlü, sık görülen rakipler
function buildBans() {
  const pos = myPosition();
  if (!pos || config.yasakOnerisi === false) return null;
  if (csBans.key !== pos) return null;
  if (csBans.loading) return { loading: true };
  const taken = new Set([...(csState.bans || []).map((b) => b.key), ...(csState.enemy || []).map((e) => e.champKey),
    ...(csState.roster || []).map((p) => p.champKey)].filter(Boolean).map(String));
  return { pool: csBans.pool, list: (csBans.list || []).filter((x) => !taken.has(x.key)).slice(0, 5).map((x) => ({ ...champLite(x.key), vs: x.vs ? { ...champLite(x.vs.champ), wr: x.vs.wr } : null })) };
}
function refreshBans() {
  const pos = myPosition();
  if (!runes || !pos || config.yasakOnerisi === false || csBans.key === pos) return;
  const cnt = new Map();
  for (const m of myMatches()) {
    if (m.remake || (m.pos && m.pos !== pos)) continue;
    const c = champOf(m.c);
    if (c) cnt.set(c.key, (cnt.get(c.key) || 0) + 1);
  }
  const me = meEntry();
  if (me && me.champKey && !cnt.has(String(me.champKey))) cnt.set(String(me.champKey), 1);
  const sorted = [...cnt.entries()].sort((a, b) => b[1] - a[1]);
  // sadece gerçekten oynadığın şampiyonlar: en az 2 maç ya da ana şampiyonunun 1/4'ü kadar
  const top = sorted.length ? sorted[0][1] : 0;
  const pool = sorted.filter(([, w], i) => i === 0 || w >= Math.max(2, top * 0.25)).slice(0, 3).map(([key, w]) => ({ key, w }));
  if (!pool.length) return;
  csBans = { key: pos, list: null, loading: true, pool: pool.map((p) => champLite(p.key)) };
  runes.banSuggestions(pool, pos, [], 10)
    .then((l) => { if (csBans.key === pos) { csBans.list = l; csBans.loading = false; sendCSSoon(); } })
    .catch(() => { if (csBans.key === pos) { csBans.list = []; csBans.loading = false; sendCSSoon(); } });
}

// Kilitleyince otomatik aktarma (ayar): ilk öneriyi (U.GG) rün sayfası + eşya seti olarak yazar, üzerine yazmaz
async function autoApply() {
  const me = meEntry();
  if (MOCK || config.otomatikAktar === false || !me || !me.locked || !me.champKey) return;
  const rk = runeKey(me);
  if (csAuto.key === rk || csRunes.key !== rk || csRunes.loading) return;
  const web0 = csRunes.pages[0];
  if (!web0) return;
  const o = isAram() ? null : laneOpp(myPosition());
  const pg = (o && matchupPage(web0, { c: champOf(o.champKey) })) || web0;
  csAuto = { key: rk, status: { busy: true } };
  const out = [];
  try {
    const r = await runes.apply(pg, me.champName, me.champKey, false);
    out.push(r.ok ? (pg.src === 'vs' ? `Rünler aktarıldı (${pg.title})` : 'Rünler aktarıldı') : r.needOverwrite ? 'Rün sayfaların dolu, aşağıdan elle aktar' : r.error);
  } catch (e) { out.push('Rünler aktarılamadı'); }
  if (csRunes.build && csRunes.build.core.length) {
    try { const r = await runes.applyItemSet(buildWithVs(me), me.champName, me.champKey, csState.mapId || 11); out.push(r.ok ? 'eşya seti eklendi' : r.error); if (r.ok) { csAuto.items = true; csAuto.vsSig = vsRaw(me).map((x) => x.id).join(','); } } catch (_) { out.push('eşya seti eklenemedi'); }
  }
  log('Otomatik aktarma: ' + out.join(', '));
  csAuto.status = { msg: out.join(' · ') };
  sendCSSoon();
}

function refreshCounters() {
  const pos = myPosition();
  if (!runes || !pos || config.counterOnerileri === false) return;
  if (staticData && !runes.patch) runes.setPatch(staticData.version);
  for (const e of csState.enemy || []) {
    if (!e.champKey) continue;
    const k = `${e.champKey}:${pos}`;
    if (csCounters.has(k)) continue;
    csCounters.set(k, 'yukleniyor');
    runes.counters(e.champKey, pos, 6)
      .then((r) => { csCounters.set(k, r); sendCSSoon(); })
      .catch((err) => { log('Counter alınamadı: ' + err.message); csCounters.set(k, null); sendCSSoon(); });
  }
}
function buildCounters() {
  const pos = myPosition();
  if (!pos || config.counterOnerileri === false) return null;
  const me = (csState.roster || []).find((p) => p.me);
  const st = me && csScout && csScout.players ? csScout.players[me.key] : null;
  const pool = new Set(((st && st.matches) || []).filter(Boolean).map((m) => String(m.c).toLowerCase()));
  return (csState.enemy || []).map((e) => {
    if (!e.champKey) return null;
    const r = csCounters.get(`${e.champKey}:${pos}`);
    if (r === 'yukleniyor' || r === undefined) return { loading: true };
    if (!r) return { error: true };
    return {
      total: r.total,
      list: r.list.map((x) => {
        const c = staticData ? staticData.champByKey(x.key) : null;
        return { champ: c ? c.name : x.key, icon: c && staticData ? staticData.champImg(c) : null, wr: x.wr, n: x.n,
          pool: !!c && (pool.has(String(x.key)) || pool.has(String(c.id).toLowerCase())) };
      })
    };
  });
}
function sendRuneMeta() {
  if (appWin && runes && runes.meta) appWin.webContents.send('app:runemeta', runes.meta);
}
function refreshRunes(me) {
  if (!runes || !me || !me.champKey || config.runOnerileri === false) return;
  if (staticData && !runes.patch) runes.setPatch(staticData.version);
  const rk = runeKey(me);
  if (csRunes.key === rk) return;
  csRunes = { key: rk, pages: [], build: null, loading: true };
  const pos = myPosition();
  runes.load(config.dil)
    .then(() => { sendRuneMeta(); return runes.uggData(me.champKey, pos, csState.mapId || 11).catch(() => ({ pages: [], build: null })); })
    .then(async (d) => {
      if (csRunes.key !== rk) return;
      csRunes.build = d.build;
      csRunes.pages = d.pages.length ? d.pages : await runes.recommended(me.champKey, pos, csState.mapId || 11).catch(() => []);
      csRunes.loading = false;
      sendCSSoon();
      autoApply(); autoVs(); autoVs();
    })
    .catch((e) => { log('Rün önerisi alınamadı: ' + e.message); if (csRunes.key === rk) { csRunes.loading = false; sendCSSoon(); } });
}

let csSendTimer = null;
function sendCSSoon() {
  if (csSendTimer) return;
  csSendTimer = setTimeout(() => { csSendTimer = null; sendCS(); }, 250);
}

async function checkChampSelect() {
  if (MOCK) return;
  const phase = await lcuProv.phase();
  if (phase === 'ChampSelect') {
    const d = await lcuProv.champSelect(staticData);
    if (!d) return;
    for (const p of d.team) if (p.puuid && p.position) csPositions[p.puuid] = p.position;
    const visible = d.team.filter((p) => !p.hidden);
    const s = 'secim:' + visible.map((p) => p.key).sort().join('|');
    csState = { active: true, phase: d.phase, left: d.left, enemy: d.enemy, bans: d.bans, roster: d.team, queue: csState.queue || '', mapId: csState.mapId || 0 };
    if (d.bans && d.bans.length) lastBans = { keys: d.bans.map((b) => String(b.key)), at: Date.now() };
    if (s !== csSig) {
      csSig = s;
      csScout.stop();
      csScout.start(s, d.team, config.sonMacSayisi, lcuProv);
      // LoL istemcisi mağlubiyet sayısını vermez: ismi görünen takım arkadaşlarının oranı u.gg'den tamamlanır
      csRanks = { sig: s, map: {} };
      for (const p of visible) {
        if (!p.name || !p.tag) continue;
        fetchUggSoloRank(p.name, p.tag, config.platform).then((r) => { if (r && csRanks.sig === s) { csRanks.map[ridKey(p.name, p.tag)] = r; sendCSSoon(); } }).catch(() => {});
      }
      lcuProv.queueInfo().then((q) => { csState.queue = q.name; csState.mapId = q.mapId; sendCSSoon(); });
    }
    refreshRunes(d.team.find((p) => p.me));
    refreshCounters();
    refreshMatchup();
    refreshBans();
    autoApply();
    if (config.secimdeAc && !csAutoOpened) { csAutoOpened = true; openAppWindow('secim'); }
    // seçim sırasında sayaç akıcı olsun diye daha sık yenile
    clearTimeout(csTimer);
    csTimer = setTimeout(() => { checkChampSelect().catch(() => {}); }, 1200);
    sendCSSoon();
  } else if (csState.active) {
    csState = { active: false };
    csSig = null;
    csRunes = { key: '', pages: [], build: null, loading: false };
    csCounters.clear();
    csMatch.clear();
    csBans = { key: '', list: null, loading: false };
    csAuto = { key: '', status: null };
    if (config.secimBitinceKapat && csAutoOpened && appWin && phase !== 'None' && phase !== 'Lobby') appWin.close();
    csAutoOpened = false;
    sendCSSoon();
  }
}

function mockChampSelect() {
  // --mock-secim: örnek takım (2 kişi gizli) + rakip seçimleri
  const data = JSON.parse(fs.readFileSync(path.join(__dirname, 'mock', 'allgamedata.json'), 'utf8'));
  const mine = data.allPlayers.filter((p) => p.team === 'ORDER');
  const pos = ['MIDDLE', 'JUNGLE', 'TOP', 'BOTTOM', 'UTILITY'];
  const team = mine.map((p, i) => {
    const c = staticData ? staticData.champFor(p) : null;
    const hidden = i === 2 || i === 4;
    return {
      key: hidden ? `hucre-${i}` : playerKey(p), name: hidden ? `Oyuncu ${i + 1}` : p.riotIdGameName, tag: hidden ? '' : p.riotIdTagLine,
      team: 'ORDER', me: i === 0, hidden, bot: hidden, position: pos[i], picking: i === 4, locked: i < 4,
      champId: c ? c.id : String(p.rawChampionName).replace('game_character_displayname_', ''), champKey: c ? c.key : null, champName: p.championName
    };
  });
  csScout.players = JSON.parse(fs.readFileSync(path.join(__dirname, 'mock', 'scout.json'), 'utf8'));
  csState = { active: true, phase: 'BAN_PICK', left: 23, queue: 'Dereceli Tekli/Çiftli', roster: team,
    enemy: ['Aatrox', 'Viego', 'Syndra'].map((n) => {
      const c = staticData ? staticData.champById(n) : null;
      return { champ: c ? c.name : n, champKey: c ? c.key : null, champIcon: c && staticData ? staticData.champImg(c) : null };
    }).concat([{ champ: '', picking: true }, {}]), bans: [] };
  // örnek "Riot önerisi" sayfaları (gerçekte istemciden gelir)
  const me = team[0];
  csRunes = { key: runeKey(me), pages: [], loading: true };
  const MOCK_REC = [
    { primary: 8100, sub: 8200, perks: [8112, 8139, 8140, 8106, 8226, 8210, 5008, 5008, 5011] },
    { primary: 8100, sub: 8000, perks: [8112, 8126, 8140, 8106, 8009, 8014, 5008, 5008, 5011] },
    { primary: 8200, sub: 8300, perks: [8229, 8226, 8210, 8237, 8304, 8347, 5008, 5008, 5011] }
  ];
  if (staticData) runes.setPatch(staticData.version);
  refreshCounters();
  refreshMatchup();
  refreshBans();
  runes.load(config.dil).then(() => runes.uggData(me.champKey, me.position, 11).catch(() => ({ pages: [], build: null }))).then((d) => {
    const web = d.pages;
    csRunes.build = d.build;
    csRunes.pages = web.length ? web : MOCK_REC.map((p) => runes.normalize(p)).filter(Boolean).map((p) => ({ ...p, src: 'riot', title: 'Riot önerisi', sub2: runes.label(p) }));
    csRunes.loading = false;
    sendRuneMeta();
    sendCSSoon();
  });
}

// kendi başlık çubuğundaki tuşlar
ipcMain.on('win:cmd', (e, cmd) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  if (!w) return;
  if (cmd === 'min') w.minimize();
  else if (cmd === 'max') { if (w.isMaximized()) w.unmaximize(); else w.maximize(); }
  else if (cmd === 'close') w.close(); // uygulama tepside çalışmaya devam eder
});

ipcMain.on('app:ready', () => {
  if (!appWin) return;
  appWin.webContents.send('emblems', emblemMap);
  appWin.webContents.send('frames', frameMap);
  sendRuneMeta();
  sendCS();
});

// Rün sayfasını istemciye aktar (yalnızca kullanıcı tuşa bastığında)
ipcMain.handle('runes:apply', async (_e, a) => {
  const sig = a && a.sig;
  const pg = lastRunePages.find((p) => p.perks.join(',') === sig);
  if (!pg || !lastRuneChamp) return { error: 'Önce bir şampiyon seç.' };
  if (MOCK) {
    await new Promise((r) => setTimeout(r, 400));
    return { ok: true, msg: `(Örnek veri) "HMC ${lastRuneChamp.champName}" sayfası oluşturulup seçilirdi.` };
  }
  log(`Rün aktarılıyor: ${lastRuneChamp.champName} (${pg.src})${a.overwrite ? ' — üzerine yaz' : ''}`);
  try { return await runes.apply(pg, lastRuneChamp.champName, lastRuneChamp.champKey, !!a.overwrite); } catch (e) { return { error: 'Aktarılamadı: ' + e.message }; }
});

ipcMain.handle('items:apply', async () => {
  const me = lastRuneChamp;
  if (!me || !csRunes.build) return { error: 'Eşya dizilimi henüz yok.' };
  if (MOCK) { await new Promise((r) => setTimeout(r, 300)); return { ok: true, msg: `(Örnek veri) "HMC ${me.champName}" eşya seti eklenirdi.` }; }
  try { return await runes.applyItemSet({ ...csRunes.build, vs: vsRaw(me) }, me.champName, me.champKey, csState.mapId || 11); } catch (e) { return { error: 'Eklenemedi: ' + e.message }; }
});
const CFG_BOOL = ['rakibeGoreEsya', 'otomatikAktar', 'runOnerileri', 'counterOnerileri', 'yasakOnerisi', 'secimdeAc', 'secimBitinceKapat',
  'windowsIleBaslat', 'otomatikGuncelle', 'acilistaPencere', 'animasyonlariAzalt', 'discordDurum', 'macSonuOtomatikAc', 'oyunBaslayincaAc', 'yuklemeEkranindaBaslat', 'oyundaKoseTusu', 'oyundaTusIzle'];
const CFG_REGIONS = ['tr1', 'euw1', 'eun1', 'na1', 'kr', 'ru', 'br1', 'jp1', 'la1', 'la2', 'oc1'];
ipcMain.handle('cfg:set', (_e, a) => {
  if (!a) return false;
  if (a.key === 'discordClientId') { const v = String(a.value || '').trim(); if (v && !/^\d{15,22}$/.test(v)) return false; saveConfigKey('discordClientId', v); try { updatePresence(); } catch (_) {} return true; }
  if (a.key === 'platform') { if (!CFG_REGIONS.includes(a.value)) return false; saveConfigKey('platform', a.value); return true; }
  if (!CFG_BOOL.includes(a.key)) return false;
  const v = !!a.value;
  if (a.key === 'windowsIleBaslat') setAutoStart(v);
  else saveConfigKey(a.key, v);
  if (a.key === 'otomatikGuncelle' && v) checkUpdates();
  updateTray();
  sendCSSoon();
  return true;
});
// Kısayol değiştirme (Ayarlar → Kısayollar)
const HK_KEYS = { hudAcKapat: 'HUD aç/kapat', sonrakiSayfa: 'Sonraki sayfa', oncekiSayfa: 'Önceki sayfa', ayarlariYenile: 'Ayarları yenile' };
ipcMain.handle('cfg:hotkey', (_e, a) => {
  if (!a || !HK_KEYS[a.key] || typeof a.accel !== 'string' || !a.accel.trim()) return { ok: false, msg: 'Geçersiz kısayol.' };
  const accel = a.accel.trim();
  const cur = config.kisayollar || {};
  if (String(cur[a.key] || '').toLowerCase() === accel.toLowerCase()) { registerHotkeys(); return { ok: true, hotkeys: cur }; }
  const other = Object.keys(HK_KEYS).find((k) => k !== a.key && String(cur[k] || '').toLowerCase() === accel.toLowerCase());
  if (other) { registerHotkeys(); return { ok: false, msg: `Bu tuş zaten "${HK_KEYS[other]}" için kullanılıyor.` }; }
  globalShortcut.unregisterAll();
  let free = false;
  try { free = globalShortcut.register(accel, () => {}); if (free) globalShortcut.unregister(accel); } catch (_) { registerHotkeys(); return { ok: false, msg: 'Bu tuş kısayol olarak kullanılamıyor.' }; }
  if (!free) { registerHotkeys(); return { ok: false, msg: 'Bu tuşu başka bir program kullanıyor.' }; }
  config.kisayollar = { ...cur, [a.key]: accel };
  saveConfigKey('kisayollar', config.kisayollar);
  registerHotkeys();
  updateTray();
  keyWatch.stop(); updateKeyWatch();
  log(`Kısayol değişti: ${HK_KEYS[a.key]} → ${accel}`);
  return { ok: true, hotkeys: config.kisayollar };
});

// Ayarlar penceresi
ipcMain.handle('cfg:all', () => {
  const o = {};
  for (const k of CFG_BOOL) o[k] = config[k] !== false && (config[k] !== undefined ? !!config[k] : !!DEFAULT_CONFIG[k]);
  return { values: { ...o, platform: config.platform || 'tr1', discordClientId: config.discordClientId || '' }, version: app.getVersion(), hotkeys: config.kisayollar || {}, installed: installer.enabled(MOCK) && installer.isInstalled(),
    update: updateInfo ? { version: updateInfo.version, ready: !!updateInfo.file } : null };
});
ipcMain.handle('app:action', async (_e, act) => {
  if (act === 'update-check') {
    if (!updater) return { msg: 'Güncelleme denetimi bu kurulumda kapalı.' };
    try { await updater.check(); } catch (_) { return { msg: 'Güncelleme denetlenemedi. İnternet bağlantını kontrol et.' }; }
    return { msg: updateInfo ? `Yeni sürüm var: ${updateInfo.version}` : 'Uygulama güncel.', update: updateInfo ? { version: updateInfo.version, ready: !!updateInfo.file } : null };
  }
  if (act === 'update-install' && updateInfo) { if (updateInfo.file) updater.install(() => app.quit()); else shell.openExternal(updater.page); return { msg: '' }; }
  if (act === 'shortcut') return { msg: desktopShortcut(true) ? 'Masaüstüne kısayol oluşturuldu.' : 'Kısayol oluşturulamadı.' };
  if (act === 'log') { if (log.file()) shell.openPath(log.file()); return { msg: '' }; }
  if (act === 'config') { shell.openPath(CONFIG_PATH); return { msg: '' }; }
  if (act === 'uninstall') { if (await installer.uninstall()) setTimeout(() => app.quit(), 300); return { msg: '' }; }
  if (act === 'hk-pause') { globalShortcut.unregisterAll(); return { msg: '' }; }
  if (act === 'hk-resume') { registerHotkeys(); return { msg: '' }; }
  if (act === 'discord-dev') { shell.openExternal('https://discord.com/developers/applications'); return { msg: '' }; }
  if (act === 'github') { if (PKG.hmc && PKG.hmc.repo) shell.openExternal(`https://github.com/${PKG.hmc.repo}`); return { msg: '' }; }
  return { msg: '' };
});

// ---------- hesaplar (profil ekranındaki "Hesap ekle") ----------
const ACC_FILE = () => path.join(app.getPath('userData'), 'hesaplar.json');
const accKey = (a) => `${a.name}#${a.tag}`.toLowerCase();
function loadAccounts() {
  try { const d = JSON.parse(fs.readFileSync(ACC_FILE(), 'utf8')); return { list: d.list || [], main: d.main || '' }; } catch (_) { return { list: [], main: '' }; }
}
function saveAccounts(d) { try { fs.writeFileSync(ACC_FILE(), JSON.stringify(d, null, 2)); } catch (e) { log('Hesaplar kaydedilemedi: ' + e.message); } }
function addAccount(a, makeMain) {
  const d = loadAccounts();
  const acc = { name: String(a.name).trim(), tag: String(a.tag).trim().replace(/^#/, ''), region: String(a.region || config.platform || 'tr1').toLowerCase() };
  if (!acc.name || !acc.tag) return d;
  const i = d.list.findIndex((x) => accKey(x) === accKey(acc));
  if (i >= 0) d.list[i] = { ...d.list[i], ...acc }; else d.list.push(acc);
  if (makeMain || !d.main) d.main = accKey(acc);
  saveAccounts(d);
  return d;
}
ipcMain.handle('accounts:list', () => loadAccounts());
ipcMain.handle('accounts:add', (_e, a) => addAccount(a || {}, false));
ipcMain.handle('accounts:remove', (_e, key) => {
  const d = loadAccounts();
  d.list = d.list.filter((x) => accKey(x) !== String(key).toLowerCase());
  if (d.main === String(key).toLowerCase()) d.main = d.list[0] ? accKey(d.list[0]) : '';
  saveAccounts(d);
  return d;
});
ipcMain.handle('accounts:main', (_e, key) => { const d = loadAccounts(); d.main = String(key).toLowerCase(); saveAccounts(d); return d; });

// İstemciden gelen maçlara u.gg'deki LP değişimini ve sürüm bilgisini ekle
function mergeLp(matches, map) {
  for (const m of matches || []) {
    const x = m && map && map[String(m.id)];
    if (x) { if (x.lp != null) m.lp = x.lp; m.ver = x.ver; }
  }
}

// Arama kutusu önerileri (u.gg)
ipcMain.handle('profile:suggest', async (_e, a) => {
  try {
    const list = await suggestPlayers(a && a.q, (a && a.region) || config.platform);
    return list.map((x) => ({
      ...x, iconUrl: staticData ? staticData.profileIcon(x.icon) : null,
      tierText: x.tier ? `${TIER_TR[x.tier] || x.tier}${x.division && !['MASTER', 'GRANDMASTER', 'CHALLENGER'].includes(x.tier) ? ' ' + x.division : ''}` : ''
    }));
  } catch (e) { return []; }
});
ipcMain.handle('app:region', () => config.platform || 'tr1');

// Maç detayı (satıra tıklanınca): u.gg'den 10 oyuncunun tam istatistiği + rankları; olmazsa istemciden ranklar
ipcMain.handle('match:detail', async (_e, a) => {
  try {
    if (MOCK) return { mock: true, extra: { gold: Array.from({ length: 29 }, (_x, i) => [i, Math.round(Math.sin(i / 4) * 2600 - i * 60 + (i > 18 ? (i - 18) * 700 : 0))]), ev: [{ m: 6.2, kind: 'kurtçuk', mine: true }, { m: 9.5, kind: 'ejder', mine: false }, { m: 15.1, kind: 'ejder', mine: false }, { m: 21.4, kind: 'baron', mine: true }, { m: 24.8, kind: 'ejder', mine: true }] } };
    if (a && a.ver) {
      const t = await fetchUggMatch(a.id, a.ver, a.region || config.platform, a.name, a.tag).catch((e) => { log('u.gg maç detayı: ' + e.message); return null; });
      if (t) return { teams: fmtTeams(t, { name: a.name, tag: a.tag }, staticData), extra: t.extra || null };
    }
    if (lcuOk && Array.isArray(a && a.puuids) && a.puuids.length) {
      const ranks = {};
      await Promise.all(a.puuids.map(async (p) => {
        try {
          const r = await lcuProv.ranks(p);
          const best = (r && (r.solo || r.flex)) || null;
          if (best) ranks[p] = { tier: best.tier.toLowerCase(), text: `${TIER_TR[best.tier] || best.tier}${best.division && !['MASTER', 'GRANDMASTER', 'CHALLENGER'].includes(best.tier) ? ' ' + best.division : ''}`, lp: best.lp, flex: !r.solo };
        } catch (_) {}
      }));
      return { ranks };
    }
    return { none: true };
  } catch (e) { return { error: e.message }; }
});

// Aranan oyuncunun canlı maçı (u.gg)
const UGG_ROLE_CODE = { 1: 'JUNGLE', 2: 'UTILITY', 3: 'BOTTOM', 4: 'TOP', 5: 'MIDDLE' };
const QUEUE_TR = { 420: 'Tekli/Çiftli', 440: 'Esnek', 400: 'Normal', 430: 'Normal', 480: 'Hızlı Oyun', 490: 'Hızlı Oyun', 450: 'ARAM', 1700: 'Arena' };
// LoL istemcisi mağlubiyet sayısını vermediği için sezon galibiyet/mağlubiyeti u.gg'nin canlı maç verisinden tamamlanır
const ridKey = (n, t) => `${n}#${t}`.toLowerCase();
function applyUggRanks(ros, sc, map) {
  if (!ros || !sc || !sc.players || !map) return;
  for (const p of ros) {
    const u = map[ridKey(p.name, p.tag)]; const st = sc.players[p.key];
    if (!u || !st || !st.solo || st.solo.losses) continue;
    if (String(st.solo.tier).toUpperCase() === u.tier && (u.wins + u.losses) > 0) { st.solo.wins = u.wins; st.solo.losses = u.losses; }
  }
}
const ranksMapOf = (g) => { const m = {}; for (const t of g.teams) for (const x of t) if (x.name && x.rank) m[ridKey(x.name, x.tag)] = x.rank; return m; };
const ownRanks = { sig: '', map: null, busy: '' };
let csRanks = { sig: '', map: {} };
function loadOwnRanks() {
  if (MOCK || !roster || !sig || ownRanks.sig === sig || ownRanks.busy === sig) return;
  const me = roster.find((p) => p.me);
  if (!me || !me.name || !me.tag) return;
  const s = sig; ownRanks.busy = s;
  // u.gg maçı birkaç saniye geç görebilir: bulamazsa bir kez daha dener
  const tryOnce = (left) => fetchLiveGame(me.name, me.tag, config.platform).then((g) => {
    if (sig !== s) return;
    if (g) { ownRanks.sig = s; ownRanks.map = ranksMapOf(g); ownRanks.busy = ''; log('Sezon galibiyet/mağlubiyet sayıları u.gg\'den tamamlandı'); pushSoon(); } else if (left > 0) setTimeout(() => tryOnce(left - 1), 45000); else ownRanks.busy = '';
  }).catch(() => { if (left > 0 && sig === s) setTimeout(() => tryOnce(left - 1), 45000); else ownRanks.busy = ''; });
  tryOnce(3);
}
const liveRawCache = new Map();
async function liveRaw(a) {
  const k = `${a.name}#${a.tag}@${a.region || ''}`.toLowerCase();
  const hit = liveRawCache.get(k);
  if (hit && Date.now() - hit.t < 45e3) return hit.v;
  let v;
  if (MOCK) {
    const names = [[a.name, 'OrmanınKralı', 'Kuzey', 'yağmurdaJinx', 'DestekÇocuk'], ['SaatKuleli', 'Viegonun Gölgesi', 'zedmain', 'Kaisa Sevdası', 'Çapa']];
    const ch = [[86, 64, 103, 222, 412], [122, 234, 238, 145, 111]];
    const tiers = ['EMERALD', 'DIAMOND', 'PLATINUM', 'EMERALD', 'GOLD'];
    const mk = (t) => [4, 1, 5, 3, 2].map((role, i) => ({ name: names[t][i], tag: i === 0 && !t ? a.tag : 'TR1', c: String(ch[t][i]), role, onRole: !(t === 0 && i === 4), party: (t === 0 && i < 2) || (t === 1 && i > 2) ? 7 + t : 0,
      spells: [4, [12, 11, 14, 7, 3][i]], ks: [8010, 8010, 8112, 8008, 8439][i], cw: 20 + i * 4, cl: 14 + i * 3, rank: { tier: tiers[(i + t) % 5], division: ['II', 'IV', 'I', 'IV', 'I'][(i + t) % 5], lp: 20 + i * 13, wins: 70 + i * 9, losses: 62 + i * 7 } }));
    v = { secs: 754, queueId: 420, teams: [mk(0), mk(1)] };
  } else v = await fetchLiveGame(a.name, a.tag, a.region || config.platform);
  liveRawCache.set(k, { t: Date.now(), v });
  return v;
}
ipcMain.handle('profile:live', async (_e, a) => {
  try {
    if (!a || !a.name) return null;
    const g = await liveRaw(a);
    return g ? { queue: QUEUE_TR[g.queueId] || 'Maç', secs: g.secs } : null;
  } catch (e) { log('Canlı maç sorgusu: ' + e.message); return null; }
});
// Aranan oyuncunun maçını "Canlı maç" ekranında, kendi maçın gibi göster
const ROLE_NORM = { 1: 'JUNGLE', 2: 'UTILITY', 3: 'BOTTOM', 4: 'TOP', 5: 'MIDDLE', jungle: 'JUNGLE', supp: 'UTILITY', support: 'UTILITY', adc: 'BOTTOM', bottom: 'BOTTOM', top: 'TOP', mid: 'MIDDLE', middle: 'MIDDLE' };
let watch = null;
let watchScout = null;
ipcMain.handle('profile:watch', async (_e, a) => {
  try {
    if (!a || !a.name) return { error: 'Oyuncu yok.' };
    if (mode !== 'bekleniyor' && !MOCK) return { error: 'Şu an kendi maçın açık; bitince başka maçı izleyebilirsin.' };
    const g = await liveRaw(a);
    if (!g) return { error: 'Bu oyuncu şu an maçta değil.' };
    const lc = (x) => String(x || '').toLowerCase();
    const isHim = (x) => lc(x.name) === lc(a.name) && lc(x.tag) === lc(a.tag);
    const hisTeam = g.teams[1].some(isHim) ? 1 : 0;
    const order = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'];
    const r = [];
    g.teams.forEach((list, ti) => list.forEach((x, i) => {
      const c = champOf(x.c);
      // u.gg adını vermediği (yayıncı modu vb.) oyuncu "gizli" kart olarak gösterilir
      r.push({ key: x.name ? `${x.name}#${x.tag}` : `gizli-${ti}-${i}`, name: x.name || 'Gizli oyuncu', tag: x.tag || '', team: ti === hisTeam ? 'ORDER' : 'CHAOS', me: false, focus: isHim(x), enemy: ti !== hisTeam, hidden: !x.name, watchHidden: !x.name,
        champId: c ? c.id : null, champKey: String(x.c), champName: c ? c.name : '', position: ROLE_NORM[String(x.role).toLowerCase()] || ROLE_NORM[x.role] || '', _u: x });
    }));
    r.sort((p1, p2) => (p1.enemy ? 1 : 0) - (p2.enemy ? 1 : 0) || (order.indexOf(p1.position) + 9) % 9 - (order.indexOf(p2.position) + 9) % 9);
    if (!watchScout) watchScout = new Scout(app.getPath('userData'), pushSoon, 'riot-cache-izle.json');
    watchScout.stop();
    const sameRegion = !a.region || String(a.region).toLowerCase() === String(config.platform || '').toLowerCase();
    const ranks = ranksMapOf(g);
    const region = a.region || config.platform;
    // LoL istemcisi kapalıysa (ya da maç başka sunucudaysa) kartlar u.gg'den doldurulur: rank + son maçlar
    const uggProv = { name: 'u.gg',
      puuidFor: async (p) => (p.name && p.tag ? `${p.name}#${p.tag}` : null),
      ranks: async (id) => ({ solo: ranks[String(id).toLowerCase()] || null, flex: null }),
      profile: async () => null, masteryAll: async () => undefined, match: async () => null,
      recent: async (id, count) => { const i = String(id).lastIndexOf('#'); const r = await fetchUggMatchPage(id.slice(0, i), id.slice(i + 1), region, 1, true); return { list: r.matches.slice(0, Math.max(20, count || 0)) }; } };
    const lcuPv = !MOCK && sameRegion ? await chooseProvider() : null;
    const pv = lcuPv || (MOCK ? null : uggProv);
    const s = `izle:${a.name}#${a.tag}:${Date.now()}`;
    if (pv) watchScout.start(s, r, config.sonMacSayisi, pv);
    else {
      // LoL istemcisi kapalıysa (ya da başka bölgeyse) u.gg'nin verdiği rank ve şampiyon skoru gösterilir
      watchScout.sig = s; watchScout.players = {}; watchScout.done = true;
      for (const p of r) watchScout.players[p.key] = p.bot ? { status: 'bot' } : { status: 'tamam', solo: p._u.rank || null, flex: null, matches: [], matchIds: [] };
    }
    watch = { ranks, region, roster: r, who: `${a.name}#${a.tag}`, queue: QUEUE_TR[g.queueId] || 'Maç', secs: g.secs, at: Date.now(), full: !!lcuPv };
    log(`Canlı maç izleniyor: ${watch.who} (${pv ? pv.name : 'u.gg'})`);
    pushSoon();
    return { ok: true };
  } catch (e) { log('İzleme: ' + e.message); return { error: 'Canlı maç alınamadı.' }; }
});
// Canlı maç kartında rankın üstüne gelince: geçmiş sezon rankları (op.gg, önbellekli)
ipcMain.handle('hud:past', async (_e, a) => {
  try {
    if (!a || !a.name || !a.tag) return [];
    if (MOCK) return [{ season: 'S2025', tier: 'diamond', text: 'Elmas IV', lp: 12 }, { season: 'S2024 S3', tier: 'emerald', text: 'Zümrüt II', lp: 55 }, { season: 'S2024 S2', tier: 'platinum', text: 'Platin I', lp: 80 }];
    const list = await pastRanksFor(a.name, a.tag, (watch && watch.region) || config.platform);
    return (list || []).map((r) => ({ season: r.season, tier: String(r.tier).toLowerCase(), text: `${TIER_TR[r.tier] || r.tier}${r.division ? ' ' + r.division : ''}`, lp: r.lp }));
  } catch (_) { return []; }
});
// Canlı maç kartında isme tıklanınca: Profil sekmesinde o oyuncu açılır
ipcMain.on('hud:openprofile', (_e, rid) => {
  const r = String(rid || ''); const i = r.lastIndexOf('#');
  if (i <= 0 || !appWin || appWin.isDestroyed()) return;
  appWin.webContents.send('app:openprofile', { name: r.slice(0, i), tag: r.slice(i + 1), region: (watch && watch.region) || config.platform });
});
// Arayüzde oluşan hatalar günlüğe yazılır (aynı hata bir kez, oturum başına en çok 30)
const uiErrSeen = new Set();
ipcMain.on('hud:log', (_e, m) => { const k = String(m || '').slice(0, 200); if (!k || uiErrSeen.has(k) || uiErrSeen.size >= 30) return; uiErrSeen.add(k); log('Arayüz hatası: ' + k); });
ipcMain.on('profile:unwatch', () => { watch = null; if (watchScout) watchScout.stop(); push(); });

// ---------- arkadaş ligi: favoriler ve hesaplar arasında son 7 günün sıralaması ----------
const leagueCache = new Map();
ipcMain.handle('league:week', async (_e, a) => {
  const out = [];
  try {
    const list = ((a && a.players) || []).filter((x) => x && x.name && x.tag).slice(0, 10);
    const since = Date.now() - 7 * 86400e3;
    for (const x of list) {
      const k = `${x.name}#${x.tag}@${x.region || ''}`.toLowerCase();
      const hit = leagueCache.get(k);
      if (hit && Date.now() - hit.t < 600e3) { out.push(hit.v); continue; }
      let v;
      try {
        let p;
        if (MOCK) { const i = out.length; p = { name: x.name, tag: x.tag, solo: { tier: ['diamond', 'emerald', 'platinum', 'master'][i % 4], text: ['Elmas IV', 'Zümrüt II', 'Platin I', 'Ustalık'][i % 4], lp: 20 + i * 17 }, recent: Array.from({ length: 6 + i * 2 }, (_y, j) => ({ end: Date.now() - j * 9 * 3600e3, qid: 420, win: (j + i) % 3 !== 0, lp: (j + i) % 3 !== 0 ? 21 : -19, remake: false })) }; }
        else { const d = await fetchUggProfile(x.name, x.tag, x.region || config.platform, 20); p = buildProfile(d, staticData); }
        const gs = (p.recent || []).filter((g) => !g.remake && g.qid === 420 && g.end >= since);
        let streak = 0; const all = (p.recent || []).filter((g) => !g.remake && g.qid === 420);
        for (const g of all) { if (g.win === all[0].win) streak++; else break; }
        v = { name: p.name || x.name, tag: p.tag || x.tag, region: x.region || '', icon: p.icon || null, rank: p.solo ? { tier: p.solo.tier, text: p.solo.text, lp: p.solo.lp } : null,
          n: gs.length, w: gs.filter((g) => g.win).length, lp: gs.reduce((t, g) => t + (g.lp != null ? g.lp : 0), 0), lpKnown: gs.filter((g) => g.lp != null).length, streak: all.length ? (all[0].win ? streak : -streak) : 0 };
      } catch (e) { v = { name: x.name, tag: x.tag, region: x.region || '', error: true }; }
      if (!v.error) leagueCache.set(k, { t: Date.now(), v });
      out.push(v);
    }
  } catch (e) { log('Arkadaş ligi: ' + e.message); }
  return out;
});
// Haftalık kartı resim olarak kaydet: panoya kopyalar ve Resimler\HMC Draft klasörüne yazar
ipcMain.handle('app:capture', async (_e, a) => {
  try {
    if (!appWin || appWin.isDestroyed() || !a || !a.w || !a.h) return { error: 'Kart bulunamadı.' };
    const img = await appWin.webContents.capturePage({ x: Math.max(0, Math.round(a.x)), y: Math.max(0, Math.round(a.y)), width: Math.round(a.w), height: Math.round(a.h) });
    if (img.isEmpty()) return { error: 'Görüntü alınamadı.' };
    clipboard.writeImage(img);
    const dir = path.join(app.getPath('pictures'), 'HMC Draft');
    fs.mkdirSync(dir, { recursive: true });
    const d = new Date(); const pad = (n) => String(n).padStart(2, '0');
    const file = path.join(dir, `${String(a.name || 'kart').replace(/[^\p{L}\p{N} ._-]/gu, '')}-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.png`);
    fs.writeFileSync(file, img.toPNG());
    if (a.show) shell.showItemInFolder(file);
    return { ok: true, file };
  } catch (e) { return { error: 'Kaydedilemedi: ' + e.message }; }
});

// ---------- OTP sekmesi ----------
ipcMain.handle('otp:champs', () => {
  if (!staticData) return MOCK ? ['Aatrox', 'Ahri', 'Akali', 'Akshan', 'Alistar', 'Amumu', 'Anivia', 'Annie', 'Aphelios', 'Ashe', 'Aurora', 'Azir'].map((n, i) => ({ key: String([266, 103, 84, 166, 12, 32, 34, 1, 523, 22, 893, 268][i]), name: n, icon: null })) : [];
  return Object.values(staticData.champs).map((c) => ({ key: String(c.key), name: c.name, icon: staticData.champImg(c) })).sort((a, b) => a.name.localeCompare(b.name, 'tr'));
});
ipcMain.handle('otp:list', async (_e, a) => {
  try {
    if (!a || !a.champKey) return { error: 'Şampiyon seç.' };
    let list;
    if (MOCK) list = ['Fakerin Kuzeni#TR1', 'ahri abla#meow', 'Dokuz Kuyruk#9999', 'mid ya da afk#TR1', 'Charmed#kiss', 'tilki#fox', 'Spirit Rush#TR1'].map((x, i) => ({ name: x.split('#')[0], tag: x.split('#')[1], region: 'tr1', tier: ['CHALLENGER', 'CHALLENGER', 'GRANDMASTER', 'GRANDMASTER', 'MASTER', 'MASTER', 'MASTER'][i], division: 'I', lp: 1204 - i * 140, wr: 71 - i * 3, games: 150 + i * 31, iconId: 0 }));
    else list = await fetchOtpList(a.champKey, a.region);
    return { players: list.map((x) => ({ ...x, tierLc: x.tier.toLowerCase(), rankText: TIER_TR[x.tier] || x.tier, icon: x.iconId && staticData && staticData.profileIcon ? staticData.profileIcon(x.iconId) : null })) };
  } catch (e) { log('OTP listesi: ' + e.message); return { error: 'Liste alınamadı. İnternet bağlantını kontrol et.' }; }
});
const TRINKETS = new Set([3340, 3363, 3364, 2055, 2003, 2031, 2033, 2138, 2139, 2140]);
function otpBuildOf(ms) {
  const top = (map) => [...map.entries()].sort((x, y) => y[1].n - x[1].n)[0];
  const pages = new Map(); const spells = new Map(); const items = new Map();
  for (const m of ms) {
    const r = (m.runes || []).slice(0, 6);
    if (r.length === 6 && m.primaryStyle && m.subStyle) {
      const perks = [...r.slice(0, 4), ...r.slice(4).sort((x, y) => x - y)];
      const k = perks.join(',');
      const e = pages.get(k) || { n: 0, w: 0, perks, primary: m.primaryStyle, sub: m.subStyle };
      e.n++; if (m.win) e.w++; pages.set(k, e);
    }
    const sp = (m.summonerSpells || []).slice(0, 2).sort((x, y) => (x === 4 ? -1 : y === 4 ? 1 : x - y));
    if (sp.length === 2) { const k = sp.join(','); const e = spells.get(k) || { n: 0, sp }; e.n++; spells.set(k, e); }
    for (const id of new Set(m.items || [])) {
      const it = staticData && staticData.items[id];
      if (!id || TRINKETS.has(id) || (staticData ? (!it || (it.gold || 0) < 900) : false)) continue;
      const e = items.get(id) || { n: 0, id }; e.n++; items.set(id, e);
    }
  }
  const pg = top(pages); const sp = top(spells);
  const core = [...items.values()].sort((x, y) => y.n - x.n).slice(0, 6);
  return { n: ms.length, page: pg ? pg[1] : null, spells: sp ? sp[1].sp : [], core };
}
const otpBuildCache = new Map();
async function otpBuildRaw(a) {
  const k = `${a.name}#${a.tag}@${a.region}:${a.champKey}`.toLowerCase();
  const hit = otpBuildCache.get(k);
  if (hit && Date.now() - hit.t < 1800e3) return hit.v;
  let ms;
  if (MOCK) ms = Array.from({ length: 14 }, (_x, i) => ({ win: i % 4 !== 0, championId: a.champKey, items: [3118, 4645, 3020, 3089, 3157, i % 2 ? 3135 : 3165, 3364], summonerSpells: [4, 14], runes: [8112, 8139, 8140, 8106, 8226, 8237], primaryStyle: 8100, subStyle: 8200 }));
  else ms = await fetchOtpMatches(a.name, a.tag, a.region, a.champKey);
  const v = otpBuildOf(ms);
  // en çok kullandığı rün sayfasıyla oynadığı son maçtan (tercihen galibiyet) tam build: rün parçaları, yetenek ve eşya sırası
  v.ref = null;
  if (!MOCK && v.page) {
    const keyOf = (m) => { const r = (m.runes || []).slice(0, 6); return [...r.slice(0, 4), ...r.slice(4).sort((x, y) => x - y)].join(','); };
    const same = ms.filter((m) => m.matchId && keyOf(m) === v.page.perks.join(','));
    const pick = same.find((m) => m.win) || same[0];
    if (pick) { try { v.ref = await fetchMatchBuild(pick.matchId, pick.version, a.region, a.name, a.tag); if (v.ref) v.ref.win = !!pick.win; } catch (_) {} }
  } else if (MOCK && v.page) v.ref = { shards: [5008, 5008, 5001], prio: ['Q', 'E', 'W'], skillPath: [1, 3, 2, 1, 1, 4, 1, 3, 1, 3, 4, 3, 3, 2, 2, 4, 2, 2], finished: [3020, 3118, 4645, 3089, 3157, 3135], start: [1056, 2003], win: true };
  otpBuildCache.set(k, { t: Date.now(), v });
  return v;
}
ipcMain.handle('otp:build', async (_e, a) => {
  try {
    if (!a || !a.name || !a.champKey) return { error: 'Oyuncu yok.' };
    const b = await otpBuildRaw(a);
    const meta = runes && runes.meta;
    // istemci kapalıyken rün bilgisi yoktur: adı ve simgesi Data Dragon'dan alınır
    const perk = (id) => { const p = meta && meta.perks[id]; const d = staticData && staticData.runes && staticData.runes[id]; return { id, name: p ? p.name : d ? (d.name || String(id)) : String(id), icon: p ? p.icon : (d && staticData.runeIcon ? staticData.runeIcon(id) : null) }; };
    const it = (id) => ({ id, name: staticData && staticData.items[id] ? staticData.items[id].name : String(id), icon: staticData ? staticData.itemIcon(id) : null });
    const okItem = (id) => id && !TRINKETS.has(id) && (!staticData || (staticData.items[id] && (staticData.items[id].gold || 0) >= 900));
    const ref = b.ref ? { prio: b.ref.prio || [], skillPath: b.ref.skillPath || [], order: (b.ref.finished || []).filter(okItem).slice(0, 6).map(it), start: (b.ref.start || []).filter((id) => staticData && staticData.items[id]).slice(0, 4).map(it), shards: (b.ref.shards || []).length === 3, win: !!b.ref.win } : null;
    return { ref, n: b.n, wr: b.page ? Math.round((b.page.w / b.page.n) * 100) : null, pn: b.page ? b.page.n : 0, perks: b.page ? b.page.perks.map(perk) : [],
      spells: b.spells.map((k) => (staticData && staticData.spellIconByKey ? staticData.spellIconByKey(k) : null)).filter(Boolean),
      items: b.core.map((x) => ({ id: x.id, name: staticData && staticData.items[x.id] ? staticData.items[x.id].name : String(x.id), icon: staticData ? staticData.itemIcon(x.id) : null, pct: Math.round((x.n / Math.max(1, b.n)) * 100) })) };
  } catch (e) { log('OTP build: ' + e.message); return { error: 'Build alınamadı.' }; }
});
// Aktar: oyuncunun rünleri "HMC" rün sayfasına, eşyaları "HMC" eşya setine yüklenir (kendi sayfalarına dokunmaz)
ipcMain.handle('otp:apply', async (_e, a) => {
  try {
    if (!a || !a.name || !a.champKey) return { error: 'Oyuncu yok.' };
    const c = champOf(a.champKey);
    const b = await otpBuildRaw(a);
    if (!b.page && !b.core.length) return { error: 'Bu oyuncunun bu şampiyonla yeterli maçı yok.' };
    if (MOCK) { await new Promise((r) => setTimeout(r, 400)); return { ok: true, msg: `(Örnek veri) ${a.name} build'i aktarılırdı.` };
    }
    const out = [];
    if (b.page) {
      // u.gg maç özeti küçük rün parçalarını vermez: uyarlanabilir güç ×2 + can
      const sh = b.ref && Array.isArray(b.ref.shards) && b.ref.shards.length === 3 ? b.ref.shards : [5008, 5008, 5001];
      const r = await runes.apply({ perks: [...b.page.perks, ...sh], primary: b.page.primary, sub: b.page.sub }, c ? c.name : '', a.champKey, !!a.overwrite);
      if (r && r.needOverwrite) return r;
      out.push(r && r.ok ? 'Rünler aktarıldı' : (r && r.error) || 'Rünler aktarılamadı');
    }
    if (b.core.length) {
      const okI = (id) => id && !TRINKETS.has(id) && staticData && staticData.items[id];
      const order = b.ref ? (b.ref.finished || []).filter((id) => okI(id) && (staticData.items[id].gold || 0) >= 900).slice(0, 6) : [];
      const core = order.length >= 3 ? order : b.core.map((x) => x.id);
      const rest = b.core.map((x) => x.id).filter((id) => !core.includes(id));
      const r = await runes.applyItemSet({ start: b.ref ? (b.ref.start || []).filter(okI) : [], core, opts: rest.length ? [rest.map((id) => ({ id }))] : [], vs: [], skills: [], prio: b.ref && b.ref.prio ? b.ref.prio.join(' > ') : '' }, c ? c.name : '', a.champKey, 11);
      out.push(r && r.ok ? 'eşya seti eklendi' : (r && r.error) || 'eşya seti eklenemedi');
    }
    log(`OTP build aktarıldı: ${a.name}#${a.tag} · ${c ? c.name : a.champKey} → ${out.join(', ')}`);
    return { ok: true, msg: out.join(', ') };
  } catch (e) { return { error: e.noLcu ? 'LoL istemcisi açık değil.' : 'Aktarılamadı: ' + e.message }; }
});

// Meta sekmesi: yamanın tier listesi
ipcMain.handle('meta:tier', async (_e, a) => {
  try {
    if (staticData && !runes.patch) runes.setPatch(staticData.version);
    const v = await fetchTierList(runes.patch || '16_23', a && a.rank);
    const rows = v.rows.map((r) => { const c = champOf(r.c); return { ...r, name: c ? c.name : r.c, icon: c && staticData ? staticData.champImg(c) : null,
      worst: r.worst.map((k) => { const w = champOf(k); return w ? { name: w.name, icon: staticData ? staticData.champImg(w) : null } : null; }).filter(Boolean) }; });
    return { ...v, rows };
  } catch (e) { log('Meta: ' + e.message); return { error: 'Meta verisi alınamadı. İnternet bağlantını kontrol et.' }; }
});

// Şampiyon sıralaması (bölgede ve dünyada ilk 100'de mi?)
ipcMain.handle('profile:champRanks', async (_e, a) => {
  try {
    if (!a || !a.name) return {};
    if (MOCK) return Object.fromEntries((a.ids || []).map((id, i) => [id, { reg: i === 0 ? 12 : i === 2 ? 87 : null, world: i === 0 ? 64 : null, regN: 100, worldN: 100 }]));
    return await fetchChampRanks(a.name, a.tag, a.region || config.platform, a.ids || []);
  } catch (e) { log('Şampiyon sıralaması: ' + e.message); return {}; }
});

// Tahmini MMR: LP kazanç/kayıp farkı + son dereceli maçların lobi ortalaması (u.gg maç detayından)
const mmrCache = new Map();
// maçtaki kendi performansın (hasar payı, takımdaki sıra): maç etiketleri için, lobi sorgusuyla aynı istekten gelir
const perfCache = new Map();
const lobbyFile = () => path.join(app.getPath('userData'), 'lobi-onbellek.json');
let lobbyLoaded = false; let lobbyTimer = null;
function lobbyLoad() {
  if (lobbyLoaded) return; lobbyLoaded = true;
  try { const j = JSON.parse(fs.readFileSync(lobbyFile(), 'utf8')); const src = j && j.v ? j.v : j; for (const [k, v] of Object.entries(src || {})) if (Array.isArray(v)) mmrCache.set(k, v); for (const [k, v] of Object.entries((j && j.p) || {})) perfCache.set(k, v); } catch (_) {}
}
function lobbySave() {
  if (MOCK || lobbyTimer) return;
  lobbyTimer = setTimeout(() => { lobbyTimer = null; try { const ent = [...mmrCache.entries()].slice(-800); const keep = new Set(ent.map((x) => x[0])); fs.writeFileSync(lobbyFile(), JSON.stringify({ v: Object.fromEntries(ent), p: Object.fromEntries([...perfCache.entries()].filter((x) => keep.has(x[0]))) })); } catch (_) {} }, 5000);
}
// Bir maçtaki oyuncuların (şu anki) Tekli/Çiftli rank puanları; u.gg maç detayından, önbellekli
const lc0 = (x) => String(x || '').toLowerCase();
async function lobbyOf(region, g, name, tag) {
  lobbyLoad();
  const k = `${region}:${g.id}`;
  let v = mmrCache.get(k);
  if (v) return v;
  const t = await fetchUggMatch(g.id, g.ver, region, name, tag, true).catch(() => null);
  if (!t) return null;
  v = [];
  for (const team of t) for (const p of team.players) {
    if (p.rank && !p.rank.flex) v.push({ sc: mmr.score({ tier: p.rank.tier, division: p.rank.division, lp: p.rank.lp }), me: lc0(p.name) === lc0(name) && lc0(p.tag) === lc0(tag) });
  }
  try {
    const mine = t.find((tm) => tm.players.some((x) => x.me)); const me = mine && mine.players.find((x) => x.me);
    if (me && me.dm) {
      const all = t.flatMap((tm) => tm.players); const tot = mine.players.reduce((x, y) => x + (y.dm || 0), 0);
      perfCache.set(k, { dm: me.dm, g: me.g || 0, share: tot ? Math.round((me.dm / tot) * 100) : 0, rank: mine.players.filter((x) => (x.dm || 0) > me.dm).length + 1,
        dmTop: all.every((x) => (x.dm || 0) <= me.dm), gTop: !!me.g && all.every((x) => (x.g || 0) <= me.g), vs: me.vs || 0 });
    }
  } catch (_) {}
  mmrCache.set(k, v);
  lobbySave();
  return v;
}
async function pool(items, n, fn) {
  const q = items.slice();
  await Promise.all(Array.from({ length: Math.min(n, q.length) }, async () => { while (q.length) { const it = q.shift(); try { await fn(it); } catch (_) {} } }));
}
ipcMain.handle('profile:mmr', async (_e, a) => {
  try {
    if (!a) return null;
    const games = (a.games || []).slice(0, 20);
    if (MOCK) {
      const lob = Array.from({ length: 45 }, (_, i) => mmr.score({ tier: 'EMERALD', division: ['III', 'II', 'I', 'II'][i % 4], lp: (i * 17) % 90 }));
      return mmr.estimate(a.solo, games, lob);
    }
    const region = a.region || config.platform;
    const lob = [];
    await pool(games.filter((g) => g.ver).slice(0, 6), 4, async (g) => { const v = await lobbyOf(region, g, a.name, a.tag); if (v) lob.push(...v.filter((x) => !x.me).map((x) => x.sc)); });
    return mmr.estimate(a.solo, games, lob);
  } catch (e) { log('MMR tahmini: ' + e.message); return null; }
});
// Maç geçmişi: her maçın lobi ortalaması (10 oyuncunun şu anki Tekli/Çiftli rankı)
ipcMain.handle('profile:lobby', async (_e, a) => {
  const out = {};
  try {
    if (!a) return out;
    const games = (a.games || []).slice(0, 12);
    if (MOCK) {
      games.forEach((g, i) => { out[g.id] = { ...mmr.fromScore(2050 + ((i * 137) % 600)), n: 9 + (i % 2) }; });
      return out;
    }
    const region = a.region || config.platform;
    await pool(games.filter((g) => g.ver), 4, async (g) => {
      const v = await lobbyOf(region, g, a.name, a.tag);
      const perf = perfCache.get(`${region}:${g.id}`) || null;
      if (v && v.length >= 4) { const avg = v.reduce((x, y) => x + y.sc, 0) / v.length; out[g.id] = { ...mmr.fromScore(avg), n: v.length, perf }; }
      else out[g.id] = perf ? { perf } : null;
    });
  } catch (e) { log('Lobi ortalaması: ' + e.message); }
  return out;
});

const rawCache = new Map();
const pkey = (name, tag, region) => `${name}#${tag}#${region || ''}`.toLowerCase();
let profCacheMem = null;
let profCacheTimer = null;
const profCachePath = () => path.join(app.getPath('userData'), 'profil-onbellek.json');
function loadProfCache() {
  if (!profCacheMem) { try { profCacheMem = JSON.parse(fs.readFileSync(profCachePath(), 'utf8')); } catch (_) { profCacheMem = {}; } }
  return profCacheMem;
}
function saveProfCache(p, q) {
  try {
    if (MOCK || !p || !p.name) return;
    const c = loadProfCache();
    const { accounts, extrasPending, ...rest } = p;
    const entry = { t: Date.now(), p: rest };
    c[pkey(p.name, p.tag, p.region || config.platform)] = entry;
    if (q === '' || (typeof q === 'string' && !q.trim())) c.ben = entry;
    const keys = Object.keys(c).sort((a, b) => c[b].t - c[a].t);
    for (const k of keys.slice(13)) delete c[k];
    clearTimeout(profCacheTimer);
    profCacheTimer = setTimeout(() => { fs.writeFile(profCachePath(), JSON.stringify(c), () => {}); }, 1500);
  } catch (_) {}
}
// Profil: LoL istemcisi açıksa istemciden, kapalıysa u.gg'den (API anahtarı gerekmez)
async function profileSearch(q) {
  try {
    if (MOCK) {
      const sc = JSON.parse(fs.readFileSync(path.join(__dirname, 'mock', 'scout.json'), 'utf8'));
      const key = (typeof q === 'object' && q ? `${q.name}#${q.tag}` : String(q || '').trim()) || 'HMC#TR1';
      const st = sc[key] || sc['HMC#TR1'];
      const [name, tag] = key.split('#');
      // örnek takımlar (gerçekte istemciden ya da u.gg'den gelir)
      const live = JSON.parse(fs.readFileSync(path.join(__dirname, 'mock', 'allgamedata.json'), 'utf8')).allPlayers;
      const posOf = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'];
      const pool = ['Garen', 'LeeSin', 'Syndra', 'Jinx', 'Thresh', 'Darius', 'Viego', 'Orianna', 'Kaisa', 'Nautilus', 'Aatrox', 'Vi', 'Zed', 'Ezreal', 'Lulu'];
      const matches = st.matches.filter(Boolean).map((m, i) => {
        const mk = (side) => live.filter((x) => x.team === side).map((x, j) => {
          const me = side === 'ORDER' && x.riotIdGameName === name;
          return { name: me ? name : x.riotIdGameName, tag: me ? tag : x.riotIdTagLine, me, c: me ? m.c : pool[(i * 3 + j + (side === 'ORDER' ? 0 : 5)) % pool.length], pos: posOf[j],
            k: me ? m.k : (i + j * 3) % 11, d: me ? m.d : (i * 2 + j) % 9, a: me ? m.a : (i + j * 5) % 14, cs: me ? m.cs : 40 + ((i * 37 + j * 53) % 200),
            g: me ? m.g : 6000 + ((i * 911 + j * 701) % 9000), dm: me ? m.dm : 5000 + ((i * 1733 + j * 2711) % 26000), lvl: 11 + ((i + j) % 7),
            items: [3157, 3020, 3089, 4645, 0, 0, 3340].map((it, k) => ((k + j + i) % 5 === 4 ? 0 : it)), spells: [4, me ? 14 : 12], ks: 8112,
            rank: { tier: ['GOLD', 'PLATINUM', 'EMERALD', 'DIAMOND', 'EMERALD'][(i + j) % 5], division: ['I', 'II', 'III', 'IV'][(i + j) % 4], lp: (i * 13 + j * 29) % 100 } };
        });
        return { ...m, lp: [420, 440].includes(m.q) ? (m.w ? 19 + (i % 4) : -(16 + (i % 5))) : null, teams: [{ win: m.w, players: mk('ORDER'), ov: { kills: 20 + i, gold: 52000 + i * 900, towers: m.w ? 9 : 3, dragons: m.w ? 3 : 1, barons: m.w ? 1 : 0 } }, { win: !m.w, players: mk('CHAOS'), ov: { kills: 14 + i, gold: 47000 + i * 700, towers: m.w ? 3 : 8, dragons: m.w ? 1 : 3, barons: m.w ? 0 : 1 } }] };
      });
      const pastRanks = [{ season: 'S2025', tier: 'DIAMOND', division: 'IV', lp: 12 }, { season: 'S2024 S3', tier: 'EMERALD', division: 'II', lp: 55 }, { season: 'S2024 S2', tier: 'PLATINUM', division: 'I', lp: 80 }];
      if (q && q.__more) return { recent: buildProfile({ name, tag, matches: matches.map((m) => ({ ...m, id: `${m.id}-${q.__more}`, end: m.end - q.__more * 86400000 * 3 })) }, staticData).recent, more: q.__more < 3 ? { kind: 'mock', key, page: q.__more + 1 } : null };
      const seasonChamps = [['103', 31, 17, 45, 255, 553], ['238', 17, 9, 159, 130, 230], ['134', 16, 6, 125, 109, 305], ['99', 13, 6, 118, 99, 268], ['157', 12, 7, 116, 100, 161], ['412', 12, 5, 16, 138, 294]].map(([c, n, w, k, d2, a]) => ({ c, n, w, k, d: d2, a }));
      return { ...buildProfile({ name, tag, rk: { solo: st.solo, flex: st.flex, peak: st.peak }, pf: { level: st.level, icon: 29 }, mm: undefined, matches, pastRanks, seasonChamps, opPeaks: { seasonPeak: { tier: 'DIAMOND', division: 'II', lp: 41, season: 'Bu sezon' }, allPeak: { tier: 'MASTER', division: '', lp: 81, season: 'S2025' } } }, staticData), source: 'örnek veri', region: 'tr1', accounts: loadAccounts(), more: { kind: 'mock', key, page: 1 } };
    }
    let who = null;
    if (q && typeof q === 'object') who = { name: q.name, tag: q.tag, region: q.region };
    else {
      const text = String(q || '').trim();
      if (text) {
        const i = text.lastIndexOf('#');
        if (i < 1) return { error: 'İsmi etiketiyle birlikte yaz: İsim#TAG (örnek: HMC#TR1).', accounts: loadAccounts() };
        who = { name: text.slice(0, i).trim(), tag: text.slice(i + 1).trim(), region: config.platform };
      }
    }
    // istemci denetimi yavaş olabildiği için yakın zamanda bakıldıysa tekrarlanmaz
    if (!lcuOk && Date.now() - lastLcuCheck > 15000) await checkLcu(true);
    // Varsayılan: istemcideki hesap; istemci kapalıysa ana kayıtlı hesap
    if (!who) {
      if (lcuOk) {
        let me = null;
        try { me = await lcuProv.me(); } catch (_) { lcuOk = false; }
        if (me && me.puuid) {
          const accs = addAccount({ name: me.gameName || me.displayName, tag: me.tagLine, region: config.platform }, !loadAccounts().main);
          const pr = pastRanksFor(me.gameName || me.displayName, me.tagLine, config.platform);
          const scP = seasonChampsFor(me.gameName || me.displayName, me.tagLine, config.platform);
          const lpP = fetchUggLp(me.gameName || me.displayName, me.tagLine, config.platform).catch(() => ({}));
          const d = await fetchProfile(lcuProv, { puuid: me.puuid, name: me.gameName || me.displayName || '?', tag: me.tagLine || '' }, 20);
          try { const so = d.rk && d.rk.solo; myRankTier = so && so.tier ? String(so.tier).toLowerCase() : ''; myRankText = so && so.tier ? `${TIER_TR[so.tier] || so.tier}${so.division && !['MASTER', 'GRANDMASTER', 'CHALLENGER'].includes(so.tier) ? ' ' + so.division : ''} · ${so.lp || 0} LP` : ''; } catch (_) {}
          const meta = { source: 'LoL istemcisi', mine: true, region: config.platform, more: d.matches.length >= 20 ? { kind: 'lcu', puuid: d.puuid, name: d.name, tag: d.tag, region: config.platform, beg: 20 } : null };
          rawCache.set(pkey(d.name, d.tag, config.platform), { d, pr, scP, lpP, meta });
          return { ...buildProfile(d, staticData), ...meta, accounts: accs, extrasPending: true };
        }
      }
      const accs = loadAccounts();
      const main = accs.list.find((x) => accKey(x) === accs.main) || accs.list[0];
      if (!main) return { needAccount: true, accounts: accs };
      who = main;
    }
    let d = null;
    let source = '';
    const pr = pastRanksFor(who.name, who.tag, who.region || config.platform);
    const scP = seasonChampsFor(who.name, who.tag, who.region || config.platform);
    let lpP = null;
    if (lcuOk && String(who.region || config.platform).toLowerCase() === String(config.platform).toLowerCase()) {
      lpP = fetchUggLp(who.name, who.tag, who.region || config.platform).catch(() => ({}));
      try { d = await fetchProfile(lcuProv, { name: who.name, tag: who.tag }, 20); source = 'LoL istemcisi'; } catch (e) { log('İstemciden profil alınamadı: ' + e.message); lcuOk = false; }
      if (d && d.error) d = null;
      if (!d) lpP = null;
    }
    if (!d) { d = await fetchUggProfile(who.name, who.tag, who.region || config.platform, 20); source = 'u.gg'; }
    const more = source === 'u.gg' ? (d.matches.length >= 20 ? { kind: 'ugg', name: d.name, tag: d.tag, region: who.region || config.platform, page: 2 } : null)
      : (d.matches.length >= 20 ? { kind: 'lcu', puuid: d.puuid, name: d.name, tag: d.tag, region: who.region || config.platform, beg: 20 } : null);
    const meta = { source, region: who.region || config.platform, more };
    rawCache.set(pkey(d.name, d.tag, meta.region), { d, pr, scP, lpP, meta });
    return { ...buildProfile(d, staticData), ...meta, accounts: loadAccounts(), extrasPending: true };
  } catch (e) {
    log(`Profil hatası: ${e.message}`);
    return { error: e.notFound ? e.message : 'Profil alınamadı. İnternet bağlantını kontrol et.', accounts: loadAccounts() };
  }
}
ipcMain.handle('profile:search', async (_e, q) => {
  const t0 = Date.now();
  const r = await profileSearch(q);
  if (r && r.name && !r.error) { log(`Profil yüklendi: ${r.name}#${r.tag} (${r.source}, ${Date.now() - t0} ms)`); saveProfCache(r, q); }
  return r;
});
// Yavaş gelen ekler (op.gg geçmiş sezonlar ve zirve, u.gg sezon şampiyonları, maç başı LP): profil beklemeden açılır, bunlar sonra eklenir
ipcMain.handle('profile:extras', async (_e, a) => {
  try {
    const k = a && pkey(a.name, a.tag, a.region);
    const r = k && rawCache.get(k);
    if (!r) return null;
    const t0 = Date.now();
    const [past, sc, lp] = await Promise.all([r.pr, r.scP, r.lpP || null]);
    r.d.pastRanks = past; r.d.opPeaks = peaksOf(past); r.d.seasonChamps = sc;
    if (lp) mergeLp(r.d.matches, lp);
    const out = { ...buildProfile(r.d, staticData), ...r.meta };
    log(`Profil ekleri yüklendi: ${out.name}#${out.tag} (${Date.now() - t0} ms)`);
    saveProfCache(out, r.meta.mine ? '' : null);
    if (rawCache.size > 8) rawCache.delete(rawCache.keys().next().value);
    return out;
  } catch (e) { log('Profil ekleri: ' + e.message); return null; }
});
// Son açılan profiller diskte saklanır: aynı profil tekrar açılınca anında görünür, arkada yenilenir
ipcMain.handle('profile:cached', (_e, q) => {
  try {
    if (MOCK) return null;
    const k = q && typeof q === 'object' ? pkey(q.name, q.tag, q.region || config.platform) : (String(q || '').trim() ? null : 'ben');
    const c = k && loadProfCache()[k];
    if (!c || Date.now() - c.t > 14 * 86400e3) return null;
    return { ...c.p, accounts: loadAccounts(), stale: true, cachedAt: c.t };
  } catch (_) { return null; }
});

// Maç geçmişi: kaydırdıkça daha eski maçlar (20'şer)
ipcMain.handle('profile:more', async (_e, m) => {
  try {
    if (!m) return { recent: [], more: null };
    if (m.kind === 'mock') {
      const [name, tag] = String(m.key).split('#');
      return await profileSearch({ name, tag, __more: m.page });
    }
    if (m.kind === 'lcu') {
      let d = null;
      try { await checkLcu(true); if (lcuOk) d = await fetchProfile(lcuProv, { puuid: m.puuid, name: m.name, tag: m.tag }, 20, m.beg); } catch (_) {}
      if (d && !d.error && d.matches.length) {
        const page = Math.floor(m.beg / 20) + 1;
        const lp = { ...(await fetchUggLp(m.name, m.tag, m.region, page).catch(() => ({}))), ...(await fetchUggLp(m.name, m.tag, m.region, page + 1).catch(() => ({}))) };
        mergeLp(d.matches, lp);
        return { recent: buildProfile({ ...d, name: m.name, tag: m.tag }, staticData).recent, more: d.matches.length >= 20 ? { ...m, beg: m.beg + 20 } : { kind: 'ugg', name: m.name, tag: m.tag, region: m.region, page: Math.floor(m.beg / 20) + 2 } };
      }
      // istemci daha eskisini vermiyorsa u.gg'den devam et
      m = { kind: 'ugg', name: m.name, tag: m.tag, region: m.region, page: Math.floor(m.beg / 20) + 1 };
    }
    const r = await fetchUggMatchPage(m.name, m.tag, m.region, m.page);
    return { recent: buildProfile({ name: m.name, tag: m.tag, matches: r.matches }, staticData).recent, more: r.done || m.page >= 25 ? null : { ...m, page: m.page + 1 } };
  } catch (e) {
    log('Eski maçlar alınamadı: ' + e.message);
    return { error: 'Eski maçlar alınamadı.', more: m };
  }
});

// ---------- Discord durumu ----------
const discord = new DiscordPresence((m) => log(m));
const HMC_LOGO = 'https://raw.githubusercontent.com/sadasds74/hmc-draft/main/assets/icon.png';
let csSince = 0;
let lastQueueName = '';
let myRankText = ''; let myRankTier = '';
const DC_RAW = 'https://raw.githubusercontent.com/sadasds74/hmc-draft/main/assets';
const DC_LOGO = `${DC_RAW}/discord-logo.png`;
const DC_TIERS = ['iron', 'bronze', 'silver', 'gold', 'platinum', 'emerald', 'diamond', 'master', 'grandmaster', 'challenger'];
const dcRank = () => (DC_TIERS.includes(myRankTier) ? `${DC_RAW}/rank/${myRankTier}.png` : null);
const GAME_MODE_TR = { CLASSIC: 'Sihirdar Vadisi', ARAM: 'ARAM', CHERRY: 'Arena', URF: 'URF', ONEFORALL: 'Hepsi Bir', NEXUSBLITZ: 'Nexus Blitz', PRACTICETOOL: 'Antrenman' };
// Herkes aynı Discord uygulamasını kullanır (kimlik herkese açık bir sayıdır, gizli değildir)
const DISCORD_APP_ID = '1578171795054526526';
let uiTab = 'profil'; let idleSince = 0;
ipcMain.on('app:tabnow', (_e, t) => { uiTab = String(t || 'profil'); try { updatePresence(); } catch (_) {} });
function updatePresence() {
  if (!config || config.discordDurum !== true) { discord.setClientId(''); return; }
  discord.setClientId(DISCORD_APP_ID);
  const assets = (champ) => {
    const c = champ ? champOf(champ) : null;
    const img = c && staticData ? staticData.champImg(c) : null;
    // büyük resim şampiyon, köşedeki rozet rank amblemi (derecesizse HMC logosu)
    const rk = dcRank();
    return { large_image: img || DC_LOGO, large_text: c ? c.name : 'HMC Draft', small_image: rk || DC_LOGO, small_text: rk ? (myRankText || 'HMC Draft') : 'HMC Draft' };
  };
  let act = null;
  if (mode === 'oyunda' && liveData && liveData.gameData) {
    const me = (roster || []).find((p) => p.me) || null;
    const lp = (liveData.allPlayers || []).find((p) => me && (p.riotIdGameName || '') === me.name) || null;
    const sc = lp && lp.scores ? `${lp.scores.kills || 0}/${lp.scores.deaths || 0}/${lp.scores.assists || 0}` : '';
    const qn = lastQueueName || GAME_MODE_TR[liveData.gameData.gameMode] || 'Maçta';
    act = {
      type: 0,
      details: `${me ? me.champName : 'Maçta'} · ${qn}`,
      state: [sc ? `KDA ${sc}` : '', myRankText].filter(Boolean).join(' · ') || 'Maçta',
      timestamps: { start: Math.round(Date.now() - (Number(liveData.gameData.gameTime) || 0) * 1000) },
      assets: assets(me && (me.champKey || me.champId)),
      status_display_type: 2
    };
  } else if (csState && csState.active) {
    if (!csSince) csSince = Date.now();
    if (csState.queue) lastQueueName = csState.queue;
    const me = (csState.roster || []).find((p) => p.me) || null;
    act = {
      type: 0,
      details: me && me.champKey ? `Seçimde: ${(champOf(me.champKey) || {}).name || ''}` : 'Şampiyon seçiminde',
      state: [csState.queue, myRankText].filter(Boolean).join(' · ') || 'Şampiyon seçimi',
      timestamps: { start: csSince },
      assets: assets(me && me.champKey),
      status_display_type: 2
    };
  }
  if (!(csState && csState.active)) csSince = 0;
  // boşta: uygulama penceresi açıksa hangi sekmede olduğunu gösterir
  if (!act && appWin && !appWin.isDestroyed() && appWin.isVisible()) {
    if (!idleSince) idleSince = Date.now();
    const txt = { profil: 'Profilde geziyor', meta: 'Meta listesine bakıyor', otp: 'OTP buildlerine bakıyor', secim: 'Şampiyon seçimi ekranında', canli: watch ? 'Canlı maç izliyor' : 'Canlı maç ekranında' }[uiTab] || 'Profilde geziyor';
    act = { type: 0, details: txt, state: myRankText || 'HMC Draft', timestamps: { start: idleSince }, assets: dcRank() ? { large_image: dcRank(), large_text: myRankText || 'HMC Draft', small_image: DC_LOGO, small_text: 'HMC Draft' } : { large_image: DC_LOGO, large_text: 'HMC Draft' }, status_display_type: 2 };
  } else idleSince = 0;
  discord.set(act);
}

// ---------- ana döngü ----------
async function tick() {
  const before = mode;
  let data = null;
  try {
    data = MOCK_CS ? null : MOCK ? live.mock(path.join(__dirname, 'mock', 'allgamedata.json'), MOCK_END) : await live.fetchAll();
  } catch (_) { data = null; }

  if (data && Array.isArray(data.allPlayers) && data.allPlayers.length && data.gameData) {
    const r = rosterFromLive(data);
    const s = sigOf(r);
    if (s !== sig) newGame(s, r, true);
    else roster = r.map((p) => { const o = roster.find((q) => q.key === p.key) || {}; return { ...p, puuid: o.puuid, position: o.position || p.position }; });
    liveData = data;
    const ended = (data.events?.Events || []).some((e) => e.EventName === 'GameEnd');
    if (ended) enterPostgame();
    else if (mode !== 'macsonu') mode = 'oyunda';
    learnMe();
  } else {
    if (mode === 'oyunda') enterPostgame();
    checkPregame();
  }

  if (before !== mode) updateTray();
  if (before === 'yukleniyor' && mode === 'oyunda' && autoShown && visible) { log('Maç başladı: yükleme ekranı paneli kapatılıyor'); setVisible(false); }
  ensureToggle(mode === 'yukleniyor' || mode === 'oyunda' || mode === 'macsonu');
  updateKeyWatch();
  // maç başlayınca/bitince Tab'lı kısayolları al/bırak
  const wasGame = before === 'oyunda' || before === 'macsonu';
  const isGame = mode === 'oyunda' || mode === 'macsonu';
  if (wasGame !== isGame && /Tab/i.test(Object.values(config.kisayollar || {}).join(' '))) registerHotkeys();
  // oyun başlayınca açık uygulama penceresi seçim ekranındaysa Canlı maç sekmesine geçsin
  // maç yüklenirken / başlayınca Canlı maç sekmesi açılır (oyunun önüne geçmeden); maç bitince özet aynı sekmede öne gelir
  const isLive = (m) => m === 'yukleniyor' || m === 'oyunda';
  if (!MOCK && !isLive(before) && isLive(mode) && before !== 'macsonu') { log('Maç başlıyor: Canlı maç sekmesi açılıyor'); openAppWindow('canli', true); }
  if (!MOCK && before !== 'macsonu' && mode === 'macsonu' && config.macSonuOtomatikAc !== false) { log('Maç bitti: özet açılıyor'); openAppWindow('canli', false); }
  // maç bitince kendi profilin arka planda yenilenir (u.gg maçı işleyene kadar birkaç kez)
  if (!MOCK && before !== 'macsonu' && mode === 'macsonu') for (const ms of [45e3, 150e3, 360e3]) setTimeout(() => { try { if (appWin && !appWin.isDestroyed()) appWin.webContents.send('app:refreshown'); } catch (_) {} }, ms);
  push();
  try { updatePresence(); } catch (_) {}
  setTimeout(tick, mode === 'oyunda' ? Math.max(500, Number(config.yenilemeMs) || 1000) : 2500);
}

// ---------- başlangıç ----------
process.on('unhandledRejection', (e) => { console.error('unhandledRejection', e); try { log(`Beklenmeyen hata: ${e && e.stack || e}`); } catch (_) {} });
process.on('uncaughtException', (e) => { console.error('uncaughtException', e); try { log(`Beklenmeyen hata: ${e && e.stack || e}`); } catch (_) {} });
// Ekran kartını kullanma (oyunla yarışmasın, bellek azalsın). config.json: "donanimHizlandirma": true ile açılır.
try {
  const early = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8').replace(/^\uFEFF/, ''));
  if (!early.donanimHizlandirma) app.disableHardwareAcceleration();
} catch (_) { app.disableHardwareAcceleration(); }
app.commandLine.appendSwitch('js-flags', '--max-old-space-size=96');

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // zaten açıkken kısayola tekrar tıklanınca uygulama penceresi öne gelir
  app.on('second-instance', (_e, argv) => {
    // "Uygulamalar" listesinden kaldırırken uygulama zaten açıksa
    if (argv && argv.includes('--kaldir')) { installer.uninstall().then((ok) => { if (ok) app.quit(); }); return; }
    openAppWindow(csState.active ? 'secim' : 'profil');
  });
  app.whenReady().then(async () => {
    if (process.platform === 'win32') app.setAppUserModelId('com.hmc.lolhud');
    log.init(app.getPath('userData'));
    log(`${APP_NAME} ${app.getVersion()} başladı`);
    config = loadConfig();
    if (process.argv.includes('--kaldir')) { await installer.uninstall(); app.exit(0); return; }
    // İndirilen klasörden ilk açılış: bilgisayara kur, kısayolları oluştur ve kurulu kopyayı aç
    if (installer.shouldInstall(MOCK)) {
      showSplash();
      let moved = false;
      try { moved = installer.planMove(); } catch (e) { log('Taşıma hazırlanamadı: ' + e.message); }
      if (moved) { app.releaseSingleInstanceLock(); app.exit(0); return; }
      try {
        const exe = await installer.install();
        app.releaseSingleInstanceLock();
        try {
          const child = spawn(exe, ['--kuruldu', path.dirname(process.execPath)], { cwd: path.dirname(exe), detached: true, stdio: 'ignore' });
          await new Promise((ok, no) => { child.once('spawn', ok); child.once('error', no); });
          child.unref();
        } catch (e) {
          // Windows yeni kopyayı buradan açtırmadıysa: kısayolları hazırla, kullanıcı oradan açsın
          log('Kurulan kopya açılamadı: ' + e.message);
          installer.shortcutsFor(exe);
          hideSplash(true);
          await dialog.showMessageBox({ type: 'info', title: APP_NAME, message: `${APP_NAME} bilgisayarına kuruldu.`, detail: 'Masaüstündeki "HMC Draft" kısayoluyla açabilirsin.', buttons: ['Tamam'] });
        }
        app.exit(0);
        return;
      } catch (e) { log('Kurulum yapılamadı, bu klasörden çalışılıyor: ' + e.message); hideSplash(true); }
    }
    const kIdx = process.argv.indexOf('--kuruldu');
    const oldDir = kIdx >= 0 ? process.argv[kIdx + 1] : null;
    if (installer.enabled(MOCK) && installer.isInstalled()) installer.ensureRegistered(app.getVersion()).catch(() => {});
    showSplash();
    loadMe();
    applyApi();
    if (!config.gizliykenBellekBosalt) createWindow();
    createTray();
    registerHotkeys();
    applyAutoStart();
    desktopShortcut(!!oldDir);
    startUpdater();
    const dd = ddragon.load(config.dil, app.getPath('userData')).then((s) => { staticData = s; push(); return s; });
    await Promise.race([dd, new Promise((r) => setTimeout(r, 4000))]); // simgeler en fazla 4 sn beklenir
    emblems.load(app.getPath('userData')).then((m) => { emblemMap = m; if (win) win.webContents.send('emblems', m); if (appWin) appWin.webContents.send('emblems', m); });
    runes.load(config.dil).then(() => { pushSoon(); sendRuneMeta(); }).catch(() => {});
    // rank çerçeveleri kartlardan kaldırıldı: çerçeve görselleri artık indirilmiyor
    tick();
    // Açılışta uygulama penceresi profil ekranıyla gelir; logo animasyonu bitip kaybolduktan sonra açılır.
    // (Windows açılınca başlarken tepside sessiz kalır)
    const openMain = () => { if (!MOCK && !process.argv.includes('--baslangic') && config.acilistaPencere !== false) openAppWindow(csState.active ? 'secim' : 'profil'); };
    hideSplash(false, () => { openMain(); if (oldDir) setTimeout(() => installer.offerCleanup(oldDir).catch(() => {}), 1500); });
    if (MOCK_CS) { mockChampSelect(); openAppWindow('secim'); }
    else if (MOCK) setVisible(true);
  });
  app.on('will-quit', () => { globalShortcut.unregisterAll(); try { keyWatch.stop(); } catch (_) {} });
  app.on('window-all-closed', () => {});
}

ipcMain.on('ready', (e) => {
  // gömülü görünüm (uygulama penceresindeki Canlı maç sekmesi) kendi simgelerini ister
  if (e.senderFrame && e.sender && e.senderFrame !== e.sender.mainFrame) { try { e.senderFrame.send('emblems', emblemMap); e.senderFrame.send('frames', frameMap); } catch (_) {} }
  push();
});
ipcMain.on('hud:embedPage', (_e, i) => {
  const set = pageSet();
  const n = PAGES[set].length;
  pageIdx[set] = ((Number(i) || 0) % n + n) % n;
  push();
});
