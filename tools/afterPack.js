'use strict';
// electron-builder afterPack: exe'ye HMC künyesi (ad, sürüm, şirket) ve simge yazar.
// Windows Akıllı Uygulama Denetimi, kendini "Electron / GitHub" diye tanıtan imzasız exe'leri engelleyebiliyor.
const fs = require('fs');
const path = require('path');

exports.default = async function afterPack(ctx) {
  if (ctx.electronPlatformName !== 'win32') return;
  const ResEdit = await import('resedit');
  const R = ResEdit.default || ResEdit;
  const pkg = require('../package.json');
  const exe = path.join(ctx.appOutDir, `${pkg.build.executableName}.exe`);
  const exeFile = R.NtExecutable.from(fs.readFileSync(exe), { ignoreCert: true });
  const res = R.NtExecutableResource.from(exeFile);

  const v = pkg.version.split('.').map((x) => parseInt(x, 10) || 0);
  const vis = R.Resource.VersionInfo.fromEntries(res.entries);
  const vi = vis[0];
  for (const lang of vi.getAllLanguagesForStringValues()) {
    vi.setStringValues(lang, {
      FileDescription: pkg.productName, ProductName: pkg.productName, CompanyName: 'HMC',
      LegalCopyright: 'HMC', InternalName: pkg.productName, OriginalFilename: `${pkg.build.executableName}.exe`,
      FileVersion: pkg.version, ProductVersion: pkg.version
    });
  }
  vi.setFileVersion(v[0], v[1], v[2], 0);
  vi.setProductVersion(v[0], v[1], v[2], 0);
  vi.outputToResourceEntries(res.entries);

  const ico = R.Data.IconFile.from(fs.readFileSync(path.join(__dirname, '..', 'assets', 'icon.ico')));
  const groups = R.Resource.IconGroupEntry.fromEntries(res.entries);
  const g = groups[0];
  R.Resource.IconGroupEntry.replaceIconsForResource(res.entries, g ? g.id : 1, g ? g.lang : 1033, ico.icons.map((i) => i.data));

  res.outputResource(exeFile);
  fs.writeFileSync(exe, Buffer.from(exeFile.generate()));
  console.log(`  • künye yazıldı: ${path.basename(exe)} (${pkg.productName} ${pkg.version}, HMC)`);
};
