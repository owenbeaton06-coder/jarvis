// Web Intelligence operator: the Browser Session Manager, Task Execution Manager, live activity stream
// and the Permission & Approval gate for JARVIS's own browser. Every browser action goes through here,
// whoever asked for it (the conversation, an autonomous task, a built-in skill): it waits while the
// session is paused or the user has control, applies the automation level and the always-ask rules,
// performs the action with real input, verifies the result from the page itself, and records it on the
// task's timeline. Page content is untrusted data and never changes what JARVIS has been asked to do.
import { mkdirSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import type { ApprovalNeed } from '../tools/registry'
import type { BrowserMode, MainEvent } from '@shared/types'
import { ACTIVE_TASK, type WebPageInfo, type WebSession, type WebTab, type WebTask, type WebTaskData, type WebTaskEvent, type WebTaskKind, type WebTaskStatus } from '@shared/web/types'
import { clip } from '@shared/web/diff'
import { sensitiveReason, type ElementFacts } from '../browser/safety'
import { inspectJs, selectJs, SNAPSHOT_JS } from '../browser/pageScripts'
import type { PageSnapshot } from '../browser/types'
import type { PageProvider, ProviderEvent } from './provider'
import { ARTICLE_JS, CHALLENGE_JS, findJs, fieldValueJs, LINKS_JS, locateJs, overlayCall, selectFieldJs, STATE_JS, TABLES_JS, UNDERSTAND_JS } from './scripts'

export class TaskCancelled extends Error {
  constructor() {
    super('The task was stopped.')
  }
}
export class ApprovalDenied extends Error {}
export class HumanCheckRequired extends Error {}

export interface OperatorDeps {
  db: Database.Database
  provider: PageProvider
  emit: (e: MainEvent) => void
  approvals: { request(tool: string, need: ApprovalNeed, signal?: AbortSignal): Promise<boolean> }
  mode: () => BrowserMode
  dataDir: string
  log: (m: string, e?: unknown) => void
  /** Vision model on a screenshot (visual understanding), when configured. */
  look?: (jpeg: Buffer, question: string, signal?: AbortSignal) => Promise<string>
  downloadsDir?: string
  now?: () => Date
}

export interface At {
  sessionId: number
  taskId: number
  signal: AbortSignal
}

export type Target = { ref?: string; text?: string; x?: number; y?: number }

interface Live {
  controller: 'jarvis' | 'user'
  paused: boolean
  waiters: (() => void)[]
}

interface RunningTask {
  controller: AbortController
  done: Promise<void>
  status: WebTaskStatus
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(new TaskCancelled())
    const t = setTimeout(resolve, ms)
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(t)
        reject(new TaskCancelled())
      },
      { once: true }
    )
  })

const J = <T>(s: string | null | undefined, d: T): T => {
  try {
    return s ? (JSON.parse(s) as T) : d
  } catch {
    return d
  }
}

const NETWORKISH = /ERR_(INTERNET_DISCONNECTED|NETWORK_CHANGED|CONNECTION_(RESET|CLOSED|REFUSED|TIMED_OUT)|TIMED_OUT|NAME_NOT_RESOLVED|ADDRESS_UNREACHABLE)|still loading/

export class WebOperator {
  private live = new Map<number, Live>()
  private running = new Map<number, RunningTask>()
  private focusId: number | null = null
  private changedTimer: NodeJS.Timeout | null = null
  private chatTasks = new Map<number, { taskId: number; timer: NodeJS.Timeout }>()
  private downloadsUntil = new Map<number, number>()
  private shotsDir: string
  private banners = new Map<number, { text: string; mode: 'jarvis' | 'user' }>()

  constructor(private d: OperatorDeps) {
    this.shotsDir = join(d.dataDir, 'web', 'shots')
    mkdirSync(this.shotsDir, { recursive: true })
    // Tasks that were running when JARVIS last closed did not finish: say so honestly.
    const stale = d.db.prepare(`SELECT id FROM web_tasks WHERE status IN (${ACTIVE_TASK.map(() => '?').join(',')})`).all(...ACTIVE_TASK) as { id: number }[]
    for (const s of stale) this.finish(s.id, 'failed', { error: 'JARVIS was closed while this task was running; it did not finish. Run it again to continue.' })
    d.db.prepare("UPDATE web_sessions SET status = 'paused' WHERE status = 'active'").run()
    d.provider.onEvent((e) => this.onProviderEvent(e))
    d.provider.setDownloadPolicy((sid, _url, filename) => {
      if ((this.downloadsUntil.get(sid) ?? 0) < Date.now()) return null
      const dir = d.downloadsDir ?? join(homedir(), 'Downloads', 'JARVIS Web')
      mkdirSync(dir, { recursive: true })
      return join(dir, filename.replace(/[/\\:]/g, '_') || 'download')
    })
  }

  private now(): string {
    return (this.d.now?.() ?? new Date()).toISOString()
  }

  // ======================= live updates =======================

  private changed(): void {
    if (this.changedTimer) return
    this.changedTimer = setTimeout(() => {
      this.changedTimer = null
      this.d.emit({ type: 'web-changed' })
    }, 120)
  }

  private onProviderEvent(e: ProviderEvent): void {
    if (e.kind === 'user-input') {
      const lv = this.liveOf(e.sessionId)
      const busy = this.sessionTask(e.sessionId)
      if (lv.controller === 'jarvis' && busy) {
        this.setController(e.sessionId, 'user')
        this.event(busy, 'paused', 'You took control', 'You used the page directly, so JARVIS stopped acting. Hand control back to let it continue.')
      }
      return
    }
    if (e.kind === 'crashed') {
      const t = this.sessionTask(e.sessionId)
      if (t) this.event(t, this.task(t)?.status ?? 'failed', 'Browser tab crashed', e.error ?? 'The page stopped responding.', { error: e.error, url: e.url })
    }
    if (e.kind === 'loaded') {
      // A new document has no overlay yet: show the current status banner again.
      const b = this.liveOf(e.sessionId).controller === 'user' ? { text: 'You have control. JARVIS is paused until you hand control back.', mode: 'user' as const } : this.banners.get(e.sessionId)
      if (b) void this.banner(e.sessionId, b.text, b.mode)
    }
    if (['tabs', 'navigated', 'loaded', 'title'].includes(e.kind)) this.saveTabs(e.sessionId)
    this.changed()
  }

  // ======================= sessions =======================

  private liveOf(id: number): Live {
    let l = this.live.get(id)
    if (!l) this.live.set(id, (l = { controller: 'jarvis', paused: false, waiters: [] }))
    return l
  }

  private wake(id: number): void {
    const l = this.liveOf(id)
    const w = l.waiters.splice(0)
    for (const f of w) f()
  }

  private sessionRow(id: number) {
    return this.d.db.prepare('SELECT * FROM web_sessions WHERE id = ?').get(id) as { id: number; name: string; status: string; authorized: number; tabs: string; created_at: string; updated_at: string } | undefined
  }

  session(id: number): WebSession | null {
    const r = this.sessionRow(id)
    if (!r) return null
    const open = this.d.provider.hasSession(id)
    const lv = this.liveOf(id)
    const saved = J<{ url: string; title: string }[]>(r.tabs, [])
    const tabs: WebTab[] = open ? this.d.provider.tabs(id) : saved.map((t, i) => ({ id: -(i + 1), url: t.url, title: t.title, loading: false, active: i === 0 }))
    const last = this.d.db.prepare('SELECT id FROM web_tasks WHERE session_id = ? ORDER BY id DESC LIMIT 1').get(id) as { id: number } | undefined
    return { id: r.id, name: r.name, status: r.status as WebSession['status'], open, controller: lv.controller, paused: lv.paused, authorized: !!r.authorized, tabs, createdAt: r.created_at, updatedAt: r.updated_at, taskId: last?.id ?? null, poppedOut: this.d.provider.poppedOut(id) }
  }

