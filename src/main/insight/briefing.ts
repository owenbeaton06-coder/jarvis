// The daily briefing: one structured snapshot built only from real integrations.
// Each section is either data or an explicit "unavailable" with the reason and the fix.
import type { Briefing, BriefingSection, Settings, Task } from '@shared/types'
import type { Repos } from '../db'
import { projectOverview } from './intelligence'
import type { NativeBridge } from '../integrations/native'
import { fetchWeather } from '../integrations/weather'
import { fetchHeadlines } from '../integrations/news'
import { systemSnapshot } from '../integrations/system'

async function section<T>(f: () => Promise<T>): Promise<BriefingSection<T>> {
  try {
    return { status: 'ok', data: await f() }
  } catch (e) {
    return { status: 'unavailable', reason: e instanceof Error ? e.message : String(e) }
  }
}

export async function buildBriefing(deps: { repos: Repos; native: NativeBridge; settings: Settings; pendingApprovals: number; calendar?: () => import('../integrations/calendarSource').CalendarSource; /** Performance Intelligence: today's goal priorities and risks. */ goals?: () => { level: 'info' | 'warn' | 'critical'; text: string }[]; /** Set when running off the Mac (website): why Mac-only sections are empty. */ offMac?: string }): Promise<Briefing> {
  const { repos, native, settings } = deps
  const now = new Date()
  const endOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59)
  const tomorrowEnd = new Date(endOfDay.getTime() + 86400000)

  const calendarAccess = native.available ? await native.access().catch(() => null) : null
  const needCalendar = (which: 'calendar' | 'reminders') => {
    if (deps.offMac) throw new Error(deps.offMac)
    if (!native.available) throw new Error('The macOS helper is not installed.')
    const st = calendarAccess?.[which]
    const name = which === 'calendar' ? 'Apple Calendar' : 'Apple Reminders'
    if (st !== 'granted')
      throw new Error(
        st === 'denied' ? `${name} access is turned off for JARVIS in System Settings → Privacy & Security.`
        : st === 'restricted' ? `${name} access is restricted on this Mac (Screen Time or a management profile).`
        : st === 'write-only' ? `${name} access is add-only; allow Full Access in System Settings to read it.`
        : `${name} isn't connected yet (Settings → System, or the Agenda panel).`
      )
  }

  const [weather, events, reminders, news, sys] = await Promise.all([
    section(async () => {
      if (!settings.location) throw new Error('No location set (Settings → General).')
      return fetchWeather(settings.location)
    }),
    section(async () => {
      const src = deps.calendar?.()
      if (!src || src.id === 'macos') needCalendar('calendar')
      return (await (src ? src.events(now, tomorrowEnd) : native.events(now, tomorrowEnd))).filter((e) => Date.parse(e.end) >= now.getTime())
    }),
    section(async () => {
      needCalendar('reminders')
      return (await native.reminders(false)).filter((r) => !r.dueAt || Date.parse(r.dueAt) <= endOfDay.getTime())
    }),
    section(async () => (await fetchHeadlines(settings.newsFeeds, 3)).slice(0, 8)),
    deps.offMac ? Promise.resolve(null) : systemSnapshot(native).catch(() => null)
  ])

  const tasksDue: BriefingSection<Task[]> = await section(async () => {
    const open = repos.tasks.list('open', 200)
    const due = open.filter((t) => t.dueAt && Date.parse(t.dueAt) <= endOfDay.getTime())
    const urgent = open.filter((t) => !t.dueAt && (t.priority === 'critical' || t.priority === 'high'))
    return [...due, ...urgent].slice(0, 10)
  })

  // Notifications: things that genuinely need attention right now.
  const notes: { level: 'info' | 'warn' | 'critical'; text: string }[] = []
  const overdue = repos.tasks.list('open', 500).filter((t) => t.dueAt && Date.parse(t.dueAt) < now.getTime())
  if (overdue.length) notes.push({ level: 'warn', text: `${overdue.length} overdue task${overdue.length > 1 ? 's' : ''}: ${overdue.slice(0, 3).map((t) => t.title).join(', ')}` })
  try {
    notes.push(...(deps.goals?.() ?? []))
  } catch {
    /* goals unavailable: the briefing goes on without them */
  }
  if (deps.pendingApprovals) notes.push({ level: 'warn', text: `${deps.pendingApprovals} action${deps.pendingApprovals > 1 ? 's' : ''} awaiting your approval` })
  if (sys?.battery && !sys.battery.charging && sys.battery.percent <= 20) notes.push({ level: 'critical', text: `Battery at ${sys.battery.percent}% and discharging` })
  if (sys?.storage && sys.storage.used / sys.storage.total > 0.9) notes.push({ level: 'warn', text: `Disk ${Math.round((sys.storage.used / sys.storage.total) * 100)}% full` })
  if (sys && !sys.network.online) notes.push({ level: 'critical', text: 'No internet connection' })
  const since = new Date(now.getTime() - 86400000).toISOString()
  const failures = repos.activity.list(200).filter((a) => a.status === 'error' && a.createdAt >= since)
  if (failures.length) notes.push({ level: 'info', text: `${failures.length} action${failures.length > 1 ? 's' : ''} failed in the last 24 h (see Activity)` })

  const projects: Briefing['projects'] = await section(async () => {
    const horizon = new Date(now.getTime() + 14 * 86400000).toISOString().slice(0, 16)
    return repos.projects
      .list(false)
      .filter((p) => p.status === 'active')
      .map((p) => {
        const o = projectOverview(repos, p)
        const next = o.upcoming[0] ?? null
        return { id: p.id, name: p.name, open: o.progress.open, overdue: o.overdue.length, next: next ? { title: next.title, dueAt: next.dueAt } : null }
      })
      .filter((p) => p.overdue > 0 || (p.next && p.next.dueAt <= horizon))
      .slice(0, 6)
  })

  return {
    generatedAt: now.toISOString(),
    projects,
    dateLine: now.toLocaleString('en-CA', { dateStyle: 'full', timeStyle: 'short', ...(settings.location ? { timeZone: settings.location.timezone } : {}) }),
    weather,
    events,
    tasksDue,
    reminders,
    news,
    notifications: { status: 'ok', data: notes }
  }
}

