'use strict';
// Uygulama penceresi: Şampiyon seçimi + Profil (renderer.js'teki kart çizimlerini kullanır)

const view = document.getElementById('view');
document.getElementById('brand').innerHTML = brandHtml();
document.title = APP_NAME;
let tab = new URLSearchParams(location.search).get('tab') || 'secim';
const openSetAtStart = tab === 'ayarlar';
if (openSetAtStart) tab = 'profil';
let cs = null;
let prof = null;
let profLoading = false;
let profQuery = '';

let RUNE_META = null;
let rnSel = 0;
let rnChamp = '';
let rnStatus = null; // {ok|error|needOverwrite, msg}
let rnBusy = false;
let rnView = 'runes'; // runes | items
let itStatus = null;
let itBusy = false;
const fmtN = (n) => Number(n || 0).toLocaleString('tr-TR');
const fmtP = (w) => String(w).replace('.', ',');
const POS_TR = { TOP: 'Üst', JUNGLE: 'Orman', MIDDLE: 'Orta', BOTTOM: 'Nişancı', UTILITY: 'Destek' };

const PHASE_TR = { PLANNING: 'Planlama', BAN_PICK: 'Yasaklama ve seçim', FINALIZATION: 'Son hazırlık', GAME_STARTING: 'Oyun başlıyor' };

view.addEventListener('change', (e) => {
  if (e.target.matches('[data-auto]') && window.hud.setConfig) window.hud.setConfig('otomatikAktar', e.target.checked);
});
// kısa efekt sınıfı: yalnızca o an çizilen öğeler canlanır, sonraki yeniden çizimlerde tekrar oynamaz
const fxTimers = {};
function fx(cls, ms) {
  if (document.body.classList.contains('no-fx')) return;
  view.classList.remove(cls); void view.offsetWidth; view.classList.add(cls);
  clearTimeout(fxTimers[cls]); fxTimers[cls] = setTimeout(() => view.classList.remove(cls), ms);
}
// Sayarak artan yüzde: araya başka bir çizim girerse sayım hemen biter ve doğru değer yazılır
// (yoksa eski profilin yüzdesi yeni profilin üstüne yazılabiliyordu)
let activeCount = null;
function cancelCount() { if (activeCount) { const a = activeCount; activeCount = null; if (a.el.isConnected) a.el.textContent = a.final; } }
function countUp(el, to, ms = 700, prefix = '') {
  cancelCount();
  if (!el || document.body.classList.contains('no-fx')) return;
  const me = { el, final: prefix + to };
  activeCount = me;
  const t0 = performance.now();
  const step = (t) => {
    if (activeCount !== me) return;
    const k = Math.min(1, (t - t0) / ms); const e = 1 - Math.pow(1 - k, 3);
    el.textContent = prefix + Math.round(to * e);
    if (k < 1 && el.isConnected) requestAnimationFrame(step); else { el.textContent = me.final; activeCount = null; }
  };
  requestAnimationFrame(step);
}
function setTab(t) {
  if (tab !== t) setTimeout(() => fx('fx-tab', 320), 0);
  tab = t;
  try { window.hud.tabNow(t); } catch (_) {}
for (const b of document.querySelectorAll('.a-tab')) b.classList.toggle('on', b.dataset.tab === t);
  // Canlı maç: oyun içi panelin aynısı, uygulama penceresine gömülü
  const lf = document.getElementById('live');
  if (t === 'canli') { if (!lf.getAttribute('src')) lf.setAttribute('src', 'index.html?embed=1'); lf.hidden = false; view.hidden = true; }
  else { if (lf.getAttribute('src')) lf.removeAttribute('src'); lf.hidden = true; view.hidden = false; }
  renderApp();
}

// ---------------- Şampiyon seçimi ----------------
// Takım dizilimi: sınıflar, ön saf, hasar türü ve uyarılar (senin takımın ve görünen rakipler)
function compBox(comp) {
  if (!comp || (!comp.ally && !comp.enemy)) return '';
  const side = (c, label, mine) => {
    if (!c) return `<div class="cp-side"><div class="cp-h">${label}</div><div class="muted">Henüz seçim yok.</div></div>`;
    return `<div class="cp-side ${mine ? 'mine' : ''}"><div class="cp-h">${label} <span class="muted">(${c.n}/5)</span></div>
      <div class="cp-cls">${c.classes.map((x) => `<span>${esc(x.t)}${x.n > 1 ? ` <b>×${x.n}</b>` : ''}</span>`).join('')}<span class="cp-fr">Ön saf <b>${c.front}</b></span></div>
      <div class="cp-dmg"><div class="cp-bar"><i style="width:${c.ad}%"></i></div><div class="cp-bl"><span>AD %${c.ad}</span><span>AP %${c.ap}</span></div></div>
      ${c.notes.length ? `<div class="cp-notes">${c.notes.map((n) => `<div class="cp-n ${n.c}">${esc(n.t)}</div>`).join('')}</div>` : ''}</div>`;
  };
  return `<div class="cp"><h4>Takım dizilimi</h4><div class="cp-grid">${side(comp.ally, 'Senin takımın', true)}${side(comp.enemy, 'Rakip takım', false)}</div></div>`;
}
function renderCS() {
  if (!cs || !cs.active) {
    return `<div class="a-empty"><h2>Şampiyon seçimi bekleniyor</h2>
      <p>Şampiyon seçimi başlayınca takım arkadaşlarının rankı, son maçları ve şampiyon istatistikleri burada görünür.</p>
      <p class="muted">${cs && cs.reason ? esc(cs.reason) : 'LoL istemcisi açık olmalı.'}</p></div>`;
  }
  const pl = cs.players;
  const my = pl ? pl.teams.find((t) => t.mine) || pl.teams[0] : null;
  const cards = my ? my.players.map((p) => pcard(p)).join('') : '';
  const bans = (list) => list.map((b) => `<span class="ban">${img(b.icon, b.champ)}</span>`).join('') || '<span class="muted">–</span>';
  const ctr = cs.counters || [];
  let laneIdx = -1;
  let laneMax = 0;
  ctr.forEach((c, i) => { if (c && c.total > laneMax) { laneMax = c.total; laneIdx = i; } });
  const fmtWr = (w) => String(w).replace('.', ',');
  const counterBox = (e, c, i) => {
    if (!e.champKey || !c) return '';
    if (c.loading) return '<div class="ctr muted"><span class="dot"></span>Counter\'lar yükleniyor…</div>';
    if (c.error) return '<div class="ctr muted">U.GG verisine ulaşılamadı.</div>';
    if (!c.list.length) return `<div class="ctr muted">${esc(POS_TR[cs.myPos] || 'Bu rol')} rolünde az oynanıyor; koridor rakibin olması zor.</div>`;
    return `<div class="ctr ${i === laneIdx ? 'lane' : ''}"><div class="ctr-h">${i === laneIdx ? 'Muhtemel koridor rakibin · ' : ''}Karşı seçimler</div>
      ${c.list.map((x) => `<div class="ct ${x.pool ? 'pool' : ''}" title="${esc(x.champ)}: ${esc(e.champ)} karşısında %${fmtWr(x.wr)} kazanma (${x.n.toLocaleString('tr-TR')} maç)${x.pool ? ' · son maçlarında oynadın' : ''}">${img(x.icon, x.champ)}<span>${esc(x.champ)}</span><b class="${x.wr >= 53 ? 'hi' : ''}">%${fmtWr(x.wr)}</b></div>`).join('')}</div>`;
  };
  const enemy = (cs.enemy || []).map((e, i) => `<div class="en-col"><div class="en ${e.picking ? 'picking' : ''}">${e.champIcon ? img(e.champIcon, e.champ) : '<div class="ph">?</div>'}
      <span>${esc(e.champ || (e.picking ? 'Seçiyor…' : 'Bekleniyor'))}</span></div>${counterBox(e, ctr[i], i)}</div>`).join('');
  const hidden = my ? my.players.filter((p) => p.hidden).length : 0;
  return `<div class="csel">
    <div class="cs-top">
      <div><b>${esc(PHASE_TR[cs.phase] || 'Şampiyon seçimi')}</b>${cs.queue ? ` <span class="muted">${esc(cs.queue)}</span>` : ''}</div>
      <div class="cs-timer">${cs.left != null ? cs.left : ''}</div>
      <div class="cs-bans"><span class="muted">Yasaklar</span> ${bans(cs.bans.filter((b) => b.mine))} <span class="vsep"></span> ${bans(cs.bans.filter((b) => !b.mine))}</div>
    </div>
    <div class="cs-grid ${cs.runes ? 'with-rn' : ''}"><div class="cs-left">
      <div class="cs-team ally"><div class="pc-row">${cards}</div></div>
      ${my ? teamCard({ ...my, label: 'Takım analizi' }) : ''}
      ${compBox(cs.comp)}
      ${hidden ? `<div class="note">${hidden} takım arkadaşının ismi gizli: Riot dereceli seçimde isimleri oyun başlayana kadar gizliyor. Oyun başlayınca Canlı maç sekmesinde herkes görünür.</div>` : ''}
      <div class="cs-enemy"><h4>Rakip seçimleri${ctr.length ? ` <span class="muted">· kilitlenen şampiyona karşı ${esc(POS_TR[cs.myPos] || '')} rolünde en iyi seçimler (U.GG, Zümrüt+)</span>` : ''}</h4><div class="en-row">${enemy}</div></div>
    </div>${renderRunes(cs.runes)}</div>
  </div>`;
}

// ---------------- Rünler (sağ panel) ----------------
function rIcon(id, on, cls) {
  const m = RUNE_META && RUNE_META.perks[id];
  if (!m) return `<span class="ri ${cls || ''} ${on ? 'on' : 'off'}"></span>`;
  return `<span class="ri ${cls || ''} ${on ? 'on' : 'off'}" title="${esc(m.name + (m.d ? ' — ' + m.d : ''))}"><img src="${esc(m.icon)}" alt=""></span>`;
}
function rTree(styleId, rows, chosen, minor) {
  const st = RUNE_META.styles[styleId];
  if (!st) return '';
  const sel = new Set(chosen);
  const body = rows.map((i) => `<div class="rrow ${i === 0 && !minor ? 'ks' : ''}">${st.slots[i].map((id) => rIcon(id, sel.has(id), i === 0 && !minor ? 'big' : '')).join('')}</div>`).join('');
  const name = i => (RUNE_META.perks[i] || {}).name || '';
  const picked = chosen.map(name).filter(Boolean).join(' · ');
  return `<div class="rtree"><div class="rt-h"><img src="${esc(st.icon)}" alt=""><b>${esc(st.name)}</b></div>${body}${minor ? `<div class="rt-pick">${esc(picked)}</div>` : ''}</div>`;
}
function banBlock(b, pos) {
  if (!b) return '';
  if (b.loading) return '<div class="bn-box"><div class="bn-h">Yasak önerisi</div><div class="muted"><span class="dot"></span>Hesaplanıyor…</div></div>';
  if (!b.list || !b.list.length) return '';
  const pool = (b.pool || []).map((p) => p.champ).join(', ');
  return `<div class="bn-box"><div class="bn-h">Yasak önerisi <span class="muted">· ${esc(POS_TR[pos] || '')} · havuzun: ${esc(pool)}</span></div>
    ${b.list.map((x) => `<div class="bn-it" title="${x.vs ? esc(`${x.champ}, ${x.vs.champ} karşısında %${fmtP(x.vs.wr)} kazanıyor`) : ''}">${img(x.icon, x.champ)}<span>${esc(x.champ)}</span>${x.vs ? `<small>${img(x.vs.icon, x.vs.champ)}karşı %${fmtP(x.vs.wr)}</small>` : ''}</div>`).join('')}</div>`;
}
function matchupLine(m, champ) {
  if (!m || m.loading || !m.list || !m.list.length) return '';
  const lane = m.list.find((x) => x.lane);
  const cls = (w) => (w >= 51.5 ? 'g' : w <= 48.5 ? 'r' : '');
  const others = m.list.filter((x) => x !== lane).slice(0, 4);
  return `<div class="mu">${lane ? `<div class="mu-lane">${img(lane.icon, lane.champ)}<span>Koridor: <b>${esc(champ)}</b> vs <b>${esc(lane.champ)}</b></span><b class="mu-wr ${cls(lane.wr)}">%${fmtP(lane.wr)}</b><small>${fmtN(lane.n)} maç</small></div>` : ''}
    ${others.length ? `<div class="mu-oth">${others.map((x) => `<span title="${esc(champ)} vs ${esc(x.champ)}: ${fmtN(x.n)} maç">${img(x.icon, x.champ)}<b class="${cls(x.wr)}">%${fmtP(x.wr)}</b></span>`).join('')}</div>` : ''}</div>`;
}
function itemRow(list) {
  return list.map((x, i) => `${i ? '<i class="it-ar">›</i>' : ''}<span class="it" title="${esc(x.name)}">${img(x.icon, x.name)}</span>`).join('');
}
function renderItems(b) {
  if (!b) return '<div class="rn-empty">Eşya dizilimi bulunamadı.</div>';
  const wr = (w) => (w != null ? ` <span class="muted">%${fmtP(w)}</span>` : '');
  const opts = b.opts.map((row, i) => row.length ? `<div class="it-sec"><div class="it-h">${i + 4}. eşya</div><div class="it-opts">${row.map((x) => `<span class="it-o" title="${esc(x.name)} · ${fmtN(x.n)} maç">${img(x.icon, x.name)}<small>%${fmtP(x.wr)}</small></span>`).join('')}</div></div>` : '').join('');
  const keys = ['Q', 'W', 'E', 'R'];
  const grid = b.skills.length ? `<div class="sk">${keys.map((k) => `<div class="sk-r"><b class="sk-k ${k === 'R' ? 'ult' : ''}">${k}</b>${b.skills.slice(0, 18).map((x, i) => `<span class="${x === k ? 'on' : ''}">${x === k ? i + 1 : ''}</span>`).join('')}</div>`).join('')}</div>` : '';
  return `<div class="it-wrap">
    <div class="it-sec"><div class="it-h">Başlangıç${wr(b.startWr)}</div><div class="it-row">${itemRow(b.start)}</div></div>
    <div class="it-sec"><div class="it-h">Ana eşyalar${wr(b.coreWr)} <span class="muted">· ${fmtN(b.coreN)} maç</span></div><div class="it-row">${itemRow(b.core)}</div></div>
    ${b.vs && b.vs.length ? `<div class="it-sec it-vs"><div class="it-h">Rakibe göre <span class="muted">· ${b.vsAuto ? 'sete otomatik eklenir' : 'aşağıdaki tuşla sete eklenir'}</span></div><div class="vs-list">${b.vs.map((x) => `<div class="vs-i">${img(x.icon, x.name)}<div><b>${esc(x.name)}</b><small>${esc(x.why)}</small></div></div>`).join('')}</div></div>` : ''}
    <div class="it-3">${opts}</div>
    ${grid ? `<div class="it-sec"><div class="it-h">Yetenek sırası <b class="sk-p">${esc(b.prio.split('').join(' › '))}</b></div>${grid}</div>` : ''}
  </div>`;
}
function renderRunes(r) {
  const head = (extra) => `<div class="rn-h"><b>Rünler ve dizilim</b>${extra || ''}</div>`;
  if (!r) return '';
  if (!r.champ) return `<aside class="rn">${head()}${banBlock(r.bans, r.pos)}<div class="rn-empty">Şampiyonunu seçince (ya da üzerine gelince) u.gg'nin rün sayfası, eşya dizilimi ve yetenek sırası burada çıkar.</div>${autoToggle(r)}</aside>`;
  if (rnChamp !== r.champ + r.pos) { rnChamp = r.champ + r.pos; rnSel = 0; rnStatus = null; itStatus = null; }
  const champHead = head(`<span class="rn-ch">${img(r.icon, r.champ)}${esc(r.champ)}${r.pos && POS_TR[r.pos] ? ` <span class="muted">· ${POS_TR[r.pos]}</span>` : ''}</span>`);
  const top = `${!r.locked ? banBlock(r.bans, r.pos) : ''}${matchupLine(r.matchup, r.champ)}`;
  if (!r.pages.length) {
    return `<aside class="rn">${champHead}${top}<div class="rn-empty">${r.loading || !RUNE_META ? '<span class="dot"></span>Öneriler yükleniyor…' : 'Bu şampiyon için öneri bulunamadı.'}</div></aside>`;
  }
  if (!RUNE_META) return `<aside class="rn">${champHead}${top}<div class="rn-empty"><span class="dot"></span>Rün bilgisi yükleniyor…</div></aside>`;
  const seg = `<div class="rn-seg"><button class="${rnView === 'runes' ? 'on' : ''}" data-view="runes">Rünler</button><button class="${rnView === 'items' ? 'on' : ''}" data-view="items" ${r.build ? '' : 'disabled'}>Eşyalar ve yetenekler</button></div>`;
  if (rnView === 'items' && r.build) {
    let foot = `<button class="rn-apply" data-items ${itBusy ? 'disabled' : ''}>${itBusy ? 'Ekleniyor…' : 'Eşya setini istemciye ekle'}</button>`;
    if (itStatus) foot += `<div class="rn-st ${itStatus.ok ? 'ok' : 'err'}">${itStatus.ok ? '✓ ' : ''}${esc(itStatus.ok ? itStatus.msg : itStatus.error)}</div>`;
    return `<aside class="rn">${champHead}${top}${seg}${renderItems(r.build)}<div class="rn-foot">${foot}<div class="rn-note">Oyunda mağazanın "Önerilen" kısmında "HMC ${esc(r.champ)}" olarak görünür.</div></div>${autoToggle(r)}</aside>`;
  }
  if (rnSel >= r.pages.length) rnSel = 0;
  const tabs = r.pages.map((p, i) => {
    const ks = RUNE_META.perks[p.perks[0]];
    const sub = RUNE_META.styles[p.sub];
    return `<button class="rn-tab ${i === rnSel ? 'on' : ''} ${p.src}" data-rn="${i}">
      <span class="rn-ks">${ks ? `<img src="${esc(ks.icon)}" alt="">` : ''}${sub ? `<img class="rn-sub" src="${esc(sub.icon)}" alt="">` : ''}</span>
      <span class="rn-tt"><b>${esc(p.title)}</b><small>${esc(p.sub2 || (ks ? ks.name : '') + (sub ? ' + ' + sub.name : ''))}</small></span></button>`;
  }).join('');
  const p = r.pages[rnSel];
  const shards = RUNE_META.shards.map((row, i) => `<div class="rrow sh">${row.map((id) => rIcon(id, p.perks[6 + i] === id, 'sm')).join('')}</div>`).join('');
  const st = rnStatus;
  let foot = `<button class="rn-apply" data-apply ${rnBusy ? 'disabled' : ''}>${rnBusy ? 'Aktarılıyor…' : 'İstemciye aktar'}</button>`;
  if (st && st.needOverwrite) {
    foot = `<div class="rn-ask">Rün sayfaların dolu. Aktif sayfa <b>"${esc(st.currentName)}"</b> bu önerinin üzerine yazılsın mı?</div>
      <div class="rn-btns"><button class="rn-apply" data-apply="ow" ${rnBusy ? 'disabled' : ''}>Üzerine yaz</button><button class="rn-cancel" data-cancel>Vazgeç</button></div>`;
  } else if (st) {
    foot += `<div class="rn-st ${st.ok ? 'ok' : 'err'}">${st.ok ? '✓ ' : ''}${esc(st.ok ? st.msg : st.error)}</div>`;
  }
  return `<aside class="rn">${champHead}${top}${seg}
    <div class="rn-tabs">${tabs}</div>
    <div class="rn-page">
      ${rTree(p.primary, [0, 1, 2, 3], p.perks.slice(0, 4), false)}
      <div class="rn-side">${rTree(p.sub, [1, 2, 3], p.perks.slice(4, 6), true)}
        <div class="rtree"><div class="rt-h"><b>İstatistik parçaları</b></div>${shards}</div></div>
    </div>
    <div class="rn-foot">${foot}</div>${autoToggle(r)}
  </aside>`;
}
function autoToggle(r) {
  const st = r.autoStatus;
  return `<label class="rn-auto"><input type="checkbox" data-auto ${r.auto ? 'checked' : ''}><span>Kilitleyince otomatik aktar <small>(rünler + eşya seti)</small></span></label>
    ${st ? `<div class="rn-st ${st.busy ? '' : 'ok'} rn-autost">${st.busy ? 'Otomatik aktarılıyor…' : '⚡ ' + esc(st.msg)}</div>` : ''}`;
}

async function applyItems() {
  if (itBusy) return;
  itBusy = true; renderApp();
  try { itStatus = await window.hud.applyItems(); } catch (_) { itStatus = { error: 'Eklenemedi.' }; }
  itBusy = false; renderApp();
}

async function applyRunes(overwrite) {
  const r = cs && cs.runes;
  const p = r && r.pages[rnSel];
  if (!p || rnBusy) return;
  rnBusy = true; renderApp();
  try { rnStatus = await window.hud.applyRunes({ sig: p.perks.join(','), overwrite }); } catch (_) { rnStatus = { error: 'Aktarılamadı.' }; }
  rnBusy = false; renderApp();
}

// ---------------- Profil ----------------
function rankBox(r, label, big) {
  if (!r) return `<div class="pr-rank ${big ? 'lg' : ''}">${crest(null)}<div><div class="pr-tier tier-unranked">Derecesiz</div><div class="muted">${label}</div></div></div>`;
  return `<div class="pr-rank ${big ? 'lg' : ''}">${crest(r)}<div>
      <div class="pr-tier tier-${esc(r.tier)}">${esc(r.text)}</div>
      <div class="muted">${label}</div>
      <div>LP: <b>${r.lp}</b></div>
      <div>Zafer: <b class="g">${Math.round((r.wr / 100) * r.games)}</b> &nbsp; Bozgun: <b class="r">${r.games - Math.round((r.wr / 100) * r.games)}</b> &nbsp; <b class="wr ${wrCls(r.wr)}">%${r.wr}</b></div>
    </div></div>`;
}

