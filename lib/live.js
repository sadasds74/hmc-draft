'use strict';
// Riot'un resmi Live Client Data API'si. Sadece maç sırasında, oyunu oynayan
// bilgisayarda açılır. Sertifikası kendinden imzalı olduğu için doğrulama
// yalnızca bu yerel adres için kapatılır.

const https = require('https');
const fs = require('fs');

const agent = new https.Agent({ rejectUnauthorized: false, keepAlive: true });

function fetchAll() {
  return new Promise((resolve, reject) => {
    const req = https.get({
      host: '127.0.0.1',
      port: 2999,
      path: '/liveclientdata/allgamedata',
      agent,
      timeout: 1500
    }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { body += c; });
      res.on('end', () => {
        if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode}`));
        try { resolve(JSON.parse(body)); } catch (e) { reject(e); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('zaman aşımı')));
    req.on('error', reject);
  });
}

// --mock: örnek maç verisi, süre gerçek zamanla ilerler
let mockBase = null;
let mockStart = 0;
function mock(file, ended) {
  if (!mockBase) {
    mockBase = JSON.parse(fs.readFileSync(file, 'utf8'));
    mockStart = Date.now();
  }
  const data = JSON.parse(JSON.stringify(mockBase));
  data.gameData.gameTime += (Date.now() - mockStart) / 1000;
  if (ended) data.events.Events.push({ EventID: 999, EventName: 'GameEnd', EventTime: data.gameData.gameTime, Result: 'Win' });
  return data;
}

module.exports = { fetchAll, mock };
