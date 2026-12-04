// Calendar deletion end to end, with disposable fake calendars (no real events are touched here; the
// real EventKit path is exercised by the app's --calendar-selftest on its own throwaway events).
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { CalendarEvent, DeleteSpan } from '../../src/shared/types'
import type { CalendarSource } from '../../src/main/integrations/calendarSource'
import { GoogleCalendarClient } from '../../src/main/integrations/google/calendar'
import { matchEvents } from '../../src/main/tools/info'
import { routeGroups } from '../../src/main/llm/toolRouter'
import { Orchestrator, claimsChange, fitToBudget } from '../../src/main/llm/orchestrator'
import type { LLMProvider, NeutralMessage, RunParams, TurnResult } from '../../src/main/llm/provider'
import { harness } from './helpers'
import { parseSettings } from '../../src/main/db/repos/settings'

const ev = (id: string, title: string, start: string, extra: Partial<CalendarEvent> = {}): CalendarEvent => ({ id, title, start, end: new Date(Date.parse(start) + 3600e3).toISOString(), allDay: false, location: null, calendar: 'Home', notes: null, writable: true, recurring: false, ...extra })

/** An in-memory calendar that behaves like EventKit: deleting removes occurrences, unless told to lie. */
function fakeCalendar(initial: CalendarEvent[], opts: { deleteFails?: string; deleteLies?: boolean } = {}) {
  let events = [...initial]
  const deletes: { id: string; span: DeleteSpan }[] = []
  const src: CalendarSource = {
    id: 'macos',
    label: 'macOS Calendar',
    events: async () => events,
    createEvent: async () => {
      throw new Error('unused')
    },
    updateEvent: async () => {
      throw new Error('unused')
    },
    getEvent: async (id) => events.find((e) => e.id === id) ?? null,
    calendars: async () => [{ title: 'Home', source: 'iCloud', type: 'caldav', writable: true }],
    deleteEvent: async (id, span) => {
      deletes.push({ id, span })
      if (opts.deleteFails) throw new Error(opts.deleteFails)
      const e = events.find((x) => x.id === id)!
      const series = id.split('|')[0]
      if (!opts.deleteLies) events = events.filter((x) => (span === 'series' ? x.id.split('|')[0] !== series : span === 'future' ? !(x.id.split('|')[0] === series && x.start >= e.start) : x.id !== id))
      return { deleted: true, verified: !opts.deleteLies, title: e.title, span: e.recurring ? span : 'occurrence', recurring: !!e.recurring }
    }
  }
  const h = harness()
  ;(h.registry as unknown as { services: { calendar: () => CalendarSource } }).services.calendar = () => src
  return { h, deletes, left: () => events }
}

const pending = async (h: ReturnType<typeof harness>) => {
  for (let i = 0; i < 200 && !h.approvals.hasPending; i++) await new Promise((r) => setTimeout(r, 5))
}

const CAL = [
  ev('f1|2026-12-04T09:30:00Z', '🏎 FORMULA 1 ABU DHABI GRAND PRIX 2026 - Practice 1', '2026-12-04T09:30:00Z', { calendar: 'Formula 1', writable: false, calendarType: 'subscription' }),
  ev('f2|2026-12-06T13:00:00Z', '🏎 FORMULA 1 ABU DHABI GRAND PRIX 2026 - Race', '2026-12-06T13:00:00Z', { calendar: 'Formula 1', writable: false, calendarType: 'subscription' }),
  ev('m1|2026-12-05T14:00:00Z', 'Team Meeting', '2026-12-05T14:00:00Z'),
  ev('m2|2026-12-07T14:00:00Z', 'Team Meeting', '2026-12-07T14:00:00Z'),
  ev('h1|2026-12-05T15:00:00Z', 'Hockey practice', '2026-12-05T15:00:00Z', { recurring: true }),
  ev('h1|2026-12-12T15:00:00Z', 'Hockey practice', '2026-12-12T15:00:00Z', { recurring: true }),
  ev('h1|2026-12-19T15:00:00Z', 'Hockey practice', '2026-12-19T15:00:00Z', { recurring: true }),
  ev('j1|2026-12-08T16:00:00Z', 'Dentist', '2026-12-08T16:00:00Z', { notes: 'Appointment with John Stark', location: 'Clinic' }),
  ev('c1|2026-12-09T16:00:00Z', 'Café with Zoë', '2026-12-09T16:00:00Z')
]

