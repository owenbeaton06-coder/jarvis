// Branches and the Brain: registry mapping, the run record, real health derivation, multi-branch
// turns through the real orchestrator, measured performance. All data is TEST FIXTURE data.
import { describe, expect, it } from 'vitest'
import { BRANCH_IDS, BRANCHES, branchOfTool, branchesForGroups, deriveState } from '../../src/shared/branches'
import { TOOL_GROUPS } from '../../src/main/llm/toolRouter'
import { BrainRuns } from '../../src/main/brain/runs'
import { BranchService, type BranchDeps } from '../../src/main/brain/branches'
import { Orchestrator } from '../../src/main/llm/orchestrator'
import type { LLMProvider, RunParams, TurnResult } from '../../src/main/llm/provider'
import type { ProviderStatus, ServiceStatus } from '../../src/shared/types'
import { harness } from './helpers'

class Scripted implements LLMProvider {
  readonly id = 'scripted'
  readonly model = 'scripted-1'
  calls: RunParams[] = []
  constructor(private steps: ((p: RunParams) => TurnResult | Promise<TurnResult>)[]) {}
  async run(p: RunParams): Promise<TurnResult> {
    this.calls.push({ ...p, messages: structuredClone(p.messages) })
    const s = this.steps.shift()
    if (!s) throw new Error('script exhausted')
    return s(p)
  }
  async complete(): Promise<string> {
    return '[]'
  }
  async ping(): Promise<void> {}
  async listModels(): Promise<string[]> {
    return [this.model]
  }
}
const say = (text: string): TurnResult => ({ message: { role: 'assistant', content: [{ type: 'text', text }] }, stopReason: 'end', model: 'x' })
const calls = (...c: [string, unknown][]): TurnResult => ({ message: { role: 'assistant', content: c.map(([name, input], i) => ({ type: 'tool_use' as const, id: `tu_${i}_${name}`, name, input })) }, stopReason: 'tool_use', model: 'x' })

const svc = (state: ServiceStatus['state'] = 'online'): ServiceStatus => ({ engine: 'x', label: 'X', state, message: null, fallback: null, checkedAt: null, latencyMs: null })
function deps(h: ReturnType<typeof harness>, runs: BrainRuns, over: Partial<BranchDeps> = {}): BranchDeps {
  const provider: ProviderStatus = { provider: 'groq', model: 'm', state: 'online', message: null, fix: null, checkedAt: null, latencyMs: 300 }
  const google = { service: 'gmail' as const, clientConfigured: true, connected: false, email: null, scopes: [], missingScopes: [], state: 'disconnected' as const, message: null } as never
  return {
    runs,
    repos: h.repos,
    registry: h.registry,
    settings: () => h.repos.settings.get(),
    provider: () => provider,
    voice: () => ({ status: { micOn: false, mode: 'off', wakeWord: 'disabled', stt: 'ready', error: null }, services: { tts: svc(), stt: svc() } }),
    secretConfigured: () => false,
    google: () => ({ gmail: google, calendar: google }),
    apple: async () => ({ calendar: 'unavailable', reminders: 'unavailable', calendarCheck: null, wakeWord: 'ready', stt: 'ready' }),
    jobs: () => ({ running: 0, paused: false, agentRunsToday: 0, breakers: [] }),
    finance: h.finance,
    vision: async () => ({ permission: 'unknown', model: null, provider: 'groq', reason: 'no vision model', framesSent: 0, calls: 0, approxTokens: 0 }),
    camera: () => ({ permission: 'unknown', active: false }),
    ...over
  }
}

describe('branch registry', () => {
  it('assigns every registered tool to exactly one branch, and every tool group to a branch', () => {
    const h = harness()
    const seen = new Map<string, string>()
    for (const t of h.registry.info()) {
      const b = branchOfTool(t.name, t.category)
      expect(BRANCH_IDS).toContain(b)
      seen.set(t.name, b)
    }
    expect(seen.get('finance_overview')).toBe('finance')
    expect(seen.get('web_search')).toBe('intelligence')
    expect(seen.get('memory_save')).toBe('memory')
    expect(seen.get('schedule_job')).toBe('automation')
    expect(seen.get('tasks_add')).toBe('automation')
    expect(seen.get('calendar_list')).toBe('integrations')
    expect(seen.get('create_visualization')).toBe('learn')
    expect(seen.get('camera_open') ?? 'spatial').toBe('spatial')
    // Every routing group belongs to some branch (so the Brain's plan never loses a group).
    for (const g of TOOL_GROUPS) expect(branchesForGroups([g]).length, g).toBe(1)
    expect(BRANCH_IDS.every((id) => BRANCHES[id].responsibilities.length && BRANCHES[id].dependencies.length)).toBe(true)
  })

  it('derives state with health before activity: a failing branch is never shown as processing', () => {
    expect(deriveState({ ok: false }, true)).toBe('offline')
    expect(deriveState({ ok: true, attention: true }, true)).toBe('attention')
    expect(deriveState({ ok: true, degraded: true }, false)).toBe('degraded')
    expect(deriveState({ ok: true, verified: true }, true)).toBe('processing')
    expect(deriveState({ ok: true, verified: true }, false)).toBe('online')
    expect(deriveState({ ok: true, verified: false }, false)).toBe('idle') // existing card ≠ online
  })
})

