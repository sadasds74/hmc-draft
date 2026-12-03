'use strict';
// LoL istemcisi kapalıyken profil: u.gg'nin herkese açık profil verisi (API anahtarı gerekmez).
// Seviye/simge, bu sezonun rankları ve son maçlar.

const https = require('https');
const log = require('./log');

function gql(query, variables) {
  const body = Buffer.from(JSON.stringify({ query, variables }));
  return new Promise((resolve, reject) => {
    const req = https.request({
      method: 'POST', host: 'u.gg', path: '/api', timeout: 15000,
      headers: { 'Content-Type': 'application/json', 'Content-Length': body.length, 'User-Agent': 'Mozilla/5.0 HMC Draft' }
    }, (res) => {
      let b = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { b += d; });
      res.on('end', () => {
        if (res.statusCode !== 200) return reject(new Error('u.gg HTTP ' + res.statusCode));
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
const Q_MATCHES = 'query M($r:String!,$u:String!,$t:String!,$s:[Int]!,$p:Int!){fetchPlayerMatchSummaries(regionId:$r,riotUserName:$u,riotTagLine:$t,queueType:[],seasonIds:$s,championId:[],page:$p){totalNumMatches matchSummaries{matchId championId kills deaths assists win matchCreationTime matchDuration queueType role cs gold damage items summonerSpells killParticipation teamA{riotUserName riotTagLine championId role damage} teamB{riotUserName riotTagLine championId role damage}}}}';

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
      for (const m of ms) {
        const dur = m.matchDuration || 0;
        matches.push({
          id: String(m.matchId), q: QUEUE[m.queueType] || 0, end: (m.matchCreationTime || 0) + dur * 1000, dur,
          remake: dur > 0 && dur < 300, w: !!m.win, c: String(m.championId || ''), k: m.kills || 0, d: m.deaths || 0, a: m.assists || 0,
          cs: m.cs || 0, g: m.gold || 0, dm: m.damage || 0, pos: ROLE[m.role] || '',
          items: Array.isArray(m.items) ? m.items : [], spells: Array.isArray(m.summonerSpells) ? m.summonerSpells : [],
          kp: m.killParticipation != null ? Number(m.killParticipation) : null,
          teams: teamsOf(m, name, tag)
        });
      }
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

module.exports = { fetchUggProfile };