describe('calendar tools are registered with the right risk', () => {
  it('has search, get, list, update and delete; delete always confirms', () => {
    const h = harness()
    for (const n of ['search_calendar_events', 'get_calendar_event', 'list_calendars', 'update_calendar_event', 'delete_calendar_event', 'calendar_list']) expect(h.registry.get(n)?.category).toBe('calendar')
    expect(h.registry.get('delete_calendar_event')!.risk).toBe('always-confirm')
    expect(h.registry.get('calendar_update')).toBeUndefined()
  })
  it('keeps the user’s permission choice across the calendar_update rename', () => {
    const s = parseSettings(JSON.stringify({ permissions: { calendar_update: 'auto' } }))
    expect(s.permissions).toMatchObject({ update_calendar_event: 'auto' })
    expect(s.permissions).not.toHaveProperty('calendar_update')
  })
})

describe('intent routing sends calendar tools for deletion requests', () => {
  for (const text of ['Delete my meeting tomorrow.', 'Remove my hockey practice on Saturday.', 'Cancel my appointment with John.', 'Delete the event called Team Meeting.', 'Remove all occurrences of this recurring event.', 'remove formula 1 events from my calander'])
    it(text, () => expect(routeGroups(text, 'standby').has('calendar')).toBe(true))
})

describe('event matching', () => {
  it('matches words case- and accent-insensitively across title, notes and calendar', () => {
    expect(matchEvents(CAL, 'formula 1').map((e) => e.id)).toEqual(['f1|2026-12-04T09:30:00Z', 'f2|2026-12-06T13:00:00Z'])
    expect(matchEvents(CAL, 'appointment with John').map((e) => e.title)).toEqual(['Dentist'])
    expect(matchEvents(CAL, 'cafe zoe')).toHaveLength(1)
    expect(matchEvents(CAL, 'the event called Team Meeting')).toHaveLength(2)
    expect(matchEvents(CAL, 'meeting', 'Formula 1')).toHaveLength(0)
  })
  it('search reports multiple matches with ids, repeat and read-only flags', async () => {
    const { h } = fakeCalendar(CAL)
    const r = await h.registry.execute('search_calendar_events', { query: 'hockey practice', start: '2026-12-01T00:00:00Z', end: '2026-12-31T00:00:00Z' }, { conversationId: 1 })
    expect(r.content).toMatch(/3 event\(s\) match/)
    expect(r.content.match(/\[repeats\]/g)).toHaveLength(3)
    const f = await h.registry.execute('search_calendar_events', { query: 'formula 1', start: '2026-12-01T00:00:00Z', end: '2026-12-31T00:00:00Z' }, { conversationId: 1 })
    expect(f.content).toMatch(/read-only: subscribed calendar/)
  })
})

