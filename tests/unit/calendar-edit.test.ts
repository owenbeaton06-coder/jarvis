import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { CalendarEvent } from '../../src/shared/types'
import { conflictIds, findConflicts, overlapping } from '../../src/shared/calendar'
import { GoogleCalendarClient } from '../../src/main/integrations/google/calendar'
import type { CalendarSource } from '../../src/main/integrations/calendarSource'
import { harness } from './helpers'

const ev = (id: string, title: string, start: string, end: string, allDay = false): CalendarEvent => ({ id, title, start, end, allDay, location: null, calendar: 'Work', notes: null })

describe('conflict detection', () => {
  const day = [
    ev('a', 'Standup', '2026-11-30T14:00:00Z', '2026-11-30T14:30:00Z'),
    ev('b', 'Design review', '2026-11-30T14:15:00Z', '2026-11-30T15:00:00Z'),
    ev('c', 'Lunch', '2026-11-30T17:00:00Z', '2026-11-30T18:00:00Z'),
    ev('d', 'Back-to-back', '2026-11-30T18:00:00Z', '2026-11-30T18:30:00Z'),
    ev('h', 'Holiday', '2026-11-30T05:00:00Z', '2026-12-01T05:00:00Z', true)
  ]
  it('finds overlaps, ignores touching events and all-day events', () => {
    const c = findConflicts(day)
    expect(c).toHaveLength(1)
    expect([c[0].a.title, c[0].b.title, c[0].minutes]).toEqual(['Standup', 'Design review', 15])
    expect(conflictIds(day)).toEqual(new Set(['a', 'b']))
  })
  it('checks a proposed slot', () => {
    expect(overlapping(day, new Date('2026-11-30T17:30:00Z'), new Date('2026-11-30T18:15:00Z')).map((e) => e.id)).toEqual(['c', 'd'])
    expect(overlapping(day, new Date('2026-11-30T15:00:00Z'), new Date('2026-11-30T17:00:00Z'))).toHaveLength(0)
    expect(overlapping(day, new Date('2026-11-30T14:00:00Z'), new Date('2026-11-30T14:30:00Z'), 'a').map((e) => e.id)).toEqual(['b'])
  })
})

describe('Google Calendar editing', () => {
  let api: Server
  let port = 0
  const patches: { path: string; body: Record<string, unknown> }[] = []
  beforeAll(async () => {
    api = createServer((req, res) => {
      let body = ''
      req.on('data', (c) => (body += c))
      req.on('end', () => {
        const url = new URL(req.url!, 'http://x')
        res.setHeader('content-type', 'application/json')
        if (url.pathname === '/users/me/calendarList') return res.end(JSON.stringify({ items: [{ id: 'owen@example.com', summary: 'Owen', primary: true, selected: true, accessRole: 'owner' }, { id: 'team@x', summary: 'Team', selected: true, accessRole: 'reader' }] }))
        const cur = { id: 'e1', summary: 'Dentist', start: { dateTime: '2026-12-01T15:00:00Z' }, end: { dateTime: '2026-12-01T15:45:00Z' } }
        if (req.method === 'PATCH') {
          const b = JSON.parse(body)
          patches.push({ path: url.pathname, body: b })
          return res.end(JSON.stringify({ ...cur, ...(b.summary ? { summary: b.summary } : {}), ...(b.start ? { start: b.start, end: b.end } : {}) }))
        }
        if (url.pathname.includes('/events/')) return res.end(JSON.stringify(cur))
        res.writeHead(404).end('{}')
      })
    })
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r))
    port = (api.address() as AddressInfo).port
  })
  afterAll(() => api.close())

  it('PATCHes only the changed fields and keeps the duration when moving the start', async () => {
    const c = new GoogleCalendarClient(async () => 't', `http://127.0.0.1:${port}`)
    const e = await c.updateEvent('owen@example.com|e1', { start: '2026-12-02T16:00:00Z' }, 'America/Toronto')
    expect(patches[0].path).toBe('/calendars/owen%40example.com/events/e1')
    expect(patches[0].body).toEqual({ start: { dateTime: '2026-12-02T16:00:00.000Z', timeZone: 'America/Toronto' }, end: { dateTime: '2026-12-02T16:45:00.000Z', timeZone: 'America/Toronto' } })
    expect(e.start).toBe('2026-12-02T16:00:00.000Z')
    await c.updateEvent('owen@example.com|e1', { title: 'Dentist (Dr. Banner)' }, 'America/Toronto')
    expect(patches[1].body).toEqual({ summary: 'Dentist (Dr. Banner)' })
  })

  it('refuses to edit read-only calendars', async () => {
    const c = new GoogleCalendarClient(async () => 't', `http://127.0.0.1:${port}`)
    await expect(c.updateEvent('team@x|e1', { title: 'x' }, 'UTC')).rejects.toThrow(/read-only/)
  })
})

