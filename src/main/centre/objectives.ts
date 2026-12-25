// Long-term objectives. The goal, its milestones, tasks and dates stay in Performance Intelligence; this keeps
// who works on what, when it counts as finished, what was done, and hands milestones to the agents.
import type Database from 'better-sqlite3'
import { assess, objectiveGraph, readPlan, satisfied, templatePlan, type DoneWhen, type ObjectivePlan } from '@shared/centre/objective'
import { criticalPath } from '@shared/centre/graph'
import type { ObjectiveFull, ObjectiveLink, ObjectiveRow } from '@shared/centre/views'
import { ymd, type GoalView } from '@shared/performance'
import type { PerformanceService } from '../performance/service'
import type { WorkforceService } from '../workforce/service'
import { parseJsonObject } from '../workforce/planner'

type Row = Record<string, unknown>
const J = <T,>(s: unknown, d: T): T => { try { return JSON.parse(String(s)) as T } catch { return d } }
const LIVE = ['planning', 'awaiting_approval', 'running', 'paused', 'verifying']
export interface ObjectiveDeps {
  db: Database.Database
  perf: PerformanceService
  wf: () => WorkforceService
  ai: { ready: () => boolean; complete: (p: { system: string; prompt: string; maxTokens?: number; signal?: AbortSignal }) => Promise<string> }
  now: () => Date
  changed: () => void
  notify: (title: string, body: string) => void
  /** Asks the agents for work through the bus. */
  ask: (goalId: number, milestoneId: number, title: string) => Promise<void>
  titles: (kind: 'research' | 'decision', ref: string) => { title: string; status: string } | null
}
export class Objectives {
  constructor(private d: ObjectiveDeps) {}
  private iso(): string { return this.d.now().toISOString() }
  private row(goalId: number): Row | undefined { return this.d.db.prepare('SELECT * FROM ic_objectives WHERE goal_id = ?').get(goalId) as Row | undefined }
  /** Any goal can be managed here; its extra record is made the first time it is needed. */
  private keep(goalId: number): Row {
    this.d.perf.goal(goalId)
    this.d.db.prepare('INSERT OR IGNORE INTO ic_objectives (goal_id, done_when, created_at) VALUES (?, ?, ?)').run(goalId, JSON.stringify([{ id: 'milestones', text: 'Every milestone is finished', kind: 'milestones', done: false }] satisfies DoneWhen[]), this.iso())
    return this.row(goalId)!
  }
  log(goalId: number, actor: string, text: string): void { this.d.db.prepare('INSERT INTO ic_log (goal_id, at, actor, text) VALUES (?, ?, ?, ?)').run(goalId, this.iso(), actor, text.slice(0, 600)) }
  link(goalId: number, kind: ObjectiveLink['kind'], ref: string, milestoneId: number | null = null): void { this.keep(goalId); this.d.db.prepare('INSERT OR IGNORE INTO ic_links (goal_id, milestone_id, kind, ref, at) VALUES (?, ?, ?, ?, ?)').run(goalId, milestoneId, kind, ref, this.iso()) }
  links(goalId?: number): (ObjectiveLink & { goalId: number })[] {
    const rows = (goalId ? this.d.db.prepare('SELECT * FROM ic_links WHERE goal_id = ? ORDER BY id DESC').all(goalId) : this.d.db.prepare('SELECT * FROM ic_links ORDER BY id DESC LIMIT 500').all()) as Row[]
    return rows.map((r) => {
      const kind = r.kind as ObjectiveLink['kind'], ref = String(r.ref)
      const m = kind === 'mission' ? this.mission(ref) : null
      const t = kind === 'mission' ? (m ? { title: m.title, status: m.status } : null) : this.d.titles(kind, ref)
      return { id: Number(r.id), goalId: Number(r.goal_id), kind, ref, milestoneId: (r.milestone_id as number | null) ?? null, title: t?.title ?? 'No longer exists', status: t?.status ?? 'gone', at: String(r.at) }
    })
  }
  private mission(id: string) { try { return this.d.wf().store.mission(id) } catch { return null } }
  private name(id: string): string { try { return this.d.wf().store.nameOf(id) } catch { return id } }
  private assigned(goalId: number): Record<number, { id: string; name: string }> {
    const rows = this.d.db.prepare('SELECT a.milestone_id AS m, a.agent_id AS a FROM ic_assign a JOIN goal_milestones g ON g.id = a.milestone_id WHERE g.goal_id = ?').all(goalId) as { m: number; a: string }[]
    return Object.fromEntries(rows.map((r) => [r.m, { id: r.a, name: this.name(r.a) }]))
  }
  /** Milestones whose agents finished: only you can say whether the result is good. */
  private waitingFor(g: GoalView, links: ObjectiveLink[]): number[] {
    return g.milestones.filter((m) => m.status !== 'completed').filter((m) => links.find((l) => l.kind === 'mission' && l.milestoneId === m.id)?.status === 'completed').map((m) => m.id)
  }
  private deps(): { from: number; to: number }[] { return this.d.perf.dependencies().filter((x) => x.fromType === 'milestone' && x.toType === 'milestone').map((x) => ({ from: x.toId, to: x.fromId })) }

