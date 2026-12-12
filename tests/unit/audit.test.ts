// JARVIS Engineering Audit — evidence tests.
// Each test states the INTENDED behaviour. Tests marked `it.fails` reproduce a confirmed defect: they
// fail today (which vitest reports as an expected failure) and will start "unexpectedly passing" once
// the defect is fixed — at which point `.fails` should be removed. No production code is changed.
import { describe, expect, it } from 'vitest'
import { JobEngine, type Runner } from '../../src/main/jobs/engine'
import type { AutonomySettings, Job } from '../../src/shared/jobs'
import { Orchestrator } from '../../src/main/llm/orchestrator'
import type { LLMProvider, RunParams, TurnResult } from '../../src/main/llm/provider'
import { harness } from './helpers'

function engine(runners: Partial<Record<Job['kind'], Runner>>, autonomy: Partial<AutonomySettings> = {}) {
  const h = harness()
  let now = new Date(2026, 11, 4, 10, 0)
  const a: AutonomySettings = { level: 3, paused: false, dailyAgentRuns: 20, concurrency: 2, ...autonomy }
  const e = new JobEngine({ repos: h.repos, owner: 'test', runsTargets: ['mac', 'any', 'cloud'], runners, autonomy: () => a, log: () => undefined, changed: () => undefined, now: () => now })
  const settle = async () => {
    for (let i = 0; i < 5; i++) {
      await e.tick()
      await new Promise((r) => setTimeout(r, 5))
    }
  }
  return { h, e, settle, advance: (ms: number) => (now = new Date(now.getTime() + ms)) }
}
const never = () => new Promise<never>(() => undefined)

