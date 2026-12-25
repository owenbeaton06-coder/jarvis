// PERSONAL COMMAND CENTRE — gathers the real picture from existing JARVIS data and services, runs the
// shared BRAIN engine (src/shared/command.ts) over it, and performs the user's actions through the
// existing repositories. Shared by the Mac app and the website server; sources a host can't provide
// (mail, calendar, reminders, Notion) are reported as unavailable, never faked.
import type { Repos } from '../db'
import type { CalendarEvent, MailOverview, PriorityMail, Reminder, Task } from '@shared/types'
import { changesSince, greeting, prioritise, recommend, snapshotOf, daysUntil, type CommandOverview, type Level, type ProjectSignal, type Snapshot, type SourceState } from '@shared/command'
import { projectOverview } from '../insight/intelligence'

export interface CommandSources {
  mail?: () => Promise<{ list: PriorityMail[]; overview: MailOverview | null }>
  calendar?: (days: number) => Promise<CalendarEvent[]>
  reminders?: () => Promise<Reminder[]>
  notion?: () => Promise<{ title: string; url: string; lastEdited: string }[]>
  /** Where unavailable sources can be found (e.g. "the JARVIS Mac app"). */
  elsewhere?: string
}

const TTL = 5 * 60_000
type Cached<T> = { at: number; v: T } | null

export class CommandCentre {
  private cache: { mail: Cached<{ list: PriorityMail[]; overview: MailOverview | null }>; calendar: Cached<CalendarEvent[]>; reminders: Cached<Reminder[]>; notion: Cached<{ title: string; url: string; lastEdited: string }[]> } = { mail: null, calendar: null, reminders: null, notion: null }
  private errors: Partial<Record<'mail' | 'calendar' | 'reminders' | 'notion', string>> = {}

