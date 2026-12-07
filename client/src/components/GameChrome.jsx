/**
 * GameChrome.jsx
 *
 * The non-game-rule pieces around the board: phase bar, right-click menu, confirmation dialog,
 * board row / mat layout, Pokémon picker. None of these know any game rules; they only draw
 * what App.jsx tells them and call back with what the player clicked.
 */
import { useEffect } from 'react'
import { CONTROLS_W, SLOT_RESERVE } from './PlayerMat'
import PromptFrame, { PromptTitle } from './PromptFrame'
import { promptButton } from '../data/promptStyle'

/* ─── Phase panel: the column on the LEFT of your row ────────────────
 * One look for everything in it: the same picture background, the same text style, and every button
 * (actions and settings alike) is the same PanelButton. */
const PHASE_ACCENT = {
  SETUP: '#818cf8', UPKEEP: '#38bdf8', MAIN: '#2dd4bf', ATTACK: '#f87171', DEFENSE: '#60a5fa', TURN_END: '#d4d4d8', GAME_OVER: '#facc15',
}
const PANEL_BG = {
  backgroundImage: "linear-gradient(rgba(0,0,0,0.30), rgba(0,0,0,0.45)), url('/assets/optimized/phaseScreen/phaseImage.webp')",
  backgroundSize: 'cover',
  backgroundPosition: 'center bottom',
  border: '2px solid #facc15',
  boxShadow: '0 0 12px rgba(250,204,21,0.35), 0 6px 16px rgba(0,0,0,0.5)',
}
/* The one text style of the panel (sizes only differ for the title and the small section labels) */
export const PANEL_TEXT = 'text-[11px] font-bold leading-snug text-white'
const PANEL_LABEL = 'text-[10px] font-bold uppercase tracking-widest text-white/80'
export const PANEL_BOX = 'rounded-lg bg-black/60 border border-white/20 px-2.5 py-2'

/* Every button in the panel: same size, colours, font and behaviour. `value` is a state shown on the right. */
export function PanelButton({ label, value = null, onClick, disabled = false, title, className = '', ...rest }) {
  return (
    <button
      type="button"
      onClick={disabled ? undefined : onClick}
      aria-disabled={disabled}
      title={title}
      className={`w-full min-h-[27px] px-2.5 py-0.5 rounded-lg flex items-center justify-between gap-2 text-left
        ${PANEL_TEXT} bg-black/70 border border-yellow-400/70 transition-colors
        ${disabled ? 'opacity-45 cursor-not-allowed' : 'hover:bg-yellow-400 hover:text-black active:scale-[0.98]'} ${className}`}
      {...rest}
    >
      <span>{label}</span>
      {value !== null && <span className="shrink-0 underline underline-offset-2">{value}</span>}
    </button>
  )
}

/**
 * @param {string}   phase     engine phase (colours the accent line at the top)
 * @param {string}   title     what is happening, e.g. "Your Main Phase"
 * @param {string}   hint      one line of help
 * @param {string}   notice    why the last action was refused
 * @param {boolean}  thinking  the opponent is deciding (shows the indicator)
 * @param {object[]} buttons   [{ label, onClick, disabled }]
 * @param {node}     incoming  info box about an attack you are defending against
 * @param {string[]} log       play-by-play lines (newest last)
 */
