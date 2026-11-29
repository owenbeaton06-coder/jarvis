import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { GoogleCalendarClient } from '../../src/main/integrations/google/calendar'
import { calendarSource } from '../../src/main/integrations/calendarSource'
import { harness } from './helpers'

describe('Google Calendar client', () => {
  let api: Server
  let port = 0
  const posts: { path: string; body: Record<string, unknown> }[] = []
  beforeAll(async () => {
    // Stand-in for www.googleapis.com/calendar/v3 that records what JARVIS sends.
    api = createServer((req, res) => {
      let body = ''
      req.on('data', (c) => (body += c))
      req.on('end', () => {
        const url = new URL(req.url!, 'http://x')
        res.setHeader('content-type', 'application/json')
        if (url.pathname === '/users/me/calendarList') return res.end(JSON.stringify({ items: [{ id: 'owen@example.com', summary: 'Owen', primary: true, selected: true, accessRole: 'owner' }, { id: 'hidden@x', summary: 'Hidden', selected: false, accessRole: 'reader' }] }))
        if (req.method === 'POST') {
          posts.push({ path: url.pathname, body: JSON.parse(body) })
          return res.end(JSON.stringify({ id: 'new1', summary: 'Call Pepper', start: { dateTime: '2026-11-30T14:00:00Z' }, end: { dateTime: '2026-11-30T15:00:00Z' } }))
        }
        expect(url.searchParams.get('singleEvents')).toBe('true')
        res.end(JSON.stringify({ items: [{ id: 'e1', summary: 'Standup', start: { dateTime: '2026-11-30T09:00:00-05:00' }, end: { dateTime: '2026-11-30T09:15:00-05:00' } }, { id: 'e2', status: 'cancelled', summary: 'Gone', start: { date: '2026-11-30' }, end: { date: '2026-12-01' } }, { id: 'e3', summary: 'Holiday', start: { date: '2026-11-30' }, end: { date: '2026-12-01' } }] }))
      })
    })
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r))
    port = (api.address() as AddressInfo).port
  })
  afterAll(() => api.close())

  it('reads events from visible calendars only, skips cancelled ones, maps all-day events', async () => {
    const c = new GoogleCalendarClient(async () => 't', `http://127.0.0.1:${port}`)
    const ev = await c.events(new Date('2026-11-30T00:00:00Z'), new Date('2026-12-01T00:00:00Z'))
    expect(ev.map((e) => e.title)).toEqual(expect.arrayContaining(['Standup', 'Holiday']))
    expect(ev.some((e) => e.title === 'Gone')).toBe(false)
    expect(ev.find((e) => e.title === 'Holiday')!.allDay).toBe(true)
    expect(ev.every((e) => e.calendar === 'Owen')).toBe(true)
  })

  it('creates timed events on the primary calendar with the user time zone and reminder', async () => {
    const c = new GoogleCalendarClient(async () => 't', `http://127.0.0.1:${port}`)
    await c.createEvent({ title: 'Call Pepper', start: '2026-11-30T09:00', alertMinutes: 10 }, 'America/Toronto')
    expect(posts[0].path).toBe('/calendars/owen%40example.com/events')
    expect(posts[0].body).toMatchObject({ summary: 'Call Pepper', start: { timeZone: 'America/Toronto' }, reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 10 }] } })
  })

  it('real API: an invalid token is rejected (401) and surfaces a clear error', async () => {
    const c = new GoogleCalendarClient(async () => 'ya29.invalid')
    await expect(c.calendars()).rejects.toThrow(/Google Calendar error|401|credentials/i)
  })
})

describe('calendar source selection', () => {
  it('automatic: macOS Calendar until Google Calendar is connected', () => {
    const h = harness()
    const fakeGoogle = { getStatus: () => ({ connected: false }) } as never
    expect(calendarSource(h.repos.settings.get(), h.registry.get('calendar_list') ? (null as never) : (null as never), fakeGoogle).id).toBe('macos')
    const connected = { getStatus: () => ({ connected: true }), accessToken: async () => 't' } as never
    expect(calendarSource(h.repos.settings.get(), null as never, connected).id).toBe('google')
    h.repos.settings.update({ calendarSource: 'macos' })
    expect(calendarSource(h.repos.settings.get(), null as never, connected).id).toBe('macos')
    h.repos.settings.update({ calendarSource: 'google' })
    expect(() => calendarSource(h.repos.settings.get(), null as never, fakeGoogle)).toThrow(/not connected/)
  })
})
