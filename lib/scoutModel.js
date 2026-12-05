'use strict';
// Oyuncular (rank + son maçlar) ve Takım analizi sayfaları için hazır model.

const TIERS = ['IRON', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'EMERALD', 'DIAMOND', 'MASTER', 'GRANDMASTER', 'CHALLENGER'];
const TIER_TR = {
  IRON: 'Demir', BRONZE: 'Bronz', SILVER: 'Gümüş', GOLD: 'Altın', PLATINUM: 'Platin', EMERALD: 'Zümrüt',
  DIAMOND: 'Elmas', MASTER: 'Ustalık', GRANDMASTER: 'Büyük Ustalık', CHALLENGER: 'Şampiyonluk'
};
const DIVS = ['IV', 'III', 'II', 'I'];
const APEX = ['MASTER', 'GRANDMASTER', 'CHALLENGER'];
const QUEUE = {
  420: 'Dereceli', 440: 'Esnek', 400: 'Normal', 430: 'Normal', 490: 'Hızlı', 480: 'Hızlı',
  450: 'ARAM', 2400: 'ARAM', 1700: 'Arena', 1710: 'Arena', 900: 'URF', 1900: 'URF', 1300: 'Nexus', 700: 'Clash', 720: 'Clash'
};
const ROLE_TR = { TOP: 'Üst', JUNGLE: 'Orman', MIDDLE: 'Orta', BOTTOM: 'Nişancı', UTILITY: 'Destek' };
const TAG_TR = { Tank: 'Tank', Fighter: 'Savaşçı', Assassin: 'Suikastçı', Mage: 'Büyücü', Marksman: 'Nişancı', Support: 'Destek' };
const TEAM_LABEL = { ORDER: 'Mavi takım', CHAOS: 'Kırmızı takım' };

const dec = (n, d = 1) => (isFinite(n) ? n.toFixed(d).replace('.', ',') : '0');
const fmtPts = (n) => (n >= 1e6 ? `${dec(n / 1e6)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n || 0));

function ago(ts) {
  if (!ts) return '';
  const s = (Date.now() - ts) / 1000;
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} dk`;
  if (s < 86400) return `${Math.round(s / 3600)} saat`;
  if (s < 86400 * 60) return `${Math.round(s / 86400)} gün`;
  return `${Math.round(s / (86400 * 30))} ay`;
}

// Kademe puanı: Demir IV = 0, her bölüm 1 puan, her kademe 4 puan
function rankScore(r) {
  if (!r) return null;
  const ti = TIERS.indexOf(r.tier);
  if (ti < 0) return null;
  if (APEX.includes(r.tier)) return 28 + (ti - 7) * 2 + Math.min(r.lp, 1000) / 400;
  return ti * 4 + Math.max(0, DIVS.indexOf(r.division)) + r.lp / 100;
}
function scoreLabel(sc) {
  if (sc == null) return '—';
  if (sc >= 28) return sc >= 32 ? 'Büyük Ustalık+' : 'Ustalık';
  const ti = Math.min(6, Math.floor(sc / 4));
  const div = DIVS[Math.min(3, Math.floor(sc - ti * 4))];
  return `${TIER_TR[TIERS[ti]]} ${div}`;
}
function rankFmt(r) {
  if (!r) return null;
  const games = r.wins + r.losses;
  return {
    tier: r.tier.toLowerCase(),
    tierName: TIER_TR[r.tier] || r.tier,
    division: APEX.includes(r.tier) ? '' : r.division,
    lp: r.lp,
    text: `${TIER_TR[r.tier] || r.tier}${APEX.includes(r.tier) ? '' : ' ' + r.division}`,
    // LoL istemcisi çoğu oyuncu için mağlubiyet sayısını vermez (0 döner): o zaman oran bilinmiyor sayılır
    wr: !games ? 0 : (r.losses === 0 && r.wins >= 3) ? null : Math.round((r.wins / games) * 100),
    winsOnly: r.losses === 0 && r.wins >= 3,
    games,
    hot: r.hot
  };
}

const avg = (arr, f) => arr.reduce((x, p) => x + (p[f] || 0), 0) / arr.length;