// En yüksek rank (op.gg: bu sezonun zirvesi ve geçmiş sezonların zirveleri, Tekli/Çiftli)
function peakBox(p) {
  const k = p.peakInfo;
  if (!k) return '';
  const row = (r, label) => `<div class="pk-r" ${TIER_BG[r.tier] ? `style="--tc:${TIER_BG[r.tier]}"` : ''}>${miniEmblem(r.tier)}<div class="pk-t"><span class="pk-l">${label}${r.season && r.season !== 'Bu sezon' ? ` · ${esc(r.season)}` : ''}</span><span class="pk-v"><b class="tier-${esc(r.tier)}">${esc(r.text)}</b><span class="pk-lp">${r.lp} LP</span></span></div></div>`;
  return `<div class="pk ${k.season && k.all ? 'two' : ''}" title="Tekli/Çiftli'de ulaştığı en yüksek rank (op.gg)">${k.season ? row(k.season, 'Bu sezon en yüksek') : ''}${k.all ? row(k.all, 'Tüm zamanlar') : ''}</div>`;
}

// Tahmini MMR kutusu (Dereceli kartında)
function mmrBox(p) {
  const m = p.mmr;
  if (m === undefined) return '';
  if (m === 'yukleniyor') return `<div class="mmr"><div class="mmr-h">Tahmini MMR</div><div class="muted mmr-load"><span class="dot"></span>Hesaplanıyor…</div></div>`;
  if (!m) return `<div class="mmr"><div class="mmr-h">Tahmini MMR</div><div class="muted mmr-load">Yeterli dereceli maç yok.</div></div>`;
  const d = m.diff;
  const dTxt = d == null ? '' : d === 0 ? 'rankıyla aynı' : `rankından ${Math.abs(d)} küme ${d > 0 ? 'yukarıda' : 'aşağıda'}`;
  const bits = [];
  if (m.gain != null && m.loss != null) bits.push(`Ort. <b class="g">+${m.gain}</b> / <b class="r">−${m.loss}</b> LP`);
  if (m.lobby) bits.push(`Lobi ort. <b class="tier-${esc(m.lobby.tier)}">${esc(m.lobby.text)}</b>`);
  return `<div class="mmr" title="Riot gerçek MMR'ı göstermez. Bu değer son dereceli maçlardaki LP kazanç/kayıp farkından ve lobidekilerin rankından tahmin edilir. Güven: ${esc(m.sure)}.">
    <div class="mmr-h">Tahmini MMR <span class="mmr-s s-${m.sure === 'yüksek' ? 'h' : m.sure === 'orta' ? 'm' : 'l'}">${esc(m.sure)} güven</span></div>
    <div class="mmr-v">${miniEmblem(m.tier)}<b class="tier-${esc(m.tier)}">${esc(m.text)}</b>${d != null && d !== 0 ? `<span class="mmr-d ${d > 0 ? 'up' : 'down'}">${d > 0 ? '▲' : '▼'} ${esc(dTxt)}</span>` : d === 0 ? `<span class="mmr-d eq">${esc(dTxt)}</span>` : ''}</div>
    ${bits.length ? `<div class="mmr-i">${bits.join(' · ')}</div>` : ''}
  </div>`;
}
async function loadChampRanks(p) {
  if (!p || !p.name || !window.hud.champRanks || !(p.seasonChamps && p.seasonChamps.length)) return;
  let r = null;
  try { r = await window.hud.champRanks({ name: p.name, tag: p.tag, region: curRegion(p), ids: p.seasonChamps.map((c) => c.id) }); } catch (_) {}
  p.champRanks = r || {};
  if (prof === p) renderApp();
}
// ---- sana özel analiz: oturum, saat, korkulu rüyalar, LP hedefi, havuz tavsiyesi, haftalık kart, arkadaş ligi ----
const ins = { league: null, leagueBusy: false, card: false, cardMsg: '' };
const pct = (w, n) => (n ? Math.round((w / n) * 100) : 0);
const wrSpan = (v) => `<b class="wr ${v >= 60 ? 'hi' : v > 50 ? 'up' : 'down'}">%${v}</b>`;
function insightData(p) {
  const gs = (p.recent || []).filter((g) => !g.remake && (g.qid === 420 || g.qid === 440) && g.end);
  const asc = gs.slice().sort((a, b) => a.end - b.end);
  // oturumlar: iki maç arası 45 dakikadan azsa aynı oturum
  const pos = {}; const after = { w: [0, 0], l: [0, 0] }; let idx = 0; let prev = null;
  for (const g of asc) {
    const start = g.end - (g.durS || 0) * 1000;
    if (prev && start - prev.end < 45 * 60e3) { idx++; const k = prev.win ? 'w' : 'l'; after[k][1]++; if (g.win) after[k][0]++; } else idx = 1;
    const b = Math.min(idx, 4); pos[b] = pos[b] || [0, 0]; pos[b][1]++; if (g.win) pos[b][0]++;
    prev = g;
  }
  const hours = { 'Gece (00–06)': [0, 0], 'Sabah (06–12)': [0, 0], 'Öğleden sonra (12–18)': [0, 0], 'Akşam (18–24)': [0, 0] };
  for (const g of gs) { const h = new Date(g.end - (g.durS || 0) * 1000).getHours(); const k = Object.keys(hours)[Math.floor(h / 6)]; hours[k][1]++; if (g.win) hours[k][0]++; }
  // rakip ve takım arkadaşı şampiyonları
  const lane = {}; const foe = {}; const ally = {};
  const bump = (o, pl, win) => { if (!pl || !pl.champ) return; const e = o[pl.champ] || (o[pl.champ] = { name: pl.champ, icon: pl.icon, w: 0, n: 0 }); e.n++; if (win) e.w++; };
  for (const g of gs) {
    const mine = (g.teams || []).find((t) => t.players.some((x) => x.me)); const opp = (g.teams || []).find((t) => t !== mine);
    if (!mine || !opp) continue;
    const me = mine.players.find((x) => x.me);
    if (me && me.roleCode) bump(lane, opp.players.find((x) => x.roleCode === me.roleCode), g.win);
    for (const x of opp.players) bump(foe, x, g.win);
    for (const x of mine.players) if (!x.me) bump(ally, x, g.win);
  }
  const worst = (o, min) => Object.values(o).filter((e) => e.n >= min && pct(e.w, e.n) <= 40).sort((a, b) => pct(a.w, a.n) - pct(b.w, b.n) || b.n - a.n).slice(0, 3);
  const best = (o, min) => Object.values(o).filter((e) => e.n >= min && pct(e.w, e.n) >= 65).sort((a, b) => pct(b.w, b.n) - pct(a.w, a.n) || b.n - a.n).slice(0, 3);
  // LP
  const solo = gs.filter((g) => g.qid === 420 && g.lp != null);
  const gain = solo.filter((g) => g.lp > 0).map((g) => g.lp); const loss = solo.filter((g) => g.lp < 0).map((g) => -g.lp);
  const avg = (l) => (l.length ? l.reduce((a, b) => a + b, 0) / l.length : null);
  const sg = gs.filter((g) => g.qid === 420);
  return { n: gs.length, pos, after, hours, lane: worst(lane, 2), foe: worst(foe, 3), ally: best(ally, 3), avgGain: avg(gain), avgLoss: avg(loss), soloWr: sg.length ? sg.filter((g) => g.win).length / sg.length : null, soloN: sg.length };
}
function lpGoal(p, d) {
  if (!p.solo || d.avgGain == null || d.avgLoss == null || d.soloWr == null || d.soloN < 8) return '';
  const T = ['iron', 'bronze', 'silver', 'gold', 'platinum', 'emerald', 'diamond', 'master', 'grandmaster', 'challenger']; const TR = ['Demir', 'Bronz', 'Gümüş', 'Altın', 'Platin', 'Zümrüt', 'Elmas', 'Ustalık'];
  const ti = T.indexOf(p.solo.tier); if (ti < 0 || ti >= 7) return '';
  const DV = ['IV', 'III', 'II', 'I']; const dv = DV.indexOf((/\b(IV|III|II|I)\s*$/.exec(p.solo.text || '') || [])[1]); if (dv < 0) return '';
  const per = d.soloWr * d.avgGain - (1 - d.soloWr) * d.avgLoss;
  const toDiv = 100 - (p.solo.lp || 0); const toTier = toDiv + (3 - dv) * 100;
  const nextDiv = dv < 3 ? `${TR[ti]} ${DV[dv + 1]}` : TR[ti + 1] + (ti + 1 < 7 ? ' IV' : ''); const nextTier = TR[ti + 1] + (ti + 1 < 7 ? ' IV' : '');
  const base = `Galibiyette ortalama <b>+${Math.round(d.avgGain)}</b>, mağlubiyette <b>−${Math.round(d.avgLoss)}</b> LP; son ${d.soloN} maçta ${wrSpan(Math.round(d.soloWr * 100))}.`;
  if (per <= 0.5) { const need = Math.ceil((d.avgLoss / (d.avgGain + d.avgLoss)) * 100); return `<div class="in-b"><h4>LP hedefi</h4><p>${base} Bu gidişle maç başına <b class="wr down">${per.toFixed(1).replace('.', ',')} LP</b>: tırmanmak için kazanma oranının en az <b>%${need}</b> olması gerekiyor.</p></div>`; }
  const g1 = Math.ceil(toDiv / per); const g2 = Math.ceil(toTier / per);
  return `<div class="in-b"><h4>LP hedefi</h4><p>${base} Maç başına ortalama <b class="wr up">+${per.toFixed(1).replace('.', ',')} LP</b>.</p><p><b>${esc(nextDiv)}</b> için yaklaşık <b>${g1} maç</b>${dv < 3 ? `, <b>${esc(nextTier)}</b> için yaklaşık <b>${g2} maç</b>` : ''}.</p></div>`;
}
function weekOf(p) {
  const since = Date.now() - 7 * 86400e3;
  const gs = (p.recent || []).filter((g) => !g.remake && g.end >= since);
  if (!gs.length) return null;
  const by = {}; for (const g of gs) { const e = by[g.champ] || (by[g.champ] = { name: g.champ, icon: g.icon, w: 0, n: 0 }); e.n++; if (g.win) e.w++; }
  const bestC = Object.values(by).sort((a, b) => b.w - a.w || pct(b.w, b.n) - pct(a.w, a.n))[0];
  const num = (v) => Number(String(v).replace(',', '.')) || 0;
  const bestG = gs.filter((g) => g.win).sort((a, b) => num(b.ratio) - num(a.ratio))[0] || null;
  const lpG = gs.filter((g) => g.lp != null);
  return { n: gs.length, w: gs.filter((g) => g.win).length, lp: lpG.length ? lpG.reduce((t, g) => t + g.lp, 0) : null, bestC, bestG, secs: gs.reduce((t, g) => t + (g.durS || 0), 0) };
}
function weekCard(p) {
  const w = weekOf(p);
  if (!w) return '<div class="muted">Son 7 günde maç yok.</div>';
  const d = new Date(); const d0 = new Date(Date.now() - 6 * 86400e3); const fd = (x) => `${x.getDate()}.${String(x.getMonth() + 1).padStart(2, '0')}`;
  return `<div class="wk" id="wkcard" style="--pc:${TIER_BG[(p.solo && p.solo.tier) || ''] || '200, 170, 110'}">
    <div class="wk-h"><span class="wk-b"><b>HMC</b> Draft</span><span>Haftalık rapor · ${fd(d0)} – ${fd(d)}</span></div>
    <div class="wk-p">${img(p.icon, p.name, 'o-av')}<div><b>${esc(p.name)}<small>#${esc(p.tag)}</small></b>${p.solo ? `<span class="tier-${esc(p.solo.tier)}">${esc(p.solo.text)} · ${p.solo.lp} LP</span>` : '<span class="muted">Derecesiz</span>'}</div>
      ${w.lp != null ? `<em class="${w.lp >= 0 ? 'up' : 'down'}">${w.lp >= 0 ? '+' : '−'}${Math.abs(w.lp)} LP</em>` : ''}</div>
    <div class="wk-g"><div><b>${w.w}G ${w.n - w.w}M</b><small>${w.n} maç · %${pct(w.w, w.n)}</small></div><div><b>${Math.round(w.secs / 360) / 10} saat</b><small>oyunda</small></div>
      ${w.bestC ? `<div class="wk-c">${img(w.bestC.icon, w.bestC.name, 'tic')}<span><b>${esc(w.bestC.name)}</b><small>haftanın şampiyonu · ${w.bestC.w}G ${w.bestC.n - w.bestC.w}M</small></span></div>` : ''}
      ${w.bestG ? `<div class="wk-c">${img(w.bestG.icon, w.bestG.champ, 'tic')}<span><b>${w.bestG.k}/${w.bestG.d}/${w.bestG.a}</b><small>en iyi maç · ${esc(String(w.bestG.ratio))} KDA</small></span></div>` : ''}</div>
  </div>`;
}
async function leagueLoad(p) {
  if (ins.leagueBusy) return;
  const list = [...accounts.list, ...favs].filter((x, i, l) => x && x.name && x.tag && l.findIndex((y) => accK(y) === accK(x)) === i).slice(0, 10);
  if (list.length < 2) { ins.league = []; renderApp(); return; }
  ins.leagueBusy = true; renderApp();
  let r = [];
  try { r = await window.hud.leagueWeek({ players: list.map((x) => ({ name: x.name, tag: x.tag, region: x.region || curRegion(p) })) }); } catch (_) {}
  ins.leagueBusy = false; ins.league = (r || []).filter((x) => !x.error).sort((a, b) => b.lp - a.lp || b.w - a.w);
  renderApp();
}
function leagueBox() {
  if (ins.leagueBusy) return '<div class="muted"><span class="dot"></span>Arkadaş ligi yükleniyor…</div>';
  if (!ins.league) return '';
  if (ins.league.length < 2) return '<div class="muted">Arkadaş ligi için en az iki oyuncu gerekli: profillerini yıldızlayarak favorilere ekle.</div>';
  const medal = (i) => (i < 3 ? `<i class="lg-m m${i + 1}">${i + 1}</i>` : `${i + 1}`);
  return `<table class="lg-t"><tr><th>#</th><th>Oyuncu</th><th>Rank</th><th>Bu hafta</th><th>LP</th><th>Seri</th></tr>${ins.league.map((x, i) => `<tr class="${i === 0 ? 'lg-top' : ''}"><td class="m-i">${medal(i)}</td>
    <td><b data-rid="${esc(x.name)}#${esc(x.tag)}" class="lg-n">${esc(x.name)}<small class="tg">#${esc(x.tag)}</small></b></td>
    <td>${x.rank ? `<b class="tier-${esc(x.rank.tier)}">${esc(x.rank.text)}</b> <span class="muted">${x.rank.lp} LP</span>` : '<span class="muted">Derecesiz</span>'}</td>
    <td>${x.n ? `${x.w}G ${x.n - x.w}M <span class="muted">%${pct(x.w, x.n)}</span>` : '<span class="muted">oynamadı</span>'}</td>
    <td>${x.n && x.lpKnown ? `<b class="wr ${x.lp >= 0 ? 'up' : 'down'}">${x.lp >= 0 ? '+' : '−'}${Math.abs(x.lp)}</b>` : '<span class="muted">–</span>'}</td>
    <td>${Math.abs(x.streak) >= 2 ? `<span class="wr ${x.streak > 0 ? 'up' : 'down'}">${Math.abs(x.streak)} ${x.streak > 0 ? 'galibiyet' : 'mağlubiyet'}</span>` : '<span class="muted">–</span>'}</td></tr>`).join('')}</table>
    <div class="muted in-n">Hesapların ve favorilerin sıralanır; her oyuncunun son 20 maçına bakılır.</div>`;
}
function insightBox(p) {
  if (!p || !p.recent || !p.recent.length) return '';
  const d = insightData(p);
  const own = accounts.list.some((a) => accK(a) === accK(p));
  const blocks = [];
  // oturum ve yorgunluk
  const ps = [1, 2, 3, 4].filter((k) => d.pos[k] && d.pos[k][1] >= 3);
  if (ps.length >= 2) {
    const rows = ps.map((k) => `<div class="in-r"><span>${k === 4 ? '4. ve sonrası' : `${k}. maç`}</span><i><em style="width:${pct(d.pos[k][0], d.pos[k][1])}%"></em></i>${wrSpan(pct(d.pos[k][0], d.pos[k][1]))}<small>${d.pos[k][1]} maç</small></div>`).join('');
    const first = pct(d.pos[ps[0]][0], d.pos[ps[0]][1]); const last = pct(d.pos[ps[ps.length - 1]][0], d.pos[ps[ps.length - 1]][1]);
    const msg = first - last >= 12 ? `Oturum uzadıkça düşüyorsun: ${ps[ps.length - 1] === 4 ? '4. maçtan sonra' : `${ps[ps.length - 1]}. maçta`} ${wrSpan(last)}. Erken bırakmak sana yarıyor.` : last - first >= 12 ? `Isındıkça açılıyorsun: ilk maçta ${wrSpan(first)}, sonrakilerde ${wrSpan(last)}.` : 'Oturumun uzunluğu sonuçlarını belirgin etkilemiyor.';
    const tl = d.after.l[1] >= 4 && d.after.w[1] >= 4 ? `<p>Kayıptan hemen sonraki maçta ${wrSpan(pct(d.after.l[0], d.after.l[1]))}, galibiyetten sonra ${wrSpan(pct(d.after.w[0], d.after.w[1]))}.</p>` : '';
    blocks.push(`<div class="in-b"><h4>Oturum ve yorgunluk <span>aynı oturumda art arda oynanan maçlar</span></h4>${rows}<p>${msg}</p>${tl}</div>`);
  }
  const hs = Object.entries(d.hours).filter(([, v]) => v[1] >= 3);
  if (hs.length >= 2) {
    const srt = hs.slice().sort((a, b) => pct(b[1][0], b[1][1]) - pct(a[1][0], a[1][1]));
    blocks.push(`<div class="in-b"><h4>Günün saati</h4>${hs.map(([k, v]) => `<div class="in-r"><span>${k}</span><i><em style="width:${pct(v[0], v[1])}%"></em></i>${wrSpan(pct(v[0], v[1]))}<small>${v[1]} maç</small></div>`).join('')}<p>En iyi zamanın <b>${esc(srt[0][0].split(' (')[0].toLowerCase())}</b>, en zayıfı <b>${esc(srt[srt.length - 1][0].split(' (')[0].toLowerCase())}</b>.</p></div>`);
  }
  // korkulu rüyalar
  const chip = (e, note) => `<span class="in-c" data-tip="${esc(e.name)} · ${e.w} galibiyet, ${e.n - e.w} mağlubiyet">${img(e.icon, e.name, 'tic')}<span><b>${esc(e.name)}</b><small>${wrSpan(pct(e.w, e.n))} ${e.n} maç${note ? ` · ${note}` : ''}</small></span></span>`;
  if (d.lane.length || d.foe.length || d.ally.length) {
    const ban = d.lane[0] || d.foe[0];
    blocks.push(`<div class="in-b wide"><h4>Korkulu rüyalar ve iyi anlaştıkların <span>genel değil, senin maçların</span></h4>
      ${d.lane.length ? `<div class="in-l"><small>Koridorda zorlandıkların</small>${d.lane.map((e) => chip(e)).join('')}</div>` : ''}
      ${d.foe.length ? `<div class="in-l"><small>Rakipte olunca kaybettiklerin</small>${d.foe.map((e) => chip(e)).join('')}</div>` : ''}
      ${d.ally.length ? `<div class="in-l"><small>Takımında olunca kazandıkların</small>${d.ally.map((e) => chip(e)).join('')}</div>` : ''}
      ${ban ? `<p>Kişisel yasak önerin: <b>${esc(ban.name)}</b> (ona karşı ${wrSpan(pct(ban.w, ban.n))}).</p>` : ''}</div>`);
  }
  const lg = lpGoal(p, d); if (lg) blocks.push(lg);
  // havuz tavsiyesi
  const pool = (p.seasonChamps && p.seasonChamps.length ? p.seasonChamps : p.champs || []).filter((c) => c.n >= 5);
  const keep = pool.filter((c) => c.wr >= 57).sort((a, b) => b.wr - a.wr).slice(0, 2); const drop = pool.filter((c) => c.wr <= 43).sort((a, b) => a.wr - b.wr).slice(0, 2);
  if (keep.length || drop.length) {
    const nm = (c) => esc(c.champ || c.name || '');
    blocks.push(`<div class="in-b"><h4>Şampiyon havuzu tavsiyesi</h4>${keep.length ? `<p><b class="wr up">Devam:</b> ${keep.map((c) => `<b>${nm(c)}</b> ${wrSpan(c.wr)} <span class="muted">(${c.n} maç)</span>`).join(', ')}.</p>` : ''}${drop.length ? `<p><b class="wr down">Bırak ya da ara ver:</b> ${drop.map((c) => `<b>${nm(c)}</b> ${wrSpan(c.wr)} <span class="muted">(${c.n} maç)</span>`).join(', ')}.</p>` : ''}</div>`);
  }
  const tools = own ? `<div class="in-tools"><button data-wk="1" class="${ins.card ? 'on' : ''}">Haftalık rapor kartı</button><button data-lg="1" class="${ins.league || ins.leagueBusy ? 'on' : ''}">Arkadaş ligi</button></div>` : '';
  const more = p.more ? `<button class="in-more" data-insmore="1" ${moreLoading ? 'disabled' : ''}>${moreLoading ? 'Yükleniyor…' : 'Daha fazla maç yükle (daha isabetli)'}</button>` : '';
  const cardHtml = ins.card && own ? `<div class="in-x1"><h4>Haftalık rapor kartı</h4>${weekCard(p)}<div class="in-ca"><button data-wksave="1">Resim olarak kaydet ve kopyala</button>${ins.cardMsg ? `<span class="muted">${esc(ins.cardMsg)}</span>` : ''}</div></div>` : '';
  const lgHtml = own && (ins.league || ins.leagueBusy) ? `<div class="in-x2"><h4>Arkadaş ligi <span>son 7 gün · Tekli/Çiftli</span></h4>${leagueBox()}</div>` : '';
  const extra = cardHtml || lgHtml ? `<div class="in-x ${cardHtml && lgHtml ? 'two' : ''}">${cardHtml}${lgHtml}</div>` : '';
  if (!blocks.length && !tools) return '';
  return `<section class="pr-box ins"><h3>Sana özel analiz <span>son ${d.n} dereceli maça göre</span>${more}${tools}</h3>${blocks.length ? `<div class="in-g">${blocks.join('')}</div>` : '<div class="muted">Analiz için yeterli dereceli maç yok; daha fazla maç yükle.</div>'}${extra}</section>`;
}
// ---- maç sonu özeti: kendi profilinde, son maç yarım saatten yeniyse ----
function lastMatchBar(p, tagsOf) {
  if (!p || !p.recent || !p.recent.length || !accounts.list.some((a) => accK(a) === accK(p))) return '';
  const g = p.recent[0];
  if (!g || g.remake || !g.end || Date.now() - g.end > 30 * 60e3) return '';
  const mine = (g.teams || []).find((t) => t.players.some((x) => x.me));
  let dmg = '';
  if (mine) { const srt = mine.players.slice().sort((x, y) => (y.dm || 0) - (x.dm || 0)); const i = srt.findIndex((x) => x.me); if (i >= 0 && srt[0].dm) dmg = `Takımda hasar sırası <b>${i + 1}/5</b>`; }
  const pf0 = p.lobby && p.lobby[g.id] ? p.lobby[g.id].perf : null;
  if (!dmg && pf0 && pf0.dm) dmg = `Takımda hasar sırası <b>${pf0.rank}/5</b> <span class="muted">(%${pf0.share})</span>`;
  const tags = (tagsOf ? tagsOf(g) : []).slice(0, 4).map((t) => `<span class="ptag2 ${t.c === 'bad' ? 'bad' : 'good'}" ${t.why ? `data-tip="${esc(t.why)}"` : ''}>${esc(t.t)}</span>`).join('');
  const mins = Math.max(1, Math.round((Date.now() - g.end) / 60000));
  return `<div class="lastm ${g.win ? 'w' : 'l'}">${img(g.icon, g.champ, 'tic')}
    <div class="lm-a"><small>Maç özeti · ${mins} dk önce bitti</small><b>${g.win ? 'Zafer' : 'Bozgun'} · ${esc(g.champ)}</b></div>
    <div class="lm-b"><b><span class="kk">${g.k}</span> / <span class="dd">${g.d}</span> / <span class="aa">${g.a}</span></b><small>${esc(String(g.ratio))} KDA${g.kp != null ? ` · %${g.kp} katılım` : ''}</small></div>
    <div class="lm-b">${g.lp != null ? `<b class="lp ${g.lp > 0 ? 'up' : 'down'}">${g.lp > 0 ? '+' : '−'}${Math.abs(g.lp)} LP</b>` : '<b class="muted">LP bekleniyor</b>'}<small>${p.solo ? `şu an ${esc(p.solo.text)} · ${p.solo.lp} LP` : esc(g.queue || '')}</small></div>
    ${dmg ? `<div class="lm-b"><span>${dmg}</span><small>${esc(g.queue || '')} · ${esc(g.dur || '')}</small></div>` : ''}
    <div class="lm-t">${tags}</div></div>`;
}
// ---- iki oyuncuyu karşılaştır ----
const cmp = { open: false, loading: false, b: null, err: '', key: '' };
const CMP_T = ['iron', 'bronze', 'silver', 'gold', 'platinum', 'emerald', 'diamond', 'master', 'grandmaster', 'challenger'];
function cmpScore(r) {
  if (!r) return -1;
  const ti = CMP_T.indexOf(r.tier); if (ti < 0) return -1;
  const dv = { IV: 0, III: 1, II: 2, I: 3 }[(/\b(IV|III|II|I)\s*$/.exec(r.text || '') || [])[1]] || 0;
  return ti >= 7 ? 2800 + (ti - 7) * 5 + (r.lp || 0) : ti * 400 + dv * 100 + (r.lp || 0);
}
async function cmpLoad(name, tag, region) {
  if (!name || !tag) { cmp.err = 'İsim ve etiketi "İsim#TAG" şeklinde yaz.'; renderApp(); return; }
  const key = `${name}#${tag}`; cmp.key = key; cmp.loading = true; cmp.err = ''; cmp.b = null; renderApp();
  let r = null;
  try { r = await window.hud.searchProfile({ name, tag, region: region || (prof && prof.region) || curRegion(prof) }); } catch (_) {}
  if (cmp.key !== key) return;
  cmp.loading = false;
  if (!r || r.error || !r.name) cmp.err = (r && r.error) || 'Oyuncu bulunamadı.'; else cmp.b = r;
  renderApp();
  // en yüksek rank ve sezon şampiyonları sonradan gelir
  if (cmp.b && cmp.b.extrasPending && window.hud.profileExtras) {
    try { const x = await window.hud.profileExtras({ name: r.name, tag: r.tag, region: r.region || region || curRegion(prof) }); if (x && x.name && cmp.key === key) { cmp.b = x; renderApp(); } } catch (_) {}
  }
}
function compareBox(a) {
  if (!cmp.open) return '';
  const quick = [...accounts.list, ...favs].filter((x) => accK(x) !== accK(a)).filter((x, i, l) => l.findIndex((y) => accK(y) === accK(x)) === i).slice(0, 6);
  const form = `<div class="cmp-f"><input id="cmpq" placeholder="İsim#TAG" spellcheck="false" value="${esc(cmp.b ? `${cmp.b.name}#${cmp.b.tag}` : '')}"><button data-cmpgo="1">Karşılaştır</button>${quick.map((x) => `<button class="chip" data-cmpq="${esc(x.name)}#${esc(x.tag)}" data-cmpreg="${esc(x.region || '')}">${esc(x.name)}</button>`).join('')}<button class="x" data-cmp="1" title="Kapat">×</button></div>`;
  const b = cmp.b;
  if (!b) return `<section class="pr-box cmp"><h3>Karşılaştır <span>${esc(a.name)} ile başka bir oyuncu</span></h3>${form}${cmp.loading ? '<div class="muted"><span class="dot"></span>Oyuncu yükleniyor…</div>' : cmp.err ? `<div class="o-err">${esc(cmp.err)}</div>` : ''}</section>`;
  const num = (v) => (v == null || v === '' ? null : Number(String(v).replace(',', '.')));
  let sa = 0; let sb = 0;
  const row = (label, va, vb, na, nb) => {
    const w = na != null && nb != null && na !== nb ? (na > nb ? 'a' : 'b') : '';
    if (w === 'a') sa++; else if (w === 'b') sb++;
    return `<div class="cmr ${w ? 'w-' + w : ''}"><div class="cmv l">${va}</div><div class="cml"><i class="ar l"></i><span>${label}</span><i class="ar r"></i></div><div class="cmv r">${vb}</div></div>`;
  };
  const wrB = (v) => `<b class="wr ${v >= 60 ? 'hi' : v > 50 ? 'up' : 'down'}">%${v}</b>`;
  const rk = (p) => (p.solo ? `${miniEmblem(p.solo.tier)}<b class="tier-${esc(p.solo.tier)}">${esc(p.solo.text)}</b><small>${p.solo.lp} LP</small>` : '<small>Derecesiz</small>');
  const seas = (p) => (p.solo && p.solo.games ? (p.solo.wr != null ? `${wrB(p.solo.wr)}<small>${p.solo.games} maç</small>` : `<small>${p.solo.games} galibiyet</small>`) : '<small>–</small>');
  const rec = (p) => (p.wr != null ? `${wrB(p.wr)}<small>son ${p.total} maç</small>` : '<small>–</small>');
  const kd = (p) => (p.kdaRatio ? `<b>${esc(p.kdaRatio)}</b><small>${esc(p.kda || '')}</small>` : '<small>–</small>');
  const chs = (p) => (p.seasonChamps && p.seasonChamps.length ? p.seasonChamps : p.champs || []).slice(0, 3).map((c) => `<span class="cmp-c" data-tip="${esc(c.champ || c.name || '')} · ${c.n} maç · %${c.wr}">${img(c.icon, c.champ || c.name || '', 'tic')}<small class="wr ${c.wr >= 60 ? 'hi' : c.wr > 50 ? 'up' : 'down'}">%${c.wr}</small></span>`).join('') || '<small>–</small>';
  const role = (p) => (p.roles && p.roles[0] ? `${roleIcon(p.roles[0].code || '')}<b>${esc(p.roles[0].name || '')}</b><small>${p.roles[0].n} maç · %${p.roles[0].wr}</small>` : '<small>–</small>');
  const pkOf = (p) => (p.peakInfo && (p.peakInfo.all || p.peakInfo.season)) || null;
  const pk = (p) => { const x = pkOf(p); return x ? `${miniEmblem(x.tier)}<b class="tier-${esc(x.tier)}">${esc(x.text)}</b><small>${x.lp} LP</small>` : `<small>${p.extrasPending ? 'yükleniyor…' : '–'}</small>`; };
  const pkN = (p) => { const x = pkOf(p); return x ? cmpScore(x) : null; };
  const rows = [
    row('Rank', rk(a), rk(b), a.solo ? cmpScore(a.solo) : null, b.solo ? cmpScore(b.solo) : null),
    row('Sezon kazanma', seas(a), seas(b), a.solo ? a.solo.wr : null, b.solo ? b.solo.wr : null),
    row('Son maçlar', rec(a), rec(b), a.wr, b.wr),
    row('KDA', kd(a), kd(b), num(a.kdaRatio), num(b.kdaRatio)),
    row('En yüksek rank', pk(a), pk(b), pkN(a), pkN(b)),
    row('Ana rol', role(a), role(b), null, null),
    row('En çok oynadıkları', chs(a), chs(b), null, null)
  ].join('');
  const hd = (p, side, sc, lead) => `<div class="ch ${side} ${lead ? 'lead' : ''}">${img(p.icon, p.name, 'o-av')}<div><b>${esc(p.name)}<small class="tg">#${esc(p.tag)}</small></b><span class="muted">${p.level ? `Seviye ${p.level}` : ''}</span></div><em>${sc}</em></div>`;
  return `<section class="pr-box cmp"><h3>Karşılaştır</h3>${form}
    <div class="cmp-g"><div class="cmp-hd">${hd(a, 'l', sa, sa > sb)}<span class="cmp-vs">VS</span>${hd(b, 'r', sb, sb > sa)}</div>${rows}</div>
    <div class="muted cmp-n">Her satırda önde olan taraf altın renkli okla işaretli; üstteki sayı kaç satırda önde olduğunu gösterir.</div></section>`;
}
// ---- kendi profilinde seri şeridi: art arda galibiyet / mağlubiyet ----
function streakBar(p) {
  if (!p || !p.recent || !accounts.list.some((a) => accK(a) === accK(p))) return '';
  const gs = p.recent.filter((g) => !g.remake && (g.qid === 420 || g.qid === 440));
  if (gs.length < 3) return '';
  let n = 0; const win = gs[0].win;
  for (const g of gs) { if (g.win === win) n++; else break; }
  if (n < 3) return '';
  const fresh = gs[0].end && Date.now() - gs[0].end < 3 * 3600e3;
  if (win) return `<div class="streak w"><b>${n} galibiyet serisi</b><span>Dereceli maçlarda art arda ${n} galibiyet. Formdasın.</span></div>`;
  return `<div class="streak l"><b>${n} maçtır kaybediyorsun</b><span>${fresh ? 'Art arda kayıplardan sonra kısa bir mola çoğu zaman bir sonraki maça iyi gelir.' : 'Son dereceli maçların art arda kayıp. Yeni maça temiz bir kafayla gir.'}</span></div>`;
}
// ---- aranan oyuncunun canlı maçı ----
async function loadLive(p) {
  if (!p || !p.name || !window.hud.liveGame) return;
  let r = null;
  try { r = await window.hud.liveGame({ name: p.name, tag: p.tag, region: p.region || curRegion(p) }); } catch (_) {}
  p.live = r || null;
  if (prof === p && r) renderApp();
}
async function openWatch(p) {
  if (!p || !p.live || p.liveBusy) return;
  p.liveBusy = true; renderApp();
  let r = null;
  try { r = await window.hud.watchLive({ name: p.name, tag: p.tag, region: p.region || curRegion(p) }); } catch (_) {}
  p.liveBusy = false;
  if (r && r.ok) { setTab('canli'); return; }
  p.liveErr = (r && r.error) || 'Canlı maç alınamadı.';
  if (r && /maçta değil/.test(p.liveErr)) p.live = null;
  renderApp();
  setTimeout(() => { p.liveErr = null; if (prof === p) renderApp(); }, 4000);
}
// ---- maç geçmişi: lobi ortalaması (arka planda, 8'erli) ----
function lobbyCell(p, g) {
  const x = p.lobby && p.lobby[g.id];
  if (x === undefined) return g.ver ? '<span class="lb-l">Lobi ort.</span><span class="muted lb-w">…</span>' : '';
  if (!x || !x.tier) return '';
  return `<span class="lb-l">Lobi ort.</span><span class="lb-v" title="Bu maçtaki ${x.n} oyuncunun şu anki Tekli/Çiftli rank ortalaması: ${esc(x.text)}">${miniEmblem(x.tier)}<b class="tier-${esc(x.tier)}">${esc(x.div || '')}</b></span>`;
}
let lobbyBusy = false;
async function loadLobby(p) {
  if (!p || !p.name || !window.hud.lobby || lobbyBusy) return;
  p.lobby = p.lobby || {};
  const todo = p.recent.filter((g) => g.ver && !g.remake && p.lobby[g.id] === undefined).slice(0, 8);
  if (!todo.length) return;
  lobbyBusy = true;
  let r = {};
  try { r = await window.hud.lobby({ name: p.name, tag: p.tag, region: curRegion(p), games: todo.map((g) => ({ id: g.id, ver: g.ver })) }); } catch (_) {}
  lobbyBusy = false;
  for (const g of todo) p.lobby[g.id] = r && r[g.id] !== undefined ? r[g.id] : null;
  if (prof === p) { renderApp(); setTimeout(() => loadLobby(p), 300); }
}
async function loadMmr(p) {
  if (!p || !p.name || !window.hud.mmr) return;
  const games = (p.recent || []).filter((g) => g.qid === 420 && !g.remake).map((g) => ({ id: g.id, ver: g.ver, lp: g.lp, win: g.win }));
  if (!games.length && !p.soloRaw) return;
  p.mmr = 'yukleniyor';
  renderApp();
  let r = null;
  try { r = await window.hud.mmr({ name: p.name, tag: p.tag, region: curRegion(p), solo: p.soloRaw || null, games }); } catch (_) {}
  p.mmr = r || null;
  if (prof === p) { renderApp(); fx('fx-mmr', 800); }
}

