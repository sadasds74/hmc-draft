'use strict';
// Rakibe göre öneriler (şampiyon seçiminde, maç başlamadan): koridor rakibine göre rün ince ayarı
// ve rakip takımın dizilimine göre eşya bloğu. Kural tabanlıdır; oyun içinde tepki veren bir şey yoktur.

const HEAL = new Set(['Soraka', 'Yuumi', 'Sona', 'Nami', 'Aatrox', 'Vladimir', 'DrMundo', 'Swain', 'Sylas', 'Warwick', 'Fiddlesticks', 'Briar', 'Olaf', 'Illaoi', 'Zac', 'Senna', 'Seraphine', 'Milio', 'Fiora', 'Trundle', 'Nasus', 'Volibear', 'Maokai', 'Taric', 'Kayn', 'Renata', 'Samira', 'Irelia', 'Belveth', 'Viego']);
const HARD_CC = new Set(['Leona', 'Nautilus', 'Amumu', 'Sejuani', 'Maokai', 'Lissandra', 'Morgana', 'Ashe', 'Malzahar', 'Skarner', 'Rell', 'Zac', 'Thresh', 'Braum', 'Alistar', 'Ornn', 'Galio', 'Lux', 'Veigar', 'TwistedFate', 'Vi', 'Warwick', 'Rammus', 'Annie', 'Blitzcrank', 'Pyke', 'Rakan', 'Neeko', 'Zyra', 'Sett', 'Malphite', 'Nasus', 'Fiddlesticks', 'Elise', 'Jax', 'Pantheon', 'Renekton', 'Riven', 'Syndra', 'Taric', 'Varus', 'Xerath', 'Zoe', 'Cassiopeia', 'Poppy', 'Gragas', 'Volibear']);
const SUPPRESS = new Set(['Malzahar', 'Skarner', 'Warwick', 'Urgot']);
const POKE = new Set(['Xerath', 'Ziggs', 'Lux', 'Velkoz', 'Zoe', 'Jayce', 'Caitlyn', 'Varus', 'Ezreal', 'Karma', 'Teemo', 'Kennen', 'Gnar', 'Quinn', 'Vayne', 'Akshan', 'Hwei', 'Syndra', 'Orianna', 'Viktor', 'Anivia', 'Azir', 'Cassiopeia', 'Heimerdinger', 'Zyra', 'Brand', 'Lulu', 'Nami', 'Soraka', 'Seraphine', 'Senna', 'Smolder', 'Aurora', 'Rumble', 'Vladimir', 'Malzahar', 'Lissandra', 'Ryze', 'Taliyah', 'Neeko', 'Ahri', 'TwistedFate', 'Kayle', 'Aurelion Sol', 'AurelionSol', 'Ashe', 'Jhin', 'MissFortune', 'Draven', 'Kalista', 'Lucian', 'Tristana', 'Corki']);

const cls = (c) => (c && c.tags && c.tags[0]) || '';
const isAp = (c) => !!c && (Number(c.mag) || 0) > (Number(c.atk) || 0);

