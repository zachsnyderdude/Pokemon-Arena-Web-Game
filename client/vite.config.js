import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig, loadEnv } from 'vite'
import { createRequire } from 'node:module'
import { rolldown } from 'rolldown'
import path from 'node:path'
import fs from 'node:fs'

/**
 * The game engine lives in ../src as CommonJS (so Jest can test it). Browsers can't load CommonJS,
 * so this plugin bundles the engine into one ES module and serves it as `virtual:engine`:
 *
 *     import engine from 'virtual:engine'
 *     const { Game, getOpponentAction } = engine
 *
 * All game rules stay in ../src; the React client only imports them. The bundle is rebuilt when an
 * engine file changes (dev server reloads the page).
 */
function gameEngine() {
  const VIRTUAL = 'virtual:engine'
  const RESOLVED = '\0' + VIRTUAL
  const ENTRY = path.resolve(import.meta.dirname, '../src/index.js').replace(/\\/g, '/')

  return {
    name: 'game-engine',
    resolveId(id) {
      return id === VIRTUAL ? RESOLVED : null
    },
    async load(id) {
      if (id !== RESOLVED) return null
      const bundle = await rolldown({
        input: 'engine-entry',
        platform: 'browser',
        logLevel: 'silent',
        plugins: [{
          name: 'engine-entry',
          resolveId(source) { return source === 'engine-entry' ? source : null },
          load(source) {
            return source === 'engine-entry'
              ? `import engine from ${JSON.stringify(ENTRY)};\nexport default engine;\n`
              : null
          },
        }],
      })
      const { output } = await bundle.generate({ format: 'esm' })
      // Reload when any engine source file changes
      const files = await bundle.watchFiles
      for (const f of files ?? []) {
        if (f.includes('/src/') || f.includes('\\src\\')) this.addWatchFile(f)
      }
      await bundle.close()
      return output[0].code
    },
  }
}

/**
 * Dev-server twin of the Vercel function api/opponent.js: POST /api/opponent forwards the request to
 * OpenRouter using OPENROUTER_API_KEY from the git-ignored .env in the project root. The key is only
 * ever read here on the server side; it is never sent to (or bundled into) the browser.
 */
function opponentProxy(env) {
  const require = createRequire(import.meta.url)
  return {
    name: 'opponent-proxy',
    configureServer(server) {
      server.middlewares.use('/api/opponent', async (req, res) => {
        res.setHeader('Content-Type', 'application/json')
        res.setHeader('Cache-Control', 'no-store')
        if (req.method === 'GET') {
          const { getStatus } = require('../src/services/openrouterProxy.js')
          return res.end(JSON.stringify(getStatus(env)))
        }
        if (req.method !== 'POST') {
          res.statusCode = 405
          return res.end(JSON.stringify({ error: 'Use GET or POST.' }))
        }
        let raw = ''
        for await (const chunk of req) raw += chunk
        let body = null
        try { body = JSON.parse(raw) } catch { /* handled as a bad request */ }
        // loaded on every call, so edits to the proxy code apply without restarting
        const { handleOpponentRequest } = require('../src/services/openrouterProxy.js')
        const result = await handleOpponentRequest(body, env)
        res.statusCode = result.status
        res.end(JSON.stringify(result.body))
      })
    },
  }
}

/** The build copies the whole public/ folder; the large raw source images are never needed by the game. */
function dropRawAssets() {
  let outDir = ''
  return {
    name: 'drop-raw-assets',
    apply: 'build',
    configResolved(config) { outDir = path.resolve(config.root, config.build.outDir) },
    closeBundle() { fs.rmSync(path.join(outDir, 'assets', 'raw'), { recursive: true, force: true }) },
  }
}

/**
 * Battle music playlist: every audio file in ../public/assets/music becomes `virtual:music-playlist`
 * (an array of URLs like '/assets/music/battle-1.mp3'), so adding a song = dropping a file in that
 * folder. Only the file NAMES are read here; the audio itself is served from public/ as usual.
 * The dev server reloads the playlist when a file is added or removed.
 */
const MUSIC_DIR = path.resolve(import.meta.dirname, '..', 'public', 'assets', 'music')
const MUSIC_EXT = /\.(mp3|ogg|m4a|wav|webm|opus)$/i
function musicPlaylist() {
  const VIRTUAL = 'virtual:music-playlist'
  const RESOLVED = '\0' + VIRTUAL
  const list = () => {
    try {
      return fs.readdirSync(MUSIC_DIR).filter(f => MUSIC_EXT.test(f)).sort()
        .map(f => `/assets/music/${encodeURIComponent(f)}`)
    } catch { return [] }   // no music folder yet: the game simply plays without music
  }
  return {
    name: 'music-playlist',
    resolveId(id) { return id === VIRTUAL ? RESOLVED : null },
    load(id) { return id === RESOLVED ? `export default ${JSON.stringify(list())}` : null },
    configureServer(server) {
      server.watcher.add(MUSIC_DIR)
      const refresh = (file) => {
        if (!path.resolve(file).startsWith(MUSIC_DIR)) return
        const mod = server.moduleGraph.getModuleById(RESOLVED)
        if (mod) server.moduleGraph.invalidateModule(mod)
        server.ws.send({ type: 'full-reload' })
      }
      server.watcher.on('add', refresh)
      server.watcher.on('unlink', refresh)
    },
  }
}

/** Records which version of the rules this build plays by; the desktop app compares it with the server's. */
function rulesHashFile() {
  const { rulesHash } = createRequire(import.meta.url)('../src/rulesHash.js')
  return {
    name: 'rules-hash',
    apply: 'build',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'rules-hash.json', source: JSON.stringify({ rules: rulesHash() }) })
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  // '' = load every variable (including OPENROUTER_*, which have no VITE_ prefix) from ../.env, server side only
  const env = { ...loadEnv(mode, path.resolve(import.meta.dirname, '..'), ''), ...process.env }
  return {
  plugins: [
    react(),
    tailwindcss(),
    gameEngine(),
    opponentProxy(env),
    dropRawAssets(),
    musicPlaylist(),
    rulesHashFile(),
  ],
  resolve: {
    alias: {
      // Use import.meta.dirname (ESM-native, no __dirname warning)
      '@': import.meta.dirname + '/src',
    },
  },
  // Serve the top-level public/ folder so /assets/cards.json and
  // /assets/optimized/** resolve correctly in the browser without copying files.
  publicDir: '../public',
  server: {
    fs: {
      allow: ['..'],
    },
    // Online play in dev: run `node server.js` (port 3000) next to `npm run dev`; these two paths go to it
    proxy: {
      '/ws': { target: 'ws://localhost:3000', ws: true },
      '/api/online': 'http://localhost:3000',
    },
  },
  }
})