function teamTags(ps, comp, ad) {
  const t = [];
  const c = (k) => comp[k] || 0;
  if (c('Tank') + (c('Fighter') > 1 ? 1 : 0) >= 2) t.push({ t: 'Güçlü ön hat', good: true });
  else if (c('Tank') === 0) t.push({ t: 'Tank yok', good: false });
  if (c('Assassin') >= 2) t.push({ t: 'Dalış potansiyeli', good: true });
  if (c('Mage') >= 2) t.push({ t: 'Güçlü büyü hasarı', good: true });
  if (c('Marksman') >= 2) t.push({ t: 'Geç oyun hasarı', good: true });
  if (c('Support') + c('Tank') >= 3) t.push({ t: 'İyi kitle kontrolü', good: true });
  if (ad >= 0.7) t.push({ t: 'Ağırlıklı AD', good: false });
  else if (ad <= 0.35) t.push({ t: 'Ağırlıklı AP', good: false });
  else t.push({ t: 'Karışık hasar', good: true });
  const hot = ps.filter((p) => p.streak && p.streak.win && p.streak.n >= 3).length;
  const cold = ps.filter((p) => p.streak && !p.streak.win && p.streak.n >= 3).length;
  const first = ps.filter((p) => p.mastery && p.mastery.first).length;
  const mains = ps.filter((p) => p.tags.some((x) => x.c === 'main')).length;
  if (hot >= 2) t.push({ t: 'Formda oyuncular', good: true });
  if (cold >= 2) t.push({ t: 'Kayıp serisinde oyuncular', good: false });
  if (mains >= 3) t.push({ t: 'Şampiyonlarında deneyimli', good: true });
  if (first >= 1) t.push({ t: `${first} kişi ilk kez oynuyor`, good: false });
  return t;
}

