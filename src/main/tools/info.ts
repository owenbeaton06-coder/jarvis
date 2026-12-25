// Live information: web research, news, weather, system, calendar, reminders, daily briefing.
// Every tool reports clearly when an integration is not configured; nothing is invented.
import { execFile } from 'node:child_process'
import { z } from 'zod'
import { defineTool, type Tool, type ToolContext } from './registry'
import { Tavily } from '../integrations/tavily'
import { fetchWeather } from '../integrations/weather'
import { placeKey, savedPlaces } from '@shared/weather'
import { fetchHeadlines } from '../integrations/news'
import { systemSnapshot } from '../integrations/system'
import type { CalendarEvent, Reminder } from '@shared/types'
import { findConflicts, overlapping } from '@shared/calendar'
import { nativeCalendarSource, type CalendarSource } from '../integrations/calendarSource'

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

/** The active schedule source; falls back to macOS Calendar when no source factory is wired. */
function cal(ctx: ToolContext): CalendarSource {
  return ctx.calendar ? ctx.calendar() : nativeCalendarSource(ctx.native)
}

/** Models sometimes drop part of an event id (e.g. the "|occurrence" suffix). Resolve a partial id to
 *  the one event it can mean in the coming year; refuse when it is ambiguous (a repeating event). */
export async function resolveEventId(src: CalendarSource, id: string): Promise<string> {
  if ((await src.getEvent(id).catch(() => null)) !== null) return id
  const from = new Date(Date.now() - 31 * 86400000)
  const all = await src.events(from, new Date(Date.now() + 400 * 86400000))
  const hits = all.filter((e) => e.id === id || e.id.startsWith(`${id}|`) || e.id.endsWith(`|${id}`))
  if (hits.length === 1) return hits[0].id
  if (hits.length > 1) throw new Error(`“${hits[0].title}” repeats (${hits.length} occurrences); use the full id of the occurrence, e.g. ${hits[0].id}`)
  return id
}

const flags = (e: CalendarEvent) => `${e.recurring ? ' [repeats]' : ''}${e.writable === false ? ` [read-only${e.calendarType === 'subscription' ? ': subscribed calendar' : ''}]` : ''}`

/** Case- and accent-insensitive: every word of the query appears in the title, location, calendar or notes. */
export function matchEvents(events: CalendarEvent[], query: string, calendar?: string): CalendarEvent[] {
  const norm = (x: string) => x.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  // "formula 1 | f1 | grand prix": an event matches when every word of any one alternative appears.
  const alternatives = query
    .split(/\s*\|\s*|\s+or\s+/i)
    .map((q) => norm(q).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 0 && !['the', 'my', 'a', 'an', 'event', 'events', 'with', 'on', 'at', 'called'].includes(w)))
    .filter((ws, i, all) => ws.length || all.length === 1)
  return events.filter((e) => {
    if (calendar && norm(e.calendar) !== norm(calendar)) return false
    const hay = norm([e.title, e.location ?? '', e.calendar, e.notes ?? ''].join(' '))
    return alternatives.some((ws) => ws.every((w) => hay.includes(w)))
  })
}

/** Events overlapping a proposed slot (best effort: an unreadable calendar yields no warning, never a block). */
async function clashes(src: CalendarSource, start: string, end: string | undefined, allDay: boolean, ignoreId?: string): Promise<CalendarEvent[]> {
  if (allDay) return []
  const s = new Date(start)
  const e = end ? new Date(end) : new Date(s.getTime() + 3600000)
  try {
    return overlapping(await src.events(new Date(s.getTime() - 86400000), new Date(e.getTime() + 86400000)), s, e, ignoreId)
  } catch {
    return []
  }
}
const clashNote = (c: CalendarEvent[]) => (c.length ? `\n⚠ Overlaps with: ${c.map((x) => `${x.title} (${localDateTime(x.start)})`).join('; ')}` : '')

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
  const s = ctx.settings()
  const places = savedPlaces(s)
  if (!places.length) return 'Weather unavailable: no city is saved (Settings > System).'
  const lines = await Promise.all(
    places.map(async (loc) => {
      const tag = s.location && placeKey(loc) === placeKey(s.location) ? ' (home)' : ''
      try {
        const w = await fetchWeather(loc)
        return `${w.location}${tag}: ${Math.round(w.temperature)}°C (feels ${Math.round(w.apparent)}°C), ${w.description}, humidity ${w.humidity}%, wind ${Math.round(w.windSpeed)} km/h. Today high ${Math.round(w.high)}°C / low ${Math.round(w.low)}°C, ${w.precipProbability}% chance of precipitation.`
      } catch (e) {
        return `${loc.name}${tag}: unavailable (${e instanceof Error ? e.message : String(e)}).`
      }
    })
  )
  return lines.join('\n')
}

