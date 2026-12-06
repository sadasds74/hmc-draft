'use strict';
// LoL istemcisi kapalıyken profil: u.gg'nin herkese açık profil verisi (API anahtarı gerekmez).
// Seviye/simge, bu sezonun rankları ve son maçlar.

const https = require('https');
const log = require('./log');

// u.gg çok sık istek gelince 429 ile reddediyor. Bütün istekler tek kuyruktan geçer:
// aynı anda en çok 3 istek, aralarında kısa boşluk, 429 gelirse bekleyip yeniden dener.
// Öndeki işler (profil açma) arka plan işlerinin (lobi ortalaması, OTP buildleri) önüne geçer.
const AGENT = new https.Agent({ keepAlive: true, maxSockets: 6 });
const Q = { hi: [], lo: [], run: 0, last: 0, pauseUntil: 0, timer: null };
const Q_MAX = 3; const Q_GAP = 90;
function qPump() {
  if (Q.timer) return;
  while (Q.run < Q_MAX && (Q.hi.length || Q.lo.length)) {
    const now = Date.now();
    const wait = Math.max(Q.pauseUntil - now, Q.last + Q_GAP - now);
    if (wait > 0) { Q.timer = setTimeout(() => { Q.timer = null; qPump(); }, wait); return; }
    const job = Q.hi.shift() || Q.lo.shift();
    Q.run++; Q.last = now;
    gqlRaw(job.query, job.variables).then((v) => { Q.run--; job.resolve(v); qPump(); }, (e) => {
      Q.run--;
      if (e && e.status === 429 && job.tries < 3) {
        job.tries++;
        Q.pauseUntil = Math.max(Q.pauseUntil, Date.now() + Math.min(8000, (e.retryAfter || 0) * 1000 || 1200 * job.tries));
        (job.lo ? Q.lo : Q.hi).unshift(job);
      } else job.reject(e);
      qPump();
    });
  }
}
function gql(query, variables, lo) {
  return new Promise((resolve, reject) => { (lo ? Q.lo : Q.hi).push({ query, variables, lo: !!lo, tries: 0, resolve, reject }); qPump(); });
}
function gqlRaw(query, variables) {
  const body = Buffer.from(JSON.stringify({ query, variables }));
  return new Promise((resolve, reject) => {
    const req = https.request({
      method: 'POST', host: 'u.gg', path: '/api', timeout: 15000, agent: AGENT,
      headers: { 'Content-Type': 'application/json', 'Content-Length': body.length, 'User-Agent': 'Mozilla/5.0 HMC Draft' }
    }, (res) => {
      let b = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { b += d; });
      res.on('end', () => {
        if (res.statusCode !== 200) { const er = new Error('u.gg HTTP ' + res.statusCode); er.status = res.statusCode; er.retryAfter = Number(res.headers['retry-after']) || 0; return reject(er); }
        try {
          const j = JSON.parse(b);
          if (j.errors && j.errors.length && !j.data) return reject(new Error(j.errors[0].message || 'u.gg hatası'));
          resolve(j);
        } catch (e) { reject(e); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('zaman aşımı')));
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

const Q_INFO = 'query I($r:String!,$u:String!,$t:String!){profilePlayerInfo(regionId:$r,riotUserName:$u,riotTagLine:$t){iconId summonerLevel riotUserName riotTagLine}}';
const Q_RANKS = 'query R($r:String!,$u:String!,$t:String!,$s:Int!){fetchProfileRanks(regionId:$r,riotUserName:$u,riotTagLine:$t,seasonId:$s){rankScores{tier rank lp wins losses queueType}}}';
const Q_MATCHES = 'query M($r:String!,$u:String!,$t:String!,$s:[Int]!,$p:Int!){fetchPlayerMatchSummaries(regionId:$r,riotUserName:$u,riotTagLine:$t,queueType:[],seasonIds:$s,championId:[],page:$p,processLp:true){totalNumMatches matchSummaries{matchId version lpInfo{lp placement} championId kills deaths assists win matchCreationTime matchDuration queueType role cs gold damage items summonerSpells killParticipation teamA{riotUserName riotTagLine championId role damage} teamB{riotUserName riotTagLine championId role damage}}}}';

const QUEUE = { ranked_solo_5x5: 420, ranked_flex_sr: 440, normal_draft_5x5: 400, normal_blind_5x5: 430, normal_aram: 450, quickplay: 490, swiftplay: 480, arena: 1700 };
const ROLE = { 1: 'JUNGLE', 2: 'UTILITY', 3: 'BOTTOM', 4: 'TOP', 5: 'MIDDLE' };

// u.gg takımları: diğer oyuncular için isim, şampiyon, rol ve hasar var (KDA yok)
function teamsOf(m, name, tag) {
  const lc = (x) => String(x || '').toLowerCase();
  const conv = (arr) => (arr || []).map((p) => {
    const me = lc(p.riotUserName) === lc(name) && lc(p.riotTagLine) === lc(tag);
    return { name: p.riotUserName || '', tag: p.riotTagLine || '', me, c: String(p.championId || ''), pos: ROLE[p.role] || '', dm: p.damage || 0,
      ...(me ? { k: m.kills || 0, d: m.deaths || 0, a: m.assists || 0, cs: m.cs || 0, g: m.gold || 0, items: m.items || [], spells: m.summonerSpells || [] } : {}) };
  });
  const A = conv(m.teamA);
  const B = conv(m.teamB);
  if (!A.length && !B.length) return undefined;
  const meInA = A.some((p) => p.me);
  const mine = meInA ? A : B;
  const other = meInA ? B : A;
  const order = { TOP: 0, JUNGLE: 1, MIDDLE: 2, BOTTOM: 3, UTILITY: 4 };
  const srt = (l) => l.sort((a, b) => (order[a.pos] ?? 9) - (order[b.pos] ?? 9));
  return [{ win: !!m.win, players: srt(mine) }, { win: !m.win, players: srt(other) }];
}

function rankOf(x) {
  if (!x || !x.tier) return null;
  return { tier: String(x.tier).toUpperCase(), division: x.rank || 'I', lp: x.lp || 0, wins: x.wins || 0, losses: x.losses || 0, hot: false };
}

// d: buildProfile'ın beklediği biçim ({name, tag, rk, pf, mm, matches})
async function fetchUggProfile(name, tag, region, count) {
  const r = String(region || 'tr1').toLowerCase();
  const v = { r, u: name, t: tag };
  const info = await gql(Q_INFO, v);
  const pi = info.data && info.data.profilePlayerInfo;
  if (!pi) { const e = new Error('Oyuncu bulunamadı. İsim, etiket ve bölgeyi kontrol et.'); e.notFound = true; throw e; }
  // Sezon: u.gg yılın son iki hanesini kullanıyor (2026 → 26); veri yoksa bir öncekine bakılır
  const y = new Date().getFullYear() - 2000;
  let ranks = [];
  let season = y;
  for (const s of [y, y - 1]) {
    try {
      const j = await gql(Q_RANKS, { ...v, s });
      ranks = ((j.data && j.data.fetchProfileRanks && j.data.fetchProfileRanks.rankScores) || []).filter((x) => x.tier);
      if (ranks.length) { season = s; break; }
    } catch (_) {}
  }
  const matches = [];
  for (const s of [season, season - 1]) {
    for (let p = 1; p <= 3 && matches.length < count; p++) {
      let ms = [];
      try {
        const j = await gql(Q_MATCHES, { ...v, s: [s], p });
        ms = (j.data && j.data.fetchPlayerMatchSummaries && j.data.fetchPlayerMatchSummaries.matchSummaries) || [];
      } catch (e) { log('u.gg maç geçmişi: ' + e.message); }
      for (const m of ms) matches.push(mapMatch(m, name, tag));
      if (ms.length < 20) break;
    }
    if (matches.length) break;
  }
  matches.sort((a, b) => b.end - a.end);
  return {
    name: pi.riotUserName || name, tag: pi.riotTagLine || tag,
    rk: { solo: rankOf(ranks.find((x) => x.queueType === 'ranked_solo_5x5')), flex: rankOf(ranks.find((x) => x.queueType === 'ranked_flex_sr')), peak: null },
    pf: { level: pi.summonerLevel || 0, icon: pi.iconId || 0 },
    mm: undefined,
    matches: matches.slice(0, count),
    source: 'u.gg'
  };
}

function mapMatch(m, name, tag) {
        const dur = m.matchDuration || 0;
        return {
          id: String(m.matchId), q: QUEUE[m.queueType] || 0, end: (m.matchCreationTime || 0) + dur * 1000, dur,
          remake: dur > 0 && dur < 300, w: !!m.win, c: String(m.championId || ''), k: m.kills || 0, d: m.deaths || 0, a: m.assists || 0,
          cs: m.cs || 0, g: m.gold || 0, dm: m.damage || 0, pos: ROLE[m.role] || '',
          items: Array.isArray(m.items) ? m.items : [], spells: Array.isArray(m.summonerSpells) ? m.summonerSpells : [],
          kp: m.killParticipation != null ? Number(m.killParticipation) : null,
          lp: m.lpInfo && m.lpInfo.placement === -1 && /ranked/.test(m.queueType || '') && m.lpInfo.lp ? m.lpInfo.lp : null,
          ver: m.version || '',
          teams: teamsOf(m, name, tag)
        };
}

// Kaydırdıkça daha eski maçlar: u.gg sayfası (20'şer), bu sezon + geçen sezon
async function fetchUggMatchPage(name, tag, region, page, lo) {
  const y = new Date().getFullYear() - 2000;
  const j = await gql(Q_MATCHES, { r: String(region || 'tr1').toLowerCase(), u: name, t: tag, s: [y, y - 1], p: page }, lo);
  const ms = (j.data && j.data.fetchPlayerMatchSummaries && j.data.fetchPlayerMatchSummaries.matchSummaries) || [];
  return { matches: ms.map((m) => mapMatch(m, name, tag)).sort((a, b) => b.end - a.end), done: ms.length < 20 };
}

// LP değişimleri (istemci açıkken maç listesine eklemek için): maçId → +/-LP
async function fetchUggLp(name, tag, region, page = 1) {
  const v = { r: String(region || 'tr1').toLowerCase(), u: name, t: tag };
  const y = new Date().getFullYear() - 2000;
  const out = {};
  try {
    const j = await gql(Q_MATCHES, { ...v, s: page > 1 ? [y, y - 1] : [y], p: page });
    for (const m of (j.data && j.data.fetchPlayerMatchSummaries && j.data.fetchPlayerMatchSummaries.matchSummaries) || []) {
      if (m.lpInfo && m.lpInfo.placement === -1 && /ranked/.test(m.queueType || '') && m.lpInfo.lp) out[String(m.matchId)] = { lp: m.lpInfo.lp, ver: m.version };
      else out[String(m.matchId)] = { lp: null, ver: m.version };
    }
  } catch (_) {}
  return out;
}

// Bir maçın tamamı: 10 oyuncunun KDA/CS/hasar/altın/eşya/büyü/rankı + takım özetleri
const Q_MATCH = 'query D($id:String!,$r:String!,$u:String!,$t:String!,$v:String!){match(matchId:$id,regionId:$r,riotUserName:$u,riotTagLine:$t,version:$v){winningTeam historicalData{teamOneOverview{kills gold towerKills dragonKills baronKills bans} teamTwoOverview{kills gold towerKills dragonKills baronKills bans} postGameData{riotUserName riotTagLine championId teamId role kills deaths assists cs damage gold items summonerSpells level keystone subStyle visionScore wardsPlaced damageTaken} metricsData{pid timestamp totalGold} timelineData{eventType timestamp teamId monsterType monsterSubtype killerId pid}} allPlayerRanks{riotUserName riotTagLine rankScores{queueType tier rank lp}}}}';
async function fetchUggMatch(matchId, version, region, name, tag, lo) {
  const j = await gql(Q_MATCH, { id: String(matchId), r: String(region || 'tr1').toLowerCase(), u: name, t: tag, v: String(version || '') }, lo);
  const m = j.data && j.data.match;
  const hd = m && m.historicalData;
  if (!hd || !Array.isArray(hd.postGameData) || !hd.postGameData.length) return null;
  const lc = (x) => String(x || '').toLowerCase();
  const rankBy = {};
  for (const r of m.allPlayerRanks || []) {
    const rs = (r.rankScores || []).filter((x) => x.tier);
    const best = rs.find((x) => x.queueType === 'ranked_solo_5x5') || rs.find((x) => x.queueType === 'ranked_flex_sr') || rs[0];
    if (best) rankBy[`${lc(r.riotUserName)}#${lc(r.riotTagLine)}`] = { tier: String(best.tier).toUpperCase(), division: best.rank || '', lp: best.lp || 0, flex: best.queueType === 'ranked_flex_sr' };
  }
  const order = { TOP: 0, JUNGLE: 1, MIDDLE: 2, BOTTOM: 3, UTILITY: 4 };
  const teams = {};
  for (const p of hd.postGameData) {
    const t = teams[p.teamId] || (teams[p.teamId] = { id: p.teamId, win: m.winningTeam === p.teamId, players: [] });
    t.players.push({
      name: p.riotUserName || p.summonerName || '', tag: p.riotTagLine || '', me: lc(p.riotUserName) === lc(name) && lc(p.riotTagLine) === lc(tag),
      c: String(p.championId || ''), pos: ROLE[p.role] || '', k: p.kills || 0, d: p.deaths || 0, a: p.assists || 0, cs: p.cs || 0, g: p.gold || 0,
      dm: p.damage || 0, items: Array.isArray(p.items) ? p.items : [], spells: Array.isArray(p.summonerSpells) ? p.summonerSpells : [],
      lvl: p.level || 0, ks: p.keystone || 0, sub: p.subStyle || 0, vs: p.visionScore || 0, wp: p.wardsPlaced || 0, dt: p.damageTaken || 0,
      rank: rankBy[`${lc(p.riotUserName)}#${lc(p.riotTagLine)}`] || null
    });
  }
  const ov = { 100: hd.teamOneOverview, 200: hd.teamTwoOverview };
  const list = Object.values(teams).map((t) => {
    t.players.sort((a, b) => (order[a.pos] ?? 9) - (order[b.pos] ?? 9));
    const o = ov[t.id] || {};
    t.ov = { kills: o.kills || 0, gold: o.gold || 0, towers: o.towerKills || 0, dragons: o.dragonKills || 0, barons: o.baronKills || 0, bans: o.bans || [] };
    return t;
  }).sort((a, b) => a.id - b.id);
  const mine = list.findIndex((t) => t.players.some((x) => x.me));
  if (mine > 0) list.unshift(list.splice(mine, 1)[0]);
  // dakika dakika takım altın farkı (benim takımım − rakip) ve büyük hedefler
  try {
    const myTeam = list[0] ? list[0].id : 100;
    const sign = myTeam === 100 ? 1 : -1;
    const byMin = new Map();
    for (const x of hd.metricsData || []) {
      const mnt = Math.round((x.timestamp || 0) / 60000);
      const e = byMin.get(mnt) || { a: 0, b: 0, n: 0 };
      if (x.pid <= 5) e.a += x.totalGold || 0; else e.b += x.totalGold || 0;
      e.n++; byMin.set(mnt, e);
    }
    const gold = [...byMin.entries()].filter(([, e]) => e.n >= 10).sort((p1, p2) => p1[0] - p2[0]).map(([mnt, e]) => [mnt, (e.a - e.b) * sign]);
    const KIND = { DRAGON: 'ejder', BARON_NASHOR: 'baron', RIFTHERALD: 'alamet', HORDE: 'kurtçuk', ATAKHAN: 'atakhan', ELDER_DRAGON: 'ejder' };
    const ev = [];
    for (const x of hd.timelineData || []) {
      if (x.eventType !== 'monster_kill') continue;
      const kind = KIND[String(x.monsterSubtype || '').toUpperCase()] || KIND[String(x.monsterType || '').toUpperCase()];
      if (!kind) continue;
      const kp = x.pid || x.killerId;
      const team = kp ? (kp <= 5 ? 100 : 200) : x.teamId;
      if (team !== 100 && team !== 200) continue;
      ev.push({ m: Math.round(((x.timestamp || 0) / 60000) * 10) / 10, kind: String(x.monsterSubtype || '').toUpperCase() === 'ELDER_DRAGON' ? 'kadim ejder' : kind, mine: team === myTeam });
    }
    // arka arkaya aynı takımın aldığı aynı tür hedefler (ör. 3 kurtçuk) tek işarette toplanır
    const merged = [];
    for (const e of ev) { const l = merged[merged.length - 1]; if (l && l.kind === e.kind && l.mine === e.mine && e.m - l.m <= 1.5) { l.n = (l.n || 1) + 1; } else merged.push({ ...e }); }
    for (const e of merged) if (e.n > 1) e.kind = `${e.n} ${e.kind}`;
    list.extra = gold.length >= 5 ? { gold, ev: merged } : null;
  } catch (_) { list.extra = null; }
  return list;
}

// Oyuncu arama önerileri (yazarken): isim, etiket, seviye, simge ve rank
const Q_SUGGEST = 'query S($q:String!,$r:String!){playerProfileSuggestions(query:$q,regionId:$r){riotUserName riotTagLine iconId summonerLevel tier rank lp}}';
async function suggestPlayers(query, region) {
  const j = await gql(Q_SUGGEST, { q: String(query || '').slice(0, 40), r: String(region || 'tr1').toLowerCase() });
  return ((j.data && j.data.playerProfileSuggestions) || []).filter((x) => x && x.riotUserName).slice(0, 20).map((x) => ({
    name: x.riotUserName, tag: x.riotTagLine || '', icon: x.iconId || 0, level: x.summonerLevel || 0,
    tier: x.tier ? String(x.tier).toUpperCase() : '', division: String(x.rank || '').toUpperCase(), lp: x.lp || 0
  }));
}

// Bu sezon Tekli/Çiftli şampiyon istatistikleri (u.gg profilindeki tablo)
const Q_CHAMPS = 'query S($r:String!,$u:String!,$t:String!,$s:Int!){fetchPlayerStatistics(queueType:[420],regionId:$r,riotUserName:$u,riotTagLine:$t,role:7,seasonId:$s){basicChampionPerformances{championId totalMatches wins kills deaths assists cs}}}';
async function fetchUggSeasonChamps(name, tag, region) {
  const s = new Date().getFullYear() - 2000;
  const j = await gql(Q_CHAMPS, { r: String(region || 'tr1').toLowerCase(), u: name, t: tag, s });
  const st = (j.data && j.data.fetchPlayerStatistics) || [];
  const list = (st[0] && st[0].basicChampionPerformances) || [];
  return list.filter((x) => x.totalMatches > 0).map((x) => ({ c: String(x.championId), n: x.totalMatches, w: x.wins || 0, k: x.kills || 0, d: x.deaths || 0, a: x.assists || 0, cs: x.cs || 0 }));
}

// Şampiyon sıralaması: u.gg'nin şampiyon başına en iyi 100 oyuncu listesi (bölge ve dünya).
// Oyuncu listedeyse sırası döner; değilse null (ilk 100'de değil).
const champRankCache = new Map();
async function fetchChampRanks(name, tag, region, champIds) {
  const r = String(region || 'tr1').toLowerCase();
  const ids = [...new Set((champIds || []).map((x) => parseInt(x, 10)).filter((x) => x > 0))].slice(0, 10);
  if (!ids.length) return {};
  const need = ids.filter((id) => { const h = champRankCache.get(`${r}:${id}`); return !h || Date.now() - h.t > 3600e3; });
  if (need.length) {
    const fields = 'riotUserName riotTagLine regionId';
    const q = 'query{' + need.map((id) => `r${id}:getChampionOtpStats2(championId:${id},regionId:"${r}"){${fields}} g${id}:getChampionOtpStats(championId:${id}){${fields}}`).join(' ') + '}';
    const j = await gql(q, {}, true);
    for (const id of need) champRankCache.set(`${r}:${id}`, { t: Date.now(), reg: (j.data && j.data[`r${id}`]) || [], all: (j.data && j.data[`g${id}`]) || [] });
  }
  const lc = (x) => String(x || '').toLowerCase();
  const me = (x) => lc(x.riotUserName) === lc(name) && lc(x.riotTagLine) === lc(tag);
  const out = {};
  for (const id of ids) {
    const h = champRankCache.get(`${r}:${id}`);
    if (!h) continue;
    const ri = h.reg.findIndex(me);
    const gi = h.all.findIndex((x) => me(x) && (!x.regionId || lc(x.regionId) === r));
    out[id] = { reg: ri >= 0 ? ri + 1 : null, world: gi >= 0 ? gi + 1 : null, regN: h.reg.length, worldN: h.all.length };
  }
  return out;
}

// Aranan oyuncu şu an maçtaysa: iki takım, ranklar, şampiyondaki kazanma oranı
const Q_LIVE = 'query L($r:String!,$u:String!,$t:String!){getLiveGame(regionId:$r,riotUserName:$u,riotTagLine:$t){gameLengthSeconds queueId teamA{riotUserName riotTagLine championId currentRole onRole partyNumber summonerSpellA summonerSpellB summonerRuneA championWins championLosses currentSeasonRankScore{tier rank lp wins losses}} teamB{riotUserName riotTagLine championId currentRole onRole partyNumber summonerSpellA summonerSpellB summonerRuneA championWins championLosses currentSeasonRankScore{tier rank lp wins losses}}}}';
async function fetchLiveGame(name, tag, region) {
  const j = await gql(Q_LIVE, { r: String(region || 'tr1').toLowerCase(), u: name, t: tag }, true);
  const g = j.data && j.data.getLiveGame;
  if (!g || !(g.teamA || []).length) return null;
  const pl = (x) => ({ name: x.riotUserName || '', tag: x.riotTagLine || '', c: String(x.championId || ''), role: x.currentRole, onRole: x.onRole, party: x.partyNumber || 0,
    spells: [x.summonerSpellA, x.summonerSpellB].filter(Boolean), ks: x.summonerRuneA || 0, cw: x.championWins || 0, cl: x.championLosses || 0,
    rank: x.currentSeasonRankScore && x.currentSeasonRankScore.tier ? { tier: String(x.currentSeasonRankScore.tier).toUpperCase(), division: String(x.currentSeasonRankScore.rank || '').toUpperCase(), lp: x.currentSeasonRankScore.lp || 0, wins: x.currentSeasonRankScore.wins || 0, losses: x.currentSeasonRankScore.losses || 0 } : null });
  return { secs: g.gameLengthSeconds || 0, queueId: g.queueId || 0, teams: [(g.teamA || []).map(pl), (g.teamB || []).map(pl)] };
}

// OTP sekmesi: bir şampiyonun en yüksek ranktaki oyuncuları (sunucu ya da dünya)
const OTP_F = 'riotUserName riotTagLine regionId tier rank lp winRate gamesPlayed iconId';
const otpCache = new Map();
async function fetchOtpList(champId, region) {
  const id = parseInt(champId, 10); const r = String(region || 'tr1').toLowerCase();
  const k = `${r}:${id}`; const hit = otpCache.get(k);
  if (hit && Date.now() - hit.t < 1800e3) return hit.v;
  const q = r === 'world' ? `query{l:getChampionOtpStats(championId:${id}){${OTP_F}}}` : `query{l:getChampionOtpStats2(championId:${id},regionId:"${r.replace(/[^a-z0-9]/g, '')}"){${OTP_F}}}`;
  const j = await gql(q, {});
  const v = ((j.data && j.data.l) || []).map((x) => ({ name: x.riotUserName || '', tag: x.riotTagLine || '', region: String(x.regionId || r).toLowerCase(), tier: String(x.tier || '').toUpperCase(), division: String(x.rank || '').toUpperCase(), lp: x.lp || 0,
    wr: x.winRate != null ? Math.round((x.winRate <= 1 ? x.winRate * 100 : x.winRate)) : null, games: x.gamesPlayed || 0, iconId: x.iconId || 0 })).filter((x) => x.name);
  otpCache.set(k, { t: Date.now(), v });
  return v;
}
// Oyuncunun o şampiyonla son Tekli/Çiftli maçları (rün, eşya, büyü)
const Q_OTP_M = 'query M($r:String!,$u:String!,$t:String!,$s:[Int]!,$c:[Int]!){fetchPlayerMatchSummaries(regionId:$r,riotUserName:$u,riotTagLine:$t,queueType:[420],seasonIds:$s,championId:$c,page:1,processLp:false){matchSummaries{matchId version win championId items summonerSpells runes primaryStyle subStyle}}}';
async function fetchOtpMatches(name, tag, region, champId) {
  const y = new Date().getFullYear() - 2000;
  const j = await gql(Q_OTP_M, { r: String(region || 'tr1').toLowerCase(), u: name, t: tag, s: [y, y - 1], c: [parseInt(champId, 10)] }, true);
  return ((j.data && j.data.fetchPlayerMatchSummaries && j.data.fetchPlayerMatchSummaries.matchSummaries) || []).filter((m) => String(m.championId) === String(champId));
}

// Yalnızca Tekli/Çiftli galibiyet-mağlubiyet (şampiyon seçiminde takım arkadaşlarının oranı için)
async function fetchUggSoloRank(name, tag, region) {
  const j = await gql(Q_RANKS, { r: String(region || 'tr1').toLowerCase(), u: name, t: tag, s: new Date().getFullYear() - 2000 }, true);
  const rs = (j.data && j.data.fetchProfileRanks && j.data.fetchProfileRanks.rankScores) || [];
  const so = rs.find((x) => x.queueType === 'ranked_solo_5x5' && x.tier);
  return so ? { tier: String(so.tier).toUpperCase(), division: String(so.rank || '').toUpperCase(), lp: so.lp || 0, wins: so.wins || 0, losses: so.losses || 0 } : null;
}

// Bir oyuncunun tek maçındaki tam build: rün parçaları, yetenek sırası, eşyaların bitirilme sırası
const Q_MBUILD = 'query B($id:String!,$r:String!,$u:String!,$t:String!,$v:String!){match(matchId:$id,regionId:$r,riotUserName:$u,riotTagLine:$t,version:$v){historicalData{runes statShards primaryStyle subStyle skillPath itemPath{itemId timestamp} finishedItems{itemId timestamp}}}}';
async function fetchMatchBuild(matchId, version, region, name, tag) {
  const j = await gql(Q_MBUILD, { id: String(matchId), r: String(region || 'tr1').toLowerCase(), u: name, t: tag, v: String(version || '') }, true);
  const h = j.data && j.data.match && j.data.match.historicalData;
  if (!h) return null;
  const sp = Array.isArray(h.skillPath) ? h.skillPath.filter((x) => x >= 1 && x <= 4) : [];
  const first = {}; const cnt = { 1: 0, 2: 0, 3: 0 };
  sp.forEach((x, i) => { if (x <= 3) { cnt[x]++; if (cnt[x] === 5 && first[x] == null) first[x] = i; } });
  // öncelik: hangi yetenek önce 5'e ulaştı; ulaşmayanlar puan sayısına göre
  const prio = [1, 2, 3].sort((a, b) => (first[a] != null ? first[a] : 99 - cnt[a]) - (first[b] != null ? first[b] : 99 - cnt[b]));
  return {
    runes: Array.isArray(h.runes) ? h.runes.slice(0, 6) : [], shards: Array.isArray(h.statShards) ? h.statShards.slice(0, 3) : [], primary: h.primaryStyle || 0, sub: h.subStyle || 0,
    skillPath: sp.slice(0, 18), prio: sp.length >= 9 ? prio.map((x) => 'QWE'[x - 1]) : [],
    finished: (h.finishedItems || []).slice().sort((a, b) => a.timestamp - b.timestamp).map((x) => x.itemId),
    start: [...new Set((h.itemPath || []).filter((x) => (x.timestamp || 0) < 60000).map((x) => x.itemId))].filter((id) => ![3340, 3363, 3364].includes(id))
  };
}

module.exports = { fetchMatchBuild, fetchUggSoloRank, fetchOtpList, fetchOtpMatches, fetchLiveGame, fetchChampRanks, fetchUggSeasonChamps, fetchUggProfile, fetchUggLp, fetchUggMatch, fetchUggMatchPage, suggestPlayers };