describe('AUDIT job engine', () => {
  it('after a real restart, an interrupted job is requeued exactly once and runs again', async () => {
    let starts = 0
    const t = engine({ engineering: () => (starts++, never()) })
    t.e.create({ kind: 'engineering', title: 'Long task', maxAttempts: 3 })
    await t.settle()
    expect(starts).toBe(1)
    // "Quit": a new engine (new process) on the same database; the old runner is gone.
    t.e.stop()
    let now = new Date(2026, 11, 4, 10, 10)
    let restarted = 0
    const e2 = new JobEngine({ repos: t.h.repos, owner: 'test', runsTargets: ['mac', 'any', 'cloud'], runners: { engineering: async () => (restarted++, { result: 'done' }) }, autonomy: () => ({ level: 3, paused: false, dailyAgentRuns: 20, concurrency: 2 }), log: () => undefined, changed: () => undefined, now: () => now })
    await e2.tick() // lease (3 min) has expired: recovered and requeued
    await new Promise((r) => setTimeout(r, 10))
    await e2.tick()
    await new Promise((r) => setTimeout(r, 10))
    expect(restarted).toBe(1)
    expect(t.h.repos.jobs.list()[0].status).toBe('completed')
    now = new Date(now.getTime() + 60 * 60_000)
    await e2.tick()
    expect(restarted).toBe(1)
  })

  it('at startup, jobs left running by the previous process are recovered immediately (no lease wait)', async () => {
    const t = engine({ engineering: () => never() })
    const j = t.e.create({ kind: 'engineering', title: 'Long task', maxAttempts: 1 })
    await t.settle()
    t.e.stop()
    const e2 = new JobEngine({ repos: t.h.repos, owner: 'test', runsTargets: ['mac', 'any', 'cloud'], runners: {}, autonomy: () => ({ level: 3, paused: false, dailyAgentRuns: 20, concurrency: 2 }), log: () => undefined, changed: () => undefined, now: () => new Date(2026, 11, 4, 10, 0) })
    e2.start(60_000)
    e2.stop()
    // maxAttempts 1: it is failed (not silently re-run), so an engineering task is never duplicated.
    expect(t.h.repos.jobs.get(j.id)!).toMatchObject({ status: 'failed', lastError: 'Interrupted too many times' })
  })

  it('keeps a live job leased while it runs (heartbeat), so another tick never steals it', async () => {
    let starts = 0
    let release!: () => void
    const t = engine({ engineering: () => (starts++, new Promise((r) => (release = () => r({ result: 'ok' })))) })
    const j = t.e.create({ kind: 'engineering', title: 'Long task' })
    await t.settle()
    for (let i = 0; i < 10; i++) {
      t.advance(2 * 60_000)
      await t.settle()
    }
    expect(starts).toBe(1)
    expect(t.h.repos.jobs.get(j.id)!.status).toBe('running')
    release()
    await t.settle()
    expect(t.h.repos.jobs.get(j.id)!.status).toBe('completed')
  })

  it('a runner that ignores its timeout is failed (not retried) and its slot is freed', async () => {
    const { vi } = await import('vitest')
    vi.useFakeTimers()
    try {
      let starts = 0
      let reminded = 0
      const t = engine({ agent: () => (starts++, never()), reminder: async () => (reminded++, { result: 'ok' }) }, { concurrency: 1 })
      const j = t.e.create({ kind: 'agent', title: 'Stuck agent', maxAttempts: 3 })
      await t.e.tick()
      await vi.advanceTimersByTimeAsync(10)
      expect(starts).toBe(1)
      await vi.advanceTimersByTimeAsync(10 * 60_000 + 61_000) // timeout (10 min) + stop grace
      const failed = t.h.repos.jobs.get(j.id)!
      expect(failed.status).toBe('failed')
      expect(failed.lastError).toMatch(/did not stop/)
      t.e.create({ kind: 'agent', title: 'Next agent job' })
      await t.e.tick()
      await vi.advanceTimersByTimeAsync(10)
      expect(starts).toBe(2) // the slot was freed for new work
      await t.e.tick()
      expect(t.h.repos.jobs.get(j.id)!.status).toBe('failed') // never requeued
    } finally {
      vi.useRealTimers()
    }
  })

  it('a recurring job that overruns keeps its schedule, and never starts again while the overrun is still working', async () => {
    const { vi } = await import('vitest')
    vi.useFakeTimers()
    try {
      let calls = 0
      let releaseFirst!: () => void
      const t = engine({ system: () => (calls++, calls === 1 ? new Promise<{ result: string }>((r) => (releaseFirst = () => r({ result: 'late' }))) : Promise.resolve({ result: 'ok' })) })
      const j = t.e.create({ kind: 'system', title: 'Archive indexing', recur: 'every:1h', payload: { task: 'archive.scan' } })
      await t.e.tick()
      await vi.advanceTimersByTimeAsync(10)
      await vi.advanceTimersByTimeAsync(5 * 60_000 + 61_000) // timeout + stop grace: the runner ignored the stop
      const after = t.h.repos.jobs.get(j.id)!
      expect(after.status).toBe('scheduled') // not failed: the hourly job keeps running
      expect(after.lastError).toMatch(/did not stop/)
      t.advance(2 * 3600_000) // the next occurrence is due…
      await t.e.tick()
      await vi.advanceTimersByTimeAsync(10)
      expect(calls).toBe(1) // …but the overrunning run is still working: no second copy
      releaseFirst()
      await vi.advanceTimersByTimeAsync(10)
      await t.e.tick()
      await vi.advanceTimersByTimeAsync(10)
      expect(calls).toBe(2) // once it stopped, the schedule continues
      expect(t.h.repos.jobs.get(j.id)!.status).toBe('scheduled')
    } finally {
      vi.useRealTimers()
    }
  })

  it('a heavy job cannot starve the briefing either, and the work lane still respects the user limit', async () => {
    let started = 0
    let briefed = 0
    const t = engine({ studio: () => (started++, never()), briefing: async () => (briefed++, { result: 'ok' }) }, { concurrency: 1 })
    t.e.create({ kind: 'studio', title: 'Render 1' })
    t.e.create({ kind: 'studio', title: 'Render 2' })
    await t.settle()
    expect(started).toBe(1) // concurrency 1 for work
    t.e.create({ kind: 'briefing', title: 'Morning briefing' })
    await t.settle()
    expect(briefed).toBe(1)
  })
  it('a reminder still fires while long-running jobs occupy every slot (concurrency is shared by all kinds)', async () => {
    let reminded = 0
    const t = engine({ engineering: never, reminder: async () => (reminded++, { result: 'ok' }) })
    t.e.create({ kind: 'engineering', title: 'Develop feature A' })
    t.e.create({ kind: 'engineering', title: 'Develop feature B' })
    await t.settle()
    t.e.create({ kind: 'reminder', title: 'Take medication' })
    await t.settle()
    expect(reminded).toBe(1)
  })

  it('a job whose lease expired while its runner is still executing is not started a second time', async () => {
    // Realistic trigger: the Mac sleeps during a long job. Wall-clock time passes (the lease expires)
    // but the in-process runner is still awaiting; recover() requeues it and tick() runs it again.
    let starts = 0
    const t = engine({ engineering: () => (starts++, never()) })
    t.e.create({ kind: 'engineering', title: 'Long task', maxAttempts: 3 })
    await t.settle()
    expect(starts).toBe(1)
    t.advance(62 * 60_000) // past TIMEOUT_MS.engineering + 60 s lease margin
    await t.settle()
    expect(starts).toBe(1)
  })
})