// Son maçların özeti: kazanma halkası + form şeridi + KDA
function sumCard(p) {
  if (!p.total) return `<section class="pr-box sum"><h3>Son maçlar</h3><div class="muted">Maç yok</div></section>`;
  const r = 44;
  const c = 2 * Math.PI * r;
  const wl = p.recent.filter((g) => !g.remake).slice(0, 20);
  const avg = (f) => { const v = wl.map(f).filter((x) => x != null && !isNaN(x)); return v.length ? v.reduce((a2, b) => a2 + b, 0) / v.length : null; };
  const num = (x, d = 1) => String(Math.round(x * 10 ** d) / 10 ** d).replace('.', ',');
  const kp = avg((g) => g.kp);
  const csm = avg((g) => (g.csm ? Number(String(g.csm).replace(',', '.')) : null));
  const dpm = avg((g) => (g.durS > 300 && g.dm ? g.dm / (g.durS / 60) : null));
  const durm = avg((g) => (g.durS > 300 ? g.durS / 60 : null));
  const lps = wl.filter((g) => g.lp != null);
  const net = lps.reduce((a2, g) => a2 + g.lp, 0);
  const topRole = (p.roles || [])[0];
  const stats = [
    ['Ort. KP', kp != null ? `%${Math.round(kp)}` : '–'],
    ['CS/dk', csm != null ? num(csm) : '–'],
    ['Rol', topRole ? `<span class="sum-role">${roleIcon(topRole.code)}${esc(topRole.name)}</span>` : '–'],
    ['Net LP', lps.length ? `<span class="${net > 0 ? 'g' : net < 0 ? 'r' : ''}">${net > 0 ? '+' : net < 0 ? '−' : ''}${Math.abs(net)}</span>` : '–'],
    ['Hasar/dk', dpm != null ? Math.round(dpm).toLocaleString('tr-TR') : '–'],
    ['Ort. süre', durm != null ? `${Math.round(durm)} dk` : '–']
  ];
  // en iyi şampiyon: en az 2 maç, en çok galibiyet, sonra oran
  const by = {};
  for (const g of wl) { const x = by[g.champ] || (by[g.champ] = { champ: g.champ, icon: g.icon, n: 0, w: 0, k: 0, d: 0, a: 0 }); x.n++; if (g.win) x.w++; x.k += g.k; x.d += g.d; x.a += g.a; }
  const best = Object.values(by).filter((x) => x.n >= 2).sort((a2, b) => b.w - a2.w || b.w / b.n - a2.w / a2.n)[0];
  const k = p.kdaParts || [0, 0, 0];
  return `<section class="pr-box sum"><h3>Son ${p.total} maç</h3>
    <div class="sum-top">
      <div class="sum-ring"><svg viewBox="0 0 110 110"><circle cx="55" cy="55" r="${r}" class="sr-bg"/><circle cx="55" cy="55" r="${r}" class="sr-w" stroke-dasharray="${c} ${c}" style="--c:${c};stroke-dashoffset:${c - (c * p.wr) / 100}"/></svg>
        <div class="sr-in"><b class="wr ${wrCls(p.wr)}">%${p.wr}</b><span>${p.wins}G ${p.total - p.wins}M</span></div></div>
      <div class="sum-kda"><b><span class="kk">${esc(k[0])}</span> / <span class="dd">${esc(k[1])}</span> / <span class="aa">${esc(k[2])}</span></b><span>${esc(p.kdaRatio || '')} KDA</span></div>
    </div>
    <div class="sum-st">${stats.map(([l, v]) => `<div><span>${l}</span><b>${v}</b></div>`).join('')}</div>
    ${best ? `<div class="sum-best" title="Son ${wl.length} maçta en çok kazandığı şampiyon">${img(best.icon, best.champ, 'sb-ic')}<div class="sb-m"><span>En iyi şampiyon</span><b>${esc(best.champ)}</b><small>${num((best.k + best.a) / Math.max(1, best.d), 2)} KDA</small></div><div class="sb-r"><b class="${wrCls(Math.round((best.w / best.n) * 100))}">%${Math.round((best.w / best.n) * 100)}</b><span>${best.w}G ${best.n - best.w}M</span></div></div>` : ''}
    <div class="sum-fw"><div class="sum-form" title="Soldan sağa: yeniden eskiye">${wl.map((g) => `<div class="sf ${g.win ? 'w' : 'l'}" title="${g.win ? 'Zafer' : 'Bozgun'} · ${esc(g.champ)} · ${g.k}/${g.d}/${g.a} · ${esc(g.ago)} önce">${img(g.icon, g.champ, 'sf-ic')}</div>`).join('')}</div>
      <div class="sf-leg"><span class="w">Zafer</span><span class="l">Bozgun</span></div></div>
  </section>`;
}

// ---- hesaplar ----
let mFilter = 'all';
let sideF = 'all';
const detailCache = {};
let openMatch = null;
let accounts = { list: [], main: '' };
let accForm = false;
let accMsg = '';
const REGIONS = [['tr1', 'TR'], ['euw1', 'EUW'], ['eun1', 'EUNE'], ['na1', 'NA'], ['kr', 'KR'], ['ru', 'RU'], ['br1', 'BR'], ['jp1', 'JP'], ['la1', 'LAN'], ['la2', 'LAS'], ['oc1', 'OCE']];
const regLabel = (r) => (REGIONS.find((x) => x[0] === String(r || '').toLowerCase()) || [0, String(r || '').toUpperCase()])[1];
const accK = (a) => `${a.name}#${a.tag}`.toLowerCase();
function accForm_() {
  return `<form class="acc-form" id="acc-form">
    <input name="rid" placeholder="İsim#TAG" autocomplete="off" spellcheck="false" required>
    <select name="region">${REGIONS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select>
    <button type="submit">Ekle</button>${accounts.list.length ? '<button type="button" data-accclose>Vazgeç</button>' : ''}
    ${accMsg ? `<span class="acc-msg">${esc(accMsg)}</span>` : ''}</form>`;
}
function accBar(cur) {
  const chips = accounts.list.map((a) => {
    const k = accK(a);
    const on = cur && accK(cur) === k;
    return `<span class="acc ${on ? 'on' : ''}"><button class="acc-go" data-acc="${esc(k)}" title="Profili aç">${accounts.main === k ? '<i class="acc-star" title="Ana hesap">★</i>' : ''}${esc(a.name)}<small>#${esc(a.tag)} · ${esc(regLabel(a.region))}</small></button>${accounts.main !== k ? `<button class="acc-x" data-accmain="${esc(k)}" title="Ana hesap yap">☆</button>` : ''}<button class="acc-x" data-accdel="${esc(k)}" title="Listeden kaldır">✕</button></span>`;
  }).join('');
  return `<div class="acc-bar"><span class="acc-l">Hesaplarım</span>${chips}${accForm ? accForm_() : '<button class="acc-add" data-accadd>+ Hesap ekle</button>'}</div>`;
}

