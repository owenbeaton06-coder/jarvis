// Google Calendar API v3 (https://developers.google.com/calendar/api/v3/reference).
// Scopes: calendar.calendarlist.readonly (which calendars exist) + calendar.events (read/create/edit events).
import type { CalendarEvent } from '@shared/types'
import type { EventPatch } from '../native'

const API = 'https://www.googleapis.com/calendar/v3'

interface GEvent {
  id: string
  status?: string
  summary?: string
  location?: string
  description?: string
  start: { dateTime?: string; date?: string }
  end: { dateTime?: string; date?: string }
  recurringEventId?: string
  recurrence?: string[]
}
interface GCal {
  id: string
  summary: string
  primary?: boolean
  selected?: boolean
  hidden?: boolean
  accessRole: string
}

export class GoogleCalendarClient {
  constructor(
    private token: (force?: boolean) => Promise<string>,
    private api = API
  ) {}

  private async req<T>(path: string, init: RequestInit = {}, retry = true): Promise<T> {
    const res = await fetch(`${this.api}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${await this.token()}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
      signal: AbortSignal.timeout(20000)
    }).catch(() => {
      throw new Error('Cannot reach Google Calendar (network).')
    })
    if (res.status === 401 && retry) {
      await this.token(true)
      return this.req<T>(path, init, false)
    }
    if (!res.ok) {
      const msg = ((await res.json().catch(() => ({}))) as { error?: { message?: string } }).error?.message ?? `HTTP ${res.status}`
      throw new Error(res.status === 403 && /insufficient|scope/i.test(msg) ? 'JARVIS lacks permission for that in Google Calendar. Reconnect Google Calendar to grant it.' : `Google Calendar error: ${msg}`)
    }
    if (res.status === 204) return undefined as T
    return (await res.json()) as T
  }

  async calendars(): Promise<GCal[]> {
    const r = await this.req<{ items?: GCal[] }>('/users/me/calendarList?minAccessRole=reader&maxResults=100')
    return r.items ?? []
  }

  /** Events from every calendar shown in the user's Google Calendar (selected & not hidden). */
  async events(start: Date, end: Date): Promise<CalendarEvent[]> {
    const cals = (await this.calendars()).filter((c) => (c.selected ?? c.primary) && !c.hidden)
    const per = await Promise.all(
      cals.map(async (c) => {
        const q = new URLSearchParams({ timeMin: start.toISOString(), timeMax: end.toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '100' })
        const r = await this.req<{ items?: GEvent[] }>(`/calendars/${encodeURIComponent(c.id)}/events?${q}`).catch(() => ({ items: [] as GEvent[] }))
        const writable = ['owner', 'writer'].includes(c.accessRole)
        return (r.items ?? []).filter((e) => e.status !== 'cancelled').map((e) => ({ ...toEvent(e, c.summary, c.id), writable }))
      })
    )
    return per.flat().sort((a, b) => a.start.localeCompare(b.start))
  }

  async createEvent(e: { title: string; start: string; end?: string; allDay?: boolean; location?: string; notes?: string; calendar?: string; alertMinutes?: number }, timeZone: string): Promise<CalendarEvent> {
    const cals = await this.calendars()
    const target = (e.calendar && cals.find((c) => c.summary.toLowerCase() === e.calendar!.toLowerCase() && ['owner', 'writer'].includes(c.accessRole))) || cals.find((c) => c.primary)
    if (!target) throw new Error('No writable Google calendar was found.')
    const start = new Date(e.start)
    const end = e.end ? new Date(e.end) : new Date(start.getTime() + (e.allDay ? 86400000 : 3600000))
    const day = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    const body = {
      summary: e.title,
      location: e.location,
      description: e.notes,
      start: e.allDay ? { date: day(start) } : { dateTime: start.toISOString(), timeZone },
      end: e.allDay ? { date: day(end) } : { dateTime: end.toISOString(), timeZone },
      ...(e.alertMinutes !== undefined ? { reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: e.alertMinutes }] } } : {})
    }
    const created = await this.req<GEvent>(`/calendars/${encodeURIComponent(target.id)}/events`, { method: 'POST', body: JSON.stringify(body) })
    return toEvent(created, target.summary, target.id)
  }

  private splitId(id: string): { cid: string; eid: string } {
    const i = id.lastIndexOf('|')
    if (i <= 0) throw new Error('Not a Google Calendar event id.')
    return { cid: id.slice(0, i), eid: id.slice(i + 1) }
  }

  async getEvent(id: string): Promise<CalendarEvent> {
    const { cid, eid } = this.splitId(id)
    const cal = (await this.calendars()).find((c) => c.id === cid)
    return toEvent(await this.req<GEvent>(`/calendars/${encodeURIComponent(cid)}/events/${encodeURIComponent(eid)}`), cal?.summary ?? cid, cid)
  }

  /** Edit one event (PATCH: only the given fields change; moving the start keeps the duration). */
  async updateEvent(id: string, p: EventPatch, timeZone: string): Promise<CalendarEvent> {
    const { cid, eid } = this.splitId(id)
    const cur = await this.req<GEvent>(`/calendars/${encodeURIComponent(cid)}/events/${encodeURIComponent(eid)}`)
    const cal = (await this.calendars()).find((c) => c.id === cid)
    if (cal && !['owner', 'writer'].includes(cal.accessRole)) throw new Error(`The "${cal.summary}" calendar is read-only.`)
    const body: Record<string, unknown> = {}
    if (p.title !== undefined) body.summary = p.title
    if (p.location !== undefined) body.location = p.location
    if (p.notes !== undefined) body.description = p.notes
    if (p.start !== undefined || p.end !== undefined || p.allDay !== undefined) {
      const old = toEvent(cur, '', cid)
      const allDay = p.allDay ?? old.allDay
      const start = p.start ? new Date(p.start) : new Date(old.start)
      const end = p.end ? new Date(p.end) : new Date(start.getTime() + (Date.parse(old.end) - Date.parse(old.start)))
      if (end < start) throw new Error('end is before start')
      const day = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
      body.start = allDay ? { date: day(start) } : { dateTime: start.toISOString(), timeZone }
      body.end = allDay ? { date: day(end.getTime() === start.getTime() ? new Date(start.getTime() + 86400000) : end) } : { dateTime: end.toISOString(), timeZone }
    }
    const updated = await this.req<GEvent>(`/calendars/${encodeURIComponent(cid)}/events/${encodeURIComponent(eid)}`, { method: 'PATCH', body: JSON.stringify(body) })
    return toEvent(updated, cal?.summary ?? cid, cid)
  }

  /** Deletes one occurrence (the instance id) or the whole series (its recurringEventId), then re-reads
   *  it to verify Google reports it cancelled or gone. "future" needs an RRULE rewrite and is refused. */
  async deleteEvent(id: string, span: 'occurrence' | 'future' | 'series'): Promise<{ deleted: boolean; verified: boolean; title: string; span: 'occurrence' | 'future' | 'series'; recurring: boolean }> {
    const { cid, eid } = this.splitId(id)
    const cal = (await this.calendars()).find((c) => c.id === cid)
    if (cal && !['owner', 'writer'].includes(cal.accessRole)) throw new Error(`The "${cal.summary}" calendar is read-only; its events cannot be deleted.`)
    const path = (x: string) => `/calendars/${encodeURIComponent(cid)}/events/${encodeURIComponent(x)}`
    const cur = await this.req<GEvent>(path(eid)).catch(() => null)
    if (!cur || cur.status === 'cancelled') throw new Error('That event no longer exists (it may already have been deleted).')
    const recurring = !!(cur.recurringEventId || cur.recurrence?.length)
    if (recurring && span === 'future') throw new Error('Deleting "this and following" occurrences is not supported for Google Calendar yet. Delete single occurrences, or the whole series.')
    const target = recurring && span === 'series' ? (cur.recurringEventId ?? eid) : eid
    await this.req<void>(path(target), { method: 'DELETE' })
    const after = await this.req<GEvent>(path(target)).catch(() => null)
    return { deleted: true, verified: !after || after.status === 'cancelled', title: cur.summary ?? '(untitled)', span: recurring ? span : 'occurrence', recurring }
  }
}

export interface GoogleCalendarInfo {
  title: string
  source: string
  type: string
  writable: boolean
}

/** Every calendar in the user's list, with whether JARVIS may change its events. */
export async function googleCalendars(c: GoogleCalendarClient): Promise<GoogleCalendarInfo[]> {
  return (await c.calendars()).map((x) => ({ title: x.summary, source: 'Google', type: x.primary ? 'primary' : 'google', writable: ['owner', 'writer'].includes(x.accessRole) }))
}

function toEvent(e: GEvent, calendar: string, calendarId: string): CalendarEvent {
  const allDay = !!e.start.date
  // All-day dates are local calendar days; express them at local midnight.
  const at = (x: { dateTime?: string; date?: string }) => (x.dateTime ? new Date(x.dateTime).toISOString() : new Date(`${x.date}T00:00:00`).toISOString())
  return { id: `${calendarId}|${e.id}`, title: e.summary ?? '(untitled)', start: at(e.start), end: at(e.end), allDay, location: e.location ?? null, calendar, notes: e.description ?? null, recurring: !!(e.recurringEventId || e.recurrence?.length) }
}
