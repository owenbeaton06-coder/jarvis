// The durable job engine and background-work boundaries.
import { describe, expect, it } from 'vitest'
import { describeRule, nextRun, type AutonomySettings, type Job } from '../../src/shared/jobs'
import { JobEngine, type Runner } from '../../src/main/jobs/engine'
import { backgroundToolFilter } from '../../src/main/jobs/background'
import { ALL_TOOLS } from '../../src/main/tools'
import { DEFAULT_SETTINGS } from '../../src/main/db/repos/settings'
import { routeGroups } from '../../src/main/llm/toolRouter'
import { harness } from './helpers'

describe('recurrence rules', () => {
  const at = new Date(2026, 11, 4, 10, 0) // Fri 4 Dec 2026, 10:00 local
  it('computes the next occurrence', () => {
    expect(nextRun('daily@07:30', at)).toEqual(new Date(2026, 11, 5, 7, 30))
    expect(nextRun('daily@11:00', at)).toEqual(new Date(2026, 11, 4, 11, 0))
    expect(nextRun('weekdays@09:00', at)).toEqual(new Date(2026, 11, 7, 9, 0)) // Fri → Mon
    expect(nextRun('weekly:sun,wed@20:00', at)).toEqual(new Date(2026, 11, 6, 20, 0))
    expect(nextRun('monthly:1@08:00', at)).toEqual(new Date(2027, 0, 1, 8, 0))
    expect(nextRun('every:6h', at)).toEqual(new Date(2026, 11, 4, 16, 0))
  })
  it('rejects nonsense and anything more often than every 5 minutes', () => {
    for (const bad of ['hourly', 'daily@25:00', 'weekly:funday@10:00', 'every:1m', 'every:0h', 'monthly:40@10:00']) expect(nextRun(bad, at), bad).toBeNull()
    expect(describeRule('weekly:mon,fri@09:00')).toBe('every mon, fri at 09:00')
  })
})

function setup(opts: { runners?: Partial<Record<Job['kind'], Runner>>; autonomy?: Partial<AutonomySettings>; targets?: Job['target'][] } = {}) {
  const h = harness()
  let now = new Date(2026, 11, 4, 10, 0)
  const outcomes: string[] = []
  const autonomy: AutonomySettings = { level: 3, paused: false, dailyAgentRuns: 20, concurrency: 2, ...opts.autonomy }
  const engine = new JobEngine({
    repos: h.repos,
    owner: 'test',
    runsTargets: opts.targets ?? ['mac', 'any', 'cloud'],
    runners: opts.runners ?? { reminder: async () => ({ result: 'ok', verified: true }) },
    autonomy: () => autonomy,
    log: () => undefined,
    changed: () => undefined,
    outcome: (j, w) => outcomes.push(`${j.title}:${w}`),
    now: () => now
  })
  const advance = (ms: number) => (now = new Date(now.getTime() + ms))
  const settle = async () => {
    for (let i = 0; i < 5; i++) {
      await engine.tick()
      await new Promise((r) => setTimeout(r, 5))
    }
  }
  return { h, engine, advance, settle, outcomes, autonomy, get now() { return now } }
}

