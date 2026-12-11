const http = require('http');
const fs = require('fs');
const path = require('path');
const MIME = { html: 'text/html', js: 'text/javascript', css: 'text/css', json: 'application/json',
  png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml',
  woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf', ico: 'image/x-icon',
  mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav' };

const PORT = 8080;
const srv = http.createServer((req, res) => {
  let url = decodeURIComponent(req.url.split('?')[0]);
  if (url === '/') url = '/index.html';
  const fp = path.join(__dirname, '..', url);
  const ext = path.extname(fp).slice(1);
  fs.readFile(fp, (err, data) => {
    if (err) { res.writeHead(404); res.end('Not found: ' + url); return; }
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
});
srv.on('error', e => {
  if (e.code === 'EADDRINUSE') { console.log('Port ' + PORT + ' in use, trying ' + (PORT + 1)); srv.listen(PORT + 1); }
  else { console.error(e.message); process.exit(1); }
});
srv.listen(PORT, () => {
  const p = srv.address().port;
  console.log('Serving on http://localhost:' + p);
  console.log('Game: http://localhost:' + p + '/dist/M2_play.html?laps=3');
  // Open browser
  const { exec } = require('child_process');
  exec('start "" "http://localhost:' + p + '/dist/M2_play.html?laps=3"');
});
