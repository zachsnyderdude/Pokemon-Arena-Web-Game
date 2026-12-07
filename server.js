/**
 * Production server for hosts that run a long-lived Node process (Render "Web Service").
 * - Serves the built game from client/dist (run `cd client && npm run build` first).
 * - GET/POST /api/opponent -> src/services/openrouterProxy.js, same as the Vercel function api/opponent.js
 *   and the Vite dev middleware, so all three behave alike.
 * - WebSocket /ws -> online matchmaking and match relay (src/online); GET /api/online says if it is on.
 * - GET /healthz -> 200 "ok" (Render health check).
 *
 * OPENROUTER_API_KEY / OPENROUTER_MODEL come from the host's environment variables (Render dashboard),
 * read on every request and never sent to the browser. Only dependency: `ws` (online play).
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { handleOpponentRequest, getStatus } = require('./src/services/openrouterProxy');
let attachOnline = null;
let onlineError = null;      // why online play is off (shown by /api/online, so a bad deploy is easy to diagnose)
try { ({ attachOnline } = require('./src/online/wsServer')); } catch (err) { onlineError = err.message; console.warn('Online play is off:', err.message); }   // needs the `ws` package

const { rulesHash } = require('./src/rulesHash');

let rules = null;            // lets the desktop app notice it is out of date
try { rules = rulesHash(); } catch (err) { console.warn('No rules hash:', err.message); }

const PORT = Number(process.env.PORT) || 3000;
const DIST = path.resolve(__dirname, 'client', 'dist');
const MAX_BODY_BYTES = 256 * 1024;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.opus': 'audio/ogg',
  '.webm': 'audio/webm',
  '.txt': 'text/plain; charset=utf-8'
};

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', chunk => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) { reject(new Error('too large')); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function handleApi(req, res) {
  if (req.method === 'GET') return sendJson(res, 200, getStatus(process.env));
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return sendJson(res, 405, { error: 'Use GET or POST.' });
  }
  let body = null;
  try {
    body = JSON.parse(await readBody(req));
  } catch (err) {
    if (err && err.message === 'too large') return sendJson(res, 413, { error: 'Request too large.' });
    /* bad JSON is reported as a bad request by the proxy */
  }
  const result = await handleOpponentRequest(body, process.env);
  return sendJson(res, result.status, result.body);
}

function serveFile(res, file, isIndex) {
  fs.stat(file, (err, stat) => {
    if (err || !stat.isFile()) {
      // SPA fallback: unknown non-file paths get the game page
      if (isIndex) { res.writeHead(500); return res.end('client/dist/index.html is missing: run the client build.'); }
      return serveFile(res, path.join(DIST, 'index.html'), true);
    }
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, {
      'Content-Type': TYPES[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600'
    });
    fs.createReadStream(file).pipe(res);
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/api/opponent') {
    return handleApi(req, res).catch(() => sendJson(res, 500, { error: 'Server error.' }));
  }
  if (url.pathname === '/api/online') return sendJson(res, 200, { available: !!online, rules, ...(online ? online.matchmaker.stats() : { reason: onlineError }) });
  if (url.pathname === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok'); }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }

  let rel;
  try { rel = decodeURIComponent(url.pathname); } catch { res.writeHead(400); return res.end(); }
  const file = path.resolve(DIST, '.' + rel);
  if (file !== DIST && !file.startsWith(DIST + path.sep)) { res.writeHead(403); return res.end(); }
  return serveFile(res, file === DIST ? path.join(DIST, 'index.html') : file, false);
});

let online = null;
if (attachOnline) {
  try {
    const cardData = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'public', 'assets', 'cards.json'), 'utf8'));
    online = attachOnline(server, { cardData });
  } catch (err) { onlineError = err.message; console.warn('Online play is off:', err.message); }
}

server.listen(PORT, '0.0.0.0', () => {
  const { configured, model } = getStatus(process.env);
  console.log(`Pokemon Arena listening on port ${PORT} (LLM ${configured ? `on, model ${model}` : 'off: OPENROUTER_API_KEY not set'})`);
});