describe('job engine', () => {
  it('runs a due job once, records its history and outcome', async () => {
    const t = setup()
    const j = t.engine.create({ kind: 'reminder', title: 'Stretch', objective: 'Stand up' })
    await t.settle()
    const done = t.h.repos.jobs.get(j.id)!
    expect(done.status).toBe('completed')
    expect(done.verified).toBe(true)
    expect(t.h.repos.jobs.events(j.id).map((e) => e.status)).toEqual(['created', 'scheduled', 'running', 'completed'])
    expect(t.outcomes).toEqual(['Stretch:completed'])
  })

  it('waits for its time, then runs', async () => {
    const t = setup()
    const j = t.engine.create({ kind: 'reminder', title: 'Later', runAt: new Date(t.now.getTime() + 3600e3) })
    await t.settle()
    expect(t.h.repos.jobs.get(j.id)!.status).toBe('scheduled')
    t.advance(3600e3 + 1000)
    await t.settle()
    expect(t.h.repos.jobs.get(j.id)!.status).toBe('completed')
  })

  it('idempotency keys prevent duplicate jobs', () => {
    const t = setup()
    const a = t.engine.create({ kind: 'reminder', title: 'A', idempotencyKey: 'k1', runAt: new Date(t.now.getTime() + 1e6) })
    const b = t.engine.create({ kind: 'reminder', title: 'A again', idempotencyKey: 'k1', runAt: new Date(t.now.getTime() + 1e6) })
    expect(b.id).toBe(a.id)
    expect(t.h.repos.jobs.list()).toHaveLength(1)
  })

  it('only one runner can claim a job', () => {
    const t = setup()
    const j = t.engine.create({ kind: 'reminder', title: 'X', runAt: new Date(t.now.getTime() + 1e6) })
    t.h.repos.jobs.update(j.id, { runAt: t.now.toISOString() }, t.now.toISOString())
    const iso = t.now.toISOString()
    expect(t.h.repos.jobs.claim(j.id, 'a', new Date(t.now.getTime() + 60e3).toISOString(), iso)).toBe(true)
    expect(t.h.repos.jobs.claim(j.id, 'b', new Date(t.now.getTime() + 60e3).toISOString(), iso)).toBe(false)
  })

  it('retries with backoff, then fails honestly and reports it', async () => {
    let calls = 0
    const t = setup({ runners: { agent: async () => ((calls += 1), Promise.reject(new Error('provider down'))) } })
    const j = t.engine.create({ kind: 'agent', title: 'Research', objective: 'x' })
    await t.settle()
    let cur = t.h.repos.jobs.get(j.id)!
    expect(cur.status).toBe('queued')
    expect(cur.lastError).toBe('provider down')
    t.advance(61e3)
    await t.settle()
    t.advance(121e3)
    await t.settle()
    cur = t.h.repos.jobs.get(j.id)!
    expect(calls).toBe(3)
    expect(cur.status).toBe('failed')
    expect(t.outcomes).toContain('Research:failed')
    expect(t.h.repos.jobs.events(j.id).some((e) => /retrying in 1 min/.test(e.message))).toBe(true)
  })

  it('the circuit breaker stops a kind after repeated failures', async () => {
    let calls = 0
    const t = setup({ runners: { agent: async () => ((calls += 1), Promise.reject(new Error('boom'))) }, autonomy: { concurrency: 1 } })
    for (let i = 0; i < 4; i++) t.engine.create({ kind: 'agent', title: `J${i}`, objective: 'x', maxAttempts: 1 })
    await t.settle()
    expect(calls).toBe(3)
    expect(t.engine.status().breakers.map((b) => b.kind)).toEqual(['agent'])
    t.advance(31 * 60e3)
    await t.settle()
    expect(calls).toBe(4)
  })

  it('respects the daily AI budget, pause and concurrency', async () => {
    let calls = 0
    const t = setup({ runners: { agent: async () => ((calls += 1), { result: 'done' }) }, autonomy: { dailyAgentRuns: 2 } })
    for (let i = 0; i < 3; i++) t.engine.create({ kind: 'agent', title: `J${i}`, objective: 'x' })
    await t.settle()
    expect(calls).toBe(2)
    t.autonomy.paused = true
    t.advance(86400e3)
    await t.settle()
    expect(calls).toBe(2)
    t.autonomy.paused = false
    await t.settle()
    expect(calls).toBe(3)
  })

  it('cancelling stops a running job and it never restarts', async () => {
    let started = 0
    const t = setup({ runners: { agent: (_j, ctx) => ((started += 1), new Promise((_res, rej) => ctx.signal.addEventListener('abort', () => rej(new Error('aborted'))))) } })
    const j = t.engine.create({ kind: 'agent', title: 'Long', objective: 'x', recur: 'every:6h' })
    await t.settle()
    expect(t.engine.isRunning(j.id)).toBe(true)
    t.engine.cancel(j.id)
    await t.settle()
    t.advance(7 * 3600e3)
    await t.settle()
    expect(t.h.repos.jobs.get(j.id)!.status).toBe('cancelled')
    expect(started).toBe(1)
  })

  it('a job interrupted by a crash is recovered from its expired lease', async () => {
    const t = setup()
    const j = t.engine.create({ kind: 'reminder', title: 'Crash', runAt: new Date(t.now.getTime() + 1e6) })
    // Simulate a runner that took the job and died.
    t.h.repos.jobs.update(j.id, { status: 'running', leaseOwner: 'dead', leaseUntil: new Date(t.now.getTime() - 1000).toISOString(), attempts: 1, runAt: t.now.toISOString() }, t.now.toISOString())
    await t.settle()
    expect(t.h.repos.jobs.get(j.id)!.status).toBe('completed')
    expect(t.h.repos.jobs.events(j.id).some((e) => /Interrupted/.test(e.message))).toBe(true)
  })

  it('recurring jobs reschedule themselves; stale occurrences are skipped, not run at a silly time', async () => {
    let runs = 0
    const t = setup({ runners: { briefing: async () => ((runs += 1), { result: 'delivered', verified: true }) } })
    const j = t.engine.create({ kind: 'briefing', title: 'Morning briefing', recur: 'daily@07:30' })
    expect(new Date(j.runAt!)).toEqual(new Date(2026, 11, 5, 7, 30))
    t.advance(21.5 * 3600e3 + 60e3) // 07:31 next day
    await t.settle()
    let cur = t.h.repos.jobs.get(j.id)!
    expect(runs).toBe(1)
    expect(cur.status).toBe('scheduled')
    expect(new Date(cur.runAt!)).toEqual(new Date(2026, 11, 6, 7, 30))
    t.advance(24 * 3600e3 + 8 * 3600e3) // the Mac slept through it: 15:31 on the 6th
    await t.settle()
    cur = t.h.repos.jobs.get(j.id)!
    expect(runs).toBe(1)
    expect(cur.result).toMatch(/Skipped/)
    expect(new Date(cur.runAt!)).toEqual(new Date(2026, 11, 7, 7, 30))
  })

  it('jobs needing approval wait, then run once approved; a runner can park a job for approval', async () => {
    const t = setup({ runners: { agent: async () => ({ result: 'NEEDS APPROVAL: send the email', status: 'awaiting_approval' }) } })
    const j = t.engine.create({ kind: 'agent', title: 'Follow up', objective: 'x', requiresApproval: true })
    await t.settle()
    expect(t.h.repos.jobs.get(j.id)!.status).toBe('awaiting_approval')
    t.engine.approve(j.id)
    await t.settle()
    expect(t.h.repos.jobs.get(j.id)!.status).toBe('awaiting_approval')
    expect(t.outcomes).toContain('Follow up:awaiting_approval')
  })

  it('a runner without the Mac leaves Mac-only jobs waiting for the Mac', async () => {
    const t = setup({ targets: ['any', 'cloud'] })
    const j = t.engine.create({ kind: 'reminder', title: 'Change volume', target: 'mac' })
    await t.settle()
    expect(t.h.repos.jobs.get(j.id)!.status).toBe('waiting_mac')
  })

  it('deadlines are honoured', async () => {
    const t = setup()
    const j = t.engine.create({ kind: 'reminder', title: 'Too late', runAt: new Date(t.now.getTime() + 3600e3), deadline: new Date(t.now.getTime() + 3700e3) })
    t.advance(2 * 3600e3)
    await t.settle()
    expect(t.h.repos.jobs.get(j.id)!).toMatchObject({ status: 'failed', lastError: 'Deadline passed before it could run' })
  })

  it('ensure() keeps a system job in step with its settings', () => {
    const t = setup({ runners: {} })
    t.engine.ensure('system:briefing', { kind: 'briefing', title: 'Morning briefing', recur: 'daily@07:30' }, true)
    t.engine.ensure('system:briefing', { kind: 'briefing', title: 'Morning briefing', recur: 'daily@08:15' }, true)
    const j = t.h.repos.jobs.byKey('system:briefing')!
    expect(t.h.repos.jobs.list()).toHaveLength(1)
    expect(j.recur).toBe('daily@08:15')
    t.engine.ensure('system:briefing', { kind: 'briefing', title: 'Morning briefing', recur: 'daily@08:15' }, false)
    expect(t.h.repos.jobs.byKey('system:briefing')!.status).toBe('cancelled')
    t.engine.ensure('system:briefing', { kind: 'briefing', title: 'Morning briefing', recur: 'daily@08:15' }, true)
    expect(t.h.repos.jobs.byKey('system:briefing')!.status).toBe('scheduled')
  })
})