/** Provider that answers after a delay and honours abort. */
class SlowProvider implements LLMProvider {
  readonly id = 'slow'
  readonly model = 'slow-1'
  runs = 0
  async run(p: RunParams): Promise<TurnResult> {
    this.runs++
    const n = this.runs
    await new Promise((r) => setTimeout(r, 40))
    const text = `reply ${n}`
    p.onText?.(text)
    return { message: { role: 'assistant', content: [{ type: 'text', text }] }, stopReason: 'end', model: 'x' }
  }
  async complete(): Promise<string> {
    return '[]'
  }
  async ping(): Promise<void> {}
  async listModels(): Promise<string[]> {
    return [this.model]
  }
}

describe('AUDIT chat turn supersession', () => {
  it('a second message sent immediately supersedes the first: only one reply is produced', async () => {
    const h = harness()
    const p = new SlowProvider()
    const o = new Orchestrator({ repos: h.repos, registry: h.registry, provider: () => p, settings: () => h.repos.settings.get(), emit: h.emit, speech: () => null })
    const first = o.send('first question')
    const second = o.send('actually, second question', { conversationId: first.conversationId })
    await Promise.all([first.done, second.done])
    const replies = h.repos.conversations.messages(first.conversationId).filter((m) => m.role === 'assistant')
    expect(replies.map((r) => r.text)).toHaveLength(1)
    // Both things the user said are kept, in order; the reply answers the second.
    const users = h.repos.conversations.messages(first.conversationId).filter((m) => m.role === 'user').map((m) => m.text)
    expect(users).toEqual(['first question', 'actually, second question'])
    expect(p.runs).toBe(1)
    // The next turn's history is valid (alternating roles) and contains both questions.
    const next = new SlowProvider()
    const o2 = new Orchestrator({ repos: h.repos, registry: h.registry, provider: () => next, settings: () => h.repos.settings.get(), emit: h.emit, speech: () => null })
    const captured: string[] = []
    const orig = next.run.bind(next)
    next.run = async (params) => {
      const roles = params.messages.map((m) => m.role)
      for (let i = 1; i < roles.length; i++) expect(roles[i]).not.toBe(roles[i - 1])
      captured.push(JSON.stringify(params.messages))
      return orig(params)
    }
    await o2.send('third', { conversationId: first.conversationId }).done
    expect(captured[0]).toMatch(/first question/)
    expect(captured[0]).toMatch(/second question/)
  })

  it('a voice interruption mid-reply stops the speech of the previous reply and speaks only the new one', async () => {
    const h = harness()
    const spoken: string[] = []
    const cancelled: number[] = []
    let n = 0
    const speech = (voice: boolean) => {
      if (!voice) return null
      const id = ++n
      return { begin: () => undefined, feed: (t: string) => spoken.push(`${id}:${t}`), end: () => undefined, cancel: () => cancelled.push(id) } as never
    }
    const p = new SlowProvider()
    const o = new Orchestrator({ repos: h.repos, registry: h.registry, provider: () => p, settings: () => h.repos.settings.get(), emit: h.emit, speech })
    const first = o.send('tell me a long story', { voice: true })
    await new Promise((r) => setTimeout(r, 15)) // the first reply is now being generated
    const second = o.send('stop, what time is it', { voice: true, conversationId: first.conversationId })
    await Promise.all([first.done, second.done])
    expect(cancelled).toContain(1)
    expect(spoken.every((s) => s.startsWith('2:'))).toBe(true)
    const replies = h.repos.conversations.messages(first.conversationId).filter((m) => m.role === 'assistant')
    expect(replies).toHaveLength(1)
  })
})

import { vi } from 'vitest'
import { ApprovalBroker } from '../../src/main/tools/registry'
import { ActionDeclined, ActionNotApproved, ApprovalPending, AutonomyService } from '../../src/main/autonomy/service'
import { createRepos } from '../../src/main/db'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

