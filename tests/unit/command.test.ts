import { describe, expect, it } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { changesSince, clashes, prioritise, recommend, snapshotOf, type ProjectSignal } from '../../src/shared/command'
import type { CalendarEvent, PriorityMail, Task } from '../../src/shared/types'
import { createRepos } from '../../src/main/db'
import { CommandCentre } from '../../src/main/core/command'

const NOW = new Date('2026-12-21T10:00:00')
const at = (days: number, h = 17) => new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() + days, h).toISOString()
let n = 0
const task = (o: Partial<Task>): Task => ({ id: ++n, title: `t${n}`, notes: null, priority: 'medium', dueAt: null, list: 'inbox', completedAt: null, createdAt: at(-5), projectId: null, ...o })
const proj = (o: Partial<ProjectSignal>): ProjectSignal => ({ id: 1, name: 'Habitat', status: 'active', dueAt: null, overdueTasks: 0, openTasks: 3, blockers: [], ...o })
const ev = (id: string, s: string, e: string, title = id): CalendarEvent => ({ id, title, start: s, end: e, allDay: false, location: null, calendar: 'Home', notes: null })
const mail = (o: Partial<PriorityMail>): PriorityMail => ({ id: 'm1', threadId: 't', from: 'Ada <ada@x.io>', fromEmail: 'ada@x.io', to: 'me', subject: 'Contract', date: at(0, 9), snippet: '', unread: true, important: true, score: 80, level: 'high', reasons: ['From someone you know'], ...o } as PriorityMail)

describe('priority engine', () => {
  it('ranks by deadline, importance, project and blockers — and always says why', () => {
    const overdue = task({ title: 'File taxes', dueAt: at(-2), priority: 'high' })
    const blocker = task({ title: 'Order sensors', projectId: 1, dueAt: at(5) })
    const today = task({ title: 'Call plumber', dueAt: at(0, 18) })
    const someday = task({ title: 'Read book', priority: 'low' })
    const r = prioritise([someday, today, blocker, overdue], [proj({ blockers: ['Order sensors'], dueAt: at(4) })], NOW)
    expect(r.map((x) => x.task.title)).toEqual(['File taxes', 'Order sensors', 'Call plumber', 'Read book'])
    expect(r[0].level).toBe('critical')
    expect(r[0].reasons.join(' ')).toMatch(/Overdue by 2 days/)
    expect(r[1].reasons.join(' ')).toMatch(/Blocks progress on “Habitat”/)
    expect(r[3].level).toBe('normal')
    expect(r.every((x) => x.reasons.length > 0)).toBe(true)
  })
  it('never ranks a task the user marked critical below HIGH, and never changes anything', () => {
    const t = task({ title: 'Someday but critical', priority: 'critical' })
    const before = JSON.stringify(t)
    const [r] = prioritise([t], [], NOW)
    expect(['critical', 'high']).toContain(r.level)
    expect(JSON.stringify(t)).toBe(before)
  })
  it('ignores completed tasks', () => {
    expect(prioritise([task({ completedAt: at(-1) })], [], NOW)).toEqual([])
  })
})

describe('what changed', () => {
  it('reports significant differences with what, when, why and an action — and skips noise', () => {
    const a = task({ title: 'Draft report', dueAt: at(3) })
    const b = task({ title: 'Minor tidy', priority: 'low' })
    const prev = snapshotOf([a, b], [proj({})], [], [ev('e1', at(1, 9), at(1, 10))], new Date(NOW.getTime() - 3_600_000))
    const moved = { ...a, dueAt: at(1) }
    const recent = new Date(NOW.getTime() - 1_800_000).toISOString()
    const done = { ...b, completedAt: recent }
    const fresh = task({ title: 'Urgent fix', priority: 'high', createdAt: recent })
    const quiet = task({ title: 'Low thing', priority: 'low', createdAt: recent })
    const ch = changesSince(prev, { tasks: [moved, done, fresh, quiet], projects: [proj({ blockers: ['Waiting on supplier'] })], mail: [mail({ date: recent })], events: [ev('e1', at(1, 9), at(1, 10)), ev('e2', at(1, 14), at(1, 15), 'Dentist')], notices: [] }, NOW)
    const kinds = ch.map((c) => c.kind)
    expect(kinds).toEqual(expect.arrayContaining(['deadline', 'task-done', 'task-new', 'project-blocked', 'mail', 'event-new']))
    expect(ch.find((c) => c.what.includes('Low thing'))).toBeUndefined()
    for (const c of ch) (expect(c.what).toBeTruthy(), expect(c.why).toBeTruthy(), expect(Date.parse(c.when)).not.toBeNaN())
  })
})