describe('background boundaries', () => {
  const tool = (n: string) => ALL_TOOLS.find((t) => t.name === n)!
  const S = DEFAULT_SETTINGS
  const at = (level: 1 | 2 | 3 | 4) => ({ level, paused: false, dailyAgentRuns: 20, concurrency: 2 })
  it('never runs tools that need confirmation or act on the computer', () => {
    for (const n of ['gmail_send', 'shell_run', 'file_trash', 'delete_calendar_event', 'quit_application', 'set_wifi_power', 'execute_accessibility_action', 'browser_act', 'camera_open', 'open_app']) {
      const t = ALL_TOOLS.find((x) => x.name === n)
      if (t) expect(backgroundToolFilter(t, S, at(4)), n).not.toBeNull()
    }
  })
  it('level 1 reads, level 2 also drafts, level 3 acts on JARVIS’s own data, level 4 can schedule follow-ups', () => {
    expect(backgroundToolFilter(tool('web_search'), S, at(1))).toBeNull()
    expect(backgroundToolFilter(tool('notes_create'), S, at(1))).toMatch(/reading only/)
    expect(backgroundToolFilter(tool('notes_create'), S, at(2))).toBeNull()
    expect(backgroundToolFilter(tool('tasks_update'), S, at(2))).toMatch(/reading and drafting/)
    expect(backgroundToolFilter(tool('tasks_update'), S, at(3))).toBeNull()
    expect(backgroundToolFilter(tool('schedule_job'), S, at(3))).toMatch(/level 4/)
    expect(backgroundToolFilter(tool('schedule_job'), S, at(4))).toBeNull()
  })
  it('a tool the user set to “ask” is not available unattended', () => {
    expect(backgroundToolFilter(tool('notes_create'), { ...S, permissions: { notes_create: 'ask' } }, at(4))).toMatch(/require approval/)
  })
})

