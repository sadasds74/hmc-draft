'use strict';
// Discord "oynuyor" durumu (Rich Presence): Discord masaüstü uygulamasının yerel IPC hattı üzerinden.
// Ek paket gerekmez. Discord kapalıysa sessizce bekler, açılınca bağlanır.
const net = require('net');

const pipePath = (i) => (process.platform === 'win32' ? `\\\\?\\pipe\\discord-ipc-${i}` : `${process.env.XDG_RUNTIME_DIR || process.env.TMPDIR || '/tmp'}/discord-ipc-${i}`);

class DiscordPresence {
  constructor(log) {
    this.log = log || (() => {});
    this.clientId = '';
    this.sock = null;
    this.ready = false;
    this.connecting = false;
    this.want = null; // gösterilmesi istenen durum
    this.sentKey = '';
    this.lastSend = 0;
    this.timer = null;
    this.buf = Buffer.alloc(0);
  }

  setClientId(id) {
    id = String(id || '').trim();
    if (id === this.clientId) return;
    this.clientId = id;
    this.close();
  }

  close() {
    this.ready = false;
    this.sentKey = '';
    if (this.sock) { try { this.sock.destroy(); } catch (_) {} }
    this.sock = null;
  }

  send(op, data) {
    if (!this.sock) return;
    const body = Buffer.from(JSON.stringify(data), 'utf8');
    const head = Buffer.alloc(8);
    head.writeInt32LE(op, 0);
    head.writeInt32LE(body.length, 4);
    try { this.sock.write(Buffer.concat([head, body])); } catch (_) {}
  }

  connect(i = 0) {
    if (!this.clientId || this.sock || this.connecting) return;
    if (i > 9) { this.connecting = false; return; }
    this.connecting = true;
    const s = net.connect(pipePath(i));
    let opened = false;
    s.once('connect', () => {
      opened = true;
      this.connecting = false;
      this.sock = s;
      this.buf = Buffer.alloc(0);
      this.send(0, { v: 1, client_id: this.clientId });
    });
    s.on('data', (d) => this.onData(d));
    s.on('error', () => { if (!opened) { this.connecting = false; this.connect(i + 1); } });
    s.on('close', () => { if (this.sock === s) { this.sock = null; this.ready = false; this.sentKey = ''; } });
  }

  onData(d) {
    this.buf = Buffer.concat([this.buf, d]);
    while (this.buf.length >= 8) {
      const op = this.buf.readInt32LE(0);
      const len = this.buf.readInt32LE(4);
      if (this.buf.length < 8 + len) break;
      let msg = null;
      try { msg = JSON.parse(this.buf.slice(8, 8 + len).toString('utf8')); } catch (_) {}
      this.buf = this.buf.slice(8 + len);
      if (op === 1 && msg && msg.evt === 'READY') { this.ready = true; this.log('Discord durumuna bağlanıldı'); this.flush(true); }
      else if (op === 1 && msg && msg.evt === 'ERROR') this.log('Discord durumu hatası: ' + (msg.data && msg.data.message));
      else if (op === 2) { this.log('Discord bağlantıyı kapattı: ' + (msg && msg.message)); this.close(); }
      else if (op === 3) this.send(4, msg); // ping → pong
    }
  }

  // activity: Discord etkinliği ya da null (temizle)
  set(activity) {
    this.want = activity;
    if (!this.clientId) return;
    if (!this.sock) { this.connect(); return; }
    this.flush(false);
  }

  flush(force) {
    if (!this.ready) return;
    const key = JSON.stringify(this.want);
    if (!force && key === this.sentKey) return;
    // Discord sınırı: 20 sn'de 5 güncelleme; en sık 5 sn'de bir gönder
    const wait = 5000 - (Date.now() - this.lastSend);
    if (wait > 0 && !force) {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.flush(false), wait);
      return;
    }
    this.lastSend = Date.now();
    this.sentKey = key;
    this.send(1, { cmd: 'SET_ACTIVITY', args: { pid: process.pid, activity: this.want || undefined }, nonce: String(Date.now()) + Math.random().toString(36).slice(2, 6) });
  }
}

module.exports = { DiscordPresence };