// ---- favoriler (yıldızlı oyuncular) ----
let favs = [];
try { favs = JSON.parse(localStorage.getItem('hmc-favoriler') || '[]'); } catch (_) {}
function saveFavs() { try { localStorage.setItem('hmc-favoriler', JSON.stringify(favs)); } catch (_) {} }
const favKey = (x) => `${x.name}#${x.tag}`.toLowerCase();
function curRegion(p) { return (p && p.region) || (profQuery && typeof profQuery === 'object' && profQuery.region) || selRegion; }
function favInfo(p) {
  const r = p.solo || p.flex;
  return { name: p.name, tag: p.tag, region: curRegion(p), icon: p.icon || '', level: p.level || 0,
    tier: r && r.tier ? String(r.tier).toLowerCase() : '', rank: r ? r.text || '' : '' };
}
function favBtn(p) {
  const on = favs.some((x) => favKey(x) === favKey(p));
  const ref = `<button class="ref-btn ${p.stale || profLoading ? 'spin' : ''}" data-refresh="1" title="Profili yenile: güncel veriyi çek" aria-label="Yenile"><svg viewBox="0 0 24 24"><path d="M20 12a8 8 0 1 1-2.4-5.7"/><path d="M20 4v5h-5"/></svg></button>`;
  const cmpB = `<button class="ref-btn ${cmp.open ? 'on' : ''}" data-cmp="1" title="Başka bir oyuncuyla karşılaştır" aria-label="Karşılaştır"><svg viewBox="0 0 24 24"><path d="M7 7h13l-3-3"/><path d="M17 17H4l3 3"/></svg></button>`;
  return ref + cmpB + `<button class="fav-star ${on ? 'on' : ''}" data-fav="1" title="${on ? 'Favorilerden çıkar' : 'Favorilere ekle'}"><svg viewBox="0 0 24 24"><path d="M12 2.8l2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.2l-5.7 3.1 1.2-6.4-4.7-4.4 6.4-.8z"/></svg></button>`;
}
function favPanel(p) {
  // ziyaret edilen favorinin bilgilerini tazele
  const i = favs.findIndex((x) => favKey(x) === favKey(p));
  if (i >= 0) { const n = { ...favs[i], ...favInfo(p) }; if (JSON.stringify(n) !== JSON.stringify(favs[i])) { favs[i] = n; saveFavs(); } }
  if (!favs.length) return `<div class="fav-box empty"><span class="fav-h">Favoriler</span><span class="muted">Bir oyuncuyu kaydetmek için adının yanındaki yıldıza bas.</span></div>`;
  return `<div class="fav-box"><span class="fav-h">Favoriler</span><div class="fav-list">${favs.map((x) => `<div class="fav ${favKey(x) === favKey(p) ? 'cur' : ''}" data-favgo="${esc(x.name)}#${esc(x.tag)}" data-favreg="${esc(x.region || '')}" title="${esc(x.name)}#${esc(x.tag)} · ${esc(regLabel(x.region || selRegion))}">
      ${x.icon ? `<img src="${esc(x.icon)}" alt="">` : '<span class="fav-ph">★</span>'}
      <div><b>${esc(x.name)}</b><small>${x.rank ? `<span class="tier-${esc(x.tier)}">${esc(x.rank)}</span>` : `#${esc(x.tag)}`}</small></div>
      <i class="fav-x" data-favdel="${esc(favKey(x))}" title="Favorilerden çıkar">×</i></div>`).join('')}</div></div>`;
}
function fmtWhen(t) {
  const d = new Date(t);
  const ay = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'][d.getMonth()];
  return `${d.getDate()} ${ay} · ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

// ---- LP geçmişi grafiği (Tekli/Çiftli; maç başı LP değişiminden geriye doğru hesaplanır) ----
const TIERS_A = ['iron', 'bronze', 'silver', 'gold', 'platinum', 'emerald', 'diamond', 'master', 'grandmaster', 'challenger'];
const TIER_NAME = { iron: 'Demir', bronze: 'Bronz', silver: 'Gümüş', gold: 'Altın', platinum: 'Platin', emerald: 'Zümrüt', diamond: 'Elmas', master: 'Ustalık', grandmaster: 'Büyük Ustalık', challenger: 'Şampiyonluk' };
const DIVS = ['IV', 'III', 'II', 'I'];
function rScore(r) {
  if (!r || !r.tier) return null;
  const t = TIERS_A.indexOf(String(r.tier).toLowerCase());
  if (t < 0) return null;
  if (t >= 7) return 2800 + (Number(r.lp) || 0);
  return t * 400 + Math.max(0, DIVS.indexOf(String(r.division || 'IV').toUpperCase())) * 100 + Math.min(99, Number(r.lp) || 0);
}
function rText(sc) {
  if (sc >= 2800) return `Ustalık+ ${Math.round(sc - 2800)} LP`;
  const t = Math.max(0, Math.min(6, Math.floor(sc / 400)));
  const d = Math.max(0, Math.min(3, Math.floor((sc - t * 400) / 100)));
  return `${TIER_NAME[TIERS_A[t]]} ${DIVS[d]} ${Math.round(sc - t * 400 - d * 100)} LP`;
}
function rShort(sc) {
  if (sc >= 2800) return 'U+';
  const t = Math.max(0, Math.min(6, Math.floor(sc / 400)));
  const d = Math.max(0, Math.min(3, Math.floor((sc - t * 400) / 100)));
  return `${TIER_NAME[TIERS_A[t]].slice(0, 1)}${['4', '3', '2', '1'][d]}`;
}
function lpChart(p) {
  const head = '<h3>LP geçmişi <span class="muted">(Tekli/Çiftli)</span></h3>';
  const now = rScore(p.soloRaw);
  const games = [];
  for (const g of p.recent) {
    if (g.remake || g.qid !== 420) continue;
    if (g.lp == null) break; // zincir kopmasın
    games.push(g);
  }
  if (now == null || games.length < 3) return `<section class="pr-box lpb">${head}<div class="muted lp-empty">Grafik için LP bilgisi olan en az 3 Tekli/Çiftli maç gerekiyor.</div></section>`;
  // yeniden eskiye: her maçtan sonraki puan
  const pts = [];
  let sc = now;
  for (const g of games) { pts.push({ sc, g }); sc -= g.lp; }
  pts.push({ sc, g: null });
  pts.reverse(); // eskiden yeniye
  let lo = Math.min(...pts.map((x) => x.sc));
  let hi = Math.max(...pts.map((x) => x.sc));
  const pad = Math.max(15, (hi - lo) * 0.12);
  lo -= pad; hi += pad;
  const W = 1000; const H = 160;
  const X = (i) => (i / (pts.length - 1)) * W;
  const Y = (v) => H - ((v - lo) / (hi - lo)) * H;
  const line = pts.map((x, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(x.sc).toFixed(1)}`).join(' ');
  const area = `${line} L${W},${H} L0,${H} Z`;
  const grid = [];
  for (let v = Math.ceil(lo / 100) * 100; v <= hi; v += 100) grid.push(v);
  const col = TIER_BG[(p.solo && p.solo.tier) || ''] || '200, 170, 110';
  const net = now - pts[0].sc;
  return `<section class="pr-box lpb" style="--lc:${col}">${head.replace('</h3>', ` <span class="lp-net ${net >= 0 ? 'g' : 'r'}">${net >= 0 ? '+' : '−'}${Math.abs(net)} LP · ${games.length} maç</span></h3>`)}
    <div class="lpc">
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><defs><linearGradient id="lpg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="rgb(${col})" stop-opacity=".35"/><stop offset="1" stop-color="rgb(${col})" stop-opacity="0"/></linearGradient></defs>
        ${grid.map((v) => `<line x1="0" x2="${W}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" class="lpgl"/>`).join('')}
        <path d="${area}" fill="url(#lpg)"/><path d="${line}" class="lpl"/></svg>
      ${grid.map((v) => `<span class="lpy" style="top:${((Y(v) / H) * 100).toFixed(2)}%">${rShort(v + 1)}</span>`).join('')}
      ${pts.map((x, i) => (x.g ? `<span class="lpd ${x.g.win ? 'w' : 'l'}" style="left:${((X(i) / W) * 100).toFixed(2)}%;top:${((Y(x.sc) / H) * 100).toFixed(2)}%" title="${x.g.lp > 0 ? '+' : '−'}${Math.abs(x.g.lp)} LP · ${esc(x.g.champ)} · ${esc(x.g.ago)} önce&#10;${esc(rText(x.sc))}"></span>` : '')).join('')}
    </div>
    <div class="lp-ax"><span>${esc(rText(pts[0].sc))}</span><span>Şimdi: <b>${esc(rText(now))}</b></span></div>
  </section>`;
}
// ---- koridor rakipleri: zorlandığı ve ezdiği şampiyonlar ----
function laneBox(p) {
  const by = {};
  let total = 0;
  for (const g of p.recent) {
    if (g.remake || !g.roleCode || !g.teams) continue;
    const enemyT = g.teams.find((t) => !t.players.some((x) => x.me));
    const opp = enemyT && enemyT.players.find((x) => x.roleCode === g.roleCode);
    if (!opp) continue;
    total++;
    const x = by[opp.champ] || (by[opp.champ] = { champ: opp.champ, icon: opp.icon, n: 0, w: 0 });
    x.n++; if (g.win) x.w++;
  }
  const all = Object.values(by);
  const minN = all.some((x) => x.n >= 2) ? 2 : 1;
  const pool = all.filter((x) => x.n >= minN);
  const hard = pool.filter((x) => x.w / x.n < 0.5).sort((a, b) => a.w / a.n - b.w / b.n || b.n - a.n).slice(0, 4);
  const easy = pool.filter((x) => x.w / x.n > 0.5).sort((a, b) => b.w / b.n - a.w / a.n || b.n - a.n).slice(0, 4);
  const row = (x) => { const wr = Math.round((x.w / x.n) * 100); return `<div class="ln-r">${img(x.icon, x.champ, 'tic')}<b>${esc(x.champ)}</b><span class="ln-n">${x.w}G ${x.n - x.w}M</span><span class="wr ${wrCls(wr)}">%${wr}</span></div>`; };
  return `<section class="pr-box lnb"><h3>Koridor rakipleri <span class="muted">(${total} maç)</span></h3>
    ${total ? `<div class="ln-col"><div class="ln-h r">Zorlandığı</div>${hard.map(row).join('') || '<div class="muted ln-e">Kaybettiği rakip yok.</div>'}</div>
    <div class="ln-col"><div class="ln-h g">Ezdiği</div>${easy.map(row).join('') || '<div class="muted ln-e">Henüz yok.</div>'}</div>` : '<div class="muted">Rol bilgisi olan maç yok.</div>'}
    ${total && total < 30 ? '<div class="muted ln-tip">Daha çok maç yükledikçe (maç geçmişini kaydır) liste güçlenir.</div>' : ''}
  </section>`;
}
// ---- oyun saatleri ısı haritası ----
function heatBox(p) {
  const DAYS = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];
  const BL = ['00–04', '04–08', '08–12', '12–16', '16–20', '20–24'];
  const cell = Array.from({ length: 7 }, () => Array.from({ length: 6 }, () => ({ n: 0, w: 0 })));
  let total = 0;
  for (const g of p.recent) {
    if (g.remake || !g.end) continue;
    const d = new Date(g.end - (g.durS || 0) * 1000);
    const c = cell[(d.getDay() + 6) % 7][Math.floor(d.getHours() / 4)];
    c.n++; if (g.win) c.w++; total++;
  }
  if (!total) return `<section class="pr-box htb"><h3>Oyun saatleri</h3><div class="muted">Maç yok.</div></section>`;
  const max = Math.max(...cell.flat().map((c) => c.n));
  const bt = BL.map((_, b) => cell.reduce((a, row) => ({ n: a.n + row[b].n, w: a.w + row[b].w }), { n: 0, w: 0 }));
  const most = bt.map((x, i) => ({ ...x, i })).sort((a, b) => b.n - a.n)[0];
  const best = bt.map((x, i) => ({ ...x, i })).filter((x) => x.n >= 3).sort((a, b) => b.w / b.n - a.w / a.n)[0];
  return `<section class="pr-box htb"><h3>Oyun saatleri <span class="muted">(${total} maç)</span></h3>
    <div class="ht"><span></span>${BL.map((b) => `<span class="ht-c">${b.slice(0, 2)}</span>`).join('')}
      ${cell.map((row, di) => `<span class="ht-d">${DAYS[di]}</span>${row.map((c, bi) => `<i style="--a:${c.n ? (0.18 + 0.82 * c.n / max).toFixed(2) : 0}" title="${DAYS[di]} ${BL[bi]} · ${c.n} maç${c.n ? ` · %${Math.round((c.w / c.n) * 100)} kazanma` : ''}">${c.n || ''}</i>`).join('')}`).join('')}
    </div>
    <div class="ht-s"><span>En çok: <b>${BL[most.i]}</b></span>${best ? `<span>En iyi: <b>${BL[best.i]}</b> <span class="wr ${wrCls(Math.round((best.w / best.n) * 100))}">%${Math.round((best.w / best.n) * 100)}</span></span>` : ''}</div>
  </section>`;
}
const TIER_BG = { iron: '156, 139, 132', bronze: '196, 127, 69', silver: '184, 195, 206', gold: '232, 191, 80', platinum: '79, 209, 189', emerald: '55, 214, 122',
  diamond: '126, 166, 255', master: '201, 131, 255', grandmaster: '255, 100, 100', challenger: '255, 226, 122' };