  list(): ObjectiveRow[] {
    const all = this.links()
    return this.d.perf.views().map((g) => {
      const r = this.row(g.id), ls = all.filter((l) => l.goalId === g.id), next = g.milestones.find((m) => m.status !== 'completed')
      return { id: g.id, name: g.name, category: g.category, status: g.status, progress: Math.round(g.progress), due: g.targetDate, assessment: assess(g, this.d.now()), managed: !!r, milestones: g.milestones.length, done: g.milestones.filter((m) => m.status === 'completed').length, agents: ls.filter((l) => l.kind === 'mission' && ['planning', 'running', 'verifying'].includes(l.status)).length, helping: !!r?.helping, next: next?.name ?? null }
    })
  }
  waiting(): { goalId: number; goal: string; milestoneId: number; name: string; at: string }[] {
    const links = this.links()
    return this.d.perf.views().filter((g) => g.status === 'active').flatMap((g) => { const ls = links.filter((l) => l.goalId === g.id); return this.waitingFor(g, ls).map((m) => ({ goalId: g.id, goal: g.name, milestoneId: m, name: g.milestones.find((x) => x.id === m)!.name, at: ls.find((l) => l.milestoneId === m)!.at })) })
  }
  get(goalId: number): ObjectiveFull {
    const goal = this.d.perf.view(goalId), r = this.row(goalId), links = this.links(goalId), agents = this.assigned(goalId)
    const doneWhen = J<DoneWhen[]>(r?.done_when, [{ id: 'milestones', text: 'Every milestone is finished', kind: 'milestones', done: false }]).map((c) => ({ ...c, done: satisfied(c, goal) }))
    const running = new Set(links.filter((l) => l.kind === 'mission' && l.milestoneId && ['planning', 'running', 'verifying'].includes(l.status)).map((l) => l.milestoneId!))
    const graph = objectiveGraph(goal, this.deps(), new Map(Object.entries(agents).map(([k, v]) => [Number(k), v.name])), running)
    return { goal, assessment: assess(goal, this.d.now()), helping: !!r?.helping, doneWhen, ready: doneWhen.length > 0 && doneWhen.every((c) => c.done), agents, waiting: this.waitingFor(goal, links), graph, critical: criticalPath(graph), links, log: this.d.db.prepare('SELECT id, at, actor, text FROM ic_log WHERE goal_id = ? ORDER BY id DESC LIMIT 100').all(goalId) as ObjectiveFull['log'] }
  }

