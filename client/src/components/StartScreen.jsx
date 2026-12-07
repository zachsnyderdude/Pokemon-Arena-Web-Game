/**
 * StartScreen.jsx
 *
 * The first screen: full-screen artwork with a menu box in the middle.
 * Start · Tutorial · Rules · Turn off/on prompts · Reload game.
 * It knows no game rules; App.jsx decides what each button does.
 */
export const START_RULES_URL = 'https://pokemon-arena-rules.onrender.com'

const BACKGROUND = {
  backgroundImage: "url('/assets/optimized/startScreen/pokemonStartScreen.webp')",
  backgroundSize: 'cover',
  backgroundPosition: 'center',
  backgroundRepeat: 'no-repeat',
}

const BOX = {
  backgroundImage: "url('/assets/optimized/startScreen/startSelection.webp')",
  backgroundSize: 'cover',
  backgroundPosition: 'center',
  border: '4px solid #facc15',
  boxShadow: '0 0 28px rgba(250,204,21,0.45), 0 20px 50px rgba(0,0,0,0.65)',
}

const BTN = `w-full px-4 py-2.5 rounded-xl text-center text-lg font-black tracking-wide text-white
  bg-black/75 border-2 border-yellow-400/80 shadow-lg backdrop-blur-[1px]
  hover:bg-yellow-400 hover:text-black active:scale-95 transition-colors
  disabled:opacity-50 disabled:hover:bg-black/75 disabled:hover:text-white disabled:cursor-not-allowed`

export default function StartScreen({ ready, promptsOn, onStart, onOnline, onlineAvailable = true, updateRequired = false, onTutorial, tutorialReady = true, onTogglePrompts, onReload }) {
  return (
    <div className="relative flex items-center justify-center app-screen overflow-hidden select-none" style={BACKGROUND} data-start-screen>
      <div className="absolute inset-0 bg-black/25 pointer-events-none" />
      <div className="relative flex flex-col items-center gap-4 max-w-[92vw]">
        <img
          src="/assets/optimized/startScreen/pokemonArenaTitle.webp"
          alt="Pokémon Arena!"
          className="w-[34rem] max-w-full drop-shadow-2xl"
          draggable={false}
        />
        <div className="relative w-[26rem] max-w-full rounded-3xl overflow-hidden p-6 flex flex-col gap-3" style={BOX}>
          <button type="button" className={BTN} onClick={onStart} disabled={!ready} autoFocus>
            {ready ? 'Start' : 'Loading cards…'}
          </button>
          <button type="button" className={BTN} onClick={onOnline} disabled={!ready || !onlineAvailable} data-start-online title={onlineAvailable ? undefined : 'Online play needs the game server'}>
            {updateRequired ? 'Update the app to play online' : 'Play Online'}
          </button>
          <button type="button" className={BTN} onClick={onTutorial} disabled={!ready || !tutorialReady}>
            Tutorial{tutorialReady ? '' : ' (coming soon)'}
          </button>
          <a className={BTN} href={START_RULES_URL} target="_blank" rel="noreferrer">Rules</a>
          <button type="button" className={BTN} onClick={onTogglePrompts} aria-pressed={promptsOn} data-start-prompts>
            {promptsOn ? 'Turn off prompts' : 'Turn on prompts'}
          </button>
          <button type="button" className={BTN} onClick={onReload}>Reload game</button>
        </div>
      </div>
    </div>
  )
}