const DUO_IC = '<svg class="duo-ic" viewBox="0 0 24 24" aria-label="Birlikte oynadığı oyuncu"><title>Birlikte oynadığı oyuncu</title><circle cx="8.5" cy="7.5" r="3.6"/><circle cx="16" cy="8.5" r="3"/><path d="M1.8 20.5c0-4.2 3-6.8 6.7-6.8s6.7 2.6 6.7 6.8z"/><path d="M14.6 20.5c0-2.3-.6-4.2-1.9-5.5.9-.5 2-.8 3.3-.8 3.3 0 6.2 2.1 6.2 6.3z"/></svg>';
function renderProfile() {
  const cur = prof && !prof.error && !prof.needAccount ? { name: prof.name, tag: prof.tag } : null;
  if (profLoading) return `${accBar(null)}<div class="a-empty"><span class="dot"></span>${esc(typeof profQuery === 'object' && profQuery ? `${profQuery.name}#${profQuery.tag}` : profQuery || 'Profil')} yükleniyor…</div>`;
  if (!prof) return `${accBar(null)}<div class="a-empty"><h2>Profil</h2><p>Üstteki kutuya İsim#TAG yazıp ara ya da hesaplarından birine tıkla.</p></div>`;
  if (prof.needAccount) return `<div class="a-empty acc-first"><h2>Hesabını ekle</h2><p>LoL istemcisi açık değil. Hesabını bir kez eklersen uygulama her açılışta profilini internetten (u.gg) getirir. LoL açıkken giriş yaptığın hesap kendiliğinden eklenir.</p>${accForm_()}</div>`;
  if (prof.error) return `${accBar(null)}<div class="a-empty"><h2>Bulunamadı</h2><p>${esc(prof.error)}</p></div>`;
  const p = prof;
  const tags = [
    ...(p.peak ? [`<span class="ptag good">Peak: ${miniEmblem(p.peak.tier)}${esc(p.peak.text)}</span>`] : []),
    ...p.tags.map((t) => `<span class="ptag ${t.tone}" ${t.why ? `data-tip="${esc(t.why)}"` : ''}>${esc(t.t)}</span>`)
  ].join('');
  const useSeason = p.seasonChamps && p.seasonChamps.length;
  const cList = useSeason ? p.seasonChamps : p.champs;
  const cMax = useSeason ? p.seasonMaxN : p.maxN;
  const regShort = regLabel(curRegion(p));
  const crk = (c) => { const x = useSeason && p.champRanks && p.champRanks[c.id]; if (!x) return ''; return `${x.reg ? `<span class="cr" title="${esc(regShort)} sunucusunda ${esc(c.name)} oyuncuları arasında ${x.reg}. (u.gg ilk ${x.regN})">#${x.reg} ${esc(regShort)}</span>` : ''}${x.world ? `<span class="cr w" title="Dünyada ${esc(c.name)} oyuncuları arasında ${x.world}. (u.gg ilk ${x.worldN})">#${x.world} Dünya</span>` : ''}`; };
  const champs = cList.map((c) => `<tr><td class="pc-cell cr-cell">${img(c.icon, c.name, 'tic')}${crk(c) ? `<div class="cr-col">${crk(c)}</div>` : ''}<div class="cr-main"><b class="cn">${esc(c.name)}</b><div class="muted">${esc(c.kda)} <span class="m">(${c.ratio})</span></div>${c.mastery ? `<div class="m">${esc(c.mastery)}</div>` : ''}</div></td>
      <td><div class="bar b1"><i style="width:${(c.n / cMax) * 100}%"></i></div><span>${c.n}</span></td>
      <td><div class="bar b2"><i class="${wrCls(c.wr)}" style="width:${c.wr}%"></i></div><span>%${c.wr}</span></td></tr>`).join('');
  // Roller ve Birlikte oynadıkları: Tümü / Tekli-Çiftli filtresi (yüklenen tüm maçlardan hesaplanır)
  const sideGames = p.recent.filter((g) => !g.remake && (sideF === 'solo' ? g.qid === 420 : true));
  const rMap = {};
  for (const g of sideGames) { if (!g.roleCode) continue; const x = rMap[g.roleCode] || (rMap[g.roleCode] = { code: g.roleCode, name: g.role, n: 0, w: 0 }); x.n++; if (g.win) x.w++; }
  const roleList = Object.values(rMap).sort((a2, b) => b.n - a2.n).map((x) => ({ ...x, wr: Math.round((x.w / x.n) * 100) }));
  const maxR = Math.max(1, ...roleList.map((x) => x.n));
  const dMap = {};
  for (const g of sideGames) {
    const t = (g.teams || []).find((x) => x.players.some((pl) => pl.me));
    if (!t) continue;
    for (const pl of t.players) {
      if (pl.me || !pl.name) continue;
      const key = `${pl.name}#${pl.tag}`.toLowerCase();
      const x = dMap[key] || (dMap[key] = { name: pl.name, tag: pl.tag, n: 0, w: 0, ch: {} });
      x.n++; if (g.win) x.w++;
      const c = x.ch[pl.champ] || (x.ch[pl.champ] = { champ: pl.champ, icon: pl.icon, n: 0 }); c.n++;
    }
  }
  const duoList = Object.values(dMap).filter((x) => x.n >= 2).sort((a2, b) => b.n - a2.n || b.w - a2.w).slice(0, 6).map((x) => {
    const top = Object.values(x.ch).sort((a2, b) => b.n - a2.n)[0] || {};
    return { ...x, wr: Math.round((x.w / x.n) * 100), icon: top.icon, champ: top.champ };
  });
  const sideBar = `<div class="mf side-f"><button class="${sideF === 'all' ? 'on' : ''}" data-sf="all">Tümü</button><button class="${sideF === 'solo' ? 'on' : ''}" data-sf="solo">Tekli/Çiftli</button></div>`;
  const sideNote = `<span class="muted">(${sideGames.length} maç)</span>`;
  const roles = roleList.map((r) => `<tr><td class="pc-cell">${roleIcon(r.code)}<b>${esc(r.name)}</b></td>
      <td><div class="bar b1"><i style="width:${(r.n / maxR) * 100}%"></i></div><span>${r.n}</span></td>
      <td><div class="bar b2"><i class="${wrCls(r.wr)}" style="width:${r.wr}%"></i></div><span>%${r.wr}</span></td></tr>`).join('');
  const mast = p.topMastery.map((m) => `<div class="mst">${img(m.icon, m.name, 'tic')}<div><b>${esc(m.name)}</b><div class="muted">M${m.level} · ${esc(m.points)}</div></div></div>`).join('');
  // maç geçmişi: kuyruk filtresi + iki takım + tıklayınca detay
  const FILTERS = [['all', 'Tümü', () => true], ['solo', 'Tekli/Çiftli', (g) => g.qid === 420], ['flex', 'Esnek', (g) => g.qid === 440],
    ['normal', 'Normal', (g) => [400, 430, 480, 490].includes(g.qid)], ['aram', 'ARAM', (g) => g.qid === 450]];
  const cnt = (f) => p.recent.filter(f[2]).length;
  const fil = FILTERS.find((f) => f[0] === mFilter) || FILTERS[0];
  const shown = p.recent.filter(fil[2]);
  const filterBar = `<div class="mf">${FILTERS.filter((f) => f[0] === 'all' || cnt(f)).map((f) => `<button class="${f[0] === fil[0] ? 'on' : ''}" data-mf="${f[0]}">${f[1]} <small>${cnt(f)}</small></button>`).join('')}</div>`;
  const duoSet = new Set((p.duos || []).map((x) => `${x.name}#${x.tag}`.toLowerCase()));
  const isDuo = (pl) => !pl.me && pl.name && duoSet.has(`${pl.name}#${pl.tag}`.toLowerCase());
  const tline = (pl) => `<div class="tp ${pl.me ? 'me' : ''} ${isDuo(pl) ? 'duo' : ''}" ${pl.name && !pl.me ? `data-rid="${esc(pl.name)}#${esc(pl.tag)}" title="Profilini aç"` : ''}>${img(pl.icon, pl.champ, 'tpi')}<span>${esc(pl.name || pl.champ)}${pl.name && pl.tag ? `<small class="tg">#${esc(pl.tag)}</small>` : ''}</span>${isDuo(pl) ? DUO_IC : ''}</div>`;
  const itemsRow = (its) => `<span class="its">${(its || []).slice(0, 7).map((x) => x ? `<img src="${esc(x.icon)}" alt="" title="${esc(x.name)}">` : '<i></i>').join('')}</span>`;
  const detail = (g) => {
    const det = detailCache[g.id];
    let teams = det && det.teams ? det.teams : g.teams;
    if (!teams || !teams.length) return `<div class="md muted">${det === 'yukleniyor' ? '<span class="dot"></span>Maç detayı yükleniyor…' : 'Bu maç için ayrıntı yok.'}</div>`;
    const ranks = det && det.ranks ? det.ranks : null;
    const fmtK = (n) => (n == null ? '–' : n >= 1000 ? `${String(Math.round(n / 100) / 10).replace('.', ',')}k` : String(n));
    const maxDm = Math.max(1, ...teams.flatMap((t) => t.players.map((x) => x.dm || 0)));
    const rankOf = (pl) => pl.rank || (ranks && pl.puuid && ranks[pl.puuid]) || null;
    // altın farkı grafiği + maçın akışına göre etiketler
    const ex = det && det.extra && det.extra.gold && det.extra.gold.length >= 5 ? det.extra : null;
    let flow = '';
    if (ex) {
      const gd = ex.gold; const W = 1000; const H = 150; const mid = H / 2;
      const maxM = gd[gd.length - 1][0] || 1; const maxA = Math.max(2000, ...gd.map((x) => Math.abs(x[1])));
      const X = (m) => Math.round((m / maxM) * W * 10) / 10; const Y = (v) => Math.round((mid - (v / maxA) * (mid - 12)) * 10) / 10;
      const line = gd.map((x, i) => `${i ? 'L' : 'M'}${X(x[0])} ${Y(x[1])}`).join(' ');
      const area = `${line} L${X(maxM)} ${mid} L0 ${mid} Z`;
      const peak = gd.reduce((a, x) => (x[1] > a[1] ? x : a), gd[0]); const low = gd.reduce((a, x) => (x[1] < a[1] ? x : a), gd[0]);
      const at15 = (gd.find((x) => x[0] === 15) || [])[1];
      const won = !!(teams[0] && teams[0].win);
      const tg = [];
      if (won && low[1] <= -4000) tg.push(['Geri dönüş', 'good', `${low[0]}. dakikada ${fmtK(-low[1])} altın gerideyken kazandınız`]);
      if (!won && peak[1] >= 4000) tg.push(['Elden kaçtı', 'bad', `${peak[0]}. dakikada ${fmtK(peak[1])} altın öndeyken kaybettiniz`]);
      if (won && low[1] > -1000 && maxM >= 15) tg.push(['Baştan sona önde', 'good', 'Takım hiçbir anda 1k altından fazla geriye düşmedi']);
      if (!won && peak[1] < 1000 && maxM >= 15) tg.push(['Hiç öne geçemedi', 'bad', 'Takım hiçbir anda 1k altından fazla öne geçemedi']);
      if (at15 != null && at15 >= 3000) tg.push(['Erken üstünlük', 'good', `15. dakikada ${fmtK(at15)} altın önde`]);
      else if (at15 != null && at15 <= -3000) tg.push(['Erken geride', 'bad', `15. dakikada ${fmtK(-at15)} altın geride`]);
      const mineEv = ex.ev.filter((e) => e.mine).length; const oppEv = ex.ev.length - mineEv;
      if (ex.ev.length >= 3 && mineEv >= oppEv * 2 && mineEv >= 3) tg.push(['Hedefler sizde', 'good', `Büyük hedefler: ${mineEv} sizde, ${oppEv} rakipte`]);
      else if (ex.ev.length >= 3 && oppEv >= mineEv * 2 && oppEv >= 3) tg.push(['Hedefler rakipte', 'bad', `Büyük hedefler: ${mineEv} sizde, ${oppEv} rakipte`]);
      // maçın hikâyesi: grafiği düz yazıyla anlatır
      const st = [];
      const kk = (v) => fmtK(Math.abs(v));
      if (at15 != null) st.push(Math.abs(at15) < 800 ? '15. dakikada başa baştı.' : `15. dakikaya ${kk(at15)} altın ${at15 > 0 ? 'önde' : 'geride'} girdiniz.`);
      let sw = null;
      for (let i = 0; i < gd.length; i++) for (let j = i + 1; j < gd.length && gd[j][0] - gd[i][0] <= 6; j++) { const dlt = gd[j][1] - gd[i][1]; if (!sw || Math.abs(dlt) > Math.abs(sw.d)) sw = { a: gd[i][0], b: gd[j][0], d: dlt }; }
      if (sw && Math.abs(sw.d) >= 3000) {
        const evIn = ex.ev.filter((e) => e.m >= sw.a - 0.5 && e.m <= sw.b + 0.5 && e.mine === (sw.d > 0)).map((e) => e.kind.replace(/^\d+ /, ''));
        const big = evIn.includes('baron') ? 'baron' : evIn.includes('kadim ejder') ? 'kadim ejder' : evIn.includes('ejder') ? 'ejder' : evIn[0];
        st.push(`Maçın kırılma anı ${sw.a}–${sw.b}. dakikalar: fark ${kk(sw.d)} altın ${sw.d > 0 ? 'sizin lehinize' : 'rakibin lehine'} değişti${big ? ` (${big} ${sw.d > 0 ? 'sizde' : 'rakipte'})` : ''}.`);
      }
      if (peak[1] >= 2000 && low[1] <= -2000) st.push(`En büyük üstünlüğünüz ${peak[0]}. dakikada +${kk(peak[1])}, en derin düşüş ${low[0]}. dakikada −${kk(low[1])}.`);
      else if (peak[1] >= 2000 && !won) st.push(`En büyük üstünlüğünüz ${peak[0]}. dakikada +${kk(peak[1])} idi ama korunamadı.`);
      else if (low[1] <= -2000 && won) st.push(`${low[0]}. dakikada −${kk(low[1])} gerideyken maçı çevirdiniz.`);
      const endV = gd[gd.length - 1][1];
      st.push(`Maç ${Math.abs(endV) < 800 ? 'neredeyse eşit altınla' : `${kk(endV)} altın ${endV > 0 ? 'önde' : 'geride'}`} bitti${ex.ev.length ? `; büyük hedefler ${mineEv} sizde, ${oppEv} rakipte` : ''}.`);
      const story = `<p class="mflow-s">${st.map(esc).join(' ')}</p>`;
      const ticks = []; for (let m = 5; m < maxM; m += 5) ticks.push(m);
      flow = `<div class="mflow"><div class="mflow-h"><b>Takım altın farkı</b><span class="muted">yeşil: senin takımın önde · kırmızı: rakip önde</span>${tg.map((t) => `<span class="ptag2 ${t[1]}" data-tip="${esc(t[2])}">${esc(t[0])}</span>`).join('')}</div>
        <div class="mflow-g"><span class="mflow-y t">+${fmtK(maxA)}</span><span class="mflow-y b">−${fmtK(maxA)}</span>
        <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><defs><clipPath id="up${esc(g.id)}"><rect x="0" y="0" width="${W}" height="${mid}"/></clipPath><clipPath id="dn${esc(g.id)}"><rect x="0" y="${mid}" width="${W}" height="${mid}"/></clipPath></defs>
          ${ticks.map((m) => `<line x1="${X(m)}" x2="${X(m)}" y1="0" y2="${H}" class="gl"/>`).join('')}
          <path d="${area}" class="ar up" clip-path="url(#up${esc(g.id)})"/><path d="${area}" class="ar dn" clip-path="url(#dn${esc(g.id)})"/>
          <line x1="0" x2="${W}" y1="${mid}" y2="${mid}" class="zl"/><path d="${line}" class="ln" vector-effect="non-scaling-stroke"/></svg>
        ${ex.ev.map((e) => `<i class="mev ${e.mine ? 'a' : 'b'}" style="left:${(e.m / maxM) * 100}%" data-tip="${Math.floor(e.m)}. dk · ${esc(e.kind)} · ${e.mine ? 'senin takımın' : 'rakip'}">${esc(e.kind.replace(/^\d+ /, '')[0].toUpperCase())}</i>`).join('')}
        <div class="mflow-x">${ticks.map((m) => `<span style="left:${(m / maxM) * 100}%">${m}dk</span>`).join('')}</div></div>${story}</div>`;
    }
    const ov = (t) => (t.ov ? `<span class="mt-ov"><b>${t.ov.kills}</b> kill · <b>${fmtK(t.ov.gold)}</b> altın · <b>${t.ov.towers}</b> kule · <b>${t.ov.dragons}</b> ejder · <b>${t.ov.barons}</b> baron</span>` : (t.kills ? `<span class="mt-ov"><b>${t.kills}</b> kill</span>` : ''));
    return `<div class="md">${flow}${det === 'yukleniyor' ? '<div class="muted md-note"><span class="dot"></span>Herkesin eşyaları ve rankları yükleniyor…</div>' : ''}${teams.map((t, i) => `<table class="mt ${t.win ? 'w' : 'l'}"><colgroup><col><col class="c-rk"><col class="c-kda"><col class="c-dm"><col class="c-cs"><col class="c-g"><col class="c-cs"><col class="c-it"></colgroup>
      <tr><th class="mt-h" colspan="2">${t.win ? 'Zafer' : 'Bozgun'} <span class="muted">· ${i === 0 ? 'Senin takımın' : 'Rakip takım'}</span> ${ov(t)}</th><th>KDA</th><th>Hasar</th><th>CS</th><th>Altın</th><th>Görüş</th><th>Eşyalar</th></tr>
      ${t.players.map((pl) => { const rk = rankOf(pl); return `<tr class="${pl.me ? 'me' : ''} ${isDuo(pl) ? 'duo' : ''}">
        <td><div class="mt-p">${img(pl.icon, pl.champ, 'tic')}<span class="mt-sp">${(pl.spells || []).map((x) => `<img src="${esc(x)}" alt="">`).join('')}</span>${pl.ks ? `<img class="mt-ks" src="${esc(pl.ks)}" alt="">` : ''}
          <div><b ${pl.name && !pl.me ? `data-rid="${esc(pl.name)}#${esc(pl.tag)}"` : ''}>${esc(pl.name || pl.champ)}${pl.name && pl.tag ? `<small class="tg">#${esc(pl.tag)}</small>` : ''}</b><span class="muted">${roleIcon(pl.roleCode)}${esc(pl.champ)}${pl.lvl ? ` · ${pl.lvl}. sv` : ''}</span></div>${isDuo(pl) ? DUO_IC : ''}</div></td>
        <td class="mt-rk">${rk ? `<div class="rk">${miniEmblem(rk.tier)}<div><span class="tier-${esc(rk.tier)}">${esc(rk.text)}</span><small>${rk.lp} LP${rk.flex ? ' · esnek' : ''}</small></div></div>` : '<span class="muted">Derecesiz</span>'}</td>
        <td>${pl.k != null ? `<b><span class="kk">${pl.k}</span> / <span class="dd">${pl.d}</span> / <span class="aa">${pl.a}</span></b><span class="muted">${pl.kda} KDA</span>` : '<span class="muted">–</span>'}</td>
        <td class="mt-dm"><span>${fmtK(pl.dm)}</span><div class="bar"><i style="width:${Math.round(((pl.dm || 0) / maxDm) * 100)}%"></i></div></td>
        <td>${pl.cs != null ? pl.cs : '–'}</td><td>${fmtK(pl.g)}</td><td>${pl.vs ? pl.vs : '–'}</td>
        <td>${pl.items && pl.items.length ? itemsRow(pl.items) : '<span class="muted">–</span>'}</td></tr>`; }).join('')}</table>`).join('')}</div>`;
  };
  // maça özel etiketler: o oyundaki performansa göre
  const fmtK = (n) => (n == null ? '–' : n >= 1000 ? `${String(Math.round(n / 100) / 10).replace('.', ',')}k` : String(n));
  const matchTags = (g) => {
    if (g.remake) return [];
    const out = [];
    const add = (t, c, why) => out.push({ t, c, why });
    const mine = (g.teams || []).find((t) => t.players.some((x) => x.me));
    const all = (g.teams || []).flatMap((t) => t.players);
    const me = mine && mine.players.find((x) => x.me);
    const lane = ['TOP', 'MIDDLE', 'BOTTOM'].includes(g.roleCode);
    const mins = (g.durS || 0) / 60;
    const csm = g.csm ? Number(String(g.csm).replace(',', '.')) : null;
    if (mine && me && me.dm) {
      const tot = mine.players.reduce((a, x) => a + (x.dm || 0), 0);
      const share = tot ? Math.round((me.dm / tot) * 100) : 0;
      if (all.every((x) => (x.dm || 0) <= me.dm)) add('Hasar lideri', 'good', `Maçın en çok hasarı: ${fmtK(me.dm)} (takımın %${share}'i)`);
      else if (mine.players.every((x) => (x.dm || 0) <= me.dm)) add('Takımın hasarı', 'good', `Takımda en çok hasar: ${fmtK(me.dm)} (%${share})`);
      else if (lane && share && share < 12 && mins > 15) add('Düşük hasar', 'bad', `Takım hasarının yalnızca %${share}'i`);
      if (me.g && mine.players.every((x) => (x.g || 0) <= me.g) && all.every((x) => (x.g || 0) <= me.g)) add('En zengin', 'good', `Maçın en çok altını: ${fmtK(me.g)}`);
    }
    // özet veride hasar yoksa: lobi sorgusuyla gelen maç detayı kullanılır
    const pf = !(mine && me && me.dm) && prof && prof.lobby && prof.lobby[g.id] ? prof.lobby[g.id].perf : null;
    if (pf && pf.dm) {
      if (pf.dmTop) add('Hasar lideri', 'good', `Maçın en çok hasarı: ${fmtK(pf.dm)} (takımın %${pf.share}'i)`);
      else if (pf.rank === 1) add('Takımın hasarı', 'good', `Takımda en çok hasar: ${fmtK(pf.dm)} (%${pf.share})`);
      else if (lane && pf.share && pf.share < 12 && mins > 15) add('Düşük hasar', 'bad', `Takım hasarının yalnızca %${pf.share}'i`);
      if (pf.gTop) add('En zengin', 'good', `Maçın en çok altını: ${fmtK(pf.g)}`);
    }
    if (g.d === 0 && g.k + g.a >= 5) add('Hiç ölmedi', 'good', `${g.k}/${g.d}/${g.a}`);
    else if (g.d >= 10) add('Çok öldü', 'bad', `${g.d} ölüm`);
    else if (Number(String(g.ratio).replace(',', '.')) >= 6) add('Temiz KDA', 'good', `${g.ratio} KDA`);
    if (g.k >= 12) add('Katil', 'good', `${g.k} öldürme`);
    if (g.a >= 18) add('Asist makinesi', 'good', `${g.a} asist`);
    if (g.kp != null && g.kp >= 70) add('Her savaşta', 'good', `%${g.kp} kill katılımı`);
    else if (g.kp != null && g.kp <= 25 && mins > 15) add('Savaşlardan uzak', 'bad', `%${g.kp} kill katılımı`);
    if (csm != null && g.roleCode !== 'UTILITY' && mins > 12) {
      if (csm >= 8) add('İyi farm', 'good', `${g.csm} CS/dk`);
      else if (lane && csm < 4.5) add('Zayıf farm', 'bad', `${g.csm} CS/dk`);
    }
    if (mins && mins < 20 && !g.remake) add(g.win ? 'Hızlı galibiyet' : 'Erken bitti', g.win ? 'good' : 'warn', `${g.dur}`);
    return out.slice(0, 4);
  };
  const tname = (pl, side) => `<span class="t2-n ${pl.me ? 'me' : ''} ${isDuo(pl) ? 'duo' : ''}">${side === 'r' ? '' : (isDuo(pl) ? DUO_IC : '')}<span class="t2-t" ${pl.name && !pl.me ? `data-rid="${esc(pl.name)}#${esc(pl.tag)}" title="Profilini aç"` : ''}>${esc(pl.name || pl.champ)}${pl.name && pl.tag ? `<small class="tg">#${esc(pl.tag)}</small>` : ''}</span>${side === 'r' && isDuo(pl) ? DUO_IC : ''}</span>`;
  const teamsBox = (g) => {
    if (!g.teams || g.teams.length < 2) return '';
    const mineI = Math.max(0, g.teams.findIndex((t) => t.players.some((x) => x.me)));
    const A = g.teams[mineI].players; const B = g.teams[mineI ? 0 : 1].players;
    const n = Math.max(A.length, B.length);
    let h = '';
    for (let i = 0; i < n; i++) {
      const a = A[i]; const b = B[i];
      h += `${a ? tname(a, 'l') : '<span></span>'}${a ? img(a.icon, a.champ, 'tpi') : '<span></span>'}<span class="t2-role">${roleIcon((a && a.roleCode) || (b && b.roleCode) || '')}</span>${b ? img(b.icon, b.champ, 'tpi') : '<span></span>'}${b ? tname(b, 'r') : '<span></span>'}`;
    }
    return `<div class="t2">${h}</div>`;
  };
  const games = shown.map((g) => {
    const open = openMatch === g.id;
    const meP = (g.teams || []).flatMap((t) => t.players).find((x) => x.me);
    const tags = matchTags(g);
    const lob = p.lobby && p.lobby[g.id];
    return `<div class="pgw ${open ? 'open' : ''}"><div class="pg2 ${g.remake ? 'rm' : g.win ? 'w' : 'l'}">
      <div class="p2-l">
        <div class="p2-h"><b class="p2-res">${g.remake ? 'Yeniden' : g.win ? 'Zafer' : 'Bozgun'}</b><span>${esc(g.queue)}</span>${g.lp != null ? `<span class="lp ${g.lp > 0 ? 'up' : 'down'}">${g.lp > 0 ? '+' : '−'}${Math.abs(g.lp)} LP</span>` : ''}<span>${esc(g.dur)}</span><span ${g.end ? `data-tip="${esc(fmtWhen(g.end))}"` : ''}>${esc(g.ago)} önce</span>${lob ? `<span class="p2-lob" data-tip="Bu maçtaki ${lob.n} oyuncunun şu anki Tekli/Çiftli rank ortalaması: ${esc(lob.text)}">Lobi ort. ${miniEmblem(lob.tier)}<b class="tier-${esc(lob.tier)}">${esc(lob.div || '')}</b></span>` : (lob === undefined && g.ver && !g.remake ? '<span class="p2-lob muted">Lobi ort. …</span>' : '')}</div>
        <div class="p2-b">
          <div class="p2-c">${img(g.icon, g.champ, 'tic')}<span class="p2-sp">${(g.spells || []).map((x) => `<img src="${esc(x)}" alt="">`).join('')}</span>${meP && meP.ks ? `<span class="p2-ks"><img src="${esc(meP.ks)}" alt=""></span>` : ''}</div>
          <div class="p2-s"><b><span class="kk">${g.k}</span> / <span class="dd">${g.d}</span> / <span class="aa">${g.a}</span></b><span class="muted">${g.ratio} KDA</span></div>
          <div class="p2-s"><b>${g.cs} CS</b><span class="muted">${g.csm} CS/dk</span></div>
          <div class="p2-s"><b>${g.kp != null ? `%${g.kp}` : '–'}</b><span class="muted">Kill kat.</span></div>
          <div class="p2-it">${g.items && g.items.length ? itemsRow(g.items) : ''}</div>
        </div>
        ${tags.length ? `<div class="p2-tags">${tags.map((t) => `<span class="ptag ${t.c}" data-tip="${esc(t.why)}">${esc(t.t)}</span>`).join('')}</div>` : ''}
      </div>
      <div class="p2-r">${teamsBox(g)}</div>
      <button type="button" class="p2-x" data-mid="${esc(g.id)}" title="${open ? 'Detayı kapat' : 'Maç detayı'}" aria-label="Maç detayı"><svg viewBox="0 0 16 16"><path d="${open ? 'M3 10l5-5 5 5' : 'M3 6l5 5 5-5'}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
    </div>${open ? detail(g) : ''}</div>`;
  }).join('');
  // geçmiş sezonlar + duolar
  const past = (p.pastRanks || []).map((r) => `<div class="ps"><span class="ps-s">${esc(r.season)}</span>${miniEmblem(r.tier)}<b class="tier-${esc(r.tier)}">${esc(r.text)}</b><span class="muted">${r.lp} LP</span></div>`).join('');
  const duos = duoList.map((x) => `<tr data-rid="${esc(x.name)}#${esc(x.tag)}" class="duo" title="Profilini aç"><td class="pc-cell">${img(x.icon, x.champ, 'tic')}<div><b>${esc(x.name)}</b><span class="muted">#${esc(x.tag)}</span></div></td>
      <td><b>${x.n}</b> <span class="muted">maç</span></td><td title="${x.w} galibiyet, ${x.n - x.w} mağlubiyet"><div class="bar b2"><i class="${wrCls(x.wr)}" style="width:${x.wr}%"></i></div><span>%${x.wr}</span></td></tr>`).join('');
  // arka plan: geçen sezon bitirdiği rankın rengi, yukarıdan aşağı yumuşakça kaybolur
  const bgTier = ((p.pastRanks && p.pastRanks[0] && p.pastRanks[0].tier) || (p.solo && p.solo.tier) || '').toLowerCase();
  const bgCol = TIER_BG[bgTier];
  return `<div class="pr-wrap" ${bgCol ? `style="--pc:${bgCol}"` : ''}>${accBar(cur)}<div class="pr">
    <div class="pr-head">
      <div class="pr-ic">${img(p.icon, p.name)}${p.level ? `<span>${p.level}</span>` : ''}</div>
      <div><h1>${esc(p.name)}<small>#${esc(p.tag)}</small>${favBtn(p)}${p.live ? `<button class="live-chip" data-watch="1" ${p.liveBusy ? 'disabled' : ''} data-tip="${esc(p.live.queue)} · yaklaşık ${Math.floor((p.live.secs || 0) / 60)}. dakika. Tıkla: maçı Canlı maç ekranında aç"><i></i>${p.liveBusy ? 'AÇILIYOR…' : 'CANLI MAÇTA'}</button>${p.liveErr ? `<span class="upd err">${esc(p.liveErr)}</span>` : ''}` : ''}${p.stale ? '<span class="upd"><span class="dot"></span>güncelleniyor</span>' : p.staleErr ? '<span class="upd err">güncellenemedi · eski veri</span>' : ''}</h1><div class="pr-tags">${tags}</div></div>
      ${favPanel(p)}
    </div>
    ${compareBox(p)}${lastMatchBar(p, matchTags)}${streakBar(p)}
    <div class="pr-grid">
      <section class="pr-box"><h3>Dereceli</h3>${rankBox(p.solo, 'Tekli/Çiftli', true)}${peakBox(p)}${mmrBox(p)}${rankBox(p.flex, 'Esnek', false)}
        ${past ? `<h3 class="pr-sub">Geçmiş sezonlar <span class="muted">(sezon sonu)</span></h3><div class="ps-list">${past}</div>` : ''}
        ${mast ? `<h3 class="pr-sub">En yüksek ustalık</h3><div class="mst-list">${mast}</div>` : ''}</section>
      ${sumCard(p)}
      <section class="pr-box"><h3>Şampiyonlar <span class="muted">${useSeason ? '(Tekli/Çiftli · bu sezon)' : `(son ${p.total} maç)`}</span></h3>
        <table class="pt"><tr><th>Şampiyon</th><th>Oynadığı</th><th>Kazanma</th></tr>${champs || '<tr><td colspan="3" class="muted">Maç yok</td></tr>'}</table></section>
      <div class="pr-col">
      <section class="pr-box"><h3 class="pg-h">Roller ${sideNote}${sideBar}</h3>
        <table class="pt"><tr><th>Rol</th><th>Oynadığı</th><th>Kazanma</th></tr>${roles || '<tr><td colspan="3" class="muted">Bilgi yok</td></tr>'}</table></section>
      <section class="pr-box"><h3 class="pg-h">Birlikte oynadıkları ${sideNote}${sideBar}</h3>
        ${duos ? `<table class="pt"><tr><th>Oyuncu</th><th>Birlikte</th><th>Kazanma</th></tr>${duos}</table>` : `<div class="muted">${p.hasTeams ? (sideF === 'solo' ? 'Tekli/Çiftli maçlarda aynı kişiyle iki kez oynamamış.' : 'Son maçlarda aynı kişiyle iki kez oynamamış.') : 'Takım bilgisi yok.'}</div>`}</section>
      </div>
    </div>
    <div class="pr-row2">${lpChart(p)}${laneBox(p)}${heatBox(p)}</div>
    ${insightBox(p)}
    <section class="pr-box"><h3 class="pg-h">Maç geçmişi ${filterBar}</h3><div class="pg-list">${games || '<div class="muted">Bu filtrede maç yok.</div>'}</div>${p.more || moreLoading ? `<div class="pg-more">${moreLoading ? '<span class="dot"></span>Daha eski maçlar yükleniyor…' : moreErr ? `${esc(moreErr)} <button data-more="1">Tekrar dene</button>` : '<button data-more="1">Daha eski maçları yükle</button>'}</div>` : (p.recent.length > 20 ? `<div class="pg-more muted">Tüm maçlar yüklendi (${p.recent.length})</div>` : '')}</section>
  </div></div>`;
}

let lastView = '';
// Ekranı baştan çizmek yerine yalnızca değişen kısımları güncelle (titreme ve efektlerin tekrar oynaması olmasın)
function morph(root, html) {
  if (!root.firstChild) { root.innerHTML = html; return; }
  const t = document.createElement('template');
  t.innerHTML = html;
  morphChildren(root, t.content);
}
function morphChildren(a, b) {
  const an = [...a.childNodes];
  const bn = [...b.childNodes];
  for (let i = 0; i < bn.length; i++) {
    if (i < an.length) morphNode(an[i], bn[i]);
    else a.appendChild(bn[i]);
  }
  for (let i = bn.length; i < an.length; i++) an[i].remove();
}
function morphNode(a, b) {
  if (a.nodeType !== b.nodeType || a.nodeName !== b.nodeName) { a.replaceWith(b); return; }
  if (a.nodeType !== 1) { if (a.nodeValue !== b.nodeValue) a.nodeValue = b.nodeValue; return; }
  // farklı maç/oyuncu satırı aynı yere geldiyse içini zorlamadan değiştir
  if ((a.dataset.mid || b.dataset.mid) && a.dataset.mid !== b.dataset.mid) { a.replaceWith(b); return; }
  for (const at of [...a.attributes]) if (!b.hasAttribute(at.name)) a.removeAttribute(at.name);
  for (const at of [...b.attributes]) if (a.getAttribute(at.name) !== at.value) a.setAttribute(at.name, at.value);
  if (a.nodeName === 'INPUT') {
    if (a.checked !== b.checked) a.checked = b.checked;
    if (a.type !== 'checkbox' && a.type !== 'radio' && document.activeElement !== a && a.value !== b.value) a.value = b.value;
  }
  if (a.nodeName === 'SELECT' || a.nodeName === 'TEXTAREA') { a.replaceWith(b); return; }
  morphChildren(a, b);
}
// ---------------- OTP: şampiyonun en iyi oyuncuları ve buildleri ----------------
const OTP_REGIONS = [['tr1', 'TR'], ['euw1', 'EUW'], ['kr', 'KR'], ['world', 'Dünya']];
const otp = { champs: null, champ: null, region: 'tr1', q: '', list: null, loading: false, open: '', builds: {}, live: {}, msg: {}, shown: 25 };
const otpRid = (p) => `${p.name}#${p.tag}@${p.region}`;
async function otpInit() {
  if (otp.champs) return;
  otp.champs = [];
  try { otp.champs = (await window.hud.otpChamps()) || []; } catch (_) {}
  otp.noChamps = !otp.champs.length;
  renderApp();
}
async function otpLoad() {
  if (!otp.champ) return;
  const key = `${otp.champ.key}:${otp.region}`;
  otp.loading = true; otp.list = null; otp.open = ''; otp.shown = 25; otp.key = key; renderApp();
  let r = null;
  try { r = await window.hud.otpList({ champKey: otp.champ.key, region: otp.region }); } catch (_) {}
  if (otp.key !== key) return;
  otp.loading = false; otp.list = r && r.players ? r.players : []; otp.err = r && r.error ? r.error : '';
  renderApp();
  // ilk 10 oyuncunun buildi ve canlı maç durumu arka planda gelir
  for (const p of otp.list.slice(0, 6)) { if (otp.key !== key) return; await otpBuild(p); }
  for (const p of otp.list.slice(0, 6)) {
    if (otp.key !== key) return;
    try { const g = await window.hud.liveGame({ name: p.name, tag: p.tag, region: p.region }); if (g) { otp.live[otpRid(p)] = true; if (tab === 'otp') renderApp(); } } catch (_) {}
  }
}
async function otpBuild(p) {
  const k = `${otpRid(p)}:${otp.champ.key}`;
  if (otp.builds[k]) return;
  otp.builds[k] = 'loading';
  let b = null;
  try { b = await window.hud.otpBuild({ name: p.name, tag: p.tag, region: p.region, champKey: otp.champ.key }); } catch (_) {}
  otp.builds[k] = b && !b.error ? b : { error: (b && b.error) || 'Build alınamadı.' };
  if (tab === 'otp') renderApp();
}
async function otpApply(p, overwrite) {
  const k = otpRid(p);
  otp.msg[k] = { busy: true }; renderApp();
  let r = null;
  try { r = await window.hud.otpApply({ name: p.name, tag: p.tag, region: p.region, champKey: otp.champ.key, overwrite: !!overwrite }); } catch (_) {}
  otp.msg[k] = !r ? { err: 'Aktarılamadı.' } : r.needOverwrite ? { ask: r.currentName } : r.error ? { err: r.error } : { ok: r.msg || 'Aktarıldı' };
  renderApp();
  if (!otp.msg[k].ask) setTimeout(() => { delete otp.msg[k]; if (tab === 'otp') renderApp(); }, 6000);
}
function otpBuildCell(b) {
  if (!b || b === 'loading') return b ? '<span class="muted"><span class="dot"></span>yükleniyor…</span>' : '<button class="otp-ld" data-otpbuild="1">Buildi göster</button>';
  if (b.error) return `<span class="muted">${esc(b.error)}</span>`;
  if (!b.n) return '<span class="muted">Bu sezon dereceli maçı yok</span>';
  const ks = b.perks[0];
  return `${ks ? `<img class="o-ks" src="${esc(ks.icon || '')}" alt="" data-tip="${esc(ks.name)}">` : ''}${b.spells.map((u) => `<img class="o-sp" src="${esc(u)}" alt="">`).join('')}<i></i>${b.items.map((x) => `<img class="o-it" src="${esc(x.icon || '')}" alt="" data-tip="${esc(x.name)} · maçlarının %${x.pct}'inde">`).join('')}`;
}
function renderOtp() {
  if (!otp.champs) { setTimeout(otpInit, 0); return '<div class="a-empty"><span class="dot"></span>Şampiyonlar yükleniyor…</div>'; }
  if (otp.noChamps) return '<div class="a-empty">Şampiyon listesi alınamadı. İnternet bağlantını kontrol edip <button class="otp-ld" data-otpretry="1">tekrar dene</button></div>';
  const q = otp.q.trim().toLocaleLowerCase('tr');
  const grid = otp.champs.filter((c) => !q || c.name.toLocaleLowerCase('tr').includes(q)).map((c) => `<button class="o-cg ${otp.champ && otp.champ.key === c.key ? 'on' : ''}" data-otpchamp="${esc(c.key)}">${img(c.icon, c.name, 'tic')}<small>${esc(c.name)}</small></button>`).join('');
  const left = `<section class="pr-box o-left"><h3>Şampiyon seç</h3><input id="oq" placeholder="Şampiyon ara" value="${esc(otp.q)}" spellcheck="false"><div class="o-grid">${grid || '<span class="muted">Sonuç yok.</span>'}</div></section>`;
  if (!otp.champ) return `<div class="otp">${left}<section class="pr-box o-right"><div class="a-empty">Soldan bir şampiyon seç: o şampiyonla en yüksek ranktaki oyuncuları ve buildlerini gör.</div></section></div>`;
  const regs = `<div class="mf">${OTP_REGIONS.map(([k, l]) => `<button class="${otp.region === k ? 'on' : ''}" data-otpreg="${k}">${l}</button>`).join('')}</div>`;
  const head = `<div class="o-hd">${img(otp.champ.icon, otp.champ.name, 'tic')}<div><h2>${esc(otp.champ.name)} OTP'leri</h2><p class="muted">Bu şampiyonla en yüksek ranktaki oyuncular · Tekli/Çiftli · veri: u.gg</p></div>${regs}</div>`;
  let body;
  if (otp.loading || !otp.list) body = '<div class="a-empty"><span class="dot"></span>Oyuncular yükleniyor…</div>';
  else if (!otp.list.length) body = `<div class="a-empty">${esc(otp.err || 'Bu sunucuda liste yok.')}</div>`;
  else {
    const rows = otp.list.slice(0, otp.shown).map((p, i) => {
      const rid = otpRid(p); const b = otp.builds[`${rid}:${otp.champ.key}`]; const open = otp.open === rid; const m = otp.msg[rid];
      const reg = (OTP_REGIONS.find((x) => x[0] === p.region) || [])[1] || p.region.replace(/\d+$/, '').toUpperCase();
      const ex = open && b && b !== 'loading' && !b.error && b.n ? `<tr class="o-exp"><td colspan="7"><div class="o-ex">
          <div><h4>Rünler <span>bu şampiyonla son ${b.n} maçında en çok kullandığı</span></h4><div class="o-rn">${b.perks.map((x, j) => `${j === 4 ? '<i></i>' : ''}<img class="${j === 0 ? 'o-ks' : 'o-r1'}" src="${esc(x.icon || '')}" alt="" data-tip="${esc(x.name)}">`).join('')}</div></div>
          ${b.ref && b.ref.order.length >= 3 ? `<div><h4>Eşya sırası <span>son ${b.ref.win ? 'galibiyetinden' : 'maçından'}</span></h4><div class="o-path">${b.ref.start.length ? `${b.ref.start.map((x) => `<img class="o-it sm" src="${esc(x.icon || '')}" alt="" data-tip="${esc(x.name)}">`).join('')}<b>›</b>` : ''}${b.ref.order.map((x) => `<img class="o-it" src="${esc(x.icon || '')}" alt="" data-tip="${esc(x.name)}">`).join('<b>›</b>')}</div></div>` : ''}
          <div><h4>En çok aldığı eşyalar</h4><div class="o-its">${b.items.map((x) => `<span><img class="o-it" src="${esc(x.icon || '')}" alt="" data-tip="${esc(x.name)}"><small>%${x.pct}</small></span>`).join('')}</div></div>
          ${b.ref && b.ref.prio.length ? `<div><h4>Yetenek önceliği</h4><div class="o-sk">${b.ref.prio.map((k) => `<b>${k}</b>`).join('<i>›</i>')}</div>${b.ref.skillPath.length ? `<div class="o-skp" data-tip="İlk seviyelerde aldığı yetenekler">${b.ref.skillPath.slice(0, 6).map((x) => 'QWER'[x - 1]).join(' ')}</div>` : ''}</div>` : ''}
          <div><h4>Büyüler</h4><div>${b.spells.map((u) => `<img class="o-it" src="${esc(u)}" alt="">`).join('')}</div></div>
          ${b.wr != null ? `<div class="o-st"><h4>Bu rünlerle</h4><b class="wr ${b.wr >= 60 ? 'hi' : b.wr > 50 ? 'up' : 'down'}">%${b.wr}</b><span class="muted">${b.pn} maç</span></div>` : ''}
        </div></td></tr>` : '';
      return `<tr class="${open ? 'open' : ''}" data-otprow="${i}"><td class="m-i">${i + 1}</td>
        <td><div class="o-pl">${img(p.icon, p.name, 'o-av')}<div><b>${esc(p.name)}<small class="tg">#${esc(p.tag)}</small></b><span class="muted">${esc(reg)}${otp.live[rid] ? ' · <em class="o-live">CANLI MAÇTA</em>' : ''}</span></div></div></td>
        <td><b class="tier-${esc(p.tierLc)}">${esc(p.rankText)}</b><span class="muted">${p.lp.toLocaleString('tr-TR')} LP</span></td>
        <td>${p.wr != null ? `<b class="wr ${p.wr >= 60 ? 'hi' : p.wr > 50 ? 'up' : 'down'}">%${p.wr}</b>` : '–'}<span class="muted">${p.games} maç</span></td>
        <td class="o-bd">${otpBuildCell(b)}</td>
        <td class="o-act">${m && m.ask ? `<span class="muted">Rün sayfan dolu. "${esc(m.ask)}" üzerine yazılsın mı?</span><button class="pri" data-otpapply="over">Yaz</button><button data-otpcancel="1">Vazgeç</button>`
          : m && m.busy ? '<span class="muted"><span class="dot"></span>aktarılıyor…</span>' : m && (m.ok || m.err) ? `<span class="${m.err ? 'o-err' : 'o-ok'}">${esc(m.ok || m.err)}</span>`
            : `<button class="pri" data-otpapply="1" data-tip="Rünlerini ve eşyalarını HMC sayfası ve HMC eşya seti olarak istemcine yükler">Aktar</button><button data-otpprof="1">Profil</button>`}</td>
        <td class="o-chev">${open ? '▴' : '▾'}</td></tr>${ex}`;
    }).join('');
    body = `<table class="o-t"><tr><th>#</th><th>Oyuncu</th><th>Rank</th><th>${esc(otp.champ.name)} ile</th><th>Bu oyuncunun buildi</th><th></th><th></th></tr>${rows}</table>
      ${otp.list.length > otp.shown ? `<button class="o-more" data-otpmore="1">Daha fazla göster (${otp.list.length - otp.shown})</button>` : ''}
      <div class="muted o-note">Aktar, oyuncunun rünlerini "HMC" rün sayfasına ve eşyalarını "HMC" eşya setine yükler; kendi sayfalarına dokunmaz. Rün parçaları, eşya ve yetenek sırası oyuncunun o rünlerle oynadığı son maçtan alınır.</div>`;
  }
  return `<div class="otp">${left}<section class="pr-box o-right">${head}${body}</section></div>`;
}
// ---------------- Meta (tier list) ----------------
let meta = null; let metaLoading = false; let metaRole = 'ALL'; let metaRank = 'emerald_plus'; let metaQ = ''; let metaSort = 'sc';
const META_RANKS = [['emerald_plus', 'Zümrüt+'], ['platinum_plus', 'Platin+'], ['diamond_plus', 'Elmas+'], ['master_plus', 'Ustalık+'], ['overall', 'Tüm ranklar']];
const META_ROLES = [['ALL', 'Tümü'], ['TOP', 'Üst'], ['JUNGLE', 'Orman'], ['MIDDLE', 'Orta'], ['BOTTOM', 'Nişancı'], ['UTILITY', 'Destek']];
async function loadMeta() {
  if (metaLoading) return;
  metaLoading = true; renderApp();
  try { meta = await window.hud.metaTier({ rank: metaRank }); } catch (_) { meta = { error: 'Meta verisi alınamadı.' }; }
  metaLoading = false; renderApp();
}
function renderMeta() {
  if (!meta && !metaLoading) { setTimeout(loadMeta, 0); }
  const bar = `<div class="mt-bar"><div class="mf">${META_ROLES.map(([k, l]) => `<button class="${metaRole === k ? 'on' : ''}" data-mrole="${k}">${k !== 'ALL' ? roleIcon(k) : ''}${l}</button>`).join('')}</div>
    <select id="mrank" title="Rank">${META_RANKS.map(([k, l]) => `<option value="${k}" ${metaRank === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
    <input id="mq" placeholder="Şampiyon ara" value="${esc(metaQ)}" spellcheck="false"></div>`;
  const head = `<div class="meta-h"><h2>Meta <span class="muted">${meta && meta.patch ? `Yama ${esc(meta.patch)} · ` : ''}Tekli/Çiftli · dünya geneli</span></h2><span class="muted meta-src">Veri: u.gg · kademe, kazanma ve seçilme oranından hesaplanır</span></div>`;
  if (metaLoading && !meta) return `<div class="meta">${head}${bar}<div class="a-empty"><span class="dot"></span>Meta yükleniyor…</div></div>`;
  if (!meta || meta.error) return `<div class="meta">${head}${bar}<div class="a-empty">${esc((meta && meta.error) || 'Meta yükleniyor…')}</div></div>`;
  const q = metaQ.trim().toLocaleLowerCase('tr');
  let rows = meta.rows.filter((r) => (metaRole === 'ALL' || r.role === metaRole) && (!q || r.name.toLocaleLowerCase('tr').includes(q)));
  const key = metaSort;
  rows = rows.slice().sort((a, b) => (key === 'name' ? a.name.localeCompare(b.name, 'tr') : b[key] - a[key]));
  const th = (k, l) => `<th data-msort="${k}" class="${metaSort === k ? 'on' : ''}">${l}${metaSort === k ? ' ▾' : ''}</th>`;
  const body = rows.map((r, i) => `<tr><td class="m-i">${i + 1}</td><td><span class="tierb t-${r.tier.replace('+', 'p')}">${r.tier}</span></td>
      <td class="m-c" data-metaotp="${esc(r.c)}" data-tip="${esc(r.name)} OTP'lerini ve buildlerini aç">${img(r.icon, r.name, 'tic')}<b>${esc(r.name)}</b></td><td class="m-r">${roleIcon(r.role)}<span>${esc((META_ROLES.find((x) => x[0] === r.role) || [])[1] || '')}</span></td>
      <td><b class="wr ${wrCls(Math.round(r.wr))}">%${String(r.wr).replace('.', ',')}</b></td><td>%${String(r.pick).replace('.', ',')}</td><td>${r.ban != null ? '%' + String(r.ban).replace('.', ',') : '–'}</td><td>${String(r.kda).replace('.', ',')}</td><td class="muted">${r.n.toLocaleString('tr-TR')}</td>
      <td class="m-w">${r.worst.map((w) => img(w.icon, w.name, 'tpi')).join('')}</td></tr>`).join('');
  return `<div class="meta">${head}${bar}${metaLoading ? '<div class="muted meta-l"><span class="dot"></span>Yenileniyor…</div>' : ''}
    <table class="meta-t"><tr><th>#</th>${th('sc', 'Kademe')}${th('name', 'Şampiyon')}<th>Rol</th>${th('wr', 'Kazanma')}${th('pick', 'Seçilme')}${th('ban', 'Yasaklanma')}${th('kda', 'KDA')}${th('n', 'Maç')}<th>Zorlandıkları</th></tr>${body || '<tr><td colspan="10" class="muted">Sonuç yok.</td></tr>'}</table></div>`;
}
function renderApp() {
  cancelCount();
  const html = tab === 'profil' ? renderProfile() : tab === 'meta' ? renderMeta() : tab === 'otp' ? renderOtp() : renderCS();
  if (html === lastView) return; // değişmeyen ekranı yeniden çizme (titreme olmasın)
  lastView = html;
  morph(view, html);
  if (tab === 'profil' && typeof checkMore === 'function') setTimeout(checkMore, 0);
}

// ---- maç geçmişi: aşağı kaydırdıkça daha eski maçlar ----
var moreLoading = false;
var moreErr = '';
async function loadMore() {
  if (moreLoading || !prof || !prof.more || tab !== 'profil') return;
  const forProf = prof;
  moreLoading = true; moreErr = '';
  renderApp();
  let r = null;
  try { r = await window.hud.moreMatches(forProf.more); } catch (_) { r = { error: 'Eski maçlar alınamadı.' }; }
  moreLoading = false;
  if (prof !== forProf) return;
  if (r && r.error) moreErr = r.error;
  else if (r) {
    const seen = new Set(prof.recent.map((g) => g.id));
    prof.recent.push(...(r.recent || []).filter((g) => !seen.has(g.id)));
    prof.more = r.more || null;
    setTimeout(() => loadLobby(prof), 200);
  }
  renderApp();
  setTimeout(checkMore, 50);
}
function checkMore() {
  if (moreErr || !prof || !prof.more || tab !== 'profil') return;
  if (view.scrollTop + view.clientHeight >= view.scrollHeight - 500) loadMore();
}
view.addEventListener('scroll', checkMore, { passive: true });

const backStack = [];
function updateBack() { const b = document.getElementById('back'); if (b) b.disabled = !backStack.length; }
function goBack() { if (!backStack.length) return; search(backStack.pop(), true); }
async function search(q, fromBack) {
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  if (!fromBack && prof && !prof.error && profQuery !== undefined && !same(profQuery, q)) { backStack.push(profQuery); if (backStack.length > 30) backStack.shift(); }
  updateBack();
  profQuery = q;
  moreLoading = false; moreErr = '';
  profLoading = true;
  const seq = ++searchSeq;
  setTab('profil');
  // 1) daha önce açıldıysa diskteki kopya anında gösterilir
  let cached = null;
  try { cached = window.hud.cachedProfile ? await window.hud.cachedProfile(q) : null; } catch (_) {}
  if (seq !== searchSeq) return;
  if (cached && cached.name) {
    prof = cached;
    if (prof.accounts) accounts = prof.accounts;
    profLoading = false;
    renderApp();
    fx('fx-enter', 1600);
    countUp(view.querySelector('.sr-in b.wr'), prof.wr || 0, 800, '%');
  }
  // 2) güncel veri
  let fresh = null;
  try { fresh = await window.hud.searchProfile(q); } catch (e) { fresh = { error: 'Profil alınamadı.' }; }
  if (seq !== searchSeq) return;
  profLoading = false;
  if (fresh && fresh.error && cached && cached.name) { prof.stale = false; prof.staleErr = true; if (fresh.accounts) accounts = fresh.accounts; lastView = ''; renderApp(); }
  else {
    // ekler gelene kadar eski kopyadaki geçmiş sezon / zirve / sezon şampiyonları görünmeye devam etsin
    if (cached && cached.name && fresh && fresh.extrasPending) for (const k of ['pastRanks', 'peakInfo', 'seasonChamps', 'seasonMaxN']) if (cached[k] && !(fresh[k] && (fresh[k].length || fresh[k].season || fresh[k].all))) fresh[k] = cached[k];
    prof = fresh;
    if (prof && prof.accounts) accounts = prof.accounts;
    renderApp();
    if (!(cached && cached.name) && prof && prof.name) { fx('fx-enter', 1600); countUp(view.querySelector('.sr-in b.wr'), prof.wr || 0, 800, '%'); }
  }
  if (prof && prof.name && !prof.error && !prof.staleErr) {
    const p = prof;
    loadMmr(p);
    loadLive(p);
    setTimeout(() => loadLobby(p), 1200);
    // 3) yavaş ekler: op.gg ve sezon şampiyonları
    if (p.extrasPending && window.hud.profileExtras) {
      window.hud.profileExtras({ name: p.name, tag: p.tag, region: p.region || curRegion(p) }).then((x) => {
        if (prof !== p) return;
        p.extrasPending = false;
        if (x) {
          for (const k of ['pastRanks', 'peakInfo', 'seasonChamps', 'seasonMaxN', 'tags']) if (x[k] !== undefined) p[k] = x[k];
          const lpById = {}; for (const g of x.recent || []) lpById[g.id] = g.lp;
          for (const g of p.recent) if (g.lp == null && lpById[g.id] != null) g.lp = lpById[g.id];
        }
        renderApp();
        loadChampRanks(p);
      }).catch(() => { p.extrasPending = false; });
    } else loadChampRanks(p);
  }
}
let searchSeq = 0;

// ---- arama: sunucu seçimi + yazarken öneriler (u.gg, Porofessor gibi) ----
const qEl = document.getElementById('q');
const qtEl = document.getElementById('qt');
function qParts() {
  const raw = qEl.value;
  const i = raw.indexOf('#');
  const name = (i >= 0 ? raw.slice(0, i) : raw).trim();
  const tag = ((i >= 0 ? raw.slice(i + 1) : '') + qtEl.value).replace(/#/g, '').trim();
  return { name, tag };
}
const fullQ = () => { const p = qParts(); return p.name + (p.tag ? `#${p.tag}` : ''); };
// isim kutusundaki "#" etiketi ayrı kutuya taşı
function splitTag() {
  const i = qEl.value.indexOf('#');
  if (i < 0) return false;
  qtEl.value = (qEl.value.slice(i + 1) + qtEl.value).replace(/#/g, '').slice(0, 5);
  qEl.value = qEl.value.slice(0, i);
  qtEl.focus();
  try { qtEl.setSelectionRange(qtEl.value.length, qtEl.value.length); } catch (_) {}
  return true;
}
const suggEl = document.getElementById('sugg');
const regEl = document.getElementById('region');
let selRegion = 'tr1';
try { selRegion = localStorage.getItem('hmc-sunucu') || selRegion; } catch (_) {}
regEl.innerHTML = REGIONS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
regEl.value = selRegion;
if (window.hud && window.hud.defaultRegion) window.hud.defaultRegion().then((r) => { let saved = null; try { saved = localStorage.getItem('hmc-sunucu'); } catch (_) {} if (!saved && r) { selRegion = r; regEl.value = r; } });
regEl.addEventListener('change', () => { selRegion = regEl.value; try { localStorage.setItem('hmc-sunucu', selRegion); } catch (_) {} suggest(fullQ()); });
let suggList = [];
let suggSel = -1;
let suggTimer = null;
let suggSeq = 0;
let recentSearches = [];
try { recentSearches = JSON.parse(localStorage.getItem('hmc-sonaramalar') || '[]'); } catch (_) {}
function rememberSearch(a) {
  recentSearches = [a, ...recentSearches.filter((x) => accK(x) !== accK(a))].slice(0, 8);
  try { localStorage.setItem('hmc-sonaramalar', JSON.stringify(recentSearches)); } catch (_) {}
}
function hideSugg() { suggEl.hidden = true; suggSel = -1; }
function drawSugg() {
  if (!suggList.length) { hideSugg(); return; }
  suggEl.innerHTML = suggList.map((x, i) => `<div class="sg ${i === suggSel ? 'on' : ''}" data-sg="${i}">
      ${x.iconUrl ? `<img src="${esc(x.iconUrl)}" alt="">` : `<span class="sg-k">${x.kind === 'hesap' ? '★' : '↺'}</span>`}
      <div class="sg-n"><b>${esc(x.name)}</b><small>#${esc(x.tag)}${x.level ? ` · ${x.level}. seviye` : ''}${x.kind === 'hesap' ? ' · hesabın' : x.kind === 'son' ? ' · son arama' : ''}</small></div>
      ${x.tier ? `<span class="sg-r">${miniEmblem(x.tier.toLowerCase())}<span class="tier-${esc(x.tier.toLowerCase())}">${esc(x.tierText || '')}</span></span>` : `<span class="sg-reg">${esc(regLabel(x.region || selRegion))}</span>`}
      ${x.kind === 'son' ? `<button type="button" class="sg-del" data-sgdel="${i}" title="Geçmişten sil" aria-label="Geçmişten sil">×</button>` : ''}
    </div>`).join('');
  suggEl.hidden = false;
}
function localMatches(text) {
  const t = text.toLowerCase();
  const own = accounts.list.filter((a) => !t || `${a.name}#${a.tag}`.toLowerCase().includes(t)).map((a) => ({ ...a, kind: 'hesap' }));
  const rec = recentSearches.filter((a) => (!t || `${a.name}#${a.tag}`.toLowerCase().includes(t)) && !own.some((o) => accK(o) === accK(a))).map((a) => ({ ...a, kind: 'son' }));
  return [...own, ...rec].slice(0, 5);
}
function suggest(text) {
  const t = String(text || '').trim();
  clearTimeout(suggTimer);
  suggList = localMatches(t);
  suggSel = -1;
  drawSugg();
  const name = t.split('#')[0].trim();
  if (name.length < 2 || !window.hud || !window.hud.suggest) return;
  const seq = ++suggSeq;
  suggTimer = setTimeout(async () => {
    const res = await window.hud.suggest({ q: name, region: selRegion }).catch(() => []);
    if (seq !== suggSeq || (document.activeElement !== qEl && document.activeElement !== qtEl)) return;
    const loc = localMatches(t);
    const seen = new Set(loc.map(accK));
    const tg = (t.split('#')[1] || '').trim().toLowerCase();
    const nm = name.toLowerCase();
    const score = (x) => (x.name.toLowerCase() === nm ? 0 : x.name.toLowerCase().startsWith(nm) ? 1 : 2);
    let remote = res.filter((x) => !seen.has(accK(x)) && (!tg || String(x.tag).toLowerCase().startsWith(tg)));
    remote = remote.map((x, i) => ({ x, i })).sort((a, b) => score(a.x) - score(b.x) || a.i - b.i).map((o) => o.x);
    suggList = [...loc, ...remote.map((x) => ({ ...x, region: selRegion, kind: 'ugg' }))].slice(0, 10);
    // tam eşleşen tek oyuncu varsa onu seçili getir (Enter ile açılsın)
    suggSel = tg ? suggList.findIndex((x) => x.name.toLowerCase() === nm && String(x.tag).toLowerCase() === tg) : -1;
    drawSugg();
  }, 220);
}
function pickSugg(i) {
  const x = suggList[i];
  if (!x) return;
  hideSugg();
  qEl.value = x.name;
  qtEl.value = x.tag;
  const a = { name: x.name, tag: x.tag, region: x.region || selRegion };
  rememberSearch(a);
  search(a);
}
qEl.addEventListener('input', () => {
  // "İsim#TAG" yazılır ya da yapıştırılırsa etiket kendi kutusuna geçer
  splitTag();
  suggest(fullQ());
});
qtEl.addEventListener('input', () => { qtEl.value = qtEl.value.replace(/#/g, ''); suggest(fullQ()); });
for (const el of [qEl, qtEl]) {
  el.addEventListener('focus', () => suggest(fullQ()));
  el.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== qEl && document.activeElement !== qtEl) hideSugg(); }, 150));
  el.addEventListener('keydown', suggKeys);
}
qtEl.addEventListener('keydown', (e) => { if (e.key === 'Backspace' && !qtEl.value) { e.preventDefault(); qEl.focus(); } });
// "#" tuşu (Türkçe klavyede AltGr+3) isim kutusunda basılınca doğrudan etiket kutusuna geç
qEl.addEventListener('keydown', (e) => { if (e.key === '#') { e.preventDefault(); qtEl.focus(); try { qtEl.select(); } catch (_) {} } });
qEl.addEventListener('keyup', () => { if (splitTag()) suggest(fullQ()); });
qEl.addEventListener('paste', () => setTimeout(() => { if (splitTag()) suggest(fullQ()); }, 0));
document.querySelector('.q-box').addEventListener('mousedown', (e) => { if (e.target.classList.contains('q-box') || e.target.classList.contains('q-hash')) { e.preventDefault(); (e.target.classList.contains('q-hash') ? qtEl : qEl).focus(); } });
function suggKeys(e) {
  if (suggEl.hidden || !suggList.length) return;
  if (e.key === 'ArrowDown') { e.preventDefault(); suggSel = (suggSel + 1) % suggList.length; drawSugg(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); suggSel = (suggSel - 1 + suggList.length) % suggList.length; drawSugg(); }
  else if (e.key === 'Escape') hideSugg();
  else if (e.key === 'Enter' && suggSel >= 0) { e.preventDefault(); pickSugg(suggSel); }
}
suggEl.addEventListener('mousedown', (e) => {
  const del = e.target.closest('[data-sgdel]');
  if (del) {
    e.preventDefault(); e.stopPropagation();
    const x = suggList[Number(del.dataset.sgdel)];
    if (x) {
      recentSearches = recentSearches.filter((a) => accK(a) !== accK(x));
      try { localStorage.setItem('hmc-sonaramalar', JSON.stringify(recentSearches)); } catch (_) {}
      suggList = suggList.filter((y) => y !== x);
      suggSel = -1;
      drawSugg();
    }
    return;
  }
  const r = e.target.closest('[data-sg]'); if (r) { e.preventDefault(); pickSugg(Number(r.dataset.sg)); } });

document.getElementById('search').addEventListener('submit', (e) => {
  e.preventDefault();
  splitTag();
  const { name, tag } = qParts();
  if (!name) return;
  if (!tag) { if (suggList.length) pickSugg(0); else { qtEl.focus(); qtEl.classList.add('need'); setTimeout(() => qtEl.classList.remove('need'), 1200); } return; }
  hideSugg();
  const a = { name, tag, region: selRegion };
  rememberSearch(a);
  search(a);
});
document.getElementById('me').addEventListener('click', () => search(''));
document.getElementById('back').addEventListener('click', goBack);
window.addEventListener('mouseup', (e) => { if (e.button === 3) { e.preventDefault(); goBack(); } });
window.addEventListener('keydown', (e) => { if (e.altKey && e.key === 'ArrowLeft') { e.preventDefault(); goBack(); } });
updateBack();
for (const b of document.querySelectorAll('.a-tab')) b.addEventListener('click', () => setTab(b.dataset.tab));
// karttaki oyuncuya tıklayınca profilini aç
view.addEventListener('submit', async (e) => {
  if (e.target.id !== 'acc-form') return;
  e.preventDefault();
  const f = new FormData(e.target);
  const rid = String(f.get('rid') || '').trim();
  const i = rid.lastIndexOf('#');
  if (i < 1) { accMsg = 'İsim#TAG biçiminde yaz (örnek: HMC#TR1).'; renderApp(); return; }
  const a = { name: rid.slice(0, i).trim(), tag: rid.slice(i + 1).trim(), region: f.get('region') };
  accMsg = '';
  accForm = false;
  accounts = await window.hud.accounts.add(a);
  search(a);
});
view.addEventListener('click', async (e) => {
  const ac = e.target.closest('[data-acc]');
  if (ac) { const a = accounts.list.find((x) => accK(x) === ac.dataset.acc); if (a) search(a); return; }
  if (e.target.closest('[data-accadd]')) { accForm = true; accMsg = ''; renderApp(); const inp = view.querySelector('#acc-form input'); if (inp) inp.focus(); return; }
  if (e.target.closest('[data-accclose]')) { accForm = false; renderApp(); return; }
  const dl = e.target.closest('[data-accdel]');
  if (dl) { accounts = await window.hud.accounts.remove(dl.dataset.accdel); renderApp(); return; }
  const mn = e.target.closest('[data-accmain]');
  if (mn) { accounts = await window.hud.accounts.main(mn.dataset.accmain); renderApp(); return; }
  if (e.target.closest('[data-more]')) { moreErr = ''; loadMore(); return; }
  const fdel = e.target.closest('[data-favdel]');
  if (fdel) { e.stopPropagation(); favs = favs.filter((x) => favKey(x) !== fdel.dataset.favdel); saveFavs(); lastView = ''; renderApp(); return; }
  if (e.target.closest('[data-fav]') && prof && prof.name) {
    const k = favKey(prof);
    if (favs.some((x) => favKey(x) === k)) favs = favs.filter((x) => favKey(x) !== k);
    else favs = [favInfo(prof), ...favs].slice(0, 12);
    saveFavs(); lastView = ''; renderApp(); return;
  }
  const fgo = e.target.closest('[data-favgo]');
  if (fgo) { const t = fgo.dataset.favgo; const i = t.lastIndexOf('#'); search({ name: t.slice(0, i), tag: t.slice(i + 1), region: fgo.dataset.favreg || selRegion }); return; }
  if (e.target.closest('[data-insmore]')) { loadMore(); return; }
  if (e.target.closest('[data-wk]')) { ins.card = !ins.card; ins.cardMsg = ''; renderApp(); return; }
  if (e.target.closest('[data-lg]')) { if (ins.league) { ins.league = null; renderApp(); } else leagueLoad(prof); return; }
  if (e.target.closest('[data-wksave]')) { const el = document.getElementById('wkcard'); if (el) { const r = el.getBoundingClientRect(); window.hud.capture({ x: r.left, y: r.top, w: r.width, h: r.height, name: `haftalik-${prof.name}`, show: true }).then((x) => { ins.cardMsg = x && x.ok ? 'Panoya kopyalandı ve Resimler\\HMC Draft klasörüne kaydedildi.' : (x && x.error) || 'Kaydedilemedi.'; renderApp(); }).catch(() => {}); } return; }
  if (e.target.closest('[data-cmp]')) { cmp.open = !cmp.open; if (!cmp.open) { cmp.b = null; cmp.err = ''; cmp.key = ''; } renderApp(); if (cmp.open) { const i = document.getElementById('cmpq'); if (i) i.focus(); } return; }
  const cq = e.target.closest('[data-cmpq]');
  if (cq) { const [n, t] = cq.dataset.cmpq.split('#'); cmpLoad(n, t, cq.dataset.cmpreg); return; }
  if (e.target.closest('[data-cmpgo]')) { const v = (document.getElementById('cmpq') || {}).value || ''; const i = v.lastIndexOf('#'); cmpLoad(i > 0 ? v.slice(0, i).trim() : '', i > 0 ? v.slice(i + 1).trim() : ''); return; }
  if (e.target.closest('[data-refresh]')) { if (profQuery !== undefined && !profLoading) { if (prof) prof.stale = true; renderApp(); search(profQuery, true); } return; }
  if (e.target.closest('[data-watch]')) { openWatch(prof); return; }
  if (tab === 'otp') {
    if (e.target.closest('[data-otpretry]')) { otp.champs = null; otp.noChamps = false; renderApp(); return; }
    const oc = e.target.closest('[data-otpchamp]');
    if (oc) { otp.champ = otp.champs.find((c) => c.key === oc.dataset.otpchamp) || null; otpLoad(); return; }
    const or = e.target.closest('[data-otpreg]');
    if (or) { otp.region = or.dataset.otpreg; otpLoad(); return; }
    if (e.target.closest('[data-otpmore]')) { otp.shown += 25; renderApp(); return; }
    const row = e.target.closest('[data-otprow]');
    if (row && otp.list) {
      const p = otp.list[Number(row.dataset.otprow)]; const rid = otpRid(p);
      const ap = e.target.closest('[data-otpapply]');
      if (ap) { otpApply(p, ap.dataset.otpapply === 'over'); return; }
      if (e.target.closest('[data-otpcancel]')) { delete otp.msg[rid]; renderApp(); return; }
      if (e.target.closest('[data-otpprof]')) { document.getElementById('q').value = p.name; const qt = document.getElementById('qt'); if (qt) qt.value = p.tag; setTab('profil'); search({ name: p.name, tag: p.tag, region: p.region }); return; }
      otp.open = otp.open === rid ? '' : rid; otpBuild(p); renderApp(); return;
    }
  }
  const mo = e.target.closest('[data-metaotp]');
  if (mo) { (async () => { await otpInit(); const c = (otp.champs || []).find((x) => x.key === mo.dataset.metaotp); if (!c) return; otp.champ = c; setTab('otp'); otpLoad(); })(); return; }
  const mr = e.target.closest('[data-mrole]');
  if (mr) { metaRole = mr.dataset.mrole; renderApp(); return; }
  const ms = e.target.closest('[data-msort]');
  if (ms) { metaSort = ms.dataset.msort; renderApp(); return; }
  const sfb = e.target.closest('[data-sf]');
  if (sfb) { sideF = sfb.dataset.sf; renderApp(); return; }
  const mf = e.target.closest('[data-mf]');
  if (mf) { mFilter = mf.dataset.mf; openMatch = null; renderApp(); return; }
  if (!e.target.closest('[data-rid]')) {
    const mrow = e.target.closest('[data-mid]');
    if (mrow) {
      openMatch = openMatch === mrow.dataset.mid ? null : mrow.dataset.mid;
      if (openMatch) setTimeout(() => fx('fx-md', 500), 0);
      const g = openMatch && prof && prof.recent ? prof.recent.find((x) => String(x.id) === openMatch) : null;
      if (g && !detailCache[g.id] && window.hud && window.hud.matchDetail) {
        detailCache[g.id] = 'yukleniyor';
        window.hud.matchDetail({ id: g.id, ver: g.ver, region: prof.region, name: prof.name, tag: prof.tag, puuids: g.puuids })
          .then((r) => { detailCache[g.id] = r && (r.teams || r.ranks || r.extra) ? r : 'yok'; renderApp(); })
          .catch(() => { detailCache[g.id] = 'yok'; renderApp(); });
      }
      renderApp();
      return;
    }
  }
  const t = e.target.closest('[data-rn]');
  if (t) { rnSel = Number(t.dataset.rn) || 0; rnStatus = null; renderApp(); return; }
  const ap = e.target.closest('[data-apply]');
  if (ap) { applyRunes(ap.dataset.apply === 'ow'); return; }
  if (e.target.closest('[data-cancel]')) { rnStatus = null; renderApp(); return; }
  const vw = e.target.closest('[data-view]');
  if (vw && !vw.disabled) { rnView = vw.dataset.view; renderApp(); return; }
  if (e.target.closest('[data-items]')) { applyItems(); return; }
  const c = e.target.closest('[data-rid]');
  if (c && c.dataset.rid) {
    const rid = c.dataset.rid;
    const i = rid.lastIndexOf('#');
    document.getElementById('q').value = rid;
    // profil ekranından tıklanan oyuncu aynı bölgede aranır
    if (tab === 'profil' && prof && prof.region && i > 0) search({ name: rid.slice(0, i), tag: rid.slice(i + 1), region: prof.region });
    else search(rid);
  }
});

// pencere tuşları (kendi başlık çubuğu)
for (const b of document.querySelectorAll('[data-win]')) b.addEventListener('click', () => window.hud && window.hud.win(b.dataset.win));
if (window.hud && window.hud.onWinState) window.hud.onWinState((st) => document.body.classList.toggle('maxed', !!(st && st.max)));

if (window.hud) {
  window.hud.onEmblems((m) => { EMBLEMS = m || {}; renderApp(); });
  window.hud.onFrames((m) => { setFrames(m); renderApp(); });
  window.hud.onApp((st) => { cs = st; if (tab === 'secim') renderApp(); });
  // maç bitince: açık olan profil kendi hesabınsa sessizce yenilenir (sekme değişmez)
  if (window.hud.onRefreshOwn) window.hud.onRefreshOwn(async () => {
    try {
      if (!prof || prof.error || profLoading || profQuery === undefined || !accounts.list.some((a) => accK(a) === accK(prof))) return;
      const q = profQuery; const old = prof;
      const f = await window.hud.searchProfile(q);
      if (!f || f.error || !f.name || q !== profQuery || prof !== old) return;
      for (const k of ['pastRanks', 'peakInfo', 'seasonChamps', 'seasonMaxN']) if (old[k] && !(f[k] && (f[k].length || f[k].season || f[k].all))) f[k] = old[k];
      for (const k of ['lobby', 'mmr', 'live']) if (old[k] !== undefined && f[k] === undefined) f[k] = old[k];
      prof = f; if (f.accounts) accounts = f.accounts;
      lastView = ''; if (tab === 'profil') renderApp();
      if (f.extrasPending && window.hud.profileExtras) { const x = await window.hud.profileExtras({ name: f.name, tag: f.tag, region: f.region || curRegion(f) }); if (x && x.name && prof === f) { for (const k of ['lobby', 'mmr', 'live']) if (f[k] !== undefined) x[k] = f[k]; prof = x; lastView = ''; if (tab === 'profil') renderApp(); } }
    } catch (_) {}
  });
  if (window.hud.onOpenProfile) window.hud.onOpenProfile((a) => { if (!a || !a.name) return; document.getElementById('q').value = a.name; const qt = document.getElementById('qt'); if (qt) qt.value = a.tag || ''; setTab('profil'); search({ name: a.name, tag: a.tag, region: a.region }); });
  if (window.hud.onRuneMeta) window.hud.onRuneMeta((m) => { RUNE_META = m; if (tab === 'secim') renderApp(); });
  window.hud.onTab((t) => { if (t === 'canli?') { if (tab === 'secim') setTab('canli'); return; } if (t === 'ayarlar') { if (!prof) search(''); openSettings(); return; } if (t === 'profil' && !prof) search(''); else setTab(t); });
  window.hud.appReady();
  setTab(tab);
  if (tab === 'profil') search('');
} else {
  // tarayıcıda önizleme
  window.__cs = (s) => { cs = s; setTab('secim'); };
  window.__runemeta = (m) => { RUNE_META = m; renderApp(); };
  window.hud = { applyRunes: async () => ({ ok: true, msg: '"HMC Ahri" sayfası oluşturuldu ve seçildi.' }) };
  window.__prof = (p) => { prof = p; setTab('profil'); };
}

// ---- ayarlar ----
const setEl = document.getElementById('setmodal');
let setData = null;
let setMsg = '';
const SET_GROUPS = [
  ['Genel', [['windowsIleBaslat', 'Windows açılınca başlat', 'Bilgisayar açılınca tepside sessizce başlar.'],
    ['acilistaPencere', 'Açılışta profil penceresini göster', ''],
    ['animasyonlariAzalt', 'Animasyonları azalt', 'Zayıf bilgisayarlar için efektleri kapatır.']]],
  ['Şampiyon seçimi', [['secimdeAc', 'Seçim başlayınca pencereyi aç', 'Maç bulununca otomatik olarak Şampiyon seçimi sekmesine geçer.'],
    ['secimBitinceKapat', 'Seçim bitince pencereyi kapat', ''],
    ['runOnerileri', 'Rün önerileri', 'u.gg verisiyle sağ panelde rün sayfaları.'],
    ['otomatikAktar', 'Kilitleyince rün ve eşyaları otomatik aktar', 'Kendi rün sayfalarının üstüne yazmaz.'],
    ['rakibeGoreEsya', 'Rakibe göre eşyaları sete otomatik ekle', 'Rakip dizilimine göre (iyileşme kesme, zırh, büyü direnci gibi) HMC setine bir blok ekler. Kapalıyken öneri olarak görünür, tuşla eklenir.'],
    ['counterOnerileri', 'Rakip seçimlerine counter önerileri', ''],
    ['yasakOnerisi', 'Yasak önerileri', '']]],
  ['Canlı maç', [['yuklemeEkranindaBaslat', 'Oyuncuları yükleme ekranında hazırla', 'Ranklar ve son maçlar oyun açılmadan çekilir.'],
    ['macSonuOtomatikAc', 'Maç bitince özeti öne getir', 'Kapalıysa özet Canlı maç sekmesinde bekler.']]],
  ['Discord', [['discordDurum', 'Discord\'da durumumu göster', 'Seçimdeki ve maçtaki şampiyonun, maç süresi ve rankın Discord profilinde görünür.']]],
  ['Güncelleme', [['otomatikGuncelle', 'Güncellemeleri otomatik denetle', 'GitHub\'daki yeni sürümleri kendisi indirir.']]]
];
const HK_TR = { hudAcKapat: 'HUD aç/kapat', sonrakiSayfa: 'Sonraki sayfa', oncekiSayfa: 'Önceki sayfa', ayarlariYenile: 'Ayarları yenile' };
function drawSettings() {
  const sb = setEl.querySelector('.set-body');
  const keepTop = sb ? sb.scrollTop : 0;
  drawSettingsInner();
  const nb = setEl.querySelector('.set-body');
  if (nb) nb.scrollTop = keepTop;
}
function drawSettingsInner() {
  if (!setData) { setEl.innerHTML = '<div class="set-card"><div class="a-empty"><span class="dot"></span>Ayarlar yükleniyor…</div></div>'; return; }
  const v = setData.values;
  const sw = ([k, l, d]) => `<label class="set-row"><div><b>${l}</b>${d ? `<small>${d}</small>` : ''}</div><input type="checkbox" data-cfg="${k}" ${v[k] ? 'checked' : ''}><span class="sw"></span></label>`;
  const hk = Object.keys(HK_TR).map((k) => { const x = (setData.hotkeys || {})[k] || ''; const rec = hkRec && hkRec.key === k;
    return `<div class="set-hk ${rec ? 'rec' : ''}"><span>${HK_TR[k]}</span><button type="button" class="hk-btn" data-hk="${k}" title="Değiştirmek için tıkla">${rec ? (hkRec.accel ? esc(hkRec.accel) : 'Tuşlara bas…') : esc(x || '—')}</button></div>`; }).join('');
  const hkHelp = hkRec ? `<div class="hk-help">${hkRec.err ? `<span class="r">${esc(hkRec.err)}</span>` : hkRec.accel ? '<b>Enter</b> ile kaydet · <b>Esc</b> ile vazgeç' : 'Yeni kısayolu bas (ör. F7, Ctrl+Shift+H) · <b>Esc</b> ile vazgeç'}</div>` : '<div class="hk-help muted">Değiştirmek istediğin kısayola tıkla.</div>';
  setEl.innerHTML = `<div class="set-card" role="dialog" aria-label="Ayarlar">
    <div class="set-top"><h2>Ayarlar</h2><button class="set-x" data-setclose="1" title="Kapat">×</button></div>
    <div class="set-body">
      ${SET_GROUPS.map(([g, rows]) => `<section><h3>${g}</h3>${rows.map(sw).join('')}${g === 'Genel' ? `<label class="set-row"><div><b>Varsayılan sunucu</b><small>Profilim ve oyuncu aramada kullanılır.</small></div><select data-cfgsel="platform">${REGIONS.map(([r, l]) => `<option value="${r}" ${r === v.platform ? 'selected' : ''}>${l}</option>`).join('')}</select></label>` : ''}
        ${g === 'Güncelleme' ? `<div class="set-row"><div><b>Sürüm ${esc(setData.version)}</b><small>${setData.update ? `Yeni sürüm hazır: ${esc(setData.update.version)}` : 'Yeni sürümleri denetle'}</small></div>${setData.update ? '<button class="set-btn gold" data-act="update-install">Güncelle ve yeniden başlat</button>' : '<button class="set-btn" data-act="update-check">Şimdi denetle</button>'}</div>` : ''}</section>`).join('')}

      <section><h3>Diğer</h3><div class="set-acts"><button class="set-btn" data-act="shortcut">Masaüstü kısayolu oluştur</button><button class="set-btn" data-act="log">Günlüğü aç</button><button class="set-btn" data-act="config">config.json'u aç</button><button class="set-btn" data-act="github">GitHub sayfası</button>${setData.installed ? '<button class="set-btn danger" data-act="uninstall">HMC Draft\'ı kaldır</button>' : ''}</div></section>
    </div>
    ${setMsg ? `<div class="set-msg">${esc(setMsg)}</div>` : ''}
  </div>`;
}
async function openSettings() {
  setEl.hidden = false; setMsg = ''; setData = null; drawSettings();
  try { setData = await window.hud.getConfig(); } catch (_) { setData = { values: {}, version: '', hotkeys: {} }; }
  drawSettings();
}
function closeSettings() { if (hkRec) stopRec(); setEl.hidden = true; }
// ---- kısayol kaydetme ----
let hkRec = null;
const CODE_KEY = { Space: 'Space', Tab: 'Tab', Backspace: 'Backspace', Delete: 'Delete', Insert: 'Insert', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown',
  ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\',
  Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Backquote: '`', Pause: 'Pause', ScrollLock: 'Scrolllock', PrintScreen: 'PrintScreen',
  NumpadAdd: 'numadd', NumpadSubtract: 'numsub', NumpadMultiply: 'nummult', NumpadDivide: 'numdiv', NumpadDecimal: 'numdec' };
function accelOf(e) {
  const c = e.code || '';
  let key = null;
  let free = false; // değiştiricisiz kullanılabilir mi
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(c)) { key = c; free = true; }
  else if (/^Key[A-Z]$/.test(c)) key = c.slice(3);
  else if (/^Digit[0-9]$/.test(c)) key = c.slice(5);
  else if (/^Numpad[0-9]$/.test(c)) { key = 'num' + c.slice(6); free = true; }
  else if (CODE_KEY[c]) { key = CODE_KEY[c]; free = ['Insert', 'Home', 'End', 'PageUp', 'PageDown', 'Pause', 'Scrolllock', 'numadd', 'numsub', 'nummult', 'numdiv', 'numdec', 'Delete'].includes(key); }
  if (!key) return { partial: [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift'].filter(Boolean).join('+') };
  const mods = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift'].filter(Boolean);
  if (key === 'Tab' && mods.length === 1 && mods[0] === 'Shift') return { accel: 'Shift+Tab' };
  if (!free && !mods.filter((m) => m !== 'Shift').length) return { err: 'Bu tuş tek başına olmaz (yazı yazarken çalışır). Ctrl ya da Alt ile birlikte bas.' };
  return { accel: [...mods, key].join('+') };
}
function startRec(k) { hkRec = { key: k, accel: '', err: '' }; window.hud.action('hk-pause').catch(() => {}); drawSettings(); }
function stopRec() { hkRec = null; window.hud.action('hk-resume').catch(() => {}); drawSettings(); }
window.addEventListener('keydown', async (e) => {
  if (!hkRec || setEl.hidden) return;
  e.preventDefault(); e.stopPropagation();
  if (e.key === 'Escape') { stopRec(); return; }
  if (e.key === 'Enter' && !e.ctrlKey && !e.altKey && !e.shiftKey) {
    if (!hkRec.accel) return;
    const r = await window.hud.setHotkey(hkRec.key, hkRec.accel).catch(() => ({ ok: false, msg: 'Kaydedilemedi.' }));
    if (r && r.ok) { setData.hotkeys = r.hotkeys; hkRec = null; setMsg = 'Kısayol kaydedildi.'; drawSettings(); }
    else { hkRec.err = (r && r.msg) || 'Kaydedilemedi.'; hkRec.accel = ''; window.hud.action('hk-pause').catch(() => {}); drawSettings(); }
    return;
  }
  const r = accelOf(e);
  if (r.accel) { hkRec.accel = r.accel; hkRec.err = ''; }
  else if (r.err) { hkRec.err = r.err; hkRec.accel = ''; }
  else if (r.partial) { hkRec.accel = ''; hkRec.err = ''; }
  drawSettings();
}, true);
// ---- üst çubuktaki güncelle tuşu ----
const updBtn = document.getElementById('updbtn'); const updTxt = document.getElementById('updtxt');
let updBusy = false;
function updSet(cls, txt, title) { updBtn.className = `gear upd-btn ${cls || ''}`; updTxt.textContent = txt || ''; updBtn.title = title || 'Güncellemeleri denetle'; }
async function updRun(tries) {
  let r = null;
  try { r = await window.hud.action('update-check'); } catch (_) {}
  if (r && r.update) {
    if (r.update.ready) { updSet('has spin', 'Kuruluyor…', `Sürüm ${r.update.version} kuruluyor; uygulama yeniden açılacak`); try { await window.hud.action('update-install'); } catch (_) {} return; }
    if (tries > 0) { updSet('has spin', 'İndiriliyor…', `Sürüm ${r.update.version} indiriliyor`); setTimeout(() => updRun(tries - 1), 3000); return; }
    updBusy = false; updSet('has', `${r.update.version} hazırlanıyor`, 'İndirme sürüyor; biraz sonra tekrar bas'); return;
  }
  updBusy = false;
  const ok = r && /güncel/i.test(r.msg || '');
  updSet(ok ? 'ok' : 'err', ok ? 'Güncel' : 'Denetlenemedi', (r && r.msg) || 'Güncelleme denetlenemedi.');
  setTimeout(() => { if (!updBusy) updSet('', '', ''); }, 3500);
}
updBtn.addEventListener('click', () => { if (updBusy) return; updBusy = true; updSet('spin', 'Denetleniyor…', ''); updRun(8); });
// açılışta ve yarım saatte bir: yeni sürüm varsa tuş altın renkte "Güncelle" yazar
async function updPeek() { if (updBusy) return; try { const c = await window.hud.getConfig(); if (c && c.update) updSet('has', 'Güncelle', `Yeni sürüm hazır: ${c.update.version}. Tıkla: kur ve yeniden başlat`); } catch (_) {} }
setTimeout(updPeek, 8000); setTimeout(updPeek, 35000); setInterval(updPeek, 5 * 60 * 1000);
// yeni sürüm bulunduğu anda tuş genişleyip "Güncelle" yazar
if (window.hud.onUpdateInfo) window.hud.onUpdateInfo((u) => { if (!updBusy && u && u.version) updSet('has', 'Güncelle', `Yeni sürüm hazır: ${u.version}. Tıkla: kur ve yeniden başlat`); });
document.getElementById('settings').addEventListener('click', () => (setEl.hidden ? openSettings() : closeSettings()));
setEl.addEventListener('mousedown', (e) => { if (e.target === setEl) closeSettings(); });
setEl.addEventListener('click', async (e) => {
  if (e.target.closest('[data-setclose]')) { closeSettings(); return; }
  const hb = e.target.closest('[data-hk]');
  if (hb) { if (hkRec && hkRec.key === hb.dataset.hk) stopRec(); else startRec(hb.dataset.hk); return; }
  if (hkRec && !e.target.closest('.set-hks')) stopRec();
  const b = e.target.closest('[data-act]');
  if (b) {
    b.disabled = true;
    const r = await window.hud.action(b.dataset.act).catch(() => ({ msg: 'İşlem yapılamadı.' }));
    if (r && r.update !== undefined && setData) setData.update = r.update;
    setMsg = (r && r.msg) || ''; drawSettings();
  }
});
setEl.addEventListener('change', async (e) => {
  const c = e.target.closest('[data-cfg]');
  if (c) { await window.hud.setConfig(c.dataset.cfg, c.checked); if (setData) setData.values[c.dataset.cfg] = c.checked; if (c.dataset.cfg === 'animasyonlariAzalt') document.body.classList.toggle('no-fx', c.checked); return; }
  const tx = e.target.closest('[data-cfgtext]');
  if (tx) {
    const ok = await window.hud.setConfig(tx.dataset.cfgtext, tx.value.trim());
    if (ok && setData) setData.values[tx.dataset.cfgtext] = tx.value.trim();
    setMsg = ok ? 'Kaydedildi.' : 'Geçersiz kimlik: yalnızca rakamlardan oluşan uygulama kimliğini yapıştır.';
    drawSettings();
    return;
  }
  const sel = e.target.closest('[data-cfgsel]');
  if (sel) { await window.hud.setConfig(sel.dataset.cfgsel, sel.value); if (setData) setData.values[sel.dataset.cfgsel] = sel.value; selRegion = sel.value; regEl.value = sel.value; try { localStorage.setItem('hmc-sunucu', sel.value); } catch (_) {} }
});
window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !setEl.hidden) closeSettings(); });

if (openSetAtStart) setTimeout(openSettings, 300);

if (window.hud && window.hud.getConfig) window.hud.getConfig().then((c) => { if (c && c.values && c.values.animasyonlariAzalt) document.body.classList.add('no-fx'); }).catch(() => {});

// ---- şık bilgi baloncuğu: data-tip olan öğelerin üstüne gelince ----
const tipEl = document.createElement('div');
tipEl.className = 'tip';
tipEl.hidden = true;
document.body.appendChild(tipEl);
let tipFor = null;
function placeTip() {
  if (!tipFor || !tipFor.isConnected) { tipEl.hidden = true; tipFor = null; return; }
  const r = tipFor.getBoundingClientRect();
  const w = tipEl.offsetWidth; const h = tipEl.offsetHeight;
  let x = r.left + r.width / 2 - w / 2;
  x = Math.max(8, Math.min(window.innerWidth - w - 8, x));
  let y = r.top - h - 9;
  let below = false;
  if (y < 8) { y = r.bottom + 9; below = true; }
  tipEl.style.left = `${x}px`; tipEl.style.top = `${y}px`;
  tipEl.classList.toggle('below', below);
  tipEl.style.setProperty('--ax', `${Math.max(10, Math.min(w - 10, r.left + r.width / 2 - x))}px`);
}
document.addEventListener('mouseover', (e) => {
  const t = e.target.closest && e.target.closest('[data-tip]');
  if (t === tipFor) return;
  tipFor = t;
  if (!t) { tipEl.classList.remove('on'); tipEl.hidden = true; return; }
  tipEl.textContent = t.dataset.tip;
  tipEl.hidden = false;
  placeTip();
  requestAnimationFrame(() => tipEl.classList.add('on'));
});
document.addEventListener('scroll', () => { if (tipFor) placeTip(); }, true);

view.addEventListener('change', (e) => { if (e.target.id === 'mrank') { metaRank = e.target.value; meta = null; loadMeta(); } });
view.addEventListener('input', (e) => { if (e.target.id === 'oq') { otp.q = e.target.value; renderApp(); const o = document.getElementById('oq'); if (o && document.activeElement !== o) { o.focus(); o.setSelectionRange(o.value.length, o.value.length); } return; } if (e.target.id === 'mq') { metaQ = e.target.value; renderApp(); const q = document.getElementById('mq'); if (q && document.activeElement !== q) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); } } });

view.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.id === 'cmpq') { e.preventDefault(); const v = e.target.value || ''; const i = v.lastIndexOf('#'); cmpLoad(i > 0 ? v.slice(0, i).trim() : '', i > 0 ? v.slice(i + 1).trim() : ''); } });

// arayüz hataları günlüğe düşsün
window.addEventListener('error', (e) => { try { window.hud.logErr(`${e.message} @ ${String(e.filename || '').split('/').pop()}:${e.lineno}`); } catch (_) {} });
window.addEventListener('unhandledrejection', (e) => { try { window.hud.logErr(`promise: ${e.reason && e.reason.message ? e.reason.message : e.reason}`); } catch (_) {} });