// Rakip takıma göre eşyalar. my: benim şampiyonum; enemies: rakip şampiyonlar (ddragon kayıtları)
function counterItems(my, enemies, hasItem) {
  const en = (enemies || []).filter(Boolean);
  if (!my || en.length < 2) return [];
  const myCls = cls(my); const ap = isAp(my) && myCls !== 'Marksman';
  const role = myCls === 'Marksman' ? 'adc' : myCls === 'Tank' || (myCls === 'Support' && (my.tags || []).includes('Tank')) ? 'tank' : myCls === 'Support' ? 'supp' : ap ? 'mage' : myCls === 'Assassin' ? 'assassin' : 'fighter';
  let w = 0; let apW = 0;
  for (const c of en) { const k = cls(c) === 'Support' ? 0.5 : cls(c) === 'Tank' ? 0.6 : 1; w += k; if (isAp(c)) apW += k; }
  const apShare = w ? apW / w : 0.5;
  const heal = en.filter((c) => HEAL.has(c.id));
  const cc = en.filter((c) => HARD_CC.has(c.id));
  const tanks = en.filter((c) => (c.tags || []).includes('Tank'));
  const sins = en.filter((c) => cls(c) === 'Assassin');
  const crit = en.filter((c) => cls(c) === 'Marksman');
  const names = (l) => l.slice(0, 3).map((c) => c.name).join(', ');
  const out = [];
  const add = (ids, why) => { for (const id of ids) { if (hasItem(id) && !out.some((x) => x.id === id)) { out.push({ id, why }); return; } } };
  if (heal.length) add({ adc: [3033, 3123], fighter: [6609, 3123], assassin: [6609, 3123], mage: [3165, 3916], supp: [3165, 3916], tank: [3075, 3076] }[role], `İyileşmeyi keser (${names(heal)})`);
  if (tanks.length >= 2) add({ adc: [3036, 3153], fighter: [3071, 3153], assassin: [6694, 3071], mage: [3135, 6653], supp: [3135], tank: [3068] }[role], `Tanklara karşı (${names(tanks)})`);
  if (apShare >= 0.6) {
    add([3111], `Rakip hasarı ağırlıklı büyü (%${Math.round(apShare * 100)} AP)`);
    add({ adc: [3156, 3091], fighter: [3156, 4401], assassin: [3156, 3155], mage: [3102], supp: [3190, 4401], tank: [4401, 3065] }[role], 'Büyü direnci');
  } else if (apShare <= 0.35) {
    add([3047], `Rakip hasarı ağırlıklı fiziksel (%${Math.round((1 - apShare) * 100)} AD)`);
    add({ adc: [3026], fighter: [6333, 3742], assassin: [6333, 3026], mage: [3157], supp: [3190, 3110], tank: crit.length ? [3143, 3110] : [3110, 3143] }[role], 'Zırh');
  }
  if (cc.length >= 3 && !out.some((x) => x.id === 3111)) add([3111], `Çok fazla kitle kontrolü (${names(cc)})`);
  const sup = en.filter((c) => SUPPRESS.has(c.id));
  if ((role === 'adc' || role === 'mage') && (sup.length || cc.length >= 3)) add(role === 'adc' ? [3139, 3140] : [3140], sup.length ? `Bastırmayı kırar (${names(sup)})` : 'Kitle kontrolünden kurtulmak için');
  if (sins.length && (role === 'mage' || role === 'adc')) add(role === 'mage' ? [3157, 3102] : [6673, 3026], `Suikastçılara karşı (${names(sins)})`);
  return out.slice(0, 6);
}

// Koridor rakibine göre rün ince ayarı: sayfadaki aynı satırdaki rünü değiştirir (sayfa geçerli kalır)
const SWAPS = [
  // Azim 2. satır
  { row: [8429, 8444, 8473], to: 8444, when: (o) => o.ranged && POKE.has(o.id), why: (o) => `${o.name} menzilli ve dürtüyor: Güç Tazeleme koridorda can kazandırır` },
  { row: [8429, 8444, 8473], to: 8473, when: (o) => !o.ranged && ['Assassin', 'Fighter'].includes(o.cls), why: (o) => `${o.name} yakın dövüşte patlama hasarı vuruyor: Kemik Zırh ilk kombosunu yumuşatır` },
  // İsabet 4. satır
  { row: [8014, 8017, 8299], to: 8017, from: [8014], when: (o) => o.tank, why: (o) => `${o.name} çok canlı: Biçme tanklara daha çok hasar verir` },
  // Azim 3. satır
  { row: [8451, 8453, 8242], to: 8242, from: [8451], when: (o) => o.cc && !o.ranged, why: (o) => `${o.name} seni yerinde tutuyor: Yılmaz, kitle kontrolünü kısaltır` }
];
function matchupPage(page, opp) {
  if (!page || !opp || !opp.c) return null;
  const c = opp.c;
  const o = { id: c.id, name: c.name, cls: cls(c), ranged: (Number(c.rng) || 0) >= 350, tank: (c.tags || []).includes('Tank'), cc: HARD_CC.has(c.id) };
  const perks = page.perks.slice();
  const why = [];
  for (const sw of SWAPS) {
    const i = perks.findIndex((id, idx) => idx < 6 && sw.row.includes(id));
    if (i < 0 || perks[i] === sw.to || (sw.from && !sw.from.includes(perks[i])) || !sw.when(o)) continue;
    perks[i] = sw.to; why.push(sw.why(o));
  }
  if (!why.length) return null;
  return { ...page, perks, src: 'vs', title: `${c.name} karşısı`, sub2: why[0], why };
}
module.exports = { counterItems, matchupPage };
