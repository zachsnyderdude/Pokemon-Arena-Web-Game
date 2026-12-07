CRITICAL RULE: Never read, inspect, or list image files (.png, .jpg, .webp), audio files, package-lock.json, or node_modules.

# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

Pokémon Arena! — a web adaptation of a tabletop 1v1 card battle game (Charizard, Gengar, Pikachu, Umbreon). The rules source of truth is `SPECS.md` (numbered sections 1–10: setup, deck/mat, economy, turn phases, stats, combat, leveling, status effects, tokens, passives); `SPECS_RULES.md` is a related rules doc. Source files cite the SPECS sections they implement — keep behavior aligned with the specs. The README also describes a planned LLM opponent that receives game state as JSON and returns JSON actions; player 2 is now an LLM opponent with an offline fallback: `getOpponentDecision()` in `src/Opponent.js` asks the LLM (`src/services/llmOpponent.js`, via the `/api/opponent` proxy to OpenRouter) and falls back to the random offline bot (~1.5 s) on any error, timeout (30 s; the server proxy gives OpenRouter 25 s), 429, bad JSON or illegal move. A UI toggle switches between "LLM Opponent" and "Offline Bot". The engine stays the only rule authority: the LLM is given `game.getValidActions()` and its answer must equal one of them.

## Commands

Two separate npm projects (no workspaces):

- Root (backend engine + tests): `npm install`, `npm test` (Jest, verbose). Single file: `npx jest test/CombatEngine.test.js`; single test: `npx jest -t "name pattern"`.
- `client/` (React UI): `cd client && npm install`, then `npm run dev` (Vite), `npm run build`, `npm run lint` (oxlint).
- `scripts/optimizeAssets.js` (`node scripts/optimizeAssets.js`) converts `public/assets/raw/**` to WebP in `public/assets/optimized/**` and builds a token sprite sheet. It requires `sharp`, which is not listed in root `package.json`, so install it first.

## Architecture

