/**
 * App.jsx
 *
 * Root component for Pokémon Arena!
 *
 * This is a thin client of the game engine in ../../src. It contains NO game rules:
 *   • every player action is built as a small JSON action ({ actionType, moveId, target }) and
 *     sent to the engine with dispatch(); the engine checks it and changes its own state,
 *   • confirmation pop-ups, "can I do this?" messages, card damage numbers, costs and undo all
 *     come from the engine (game.preview / game.cardInfo / game.undo ...),
 *   • player 2 is an async mock opponent (useGame → getOpponentAction) that takes ~1.5 s per
 *     decision; while it thinks your controls are locked and an indicator is shown.
 *
 * Layout: opponent row (mirrored), your row: [phase bar] [mat + Held/Use/Sell slots] [hand].
 */
import { useEffect, useState } from 'react'
import PlayerMat   from './components/PlayerMat'
import HandRow     from './components/HandRow'
import CardOverlay from './components/CardOverlay'
import CardPreview from './components/CardPreview'
import CardGridOverlay from './components/CardGridOverlay'
import { STATUS_DETAILS } from './data/rulesText'
import { BonusLine } from './components/BonusLine'
import {
  PhaseBar, CardContextMenu, ConfirmDialog, QuestionDialog, SyncDialog, BoardRow, MatArea, PokemonSelector, OpponentModeToggle,
  InfoPopup, RefusalToast, RulesLink, PauseButton, PauseMenu, PANEL_BOX, PANEL_TEXT,
} from './components/GameChrome'
import { useDeckPreloader } from './hooks/useDeckPreloader'
import { useCardRegistry }  from './hooks/useCardRegistry'
import { useGame } from './hooks/useGame'
import { useOnline } from './hooks/useOnline'
import OnlineLobby from './components/OnlineLobby'
import BattleScene from './components/BattleScene'
import StartScreen from './components/StartScreen'
import TutorialDoneOverlay from './components/TutorialDoneOverlay'
import { REASONING_PREFIX } from './data/logMarkers'
import { tutorialConfirmIntro } from './data/tutorialTips'
import { usePrompts } from './hooks/usePrompts'
import { useBattleMusic } from './hooks/useBattleMusic'
import { Phases } from './engine'
import { isTouchInput } from './touch'

const POKEMON_OPTIONS = [
  { id: 'charizard', label: 'Charizard', colour: '#f97316', typing: 'Fire / Flying' },
  { id: 'gengar',    label: 'Gengar',    colour: '#a855f7', typing: 'Ghost / Poison' },
  { id: 'pikachu',   label: 'Pikachu',   colour: '#eab308', typing: 'Electric' },
  { id: 'umbreon',   label: 'Umbreon',   colour: '#94a3b8', typing: 'Dark' },
]

/* ─── Small presentation helpers (no rules) ─────────────────────────── */
const pad = (arr, n) => Array.from({ length: n }, (_, i) => arr[i] ?? null)

// engine ids → the ids the UI components use: 'ATTACK_BOOST' → 'attackBoost', 'BURN' → 'burn'
const camel = (s) => s.toLowerCase().replace(/_([a-z])/g, (_, c) => c.toUpperCase())
const mapToObject = (map) => Object.fromEntries([...map].map(([k, v]) => [camel(k), v]))

// which mat row a card kind belongs to (only used to highlight the matching slots)
const zoneOf = (card) => {
  if (!card) return null
  if (card.cardType === 'attack'  || card.cardType === 'specialAttack')  return 'attack'
  if (card.cardType === 'defense' || card.cardType === 'specialDefense') return 'defense'
  return null
}

const BACKGROUND = {
  backgroundImage:    "url('/assets/optimized/background/background.webp')",
  backgroundSize:     'cover',
  backgroundPosition: 'center',
  backgroundRepeat:   'no-repeat',
}

