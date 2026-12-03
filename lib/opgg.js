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
async function fetchPastRanks(name, tag, region) {
  const reg = REGION[String(region || 'tr1').toLowerCase()] || 'tr';
  const key = `${reg}:${name}#${tag}`.toLowerCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < 3600e3) return hit.v;
  let out = [];
  try {
    const html = await getHtml(`https://op.gg/lol/summoners/${reg}/${encodeURIComponent(name)}-${encodeURIComponent(tag)}`);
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

module.exports = { fetchPastRanks };
