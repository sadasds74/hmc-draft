'use strict';
// Uygulama penceresi: Şampiyon seçimi + Profil (renderer.js'teki kart çizimlerini kullanır)

const view = document.getElementById('view');
document.getElementById('brand').innerHTML = brandHtml();
document.title = APP_NAME;
let tab = new URLSearchParams(location.search).get('tab') || 'secim';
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

function setTab(t) {
  tab = t;
  view.addEventListener('change', (e) => {
  if (e.target.matches('[data-auto]') && window.hud.setConfig) window.hud.setConfig('otomatikAktar', e.target.checked);
});
for (const b of document.querySelectorAll('.a-tab')) b.classList.toggle('on', b.dataset.tab === t);
  renderApp();
}

// ---------------- Şampiyon seçimi ----------------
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
      <div class="pc-row">${cards}</div>
      ${my ? teamCard({ ...my, label: 'Takım analizi' }) : ''}
      ${hidden ? `<div class="note">${hidden} takım arkadaşının ismi gizli: Riot dereceli seçimde isimleri oyun başlayana kadar gizliyor. Oyun başlayınca HUD'da (F7) herkes görünür.</div>` : ''}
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

function renderProfile() {
  if (profLoading) return `<div class="a-empty"><span class="dot"></span>${esc(profQuery || 'Profil')} yükleniyor…</div>`;
  if (!prof) return '<div class="a-empty"><h2>Profil</h2><p>Üstteki kutuya İsim#TAG yazıp ara ya da "Ben" ile kendi profilini aç.</p></div>';
  if (prof.error) return `<div class="a-empty"><h2>${prof.noLcu ? 'LoL istemcisi açık değil' : 'Bulunamadı'}</h2><p>${esc(prof.error)}</p>${prof.noLcu ? '<p class="muted">LoL açıldıktan sonra "Ben" tuşuna bas.</p>' : ''}</div>`;
  const p = prof;
  const tags = [
    ...(p.peak ? [`<span class="ptag good">Peak: ${miniEmblem(p.peak.tier)}${esc(p.peak.text)}</span>`] : []),
    ...p.tags.map((t) => `<span class="ptag ${t.tone}">${esc(t.t)}</span>`)
  ].join('');
  const champs = p.champs.map((c) => `<tr><td class="pc-cell">${img(c.icon, c.name, 'tic')}<div><b>${esc(c.name)}</b><div class="muted">${esc(c.kda)} <span class="m">(${c.ratio})</span></div>${c.mastery ? `<div class="m">${esc(c.mastery)}</div>` : ''}</div></td>
      <td><div class="bar b1"><i style="width:${(c.n / p.maxN) * 100}%"></i></div><span>${c.n}</span></td>
      <td><div class="bar b2"><i class="${wrCls(c.wr)}" style="width:${c.wr}%"></i></div><span>%${c.wr}</span></td></tr>`).join('');
  const roles = p.roles.map((r) => `<tr><td class="pc-cell">${roleIcon(r.code)}<b>${esc(r.name)}</b></td>
      <td><div class="bar b1"><i style="width:${(r.n / p.maxR) * 100}%"></i></div><span>${r.n}</span></td>
      <td><div class="bar b2"><i class="${wrCls(r.wr)}" style="width:${r.wr}%"></i></div><span>%${r.wr}</span></td></tr>`).join('');
  const mast = p.topMastery.map((m) => `<div class="mst">${img(m.icon, m.name, 'tic')}<div><b>${esc(m.name)}</b><div class="muted">M${m.level} · ${esc(m.points)}</div></div></div>`).join('');
  const games = p.recent.map((g) => `<div class="pg ${g.remake ? 'rm' : g.win ? 'w' : 'l'}">
      <div class="pg-res"><b>${g.remake ? 'Yeniden' : g.win ? 'Zafer' : 'Bozgun'}</b><span>${esc(g.queue)}</span></div>
      ${img(g.icon, g.champ, 'tic')}
      <div class="pg-ch"><b>${esc(g.champ)}</b><span class="muted">${esc(g.role)}</span></div>
      <div class="pg-kda"><b><span class="kk">${g.k}</span> / <span class="dd">${g.d}</span> / <span class="aa">${g.a}</span></b><span class="muted">${g.ratio} KDA</span></div>
      <div class="pg-cs"><b>${g.cs} CS</b><span class="muted">${g.csm}/dk</span></div>
      <div class="pg-t"><span>${esc(g.ago)} önce</span><span class="muted">${esc(g.dur)}</span></div>
    </div>`).join('');
  return `<div class="pr">
    <div class="pr-head">
      <div class="pr-ic">${img(p.icon, p.name)}${p.level ? `<span>${p.level}</span>` : ''}</div>
      <div><h1>${esc(p.name)}<small>#${esc(p.tag)}</small></h1><div class="pr-tags">${tags}</div></div>
      <div class="pr-sum">${p.total ? `Son ${p.total} maç: <b class="wr ${wrCls(p.wr)}">%${p.wr}</b> · ${esc(p.kda)}` : ''}</div>
    </div>
    <div class="pr-grid">
      <section class="pr-box"><h3>Dereceli</h3>${rankBox(p.solo, 'Tekli/Çiftli', true)}${rankBox(p.flex, 'Esnek', false)}
        ${mast ? `<h3 style="margin-top:12px">En yüksek ustalık</h3><div class="mst-list">${mast}</div>` : ''}</section>
      <section class="pr-box"><h3>Şampiyonlar <span class="muted">(son ${p.total} maç)</span></h3>
        <table class="pt"><tr><th>Şampiyon</th><th>Oynadığı</th><th>Kazanma</th></tr>${champs || '<tr><td colspan="3" class="muted">Maç yok</td></tr>'}</table></section>
      <section class="pr-box"><h3>Roller</h3>
        <table class="pt"><tr><th>Rol</th><th>Oynadığı</th><th>Kazanma</th></tr>${roles || '<tr><td colspan="3" class="muted">Bilgi yok</td></tr>'}</table></section>
    </div>
    <section class="pr-box"><h3>Son maçlar</h3><div class="pg-list">${games || '<div class="muted">Maç yok</div>'}</div></section>
  </div>`;
}

