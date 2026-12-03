'use strict';
// Tahmini MMR: Riot gerçek MMR'ı göstermez. İki ipucundan tahmin edilir:
// 1) Son dereceli maçlarda kazanılan / kaybedilen LP farkı (MMR rankından yüksekse daha çok kazanır, az kaybeder)
// 2) Lobi ortalaması: son dereceli maçlardaki diğer 9 oyuncunun Tekli/Çiftli rankı
const TIERS = ['IRON', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'EMERALD', 'DIAMOND', 'MASTER', 'GRANDMASTER', 'CHALLENGER'];
const { TIER_TR } = require('./scoutModel');
const DIV = { IV: 0, III: 1, II: 2, I: 3 };
const APEX = 2800; // Usta IV 0 LP

function score(r) {
  if (!r || !r.tier) return null;
  const t = TIERS.indexOf(String(r.tier).toUpperCase());
  if (t < 0) return null;
  const lp = Number(r.lp) || 0;
  if (t >= 7) return APEX + lp;
  return t * 400 + (DIV[String(r.division || r.rank || 'IV').toUpperCase()] ?? 0) * 100 + Math.min(lp, 99);
}

function fromScore(s) {
  s = Math.max(0, Math.round(s));
  if (s >= APEX) {
    const lp = s - APEX;
    const tier = lp >= 900 ? 'CHALLENGER' : lp >= 500 ? 'GRANDMASTER' : 'MASTER';
    return { tier: tier.toLowerCase(), text: `${TIER_TR[tier]} · ~${lp} LP`, div: '', score: s };
  }
  const t = Math.min(6, Math.floor(s / 400));
  const d = Math.min(3, Math.floor((s - t * 400) / 100));
  const div = ['IV', 'III', 'II', 'I'][d];
  return { tier: TIERS[t].toLowerCase(), text: `${TIER_TR[TIERS[t]]} ${div}`, div, score: s };
}

// games: [{ lp, win }] (sadece Tekli/Çiftli), cur: mevcut rank, lobby: diğer oyuncuların skorları
function estimate(cur, games, lobby) {
  const base = score(cur);
  const withLp = (games || []).filter((g) => g && g.lp != null && g.lp !== 0);
  const gains = withLp.filter((g) => g.lp > 0).map((g) => g.lp);
  const losses = withLp.filter((g) => g.lp < 0).map((g) => -g.lp);
  const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
  const G = avg(gains);
  const L = avg(losses);
  let lpEst = null;
  if (base != null && G != null && L != null && gains.length >= 2 && losses.length >= 2) {
    // ~4 LP fark ≈ bir küme (100 puan); en fazla bir lig (±400)
    lpEst = base + Math.max(-400, Math.min(400, (G - L) * 25));
  }
  const lob = (lobby || []).filter((x) => x != null);
  const lobAvg = lob.length >= 8 ? avg(lob) : null;
  let est = null;
  if (lpEst != null && lobAvg != null) est = 0.5 * lpEst + 0.5 * lobAvg;
  else if (lpEst != null) est = lpEst;
  else if (lobAvg != null) est = base != null ? 0.7 * lobAvg + 0.3 * base : lobAvg;
  if (est == null) return null;
  const out = fromScore(est);
  const diff = base != null ? Math.round((est - base) / 100) : null; // küme farkı
  const n = withLp.length;
  return {
    ...out,
    diff,
    gain: G != null ? Math.round(G) : null,
    loss: L != null ? Math.round(L) : null,
    lobby: lobAvg != null ? fromScore(lobAvg) : null,
    lobbyN: lob.length,
    games: n,
    sure: (n >= 10 || lob.length >= 40) ? 'yüksek' : (n >= 5 || lob.length >= 20) ? 'orta' : 'düşük'
  };
}

module.exports = { score, fromScore, estimate };
