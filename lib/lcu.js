'use strict';
// LoL istemcisinin (League Client) yerel arayüzü. API anahtarı gerektirmez:
// istemci senin hesabınla giriş yapmış olduğu için rank ve maç geçmişi buradan alınır.
// Bağlantı bilgisi LeagueClientUx.exe'nin komut satırından ya da "lockfile" dosyasından okunur.

const https = require('https');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const log = require('./log');

const agent = new https.Agent({ rejectUnauthorized: false, keepAlive: true });

function powershell(cmd) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve('');
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], { windowsHide: true, timeout: 8000 },
      (err, out) => resolve(err ? '' : String(out || '')));
  });
}

class Lcu {
  constructor(cfg) {
    this.cfg = cfg || {};
    this.creds = null;
    this.lastTry = 0;
  }

  async discover() {
    const out = await powershell(`(Get-CimInstance Win32_Process -Filter "name='LeagueClientUx.exe'").CommandLine`);
    const port = (/--app-port=(\d+)/.exec(out) || [])[1];
    const token = (/--remoting-auth-token=([\w-]+)/.exec(out) || [])[1];
    if (port && token) return { port, token, via: 'işlem' };
    const inst = (/--install-directory=([^"]+?)"?\s--/.exec(out) || [])[1];
    const dirs = [
      this.cfg.lolKlasoru, inst,
      'C:\\Riot Games\\League of Legends', 'D:\\Riot Games\\League of Legends', 'E:\\Riot Games\\League of Legends',
      'C:\\Program Files\\Riot Games\\League of Legends', 'C:\\Program Files (x86)\\Riot Games\\League of Legends',
      'D:\\Games\\Riot Games\\League of Legends', 'D:\\Oyunlar\\Riot Games\\League of Legends'
    ].filter(Boolean);
    for (const d of dirs) {
      try {
        const parts = fs.readFileSync(path.join(d, 'lockfile'), 'utf8').split(':');
        if (parts.length >= 5) return { port: parts[2], token: parts[3], via: `lockfile (${d})` };
      } catch (_) {}
    }
    return null;
  }

  async ensure() {
    if (this.creds) return this.creds;
    if (Date.now() - this.lastTry < 5000) return null;
    this.lastTry = Date.now();
    this.creds = await this.discover();
    log(this.creds ? `LoL istemcisi bulundu: ${this.creds.via}, port ${this.creds.port}` : 'LoL istemcisi bulunamadı (açık mı?)');
    return this.creds;
  }

  get(p) { return this.request('GET', p); }

  // GET dışındaki istekler yalnızca kullanıcının tuşa basmasıyla yapılır (ör. rün sayfası aktarma)
  async request(method, p, body) {
    const c = await this.ensure();
    if (!c) { const e = new Error('LoL istemcisi yok'); e.noLcu = true; throw e; }
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
    return new Promise((resolve, reject) => {
      const headers = { Authorization: 'Basic ' + Buffer.from('riot:' + c.token).toString('base64'), Accept: 'application/json' };
      if (data) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = data.length; }
      const req = https.request({
        method, host: '127.0.0.1', port: c.port, path: p, agent, timeout: 6000, headers
      }, (res) => {
        let b = '';
        res.setEncoding('utf8');
        res.on('data', (d) => { b += d; });
        res.on('end', () => {
          // oyun akışı oturumu yokken 404 dönmesi olağan: günlüğü doldurmasın
          if (res.statusCode === 404) { if (!/\/lol-gameflow\/v1\/session/.test(p)) log(`LCU 404: ${p.split('?')[0].replace(/[0-9a-f-]{30,}/gi, '<id>')}`); return resolve(null); }
          if (res.statusCode >= 400) {
            let msg = '';
            try { const j = JSON.parse(b); msg = j.message || j.errorCode || ''; } catch (_) {}
            log(`LCU ${method} HTTP ${res.statusCode}: ${p.split('?')[0].replace(/[0-9a-f-]{30,}/gi, '<id>')} ${msg}`);
            const e = new Error(msg || `LCU HTTP ${res.statusCode}`); e.status = res.statusCode; return reject(e);
          }
          try { resolve(b ? JSON.parse(b) : null); } catch (_) { resolve(null); }
        });
      });
      req.on('timeout', () => req.destroy(new Error('zaman aşımı')));
      req.on('error', (e) => { this.creds = null; reject(e); });
      if (data) req.write(data);
      req.end();
    });
  }

  async available() {
    try { return !!(await this.get('/lol-summoner/v1/current-summoner')); } catch (_) { return false; }
  }
}

// ---------- Scout için veri sağlayıcı ----------
const enc = encodeURIComponent;

function normRank(q) {
  if (!q || !q.tier || q.tier === 'NONE' || q.tier === '') return null;
  return {
    tier: String(q.tier).toUpperCase(),
    division: q.division && q.division !== 'NA' ? q.division : 'I',
    lp: q.leaguePoints || 0,
    wins: q.wins || 0,
    losses: q.losses || 0,
    hot: false
  };
}

const TIER_ORDER = ['IRON', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'EMERALD', 'DIAMOND', 'MASTER', 'GRANDMASTER', 'CHALLENGER'];
const DIV_ORDER = ['IV', 'III', 'II', 'I'];
// En yüksek rank: bu sezonun zirvesi, geçen sezonun zirvesi ve sezon sonu derecelerinden en iyisi
function peakOf(r) {
  const qm = (r && r.queueMap) || {};
  const cands = [];
  const add = (tier, div, when) => {
    const t = String(tier || '').toUpperCase();
    const ti = TIER_ORDER.indexOf(t);
    if (ti < 0) return;
    const apex = ti >= 7;
    const di = apex ? 3 : Math.max(0, DIV_ORDER.indexOf(String(div || '').toUpperCase()));
    cands.push({ tier: t, division: apex ? '' : DIV_ORDER[di], when, score: ti * 4 + di });
  };
  for (const q of [qm.RANKED_SOLO_5x5, qm.RANKED_FLEX_SR]) {
    if (!q) continue;
    add(q.tier, q.division, 'şu an');
    add(q.highestTier, q.highestDivision, 'bu sezon');
    add(q.previousSeasonHighestTier, q.previousSeasonHighestDivision, 'geçen sezon');
    add(q.previousSeasonEndTier, q.previousSeasonEndDivision, 'geçen sezon');
  }
  add(r && r.highestPreviousSeasonEndTier, r && r.highestPreviousSeasonEndDivision, 'geçen sezon');
  if (!cands.length) return null;
  cands.sort((a, b) => b.score - a.score);
  return cands[0];
}

// Maçta kullanılan rünler: [ana ağaç, ikincil ağaç, 6 rün, (varsa) 3 istatistik parçası]
function runesOf(st) {
  if (!st || !st.perkPrimaryStyle || !st.perk0) return undefined;
  const r = [st.perkPrimaryStyle, st.perkSubStyle, st.perk0, st.perk1, st.perk2, st.perk3, st.perk4, st.perk5];
  if (st.statPerk0 && st.statPerk1 && st.statPerk2) r.push(st.statPerk0, st.statPerk1, st.statPerk2);
  return r.every(Boolean) ? r : undefined;
}

function lane(p) {
  const tl = p.timeline || {};
  const role = String(tl.role || '').toUpperCase();
  if (role.includes('SUPPORT')) return 'UTILITY';
  const l = String(tl.lane || '').toUpperCase();
  if (l === 'BOT' || l === 'BOTTOM') return 'BOTTOM';
  if (l === 'MID' || l === 'MIDDLE') return 'MIDDLE';
  return ['TOP', 'JUNGLE'].includes(l) ? l : '';
}

class LcuProvider {
  constructor(lcu) {
    this.lcu = lcu;
    this.name = 'LoL istemcisi';
    this.sum = new Map();
  }

