/** The desktop app's app:// handler (desktop/lib/serve.js) and the rules hash that guards online play. */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHandler, parseRange, zoomFactorFor } = require('../desktop/lib/serve');
const { rulesHash } = require('../src/rulesHash');

let tmp;
let webRoot;
beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'arenaDesktop'));
  webRoot = path.join(tmp, 'web');
  fs.mkdirSync(webRoot);
  fs.writeFileSync(path.join(webRoot, 'index.html'), '<!doctype html>game');
  fs.writeFileSync(path.join(webRoot, 'song one.mp3'), '0123456789');
  fs.writeFileSync(path.join(tmp, 'secret.txt'), 'secret');
});
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const offline = async () => { throw new Error('offline'); };
const make = (over = {}) => createHandler({ webRoot, serverUrl: 'https://server.test', fetchImpl: offline, ...over });
const get = (handle, url, headers) => handle(new Request(url, { headers }));
const json = body => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

describe('static files', () => {
  test('serves the page and encoded file names with their types', async () => {
    const handle = make();
    const page = await get(handle, 'app://arena/');
    expect(page.headers.get('content-type')).toMatch('text/html');
    expect(await page.text()).toContain('game');
    const song = await get(handle, 'app://arena/song%20one.mp3');
    expect(song.headers.get('content-type')).toBe('audio/mpeg');
    expect(await song.text()).toBe('0123456789');
  });

  test('never serves a file outside the build', async () => {
    const res = await get(make(), 'app://arena/..%2Fsecret.txt');
    expect(res.status).toBe(403);
  });

  test('missing files and other hosts are 404', async () => {
    expect((await get(make(), 'app://arena/nope.js')).status).toBe(404);
    expect((await get(make(), 'app://elsewhere/index.html')).status).toBe(404);
  });

  test('answers Range requests', async () => {
    const res = await get(make(), 'app://arena/song%20one.mp3', { range: 'bytes=2-4' });
    expect(res.status).toBe(206);
    expect(res.headers.get('content-range')).toBe('bytes 2-4/10');
    expect(await res.text()).toBe('234');
    expect((await get(make(), 'app://arena/song%20one.mp3', { range: 'bytes=20-' })).status).toBe(416);
  });

  test('parses open-ended and suffix ranges', () => {
    expect(parseRange('bytes=5-', 10)).toEqual({ start: 5, end: 9 });
    expect(parseRange('bytes=-3', 10)).toEqual({ start: 7, end: 9 });
    expect(parseRange('bytes=-', 10)).toBeNull();
  });
});

describe('forwarding to the game server', () => {
  test('passes a move request through', async () => {
    const calls = [];
    const handle = make({ fetchImpl: async (url, options) => { calls.push({ url, options }); return json({ ok: 1 }); } });
    const res = await handle(new Request('app://arena/api/opponent', { method: 'POST', body: '{"a":1}' }));
    expect(await res.json()).toEqual({ ok: 1 });
    expect(calls[0].url).toBe('https://server.test/api/opponent');
    expect(calls[0].options.method).toBe('POST');
    expect(calls[0].options.body).toBe('{"a":1}');
  });

  test('an unreachable server gives a 503 that is not JSON', async () => {
    const res = await get(make(), 'app://arena/api/opponent');
    expect(res.status).toBe(503);
    await expect(res.json()).rejects.toThrow();
  });

  test.each([
    ['matching rules', 'abc', { available: true, rules: 'abc' }],
    ['a server without a hash', 'abc', { available: true }]
  ])('online stays available with %s', async (_name, hash, body) => {
    const res = await get(make({ rulesHash: hash, fetchImpl: async () => json(body) }), 'app://arena/api/online');
    expect(await res.json()).toEqual(body);
  });

  test('different rules mean the app must be updated', async () => {
    const handle = make({ rulesHash: 'old', fetchImpl: async () => json({ available: true, rules: 'new' }) });
    const res = await get(handle, 'app://arena/api/online');
    expect(await res.json()).toEqual({ available: false, updateRequired: true });
  });
});

test('small windows are scaled down, large ones are not scaled up', () => {
  expect(zoomFactorFor(960, 540)).toBeCloseTo(0.75);
  expect(zoomFactorFor(1280, 1000)).toBe(1);
  expect(zoomFactorFor(2560, 1440)).toBe(1);
});

describe('rules hash', () => {
  const copyWith = (dir, engine, ai = 'x') => {
    const root = path.join(tmp, dir);
    fs.mkdirSync(path.join(root, 'src', 'services'), { recursive: true });
    fs.mkdirSync(path.join(root, 'public', 'assets'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src', 'Game.js'), engine);
    fs.writeFileSync(path.join(root, 'src', 'services', 'llm.js'), ai);
    fs.writeFileSync(path.join(root, 'public', 'assets', 'cards.json'), '{}');
    return rulesHash(root);
  };

  test('ignores line endings and the computer opponent, notices rule changes', () => {
    const base = copyWith('a', 'one\ntwo\n');
    expect(copyWith('b', 'one\r\ntwo\r\n', 'different')).toBe(base);
    expect(copyWith('c', 'one\nthree\n')).not.toBe(base);
  });
});
