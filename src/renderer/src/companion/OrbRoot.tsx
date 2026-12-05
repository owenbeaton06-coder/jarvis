// The orb window: drag anywhere (the main process follows the cursor), click to open the command
// center, right-click for the native menu. Its look follows the companion and appearance settings.
import { useEffect, useRef } from 'react'
import { useStore } from '../state/store'
import { call } from '../lib/rpc'
import { useAppearance } from '../lib/appearance'
import { Orb } from './Orb'
import { bootCompanion, useAwarenessSignals, useLiveLevels, useVisual, VISUAL_LABEL } from './visual'
import { handleEvent } from '../state/store'

export function OrbRoot() {
  const settings = useStore((s) => s.settings)
  const activity = useStore((s) => s.activity)
  const visual = useVisual()
  const { suggestion, captured } = useAwarenessSignals()
  const pressing = useRef(false)
  useAppearance(settings)
  useLiveLevels()

  useEffect(() => {
    document.documentElement.dataset.surface = 'orb'
    const off = window.jarvis.on(handleEvent)
    void bootCompanion()
    return off
  }, [])

  if (!settings) return null
  const c = settings.companion
  const label = captured ? `Screen captured: ${captured}` : suggestion && visual === 'idle' ? suggestion.text : visual === 'working' && activity ? activity : VISUAL_LABEL[visual]

  const down = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    ;(e.target as Element).setPointerCapture?.(e.pointerId)
    pressing.current = true
    void call('companion.drag', 'start')
  }
  const up = async (e: React.PointerEvent) => {
    if (!pressing.current || e.button !== 0) return
    pressing.current = false
    const r = await call('companion.drag', 'end')
    if (!r.moved) void call('companion.expand')
  }

  return (
    <div
      className={`orb-window ${c.style === 'pill' ? 'is-pill' : ''}`}
      style={{ ['--surface-alpha' as string]: 'var(--alpha-orb)' }}
      onPointerDown={down}
      onPointerUp={(e) => void up(e)}
      onContextMenu={(e) => (e.preventDefault(), void call('companion.menu'))}
      title={`JARVIS — ${label}. Click to open, drag to move, right-click for options.`}
      role="button"
      aria-label={`JARVIS companion: ${label}`}
    >
      <Orb visual={captured ? 'working' : visual} style={c.style} size={c.size} screenAware={settings.awareness.mode === 'screen'} badge={!!suggestion && visual === 'idle'} />
      {c.style === 'pill' && (
        <div className="pill-label">
          <div className="pill-title">J.A.R.V.I.S.</div>
          <div className="pill-status">{label}</div>
        </div>
      )}
    </div>
  )
}
