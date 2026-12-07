/**
 * useOnline.js
 *
 * Everything about playing against another person over the internet, except the game itself:
 *   • checks once whether the server supports online play (GET /api/online),
 *   • owns the WebSocket to /ws (one socket, opened when you choose an online option),
 *   • the lobby: Quick Match queue, create a room (4-letter code), join a room,
 *   • sends your game actions and hands the other player's actions to the game,
 *   • reconnects after a dropped connection and resumes the same match (the server keeps the action log).
 *
 * It knows no game rules. App.jsx registers what to do with a match and with the other player's moves:
 *   online.handlers.current = { onMatch(match), onRemoteAction(seat, action) }
 * where match = { code, token, seat, seed, pokemon: [seat0Pokemon, seat1Pokemon], log?: [{ seat, action }] }.
 *
 * Status:  'checking' | 'unavailable' | 'idle' | 'connecting' | 'searching' | 'waiting-room' | 'playing'
 */
import { useCallback, useEffect, useRef, useState } from 'react'

const TOKEN_KEY = 'arena.onlineToken'
const PING_MS = 20000
const RETRY_MS = [500, 1000, 2000, 4000, 8000]

function wsUrl() {
  // The desktop app's page is not served by the game server, so it says where the server is (desktop/preload.js)
  if (window.arenaDesktop?.wsUrl) return window.arenaDesktop.wsUrl
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`
}
function loadToken() {
  try { return sessionStorage.getItem(TOKEN_KEY) } catch { return null }
}
function saveToken(token) {
  try {
    if (token) sessionStorage.setItem(TOKEN_KEY, token)
    else sessionStorage.removeItem(TOKEN_KEY)
  } catch { /* ignore */ }
}

export function useOnline() {
  const [status, setStatus] = useState('checking')
  const [connected, setConnected] = useState(false)       // is the socket open right now?
  const [roomCode, setRoomCode] = useState(null)          // code to share while waiting for a friend
  const [error, setError] = useState(null)
  const [opponentAway, setOpponentAway] = useState(null)  // { until } while the other player is disconnected
  const [result, setResult] = useState(null)              // { winnerSeat, reason } when the server ends the match
  const [matchCode, setMatchCode] = useState(null)        // code of the match being played
  const [updateRequired, setUpdateRequired] = useState(false)  // desktop app older than the server

  const handlers = useRef({})
  const socket = useRef(null)
  const pending = useRef(null)          // message to send as soon as the socket opens
  const token = useRef(loadToken())     // identifies you in a running match (survives a page reload)
  const playing = useRef(false)
  const retry = useRef({ n: 0, timer: null })
  const pingTimer = useRef(null)
  const closing = useRef(false)
  const openRef = useRef(null)         // the latest `open`, so a retry can call it

  // Is online play supported by this server? (Not when running only `vite dev` or on a static host.)
  useEffect(() => {
    let stale = false
    fetch('/api/online', { headers: { Accept: 'application/json' } })
      .then(r => r.json())
      .then(d => {
        if (stale) return
        setUpdateRequired(!!d?.updateRequired)
        setStatus(s => (s === 'checking' ? (d && d.available ? 'idle' : 'unavailable') : s))
      })
      .catch(() => { if (!stale) setStatus(s => (s === 'checking' ? 'unavailable' : s)) })
    return () => { stale = true }
  }, [])

  const rawSend = useCallback((msg) => {
    const ws = socket.current
    if (ws && ws.readyState === WebSocket.OPEN) { ws.send(JSON.stringify(msg)); return true }
    return false
  }, [])

  const onMessage = useCallback((msg) => {
    switch (msg.type) {
      case 'waiting':
        setStatus(msg.mode === 'room' ? 'waiting-room' : 'searching')
        setRoomCode(msg.code || null)
        break
      case 'matched':
      case 'resumed': {
        playing.current = true
        token.current = msg.token
        saveToken(msg.token)
        retry.current.n = 0
        setStatus('playing'); setRoomCode(null); setError(null); setOpponentAway(null); setResult(null)
        setMatchCode(msg.code)
        handlers.current.onMatch?.({ code: msg.code, token: msg.token, seat: msg.seat, seed: msg.seed, pokemon: msg.pokemon, log: msg.log || [] })
        break
      }
      case 'action':
        handlers.current.onRemoteAction?.(msg.seat, msg.action)
        break
      case 'opponentLeft':
        setOpponentAway({ until: Date.now() + (msg.graceMs || 60000) })
        break
      case 'opponentBack':
        setOpponentAway(null)
        break
      case 'gameOver':
        playing.current = false
        saveToken(null); token.current = null
        setOpponentAway(null)
        setResult({ winnerSeat: msg.winnerSeat, reason: msg.reason })
        break
      case 'rejected':
        handlers.current.onRejected?.(msg.message)
        break
      case 'error':
        // A resume for a match that no longer exists: forget it and go back to a clean lobby
        if (/no longer available/i.test(msg.message) && !playing.current) { saveToken(null); token.current = null; setStatus('idle') }
        // A refused lobby request (bad code, full room ...) puts you back on the lobby buttons
        if (!playing.current) setStatus(st => (st === 'connecting' || st === 'searching' || st === 'waiting-room' ? 'idle' : st))
        setError(msg.message)
        break
      default:
    }
  }, [])

  const stopTimers = () => {
    clearInterval(pingTimer.current)
    clearTimeout(retry.current.timer)
  }

  /** Open the socket (if needed) and run `first` once it is open. */
  const open = useCallback((first) => {
    pending.current = first
    const existing = socket.current
    if (existing && existing.readyState === WebSocket.OPEN) {
      const msg = pending.current; pending.current = null
      if (msg) rawSend(msg)
      return
    }
    if (existing && existing.readyState === WebSocket.CONNECTING) return
    closing.current = false
    const ws = new WebSocket(wsUrl())
    socket.current = ws
    ws.onopen = () => {
      setConnected(true)
      const msg = pending.current
      pending.current = null
      if (playing.current && token.current) rawSend({ type: 'resume', token: token.current })
      else if (msg) rawSend(msg)
      clearInterval(pingTimer.current)
      pingTimer.current = setInterval(() => rawSend({ type: 'ping' }), PING_MS)
    }
    ws.onmessage = (e) => { if (socket.current !== ws) return; try { onMessage(JSON.parse(e.data)) } catch { /* ignore garbage */ } }
    ws.onclose = () => {
      if (socket.current !== ws) return        // an old socket that was replaced or left on purpose
      socket.current = null
      setConnected(false)
      stopTimers()
      if (closing.current) return
      if (playing.current && token.current) {
        // Dropped in the middle of a match: keep trying to get back in
        const wait = RETRY_MS[Math.min(retry.current.n++, RETRY_MS.length - 1)]
        retry.current.timer = setTimeout(() => openRef.current?.(null), wait)
      } else {
        setStatus(s => (s === 'playing' || s === 'unavailable' || s === 'checking' ? s : 'idle'))
        setRoomCode(null)
        if (pending.current || !playing.current) setError(e => e || 'Lost the connection to the server.')
      }
    }
    ws.onerror = () => { /* onclose follows */ }
  }, [onMessage, rawSend])

  useEffect(() => { openRef.current = open }, [open])

  // A match was running before the page was reloaded: get back into it
  useEffect(() => {
    if (token.current && status === 'idle') { playing.current = true; open(null) }
  }, [status, open])

  const begin = (msg, next) => { setError(null); setResult(null); setStatus(next); open(msg) }
  const quick  = useCallback((pokemon) => begin({ type: 'quick', pokemon }, 'connecting'), [open])       // eslint-disable-line
  const create = useCallback((pokemon) => begin({ type: 'create', pokemon }, 'connecting'), [open])     // eslint-disable-line
  const join   = useCallback((code, pokemon) => begin({ type: 'join', code, pokemon }, 'connecting'), [open]) // eslint-disable-line

  /** Cancel the queue / room, or (in a match) give up. Leaves the socket closed. */
  const leave = useCallback(() => {
    rawSend({ type: 'leave' })
    closing.current = true
    playing.current = false
    saveToken(null); token.current = null
    pending.current = null
    stopTimers()
    const ws = socket.current
    socket.current = null
    if (ws) setTimeout(() => ws.close(), 100)        // let the 'leave' message go out first
    setConnected(false); setRoomCode(null); setOpponentAway(null); setResult(null); setMatchCode(null); setError(null)
    setStatus(s => (s === 'unavailable' || s === 'checking' ? s : 'idle'))
  }, [rawSend])

  /** Send one of your game actions. Returns false if the connection is down (nothing was sent). */
  const sendAction = useCallback((action) => rawSend({ type: 'action', action }), [rawSend])
  const forfeit = useCallback(() => rawSend({ type: 'forfeit' }), [rawSend])

  useEffect(() => () => { closing.current = true; stopTimers(); socket.current?.close() }, [])

  return {
    status, connected, roomCode, error, opponentAway, result, matchCode, updateRequired,
    available: status !== 'unavailable' && status !== 'checking',
    setHandlers: (h) => { handlers.current = h },
    quick, create, join, leave, sendAction, forfeit,
    clearError: () => setError(null),
  }
}
