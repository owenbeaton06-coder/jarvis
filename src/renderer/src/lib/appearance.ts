// Transparent Mode and the visual customization settings, applied as CSS variables on :root, so every
// window (main, orb, command center) and every surface follows the same settings immediately.
import { useEffect, useState } from 'react'
import type { Settings } from '@shared/types'
import { appearanceVars, type AppearanceEnv } from '@shared/appearance'
export { appearanceVars, type AppearanceEnv }
import { call } from './rpc'

const APPLIED = new Set<string>()

export function applyAppearance(s: Settings, env: AppearanceEnv): void {
  const root = document.documentElement
  const { mode, vars } = appearanceVars(s, env)
  root.dataset.interface = mode
  root.dataset.accent = s.appearance.accent
  root.dataset.theme = s.appearance.theme
  root.dataset.vibrancy = env.vibrancy ? 'on' : 'off'
  root.dataset.motion = s.appearance.reduceMotion ? 'reduced' : 'full'
  root.dataset.perf = s.appearance.lite ? 'lite' : 'full'
  // Remove variables no longer set (e.g. switching away from a custom accent).
  for (const k of APPLIED) if (!(k in vars)) root.style.removeProperty(k)
  APPLIED.clear()
  for (const [k, v] of Object.entries(vars)) {
    root.style.setProperty(k, v)
    APPLIED.add(k)
  }
}

/** Applies appearance whenever settings change, and re-reads macOS's Reduce transparency on focus. */
export function useAppearance(s: Settings | null): void {
  const [env, setEnv] = useState<AppearanceEnv>({ reduceTransparency: false, vibrancy: false })
  useEffect(() => {
    const read = () => void call('appearance.env').then(setEnv, () => undefined)
    read()
    window.addEventListener('focus', read)
    return () => window.removeEventListener('focus', read)
  }, [s?.transparency.mode, s?.transparency.nativeBlur])
  useEffect(() => {
    if (s) applyAppearance(s, env)
  }, [s, env])
}
