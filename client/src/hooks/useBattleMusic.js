/**
 * useBattleMusic.js
 *
 * Background battle music. Plays every song in public/assets/music (listed at build time by the
 * `music-playlist` plugin in vite.config.js) in a shuffled order, forever, crossfading from one song
 * into the next so there is no gap or hard cut.
 *
 *   const music = useBattleMusic(gameIsRunning, gameIsPaused)   pausing stops the song where it is
 *   music.enabled / music.setEnabled(bool)     on / off (remembered)
 *   music.volume  / music.setVolume(0..1)      master volume (remembered)
 *   music.available                            false when the music folder is empty
 *   music.title                                name of the song that is playing (from its file name)
 *
 * It starts only when `active` becomes true (after "Start Battle!" — that click also lets the browser
 * play sound) and fades out when it becomes false again (back to the Pokémon pick screen).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import playlist from 'virtual:music-playlist'

const FADE_MS = 4000           // crossfade length between two songs
const START_FADE_MS = 2500     // fade-in of the first song
const STOP_FADE_MS = 1500      // fade-out when leaving the battle
const TICK_MS = 250            // how often we check whether the song is nearly over
const ENABLED_KEY = 'arena.musicEnabled'
const VOLUME_KEY = 'arena.musicVolume'

const load = (key, fallback) => {
  try { const v = localStorage.getItem(key); return v === null ? fallback : JSON.parse(v) } catch { return fallback }
}
const save = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* not remembered */ } }

/** '/assets/music/Battle%20Theme%20(Gym).mp3' → 'Battle Theme (Gym)' */
const titleOf = (url) => decodeURIComponent(url.split('/').pop()).replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ')

/** A shuffled copy that does not start with `avoid` (so a song never plays twice in a row). */
function shuffled(list, avoid) {
  const a = [...list]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]]
  }
  if (a.length > 1 && a[0] === avoid) [a[0], a[1]] = [a[1], a[0]]
  return a
}

/**
 * The player itself (plain JS, no React): a shuffled queue of songs, each an <audio> element with its
 * own fade "gain" (0..1) multiplied by the master volume. Two songs overlap only during a crossfade.
 *
 * Volume goes through the Web Audio API (a GainNode per song) because iPhones / iPads ignore
 * `audio.volume` set from code; without it the crossfade and the volume slider would not work there.
 * Browsers without Web Audio fall back to `audio.volume`.
 */
class CrossfadePlayer {
  constructor(urls, onTitle) {
    this.urls = urls
    this.onTitle = onTitle
    this.master = 0
    this.tracks = []       // [{ audio, gain, fadeTimer, crossing, node }]
    this.current = null
    this.queue = []
    this.lastUrl = null
    this.errors = 0
    this.running = false
    this.paused = false
    this.tick = null
    this.ctx = null
  }

