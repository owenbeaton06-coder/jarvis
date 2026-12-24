// Runs workflows for real. Every step's state is saved before and after it happens, so a workflow survives JARVIS
// being closed: waits continue, questions stay open, and a step that was cut off in the middle is never quietly
// done twice. Anything that changes something outside JARVIS's own lists asks first, with the exact action shown.
import type Database from 'better-sqlite3'
import type { OpsEvent, Payload } from '@shared/ops/events'
import { sampleEvent, eventSpec, type EventType } from '@shared/ops/events'
import * as F from '@shared/ops/flow'
import { nextRun } from '@shared/jobs'
import { redact } from '../autonomy/service'
import type { EventHub } from './hub'

export interface FlowActions {
  notify(title: string, body: string, level: 'info' | 'warn'): void
  task(o: { title: string; notes: string; priority: string; days: number | null }): { id: number; title: string }
  note(o: { title: string; body: string }): { id: number; title: string }
  /** Puts a memory in the review list (never straight into memory). */
  memory(text: string): Promise<{ id: number | null; note: string }>
  file(path: string): { category: string; folder: string; why: string; text: string }
  research(reportId: number): { id: number; title: string; sources: number }
  report(title: string, about: string): { id: number; text: string }
  mission(objective: string): { id: string }
  refresh(): Promise<void>
  ai(prompt: string, signal: AbortSignal): Promise<string>
  /** null: allowed without asking. A string: refused, and why. An object: ask with this. */
  toolCheck(name: string, input: unknown): Promise<{ allow: 'yes' } | { allow: 'ask'; title: string; detail: string } | { allow: 'no'; why: string }>
  tool(name: string, input: unknown, approved: boolean, signal: AbortSignal): Promise<{ ok: boolean; text: string }>
  tools(): { name: string; what: string; asks: boolean }[]
}
export interface FlowDeps { db: Database.Database; hub: EventHub; act: FlowActions; changed: () => void; notify: (title: string, body: string) => void; log: (m: string, e?: unknown) => void; paused: () => boolean; now?: () => Date }

type Row = Record<string, unknown>
const J = <T,>(v: unknown, d: T): T => { try { return v ? (JSON.parse(String(v)) as T) : d } catch { return d } }
/** Steps that can be repeated after a crash without doing anything twice. */
const SAFE = new Set<F.NodeType>(['trigger', 'condition', 'delay', 'approval', 'set', 'transform', 'file', 'refresh', 'ai'])
const MAX_DEPTH = 3
const LOOP = { runs: 20, minutes: 10 }
export const AI_PER_DAY = 40

export class FlowEngine {
  private timer: NodeJS.Timeout | null = null
  private off: (() => void) | null = null
  private live = new Map<number, AbortController>()
  private advancing = new Map<number, Promise<void>>()
  constructor(private d: FlowDeps) {}
  private get db() { return this.d.db }
  private now(): Date { return this.d.now?.() ?? new Date() }
  private iso(): string { return this.now().toISOString() }

  start(): void {
    if (this.timer) return
    this.recover()
    this.off = this.d.hub.subscribe((e) => this.onEvent(e))
    this.timer = setInterval(() => this.tick(), 15_000)
    this.timer.unref?.()
    this.tick()
  }
  stop(): void { if (this.timer) clearInterval(this.timer); this.timer = null; this.off?.(); this.off = null; for (const c of this.live.values()) c.abort(); this.live.clear() }

