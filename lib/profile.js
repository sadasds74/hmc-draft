'use strict';
// Profil sayfası: bir oyuncunun rankı, en çok oynadığı şampiyonlar, rolleri ve son maçları.

const { compactMatch } = require('./scout');
const { rankFmt, ago, QUEUE, ROLE_TR, TIER_TR, fmtPts } = require('./scoutModel');

const dec = (n, d = 1) => (isFinite(n) ? n.toFixed(d).replace('.', ',') : '0');

async function fetchProfile(prov, who, count = 20) {
  let puuid = who.puuid;
  if (!puuid) puuid = await prov.puuidFor({ name: who.name, tag: who.tag });
  if (!puuid) return { error: `"${who.name}#${who.tag}" bulunamadı. İsmi ve etiketi kontrol et.` };
  const safe = (pr) => Promise.resolve(pr).catch(() => undefined);
  const [rk, pf, mm, rec] = await Promise.all([
    safe(prov.ranks(puuid)), safe(prov.profile(puuid)), safe(prov.masteryAll(puuid)), safe(prov.recent(puuid, count))
  ]);
  let matches = rec && rec.list;
  if (!matches && rec && rec.ids && prov.match) {
    matches = [];
    for (const id of rec.ids) {
      try {
        const raw = await prov.match(id);
        if (!raw) continue;
        const m = compactMatch(raw);
        const me = m.p[puuid];
        if (me) matches.push({ id, q: m.q, end: m.end, dur: m.dur, remake: m.remake, ...me });
      } catch (_) {}
    }
  }
  return { puuid, name: who.name, tag: who.tag, rk, pf, mm, matches: matches || [] };
}

const fmtTime = (s) => `${Math.floor(s / 60)}dk ${String(Math.floor(s % 60)).padStart(2, '0')}sn`;

function buildProfile(d, S) {
  if (d.error) return { error: d.error };
  const champOf = (c) => (S ? S.champById(c) || S.champByKey(c) : null);
  const ms = (d.matches || []).filter(Boolean);
  const valid = ms.filter((m) => !m.remake);

  // şampiyonlar
  const champs = {};
  for (const m of valid) {
    const c = champOf(m.c);
    const key = c ? c.id : String(m.c);
    const x = champs[key] || (champs[key] = { name: c ? c.name : String(m.c), icon: c && S ? S.champImg(c) : null, key: c ? c.key : null, n: 0, w: 0, k: 0, d: 0, a: 0 });
    x.n++; if (m.w) x.w++; x.k += m.k; x.d += m.d; x.a += m.a;
  }
  const champList = Object.values(champs).sort((a, b) => b.n - a.n).slice(0, 8).map((x) => ({
    ...x, wr: Math.round((x.w / x.n) * 100), kda: `${dec(x.k / x.n)} / ${dec(x.d / x.n)} / ${dec(x.a / x.n)}`,
    ratio: dec((x.k + x.a) / Math.max(1, x.d), 2),
    mastery: d.mm && x.key && d.mm[x.key] ? `M${d.mm[x.key].level} · ${fmtPts(d.mm[x.key].points)}` : ''
  }));
  const maxN = Math.max(1, ...champList.map((c) => c.n));

  // roller
  const roles = {};
  for (const m of valid) {
    if (!m.pos) continue;
    const r = roles[m.pos] || (roles[m.pos] = { code: m.pos, name: ROLE_TR[m.pos] || m.pos, n: 0, w: 0 });
    r.n++; if (m.w) r.w++;
  }
  const roleList = Object.values(roles).sort((a, b) => b.n - a.n).map((r) => ({ ...r, wr: Math.round((r.w / r.n) * 100) }));
  const maxR = Math.max(1, ...roleList.map((r) => r.n));

  // ustalık: en yüksek 5
  const topMastery = d.mm ? Object.entries(d.mm).sort((a, b) => b[1].points - a[1].points).slice(0, 5).map(([k, v]) => {
    const c = S ? S.champByKey(k) : null;
    return { name: c ? c.name : k, icon: c && S ? S.champImg(c) : null, level: v.level, points: fmtPts(v.points), last: v.last ? ago(v.last) : '' };
  }) : [];

  // son maçlar
  const recent = ms.map((m) => {
    const c = champOf(m.c);
    return {
      win: m.w, remake: m.remake, champ: c ? c.name : String(m.c), icon: c && S ? S.champImg(c) : null,
      queue: QUEUE[m.q] || 'Diğer', k: m.k, d: m.d, a: m.a, ratio: dec((m.k + m.a) / Math.max(1, m.d), 2),
      cs: m.cs, csm: m.dur ? dec(m.cs / (m.dur / 60)) : '', ago: ago(m.end), dur: m.dur ? fmtTime(m.dur) : '', role: ROLE_TR[m.pos] || ''
    };
  });

  const w = valid.filter((m) => m.w).length;
  const tags = [];
  let streak = 0, sType = null;
  for (const m of valid) { if (sType === null) sType = m.w; if (m.w === sType) streak++; else break; }
  if (sType === true && streak >= 3) tags.push({ t: `${streak} galibiyet serisi`, tone: 'good' });
  if (sType === false && streak >= 3) tags.push({ t: `${streak} mağlubiyet serisi`, tone: 'bad' });
  for (const c of champList.slice(0, 3)) if (c.n >= Math.max(4, valid.length * 0.3)) tags.push({ t: `${c.name} bağımlısı`, tone: 'good' });
  const peak = d.rk && d.rk.peak ? { tier: d.rk.peak.tier.toLowerCase(), text: `${TIER_TR[d.rk.peak.tier] || d.rk.peak.tier}${d.rk.peak.division ? ' ' + d.rk.peak.division : ''}`, when: d.rk.peak.when } : null;

  return {
    name: d.name, tag: d.tag,
    level: d.pf ? d.pf.level : null,
    icon: d.pf && d.pf.icon != null && S ? S.profileIcon(d.pf.icon) : null,
    solo: rankFmt(d.rk && d.rk.solo), flex: rankFmt(d.rk && d.rk.flex),
    soloRaw: d.rk && d.rk.solo, flexRaw: d.rk && d.rk.flex,
    peak, tags,
    total: valid.length, wins: w, wr: valid.length ? Math.round((w / valid.length) * 100) : null,
    kda: valid.length ? `${dec(valid.reduce((s, m) => s + m.k, 0) / valid.length)} / ${dec(valid.reduce((s, m) => s + m.d, 0) / valid.length)} / ${dec(valid.reduce((s, m) => s + m.a, 0) / valid.length)}` : '',
    champs: champList, maxN, roles: roleList, maxR, topMastery, recent
  };
}

module.exports = { fetchProfile, buildProfile };
