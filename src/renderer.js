'use strict';
// Uygulama adı (tools/rename.js ile değiştirilir)
const APP_NAME = 'HMC Draft';
const brandHtml = () => `<img class="brand-logo" src="../assets/logo.svg" alt=""><span><b>${APP_NAME.slice(0, 3)}</b>${APP_NAME.slice(3)}</span>`;
// HUD çizimi. Ana süreç hazır modeli gönderir, burada sadece HTML üretilir.

const root = document.getElementById('root');
const PAGE_LABEL = { oyuncular: 'Oyuncular', takim: 'Takım analizi', skor: 'Skor', ben: 'Ben', olaylar: 'Olaylar' };
const DRAGON_SHORT = { Fire: 'Ceh', Water: 'Oky', Earth: 'Dağ', Air: 'Bul', Hextech: 'Hex', Chemtech: 'Kem', Elder: 'Kadim' };

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const gold = (g) => (Math.abs(g) >= 1000 ? `${(g / 1000).toFixed(1).replace('.', ',')}k` : String(Math.round(g)));
const dec = (n, d = 1) => (n == null ? '–' : n.toFixed(d).replace('.', ','));
const img = (src, alt, cls = '') =>
  src ? `<img class="${cls}" src="${esc(src)}" alt="${esc(alt)}">` : `<div class="ph ${cls}">${esc(String(alt || '').slice(0, 3))}</div>`;
// kazanma oranı: %50 ve altı kırmızı, %50-60 arası yeşil, %60 ve üstü sarı
const wrCls = (wr) => (wr == null ? '' : wr >= 60 ? 'hi' : wr > 50 ? 'up' : 'down');

// Resim yüklenemezse (internet yok vb.) kısaltma göster
document.addEventListener('error', (e) => {
  const el = e.target;
  if (el && el.tagName === 'IMG') {
    if (el.dataset.fallback) { const fb = el.dataset.fallback; el.removeAttribute('data-fallback'); el.classList.add('icon'); el.src = fb; return; }
    const ph = document.createElement('div');
    ph.className = `ph ${el.className}`;
    ph.textContent = (el.alt || '').slice(0, 3);
    el.replaceWith(ph);
  }
}, true);

