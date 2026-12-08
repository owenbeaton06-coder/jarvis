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
  it.fails('a reminder still fires while long-running jobs occupy every slot (concurrency is shared by all kinds)', async () => {
    let reminded = 0
    const t = engine({ engineering: never, reminder: async () => (reminded++, { result: 'ok' }) })
    t.e.create({ kind: 'engineering', title: 'Develop feature A' })
    t.e.create({ kind: 'engineering', title: 'Develop feature B' })
    await t.settle()
    t.e.create({ kind: 'reminder', title: 'Take medication' })
    await t.settle()
    expect(reminded).toBe(1)
  })

  it.fails('a job whose lease expired while its runner is still executing is not started a second time', async () => {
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
  it.fails('a second message sent immediately supersedes the first: only one reply is produced', async () => {
    const h = harness()
    const p = new SlowProvider()
    const o = new Orchestrator({ repos: h.repos, registry: h.registry, provider: () => p, settings: () => h.repos.settings.get(), emit: h.emit, speech: () => null })
    const first = o.send('first question')
    const second = o.send('actually, second question', { conversationId: first.conversationId })
    await Promise.all([first.done, second.done])
    const replies = h.repos.conversations.messages(first.conversationId).filter((m) => m.role === 'assistant')
    expect(replies.map((r) => r.text)).toHaveLength(1)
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
