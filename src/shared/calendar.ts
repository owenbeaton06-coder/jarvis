// Calendar conflict detection, shared by the AI tools (main) and the agenda (renderer).
import type { CalendarEvent } from './types'

export interface Conflict {
  a: CalendarEvent
  b: CalendarEvent
  /** Overlap in minutes. */
  minutes: number
}

const timed = (e: CalendarEvent) => !e.allDay && Date.parse(e.end) > Date.parse(e.start)

/** Pairs of timed events that overlap (all-day events are treated as background, not conflicts). */
export function findConflicts(events: CalendarEvent[]): Conflict[] {
  const ev = events.filter(timed).sort((x, y) => Date.parse(x.start) - Date.parse(y.start))
  const out: Conflict[] = []
  for (let i = 0; i < ev.length; i++) {
    const aEnd = Date.parse(ev[i].end)
    for (let j = i + 1; j < ev.length && Date.parse(ev[j].start) < aEnd; j++) {
      if (ev[i].id === ev[j].id) continue
      const minutes = Math.round((Math.min(aEnd, Date.parse(ev[j].end)) - Date.parse(ev[j].start)) / 60000)
      if (minutes > 0) out.push({ a: ev[i], b: ev[j], minutes })
    }
  }
  return out
}

/** Existing timed events that overlap a proposed slot. */
export function overlapping(events: CalendarEvent[], start: Date, end: Date, ignoreId?: string): CalendarEvent[] {
  const s = start.getTime()
  const e = end.getTime()
  return events.filter((x) => timed(x) && x.id !== ignoreId && Date.parse(x.start) < e && Date.parse(x.end) > s)
}

/** Ids of events involved in any conflict (for highlighting). */
export const conflictIds = (events: CalendarEvent[]) => new Set(findConflicts(events).flatMap((c) => [c.a.id, c.b.id]))