function header(s) {
  const k = s.keys || {};
  const tabs = s.pages.length > 1 ? s.pages.map((p, i) => `<span class="tab ${p === s.page ? 'on' : ''}" data-pg="${i}">${PAGE_LABEL[p]}</span>`).join('') : '';
  const badge = s.mode === 'macsonu' ? '<span class="badge end">MAÇ SONU</span>'
    : s.mode === 'yukleniyor' ? '<span class="badge load">YÜKLEME EKRANI</span>' : '';
  return `<div class="top">
    <div class="brand">${brandHtml()}</div>
    <div class="tabs">${tabs}</div>
    ${badge}${s.watch ? `<span class="badge watch"><i></i>İZLENİYOR</span><b class="watch-who">${esc(s.watch.who.split('#')[0])}<small>#${esc(s.watch.who.split('#')[1] || '')}</small></b><span class="muted">${esc(s.queue || '')}</span><button class="unwatch" data-unwatch>İzlemeyi kapat</button>` : ''}${s.mock ? '<span class="badge mock">ÖRNEK VERİ</span>' : ''}
    <div class="spacer"></div>
    <span class="hint">${s.pages.length > 1 ? `<span class="kbd">${esc(k.sonrakiSayfa)}</span> sayfa · ` : ''}<span class="kbd">${esc(k.hudAcKapat)}</span> kapat</span>
    ${s.clock ? `<span class="clock">${esc(s.clock)}</span>` : ''}
  </div>`;
}

// ================= OYUNCULAR (Porofessor düzeni) =================
const ROLE_SVG = {
  TOP: '<path d="M4 4h12l-4 4H8v4l-4 4z"/><path d="M20 8v12H8l4-4h4v-4z" opacity=".45"/>',
  JUNGLE: '<path d="M12 3c-1 4-4 6-4 10 0 3 2 6 4 8 2-2 4-5 4-8 0-4-3-6-4-10zM6 6c0 4 1 7 3 9-3-1-5-4-5-7zM18 6c0 4-1 7-3 9 3-1 5-4 5-7z"/>',
  MIDDLE: '<path d="M16 4h4v4L8 20H4v-4z"/><path d="M4 4h6l-6 6zM20 20h-6l6-6z" opacity=".45"/>',
  BOTTOM: '<path d="M20 20H8l4-4h4v-4l4-4z"/><path d="M4 16V4h12l-4 4H8v4z" opacity=".45"/>',
  UTILITY: '<path d="M12 21s-7-4.4-7-10.2C5 7.6 7.2 5.5 9.8 5.5c1 0 1.7.3 2.2.8.5-.5 1.2-.8 2.2-.8 2.6 0 4.8 2.1 4.8 5.3C19 16.6 12 21 12 21z"/>'
};
// Rol simgeleri: LoL istemcisinin kendi pozisyon simgeleri (CommunityDragon), altın renkte
const POS_SVG = { TOP: 'top', JUNGLE: 'jungle', MIDDLE: 'middle', BOTTOM: 'bottom', UTILITY: 'utility' };
const POS_BASE = 'https://raw.communitydragon.org/latest/plugins/rcp-fe-lol-static-assets/global/default/svg/position-';
const roleIcon = (code) => (POS_SVG[code]
  ? `<span class="role-ic pos" style="-webkit-mask-image:url('${POS_BASE}${POS_SVG[code]}.svg');mask-image:url('${POS_BASE}${POS_SVG[code]}.svg')"></span>`
  : `<svg viewBox="0 0 24 24" class="role-ic"><circle cx="12" cy="12" r="5"/></svg>`);
const ringCol = (wr) => (wr == null ? 'none' : wr >= 55 ? 'good' : wr >= 47 ? 'mid' : 'bad');
function ring(wr, top, bottom1, bottom2) {
  const C = 2 * Math.PI * 27;
  const val = wr == null ? 0 : wr;
  return `<div class="ringbox">
    <div class="ring ${ringCol(wr)}"><svg viewBox="0 0 64 64"><circle class="tr" cx="32" cy="32" r="27"/>
      <circle class="fg" cx="32" cy="32" r="27" stroke-dasharray="${(val / 100) * C} ${C}"/></svg>
      <div class="rv"><b>${wr == null ? '–' : '%' + wr}</b><small>${esc(top)}</small></div></div>
    <div class="rb1">${bottom1}</div><div class="rb2 ${ringCol(wr)}">${bottom2}</div>
  </div>`;
}
let EMBLEMS = {};
let FRAMES_OK = {};
// çerçeveler bir kez stil olarak eklenir (her yenilemede büyük görseli tekrar yazmamak için)
function setFrames(m) {
  FRAMES_OK = {};
  let css = '';
  for (const [t, url] of Object.entries(m || {})) { FRAMES_OK[t] = true; css += `.fr-${t} .pc-frame{border-image-source:url("${url}")}`; }
  let el = document.getElementById('frame-css');
  if (!el) { el = document.createElement('style'); el.id = 'frame-css'; document.head.appendChild(el); }
  el.textContent = css;
}
// Orijinal amblem varsa onu, yoksa çizilmiş armayı göster
const crest = (r) => {
  const t = r ? r.tier : 'unranked';
  if (EMBLEMS[t]) return `<img class="emblem" src="${EMBLEMS[t]}" alt="${esc(r ? r.tierName : '')}">`;
  return `<span class="crest tier-bg-${esc(t)}"><b>${r ? esc(r.division || '★') : '–'}</b></span>`;
};
const miniEmblem = (t) => (EMBLEMS[t] ? `<img class="emblem-mini" src="${EMBLEMS[t]}" alt="">` : '');
const kdaHtml = (k, d, a) => `<span class="k">${dec(k)}</span> / <span class="d">${dec(d)}</span> / <span class="a">${dec(a)}</span>`;

// ---- Porofessor maç içi kartı ----
const TONE = (t) => (t.tone || (t.good ? 'good' : 'bad'));
// etiket önceliği: en önemliler önce; kart çok uzamasın diye en fazla 5 tane gösterilir
const TAG_ORDER = [/İLK KEZ/, /SMURF/, /OTOFİL/, /YASAKLANDI/, /MAĞLUBİYET/, /GALİBİYET|SERİDE/, /MAIN/, /YENİ HESAP/, /acemisi/, /GÜNÜN İLK/, /UZUN SÜRE/, /KDA/, /HASAR/, /GÖRÜŞ/];
const tagRank = (t) => { const i = TAG_ORDER.findIndex((re) => re.test(t.t)); return i < 0 ? 99 : i; };
const MAX_TAGS = 5;
// ---- kartın üstüne gelince detay, rankın üstüne gelince geçmiş sezonlar ----
const CARD_BY_RID = {};
const PAST = {};
let popEl = null; let popKey = '';
function popHide() { if (popEl) popEl.hidden = true; popKey = ''; }
function popShow(anchor, key, html, side) {
  if (!popEl) { popEl = document.createElement('div'); popEl.className = 'pop'; document.body.appendChild(popEl); }
  popKey = key; popEl.innerHTML = html; popEl.hidden = false;
  const r = anchor.getBoundingClientRect(); const w = popEl.offsetWidth; const h = popEl.offsetHeight;
  let x = side ? r.right + 8 : r.left + r.width / 2 - w / 2;
  if (x + w > innerWidth - 8) x = side ? r.left - w - 8 : innerWidth - w - 8;
  let y = side ? r.top : r.bottom + 6;
  if (y + h > innerHeight - 8) y = Math.max(8, side ? innerHeight - h - 8 : r.top - h - 6);
  popEl.style.left = `${Math.max(8, x) + scrollX}px`; popEl.style.top = `${y + scrollY}px`;
}
function pastHtml(rid) {
  const v = PAST[rid];
  const body = v === undefined || v === 'yukleniyor' ? '<div class="m"><span class="dot"></span>yükleniyor…</div>'
    : !v.length ? '<div class="m">Geçmiş sezon kaydı yok.</div>'
      : v.map((x) => `<div class="pop-r">${`<span class="pop-s">${esc(x.season)}</span>`}${miniEmblem(x.tier)}<b class="tier-${esc(x.tier)}">${esc(x.text)}</b><span class="m">${x.lp} LP</span></div>`).join('');
  return `<div class="pop-h">Geçmiş sezonlar <span class="m">(sezon sonu)</span></div>${body}`;
}
function detailHtml(p) {
  const rk = (r, l) => (r ? `<div class="pop-r">${miniEmblem(r.tier)}<b class="tier-${esc(r.tier)}">${esc(r.text)}</b><span class="m">${r.lp} LP · ${l} · ${r.wr == null ? `${r.games} galibiyet` : `%${r.wr} (${r.games} maç)`}</span></div>` : `<div class="pop-r"><span class="m">${l}: Derecesiz</span></div>`);
  const rec = (p.recent || []).filter((m) => !m.loading).slice(0, 10).map((m) => `<div class="pop-m ${m.remake ? 'rm' : m.win ? 'w' : 'l'}">${img(m.icon, m.champ, 'pop-ci')}<b>${esc(m.kda || '')}</b><span class="m">${esc(m.queue || '')}</span></div>`).join('');
  const tags = (p.tags || []).map((t) => `<div class="pop-t"><span class="ptag ${TONE(t)}">${esc(t.t)}</span>${t.why ? `<span class="m">${esc(t.why)}</span>` : ''}</div>`).join('');
  return `<div class="pop-h">${esc(p.name)}${p.tag ? `<span class="m">#${esc(p.tag)}</span>` : ''}${p.level ? `<span class="m"> · Seviye ${p.level}</span>` : ''}</div>
    ${rk(p.solo, 'Tekli/Çiftli')}${rk(p.flex, 'Esnek')}
    ${p.mastery && !p.mastery.first ? `<div class="pop-r"><span class="m">${esc(p.champ)} ustalığı:</span><b>${esc(p.mastery.text)}</b>${p.mastery.last ? `<span class="m">son: ${esc(p.mastery.last)}</span>` : ''}</div>` : ''}
    ${rec ? `<div class="pop-h2">Son maçlar</div><div class="pop-ms">${rec}</div>` : ''}
    ${tags ? `<div class="pop-h2">Etiketler</div>${tags}` : ''}`;
}
document.addEventListener('mouseover', (e) => {
  const rkEl = e.target.closest && e.target.closest('[data-past]');
  if (rkEl) {
    const rid = rkEl.dataset.past;
    if (popKey !== 'r:' + rid) popShow(rkEl, 'r:' + rid, pastHtml(rid), true);
    if (PAST[rid] === undefined && window.hud.pastRanks) {
      PAST[rid] = 'yukleniyor';
      const [name, tag] = rid.split('#');
      window.hud.pastRanks({ name, tag }).then((v) => { PAST[rid] = v || []; if (popKey === 'r:' + rid) popShow(rkEl, 'r:' + rid, pastHtml(rid), true); }).catch(() => { PAST[rid] = []; });
    }
    return;
  }
  const card = e.target.closest && e.target.closest('.pc[data-rid]');
  if (card && card.dataset.rid && CARD_BY_RID[card.dataset.rid]) {
    if (popKey !== 'c:' + card.dataset.rid) popShow(card, 'c:' + card.dataset.rid, detailHtml(CARD_BY_RID[card.dataset.rid]), true);
    return;
  }
  popHide();
});
document.addEventListener('mouseleave', popHide);
let popScroll = '0,0';
window.addEventListener('scroll', () => { const k = `${scrollX},${scrollY}`; if (k !== popScroll) { popScroll = k; popHide(); } }, true);
function pcard(p, opts = {}) {
  const sortedTags = [...p.tags].sort((a, b) => tagRank(a) - tagRank(b));
  const extra = sortedTags.length - MAX_TAGS;
  const tags = sortedTags.slice(0, MAX_TAGS).map((t) => `<span class="ptag ${TONE(t)}" ${t.why ? `title="${esc(t.why)}"` : ''}>${esc(t.t)}</span>`).join('')
    + (extra > 0 ? `<span class="ptag more" title="${esc(sortedTags.slice(MAX_TAGS).map((t) => t.t).join(', '))}">+${extra}</span>` : '');
  const grpTxt = p.premade ? (p.premade.size === 2 ? 'DUO' : `${p.premade.size}'${p.premade.size === 3 || p.premade.size === 4 ? 'LÜ' : 'Lİ'}`) : '';
  const grp = p.premade ? `<span class="grp g${p.premade.group}" title="Birlikte giren ${p.premade.size === 2 ? 'duo' : `${p.premade.size} kişilik grup`} (aynı renktekiler birlikte)">${grpTxt}</span>` : '';
  const head = `<div class="pc-h">${p.me ? '<span class="pp-me">SEN</span>' : p.focus ? '<span class="pp-me fc">ARANAN</span>' : ''}<span class="pc-n" ${p.tag && p.status !== 'gizli' ? `data-open="${esc(p.name + '#' + p.tag)}" title="Profilini aç"` : ''}>${esc(p.name)}</span>${grp}${p.picking ? '<span class="pc-pick">seçiyor</span>' : ''}</div>`;
  // gizli / yükleniyor kartları: sade (derecesiz) çerçeve + splash
  const plainFrame = '';
  const plainExtra = '';
  if (p.status === 'gizli') {
    return `<div class="pc ${plainFrame} ${p.team} ${p.me ? 'me' : ''}">${plainExtra}${head}
      <div class="pc-sec">${img(p.champIcon, p.champ || '?', 'pc-ci')}<div><b>${esc(p.champ || 'Şampiyon seçilmedi')}</b>${p.intent ? ' <span class="m">(niyet)</span>' : ''}</div></div>
      <div class="pc-sec">${roleIcon(p.curRoleCode)}<div><b>${esc(p.curRole || '–')}</b></div></div>
      <div class="c-msg">${p.name === 'Gizli oyuncu' ? 'İsim gizli: u.gg bu oyuncunun adını vermiyor' : 'İsim gizli: Riot dereceli seçimde takım arkadaşlarını gizliyor'}</div></div>`;
  }
  const msg = { bot: 'Bot', kaynakyok: 'LoL istemcisine bağlanılamadı', bulunamadi: 'Hesap bulunamadı', hata: 'Bilgi alınamadı' }[p.status];
  if (msg || p.status === 'yukleniyor') {
    return `<div class="pc ${plainFrame} ${p.team} ${p.me ? 'me' : ''}">${plainExtra}${head}
      <div class="pc-sec">${img(p.champIcon, p.champ, 'pc-ci')}<div><b>${esc(p.champ)}</b></div></div>
      <div class="c-msg">${msg || '<span class="dot"></span>yükleniyor…'}</div></div>`;
  }
  const oc = p.onChamp;
  const runeBadge = p.rune && p.rune.icon ? `<img class="pc-ks" src="${esc(p.rune.icon)}" alt="" title="${esc(p.rune.name)}">${p.rune.subIcon ? `<img class="pc-st" src="${esc(p.rune.subIcon)}" alt="" title="${esc(p.rune.sub)}">` : ''}` : '';
  const champSec = `<div class="pc-sec"><span class="pc-cw">${img(p.champIcon, p.champ, 'pc-ci')}${runeBadge}</span><div class="pc-t">
      ${oc.games ? `<div><b class="wr ${wrCls(oc.wr)}">%${oc.wr} kazanma</b> <span class="m">(${oc.games} maç)</span></div>
        <div class="kd">${oc.noKda ? '<span class="m">bu sezon</span>' : kdaHtml(oc.k, oc.d, oc.a)}</div>` : `<div><b>${esc(p.champ)}</b> <span class="m">(0 maç)</span></div><div class="kd m">- / - / -</div>`}
      <div class="m">${p.mastery ? (p.mastery.first ? '<span class="new">Hiç oynamamış</span>' : `Ustalık ${esc(p.mastery.text)}`) : ''}</div>
    </div></div>`;
  const r = p.solo || p.flex;
  const rid = p.tag ? `${p.name}#${p.tag}` : '';
  if (rid) CARD_BY_RID[rid] = p;
  const rankSec = `<div class="pc-sec pc-rk" ${rid ? `data-past="${esc(rid)}"` : ''}>${crest(r)}<div class="pc-t">
      <div><b class="tier-${esc(r ? r.tier : 'unranked')} rkt">${r ? esc(r.text) : 'Derecesiz'}</b> ${r ? `<span class="m">${r.lp} LP</span>` : ''}</div>
      ${r ? `<div class="m">(${p.solo ? 'Tekli' : 'Esnek'})${p.peak ? ` Peak: ${miniEmblem(p.peak.tier)}<span class="tier-${esc(p.peak.tier)}">${esc(p.peak.text)}</span>` : ''}</div>
      <div class="m">${r.wr == null ? `${r.games} galibiyet` : `<b class="wr ${wrCls(r.wr)}">%${r.wr}</b> kazanma (${r.games} maç)`}</div>`
        : (p.peak ? `<div class="m">Peak: ${miniEmblem(p.peak.tier)}<span class="tier-${esc(p.peak.tier)}">${esc(p.peak.text)}</span></div>` : '')}
    </div></div>`;
  const roleSec = `<div class="pc-sec">${roleIcon(p.curRoleCode)}<div class="pc-t">
      <div><b>${esc(p.curRole || p.mainRole || 'Belirsiz')}</b></div>
      <div class="m">Ana roller: ${esc(p.mainRoles.join(', ') || 'bilinmiyor')}</div></div></div>`;
  const split = `<div class="pc-split">
      <div title="Son 24 saat"><span class="bn">24<sup>s</sup></span><span><b>${p.day.n}</b> maç${p.day.n ? `<br><b>${p.day.w}</b> galibiyet` : ''}</span></div>
      <div title="Son 30 gün"><span class="bn">30<sup>g</sup></span><span><b>${p.month.n}${p.month.partial ? '+' : ''}</b> maç${p.month.n ? `<br><b>${p.month.w}</b> galibiyet` : ''}</span></div>
    </div>`;
  const dots = p.recent.length ? `<div class="pp-dots">${p.recent.map((m) => (m.loading ? '<i class="ld"></i>' : `<i class="${m.remake ? 'rm' : m.win ? 'w' : 'l'}"></i>`)).join('')}</div>` : '';
  const art = '';
  const frameTier = r ? r.tier : 'unranked';
  // orijinal yükleme ekranı çerçevesi varsa onu, yoksa çizilmiş çerçeveyi kullan
  const orig = false; // rank çerçeveleri kapalı: sade kart
  const frameCls = '';
  return `<div class="pc ${frameCls} ${p.team} ${p.me ? 'me' : ''}" data-rid="${esc(p.tag ? p.name + '#' + p.tag : '')}">${art}${orig ? '<div class="pc-frame"></div>' : ''}${head}${champSec}${rankSec}${roleSec}${split}${dots}
    <div class="pc-tags">${tags}</div></div>`;
}
const GRP_SVG = '<svg viewBox="0 0 24 24" class="grp-ic"><circle cx="8" cy="8" r="3.5"/><circle cx="16.5" cy="9" r="3"/><path d="M1.5 20c0-4 3-6.5 6.5-6.5s6.5 2.5 6.5 6.5zM14 20c0-2.2-.6-4-1.8-5.3.9-.5 2.4-.9 4.3-.9 3.2 0 6 2 6 6.2z"/></svg>';