describe('calendar tools', () => {
  const fake = () => {
    const events: CalendarEvent[] = [ev('cal|m1', 'Board meeting', '2026-12-03T15:00:00Z', '2026-12-03T16:00:00Z'), ev('cal|m2', 'Lab time', '2026-12-03T15:30:00Z', '2026-12-03T17:00:00Z')]
    const created: unknown[] = []
    const updated: unknown[] = []
    const src: CalendarSource = {
      id: 'google',
      label: 'Google Calendar',
      events: async () => events,
      createEvent: async (e) => (created.push(e), ev('n1', e.title, new Date(e.start).toISOString(), new Date(e.end ?? Date.parse(e.start) + 3600e3).toISOString())),
      updateEvent: async (id, p) => (updated.push({ id, ...p }), { ...events.find((x) => x.id === id)!, ...(p.title ? { title: p.title } : {}) }),
      getEvent: async (id) => events.find((x) => x.id === id) ?? null,
      deleteEvent: async () => {
        throw new Error('not used')
      },
      calendars: async () => []
    }
    const h = harness()
    ;(h.registry as unknown as { services: { calendar: () => CalendarSource } }).services.calendar = () => src
    return { h, created, updated }
  }

  it('calendar_create warns about overlaps on the approval card and in the result', async () => {
    const { h, created } = fake()
    h.repos.settings.update({ permissions: { calendar_create: 'ask' } })
    const run = h.registry.execute('calendar_create', { title: 'Call Pepper', start: '2026-12-03T15:45:00Z' }, { conversationId: 1 })
    for (let i = 0; i < 100 && !h.approvals.hasPending; i++) await new Promise((r) => setTimeout(r, 10))
    const card = h.approvals.list()[0]
    expect(card.detail).toMatch(/Overlaps with: Board meeting.*Lab time/)
    expect(card.danger).toBe(true)
    h.approvals.respondOldest(true)
    const r = await run
    expect(r.content).toMatch(/Conflict: it overlaps "Board meeting"/)
    expect(created).toHaveLength(1)
  })

  it('update_calendar_event asks with before → after and declining changes nothing', async () => {
    const { h, updated } = fake()
    const run = h.registry.execute('update_calendar_event', { id: 'cal|m1', title: 'Board meeting (moved)', start: '2026-12-04T15:00:00Z' }, { conversationId: 1 })
    for (let i = 0; i < 100 && !h.approvals.hasPending; i++) await new Promise((r) => setTimeout(r, 10))
    const card = h.approvals.list()[0]
    expect(card.title).toBe('Edit "Board meeting"')
    expect(card.detail).toMatch(/Title: Board meeting → Board meeting \(moved\)/)
    expect(card.detail).toMatch(/When: /)
    h.approvals.respondOldest(false)
    expect((await run).status).toBe('denied')
    expect(updated).toHaveLength(0)
  })

  it('calendar_conflicts reports double bookings', async () => {
    const { h } = fake()
    const r = await h.registry.execute('calendar_conflicts', { days: 7 }, { conversationId: 1 })
    expect(r.content).toMatch(/1 conflict\(s\)[\s\S]*"Board meeting" \[Work\] overlaps "Lab time" \[Work\] by 30 min/)
  })
})