const t = (iso: string) => new Date(iso).toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit' })

/** Plain-text rendering for the model (it narrates; the UI shows the structured panel). */
export function briefingText(b: Briefing, units: Settings['profile']['units']): string {
  const out: string[] = [`DATE/TIME: ${b.dateLine}`]
  const u = (c: number) => (units === 'imperial' ? `${Math.round((c * 9) / 5 + 32)}°F` : `${Math.round(c)}°C`)
  const w = b.weather
  out.push(w.status === 'ok' ? `WEATHER: ${w.data!.location}: ${u(w.data!.temperature)}, ${w.data!.description}; high ${u(w.data!.high)}, low ${u(w.data!.low)}, ${w.data!.precipProbability}% chance of precipitation.` : `WEATHER: unavailable — ${w.reason}`)
  out.push(b.events.status === 'ok' ? `CALENDAR (now → end of tomorrow): ${b.events.data!.length ? '\n' + b.events.data!.map((e) => `• ${e.allDay ? 'all day' : `${new Date(e.start).toDateString() !== new Date().toDateString() ? 'tomorrow ' : ''}${t(e.start)}`}: ${e.title}${e.location ? ` @ ${e.location}` : ''}`).join('\n') : 'nothing scheduled'}` : `CALENDAR: unavailable — ${b.events.reason}`)
  out.push(b.tasksDue.status === 'ok' ? `TASKS DUE TODAY / HIGH PRIORITY: ${b.tasksDue.data!.length ? '\n' + b.tasksDue.data!.map((x) => `• [${x.priority}] ${x.title}${x.dueAt ? ` (due ${new Date(x.dueAt).toLocaleString('en-CA', { dateStyle: 'short', timeStyle: 'short' })})` : ''}`).join('\n') : 'none'}` : `TASKS: unavailable — ${b.tasksDue.reason}`)
  out.push(b.reminders.status === 'ok' ? `REMINDERS DUE: ${b.reminders.data!.length ? '\n' + b.reminders.data!.map((r) => `• ${r.title}${r.dueAt ? ` (${t(r.dueAt)})` : ''}`).join('\n') : 'none'}` : `REMINDERS: unavailable — ${b.reminders.reason}`)
  out.push(b.news.status === 'ok' ? `HEADLINES:\n${b.news.data!.map((n, i) => `[${i + 1}] ${n.title} — ${n.source}`).join('\n')}` : `NEWS: unavailable — ${b.news.reason}`)
  if (b.projects?.status === 'ok' && b.projects.data!.length) out.push(`PROJECTS NEEDING ATTENTION:\n${b.projects.data!.map((p) => `• ${p.name}: ${p.open} open${p.overdue ? `, ${p.overdue} overdue` : ''}${p.next ? `; next: ${p.next.title} (${p.next.dueAt})` : ''}`).join('\n')}`)
  out.push(`NOTIFICATIONS: ${b.notifications.data!.length ? '\n' + b.notifications.data!.map((n) => `• (${n.level}) ${n.text}`).join('\n') : 'none'}`)
  return out.join('\n\n')
}

/** A short spoken version for the morning announcement (only what the briefing actually contains). */
export function spokenBriefing(b: Briefing, units: Settings['profile']['units'], name: string): string {
  const parts: string[] = [`Good morning${name ? `, ${name}` : ''}.`]
  const w = b.weather.data
  if (w) parts.push(`It is ${units === 'imperial' ? Math.round((w.temperature * 9) / 5 + 32) : Math.round(w.temperature)} degrees and ${w.description.toLowerCase()} in ${w.location}, with a high of ${units === 'imperial' ? Math.round((w.high * 9) / 5 + 32) : Math.round(w.high)}.`)
  const ev = b.events.data
  if (ev) parts.push(ev.length ? `You have ${ev.length} event${ev.length > 1 ? 's' : ''} ahead; the first is ${ev[0].title}${ev[0].allDay ? ', all day' : ` at ${t(ev[0].start)}`}.` : 'Your calendar is clear.')
  const tasks = b.tasksDue.data
  if (tasks?.length) parts.push(`${tasks.length} task${tasks.length > 1 ? 's need' : ' needs'} attention, starting with ${tasks[0].title}.`)
  const pr = b.projects?.data
  if (pr?.length) parts.push(`On your projects: ${pr.slice(0, 2).map((p) => `${p.name}${p.overdue ? ` has ${p.overdue} overdue` : p.next ? `, next up ${p.next.title}` : ''}`).join('; ')}.`)
  const news = b.news.data
  if (news?.length) parts.push(`In the news: ${news[0].title}.`)
  parts.push('The full briefing is on screen.')
  return parts.join(' ')
}