function sidePanel(pl) {
  const [a, b] = pl.teams;
  const cmp = (lbl, va, vb, fa, fb) => `<div class="sp-row"><span class="sp-v l">${fa}</span><span class="sp-l">${lbl}</span><span class="sp-v r">${fb}</span></div>`;
  const kd = (t) => (t.avgKda ? dec((t.avgKda.k + t.avgKda.a) / Math.max(0.1, t.avgKda.d), 2) : '–');
  const pct = (v) => (v == null ? '–' : `<span class="wr ${wrCls(v)}">%${v}</span>`);
  const tagl = (t) => t.tags.map((x) => `<span class="ptag ${x.good ? 'good' : 'bad'}">${esc(x.t)}</span>`).join('');
  return `<div class="side">
    <div class="pc-h side-h">Takım karşılaştırması</div>
    <div class="sp-head"><span class="ORDERc ${a.side}">${a.mine ? 'Senin takımın' : a.label}</span><span class="${b.side}">Rakip</span></div>
    ${cmp('Ortalama derece', 0, 0, `<span class="tier-${esc(a.avgTier)}">${esc(a.avgRank)}</span>`, `<span class="tier-${esc(b.avgTier)}">${esc(b.avgRank)}</span>`)}
    ${cmp('Sezon kazanma', 0, 0, pct(a.seasonWr), pct(b.seasonWr))}
    ${cmp('Son maç formu', 0, 0, pct(a.recentWr), pct(b.recentWr))}
    ${cmp('Ortalama KDA', 0, 0, kd(a), kd(b))}
    ${cmp('Hasar / dk', 0, 0, a.perMin ? Math.round(a.perMin.dmg) : '–', b.perMin ? Math.round(b.perMin.dmg) : '–')}
    ${cmp('Altın / dk', 0, 0, a.perMin ? Math.round(a.perMin.gold) : '–', b.perMin ? Math.round(b.perMin.gold) : '–')}
    <div class="sp-ad"><div><div class="adap2"><i style="width:${a.adPct}%"></i></div><small>AD %${a.adPct} · AP %${100 - a.adPct}</small></div>
      <span class="sp-l">Hasar türü</span>
      <div><div class="adap2"><i style="width:${b.adPct}%"></i></div><small>AD %${b.adPct} · AP %${100 - b.adPct}</small></div></div>
    <div class="sp-tags"><div class="pc-tags">${tagl(a)}</div><div class="pc-tags">${tagl(b)}</div></div>
  </div>`;
}

