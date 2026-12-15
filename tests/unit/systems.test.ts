// The ten-system architecture: every branch, tool group and view has exactly one home; system state is
// aggregated from real branch states; BRAIN's coordination plan follows the documented examples.
import { describe, expect, it } from 'vitest'
import { BRANCHES, BRANCH_IDS } from '@shared/branches'
import { summarizeSystems, SYSTEMS, SYSTEM_IDS, systemOf, systemState } from '@shared/systems'
import { planRequest, type ToolFact } from '../../src/main/brain/coordinator'
import { routeGroups, TOOL_GROUPS } from '../../src/main/llm/toolRouter'
import { ALL_TOOLS } from '../../src/main/tools'

describe('ten systems', () => {
  it('are exactly ten, keep original identifiers, and every branch belongs to exactly one', () => {
    expect(SYSTEM_IDS).toEqual(['brain', 'memory', 'voice', 'intelligence', 'spatial', 'automation', 'evolution', 'science', 'integrations', 'workforce'])
    expect(SYSTEMS.map((s) => s.name.toUpperCase())).toEqual(['BRAIN', 'MEMORY', 'VOICE', 'INTELLIGENCE', 'SPATIAL', 'AUTOMATION', 'SELF IMPROVEMENT', 'SCIENTIFIC', 'TOOLS', 'AGENT'])
    for (const s of SYSTEMS) expect(s.branches[0]).toBe(s.id) // a system's own branch is its original id
    for (const b of BRANCH_IDS) expect(SYSTEMS.filter((s) => s.branches.includes(b)).length, b).toBe(1)
    expect(systemOf('hockey')).toBe('intelligence')
    expect(systemOf('sonic')).toBe('intelligence')
    expect(systemOf('finance')).toBe('intelligence')
    expect(systemOf('performance')).toBe('evolution')
    expect(systemOf('engineering')).toBe('workforce')
    expect(systemOf('documents')).toBe('memory')
  })
  it('give every tool group a home through its branch, and modules point at real branches', () => {
    const grouped = new Set(BRANCH_IDS.flatMap((b) => BRANCHES[b].groups))
    for (const g of TOOL_GROUPS) expect(grouped.has(g), g).toBe(true)
    for (const t of ALL_TOOLS) expect(grouped.has(t.category ?? 'system'), t.name).toBe(true)
    for (const s of SYSTEMS) for (const m of s.modules) expect(BRANCH_IDS.includes(m.branch), m.id).toBe(true)
    const ids = SYSTEMS.flatMap((s) => s.modules.map((m) => m.id))
    expect(new Set(ids).size).toBe(ids.length)
    // Sonic has its own workspace inside INTELLIGENCE; TickR/paper trading live in Financial Intelligence.
    expect(SYSTEMS.find((s) => s.id === 'intelligence')!.modules.find((m) => m.id === 'intel-sonic')).toMatchObject({ group: 'Creative', open: { kind: 'view', view: 'sonic' } })
    // Features that do not exist are listed with the reason, never as working controls.
    expect(SYSTEMS.find((s) => s.id === 'voice')!.modules.filter((m) => m.unavailable).map((m) => m.id)).toEqual(['voice-imessage', 'voice-calling'])
  })
  it('aggregate state from their branches', () => {
    expect(systemState('online', ['online', 'idle'])).toBe('online')
    expect(systemState('online', ['processing'])).toBe('processing')
    expect(systemState('online', ['offline'])).toBe('degraded')
    expect(systemState('attention', ['online'])).toBe('attention')
    expect(systemState(undefined, [])).toBe('idle')
    const sum = summarizeSystems(BRANCH_IDS.map((id) => ({ id, state: id === 'hockey' ? 'processing' : 'online', activity: id === 'hockey' ? 'Research cycle' : 'ok', lastActivity: id === 'hockey' ? '2026-12-15T00:00:00Z' : null })))
    expect(sum.length).toBe(10)
    const intel = sum.find((s) => s.id === 'intelligence')!
    expect(intel.state).toBe('processing')
    expect(intel.activity).toBe('Research cycle')
    expect(intel.modules.find((m) => m.id === 'intel-hockey')!.state).toBe('processing')
    expect(sum.find((s) => s.id === 'voice')!.modules.find((m) => m.id === 'voice-calling')!.state).toBeNull()
  })
})

describe('BRAIN coordination plan', () => {
  const tools: ToolFact[] = ALL_TOOLS.map((t) => ({ name: t.name, risk: t.risk, mode: t.risk === 'always-confirm' ? 'ask' : 'auto', category: t.category ?? 'system' }))
  const plan = (t: string, mode: 'standby' | 'voice' = 'standby') => planRequest(t, mode, (x, m) => routeGroups(x, m), tools)
  it('a comprehensive hockey prospect report with ongoing monitoring uses the documented systems in order', () => {
    const p = plan('Write a comprehensive hockey prospect report on Gavin McKenna and keep monitoring him every week')
    expect(p.systems.map((s) => s.id)).toEqual(['brain', 'workforce', 'intelligence', 'memory', 'integrations', 'automation', 'evolution'])
    expect(p.agent.recommended).toBe(true)
    expect(p.automation).toMatchObject({ possible: true, recur: 'every week' })
    expect(p.branches).toContain('hockey')
    expect(p.steps[0]).toMatch(/^BRAIN interprets/)
    expect(p.steps.at(-1)).toMatch(/BRAIN synthesises/)
  })
  it('a simple question stays a single turn; voice mode speaks; actions that need approval are named', () => {
    const q = plan('What is the weather tomorrow?')
    expect(q.agent.recommended).toBe(false)
    expect(q.automation.possible).toBe(false)
    expect(q.systems.map((s) => s.id)).toContain('memory')
    expect(plan('What time is it', 'voice').systems.map((s) => s.id)).toContain('voice')
    const mail = plan('Email Sam the draft and delete the old thread')
    expect(mail.approval.required).toBe(true)
    expect(mail.approval.why).toMatch(/ask first/)
    const app = plan('Build me an application that tracks my workouts, then plan and execute the deployment')
    expect(app.agent.recommended).toBe(true)
    expect(app.systems.map((s) => s.id).slice(0, 2)).toEqual(['brain', 'workforce'])
    const sonic = plan('Compose a cinematic piece from my beep')
    expect(sonic.branches).toContain('sonic')
    expect(sonic.systems.map((s) => s.id)).toContain('intelligence')
  })
})
