/**
 * A fingerprint of everything that has to match for two copies of a match to stay in step: the engine
 * files and cards.json. The client build writes it to dist/rules-hash.json and server.js reports it in
 * GET /api/online, so an out-of-date desktop app is told to update instead of desyncing mid-match.
 * Line endings are normalised, so a Windows checkout and a Linux server agree.
 * (Node only: not part of the browser engine bundle.)
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

// Only the computer opponent uses these, so changing them cannot desync an online match
const IGNORED = new Set(['services', 'Opponent.js', 'LlmPrompt.js', 'LlmSnapshot.js', 'rulesHash.js']);

function sourceFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter(entry => !IGNORED.has(entry.name))
    .flatMap(entry => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) return sourceFiles(full);
      return entry.name.endsWith('.js') ? [full] : [];
    });
}

function rulesHash(root = path.resolve(__dirname, '..')) {
  const files = [...sourceFiles(path.join(root, 'src')), path.join(root, 'public', 'assets', 'cards.json')]
    .map(file => ({ file, name: path.relative(root, file).split(path.sep).join('/') }))
    .sort((a, b) => (a.name < b.name ? -1 : 1));
  const hash = crypto.createHash('sha256');
  for (const { file, name } of files) {
    hash.update(`${name}\n${fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')}\n`);
  }
  return hash.digest('hex').slice(0, 16);
}

module.exports = { rulesHash };