describe('AUDIT approvals', () => {
  it('an approval nobody answered is not recorded as “declined by you”', async () => {
    vi.useFakeTimers()
    try {
      const db = createRepos(join(mkdtempSync(join(tmpdir(), 'jarvis-audit-')), 'db.sqlite')).db.$raw
      const broker = new ApprovalBroker(() => undefined)
      const a = new AutonomyService({ db, approvals: broker, emit: () => undefined, log: () => undefined })
      const p = a.perform({ module: 'engineering', action: { kind: 'merge', target: '/repo', external: false }, what: 'Merge jarvis/x into main', why: 'test', rollback: 'git revert' }, async () => ({ value: 1 })).catch((e: Error) => e.message)
      await vi.advanceTimersByTimeAsync(5 * 60_000 + 1000) // the user is away; nobody answers
      const msg = await p
      expect(msg).not.toMatch(/You declined/)
      expect(a.audit()[0].result).toBe('expired')
    } finally {
      vi.useRealTimers()
    }
  })

  const rig = (timeoutMs = 30) => {
    const db = createRepos(join(mkdtempSync(join(tmpdir(), 'jarvis-audit-')), 'db.sqlite')).db.$raw
    const answers: ('yes' | 'no' | 'silent')[] = []
    const asked: string[] = []
    const broker = new ApprovalBroker((e) => {
      if (e.type !== 'approval-request') return
      asked.push(e.request.title)
      const a = answers.shift() ?? 'silent'
      if (a !== 'silent') setTimeout(() => broker.respond(e.request.id, a === 'yes'), 1)
    }, db, timeoutMs)
    const auto = new AutonomyService({ db, approvals: broker, emit: () => undefined, log: () => undefined })
    return { db, broker, auto, answers, asked }
  }
  const merge = { module: 'engineering' as const, action: { kind: 'merge' as const, target: 'jarvis/x', external: false }, what: 'Merge jarvis/x into main', why: 'test', rollback: 'git revert' }

  it('records every request and how it ended, and marks prompts open at a restart as interrupted (never approved)', async () => {
    const t = rig(50)
    t.answers.push('yes', 'no')
    expect(await t.broker.request('shell_run', { title: 'a', detail: 'a' })).toBe(true)
    expect(await t.broker.decide('shell_run', { title: 'b', detail: 'b' })).toBe('declined')
    expect(await t.broker.decide('shell_run', { title: 'c', detail: 'c' })).toBe('expired')
    const ac = new AbortController()
    const p = t.broker.decide('shell_run', { title: 'd', detail: 'd' }, ac.signal)
    ac.abort()
    expect(await p).toBe('cancelled')
    void t.broker.decide('shell_run', { title: 'e', detail: 'e' }) // still open when JARVIS "quits"
    const rows = () => (t.db.prepare('SELECT status FROM approvals ORDER BY created_at, rowid').all() as { status: string }[]).map((r) => r.status)
    expect(rows()).toEqual(['approved', 'declined', 'expired', 'cancelled', 'pending'])
    new ApprovalBroker(() => undefined, t.db) // next start
    expect(rows()).toEqual(['approved', 'declined', 'expired', 'cancelled', 'interrupted'])
  })

  it('parks a background job’s unanswered HIGH-risk action; approving that job runs exactly that action once', async () => {
    const t = rig()
    let runs = 0
    const go = () => t.auto.perform({ ...merge, jobId: 'job-1' }, async () => (runs++, { value: 'merged' }))
    await expect(go()).rejects.toBeInstanceOf(ApprovalPending)
    expect(runs).toBe(0)
    expect(t.auto.audit()[0].result).toBe('awaiting-approval')
    // Another job (or another action) cannot use this job's approval.
    expect(t.auto.grantForJob('job-2')).toBe(0)
    expect(t.auto.grantForJob('job-1')).toBe(1)
    const asked = t.asked.length
    await expect(t.auto.perform({ ...merge, what: 'Merge jarvis/OTHER into main', jobId: 'job-1' }, async () => ({ value: 'x' }))).rejects.toBeInstanceOf(ApprovalPending) // different action: asks (and parks) anew
    expect(t.asked.length).toBe(asked + 1)
    expect(await go()).toBe('merged') // the approved action: runs without asking again
    expect(runs).toBe(1)
    expect(t.asked.length).toBe(asked + 1)
    await expect(go()).rejects.toBeInstanceOf(ApprovalPending) // the grant was used once
    expect(runs).toBe(1)
  })

  it('never parks a CRITICAL action and never parks without a job: unanswered means not done', async () => {
    const t = rig()
    await expect(t.auto.perform({ ...merge, action: { kind: 'destructive-db', target: '/x', external: false }, jobId: 'job-1' }, async () => ({ value: 1 }))).rejects.toBeInstanceOf(ActionNotApproved)
    await expect(t.auto.perform(merge, async () => ({ value: 1 }))).rejects.toBeInstanceOf(ActionNotApproved)
    expect(t.db.prepare("SELECT COUNT(*) AS n FROM approvals WHERE status IN ('awaiting','granted')").get()).toEqual({ n: 0 })
    t.answers.push('no')
    await expect(t.auto.perform({ ...merge, jobId: 'job-9' }, async () => ({ value: 1 }))).rejects.toBeInstanceOf(ActionDeclined)
  })
})

