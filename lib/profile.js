'use strict';
// Profil sayfası: bir oyuncunun rankı, en çok oynadığı şampiyonlar, rolleri ve son maçları.

const { compactMatch } = require('./scout');
const { rankFmt, ago, QUEUE, ROLE_TR, TIER_TR, fmtPts } = require('./scoutModel');

const dec = (n, d = 1) => (isFinite(n) ? n.toFixed(d).replace('.', ',') : '0');

async function fetchProfile(prov, who, count = 20, beg = 0) {
  let puuid = who.puuid;
  if (!puuid) puuid = await prov.puuidFor({ name: who.name, tag: who.tag });
  if (!puuid) return { error: `"${who.name}#${who.tag}" bulunamadı. İsmi ve etiketi kontrol et.` };
  const safe = (pr) => Promise.resolve(pr).catch(() => undefined);
  const [rk, pf, mm, rec] = await Promise.all(beg > 0 ? [null, null, null, safe(prov.recent(puuid, count, beg))] : [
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
  // maç detayları (iki takım, herkesin istatistiği) — istemciden, 5'erli
  if (matches && prov.gameDetail) {
    const list = matches.filter(Boolean);
    for (let i = 0; i < list.length; i += 10) {
      await Promise.all(list.slice(i, i + 10).map(async (m) => {
        try { const t = await prov.gameDetail(m.id, puuid); if (t) m.teams = t; } catch (_) {}
      }));
    }
  }
  return { puuid, name: who.name, tag: who.tag, rk, pf, mm, matches: matches || [] };
}

// Maç detayındaki takımlar: şampiyon/eşya/büyü/ana rün simgeleri, rank yazısı
function fmtTeams(raw, who, S) {
  const lc = (x) => String(x || '').toLowerCase();
  const champOf = (c) => (S ? S.champById(c) || S.champByKey(c) : null);
  const isMe = (p) => p.me || (lc(p.name) === lc(who.name) && (!p.tag || lc(p.tag) === lc(who.tag)));
  const item = (id) => (id && S ? { id, icon: S.itemIcon(id), name: (S.items[id] && S.items[id].name) || '' } : null);
  return (raw || []).map((t) => {
    const tk = t.ov ? t.ov.kills : t.players.reduce((s2, p) => s2 + (p.k || 0), 0);
    return {
      win: t.win, kills: tk, ov: t.ov || null,
      players: t.players.map((p) => {
        const pc = champOf(p.c);
        return {
          name: p.name, tag: p.tag, me: isMe(p), puuid: p.puuid || '', champ: pc ? pc.name : String(p.c), icon: pc && S ? S.champImg(pc) : null,
          role: ROLE_TR[p.pos] || '', roleCode: p.pos || '', k: p.k, d: p.d, a: p.a, cs: p.cs, g: p.g, dm: p.dm, lvl: p.lvl, vs: p.vs, dt: p.dt,
          kda: p.k != null ? dec((p.k + p.a) / Math.max(1, p.d), 2) : '',
          items: (p.items || []).map(item), spells: (p.spells || []).map((x) => (S && S.spellIconByKey ? S.spellIconByKey(x) : null)).filter(Boolean),
          ks: p.ks && S && S.runeIcon ? S.runeIcon(p.ks) : null,
          rank: p.rank ? { tier: p.rank.tier.toLowerCase(), text: `${TIER_TR[p.rank.tier] || p.rank.tier}${p.rank.division && !['MASTER', 'GRANDMASTER', 'CHALLENGER'].includes(p.rank.tier) ? ' ' + p.rank.division : ''}`, lp: p.rank.lp, flex: !!p.rank.flex } : null
        };
      })
    };
  });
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
  // bu sezon Tekli/Çiftli (u.gg): toplamlar → maç başı ortalama
  const seasonChamps = (d.seasonChamps || []).slice().sort((a2, b) => b.n - a2.n).slice(0, 10).map((x) => {
    const c = champOf(x.c);
    return { id: String(x.c), name: c ? c.name : String(x.c), icon: c && S ? S.champImg(c) : null, n: x.n, w: x.w, wr: Math.round((x.w / x.n) * 100),
      kda: `${dec(x.k / x.n)} / ${dec(x.d / x.n)} / ${dec(x.a / x.n)}`, ratio: dec((x.k + x.a) / Math.max(1, x.d), 2),
      mastery: d.mm && c && c.key && d.mm[c.key] ? `M${d.mm[c.key].level} · ${fmtPts(d.mm[c.key].points)}` : '' };
  });
  const seasonMaxN = Math.max(1, ...seasonChamps.map((c) => c.n));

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

  // son maçlar (iki takım + detay)
  const lc = (x) => String(x || '').toLowerCase();
  const isMe = (p) => p.me || (lc(p.name) === lc(d.name) && (!p.tag || lc(p.tag) === lc(d.tag)));
  const item = (id) => (id && S ? { id, icon: S.itemIcon(id), name: (S.items[id] && S.items[id].name) || '' } : null);
  const recent = ms.map((m) => {
    const c = champOf(m.c);
    const teams = fmtTeams(m.teams, d, S);
    const myT = teams.find((t) => t.players.some((p) => p.me));
    const maxDm = Math.max(1, ...teams.flatMap((t) => t.players.map((p) => p.dm || 0)));
    const kp = m.kp != null ? Math.round(m.kp) : myT && myT.kills ? Math.round(((m.k + m.a) / myT.kills) * 100) : null;
    return {
      id: m.id, qid: m.q, win: m.w, remake: m.remake, champ: c ? c.name : String(m.c), icon: c && S ? S.champImg(c) : null,
      queue: QUEUE[m.q] || 'Diğer', k: m.k, d: m.d, a: m.a, ratio: dec((m.k + m.a) / Math.max(1, m.d), 2),
      cs: m.cs, csm: m.dur ? dec(m.cs / (m.dur / 60)) : '', ago: ago(m.end), end: m.end || 0, durS: m.dur || 0, dur: m.dur ? fmtTime(m.dur) : '',
      role: ROLE_TR[m.pos] || '', roleCode: m.pos || '', g: m.g, dm: m.dm, kp, lp: m.lp != null ? m.lp : null, ver: m.ver || '',
      puuids: (m.teams || []).flatMap((t) => t.players.map((p) => p.puuid).filter(Boolean)),
      items: (m.items || []).map(item), spells: (m.spells || []).map((x) => (S && S.spellIconByKey ? S.spellIconByKey(x) : null)).filter(Boolean),
      teams, maxDm
    };
  });

  // birlikte oynadıkların (aynı takımda en az 2 maç)
  const duoMap = {};
  for (const m of ms) {
    if (m.remake || !m.teams) continue;
    const t = m.teams.find((x) => x.players.some(isMe));
    if (!t) continue;
    for (const p of t.players) {
      if (isMe(p) || !p.name) continue;
      const k = `${p.name}#${p.tag}`.toLowerCase();
      const x = duoMap[k] || (duoMap[k] = { name: p.name, tag: p.tag, n: 0, w: 0, champs: {} });
      x.n++; if (m.w) x.w++;
      x.champs[p.c] = (x.champs[p.c] || 0) + 1;
    }
  }
  const duos = Object.values(duoMap).filter((x) => x.n >= 2).sort((a, b) => b.n - a.n || b.w - a.w).slice(0, 6).map((x) => {
    const top = Object.entries(x.champs).sort((a, b) => b[1] - a[1])[0];
    const c = top ? champOf(top[0]) : null;
    return { name: x.name, tag: x.tag, n: x.n, w: x.w, wr: Math.round((x.w / x.n) * 100), icon: c && S ? S.champImg(c) : null, champ: c ? c.name : '' };
  });

  const w = valid.filter((m) => m.w).length;
  const tags = [];
  let streak = 0, sType = null;
  for (const m of valid) { if (sType === null) sType = m.w; if (m.w === sType) streak++; else break; }
  if (sType === true && streak >= 3) tags.push({ t: `${streak} galibiyet serisi`, tone: 'good' });
  if (sType === false && streak >= 3) tags.push({ t: `${streak} mağlubiyet serisi`, tone: 'bad' });
  const add = (t, tone, why) => tags.push({ t, tone, why });
  const N = valid.length;
  const sum = (f) => valid.reduce((x, m) => x + (f(m) || 0), 0);
  // şampiyon: önce bu sezonun Tekli/Çiftli verisi, yoksa son maçlar
  const sc = (d.seasonChamps || []).slice().sort((a2, b) => b.n - a2.n);
  const scTotal = sc.reduce((x, c) => x + c.n, 0);
  if (sc.length && scTotal >= 15) {
    const top = sc[0];
    const c = champOf(top.c);
    const share = top.n / scTotal;
    if (share >= 0.6) add(`${c ? c.name : top.c} OTP`, 'good', `Bu sezon dereceli maçlarının %${Math.round(share * 100)}'i bu şampiyonla`);
    else if (share >= 0.3) add(`${c ? c.name : top.c} bağımlısı`, 'good', `Bu sezon ${top.n} maç`);
    if (scTotal >= 300) add(`Sezonda ${scTotal} maç`, 'info', 'Bu sezon çok dereceli oynuyor');
    const best = sc.filter((x) => x.n >= 15).sort((a2, b) => b.w / b.n - a2.w / a2.n)[0];
    if (best && best.w / best.n >= 0.6) { const bc = champOf(best.c); add(`${bc ? bc.name : best.c} uzmanı`, 'good', `Bu sezon ${best.n} maçta %${Math.round((best.w / best.n) * 100)} kazanma`); }
  } else {
    for (const c of champList.slice(0, 2)) if (c.n >= Math.max(4, N * 0.3)) add(`${c.name} bağımlısı`, 'good', `Son ${N} maçta ${c.n} kez`);
  }
  if (N >= 10) {
    const ch = new Set(valid.map((m) => m.c)).size;
    if (ch >= 12) add('Geniş havuz', 'info', `Son ${N} maçta ${ch} farklı şampiyon`);
    // rol
    const top = roleList[0];
    if (top && top.n / N >= 0.6) add(`${top.name} main`, 'info', `Son maçların %${Math.round((top.n / N) * 100)}'i bu rolde`);
    else if (roleList.length >= 4) add('Her role giriyor', 'info', `Son ${N} maçta ${roleList.length} farklı rol`);
    // form
    const wr = (valid.filter((m) => m.w).length / N) * 100;
    if (wr >= 65) add('Formda', 'good', `Son ${N} maçta %${Math.round(wr)} kazanma`);
    else if (wr <= 35) add('Formsuz', 'bad', `Son ${N} maçta %${Math.round(wr)} kazanma`);
    // KDA, ölüm
    const k = sum((m) => m.k), dd = sum((m) => m.d), a2 = sum((m) => m.a);
    const ratio = (k + a2) / Math.max(1, dd);
    if (ratio >= 4) add('Yüksek KDA', 'good', `KDA ${dec(ratio, 2)}`);
    else if (ratio < 1.6) add('Düşük KDA', 'bad', `KDA ${dec(ratio, 2)}`);
    if (dd / N >= 8) add('Çok ölüyor', 'bad', `Maç başı ${dec(dd / N)} ölüm`);
    else if (dd / N <= 3.5) add('Zor ölüyor', 'good', `Maç başı ${dec(dd / N)} ölüm`);
    if (k / N >= 9) add('Katil', 'good', `Maç başı ${dec(k / N)} öldürme`);
    // farm (destek hariç)
    const farm = valid.filter((m) => m.pos && m.pos !== 'UTILITY' && m.dur > 600);
    if (farm.length >= 5) {
      const csm = farm.reduce((x, m) => x + m.cs / (m.dur / 60), 0) / farm.length;
      if (csm >= 8) add('İyi farm', 'good', `${dec(csm)} CS/dk`);
      else if (csm < 5.5) add('Zayıf farm', 'warn', `${dec(csm)} CS/dk`);
    }
    // takım oyunu
    const kps = valid.map((m) => m.kp).filter((x) => x != null);
    if (kps.length >= 5) {
      const kp = kps.reduce((x, y) => x + y, 0) / kps.length;
      if (kp >= 65) add('Takım oyuncusu', 'good', `Ort. %${Math.round(kp)} kill katılımı`);
      else if (kp <= 40) add('Yalnız kurt', 'warn', `Ort. %${Math.round(kp)} kill katılımı`);
    }
    // hasar payı (takım bilgisi varsa)
    const shares = valid.map((m) => { const t = (m.teams || []).find((x) => x.players.some(isMe)); if (!t) return null; const tot = t.players.reduce((x, p) => x + (p.dm || 0), 0); return tot ? (m.dm || 0) / tot : null; }).filter((x) => x != null);
    if (shares.length >= 5) { const sh = shares.reduce((x, y) => x + y, 0) / shares.length; if (sh >= 0.3) add('Hasar makinesi', 'good', `Takım hasarının ort. %${Math.round(sh * 100)}'i`); }
  }
  // hesap
  const lvl = d.pf && d.pf.level;
  const solo = d.rk && d.rk.solo;
  const sWr = solo && solo.wins + solo.losses > 0 ? (solo.wins / (solo.wins + solo.losses)) * 100 : null;
  if (lvl && lvl < 60 && solo && sWr != null && sWr >= 60 && solo.wins + solo.losses >= 15) add('Smurf olabilir', 'warn', `${lvl}. seviye, %${Math.round(sWr)} kazanma`);
  else if (lvl && lvl < 40) add('Yeni hesap', 'info', `${lvl}. seviye`);
  if (lvl && lvl >= 500) add('Emektar', 'info', `${lvl}. seviye`);
  if (solo && sWr != null && solo.wins + solo.losses >= 50) {
    if (sWr >= 55) add(`Sezon %${Math.round(sWr)}`, 'good', `${solo.wins}G ${solo.losses}M`);
    else if (sWr <= 45) add(`Sezon %${Math.round(sWr)}`, 'bad', `${solo.wins}G ${solo.losses}M`);
  }
  if (solo && solo.hot) add('Seride', 'good', 'Riot: galibiyet serisinde');
  if (duos.length && duos[0].n >= 4) add('Duo sever', 'info', `${duos[0].name} ile ${duos[0].n} maç`);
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
    kdaParts: valid.length ? [dec(valid.reduce((s2, m) => s2 + m.k, 0) / valid.length), dec(valid.reduce((s2, m) => s2 + m.d, 0) / valid.length), dec(valid.reduce((s2, m) => s2 + m.a, 0) / valid.length)] : null,
    kdaRatio: valid.length ? dec(valid.reduce((s2, m) => s2 + m.k + m.a, 0) / Math.max(1, valid.reduce((s2, m) => s2 + m.d, 0)), 2) : '',
    champs: champList, maxN, seasonChamps, seasonMaxN, roles: roleList, maxR, topMastery, recent, duos,
    hasTeams: ms.some((m) => m.teams && m.teams.length),
    peakInfo: (() => {
      const f = (r) => (r && r.tier ? { tier: String(r.tier).toLowerCase(), text: `${TIER_TR[r.tier] || r.tier}${r.division ? ' ' + r.division : ''}`, lp: r.lp || 0, season: r.season || '' } : null);
      const pk = d.opPeaks || {};
      const sp = f(pk.seasonPeak);
      const ap = f(pk.allPeak);
      return sp || ap ? { season: sp, all: ap && (!sp || ap.text !== sp.text || ap.lp !== sp.lp) ? ap : null } : null;
    })(),
    pastRanks: (d.pastRanks || []).map((r) => ({ season: r.season, tier: String(r.tier).toLowerCase(), text: `${TIER_TR[r.tier] || r.tier}${r.division ? ' ' + r.division : ''}`, lp: r.lp }))
  };
}

module.exports = { fetchProfile, buildProfile, fmtTeams };