  // ---------------- workflows ----------------
  private flow(r: Row): F.Flow {
    const s = this.db.prepare("SELECT count(*) AS n, sum(status = 'failed') AS f, max(started_at) AS at FROM ops_runs WHERE flow_id = ? AND test = 0").get(r.id) as { n: number; f: number | null; at: string | null }
    return { id: Number(r.id), name: String(r.name), description: String(r.description), enabled: !!r.enabled, graph: J<F.FlowGraph>(r.graph, F.blankGraph()), version: Number(r.version), template: r.template as string | null, updatedAt: String(r.updated_at), runs: s.n, failures: s.f ?? 0, lastRunAt: s.at, nextAt: r.enabled ? (r.next_at as string | null) : null, paused: r.paused as string | null }
  }
  list(): F.Flow[] { return (this.db.prepare('SELECT * FROM ops_flows ORDER BY enabled DESC, updated_at DESC').all() as Row[]).map((r) => this.flow(r)) }
  get(id: number): F.Flow { const r = this.db.prepare('SELECT * FROM ops_flows WHERE id = ?').get(id) as Row | undefined; if (!r) throw new Error('That workflow no longer exists.'); return this.flow(r) }
  check(g: F.FlowGraph): F.Problem[] { return F.checkGraph(g, { tools: this.d.act.tools() }) }

