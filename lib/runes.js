'use strict';
// Rün önerileri (şampiyon seçimi) ve önerilen sayfayı LoL istemcisine aktarma.
// Öneriler:
//   1) U.GG: bu yamada bu şampiyon + rol için en çok oynanan sayfa (Zümrüt+, tüm bölgeler)
//   2) Senin rünlerin: son maçlarında bu şampiyonla en çok kullandığın sayfa
//   (U.GG'ye ulaşılamazsa istemcinin kendi "önerilen sayfaları" yedek olarak kullanılır)
// Counter: rakip şampiyonun senin rolündeki eşleşmeleri (U.GG) → ona karşı en yüksek kazanma oranı
// Rün adları/ağaçları istemciden (yoksa CommunityDragon'dan) alınır, simgeler CommunityDragon'dan gelir.

const https = require('https');
const fs = require('fs');
const path = require('path');
const log = require('./log');

const CD = 'https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global';
const DEFAULT_SHARDS = [5008, 5008, 5011];
const UGG = 'https://stats2.u.gg/lol/1.5';
const UGG_ROLE = { TOP: '4', JUNGLE: '1', MIDDLE: '5', BOTTOM: '3', UTILITY: '2' };
const UGG_RANKS = ['17', '10', '8']; // Zümrüt+, Platin+, tümü
const UGG_WORLD = '12';

function iconUrl(p) {
  if (!p) return null;
  const rel = String(p).replace(/^\/lol-game-data\/assets\/v1\//i, '').toLowerCase();
  return `${CD}/default/v1/${rel}`;
}

function getJson(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { timeout: 10000 }, (res) => {
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('HTTP ' + res.statusCode)); }
      let b = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { b += d; });
      res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } });
    });
    req.on('timeout', () => req.destroy(new Error('zaman aşımı')));
    req.on('error', reject);
  });
}