describe('job tools', () => {
  it('schedule, list and cancel through the AI tools', async () => {
    const t = setup({ runners: {} })
    ;(t.h.registry as unknown as { services: Record<string, unknown> }).services.jobs = t.engine
    const r = await t.h.registry.execute('schedule_job', { kind: 'agent', title: 'Competitor research', objective: 'Find competitors for my app and summarise them.', recur: 'weekly:mon@08:00' }, { conversationId: 1 })
    expect(r.content).toMatch(/Scheduled “Competitor research” \(agent, every mon at 08:00\)/)
    const list = await t.h.registry.execute('list_jobs', {}, { conversationId: 1 })
    expect(list.content).toMatch(/\[scheduled\] Competitor research/)
    const id = /id=([0-9a-f]{8})/.exec(r.content)![1]
    expect((await t.h.registry.execute('cancel_job', { id }, { conversationId: 1 })).content).toMatch(/Cancelled/)
    expect((await t.h.registry.execute('schedule_job', { kind: 'reminder', title: 'x', objective: 'y', recur: 'every:1m' }, { conversationId: 1 })).isError).toBe(true)
  })
  it('routes background requests to the job tools', () => {
    expect(routeGroups('research my competitors overnight and have a report ready', 'standby').has('productivity')).toBe(true)
    expect(routeGroups('every morning check the news for AI regulation', 'standby').has('productivity')).toBe(true)
  })
})

describe('sharing the AI provider', () => {
  it('AI jobs wait while the user is in a conversation', async () => {
    const h = harness()
    let busy = true
    let calls = 0
    const engine = new JobEngine({ repos: h.repos, owner: 't', runsTargets: ['any'], runners: { agent: async () => ((calls += 1), { result: 'ok' }) }, autonomy: () => ({ level: 3, paused: false, dailyAgentRuns: 9, concurrency: 1 }), log: () => undefined, changed: () => undefined, foregroundBusy: () => busy })
    engine.create({ kind: 'agent', title: 'J', objective: 'x' })
    await engine.tick()
    expect(calls).toBe(0)
    busy = false
    await engine.tick()
    await new Promise((r) => setTimeout(r, 5))
    expect(calls).toBe(1)
  })
  it('a rate limit parks the job without using up its attempts, and it runs again later', async () => {
    const h = harness()
    let now = new Date(2026, 11, 4, 10, 0)
    let calls = 0
    const engine = new JobEngine({
      repos: h.repos,
      owner: 't',
      runsTargets: ['any'],
      runners: { agent: async () => ((calls += 1), calls < 3 ? { status: 'waiting_external', result: 'Rate limited.', retryAt: new Date(now.getTime() + 300e3) } : { result: 'report' }) },
      autonomy: () => ({ level: 3, paused: false, dailyAgentRuns: 9, concurrency: 1 }),
      log: () => undefined,
      changed: () => undefined,
      now: () => now
    })
    const j = engine.create({ kind: 'agent', title: 'J', objective: 'x', maxAttempts: 1 })
    for (let i = 0; i < 3; i++) {
      await engine.tick()
      await new Promise((r) => setTimeout(r, 5))
      now = new Date(now.getTime() + 301e3)
    }
    expect(h.repos.jobs.get(j.id)).toMatchObject({ status: 'completed', result: 'report' })
    expect(calls).toBe(3)
  })
})

describe('background conversations stay separate', () => {
  it('voice and new messages never continue a background job’s conversation', () => {
    const h = harness()
    const mine = h.repos.conversations.create('My chat').id
    h.repos.conversations.addMessage(mine, { role: 'user', text: 'hi', content: [{ type: 'text', text: 'hi' }] })
    const bg = h.repos.conversations.create('Background · Research').id
    h.repos.conversations.addMessage(bg, { role: 'user', text: 'research', content: [{ type: 'text', text: 'research' }] })
    h.repos.conversations.create('Diagnostics: ask')
    expect(h.repos.conversations.latest()!.id).toBe(mine)
  })
})