describe('the Brain', () => {
  it('records the plan and the branches a multi-branch turn actually used', async () => {
    const h = harness()
    const runs = new BrainRuns(h.repos.db)
    const seenBusy: string[][] = []
    const p = new Scripted([
      () => {
        seenBusy.push([...runs.busy()])
        return calls(['tasks_add', { title: 'Review budget' }], ['memory_search', { query: 'budget' }], ['web_search', { query: 'TFSA limit 2027' }])
      },
      () => say('Done: task added; web search is not configured.')
    ])
    const o = new Orchestrator({ repos: h.repos, registry: h.registry, provider: () => p, settings: () => h.repos.settings.get(), emit: h.emit, speech: () => null, trace: runs })
    await o.send('Add a task to review my budget and search for the TFSA limit').done
    const [r] = runs.recent(5)
    expect(r.status).toBe('ok')
    expect(r.planned).toEqual(expect.arrayContaining(['brain', 'automation', 'memory', 'intelligence', 'finance']))
    expect(r.used.sort()).toEqual(['automation', 'brain', 'intelligence', 'memory'])
    expect(r.tools).toBe(3)
    expect(r.toolErrors).toBe(1) // web search without a key fails, and is recorded as a failure
    expect(seenBusy[0]).toEqual(expect.arrayContaining(['brain', 'finance']))
    expect(runs.busy().size).toBe(0)
    const perf = runs.performance('2000-01-01')
    expect(perf).toMatchObject({ requests: 1, successRate: 1, errorRate: 0, multiBranch: 1 })
    // The tools' own run time is recorded per call (approval waits excluded).
    const logged = h.repos.activity.forTools(['tasks_add'])
    expect(logged[0].durationMs).not.toBeNull()
  })

  it('tells the model which planned branches cannot work, for this request only', async () => {
    const h = harness()
    const runs = new BrainRuns(h.repos.db)
    const branches = new BranchService(deps(h, runs))
    const p = new Scripted([() => say('Gmail is not connected.')])
    const o = new Orchestrator({ repos: h.repos, registry: h.registry, provider: () => p, settings: () => h.repos.settings.get(), emit: h.emit, speech: () => null, trace: runs, branchNote: (g) => branches.noteFor(g) })
    const { conversationId, done } = o.send('Check my email inbox')
    await done
    const sent = JSON.stringify(p.calls[0].messages.at(-1))
    expect(sent).toMatch(/\[Branch status\] Gmail is not connected/)
    // Not stored in the conversation.
    expect(JSON.stringify(h.repos.conversations.messages(conversationId))).not.toMatch(/Branch status/)
  })

  it('records errors and cancellations honestly, and closes runs left open by a crash', async () => {
    const h = harness()
    const runs = new BrainRuns(h.repos.db)
    const failing = new Scripted([() => Promise.reject(new Error('provider down'))])
    const o = new Orchestrator({ repos: h.repos, registry: h.registry, provider: () => failing, settings: () => h.repos.settings.get(), emit: h.emit, speech: () => null, trace: runs })
    await o.send('hello').done
    expect(runs.recent(1)[0]).toMatchObject({ status: 'error', error: expect.stringMatching(/provider down/) })

    let release!: () => void
    const slow = new Scripted([() => new Promise<TurnResult>((r) => (release = () => r(say('late')))), () => say('second')])
    const o2 = new Orchestrator({ repos: h.repos, registry: h.registry, provider: () => slow, settings: () => h.repos.settings.get(), emit: h.emit, speech: () => null, trace: runs })
    const first = o2.send('first request')
    await new Promise((r) => setTimeout(r, 20))
    o2.cancel()
    release()
    await first.done
    expect(runs.recent(5).find((x) => x.status === 'cancelled')).toBeTruthy()

    const id = runs.start({ conversationId: 1, groups: ['memory'], origin: 'chat' })
    const after = new BrainRuns(h.repos.db) // as if JARVIS restarted mid-turn
    expect(after.recent(10).find((x) => x.id === id)).toMatchObject({ status: 'cancelled', error: expect.stringMatching(/Interrupted/) })
    // Cancelled turns do not count as failures.
    expect(after.performance('2000-01-01').errorRate).toBe(1) // only the provider failure was a finished error
  })
})