/* ─── Root App ──────────────────────────────────────────────────────── */
export default function App() {
  const { registry, getCard } = useCardRegistry()
  const { promptsOn, setPromptsOn } = usePrompts()
  const online = useOnline()
  const g = useGame(registry, promptsOn, online)
  const showPrompts = g.prompts        // always true inside the tutorial
  const { game } = g
  const music = useBattleMusic(!!game, g.paused)   // battle music starts once the Pokémon are chosen (Start Battle!)

  const [screen, setScreen] = useState('start')   // 'start' menu or 'select' (pick Pokémon) before a game
  const [playerPokemon,   setPlayerPokemon]   = useState('charizard')
  const [opponentPokemon, setOpponentPokemon] = useState('gengar')
  const [drag,     setDrag]     = useState(null) // { card, from: 'hand'|'mat'|'held', zone?, index? }
  const [menu,     setMenu]     = useState(null) // right-click menu { card, kind, x, y, options }
  const [overlay,  setOverlay]  = useState(null) // { card, side } shown in the big overlay
  const [hover,    setHover]    = useState(null) // { card, rect, side } enlarged hover preview
  const [confirm,  setConfirm]  = useState(null) // { title, lines, onConfirm }
  const [question, setQuestion] = useState(null) // { q, onAnswer, onSkip, onCancel }: a card asks you something first
  const [showReasoning, setShowReasoning] = useState(true) // show the AI's one-sentence reasoning in the play-by-play
  const [grid,     setGrid]     = useState(null) // card overlay: discard pile, Refine, choosing a card (CardGridOverlay)

  useDeckPreloader(playerPokemon, game ? 'PLAY' : 'SETUP')

  // Online: what to do when the server finds you a match (or puts you back into a running one), and when the
  // other player moves. The Pokémon shown on each mat come from the match; `seat` is which player you are.
  useEffect(() => {
    online.setHandlers({
      onMatch: (m) => {
        setPlayerPokemon(m.pokemon[m.seat]); setOpponentPokemon(m.pokemon[1 - m.seat])
        setDrag(null); setMenu(null); setConfirm(null); setQuestion(null); setGrid(null); setOverlay(null); setHover(null)
        g.startOnlineGame(m)
      },
      onRemoteAction: g.applyRemote,
      onRejected: (message) => g.showNotice(`The server refused that move: ${message}`, { popup: false }),
    })
  })

  /* Close every pop-up, menu and drag (leaving or restarting a game) */
  const clearUi = () => {
    setDrag(null); setMenu(null); setConfirm(null); setQuestion(null); setGrid(null); setOverlay(null); setHover(null)
  }
  const backToStart = () => { clearUi(); setScreen('start'); g.endGame() }

  /* Reload game: drop everything and go back to a clean start screen */
  const reloadGame = () => {
    clearUi()
    setPlayerPokemon('charizard'); setOpponentPokemon('gengar')
    online.leave()
    g.endGame()
    setScreen('start')
  }

  /* ── Start screen ── */
  if (!game && screen === 'start') {
    return (
      <StartScreen
        ready={!!registry}
        promptsOn={promptsOn}
        onStart={() => setScreen('select')}
        onOnline={() => setScreen('online')}
        onlineAvailable={online.status !== 'unavailable'}
        updateRequired={online.updateRequired}
        onTutorial={() => { setPlayerPokemon('pikachu'); setOpponentPokemon('gengar'); g.startGame('pikachu', 'gengar', { tutorial: true }) }}
        onTogglePrompts={() => setPromptsOn(!promptsOn)}
        onReload={reloadGame}
      />
    )
  }

  /* ── Online lobby: Quick Match / room codes ── */
  if (!game && screen === 'online') {
    return (
      <OnlineLobby
        online={online}
        options={POKEMON_OPTIONS}
        pokemon={playerPokemon}
        onPokemon={setPlayerPokemon}
        onBack={() => setScreen('start')}
        ready={!!registry}
      />
    )
  }

  /* ── Reconnecting to a running online match after a page reload ── */
  if (!game && online.status === 'playing') {
    return (
      <div className="flex items-center justify-center app-screen text-white font-black text-2xl" style={BACKGROUND}>
        <div className="bg-black/70 border-2 border-yellow-400/70 rounded-2xl px-8 py-5 animate-pulse">Reconnecting to your match…</div>
      </div>
    )
  }

  /* ── Pokémon pick screen ── */
  if (!game) {
    return (
      <div className="relative flex flex-col app-screen overflow-hidden select-none" style={BACKGROUND}>
        <div className="absolute inset-0 bg-black/10 pointer-events-none" />
        <RulesLink className="absolute top-3 right-3 z-[60]" />
        <button
          type="button"
          onClick={() => setScreen('start')}
          className="absolute top-3 left-3 z-[60] px-3 py-1.5 rounded-lg bg-black/60 text-white font-bold text-sm border border-white/30 hover:bg-yellow-400 hover:text-black"
        >
          ← Back
        </button>
        <div className="absolute inset-0 z-50 flex flex-col items-center justify-center gap-4 bg-black/60 backdrop-blur-sm px-4 overflow-y-auto">
          <img src="/assets/optimized/startScreen/pokemonArenaTitle.webp" alt="Pokémon Arena!" className="w-[24rem] max-w-full drop-shadow-2xl" draggable={false} />
          <PokemonSelector label="Your Pokémon" options={POKEMON_OPTIONS} selected={playerPokemon}   onSelect={setPlayerPokemon} />
          <PokemonSelector label="Opponent"     options={POKEMON_OPTIONS} selected={opponentPokemon} onSelect={setOpponentPokemon} />
          <OpponentModeToggle llm={g.llmEnabled} onChange={g.setLlmEnabled} available={g.llmAvailable} note={g.llmNote} />
          <button
            onClick={() => g.startGame(playerPokemon, opponentPokemon)}
            disabled={!registry}
            className="
              mt-2 px-10 py-3 rounded-2xl bg-yellow-400 text-black font-black text-lg
              shadow-xl hover:bg-yellow-300 active:scale-95 transition-all tracking-wide
              disabled:opacity-50
            "
          >
            {registry ? 'Start Battle!' : 'Loading cards…'}
          </button>
        </div>
      </div>
    )
  }

  /* ── Everything below reads from the engine ── */
  const ME  = game.mySeat ?? 0                    // your seat: 0 in a local game, 0 or 1 online
  const OPP = 1 - ME
  const me  = game.player(ME)
  const opp = game.player(OPP)
  const phase = game.phase
  const decision = game.decisionMaker()           // ME = you, OPP = opponent, null = setup / game over
  const thinking = g.isOpponentThinking
  const myTurn = decision === ME
  const forfeited = !!online.result && g.online      // the server ended the match (someone left or gave up)
  const iWon = forfeited ? online.result.winnerSeat === ME : game.winner === me
  const gameOver = phase === Phases.GAME_OVER || forfeited
  const inSetup = phase === Phases.SETUP
  const locked = thinking || gameOver             // your controls are locked
  const pending = game.state.pendingAttack
  const syncPrompt = game.syncPrompt(ME)           // Umbreon's Synchronize question for you, if any

  const ui = (c) => (c ? getCard(c.id) : null)    // engine card → card data for rendering

  const matState = (p, pokemonId) => {
    const pk = p.pokemon
    return {
      hp: pk.hp, startingHp: pk.startingHp, maxHp: pk.maxHp,
      ep: p.ep, ap: p.ap, level: pk.level, statPoints: pk.statPoints, stats: pk.stats,
      blazeActive: pokemonId === 'charizard' && pk.isBlazeActive(),
      blazeThreshold: pk.getBlazeThreshold(),
      mat: {
        attackMoves:  pad(p.mat.attackMoves.map(ui), 4),
        defenseMoves: pad(p.mat.defenseMoves.map(ui), 2),
      },
      discard: p.discardPile.map(ui),
      deckCount: p.deck.count,
      statusEffects: mapToObject(pk.statusEffects),
      tokens: mapToObject(pk.tokens),
      heldItem: p.heldItem ? { card: ui(p.heldItem.card), remaining: p.heldItem.remaining } : null,
    }
  }

  const sideIndex = (side) => (side === 'player' ? ME : OPP)
  const ownerState = (side) => {
    const p = game.player(sideIndex(side))
    return { ep: p.ep, ap: p.ap, stats: p.pokemon.stats, statusEffects: mapToObject(p.pokemon.statusEffects) }
  }

  /* ── Sending actions to the engine ── */
  const guard = () => {
    if (!locked) return false
    g.showNotice(thinking ? 'Wait for your opponent to finish their turn.' : 'The game is over.')
    return true
  }
  const run = (action) => g.dispatch(action)

  // "Damage: 3 + 2 = 5" / "Defense: 3 + 1 = 4" lines, shown ONLY when really attacking or defending
  const valueLines = (info, card) => {
    if (!info || !info.kind) return []
    if (card?.copiesLastDefense) {
      return [<span key="v"><b>Defense:</b> copies your opponent&apos;s last defense card</span>]
    }
    const label = info.kind === 'damage' ? 'Damage' : 'Defense'
    return [
      <span key="v"><b>{label}:</b> <BonusLine b={info} /></span>,
      ...info.notes.map((n, i) => <span key={`n${i}`} className="text-yellow-300 text-xs">{n}</span>),
    ]
  }

  // Show one engine question. Questions about CARDS (HM / TM / Poke Ball / Great Ball / Ember / Refine) use the
  // card overlay and ask "are you sure?" after a card is clicked; the rest use the small pop-up.
  const presentQuestion = (q, { onAnswer, onSkip, onCancel }) => {
    const bits = [q.cost?.ap ? `${q.cost.ap} AP` : null, q.cost?.ep ? `${q.cost.ep} EP` : null].filter(Boolean)
    if (q.kind === 'pick' && q.choices.length > 0 && q.choices.every(c => c.cardId)) {
      const close = () => { setGrid(null); onCancel() }
      setGrid({
        title: q.title,
        subtitle: bits.length ? `${q.text} (Cost: ${bits.join(' and ')})` : q.text,
        cards: q.choices.map(ch => ({ key: ch.value, card: getCard(ch.cardId) })).filter(c => c.card),
        onPick: (key, card) => {
          const choose = () => { setGrid(null); onAnswer(key) }
          if (!showPrompts) return choose()
          setConfirm({
            title: 'Choose this card?',
            lines: [card.name, ...(bits.length ? [`Cost: ${bits.join(' and ')}`] : [])],
            onConfirm: choose,
          })
        },
        footer: q.required
          ? { label: 'Cancel', onClick: close }
          : { label: 'No thanks', onClick: () => { setGrid(null); onSkip() } },
        onClose: close,
      })
      return
    }
    setQuestion({
      q,
      onAnswer: (value) => { setQuestion(null); onAnswer(value) },
      onSkip: () => { setQuestion(null); onSkip() },
      onCancel: () => { setQuestion(null); onCancel() },
    })
  }

  // Refine (5 EP): confirm the cost, then pick 1 of the top 3 cards in the card overlay
  const startRefine = () => {
    if (guard()) return
    setHover(null)
    const pv = game.preview({ actionType: 'REFINE', options: { pick: 0 } }, ME)
    if (!pv.ok) return g.showNotice(pv.reason)
    const afterConfirm = () => {
      const q = game.questions({ actionType: 'REFINE' }, ME)[0]
      if (!q) return g.showNotice('Your deck is empty.')
      presentQuestion(q, {
        onAnswer: (value) => run({ actionType: 'REFINE', options: { pick: value } }),
        onSkip: () => {},
        onCancel: () => {},
      })
    }
    if (!showPrompts) return afterConfirm()
    setConfirm({ title: pv.title, lines: g.tutorial ? [tutorialConfirmIntro('REFINE'), ...pv.lines] : pv.lines, onConfirm: afterConfirm })
  }

  // Ask the engine what the action would do, show it, and send it if the player confirms.
  // Cards can ask questions first (Rocky Helmet, Ember, Knock Off, "pick a card" ...): the engine lists
  // them (game.questions), each one gets its own pop-up, and the answers travel in action.options.
  const confirmAction = (action, card = null) => {
    if (guard()) return
    setHover(null)
    const questions = game.questions(action, ME)

    const finish = (options) => {
      const finalAction = Object.keys(options).length ? { ...action, options } : action
      const pv = game.preview(finalAction, ME)
      if (!pv.ok) return g.showNotice(pv.reason)
      const lines = pv.output
        ? [...pv.lines.slice(0, 2), ...valueLines(pv.output, card), ...pv.lines.slice(2)]
        : pv.lines
      if (!showPrompts) return run(finalAction)        // prompts are off: no confirmation, just do it
      const shown = g.tutorial ? [tutorialConfirmIntro(action.actionType), ...lines] : lines
      setConfirm({ title: pv.title, lines: shown, onConfirm: () => run(finalAction) })
    }
    const ask = (i, options) => {
      if (i >= questions.length) return finish(options)
      const q = questions[i]
      presentQuestion(q, {
        onAnswer: (value) => ask(i + 1, { ...options, [q.key]: value }),
        onSkip: () => ask(i + 1, options),
        onCancel: () => {},
      })
    }

    // Impossible actions fail with the engine's own message instead of asking pointless questions
    if (!questions.some(q => q.required)) {
      const first = game.preview(action, ME)
      if (!first.ok) return g.showNotice(first.reason)
    }
    ask(0, {})
  }

  /* ── Drops ── */
  const handleSlotDrop = (zone, index) => {
    const d = drag
    setDrag(null)
    if (!d || guard()) return
    if (d.from === 'mat') {
      if (d.zone !== zone) return g.showNotice('That move belongs in its own row.')
      return run({ actionType: 'MOVE_MAT', moveId: d.card.id, target: index })
    }
    if (d.from !== 'hand') return
    if (inSetup) return run({ actionType: 'SETUP_PLACE', moveId: d.card.id, target: zone })   // free
    confirmAction({ actionType: 'PLACE_MOVE', moveId: d.card.id, target: zone }, d.card)
  }

  const handleSellDrop = () => {
    const d = drag
    setDrag(null)
    if (d) confirmAction({ actionType: 'SELL_CARD', moveId: d.card.id })     // the engine refuses mat cards
  }

  const handleUseDrop = () => {
    const d = drag
    setDrag(null)
    if (d) confirmAction({ actionType: 'USE_ITEM', moveId: d.card.id })
  }

  const handleHeldDrop = () => {
    const d = drag
    setDrag(null)
    if (!d) return
    if (d.card.cardType !== 'item' || !d.card.held) return g.showNotice('Only Held items go in the Held Item slot.')
    confirmAction({ actionType: 'USE_ITEM', moveId: d.card.id })
  }

  const handleDiscardDrop = () => {
    const d = drag
    setDrag(null)
    if (!d || guard()) return
    if (d.from === 'mat')  return run({ actionType: 'DISCARD_MAT',  moveId: d.card.id })
    if (d.from === 'held') return run({ actionType: 'DISCARD_HELD' })
    run({ actionType: 'DISCARD_CARD', moveId: d.card.id })
  }

  const handleReorder = (target) => {
    const d = drag
    setDrag(null)
    if (d && d.from === 'hand' && d.card.id !== target.id) {
      run({ actionType: 'REORDER_HAND', moveId: d.card.id, target: target.id })
    }
  }

  /* ── Right click ── */
  const handleMatContext = (card, zone, e) => {
    if (guard()) return
    const kind = zone === 'attack' ? 'attack' : 'defense'
    setHover(null)
    setMenu({
      card, kind, x: e.clientX, y: e.clientY,
      options: [kind === 'attack' ? { key: 'attack', label: 'Attack' } : { key: 'defense', label: 'Defend' }],
    })
  }

  const handleHandContext = (card, e) => {
    if (guard()) return
    setHover(null)
    setMenu({
      card, kind: 'hand', x: e.clientX, y: e.clientY,
      options: [
        { key: 'sell',    label: 'Sell' },
        { key: 'discard', label: 'Discard' },
        ...(card.cardType === 'item' ? [{ key: 'use', label: 'Use' }] : []),   // only items can be used
      ],
    })
  }

  const handleDiscardContext = (side, e) => {
    setHover(null)
    setMenu({
      card: { name: side === 'player' ? 'Your discard pile' : 'Opponent’s discard pile' },
      kind: 'discard', side, x: e.clientX, y: e.clientY,
      options: [{ key: 'expand', label: 'Expand' }],
    })
  }
  const expandDiscard = (side) => {
    const p = game.player(sideIndex(side))
    setGrid({
      title: side === 'player' ? 'Your discard pile' : 'Opponent’s discard pile',
      subtitle: `${p.discardPile.length} card${p.discardPile.length === 1 ? '' : 's'}, oldest first. Click a card to enlarge it.`,
      cards: p.discardPile.map((c, i) => ({ key: i, card: ui(c) })).filter(c => c.card),
      onView: (card) => openOverlay(card, side),
      footer: { label: 'Close', onClick: () => setGrid(null) },
      onClose: () => setGrid(null),
    })
  }

  const handleMenuChoose = (key) => {
    if (menu.kind === 'discard') {
      const { side } = menu
      setMenu(null)
      return expandDiscard(side)
    }
    const { card } = menu
    setMenu(null)
    if (key === 'attack')  return confirmAction({ actionType: 'ATTACK', moveId: card.id, target: 'opponent' }, card)
    if (key === 'defense') return confirmAction({ actionType: 'DEFEND', moveId: card.id }, card)
    if (key === 'sell')    return confirmAction({ actionType: 'SELL_CARD',    moveId: card.id })
    if (key === 'discard') return confirmAction({ actionType: 'DISCARD_CARD', moveId: card.id })
    if (key === 'use')     return confirmAction({ actionType: 'USE_ITEM',     moveId: card.id })
  }

  /* ── Hover / overlay ── */
  // A finger tap also fires mouse-enter; on touch screens the tap opens the enlarged card instead, so
  // skip the hover preview there (it would otherwise stay stuck on screen with no mouse to leave it)
  const handleHover = (card, rect, side) => {
    if (card && isTouchInput()) return
    setHover(card ? { card, rect, side } : null)
  }
  const openOverlay = (card, side) => { setHover(null); setOverlay({ card, side }) }

  // A card that was just moved fires no mouse-leave, so only keep a preview while its card is still shown
  const cardIsShown = (card) => [me, opp].some(p =>
    p.hand.some(c => c.id === card.id) ||
    p.discardPile.some(c => c.id === card.id) ||
    [...p.mat.attackMoves, ...p.mat.defenseMoves].some(c => c.id === card.id) ||
    p.heldItem?.card.id === card.id)
  const cardInfoFor = (side) => (card) => game.cardInfo(card.id, sideIndex(side))
  // the hover preview shows the bonus text only for cards that are in play on that player's mat
  const previewBonus = (h) => {
    if (!h) return null
    const p = game.player(sideIndex(h.side))
    return [...p.mat.attackMoves, ...p.mat.defenseMoves].some(c => c.id === h.card.id) ? game.cardInfo(h.card.id, sideIndex(h.side)) : null
  }
  const isOnMyMat = (card) => [...me.mat.attackMoves, ...me.mat.defenseMoves].some(c => c.id === card.id)

  /* The value line beside the enlarged card. Damage shows ONLY during your Attacking Phase (on an
   * attack card on your mat); Defense shows ONLY while you are defending. Never the other way round. */
  const previewLine = (h) => {
    if (!h || h.side !== 'player' || !isOnMyMat(h.card)) return null
    const info = game.cardInfo(h.card.id, ME)
    if (info.kind === 'damage' && phase === Phases.ATTACK && myTurn) return { label: 'Damage', bonus: info, notes: info.notes }
    if (info.kind === 'block' && phase === Phases.DEFENSE && myTurn) {
      if (h.card.copiesLastDefense) return { label: 'Defense', text: 'copies your opponent’s last defense card', notes: [] }
      return { label: 'Defense', bonus: info, notes: info.notes }
    }
    return null
  }

  /* ── Highlights ── */
  const glowFor = (side) => {
    const glow = {}
    if (pending && pending.attackerIndex === sideIndex(side)) glow[pending.attackCard.id] = 'red'
    if (menu && menu.kind !== 'hand' && menu.kind !== 'discard' && side === 'player') glow[menu.card.id] = menu.kind === 'attack' ? 'red' : 'blue'
    return glow
  }
  const handGlow = menu?.kind === 'hand' ? { [menu.card.id]: 'gold' } : {}

  const dragged = drag?.card ?? null
  const draggedZone = zoneOf(dragged)
  let placeZone = null
  if (drag && draggedZone && !locked) {
    if (drag.from === 'mat') placeZone = drag.zone
    else if (drag.from === 'hand') {
      const act = inSetup
        ? { actionType: 'SETUP_PLACE', moveId: dragged.id, target: draggedZone }
        : { actionType: 'PLACE_MOVE',  moveId: dragged.id, target: draggedZone }
      if (game.canDo(act, ME)) placeZone = draggedZone
    }
  }
  const dragFromHand = drag?.from === 'hand'
  const dragIsHeldItem = dragFromHand && dragged.cardType === 'item' && dragged.held

  /* ── Controls next to the mat ── */
  const levelState = game.levelUpStatus(ME)
  const controls = {
    refine: locked ? { ok: false, reason: 'Wait for your opponent to finish their turn.', cost: { ep: 5 } } : game.refineStatus(ME),
    onRefine: () => startRefine(),
    levelUp: locked ? { ...levelState, ok: false, reason: 'Wait for your opponent to finish their turn.' } : levelState,
    onLevelUp: () => confirmAction({ actionType: 'LEVEL_UP' }),
    addStat: (key) => {
      if (locked) return { ok: false, reason: 'Wait for your opponent to finish their turn.' }
      const pv = game.preview({ actionType: 'ALLOCATE_STAT', target: key }, ME)
      return { ok: pv.ok, reason: pv.reason }
    },
    onAddStat: (key) => { if (!guard()) run({ actionType: 'ALLOCATE_STAT', target: key }) },
    undoLabel: locked || g.online ? null : game.undoLabel,
    onUndo: () => { if (!guard()) g.undo() },
  }

  const canDraw = myTurn && !locked && me.deck.count + me.discardPile.length > 0 &&
    game.canDo({ actionType: 'DRAW_EXTRA' }, ME)

  /* ── Phase bar content ── */
  let title = ''
  let hint = ''
  let buttons = []
  if (gameOver)      { title = 'Game Over'; hint = iWon ? 'You won!' : 'You lost.' }
  else if (inSetup)  {
    title = 'Setup'
    if (g.online && game.state.setupReady[ME]) {
      hint = 'Waiting for your opponent to finish setting up…'
    } else {
      hint = 'Drag 1 attack move and 1 defense move onto your mat for free, then press Ready.'
      buttons = [{ label: 'Ready: Start Battle', onClick: () => run({ actionType: 'SETUP_DONE' }) }]
    }
  } else if (thinking) {
    title = phase === Phases.DEFENSE ? 'Opponent is defending' : 'Opponent’s turn'
    hint = phase === Phases.DEFENSE ? 'They are choosing a defense.' : 'Your controls are locked until they finish.'
  } else if (phase === Phases.MAIN) {
    title = 'Your Main Phase'
    hint = 'Place a move, sell / discard / use cards, level up. Drag cards or right-click them.'
    buttons = [{ label: 'Go to Attack', onClick: () => run({ actionType: 'END_MAIN' }) }]
  } else if (phase === Phases.ATTACK) {
    title = 'Your Attacking Phase'
    hint = 'Right-click an attack card on your mat and choose Attack, or skip.'
    buttons = [{ label: 'Skip Attack', onClick: () => run({ actionType: 'SKIP_ATTACK' }) }]
  } else if (phase === Phases.DEFENSE) {
    title = 'Defend!'
    hint = 'Right-click a defense card on your mat and choose Defend, or take the hit.'
    buttons = [{ label: 'No Defense', onClick: () => confirmAction({ actionType: 'NO_DEFENSE' }) }]
  } else if (phase === Phases.TURN_END) {
    title = 'End of your turn'
    hint = 'Finish with 5 or fewer cards in hand (drag extras to the discard pile).'
    buttons = [{ label: 'End Turn', onClick: () => run({ actionType: 'END_TURN' }) }]
  }

  // Attack from the opponent that you are about to answer
  let incoming = null
  const forcedDefense = pending && pending.options && pending.options.forceDefense
    ? me.mat.defenseMoves.find(c => c.id === pending.options.forceDefense) : null
  if (pending && pending.attackerIndex === OPP && decision === ME) {
    const atkInfo = game.cardInfo(pending.attackCard, OPP)
    incoming = (
      <div className={`${PANEL_BOX} ${PANEL_TEXT} flex flex-col gap-1`}>
        <div>Opponent attacks with <b>{pending.attackCard.name}</b></div>
        <div>Damage: <BonusLine b={atkInfo} /></div>
        {forcedDefense && <div>You must defend with {forcedDefense.name} (Ember).</div>}
        {me.fx.cannotDefend && <div>Taunt: you cannot use a defense move.</div>}
      </div>
    )
  }

  const overlaySide = overlay ? sideIndex(overlay.side) : ME
  // Whoever has to act (their turn, or defending against an attack) gets the bigger mat; the other sinks back
  const rowGrow = (index) => (decision === null ? 1 : decision === index ? 1.2 : 0.9)

  return (
    <div className="relative flex flex-col app-screen overflow-hidden select-none" style={BACKGROUND}>
      {/* Light tint only — keeps the background image clearly visible */}
      <div className="absolute inset-0 bg-black/10 pointer-events-none" />

      {/* Online: who you are playing, connection problems, and the way out */}
      {g.online && !gameOver && (
        <OnlineBar
          code={online.matchCode}
          connected={online.connected}
          away={online.opponentAway}
          onForfeit={() => { if (window.confirm('Give up this match? Your opponent wins.')) online.forfeit() }}
        />
      )}

      {/* Battle scene: sprites, move animations and the "who used what" caption */}
      <BattleScene key={g.gameId} events={g.battleEvents} getCard={getCard} playerPokemon={playerPokemon} opponentPokemon={opponentPokemon} />

      {/* Enlarged card (opens on click) with hover tooltips on each printed part */}
      <CardOverlay
        card={overlay?.card ?? null}
        player={overlay ? ownerState(overlay.side) : {}}
        info={overlay ? game.cardInfo(overlay.card.id, overlaySide) : null}
        onClose={() => setOverlay(null)}
      />

      {/* Enlarged hover preview — hidden while another overlay, menu or drag is active */}
      {hover && !overlay && !menu && !confirm && !question && !grid && !drag && cardIsShown(hover.card) && (
        <CardPreview card={hover.card} rect={hover.rect} line={previewLine(hover)} bonus={previewBonus(hover)} />
      )}

      <CardGridOverlay grid={grid} />

      {/* Refused moves and "what can I do now?" phase tips — stays until ✕ or a click outside */}
      <InfoPopup popup={g.popup} onClose={g.closePopup} onDisableTips={g.tutorial ? undefined : () => setPromptsOn(false)} />

      <RefusalToast toast={g.toast} />

      <QuestionDialog question={question} />

      <SyncDialog
        prompt={syncPrompt}
        statusLabel={syncPrompt ? (STATUS_DETAILS[syncPrompt.status.toLowerCase()]?.label ?? syncPrompt.status) : ''}
        onPay={() => run({ actionType: 'SYNC_PAY' })}
        onDecline={() => run({ actionType: 'SYNC_DECLINE' })}
      />

      {g.paused && (
        <PauseMenu
          onResume={() => g.setPaused(false)}
          onRestart={() => { clearUi(); g.startGame(playerPokemon, opponentPokemon, { tutorial: g.tutorial }) }}
          onQuit={backToStart}
        />
      )}

      <ConfirmDialog
        confirm={confirm}
        onNo={() => setConfirm(null)}
        onYes={() => { const c = confirm; setConfirm(null); c.onConfirm() }}
      />

      <CardContextMenu
        menu={menu}
        onChoose={handleMenuChoose}
        onCancel={() => setMenu(null)}
        onClose={() => setMenu(null)}
      />

      {/* ── GAME OVER overlay ── */}
      {g.tutorialDone && (
        <TutorialDoneOverlay
          onBack={(turnOff) => {
            if (turnOff) setPromptsOn(false)
            backToStart()
          }}
        />
      )}
      {gameOver && !g.tutorial && (
        <div className="absolute inset-0 z-50 flex flex-col items-center justify-center gap-6 bg-black/70 backdrop-blur-sm">
          <h1 className="text-5xl font-black text-yellow-400 drop-shadow-lg">
            {iWon ? 'You Win!' : 'You Lose'}
          </h1>
          {forfeited && (
            <div className="text-white/90 font-bold text-lg">
              {iWon ? 'Your opponent left the match.' : 'You left the match.'}
            </div>
          )}
          <button
            onClick={backToStart}
            className="px-8 py-3 rounded-2xl bg-white/20 text-white font-bold text-lg hover:bg-white/30 transition-all"
          >
            {g.online ? 'Back to menu' : 'Play Again'}
          </button>
        </div>
      )}

      {/* ── BOARD ── */}
      <div className="relative z-10 flex flex-col h-full">
        {/* Opponent row — mirrored: their hand sits on THEIR right (screen left) */}
        <BoardRow side="opponent" mirrored grow={rowGrow(OPP)}>
          <div className="shrink-0 w-36 lg:w-44 flex flex-col items-end gap-1.5 p-1">
            {/* wider than its column on purpose: it spills to the left, so the link stays put */}
            <div className="relative z-30 flex items-center gap-2">
              {!g.online && !gameOver && !g.tutorialDone && <PauseButton onClick={() => { setHover(null); g.setPaused(true) }} />}
              <RulesLink />
            </div>
          </div>

          <MatArea shift={-1} reserveLeft dim={decision !== null && decision !== OPP}>
            <PlayerMat
              slotsReserve
              sideSlots={{
                heldOnly: true,
                onHeldClick: (card) => openOverlay(card, 'opponent'),
                onHeldHover: (card, rect) => handleHover(card, rect, 'opponent'),
              }}
              pokemonId={opponentPokemon}
              playerLabel="Opponent"
              flipped
              playerState={matState(opp, opponentPokemon)}
              isActive={decision === OPP}
              glowIds={glowFor('opponent')}
              onCardClick={(card) => openOverlay(card, 'opponent')}
              onHover={(card, rect) => handleHover(card, rect, 'opponent')}
              onDiscardContext={(e) => handleDiscardContext('opponent', e)}
              cardInfo={cardInfoFor('opponent')}
            />
          </MatArea>

          <HandRow
            hand={opp.hand.map(ui)}
            label="Opponent hand"
            faceDown
            maxHand={5}
          />
        </BoardRow>

        {/* Your row — phase bar on the left, hand on the right */}
        <BoardRow side="player" grow={rowGrow(ME)}>
          <PhaseBar
            phase={phase}
            title={title}
            hint={hint}
            notice={g.notice}
            thinking={thinking}
            buttons={buttons}
            incoming={incoming}
            thinkingText={g.online ? 'Waiting for your opponent…' : g.llmEnabled ? 'Opponent is thinking…' : 'Opponent is taking their turn…'}
            log={game.eventLog.filter(l => showReasoning || !l.startsWith(REASONING_PREFIX)).slice(-6)}
            opponentMode={g.online ? null : { llm: g.llmEnabled, onChange: g.setLlmEnabled, available: g.llmAvailable, note: g.llmNote }}
            reasoning={g.online ? null : { show: showReasoning, onChange: setShowReasoning }}
            tips={g.tutorial ? null : { show: promptsOn, onChange: setPromptsOn }}
            music={music}
          />

          <MatArea shift={1} reserveRight dim={decision !== null && decision !== ME}>
            <PlayerMat
              slotsReserve
              sideSlots={{
                useActive:  dragFromHand && dragged.cardType === 'item',
                sellActive: dragFromHand,
                heldActive: dragIsHeldItem,
                onUseDrop:  handleUseDrop,
                onSellDrop: handleSellDrop,
                onHeldDrop: handleHeldDrop,
                canDragHeld: !locked,
                onHeldClick: (card) => openOverlay(card, 'player'),
                onHeldHover: (card, rect) => handleHover(card, rect, 'player'),
                onHeldDragStart: (card) => setDrag({ card, from: 'held' }),
                onHeldDragEnd: () => setDrag(null),
              }}
              pokemonId={playerPokemon}
              playerLabel="You"
              playerState={matState(me, playerPokemon)}
              isActive={myTurn}
              canDraw={canDraw}
              onDeckClick={() => confirmAction({ actionType: 'DRAW_EXTRA' })}
              placeZone={placeZone}
              onSlotDrop={handleSlotDrop}
              onCardClick={(card) => openOverlay(card, 'player')}
              canDragMat={!locked && phase === Phases.MAIN}
              onMatDragStart={(card, zone, index) => setDrag({ card, from: 'mat', zone, index })}
              onMatDragEnd={() => setDrag(null)}
              onDiscardDrop={handleDiscardDrop}
              discardActive={!!drag}
              onCardContext={handleMatContext}
              glowIds={glowFor('player')}
              controls={controls}
              onHover={(card, rect) => handleHover(card, rect, 'player')}
              onDiscardContext={(e) => handleDiscardContext('player', e)}
              cardInfo={cardInfoFor('player')}
            />
          </MatArea>

          <HandRow
            hand={me.hand.map(ui)}
            label="Your hand"
            canDrag={!locked}
            onCardClick={(card) => openOverlay(card, 'player')}
            onHover={(card, rect) => handleHover(card, rect, 'player')}
            onReorder={handleReorder}
            onCardContext={handleHandContext}
            glowIds={handGlow}
            onDragStart={(card) => setDrag({ card, from: 'hand' })}
            onDragEnd={() => setDrag(null)}
            maxHand={5}
          />
        </BoardRow>
      </div>
    </div>
  )
}


