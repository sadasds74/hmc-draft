'use strict';
// GitHub'dan otomatik güncelleme (HMC Browser'daki gibi):
// depodaki surum.json yeni bir sürüm söylüyorsa uygulama dosyasını (app.asar, birkaç yüz KB) indirir,
// SHA-256 ile doğrular; kullanıcı "Güncelle ve yeniden başlat" deyince uygulama kapanır,
// küçük bir betik resources\app.asar'ı yenisiyle değiştirip uygulamayı yeniden açar.
// exe ve Electron dosyalarına dokunulmaz (onlar değişirse yeni zip elle kurulur).

const https = require('https');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawn } = require('child_process');
const log = require('./log');

const UA = { 'User-Agent': 'hmc-updater', 'Cache-Control': 'no-cache' };

function get(url, redirects = 0) {
  return new Promise((resolve, reject) => {
    const r = https.get(url, { headers: UA, timeout: 20000 }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirects < 5) {
        res.resume();
        return resolve(get(res.headers.location, redirects + 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('HTTP ' + res.statusCode)); }
      const chunks = [];
      res.on('data', (d) => chunks.push(d));
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    });
    r.on('timeout', () => r.destroy(new Error('zaman aşımı')));
    r.on('error', reject);
  });
}

const parse = (v) => String(v || '').replace(/^v/i, '').split(/[.-]/).slice(0, 3).map((x) => parseInt(x, 10) || 0);
function newer(a, b) {
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

class Updater {
  constructor(repo, current, onReady) {
    this.repo = repo;
    this.current = current;
    this.onReady = onReady;
    this.ready = null; // { version, file, notes, manual }
    this.busy = false;
    this.exe = process.execPath;
    this.asar = path.join(process.resourcesPath || '', 'app.asar');
    this.raw = `https://raw.githubusercontent.com/${repo}/main`;
  }

  get canSelfUpdate() {
    try { return process.platform === 'win32' && require('electron').app.isPackaged && !!process.resourcesPath; } catch (_) { return false; }
  }
  get page() { return `https://github.com/${this.repo}`; }

  async check() {
    if (!this.repo || this.busy || this.ready) return this.ready;
    this.busy = true;
    try {
      const info = JSON.parse((await get(`${this.raw}/surum.json?t=${Date.now()}`)).toString('utf8'));
      if (!info || !info.version || !newer(info.version, this.current)) return null;
      log(`Yeni sürüm bulundu: ${info.version} (şu an ${this.current})`);
      // Electron'un ana sürümü değiştiyse sadece uygulama dosyası yetmez: yeni zip elle kurulur
      const needsFull = info.electron && process.versions.electron && String(info.electron).split('.')[0] !== process.versions.electron.split('.')[0];
      if (!this.canSelfUpdate || needsFull || !info.asar) {
        this.ready = { version: info.version, file: null, notes: info.notes || '', manual: true };
        this.onReady(this.ready);
        return this.ready;
      }
      const buf = await get(`${this.raw}/${info.asar}?t=${Date.now()}`);
      const sum = crypto.createHash('sha256').update(buf).digest('hex');
      if (info.sha256 && sum !== String(info.sha256).toLowerCase()) throw new Error('doğrulama tutmadı');
      // Electron'un fs'i .asar uzantılı dosyaları arşiv gibi açar; geçici dosyanın uzantısı bu yüzden farklı
      const target = path.join(os.tmpdir(), `hmc-draft-${info.version}.yeni`);
      fs.writeFileSync(target, buf);
      this.ready = { version: info.version, file: target, notes: info.notes || '' };
      this.onReady(this.ready);
      return this.ready;
    } catch (e) {
      log('Güncelleme kontrolü başarısız: ' + e.message);
      return null;
    } finally {
      this.busy = false;
    }
  }

  // Uygulama kapandıktan sonra app.asar'ı değiştirip uygulamayı yeniden açan betik
  install(quit) {
    if (!this.ready || !this.ready.file) return false;
    const bat = path.join(os.tmpdir(), `hmc-guncelle-${Date.now()}.cmd`);
    const q = (p) => `"${p}"`;
    fs.writeFileSync(bat, [
      '@echo off',
      'chcp 65001 >nul',
      'set n=0',
      ':bekle',
      'timeout /t 1 /nobreak >nul',
      `copy /y ${q(this.ready.file)} ${q(this.asar)} >nul 2>&1`,
      'if not errorlevel 1 goto ac',
      'set /a n+=1',
      'if %n% lss 40 goto bekle',
      'goto son',
      ':ac',
      `start "" ${q(this.exe)}`,
      ':son',
      `del ${q(this.ready.file)} 2>nul`,
      '(goto) 2>nul & del "%~f0"'
    ].join('\r\n'), 'utf8');
    spawn('cmd.exe', ['/c', bat], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    log(`Güncelleme kuruluyor: ${this.ready.version}`);
    quit();
    return true;
  }
}

module.exports = { Updater, newer };
