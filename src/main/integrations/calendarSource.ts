// One schedule source for the agenda, the briefing and the AI tools: Google Calendar when it is
// connected (or chosen), otherwise macOS Calendar via the EventKit helper.
import type { CalendarEvent, CalendarInfo, DeleteResult, DeleteSpan, Settings } from '@shared/types'
import type { EventPatch, NativeBridge } from './native'
import type { GoogleAuth } from './google/oauth'
import { GoogleCalendarClient, googleCalendars } from './google/calendar'

export interface CalendarSource {
  id: 'google' | 'macos'
  label: string
  events(start: Date, end: Date): Promise<CalendarEvent[]>
  createEvent(e: { title: string; start: string; end?: string; allDay?: boolean; location?: string; notes?: string; calendar?: string; alertMinutes?: number }): Promise<CalendarEvent>
  updateEvent(id: string, patch: EventPatch): Promise<CalendarEvent>
  getEvent(id: string): Promise<CalendarEvent | null>
  /** Deletes with an explicit span and verifies the event is gone; errors explain why not. */
  deleteEvent(id: string, span: DeleteSpan): Promise<DeleteResult>
  calendars(): Promise<CalendarInfo[]>
}

/** macOS ids are "<item>|<occurrence start ISO>": look the occurrence up around that start. */
async function nativeGet(native: NativeBridge, id: string): Promise<CalendarEvent | null> {
  const at = Date.parse(id.slice(id.lastIndexOf('|') + 1))
  if (Number.isNaN(at)) return null
  return (await native.events(new Date(at - 60000), new Date(at + 86400000))).find((e) => e.id === id) ?? null
}

export function calendarSource(settings: Settings, native: NativeBridge, google: GoogleAuth | null): CalendarSource {
  const useGoogle = settings.calendarSource === 'google' || (settings.calendarSource === 'auto' && !!google?.getStatus().connected)
  if (useGoogle) {
    if (!google?.getStatus().connected) throw new Error('Google Calendar is not connected. Connect it in Settings → System → Google.')
    const client = new GoogleCalendarClient((f) => google.accessToken(f))
    const tz = settings.location?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
    return {
      id: 'google',
      label: 'Google Calendar',
      events: (s, e) => client.events(s, e),
      createEvent: (e) => client.createEvent(e, tz),
      updateEvent: (id, p) => client.updateEvent(id, p, tz),
      getEvent: (id) => client.getEvent(id).catch(() => null),
      deleteEvent: (id, span) => client.deleteEvent(id, span),
      calendars: () => googleCalendars(client)
    }
  }
  return nativeCalendarSource(native)
}

/** macOS Calendar through the EventKit helper. */
export function nativeCalendarSource(native: NativeBridge): CalendarSource {
  return {
    id: 'macos',
    label: 'macOS Calendar',
    events: (s, e) => native.events(s, e),
    createEvent: (e) => native.createEvent(e),
    updateEvent: (id, p) => native.updateEvent(id, p),
    getEvent: (id) => nativeGet(native, id).catch(() => null),
    deleteEvent: (id, span) => native.deleteEvent(id, span),
    calendars: async () => (await native.calendars()).allEventCalendars
  }
}
