'use strict';
// Meta (tier list): u.gg'nin yama bazlı şampiyon sıralama verisi (dünya geneli, Tekli/Çiftli).
// Kazanma ve seçilme oranından HMC puanı ve kademe (S+ … D) hesaplanır.
const https = require('https');

const ROLE = { top: 'TOP', jungle: 'JUNGLE', mid: 'MIDDLE', middle: 'MIDDLE', adc: 'BOTTOM', bottom: 'BOTTOM', supp: 'UTILITY', support: 'UTILITY' };
const RANKS = ['emerald_plus', 'platinum_plus', 'diamond_plus', 'master_plus', 'overall'];
const cache = new Map();

function getJson(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { timeout: 12000, headers: { 'User-Agent': 'Mozilla/5.0 HMC Draft' } }, (res) => {
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('HTTP ' + res.statusCode)); }
      let b = ''; res.setEncoding('utf8');
      res.on('data', (d) => { b += d; });
      res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } });
    });
    req.on('timeout', () => req.destroy(new Error('zaman aşımı')));
    req.on('error', reject);
  });
}

async function fetchTierList(patch, rank) {
  if (!RANKS.includes(rank)) rank = 'emerald_plus';
  const [a, b] = String(patch || '').split('_').map(Number);
  const patches = [patch];
  if (b > 1) patches.push(`${a}_${b - 1}`);
  for (const p of patches) {
    const key = `${p}:${rank}`;
    const hit = cache.get(key);
    if (hit && Date.now() - hit.t < 3600e3) return hit.v;
    try {
      const raw = await getJson(`https://stats2.u.gg/lol/1.5/champion_ranking/world/${p}/ranked_solo_5x5/${rank}/1.5.0.json`);
      const byRole = Array.isArray(raw) ? raw[0] : raw;
      const bans = (Array.isArray(raw) && raw[1] && typeof raw[1] === 'object') ? raw[1] : {};
      const rows = [];
      const roles = {};
      for (const [rk, list] of Object.entries(byRole || {})) {
        const role = ROLE[rk];
        if (!role || !Array.isArray(list)) continue;
        const total = list.reduce((t, x) => t + (Number(x[3]) || 0), 0);
        if (!total) continue;
        for (const x of list) {
          const wins = Number(x[2]) || 0; const n = Number(x[3]) || 0;
          (roles[x[0]] = roles[x[0]] || {})[role] = n;
          if (n < 50) continue;
          const pick = (n / (total / 2)) * 100;
          if (pick < 0.5) continue;
          const wr = (wins / n) * 100;
          const wrAdj = ((wins + 250) / (n + 500)) * 100; // az maçlı şampiyonlar %50'ye çekilir
          const sc = (wrAdj - 50) * 1.15 + Math.log2(pick + 0.5) * 0.9 - 1.6;
          const tier = sc >= 3.6 ? 'S+' : sc >= 2.3 ? 'S' : sc >= 1 ? 'A' : sc >= -0.4 ? 'B' : sc >= -1.8 ? 'C' : 'D';
          const k = Number(x[6]) || 0; const as = Number(x[7]) || 0; const d = Number(x[8]) || 0;
          const worst = (Array.isArray(x[1]) ? x[1] : []).filter((w) => Array.isArray(w) && w[2] >= 20).slice(0, 3).map((w) => String(w[0]));
          const ban = bans[x[0]] ? Math.round((bans[x[0]] / (total / 2)) * 1000) / 10 : null;
          rows.push({ c: String(x[0]), role, ban, wr: Math.round(wr * 10) / 10, pick: Math.round(pick * 10) / 10, n, kda: d ? Math.round(((k + as) / d) * 100) / 100 : 0, sc: Math.round(sc * 100) / 100, tier, worst });
        }
      }
      if (!rows.length) continue;
      rows.sort((p1, p2) => p2.sc - p1.sc);
      const v = { patch: p.replace('_', '.'), rank, rows, roles, at: Date.now() };
      cache.set(key, { t: Date.now(), v });
      return v;
    } catch (_) {}
  }
  throw new Error('Meta verisi alınamadı');
}
module.exports = { fetchTierList, RANKS };
