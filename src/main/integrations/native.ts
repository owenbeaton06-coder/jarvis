import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import type { CalendarEvent, Reminder } from '@shared/types'

export interface EventPatch {
  title?: string
  start?: string
  end?: string
  allDay?: boolean
  location?: string
  notes?: string
}

type Access = 'granted' | 'denied' | 'restricted' | 'unknown' | 'write-only'

export class NativeBridge {
  constructor(
    private binPath: string,
    private unavailable = 'The macOS helper is not built. Run "npm run build:native".'
  ) {}

  get available(): boolean {
    return process.platform === 'darwin' && existsSync(this.binPath)
  }

  private call<T>(cmd: string, args: Record<string, unknown> = {}, timeoutMs = 30000): Promise<T> {
    if (!this.available) return Promise.reject(new Error(this.unavailable))
    return new Promise((resolve, reject) => {
      execFile(this.binPath, [cmd, JSON.stringify(args)], { timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024 }, (err, stdout) => {
        const text = stdout?.toString().trim()
        let parsed: unknown
        try {
          parsed = text ? JSON.parse(text) : null
        } catch {
          return reject(new Error(`Helper returned invalid output: ${text?.slice(0, 200)}`))
        }
        if (parsed && typeof parsed === 'object' && 'error' in parsed) return reject(new Error(String((parsed as { error: string }).error)))
        if (err && !parsed) return reject(err)
        resolve(parsed as T)
      })
    })
  }

  access(): Promise<{ calendar: Access; reminders: Access }> {
    return this.call('access')
  }
  /** Shows macOS's own permission prompt (only if macOS has not decided yet) and waits for the answer. */
  requestAccess(which?: 'calendar' | 'reminders'): Promise<{ calendar: Access; reminders: Access; prompted: string[]; errors: Record<string, string> }> {
    return this.call('request-access', which ? { which } : {}, 180000)
  }
  /** Reads calendars and the next 7 days of events: proof that access works, not just that it is recorded. */
  verify(): Promise<{ calendar: Access; reminders: Access; calendars?: number; writableCalendars?: number; events7d?: number; defaultCalendar?: string | null; reminderLists?: number }> {
    return this.call('verify', {}, 30000)
  }
  calendars(): Promise<{ eventCalendars: { title: string; source: string }[]; defaultEventCalendar: string; reminderLists: { title: string }[] }> {
    return this.call('calendars')
  }
  async events(start: Date, end: Date): Promise<CalendarEvent[]> {
    return (await this.call<{ events: CalendarEvent[] }>('events', { start: start.toISOString(), end: end.toISOString() })).events
  }
  async createEvent(e: { title: string; start: string; end?: string; allDay?: boolean; location?: string; notes?: string; calendar?: string; alertMinutes?: number }): Promise<CalendarEvent> {
    return (await this.call<{ event: CalendarEvent }>('create-event', e)).event
  }
  async updateEvent(id: string, patch: EventPatch): Promise<CalendarEvent> {
    return (await this.call<{ event: CalendarEvent }>('update-event', { id, ...patch })).event
  }
  async deleteEvent(id: string): Promise<void> {
    await this.call('delete-event', { id })
  }
  async reminders(includeCompleted = false): Promise<Reminder[]> {
    return (await this.call<{ reminders: Reminder[] }>('reminders', { includeCompleted })).reminders
  }
  async createReminder(r: { title: string; dueAt?: string; notes?: string; list?: string }): Promise<Reminder> {
    return (await this.call<{ reminder: Reminder }>('create-reminder', r)).reminder
  }
  async completeReminder(id: string, completed = true): Promise<Reminder> {
    return (await this.call<{ reminder: Reminder }>('complete-reminder', { id, completed })).reminder
  }
  async runningApps(): Promise<{ name: string; bundleId: string; pid: number; active: boolean; hidden: boolean }[]> {
    return (await this.call<{ apps: { name: string; bundleId: string; pid: number; active: boolean; hidden: boolean }[] }>('running-apps', {}, 10000)).apps
  }
  pdfText(path: string): Promise<{ pages: number; text: string }> {
    return this.call('pdf-text', { path }, 120000)
  }
}
