import { describe, expect, it } from 'vitest'
import { FEATURE_CATEGORIES, MODULE_PLACEMENT, allFeatures, searchFeatures } from '../../src/shared/features'
import { SYSTEMS } from '../../src/shared/systems'

const VIEWS = ['research', 'centre', 'world', 'anomaly', 'files', 'notion', 'security', 'system', 'finance', 'learn', 'archive', 'studio', 'documents', 'performance', 'science', 'engineering', 'strategy', 'tools', 'web', 'looks', 'evolution', 'videos', 'knowledge', 'workforce', 'hockey', 'sonic', 'hub', 'comms', 'cosmos', 'command', 'contacts', 'dev']
const WORKSPACES = ['timeline', 'projects', 'profile', 'graph', 'library', 'browser', 'system', 'visual', 'intelligence', 'finance', 'branches', 'archive', 'studio', 'documents', 'performance']
const DECK = ['performance', 'financial', 'automations', 'tasks', 'notes', 'projects', 'memory', 'intel', 'alerts', 'activity']
const SETTINGS = ['account', 'providers', 'voice', 'personality', 'plugins', 'archive', 'system', 'memory', 'appearance', 'companion', 'diagnostics', 'about']

describe('Feature Hub registry', () => {
  const all = allFeatures()

  it('places every systems module (a new module fails here until it has a category)', () => {
    for (const s of SYSTEMS) for (const m of s.modules) expect(MODULE_PLACEMENT, m.id).toHaveProperty([m.id])
    for (const id of Object.keys(MODULE_PLACEMENT)) expect(SYSTEMS.some((s) => s.modules.some((m) => m.id === id)), id).toBe(true)
  })

  it('lists each feature once, every category has features, and the named centres are all there', () => {
    expect(new Set(all.map((f) => f.id)).size).toBe(all.length)
    expect(new Set(all.map((f) => f.name.toLowerCase())).size).toBe(all.length)
    for (const c of FEATURE_CATEGORIES) expect(all.some((f) => f.category === c.id), c.name).toBe(true)
    for (const n of ['Archive Centre', 'Nexus', 'TickR', 'Scientific Intelligence', 'Chess Academy', 'COSMOS', 'Video Creation Centre', 'Performance Intelligence', 'Agent Workforce', 'Software Engineering Intelligence', 'Voice Engine'])
      expect(all.map((f) => f.name), n).toContain(n)
  })

  it('every live feature opens a real place in the app', () => {
    for (const f of all.filter((x) => x.status === 'live')) {
      const t = f.open
      if (t.kind === 'view') expect(VIEWS, f.id).toContain(t.view)
      if (t.kind === 'workspace') expect(WORKSPACES, f.id).toContain(t.workspace)
      if (t.kind === 'deck') expect(DECK, f.id).toContain(t.tab)
      if (t.kind === 'settings') expect(SETTINGS, f.id).toContain(t.section)
      if (t.kind === 'hub') expect(f.system, f.id).toBeTruthy()
      expect(f.description.length, f.id).toBeGreaterThan(10)
    }
  })

  it('search finds by name first, then by description and keywords', () => {
    expect(searchFeatures(all, 'archive')[0].name).toBe('Archive Centre')
    expect(searchFeatures(all, 'stocks').map((f) => f.id)).toContain('tickr')
    expect(searchFeatures(all, 'zzqx')).toEqual([])
    expect(searchFeatures(all, '  ')).toHaveLength(all.length)
  })
})
