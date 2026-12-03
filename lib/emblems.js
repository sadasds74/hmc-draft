'use strict';
// Orijinal rank amblemleri (LoL istemcisinin kendi görselleri, CommunityDragon üzerinden).
// İlk açılışta indirilir, boş kenarları kırpılır ve bilgisayarda saklanır; sonra internetsiz de çalışır.

const fs = require('fs');
const path = require('path');
const { nativeImage } = require('electron');
const log = require('./log');

const TIERS = ['iron', 'bronze', 'silver', 'gold', 'platinum', 'emerald', 'diamond', 'master', 'grandmaster', 'challenger'];
const BASE = 'https://raw.communitydragon.org/latest/plugins/rcp-fe-lol-static-assets/global/default/images';
const urlFor = (t) => `${BASE}/ranked-emblem/emblem-${t}.png`;

// Saydam kenarları kırp (amblem dosyalarında görselin etrafında çok boşluk var)
function trim(img) {
  const { width, height } = img.getSize();
  const bmp = img.toBitmap();
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (bmp[(y * width + x) * 4 + 3] > 20) {
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return img;
  const pad = 2;
  const rect = {
    x: Math.max(0, minX - pad), y: Math.max(0, minY - pad),
    width: Math.min(width, maxX + pad + 1) - Math.max(0, minX - pad),
    height: Math.min(height, maxY + pad + 1) - Math.max(0, minY - pad)
  };
  return img.crop(rect);
}

async function loadOne(dir, t) {
  const file = path.join(dir, `emblem-${t}.png`);
  if (fs.existsSync(file)) {
    const img = nativeImage.createFromPath(file);
    if (!img.isEmpty()) return img;
  }
  const r = await fetch(urlFor(t), { signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  let img = nativeImage.createFromBuffer(Buffer.from(await r.arrayBuffer()));
  if (img.isEmpty()) throw new Error('boş görsel');
  // hızlı kırpma için önce küçült
  const s = img.getSize();
  if (s.width > 400) img = img.resize({ width: 400, quality: 'best' });
  img = trim(img);
  if (img.getSize().height > 160) img = img.resize({ height: 160, quality: 'best' });
  fs.writeFileSync(file, img.toPNG());
  return img;
}

async function load(cacheDir) {
  const dir = path.join(cacheDir, 'amblemler');
  try { fs.mkdirSync(dir, { recursive: true }); } catch (_) {}
  const out = {};
  await Promise.all(TIERS.map(async (t) => {
    try { out[t] = (await loadOne(dir, t)).toDataURL(); } catch (e) { log(`Amblem alınamadı (${t}): ${e.message}`); }
  }));
  return out;
}

module.exports = { load, trim };
