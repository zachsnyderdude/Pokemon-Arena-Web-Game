/**
 * OnlineLobby.jsx
 *
 * The "Play Online" screen: pick your Pokémon, then Quick Match (the server pairs you with whoever else is
 * waiting), Create Room (you get a 4-letter code to give a friend) or Join Room (type a friend's code).
 * It only shows the lobby; the connection itself is in hooks/useOnline.js.
 */
import { useState } from 'react'
import { PokemonSelector } from './GameChrome'

const BACKGROUND = {
  backgroundImage: "url('/assets/optimized/background/background.webp')",
  backgroundSize: 'cover',
  backgroundPosition: 'center',
}

const BTN = `px-6 py-2.5 rounded-xl text-lg font-black tracking-wide text-white bg-black/75
  border-2 border-yellow-400/80 shadow-lg hover:bg-yellow-400 hover:text-black active:scale-95 transition-colors
  disabled:opacity-50 disabled:hover:bg-black/75 disabled:hover:text-white disabled:cursor-not-allowed`

export default function OnlineLobby({ online, options, pokemon, onPokemon, onBack, ready }) {
  const [code, setCode] = useState('')
  const { status } = online
  const busy = status === 'connecting' || status === 'searching' || status === 'waiting-room'
  const unavailable = status === 'unavailable' || status === 'checking'

  const copy = () => { try { navigator.clipboard.writeText(online.roomCode) } catch { /* not allowed: the code is shown anyway */ } }

  return (
    <div className="relative flex flex-col app-screen overflow-hidden select-none" style={BACKGROUND} data-online-lobby>
      <div className="absolute inset-0 bg-black/10 pointer-events-none" />
      <button
        type="button"
        onClick={() => { online.leave(); onBack() }}
        className="absolute top-3 left-3 z-[60] px-3 py-1.5 rounded-lg bg-black/60 text-white font-bold text-sm border border-white/30 hover:bg-yellow-400 hover:text-black"
      >
        ← Back
      </button>
      <div className="absolute inset-0 z-50 flex flex-col items-center justify-center gap-4 bg-black/60 backdrop-blur-sm px-4 overflow-y-auto">
        <img src="/assets/optimized/startScreen/pokemonArenaTitle.webp" alt="Pokémon Arena!" className="w-[24rem] max-w-full drop-shadow-2xl" draggable={false} />
        <div className="text-yellow-300 font-black text-2xl tracking-wide drop-shadow">Play Online</div>

        {unavailable ? (
          <div className="max-w-md text-center text-white font-semibold bg-black/70 border border-yellow-400/60 rounded-xl p-4">
            {status === 'checking'
              ? 'Checking the server…'
              : online.updateRequired
                ? 'Update the app to play online: the server has newer game rules.'
                : 'Online play is not available here. It needs the game server (node server.js), not just the development page.'}
          </div>
        ) : (
          <>
            {!busy && <PokemonSelector label="Your Pokémon" options={options} selected={pokemon} onSelect={onPokemon} />}

            {status === 'idle' && (
              <div className="flex flex-col items-center gap-3">
                <button type="button" className={BTN} disabled={!ready} onClick={() => online.quick(pokemon)} data-quick>Quick Match</button>
                <div className="flex items-center gap-2">
                  <button type="button" className={BTN} disabled={!ready} onClick={() => online.create(pokemon)} data-create>Create Room</button>
                  <span className="text-white/70 font-bold">or</span>
                  <input
                    value={code}
                    onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4))}
                    onKeyDown={(e) => { if (e.key === 'Enter' && code.length === 4) online.join(code, pokemon) }}
                    placeholder="CODE"
                    maxLength={4}
                    aria-label="Room code"
                    className="w-28 px-3 py-2.5 rounded-xl bg-black/75 border-2 border-yellow-400/80 text-white text-lg font-black tracking-[0.3em] text-center placeholder:text-white/40 outline-none focus:border-yellow-300"
                    data-code-input
                  />
                  <button type="button" className={BTN} disabled={!ready || code.length !== 4} onClick={() => online.join(code, pokemon)} data-join>Join</button>
                </div>
              </div>
            )}

            {status === 'connecting' && <Status text="Connecting to the server…" onCancel={online.leave} />}
            {status === 'searching' && <Status text="Looking for an opponent…" sub="Keep this page open. You start as soon as someone else picks Quick Match." onCancel={online.leave} />}
            {status === 'waiting-room' && (
              <Status text="Room created. Give this code to your friend:" onCancel={online.leave}>
                <div className="flex items-center gap-3">
                  <div className="px-6 py-2 rounded-xl bg-black/80 border-2 border-yellow-400 text-yellow-300 text-5xl font-black tracking-[0.3em]" data-room-code>{online.roomCode}</div>
                  <button type="button" className={BTN} onClick={copy}>Copy</button>
                </div>
                <div className="text-white/80 text-sm font-semibold">Waiting for them to join…</div>
              </Status>
            )}

            {online.error && (
              <div className="max-w-md text-center text-red-200 font-bold bg-black/70 border border-red-400/70 rounded-xl px-4 py-2" role="alert">{online.error}</div>
            )}
          </>
        )}
      </div>
    </div>
  )
}

function Status({ text, sub, onCancel, children }) {
  return (
    <div className="flex flex-col items-center gap-3 bg-black/70 border-2 border-yellow-400/70 rounded-2xl px-8 py-5 max-w-md text-center">
      <div className="text-white font-black text-xl animate-pulse">{text}</div>
      {sub && <div className="text-white/75 text-sm font-semibold">{sub}</div>}
      {children}
      <button type="button" className={BTN} onClick={onCancel}>Cancel</button>
    </div>
  )
}