**Engine (`src/`, CommonJS, no UI/IO deps)** — pure game logic, exported via `src/index.js`:
- `Constants.js` — enums/rules numbers (`Phases`, `Rules`, `Tokens`, `StatusEffects`, `Elements`, ...). Change rule values here, not inline.
- `GameState` — turn state machine (setup → upkeep → main → attack → defense), active/defending player, winner, combat log. Delegates damage to `CombatEngine`.
- `Player` — hand, deck, mat, EP/AP economy, and player actions; `Deck`/`Card` model the 20 attack / 12 defense / 28 item composition and reshuffle rules.
- `Pokemon` — HP, stats, leveling, passives, status effects/tokens; `StatCalculator` maps 0–6 stats to threshold bonuses; `CombatEngine` computes damage including type matchups, stat bonuses, defense, and status/token modifiers.
- `Game` (`Game.js`) — the session object the UI and the opponent talk to. Every player move is a JSON action `{ actionType, moveId, target }` sent with `game.dispatch(action, actor)`; `getValidActions`, `preview` (confirm-dialog text and costs), `cardInfo` (damage/block breakdown, real AP/EP cost), `levelUpStatus` and `undo` also live here. All move validation and rules belong in the engine, never in React.
- `CardEffects.js` (what each move card's printed Effect text does: a handler per card id, hooked into `CombatEngine`; also AP cost rules), `Options.js` (optional choices cards offer, e.g. Rocky Helmet or Ember, asked via `game.questions(action)` and answered in `action.options`), `TypeChart.js` (type matchups), `ItemEffects.js` (item cards, incl. Held items), `CardInfo.js` (card output/cost calculator), `clone.js` (deep clone for undo and dry-run validation), `Opponent.js` (LLM-or-offline opponent), `LlmSnapshot.js` / `LlmPrompt.js` (what the LLM is sent: board snapshot + legal actions, system prompt), `services/llmOpponent.js` (request, parsing, validation, 3-failure breaker), `services/openrouterProxy.js` (server-side OpenRouter call; runs in `api/opponent.js` on Vercel and in the Vite dev middleware, never in the browser).
- Tests in `test/*.test.js` are split by SPECS topic (economy, turn state machine, passives, tokens, etc.); `Game.test.js` covers the session layer and plays whole games with the mock AI on both sides.

**Client (`client/`, Vite + React 19 + Tailwind 4, ESM)** — a thin UI over the engine. `vite.config.js` has a `game-engine` plugin that bundles the CommonJS engine in `../src` into the `virtual:engine` ES module (`client/src/engine.js` re-exports it), so no rules are duplicated. `hooks/useGame.js` owns the `Game`, dispatches actions, re-renders after each change and runs the async opponent loop (locks your controls while it thinks). `App.jsx` is the main screen; components in `components/` (PlayerMat, HandRow, Card, CardOverlay, CardPreview, GameChrome, ResourceDial, TokenBadge, tooltips). `hooks/useCardRegistry.js` fetches and caches `/assets/cards.json` (card display data and engine deck source, looked up by camelCase card ID); `useDeckPreloader.js` preloads images. `CardGridOverlay` shows groups of cards (discard pile via right-click > Expand, Refine's top 3, HM / TM / Poke Ball / Great Ball picks); `CardBonusBadge` lays the live "+X" text on every mat card, hover preview and enlarged card; the acting player's row (turn or defending) is drawn bigger (`BoardRow grow`). In the dev server, `window.__arena.game` exposes the running game for debugging. `InfoPopup` (GameChrome) is the centered pop-up for refused moves (`g.showNotice`, pass `{ popup: false }` for non-error notices) and per-phase tips (`data/phaseTips.js`, toggled with `g.phaseTips`). `hooks/useBattleMusic.js` plays every audio file in `public/assets/music/` (listed by the `music-playlist` Vite plugin as `virtual:music-playlist`) shuffled with crossfades once a battle starts. `RulesLink` is the top-right link to the rules site. Beside it, single-player games have a pause button (`PauseButton` / `PauseMenu`: resume, restart, back to start page); `g.paused` holds the opponent's move and pauses the music.

**Mobile** — phones/tablets show the identical desktop layout scaled down: a script in `client/index.html` sets the viewport width so screens smaller than 1280×720 lay out at desktop size (portrait shows a "turn your device sideways" notice, `.rotate-notice` in `index.css`). `client/src/touch.js` (installed in `main.jsx`) turns touch into the mouse events the UI already uses: finger drag → HTML5 drag events, press-and-hold → `contextmenu`; `isTouchInput()` skips hover previews. Keep new interactions on these same events (drag & drop, onContextMenu, onClick) and they work on touch automatically; use the `.app-screen` class (100dvh) for full-height containers, not `h-screen`.

**Assets** — `vite.config.js` sets `publicDir: '../public'`, so the root `public/assets/` (`cards.json`, `optimized/**` WebP images, `raw/**` sources) is served at `/assets/...`. `.claudeignore` excludes images, lockfiles and build output from Claude's view.

## Online play (two humans)

- `server.js` also runs a WebSocket at `/ws` (`ws` package, root dependency) and `GET /api/online` (availability). `src/online/Matchmaker.js` is the network-free logic (Quick Match queue, 4-letter room codes, referee, 60 s reconnect grace, forfeit); `src/online/wsServer.js` is the thin socket layer. Tests: `test/Matchmaker.test.js`, `test/Online.test.js`.
- Design: an **action relay**. The server picks a seed and the seats; both browsers build the same `Game` with `seededRng(seed)` and apply the same actions, and the server runs a third copy as referee (illegal or out-of-turn actions are refused). Consequence: the engine must stay deterministic. Never use `Math.random`/`Date.now` inside actions; reshuffles use each `Deck`'s own seed (`Deck.random()`), which lives in the game state.
- Client: `hooks/useOnline.js` (socket, lobby state, reconnect via a token in `sessionStorage`), `components/OnlineLobby.jsx`, `useGame(cardData, prompts, online)` (`startOnlineGame`, `applyRemote`). Your seat is `game.mySeat` (0 locally, 0 or 1 online): never hard-code seat 0/1 in the UI. No Undo online.
- Test locally: `cd client && npm run build`, `PORT=3000 node server.js`, open two browser windows at `http://localhost:3000` (or run `npm run dev` too: it proxies `/ws` and `/api/online` to port 3000).

## Desktop app (`desktop/`, Electron, Windows)

- A third npm project (CommonJS): `cd desktop && npm install`; `npm run build:web` then `npm start` to run; `npm run dist` builds the web client and writes the installer and portable `.exe` to `desktop/release/` (git-ignored). Icon: `desktop/assets/pokeball-pokemon-256.ico` (`build.win.icon`).
- It shows the unchanged `client/dist` from a private `app://arena/` address (`lib/serve.js`, tested by `test/Desktop.test.js`), so root-absolute paths work. `/api/opponent` and `/api/online` are forwarded to the hosted server (`config.js`, override with `ARENA_SERVER_URL`); the socket URL reaches the page as `window.arenaDesktop.wsUrl` (`preload.js`). No API key ships in the app.
- `src/rulesHash.js` fingerprints the engine and `cards.json`. The client build writes `dist/rules-hash.json` and `server.js` returns it from `/api/online`; if they differ the app asks the player to update before playing online. So after a rules change, redeploy the server and rebuild the app.

## LLM opponent setup

- Copy `.env.example` to `.env` (git-ignored, project root) and set `OPENROUTER_API_KEY` (optionally `OPENROUTER_MODEL`, default `nvidia/nemotron-3.5-lightning:free`; `nvidia/nemotron-3.5-super-vl:free` then `openrouter/free` are always added as fallback models; reasoning is switched off because "thinking" models timed out). These have no `VITE_` prefix so they never reach the browser bundle.
- Local: `cd client && npm run dev` serves `/api/opponent` through a Vite middleware. Deployed: Vercel runs `api/opponent.js` (set the same variables in the Vercel project; `vercel.json` is included).
- With no key (or no `/api/opponent`, e.g. a static host) the game checks `GET /api/opponent` once at start-up and runs in Offline Bot mode: the LLM toggle is disabled and labelled "LLM unavailable – no API key configured". No failing requests are made.
- Deploying: commit `public/assets/optimized/**` (the card/mat images; `.gitignore` has an exception for them, `public/assets/raw` stays ignored), then import the repo in Vercel (root directory = repo root; `vercel.json` sets install/build/output) and add `OPENROUTER_API_KEY` as an environment variable.
- Use the "Offline Bot" toggle while testing to avoid spending OpenRouter's free daily requests.

## Notes

- Root `package.json` is CommonJS; `client/package.json` is `"type": "module"` — don't mix module styles across the two.
- Git working tree shows `public/assets/optimized/**` and some client files as staged deletions; check `git status` before assuming assets exist locally.
