'use strict';
// Basit günlük dosyası (sorun olursa gönderebilmen için). Şifre/anahtar yazılmaz.
const fs = require('fs');
const path = require('path');

let file = null;
const recent = new Map();

function log(msg) {
  const now = Date.now();
  const last = recent.get(msg);
  if (last && now - last < 60000) return; // aynı mesajı dakikada bir kez yaz
  recent.set(msg, now);
  const line = `[${new Date().toISOString()}] ${msg}\n`;
  if (!file) return;
  try {
    if (fs.existsSync(file) && fs.statSync(file).size > 1024 * 1024) fs.renameSync(file, file + '.eski');
    fs.appendFileSync(file, line);
  } catch (_) {}
}
log.init = (dir) => { file = path.join(dir, 'hud-gunluk.txt'); return file; };
log.file = () => file;

module.exports = log;
