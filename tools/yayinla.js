'use strict';
// Kullanım: node tools/yayinla.js <depo-klasörü> "sürüm notu"
// dist/win-unpacked içindeki app.asar'ı depoya guncelleme/ altına koyar ve surum.json'u yazar.
// Uygulama bu dosyalara bakarak kendini günceller.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const [repoDir, notes] = process.argv.slice(2);
if (!repoDir) { console.error('Depo klasörünü ver: node tools/yayinla.js ../hmc-draft "not"'); process.exit(1); }
const root = path.join(__dirname, '..');
const pkg = require('../package.json');
const asar = path.join(root, 'dist', 'win-unpacked', 'resources', 'app.asar');
const buf = fs.readFileSync(asar);
const dir = path.join(repoDir, 'guncelleme');
fs.mkdirSync(dir, { recursive: true });
for (const f of fs.readdirSync(dir)) if (/^app-.*\.asar$/.test(f)) fs.unlinkSync(path.join(dir, f)); // sadece son sürüm kalsın
const name = `app-${pkg.version}.asar`;
fs.writeFileSync(path.join(dir, name), buf);
const electron = require('electron/package.json').version;
const info = { version: pkg.version, electron, asar: `guncelleme/${name}`, size: buf.length,
  sha256: crypto.createHash('sha256').update(buf).digest('hex'), notes: notes || '' };
fs.writeFileSync(path.join(repoDir, 'surum.json'), JSON.stringify(info, null, 2) + '\n');
console.log(info);