let lastView = '';
function renderApp() {
  const html = tab === 'profil' ? renderProfile() : renderCS();
  if (html === lastView) return; // değişmeyen ekranı yeniden çizme (titreme olmasın)
  lastView = html;
  view.innerHTML = html;
}

async function search(q) {
  profQuery = q;
  profLoading = true;
  setTab('profil');
  try { prof = await window.hud.searchProfile(q); } catch (e) { prof = { error: 'Profil alınamadı.' }; }
  profLoading = false;
  renderApp();
}

document.getElementById('search').addEventListener('submit', (e) => {
  e.preventDefault();
  const q = document.getElementById('q').value.trim();
  if (q) search(q);
});
document.getElementById('me').addEventListener('click', () => search(''));
for (const b of document.querySelectorAll('.a-tab')) b.addEventListener('click', () => setTab(b.dataset.tab));
// karttaki oyuncuya tıklayınca profilini aç
view.addEventListener('click', (e) => {
  const t = e.target.closest('[data-rn]');
  if (t) { rnSel = Number(t.dataset.rn) || 0; rnStatus = null; renderApp(); return; }
  const ap = e.target.closest('[data-apply]');
  if (ap) { applyRunes(ap.dataset.apply === 'ow'); return; }
  if (e.target.closest('[data-cancel]')) { rnStatus = null; renderApp(); return; }
  const vw = e.target.closest('[data-view]');
  if (vw && !vw.disabled) { rnView = vw.dataset.view; renderApp(); return; }
  if (e.target.closest('[data-items]')) { applyItems(); return; }
  const c = e.target.closest('[data-rid]');
  if (c && c.dataset.rid) { document.getElementById('q').value = c.dataset.rid; search(c.dataset.rid); }
});

if (window.hud) {
  window.hud.onEmblems((m) => { EMBLEMS = m || {}; renderApp(); });
  window.hud.onFrames((m) => { setFrames(m); renderApp(); });
  window.hud.onApp((st) => { cs = st; if (tab === 'secim') renderApp(); });
  if (window.hud.onRuneMeta) window.hud.onRuneMeta((m) => { RUNE_META = m; if (tab === 'secim') renderApp(); });
  window.hud.onTab((t) => { if (t === 'profil' && !prof) search(''); else setTab(t); });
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