const strip = (t) => String(t || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();

class Runes {
  constructor(cacheDir, lcu) {
    this.file = path.join(cacheDir, 'runler.json');
    this.lcu = lcu;
    this.meta = null;
    this.fromLcu = false;
    this.recCache = new Map();
    this.ugCache = new Map();
    this.patch = '';
  }

  // ddragon sürümü "16.23.1" → U.GG yaması "16_23" (yoksa bir önceki yama denenir)
  setPatch(ver) {
    const m = /^(\d+)\.(\d+)/.exec(String(ver || ''));
    if (m) this.patch = `${m[1]}_${m[2]}`;
  }

  async uggJson(kind, champKey, queue) {
    const key = `${kind}:${champKey}:${queue}`;
    const hit = this.ugCache.get(key);
    if (hit && Date.now() - hit.t < 3 * 3600e3) return hit.v;
    const patches = [];
    if (this.patch) {
      const [a, b] = this.patch.split('_').map(Number);
      patches.push(this.patch);
      if (b > 1) patches.push(`${a}_${b - 1}`);
    }
    for (const p of patches) {
      try {
        const v = await getJson(`${UGG}/${kind}/${p}/${queue}/${champKey}/1.5.0.json`);
        if (v && v[UGG_WORLD]) { this.ugCache.set(key, { t: Date.now(), v }); return v; }
      } catch (_) {}
    }
    throw new Error('U.GG verisi alınamadı');
  }

  // Bölge=dünya; rank: Zümrüt+ → Platin+ → tümü. strictRole: rol verisi yoksa başka role geçme.
  uggBlock(o, roleId, strictRole) {
    const reg = o && o[UGG_WORLD];
    if (!reg) return null;
    for (const rk of UGG_RANKS) {
      const r = reg[rk];
      if (!r) continue;
      let role = roleId && r[roleId] ? roleId : null;
      if (!role && !strictRole) {
        let best = 0;
        for (const [k, v] of Object.entries(r)) {
          const n = Array.isArray(v) && Array.isArray(v[0]) && Array.isArray(v[0][0]) ? Number(v[0][0][0]) || 0 : 0;
          if (n > best) { best = n; role = k; }
        }
      }
      if (role && Array.isArray(r[role])) return { data: r[role][0], role, rank: rk };
    }
    return null;
  }

  // Sıralaması belli olmayan 6 rünü ağaçlardaki satırlara göre dizer
  fromLoose(primary, sub, perks, shards) {
    const m = this.meta;
    let ids = perks.map(Number).filter(Boolean);
    if (m && m.styles[primary] && m.styles[sub]) {
      const P = m.styles[primary];
      const S = m.styles[sub];
      const main = P.slots.map((row) => ids.find((id) => row.includes(id))).filter(Boolean);
      const minor = [];
      for (let i = 1; i < S.slots.length; i++) for (const id of ids) if (S.slots[i].includes(id) && !main.includes(id)) minor.push(id);
      ids = [...main, ...minor.slice(0, 2)];
    }
    return this.normalize({ primary, sub, perks: [...ids, ...(shards && shards.length === 3 ? shards : DEFAULT_SHARDS)] });
  }

  // U.GG genel bakış: en popüler rün sayfası + eşya dizilimi + yetenek sırası
  async uggData(champKey, position, mapId) {
    const aram = Number(mapId) === 12;
    const queue = aram ? 'normal_aram' : 'ranked_solo_5x5';
    const o = await this.uggJson('overview', champKey, queue);
    const b = this.uggBlock(o, aram ? null : UGG_ROLE[String(position || '').toUpperCase()], false);
    if (!b || !Array.isArray(b.data)) return { pages: [], build: null };
    const d = b.data;
    const ids = (x) => (Array.isArray(x) && Array.isArray(x[2]) ? x[2].map(Number).filter(Boolean) : []);
    const wrOf = (x) => (Array.isArray(x) && x[0] ? Math.round((x[1] / x[0]) * 1000) / 10 : null);
    const opts = Array.isArray(d[5]) ? d[5].slice(0, 3).map((row) => (row || []).filter((x) => Array.isArray(x) && x[2] > 0)
      .sort((a, c) => c[2] - a[2]).slice(0, 3).map((x) => ({ id: Number(x[0]), wr: Math.round((x[1] / x[2]) * 1000) / 10, n: x[2] }))) : [];
    const build = {
      start: ids(d[2]), startWr: wrOf(d[2]),
      core: ids(d[3]), coreWr: wrOf(d[3]), coreN: d[3] ? d[3][0] : 0,
      skills: Array.isArray(d[4] && d[4][2]) ? d[4][2].map(String) : [], prio: (d[4] && d[4][3]) || '',
      opts, aram
    };
    return { pages: this.uggPage(b), build };
  }

  async ugg(champKey, position, mapId) { return (await this.uggData(champKey, position, mapId)).pages; }

  uggPage(b) {
    if (!b || !Array.isArray(b.data) || !Array.isArray(b.data[0])) return [];
    const r = b.data[0];
    const perks = (r[4] || []).map((x) => (Array.isArray(x) ? x[0] : x));
    const shards = ((b.data[8] && b.data[8][2]) || []).map(Number);
    const pg = this.fromLoose(Number(r[2]), Number(r[3]), perks, shards);
    if (!pg) return [];
    const games = Number(r[0]) || 0;
    const wr = games ? Math.round((Number(r[1]) / games) * 1000) / 10 : 0;
    const roleTr = { 4: 'Üst', 1: 'Orman', 5: 'Orta', 3: 'Nişancı', 2: 'Destek', 6: 'ARAM' }[b.role] || '';
    return [{ ...pg, src: 'ugg', title: 'U.GG en popüler', sub2: `%${String(wr).replace('.', ',')} kazanma · ${games.toLocaleString('tr-TR')} maç${roleTr ? ' · ' + roleTr : ''}` }];
  }

  // Seçtiğin şampiyonun bu roldeki eşleşmeleri: rakip anahtarı → {wr (senin), n}
  async myMatchups(champKey, position) {
    const roleId = UGG_ROLE[String(position || '').toUpperCase()];
    if (!roleId) return null;
    const o = await this.uggJson('matchups', champKey, 'ranked_solo_5x5');
    const b = this.uggBlock(o, roleId, true);
    const map = {};
    for (const x of (b && Array.isArray(b.data) ? b.data : [])) {
      if (Array.isArray(x) && x[2] > 0) map[String(x[0])] = { wr: Math.round((x[1] / x[2]) * 1000) / 10, n: x[2] };
    }
    return map;
  }

  // Yasak önerisi: şampiyon havuzundaki şampiyonlara (bu rolde) karşı en çok kazanan, sık görülen rakipler
  async banSuggestions(pool, position, exclude, limit) {
    const roleId = UGG_ROLE[String(position || '').toUpperCase()];
    if (!roleId || !pool || !pool.length) return [];
    const score = new Map();
    let wsum = 0;
    for (const { key, w } of pool) {
      let o;
      try { o = await this.uggJson('matchups', key, 'ranked_solo_5x5'); } catch (_) { continue; }
      const b = this.uggBlock(o, roleId, true);
      const rows = b && Array.isArray(b.data) ? b.data.filter((x) => Array.isArray(x) && x[2] > 0) : [];
      const total = rows.reduce((t, x) => t + x[2], 0);
      if (total < 3000) continue;
      wsum += w;
      for (const x of rows) {
        const share = x[2] / total;
        if (share < 0.012) continue;
        const opp = 1 - x[1] / x[2];
        const k = String(x[0]);
        const cur = score.get(k) || { key: k, s: 0, vs: [] };
        cur.s += w * (opp - 0.5) * Math.sqrt(share * 100);
        cur.vs.push({ champ: key, wr: Math.round(opp * 1000) / 10, w });
        score.set(k, cur);
      }
    }
    if (!wsum) return [];
    const ex = new Set((exclude || []).map(String));
    return [...score.values()].filter((x) => x.s > 0 && !ex.has(x.key))
      .sort((a, c) => c.s - a.s).slice(0, limit || 5)
      .map((x) => ({ key: x.key, vs: x.vs.sort((a, c) => c.w - a.w || c.wr - a.wr)[0] }));
  }

  // Eşya setini istemciye yazar (oyunda mağazanın "Önerilen" kısmında görünür). Sadece HMC'nin kendi setine dokunur.
  async applyItemSet(build, champName, champKey, mapId, itemName) {
    if (!build || !build.core.length) return { error: 'Eşya dizilimi yok.' };
    const me = await this.lcu.get('/lol-summoner/v1/current-summoner');
    if (!me || !me.summonerId) return { error: 'Sihirdar bilgisi alınamadı.' };
    const url = `/lol-item-sets/v1/item-sets/${me.summonerId}/sets`;
    const cur = (await this.lcu.get(url)) || {};
    const sets = Array.isArray(cur.itemSets) ? cur.itemSets : [];
    const uid = `hmc-${champKey}`;
    const it = (id) => ({ id: String(id), count: 1 });
    const blocks = [
      { type: `Başlangıç${build.startWr != null ? ` (%${String(build.startWr).replace('.', ',')})` : ''}`, items: build.start.map(it) },
      { type: `Ana eşyalar${build.coreWr != null ? ` (%${String(build.coreWr).replace('.', ',')})` : ''}`, items: build.core.map(it) },
      ...(build.vs && build.vs.length ? [{ type: 'Rakibe göre', items: build.vs.map((x) => it(x.id)) }] : []),
      ...build.opts.map((row, i) => ({ type: `${i + 4}. eşya seçenekleri`, items: row.map((x) => it(x.id)) })),
      { type: 'Tüketilebilir', items: [it(2003), it(2055), it(3340), it(3364)] }
    ].filter((b) => b.items.length);
    if (build.skills.length) blocks[0].type += ` · Yetenek: ${build.prio.split('').join(' > ')}`;
    const set = {
      uid, title: `HMC ${champName}`.slice(0, 75), type: 'custom', map: 'any', mode: 'any', sortrank: 0, startedFrom: 'blank',
      associatedChampions: [Number(champKey)], associatedMaps: [Number(mapId) === 12 ? 12 : 11], preferredItemSlots: [], blocks
    };
    const next = { ...cur, accountId: cur.accountId || me.accountId, itemSets: [...sets.filter((x) => x.uid !== uid), set], timestamp: Date.now() };
    await this.lcu.request('PUT', url, next);
    return { ok: true, msg: `"${set.title}" eşya seti eklendi (oyunda mağazada).` };
  }

  // Rakip şampiyona karşı (senin rolünde) en iyi seçimler
  async counters(enemyKey, position, limit) {
    const roleId = UGG_ROLE[String(position || '').toUpperCase()];
    if (!roleId) return null;
    const o = await this.uggJson('matchups', enemyKey, 'ranked_solo_5x5');
    const b = this.uggBlock(o, roleId, true);
    const rows = b && Array.isArray(b.data) ? b.data.filter((x) => Array.isArray(x) && x[2] > 0) : [];
    const total = rows.reduce((t, x) => t + x[2], 0);
    if (total < 5000) return { total, list: [] }; // bu rolde nadiren oynanıyor
    const min = Math.max(150, Math.round(total * 0.008));
    const list = rows.filter((x) => x[2] >= min)
      .map((x) => ({ key: String(x[0]), wr: 1 - x[1] / x[2], n: x[2] }))
      .sort((a, c) => c.wr - a.wr)
      .slice(0, limit || 6)
      .map((x) => ({ ...x, wr: Math.round(x.wr * 1000) / 10 }));
    return { total, list };
  }

  // Ağaçlar + rün adları. Önce istemci (her zaman güncel ve istemcinin dilinde), sonra önbellek, sonra CommunityDragon.
  async load(lang) {
    if (this.meta && this.fromLcu) return this.meta;
    let styles = null;
    let perks = null;
    let lcuOk = false;
    if (this.lcu) {
      try {
        styles = await this.lcu.get('/lol-game-data/assets/v1/perkstyles.json');
        perks = await this.lcu.get('/lol-game-data/assets/v1/perks.json');
        lcuOk = !!(styles && perks);
      } catch (_) {}
    }
    if (!lcuOk && this.meta) return this.meta;
    if (!lcuOk) {
      try {
        const c = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        if (c && c.styles) { this.meta = c; return c; }
      } catch (_) {}
      const lg = String(lang || 'tr_TR').toLowerCase();
      try {
        styles = await getJson(`${CD}/${lg}/v1/perkstyles.json`);
        perks = await getJson(`${CD}/${lg}/v1/perks.json`);
      } catch (e) {
        log('Rün bilgisi indirilemedi: ' + e.message);
        return null;
      }
    }
    this.meta = this.build(styles, perks);
    this.fromLcu = lcuOk;
    try { fs.writeFileSync(this.file, JSON.stringify(this.meta)); } catch (_) {}
    log(`Rün bilgisi yüklendi (${lcuOk ? 'istemci' : 'CommunityDragon'}): ${Object.keys(this.meta.styles).length} ağaç`);
    return this.meta;
  }

  build(stylesRaw, perksRaw) {
    const list = Array.isArray(stylesRaw) ? stylesRaw : (stylesRaw && stylesRaw.styles) || [];
    const styles = {};
    let shards = null;
    const used = new Set();
    for (const s of list) {
      if (!s || !s.id || !Array.isArray(s.slots)) continue;
      const main = s.slots.filter((x) => x.type !== 'kStatMod').map((x) => (x.perks || []).slice());
      const stat = s.slots.filter((x) => x.type === 'kStatMod').map((x) => (x.perks || []).slice());
      if (main.length < 4) continue;
      if (!shards && stat.length === 3) shards = stat;
      styles[s.id] = { id: s.id, name: s.name, icon: iconUrl(s.iconPath), slots: main };
      for (const r of [...main, ...stat]) for (const id of r) used.add(id);
    }
    const perks = {};
    for (const p of Array.isArray(perksRaw) ? perksRaw : []) {
      if (!p || !used.has(p.id)) continue;
      perks[p.id] = { name: p.name, icon: iconUrl(p.iconPath), d: strip(p.shortDesc).slice(0, 220) };
    }
    return { styles, shards: shards || [[5008, 5005, 5007], [5008, 5010, 5001], [5011, 5013, 5001]], perks };
  }

  styleOf(perkId) {
    if (!this.meta) return 0;
    for (const s of Object.values(this.meta.styles)) if (s.slots.some((r) => r.includes(perkId))) return s.id;
    return 0;
  }

  // Sayfa geçerli mi? Değilse (eski istatistik parçası vb.) düzeltir; olmuyorsa null.
  normalize(pg) {
    if (!pg) return null;
    const ids = pg.perks.map(Number).filter(Boolean);
    if (ids.length < 6) return null;
    const m = this.meta;
    let pri = Number(pg.primary) || this.styleOf(ids[0]);
    let sub = Number(pg.sub) || this.styleOf(ids[4]);
    if (!m) return { ...pg, primary: pri, sub, perks: [...ids.slice(0, 6), ...(ids.length >= 9 ? ids.slice(6, 9) : DEFAULT_SHARDS)] };
    const P = m.styles[pri];
    const S = m.styles[sub];
    if (!P || !S || pri === sub) return null;
    const main = ids.slice(0, 4);
    if (!main.every((id, i) => P.slots[i] && P.slots[i].includes(id))) return null;
    const minor = ids.slice(4, 6);
    const rows = minor.map((id) => S.slots.findIndex((r, i) => i > 0 && r.includes(id)));
    if (rows.some((r) => r < 1) || rows[0] === rows[1]) return null;
    const sh = (ids.length >= 9 ? ids.slice(6, 9) : DEFAULT_SHARDS).map((id, i) => (m.shards[i].includes(id) ? id : m.shards[i][0]));
    return { ...pg, primary: pri, sub, perks: [...main, ...minor, ...sh] };
  }

  // Riot'un önerdiği sayfalar (şampiyon + rol). Şampiyon başına önbellekte tutulur.
  async recommended(champKey, position, mapId) {
    const key = `${champKey}:${position}:${mapId}`;
    if (this.recCache.has(key)) return this.recCache.get(key);
    const pos = String(position || '').toLowerCase();
    const tries = [...new Set([pos, pos.toUpperCase(), 'none', 'NONE'].filter(Boolean))];
    let arr = null;
    for (const p of tries) {
      try {
        const r = await this.lcu.get(`/lol-perks/v1/recommended-pages/champion/${champKey}/position/${p}/map/${mapId || 11}`);
        if (Array.isArray(r) && r.length) { arr = r; break; }
      } catch (_) {}
    }
    const out = [];
    for (const r of arr || []) {
      const ids = (r.perks || r.selectedPerkIds || []).map((x) => (x && typeof x === 'object' ? x.id : x)).filter(Boolean);
      const pg = this.normalize({
        primary: r.primaryPerkStyleId || r.primaryStyleId,
        sub: r.secondaryPerkStyleId || r.subStyleId,
        perks: ids
      });
      if (!pg) continue;
      const k = pg.perks.join(',');
      if (out.some((o) => o.perks.join(',') === k)) continue;
      out.push({ ...pg, src: 'riot', title: 'Riot önerisi (yedek)', sub2: this.label(pg) });
      if (out.length >= 3) break;
    }
    if (out.length) this.recCache.set(key, out);
    return out;
  }

  // Son maçlarda bu şampiyonla en çok kullanılan sayfa
  personal(matches, champKey, champId, fallbackShards) {
    const mine = (matches || []).filter((m) => m && !m.remake && Array.isArray(m.rn) && (String(m.c) === String(champKey) || String(m.c) === String(champId)));
    if (!mine.length) return null;
    const groups = new Map();
    for (const m of mine) {
      const k = m.rn.slice(0, 8).join(',');
      const g = groups.get(k) || { n: 0, w: 0, rn: m.rn.slice(0, 8), sh: new Map() };
      g.n++;
      if (m.w) g.w++;
      if (m.rn.length >= 11) {
        const sk = m.rn.slice(8, 11).join(',');
        g.sh.set(sk, (g.sh.get(sk) || 0) + 1);
      }
      groups.set(k, g);
    }
    const best = [...groups.values()].sort((a, b) => b.n - a.n || b.w - a.w)[0];
    let shards = fallbackShards || DEFAULT_SHARDS;
    if (best.sh.size) shards = [...best.sh.entries()].sort((a, b) => b[1] - a[1])[0][0].split(',').map(Number);
    const pg = this.normalize({ primary: best.rn[0], sub: best.rn[1], perks: [...best.rn.slice(2, 8), ...shards] });
    if (!pg) return null;
    return {
      ...pg, src: 'sen', title: 'Senin rünlerin',
      sub2: `${best.n}/${mine.length} maçta · %${Math.round((best.w / best.n) * 100)} kazanma`,
      n: best.n, w: best.w
    };
  }

  label(pg) {
    const m = this.meta;
    if (!m) return '';
    const ks = m.perks[pg.perks[0]];
    const sub = m.styles[pg.sub];
    return [ks && ks.name, sub && sub.name].filter(Boolean).join(' + ');
  }

  // Sayfayı istemciye yazar. Kullanıcının kendi sayfalarına dokunmaz:
  // önce daha önce HMC'nin açtığı sayfayı günceller, yoksa yeni sayfa açar, yer yoksa geçici sayfa dener.
  // Hiçbiri olmazsa aktif sayfanın üzerine yazmak için kullanıcıdan onay ister (overwrite).
  async apply(pg, champName, champKey, overwrite) {
    const body = {
      name: `HMC ${champName || ''}`.trim().slice(0, 25),
      primaryStyleId: pg.primary,
      subStyleId: pg.sub,
      selectedPerkIds: pg.perks,
      current: true
    };
    const setCurrent = async (id) => { try { await this.lcu.request('PUT', '/lol-perks/v1/currentpage', id); } catch (_) {} };
    let pages = [];
    try { pages = (await this.lcu.get('/lol-perks/v1/pages')) || []; } catch (e) {
      return { error: e.noLcu ? 'LoL istemcisine bağlanılamadı.' : 'Rün sayfaları okunamadı.' };
    }
    const own = pages.find((p) => p.isEditable && !p.isTemporary && /^HMC(\s|$)/.test(p.name || ''));
    if (own) {
      try {
        await this.lcu.request('PUT', `/lol-perks/v1/pages/${own.id}`, { ...own, ...body, id: own.id });
        await setCurrent(own.id);
        return { ok: true, msg: `"${body.name}" sayfası güncellendi ve seçildi.` };
      } catch (e) { log('Rün sayfası güncellenemedi: ' + e.message); }
    }
    try {
      await this.lcu.request('POST', '/lol-perks/v1/pages', body);
      return { ok: true, msg: `"${body.name}" sayfası oluşturuldu ve seçildi.` };
    } catch (e) { log('Rün sayfası oluşturulamadı: ' + e.message); }
    // Sayfa yeri dolu: istemcinin kendi önerilen sayfaları gibi geçici sayfa (yer kaplamaz)
    try {
      const tmp = pages.find((p) => p.isTemporary);
      const tbody = { ...body, isTemporary: true, recommendationChampionId: Number(champKey) || 0 };
      if (tmp) {
        await this.lcu.request('PUT', `/lol-perks/v1/pages/${tmp.id}`, { ...tmp, ...tbody, id: tmp.id });
        await setCurrent(tmp.id);
      } else {
        await this.lcu.request('POST', '/lol-perks/v1/pages', tbody);
      }
      return { ok: true, msg: 'Geçici rün sayfası olarak aktarıldı ve seçildi.' };
    } catch (e) { log('Geçici rün sayfası olmadı: ' + e.message); }
    let cur = null;
    try { cur = await this.lcu.get('/lol-perks/v1/currentpage'); } catch (_) {}
    if (!cur || !cur.isEditable) return { error: 'Rün sayfaların dolu ve aktif sayfa düzenlenemiyor. İstemcide kendi sayfalarından birini seçip tekrar dene.' };
    if (!overwrite) return { needOverwrite: true, currentName: cur.name || 'aktif sayfa' };
    try {
      await this.lcu.request('PUT', `/lol-perks/v1/pages/${cur.id}`, { ...cur, ...body, id: cur.id });
      await setCurrent(cur.id);
      return { ok: true, msg: `"${cur.name}" sayfasının üzerine yazıldı (yeni adı "${body.name}").` };
    } catch (e) {
      return { error: 'Aktarılamadı: ' + e.message };
    }
  }
}

module.exports = Runes;