describe('branch health', () => {
  it('reflects the real services: no AI key = Brain offline; untested = idle; working = online', async () => {
    const h = harness()
    const runs = new BrainRuns(h.repos.db)
    const base: ProviderStatus = { provider: 'groq', model: 'm', state: 'unconfigured', message: 'No API key', fix: 'settings', checkedAt: null, latencyMs: null }
    expect((await new BranchService(deps(h, runs, { provider: () => base })).summary('brain')).state).toBe('offline')
    expect((await new BranchService(deps(h, runs, { provider: () => ({ ...base, state: 'untested', message: null }) })).summary('brain')).state).toBe('idle')
    expect((await new BranchService(deps(h, runs, { provider: () => ({ ...base, state: 'online', message: null }) })).summary('brain')).state).toBe('online')
    expect((await new BranchService(deps(h, runs, { provider: () => ({ ...base, state: 'error', message: 'rate limited' }) })).summary('brain')).state).toBe('degraded')
  })

  it('finance: idle without data, attention with drafts to confirm, connections never claim a bank link', async () => {
    const h = harness()
    const b = new BranchService(deps(h, new BrainRuns(h.repos.db)))
    expect(await b.summary('finance')).toMatchObject({ state: 'idle', activity: 'No accounts yet' })
    const a = h.finance.ledger.createAccount({ name: 'Fixture Chequing', kind: 'chequing', balance: 100000 })
    h.finance.addTransaction({ accountId: a.id, date: '2026-12-01', amount: -2500, description: 'FIXTURE CAFE', source: 'jarvis' }, 'jarvis')
    const d = await b.detail('finance')
    expect(d.state).toBe('attention')
    expect(d.activity).toMatch(/1 draft transaction/)
    expect(d.connectionList.find((c) => /Bank connection/.test(c.name))?.state).toBe('not-configured')
    expect(d.capabilities.map((c) => c.name)).toContain('finance_overview')
  })

  it('automation waits on approvals; voice and spatial show real device state; integrations are not faked', async () => {
    const h = harness()
    const runs = new BrainRuns(h.repos.db)
    const at = new Date().toISOString()
    h.repos.jobs.insert({ id: 'job-fixture', kind: 'agent', title: 'Fixture research', objective: 'x', status: 'awaiting_approval', priority: 3, target: 'any', runAt: null, deadline: null, recur: null, payload: {}, requiresApproval: true, idempotencyKey: null, attempts: 0, maxAttempts: 3, leaseOwner: null, leaseUntil: null, lastError: null, result: null, verified: false, parentId: null, projectId: null, origin: 'user', createdAt: at, updatedAt: at, completedAt: null } as never)
    const b = new BranchService(
      deps(h, runs, {
        voice: () => ({ status: { micOn: true, mode: 'capturing', wakeWord: 'ready', stt: 'ready', error: null }, services: { tts: svc(), stt: svc() } }),
        camera: () => ({ permission: 'denied', active: false })
      })
    )
    expect((await b.summary('automation')).state).toBe('attention')
    expect(await b.summary('voice')).toMatchObject({ state: 'processing', activity: 'Listening' })
    expect((await b.summary('spatial')).state).toBe('degraded')
    const integ = await b.detail('integrations')
    expect(integ.connectionList.find((c) => c.name === 'Notion')?.state).toBe('not-configured')
    expect(integ.connectionList.find((c) => c.name === 'Gmail')?.state).toBe('available')
    expect(integ.state).toBe('idle') // nothing connected: not "online"
    // No measured data yet: performance says zero rather than inventing figures.
    expect((await b.detail('intelligence')).performance).toMatchObject({ requests: 0, avgMs: null, successRate: null })
  })
})

describe('Learn Mode branch', () => {
  it('is processing while a lesson is open and reports the saved-lesson count otherwise', async () => {
    const h = harness()
    let session: string | null = null
    const b = new BranchService(deps(h, new BrainRuns(h.repos.db), { visual: () => ({ session, lessons: 3 }) }))
    expect(await b.summary('learn')).toMatchObject({ state: 'online', activity: '3 saved lesson(s)' })
    session = 'Black Hole Overview'
    expect(await b.summary('learn')).toMatchObject({ state: 'processing', activity: 'Lesson open: Black Hole Overview' })
    const d = await b.detail('learn')
    expect(d.capabilities.map((c) => c.name)).toContain('create_visualization')
    expect(d.connectionList.find((c) => c.name === 'Lesson library')?.detail).toMatch(/3 saved/)
  })
})