  async summoner(puuid) {
    if (this.sum.has(puuid)) return this.sum.get(puuid);
    let s = null;
    for (const p of [`/lol-summoner/v2/summoners/puuid/${puuid}`, `/lol-summoner/v1/summoners-by-puuid-cached/${puuid}`, `/lol-summoner/v1/summoners/by-puuid/${puuid}`]) {
      try { s = await this.lcu.get(p); } catch (_) { s = null; }
      if (s && (s.puuid || s.gameName || s.summonerLevel)) break;
      s = null;
    }
    if (s) this.sum.set(puuid, s);
    return s;
  }

  async puuidFor(p) {
    if (p.puuid) return p.puuid;
    const tries = [
      `/lol-summoner/v1/alias/lookup?gameName=${enc(p.name)}&tagLine=${enc(p.tag)}`,
      `/lol-summoner/v1/summoners?name=${enc(`${p.name}#${p.tag}`)}`
    ];
    for (const t of tries) {
      try {
        const r = await this.lcu.get(t);
        const pu = r && (r.puuid || (Array.isArray(r) && r[0] && r[0].puuid));
        if (pu) return pu;
      } catch (e) { if (e.noLcu) throw e; }
    }
    return null;
  }

  async ranks(puuid) {
    const r = await this.lcu.get(`/lol-ranked/v1/ranked-stats/${puuid}`);
    const qm = (r && r.queueMap) || {};
    return { solo: normRank(qm.RANKED_SOLO_5x5), flex: normRank(qm.RANKED_FLEX_SR), peak: peakOf(r) };
  }