  save(o: { id?: number; name: string; description?: string; graph: F.FlowGraph; template?: string | null }): F.Flow {
    const t = this.iso(), g = JSON.stringify(o.graph)
    let id = o.id
    if (id) {
      const old = this.get(id)
      const same = JSON.stringify(old.graph) === g
      // A change can break a workflow that is on, so it is only kept on when it is still sound.
      const ok = same || !this.check(o.graph).some((p) => !p.warn)
      this.db.prepare('UPDATE ops_flows SET name = ?, description = ?, graph = ?, version = ?, enabled = ?, updated_at = ? WHERE id = ?').run(o.name.trim().slice(0, 120) || 'Workflow', (o.description ?? old.description).slice(0, 500), g, old.version + (same ? 0 : 1), old.enabled && ok ? 1 : 0, t, id)
      if (!same) this.db.prepare('INSERT OR REPLACE INTO ops_flow_versions (flow_id, version, graph, at) VALUES (?, ?, ?, ?)').run(id, old.version + 1, g, t)
    } else {
      id = Number(this.db.prepare('INSERT INTO ops_flows (name, description, graph, template, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(o.name.trim().slice(0, 120) || 'Workflow', (o.description ?? '').slice(0, 500), g, o.template ?? null, t, t).lastInsertRowid)
      this.db.prepare('INSERT INTO ops_flow_versions (flow_id, version, graph, at) VALUES (?, 1, ?, ?)').run(id, g, t)
    }
    this.reschedule(id)
    this.d.changed()
    return this.get(id)
  }
  versions(id: number): { version: number; at: string; steps: number }[] { return (this.db.prepare('SELECT version, at, graph FROM ops_flow_versions WHERE flow_id = ? ORDER BY version DESC LIMIT 50').all(id) as Row[]).map((r) => ({ version: Number(r.version), at: String(r.at), steps: J<F.FlowGraph>(r.graph, F.blankGraph()).nodes.length })) }
  restore(id: number, version: number): F.Flow { const r = this.db.prepare('SELECT graph FROM ops_flow_versions WHERE flow_id = ? AND version = ?').get(id, version) as Row | undefined; if (!r) throw new Error('That version is gone.'); const f = this.get(id); return this.save({ id, name: f.name, graph: J(r.graph, F.blankGraph()) }) }
  fromTemplate(tid: string): F.Flow { const t = F.TEMPLATES.find((x) => x.id === tid); if (!t) throw new Error('Unknown template.'); return this.save({ name: t.name, description: t.description, graph: t.graph, template: t.id }) }
  enable(id: number, on: boolean): F.Flow {
    const f = this.get(id)
    if (on) {
      const bad = this.check(f.graph).filter((p) => !p.warn)
      if (bad.length) throw new Error(`Fix this first: ${bad[0].text}`)
      if (F.triggerOf(f.graph).on === 'manual') throw new Error('This one starts when you press Run, so there is nothing to switch on.')
    }
    this.db.prepare('UPDATE ops_flows SET enabled = ?, paused = NULL WHERE id = ?').run(on ? 1 : 0, id)
    this.reschedule(id)
    this.d.changed()
    return this.get(id)
  }
  remove(id: number): void { for (const r of this.db.prepare("SELECT id FROM ops_runs WHERE flow_id = ? AND status IN ('running', 'waiting')").all(id) as { id: number }[]) this.cancel(r.id); this.db.prepare('DELETE FROM ops_flows WHERE id = ?').run(id); this.d.changed() }
  private reschedule(id: number): void {
    const f = this.get(id), t = F.triggerOf(f.graph)
    const next = f.enabled && t.on === 'schedule' ? nextRun(t.schedule, this.now())?.toISOString() ?? null : null
    this.db.prepare('UPDATE ops_flows SET next_at = ? WHERE id = ?').run(next, id)
  }

  // ---------------- starting ----------------
  private onEvent(e: OpsEvent): void {
    if (this.d.paused() || e.depth >= MAX_DEPTH) return
    for (const f of this.list()) if (f.enabled && F.triggerOf(f.graph).on === e.type && e.causedBy !== f.id) this.begin(f, { type: e.type, data: e.data }, { depth: e.depth })
  }
  /** Starts a run by hand. A test run does every step except those that change something; it says what they would do. */
  run(id: number, o: { test?: boolean; data?: Payload } = {}): number {
    const f = this.get(id)
    const bad = this.check(f.graph).filter((p) => !p.warn)
    if (bad.length) throw new Error(`Fix this first: ${bad[0].text}`)
    const on = F.triggerOf(f.graph).on
    if (!o.test && eventSpec(on) && !o.data) throw new Error('This starts from an event. Use a test run to try it with sample values.')
    return this.begin(f, { type: on, data: o.data ?? (eventSpec(on) ? sampleEvent(on as EventType) : {}) }, { test: o.test, manual: true })!
  }
  private begin(f: F.Flow, event: { type: string; data: Payload }, o: { depth?: number; test?: boolean; manual?: boolean }): number | null {
    if (!o.manual) {
      const since = new Date(+this.now() - LOOP.minutes * 60_000).toISOString()
      const n = (this.db.prepare('SELECT count(*) AS n FROM ops_runs WHERE flow_id = ? AND started_at >= ? AND test = 0').get(f.id, since) as { n: number }).n
      if (n >= LOOP.runs) {
        const why = `Switched off by JARVIS: it started ${n} times in ${LOOP.minutes} minutes, which looks like a loop.`
        this.db.prepare('UPDATE ops_flows SET enabled = 0, paused = ? WHERE id = ?').run(why, f.id)
        this.d.notify(`Workflow stopped: ${f.name}`, why)
        this.d.changed()
        return null
      }
    }
    const id = Number(this.db.prepare("INSERT INTO ops_runs (flow_id, name, status, test, graph, event, depth, started_at) VALUES (?, ?, 'running', ?, ?, ?, ?, ?)").run(f.id, f.name, o.test ? 1 : 0, JSON.stringify(f.graph), JSON.stringify(event), o.depth ?? 0, this.iso()).lastInsertRowid)
    this.d.changed()
    void this.advance(id)
    return id
  }

  // ---------------- runs ----------------
  private toRun(r: Row): F.FlowRun { return { id: Number(r.id), flowId: Number(r.flow_id), name: String(r.name), status: r.status as F.RunStatus, test: !!r.test, graph: J(r.graph, F.blankGraph()), event: J(r.event, { type: 'manual', data: {} }), vars: J(r.vars, {}), depth: Number(r.depth), startedAt: String(r.started_at), finishedAt: r.finished_at as string | null, error: r.error as string | null } }
  steps(run: number): F.StepState[] { return (this.db.prepare('SELECT * FROM ops_steps WHERE run_id = ?').all(run) as Row[]).map((r) => ({ node: String(r.node), status: r.status as F.StepStatus, port: r.port as F.Port | null, attempts: Number(r.attempts), wakeAt: r.wake_at as string | null, ask: J(r.ask, null), input: r.input as string | null, output: J(r.output, null), error: r.error as string | null, startedAt: r.started_at as string | null, finishedAt: r.finished_at as string | null })) }
  getRun(id: number): F.FlowRun & { steps: F.StepState[] } { const r = this.db.prepare('SELECT * FROM ops_runs WHERE id = ?').get(id) as Row | undefined; if (!r) throw new Error('That run is gone.'); return { ...this.toRun(r), steps: this.steps(id) } }
  runs(flowId?: number, limit = 50): (Omit<F.FlowRun, 'graph' | 'vars'> & { ask: string | null })[] {
    return (this.db.prepare(`SELECT id, flow_id, name, status, test, event, depth, started_at, finished_at, error, (SELECT ask FROM ops_steps s WHERE s.run_id = r.id AND s.status = 'waiting' AND ask IS NOT NULL LIMIT 1) AS ask FROM ops_runs r ${flowId ? 'WHERE flow_id = ?' : ''} ORDER BY id DESC LIMIT ?`).all(...(flowId ? [flowId, limit] : [limit])) as Row[]).map((r) => { const { graph: _g, vars: _v, ...x } = this.toRun(r); return { ...x, ask: J<{ title: string } | null>(r.ask, null)?.title ?? null } })
  }
  /** Questions waiting for you, from every run. */
  waiting(): { runId: number; node: string; flow: string; title: string; detail: string; at: string }[] {
    return (this.db.prepare("SELECT s.run_id, s.node, s.ask, s.started_at, r.name FROM ops_steps s JOIN ops_runs r ON r.id = s.run_id WHERE s.status = 'waiting' AND s.ask IS NOT NULL AND r.status IN ('running', 'waiting') ORDER BY s.started_at").all() as Row[]).map((r) => { const a = J(r.ask, { title: '', detail: '' }); return { runId: Number(r.run_id), node: String(r.node), flow: String(r.name), title: a.title, detail: a.detail, at: String(r.started_at) } })
  }
  private put(run: number, node: string, p: Partial<Record<'status' | 'port' | 'wake_at' | 'ask' | 'input' | 'output' | 'error' | 'started_at' | 'finished_at', string | null>> & { attempts?: number }): void {
    const k = Object.keys(p)
    this.db.prepare(`INSERT INTO ops_steps (run_id, node, status${k.filter((x) => x !== 'status').map((x) => `, ${x}`).join('')}) VALUES (?, ?, ?${k.filter((x) => x !== 'status').map(() => ', ?').join('')}) ON CONFLICT(run_id, node) DO UPDATE SET ${k.map((x) => `${x} = excluded.${x}`).join(', ')}`).run(run, node, p.status ?? 'pending', ...k.filter((x) => x !== 'status').map((x) => p[x as keyof typeof p] ?? null))
  }

  cancel(id: number): void {
    this.live.get(id)?.abort()
    this.db.prepare("UPDATE ops_runs SET status = 'cancelled', finished_at = ?, error = 'Stopped by you' WHERE id = ? AND status IN ('running', 'waiting')").run(this.iso(), id)
    this.db.prepare("UPDATE ops_steps SET status = 'skipped', ask = NULL WHERE run_id = ? AND status IN ('running', 'waiting', 'retrying', 'pending')").run(id)
    this.d.changed()
  }
  /** Runs the failed steps of a run again, with the same values. */
  async retry(id: number): Promise<void> {
    const r = this.getRun(id)
    if (r.status !== 'failed') throw new Error('Only a failed run can be tried again.')
    const redo = new Set(r.steps.filter((s) => s.status === 'failed').map((s) => s.node))
    for (const n of F.order(r.graph) ?? []) if (r.graph.edges.some((e) => e.to === n && redo.has(e.from))) redo.add(n)
    for (const n of redo) this.db.prepare('DELETE FROM ops_steps WHERE run_id = ? AND node = ?').run(id, n)
    this.db.prepare("UPDATE ops_runs SET status = 'running', error = NULL, finished_at = NULL WHERE id = ?").run(id)
    this.d.changed()
    await this.advance(id)
  }
  /** Your answer to a question. It counts for this one step of this one run. */
  async answer(runId: number, node: string, yes: boolean): Promise<void> {
    const r = this.getRun(runId)
    const s = r.steps.find((x) => x.node === node)
    if (!s || s.status !== 'waiting' || !s.ask || !['running', 'waiting'].includes(r.status)) throw new Error('That question is already answered.')
    const n = r.graph.nodes.find((x) => x.id === node)!
    if (n.type === 'approval') this.put(runId, node, { status: 'done', port: yes ? 'yes' : 'no', output: JSON.stringify({ approved: yes }), ask: null, finished_at: this.iso() })
    else if (!yes) this.put(runId, node, { status: 'failed', error: 'You said no.', ask: null, finished_at: this.iso() })
    else { this.put(runId, node, { status: 'running', ask: null, started_at: this.iso() }); this.d.changed(); await this.exec(r, n, s.attempts, true) }
    this.d.changed()
    await this.advance(runId)
  }

  private recover(): void {
    for (const s of this.db.prepare("SELECT s.run_id, s.node, r.graph FROM ops_steps s JOIN ops_runs r ON r.id = s.run_id WHERE s.status = 'running' AND r.status IN ('running', 'waiting')").all() as Row[]) {
      const n = J<F.FlowGraph>(s.graph, F.blankGraph()).nodes.find((x) => x.id === s.node)
      if (n && SAFE.has(n.type)) this.db.prepare('DELETE FROM ops_steps WHERE run_id = ? AND node = ?').run(s.run_id, s.node)
      else this.put(Number(s.run_id), String(s.node), { status: 'failed', error: 'JARVIS was closed during this step. It may or may not have finished, so it was not repeated.', finished_at: this.iso() })
    }
    for (const r of this.db.prepare("SELECT id FROM ops_runs WHERE status IN ('running', 'waiting')").all() as { id: number }[]) void this.advance(r.id)
  }
  tick(): void {
    if (this.d.paused()) return
    const now = this.iso()
    for (const f of this.db.prepare('SELECT id FROM ops_flows WHERE enabled = 1 AND next_at IS NOT NULL AND next_at <= ?').all(now) as { id: number }[]) { const x = this.get(f.id); this.reschedule(f.id); this.begin(x, { type: 'schedule', data: {} }, {}) }
    for (const s of this.db.prepare("SELECT DISTINCT s.run_id FROM ops_steps s JOIN ops_runs r ON r.id = s.run_id WHERE s.wake_at IS NOT NULL AND s.wake_at <= ? AND s.status IN ('waiting', 'retrying') AND r.status IN ('running', 'waiting')").all(now) as { run_id: number }[]) void this.advance(s.run_id)
  }

  /** Moves a run as far as it can go now. One at a time per run. */
  advance(id: number): Promise<void> {
    const p = (this.advancing.get(id) ?? Promise.resolve()).then(() => this.step(id)).catch((e) => this.d.log(`workflow run ${id} failed`, e))
    this.advancing.set(id, p)
    void p.then(() => this.advancing.get(id) === p && this.advancing.delete(id))
    return p
  }
  private async step(id: number): Promise<void> {
    for (;;) {
      const r = this.getRun(id)
      if (!['running', 'waiting'].includes(r.status)) return
      const now = this.iso()
      const st = new Map(r.steps.map((s) => [s.node, { ...s }]))
      for (const s of st.values()) {
        if (!s.wakeAt || s.wakeAt > now) continue
        if (s.status === 'waiting') { this.put(id, s.node, { status: 'done', port: 'out', wake_at: null, finished_at: now }); Object.assign(s, { status: 'done', port: 'out' }) }
        else if (s.status === 'retrying') s.status = 'pending'
      }
      const p = F.plan(r.graph, st)
      for (const n of p.skip) this.put(id, n, { status: 'skipped' })
      if (!p.ready.length) {
        if (p.finished) this.finish(r)
        else this.db.prepare('UPDATE ops_runs SET status = ? WHERE id = ?').run([...st.values()].some((s) => s.status === 'running') ? 'running' : 'waiting', id)
        this.d.changed()
        return
      }
      // Branches that are ready together run side by side.
      await Promise.all(p.ready.map((nid) => {
        const n = r.graph.nodes.find((x) => x.id === nid)!
        const tries = st.get(nid)?.attempts ?? 0
        this.put(id, nid, { status: 'running', attempts: tries, started_at: now, error: null, wake_at: null })
        return this.exec(r, n, tries, false)
      }))
      this.d.changed()
    }
  }
  private finish(r: F.FlowRun): void {
    const st = new Map(this.steps(r.id).map((s) => [s.node, s]))
    const bad = F.unhandled(r.graph, st)
    const why = bad.map((b) => `${r.graph.nodes.find((n) => n.id === b)?.name}: ${st.get(b)?.error}`).join(' · ').slice(0, 600)
    this.db.prepare('UPDATE ops_runs SET status = ?, finished_at = ?, error = ? WHERE id = ?').run(bad.length ? 'failed' : 'done', this.iso(), bad.length ? why : null, r.id)
    if (bad.length && !r.test) {
      this.d.hub.publish('workflow.failed', `workflow.failed:${r.id}:${this.iso()}`, { id: String(r.flowId), title: r.name, runId: r.id, error: why }, { causedBy: r.flowId, depth: r.depth + 1 })
      this.d.notify(`Workflow failed: ${r.name}`, why)
    }
  }
  private scope(r: F.FlowRun): F.Scope { const now = this.db.prepare('SELECT vars FROM ops_runs WHERE id = ?').get(r.id) as Row; return { event: r.event.data, vars: J(now.vars, {}), steps: Object.fromEntries(this.steps(r.id).map((s) => [s.node, s.output])) } }

  private async exec(r: F.FlowRun, n: F.FlowNode, tries: number, approved: boolean): Promise<void> {
    let ctl = this.live.get(r.id)
    if (!ctl || ctl.signal.aborted) this.live.set(r.id, (ctl = new AbortController()))
    const done = (port: F.Port, output: Record<string, unknown> | null = null, input: string | null = null) => this.put(r.id, n.id, { status: 'done', port, output: output ? JSON.stringify(output).slice(0, 60_000) : null, ...(input !== null ? { input: redact(input).slice(0, 4000) } : {}), finished_at: this.iso() })
    const ask = (title: string, detail: string) => { this.put(r.id, n.id, { status: 'waiting', ask: JSON.stringify({ title: title.slice(0, 300), detail: redact(detail).slice(0, 4000) }) }); this.d.notify(`${r.name} is asking`, title.slice(0, 200)) }
    try {
      const s = this.scope(r)
      const f = (k: string) => F.fill(n.config[k], s)
      const would = (what: string) => done('out', { text: `Test run: would ${what}`, title: f('title') }, what)
      const a = this.d.act
      switch (n.type) {
        case 'trigger': return done('out')
        case 'condition': { const v = F.decide(n.config, s); return done(v ? 'yes' : 'no', { result: v }, F.parseRules(n.config.rules ?? '').map((x) => `${F.fill(x.left, s)} ${x.op} ${F.fill(x.right, s)}`).join('\n')) }
        case 'delay': return r.test ? done('out', { text: 'Test run: the wait was skipped' }) : this.put(r.id, n.id, { status: 'waiting', wake_at: new Date(+this.now() + F.delayMs(n.config)).toISOString() })
        case 'approval': return r.test ? done('yes', { approved: 'yes', text: `Test run: would ask “${f('question')}” and wait. This test goes on as if you said yes` }) : ask(f('question'), `Workflow “${r.name}”`)
        case 'set': { const v = f('value'); this.db.prepare("UPDATE ops_runs SET vars = json_set(vars, '$.' || json_quote(?), ?) WHERE id = ?").run(n.config.name.trim(), v, r.id); return done('out', { value: v }) }
        case 'transform': return done('out', { text: F.transform(n.config, s) }, f('input'))
        case 'file': return done('out', { ...a.file(f('path')) }, f('path'))
        case 'refresh': if (r.test) return would('refresh the Command Centre'); await a.refresh(); return done('out')
        case 'notify': if (r.test) return would(`show “${f('title')}: ${f('body')}”`); a.notify(f('title').slice(0, 120), f('body').slice(0, 300), n.config.level === 'warn' ? 'warn' : 'info'); return done('out', null, `${f('title')}\n${f('body')}`)
        case 'task': { if (r.test) return would(`add the task “${f('title')}”`); const days = n.config.days?.trim() ? Number(f('days')) : null; const t = a.task({ title: f('title').slice(0, 200), notes: f('notes').slice(0, 2000), priority: n.config.priority || 'medium', days: days !== null && Number.isFinite(days) ? days : null }); this.d.hub.made('task', String(t.id), r.flowId, r.depth + 1); return done('out', t, f('title')) }
        case 'note': { if (r.test) return would(`write the note “${f('title')}”`); const t = a.note({ title: f('title').slice(0, 200), body: f('body').slice(0, 50_000) }); this.d.hub.made('note', String(t.id), r.flowId, r.depth + 1); return done('out', t, f('title')) }
        case 'memory': { if (r.test) return would(`suggest remembering “${f('text')}”`); const m = await a.memory(f('text').slice(0, 1000)); if (m.id) this.d.hub.made('memory', String(m.id), r.flowId, r.depth + 1); return done('out', { id: m.id, text: m.note }, f('text')) }
        case 'research': { const rid = Number(f('report')); if (r.test) return would('save the report as a research project'); return done('out', { ...a.research(rid) }, String(rid)) }
        case 'report': { if (r.test) return would(`write the report “${f('title')}”`); return done('out', { ...a.report(f('title').slice(0, 200), JSON.stringify(r.event.data)) }, f('title')) }
        case 'ai': {
          if (r.test) return would('ask the AI (not asked, so it costs nothing)')
          const used = (this.db.prepare("SELECT count(*) AS n FROM ops_steps s JOIN ops_runs r ON r.id = s.run_id WHERE s.output LIKE '{\"ai\":true%' AND s.started_at >= ?").get(new Date(this.now().getFullYear(), this.now().getMonth(), this.now().getDate()).toISOString()) as { n: number }).n
          if (used >= AI_PER_DAY) throw new Error(`Workflows may ask the AI ${AI_PER_DAY} times a day, and that is used up.`)
          const p = f('prompt').slice(0, 24_000)
          return done('out', { ai: true, text: await a.ai(p, ctl.signal) }, p)
        }
        case 'mission': {
          const o = f('objective').slice(0, 4000)
          if (r.test) return would(`create the mission “${o.slice(0, 100)}”`)
          if (!approved) return ask('Give the agents this mission?', `${o}\n\nIt uses AI credit. You can stop it in Agent Workforce.`)
          return done('out', { ...a.mission(o) }, o)
        }
        case 'tool': {
          const input = F.fillJson(n.config.input, s)
          const c = await a.toolCheck(n.config.tool, input)
          if (c.allow === 'no') throw new Error(c.why)
          if (r.test && c.allow === 'ask') return would(`ask you, then: ${c.title}`)
          if (c.allow === 'ask' && !approved) return ask(c.title, c.detail || JSON.stringify(input))
          const out = await a.tool(n.config.tool, input, approved, ctl.signal)
          if (!out.ok) throw new Error(out.text.slice(0, 400))
          return done('out', { text: out.text }, JSON.stringify(input))
        }
      }
    } catch (e) {
      const msg = redact(e instanceof Error ? e.message : String(e)).slice(0, 600)
      if (this.getRun(r.id).status === 'cancelled') return
      if (tries < Math.min(3, n.retries ?? 0) && !approved) this.put(r.id, n.id, { status: 'retrying', attempts: tries + 1, error: msg, wake_at: new Date(+this.now() + 15_000 * 2 ** tries).toISOString() })
      else this.put(r.id, n.id, { status: 'failed', attempts: tries + 1, error: msg, finished_at: this.iso() })
    }
  }
  prune(): void { this.db.prepare("DELETE FROM ops_runs WHERE status NOT IN ('running', 'waiting') AND started_at < ?").run(new Date(+this.now() - 90 * 86400_000).toISOString()) }
}
