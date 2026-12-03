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
  constructor(log) { this.log = log || (() => {}); this.proc = null; this.sig = ''; }
  // list: [{ id, acc }] — yalnızca bu tuşlara bakılır
  start(list, onPress) {
    if (process.platform !== 'win32') return false;
    const defs = (list || []).map((x) => ({ id: x.id, acc: x.acc, p: parse(x.acc) })).filter((x) => x.p);
    const sig = JSON.stringify(defs.map((x) => [x.id, x.acc]));
    if (this.proc && this.sig === sig) return true;
    this.stop();
    if (!defs.length) return false;
    this.sig = sig;
    const script = [
      "$ErrorActionPreference='SilentlyContinue'",
      "Add-Type -TypeDefinition 'using System;using System.Runtime.InteropServices;public static class HmcKs{[DllImport(\"user32.dll\")]public static extern short GetAsyncKeyState(int v);}'",
      `$keys=@(${defs.map((d) => d.p.key).join(',')}); $mods=@(${defs.map((d) => `,@(${d.p.mods.join(',')})`).join('')}); $pp=${process.pid}; $n=0`,
      '$was=@($false) * $keys.Count',
      'while ($true) {',
      '  $md=@{}; foreach ($m in 0x10,0x11,0x12) { $md[$m] = ([HmcKs]::GetAsyncKeyState($m) -band 0x8000) -ne 0 }',
      '  for ($i=0; $i -lt $keys.Count; $i++) {',
      '    $down = ([HmcKs]::GetAsyncKeyState($keys[$i]) -band 0x8000) -ne 0',
      '    if ($down -and -not $was[$i]) {',
      '      $ok = $true',
      '      foreach ($m in 0x10,0x11,0x12) { if ((@($mods[$i]) -contains $m) -ne $md[$m]) { $ok = $false } }',
      "      if ($ok) { [Console]::Out.WriteLine('BAS ' + $i); [Console]::Out.Flush() }",
      '    }',
      '    $was[$i] = $down',
      '  }',
      '  Start-Sleep -Milliseconds 40',
      '  $n++; if ($n -ge 75) { $n = 0; if (-not (Get-Process -Id $pp -ErrorAction SilentlyContinue)) { exit } }',
      '}'
    ].join('\n');
    const enc = Buffer.from(script, 'utf16le').toString('base64');
    try {
      this.proc = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-EncodedCommand', enc], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    } catch (e) { this.log('Tuş izleyici başlatılamadı: ' + e.message); this.proc = null; return false; }
    let buf = '';
    this.proc.stdout.on('data', (d) => {
      buf += d.toString();
      let i;
      while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); const m = line.match(/^BAS (\d+)$/); if (m && defs[Number(m[1])]) { try { onPress(defs[Number(m[1])].id); } catch (_) {} } }
    });
    const pr = this.proc;
    pr.on('exit', () => { if (this.proc === pr) this.proc = null; });
    pr.on('error', () => { if (this.proc === pr) this.proc = null; });
    this.log(`Maç sırasında panel tuşları izleniyor: ${defs.map((d) => d.acc).join(', ')}`);
    return true;
  }
  stop() {
    if (this.proc) { try { this.proc.kill(); } catch (_) {} this.proc = null; this.log('Tuş izleme durdu'); }
    this.sig = '';
  }
}
module.exports = { KeyWatch, parse };
