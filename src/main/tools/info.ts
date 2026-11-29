// Live information: web research, news, weather, system, calendar, reminders, daily briefing.
// Every tool reports clearly when an integration is not configured; nothing is invented.
import { z } from 'zod'
import { defineTool, type Tool, type ToolContext } from './registry'
import { Tavily } from '../integrations/tavily'
import { fetchWeather } from '../integrations/weather'
import { fetchHeadlines } from '../integrations/news'
import { systemSnapshot } from '../integrations/system'
import type { CalendarEvent, Reminder } from '@shared/types'

function tavily(ctx: ToolContext): Tavily {
  const key = ctx.vault.get('tavily')
  if (!key) throw new Error('Web search is not configured. Add a Tavily API key in Settings → System → Integrations (free at app.tavily.com).')
  return new Tavily(key)
}

const localDateTime = (iso: string, tz?: string) =>
  new Date(iso).toLocaleString('en-CA', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', ...(tz ? { timeZone: tz } : {}) })

const fmtEvent = (e: CalendarEvent) =>
  e.allDay
    ? `• ${e.title} (all day, ${new Date(e.start).toDateString()}) [${e.calendar}]${e.location ? ` @ ${e.location}` : ''}`
    : `• ${localDateTime(e.start)} – ${new Date(e.end).toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit' })}: ${e.title} [${e.calendar}]${e.location ? ` @ ${e.location}` : ''}`

const fmtReminder = (r: Reminder) => `• ${r.title}${r.dueAt ? ` (due ${localDateTime(r.dueAt)})` : ''} [${r.list}] id=${r.id}`

const startOfDay = (d = new Date()) => new Date(d.getFullYear(), d.getMonth(), d.getDate())

export const WINDOW_DAYS = 30
export const MAX_LOOKBACK_DAYS = 365
export const DEFAULT_NEWS_DAYS = 7
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** Split "the last N days" into consecutive windows of at most WINDOW_DAYS, newest first. */
export function dateWindows(days: number, today = new Date()): { start: string; end: string }[] {
  const n = Math.max(1, Math.min(MAX_LOOKBACK_DAYS, Math.round(days)))
  const out: { start: string; end: string }[] = []
  for (let offset = 0; offset < n; offset += WINDOW_DAYS) {
    const len = Math.min(WINDOW_DAYS, n - offset)
    const end = new Date(today.getFullYear(), today.getMonth(), today.getDate() - offset)
    const start = new Date(end.getFullYear(), end.getMonth(), end.getDate() - (len - 1))
    out.push({ start: ymd(start), end: ymd(end) })
  }
  return out
}

/** Run async work with bounded concurrency, preserving order. */
async function mapLimit<T, R>(items: T[], limit: number, f: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++
      out[i] = await f(items[i])
    }
  }))
  return out
}
const isoInput = z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'must be an ISO-8601 date-time')

async function weatherText(ctx: ToolContext): Promise<string> {
  const loc = ctx.settings().location
  if (!loc) return 'Weather unavailable: no location is set (Settings > General).'
  const w = await fetchWeather(loc)
  return `${w.location}: ${Math.round(w.temperature)}°C (feels ${Math.round(w.apparent)}°C), ${w.description}, humidity ${w.humidity}%, wind ${Math.round(w.windSpeed)} km/h. Today high ${Math.round(w.high)}°C / low ${Math.round(w.low)}°C, ${w.precipProbability}% chance of precipitation.`
}

