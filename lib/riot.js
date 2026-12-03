'use strict';
// Riot API istemcisi + hız sınırlayıcı (kişisel/geliştirici anahtarı: 20 istek/sn, 100 istek/2 dk)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Limiter {
  constructor(rules) {
    this.rules = rules; // [[adet, ms], ...]
    this.log = [];
    this.pauseUntil = 0;
  }
  async take() {
    for (;;) {
      const now = Date.now();
      const maxWin = Math.max(...this.rules.map((r) => r[1]));
      this.log = this.log.filter((t) => now - t < maxWin);
      let wait = Math.max(0, this.pauseUntil - now);
      for (const [n, w] of this.rules) {
        const inWin = this.log.filter((t) => now - t < w);
        if (inWin.length >= n) wait = Math.max(wait, inWin[inWin.length - n] + w - now + 10);
      }
      if (wait <= 0) { this.log.push(now); return; }
      await sleep(Math.min(wait, 5000));
    }
  }
  pause(ms) { this.pauseUntil = Math.max(this.pauseUntil, Date.now() + ms); }
}

class RiotApi {
  constructor(cfg) {
    this.key = String(cfg.riotApiKey || '').trim();
    this.platform = String(cfg.platform || 'tr1').toLowerCase();
    this.region = String(cfg.bolge || 'europe').toLowerCase();
    const lim = cfg.apiLimit || {};
    this.limiter = new Limiter([[Number(lim.saniye) || 20, 1000], [Number(lim.ikiDakika) || 100, 120000]]);
  }

  get enabled() { return this.key.length > 0; }

  async get(url, { allow404 = false } = {}, tries = 0) {
    await this.limiter.take();
    let r;
    try {
      r = await fetch(url, { headers: { 'X-Riot-Token': this.key }, signal: AbortSignal.timeout(10000) });
    } catch (e) {
      if (tries < 2) { await sleep(1000); return this.get(url, { allow404 }, tries + 1); }
      throw e;
    }
    if (r.status === 429 || r.status >= 500) {
      if (tries < 4) {
        const ra = Number(r.headers.get('retry-after')) || 2;
        if (r.status === 429) this.limiter.pause(ra * 1000);
        await sleep(r.status === 429 ? ra * 1000 : 1500);
        return this.get(url, { allow404 }, tries + 1);
      }
    }
    if (r.status === 404 && allow404) return null;
    if (!r.ok) {
      const e = new Error(`HTTP ${r.status}`);
      e.status = r.status;
      throw e;
    }
    return r.json();
  }

  P(path) { return `https://${this.platform}.api.riotgames.com${path}`; }
  R(path) { return `https://${this.region}.api.riotgames.com${path}`; }

  account(name, tag) {
    return this.get(this.R(`/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(name)}/${encodeURIComponent(tag)}`), { allow404: true });
  }
  league(puuid) { return this.get(this.P(`/lol/league/v4/entries/by-puuid/${puuid}`)); }
  summoner(puuid) { return this.get(this.P(`/lol/summoner/v4/summoners/by-puuid/${puuid}`), { allow404: true }); }
  mastery(puuid, champKey) {
    return this.get(this.P(`/lol/champion-mastery/v4/champion-masteries/by-puuid/${puuid}/by-champion/${champKey}`), { allow404: true });
  }
  masteryAll(puuid) { return this.get(this.P(`/lol/champion-mastery/v4/champion-masteries/by-puuid/${puuid}`), { allow404: true }); }
  matchIds(puuid, count) { return this.get(this.R(`/lol/match/v5/matches/by-puuid/${puuid}/ids?start=0&count=${count}`)); }
  match(id) { return this.get(this.R(`/lol/match/v5/matches/${id}`), { allow404: true }); }
  activeGame(puuid) { return this.get(this.P(`/lol/spectator/v5/active-games/by-summoner/${puuid}`), { allow404: true }); }
}

module.exports = RiotApi;