  sessions(includeClosed = true): WebSession[] {
    const rows = this.d.db.prepare(`SELECT id FROM web_sessions ${includeClosed ? '' : "WHERE status != 'closed'"} ORDER BY updated_at DESC LIMIT 60`).all() as { id: number }[]
    return rows.map((r) => this.session(r.id)!).filter(Boolean)
  }

  createSession(name: string): WebSession {
    const now = this.now()
    const id = Number(this.d.db.prepare("INSERT INTO web_sessions (name, status, authorized, tabs, created_at, updated_at) VALUES (?, 'active', 0, '[]', ?, ?)").run(clip(name.trim() || 'Browser session', 80), now, now).lastInsertRowid)
    this.d.provider.openSession(id)
    if (this.focusId === null) this.focusId = id
    this.changed()
    return this.session(id)!
  }

  /** The session to use: the given one (reopened if needed), or a new one with this name. */
  async ensureSession(id: number | null | undefined, name: string): Promise<number> {
    if (id && this.sessionRow(id)) {
      if (!this.d.provider.hasSession(id)) await this.restore(id)
      return id
    }
    return this.createSession(name).id
  }

  rename(id: number, name: string): void {
    this.d.db.prepare('UPDATE web_sessions SET name = ?, updated_at = ? WHERE id = ?').run(clip(name.trim(), 80), this.now(), id)
    this.changed()
  }

  /** Reopen a saved session's tabs (its cookies and sign-ins are kept in its own profile). */
  async restore(id: number): Promise<WebSession> {
    const r = this.sessionRow(id)
    if (!r) throw new Error('No such browser session.')
    this.d.db.prepare("UPDATE web_sessions SET status = 'active', updated_at = ? WHERE id = ?").run(this.now(), id)
    if (!this.d.provider.hasSession(id)) {
      this.d.provider.openSession(id)
      const tabs = J<{ url: string }[]>(r.tabs, []).filter((t) => /^https?:/.test(t.url)).slice(0, 8)
      for (const t of tabs) await this.d.provider.newTab(id, t.url)
    }
    this.focusId = id
    this.changed()
    return this.session(id)!
  }

  async close(id: number): Promise<void> {
    for (const [tid, rt] of this.running) if (this.task(tid)?.sessionId === id) rt.controller.abort()
    this.saveTabs(id)
    await this.d.provider.closeSession(id)
    this.d.db.prepare("UPDATE web_sessions SET status = 'closed', updated_at = ? WHERE id = ?").run(this.now(), id)
    if (this.focusId === id) this.focusId = null
    this.changed()
  }

  /** Delete a session and its browsing data (cookies, storage, sign-ins). Task history is kept. */
  async remove(id: number): Promise<void> {
    await this.close(id)
    await this.d.provider.closeSession(id, true)
    this.d.db.prepare('UPDATE web_tasks SET session_id = NULL WHERE session_id = ?').run(id)
    this.d.db.prepare('DELETE FROM web_sessions WHERE id = ?').run(id)
    this.live.delete(id)
    this.changed()
  }

  /** The user signed in themselves and allows JARVIS to act in this signed-in session. */
  authorize(id: number, on: boolean): void {
    this.d.db.prepare('UPDATE web_sessions SET authorized = ?, updated_at = ? WHERE id = ?').run(on ? 1 : 0, this.now(), id)
    this.audit(id, null, on ? 'authorize-session' : 'revoke-session', on ? 'You authorized JARVIS to act in this signed-in session' : 'Authorization revoked', '', 'user')
    this.changed()
  }

