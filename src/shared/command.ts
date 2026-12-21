// PERSONAL COMMAND CENTRE — BRAIN's executive read of the user's day, from real data only.
// Pure functions (no I/O): the priority engine, "what changed since you last looked", and the
// recommendation planner. Every judgement carries its reasons, so the UI can always say WHY.
import type { CalendarEvent, PriorityMail, Project, Task } from './types'

export type Level = 'critical' | 'high' | 'normal'
export const LEVELS: Level[] = ['critical', 'high', 'normal']

export interface PrioritisedTask {
  task: Task
  level: Level
  score: number
  reasons: string[]
  project: { id: number; name: string } | null
}

export interface ProjectSignal {
  id: number
  name: string
  status: Project['status']
  dueAt: string | null
  overdueTasks: number
  openTasks: number
  /** Titles of tasks named as blockers in the project overview. */
  blockers: string[]
}

const DAY = 86_400_000
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
/** Whole calendar days from today to `iso` (negative = overdue, 0 = today). */
export function daysUntil(iso: string, now: Date): number {
  return Math.round((startOfDay(new Date(iso)).getTime() - startOfDay(now).getTime()) / DAY)
}
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`

/**
 * Scores open tasks on urgency, importance, deadline proximity, project significance, dependencies
 * (does it block a project?) and consequence of delay (how overdue). Explicit user priority is respected:
 * a task the user marked critical is never ranked below HIGH, and nothing is ever changed — only ranked.
 */
export function prioritise(tasks: Task[], projects: ProjectSignal[], now = new Date()): PrioritisedTask[] {
  const byId = new Map(projects.map((p) => [p.id, p]))
  const out = tasks
    .filter((t) => !t.completedAt)
    .map((t): PrioritisedTask => {
      const reasons: string[] = []
      let score = { critical: 40, high: 26, medium: 12, low: 4 }[t.priority] ?? 12
      if (t.priority === 'critical' || t.priority === 'high') reasons.push(`You marked it ${t.priority} priority`)
      if (t.dueAt) {
        const d = daysUntil(t.dueAt, now)
        if (d < 0) {
          score += 38 + Math.min(20, -d * 4)
          reasons.push(`Overdue by ${plural(-d, 'day')} — each day of delay adds to the cost`)
        } else if (d === 0) {
          const hrs = (new Date(t.dueAt).getTime() - now.getTime()) / 3_600_000
          score += hrs < 3 && hrs > -24 ? 36 : 30
          reasons.push(hrs > 0 && hrs < 3 ? `Due in ${Math.max(1, Math.round(hrs))}h` : 'Due today')
        } else if (d === 1) {
          score += 22
          reasons.push('Due tomorrow')
        } else if (d <= 3) {
          score += 14
          reasons.push(`Due in ${d} days`)
        } else if (d <= 7) {
          score += 6
          reasons.push(`Due this week`)
        }
      }
      const p = t.projectId ? byId.get(t.projectId) : undefined
      if (p) {
        if (p.blockers.some((b) => b.toLowerCase() === t.title.toLowerCase())) {
          score += 18
          reasons.push(`Blocks progress on “${p.name}”`)
        }
        if (p.status === 'active' && p.dueAt) {
          const pd = daysUntil(p.dueAt, now)
          if (pd <= 7) {
            score += pd < 0 ? 14 : 10
            reasons.push(pd < 0 ? `Its project “${p.name}” is past its deadline` : `Its project “${p.name}” is due ${pd === 0 ? 'today' : `in ${plural(pd, 'day')}`}`)
          }
        }
        if (p.overdueTasks >= 3 && !reasons.some((r) => r.startsWith('Blocks'))) {
          score += 4
          reasons.push(`“${p.name}” is falling behind (${p.overdueTasks} overdue)`)
        }
      }
      if (!reasons.length) reasons.push(t.dueAt ? 'No pressure yet' : 'No deadline set')
      const floor: Level = t.priority === 'critical' ? 'high' : 'normal'
      let level: Level = score >= 66 ? 'critical' : score >= 36 ? 'high' : 'normal'
      if (LEVELS.indexOf(level) > LEVELS.indexOf(floor)) level = floor
      return { task: t, level, score, reasons, project: p ? { id: p.id, name: p.name } : null }
    })
  return out.sort((a, b) => b.score - a.score || (a.task.dueAt ?? '9').localeCompare(b.task.dueAt ?? '9') || a.task.id - b.task.id)
}

// ---------------- What changed since the last visit ----------------

/** The small slice of state remembered between visits (no message bodies, no personal content beyond titles). */
export interface Snapshot {
  at: string
  tasks: Record<string, { title: string; dueAt: string | null; done: boolean }>
  projects: Record<string, { name: string; status: string; dueAt: string | null; blocked: number }>
  mail: string[]
  events: Record<string, { title: string; start: string }>
}

export interface Change {
  id: string
  kind: 'task-done' | 'task-new' | 'deadline' | 'project-status' | 'project-blocked' | 'project-deadline' | 'mail' | 'event-new' | 'event-moved' | 'notice'
  what: string
  when: string
  why: string
  action: CommandAction | null
}

export function snapshotOf(tasks: Task[], projects: ProjectSignal[], mail: PriorityMail[], events: CalendarEvent[], now = new Date()): Snapshot {
  return {
    at: now.toISOString(),
    tasks: Object.fromEntries(tasks.map((t) => [String(t.id), { title: t.title, dueAt: t.dueAt, done: !!t.completedAt }])),
    projects: Object.fromEntries(projects.map((p) => [String(p.id), { name: p.name, status: p.status, dueAt: p.dueAt, blocked: p.blockers.length }])),
    mail: mail.filter((m) => m.level === 'high').map((m) => m.id),
    events: Object.fromEntries(events.map((e) => [e.id, { title: e.title, start: e.start }]))
  }
}

const fmtDay = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) : 'no date')

/** Significant differences only (a task you merely viewed, or an ordinary email, is not news). */
export function changesSince(prev: Snapshot | null, cur: { tasks: Task[]; projects: ProjectSignal[]; mail: PriorityMail[]; events: CalendarEvent[]; notices: { id: number; title: string; body: string; createdAt: string; level: string }[] }, now = new Date()): Change[] {
  const since = prev ? new Date(prev.at) : new Date(now.getTime() - DAY)
  const out: Change[] = []
  const at = now.toISOString()
  for (const t of cur.tasks) {
    const p = prev?.tasks[String(t.id)]
    if (t.completedAt && new Date(t.completedAt) > since && (!p || !p.done))
      out.push({ id: `done:${t.id}`, kind: 'task-done', what: `“${t.title}” was completed`, when: t.completedAt, why: t.projectId ? 'Moves its project forward' : 'One less open commitment', action: t.projectId ? { kind: 'open-project', projectId: t.projectId } : null })
    else if (!t.completedAt && !p && new Date(t.createdAt) > since && (t.priority === 'high' || t.priority === 'critical' || (t.dueAt && daysUntil(t.dueAt, now) <= 2)))
      out.push({ id: `new:${t.id}`, kind: 'task-new', what: `New task: “${t.title}”`, when: t.createdAt, why: t.dueAt ? `Due ${fmtDay(t.dueAt)}` : `Marked ${t.priority} priority`, action: { kind: 'focus-task', taskId: t.id } })
    else if (p && !t.completedAt && (p.dueAt ?? null) !== (t.dueAt ?? null))
      out.push({ id: `due:${t.id}:${t.dueAt}`, kind: 'deadline', what: `“${t.title}” deadline moved: ${fmtDay(p.dueAt)} → ${fmtDay(t.dueAt)}`, when: at, why: 'Changes what is urgent this week', action: { kind: 'focus-task', taskId: t.id } })
  }
  for (const pr of cur.projects) {
    const p = prev?.projects[String(pr.id)]
    if (!p) continue
    if (p.status !== pr.status) out.push({ id: `ps:${pr.id}:${pr.status}`, kind: 'project-status', what: `“${pr.name}” is now ${pr.status}`, when: at, why: 'A project changed state', action: { kind: 'open-project', projectId: pr.id } })
    if (pr.blockers.length > p.blocked) out.push({ id: `pb:${pr.id}:${pr.blockers.length}`, kind: 'project-blocked', what: `“${pr.name}” became blocked: ${pr.blockers[0]}`, when: at, why: 'Blocked work stops everything behind it', action: { kind: 'open-project', projectId: pr.id } })
    if ((p.dueAt ?? null) !== (pr.dueAt ?? null)) out.push({ id: `pd:${pr.id}:${pr.dueAt}`, kind: 'project-deadline', what: `“${pr.name}” deadline changed: ${fmtDay(p.dueAt)} → ${fmtDay(pr.dueAt)}`, when: at, why: 'Re-plan the work that leads to it', action: { kind: 'open-project', projectId: pr.id } })
  }
  const seenMail = new Set(prev?.mail ?? [])
  for (const m of cur.mail) if (m.level === 'high' && !seenMail.has(m.id) && new Date(m.date) > since) out.push({ id: `mail:${m.id}`, kind: 'mail', what: `Important email from ${m.from.replace(/<.*>/, '').trim() || m.from}: “${m.subject}”`, when: m.date, why: m.reasons[0] ?? 'Ranked important', action: { kind: 'open-mail', messageId: m.id } })
  for (const e of cur.events) {
    const p = prev?.events[e.id]
    if (prev && !p) out.push({ id: `ev:${e.id}`, kind: 'event-new', what: `New on your calendar: “${e.title}” ${fmtDay(e.start)}`, when: at, why: 'Your time just changed', action: { kind: 'prepare-event', eventId: e.id, title: e.title, start: e.start } })
    else if (p && p.start !== e.start) out.push({ id: `evm:${e.id}:${e.start}`, kind: 'event-moved', what: `“${e.title}” moved to ${new Date(e.start).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}`, when: at, why: 'Check nothing now clashes', action: null })
  }
  for (const n of cur.notices) if (new Date(n.createdAt) > since && n.level !== 'info') out.push({ id: `n:${n.id}`, kind: 'notice', what: n.title, when: n.createdAt, why: n.body.slice(0, 140) || 'JARVIS flagged this', action: null })
  return out.sort((a, b) => b.when.localeCompare(a.when)).slice(0, 12)
}

// ---------------- Recommendations ----------------

/** What a button does. Each maps to an existing JARVIS function; consequential ones ask first. */
export type CommandAction =
  | { kind: 'focus-task'; taskId: number }
  | { kind: 'complete'; taskId: number }
  | { kind: 'postpone'; taskId: number; days: number }
  | { kind: 'handle-task'; taskId: number }
  | { kind: 'open-project'; projectId: number }
  | { kind: 'open-mail'; messageId: string }
  | { kind: 'draft-reply'; messageId: string; subject: string; from: string }
  | { kind: 'prepare-event'; eventId: string; title: string; start: string }
  | { kind: 'resolve-clash'; a: string; b: string }

export interface Recommendation {
  id: string
  title: string
  why: string
  level: Level
  execute: { label: string; action: CommandAction; asks: boolean }
  details: CommandAction | null
}

/** Overlapping timed events (all-day items never clash). */
export function clashes(events: CalendarEvent[]): [CalendarEvent, CalendarEvent][] {
  const timed = events.filter((e) => !e.allDay).sort((a, b) => a.start.localeCompare(b.start))
  const out: [CalendarEvent, CalendarEvent][] = []
  for (let i = 0; i < timed.length; i++) for (let j = i + 1; j < timed.length && timed[j].start < timed[i].end; j++) out.push([timed[i], timed[j]])
  return out
}

export function recommend(i: { ranked: PrioritisedTask[]; projects: ProjectSignal[]; mail: PriorityMail[]; events: CalendarEvent[]; now?: Date }): Recommendation[] {
  const now = i.now ?? new Date()
  const out: Recommendation[] = []
  const overdue = i.ranked.filter((r) => r.task.dueAt && daysUntil(r.task.dueAt, now) < 0)
  const top = i.ranked[0]
  // 1. Overdue work first.
  if (overdue[0]) {
    const r = overdue[0]
    out.push({ id: `overdue:${r.task.id}`, level: 'critical', title: `Finish “${r.task.title}” before starting anything new`, why: `${r.reasons.find((x) => x.startsWith('Overdue')) ?? r.reasons[0]}. Clearing it removes the oldest commitment on your list${overdue.length > 1 ? ` (${overdue.length} tasks are overdue)` : ''}.`, execute: { label: 'Ask JARVIS to help', action: { kind: 'handle-task', taskId: r.task.id }, asks: false }, details: { kind: 'focus-task', taskId: r.task.id } })
  } else if (top && top.level !== 'normal') {
    out.push({ id: `next:${top.task.id}`, level: top.level, title: `Next: “${top.task.title}”`, why: top.reasons.slice(0, 2).join('; ') + '.', execute: { label: 'Ask JARVIS to help', action: { kind: 'handle-task', taskId: top.task.id }, asks: false }, details: { kind: 'focus-task', taskId: top.task.id } })
  }
  // 2. Meetings in the next 3 hours: prepare.
  for (const e of i.events.filter((e) => !e.allDay && new Date(e.start) > now && new Date(e.start).getTime() - now.getTime() < 3 * 3_600_000).slice(0, 2))
    out.push({ id: `prep:${e.id}`, level: 'high', title: `Prepare for “${e.title}”`, why: `It starts at ${new Date(e.start).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}. JARVIS can pull related notes, memories and tasks into a brief.`, execute: { label: 'Prepare a brief', action: { kind: 'prepare-event', eventId: e.id, title: e.title, start: e.start }, asks: false }, details: null })
  // 3. Calendar clashes.
  for (const [a, b] of clashes(i.events).slice(0, 1)) out.push({ id: `clash:${a.id}:${b.id}`, level: 'high', title: `“${a.title}” overlaps “${b.title}”`, why: 'Two commitments at once — decide which to move before the day arrives. JARVIS will only propose; it never moves events without asking.', execute: { label: 'Propose a fix', action: { kind: 'resolve-clash', a: a.title, b: b.title }, asks: false }, details: null })
  // 4. Important mail that needs an answer.
  for (const m of i.mail.filter((m) => m.level === 'high').slice(0, 2))
    out.push({ id: `reply:${m.id}`, level: 'high', title: `Reply to ${m.from.replace(/<.*>/, '').trim() || m.from}: “${m.subject}”`, why: `${m.reasons.join('; ') || 'Ranked important'}. JARVIS prepares a draft; nothing is sent without your approval.`, execute: { label: 'Draft a reply', action: { kind: 'draft-reply', messageId: m.id, subject: m.subject, from: m.from }, asks: false }, details: { kind: 'open-mail', messageId: m.id } })
  // 5. Blocked projects.
  for (const p of i.projects.filter((p) => p.status === 'active' && p.blockers.length).slice(0, 2))
    out.push({ id: `blocked:${p.id}:${p.blockers[0]}`, level: 'high', title: `Unblock “${p.name}”`, why: `Blocked by: ${p.blockers[0]}. Nothing behind it can move until it's resolved.`, execute: { label: 'Open the project', action: { kind: 'open-project', projectId: p.id }, asks: false }, details: { kind: 'open-project', projectId: p.id } })
  // 6. Overloaded day: move the least important item due today to tomorrow.
  const today = i.ranked.filter((r) => r.task.dueAt && daysUntil(r.task.dueAt, now) === 0)
  if (today.length >= 4) {
    const low = [...today].reverse().find((r) => r.level === 'normal')
    if (low) out.push({ id: `move:${low.task.id}`, level: 'normal', title: `Move “${low.task.title}” to tomorrow`, why: `${today.length} tasks are due today; this is the least urgent of them. Moving it is your call — JARVIS asks before changing any deadline.`, execute: { label: 'Move to tomorrow', action: { kind: 'postpone', taskId: low.task.id, days: 1 }, asks: true }, details: { kind: 'focus-task', taskId: low.task.id } })
  }
  // 7. Active project due within a week with little done.
  for (const p of i.projects.filter((p) => p.status === 'active' && p.dueAt && daysUntil(p.dueAt, now) >= 0 && daysUntil(p.dueAt, now) <= 7 && p.openTasks > 0).slice(0, 1))
    out.push({ id: `risk:${p.id}:${p.dueAt}`, level: 'high', title: `“${p.name}” is due ${daysUntil(p.dueAt!, now) === 0 ? 'today' : `in ${plural(daysUntil(p.dueAt!, now), 'day')}`} with ${plural(p.openTasks, 'open task')}`, why: 'Check the plan still fits the time left.', execute: { label: 'Open the project', action: { kind: 'open-project', projectId: p.id }, asks: false }, details: { kind: 'open-project', projectId: p.id } })
  const seen = new Set<string>()
  return out.filter((r) => (seen.has(r.id) ? false : (seen.add(r.id), true)))
}