export function PhaseBar({
  phase, title, hint, notice, thinking, thinkingText = 'Opponent is taking their turn…', buttons = [], incoming,
  log = [], opponentMode = null, reasoning = null, tips = null, music = null,
}) {
  return (
    <div
      className="relative z-30 flex flex-col gap-1.5 shrink-0 w-40 lg:w-52 p-2 rounded-2xl overflow-y-auto overflow-x-hidden custom-scrollbar"
      style={PANEL_BG}
      data-phase-panel
    >
      <div className={PANEL_BOX} style={{ borderTop: `4px solid ${PHASE_ACCENT[phase] ?? '#facc15'}` }}>
        <div className="text-[13px] font-extrabold uppercase tracking-wide leading-tight text-white">{title}</div>
        {hint && <div className={`${PANEL_TEXT} mt-1 font-semibold text-white/90`}>{hint}</div>}
      </div>

      {thinking && (
        <div className={`${PANEL_BOX} flex items-center gap-2`} role="status" aria-live="polite">
          <span className="relative flex h-2.5 w-2.5 shrink-0">
            <span className="absolute inline-flex h-full w-full rounded-full bg-yellow-300 opacity-70 animate-ping" />
            <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-yellow-300" />
          </span>
          <span className={PANEL_TEXT}>{thinkingText}</span>
        </div>
      )}

      {incoming}

      {buttons.map(b => (
        <PanelButton key={b.label} label={b.label} onClick={b.onClick} disabled={b.disabled} />
      ))}

      {notice && <div className={`${PANEL_BOX} ${PANEL_TEXT}`}>{notice}</div>}

      {(opponentMode || tips || reasoning || music) && (
        <div className="flex flex-col gap-1 mt-auto">
          <div className={PANEL_LABEL} style={{ textShadow: '0 1px 2px #000' }}>Settings</div>
          {opponentMode && (
            <PanelButton
              label="Opponent"
              value={opponentMode.llm ? 'LLM' : 'Offline Bot'}
              disabled={!opponentMode.available}
              onClick={() => opponentMode.onChange(!opponentMode.llm)}
              title={opponentMode.note || 'Switch the opponent between the LLM and the offline bot'}
              data-opponent-mode-toggle
            />
          )}
          {opponentMode && opponentMode.note && <div className={`${PANEL_BOX} ${PANEL_TEXT} font-semibold`} data-llm-note>{opponentMode.note}</div>}
          {reasoning && (
            <PanelButton label="AI reasoning" value={reasoning.show ? 'On' : 'Off'} onClick={() => reasoning.onChange(!reasoning.show)} />
          )}
          {tips && (
            <PanelButton
              label="Prompts"
              value={tips.show ? 'On' : 'Off'}
              onClick={() => tips.onChange(!tips.show)}
              title="Turns every pop-up on or off: phase tips, confirmations and refused-move notices."
              data-prompts-toggle
              aria-pressed={tips.show}
            />
          )}
          {music && <MusicControls music={music} />}
        </div>
      )}

      {log.length > 0 && (
        <div className={`${PANEL_BOX} ${opponentMode || tips || reasoning || music ? '' : 'mt-auto'}`}>
          <div className={`${PANEL_LABEL} mb-1`}>Play-by-play</div>
          <div className="flex flex-col gap-1 max-h-28 overflow-y-auto custom-scrollbar">
            {log.map((line, i) => (
              <div key={`${log.length}-${i}`} className={`${PANEL_TEXT} ${i === log.length - 1 ? '' : 'text-white/70 font-semibold'}`}>
                {line}
              </div>
            ))}
          </div>
        </div>
      )}

    </div>
  )
}

/* Battle music on/off + volume, in the phase panel. `music` comes from hooks/useBattleMusic.js. */
function MusicControls({ music }) {
  if (!music.available) {
    return <div className={`${PANEL_BOX} ${PANEL_TEXT} font-semibold`}>No music files in public/assets/music</div>
  }
  return (
    <div className="flex flex-col gap-1" data-music-controls>
      <PanelButton
        label="Music"
        value={music.enabled ? 'On' : 'Off'}
        onClick={() => music.setEnabled(!music.enabled)}
        title={music.enabled ? 'Mute music' : 'Play music'}
        aria-pressed={music.enabled}
      />
      <div className={`${PANEL_BOX} flex flex-col gap-1 !py-1.5`}>
        <input
          type="range" min="0" max="1" step="0.05"
          value={music.volume}
          onChange={(e) => music.setVolume(e.target.value)}
          disabled={!music.enabled}
          aria-label="Music volume"
          className="w-full min-w-0 accent-yellow-400 disabled:opacity-40"
        />
        {music.enabled && music.title && (
          <div className={`${PANEL_TEXT} font-semibold truncate`} title={music.title}>{music.title}</div>
        )}
      </div>
    </div>
  )
}

/* "Pokemon Arena! Rules" link (top right), opens the rules site in a new tab. */
export const RULES_URL = 'https://pokemon-arena-rules.onrender.com/home/overview'
export function RulesLink({ className = '' }) {
  return (
    <a
      href={RULES_URL}
      target="_blank"
      rel="noopener noreferrer"
      data-rules-link
      className={`inline-flex items-center gap-1 whitespace-nowrap px-4 py-2 rounded-xl bg-black/70 border-2 border-yellow-400/80
        text-yellow-300 text-[15px] font-black tracking-wide shadow-lg backdrop-blur-sm
        hover:bg-yellow-400 hover:text-black transition-colors ${className}`}
    >
      Pokemon Arena! Rules
    </a>
  )
}

