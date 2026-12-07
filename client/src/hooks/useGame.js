/**
 * useGame.js
 *
 * Connects React to the game engine (../../src, via ../engine.js).
 *
 * The engine owns ALL game state and rules. This hook only:
 *   • creates a game and hands it to the UI,
 *   • turns UI events into engine actions:  dispatch({ actionType, moveId, target })
 *   • re-renders after every change (the engine object is mutated, so a version counter is bumped),
 *   • runs the opponent: whenever the engine says it is player 2's decision, it asks
 *     getOpponentAction(game) (a mock with ~1.5 s of simulated latency), dispatches the action it
 *     returns exactly like a normal player move, and repeats until control returns to you.
 *
 * The opponent's brain is either the LLM (through the /api/opponent proxy; see src/services/llmOpponent.js)
 * or the offline random bot. If the LLM fails for any reason the engine falls back to the offline bot for
 * that move, so the game never gets stuck. `llmEnabled` / `setLlmEnabled` switch between them.
 * After 3 failures in a row the toggle flips to Offline Bot for this session (`llmTripped`); clicking
 * "LLM Opponent" tries the LLM again. Reloading or starting a new game also clears it.
 *
 * While the opponent decides, `isOpponentThinking` is true and the UI locks your controls.
 *
 * Pause (`paused` / `setPaused`, single player only): the opponent does not move. A decision that arrives
 * meanwhile is held until you resume, so an LLM request is never wasted.
 *
 * Pop-ups (`popup` / `closePopup`): a refused move (showNotice) also opens a pop-up in the middle of
 * the screen, and each of YOUR phases opens a "what can I do now?" tip (data/phaseTips.js), unless the
 * player switched prompts off (`promptsOn`, from usePrompts; remembered).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Game, getOpponentAction, getOpponentDecision, resetLlmBreaker, isLlmBreakerOpen, seededRng } from '../engine'
import { phaseTip } from '../data/phaseTips'
import { REASONING_PREFIX } from '../data/logMarkers'
import { battleEventsFor } from '../data/battleEvents'
import { tutorialPhaseTip, TUTORIAL_TURNS } from '../data/tutorialTips'

const LLM_KEY = 'arena.llmOpponent'

function loadLlmSetting() {
  try { return localStorage.getItem(LLM_KEY) !== 'off' } catch { return true }   // on unless the player turned it off
}

export function useGame(cardData, savedPromptsOn = true, online = null) {
  // The engine object is mutated in place by the engine; `version` is bumped to re-render after each change.
  const [game, setGame] = useState(null)
  const [battleEvents, setBattleEvents] = useState([])               // moves used so far: the battle scene plays them
  const [gameId, setGameId] = useState(0)                           // changes with every new game (resets the battle scene)
  const [tutorial, setTutorial] = useState(false)                    // playing the guided 3-turn tutorial
  const [version, setVersion] = useState(0)
  const [notice, setNotice] = useState(null)
  const [llmPref, setLlmPref] = useState(loadLlmSetting)            // what the player chose (remembered)
  const [llmStatus, setLlmStatus] = useState({ state: 'checking' })  // can the LLM be used at all? (is an API key configured?)
  const [llmTripped, setLlmTripped] = useState(false)               // switched off after 3 failures in a row (this session only)
  const [errorPopup, setErrorPopup] = useState(null)                 // { kind: 'error', title, lines }
  const [dismissedTip, setDismissedTip] = useState(null)             // the phase whose tip was already closed
  const [pauseRequested, setPaused] = useState(false)
  const noticeTimer = useRef(null)
  const resumeWaiters = useRef([])                                   // opponent moves held back by the pause
  const pausedRef = useRef(false)

  // Which seat is yours: always 0 in a local game, 0 or 1 online (the server decides who goes first).
  const YOU = game ? (game.mySeat ?? 0) : 0
  const OPPONENT = 1 - YOU
  const isOnline = !!game && !!game.online

  // The tutorial is made of prompts, so they are always on there (the saved setting is not changed)
  const promptsOn = savedPromptsOn || tutorial
  // Tutorial: it is over after your 3rd turn ends (you go first, so that is turn 6) or when someone faints
  const tutorialDone = tutorial && !!game && (game.state.turnNumber > TUTORIAL_TURNS * 2 - 1 || game.phase === 'GAME_OVER')
  const yourTurnNumber = game ? Math.ceil(game.state.turnNumber / 2) : 1

  const bump = useCallback(() => setVersion(v => v + 1), [])

  const paused = pauseRequested && !isOnline
  useEffect(() => {
    pausedRef.current = paused
    if (!paused) resumeWaiters.current.splice(0).forEach(resume => resume())
  }, [paused])
  const whenResumed = useCallback(() => (pausedRef.current
    ? new Promise(resolve => resumeWaiters.current.push(resolve))
    : Promise.resolve()), [])

  /** Run an engine action for `actor` and tell the battle scene what happened (attack / defense moves only). */
  const play = useCallback((game, action, actor) => {
    const before = game.state.combatLog.length
    game.dispatch(action, actor)
    const events = battleEventsFor(game, action, actor, before, game.mySeat ?? 0)
    if (events.length) setBattleEvents(list => [...list, ...events])
  }, [])

  // Where the pointer was last (mouse, drag or finger): a refused move shows its little note there
  const pointer = useRef({ x: window.innerWidth / 2, y: window.innerHeight / 2 })
  useEffect(() => {
    const move = (e) => {
      const t = e.touches && e.touches[0] ? e.touches[0] : e
      if (typeof t.clientX === 'number') pointer.current = { x: t.clientX, y: t.clientY }
    }
    const events = ['pointerdown', 'pointermove', 'mousemove', 'dragover', 'drop', 'touchstart', 'touchmove']
    events.forEach(n => window.addEventListener(n, move, { passive: true, capture: true }))
    return () => events.forEach(n => window.removeEventListener(n, move, { capture: true }))
  }, [])
  const [toast, setToast] = useState(null)                           // { id, message, x, y }: the little note over the click
  const toastTimer = useRef(null)
  const toastId = useRef(0)

  /**
   * Explain why something was refused: in the side panel (it stays there until another move is refused),
   * in a little note over the spot you clicked (a couple of seconds), and, unless `popup: false`, also in a
   * pop-up in the middle of the screen that stays until it is closed. `popup: false` is for plain notices
   * (not refusals): they show in the side panel for 4 s only.
   */
  const showNotice = useCallback((message, { popup: asPopup = true } = {}) => {
    setNotice(message)
    clearTimeout(noticeTimer.current)
    if (!asPopup) noticeTimer.current = setTimeout(() => setNotice(null), 4000)
    if (asPopup && promptsOn) setErrorPopup({ kind: 'error', title: 'You can’t do that', lines: [message] })
    if (asPopup) {
      setToast({ id: ++toastId.current, message, x: pointer.current.x, y: pointer.current.y })
      clearTimeout(toastTimer.current)
      toastTimer.current = setTimeout(() => setToast(null), 2800)
    }
  }, [promptsOn])

  // When one of YOUR phases starts (or setup), its tip shows until closed — once per phase per turn.
  // Worked out from the engine on every render, so it follows the game without extra effects.
  const tipKey = game && !tutorialDone && (game.phase === 'SETUP' || game.decisionMaker() === YOU)
    ? `${game.state.turnNumber}-${game.phase}` : null
  const tip = promptsOn && tipKey && tipKey !== dismissedTip
    ? (tutorial ? tutorialPhaseTip(game.phase, yourTurnNumber) : phaseTip(game.phase))
    : null
  const popup = errorPopup ?? (tip ? { kind: 'phase', ...tip } : null)

  /** ✕ / click outside / Escape: close the refused-move pop-up first, then the phase tip. */
  const closePopup = useCallback(() => {
    if (errorPopup) setErrorPopup(null)
    else if (tipKey) setDismissedTip(tipKey)
  }, [errorPopup, tipKey])

  // Ask the server once whether an API key is configured. If not (or if there is no /api/opponent at all),
  // the game simply starts in Offline Bot mode: no failing requests, no warnings.
  useEffect(() => {
    let stale = false
    ;(async () => {
      try {
        const res = await fetch('/api/opponent', { headers: { Accept: 'application/json' } })
        const status = await res.json()
        if (!stale) setLlmStatus(res.ok && status && status.configured === true ? { state: 'ready' } : { state: 'unavailable', reason: 'no API key configured' })
      } catch {
        if (!stale) setLlmStatus({ state: 'unavailable', reason: 'LLM service not reachable' })
      }
    })()
    return () => { stale = true }
  }, [])

  // The LLM is used only when it is available, the player has it switched on, and it has not just failed 3 times
  const llmEnabled = llmStatus.state === 'ready' && llmPref && !llmTripped && !tutorial
  const llmNote = tutorial ? 'The tutorial always uses the Offline Bot'
    : llmStatus.state === 'unavailable' ? `LLM unavailable – ${llmStatus.reason}`
    : llmStatus.state === 'checking' ? 'Checking LLM…'
    : llmTripped && llmPref ? 'LLM switched off after 3 failed attempts – click LLM Opponent to retry' : null

  /** Switch the opponent between the LLM and the offline bot (remembered for next time). */
  const setLlmEnabled = useCallback((on) => {
    if (llmStatus.state !== 'ready') return          // nothing to switch while the LLM is unavailable
    setLlmTripped(false)                             // a click on either option clears the automatic switch-off
    setLlmPref(on)
    try { localStorage.setItem(LLM_KEY, on ? 'on' : 'off') } catch { /* private window: just not remembered */ }
    if (on && game) resetLlmBreaker(game)
  }, [game, llmStatus])

  /** Start a new game. The opponent does its free setup placements immediately (it is not a turn). */
  const startGame = useCallback(async (playerPokemon, opponentPokemon, { tutorial: isTutorial = false } = {}) => {
    const game = Game.create({
      cardData, pokemon: [playerPokemon, opponentPokemon],
      ...(isTutorial ? { rng: seededRng(2026) } : {}),
    })
    game.mySeat = 0
    for (let guard = 0; guard < 10 && game.getValidActions(1).some(a => a.actionType !== 'SETUP_DONE'); guard++) {
      game.dispatch(await getOpponentAction(game, { actor: 1, delayMs: 0 }), 1)
    }
    game.dispatch({ actionType: 'SETUP_DONE' }, 1)
    setTutorial(isTutorial)
    setBattleEvents([])
    setGameId(n => n + 1)
    setGame(game)
    setNotice(null)
    setErrorPopup(null)
    setDismissedTip(null)
    setLlmTripped(false)
    setPaused(false)
    bump()
  }, [cardData, bump])

  /**
   * Start (or, after a dropped connection, rebuild) an online match. Both players build the same game from
   * the server's seed; `log` holds the moves already played when you rejoin a running match.
   */
  const startOnlineGame = useCallback(({ seat, seed, pokemon, log = [] }) => {
    const game = Game.create({ cardData, pokemon, rng: seededRng(seed) })
    game.mySeat = seat
    game.online = true
    for (const { seat: who, action } of log) {
      try { game.dispatch(action, who) } catch (err) { console.error('Could not replay a move', action, err) }
    }
    setTutorial(false)
    setBattleEvents([])
    setGameId(n => n + 1)
    setGame(game)
    setNotice(null)
    setErrorPopup(null)
    setDismissedTip(null)
    setPaused(false)
    bump()
  }, [cardData, bump])

  /** The other player's move arrived from the server: run it exactly like a local move. */
  const applyRemote = useCallback((seat, action) => {
    if (!game) return
    try {
      play(game, action, seat)
    } catch (err) {
      console.error('Opponent move could not be applied (out of sync?)', action, err)
      showNotice('The game went out of sync with your opponent. Leave the match and start a new one.', { popup: false })
    }
    bump()
  }, [game, play, bump, showNotice])

  const endGame = useCallback(() => {
    online?.leave()
    setErrorPopup(null)
    setNotice(null)
    setToast(null)
    setLlmTripped(false)
    setTutorial(false)
    setBattleEvents([])
    setPaused(false)
    setGame(null)
    bump()
  }, [bump, online])

  /** Send one of YOUR actions to the engine. Returns true if the engine accepted it. */
  const dispatch = useCallback((action) => {
    if (!game) return false
    if (game.decisionMaker() === OPPONENT) {
      showNotice('Wait for your opponent to finish their turn.')
      return false
    }
    if (isOnline && online && !online.connected) {
      showNotice('Reconnecting to the server… try again in a moment.', { popup: false })
      return false
    }
    try {
      play(game, action, YOU)
      if (isOnline) online.sendAction(action)
      bump()
      return true
    } catch (err) {
      showNotice(err.message)
      return false
    }
  }, [game, bump, showNotice, play, YOU, OPPONENT, isOnline, online])

  /** Take back your last small action (placing, selling, discarding, levelling up ...). */
  const undo = useCallback(() => {
    if (game && !isOnline && game.decisionMaker() !== OPPONENT && game.undo()) bump()   // no undo online: it could not be shared
  }, [game, bump, isOnline, OPPONENT])

  /** Run any engine call that changes the game (e.g. the developer HP buttons) and re-render. */
  const mutate = useCallback((fn) => {
    if (!game) return
    fn(game)
    bump()
  }, [game, bump])

  // ── The asynchronous opponent loop ──────────────────────────────────
  useEffect(() => {
    if (!game || isOnline || tutorialDone || game.decisionMaker() !== OPPONENT) return undefined

    let cancelled = false
    ;(async () => {
      let action
      try {
        // LLM: no artificial delay (the request itself takes time). Offline bot: ~1.5 s simulated thinking.
        const decision = await getOpponentDecision(game, { actor: OPPONENT, llm: llmEnabled ? {} : null })
        action = decision.action
        await whenResumed()
        if (!cancelled) {
          if (decision.source === 'fallback' && isLlmBreakerOpen(game)) {
            // 3rd failure in a row: flip the toggle to Offline Bot instead of failing on every move
            setLlmTripped(true)
            showNotice(`LLM opponent failed 3 times in a row (${decision.warning}) Switched to the Offline Bot – click LLM Opponent to try again.`, { popup: false })
          } else if (decision.source === 'fallback') {
            showNotice(`LLM opponent unavailable (${decision.warning}) The offline bot played this move.`, { popup: false })
          } else if (decision.reasoning) {
            game.state.log(`${REASONING_PREFIX}${decision.reasoning}`)
          }
        }
      } catch (err) {
        // If the game moved on while the opponent was "thinking" (cancelled), its answer no longer matters
        if (!cancelled) console.error('Opponent could not choose an action', err)
        return
      }
      if (cancelled) return
      try {
        play(game, action, OPPONENT)
      } catch (err) {
        // Should not happen (the action came from the engine's own list of valid actions)
        console.error('Opponent action was rejected', action, err)
        const fallback = game.getValidActions(OPPONENT)[0]
        if (fallback) play(game, fallback, OPPONENT)
      }
      bump()
    })()

    return () => { cancelled = true }
  }, [game, version, bump, llmEnabled, showNotice, tutorialDone, play, isOnline, OPPONENT, whenResumed])

  // Dev server only: lets browser tests / the console poke the running game (window.__arena.game)
  useEffect(() => {
    if (import.meta.env.DEV) window.__arena = { game, bump, act: dispatch, play: (action, actor = 0) => { play(game, action, actor); bump() }, emit: (events) => setBattleEvents(list => [...list, ...events]) }
  }, [game, bump, play, dispatch])

  return {
    game,
    gameId,
    battleEvents,
    version,
    notice,
    showNotice,
    toast,
    popup,
    closePopup,
    startGame,
    startOnlineGame,
    applyRemote,
    endGame,
    dispatch,
    undo,
    paused,
    setPaused,
    mutate,
    bump,
    isOpponentThinking: !!game && !tutorialDone && game.decisionMaker() === OPPONENT,
    online: isOnline,
    mySeat: YOU,
    prompts: promptsOn,
    tutorial,
    tutorialDone,
    llmEnabled,
    llmAvailable: llmStatus.state === 'ready' && !tutorial,
    llmNote,
    setLlmEnabled,
  }
}