  async profile(puuid) {
    const s = await this.summoner(puuid);
    return s ? { level: s.summonerLevel || null, icon: s.profileIconId != null ? s.profileIconId : null } : null;
  }

  // Tüm şampiyon ustalıkları: { championId: {level, points, last} } | undefined (bilinmiyor)
  async masteryAll(puuid) {
    const toMap = (arr) => {
      if (!Array.isArray(arr) || !arr.length) return undefined;
      const m = {};
      for (const x of arr) m[String(x.championId)] = { level: x.championLevel, points: x.championPoints, last: x.lastPlayTime || 0 };
      return m;
    };
    try {
      const r = toMap(await this.lcu.get(`/lol-champion-mastery/v1/${puuid}/champion-mastery`));
      if (r) return r;
    } catch (_) {}
    try {
      const s = await this.summoner(puuid);
      if (s && s.summonerId) {
        const r = toMap(await this.lcu.get(`/lol-collections/v1/inventories/${s.summonerId}/champion-mastery`));
        if (r) return r;
      }
    } catch (_) {}
    return undefined;
  }

  async phase() {
    try { return await this.lcu.get('/lol-gameflow/v1/gameflow-phase'); } catch (_) { return null; }
  }

  async me() {
    if (this._me) return this._me;
    try { this._me = await this.lcu.get('/lol-summoner/v1/current-summoner'); } catch (_) { this._me = null; }
    return this._me;
  }

  async queueInfo() {
    try {
      const s = await this.lcu.get('/lol-gameflow/v1/session');
      const q = (s && s.gameData && s.gameData.queue) || {};
      return { name: q.description || q.shortName || '', mapId: q.mapId || (s && s.map && s.map.id) || 11 };
    } catch (_) { return { name: '', mapId: 11 }; }
  }

  async queueName() {
    try {
      const s = await this.lcu.get('/lol-gameflow/v1/session');
      return (s && s.gameData && s.gameData.queue && (s.gameData.queue.description || s.gameData.queue.shortName)) || '';
    } catch (_) { return ''; }
  }

  // Şampiyon seçimi: kendi takımın (isimleri gizli olanlar gizli kalır) + rakip seçimleri
  async champSelect(S) {
    const s = await this.lcu.get('/lol-champ-select/v1/session');
    if (!s || !Array.isArray(s.myTeam)) return null;
    const me = await this.me();
    const myCell = s.localPlayerCellId;
    const picking = new Set();
    const locked = new Set();
    for (const grp of s.actions || []) for (const a of grp) {
      if (a.isInProgress && a.type === 'pick') picking.add(a.actorCellId);
      if (a.completed && a.type === 'pick') locked.add(a.actorCellId);
    }
    // ARAM ve benzeri modlarda seçim eylemi olmayabilir: şampiyonu olan herkes kilitli sayılır
    const noPickActions = !(s.actions || []).some((g) => g.some((a) => a.type === 'pick'));
    const team = await Promise.all(s.myTeam.map(async (x) => {
      const champId = x.championId || x.championPickIntent || 0;
      const c = S && champId ? S.champByKey(champId) : null;
      const isMe = x.cellId === myCell;
      const hidden = !isMe && (!x.puuid || String(x.nameVisibilityType || '').toUpperCase() === 'HIDDEN');
      let name = x.gameName || '';
      let tag = x.tagLine || '';
      if (!hidden && x.puuid && (!name || !tag)) {
        const sm = await this.summoner(x.puuid);
        if (sm) { name = sm.gameName || name; tag = sm.tagLine || tag; }
      }
      if (isMe && me) { name = me.gameName || name; tag = me.tagLine || tag; }
      return {
        key: hidden ? `hucre-${x.cellId}` : (x.puuid || `hucre-${x.cellId}`),
        name: hidden ? `Oyuncu ${x.cellId % 5 + 1}` : (name || '?'),
        tag: hidden ? '' : tag,
        team: 'ORDER',
        me: isMe,
        enemy: false,
        hidden,
        bot: hidden || !x.puuid,
        puuid: hidden ? null : x.puuid,
        position: String(x.assignedPosition || '').toUpperCase(),
        intent: !x.championId && !!x.championPickIntent,
        locked: locked.has(x.cellId) || (noPickActions && !!x.championId),
        picking: picking.has(x.cellId),
        champId: c ? c.id : null,
        champKey: champId ? String(champId) : null,
        champName: c ? c.name : ''
      };
    }));
    const enemy = (s.theirTeam || []).map((x) => {
      const c = S && x.championId ? S.champByKey(x.championId) : null;
      return { cellId: x.cellId, champ: c ? c.name : '', champKey: x.championId ? String(x.championId) : null, champIcon: c && S ? S.champImg(c) : null, picking: picking.has(x.cellId) };
    });
    const bans = [];
    for (const grp of s.actions || []) for (const a of grp) {
      if (a.type === 'ban' && a.completed && a.championId) {
        const c = S ? S.champByKey(a.championId) : null;
        bans.push({ mine: (s.myTeam || []).some((m) => m.cellId === a.actorCellId), key: String(a.championId), champ: c ? c.name : '', icon: c && S ? S.champImg(c) : null });
      }
    }
    const t = s.timer || {};
    return { team, enemy, bans, phase: t.phase || '', left: Math.max(0, Math.round((t.adjustedTimeLeftInPhase || 0) / 1000)) };
  }

