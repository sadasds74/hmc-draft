'use strict';
// Geçmiş sezonların bitiş rankları: op.gg'nin herkese açık profil sayfasındaki "geçmiş sezonlar" tablosu.
// Riot'un resmi arayüzleri geçmiş sezonları vermiyor. Sayfa biçimi değişirse sessizce boş döner.

const https = require('https');
const log = require('./log');

const REGION = { tr1: 'tr', euw1: 'euw', eun1: 'eune', na1: 'na', kr: 'kr', br1: 'br', jp1: 'jp', la1: 'lan', la2: 'las', oc1: 'oce', ru: 'ru', me1: 'me' };
const cache = new Map();

function getHtml(url, redirects = 0) {
  return new Promise((resolve, reject) => {
    const r = https.get(url, { timeout: 15000, headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36',
      Accept: 'text/html', 'Accept-Language': 'en'
    } }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirects < 4) {
        res.resume();
        return resolve(getHtml(new URL(res.headers.location, url).toString(), redirects + 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('HTTP ' + res.statusCode)); }
      let b = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { b += d; if (b.length > 3e6) r.destroy(); });
      res.on('end', () => resolve(b));
    });
    r.on('timeout', () => r.destroy(new Error('zaman aşımı')));
    r.on('error', reject);
  });
}

const DIV = { 1: 'I', 2: 'II', 3: 'III', 4: 'IV' };
const TIERS = ['IRON', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'EMERALD', 'DIAMOND', 'MASTER', 'GRANDMASTER', 'CHALLENGER'];
const DIVN = { I: 3, II: 2, III: 1, IV: 0 };
function rscore(r) {
  if (!r || !r.tier) return -1;
  const t = TIERS.indexOf(r.tier);
  if (t < 0) return -1;
  if (t >= 7) return 2800 + (r.lp || 0);
  return t * 400 + (DIVN[r.division] ?? 0) * 100 + Math.min(r.lp || 0, 99);
}
// "Grandmaster", "Diamond 3" → { tier, division }
function parseTierText(txt) {
  const m = String(txt || '').trim().match(/^([A-Za-z]+)(?:\s+(\d))?$/);
  if (!m) return null;
  const tier = m[1].toUpperCase();
  if (!TIERS.includes(tier)) return null;
  return { tier, division: tier === 'MASTER' || tier === 'GRANDMASTER' || tier === 'CHALLENGER' ? '' : (DIV[m[2]] || 'I') };
}
// En yüksek rank: bu sezonun "Top tier" bilgisi + geçmiş sezonların zirveleri (Tekli/Çiftli)
function parsePeaks(html) {
  let seasonPeak = null;
  const ti = html.indexOf('>Top tier<');
  if (ti > 0) {
    const seg = html.slice(Math.max(0, ti - 4000), ti).replace(/<[^>]*$/, '').replace(/<!--[\s\S]*?-->/g, '');
    const solo = seg.lastIndexOf('Ranked Solo');
    if (solo >= 0) {
      const parts = seg.slice(solo).split(/<[^>]+>/).map((x) => x.trim()).filter(Boolean);
      const lpI = parts.length - 1;
      const lpM = parts[lpI] && parts[lpI].match(/^([\d,]+)\s*LP$/);
      const tt = lpM ? parseTierText(parts[lpI - 1]) : null;
      if (tt) seasonPeak = { ...tt, lp: parseInt(lpM[1].replace(/,/g, ''), 10) || 0, season: 'Bu sezon' };
    }
  }
  const seasons = [];
  const re = /\\?"season\\?":\\?"([^"\\]+)\\?",\\?"rank_entries\\?":\{\\?"high_rank_info\\?":\{\\?"tier\\?":\\?"[^"\\]*\\?",\\?"value\\?":\\?"([A-Za-z]+)\\?",\\?"division\\?":\\?"?([^,"\\]*)\\?"?,\\?"lp\\?":\\?"?([^,"\\]*)/g;
  const seen = new Set();
  for (const m of html.matchAll(re)) {
    const season = m[1].replace(/\s+/g, ' ').trim();
    if (seen.has(season)) break; // ikinci liste (Esnek) başladı
    seen.add(season);
    const tier = m[2].toUpperCase();
    if (!TIERS.includes(tier)) continue;
    const apex = ['MASTER', 'GRANDMASTER', 'CHALLENGER'].includes(tier);
    seasons.push({ season, tier, division: apex ? '' : (DIV[m[3]] || 'I'), lp: parseInt(m[4], 10) || 0 });
  }
  let best = seasonPeak;
  for (const x of seasons) if (rscore(x) > rscore(best)) best = x;
  return { seasonPeak, allPeak: best };
}

async function fetchPastRanks(name, tag, region) {
  const reg = REGION[String(region || 'tr1').toLowerCase()] || 'tr';
  const key = `${reg}:${name}#${tag}`.toLowerCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < 3600e3) return hit.v;
  let out = [];
  try {
    const html = await getHtml(`https://op.gg/lol/summoners/${reg}/${encodeURIComponent(name)}-${encodeURIComponent(tag)}`);
    try { const pk = parsePeaks(html); out.seasonPeak = pk.seasonPeak; out.allPeak = pk.allPeak; } catch (_) {}
    const re = />\s*(S\d{4}(?:\s+S\d)?)\s*<\/strong>[\s\S]{0,900}?medals_mini\/([a-z]+)\.png[\s\S]{0,300}?<span[^>]*>([^<]+)<\/span>[\s\S]{0,200}?<td[^>]*>([\d,]*)<\/td>/g;
    const seen = new Set();
    for (const m of html.matchAll(re)) {
      const season = m[1].replace(/\s+/g, ' ').trim();
      if (seen.has(season)) continue;
      seen.add(season);
      const txt = m[3].trim(); // "Master", "Diamond 1"
      const dm = txt.match(/\s(\d)$/);
      out.push({ season, tier: m[2].toUpperCase(), division: dm ? DIV[dm[1]] : '', lp: parseInt(String(m[4]).replace(/,/g, ''), 10) || 0 });
      if (out.length >= 8) break;
    }
  } catch (e) {
    log('Geçmiş sezonlar alınamadı: ' + e.message);
  }
  cache.set(key, { t: Date.now(), v: out });
  return out;
}
// fetchPastRanks sonucundan zirve bilgisini ayır (dizi özellikleri JSON'da kaybolmasın)
function peaksOf(arr) {
  return arr && (arr.seasonPeak || arr.allPeak) ? { seasonPeak: arr.seasonPeak || null, allPeak: arr.allPeak || null } : null;
}

module.exports = { fetchPastRanks, peaksOf, parsePeaks };
