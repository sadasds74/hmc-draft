'use strict';
// Ham Live Client verisini HUD'un çizeceği hazır modele çevirir.

const TEAM_LABEL = { ORDER: 'Mavi takım', CHAOS: 'Kırmızı takım' };
const TIER_TR = {
  IRON: 'Demir', BRONZE: 'Bronz', SILVER: 'Gümüş', GOLD: 'Altın', PLATINUM: 'Platin',
  EMERALD: 'Zümrüt', DIAMOND: 'Elmas', MASTER: 'Ustalık', GRANDMASTER: 'Büyük Ustalık', CHALLENGER: 'Şampiyonluk'
};
const DRAGON_TR = {
  Fire: 'Cehennem', Water: 'Okyanus', Earth: 'Dağ', Air: 'Bulut',
  Hextech: 'Hextech', Chemtech: 'Kemtek', Elder: 'Kadim'
};
const MULTI = { 2: 'Double Kill', 3: 'Triple Kill', 4: 'Quadra Kill', 5: 'PENTA KILL' };

function playerKey(p) {
  if (!p) return '';
  if (p.riotId) return p.riotId;
  if (p.riotIdGameName) return `${p.riotIdGameName}#${p.riotIdTagLine || ''}`;
  return p.summonerName || '';
}

const fmtTime = (s) => {
  s = Math.max(0, Math.floor(s || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const fmtGold = (g) => (Math.abs(g) >= 1000 ? `${(g / 1000).toFixed(1).replace('.', ',')}k` : String(Math.round(g)));
const fmtPts = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1).replace('.', ',')}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));
const num = (v, d = 0) => (typeof v === 'number' && isFinite(v) ? String(Number(v.toFixed(d))).replace('.', ',') : '0');
const pct = (v) => (typeof v !== 'number' ? 0 : Math.round(v <= 1.5 ? v * 100 : v));

function rankView(r) {
  if (!r) return { state: 'none' };
  if (r.loading) return { state: 'loading' };
  if (r.error) return { state: 'error' };
  if (r.bot) return { state: 'bot' };
  const out = { state: 'ok' };
  if (r.rank) {
    const t = r.rank;
    const apex = ['MASTER', 'GRANDMASTER', 'CHALLENGER'].includes(t.tier);
    const games = t.wins + t.losses;
    out.tier = t.tier.toLowerCase();
    out.text = `${TIER_TR[t.tier] || t.tier}${apex ? '' : ' ' + t.division} · ${t.lp} LP`;
    out.wr = games ? Math.round((t.wins / games) * 100) : 0;
    out.games = games;
    out.flex = t.queue === 'esnek';
    out.hot = t.hotStreak;
  } else {
    out.tier = 'unranked';
    out.text = 'Derecesiz';
  }
  if (r.mastery) {
    out.mastery = r.mastery.points ? `M${r.mastery.level} · ${fmtPts(r.mastery.points)}` : 'İlk kez oynuyor';
    out.firstTime = !r.mastery.points;
  }
  return out;
}