  constructor(
    private r: Repos,
    private src: CommandSources,
    private changed: (entity: 'tasks' | 'projects') => void
  ) {
    const db = r.db.$raw
    db.exec('CREATE TABLE IF NOT EXISTS command_state (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
  }

  // ---------- small device-local state: last visit snapshot, dismissed/snoozed recommendations, action log ----------
  private get<T>(key: string, d: T): T {
    const row = this.r.db.$raw.prepare('SELECT value FROM command_state WHERE key = ?').get(key) as { value: string } | undefined
    try {
      return row ? (JSON.parse(row.value) as T) : d
    } catch {
      return d
    }
  }
  private put(key: string, v: unknown) {
    this.r.db.$raw.prepare('INSERT INTO command_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(v))
  }
  private log(what: string) {
    const l = this.get<{ what: string; at: string }[]>('log', [])
    this.put('log', [{ what, at: new Date().toISOString() }, ...l].slice(0, 60))
  }

  private async cached<K extends keyof CommandCentre['cache']>(k: K, fn: (() => Promise<NonNullable<CommandCentre['cache'][K]>['v']>) | undefined, refresh: boolean): Promise<NonNullable<CommandCentre['cache'][K]>['v'] | null> {
    if (!fn) return null
    const c = this.cache[k]
    if (c && !refresh && Date.now() - c.at < TTL) return c.v
    try {
      const v = await fn()
      ;(this.cache[k] as Cached<typeof v>) = { at: Date.now(), v }
      delete this.errors[k]
      return v
    } catch (e) {
      this.errors[k] = e instanceof Error ? e.message : String(e)
      return c?.v ?? null
    }
  }
  private state(k: 'mail' | 'calendar' | 'reminders' | 'notion', present: boolean): SourceState {
    if (!present) return { ok: false, reason: `Available in ${this.src.elsewhere ?? 'the JARVIS Mac app'}.` }
    return this.errors[k] ? { ok: false, reason: this.errors[k]! } : { ok: true }
  }

  private signals(): { signals: ProjectSignal[]; overviews: Map<number, ReturnType<typeof projectOverview>> } {
    const overviews = new Map<number, ReturnType<typeof projectOverview>>()
    const signals = this.r.projects.list(false).filter((p) => p.status === 'active' || p.status === 'paused').map((p) => {
      const o = projectOverview(this.r, p)
      overviews.set(p.id, o)
      return { id: p.id, name: p.name, status: p.status, dueAt: p.dueAt, overdueTasks: p.overdueTasks, openTasks: p.openTasks, blockers: o.blockers.map((b) => b.title) }
    })
    return { signals, overviews }
  }

  async overview(opts: { refresh?: boolean } = {}): Promise<CommandOverview> {
    const now = new Date()
    const refresh = !!opts.refresh
    const [mail, events, reminders, notion] = await Promise.all([
      this.cached('mail', this.src.mail, refresh),
      this.cached('calendar', this.src.calendar && (() => this.src.calendar!(2)), refresh),
      this.cached('reminders', this.src.reminders, refresh),
      this.cached('notion', this.src.notion, refresh)
    ])
    const open = this.r.tasks.list('open')
    const recentDone = this.r.tasks.list('done').filter((t) => t.completedAt && now.getTime() - new Date(t.completedAt).getTime() < 7 * 86_400_000)
    const { signals, overviews } = this.signals()
    const pins = this.get<Record<string, Level>>('pins', {})
    const ranked = prioritise(open, signals, now).map((p) => {
      const pin = pins[String(p.task.id)]
      return pin && pin !== p.level ? { ...p, level: pin, reasons: [`You set this to ${pin.toUpperCase()}`, ...p.reasons] } : p
    })
    const mailList = mail?.list ?? []
    const evs = (events ?? []).filter((e) => new Date(e.end) > now).sort((a, b) => a.start.localeCompare(b.start))
    const prev = this.get<Snapshot | null>('snapshot', null)
    const notices = this.r.notifications.list(50)
    const changes = changesSince(prev, { tasks: [...open, ...recentDone], projects: signals, mail: mailList, events: evs, notices }, now)
    const recState = this.get<Record<string, { dismissed?: boolean; snoozeUntil?: string }>>('recs', {})
    const recommendations = recommend({ ranked, projects: signals, mail: mailList, events: evs, now }).filter((r) => {
      const s = recState[r.id]
      return !s?.dismissed && !(s?.snoozeUntil && new Date(s.snoozeUntil) > now)
    })
    const yours = this.get<{ what: string; at: string }[]>('log', []).map((l) => ({ by: 'you' as const, what: l.what, at: l.at, status: 'done' }))
    const jarvis = this.r.activity.list(25).map((a) => ({ by: 'jarvis' as const, what: a.tool.replace(/_/g, ' '), at: a.createdAt, status: a.status === 'ok' ? (a.approvedBy === 'user' ? 'done with your approval' : 'done') : a.status === 'pending' ? 'waiting for your approval' : a.status }))
    const projects = signals.map((s) => {
      const o = overviews.get(s.id)!
      const done = o.recentlyDone[0]
      const decision = o.decisions[0]
      const last = [done?.completedAt ? { what: `Completed “${done.title}”`, at: done.completedAt } : null, decision ? { what: `Decision: ${decision.content.slice(0, 90)}`, at: decision.createdAt } : null].filter((x): x is { what: string; at: string } => !!x).sort((a, b) => b.at.localeCompare(a.at))[0] ?? null
      return { ...s, percent: o.progress.percent, nextMilestone: o.upcoming[0] ? { title: o.upcoming[0].title, dueAt: o.upcoming[0].dueAt } : null, lastUpdate: last, open: o.open.slice(0, 8).map((t) => ({ id: t.id, title: t.title, dueAt: t.dueAt })) }
    })
    const today = (iso: string | null) => !!iso && daysUntil(iso, now) === 0
    return {
      generatedAt: now.toISOString(),
      lastVisit: prev?.at ?? null,
      greeting: greeting(now),
      counts: {
        open: open.length,
        overdue: open.filter((t) => t.dueAt && daysUntil(t.dueAt, now) < 0).length,
        dueToday: open.filter((t) => today(t.dueAt)).length,
        activeProjects: signals.filter((p) => p.status === 'active').length,
        importantMail: mailList.filter((m) => m.level === 'high').length,
        meetingsToday: evs.filter((e) => !e.allDay && today(e.start)).length
      },
      priorities: ranked,
      projects,
      notion: notion ?? [],
      mail: mailList.slice(0, 8),
      mailOverview: mail?.overview ? { unreadInbox: mail.overview.unreadInbox, importantUnread: mail.overview.importantUnread, drafts: mail.overview.drafts } : null,
      events: evs.slice(0, 10),
      reminders: (reminders ?? []).filter((x) => !x.completed).slice(0, 8).map((x) => ({ title: x.title, dueAt: x.dueAt })),
      changes,
      recommendations,
      activity: [...yours, ...jarvis].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 20),
      sources: {
        tasks: { ok: true },
        projects: { ok: true },
        mail: this.state('mail', !!this.src.mail),
        calendar: this.state('calendar', !!this.src.calendar),
        reminders: this.state('reminders', !!this.src.reminders),
        notion: this.state('notion', !!this.src.notion)
      }
    }
  }

  /** Marks "now" as the last visit: the next overview reports changes from this point. */
  async seen(): Promise<void> {
    const mail = this.cache.mail?.v.list ?? []
    const events = this.cache.calendar?.v ?? []
    const { signals } = this.signals()
    this.put('snapshot', snapshotOf([...this.r.tasks.list('open'), ...this.r.tasks.list('done')], signals, mail, events))
  }

  recommendation(id: string, action: 'dismiss' | 'snooze', hours = 3): void {
    const s = this.get<Record<string, { dismissed?: boolean; snoozeUntil?: string }>>('recs', {})
    s[id] = action === 'dismiss' ? { dismissed: true } : { snoozeUntil: new Date(Date.now() + hours * 3_600_000).toISOString() }
    // Keep the list bounded: forget decisions older than the 200 newest.
    this.put('recs', Object.fromEntries(Object.entries(s).slice(-200)))
  }

  complete(taskId: number): Task | null {
    const t = this.r.tasks.setCompleted(taskId, true)
    if (t) (this.log(`Completed “${t.title}”`), this.changed('tasks'), t.projectId && this.changed('projects'))
    return t
  }

  /** Moves a task's deadline by whole days (called only after the user confirms in the UI). */
  postpone(taskId: number, days: number): Task | null {
    const t = this.r.tasks.get(taskId)
    if (!t) throw new Error('That task no longer exists.')
    const base = t.dueAt ? new Date(Math.max(new Date(t.dueAt).getTime(), Date.now())) : new Date()
    if (!t.dueAt) base.setHours(17, 0, 0, 0)
    base.setDate(base.getDate() + Math.max(1, Math.min(30, Math.round(days))))
    const x = this.r.tasks.update(taskId, { dueAt: base.toISOString() })
    if (x) (this.log(`Moved “${x.title}” to ${base.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}`), this.changed('tasks'))
    return x
  }

  /** Sets the level the user wants; stored as the task's own priority so every view agrees. */
  setLevel(taskId: number, level: Level): Task | null {
    const priority = level === 'critical' ? 'critical' : level === 'high' ? 'high' : 'medium'
    const x = this.r.tasks.update(taskId, { priority })
    const pins = this.get<Record<string, Level>>('pins', {})
    pins[String(taskId)] = level
    this.put('pins', pins)
    if (x) (this.log(`Set “${x.title}” to ${level.toUpperCase()}`), this.changed('tasks'))
    return x
  }

  addTask(t: { title: string; level?: Level; dueAt?: string | null; projectId?: number | null }): Task {
    const title = t.title.trim().slice(0, 300)
    if (!title) throw new Error('A task needs a title.')
    const x = this.r.tasks.add({ title, priority: t.level === 'critical' ? 'critical' : t.level === 'high' ? 'high' : 'medium', dueAt: t.dueAt ?? null, projectId: t.projectId ?? null })
    this.log(`Added “${x.title}”`)
    this.changed('tasks')
    if (x.projectId) this.changed('projects')
    return x
  }

  addProject(name: string): { id: number; name: string } {
    const n = name.trim().slice(0, 120)
    if (!n) throw new Error('A project needs a name.')
    const p = this.r.projects.add({ name: n, status: 'active' })
    this.log(`Started project “${p.name}”`)
    this.changed('projects')
    return { id: p.id, name: p.name }
  }

  /** The UI records hand-offs to JARVIS (chat/agents) so the activity log shows who did what. */
  note(what: string): void {
    this.log(what.slice(0, 200))
  }
}