  /** The shared AudioContext (created on first use; null if the browser has none). */
  audioContext() {
    if (this.ctx === null) {
      const AC = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext)
      try { this.ctx = AC ? new AC() : false } catch { this.ctx = false }
    }
    return this.ctx || null
  }

  /** Mobile browsers start audio "suspended" until a tap: resume now, or on the next tap / key. */
  unlock() {
    const ctx = this.audioContext()
    if (!ctx || ctx.state !== 'suspended') return
    ctx.resume().catch(() => {})
    const resume = () => {
      ctx.resume().catch(() => {})
      if (ctx.state === 'running') {
        window.removeEventListener('pointerdown', resume, true)
        window.removeEventListener('keydown', resume, true)
      }
    }
    window.addEventListener('pointerdown', resume, true)
    window.addEventListener('keydown', resume, true)
  }

  setMaster(v) {
    this.master = v
    for (const t of this.tracks) this.apply(t)
  }

  apply(t) {
    const level = Math.min(1, Math.max(0, t.gain * this.master))
    if (t.node) t.node.gain.value = level
    else t.audio.volume = level
  }

  /** Ramp a track's gain to `to` over `ms`, then call onDone. */
  fade(t, to, ms, onDone) {
    clearInterval(t.fadeTimer)
    const from = t.gain
    const start = performance.now()
    t.fadeTimer = setInterval(() => {
      const k = Math.min(1, (performance.now() - start) / ms)
      t.gain = from + (to - from) * k
      this.apply(t)
      if (k >= 1) { clearInterval(t.fadeTimer); if (onDone) onDone() }
    }, 50)
  }

  dispose(t) {
    clearInterval(t.fadeTimer)
    t.disposed = true
    if (t.node) { try { t.source.disconnect(); t.node.disconnect() } catch { /* already disconnected */ } }
    t.audio.pause()
    t.audio.removeAttribute('src')
    t.audio.load()
    this.tracks = this.tracks.filter(x => x !== t)
  }

  nextUrl() {
    if (this.queue.length === 0) this.queue = shuffled(this.urls, this.lastUrl)
    this.lastUrl = this.queue.shift()
    return this.lastUrl
  }

  /** Start the next song, fading it in over `ms`; the song before it fades out at the same time. */
  playNext(ms = FADE_MS) {
    if (!this.running || this.urls.length === 0) return
    const url = this.nextUrl()
    const t = { audio: new Audio(url), gain: 0, fadeTimer: null, crossing: false, disposed: false, node: null, source: null }
    t.audio.preload = 'auto'
    const ctx = this.audioContext()
    if (ctx) {
      try {
        t.source = ctx.createMediaElementSource(t.audio)
        t.node = ctx.createGain()
        t.source.connect(t.node).connect(ctx.destination)
      } catch { t.node = null; t.source = null }   // fall back to audio.volume
    }
    this.apply(t)

    t.audio.addEventListener('error', () => {
      // a missing / unplayable file: skip it (and give up if every song fails)
      if (t.disposed || this.current !== t) return
      this.errors += 1
      this.dispose(t)
      this.current = null
      if (this.errors < this.urls.length) this.playNext(START_FADE_MS)
    })
    t.audio.addEventListener('playing', () => { this.errors = 0 })
    t.audio.addEventListener('ended', () => {
      // a song that ends before its crossfade started (very short file): move on straight away
      if (this.current === t && !t.crossing) { t.crossing = true; this.playNext(START_FADE_MS) }
      this.dispose(t)
    })

    const previous = this.current
    if (previous) { previous.crossing = true; this.fade(previous, 0, ms, () => this.dispose(previous)) }
    this.current = t
    this.tracks.push(t)
    this.onTitle(titleOf(url))

    t.audio.play().then(() => {
      this.fade(t, 1, ms)
      if (this.paused) t.audio.pause()
    }).catch(() => {
      // the browser blocked sound until the next click / key press: start then
      const resume = () => {
        window.removeEventListener('pointerdown', resume)
        window.removeEventListener('keydown', resume)
        if (this.current === t && this.running) t.audio.play().then(() => this.fade(t, 1, ms)).catch(() => {})
      }
      window.addEventListener('pointerdown', resume)
      window.addEventListener('keydown', resume)
    })
  }

  /** Hold every song where it is, or carry on from there. */
  setPaused(on) {
    this.paused = on
    if (!this.running) return      // songs that are fading out after the battle stay as they are
    for (const t of this.tracks) {
      if (on) t.audio.pause()
      else t.audio.play().catch(() => {})
    }
  }

  start() {
    if (this.running || this.urls.length === 0) return
    this.running = true
    this.paused = false
    this.errors = 0
    this.unlock()
    this.queue = shuffled(this.urls, this.lastUrl)
    this.playNext(START_FADE_MS)
    // crossfade into the next song a few seconds before this one ends
    this.tick = setInterval(() => {
      const t = this.current
      if (!t || t.crossing || this.paused) return
      const { duration, currentTime } = t.audio
      if (Number.isFinite(duration) && duration > 0 && duration - currentTime <= FADE_MS / 1000) {
        t.crossing = true
        this.playNext(Math.min(FADE_MS, duration * 500))   // short songs: fade over at most half their length
      }
    }, TICK_MS)
  }

  stop() {
    clearInterval(this.tick)
    this.running = false
    for (const t of [...this.tracks]) this.fade(t, 0, STOP_FADE_MS, () => this.dispose(t))
    this.current = null
    this.onTitle(null)
  }
}

export function useBattleMusic(active, paused = false) {
  const [enabled, setEnabledState] = useState(() => load(ENABLED_KEY, true))
  const [volume, setVolumeState] = useState(() => {
    const v = Number(load(VOLUME_KEY, 0.5))
    return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.5
  })
  const [title, setTitle] = useState(null)
  const player = useRef(null)
  if (player.current === null) player.current = new CrossfadePlayer(playlist, setTitle)

  // Start when the battle starts, fade out when it ends (or the page closes)
  useEffect(() => {
    if (!active) return undefined
    const p = player.current
    p.start()
    return () => p.stop()
  }, [active])

  useEffect(() => { player.current.setPaused(paused) }, [paused])

  // Volume / on-off changes apply to the songs that are playing right now
  useEffect(() => { player.current.setMaster(enabled ? volume : 0) }, [enabled, volume])

  const setEnabled = useCallback((on) => { setEnabledState(on); save(ENABLED_KEY, on) }, [])
  const setVolume = useCallback((v) => {
    const clamped = Math.min(1, Math.max(0, Number(v) || 0))
    setVolumeState(clamped)
    save(VOLUME_KEY, clamped)
  }, [])

  return { enabled, setEnabled, volume, setVolume, available: playlist.length > 0, title }
}
