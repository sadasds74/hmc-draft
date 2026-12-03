'use strict';
// GitHub Releases'tan otomatik güncelleme (klasör halindeki uygulama için).
// Yeni sürümün zip'ini geçici klasöre indirir; kullanıcı "Güncelle ve yeniden başlat" deyince
// uygulama kapanır, küçük bir betik zip'i açıp dosyaları uygulama klasörüne kopyalar
// (config.json'a dokunmaz) ve uygulamayı yeniden açar.

const https = require('https');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const log = require('./log');

const UA = { 'User-Agent': 'hmc-updater', Accept: 'application/vnd.github+json' };

function req(url, json, redirects = 0) {
  return new Promise((resolve, reject) => {
    const r = https.get(url, { headers: UA, timeout: 15000 }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirects < 5) {
        res.resume();
        return resolve(req(res.headers.location, json, redirects + 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('HTTP ' + res.statusCode)); }
      if (!json) return resolve(res);
      let b = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { b += d; });
      res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } });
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
    this.ready = null; // { version, file, notes }
    this.busy = false;
    this.exe = process.execPath;
    this.dir = path.dirname(process.execPath);
  }

  get canSelfUpdate() { return process.platform === 'win32' && require('electron').app.isPackaged; }
  get page() { return `https://github.com/${this.repo}/releases/latest`; }

  async check() {
    if (!this.repo || this.busy || this.ready) return this.ready;
    this.busy = true;
    try {
      const rel = await req(`https://api.github.com/repos/${this.repo}/releases/latest`, true);
      const ver = rel && rel.tag_name;
      if (!ver || !newer(ver, this.current)) return null;
      log(`Yeni sürüm bulundu: ${ver} (şu an ${this.current})`);
      const asset = (rel.assets || []).find((a) => /\.zip$/i.test(a.name));
      if (!this.canSelfUpdate || !asset) {
        this.ready = { version: ver, file: null, notes: rel.body || '' };
        this.onReady(this.ready);
        return this.ready;
      }
      const target = path.join(os.tmpdir(), `hmc-guncelleme-${ver}.zip`);
      const res = await req(asset.browser_download_url, false);
      await new Promise((resolve, reject) => {
        const out = fs.createWriteStream(target);
        res.pipe(out);
        out.on('finish', resolve);
        out.on('error', reject);
        res.on('error', reject);
      });
      if (asset.size && fs.statSync(target).size !== asset.size) throw new Error('indirme eksik');
      this.ready = { version: ver, file: target, notes: rel.body || '' };
      this.onReady(this.ready);
      return this.ready;
    } catch (e) {
      log('Güncelleme kontrolü başarısız: ' + e.message);
      return null;
    } finally {
      this.busy = false;
    }
  }

  // Uygulama kapandıktan sonra exe'yi değiştirip yeniden açan betik
  install(quit) {
    if (!this.ready || !this.ready.file) return false;
    const bat = path.join(os.tmpdir(), `hmc-guncelle-${Date.now()}.cmd`);
    const tmp = path.join(os.tmpdir(), `hmc-guncelleme-${Date.now()}`);
    const q = (p) => `"${p}"`;
    const ps = `$t=${"'"}${tmp}${"'"}; Expand-Archive -Force -LiteralPath ${"'"}${this.ready.file}${"'"} -DestinationPath $t; $k=Get-ChildItem $t; if ($k.Count -eq 1 -and $k[0].PSIsContainer) { $k[0].FullName } else { $t }`;
    fs.writeFileSync(bat, [
      '@echo off',
      'chcp 65001 >nul',
      'timeout /t 2 /nobreak >nul',
      `for /f "usebackq delims=" %%i in (\`powershell -NoProfile -ExecutionPolicy Bypass -Command "${ps.replace(/"/g, '\\"')}"\`) do set KAYNAK=%%i`,
      'set n=0',
      ':kopyala',
      `robocopy "%KAYNAK%" ${q(this.dir)} /E /R:1 /W:1 /NFL /NDL /NJH /NJS /NP >nul`,
      'if %errorlevel% lss 8 goto ac',
      'set /a n+=1',
      'timeout /t 1 /nobreak >nul',
      'if %n% lss 30 goto kopyala',
      'goto son',
      ':ac',
      `start "" ${q(this.exe)}`,
      ':son',
      `rmdir /s /q ${q(tmp)} 2>nul`,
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
