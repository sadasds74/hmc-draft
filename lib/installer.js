'use strict';
// Kendi kendini kurma: GitHub'dan indirilen klasördeki exe ilk açıldığında uygulamayı
// %LOCALAPPDATA%\Programs\HMC Draft içine kopyalar, masaüstü ve Başlat menüsü kısayollarını
// oluşturur, "Uygulamalar"a (Programlar ve Özellikler) kaldırma kaydı ekler ve oradan yeniden açılır.
const { app, shell, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn, execFile } = require('child_process');
const log = require('./log');

const NAME = 'HMC Draft';
const EXE = 'HMC-Draft.exe';
const UNINST_KEY = `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${NAME}`;

const installDir = () => path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Programs', NAME);
const curDir = () => path.dirname(process.execPath);
const same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
const startMenuLnk = () => path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', `${NAME}.lnk`);
const desktopLnk = () => path.join(app.getPath('desktop'), `${NAME}.lnk`);

function enabled(mock) {
  return process.platform === 'win32' && app.isPackaged && !mock;
}
function isInstalled() { return same(curDir(), installDir()); }
// İndirilen klasörden mi çalışıyor? (taşınabilir kullanmak isteyen için: exe'nin yanına "tasinabilir.txt" koymak yeter)
const attemptFile = () => path.join(app.getPath('userData'), 'kurulum-denemesi.json');
function shouldInstall(mock) {
  if (!enabled(mock) || isInstalled()) return false;
  if (process.argv.includes('--tasinabilir')) return false;
  if (fs.existsSync(path.join(curDir(), 'tasinabilir.txt'))) return false;
  // az önce denendi ve olmadıysa tekrar deneme (döngüye girmesin); klasörden çalışmaya devam
  try { const a = JSON.parse(fs.readFileSync(attemptFile(), 'utf8')); if (same(a.src, curDir()) && Date.now() - a.at < 10 * 60e3) return false; } catch (_) {}
  return true;
}
const sameDrive = (a, b) => path.parse(path.resolve(a)).root.toLowerCase() === path.parse(path.resolve(b)).root.toLowerCase();

// Aynı diskteyse klasörü TAŞI (uygulama kapandıktan sonra, küçük bir komut dosyasıyla); dosyalar aynen kalır.
// Windows'un bu dosyalar için verdiği izinler de onlarla birlikte gider. Farklı diskteyse kopyalanır.
function planMove() {
  const src = curDir();
  const dst = installDir();
  if (!sameDrive(src, dst)) return false;
  try { fs.writeFileSync(attemptFile(), JSON.stringify({ src, at: Date.now() })); } catch (_) {}
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  const exe = path.join(dst, EXE);
  const bat = path.join(os.tmpdir(), `hmc-kur-${Date.now()}.cmd`);
  const keepCfg = path.join(os.tmpdir(), `hmc-kur-config-${Date.now()}.json`);
  fs.writeFileSync(bat, [
    '@echo off', 'chcp 65001 >nul',
    // önceki kurulumdaki ayarları koru
    `if exist "${dst}\\config.json" copy /y "${dst}\\config.json" "${keepCfg}" >nul`,
    'set n=0',
    ':bekle',
    'timeout /t 1 /nobreak >nul',
    `if exist "${dst}" rmdir /s /q "${dst}"`,
    `move "${src}" "${dst}" >nul 2>&1`,
    `if exist "${exe}" goto tamam`,
    'set /a n+=1',
    'if %n% lss 30 goto bekle',
    // taşınamadıysa eski yerinden aç
    `start "" "${path.join(src, EXE)}" --tasinabilir`,
    'goto son',
    ':tamam',
    `if exist "${keepCfg}" move /y "${keepCfg}" "${dst}\\config.json" >nul`,
    `start "" "${exe}" --kuruldu "${src}"`,
    ':son',
    '(goto) 2>nul & del "%~f0"'
  ].join('\r\n'), 'utf8');
  spawn('cmd.exe', ['/c', bat], { cwd: os.tmpdir(), detached: true, stdio: 'ignore', windowsHide: true }).unref();
  log(`Kurulum: ${src} → ${dst} (taşınıyor)`);
  return true;
}
// Bizim uygulama klasörümüze benziyor mu? (silmeden önce emin olmak için)
function looksLikeApp(dir) {
  try {
    if (!dir || same(dir, installDir())) return false;
    const home = os.homedir();
    if (same(dir, home) || same(dir, app.getPath('desktop')) || same(dir, path.parse(dir).root)) return false;
    return fs.existsSync(path.join(dir, EXE)) && fs.existsSync(path.join(dir, 'resources', 'app.asar'));
  } catch (_) { return false; }
}

// Klasörü kur ve yeni exe yolunu döndür
async function install() {
  const src = curDir();
  const dst = installDir();
  log(`Kuruluyor: ${src} → ${dst}`);
  const keepCfg = fs.existsSync(path.join(dst, 'config.json'));
  const old = process.noAsar;
  process.noAsar = true; // app.asar klasör gibi değil, dosya olarak kopyalansın
  try {
    await fs.promises.mkdir(dst, { recursive: true });
    await fs.promises.cp(src, dst, {
      recursive: true, force: true,
      filter: (f) => !(keepCfg && same(f, path.join(src, 'config.json')))
    });
  } finally { process.noAsar = old; }
  const exe = path.join(dst, EXE);
  if (!fs.existsSync(exe)) throw new Error('kopyalanan exe bulunamadı');
  return exe;
}