  // {level, points, last} | null (hiç oynamamış) | undefined (bilinmiyor)
  async mastery(puuid, champKey) {
    const pick = (arr) => {
      if (!Array.isArray(arr) || !arr.length) return undefined;
      const m = arr.find((x) => String(x.championId) === String(champKey));
      return m ? { level: m.championLevel, points: m.championPoints, last: m.lastPlayTime || 0 } : null;
    };
    try {
      const a = await this.lcu.get(`/lol-champion-mastery/v1/${puuid}/champion-mastery`);
      const r = pick(a);
      if (r !== undefined) return r;
    } catch (_) {}
    try {
      const s = await this.summoner(puuid);
      if (s && s.summonerId) {
        const a = await this.lcu.get(`/lol-collections/v1/inventories/${s.summonerId}/champion-mastery`);
        const r = pick(a);
        if (r !== undefined) return r;
      }
    } catch (_) {}
    return undefined;
  }

  async recent(puuid, count, beg = 0) {
    const r = await this.lcu.get(`/lol-match-history/v1/products/lol/${puuid}/matches?begIndex=${beg}&endIndex=${beg + count - 1}`);
    const games = ((r && r.games && r.games.games) || []).slice().sort((a, b) => (b.gameCreation || 0) - (a.gameCreation || 0));
    const list = games.slice(0, count).map((g) => {
      const me = (g.participants || [])[0] || {};
      const st = me.stats || {};
      let dur = g.gameDuration || 0;
      if (dur > 20000) dur = Math.round(dur / 1000);
      return {
        id: String(g.gameId),
        q: g.queueId,
        end: (g.gameCreation || 0) + dur * 1000,
        dur,
        remake: dur < 300,
        w: !!st.win,
        c: String(me.championId || ''),
        k: st.kills || 0,
        d: st.deaths || 0,
        a: st.assists || 0,
        cs: (st.totalMinionsKilled || 0) + (st.neutralMinionsKilled || 0),
        g: st.goldEarned || 0,
        dm: st.totalDamageDealtToChampions || 0,
        wp: st.wardsPlaced || 0,
        pos: lane(me),
        rn: runesOf(st)
      };
    });
    return { list };
  }

  // Bir maçın tüm oyuncuları (profil > maç detayı): takımlar, KDA, CS, altın, hasar, eşyalar, büyüler
  async gameDetail(gameId, mePuuid) {
    const g = await this.lcu.get(`/lol-match-history/v1/games/${gameId}`);
    if (!g || !Array.isArray(g.participants)) return null;
    const ids = {};
    for (const x of g.participantIdentities || []) ids[x.participantId] = x.player || {};
    const teams = {};
    for (const p of g.participants) {
      const st = p.stats || {};
      const pl = ids[p.participantId] || {};
      const t = teams[p.teamId] || (teams[p.teamId] = { id: p.teamId, win: !!st.win, players: [] });
      t.players.push({
        name: pl.gameName || pl.summonerName || '', tag: pl.tagLine || '', me: !!mePuuid && pl.puuid === mePuuid, puuid: pl.puuid || '',
        c: String(p.championId || ''), pos: lane(p), k: st.kills || 0, d: st.deaths || 0, a: st.assists || 0,
        cs: (st.totalMinionsKilled || 0) + (st.neutralMinionsKilled || 0), g: st.goldEarned || 0, dm: st.totalDamageDealtToChampions || 0,
        items: [st.item0, st.item1, st.item2, st.item3, st.item4, st.item5, st.item6].map((x) => x || 0),
        spells: [p.spell1Id, p.spell2Id].filter(Boolean), lvl: st.champLevel || 0, wp: st.wardsPlaced || 0
      });
    }
    const order = { TOP: 0, JUNGLE: 1, MIDDLE: 2, BOTTOM: 3, UTILITY: 4 };
    for (const t of Object.values(teams)) t.players.sort((a, b) => (order[a.pos] ?? 9) - (order[b.pos] ?? 9));
    const list = Object.values(teams).sort((a, b) => a.id - b.id);
    const mine = list.findIndex((t) => t.players.some((x) => x.me));
    if (mine > 0) list.unshift(list.splice(mine, 1)[0]);
    return list;
  }