export const infoTools: Tool[] = [
  defineTool({
    name: 'web_search',
    description:
      'Search the live web (Tavily). Use for anything current, factual research, companies, people, prices, or "what\'s happening". Returns numbered sources with URLs; cite them in your answer as [1], [2]. Run several searches for comparisons. ' +
      'Time filter: omit `days` for general research with no date limit; news searches default to the last 7 days. Set `days` (1–365) only when the user asks about a period, e.g. 30 for "this month", 365 for "the past year".',
    schema: z.object({
      query: z.string().min(2),
      topic: z.enum(['general', 'news']).default('general'),
      maxResults: z.number().int().min(1).max(10).default(6),
      days: z
        .number()
        .int()
        .min(1)
        .max(MAX_LOOKBACK_DAYS)
        .optional()
        .describe(`Only results published in the last N days (1–${MAX_LOOKBACK_DAYS}). Periods longer than ${WINDOW_DAYS} days are searched as several ${WINDOW_DAYS}-day windows.`)
    }),
    risk: 'safe',
    describe: (i) => ({ title: 'Web search', detail: `${i.query}${i.days ? ` (last ${i.days} days)` : ''}` }),
    run: async (i, ctx) => {
      const days = i.days ?? (i.topic === 'news' ? DEFAULT_NEWS_DAYS : undefined)
      const windows = days ? dateWindows(days) : [null]
      const client = tavily(ctx)
      // One window: a normal search. Several: smaller, cheaper searches per window, merged.
      const perWindow = windows.length === 1 ? i.maxResults : Math.max(2, Math.ceil((i.maxResults * 2) / windows.length))
      const depth = windows.length > 1 ? 'basic' : 'advanced'
      const batches = await mapLimit(windows, 4, (w) =>
        client.search(i.query, { topic: i.topic, maxResults: perWindow, depth, ...(w ? { startDate: w.start, endDate: w.end } : {}) }, ctx.signal).then(
          (r) => ({ ok: true as const, r }),
          (e: unknown) => ({ ok: false as const, e })
        )
      )
      const failures = batches.filter((b) => !b.ok)
      if (failures.length === batches.length) throw (failures[0] as { e: unknown }).e // every request failed: surface the real error
      const seen = new Set<string>()
      const results = batches
        .flatMap((b) => (b.ok ? b.r : []))
        .filter((r) => !seen.has(r.url) && seen.add(r.url))
        .sort((a, b) => (b.publishedDate ?? '').localeCompare(a.publishedDate ?? '') || (b.score ?? 0) - (a.score ?? 0))
        .slice(0, windows.length > 1 ? Math.max(i.maxResults, 10) : i.maxResults)
      const coverage = days ? `Coverage: ${windows.at(-1)!.start} → ${windows[0]!.end} (${days} days${windows.length > 1 ? `, ${windows.length} searches of ≤${WINDOW_DAYS} days` : ''}).${failures.length ? ` ${failures.length} window(s) failed.` : ''}\n\n` : ''
      if (!results.length) return { text: `${coverage}No results.`, summary: `No results for “${i.query}”` }
      return {
        text: coverage + results.map((r, n) => `[${n + 1}] ${r.title}\nURL: ${r.url}${r.publishedDate ? `\nPublished: ${r.publishedDate}` : ''}\n${r.content.slice(0, windows.length > 1 ? 700 : 1200)}`).join('\n\n'),
        citations: results.map((r) => ({ title: r.title, url: r.url })),
        summary: `${results.length} results for “${i.query}”${days ? ` · last ${days} days` : ''}`
      }
    }
  }),
  defineTool({
    name: 'web_read',
    description: 'Fetch and read the full text of up to 3 web pages (Tavily extract). Use after web_search when snippets are not enough.',
    schema: z.object({ urls: z.array(z.url()).min(1).max(3) }),
    risk: 'safe',
    describe: (i) => ({ title: 'Read web pages', detail: i.urls.join('\n') }),
    run: async (i, ctx) => {
      const pages = await tavily(ctx).extract(i.urls, ctx.signal)
      if (!pages.length) return 'Could not extract any of those pages.'
      return { text: pages.map((p) => `URL: ${p.url}\n${p.content.slice(0, 20000)}`).join('\n\n---\n\n'), citations: pages.map((p) => ({ title: p.url, url: p.url })) }
    }
  }),
  defineTool({
    name: 'news_headlines',
    description: "Current top headlines from the user's configured RSS feeds. For a specific topic use web_search with topic=news.",
    schema: z.object({ limit: z.number().int().min(1).max(25).default(12) }),
    risk: 'safe',
    describe: () => ({ title: 'Headlines', detail: '' }),
    run: async (i, ctx) => {
      const items = (await fetchHeadlines(ctx.settings().newsFeeds)).slice(0, i.limit)
      return {
        text: items.map((n, k) => `[${k + 1}] ${n.title} — ${n.source}${n.publishedAt ? ` (${localDateTime(n.publishedAt)})` : ''}\nURL: ${n.link}`).join('\n'),
        citations: items.map((n) => ({ title: `${n.source}: ${n.title}`, url: n.link }))
      }
    }
  }),
  defineTool({
    name: 'weather_get',
    description: "Current conditions and today's forecast for the user's location (Open-Meteo).",
    schema: z.object({}),
    risk: 'safe',
    describe: () => ({ title: 'Weather', detail: '' }),
    run: async (_i, ctx) => weatherText(ctx)
  }),
  defineTool({
    name: 'system_status',
    description: 'Live readings of this Mac: CPU, memory, battery, network, uptime and the busiest processes.',
    schema: z.object({}),
    risk: 'safe',
    describe: () => ({ title: 'System status', detail: '' }),
    run: async (_i, ctx) => {
      const s = await systemSnapshot(ctx.native)
      const gb = (n: number) => (n / 1024 ** 3).toFixed(1)
      return [
        `CPU load ${s.cpuLoad}% across ${s.cpuCores.length} cores.`,
        `Memory ${gb(s.memUsed)} of ${gb(s.memTotal)} GB in use (${gb(s.memAvailable)} GB available).`,
        s.storage ? `Storage ${gb(s.storage.used)} of ${gb(s.storage.total)} GB used (${gb(s.storage.total - s.storage.used)} GB free).` : 'Storage: unavailable.',
        s.battery ? `Battery ${s.battery.percent}%${s.battery.charging ? ', charging' : s.battery.charged ? ', fully charged' : ''}${s.battery.timeRemaining ? `, about ${Math.floor(s.battery.timeRemaining / 60)}h ${s.battery.timeRemaining % 60}m ${s.battery.charging ? 'to full' : 'remaining'}` : ''}; on ${s.power.source === 'ac' ? 'AC power' : s.power.source === 'battery' ? 'battery power' : 'unknown power'}.` : 'Battery: none detected.',
        s.apps ? `Open applications: ${s.apps.map((a) => a.name + (a.active ? ' (frontmost)' : '')).join(', ')}.` : '',
        `Network ${s.network.online ? 'online' : 'OFFLINE'}${s.network.ssid ? ` via Wi-Fi “${s.network.ssid}”` : s.network.iface ? ` via ${s.network.iface}` : ''}.`,
        `Uptime ${Math.round(s.uptime / 3600)} h.`,
        s.topProcesses.length ? `Busiest: ${s.topProcesses.map((p) => `${p.name} ${p.cpu}%`).join(', ')}.` : ''
      ].join(' ')
    }
  }),

  defineTool({
    name: 'calendar_list',
    description: "List events from the user's calendar (Google Calendar when connected, otherwise macOS Calendar) between two times. Defaults to today.",
    schema: z.object({ start: isoInput.optional(), end: isoInput.optional() }),
    risk: 'safe',
    describe: () => ({ title: 'Read calendar', detail: '' }),
    run: async (i, ctx) => {
      const start = i.start ? new Date(i.start) : startOfDay()
      const end = i.end ? new Date(i.end) : new Date(start.getTime() + 86400000)
      const src = ctx.calendar ? ctx.calendar() : { label: 'macOS Calendar', events: (a: Date, b: Date) => ctx.native.events(a, b) }
      const ev = await src.events(start, end)
      return ev.length ? `Source: ${src.label}\n${ev.length} event(s) from ${start.toDateString()} to ${end.toDateString()}:\n${ev.map(fmtEvent).join('\n')}` : `Source: ${src.label}. No events between ${start.toDateString()} and ${end.toDateString()}.`
    }
  }),
  defineTool({
    name: 'calendar_create',
    description: "Create an event in the user's calendar (Google Calendar when connected, otherwise macOS Calendar). Times are local ISO-8601 (e.g. 2026-11-29T14:00). Defaults to 1 hour and the primary calendar.",
    schema: z.object({
      title: z.string().min(1),
      start: isoInput,
      end: isoInput.optional(),
      allDay: z.boolean().default(false),
      location: z.string().optional(),
      notes: z.string().optional(),
      calendar: z.string().optional().describe('calendar name; omit for the default'),
      alertMinutes: z.number().int().min(0).max(10080).optional()
    }),
    risk: 'confirm',
    describe: (i) => ({ title: 'Create calendar event', detail: `${i.title}\n${localDateTime(i.start)}${i.end ? ` – ${localDateTime(i.end)}` : ''}${i.location ? `\n@ ${i.location}` : ''}` }),
    run: async (i, ctx) => {
      const e = ctx.calendar ? await ctx.calendar().createEvent(i) : await ctx.native.createEvent(i)
      ctx.emit({ type: 'data-changed', entity: 'calendar' })
      return { text: `Created: ${fmtEvent(e)}`, summary: `Event: ${e.title}` }
    }
  }),
  defineTool({
    name: 'reminders_list',
    description: 'List incomplete reminders from macOS Reminders.',
    schema: z.object({}),
    risk: 'safe',
    describe: () => ({ title: 'Read reminders', detail: '' }),
    run: async (_i, ctx) => {
      const r = await ctx.native.reminders(false)
      return r.length ? r.map(fmtReminder).join('\n') : 'No open reminders.'
    }
  }),
  defineTool({
    name: 'reminders_create',
    description: 'Create a reminder in macOS Reminders (syncs to the user\'s iPhone/Watch via iCloud) with an alert at dueAt. Use for "remind me...".',
    schema: z.object({ title: z.string().min(1), dueAt: isoInput.optional(), notes: z.string().optional(), list: z.string().optional() }),
    risk: 'confirm',
    describe: (i) => ({ title: 'Create reminder', detail: `${i.title}${i.dueAt ? `\n${localDateTime(i.dueAt)}` : ''}` }),
    run: async (i, ctx) => {
      const r = await ctx.native.createReminder(i)
      ctx.emit({ type: 'data-changed', entity: 'reminders' })
      return { text: `Created reminder: ${fmtReminder(r)}`, summary: `Reminder: ${r.title}` }
    }
  }),
  defineTool({
    name: 'reminders_complete',
    description: 'Mark a macOS reminder complete by id (get ids from reminders_list).',
    schema: z.object({ id: z.string().min(1) }),
    risk: 'confirm',
    describe: (i) => ({ title: 'Complete reminder', detail: i.id }),
    run: async (i, ctx) => {
      const r = await ctx.native.completeReminder(i.id, true)
      ctx.emit({ type: 'data-changed', entity: 'reminders' })
      return `Completed: ${r.title}`
    }
  }),

  defineTool({
    name: 'daily_briefing',
    description:
      'Gather everything for a daily briefing in one call: date/time, weather, upcoming events, tasks due, reminders, headlines and notifications. Also opens the briefing panel on screen. Use for "brief me", "how does my day look", or at a morning greeting. Sections marked unavailable must be reported as unavailable, never guessed.',
    schema: z.object({}),
    risk: 'safe',
    describe: () => ({ title: 'Daily briefing', detail: '' }),
    run: async (_i, ctx) => {
      const { buildBriefing, briefingText } = await import('../briefing')
      const b = await buildBriefing({ repos: ctx.repos, native: ctx.native, settings: ctx.settings(), pendingApprovals: 0, calendar: ctx.calendar })
      ctx.emit({ type: 'show-briefing' })
      return {
        text: briefingText(b, ctx.settings().profile.units),
        citations: b.news.data?.map((n) => ({ title: `${n.source}: ${n.title}`, url: n.link })) ?? [],
        summary: 'Briefing assembled'
      }
    }
  })
]
