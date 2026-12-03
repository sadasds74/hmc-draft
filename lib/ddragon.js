'use strict';
// Data Dragon: şampiyon/eşya/büyü/rün simgeleri ve eşya fiyatları.
// İnternet yoksa en son indirilen kopyayı diskten kullanır.

const fs = require('fs');
const path = require('path');

const BASE = 'https://ddragon.leagueoflegends.com';
const SCHEMA = 4;

async function getJson(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`${url} → HTTP ${r.status}`);
  return r.json();
}

function compact(version, lang, items, champs, spells, runes) {
  const out = { schema: SCHEMA, version, lang, items: {}, champs: {}, spells: {}, runes: {} };
  for (const [id, it] of Object.entries(items.data)) {
    out.items[id] = { name: it.name, gold: it.gold ? it.gold.total : 0 };
  }
  for (const c of Object.values(champs.data)) {
    out.champs[c.id] = { id: c.id, key: c.key, name: c.name, img: c.image.full, tags: c.tags || [], atk: c.info ? c.info.attack : 5, mag: c.info ? c.info.magic : 5, rng: c.stats ? c.stats.attackrange : 0 };
  }
  for (const s of Object.values(spells.data)) {
    out.spells[s.id] = { name: s.name, img: s.image.full, key: s.key };
  }
  for (const tree of runes) {
    out.runes[tree.id] = { name: tree.name, icon: tree.icon };
    for (const slot of tree.slots) for (const r of slot.runes) out.runes[r.id] = { name: r.name, icon: r.icon };
  }
  return out;
}

function enrich(s) {
  const v = s.version;
  const byLower = {};
  const byName = {};
  const byKey = {};
  for (const c of Object.values(s.champs)) {
    byLower[c.id.toLowerCase()] = c;
    byName[c.name.toLowerCase()] = c;
    byKey[String(c.key)] = c;
  }
  s.champByKey = (k) => byKey[String(k)] || null;
  s.champById = (id) => byLower[String(id || '').toLowerCase()] || null;
  s.champImg = (c) => (c ? `${BASE}/cdn/${v}/img/champion/${c.img}` : null);
  // _0 = varsayılan kostüm (skinsiz) splash art, karta ortalanmış hali
  s.champArt = (c) => (c ? `${BASE}/cdn/img/champion/centered/${c.id}_0.jpg` : null);
  s.profileIcon = (id) => (id != null ? `${BASE}/cdn/${v}/img/profileicon/${id}.png` : null);
  s.champSplash = (c) => (c ? `${BASE}/cdn/img/champion/splash/${c.id}_0.jpg` : null);
  s.champFor = (p) => {
    const raw = String(p.rawChampionName || '').replace(/^game_character_displayname_/i, '').toLowerCase();
    return byLower[raw] || byName[String(p.championName || '').toLowerCase()] || null;
  };
  s.champKeyFor = (p) => { const c = s.champFor(p); return c ? c.key : null; };
  s.champIcon = (p) => { const c = s.champFor(p); return c ? `${BASE}/cdn/${v}/img/champion/${c.img}` : null; };
  s.itemIcon = (id) => `${BASE}/cdn/${v}/img/item/${id}.png`;
  s.spellIcon = (sp) => {
    if (!sp) return null;
    const m = String(sp.rawDisplayName || '').match(/SummonerSpell_(\w+?)_DisplayName/);
    const key = m ? m[1] : null;
    const spell = key && s.spells[key];
    return spell ? `${BASE}/cdn/${v}/img/spell/${spell.img}` : null;
  };
  s.spellIconByKey = (k) => {
    const sp = Object.values(s.spells).find((x) => String(x.key) === String(k));
    return sp ? `${BASE}/cdn/${v}/img/spell/${sp.img}` : null;
  };
  s.runeIcon = (id) => (s.runes[id] ? `${BASE}/cdn/img/${s.runes[id].icon}` : null);
  return s;
}

async function load(lang, cacheDir) {
  lang = lang || 'tr_TR';
  const cacheFile = path.join(cacheDir, `ddragon-${lang}.json`);
  const readCache = () => {
    try { return JSON.parse(fs.readFileSync(cacheFile, 'utf8')); } catch (_) { return null; }
  };
  try {
    const versions = await getJson(`${BASE}/api/versions.json`);
    const v = versions[0];
    const cached = readCache();
    if (cached && cached.version === v && cached.lang === lang && cached.schema === SCHEMA) return enrich(cached);
    const [items, champs, spells, runes] = await Promise.all([
      getJson(`${BASE}/cdn/${v}/data/${lang}/item.json`),
      getJson(`${BASE}/cdn/${v}/data/${lang}/champion.json`),
      getJson(`${BASE}/cdn/${v}/data/${lang}/summoner.json`),
      getJson(`${BASE}/cdn/${v}/data/${lang}/runesReforged.json`)
    ]);
    const s = compact(v, lang, items, champs, spells, runes);
    try { fs.mkdirSync(cacheDir, { recursive: true }); fs.writeFileSync(cacheFile, JSON.stringify(s)); } catch (_) {}
    return enrich(s);
  } catch (e) {
    const cached = readCache();
    return cached ? enrich(cached) : null;
  }
}

module.exports = { load };
