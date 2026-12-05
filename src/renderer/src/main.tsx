import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'
import { App } from './App'
import { LoginGate } from './LoginGate'
import { OrbRoot } from './companion/OrbRoot'
import { CommandRoot } from './companion/CommandRoot'
import { HoloCore } from './hud/HoloCore'

// One renderer, three surfaces: the main window, the floating orb (#orb) and the command center (#command).
// The companion windows are only shown while signed in (the main process enforces it).
const surface = location.hash.slice(1)
// Before the first paint, so the transparent orb window never flashes an opaque background.
if (surface === 'orb' || surface === 'command') document.documentElement.dataset.surface = surface
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {surface.startsWith('core-preview') ? (
      // Development check surface: the holographic core alone in a given state (used by --core-preview).
      <div style={{ position: 'fixed', inset: 0, background: '#03070c' }}>
        <HoloCore state={(surface.split('/')[1] || 'idle') as never} mode="standby" reduceMotion={false} onActivate={() => undefined} />
      </div>
    ) : surface === 'orb' ? (
      <OrbRoot />
    ) : surface === 'command' ? (
      <CommandRoot />
    ) : (
      <LoginGate>
        <App />
      </LoginGate>
    )}
  </StrictMode>
)
