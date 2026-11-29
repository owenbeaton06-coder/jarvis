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
  if (!key) throw new Error('Web search is not configured. Add a Tavily API key in Settings > Integrations.')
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
      'Search the live web (Tavily). Use for anything current, factual research, companies, people, prices, or "what\'s happening". Returns numbered sources with URLs; cite them in your answer as [1], [2]. Run several searches for comparisons.',
    schema: z.object({
      query: z.string().min(2),
      topic: z.enum(['general', 'news']).default('general'),
      maxResults: z.number().int().min(1).max(10).default(6),
      days: z.number().int().min(1).max(30).optional().describe('news only: limit to the last N days')
    }),
    risk: 'safe',
    describe: (i) => ({ title: 'Web search', detail: i.query }),
    run: async (i, ctx) => {
      const results = await tavily(ctx).search(i.query, { topic: i.topic, maxResults: i.maxResults, days: i.days }, ctx.signal)
      if (!results.length) return 'No results.'
      return {
        text: results.map((r, n) => `[${n + 1}] ${r.title}\nURL: ${r.url}${r.publishedDate ? `\nPublished: ${r.publishedDate}` : ''}\n${r.content.slice(0, 1200)}`).join('\n\n'),
        citations: results.map((r) => ({ title: r.title, url: r.url })),
        summary: `${results.length} results for “${i.query}”`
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
    run: async () => {
      const s = await systemSnapshot()
      const gb = (n: number) => (n / 1024 ** 3).toFixed(1)
      return [
        `CPU load ${s.cpuLoad}% across ${s.cpuCores.length} cores.`,
        `Memory ${gb(s.memUsed)} of ${gb(s.memTotal)} GB in use.`,
        s.battery?.hasBattery ? `Battery ${s.battery.percent}%${s.battery.charging ? ', charging' : ''}${s.battery.timeRemaining ? `, ~${s.battery.timeRemaining} min remaining` : ''}.` : 'No battery (desktop power).',
        `Network ${s.network.online ? 'online' : 'OFFLINE'}${s.network.ssid ? ` via Wi-Fi “${s.network.ssid}”` : s.network.iface ? ` via ${s.network.iface}` : ''}.`,
        `Uptime ${Math.round(s.uptime / 3600)} h.`,
        s.topProcesses.length ? `Busiest: ${s.topProcesses.map((p) => `${p.name} ${p.cpu}%`).join(', ')}.` : ''
      ].join(' ')
    }
  }),

  defineTool({
    name: 'calendar_list',
    description: 'List events from macOS Calendar (all accounts the user has added: iCloud, Google, Exchange...) between two times. Defaults to today.',
    schema: z.object({ start: isoInput.optional(), end: isoInput.optional() }),
    risk: 'safe',
    describe: () => ({ title: 'Read calendar', detail: '' }),
    run: async (i, ctx) => {
      const start = i.start ? new Date(i.start) : startOfDay()
      const end = i.end ? new Date(i.end) : new Date(start.getTime() + 86400000)
      const ev = await ctx.native.events(start, end)
      return ev.length ? `${ev.length} event(s) from ${start.toDateString()} to ${end.toDateString()}:\n${ev.map(fmtEvent).join('\n')}` : `No events between ${start.toDateString()} and ${end.toDateString()}.`
    }
  }),
  defineTool({
    name: 'calendar_create',
    description: 'Create an event in macOS Calendar. Times are local ISO-8601 (e.g. 2026-11-29T14:00). Defaults to 1 hour and the default calendar.',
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
      const e = await ctx.native.createEvent(i)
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
      'Gather everything for a daily briefing in one call: date/time, weather, today\'s calendar, reminders due, top tasks, and headlines. Use when asked for a briefing, "how does my day look", or at a morning greeting.',
    schema: z.object({}),
    risk: 'safe',
    describe: () => ({ title: 'Daily briefing', detail: '' }),
    run: async (_i, ctx) => {
      const now = new Date()
      const sections: string[] = [`DATE/TIME: ${now.toLocaleString('en-CA', { dateStyle: 'full', timeStyle: 'short' })}`]
      const settle = async (label: string, f: () => Promise<string>): Promise<string> => {
        try {
          return `${label}: ${await f()}`
        } catch (e) {
          return `${label}: unavailable (${e instanceof Error ? e.message : String(e)})`
        }
      }
      const citations: { title: string; url: string }[] = []
      const parts = await Promise.all([
        settle('WEATHER', () => weatherText(ctx)),
        settle('CALENDAR TODAY', async () => {
          const ev = await ctx.native.events(now, new Date(startOfDay().getTime() + 86400000))
          return ev.length ? '\n' + ev.map(fmtEvent).join('\n') : 'nothing further scheduled today'
        }),
        settle('REMINDERS DUE', async () => {
          const eod = startOfDay().getTime() + 86400000
          const r = (await ctx.native.reminders(false)).filter((x) => x.dueAt && Date.parse(x.dueAt) < eod)
          return r.length ? '\n' + r.map(fmtReminder).join('\n') : 'none due today'
        }),
        settle('TOP TASKS', async () => {
          const t = ctx.repos.tasks.list('open', 6)
          const overdue = t.filter((x) => x.dueAt && Date.parse(x.dueAt) < now.getTime()).length
          return t.length ? `${overdue ? `${overdue} overdue. ` : ''}\n` + t.map((x) => `• [${x.priority}] ${x.title}${x.dueAt ? ` (due ${localDateTime(x.dueAt)})` : ''}`).join('\n') : 'task list is clear'
        }),
        settle('HEADLINES', async () => {
          const n = (await fetchHeadlines(ctx.settings().newsFeeds, 3)).slice(0, 6)
          n.forEach((x) => citations.push({ title: `${x.source}: ${x.title}`, url: x.link }))
          return '\n' + n.map((x, k) => `[${k + 1}] ${x.title} — ${x.source}`).join('\n')
        })
      ])
      sections.push(...parts)
      return { text: sections.join('\n\n'), citations, summary: 'Briefing assembled' }
    }
  })
]