/* Pause button (single-player games only), beside the rules link. */
export function PauseButton({ onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="Pause game"
      title="Pause game"
      data-pause-button
      className="shrink-0 self-stretch flex items-center justify-center gap-1 w-11 rounded-xl bg-black/70 border-2 border-yellow-400/80
        text-yellow-300 shadow-lg backdrop-blur-sm hover:bg-yellow-400 hover:text-black transition-colors"
    >
      <span aria-hidden="true" className="w-1.5 h-4 rounded-sm bg-current" />
      <span aria-hidden="true" className="w-1.5 h-4 rounded-sm bg-current" />
    </button>
  )
}

/* The pause menu covers the whole board. ✕, a click outside or Escape resumes. */
export function PauseMenu({ onResume, onRestart, onQuit }) {
  return (
    <PromptFrame onClose={onResume} z="z-[9900]" backdrop="bg-black/75 backdrop-blur-sm" label="Game paused" dataAttrs={{ 'data-pause-menu': true }}>
      <PromptTitle>Game paused</PromptTitle>
      <div className="flex flex-col gap-2 mt-3">
        <button type="button" onClick={onResume} className={promptButton.primary}>Resume</button>
        <button type="button" onClick={onRestart} className={promptButton.secondary}>Restart game</button>
        <button type="button" onClick={onQuit} className={promptButton.secondary}>Back to start page</button>
      </div>
    </PromptFrame>
  )
}

/* A tiny note that hovers over the spot you clicked when a move was refused and fades away after a couple of seconds. */
export function RefusalToast({ toast }) {
  if (!toast) return null
  const below = toast.y < 70
  const x = Math.max(120, Math.min(window.innerWidth - 120, toast.x))
  return (
    <div
      key={toast.id}
      className="refusal-toast fixed pointer-events-none rounded-lg px-2.5 py-1.5 text-center"
      style={{
        left: x, top: below ? toast.y + 16 : toast.y - 12, maxWidth: 230, zIndex: 2147483000,
        transform: below ? 'translateX(-50%)' : 'translate(-50%, -100%)',
        background: 'rgba(8,14,30,0.94)', border: '2px solid #facc15', color: '#fff7e6',
        fontSize: 12, fontWeight: 700, lineHeight: 1.25, boxShadow: '0 4px 14px rgba(0,0,0,0.6)',
      }}
      role="status"
    >
      {toast.message}
    </div>
  )
}

/* Centered pop-up that stays until closed: why a move was refused (kind 'error'), or what you can do in
 * the phase that just started (kind 'phase'). Closes with the ✕ button, a click outside it, or Escape.
 * Both kinds can be switched off with the "Turn off all prompts" link or the Prompts button in the left panel. */
export function InfoPopup({ popup, onClose, onDisableTips }) {
  if (!popup) return null
  const isError = popup.kind === 'error'
  return (
    <PromptFrame onClose={onClose} z="z-[9650]" maxW="max-w-md" label={popup.title} backdrop="bg-black/50" dataAttrs={{ 'data-info-popup': popup.kind }}>
      <PromptTitle error={isError}>{popup.title}</PromptTitle>
      {isError ? (
        <div className="text-sm leading-snug">{popup.lines.join(' ')}</div>
      ) : (
        <ul className="flex flex-col gap-1.5 text-sm leading-snug list-disc pl-4">
          {popup.lines.map((line, i) => <li key={i}>{line}</li>)}
        </ul>
      )}
      {onDisableTips && (
        <button
          type="button"
          onClick={onDisableTips}
          className="mt-4 text-[11px] text-white/70 underline hover:text-white"
        >
          Turn off all prompts (turn them back on with the Prompts button in the left panel)
        </button>
      )}
    </PromptFrame>
  )
}

/* Small pop-up at the mouse after a right click on a card:
 *   mat attack card → [Attack] [Cancel]     (red)
 *   mat defense card → [Defend] [Cancel]    (blue)
 *   hand card → [Sell] [Discard] [Use?] [Cancel]   (gold; Use only for item cards)
 * Clicking anywhere else closes it. */
