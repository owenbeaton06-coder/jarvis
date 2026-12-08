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
import { AutonomyService } from '../../src/main/autonomy/service'
import { createRepos } from '../../src/main/db'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

describe('AUDIT approvals', () => {
  it.fails('an approval nobody answered is not recorded as “declined by you”', async () => {
    vi.useFakeTimers()
    try {
      const db = createRepos(join(mkdtempSync(join(tmpdir(), 'jarvis-audit-')), 'db.sqlite')).db.$raw
      const broker = new ApprovalBroker(() => undefined)
      const a = new AutonomyService({ db, approvals: broker, emit: () => undefined, log: () => undefined })
      const p = a.perform({ module: 'engineering', action: { kind: 'merge', target: '/repo', external: false }, what: 'Merge jarvis/x into main', why: 'test', rollback: 'git revert' }, async () => ({ value: 1 })).catch((e: Error) => e.message)
      await vi.advanceTimersByTimeAsync(5 * 60_000 + 1000) // the user is away; nobody answers
      const msg = await p
      expect(msg).not.toMatch(/You declined/)
      expect(a.audit()[0].result).not.toBe('declined')
    } finally {
      vi.useRealTimers()
    }
  })
})