describe('recommendations', () => {
  it('recommends overdue work first, meeting prep, replies, clashes and unblocking — each with a reason', () => {
    const ranked = prioritise([task({ title: 'Overdue thing', dueAt: at(-1) })], [], NOW)
    const recs = recommend({ ranked, projects: [proj({ blockers: ['Supplier'] })], mail: [mail({})], events: [ev('a', at(0, 11), at(0, 12), 'Standup'), ev('b', new Date(NOW.getTime() + 3_600_000 + 1800_000).toISOString(), at(0, 13), 'Review')], now: NOW })
    expect(recs[0].title).toMatch(/Overdue thing/)
    expect(recs.map((r) => r.id.split(':')[0])).toEqual(expect.arrayContaining(['overdue', 'prep', 'clash', 'reply', 'blocked']))
    expect(recs.every((r) => r.why.length > 10)).toBe(true)
    // Drafting a reply never sends: the action is a draft.
    expect(recs.find((r) => r.id.startsWith('reply'))!.execute.action.kind).toBe('draft-reply')
  })
  it('suggests moving the least urgent task off an overloaded day — and marks it as asking first', () => {
    const ts = [1, 2, 3, 4].map((i) => task({ title: `today ${i}`, dueAt: at(0, 18), priority: i === 4 ? 'low' : 'high' }))
    const rec = recommend({ ranked: prioritise(ts, [], NOW), projects: [], mail: [], events: [], now: NOW }).find((r) => r.id.startsWith('move'))
    expect(rec?.execute).toMatchObject({ asks: true, action: { kind: 'postpone', days: 1 } })
  })
  it('finds calendar clashes but not back-to-back or all-day events', () => {
    expect(clashes([ev('a', at(0, 9), at(0, 10)), ev('b', at(0, 10), at(0, 11))])).toHaveLength(0)
    expect(clashes([ev('a', at(0, 9), at(0, 11)), ev('b', at(0, 10), at(0, 12))])).toHaveLength(1)
  })
})

describe('Command Centre service (real database)', () => {
  const repos = createRepos(join(mkdtempSync(join(tmpdir(), 'cc-')), 'j.db'))
  const changed: string[] = []
  const cc = new CommandCentre(repos, {}, (e) => changed.push(e))
  it('builds the overview from real data and says which sources this device cannot reach', async () => {
    const p = repos.projects.add({ name: 'Mars habitat', status: 'active' })
    cc.addTask({ title: 'Order sensors', level: 'high', dueAt: new Date(Date.now() - 86_400_000).toISOString(), projectId: p.id })
    cc.addTask({ title: 'Read paper' })
    const o = await cc.overview()
    expect(o.counts.open).toBe(2)
    expect(o.counts.overdue).toBe(1)
    expect(o.priorities[0].task.title).toBe('Order sensors')
    expect(o.projects[0]).toMatchObject({ name: 'Mars habitat', openTasks: 1 })
    expect(o.sources.mail).toEqual({ ok: false, reason: expect.stringMatching(/Mac app/) })
    expect(o.recommendations[0].title).toMatch(/Order sensors/)
    expect(o.activity.filter((a) => a.by === 'you').map((a) => a.what)).toEqual(expect.arrayContaining(['Added “Order sensors”']))
  })
  it('acts only through the existing repositories, logs each action, and remembers dismissals', async () => {
    const t = (await cc.overview()).priorities.find((p) => p.task.title === 'Read paper')!.task
    const moved = cc.postpone(t.id, 1)!
    expect(new Date(moved.dueAt!).getTime()).toBeGreaterThan(Date.now())
    cc.setLevel(t.id, 'critical')
    expect(repos.tasks.get(t.id)!.priority).toBe('critical')
    cc.complete(t.id)
    expect(repos.tasks.get(t.id)!.completedAt).toBeTruthy()
    const rec = (await cc.overview()).recommendations[0]
    cc.recommendation(rec.id, 'dismiss')
    expect((await cc.overview()).recommendations.find((r) => r.id === rec.id)).toBeUndefined()
    expect(changed).toContain('tasks')
    expect((await cc.overview()).activity.map((a) => a.what).join('|')).toMatch(/Moved “Read paper”.*|Completed “Read paper”/)
  })
  it('remembers the visit so the next overview only reports what is new', async () => {
    await cc.seen()
    const before = (await cc.overview()).changes.length
    expect(before).toBe(0)
    await new Promise((r) => setTimeout(r, 5)) // a task made in the same millisecond as the visit is not newer than it
    cc.addTask({ title: 'Urgent: call bank', level: 'critical', dueAt: new Date().toISOString() })
    const ch = (await cc.overview()).changes
    expect(ch.map((c) => c.what)).toEqual(['New task: “Urgent: call bank”'])
  })
  it('reports an unreachable source honestly instead of failing the whole overview', async () => {
    const r2 = createRepos(join(mkdtempSync(join(tmpdir(), 'cc-')), 'j.db'))
    const c2 = new CommandCentre(r2, { mail: async () => Promise.reject(new Error('Gmail is not connected.')), calendar: async () => [] }, () => undefined)
    const o = await c2.overview()
    expect(o.sources.mail).toEqual({ ok: false, reason: 'Gmail is not connected.' })
    expect(o.sources.calendar).toEqual({ ok: true })
  })
})