/* Online match strip at the top centre: room code, "opponent disconnected" and "reconnecting" notes, Forfeit */
function OnlineBar({ code, connected, away, onForfeit }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!away) return undefined
    const t = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(t)
  }, [away])
  const secs = away ? Math.max(0, Math.ceil((away.until - now) / 1000)) : 0
  return (
    <div className="absolute top-2 left-1/2 -translate-x-1/2 z-[55] flex flex-col items-center gap-1 pointer-events-none" data-online-bar>
      <div className="flex items-center gap-2 px-3 py-1 rounded-full bg-black/75 border border-yellow-400/70 text-white text-xs font-black pointer-events-auto">
        <span className="text-yellow-300 tracking-widest">ONLINE{code ? ` · ${code}` : ''}</span>
        <button type="button" onClick={onForfeit} className="px-2 py-0.5 rounded-full bg-red-600/80 hover:bg-red-500 text-white" data-forfeit>Forfeit</button>
      </div>
      {!connected && <div className="px-3 py-1 rounded-lg bg-red-700/90 text-white text-xs font-bold">Connection lost. Reconnecting…</div>}
      {away && <div className="px-3 py-1 rounded-lg bg-yellow-500 text-black text-xs font-bold">Your opponent disconnected. They have {secs}s to come back before they forfeit.</div>}
    </div>
  )
}
