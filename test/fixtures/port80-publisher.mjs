import { createServer } from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';

const hitsFile = process.argv[2];
const mode = process.argv[3] || 'jpeg';
const bodyFile = process.argv[4];
let hits = 0;

writeFileSync(hitsFile, '0', { mode: 0o666 });
createServer((req, res) => {
  if (req.url === '/health-probe') {
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('ok');
    return;
  }
  hits += 1;
  writeFileSync(hitsFile, String(hits));
  if (mode === 'html') {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<html><head><meta property="og:image" content="https://8.8.8.8/card.jpg"></head></html>');
    return;
  }
  res.writeHead(200, { 'content-type': 'image/jpeg' });
  res.end(readFileSync(bodyFile));
}).listen(80, '127.0.0.1');