function buildScout(roster, sc, S, opts = {}) {
  const players = roster.map((p) => {
    const st = p.hidden ? { status: 'gizli' } : ((sc && sc.players[p.key]) || { status: opts.enabled ? 'yukleniyor' : 'kaynakyok' });
    const champ = S ? (p.champId ? S.champById(p.champId) : p.champKey ? S.champByKey(p.champKey) : null) : null;
    const pv = {
      key: p.key,
      me: !!p.me,
      team: p.team,
      enemy: !!p.enemy,
      name: p.name,
      tag: p.tag,
      champ: (champ && champ.name) || p.champName || '',
      champIcon: S && champ ? S.champImg(champ) : null,
      champArt: S && champ ? S.champArt(champ) : null,
      profileIcon: S && st.icon != null ? S.profileIcon(st.icon) : null,
      status: st.status,
      level: st.level || null,
      solo: rankFmt(st.solo),
      flex: rankFmt(st.flex),
      score: rankScore(st.solo) ?? rankScore(st.flex),
      peak: (() => {
        const pk = st.peak;
        if (!pk) return null;
        const cur = st.solo || st.flex;
        const curScore = cur ? TIERS.indexOf(cur.tier) * 4 + Math.max(0, DIVS.indexOf(cur.division)) : -1;
        const pkScore = TIERS.indexOf(pk.tier) * 4 + (APEX.includes(pk.tier) ? 3 : Math.max(0, DIVS.indexOf(pk.division)));
        if (pkScore <= curScore) return null; // şu anki rankı zaten zirvesi
        return { tier: pk.tier.toLowerCase(), text: `${TIER_TR[pk.tier] || pk.tier}${pk.division ? ' ' + pk.division : ''}`, when: pk.when };
      })(),
      position: p.position || '',
      picking: !!p.picking,
      intent: !!p.intent,
      hidden: !!p.hidden,
      matchIds: (st.matchIds || []).map((x) => String(x).replace(/^\D+_/, '')),
      tags: [],
      recent: [],
      loaded: 0,
      total: st.matchIds ? st.matchIds.length : 0
    };
    // ustalık: tüm şampiyon listesinden şu anki şampiyon (seçimde şampiyon değişse de doğru kalır)
    const ckNow = String((champ && champ.key) || p.champKey || '');
    let mastRaw = st.mastery;
    if (st.masteryMap && ckNow) mastRaw = st.masteryMap[ckNow] || { level: 0, points: 0, last: 0 };
    if (mastRaw) {
      pv.mastery = mastRaw.points
        ? { text: `M${mastRaw.level} · ${fmtPts(mastRaw.points)}`, level: mastRaw.level, points: mastRaw.points, last: mastRaw.last ? ago(mastRaw.last) : '' }
        : { text: 'Hiç oynamamış', last: '', first: true };
    }
    const ms = (st.matches || []);
    let w = 0, l = 0, k = 0, d = 0, a = 0, onW = 0, onN = 0, ok = 0, od = 0, oa = 0;
    let gSum = 0, dmSum = 0, wpSum = 0, minSum = 0;
    const roles = {};
    const now = Date.now();
    let d1 = 0, d1w = 0, d30 = 0, d30w = 0, lastEnd = 0;
    for (const m of ms) {
      if (m && !m.remake && m.end) {
        if (now - m.end < 86400000) { d1++; if (m.w) d1w++; }
        if (now - m.end < 30 * 86400000) { d30++; if (m.w) d30w++; }
        if (m.end > lastEnd) lastEnd = m.end;
      }
    }
    pv.day = { n: d1, w: d1w };
    pv.month = { n: d30, w: d30w, partial: ms.length > 0 && ms.every((m) => m && m.end && now - m.end < 30 * 86400000) };
    for (const m of ms.slice(0, 10)) {
      if (m === undefined) { pv.recent.push({ loading: true }); continue; }
      if (m === null) continue;
      pv.loaded++;
      const c = S ? (S.champById(m.c) || S.champByKey(m.c)) : null;
      pv.recent.push({
        win: m.w,
        remake: m.remake,
        champ: (c && c.name) || m.c,
        icon: S && c ? S.champImg(c) : null,
        kda: `${m.k}/${m.d}/${m.a}`,
        queue: QUEUE[m.q] || 'Diğer',
        ago: ago(m.end)
      });
      if (m.remake) continue;
      if (m.w) w++; else l++;
      k += m.k; d += m.d; a += m.a;
      if (m.pos) roles[m.pos] = (roles[m.pos] || 0) + 1;
      const cid = String(champ ? champ.id : p.champId || '').toLowerCase();
      const ckey = String(champ ? champ.key : p.champKey || '');
      const mc = String(m.c).toLowerCase();
      if ((cid && mc === cid) || (ckey && mc === ckey)) { onN++; if (m.w) onW++; ok += m.k; od += m.d; oa += m.a; }
      if (m.dur && m.g != null && m.dm != null) { gSum += m.g; dmSum += m.dm; wpSum += m.wp || 0; minSum += m.dur / 60; }
    }
    // ustalık 'hiç' diyor ama son maçlarda oynamış: ustalık bilgisi güvenilmez, gösterme
    if (pv.mastery && pv.mastery.first && onN > 0) pv.mastery = null;
    const n = w + l;
    pv.recentWr = n ? Math.round((w / n) * 100) : null;
    pv.recentW = w;
    pv.recentL = l;
    pv.recentKda = n ? (k + a) / Math.max(1, d) : null;
    // bu şampiyondaki istatistik: yüklenen tüm maçlardan (20'ye kadar)
    onN = 0; onW = 0; ok = 0; od = 0; oa = 0;
    {
      const cid = String(champ ? champ.id : p.champId || '').toLowerCase();
      const ckey = String(champ ? champ.key : p.champKey || '');
      for (const m of ms) {
        if (!m || m.remake) continue;
        const mc = String(m.c).toLowerCase();
        if ((cid && mc === cid) || (ckey && mc === ckey)) { onN++; if (m.w) onW++; ok += m.k; od += m.d; oa += m.a; }
      }
    }
    pv.loadedAll = ms.filter((m) => m).length;
    pv.onChamp = { games: onN, wins: onW, wr: onN ? Math.round((onW / onN) * 100) : null, k: onN ? ok / onN : 0, d: onN ? od / onN : 0, a: onN ? oa / onN : 0 };
    pv.perMin = minSum > 0 ? { gold: gSum / minSum, dmg: dmSum / minSum, wards: wpSum / minSum } : null;
    pv.recentK = n ? k / n : 0; pv.recentD = n ? d / n : 0; pv.recentA = n ? a / n : 0;
    // ana roller: tüm yüklenen maçlardan (20'ye kadar)
    for (const m of ms.slice(10)) if (m && !m.remake && m.pos) roles[m.pos] = (roles[m.pos] || 0) + 1;
    const roleList = Object.entries(roles).sort((x, y) => y[1] - x[1]);
    const topRole = roleList[0];
    pv.mainRole = topRole && topRole[1] >= 3 ? ROLE_TR[topRole[0]] || '' : '';
    pv.mainRoleCode = topRole && topRole[1] >= 3 ? topRole[0] : '';
    pv.mainRoles = roleList.filter((r, i) => i === 0 || r[1] >= 3).slice(0, 2).map((r) => ROLE_TR[r[0]] || r[0]);
    pv.curRole = ROLE_TR[p.position] || '';
    pv.curRoleCode = p.position || pv.mainRoleCode;

    // seri: en yeni maçtan geriye
    let streak = 0, sType = null;
    for (const m of ms) {
      if (m === undefined) break;
      if (!m || m.remake) continue;
      if (sType === null) sType = m.w;
      if (m.w === sType) streak++; else break;
    }
    pv.streak = sType === null ? null : { win: sType, n: streak };

    // etiketler
    if (pv.mastery && pv.mastery.first) pv.tags.push({ t: 'İLK KEZ', c: 'new' });
    else if (!pv.mastery && pv.loaded >= 8 && onN === 0) pv.tags.push({ t: 'SON MAÇLARDA YOK', c: 'new' });
    else if (mastRaw && mastRaw.points >= 300000) pv.tags.push({ t: 'MAIN', c: 'main' });
    else if (onN >= Math.max(4, Math.ceil(pv.loadedAll * 0.4)) && pv.loadedAll >= 6) pv.tags.push({ t: 'MAIN', c: 'main' });
    if (pv.streak && pv.streak.win && pv.streak.n >= 3) pv.tags.push({ t: `${pv.streak.n} GALİBİYET`, c: 'hot' });
    else if (st.solo && st.solo.hot) pv.tags.push({ t: 'SERİDE', c: 'hot' });
    if (pv.streak && !pv.streak.win && pv.streak.n >= 3) pv.tags.push({ t: `${pv.streak.n} MAĞLUBİYET`, c: 'cold' });
    if (pv.level && pv.level < 40) pv.tags.push({ t: 'YENİ HESAP', c: 'warn' });
    const soloF = pv.solo;
    if (pv.level && pv.level < 100 && soloF && soloF.games >= 20 && soloF.wr >= 62) pv.tags.push({ t: 'SMURF?', c: 'warn' });
    if (mastRaw && mastRaw.last && Date.now() - mastRaw.last > 120 * 86400000 && mastRaw.points) pv.tags.push({ t: 'UZUN SÜREDİR OYNAMAMIŞ', c: 'cold' });
    if (pv.mastery && !pv.mastery.first && mastRaw.points < 30000 && pv.champ && !pv.tags.some((t) => t.c === 'main')) pv.tags.push({ t: `${pv.champ} acemisi`, c: 'cold' });
    if (pv.loaded >= 5 && pv.recentKda >= 4) pv.tags.push({ t: 'YÜKSEK KDA', c: 'hot' });
    if (pv.perMin && pv.perMin.dmg >= 900) pv.tags.push({ t: 'YÜKSEK HASAR', c: 'hot' });
    if (pv.perMin && pv.perMin.wards >= 1.0) pv.tags.push({ t: 'İYİ GÖRÜŞ', c: 'hot' });
    if (lastEnd && now - lastEnd > 10 * 3600000 && now - lastEnd < 3 * 86400000) pv.tags.push({ t: 'GÜNÜN İLK MAÇI', c: 'warn' });
    if (p.position && pv.mainRoleCode && p.position !== pv.mainRoleCode && !pv.mainRoles.includes(ROLE_TR[p.position])) pv.tags.push({ t: 'OTOFİL', c: 'warn', why: `Ana rolü ${pv.mainRole}, bu maçta ${ROLE_TR[p.position] || p.position}` });
    // en çok oynadığı şampiyon bu maçta yasaklandıysa
    if (opts.bans && opts.bans.size) {
      const cnt = {};
      for (const m of ms) if (m && !m.remake && m.c) cnt[String(m.c).toLowerCase()] = (cnt[String(m.c).toLowerCase()] || 0) + 1;
      const top = Object.entries(cnt).sort((x, y) => y[1] - x[1])[0];
      if (top && top[1] >= 4 && top[1] >= pv.loadedAll * 0.3) {
        const mc = S ? (S.champById(top[0]) || S.champByKey(top[0])) : null;
        const key = mc ? String(mc.key) : top[0];
        const playing = champ && String(champ.key) === key;
        if (!playing && opts.bans.has(key)) pv.tags.push({ t: `MAIN'İ YASAKLANDI`, c: 'cold', why: `En çok oynadığı ${mc ? mc.name : top[0]} (son ${pv.loadedAll} maçta ${top[1]}) bu maçta yasaklı` });
      }
    }

    for (const t of pv.tags) t.good = t.c === 'main' || t.c === 'hot';
    for (const t of pv.tags) t.tone = t.c === 'main' || t.c === 'hot' ? 'good' : t.c === 'warn' ? 'warn' : 'bad';
    pv.champTags = champ ? champ.tags : [];
    pv.adShare = champ ? champ.atk / Math.max(1, champ.atk + champ.mag) : 0.5;
    // tehlike puanı: rank + form + şampiyon tecrübesi
    pv.threat = (pv.score ?? 12) + (pv.recentWr != null ? (pv.recentWr - 50) / 8 : 0)
      + (pv.mastery ? (pv.mastery.first ? -2 : Math.min(2, Math.log10(Math.max(1, ((mastRaw && mastRaw.points) || 0) / 10000)))) : 0);
    return pv;
  });

  // birlikte giren gruplar: aynı takımda olup son maçlarında en az 2 ortak maç olanlar
  const parent = {};
  const find = (x) => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  for (const p of players) parent[p.key] = p.key;
  for (let i = 0; i < players.length; i++) {
    for (let j = i + 1; j < players.length; j++) {
      const A = players[i], B = players[j];
      if (A.team !== B.team || !A.matchIds.length || !B.matchIds.length) continue;
      const set = new Set(A.matchIds);
      let shared = 0;
      for (const id of B.matchIds) if (set.has(id)) shared++;
      if (shared >= 2) parent[find(A.key)] = find(B.key);
    }
  }
  const groups = {};
  for (const p of players) { const r = find(p.key); (groups[r] = groups[r] || []).push(p); }
  let gi = 0;
  for (const g of Object.values(groups)) {
    if (g.length < 2) continue;
    gi++;
    for (const p of g) p.premade = { group: gi, size: g.length };
  }

  const me = players.find((p) => p.me);
  const myTeam = me ? me.team : 'ORDER';
  const order = [myTeam, myTeam === 'ORDER' ? 'CHAOS' : 'ORDER'];

  const teams = order.map((side) => {
    const ps = players.filter((p) => p.team === side);
    const ranked = ps.filter((p) => p.score != null);
    const avgScore = ranked.length ? ranked.reduce((s, p) => s + p.score, 0) / ranked.length : null;
    const seasonWrs = ps.map((p) => p.solo || p.flex).filter((r) => r && r.games >= 10 && r.wr != null);
    const recents = ps.filter((p) => p.recentWr != null);
    const comp = {};
    for (const p of ps) for (const t of p.champTags) comp[t] = (comp[t] || 0) + 1;
    const ad = ps.length ? ps.reduce((s, p) => s + p.adShare, 0) / ps.length : 0.5;
    const sorted = [...ps].filter((p) => !p.status || p.status === 'tamam').sort((x, y) => y.threat - x.threat);
    const compObj = comp;
    return {
      side,
      label: TEAM_LABEL[side],
      mine: side === myTeam,
      players: ps,
      avgScore,
      avgRank: scoreLabel(avgScore),
      avgTier: avgScore == null ? 'unranked' : avgScore >= 28 ? 'master' : TIERS[Math.min(6, Math.floor(avgScore / 4))].toLowerCase(),
      seasonWr: seasonWrs.length ? Math.round(seasonWrs.reduce((s, r) => s + r.wr, 0) / seasonWrs.length) : null,
      recentWr: recents.length ? Math.round(recents.reduce((s, p) => s + p.recentWr, 0) / recents.length) : null,
      hot: ps.filter((p) => p.tags.some((t) => t.c === 'hot')),
      cold: ps.filter((p) => p.streak && !p.streak.win && p.streak.n >= 3),
      first: ps.filter((p) => p.mastery && p.mastery.first),
      mains: ps.filter((p) => p.tags.some((t) => t.c === 'main')),
      adPct: Math.round(ad * 100),
      comp: Object.entries(comp).sort((x, y) => y[1] - x[1]).map(([t, n]) => ({ t: TAG_TR[t] || t, n })),
      avgKda: (() => { const r = ps.filter((p) => p.recentKda != null); return r.length ? { k: avg(r, 'recentK'), d: avg(r, 'recentD'), a: avg(r, 'recentA') } : null; })(),
      perMin: (() => { const r = ps.filter((p) => p.perMin); return r.length ? { gold: r.reduce((x, p) => x + p.perMin.gold, 0) / r.length, dmg: r.reduce((x, p) => x + p.perMin.dmg, 0) / r.length, wards: r.reduce((x, p) => x + p.perMin.wards, 0) / r.length } : null; })(),
      tags: teamTags(ps, compObj, ad),
      strongest: sorted[0] || null,
      weakest: sorted.length > 1 ? sorted[sorted.length - 1] : null
    };
  });

  // kısa yorumlar
  const notes = [];
  const [mine, enemy] = teams;
  if (mine.avgScore != null && enemy.avgScore != null) {
    const diff = enemy.avgScore - mine.avgScore;
    if (Math.abs(diff) >= 1.5) notes.push({ c: diff > 0 ? 'bad' : 'good', t: `Rakip takım ortalamada yaklaşık ${dec(Math.abs(diff) / 4)} kademe ${diff > 0 ? 'yüksek' : 'düşük'} (${enemy.avgRank} – ${mine.avgRank}).` });
    else notes.push({ c: '', t: `Ortalama dereceler denk (${mine.avgRank} – ${enemy.avgRank}).` });
  }
  if (mine.recentWr != null && enemy.recentWr != null && Math.abs(mine.recentWr - enemy.recentWr) >= 8) {
    const better = mine.recentWr > enemy.recentWr;
    notes.push({ c: better ? 'good' : 'bad', t: `Son maçlardaki form: sizin takım %${mine.recentWr}, rakip %${enemy.recentWr}.` });
  }
  if (enemy.adPct >= 68) notes.push({ c: '', t: `Rakip hasarı ağırlıklı fiziksel (yaklaşık %${enemy.adPct} AD): zırh değerli.` });
  else if (enemy.adPct <= 38) notes.push({ c: '', t: `Rakip hasarı ağırlıklı büyü (yaklaşık %${100 - enemy.adPct} AP): büyü direnci değerli.` });
  for (const p of enemy.hot) notes.push({ c: 'bad', t: `Dikkat: ${p.champ} (${p.name}) formda${p.streak && p.streak.win ? `, üst üste ${p.streak.n} galibiyet` : ''}.` });
  for (const p of enemy.first) notes.push({ c: 'good', t: `${p.champ} (${p.name}) bu şampiyonu ilk kez oynuyor.` });
  for (const p of enemy.cold) notes.push({ c: 'good', t: `${p.champ} (${p.name}) üst üste ${p.streak.n} maç kaybetmiş.` });
  for (const p of enemy.mains) notes.push({ c: 'bad', t: `${p.champ} (${p.name}) bu şampiyonda deneyimli${p.mastery ? ` (${p.mastery.text})` : ''}.` });
  for (const p of mine.first) if (!p.me) notes.push({ c: '', t: `Takım arkadaşın ${p.champ} (${p.name}) bu şampiyonu ilk kez oynuyor.` });
  if (enemy.strongest) notes.push({ c: '', t: `Rakipte en tehlikeli görünen: ${enemy.strongest.champ} (${enemy.strongest.name}).` });

  const loading = players.filter((p) => p.status === 'yukleniyor' || p.recent.some((r) => r.loading)).length;
  return { teams, notes, loading, keyError: sc ? sc.keyError : null };
}

module.exports = { buildScout, rankFmt, ago, QUEUE, ROLE_TR, TIER_TR, fmtPts };
