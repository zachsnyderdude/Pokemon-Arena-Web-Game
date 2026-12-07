/**
 * What the desktop app's private app://arena/ address serves. Plain Node (no Electron), so Jest tests it.
 *   • the built game from client/dist, with Range requests so the music streams,
 *   • /api/opponent and /api/online, forwarded to the hosted game server (which holds the API key).
 */
const fs = require('node:fs/promises');
const path = require('node:path');

const APP_HOST = 'arena';
const APP_ORIGIN = `app://${APP_HOST}`;
const DESIGN_W = 1280;
const DESIGN_H = 720;

const FORWARDED = new Set(['/api/opponent', '/api/online']);
// The free server sleeps when idle and takes about a minute to wake, so the start-up checks wait for it
const CHECK_TIMEOUT_MS = 90000;
const MOVE_TIMEOUT_MS = 30000;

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
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.webm': 'audio/webm',
  '.txt': 'text/plain; charset=utf-8'
};

/** Windows smaller than the desktop layout show the same layout scaled down. */
function zoomFactorFor(width, height) {
  return Math.min(width / DESIGN_W, height / DESIGN_H, 1);
}

function plain(status, text, headers = {}) {
  return new Response(text, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', ...headers } });
}

/** `Range: bytes=…` -> { start, end } (inclusive), null if unusable. */
function parseRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(size - Number(match[2]), 0);
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return start <= end && start < size ? { start, end } : null;
}

async function serveStatic(request, pathname, webRoot) {
  let rel;
  try { rel = decodeURIComponent(pathname); } catch { return plain(400, 'Bad request'); }
  const root = path.resolve(webRoot);
  let file = path.resolve(root, '.' + rel);
  if (file !== root && !file.startsWith(root + path.sep)) return plain(403, 'Forbidden');
  if (file === root) file = path.join(root, 'index.html');

  let data;
  try {
    data = await fs.readFile(file);
  } catch {
    return plain(404, 'Not found');
  }
  const headers = {
    'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
    'Accept-Ranges': 'bytes'
  };
  const wanted = request.headers.get('range');
  if (!wanted) {
    return new Response(data, { status: 200, headers: { ...headers, 'Content-Length': String(data.length) } });
  }
  const range = parseRange(wanted, data.length);
  if (!range) return plain(416, 'Range not satisfiable', { 'Content-Range': `bytes */${data.length}` });
  const part = data.subarray(range.start, range.end + 1);
  return new Response(part, {
    status: 206,
    headers: {
      ...headers,
      'Content-Length': String(part.length),
      'Content-Range': `bytes ${range.start}-${range.end}/${data.length}`
    }
  });
}

async function forward(request, pathname, { serverUrl, fetchImpl, rulesHash }) {
  const post = request.method === 'POST';
  if (!post && request.method !== 'GET') return plain(405, 'Use GET or POST.');
  try {
    const res = await fetchImpl(new URL(pathname, serverUrl).toString(), {
      method: request.method,
      headers: { Accept: 'application/json', ...(post ? { 'Content-Type': 'application/json' } : {}) },
      ...(post ? { body: await request.text() } : {}),
      signal: AbortSignal.timeout(post ? MOVE_TIMEOUT_MS : CHECK_TIMEOUT_MS)
    });
    let text = await res.text();
    if (pathname === '/api/online' && res.ok) {
      const online = JSON.parse(text);
      // A server that reports no hash is treated as compatible
      if (online.rules && rulesHash && online.rules !== rulesHash) {
        text = JSON.stringify({ available: false, updateRequired: true });
      }
    }
    return new Response(text, {
      status: res.status,
      headers: { 'Content-Type': res.headers.get('content-type') || 'application/json', 'Cache-Control': 'no-store' }
    });
  } catch {
    // Deliberately not JSON: the game then says "not reachable" and uses the Offline Bot
    return plain(503, 'The game server could not be reached.');
  }
}

/** @returns {(request: Request) => Promise<Response>} */
function createHandler({ webRoot, serverUrl, fetchImpl, rulesHash = null }) {
  return async function handle(request) {
    const url = new URL(request.url);
    if (url.host !== APP_HOST) return plain(404, 'Not found');
    if (FORWARDED.has(url.pathname)) return forward(request, url.pathname, { serverUrl, fetchImpl, rulesHash });
    if (request.method !== 'GET' && request.method !== 'HEAD') return plain(405, 'Method not allowed');
    return serveStatic(request, url.pathname, webRoot);
  };
}

module.exports = { createHandler, parseRange, zoomFactorFor, APP_HOST, APP_ORIGIN, DESIGN_W, DESIGN_H };