/** "Good morning" etc. by local hour. */
export const greeting = (now = new Date()) => (now.getHours() < 5 ? 'Good evening' : now.getHours() < 12 ? 'Good morning' : now.getHours() < 18 ? 'Good afternoon' : 'Good evening')

// ---------------- The whole picture (what the UI receives) ----------------

export type SourceState = { ok: true } | { ok: false; reason: string }
export interface CommandOverview {
  generatedAt: string
  lastVisit: string | null
  greeting: string
  counts: { open: number; overdue: number; dueToday: number; activeProjects: number; importantMail: number; meetingsToday: number }
  priorities: PrioritisedTask[]
  projects: (ProjectSignal & { percent: number | null; nextMilestone: { title: string; dueAt: string } | null; lastUpdate: { what: string; at: string } | null; open: { id: number; title: string; dueAt: string | null }[] })[]
  notion: { title: string; url: string; lastEdited: string }[]
  mail: PriorityMail[]
  mailOverview: { unreadInbox: number; importantUnread: number; drafts: number } | null
  events: CalendarEvent[]
  reminders: { title: string; dueAt: string | null }[]
  changes: Change[]
  recommendations: Recommendation[]
  activity: { by: 'you' | 'jarvis'; what: string; at: string; status: string }[]
  sources: Record<'tasks' | 'projects' | 'mail' | 'calendar' | 'notion' | 'reminders', SourceState>
}
