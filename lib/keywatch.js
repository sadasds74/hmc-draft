'use strict';
// Maç sırasında oyun penceresi öndeyken LoL diğer programların kısayollarını engelleyebiliyor.
// Bu yüzden maç süresince YALNIZCA seçilen panel tuşunun basılı olup olmadığına bakılır
// (Windows GetAsyncKeyState; başka hiçbir tuşa bakılmaz, hiçbir şey kaydedilmez). Maç bitince durur.
const { spawn } = require('child_process');

const VK_MOD = { Ctrl: 0x11, Control: 0x11, CommandOrControl: 0x11, Alt: 0x12, Shift: 0x10 };
function vkOf(key) {
  const k = String(key || '').trim();
  let m;
  if ((m = k.match(/^F([1-9]|1[0-9]|2[0-4])$/i))) return 0x6f + Number(m[1]);
  if (/^Tab$/i.test(k)) return 0x09;
  if (/^[A-Z]$/i.test(k)) return k.toUpperCase().charCodeAt(0);
  if (/^[0-9]$/.test(k)) return 0x30 + Number(k);
  if ((m = k.match(/^num([0-9])$/i))) return 0x60 + Number(m[1]);
  const named = { Space: 0x20, Insert: 0x2d, Delete: 0x2e, Home: 0x24, End: 0x23, PageUp: 0x21, PageDown: 0x22, Pause: 0x13, Scrolllock: 0x91, Up: 0x26, Down: 0x28, Left: 0x25, Right: 0x27 };
  return named[k] || 0;
}
function parse(acc) {
  const parts = String(acc || '').split('+').map((x) => x.trim()).filter(Boolean);
  if (!parts.length) return null;
  const key = vkOf(parts[parts.length - 1]);
  if (!key) return null;
  const mods = parts.slice(0, -1).map((p) => VK_MOD[p]).filter(Boolean);
  return { key, mods };
}

class KeyWatch {
  constructor(log) { this.log = log || (() => {}); this.proc = null; this.acc = ''; }
  start(acc, onPress) {
    if (process.platform !== 'win32') return false;
    if (this.proc && this.acc === acc) return true;
    this.stop();
    const p = parse(acc);
    if (!p) { this.log(`Panel tuşu izlenemiyor: ${acc}`); return false; }
    this.acc = acc;
    const script = [
      "$ErrorActionPreference='SilentlyContinue'",
      "Add-Type -TypeDefinition 'using System;using System.Runtime.InteropServices;public static class HmcKs{[DllImport(\"user32.dll\")]public static extern short GetAsyncKeyState(int v);}'",
      `$k=${p.key}; $need=@(${p.mods.join(',')}); $pp=${process.pid}; $was=$false; $n=0`,
      'while ($true) {',
      '  $down = ([HmcKs]::GetAsyncKeyState($k) -band 0x8000) -ne 0',
      '  if ($down -and -not $was) {',
      '    $ok = $true',
      '    foreach ($m in 0x10,0x11,0x12) { $isDown = ([HmcKs]::GetAsyncKeyState($m) -band 0x8000) -ne 0; if (($need -contains $m) -ne $isDown) { $ok = $false } }',
      "    if ($ok) { [Console]::Out.WriteLine('BAS'); [Console]::Out.Flush() }",
      '  }',
      '  $was = $down',
      '  Start-Sleep -Milliseconds 40',
      '  $n++; if ($n -ge 75) { $n = 0; if (-not (Get-Process -Id $pp -ErrorAction SilentlyContinue)) { exit } }',
      '}'
    ].join('\n');
    const enc = Buffer.from(script, 'utf16le').toString('base64');
    try {
      this.proc = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-EncodedCommand', enc], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    } catch (e) { this.log('Panel tuşu izleyici başlatılamadı: ' + e.message); this.proc = null; return false; }
    let buf = '';
    this.proc.stdout.on('data', (d) => {
      buf += d.toString();
      let i;
      while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (line === 'BAS') { try { onPress(); } catch (_) {} } }
    });
    this.proc.on('exit', () => { this.proc = null; });
    this.proc.on('error', () => { this.proc = null; });
    this.log(`Maç sırasında panel tuşu izleniyor: ${acc}`);
    return true;
  }
  stop() {
    if (this.proc) { try { this.proc.kill(); } catch (_) {} this.proc = null; this.log('Panel tuşu izleme durdu'); }
    this.acc = '';
  }
}
module.exports = { KeyWatch, parse };