describe('REPAIR agent isolation', () => {
  it('an agent orchestrator with recall:false never puts the user’s memories into its requests', async () => {
    const h = harness()
    h.repos.memories.add('User home address is 12 Secret Lane', { category: 'personal', source: 'user' })
    const seen: string[] = []
    const p = new SlowProvider()
    const orig = p.run.bind(p)
    p.run = async (params) => (seen.push(JSON.stringify(params.messages)), orig(params))
    const agent = new Orchestrator({ repos: h.repos, registry: h.registry, provider: () => p, settings: () => h.repos.settings.get(), emit: h.emit, speech: () => null, recall: false })
    await agent.send('What is the home address on this page? Secret Lane').done
    expect(seen[0]).not.toMatch(/12 Secret Lane/)
    // The user's own chat still recalls it.
    const chat = new Orchestrator({ repos: h.repos, registry: h.registry, provider: () => p, settings: () => h.repos.settings.get(), emit: h.emit, speech: () => null })
    await chat.send('What is my home address? Secret Lane').done
    expect(seen[1]).toMatch(/12 Secret Lane/)
  })
})

describe('REPAIR conversation ownership', () => {
  it('agent conversations never appear in the chat list and never become the current conversation', async () => {
    const h = harness()
    const mine = h.repos.conversations.create('Planning the trip')
    h.repos.conversations.addMessage(mine.id, { role: 'user', text: 'hi', content: [{ type: 'text', text: 'hi' }] })
    await new Promise((r) => setTimeout(r, 5))
    const agent = h.repos.conversations.create('Web: find a USB-C cable', { origin: 'agent' })
    h.repos.conversations.addMessage(agent.id, { role: 'user', text: 'agent prompt', content: [{ type: 'text', text: 'agent prompt' }] })
    h.repos.conversations.create('Background · Morning research')
    expect(h.repos.conversations.list().map((c) => c.title)).toEqual(['Planning the trip'])
    expect(h.repos.conversations.latest()!.id).toBe(mine.id)
    // A message without an explicit conversation (e.g. voice) continues the user's own chat, not the agent's.
    const p = new SlowProvider()
    const o = new Orchestrator({ repos: h.repos, registry: h.registry, provider: () => p, settings: () => h.repos.settings.get(), emit: h.emit, speech: () => null })
    const turn = o.send('and book the hotel too')
    await turn.done
    expect(turn.conversationId).toBe(mine.id)
    expect(h.repos.conversations.messages(agent.id).map((m) => m.text)).toEqual(['agent prompt'])
  })
})

describe('REPAIR memory ranking', () => {
  it('automatic per-message recall does not inflate a memory’s use count; explicit recall does', async () => {
    const h = harness()
    await h.memory.save('User decided to use PostgreSQL for the Atlas project', { source: 'user', category: 'decision' })
    const id = h.repos.memories.retrievable()[0].id
    for (let i = 0; i < 5; i++) expect((await h.memory.contextFor('which database for Atlas?', 999)).join(' ')).toMatch(/PostgreSQL/)
    expect(h.repos.memories.get(id)!.useCount).toBe(0)
    await h.memory.recall('which database for Atlas?')
    expect(h.repos.memories.get(id)!.useCount).toBe(1)
  })
})