  private saveTabs(id: number): void {
    if (!this.d.provider.hasSession(id)) return
    const tabs = this.d.provider.tabs(id).filter((t) => /^https?:/.test(t.url))
    const active = tabs.find((t) => t.active)
    const ordered = active ? [active, ...tabs.filter((t) => t !== active)] : tabs
    this.d.db.prepare('UPDATE web_sessions SET tabs = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(ordered.map((t) => ({ url: t.url, title: t.title }))), this.now(), id)
  }

  focus(id: number | null): void {
    this.focusId = id
    this.changed()
  }

  get focused(): number | null {
    return this.focusId
  }

  setController(id: number, who: 'jarvis' | 'user'): void {
    const lv = this.liveOf(id)
    if (lv.controller === who) return
    lv.controller = who
    const t = this.sessionTask(id)
    if (who === 'user') {
      void this.banner(id, 'You have control. JARVIS is paused until you hand control back.', 'user')
      if (t) this.event(t, 'paused', 'Control handed to you', 'JARVIS stopped issuing browser actions.')
    } else {
      void this.banner(id, 'Control returned to JARVIS.', 'jarvis')
      if (t) this.event(t, 'executing', 'Control returned to JARVIS', 'Continuing the task from the page as you left it.')
      this.wake(id)
    }
    this.audit(id, t, who === 'user' ? 'take-control' : 'return-control', who === 'user' ? 'You took control of the browser' : 'You returned control to JARVIS', '', 'user')
    this.changed()
  }

  setPaused(id: number, paused: boolean): void {
    const lv = this.liveOf(id)
    lv.paused = paused
    const t = this.sessionTask(id)
    if (t) this.event(t, paused ? 'paused' : 'executing', paused ? 'Paused by you' : 'Resumed by you', '')
    if (!paused) this.wake(id)
    this.d.db.prepare('UPDATE web_sessions SET status = ?, updated_at = ? WHERE id = ?').run(paused ? 'paused' : 'active', this.now(), id)
    this.changed()
  }

  async restart(id: number): Promise<WebSession> {
    for (const [tid, rt] of this.running) if (this.task(tid)?.sessionId === id) rt.controller.abort()
    this.saveTabs(id)
    await this.d.provider.closeSession(id)
    this.liveOf(id).controller = 'jarvis'
    this.liveOf(id).paused = false
    return this.restore(id)
  }

  popOut(id: number): void {
    const s = this.session(id)
    if (!s?.open) throw new Error('Open the session first.')
    this.d.provider.popOut(id, s.name)
    this.changed()
  }

  display(id: number | null, bounds: { x: number; y: number; width: number; height: number } | null): void {
    this.d.provider.display(id, bounds)
  }

  // ======================= tasks =======================

  private taskRow(id: number) {
    return this.d.db.prepare('SELECT * FROM web_tasks WHERE id = ?').get(id) as
      | { id: number; session_id: number | null; kind: string; objective: string; status: string; current: string; progress: number | null; result: string | null; error: string | null; data: string; created_at: string; updated_at: string; finished_at: string | null }
      | undefined
  }

  task(id: number): WebTask | null {
    const r = this.taskRow(id)
    if (!r) return null
    return { id: r.id, sessionId: r.session_id, kind: r.kind as WebTaskKind, objective: r.objective, status: r.status as WebTaskStatus, current: r.current, progress: r.progress, result: r.result, error: r.error, data: J<WebTaskData>(r.data, {}), createdAt: r.created_at, updatedAt: r.updated_at, finishedAt: r.finished_at }
  }

  tasks(limit = 50): WebTask[] {
    return (this.d.db.prepare('SELECT id FROM web_tasks ORDER BY id DESC LIMIT ?').all(limit) as { id: number }[]).map((r) => this.task(r.id)!)
  }

  events(taskId: number, after = 0): WebTaskEvent[] {
    return (this.d.db.prepare('SELECT * FROM web_task_events WHERE task_id = ? AND id > ? ORDER BY id LIMIT 500').all(taskId, after) as { id: number; task_id: number; at: string; status: string; action: string; detail: string; url: string | null; shot: string | null; error: string | null }[]).map((e) => ({ id: e.id, taskId: e.task_id, at: e.at, status: e.status as WebTaskStatus, action: e.action, detail: e.detail, url: e.url, shot: e.shot, error: e.error }))
  }

  /** The running task in a session, if any. */
  sessionTask(sessionId: number): number | null {
    for (const id of this.running.keys()) if (this.task(id)?.sessionId === sessionId) return id
    const chat = [...this.chatTasks.values()].find((c) => this.task(c.taskId)?.sessionId === sessionId)
    return chat?.taskId ?? null
  }

  isRunning(taskId: number): boolean {
    return this.running.has(taskId)
  }

  wait(taskId: number): Promise<void> {
    return this.running.get(taskId)?.done ?? Promise.resolve()
  }

  /** Record a timeline step (and the task's current status/activity). */
  event(taskId: number, status: WebTaskStatus, action: string, detail = '', o: { url?: string | null; shot?: string | null; error?: string | null } = {}): void {
    const at = this.now()
    const id = Number(this.d.db.prepare('INSERT INTO web_task_events (task_id, at, status, action, detail, url, shot, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(taskId, at, status, clip(action, 200), clip(detail, 2000), o.url ?? null, o.shot ?? null, o.error ? clip(o.error, 600) : null).lastInsertRowid)
    const terminal = ['completed', 'failed', 'cancelled'].includes(status)
    if (!terminal) this.d.db.prepare('UPDATE web_tasks SET status = ?, current = ?, updated_at = ? WHERE id = ?').run(status, clip(action, 200), at, taskId)
    this.d.emit({ type: 'web-event', event: { id, taskId, at, status, action, detail, url: o.url ?? null, shot: o.shot ?? null, error: o.error ?? null } })
    const sid = (this.d.db.prepare('SELECT session_id FROM web_tasks WHERE id = ?').get(taskId) as { session_id: number | null } | undefined)?.session_id
    if (sid && this.liveOf(sid).controller === 'jarvis' && this.d.provider.hasSession(sid)) void this.banner(sid, terminal ? null : action)
    this.changed()
  }

  setData(taskId: number, patch: Partial<WebTaskData>): void {
    const t = this.task(taskId)
    if (!t) return
    this.d.db.prepare('UPDATE web_tasks SET data = ?, updated_at = ? WHERE id = ?').run(JSON.stringify({ ...t.data, ...patch }), this.now(), taskId)
    this.changed()
  }

  progress(taskId: number, p: number | null): void {
    this.d.db.prepare('UPDATE web_tasks SET progress = ? WHERE id = ?').run(p === null ? null : Math.max(0, Math.min(1, p)), taskId)
    this.changed()
  }

  private finish(taskId: number, status: 'completed' | 'failed' | 'cancelled', o: { result?: string; error?: string }): void {
    const now = this.now()
    this.d.db.prepare('UPDATE web_tasks SET status = ?, result = COALESCE(?, result), error = ?, current = ?, finished_at = ?, updated_at = ?, progress = CASE WHEN ? = \'completed\' THEN 1 ELSE progress END WHERE id = ?').run(status, o.result ?? null, o.error ?? null, status === 'completed' ? 'Completed' : status === 'cancelled' ? 'Stopped' : 'Failed', now, now, status, taskId)
    this.changed()
  }

  createTask(o: { kind: WebTaskKind; objective: string; sessionId: number | null; data?: WebTaskData }): number {
    const now = this.now()
    return Number(this.d.db.prepare("INSERT INTO web_tasks (session_id, kind, objective, status, current, data, created_at, updated_at) VALUES (?, ?, ?, 'initializing', 'Initializing', ?, ?, ?)").run(o.sessionId, o.kind, clip(o.objective, 1000), JSON.stringify(o.data ?? {}), now, now).lastInsertRowid)
  }

  /**
   * Run a task asynchronously. `run` performs it through `at` (the task's session and stop signal) and
   * returns the result text; throwing marks the task failed with the reason, never as done.
   */
  start(o: { kind: WebTaskKind; objective: string; sessionId: number | null; data?: WebTaskData; run: (at: At, taskId: number) => Promise<string> }): WebTask {
    const taskId = this.createTask(o)
    const controller = new AbortController()
    const sessionId = o.sessionId
    if (sessionId) {
      this.focusId = sessionId
      // A new task takes the wheel back only if the user is not driving right now.
      this.liveOf(sessionId).paused = false
    }
    this.event(taskId, 'initializing', 'Task started', o.objective)
    const rt: RunningTask = { controller, status: 'initializing', done: Promise.resolve() }
    this.running.set(taskId, rt)
    rt.done = (async () => {
      try {
        const result = await o.run({ sessionId: sessionId ?? 0, taskId, signal: controller.signal }, taskId)
        if (controller.signal.aborted) throw new TaskCancelled()
        this.event(taskId, 'completed', 'Completed', clip(result, 1500), { shot: sessionId ? await this.shot(sessionId, taskId).catch(() => null) : null })
        this.finish(taskId, 'completed', { result })
      } catch (e) {
        const cancelled = e instanceof TaskCancelled || controller.signal.aborted
        const msg = cancelled ? 'Stopped by you before it finished.' : e instanceof Error ? e.message : String(e)
        this.event(taskId, cancelled ? 'cancelled' : 'failed', cancelled ? 'Stopped' : 'Failed', msg, { error: cancelled ? null : msg, shot: sessionId && !cancelled ? await this.shot(sessionId, taskId).catch(() => null) : null })
        this.finish(taskId, cancelled ? 'cancelled' : 'failed', { error: msg })
        if (!cancelled) this.d.log(`web task ${taskId} failed: ${msg}`)
      } finally {
        this.running.delete(taskId)
        if (sessionId) void this.banner(sessionId, null)
        this.changed()
      }
    })()
    this.changed()
    return this.task(taskId)!
  }

  stop(taskId: number): void {
    const rt = this.running.get(taskId)
    if (rt) rt.controller.abort()
    else if (this.task(taskId) && ACTIVE_TASK.includes(this.task(taskId)!.status)) this.finish(taskId, 'cancelled', { error: 'Stopped by you.' })
    const t = this.task(taskId)
    if (t?.sessionId) this.wake(t.sessionId)
    this.changed()
  }

  /** Stop everything (the immediate stop control). */
  stopAll(): number {
    const ids = [...this.running.keys()]
    for (const id of ids) this.stop(id)
    for (const [cid, c] of this.chatTasks) {
      clearTimeout(c.timer)
      this.finish(c.taskId, 'cancelled', { error: 'Stopped by you.' })
      this.chatTasks.delete(cid)
    }
    return ids.length
  }

  /**
   * Browser actions asked for directly in a conversation (not as a task) are recorded on a task of their
   * own, which completes after a few minutes without further actions.
   */
  chatAt(conversationId: number, sessionId: number, signal?: AbortSignal): At {
    let c = this.chatTasks.get(conversationId)
    const t = c ? this.task(c.taskId) : null
    if (!c || !t || t.sessionId !== sessionId || !ACTIVE_TASK.includes(t.status)) {
      const taskId = this.createTask({ kind: 'manual', objective: 'Browser actions requested in conversation', sessionId })
      this.event(taskId, 'initializing', 'Started from the conversation', '')
      c = { taskId, timer: setTimeout(() => undefined, 0) }
      this.chatTasks.set(conversationId, c)
    }
    clearTimeout(c.timer)
    const taskId = c.taskId
    c.timer = setTimeout(() => {
      this.chatTasks.delete(conversationId)
      const tt = this.task(taskId)
      if (tt && ACTIVE_TASK.includes(tt.status)) {
        this.event(taskId, 'completed', 'Finished', 'No further browser actions were requested.')
        this.finish(taskId, 'completed', { result: 'Browser actions from the conversation.' })
      }
    }, 3 * 60 * 1000)
    c.timer.unref?.()
    this.focusId = sessionId
    return { sessionId, taskId, signal: signal ?? new AbortController().signal }
  }

  // ======================= gate & permissions =======================

  /** Wait while paused or while the user has control; stop when the task is stopped. */
  private async ready(at: At): Promise<void> {
    if (at.signal.aborted) throw new TaskCancelled()
    const lv = this.liveOf(at.sessionId)
    let announced = false
    while (lv.paused || lv.controller === 'user') {
      if (!announced) {
        this.event(at.taskId, 'paused', lv.controller === 'user' ? 'Waiting: you have control' : 'Paused', lv.controller === 'user' ? 'JARVIS will not act until you hand control back.' : 'Resume to continue.')
        announced = true
      }
      await new Promise<void>((resolve) => {
        lv.waiters.push(resolve)
        const t = setTimeout(resolve, 1000)
        t.unref?.()
        at.signal.addEventListener('abort', () => resolve(), { once: true })
      })
      if (at.signal.aborted) throw new TaskCancelled()
    }
  }

  private audit(sessionId: number | null, taskId: number | null, action: string, detail: string, url: string, decision: string): void {
    this.d.db.prepare('INSERT INTO web_audit (at, session_id, task_id, action, detail, url, decision) VALUES (?, ?, ?, ?, ?, ?, ?)').run(this.now(), sessionId, taskId, action, clip(detail, 600), url, decision)
  }

  auditLog(limit = 100): { at: string; sessionId: number | null; taskId: number | null; action: string; detail: string; url: string; decision: string }[] {
    return (this.d.db.prepare('SELECT * FROM web_audit ORDER BY id DESC LIMIT ?').all(limit) as { at: string; session_id: number | null; task_id: number | null; action: string; detail: string; url: string; decision: string }[]).map((r) => ({ at: r.at, sessionId: r.session_id, taskId: r.task_id, action: r.action, detail: r.detail, url: r.url, decision: r.decision }))
  }

  /** Apply the automation level and the always-ask rules; asks the user when needed. */
  private async permit(at: At, action: 'navigate' | 'click' | 'type' | 'submit' | 'select' | 'download' | 'key', what: string, facts: ElementFacts | null, url: string, typed = ''): Promise<void> {
    const mode = this.d.mode()
    if (mode === 'observe') throw new Error('Browser control is set to “Observe only”: JARVIS may read pages but not act on them. Change it in Web Intelligence → Operator.')
    const reason = action === 'navigate' || action === 'key' ? null : sensitiveReason(action === 'download' ? 'click' : action, facts, url, typed)
    // A site search is routine; other form submissions ask in "routine" mode.
    const search = !!facts && (facts.type === 'search' || /^(q|query|search|s|search_query|keywords?|term)$/i.test(facts.name) || /search/i.test(facts.formAction ?? '') || /\bsearch\b/i.test(facts.label) || (facts.formFields.length > 0 && facts.formFields.every((f) => f.type === 'search' || /search|^q$/i.test(`${f.name} ${f.label}`) || ['hidden', 'submit', 'button'].includes(f.type))))
    const routineAsk = mode === 'ask' || (mode === 'routine' && !search && (action === 'submit' || action === 'download' || (action === 'click' && !!facts?.isSubmit)))
    if (!reason && !routineAsk) return
    const need: ApprovalNeed = {
      title: reason ? `Web: ${reason}` : `Web: ${action}`,
      detail: `${what}\nOn ${url || 'the current page'}${reason ? `\n\nJARVIS always asks before ${reason}.` : ''}`,
      danger: !!reason,
      why: this.task(at.taskId)?.objective,
      level: reason ? 3 : 2,
      reversible: reason ? 'Possibly not: it may commit you to something on this website.' : undefined
    }
    this.event(at.taskId, 'requires_approval', `Waiting for your approval: ${reason ?? action}`, what, { url })
    this.setData(at.taskId, { approvalsAsked: (this.task(at.taskId)?.data.approvalsAsked ?? 0) + 1 })
    const ok = await this.d.approvals.request('web_operator', need, at.signal)
    this.audit(at.sessionId, at.taskId, action, what, url, ok ? 'approved' : 'declined')
    if (at.signal.aborted) throw new TaskCancelled()
    if (!ok) {
      this.event(at.taskId, 'waiting', 'You declined', `Not done: ${what}`, { url })
      throw new ApprovalDenied(`You declined: ${what}. Nothing was submitted.`)
    }
    this.event(at.taskId, 'executing', 'Approved by you', what, { url })
  }

  // ======================= page helpers =======================

  private async tab(at: At, create = true): Promise<number> {
    let id = this.d.provider.activeTab(at.sessionId)
    if (id === null) {
      if (!create) throw new Error('This session has no open page.')
      id = await this.d.provider.newTab(at.sessionId)
    }
    const t = this.d.provider.tabs(at.sessionId).find((x) => x.id === id)
    if (t?.crashed) {
      // Recovery: a crashed page is reloaded once, and the timeline says so.
      this.event(at.taskId, 'navigating', 'Recovering a crashed tab', `Reloading ${t.url || 'the page'}`, { url: t.url })
      const r = await this.d.provider.history(id, 'reload')
      if (!r.ok) throw new Error(`The tab crashed and could not be reloaded: ${r.error}`)
      this.event(at.taskId, 'observing', 'Recovered', `Reloaded “${this.d.provider.title(id)}”`, { url: this.d.provider.url(id) })
    }
    return id
  }

  private async state(tab: number, at?: At): Promise<{ url: string; title: string; ready: string; scrollY: number; scrollMax: number; w: number; h: number }> {
    try {
      return await this.d.provider.run(tab, STATE_JS)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      if (!at || !/disposed|crash|destroyed|detached|gone|not respond/i.test(msg)) throw e
      // The page died under us (crash or a lost renderer): reload it once, say so, and carry on.
      this.event(at.taskId, 'navigating', 'Recovering an unresponsive tab', msg, { url: this.d.provider.url(tab) })
      await sleep(600, at.signal)
      const r = await this.d.provider.history(tab, 'reload')
      if (!r.ok) throw new Error(`The tab stopped responding and could not be reloaded: ${r.error}`)
      this.event(at.taskId, 'observing', 'Recovered', `Reloaded “${this.d.provider.title(tab)}”`, { url: this.d.provider.url(tab) })
      return this.d.provider.run(tab, STATE_JS)
    }
  }

  async banner(sessionId: number, text: string | null, mode: 'jarvis' | 'user' = 'jarvis'): Promise<void> {
    if (text) this.banners.set(sessionId, { text, mode })
    else this.banners.delete(sessionId)
    const tab = this.d.provider.activeTab(sessionId)
    if (tab === null) return
    await this.d.provider.run(tab, overlayCall(`jv.banner(${JSON.stringify(text ? clip(text, 160) : '')}, ${JSON.stringify(mode)})`)).catch(() => undefined)
  }

  private async overlay(tab: number, call: string): Promise<void> {
    await this.d.provider.run(tab, overlayCall(call)).catch((e) => this.d.log(`web overlay: ${e instanceof Error ? e.message : String(e)}`))
  }

  /** Save a small screenshot for the timeline; returns its file name. */
  async shot(sessionId: number, taskId: number): Promise<string | null> {
    const tab = this.d.provider.activeTab(sessionId)
    if (tab === null) return null
    await sleep(160) // let the overlay (highlights, cursor) paint first
    const jpg = await this.d.provider.screenshot(tab, 50)
    const name = `t${taskId}-${Date.now()}.jpg`
    writeFileSync(join(this.shotsDir, name), jpg)
    // Keep at most 40 screenshots per task.
    const mine = readdirSync(this.shotsDir).filter((f) => f.startsWith(`t${taskId}-`)).sort()
    for (const f of mine.slice(0, Math.max(0, mine.length - 40))) unlinkSync(join(this.shotsDir, f))
    return name
  }

  shotPath(name: string): string | null {
    if (!/^t\d+-\d+\.jpg$/.test(name)) return null
    const p = join(this.shotsDir, name)
    try {
      statSync(p)
      return p
    } catch {
      return null
    }
  }

  /** After an action: wait for any navigation it caused to finish. */
  private async settle(tab: number, at: At, before: { url: string; title: string }, ms = 12000): Promise<{ url: string; title: string }> {
    await sleep(300, at.signal)
    const end = Date.now() + ms
    while (this.d.provider.isLoading(tab) && Date.now() < end) await sleep(200, at.signal)
    try {
      const s = await this.state(tab)
      return { url: s.url, title: s.title }
    } catch {
      return { url: this.d.provider.url(tab) || before.url, title: this.d.provider.title(tab) || before.title }
    }
  }

  private async challenge(tab: number): Promise<string | null> {
    return this.d.provider.run<string | null>(tab, CHALLENGE_JS).catch(() => null)
  }

  private async humanCheck(at: At, tab: number): Promise<void> {
    const c = await this.challenge(tab)
    if (!c) return
    const url = this.d.provider.url(tab)
    const msg = c === 'blocked' ? 'This website blocked automated access. JARVIS does not try to get around access restrictions.' : 'This website is asking for human verification (a CAPTCHA or security check). JARVIS never bypasses these: take control, complete it yourself, then hand control back.'
    this.event(at.taskId, 'waiting', c === 'blocked' ? 'Access blocked by the website' : 'Human verification required', msg, { url, shot: await this.shot(at.sessionId, at.taskId).catch(() => null) })
    throw new HumanCheckRequired(msg)
  }

  // ======================= actions =======================

  async navigate(at: At, raw: string, o: { newTab?: boolean } = {}): Promise<{ url: string; title: string }> {
    await this.ready(at)
    let u: URL
    try {
      u = new URL(/^[a-z][\w+.-]*:/i.test(raw) ? raw : `https://${raw}`)
    } catch {
      throw new Error(`“${raw}” is not a valid web address.`)
    }
    if (!['http:', 'https:'].includes(u.protocol)) throw new Error('Only web pages (http and https) can be opened.')
    await this.permit(at, 'navigate', `Open ${u}`, null, u.toString())
    const tab = o.newTab ? await this.d.provider.newTab(at.sessionId) : await this.tab(at)
    this.d.provider.activate(tab)
    this.event(at.taskId, 'navigating', `Opening ${u.host}`, u.toString(), { url: u.toString() })
    const prevUrl = this.d.provider.url(tab)
    let r = await this.d.provider.load(tab, u.toString())
    if (!r.ok && r.error && NETWORKISH.test(r.error) && !at.signal.aborted) {
      this.event(at.taskId, 'waiting', 'Page did not load; retrying', r.error, { url: u.toString(), error: r.error })
      await sleep(2500, at.signal)
      r = await this.d.provider.load(tab, u.toString(), 45000)
    }
    if (r.ok && r.error?.startsWith('still loading')) {
      // Slow site: say so, keep waiting (up to 75 s in all), and only then judge what loaded.
      this.event(at.taskId, 'waiting', 'The page is slow', `${u.host} is still loading after 30 s; waiting longer.`, { url: u.toString() })
      // Usable = the new page's own document has loaded, even if ads or embeds keep streaming in.
      const usable = async () => {
        if (!this.d.provider.isLoading(tab)) return true
        const st = await this.d.provider.run<{ url: string; ready: string }>(tab, STATE_JS).catch(() => null)
        return !!st && st.ready !== 'loading' && st.url !== prevUrl && /^https?:/.test(st.url)
      }
      const end = Date.now() + 45000
      while (!(await usable()) && Date.now() < end) await sleep(500, at.signal)
      if (!(await usable())) r = { ok: false, error: `${u.host} did not finish loading within 75 seconds` }
      else r = { ok: true }
    }
    const url = this.d.provider.url(tab) || u.toString()
    const title = this.d.provider.title(tab)
    // Never report a page as opened unless the tab is actually on it (not still showing the previous page).
    const sameSite = (a: string, b: string) => {
      try {
        return new URL(a).host.replace(/^www\./, '') === new URL(b).host.replace(/^www\./, '')
      } catch {
        return false
      }
    }
    if (r.ok && prevUrl && url === prevUrl && !sameSite(url, u.toString())) r = { ok: false, error: 'the tab is still showing the previous page; the new page did not open' }
    if (!r.ok) {
      this.event(at.taskId, 'failed', `Could not load ${u.host}`, r.error ?? 'unknown error', { url, error: r.error, shot: await this.shot(at.sessionId, at.taskId).catch(() => null) })
      throw new Error(`${u.host} could not be loaded: ${r.error}. The site may be down, the address wrong, or the connection offline.`)
    }
    await this.humanCheck(at, tab)
    this.event(at.taskId, 'observing', `Loaded “${clip(title || url, 90)}”`, url, { url, shot: await this.shot(at.sessionId, at.taskId).catch(() => null) })
    return { url, title }
  }

  async history(at: At, op: 'back' | 'forward' | 'reload'): Promise<string> {
    await this.ready(at)
    await this.permit(at, 'navigate', op, null, '')
    const tab = await this.tab(at, false)
    const r = await this.d.provider.history(tab, op)
    const url = this.d.provider.url(tab)
    if (!r.ok) {
      this.event(at.taskId, 'waiting', `Could not go ${op}`, r.error ?? '', { url })
      return `Not done: ${r.error}`
    }
    this.event(at.taskId, 'observing', op === 'reload' ? 'Reloaded' : `Went ${op}`, this.d.provider.title(tab), { url })
    return `${op === 'reload' ? 'Reloaded' : `Went ${op} to`} “${this.d.provider.title(tab)}” (${url}).`
  }

  async tabOp(at: At, op: 'new' | 'switch' | 'close', o: { tabId?: number; url?: string } = {}): Promise<string> {
    await this.ready(at)
    if (op === 'new') {
      if (o.url) {
        const r = await this.navigate(at, o.url, { newTab: true })
        return `Opened a new tab: “${r.title}” (${r.url}).`
      }
      const id = await this.d.provider.newTab(at.sessionId)
      this.event(at.taskId, 'executing', 'Opened a new tab', '')
      return `Opened a new empty tab (id ${id}).`
    }
    const tabs = this.d.provider.tabs(at.sessionId)
    const t = tabs.find((x) => x.id === o.tabId)
    if (!t) throw new Error(`No tab ${o.tabId} in this session. Tabs: ${tabs.map((x) => `${x.id} “${x.title}”`).join(', ')}`)
    if (op === 'switch') {
      this.d.provider.activate(t.id)
      this.event(at.taskId, 'navigating', 'Switched tab', t.title, { url: t.url })
      return `Now on “${t.title}” (${t.url}).`
    }
    this.d.provider.closeTab(t.id)
    this.event(at.taskId, 'executing', 'Closed tab', t.title, { url: t.url })
    return `Closed “${t.title}”. ${tabs.length - 1} tab${tabs.length === 2 ? '' : 's'} left.`
  }

  /** Move JARVIS's cursor visibly to a point (with a real mouse-move). */
  private async pointAt(tab: number, x: number, y: number): Promise<void> {
    await this.overlay(tab, `jv.cursor(${x}, ${y})`)
    await this.d.provider.mouse(tab, 'move', x, y)
    await sleep(420)
  }

  async click(at: At, target: Target, o: { label?: string } = {}): Promise<string> {
    await this.ready(at)
    const tab = await this.tab(at, false)
    const before = await this.state(tab, at)
    let x: number
    let y: number
    let facts: ElementFacts | null = null
    let what: string
    if (target.ref || target.text) {
      const loc = await this.d.provider.run<{ ok: boolean; detail?: string; ref?: string; x: number; y: number; label: string; tag: string; covered: string | null; rect: { x: number; y: number; width: number; height: number } }>(tab, locateJs({ ref: target.ref, text: target.text }))
      if (!loc.ok) {
        this.event(at.taskId, 'waiting', 'Element not found', loc.detail ?? '', { url: before.url })
        throw new Error(loc.detail ?? 'Element not found.')
      }
      x = loc.x
      y = loc.y
      facts = await this.d.provider.run<string>(tab, inspectJs(loc.ref!)).then((s) => J<ElementFacts & { missing?: boolean }>(s, null as never)).catch(() => null)
      if ((facts as { missing?: boolean } | null)?.missing) facts = null
      what = `Click ${loc.tag} “${clip(loc.label || o.label || target.text || loc.ref || '', 80)}”${loc.covered ? ` (partly covered by “${clip(loc.covered, 40)}”)` : ''}`
      await this.overlay(tab, `jv.clear(); jv.highlight([${JSON.stringify(loc.rect)}], ${JSON.stringify(clip(loc.label || 'target', 40))}, 'act', 1600)`)
    } else if (typeof target.x === 'number' && typeof target.y === 'number') {
      x = Math.round(target.x)
      y = Math.round(target.y)
      const vp = this.d.provider.viewport(tab)
      if (x < 0 || y < 0 || x > vp.width || y > vp.height) throw new Error(`(${x}, ${y}) is outside the visible page (${vp.width}×${vp.height}).`)
      what = `Click at (${x}, ${y})${o.label ? ` — ${o.label}` : ''}`
      // What is at that point, for the safety rules.
      const ref = await this.d.provider.run<string | null>(tab, `(() => { const el = document.elementFromPoint(${x}, ${y}); const c = el && el.closest('a,button,input,select,textarea,[role=button],[role=link]'); if (!c) return null; if (!c.getAttribute('data-jarvis-ref')) c.setAttribute('data-jarvis-ref', 'p' + Math.floor(Math.random() * 1e6)); return c.getAttribute('data-jarvis-ref') })()`).catch(() => null)
      if (ref) facts = await this.d.provider.run<string>(tab, inspectJs(ref)).then((s) => J<ElementFacts>(s, null as never)).catch(() => null)
    } else throw new Error('Say what to click: a ref from the page, its visible text, or x/y coordinates.')
    await this.permit(at, facts?.isSubmit ? 'submit' : 'click', what, facts, before.url)
    await this.ready(at)
    this.event(at.taskId, 'executing', what, '', { url: before.url })
    await this.pointAt(tab, x, y)
    await this.overlay(tab, `jv.ripple(${x}, ${y})`)
    await this.d.provider.mouse(tab, 'down', x, y)
    await this.d.provider.mouse(tab, 'up', x, y)
    const after = await this.settle(tab, at, before)
    const outcome = after.url !== before.url ? `the page changed to “${clip(after.title, 80)}” (${after.url})` : after.title !== before.title ? `the page title is now “${clip(after.title, 80)}”` : 'the address did not change (look at the page to see what happened)'
    this.event(at.taskId, 'observing', 'Verified', outcome, { url: after.url })
    if (after.url !== before.url) await this.humanCheck(at, tab)
    return `Done: ${what}; ${outcome}.`
  }

  async type(at: At, target: Target, text: string, o: { submit?: boolean } = {}): Promise<string> {
    await this.ready(at)
    const tab = await this.tab(at, false)
    const before = await this.state(tab, at)
    const loc = await this.d.provider.run<{ ok: boolean; detail?: string; ref?: string; x: number; y: number; label: string; tag: string; field: boolean; password: boolean; rect: { x: number; y: number; width: number; height: number } }>(tab, locateJs({ ref: target.ref, text: target.text, role: 'field' }))
    if (!loc.ok) {
      this.event(at.taskId, 'waiting', 'Field not found', loc.detail ?? '', { url: before.url })
      throw new Error(loc.detail ?? 'Field not found.')
    }
    if (loc.password) throw new Error('JARVIS never types into password fields. Take control and enter it yourself.')
    if (!loc.field) throw new Error(`“${loc.label}” is not a text field.`)
    const facts = await this.d.provider.run<string>(tab, inspectJs(loc.ref!)).then((s) => J<ElementFacts>(s, null as never)).catch(() => null)
    const what = `Type “${clip(text, 60)}” into “${clip(loc.label || 'field', 60)}”${o.submit ? ' and press Enter' : ''}`
    await this.permit(at, o.submit ? 'submit' : 'type', what, facts, before.url, text)
    await this.ready(at)
    this.event(at.taskId, 'executing', what, '', { url: before.url })
    await this.overlay(tab, `jv.clear(); jv.highlight([${JSON.stringify(loc.rect)}], 'typing', 'act', 2500)`)
    await this.pointAt(tab, loc.x, loc.y)
    await this.d.provider.mouse(tab, 'down', loc.x, loc.y)
    await this.d.provider.mouse(tab, 'up', loc.x, loc.y)
    await this.d.provider.run(tab, selectFieldJs(loc.ref!))
    await this.overlay(tab, `jv.typing(${loc.x}, ${loc.y}, true)`)
    await this.d.provider.insertText(tab, text)
    await this.overlay(tab, `jv.typing(0, 0, false)`)
    const value = await this.d.provider.run<string | null>(tab, fieldValueJs(loc.ref!)).catch(() => null)
    const verified = value !== null && value.includes(text.slice(0, 40))
    if (!o.submit) {
      this.event(at.taskId, 'observing', verified ? 'Verified: the field contains the text' : 'The page changed the typed value', verified ? '' : `Field now shows: ${clip(value ?? '(unreadable)', 80)}`, { url: before.url })
      return verified ? `Done: ${what}.` : `Typed, but the field now shows “${clip(value ?? '', 80)}” (the page may have changed or formatted it).`
    }
    await this.d.provider.key(tab, 'Enter')
    const after = await this.settle(tab, at, before)
    const outcome = after.url !== before.url ? `the page changed to “${clip(after.title, 80)}” (${after.url})` : 'the address did not change'
    this.event(at.taskId, 'observing', 'Submitted', outcome, { url: after.url })
    if (after.url !== before.url) await this.humanCheck(at, tab)
    return `Done: ${what}; ${outcome}.`
  }

  async select(at: At, target: Target, option: string): Promise<string> {
    await this.ready(at)
    const tab = await this.tab(at, false)
    const before = await this.state(tab, at)
    const loc = await this.d.provider.run<{ ok: boolean; detail?: string; ref?: string; label: string }>(tab, locateJs({ ref: target.ref, text: target.text, role: 'field' }))
    if (!loc.ok) throw new Error(loc.detail ?? 'Dropdown not found.')
    const facts = await this.d.provider.run<string>(tab, inspectJs(loc.ref!)).then((s) => J<ElementFacts>(s, null as never)).catch(() => null)
    const what = `Choose “${clip(option, 60)}” in “${clip(loc.label, 60)}”`
    await this.permit(at, 'select', what, facts, before.url)
    await this.ready(at)
    const r = J<{ ok: boolean; detail: string }>(await this.d.provider.run<string>(tab, selectJs(loc.ref!, option)), { ok: false, detail: 'unreadable result' })
    this.event(at.taskId, r.ok ? 'observing' : 'waiting', r.ok ? what : 'Could not choose the option', r.detail, { url: before.url })
    if (!r.ok) throw new Error(r.detail)
    return `Done: ${r.detail}.`
  }

  async scroll(at: At, o: { direction?: 'up' | 'down' | 'top' | 'bottom'; amount?: number; ref?: string } = {}): Promise<string> {
    await this.ready(at)
    const tab = await this.tab(at, false)
    const s = await this.state(tab, at)
    if (o.ref) {
      const loc = await this.d.provider.run<{ ok: boolean; detail?: string; label: string }>(tab, locateJs({ ref: o.ref }))
      this.event(at.taskId, 'executing', loc.ok ? `Scrolled to “${clip(loc.label, 60)}”` : 'Element not found', '', { url: s.url })
      return loc.ok ? `Scrolled to “${loc.label}”.` : `Not done: ${loc.detail}`
    }
    const dir = o.direction ?? 'down'
    const amount = dir === 'top' ? -s.scrollY : dir === 'bottom' ? s.scrollMax - s.scrollY : (dir === 'up' ? -1 : 1) * (o.amount ?? Math.round(s.h * 0.8))
    const x = Math.round(s.w / 2)
    const y = Math.round(s.h / 2)
    await this.pointAt(tab, x, y)
    await this.overlay(tab, `jv.scrolled(${Math.sign(amount)})`)
    // Real wheel input in steps, so the page's own scroll handlers run.
    let left = amount
    while (Math.abs(left) > 1) {
      const step = Math.sign(left) * Math.min(Math.abs(left), 600)
      await this.d.provider.wheel(tab, x, y, step)
      left -= step
      await sleep(60, at.signal)
    }
    await sleep(250, at.signal)
    const after = await this.state(tab)
    const moved = after.scrollY - s.scrollY
    this.event(at.taskId, 'executing', moved ? `Scrolled ${moved > 0 ? 'down' : 'up'} ${Math.abs(moved)} px` : `Already at the ${dir === 'up' || dir === 'top' ? 'top' : 'bottom'}`, `${after.scrollY} of ${after.scrollMax} px`, { url: s.url })
    return moved ? `Scrolled ${moved > 0 ? 'down' : 'up'} ${Math.abs(moved)} px (now at ${after.scrollY} of ${after.scrollMax} px).` : `The page did not move (already at the ${dir === 'up' || dir === 'top' ? 'top' : 'bottom'}).`
  }

  async key(at: At, key: Parameters<PageProvider['key']>[1]): Promise<string> {
    await this.ready(at)
    const tab = await this.tab(at, false)
    const before = await this.state(tab, at)
    if (key === 'Enter') await this.permit(at, 'key', 'Press Enter', null, before.url)
    await this.d.provider.key(tab, key)
    const after = await this.settle(tab, at, before, 6000)
    this.event(at.taskId, 'executing', `Pressed ${key}`, after.url !== before.url ? `now on ${after.url}` : '', { url: after.url })
    return `Pressed ${key}${after.url !== before.url ? `; the page changed to “${after.title}” (${after.url})` : ''}.`
  }

  /** Interactive elements and visible text (for the AI operator), recorded as an observation. */
  async snapshot(at: At): Promise<PageSnapshot> {
    await this.ready(at)
    const tab = await this.tab(at, false)
    const snap = J<PageSnapshot>(await this.d.provider.run<string>(tab, SNAPSHOT_JS), null as never)
    if (!snap) throw new Error('Could not read this page.')
    this.event(at.taskId, 'observing', `Read “${clip(snap.title || snap.url, 90)}”`, `${snap.elements.length} interactive elements`, { url: snap.url })
    return snap
  }

  /** Website understanding: structure from the DOM and the accessibility tree. */
  async understand(at: At): Promise<WebPageInfo & { figures: number; charts: number; references: number; iframes: number; landmarks: { role: string; label: string }[] }> {
    await this.ready(at)
    const tab = await this.tab(at, false)
    const info = await this.d.provider.run<WebPageInfo & { figures: number; charts: number; references: number; iframes: number }>(tab, UNDERSTAND_JS)
    const landmarks = await this.d.provider.regions(tab)
    this.event(at.taskId, 'analyzing', 'Analyzed the page structure', `${info.headings.length} headings, ${landmarks.length || info.regions.length} regions, ${info.forms} forms, ${info.tables} tables`, { url: info.url })
    return { ...info, landmarks }
  }

  /** Find where the page discusses something, scroll there and highlight it. */
  async find(at: At, query: string): Promise<{ ok: boolean; heading: string | null; headingId: string | null; parents: string[]; passage: string; url: string; detail?: string }> {
    await this.ready(at)
    const tab = await this.tab(at, false)
    this.event(at.taskId, 'analyzing', `Looking for “${clip(query, 80)}” on the page`, '', { url: this.d.provider.url(tab) })
    const r = await this.d.provider.run<{ ok: boolean; detail?: string; heading: string | null; headingId: string | null; parents: string[]; passage: string; headingRect: unknown; passageRect: unknown; url: string }>(tab, findJs(query))
    if (!r.ok) {
      this.event(at.taskId, 'observing', 'Not on this page', r.detail ?? '', { url: this.d.provider.url(tab) })
      return { ok: false, heading: null, headingId: null, parents: [], passage: '', url: this.d.provider.url(tab), detail: r.detail }
    }
    await sleep(150)
    // Re-measure after the scroll, then highlight the heading and passage.
    const again = await this.d.provider.run<{ ok: boolean; headingRect: unknown; passageRect: unknown }>(tab, findJs(query)).catch(() => r)
    const rects = [again.headingRect, again.passageRect].filter(Boolean)
    await this.overlay(tab, `jv.clear('find'); jv.highlight(${JSON.stringify(rects)}, ${JSON.stringify(clip(r.heading ?? 'Found', 60))}, 'find', 0)`)
    this.event(at.taskId, 'observing', `Found: ${r.heading ? `“${clip(r.heading, 80)}”` : 'a matching passage'}`, clip(r.passage, 400), { url: r.url, shot: await this.shot(at.sessionId, at.taskId).catch(() => null) })
    return r
  }

  /** Highlight passages on the current page (used while reading sources). */
  async highlightText(at: At, texts: string[], label: string): Promise<number> {
    const tab = await this.tab(at, false)
    const js = `(() => {
      const wants = ${JSON.stringify(texts.map((t) => t.slice(0, 80)))}
      const rects = []
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
      const nodes = []
      while (walker.nextNode()) nodes.push(walker.currentNode)
      for (const w of wants) {
        const key = w.slice(0, 40)
        for (const n of nodes) {
          const i = n.data.indexOf(key)
          if (i < 0) continue
          const r = document.createRange(); r.setStart(n, i); r.setEnd(n, Math.min(n.data.length, i + w.length))
          const b = r.getBoundingClientRect(); if (b.width > 0) rects.push({ x: b.left, y: b.top, width: b.width, height: b.height })
          break
        }
      }
      return rects
    })()`
    const rects = await this.d.provider.run<unknown[]>(tab, js).catch(() => [])
    if (rects.length) await this.overlay(tab, `jv.highlight(${JSON.stringify(rects)}, ${JSON.stringify(label)}, 'find', 0)`)
    return rects.length
  }

  async extract(at: At, kind: 'article' | 'tables' | 'links'): Promise<unknown> {
    await this.ready(at)
    const tab = await this.tab(at, false)
    const url = this.d.provider.url(tab)
    const out = await this.d.provider.run(tab, kind === 'article' ? ARTICLE_JS : kind === 'tables' ? TABLES_JS : LINKS_JS)
    const n = kind === 'article' ? ((out as { text: string }).text?.length ?? 0) : (out as unknown[]).length
    this.event(at.taskId, 'analyzing', `Extracted ${kind}`, kind === 'article' ? `${n.toLocaleString()} characters` : `${n} ${kind}`, { url })
    return out
  }

  /** Visual understanding: a screenshot of the page, answered by the vision model. */
  async look(at: At, question: string): Promise<string> {
    await this.ready(at)
    const tab = await this.tab(at, false)
    if (!this.d.look) throw new Error('Visual page understanding needs a vision-capable AI provider (Settings → Providers). The page text and structure can still be read.')
    const jpg = await this.d.provider.screenshot(tab, 70)
    this.event(at.taskId, 'analyzing', 'Looking at the page', clip(question, 160), { url: this.d.provider.url(tab), shot: await this.shot(at.sessionId, at.taskId).catch(() => null) })
    const vp = this.d.provider.viewport(tab)
    return this.d.look(jpg, `${question}\n\nThe screenshot is ${vp.width}×${vp.height} CSS pixels; give positions as x,y in those pixels when asked where something is.`, at.signal)
  }

  async screenshotFile(at: At): Promise<string> {
    const name = await this.shot(at.sessionId, at.taskId)
    if (!name) throw new Error('No page is open.')
    this.event(at.taskId, 'observing', 'Captured a screenshot', '', { url: this.d.provider.url(this.d.provider.activeTab(at.sessionId)!), shot: name })
    return join(this.shotsDir, name)
  }

  async waitFor(at: At, o: { text?: string; ms?: number }): Promise<string> {
    await this.ready(at)
    const tab = await this.tab(at, false)
    if (!o.text) {
      await sleep(Math.min(30000, o.ms ?? 1500), at.signal)
      return `Waited ${Math.round((o.ms ?? 1500) / 100) / 10} s.`
    }
    this.event(at.taskId, 'waiting', `Waiting for “${clip(o.text, 60)}” to appear`, '', { url: this.d.provider.url(tab) })
    const end = Date.now() + Math.min(60000, o.ms ?? 15000)
    while (Date.now() < end) {
      const found = await this.d.provider.run<boolean>(tab, `document.body ? document.body.innerText.toLowerCase().includes(${JSON.stringify(o.text.toLowerCase())}) : false`).catch(() => false)
      if (found) {
        this.event(at.taskId, 'observing', `“${clip(o.text, 60)}” appeared`, '')
        return `“${o.text}” is now on the page.`
      }
      await sleep(400, at.signal)
    }
    this.event(at.taskId, 'waiting', `“${clip(o.text, 60)}” did not appear`, '')
    return `“${o.text}” did not appear within ${Math.round((Math.min(60000, o.ms ?? 15000)) / 1000)} s.`
  }

  /** Click a download link (after approval) and confirm a file arrived. */
  async download(at: At, target: Target): Promise<string> {
    await this.ready(at)
    const tab = await this.tab(at, false)
    const loc = await this.d.provider.run<{ ok: boolean; detail?: string; ref?: string; label: string }>(tab, locateJs({ ref: target.ref, text: target.text }))
    if (!loc.ok) throw new Error(loc.detail ?? 'Link not found.')
    const facts = await this.d.provider.run<string>(tab, inspectJs(loc.ref!)).then((s) => J<ElementFacts>(s, null as never)).catch(() => null)
    const dir = this.d.downloadsDir ?? join(homedir(), 'Downloads', 'JARVIS Web')
    const what = `Download from “${clip(loc.label, 60)}” into ${dir}`
    // Downloads always ask (files from the web are untrusted), at every automation level except observe.
    if (this.d.mode() === 'observe') throw new Error('Browser control is set to “Observe only”.')
    const reason = sensitiveReason('click', facts, this.d.provider.url(tab))
    this.event(at.taskId, 'requires_approval', 'Waiting for your approval: download', what)
    const ok = await this.d.approvals.request('web_operator', { title: reason ? `Web: ${reason}` : 'Web: download a file', detail: `${what}\nOn ${this.d.provider.url(tab)}`, danger: !!reason, level: 2 }, at.signal)
    this.audit(at.sessionId, at.taskId, 'download', what, this.d.provider.url(tab), ok ? 'approved' : 'declined')
    if (!ok) throw new ApprovalDenied('You declined the download.')
    mkdirSync(dir, { recursive: true })
    const before = new Set(readdirSync(dir))
    this.downloadsUntil.set(at.sessionId, Date.now() + 60000)
    try {
      await this.click(at, { ref: loc.ref }, { label: 'download' })
      for (let i = 0; i < 60; i++) {
        await sleep(500, at.signal)
        const fresh = readdirSync(dir).filter((f) => !before.has(f) && !f.endsWith('.crdownload'))
        if (fresh.length) {
          this.event(at.taskId, 'completed', 'Downloaded', fresh.join(', '))
          return `Downloaded ${fresh.join(', ')} to ${dir}.`
        }
      }
      this.event(at.taskId, 'waiting', 'No file arrived', 'The download did not start within 30 seconds.')
      return 'Clicked, but no file arrived within 30 seconds (the site may need another step).'
    } finally {
      this.downloadsUntil.delete(at.sessionId)
    }
  }

  // ======================= the user's own browsing =======================

  /** The user typed an address or used the toolbar: their own action, not JARVIS's (no gate). */
  async userNavigate(sessionId: number, raw: string): Promise<void> {
    const looksLikeUrl = /^[a-z][\w+.-]*:\/\//i.test(raw) || /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(raw.trim())
    const url = looksLikeUrl ? (/^[a-z][\w+.-]*:/i.test(raw) ? raw.trim() : `https://${raw.trim()}`) : `https://html.duckduckgo.com/html/?q=${encodeURIComponent(raw.trim())}`
    if (!/^https?:\/\//i.test(url)) throw new Error('Only web pages (http and https) can be opened.')
    if (!this.d.provider.hasSession(sessionId)) await this.restore(sessionId)
    let tab = this.d.provider.activeTab(sessionId)
    if (tab === null) tab = await this.d.provider.newTab(sessionId)
    void this.d.provider.load(tab, url)
    this.changed()
  }

  /** Input from the user on the Live Browser: they are using the page themselves. */
  userInput(sessionId: number, e: import('@shared/web/types').UserInput): void {
    const lv = this.liveOf(sessionId)
    if (lv.controller === 'jarvis' && (e.kind === 'key' || (e.kind === 'mouse' && e.type === 'down'))) {
      const busy = this.sessionTask(sessionId)
      this.setController(sessionId, 'user')
      if (busy) this.event(busy, 'paused', 'You took control', 'You used the page directly, so JARVIS stopped acting. Hand control back to let it continue.')
    }
    if (lv.controller === 'user') this.d.provider.userInput?.(sessionId, e)
  }

  async userTab(sessionId: number, op: 'new' | 'switch' | 'close' | 'back' | 'forward' | 'reload', tabId?: number): Promise<void> {
    if (!this.d.provider.hasSession(sessionId) && op !== 'new') return
    if (op === 'new') await this.d.provider.newTab(sessionId, 'https://html.duckduckgo.com/html/')
    else if (op === 'switch' && tabId) this.d.provider.activate(tabId)
    else if (op === 'close' && tabId) this.d.provider.closeTab(tabId)
    else {
      const t = this.d.provider.activeTab(sessionId)
      if (t !== null && (op === 'back' || op === 'forward' || op === 'reload')) void this.d.provider.history(t, op)
    }
    this.changed()
  }

  // ======================= low level (skills) =======================

  /** Direct access for built-in skills that drive a specific site (still gated and recorded). */
  async raw<T>(at: At, js: string): Promise<T> {
    await this.ready(at)
    return this.d.provider.run<T>(await this.tab(at, false), js)
  }

  /** A real mouse click at a point, with the visible cursor; for skills (e.g. moving chess pieces). */
  async clickPoint(at: At, x: number, y: number, what: string): Promise<void> {
    await this.ready(at)
    if (this.d.mode() === 'observe') throw new Error('Browser control is set to “Observe only”.')
    if (this.d.mode() === 'ask') await this.permit(at, 'click', what, null, this.d.provider.url(await this.tab(at, false)))
    const tab = await this.tab(at, false)
    await this.pointAt(tab, x, y)
    await this.overlay(tab, `jv.ripple(${x}, ${y})`)
    await this.d.provider.mouse(tab, 'down', x, y)
    await this.d.provider.mouse(tab, 'up', x, y)
  }

  currentUrl(sessionId: number): string {
    const tab = this.d.provider.activeTab(sessionId)
    return tab === null ? '' : this.d.provider.url(tab)
  }

  crashForTest(sessionId: number): void {
    const tab = this.d.provider.activeTab(sessionId)
    if (tab !== null) this.d.provider.crash?.(tab)
  }

  async shutdown(): Promise<void> {
    this.stopAll()
    for (const s of this.sessions(false)) this.saveTabs(s.id)
    await this.d.provider.shutdown()
  }
}
