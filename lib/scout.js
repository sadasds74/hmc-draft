'use strict';
// Maçtaki herkes için rank, hesap seviyesi, şampiyon ustalığı ve son maçları toplar.
// Veri sağlayıcı: LoL istemcisi (anahtarsız) ya da yedek olarak Riot API.

const fs = require('fs');
const path = require('path');
const log = require('./log');

const MAX_MATCHES_CACHED = 4000;

class Scout {
  constructor(cacheDir, onUpdate, fileName) {
    this.onUpdate = onUpdate || (() => {});
    this.file = path.join(cacheDir, fileName || 'riot-cache.json');
    this.cache = { accounts: {}, matches: {} };
    try { this.cache = { accounts: {}, matches: {}, ...JSON.parse(fs.readFileSync(this.file, 'utf8')) }; } catch (_) {}
    this.provider = null;
    this.sig = null;
    this.players = {};
    this.keyError = null;
    this.done = false;
    this.saveTimer = null;
  }

  save() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      const ids = Object.keys(this.cache.matches);
      if (ids.length > MAX_MATCHES_CACHED) {
        ids.sort((a, b) => (this.cache.matches[a].end || 0) - (this.cache.matches[b].end || 0));
        for (const id of ids.slice(0, ids.length - MAX_MATCHES_CACHED)) delete this.cache.matches[id];
      }
      try { fs.mkdirSync(path.dirname(this.file), { recursive: true }); fs.writeFileSync(this.file, JSON.stringify(this.cache)); } catch (_) {}
    }, 3000);
  }

  stop() { this.sig = null; }

  start(sig, roster, count, provider) {
    if (sig === this.sig) return;
    this.sig = sig;
    this.provider = provider;
    this.players = {};
    this.keyError = null;
    this.done = false;
    for (const p of roster) {
      this.players[p.key] = p.bot ? { status: 'bot' }
        : provider ? { status: 'yukleniyor', puuid: p.puuid || null, matchIds: null, matches: [] }
          : { status: 'kaynakyok' };
    }
    if (!provider) return;
    log(`Maç bulundu, veri kaynağı: ${provider.name}, ${roster.length} oyuncu`);
    this.run(sig, roster.filter((p) => !p.bot), Math.min(20, Math.max(1, Number(count) || 10)));
  }

  alive(sig) { return this.sig === sig && !this.keyError; }

  fail(e) {
    if (e && (e.status === 401 || e.status === 403) && this.provider && this.provider.name === 'Riot API') {
      this.keyError = 'Riot API anahtarı geçersiz ya da süresi dolmuş.';
      for (const st of Object.values(this.players)) if (st.status === 'yukleniyor') st.status = 'hata';
    }
    if (e) log(`Hata (${this.provider ? this.provider.name : '-'}): ${e.message}`);
  }

  async run(sig, roster, count) {
    roster = [...roster].sort((a, b) => (b.enemy ? 1 : 0) - (a.enemy ? 1 : 0)); // rakipler önce
    await Promise.all(roster.map((p) => this.basics(sig, p, count)));
    if (!this.alive(sig)) { this.onUpdate(); return; }
    for (let i = 0; i < count; i++) {
      await Promise.all(roster.map((p) => this.matchAt(sig, p, i)));
      if (!this.alive(sig)) { this.onUpdate(); return; }
    }
    this.done = true;
    this.onUpdate();
  }

  async basics(sig, p, count) {
    const st = this.players[p.key];
    const prov = this.provider;
    try {
      if (!st.puuid) {
        st.puuid = await prov.puuidFor(p);
        if (!this.alive(sig)) return;
        if (!st.puuid) { st.status = 'bulunamadi'; this.onUpdate(); return; }
      }
      const puuid = st.puuid;
      const safe = (pr) => pr.catch((e) => { this.fail(e); return undefined; });
      const [rk, lvl, mast, rec] = await Promise.all([
        prov.ranks(puuid),
        safe(prov.profile(puuid)),
        safe(prov.masteryAll(puuid)),
        safe(prov.recent(puuid, count))
      ]);
      if (!this.alive(sig)) return;
      st.solo = rk ? rk.solo : null;
      st.flex = rk ? rk.flex : null;
      st.peak = rk && rk.peak ? rk.peak : null;
      st.level = (lvl && lvl.level) || null;
      st.icon = lvl && lvl.icon != null ? lvl.icon : null;
      st.masteryMap = mast || undefined;
      if (rec && rec.list) {
        st.matches = rec.list;
        st.matchIds = rec.list.map((m) => m.id);
      } else {
        st.matchIds = (rec && rec.ids) || [];
        st.matches = new Array(st.matchIds.length).fill(undefined);
      }
      st.status = 'tamam';
    } catch (e) {
      this.fail(e);
      st.status = 'hata';
    }
    this.onUpdate();
  }

  async matchAt(sig, p, i) {
    const st = this.players[p.key];
    if (!st || st.status !== 'tamam' || !st.matchIds || i >= st.matchIds.length) return;
    if (st.matches[i] !== undefined) return; // zaten var (LoL istemcisi hepsini birden verir)
    const id = st.matchIds[i];
    try {
      let m = this.cache.matches[id];
      if (!m) {
        const raw = await this.provider.match(id);
        if (!this.alive(sig)) return;
        if (!raw) { st.matches[i] = null; return; }
        m = compactMatch(raw);
        this.cache.matches[id] = m;
        this.save();
      }
      const me = m.p[st.puuid];
      st.matches[i] = me ? { id, q: m.q, end: m.end, dur: m.dur, remake: m.remake, ...me } : null;
    } catch (e) {
      this.fail(e);
      st.matches[i] = null;
    }
    this.onUpdate();
  }
}

function runesV5(pk) {
  const st = (pk && pk.styles) || [];
  const pri = st.find((x) => x.description === 'primaryStyle') || st[0];
  const sub = st.find((x) => x.description === 'subStyle') || st[1];
  if (!pri || !sub) return undefined;
  const sel = [...(pri.selections || []), ...(sub.selections || [])].map((x) => x.perk);
  if (sel.length !== 6) return undefined;
  const sp = pk.statPerks || {};
  const r = [pri.style, sub.style, ...sel];
  if (sp.offense && sp.flex && sp.defense) r.push(sp.offense, sp.flex, sp.defense);
  return r;
}

function compactMatch(raw) {
  const info = raw.info || {};
  const dur = info.gameDuration || 0;
  const out = {
    q: info.queueId,
    end: info.gameEndTimestamp || (info.gameStartTimestamp || 0) + dur * 1000,
    dur,
    remake: dur < 300 || (info.participants || []).some((x) => x.gameEndedInEarlySurrender),
    p: {}
  };
  for (const x of info.participants || []) {
    out.p[x.puuid] = {
      w: !!x.win,
      c: x.championName,
      k: x.kills,
      d: x.deaths,
      a: x.assists,
      cs: (x.totalMinionsKilled || 0) + (x.neutralMinionsKilled || 0),
      g: x.goldEarned || 0,
      dm: x.totalDamageDealtToChampions || 0,
      wp: x.wardsPlaced || 0,
      pos: x.teamPosition || x.individualPosition || '',
      rn: runesV5(x.perks)
    };
  }
  return out;
}

module.exports = Scout;
module.exports.compactMatch = compactMatch;