export function CardContextMenu({ menu, onChoose, onCancel, onClose }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  if (!menu) return null
  const colour = menu.kind === 'attack' ? '#ef4444' : menu.kind === 'defense' ? '#3b82f6' : '#facc15'
  const textOn = menu.kind === 'hand' ? '#1a1300' : '#fff'
  const rows = (menu.options?.length ?? 1) + 2     // title + options + Cancel

  return (
    <>
      {/* invisible backdrop: any outside click (left or right) closes the menu */}
      <div
        className="fixed inset-0 z-[9500]"
        onClick={onClose}
        onContextMenu={(e) => { e.preventDefault(); onClose() }}
      />
      <div
        className="fixed z-[9600] flex flex-col rounded-lg overflow-hidden shadow-2xl bg-neutral-900/95 border"
        style={{
          left: Math.min(menu.x, window.innerWidth - 150),
          top:  Math.min(menu.y, window.innerHeight - 20 - rows * 34),
          minWidth: 130,
          borderColor: colour,
        }}
      >
        <div className="px-3 py-1 text-[10px] font-bold text-white/60 truncate" style={{ borderBottom: `1px solid ${colour}55` }}>
          {menu.card.name}
        </div>
        {(menu.options ?? []).map(o => (
          <button
            key={o.key}
            onClick={() => onChoose(o.key)}
            className="px-3 py-1.5 text-left text-sm font-black hover:brightness-125"
            style={{ background: colour, color: textOn }}
          >
            {o.label}
          </button>
        ))}
        <button
          onClick={onCancel}
          className="px-3 py-1.5 text-left text-sm font-bold text-white/80 hover:bg-white/10"
        >
          Cancel
        </button>
      </div>
    </>
  )
}

/* Centered dialog that asks before AP / EP are spent (or a card is sold, discarded, used …). */
export function ConfirmDialog({ confirm, onYes, onNo }) {
  if (!confirm) return null
  return (
    <PromptFrame onClose={onNo} label={confirm.title}>
      <PromptTitle>{confirm.title}</PromptTitle>
      <div className="flex flex-col gap-1 text-sm mb-4">
        {confirm.lines.map((line, i) => <div key={i}>{line}</div>)}
      </div>
      <div className="flex gap-2 justify-end">
        <button onClick={onNo} className={promptButton.secondary}>Cancel</button>
        <button onClick={onYes} className={promptButton.primary}>Confirm</button>
      </div>
    </PromptFrame>
  )
}

/* A question from a card ("Pay 1 AP to use Rocky Helmet?", "Which card do you keep?").
 * The engine describes the question (game.questions); this only shows it. The pop-up looks like the
 * confirmation pop-ups. Answering goes on to the next question, and finally to the main confirmation.
 *   confirm  -> Yes / No          pick -> one button per choice
 *   required questions cannot be skipped: Cancel stops the whole action. */
export function QuestionDialog({ question }) {
  if (!question) return null
  const { q, onAnswer, onSkip } = question
  const bits = [q.cost && q.cost.ap ? `${q.cost.ap} AP` : null, q.cost && q.cost.ep ? `${q.cost.ep} EP` : null].filter(Boolean)
  const costText = bits.join(' and ')
  const noButton = (
    <button onClick={q.required ? question.onCancel : onSkip} className={promptButton.secondary}>
      {q.required ? 'Cancel' : (q.kind === 'pick' ? 'No thanks' : 'No')}
    </button>
  )
  return (
    <PromptFrame onClose={question.onCancel} label={q.title} dataAttrs={{ 'data-question': q.key }}>
      <PromptTitle>{q.title}</PromptTitle>
      <div className="flex flex-col gap-1 text-sm mb-4">
        <div>{q.text}</div>
        {costText && <div className="text-yellow-300 font-bold">Cost: {costText}</div>}
      </div>
      {q.kind === 'pick' ? (
        <div className="flex flex-col gap-1.5 mb-3">
          {q.choices.map(ch => (
            <button
              key={String(ch.value)}
              onClick={() => onAnswer(ch.value)}
              className="px-3 py-1.5 rounded-lg bg-yellow-400/90 text-black font-bold text-left hover:bg-yellow-300 active:scale-95"
            >
              {ch.label}{costText ? ` (${costText})` : ''}
            </button>
          ))}
        </div>
      ) : null}
      <div className="flex gap-2 justify-end">
        {noButton}
        {q.kind === 'confirm' && (
          <button onClick={() => onAnswer(true)} className={promptButton.primary}>
            {costText ? `Yes — pay ${costText}` : 'Yes'}
          </button>
        )}
      </div>
    </PromptFrame>
  )
}

