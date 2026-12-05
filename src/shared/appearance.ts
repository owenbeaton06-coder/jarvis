// Transparent Mode and visual customization: settings → CSS variable values (pure; used by every
// JARVIS window through lib/appearance.ts, and unit-tested).
import type { InterfaceMode, Settings, Surface } from './types'

/** How much of each surface's own opacity setting each mode keeps (Standard ignores the sliders). */
const MODE_FACTOR = { standard: null, veil: 0.94, glass: 0.8, crystal: 0.32 } as const
/** Never lower than this: text must stay readable over anything. */
const FLOOR = { veil: 0.55, glass: 0.18, crystal: 0.08 } as const
/** How much of the desktop the window background lets through, relative to the tools surface. */
const BG_FACTOR = { veil: 0.75, glass: 0.55, crystal: 0.25 } as const
/** Panel border strength per level: brighter edges as surfaces get clearer, so panels keep their shape. */
const BORDER = { standard: 0.16, veil: 0.2, glass: 0.24, crystal: 0.3 } as const

export const TRANSPARENCY_LEVELS: { id: Exclude<InterfaceMode, 'standard'>; label: string }[] = [
  { id: 'veil', label: 'Subtle' },
  { id: 'glass', label: 'Balanced' },
  { id: 'crystal', label: 'High' }
]

const SURFACES: Surface[] = ['orb', 'command', 'conversation', 'settings', 'notifications', 'tools']

function hexToRgb(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return null
  const n = parseInt(m[1], 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

export interface AppearanceEnv {
  reduceTransparency: boolean
  vibrancy: boolean
}

/** The effective values (exported for tests and the settings preview). */
export function appearanceVars(s: Settings, env: AppearanceEnv): { mode: InterfaceMode; vars: Record<string, string> } {
  const t = s.transparency
  const mode = env.reduceTransparency ? 'standard' : t.mode
  const k = MODE_FACTOR[mode]
  const vars: Record<string, string> = {}
  for (const sf of SURFACES) {
    const a = k === null ? 1 : Math.max(FLOOR[mode as 'veil' | 'glass' | 'crystal'], Math.min(1, t.opacity[sf] * k))
    vars[`--alpha-${sf}`] = a.toFixed(3)
  }
  // The window background itself: in Glass/Crystal the desktop (blurred by macOS when native blur is on) shows through.
  // With the macOS frosted material behind the window it already provides contrast, so the CSS tint is lighter.
  const frost = env.vibrancy ? 0.6 : 1
  vars['--bg-alpha'] = k === null ? '1' : Math.max(0.04, Math.min(1, t.opacity.tools * k * BG_FACTOR[mode as 'veil' | 'glass' | 'crystal'] * frost)).toFixed(3)
  vars['--blur'] = `${Math.max(0, Math.min(40, t.blur))}px`
  vars['--glow'] = String(Math.max(0, Math.min(1.5, t.glow)))
  vars['--shadow'] = String(Math.max(0, Math.min(1.5, t.shadow)))
  vars['--radius'] = `${Math.max(0, Math.min(24, t.radius))}px`
  // Design tokens (one place; components use these rather than styling each surface by hand).
  vars['--panel-opacity'] = vars['--alpha-tools']
  vars['--panel-blur'] = vars['--blur']
  vars['--border-opacity'] = String(BORDER[mode])
  vars['--glow-intensity'] = vars['--glow']
  vars['--background-opacity'] = vars['--bg-alpha']
  vars['--surface-depth'] = vars['--shadow']
  const a = s.appearance
  vars['--anim-k'] = a.reduceMotion ? '0' : { low: '1.6', medium: '1', high: '0.75' }[a.intensity]
  if (a.accent === 'custom') {
    const rgb = hexToRgb(a.customAccent)
    if (rgb) {
      vars['--accent'] = `rgb(${rgb.join(', ')})`
      vars['--accent-rgb'] = rgb.join(', ')
      vars['--accent-soft'] = `rgba(${rgb.join(', ')}, 0.14)`
    }
  }
  return { mode, vars }
}