  /** A plan to look at. Nothing is saved until you accept it. */
  async plan(text: string, days: number | null, signal?: AbortSignal): Promise<ObjectivePlan> {
    const objective = text.trim()
    if (objective.length < 8) throw new Error('Describe the objective in a sentence or more.')
    const plain = templatePlan(objective, days)
    if (!this.d.ai.ready()) return plain
    const agents = this.d.wf().store.agents({ templates: false }).filter((a) => a.kind !== 'temporary')
    const today = ymd(this.d.now())
    const system = 'You plan a long-term objective for one person who has AI agents that can research, analyse, write and develop software, but cannot act in the physical world, spend money or contact people. Reply with only a JSON object: {"name": short name, "description": what it achieves in 1 to 3 sentences, "category": one of the given categories, "days": whole days it should take, "milestones": 3 to 7 of {"key": "m1", "name", "description": what finished looks like, "days": day from the start by which it is done, "needs": keys of EARLIER milestones it really depends on (leave empty when it can run at the same time), "agent": an agent id from the list or null when the person must do it, "tasks": 1 to 5 concrete steps}, "doneWhen": 1 to 4 checks a person can answer yes or no, "risks": up to 4}. Be realistic. Do not invent facts about the person.'
    const prompt = `Today is ${today}. ${days ? `It must be finished in ${days} days.` : 'Choose a realistic length.'}\nCategories: ${this.d.perf.categories().map((c) => c.name).join(', ')}\nAgents:\n${agents.map((a) => `${a.id}: ${a.role}`).join('\n')}\n\nObjective:\n${objective.slice(0, 3000)}`
    try {
      const { plan, problems } = readPlan(parseJsonObject(await this.d.ai.complete({ system, prompt, maxTokens: 2500, signal })), { agents: new Set(agents.map((a) => a.id)), days, fallbackName: plain.name })
      if (plan) return plan
      return { ...plain, notes: [`The AI’s plan could not be used (${problems.at(-1)}), so this is a standard plan. Change anything that does not fit.`] }
    } catch (e) {
      if (signal?.aborted) throw e
      return { ...plain, notes: [`The AI could not plan this (${(e as Error).message.slice(0, 160)}), so this is a standard plan. Change anything that does not fit.`] }
    }
  }
  /** Turns an accepted plan into a goal with milestones, tasks, dependencies and assignments: all of it or nothing. */
  create(p: ObjectivePlan, by: 'you' | 'JARVIS' = 'you'): number {
    const perf = this.d.perf, start = this.d.now(), day = (n: number) => ymd(new Date(start.getFullYear(), start.getMonth(), start.getDate() + n))
    if (perf.views().some((g) => g.status === 'active' && g.name.trim().toLowerCase() === p.name.trim().toLowerCase())) throw new Error(`You already have an active objective called “${p.name}”.`)
    const known = new Set(perf.categories().map((c) => c.name))
    return this.d.db.transaction(() => {
      const g = perf.createGoal({ name: p.name, description: p.description, category: known.has(p.category) ? p.category : null, startDate: day(0), targetDate: day(p.days), kind: p.days > 42 ? 'long' : 'short', progressMode: 'milestones' })
      this.keep(g.id)
      const ids = new Map<string, number>()
      for (const m of p.milestones) {
        const x = perf.addMilestone(g.id, { name: m.name, description: m.description, deadline: day(m.days) })
        for (const t of m.tasks) perf.createTask({ goalId: g.id, milestoneId: x.id, title: t, dueAt: null })
        for (const n of m.needs) if (ids.has(n)) perf.addDependency({ type: 'milestone', id: x.id }, { type: 'milestone', id: ids.get(n)! })
        if (m.agent) this.d.db.prepare('INSERT INTO ic_assign (milestone_id, agent_id, at) VALUES (?, ?, ?)').run(x.id, m.agent, this.iso())
        ids.set(m.key, x.id)
      }
      this.setDoneWhen(g.id, [{ id: 'milestones', text: 'Every milestone is finished', kind: 'milestones' as const, done: false }, ...p.doneWhen.filter((t) => t !== 'Every milestone is finished').map((t, i) => ({ id: `c${i + 1}`, text: t, kind: 'check' as const, done: false }))])
      this.log(g.id, by, `Objective created with ${p.milestones.length} milestones${p.source === 'ai' ? ', planned with AI' : ' from a standard plan'}${p.risks.length ? `. Risks seen: ${p.risks.join('; ')}` : ''}`)
      this.d.changed()
      return g.id
    })()
  }
  setDoneWhen(goalId: number, list: DoneWhen[]): void { this.keep(goalId); this.d.db.prepare('UPDATE ic_objectives SET done_when = ? WHERE goal_id = ?').run(JSON.stringify(list.slice(0, 10)), goalId); this.d.changed() }
  assign(milestoneId: number, agentId: string | null): void {
    const m = this.d.perf.milestone(milestoneId)
    this.keep(m.goalId)
    if (agentId) {
      const a = this.d.wf().store.agent(agentId)
      if (!a || a.lifecycle !== 'active') throw new Error('That agent does not exist or is archived.')
      this.d.db.prepare('INSERT INTO ic_assign (milestone_id, agent_id, at) VALUES (?, ?, ?) ON CONFLICT(milestone_id) DO UPDATE SET agent_id = excluded.agent_id, at = excluded.at').run(milestoneId, agentId, this.iso())
    } else this.d.db.prepare('DELETE FROM ic_assign WHERE milestone_id = ?').run(milestoneId)
    this.log(m.goalId, 'you', agentId ? `“${m.name}” assigned to ${this.name(agentId)}` : `“${m.name}” is yours again`)
    this.d.changed()
  }
  /** Starts a mission for a milestone. The same milestone never has two at once. */
  start(milestoneId: number, origin: 'user' | 'jarvis' = 'user'): { missionId: string; waits: boolean } {
    const m = this.d.perf.milestone(milestoneId), g = this.d.perf.view(m.goalId)
    if (m.status === 'completed') throw new Error('That milestone is already finished.')
    const before = this.links(g.id).find((l) => l.kind === 'mission' && l.milestoneId === milestoneId && LIVE.includes(l.status))
    if (before) throw new Error(`The agents already have this milestone (“${before.title}”).`)
    const a = this.assigned(g.id)[milestoneId], tasks = g.tasks.filter((t) => t.milestoneId === milestoneId && !t.completedAt).map((t) => t.title)
    const objective = [`Milestone: ${m.name}.`, m.description, `It is part of the objective “${g.name}”${g.description ? `: ${g.description}` : ''}.`, tasks.length ? `Steps: ${tasks.join('; ')}.` : '', a ? `Led by ${a.name} (${a.id}).` : '', 'Do only this milestone. Say plainly what is left for the user to do.'].filter(Boolean).join('\n')
    const x = this.d.wf().createMission({ objective, title: `${m.name} (${g.name})`.slice(0, 120), priority: g.priority === 'critical' ? 1 : g.priority === 'high' ? 2 : 3, deadline: m.deadline, origin })
    this.link(g.id, 'mission', x.id, milestoneId)
    this.log(g.id, origin === 'user' ? 'you' : 'JARVIS', `${origin === 'user' ? 'Gave' : 'Prepared'} “${m.name}” ${origin === 'user' ? 'to' : 'for'} the agents${x.status === 'awaiting_approval' ? '. It waits for your approval' : ''}`)
    this.d.changed()
    return { missionId: x.id, waits: x.status === 'awaiting_approval' }
  }
  completeMilestone(id: number, done = true): void {
    const m = this.d.perf.milestone(id)
    this.d.perf.updateMilestone(id, { status: done ? 'completed' : 'active' })
    this.keep(m.goalId)
    this.log(m.goalId, 'you', done ? `“${m.name}” is finished` : `“${m.name}” is open again`)
    this.d.changed()
  }
  /** Not good enough: the finished mission is let go, so the milestone can be handed out again. */
  notDone(id: number): void {
    const m = this.d.perf.milestone(id)
    this.d.db.prepare("UPDATE ic_links SET milestone_id = NULL WHERE kind = 'mission' AND milestone_id = ?").run(id)
    this.log(m.goalId, 'you', `The agents’ result for “${m.name}” was not enough`)
    this.d.changed()
  }
  check(goalId: number, criterion: string, done: boolean): void {
    const list = J<DoneWhen[]>(this.keep(goalId).done_when, []), c = list.find((x) => x.id === criterion)
    if (!c || c.kind !== 'check') throw new Error('That is worked out by JARVIS, not ticked by hand.')
    c.done = done
    this.setDoneWhen(goalId, list)
    this.log(goalId, 'you', `${done ? 'Confirmed' : 'Not yet'}: ${c.text}`)
  }
  finish(goalId: number): void {
    const o = this.get(goalId)
    if (!o.ready) throw new Error(`Not finished yet: ${o.doneWhen.filter((c) => !c.done).map((c) => c.text).join('; ')}.`)
    this.d.perf.setStatus(goalId, 'completed')
    this.log(goalId, 'you', 'Objective finished. Every condition is met')
    this.d.changed()
  }
  setHelping(goalId: number, on: boolean): void { this.keep(goalId); this.d.db.prepare('UPDATE ic_objectives SET helping = ? WHERE goal_id = ?').run(on ? 1 : 0, goalId); this.log(goalId, 'you', on ? 'JARVIS may prepare the next milestones for the agents. Each still waits for your approval' : 'JARVIS no longer prepares milestones by itself'); this.d.changed() }
  /** You chose one of the proposed adjustments. It goes through Performance Intelligence, which checks and records it. */
  async adjust(goalId: number, proposal: string): Promise<string> {
    const p = assess(this.d.perf.view(goalId), this.d.now()).proposals.find((x) => x.id === proposal)
    if (!p?.change) throw new Error('That proposal no longer applies. Look at the objective again.')
    const r = this.d.perf.propose({ title: p.title, why: p.why, change: { goalId, ...p.change } })
    await this.d.perf.decide(r.id, 'approve')
    this.log(goalId, 'you', p.title)
    this.d.changed()
    return p.title
  }
  /** Once a day and after changes: notices objectives that fell behind, and prepares the next milestones where you allowed it. */
  async review(o: { rest: string | null }): Promise<string[]> {
    const said: string[] = []
    for (const g of this.d.perf.views()) {
      const r = this.row(g.id)
      if (!r || g.status !== 'active') continue
      const a = assess(g, this.d.now())
      if (a.pace !== r.pace) {
        this.d.db.prepare('UPDATE ic_objectives SET pace = ? WHERE goal_id = ?').run(a.pace, g.id)
        if (r.pace || !['on track', 'not started'].includes(a.pace)) this.log(g.id, 'JARVIS', `Now ${a.pace}${a.reasons[0] ? `: ${a.reasons[0]}` : ''}`)
        if (a.pace === 'behind' || a.pace === 'overdue') { said.push(g.name); this.d.notify(`“${g.name}” is ${a.pace}`, `${a.reasons[0] ?? ''} ${a.proposals.length ? `JARVIS has ${a.proposals.length} suggestion${a.proposals.length === 1 ? '' : 's'}.` : ''}`.trim()) }
      }
      if (!r.helping || o.rest) continue
      const full = this.get(g.id), open = full.links.filter((l) => l.kind === 'mission' && LIVE.includes(l.status)).length
      const tried = new Set(full.links.filter((l) => l.kind === 'mission').map((l) => l.milestoneId))
      for (const n of full.graph.filter((x) => x.state === 'ready' && full.agents[Number(x.id)] && !tried.has(Number(x.id))).slice(0, Math.max(0, 2 - open))) await this.d.ask(g.id, Number(n.id), n.title)
    }
    return said
  }
}