/* Switch between the LLM opponent and the offline bot (the offline bot makes no API calls, so testing
 * does not use up the free daily request limit). */
export function OpponentModeToggle({ llm, onChange, compact = false, available = true, note = null }) {
  const option = (value, label) => {
    const blocked = value && !available       // the LLM option cannot be chosen without an API key
    return (
    <button
      type="button"
      onClick={blocked ? undefined : () => onChange(value)}
      disabled={blocked}
      aria-pressed={llm === value}
      title={blocked ? note || undefined : undefined}
      data-opponent-mode={value ? 'llm' : 'offline'}
      className={`px-2 py-1 font-black transition-colors ${blocked
        ? 'bg-white/5 text-white/30 cursor-not-allowed'
        : llm === value ? 'bg-yellow-400 text-black' : 'bg-white/10 text-white/70 hover:bg-white/20'}`}
      style={{ fontSize: compact ? 10 : 13 }}
    >
      {label}
    </button>
    )
  }
  return (
    <div className={compact ? '' : 'flex flex-col items-center gap-2'}>
      {!compact && <span className="text-white/50 text-xs font-bold uppercase tracking-widest">Opponent brain</span>}
      {compact && <div className="text-[9px] text-white/40 uppercase tracking-wider mb-0.5">Opponent</div>}
      <div className="inline-flex rounded-lg overflow-hidden border border-white/20">
        {option(true, 'LLM Opponent')}
        {option(false, 'Offline Bot')}
      </div>
      {note && (
        <div data-llm-note className={`text-amber-200/90 leading-snug ${compact ? 'text-[9px] mt-0.5' : 'text-xs'}`}>{note}</div>
      )}
    </div>
  )
}

/* Umbreon's Synchronize: "you inflicted a status effect on Umbreon: pay 3 EP, or get it too".
 * It cannot be dismissed: the game waits for the answer. The pay button is greyed out (with the reason)
 * when the player has fewer than 3 EP. */
export function SyncDialog({ prompt, statusLabel, onPay, onDecline }) {
  if (!prompt) return null
  return (
    <PromptFrame z="z-[9800]" backdrop="bg-black/70" label="Synchronize" dataAttrs={{ 'data-sync-dialog': true }}>
      <PromptTitle>Synchronize!</PromptTitle>
      <div className="flex flex-col gap-1.5 text-sm mb-4">
        <div>
          You inflicted <b className="text-yellow-300">{statusLabel}</b> on Umbreon. Umbreon&apos;s Synchronize passes the
          same status effect back to you unless you pay <b>{prompt.cost} EP</b>.
        </div>
        <div className="text-white/70 text-xs">Your EP: {prompt.ep}</div>
      </div>
      <div className="flex flex-col gap-2">
        <button
          onClick={prompt.canPay ? onPay : undefined}
          aria-disabled={!prompt.canPay}
          disabled={!prompt.canPay}
          className={`px-4 py-2 rounded-lg font-black text-left ${prompt.canPay
            ? 'bg-yellow-400 text-black hover:bg-yellow-300 active:scale-95'
            : 'bg-white/10 text-white/40 cursor-not-allowed'}`}
        >
          Pay {prompt.cost} EP to avoid {statusLabel}
        </button>
        {!prompt.canPay && (
          <div className="text-xs text-red-300 -mt-1">
            You can&apos;t afford it: you don&apos;t have enough EP (you need {prompt.cost} EP and have {prompt.ep}).
          </div>
        )}
        <button
          onClick={onDecline}
          autoFocus={!prompt.canPay}
          className="px-4 py-2 rounded-lg bg-white/15 text-white font-bold text-left hover:bg-white/25 active:scale-95"
        >
          Take {statusLabel} too
        </button>
      </div>
    </PromptFrame>
  )
}

/* One board row: [left bar] [mat] [hand] — mirrored for the opponent so
 * their hand/bar sit on the sides that match the way their mat faces. */
