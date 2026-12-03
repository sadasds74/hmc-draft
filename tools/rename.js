'use strict';
// Kullanım: node tools/rename.js "HMCoach" sadasds74/hmcoach
// Uygulama adını (pencere başlıkları, tepsi, açılış animasyonu, exe adı) ve güncelleme deposunu değiştirir.
const fs = require('fs');
const path = require('path');
const [name, repo] = process.argv.slice(2);
if (!name) { console.error('Ad ver: node tools/rename.js "Ad" [kullanici/depo]'); process.exit(1); }
const root = path.join(__dirname, '..');
const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const file = (f) => path.join(root, f);

const pkg = JSON.parse(fs.readFileSync(file('package.json'), 'utf8'));
pkg.name = slug;
pkg.productName = name;
pkg.build.productName = name;
pkg.build.appId = `com.hmc.${slug.replace(/-/g, '')}`;
pkg.build.executableName = name.replace(/[^A-Za-z0-9]+/g, '-');
pkg.build.win.icon = 'assets/icon.ico';
if (repo) { pkg.hmc = { ...(pkg.hmc || {}), repo }; pkg.repository = `github:${repo}`; }
fs.writeFileSync(file('package.json'), JSON.stringify(pkg, null, 2) + '\n');

const r = fs.readFileSync(file('src/renderer.js'), 'utf8').replace(/const APP_NAME = '.*?';/, `const APP_NAME = '${name.replace(/'/g, "\\'")}';`);
fs.writeFileSync(file('src/renderer.js'), r);
for (const f of ['src/index.html', 'src/app.html']) {
  fs.writeFileSync(file(f), fs.readFileSync(file(f), 'utf8').replace(/<title>.*?<\/title>/, `<title>${name}</title>`));
}
const tpl = fs.readFileSync(file('README.tpl.md'), 'utf8');
fs.writeFileSync(file('README.md'), tpl.split('{{NAME}}').join(name).split('{{EXE}}').join(`${pkg.build.executableName}.exe`));
console.log(`Ad: ${name} · exe: ${pkg.build.executableName}.exe · depo: ${(pkg.hmc && pkg.hmc.repo) || '-'}`);