  // Maç başladığında (yükleme ekranı dahil) 10 oyuncunun listesi
  async gameRoster(S) {
    const s = await this.lcu.get('/lol-gameflow/v1/session');
    if (!s || !['GameStart', 'InProgress', 'Reconnect'].includes(s.phase)) return null;
    const gd = s.gameData || {};
    const t1 = gd.teamOne || [];
    const t2 = gd.teamTwo || [];
    if (!t1.length && !t2.length) return null;
    let me = null;
    try { me = await this.lcu.get('/lol-summoner/v1/current-summoner'); } catch (_) {}
    const myPuuid = me && me.puuid;
    const myTeamIsOne = t1.some((x) => x.puuid === myPuuid) || !t2.some((x) => x.puuid === myPuuid);
    const all = [...t1.map((x) => ({ x, team: 'ORDER' })), ...t2.map((x) => ({ x, team: 'CHAOS' }))];
    return Promise.all(all.map(async ({ x, team }) => {
      let name = x.gameName || '';
      let tag = x.tagLine || '';
      if ((!name || !tag) && x.puuid) {
        const sm = await this.summoner(x.puuid);
        if (sm) { name = sm.gameName || name; tag = sm.tagLine || tag; }
      }
      if (!name) name = String(x.summonerName || '').split('#')[0];
      const c = S ? S.champByKey(x.championId) : null;
      return {
        key: name && tag ? `${name}#${tag}` : (x.puuid || String(x.championId)),
        name: name || '?',
        tag,
        team,
        me: !!myPuuid && x.puuid === myPuuid,
        enemy: (team === 'ORDER') !== myTeamIsOne,
        bot: !x.puuid,
        puuid: x.puuid || null,
        champId: c ? c.id : null,
        champKey: x.championId ? String(x.championId) : null,
        champName: c ? c.name : ''
      };
    }));
  }
}

// ---------- Riot API ile aynı arayüz (yedek) ----------
class RiotProvider {
  constructor(api, cache, save) {
    this.api = api;
    this.cache = cache;
    this.save = save;
    this.name = 'Riot API';
  }
  async puuidFor(p) {
    if (p.puuid) return p.puuid;
    const ck = `${p.name}#${p.tag}`.toLowerCase();
    const c = this.cache.accounts[ck];
    if (c && Date.now() - c.t < 7 * 86400000) return c.puuid;
    const acc = await this.api.account(p.name, p.tag);
    if (!acc) return null;
    this.cache.accounts[ck] = { puuid: acc.puuid, t: Date.now() };
    this.save();
    return acc.puuid;
  }
  async ranks(puuid) {
    const entries = await this.api.league(puuid);
    const pick = (q) => {
      const e = (entries || []).find((x) => x.queueType === q);
      return e ? { tier: e.tier, division: e.rank, lp: e.leaguePoints, wins: e.wins, losses: e.losses, hot: !!e.hotStreak } : null;
    };
    return { solo: pick('RANKED_SOLO_5x5'), flex: pick('RANKED_FLEX_SR') };
  }
  async profile(puuid) { const s = await this.api.summoner(puuid); return s ? { level: s.summonerLevel, icon: s.profileIconId } : null; }
  async mastery(puuid, champKey) {
    const m = await this.api.mastery(puuid, champKey);
    return m ? { level: m.championLevel, points: m.championPoints, last: m.lastPlayTime || 0 } : null;
  }
  async masteryAll(puuid) {
    const arr = await this.api.masteryAll(puuid);
    if (!Array.isArray(arr)) return undefined;
    const m = {};
    for (const x of arr) m[String(x.championId)] = { level: x.championLevel, points: x.championPoints, last: x.lastPlayTime || 0 };
    return m;
  }
  async recent(puuid, count) { return { ids: (await this.api.matchIds(puuid, Math.min(count, 10))) || [] }; }
  match(id) { return this.api.match(id); }
}

module.exports = { Lcu, LcuProvider, RiotProvider, peakOf };