function pagePlayers(s) {
  const pl = s.players;
  if (!pl) return waitBody(s);
  const [a, b] = pl.teams;
  const row = (t, cls) => `<div class="pc-team ${cls}"><div class="pc-row">${t.players.map((p) => pcard(p)).join('')}</div></div>`;
  return `<div class="ingame"><div class="ig-cards">${row(a, 'ally')}<div class="vs-sep"><i></i><b>VS</b><i></i></div>${row(b, 'enemy')}</div>${sidePanel(pl)}</div>` + keyNote(s, pl);
}

function keyNote(s, pl) {
  if (!s.keyOk) {
    return `<div class="note keynote">LoL istemcisine bağlanılamadı. Maç sırasında LoL istemcisi arkada açık olmalı.
      Sorun devam ederse tepsideki simgeye sağ tıkla → <b>Günlük dosyasını aç</b> ve içeriğini gönder.</div>`;
  }
  if (pl && pl.keyError) return `<div class="note keynote">${esc(pl.keyError)}</div>`;
  if (pl && pl.loading) return `<div class="foot"><span class="dot"></span>${pl.loading} oyuncunun bilgisi yükleniyor…</div>`;
  return '';
}

// ================= TAKIM ANALİZİ (Porofessor takım kartı) =================
const ST_SVG = {
  rank: '<path d="M12 2l3 6 6 1-4.5 4.3L17.6 20 12 17l-5.6 3 1.1-6.7L3 9l6-1z"/>',
  wr: '<path d="M4 20V10h3v10zM10.5 20V4h3v16zM17 20v-7h3v7z"/>',
  form: '<path d="M3 17l5-6 4 3 6-8 3 2-8 11-4-3-4 5z"/>',
  kda: '<path d="M14.5 3L21 9.5l-2 2-1.5-1.5-6 6 1.5 1.5-2 2L4.5 13l2-2L8 12.5l6-6L12.5 5z"/>',
  gold: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4" fill="#1e2632"/>',
  dmg: '<path d="M13 2L4 14h6l-1 8 9-12h-6z"/>',
  ward: '<path d="M12 3c4 0 7 4 7 9s-3 9-7 9-7-4-7-9 3-9 7-9zm0 5a4 4 0 100 8 4 4 0 000-8z"/>'
};
const stIcon = (k) => `<svg viewBox="0 0 24 24" class="st-ic">${ST_SVG[k]}</svg>`;