function buildModel(data, S, ranks) {
  const t = data.gameData.gameTime || 0;
  const minutes = Math.max(t / 60, 1 / 60);
  const meKey = playerKey(data.activePlayer);

  const players = data.allPlayers.map((p) => {
    const key = playerKey(p);
    const slots = new Array(7).fill(null);
    let value = 0;
    for (const it of p.items || []) {
      const info = S && S.items[it.itemID];
      const gold = info ? info.gold : (it.price || 0);
      if (it.slot !== 6) value += gold;
      if (it.slot >= 0 && it.slot < 7) {
        slots[it.slot] = {
          id: it.itemID,
          name: (info && info.name) || it.displayName,
          icon: S ? S.itemIcon(it.itemID) : null,
          count: it.count > 1 ? it.count : 0
        };
      }
    }
    const sc = p.scores || {};
    const champ = S && S.champFor(p);
    return {
      key,
      me: key === meKey,
      team: p.team,
      name: p.riotIdGameName || p.summonerName || '?',
      tag: p.riotIdTagLine || '',
      champ: (champ && champ.name) || p.championName,
      champIcon: S ? S.champIcon(p) : null,
      level: p.level,
      dead: !!p.isDead,
      respawn: p.isDead ? Math.ceil(p.respawnTimer || 0) : 0,
      position: p.position || '',
      spells: [p.summonerSpells?.summonerSpellOne, p.summonerSpells?.summonerSpellTwo].map((sp) => ({
        name: sp?.displayName || '',
        icon: S ? S.spellIcon(sp) : null
      })),
      keystone: p.runes?.keystone ? { name: p.runes.keystone.displayName, icon: S ? S.runeIcon(p.runes.keystone.id) : null } : null,
      secondary: p.runes?.secondaryRuneTree ? { name: p.runes.secondaryRuneTree.displayName, icon: S ? S.runeIcon(p.runes.secondaryRuneTree.id) : null } : null,
      k: sc.kills || 0,
      d: sc.deaths || 0,
      a: sc.assists || 0,
      kda: ((sc.kills || 0) + (sc.assists || 0)) / Math.max(1, sc.deaths || 0),
      cs: sc.creepScore || 0,
      csm: (sc.creepScore || 0) / minutes,
      ward: Math.round(sc.wardScore || 0),
      items: slots,
      value,
      rank: rankView(ranks[key])
    };
  });

  const mePlayer = players.find((p) => p.me);
  const myTeam = mePlayer ? mePlayer.team : 'ORDER';
  const order = [myTeam, myTeam === 'ORDER' ? 'CHAOS' : 'ORDER'];

  // --- olaylar ve hedefler ---
  const byName = {};
  for (const raw of data.allPlayers) {
    const pl = players.find((x) => x.key === playerKey(raw));
    for (const n of [raw.riotIdGameName, raw.riotId, raw.summonerName]) if (n) byName[n] = pl;
  }
  const who = (n) => {
    if (!n) return { text: '?', team: null };
    const pl = byName[n];
    if (pl) return { text: pl.champ, team: pl.team };
    if (/^Turret/i.test(n)) return { text: 'Kule', team: /_T1_/.test(n) ? 'ORDER' : /_T2_/.test(n) ? 'CHAOS' : null };
    if (/Minion/i.test(n)) return { text: 'Minyon', team: null };
    if (/^SRU_|^Sru_/i.test(n)) return { text: 'Canavar', team: null };
    return { text: n, team: null };
  };
  const other = (team) => (team === 'ORDER' ? 'CHAOS' : team === 'CHAOS' ? 'ORDER' : null);

  const obj = {};
  for (const tm of ['ORDER', 'CHAOS']) obj[tm] = { dragons: [], baron: 0, herald: 0, grubs: 0, atakhan: 0, towers: 0, inhibs: 0 };

  const events = [];
  for (const e of data.events?.Events || []) {
    const time = fmtTime(e.EventTime);
    let text = null;
    let side = null;
    let kind = 'info';
    switch (e.EventName) {
      case 'GameStart': text = 'Maç başladı'; break;
      case 'MinionsSpawning': text = 'Minyonlar çıktı'; break;
      case 'FirstBlood': { const r = who(e.Recipient); text = `İlk kan: ${r.text}`; side = r.team; kind = 'kill'; break; }
      case 'ChampionKill': { const k = who(e.KillerName); const v = who(e.VictimName); text = `${k.text} ⚔ ${v.text}`; side = k.team || other(v.team); kind = 'kill'; break; }
      case 'Multikill': { const k = who(e.KillerName); text = `${k.text}: ${MULTI[e.KillStreak] || e.KillStreak + 'x'}`; side = k.team; kind = 'multi'; break; }
      case 'Ace': { const tm = e.AcingTeam; text = `${TEAM_LABEL[tm] || tm} ACE yaptı`; side = tm; kind = 'multi'; break; }
      case 'FirstBrick': { const k = who(e.KillerName); text = `İlk kule: ${k.text}`; side = k.team; kind = 'obj'; break; }
      case 'TurretKilled': {
        const owner = /_T1_/.test(e.TurretKilled) ? 'ORDER' : /_T2_/.test(e.TurretKilled) ? 'CHAOS' : null;
        side = other(owner);
        if (side) obj[side].towers++;
        text = `${who(e.KillerName).text} kule yıktı`; kind = 'obj'; break;
      }
      case 'InhibKilled': {
        const owner = /_T1_/.test(e.InhibKilled) ? 'ORDER' : /_T2_/.test(e.InhibKilled) ? 'CHAOS' : null;
        side = other(owner);
        if (side) obj[side].inhibs++;
        text = `${who(e.KillerName).text} inhibitör yıktı`; kind = 'obj'; break;
      }
      case 'InhibRespawned': text = 'İnhibitör yeniden doğdu'; break;
      case 'DragonKill': {
        const k = who(e.KillerName); side = k.team;
        const dt = DRAGON_TR[e.DragonType] || e.DragonType;
        if (side) obj[side].dragons.push(e.DragonType);
        text = `${k.text} ${dt} Ejderi'ni ${e.Stolen === 'True' ? 'ÇALDI' : 'aldı'}`; kind = 'obj'; break;
      }
      case 'HeraldKill': { const k = who(e.KillerName); side = k.team; if (side) obj[side].herald++; text = `${k.text} Vadinin Alameti'ni ${e.Stolen === 'True' ? 'ÇALDI' : 'aldı'}`; kind = 'obj'; break; }
      case 'BaronKill': { const k = who(e.KillerName); side = k.team; if (side) obj[side].baron++; text = `${k.text} Baron Nashor'u ${e.Stolen === 'True' ? 'ÇALDI' : 'aldı'}`; kind = 'obj'; break; }
      case 'HordeKill': { const k = who(e.KillerName); side = k.team; if (side) obj[side].grubs++; text = `${k.text} Boşluk Kurtçuğu kesti`; kind = 'obj'; break; }
      case 'AtakhanKill': { const k = who(e.KillerName); side = k.team; if (side) obj[side].atakhan++; text = `${k.text} Atakhan'ı aldı`; kind = 'obj'; break; }
      case 'GameEnd': text = e.Result === 'Win' ? 'Zafer!' : 'Bozgun'; kind = 'multi'; break;
      default: text = e.EventName;
    }
    if (text) events.push({ time, text, side, kind, mine: side ? side === myTeam : null });
  }

  const teams = order.map((tm) => {
    const ps = players.filter((p) => p.team === tm);
    return {
      side: tm,
      label: TEAM_LABEL[tm],
      mine: tm === myTeam,
      kills: ps.reduce((s, p) => s + p.k, 0),
      value: ps.reduce((s, p) => s + p.value, 0),
      obj: obj[tm],
      players: ps
    };
  });
  const goldDiff = teams[0].value - teams[1].value;

  // --- benim sayfam ---
  let me = null;
  const ap = data.activePlayer;
  if (ap && ap.championStats) {
    const st = ap.championStats;
    const res = { MANA: 'Mana', ENERGY: 'Enerji' }[st.resourceType];
    const stats = [
      ['Saldırı Gücü', num(st.attackDamage)],
      ['Yetenek Gücü', num(st.abilityPower)],
      ['Zırh', num(st.armor)],
      ['Büyü Direnci', num(st.magicResist)],
      ['Saldırı Hızı', num(st.attackSpeed, 2)],
      ['Yetenek Hızı', num(st.abilityHaste)],
      ['Kritik Şansı', `%${pct(st.critChance)}`],
      ['Hareket Hızı', num(st.moveSpeed)],
      ['Can', `${num(st.currentHealth)} / ${num(st.maxHealth)}`],
      ['Can Yenilenmesi', num(st.healthRegenRate, 1)],
      ['Ölümcüllük', num(st.physicalLethality)],
      ['Büyü Delme', num(st.magicPenetrationFlat)],
      ['Can Çalma', `%${pct(st.lifeSteal)}`],
      ['Her Şeyi Sömürme', `%${pct(st.omnivamp)}`],
      ['Direnç', `%${pct(st.tenacity)}`],
      ['Menzil', num(st.attackRange)]
    ];
    if (res) stats.push([res, `${num(st.resourceValue)} / ${num(st.resourceMax)}`]);
    const fr = ap.fullRunes || {};
    const ab = ap.abilities || {};
    me = {
      champ: mePlayer ? mePlayer.champ : '',
      champIcon: mePlayer ? mePlayer.champIcon : null,
      level: ap.level,
      gold: Math.floor(ap.currentGold || 0),
      items: mePlayer ? mePlayer.items : [],
      value: mePlayer ? mePlayer.value : 0,
      stats,
      abilities: ['Q', 'W', 'E', 'R'].map((k) => ({ key: k, name: ab[k]?.displayName || '', level: ab[k]?.abilityLevel || 0, max: k === 'R' ? 3 : 5 })),
      passive: ab.Passive?.displayName || '',
      runes: {
        keystone: fr.keystone ? { name: fr.keystone.displayName, icon: S ? S.runeIcon(fr.keystone.id) : null } : null,
        primary: fr.primaryRuneTree ? { name: fr.primaryRuneTree.displayName, icon: S ? S.runeIcon(fr.primaryRuneTree.id) : null } : null,
        secondary: fr.secondaryRuneTree ? { name: fr.secondaryRuneTree.displayName, icon: S ? S.runeIcon(fr.secondaryRuneTree.id) : null } : null,
        list: (fr.generalRunes || [])
          .filter((r) => !fr.keystone || r.id !== fr.keystone.id)
          .map((r) => ({ name: r.displayName, icon: S ? S.runeIcon(r.id) : null }))
      },
      cs: mePlayer ? mePlayer.cs : 0,
      csm: mePlayer ? mePlayer.csm : 0,
      kda: mePlayer ? `${mePlayer.k}/${mePlayer.d}/${mePlayer.a}` : ''
    };
  }

  const endEv = (data.events?.Events || []).find((e) => e.EventName === 'GameEnd');
  return {
    result: endEv ? (endEv.Result === 'Win' ? 'win' : 'lose') : null,
    time: fmtTime(t),
    mode: data.gameData.gameMode,
    teams,
    goldDiff,
    goldDiffText: (goldDiff > 0 ? '+' : '') + fmtGold(goldDiff),
    events: events.slice(-16).reverse(),
    me
  };
}

module.exports = { buildModel, playerKey, fmtGold };
