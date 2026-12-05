// remove_calendar: only subscribed / shared read-only calendars, always confirmed, verified.
import { describe, expect, it } from 'vitest'
import type { CalendarDetails } from '../../src/shared/types'
import { routeGroups } from '../../src/main/llm/toolRouter'
import { harness } from './helpers'

const F1: CalendarDetails = { id: 'CAL-F1', title: 'Formula 1', source: 'iCloud', sourceType: 'caldav', type: 'subscription', writable: false, upcomingEvents: 24, removable: true, reason: null }
const HOME: CalendarDetails = { ...F1, id: 'CAL-HOME', title: 'Home', type: 'caldav', writable: true, removable: false, reason: '“Home” is one of your own (editable) calendars. JARVIS only removes subscribed or shared read-only calendars.' }

function setup(opts: { verified?: boolean; refuse?: string } = {}) {
  const h = harness()
  const removed: string[] = []
  const native = h.registry as unknown as { services: { native: Record<string, unknown> } }
  const n = native.services.native
  Object.defineProperty(n, 'available', { get: () => true, configurable: true })
  n.calendarInfo = async (q: string) => {
    const c = [F1, HOME].find((x) => x.title.toLowerCase() === q.toLowerCase() || x.id === q)
    if (!c) throw new Error(`No calendar named “${q}”.`)
    return c
  }
  n.removeCalendar = async (q: string) => {
    if (opts.refuse) throw new Error(opts.refuse)
    removed.push(q)
    return { removed: true, verified: opts.verified ?? true, title: 'Formula 1', source: 'iCloud', upcomingEvents: 24 }
  }
  return { h, removed }
}
const pending = async (h: ReturnType<typeof harness>) => {
  for (let i = 0; i < 200 && !h.approvals.hasPending; i++) await new Promise((r) => setTimeout(r, 5))
}

describe.skipIf(process.platform !== 'darwin')('remove_calendar', () => {
  it('shows a danger card with the account, event count, sync and undo warnings, then removes after approval', async () => {
    const { h, removed } = setup()
    h.repos.settings.update({ permissions: { remove_calendar: 'auto' } }) // cannot make it silent
    const run = h.registry.execute('remove_calendar', { calendar: 'Formula 1', reason: 'user asked' }, { conversationId: 1 })
    await pending(h)
    const card = h.approvals.list()[0]
    expect(card).toMatchObject({ danger: true, level: 3, why: 'user asked', title: 'Remove the “Formula 1” calendar' })
    expect(card.detail).toMatch(/Subscribed calendar in iCloud, with 24 events/)
    expect(card.detail).toMatch(/removed from your other devices too/)
    expect(card.reversible).toMatch(/original link/)
    expect(removed).toHaveLength(0)
    h.approvals.respondOldest(true)
    const r = await run
    expect(r.status).toBe('ok')
    expect(r.content).toMatch(/Verified/)
    expect(removed).toEqual(['Formula 1'])
  })
  it('denial removes nothing', async () => {
    const { h, removed } = setup()
    const run = h.registry.execute('remove_calendar', { calendar: 'Formula 1' }, { conversationId: 1 })
    await pending(h)
    h.approvals.respondOldest(false)
    expect((await run).status).toBe('denied')
    expect(removed).toHaveLength(0)
  })
  it('refuses the user’s own calendars before asking anything', async () => {
    const { h, removed } = setup()
    const r = await h.registry.execute('remove_calendar', { calendar: 'Home' }, { conversationId: 1 })
    expect(r.isError).toBe(true)
    expect(r.content).toMatch(/own \(editable\) calendars/)
    expect(h.approvals.hasPending).toBe(false)
    expect(removed).toHaveLength(0)
  })
  it('reports macOS refusing, and an unverified removal, as failures', async () => {
    for (const [opts, re] of [[{ refuse: 'macOS refused to remove “Formula 1”: denied' }, /macOS refused/], [{ verified: false }, /still appears/]] as const) {
      const { h } = setup(opts)
      const run = h.registry.execute('remove_calendar', { calendar: 'Formula 1' }, { conversationId: 1 })
      await pending(h)
      h.approvals.respondOldest(true)
      const r = await run
      expect(r.isError).toBe(true)
      expect(r.content).toMatch(re)
    }
  })
  it('routes unsubscribe requests to the calendar tools', () => {
    expect(routeGroups('unsubscribe from the formula 1 calendar', 'standby').has('calendar')).toBe(true)
  })
})