export const infoTools: Tool[] = [
  defineTool({
    name: 'web_search',
    description:
      'Search the live web (Tavily). Use for anything current, factual research, companies, people, prices, or "what\'s happening". Returns numbered sources with URLs; cite them in your answer as [1], [2]. One search is usually enough: answer from its results, and search again only when they genuinely do not cover the question (comparisons may need one search per item). Never repeat a near-identical query. ' +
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
        // Groq's free tier allows ~8,000 tokens a minute, so snippets stay short there.
        text: coverage + results.map((r, n) => `[${n + 1}] ${r.title}\nURL: ${r.url}${r.publishedDate ? `\nPublished: ${r.publishedDate}` : ''}\n${r.content.slice(0, (windows.length > 1 ? 700 : 1200) / (ctx.settings().provider === 'groq' ? 2 : 1))}`).join('\n\n'),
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
      const perPage = ctx.settings().provider === 'groq' ? Math.floor(9000 / pages.length) : 20000
      return { text: pages.map((p) => `URL: ${p.url}\n${p.content.slice(0, perPage)}${p.content.length > perPage ? '\n…(trimmed)' : ''}`).join('\n\n---\n\n'), citations: pages.map((p) => ({ title: p.url, url: p.url })) }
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
    description: "Current conditions and today's forecast for every city the user has saved, home marked (Open-Meteo). Unless they ask about another city, answer for home.",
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
        s.storage ? `Storage ${gb(s.storage.used)} of ${gb(s.storage.total)} GB used (${gb(s.storage.available)} GB free).` : 'Storage: unavailable.',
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
    description: "List events from the user's calendar (Google Calendar when connected, otherwise macOS Calendar) between two times. Defaults to today. Each event has an id for update_calendar_event and delete_calendar_event.",
    schema: z.object({ start: isoInput.optional(), end: isoInput.optional() }),
    risk: 'safe',
    describe: () => ({ title: 'Read calendar', detail: '' }),
    run: async (i, ctx) => {
      const start = i.start ? new Date(i.start) : startOfDay()
      const end = i.end ? new Date(i.end) : new Date(start.getTime() + 86400000)
      const src = cal(ctx)
      const ev = await src.events(start, end)
      const conflicts = findConflicts(ev)
      return ev.length
        ? `Source: ${src.label}\n${ev.length} event(s) from ${start.toDateString()} to ${end.toDateString()}:\n${ev.map((e) => `${fmtEvent(e)} id=${e.id}`).join('\n')}${conflicts.length ? `\n\n⚠ ${conflicts.length} overlap(s): ${conflicts.map((c) => `"${c.a.title}" and "${c.b.title}" (${c.minutes} min)`).join('; ')}` : ''}`
        : `Source: ${src.label}. No events between ${start.toDateString()} and ${end.toDateString()}.`
    }
  }),
  defineTool({
    name: 'calendar_create',
    description: "Create an event in the user's calendar (Google Calendar when connected, otherwise macOS Calendar). Times are local ISO-8601 (e.g. 2026-11-29T14:00). Defaults to 1 hour and the primary calendar. Overlaps with existing events are shown to the user and reported back; mention them.",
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
    describe: async (i, ctx) => {
      const c = await clashes(cal(ctx), i.start, i.end, i.allDay)
      return { title: 'Create calendar event', detail: `${i.title}\n${localDateTime(i.start)}${i.end ? ` – ${localDateTime(i.end)}` : ''}${i.location ? `\n@ ${i.location}` : ''}${clashNote(c)}`, danger: c.length > 0 }
    },
    run: async (i, ctx) => {
      const src = cal(ctx)
      const c = await clashes(src, i.start, i.end, i.allDay)
      const e = await src.createEvent(i)
      ctx.emit({ type: 'data-changed', entity: 'calendar' })
      return { text: `Created: ${fmtEvent(e)} id=${e.id}${c.length ? `\nConflict: it overlaps ${c.map((x) => `"${x.title}" at ${localDateTime(x.start)}`).join(', ')}. Tell the user.` : ''}`, summary: `Event: ${e.title}${c.length ? ' (overlaps)' : ''}` }
    }
  }),
  defineTool({
    name: 'update_calendar_event',
    description: 'Edit an existing calendar event by id (from calendar_list or search_calendar_events): rename, reschedule (moving the start keeps the duration unless end is given), change location or notes. Recurring events: only that occurrence changes.',
    schema: z.object({
      id: z.string().min(3),
      title: z.string().min(1).optional(),
      start: isoInput.optional(),
      end: isoInput.optional(),
      allDay: z.boolean().optional(),
      location: z.string().optional().describe('empty string clears it'),
      notes: z.string().optional()
    }),
    risk: 'confirm',
    defaultMode: 'ask',
    describe: async (i, ctx) => {
      const src = cal(ctx)
      const cur = await src.getEvent(await resolveEventId(src, i.id).catch(() => i.id))
      if (!cur) return { title: 'Edit calendar event', detail: `Event ${i.id} (could not be loaded)` }
      const start = i.start ?? cur.start
      const end = i.end ?? (i.start ? new Date(Date.parse(i.start) + Date.parse(cur.end) - Date.parse(cur.start)).toISOString() : cur.end)
      const changes = [
        i.title && i.title !== cur.title ? `Title: ${cur.title} → ${i.title}` : '',
        i.start || i.end ? `When: ${localDateTime(cur.start)} → ${localDateTime(start)} – ${localDateTime(end)}` : '',
        i.location !== undefined ? `Location: ${cur.location ?? '(none)'} → ${i.location || '(none)'}` : '',
        i.notes !== undefined ? 'Notes updated' : ''
      ].filter(Boolean)
      const c = i.start || i.end ? await clashes(src, start, end, i.allDay ?? cur.allDay, cur.id) : []
      return { title: `Edit "${cur.title}"`, detail: `${changes.join('\n') || 'No changes'}${clashNote(c)}`, danger: c.length > 0 }
    },
    run: async (i, ctx) => {
      const { id: given, ...patch } = i
      if (!Object.values(patch).some((v) => v !== undefined)) return 'Error: nothing to change.'
      const src = cal(ctx)
      const id = await resolveEventId(src, given)
      const e = await src.updateEvent(id, patch)
      const c = i.start || i.end ? await clashes(src, e.start, e.end, e.allDay, e.id) : []
      ctx.emit({ type: 'data-changed', entity: 'calendar' })
      return { text: `Updated: ${fmtEvent(e)} id=${e.id}${c.length ? `\nConflict: now overlaps ${c.map((x) => `"${x.title}"`).join(', ')}.` : ''}`, summary: `Event updated: ${e.title}` }
    }
  }),
  defineTool({
    name: 'calendar_conflicts',
    description: 'Find overlapping (double-booked) events in the coming days. Use for "any conflicts this week?", or before planning.',
    schema: z.object({ days: z.number().int().min(1).max(60).default(7) }),
    risk: 'safe',
    describe: () => ({ title: 'Check calendar conflicts', detail: '' }),
    run: async (i, ctx) => {
      const start = new Date()
      const src = cal(ctx)
      const ev = await src.events(start, new Date(start.getTime() + i.days * 86400000))
      const c = findConflicts(ev)
      if (!c.length) return { text: `Source: ${src.label}. No overlapping events in the next ${i.days} day(s) (${ev.length} event(s) checked).`, summary: 'No conflicts' }
      return {
        text: `Source: ${src.label}. ${c.length} conflict(s) in the next ${i.days} day(s):\n${c.map((x) => `• ${localDateTime(x.a.start)}: "${x.a.title}" [${x.a.calendar}] overlaps "${x.b.title}" [${x.b.calendar}] by ${x.minutes} min (ids ${x.a.id}, ${x.b.id})`).join('\n')}`,
        summary: `${c.length} calendar conflict(s)`
      }
    }
  }),
  defineTool({
    name: 'search_calendar_events',
    description: 'Find calendar events by words in the title, location, calendar or notes (e.g. "hockey practice", "John") within a date range (default: today through the next 60 days). Separate alternative names with | to catch every way an event may be written (e.g. "formula 1 | f1 | grand prix"). Use this before deleting or editing an event the user describes. Shows whether each event repeats or is read-only.',
    schema: z.object({
      query: z.string().max(200).default('').describe('words to match; empty lists every event in the range'),
      start: isoInput.optional(),
      end: isoInput.optional(),
      calendar: z.string().optional().describe('only this calendar')
    }),
    risk: 'safe',
    describe: (i) => ({ title: 'Search calendar', detail: i.query }),
    run: async (i, ctx) => {
      const start = i.start ? new Date(i.start) : startOfDay()
      const end = i.end ? new Date(i.end) : new Date(start.getTime() + 60 * 86400000)
      if (end.getTime() - start.getTime() > 400 * 86400000) throw new Error('Search at most about a year at a time.')
      const src = cal(ctx)
      const found = matchEvents(await src.events(start, end), i.query, i.calendar)
      const range = `${start.toDateString()} – ${end.toDateString()}`
      if (!found.length) return { text: `Source: ${src.label}. No events match “${i.query}” between ${range}.`, summary: 'No matches' }
      return {
        text: `Source: ${src.label}. ${found.length} event(s) match “${i.query}” between ${range}:\n${found.map((e) => `${fmtEvent(e)}${flags(e)} id=${e.id}`).join('\n')}`,
        summary: `${found.length} match${found.length === 1 ? '' : 'es'}`
      }
    }
  }),
  defineTool({
    name: 'get_calendar_event',
    description: 'Full details of one calendar event by id: time, calendar, location, notes, whether it repeats and whether it can be changed.',
    schema: z.object({ id: z.string().min(3) }),
    risk: 'safe',
    describe: (i) => ({ title: 'Read calendar event', detail: i.id }),
    run: async (i, ctx) => {
      const src = cal(ctx)
      const e = await src.getEvent(await resolveEventId(src, i.id))
      if (!e) throw new Error('No event with that id (it may have been deleted or moved). Search again.')
      return `${fmtEvent(e)}${flags(e)} id=${e.id}${e.notes ? `\nNotes: ${e.notes.slice(0, 1500)}` : ''}`
    }
  }),
  defineTool({
    name: 'list_calendars',
    description: "List the user's calendars, which can be changed and which are read-only (subscribed or shared).",
    schema: z.object({}),
    risk: 'safe',
    describe: () => ({ title: 'List calendars', detail: '' }),
    run: async (_i, ctx) => {
      const src = cal(ctx)
      const list = await src.calendars()
      return `Source: ${src.label}\n${list.map((c) => `• ${c.title} (${c.source}, ${c.type})${c.writable ? '' : ' — read-only'}${c.id ? ` id=${c.id}` : ''}`).join('\n')}`
    }
  }),
  defineTool({
    name: 'delete_calendar_event',
    description:
      'Delete calendar events by id (from search_calendar_events or calendar_list). Find the events first; if several match and the user did not clearly mean all of them, ask which before calling. The user always confirms on a card showing each event. scope applies to repeating events: "occurrence" (default: only that date), "future" (that date and later), "series" (every occurrence) — use future/series only when the user explicitly asks for it. Each deletion is verified; report exactly what the result says.',
    schema: z.object({
      ids: z.array(z.string().min(3)).min(1).max(50),
      scope: z.enum(['occurrence', 'future', 'series']).default('occurrence'),
      reason: z.string().max(240).optional()
    }),
    risk: 'always-confirm',
    describe: async (i, ctx) => {
      const src = cal(ctx)
      const rows = await Promise.all(i.ids.map(async (id) => src.getEvent(await resolveEventId(src, id).catch(() => id)).catch(() => null)))
      const lines = rows.map((e, n) => (e ? `${fmtEvent(e)}${flags(e)}${e.recurring ? (i.scope === 'series' ? '  → EVERY occurrence of this series' : i.scope === 'future' ? '  → this and all later occurrences' : '  → only this date; the rest of the series stays') : ''}` : `• (not found: ${i.ids[n]})`))
      const readOnly = rows.filter((e) => e?.writable === false).length
      const series = i.scope !== 'occurrence' && rows.some((e) => e?.recurring)
      return {
        title: `Delete ${i.ids.length} calendar event${i.ids.length === 1 ? '' : 's'}${series ? ` (${i.scope === 'series' ? 'whole series' : 'this and future'})` : ''}`,
        detail: `${lines.join('\n')}${readOnly ? `\n\n${readOnly} of these are in read-only calendars and cannot be deleted.` : ''}`,
        setting: `${src.label}`,
        why: i.reason,
        reversible: 'No: deleted events are not kept by JARVIS. (Calendar apps may offer Undo right away.)',
        danger: true,
        level: 3
      }
    },
    run: async (i, ctx) => {
      const src = cal(ctx)
      const done: string[] = []
      const failed: string[] = []
      for (const given of i.ids) {
        let id = given
        try {
          id = await resolveEventId(src, given)
        } catch (err) {
          failed.push(`✗ ${given}: ${err instanceof Error ? err.message : String(err)}`)
          continue
        }
        const e = await src.getEvent(id).catch(() => null)
        if (!e) {
          failed.push(`✗ ${id}: not found (already deleted, or the id is stale; search again)`)
          continue
        }
        if (e.writable === false) {
          failed.push(`✗ “${e.title}”: in the read-only calendar “${e.calendar}”${e.calendarType === 'subscription' ? ' (a subscription: remove it by unsubscribing in the Calendar app)' : ''}`)
          continue
        }
        try {
          const r = await src.deleteEvent(id, e.recurring ? i.scope : 'occurrence')
          // Independent check through the same read path the agenda uses.
          const still = r.span === 'occurrence' ? await src.getEvent(id).catch(() => null) : null
          if (r.verified && !still) done.push(`✓ “${r.title}” (${localDateTime(e.start)})${r.recurring ? ` — ${r.span === 'series' ? 'whole series' : r.span === 'future' ? 'this and later occurrences' : 'this occurrence only'}` : ''}`)
          else failed.push(`✗ “${r.title}”: the delete was sent but the event still appears in the calendar`)
        } catch (err) {
          failed.push(`✗ “${e.title}”: ${err instanceof Error ? err.message : String(err)}`)
        }
      }
      if (done.length) ctx.emit({ type: 'data-changed', entity: 'calendar' })
      const text = `Deleted and verified ${done.length} of ${i.ids.length}:\n${[...done, ...failed].join('\n')}`
      if (!done.length) throw new Error(text)
      return { text, summary: `Deleted ${done.length}${failed.length ? `, ${failed.length} failed` : ''}` }
    }
  }),
  defineTool({
    name: 'remove_calendar',
    description:
      'Unsubscribe from / remove a whole subscribed or shared read-only calendar on this Mac (e.g. a sports schedule or holiday feed), by name or id from list_calendars. Use when the user wants to get rid of events that are in a read-only subscribed calendar. Never removes the user’s own editable calendars, the default calendar or Birthdays. The user always confirms first; removal is verified.',
    schema: z.object({ calendar: z.string().min(1).describe('calendar name or id'), reason: z.string().max(240).optional() }),
    risk: 'always-confirm',
    category: 'calendar',
    describe: async (i, ctx) => {
      if (process.platform !== 'darwin' || !ctx.native.available) throw new Error('Removing calendars works only in the JARVIS Mac app.')
      const c = await ctx.native.calendarInfo(i.calendar)
      // Refused here, before any confirmation card: nothing to approve.
      if (!c.removable) throw new Error(c.reason ?? `“${c.title}” cannot be removed by JARVIS.`)
      const synced = c.sourceType !== 'local' && c.sourceType !== 'subscribed'
      return {
        title: `Remove the “${c.title}” calendar`,
        detail: [
          `${c.type === 'subscription' ? 'Subscribed' : 'Shared read-only'} calendar in ${c.source}, with ${c.upcomingEvents} event${c.upcomingEvents === 1 ? '' : 's'} in the next 12 months.`,
          'All of its events disappear from Calendar.',
          synced ? `It is synced through ${c.source}, so it is removed from your other devices too.` : 'It is stored on this Mac only.'
        ].join('\n'),
        setting: `Calendars › ${c.title}`,
        why: i.reason,
        reversible: 'Only by subscribing again with the calendar’s original link (macOS does not let JARVIS read it, so JARVIS cannot re-subscribe for you).',
        danger: true,
        level: 3
      }
    },
    run: async (i, ctx) => {
      try {
        const r = await ctx.native.removeCalendar(i.calendar)
        if (!r.verified) throw new Error(`macOS reported removing “${r.title}”, but it still appears. Remove it in the Calendar app: right-click it in the sidebar and choose Unsubscribe or Delete.`)
        ctx.emit({ type: 'data-changed', entity: 'calendar' })
        return { text: `Removed the “${r.title}” calendar (${r.source}); its ${r.upcomingEvents} upcoming event(s) are gone. Verified: it no longer appears in Calendar.`, summary: `Removed ${r.title}` }
      } catch (e) {
        // macOS refused: open Calendar so the user can do it in two clicks.
        if (process.platform === 'darwin' && !process.env.VITEST) execFile('/usr/bin/open', ['-a', 'Calendar'], () => undefined)
        throw e
      }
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
      const { buildBriefing, briefingText } = await import('../insight/briefing')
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