function shortcut(lnk, exe) {
  try {
    fs.mkdirSync(path.dirname(lnk), { recursive: true });
    const ico = path.join(app.getPath('userData'), 'simge.ico');
    return shell.writeShortcutLink(lnk, fs.existsSync(lnk) ? 'replace' : 'create', {
      target: exe, cwd: path.dirname(exe), icon: fs.existsSync(ico) ? ico : exe, iconIndex: 0,
      description: `${NAME} — League of Legends yardımcısı`, appUserModelId: 'com.hmc.lolhud'
    });
  } catch (e) { log('Kısayol hatası: ' + e.message); return false; }
}

const reg = (args) => new Promise((res) => execFile('reg.exe', args, { windowsHide: true }, (err) => res(!err)));
async function registerUninstall(version) {
  const exe = process.execPath;
  const vals = [
    ['DisplayName', 'REG_SZ', NAME], ['DisplayVersion', 'REG_SZ', version], ['Publisher', 'REG_SZ', 'HMC'],
    ['DisplayIcon', 'REG_SZ', exe], ['InstallLocation', 'REG_SZ', curDir()],
    ['UninstallString', 'REG_SZ', `"${exe}" --kaldir`], ['NoModify', 'REG_DWORD', '1'], ['NoRepair', 'REG_DWORD', '1'],
    ['EstimatedSize', 'REG_DWORD', '290000']
  ];
  for (const [n, t, v] of vals) await reg(['add', UNINST_KEY, '/v', n, '/t', t, '/d', v, '/f']);
}

// Kurulu kopyada: kısayollar ve kaldırma kaydı (sürüm başına bir kez)
async function ensureRegistered(version) {
  if (!isInstalled()) return;
  const rec = path.join(app.getPath('userData'), 'kurulum.json');
  let last = {};
  try { last = JSON.parse(fs.readFileSync(rec, 'utf8')); } catch (_) {}
  if (last.v === version && last.exe === process.execPath) return;
  shortcut(startMenuLnk(), process.execPath);
  await registerUninstall(version);
  try { fs.writeFileSync(rec, JSON.stringify({ v: version, exe: process.execPath, at: Date.now() })); } catch (_) {}
}

// Kurulumdan sonra: indirilen klasörü silmeyi teklif et (kullanıcı onaylarsa)
async function offerCleanup(oldDir) {
  if (!looksLikeApp(oldDir)) return;
  const r = await dialog.showMessageBox({
    type: 'info', title: NAME, noLink: true, defaultId: 0, cancelId: 1,
    message: `${NAME} bilgisayarına kuruldu.`,
    detail: `Masaüstüne ve Başlat menüsüne kısayol eklendi. Bundan sonra oradan açabilirsin.\n\nİndirdiğin klasöre artık gerek yok:\n${oldDir}\n\nBu klasör silinsin mi?`,
    buttons: ['Klasörü sil', 'Kalsın']
  });
  if (r.response !== 0) return;
  for (let i = 0; i < 10; i++) {
    try { await fs.promises.rm(oldDir, { recursive: true, force: true }); log(`İndirilen klasör silindi: ${oldDir}`); return; } catch (_) { await new Promise((ok) => setTimeout(ok, 800)); }
  }
  log(`İndirilen klasör silinemedi: ${oldDir}`);
}

// Kaldır: kısayollar, başlangıç kaydı, kaldırma kaydı; uygulama kapanınca klasör ve ayarlar silinir
async function uninstall() {
  const r = await dialog.showMessageBox({
    type: 'warning', title: NAME, noLink: true, defaultId: 1, cancelId: 1,
    message: `${NAME} kaldırılsın mı?`,
    detail: 'Uygulama, kısayolları ve ayarları (kayıtlı hesaplar dahil) bilgisayardan silinir.',
    buttons: ['Kaldır', 'Vazgeç']
  });
  if (r.response !== 0) return false;
  for (const l of [desktopLnk(), startMenuLnk()]) { try { fs.unlinkSync(l); } catch (_) {} }
  try { app.setLoginItemSettings({ openAtLogin: false }); } catch (_) {}
  await reg(['delete', UNINST_KEY, '/f']);
  const dirs = [isInstalled() ? curDir() : null, app.getPath('userData')].filter(Boolean);
  const bat = path.join(os.tmpdir(), `hmc-kaldir-${Date.now()}.cmd`);
  fs.writeFileSync(bat, ['@echo off', 'chcp 65001 >nul', 'timeout /t 3 /nobreak >nul',
    ...dirs.map((d) => `rmdir /s /q "${d}"`), '(goto) 2>nul & del "%~f0"'].join('\r\n'), 'utf8');
  spawn('cmd.exe', ['/c', bat], { cwd: os.tmpdir(), detached: true, stdio: 'ignore', windowsHide: true }).unref();
  log(`${NAME} kaldırılıyor`);
  return true;
}

// Yeni kopya kendiliğinden açılamazsa kısayolları önceden hazırla
function shortcutsFor(exe) {
  try { fs.writeFileSync(path.join(app.getPath('userData'), 'simge.ico'), fs.readFileSync(path.join(__dirname, '..', 'assets', 'icon.ico'))); } catch (_) {}
  return shortcut(desktopLnk(), exe) && shortcut(startMenuLnk(), exe);
}

module.exports = { planMove, shortcutsFor, shouldInstall, install, isInstalled, ensureRegistered, offerCleanup, uninstall, installDir, enabled };
