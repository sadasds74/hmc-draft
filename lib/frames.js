'use strict';
// LoL yükleme ekranının orijinal rank çerçeveleri.
// Oyun dosyalarında atlas görsellerinin içinde duruyorlar (CommunityDragon, 16.23 sürümüne sabitlendi).
// İlk açılışta indirilir, kesilir, aynı boyuta getirilir ve bilgisayarda saklanır.

const fs = require('fs');
const path = require('path');
const { nativeImage } = require('electron');
const log = require('./log');

const VERSION = '16.23';
const BASE = `https://raw.communitydragon.org/${VERSION}/game/assets/ux/loadingscreen/loadingscreen_frames_atlas`;

// [atlas, x, y, genişlik, yükseklik]
const RECTS = {
  iron: [2, 24, 36, 408, 736],
  bronze: [2, 476, 32, 408, 740],
  silver: [3, 28, 32, 408, 740],
  gold: [3, 476, 28, 404, 744],
  platinum: [4, 20, 28, 420, 744],
  emerald: [12, 500, 40, 420, 740],
  diamond: [4, 476, 28, 424, 744],
  master: [5, 40, 28, 436, 744],
  grandmaster: [5, 524, 28, 436, 744],
  challenger: [6, 28, 28, 444, 744],
  unranked: [6, 529, 30, 420, 744]
};
const OUT_W = 420;
const OUT_H = 744;

async function getAtlas(dir, n, cache) {
  if (cache[n]) return cache[n];
  const file = path.join(dir, `atlas${n}.png`);
  let img = fs.existsSync(file) ? nativeImage.createFromPath(file) : null;
  if (!img || img.isEmpty()) {
    const r = await fetch(`${BASE}${n}.png`, { signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const buf = Buffer.from(await r.arrayBuffer());
    img = nativeImage.createFromBuffer(buf);
    if (img.isEmpty()) throw new Error('boş görsel');
    fs.writeFileSync(file, buf);
  }
  cache[n] = img;
  return img;
}

async function load(cacheDir) {
  const dir = path.join(cacheDir, 'cerceveler', VERSION);
  try { fs.mkdirSync(dir, { recursive: true }); } catch (_) {}
  const out = {};
  const atlases = {};
  for (const [tier, [n, x, y, w, h]] of Object.entries(RECTS)) {
    const file = path.join(dir, `${tier}-2.png`);
    try {
      let img = fs.existsSync(file) ? nativeImage.createFromPath(file) : null;
      if (!img || img.isEmpty()) {
        const atlas = await getAtlas(dir, n, atlases);
        img = atlas.crop({ x, y, width: w, height: h }).resize({ width: OUT_W, height: OUT_H, quality: 'best' });
        fs.writeFileSync(file, img.toPNG());
      }
      out[tier] = img.toDataURL();
    } catch (e) {
      log(`Çerçeve alınamadı (${tier}): ${e.message}`);
    }
  }
  return out;
}

module.exports = { load, RECTS, VERSION };