function teamCard(t) {
  const k = t.avgKda;
  const pm = t.perMin;
  const row = (ic, val, lbl, extra = '') => `<div class="ts-row">${stIcon(ic)}<div><div class="ts-v">${val}</div><div class="ts-l">${lbl}</div>${extra}</div></div>`;
  const tags = t.tags.map((x) => `<span class="ptag ${x.good ? 'good' : 'bad'}">${esc(x.t)}</span>`).join('');
  return `<div class="tcard2 ${t.side}">
    <div class="tc-head">${esc(t.label)}${t.mine ? ' <span class="pp-me">SENİN</span>' : ''}</div>
    <div class="pp-line"></div>
    ${row('rank', `<span class="tier-${esc(t.avgTier || 'unranked')}">${esc(t.avgRank)}</span>`, 'Ortalama derece')}
    ${row('wr', t.seasonWr != null ? `%${t.seasonWr}` : '–', 'Ortalama sezon kazanma oranı')}
    ${row('form', t.recentWr != null ? `<span class="wr ${wrCls(t.recentWr)}">%${t.recentWr}</span>` : '–', 'Son maçlardaki form')}
    ${row('kda', k ? kdaHtml(k.k, k.d, k.a) + ` <small>(${dec((k.k + k.a) / Math.max(0.1, k.d), 2)})</small>` : '–', 'Ortalama KDA')}
    ${row('gold', pm ? Math.round(pm.gold) + ' <small>/ dk</small>' : '–', 'Ortalama altın / dakika')}
    ${row('dmg', pm ? Math.round(pm.dmg) + ' <small>/ dk</small>' : '–', 'Ortalama hasar / dakika',
      `<div class="adap2"><i style="width:${t.adPct}%"></i></div><div class="adap2-l"><span>AD %${t.adPct}</span><span>AP %${100 - t.adPct}</span></div>`)}
    ${row('ward', pm ? dec(pm.wards, 2) + ' <small>/ dk</small>' : '–', 'Ortalama totem / dakika')}
    <div class="pp-tags">${tags}</div>
  </div>`;
}