describe('delete_calendar_event', () => {
  it('shows each event on a danger card, deletes after approval and verifies', async () => {
    const { h, deletes, left } = fakeCalendar(CAL)
    h.repos.settings.update({ permissions: { delete_calendar_event: 'auto' } }) // cannot make it silent
    const run = h.registry.execute('delete_calendar_event', { ids: ['m1|2026-12-05T14:00:00Z'], reason: 'user asked' }, { conversationId: 1 })
    await pending(h)
    const card = h.approvals.list()[0]
    expect(card).toMatchObject({ danger: true, level: 3, why: 'user asked' })
    expect(card.detail).toMatch(/Team Meeting/)
    h.approvals.respondOldest(true)
    const r = await run
    expect(r.status).toBe('ok')
    expect(r.content).toMatch(/Deleted and verified 1 of 1/)
    expect(deletes).toEqual([{ id: 'm1|2026-12-05T14:00:00Z', span: 'occurrence' }])
    expect(left().some((e) => e.id === 'm1|2026-12-05T14:00:00Z')).toBe(false)
    expect(left().some((e) => e.id === 'm2|2026-12-07T14:00:00Z')).toBe(true) // the other match stays
  })

  it('denial deletes nothing', async () => {
    const { h, deletes, left } = fakeCalendar(CAL)
    const run = h.registry.execute('delete_calendar_event', { ids: ['m1|2026-12-05T14:00:00Z'] }, { conversationId: 1 })
    await pending(h)
    h.approvals.respondOldest(false)
    expect((await run).status).toBe('denied')
    expect(deletes).toHaveLength(0)
    expect(left()).toHaveLength(CAL.length)
  })

  it('repeating events: one occurrence by default, the series only when asked', async () => {
    const one = fakeCalendar(CAL)
    let run = one.h.registry.execute('delete_calendar_event', { ids: ['h1|2026-12-12T15:00:00Z'] }, { conversationId: 1 })
    await pending(one.h)
    expect(one.h.approvals.list()[0].detail).toMatch(/only this date; the rest of the series stays/)
    one.h.approvals.respondOldest(true)
    expect((await run).content).toMatch(/this occurrence only/)
    expect(one.left().filter((e) => e.title === 'Hockey practice')).toHaveLength(2)

    const all = fakeCalendar(CAL)
    run = all.h.registry.execute('delete_calendar_event', { ids: ['h1|2026-12-05T15:00:00Z'], scope: 'series' }, { conversationId: 1 })
    await pending(all.h)
    expect(all.h.approvals.list()[0].title).toMatch(/whole series/)
    expect(all.h.approvals.list()[0].detail).toMatch(/EVERY occurrence/)
    all.h.approvals.respondOldest(true)
    expect((await run).content).toMatch(/whole series/)
    expect(all.left().filter((e) => e.title === 'Hockey practice')).toHaveLength(0)
  })

  it('a non-repeating event is never deleted with a wider span', async () => {
    const { h, deletes } = fakeCalendar(CAL)
    const run = h.registry.execute('delete_calendar_event', { ids: ['j1|2026-12-08T16:00:00Z'], scope: 'series' }, { conversationId: 1 })
    await pending(h)
    h.approvals.respondOldest(true)
    await run
    expect(deletes[0].span).toBe('occurrence')
  })

  it('refuses read-only subscribed calendars and explains, without calling delete', async () => {
    const { h, deletes } = fakeCalendar(CAL)
    const run = h.registry.execute('delete_calendar_event', { ids: ['f1|2026-12-04T09:30:00Z', 'f2|2026-12-06T13:00:00Z'] }, { conversationId: 1 })
    await pending(h)
    expect(h.approvals.list()[0].detail).toMatch(/2 of these are in read-only calendars/)
    h.approvals.respondOldest(true)
    const r = await run
    expect(r.isError).toBe(true)
    expect(r.content).toMatch(/subscription: remove it by unsubscribing/)
    expect(deletes).toHaveLength(0)
  })

  it('reports failure when the event is still there after a "successful" delete', async () => {
    const { h } = fakeCalendar(CAL, { deleteLies: true })
    const run = h.registry.execute('delete_calendar_event', { ids: ['m1|2026-12-05T14:00:00Z'] }, { conversationId: 1 })
    await pending(h)
    h.approvals.respondOldest(true)
    const r = await run
    expect(r.isError).toBe(true)
    expect(r.content).toMatch(/still appears in the calendar/)
  })

  it('passes a denied Calendar permission through as the real error', async () => {
    const { h } = fakeCalendar(CAL, { deleteFails: 'Calendar access is denied. Grant it in System Settings > Privacy & Security > Calendars.' })
    const run = h.registry.execute('delete_calendar_event', { ids: ['m1|2026-12-05T14:00:00Z'] }, { conversationId: 1 })
    await pending(h)
    h.approvals.respondOldest(true)
    const r = await run
    expect(r.isError).toBe(true)
    expect(r.content).toMatch(/Calendar access is denied/)
  })

  it('a stale id is reported, not silently ignored', async () => {
    const { h } = fakeCalendar(CAL)
    const run = h.registry.execute('delete_calendar_event', { ids: ['gone|2026-12-01T00:00:00Z'] }, { conversationId: 1 })
    await pending(h)
    h.approvals.respondOldest(true)
    expect((await run).content).toMatch(/not found/)
  })
})

describe('Google Calendar deletion', () => {
  let server: Server
  let port = 0
  const log: string[] = []
  const state: Record<string, { status: string; recurringEventId?: string; summary: string }> = {
    single: { status: 'confirmed', summary: 'Lunch' },
    inst_1: { status: 'confirmed', summary: 'Standup', recurringEventId: 'standup' },
    standup: { status: 'confirmed', summary: 'Standup' }
  }
  beforeAll(async () => {
    server = createServer((req, res) => {
      log.push(`${req.method} ${req.url}`)
      if (req.url?.startsWith('/users/me/calendarList')) return res.end(JSON.stringify({ items: [{ id: 'me', summary: 'Me', primary: true, accessRole: 'owner' }, { id: 'ro', summary: 'Holidays', accessRole: 'reader' }] }))
      const id = decodeURIComponent(req.url!.split('/events/')[1] ?? '')
      const ev = state[id]
      if (!ev) return ((res.statusCode = 404), res.end('{}'))
      if (req.method === 'DELETE') {
        ev.status = 'cancelled'
        res.statusCode = 204
        return res.end()
      }
      res.end(JSON.stringify({ id, ...ev, start: { dateTime: '2026-12-05T14:00:00Z' }, end: { dateTime: '2026-12-05T15:00:00Z' } }))
    }).listen(0)
    await new Promise((r) => server.once('listening', r))
    port = (server.address() as AddressInfo).port
  })
  afterAll(() => server.close())

  it('deletes one instance, verifies it is cancelled, handles 204', async () => {
    const c = new GoogleCalendarClient(async () => 't', `http://127.0.0.1:${port}`)
    const r = await c.deleteEvent('me|single', 'occurrence')
    expect(r).toMatchObject({ deleted: true, verified: true, title: 'Lunch', recurring: false })
  })
  it('deletes a whole series through its recurringEventId only when asked', async () => {
    const c = new GoogleCalendarClient(async () => 't', `http://127.0.0.1:${port}`)
    const r = await c.deleteEvent('me|inst_1', 'series')
    expect(r).toMatchObject({ verified: true, span: 'series', recurring: true })
    expect(log).toContain('DELETE /calendars/me/events/standup')
  })
  it('refuses read-only calendars', async () => {
    const c = new GoogleCalendarClient(async () => 't', `http://127.0.0.1:${port}`)
    await expect(c.deleteEvent('ro|single', 'occurrence')).rejects.toThrow(/read-only/)
  })
})

