// Transparent Mode: levels, persistence, readability floors, design tokens, Reduce transparency.
import { describe, expect, it } from 'vitest'
import { appearanceVars, TRANSPARENCY_LEVELS } from '../../src/shared/appearance'
import { DEFAULT_SETTINGS, deepMerge } from '../../src/main/db/repos/settings'
import type { Settings } from '../../src/shared/types'
import { harness } from './helpers'

const env = { reduceTransparency: false, vibrancy: true }
const withMode = (mode: Settings['transparency']['mode'], over: Partial<Settings['transparency']> = {}): Settings => deepMerge(DEFAULT_SETTINGS, { transparency: { mode, ...over } })

describe('Transparent Mode', () => {
  it('offers Subtle, Balanced and High; each level is clearer than the one before', () => {
    expect(TRANSPARENCY_LEVELS.map((l) => l.label)).toEqual(['Subtle', 'Balanced', 'High'])
    const bg = (m: Settings['transparency']['mode']) => Number(appearanceVars(withMode(m), env).vars['--bg-alpha'])
    const panel = (m: Settings['transparency']['mode']) => Number(appearanceVars(withMode(m), env).vars['--panel-opacity'])
    expect(bg('standard')).toBe(1)
    expect(bg('standard')).toBeGreaterThan(bg('veil'))
    expect(bg('veil')).toBeGreaterThan(bg('glass'))
    expect(bg('glass')).toBeGreaterThan(bg('crystal'))
    expect(panel('veil')).toBeGreaterThan(panel('glass'))
    expect(panel('glass')).toBeGreaterThan(panel('crystal'))
  })

  it('keeps text readable at every level: surfaces never go below their floor, even with sliders at minimum', () => {
    const minimal = { orb: 0.1, command: 0.1, conversation: 0.1, settings: 0.1, notifications: 0.1, tools: 0.1 }
    expect(Number(appearanceVars(withMode('veil', { opacity: minimal }), env).vars['--alpha-conversation'])).toBeGreaterThanOrEqual(0.55)
    expect(Number(appearanceVars(withMode('glass', { opacity: minimal }), env).vars['--alpha-conversation'])).toBeGreaterThanOrEqual(0.18)
    expect(Number(appearanceVars(withMode('crystal', { opacity: minimal }), env).vars['--alpha-conversation'])).toBeGreaterThanOrEqual(0.08)
    // Clearer surfaces get stronger borders so panels keep their shape.
    const border = (m: Settings['transparency']['mode']) => Number(appearanceVars(withMode(m), env).vars['--border-opacity'])
    expect(border('crystal')).toBeGreaterThan(border('glass'))
    expect(border('glass')).toBeGreaterThan(border('veil'))
  })

  it('exposes the central design tokens', () => {
    const v = appearanceVars(withMode('glass'), env).vars
    for (const t of ['--panel-opacity', '--panel-blur', '--border-opacity', '--glow-intensity', '--background-opacity', '--surface-depth']) expect(v[t], t).toBeDefined()
  })

  it('stays opaque when macOS Reduce transparency is on', () => {
    const r = appearanceVars(withMode('crystal'), { reduceTransparency: true, vibrancy: false })
    expect(r.mode).toBe('standard')
    expect(r.vars['--bg-alpha']).toBe('1')
  })

  it('persists the mode and remembers the chosen level when switched off and on', () => {
    const h = harness()
    expect(h.repos.settings.get().transparency).toMatchObject({ mode: 'standard', level: 'glass' })
    h.repos.settings.update({ transparency: { ...h.repos.settings.get().transparency, mode: 'veil', level: 'veil' } })
    h.repos.settings.update({ transparency: { ...h.repos.settings.get().transparency, mode: 'standard' } })
    const t = h.repos.settings.get().transparency
    expect(t).toMatchObject({ mode: 'standard', level: 'veil' })
    // Older saved settings without a level still load (default merged in).
    expect(deepMerge(DEFAULT_SETTINGS, { transparency: { mode: 'crystal' } }).transparency.level).toBe('glass')
  })
})