function pageTeams(s) {
  const pl = s.players;
  if (!pl) return waitBody(s);
  const notes = pl.notes.length
    ? pl.notes.map((n) => `<div class="tip ${n.c}">${esc(n.t)}</div>`).join('')
    : '<div class="muted">Bilgiler geldikçe burada özet çıkacak.</div>';
  return `<div class="tgrid2">${pl.teams.map(teamCard).join('')}
      <div class="card notes2"><h3>Özet</h3>${notes}</div></div>${keyNote(s, pl)}`;
}

// ================= MAÇ SONU: SKOR (aynalı) =================
function rankLookup(s) {
  const map = {};
  if (s.players) for (const t of s.players.teams) for (const p of t.players) map[p.key] = p;
  return map;
}

function postSide(p, rk, side) {
  const items = p.items.slice(0, 6);
  const grid = `<div class="ms-items">${items.map((it) => `<div class="slot">${it ? img(it.icon, it.name) : ''}</div>`).join('')}</div>
    <div class="slot trinket">${p.items[6] ? img(p.items[6].icon, p.items[6].name) : ''}</div>`;
  const r = rk ? (rk.solo || rk.flex) : null;
  const who = `<div class="ms-who">
      <div class="ms-champ">${img(p.champIcon, p.champ)}<span class="lvl">${p.level}</span></div>
      <div class="ms-mini">${p.spells.map((sp) => img(sp.icon, sp.name)).join('')}${p.keystone ? img(p.keystone.icon, p.keystone.name) : ''}</div>
      <div class="ms-id"><div class="ms-n">${esc(p.name)}${p.tag ? `<span>#${esc(p.tag)}</span>` : ''}</div>
      <div class="ms-r ${r ? 'tier-' + esc(r.tier) : ''}">${r ? esc(r.text) : (rk && rk.status === 'tamam' ? 'Derecesiz' : esc(p.champ))}</div></div>
    </div>`;
  const kda = `<div class="ms-kda"><div class="k"><span class="kk">${p.k}</span> / <span class="dd">${p.d}</span> / <span class="aa">${p.a}</span></div>
      <div class="m">${p.cs} CS - ${gold(p.value)} eşya</div></div>`;
  const grp = `<div class="ms-itemwrap">${grid}</div>`;
  return `<div class="ms-side ${side} ${p.me ? 'me' : ''}">${who}${kda}${grp}</div>`;
}

function pageScore(s) {
  const m = s.post;
  const rk = rankLookup(s);
  const [a, b] = m.teams;
  const resA = m.result === 'win' ? 'Zafer' : m.result === 'lose' ? 'Bozgun' : '';
  const resB = m.result === 'win' ? 'Bozgun' : m.result === 'lose' ? 'Zafer' : '';
  const cls = (r) => (r === 'Zafer' ? 'vic' : r === 'Bozgun' ? 'def' : '');
  const n = Math.max(a.players.length, b.players.length);
  const rows = [];
  for (let i = 0; i < n; i++) {
    const pa = a.players[i], pb = b.players[i];
    rows.push(`<div class="ms-row">${pa ? postSide(pa, rk[pa.key], 'l') : '<div></div>'}${pb ? postSide(pb, rk[pb.key], 'r') : '<div></div>'}</div>`);
  }
  const cls2 = m.goldDiff > 0 ? 'up' : m.goldDiff < 0 ? 'down' : '';
  return `<div class="ms">
    <div class="ms-top"><span class="${cls(resA)}">${resA || esc(a.label)}</span>
      <span class="ms-q">${esc(s.queue || 'Sihirdar Vadisi')} <span class="m">(${esc(m.time)})</span></span>
      <span class="${cls(resB)}">${resB || esc(b.label)}</span></div>
    <div class="ms-sum"><span><b>${a.kills}</b> leş · ${gold(a.value)} eşya · Ejder ${a.obj.dragons.length} · Kule ${a.obj.towers}${a.obj.baron ? ` · Baron ${a.obj.baron}` : ''}</span>
      <span class="ms-diff">Eşya farkı <b class="${cls2}">${esc(m.goldDiffText)}</b></span>
      <span><b>${b.kills}</b> leş · ${gold(b.value)} eşya · Ejder ${b.obj.dragons.length} · Kule ${b.obj.towers}${b.obj.baron ? ` · Baron ${b.obj.baron}` : ''}</span></div>
    ${rows.join('')}
    <div class="ms-foot">${new Date().toLocaleString('tr-TR', { dateStyle: 'medium', timeStyle: 'short' })}</div>
  </div>`;
}

function pageMe(s) {
  const me = s.post.me;
  if (!me) return '<div class="wait"><p>Oyuncu bilgisi yok (izleyici modunda olabilirsin).</p></div>';
  const abil = me.abilities.map((a) => `<span class="key">${a.key}</span><div><div class="pips">${Array.from({ length: a.max }, (_, i) => `<i class="${i < a.level ? 'on' : ''}"></i>`).join('')}</div><div class="an">${esc(a.name)}</div></div>`).join('');
  const items = me.items.map((it, i) => `<div class="slot ${i === 6 ? 'trinket' : ''}">${it ? img(it.icon, it.name) : ''}</div>`).join('');
  const r = me.runes;
  return `<div class="me-wrap">
    <div class="card">
      <div class="hero">${img(me.champIcon, me.champ)}<div><div class="t">${esc(me.champ)}</div><div class="s">Seviye ${me.level} · ${esc(me.kda)}</div></div></div>
      <div class="big">
        <div><small>Altın</small><b>${me.gold}</b></div>
        <div><small>CS</small><b>${me.cs}</b></div>
        <div><small>CS/dk</small><b>${dec(me.csm)}</b></div>
      </div>
      <h3>Yetenekler</h3>
      <div class="abil">${abil}</div>
      <h3 style="margin-top:12px">Eşyalar · ${gold(me.value)}</h3>
      <div class="items">${items}</div>
    </div>
    <div class="card">
      <h3>İstatistikler</h3>
      <div class="stats">${me.stats.map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}</div>
    </div>
    <div class="card">
      <h3>Rünler</h3>
      <div class="trees">
        ${r.primary ? `<span>${img(r.primary.icon, r.primary.name)}${esc(r.primary.name)}</span>` : ''}
        ${r.secondary ? `<span>${img(r.secondary.icon, r.secondary.name)}${esc(r.secondary.name)}</span>` : ''}
      </div>
      <div class="runes">
        ${r.keystone ? `<div class="rune ks">${img(r.keystone.icon, r.keystone.name)}<b>${esc(r.keystone.name)}</b></div>` : ''}
        ${r.list.map((x) => `<div class="rune">${img(x.icon, x.name)}<span>${esc(x.name)}</span></div>`).join('')}
      </div>
    </div>
  </div>`;
}

function pageEvents(s) {
  const m = s.post;
  const rows = m.teams.map((t) => {
    const o = t.obj;
    const dr = o.dragons.length ? o.dragons.map((d) => `<i>${esc(DRAGON_SHORT[d] || d)}</i>`).join('') : '–';
    return `<tr><td class="${t.side}">${esc(t.label)}${t.mine ? ' (sen)' : ''}</td><td>${t.kills}</td><td><div class="drag">${dr}</div></td><td>${o.grubs}</td><td>${o.herald}</td><td>${o.baron}</td><td>${o.towers}</td><td>${o.inhibs}</td></tr>`;
  }).join('');
  const evs = m.events.length
    ? m.events.map((e) => `<div class="ev k-${e.kind} ${e.mine === true ? 'side-mine' : e.mine === false ? 'side-enemy' : ''}"><span class="tm">${esc(e.time)}</span><span class="tx">${esc(e.text)}</span></div>`).join('')
    : '<p class="muted">Olay yok.</p>';
  return `<div class="ev-wrap">
    <div class="card">
      <h3>Hedefler</h3>
      <table class="objtable">
        <tr><th>Takım</th><th>Leş</th><th>Ejderler</th><th>Kurtçuk</th><th>Alamet</th><th>Baron</th><th>Kule</th><th>İnhib</th></tr>
        ${rows}
      </table>
    </div>
    <div class="card"><h3>Son olaylar</h3>${evs}</div>
  </div>`;
}

// ================= ÇİZİM =================
function waitBody(s) {
  return `<div class="wait-in"><span class="dot"></span>Oyuncu listesi bekleniyor…</div>`;
}

// Aynı içerik tekrar çizilmez; içerik değişince de panel baştan açılış animasyonu oynatmaz
// (yoksa her yenilemede sayfa F5'lenmiş gibi yanıp sönüyordu).
let lastHtml = '';
function paint(html) {
  if (html === lastHtml) return;
  const first = !lastHtml;
  lastHtml = html;
  root.classList.toggle('steady', !first);
  root.innerHTML = html;
}

function render(s) {
  root.style.paddingTop = `${Number(s.ustBosluk) || 60}px`;
  const hasContent = (s.mode === 'macsonu' && s.post) || s.players;
  if (!hasContent) {
    const msg = 'Şu an bir LoL maçında değilsin. Maç başlayınca (yükleme ekranından itibaren) herkesin rankı ve son maçları burada olacak.';
    paint(`<div class="panel wait"><h2><span class="dot"></span>${APP_NAME}</h2><p>${msg}</p>
      ${s.keyOk ? '' : '<p class="warn-t">LoL istemcisi şu an bulunamadı. LoL açık değilse normal.</p>'}
      ${document.documentElement.classList.contains('embed') || location.search.includes('embed=1') ? '' : `<p style="margin-top:8px"><span class="kbd">${esc(s.keys.hudAcKapat)}</span> ile bu pencereyi kapat.</p>`}</div>`);
    return;
  }
  let body;
  switch (s.page) {
    case 'takim': body = pageTeams(s); break;
    case 'skor': body = s.post ? pageScore(s) : ''; break;
    case 'ben': body = s.post ? pageMe(s) : ''; break;
    case 'olaylar': body = s.post ? pageEvents(s) : ''; break;
    default: body = pagePlayers(s);
  }
  const notes = s.staticOk ? '' : '<div class="note">Simgeler indirilemedi (internet bağlantısını kontrol et).</div>';
  paint(`<div class="panel">${header(s)}${body}${notes}</div>`);
}

let lastState = null;
if (window.hud && document.body.dataset.page !== 'app') {
  window.hud.onEmblems((m) => { EMBLEMS = m || {}; if (lastState) render(lastState); });
  window.hud.onFrames((m) => { setFrames(m); if (lastState) render(lastState); });
  window.hud.onState((st) => { lastState = st; render(st); });
  window.hud.ready();
} else if (!window.hud) {
  window.__render = render; // tarayıcıda önizleme için
  window.__emblems = (m) => { EMBLEMS = m; };
  window.__frames = setFrames;
}

// Uygulama penceresine gömülüyse: düz arka plan, sekmelere tıklanabilir
if (location.search.includes('embed=1')) {
  document.documentElement.classList.add('embed');
  document.addEventListener('click', (e) => { const op = e.target.closest('[data-open]'); if (op && window.hud.openProfile) { popHide(); window.hud.openProfile(op.dataset.open); return; } if (e.target.closest('[data-unwatch]') && window.hud.unwatch) { window.hud.unwatch(); return; } const t = e.target.closest('[data-pg]'); if (t && window.hud.embedPage) window.hud.embedPage(Number(t.dataset.pg)); });
}

window.addEventListener('error', (e) => { try { window.hud.logErr(`canlı maç: ${e.message} @ ${String(e.filename || '').split('/').pop()}:${e.lineno}`); } catch (_) {} });
window.addEventListener('unhandledrejection', (e) => { try { window.hud.logErr(`canlı maç promise: ${e.reason && e.reason.message ? e.reason.message : e.reason}`); } catch (_) {} });