// ---- The greeting fallback ----
class Scripted implements LLMProvider {
  readonly id = 'scripted'
  readonly model = 'scripted-1'
  calls: RunParams[] = []
  constructor(private steps: ((p: RunParams) => TurnResult)[]) {}
  async run(p: RunParams): Promise<TurnResult> {
    this.calls.push({ ...p, messages: structuredClone(p.messages) })
    const r = this.steps.shift()!(p)
    for (const b of r.message.content) if (b.type === 'text') p.onText?.(b.text)
    return r
  }
  async complete(): Promise<string> {
    return '[]'
  }
  async ping(): Promise<void> {}
  async listModels(): Promise<string[]> {
    return [this.model]
  }
}
const say = (text: string): TurnResult => ({ message: { role: 'assistant', content: [{ type: 'text', text }] }, stopReason: 'end', model: 'x' })
const use = (name: string, input: unknown): TurnResult => ({ message: { role: 'assistant', content: [{ type: 'tool_use', id: 'tu_' + name, name, input }] }, stopReason: 'tool_use', model: 'x' })

describe('the greeting fallback (root cause)', () => {
  it('an over-budget request still ends with the user’s request, never a "(no response)" placeholder', () => {
    const big = 'event line '.repeat(3000)
    const msgs: NeutralMessage[] = [
      { role: 'user', content: [{ type: 'text', text: 'earlier question' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'earlier answer' }] },
      { role: 'user', content: [{ type: 'text', text: 'remove formula 1 events from my calendar' }] },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'a', name: 'calendar_list', input: {} }] },
      { role: 'user', content: [{ type: 'tool_result', toolUseId: 'a', content: big }] }
    ]
    const out = fitToBudget('system '.repeat(1500), msgs, [], 5500, 2)
    expect(JSON.stringify(out)).toMatch(/remove formula 1 events/)
    expect(JSON.stringify(out)).not.toMatch(/\(no response\)/)
    expect(out[out.length - 1].content[0].type).toBe('tool_result')
    expect(out[0].role).toBe('user')
  })

  it('a long calendar listing on Groq still reaches the model with the question intact', async () => {
    const many = Array.from({ length: 60 }, (_, i) => ev(`e${i}|2026-12-${String((i % 27) + 1).padStart(2, '0')}T10:00:00Z`, `🏎 FORMULA 1 GRAND PRIX session ${i} with a long descriptive title`, `2026-12-${String((i % 27) + 1).padStart(2, '0')}T10:00:00Z`))
    const { h } = fakeCalendar(many)
    h.repos.settings.update({ provider: 'groq' })
    const p = new Scripted([() => use('calendar_list', { start: '2026-12-01T00:00:00Z', end: '2026-12-31T00:00:00Z' }), () => say('Found them.')])
    const o = new Orchestrator({ repos: h.repos, registry: h.registry, provider: () => p, settings: () => h.repos.settings.get(), emit: h.emit, speech: () => null })
    await o.send('remove formula 1 events from my calander').done
    const second = JSON.stringify(p.calls[1].messages)
    expect(second).toMatch(/remove formula 1 events from my calander/)
    expect(second).not.toMatch(/\(no response\)/)
  })

  it('a reply that claims a deletion without any tool is corrected', async () => {
    const h = harness()
    const p = new Scripted([() => say('The Hangar dodgeball event has now been removed from your calendar.')])
    const o = new Orchestrator({ repos: h.repos, registry: h.registry, provider: () => p, settings: () => h.repos.settings.get(), emit: h.emit, speech: () => null })
    const { conversationId, done } = o.send('delete completely')
    await done
    expect(o.history(conversationId).at(-1)!.text).toMatch(/Correction: nothing was actually changed/)
  })

  it('claim detection', () => {
    expect(claimsChange('The event has now been removed from your calendar.')).toBe(true)
    expect(claimsChange("I've deleted the meeting.")).toBe(true)
    expect(claimsChange('Shall I delete it?')).toBe(false)
    expect(claimsChange('I found 3 events.')).toBe(false)
  })
})