export function BoardRow({ side, mirrored = false, grow = 1, children }) {
  // `grow` is the row's share of the screen height: the player whose turn it is gets a bigger row (and so a
  // bigger mat: everything on a mat is sized from the mat's own width, so all of it scales together).
  return (
    <div
      className={`min-h-0 flex gap-2 px-2 py-1 ${mirrored ? 'flex-row-reverse' : 'flex-row'}`}
      style={{ containerType: 'size', flex: `${grow} 1 0%`, transition: 'flex-grow 0.5s ease' }}
      data-side={side}
    >
      {children}
    </div>
  )
}

/* Each mat gets an area; the mat inside is scaled to fit it completely.
 * `shift` (+1 / -1) staggers the two mats on purpose: the opponent's mat sits
 * left and yours sits right by a clear 7% of the area width. The shift is
 * capped by the free space so a mat never runs into the bar or hand. */
const MAT_STAGGER = '7cqw'
export function MatArea({ children, shift = 0, reserveRight = false, reserveLeft = false, dim = false }) {
  // Both mats are drawn narrower than the area so the player's Held / Use / Sell slots fit on its left.
  const free = `calc((100cqw - ${SLOT_RESERVE} * min(100cqw / ${SLOT_RESERVE}, 100cqh * 16 / 9)) / 2)`
  // Room for the Level Up / "+" column next to the player's mat; the opponent's
  // mat reserves the same width on the other side so both mats stay the same size.
  const reserve = `calc(${CONTROLS_W} + 1.2rem)`
  return (
    <div
      className="flex-1 min-w-0 min-h-0 flex items-center justify-center"
      style={{
        containerType: 'size',
        paddingRight: reserveRight ? reserve : undefined,
        paddingLeft:  reserveLeft  ? reserve : undefined,
        // the mat of the player who is NOT acting sits "sunken back"
        filter: dim ? 'brightness(0.8) saturate(0.85)' : 'none',
        transition: 'filter 0.5s ease',
      }}
    >
      <div style={{ transform: shift ? `translateX(calc(${shift} * min(${MAT_STAGGER}, ${free})))` : undefined }}>
        {children}
      </div>
    </div>
  )
}

/* ─── Pokémon selector (before the game) ──────────────────────────────
 * Four portrait pictures, all the same size. The size follows the window height so the two rows
 * (yours and the opponent's) fit on one screen: 3:4 tiles, never smaller than 7rem or bigger than 15rem wide. */
const PICK_TILE_W = 'clamp(7rem, calc((100vh - 21rem) * 0.375), 15rem)'
export function PokemonSelector({ label, options, selected, onSelect }) {
  return (
    <div className="flex flex-col items-center gap-2">
      <span className="text-white text-sm lg:text-base font-black uppercase tracking-widest" style={{ textShadow: '0 2px 4px #000' }}>{label}</span>
      <div className="flex gap-3 lg:gap-5 justify-center">
        {options.map(p => {
          const on = p.id === selected
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => onSelect(p.id)}
              aria-pressed={on}
              className="relative overflow-hidden rounded-2xl transition-all duration-200 bg-black"
              style={{
                width: PICK_TILE_W,
                aspectRatio: '3 / 4',
                border: `4px solid ${on ? p.colour : 'rgba(255,255,255,0.25)'}`,
                boxShadow: on ? `0 0 24px ${p.colour}, 0 10px 24px rgba(0,0,0,0.6)` : '0 6px 14px rgba(0,0,0,0.5)',
                transform: on ? 'scale(1.06)' : 'scale(1)',
                opacity: on ? 1 : 0.75,
                zIndex: on ? 1 : 0,
              }}
            >
              <img
                src={`/assets/optimized/pokemonSelectionScreen/${p.id}.webp`}
                alt={p.label}
                className="absolute inset-0 w-full h-full object-cover"
                draggable={false}
              />
              <div
                className="absolute inset-x-0 bottom-0 pt-8 pb-2 px-2 text-center"
                style={{ background: 'linear-gradient(transparent, rgba(0,0,0,0.85))' }}
              >
                <div className="text-white font-black text-base lg:text-xl leading-tight" style={{ textShadow: '0 2px 4px #000' }}>{p.label}</div>
                <div className="text-white/80 text-[10px] lg:text-xs">{p.typing}</div>
              </div>
            </button>
          )
        })}
      </div>
    </div>
  )
}
