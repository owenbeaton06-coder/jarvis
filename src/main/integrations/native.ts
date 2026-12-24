import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import type { CalendarDetails, CalendarInfo, DeleteResult, DeleteSpan, AppearanceState, AudioDevice, AudioStatus, AxElement, AxTree, BluetoothDevice, BluetoothStatus, CalendarEvent, DisplayInfo, Reminder, WifiStatus } from '@shared/types'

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

  /** Bytes each of your own processes read and wrote since it started (macOS hides other users' processes). */
  diskIo(): Promise<Record<string, { read: number; written: number }>> {
    return this.call<{ processes: Record<string, { read: number; written: number }> }>('disk-io', {}, 8000).then((r) => r.processes)
  }

  /** Archive: metadata + thumbnails (+ previews for HEIC/TIFF) for a batch of stored files. */
  mediaIngest(items: { path: string; kind: 'photo' | 'video'; thumb: string; preview?: string }[], max: number): Promise<{ items: import('../archive/service').Probe[] }> {
    return this.call('media-ingest', { items, max }, 60000 + items.length * 30000)
  }
  /** Archive: on-device Vision labels, face count and text (OCR) for a batch of stored files. */
  mediaAnalyze(items: { path: string; kind: 'photo' | 'video'; ocr: boolean }[]): Promise<{ items: import('../archive/service').Analysis[] }> {
    return this.call('media-analyze', { items }, 90000 + items.length * 30000)
  }
  /** Video watching: frames at the given times (JPEG, with on-device text recognition). */
  videoFrames(path: string, times: number[], outDir: string, max = 768): Promise<{ duration: number; frames: { t: number; actual: number; path: string; text?: string }[]; error?: string }> {
    return this.call('video-frames', { path, times, outDir, max, ocr: true }, 60000 + times.length * 8000)
  }
  /** A small JPEG copy of an image (video thumbnails). */
  async thumb(path: string, out: string, max: number): Promise<boolean> {
    const r = await this.call<{ items: { thumb?: boolean; error?: string }[] }>('media-ingest', { items: [{ path, kind: 'photo', thumb: out }], max }, 30000)
    return r.items[0]?.thumb === true
  }
  /** Video watching: a scene-change scan (difference between thumbnails every `step` seconds). */
  videoScan(path: string, step: number): Promise<{ duration: number; samples: { t: number; diff: number }[]; error?: string }> {
    return this.call('video-scan', { path, step }, 15 * 60000)
  }
  /** Video watching: 16 kHz mono WAV of the audio (optionally a range) for speech-to-text. */
  audioWav(path: string, out: string, start?: number, end?: number): Promise<{ path: string; seconds: number; error?: string }> {
    return this.call('audio-wav', { path, out, ...(start !== undefined ? { start } : {}), ...(end !== undefined ? { end } : {}) }, 10 * 60000)
  }
  /** On-device face outline landmarks and head pose (Apple Vision) for styling; nothing is stored. */
  faceLandmarks(path: string): Promise<{ width: number; height: number; brightness: number; faces: { box: [number, number, number, number]; roll: number; yaw: number; pitch: number; quality: number | null; contour: [number, number][]; leftBrow: [number, number][]; rightBrow: [number, number][] }[] }> {
    return this.call('face-landmarks', { path }, 30000)
  }

  /** On-device text recognition (Apple Vision) for one image. */
  async readText(path: string): Promise<string> {
    const r = await this.call<{ items: { text?: string; error?: string }[] }>('media-analyze', { items: [{ path, kind: 'image', ocr: true }] }, 60000)
    const it = r.items[0]
    if (!it || it.error) throw new Error(it?.error ?? 'Text recognition failed.')
    return it.text ?? ''
  }

  /** Waveform peaks for an audio or video file. */
  mediaPeaks(path: string, buckets: number): Promise<{ peaks: number[]; durationMs: number }> {
    return this.call('media-peaks', { path, buckets }, 120000)
  }
  /** Hockey video: probe, on-device people detection with camera pan, annotated frames and clips. */
  hockeyVideo(): import('../hockey/video').VideoNative {
    return {
      probe: (path) => this.call('hockey-probe', { path }, 60000),
      track: async (path, o, progress) => (await this.stream('hockey-track', { path, ...o }, (l) => typeof l.progress === 'number' && progress(l.progress))) as never,
      annotate: (path, outDir, frames) => this.call('hockey-annotate', { path, outDir, frames }, 120000),
      clip: async (path, out, fps, frames, progress) => (await this.stream('hockey-clip', { path, out, fps, frames }, (l) => typeof l.progress === 'number' && progress(l.progress))) as never
    }
  }
  /** Run a long native command, streaming its JSON progress lines (e.g. the video renderer). */
  stream(cmd: string, args: Record<string, unknown>, onLine: (o: Record<string, unknown>) => void, signal?: AbortSignal): Promise<Record<string, unknown>> {
    if (!this.available) return Promise.reject(new Error(this.unavailable))
    return new Promise((resolve, reject) => {
      const child = spawn(this.binPath, [cmd, JSON.stringify(args)], { stdio: ['ignore', 'pipe', 'pipe'] })
      let buf = ''
      let last: Record<string, unknown> | null = null
      let err = ''
      const abort = () => child.kill('SIGTERM')
      signal?.addEventListener('abort', abort, { once: true })
      child.stdout.on('data', (d: Buffer) => {
        buf += d.toString()
        let i
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i).trim()
          buf = buf.slice(i + 1)
          if (!line) continue
          try {
            const o = JSON.parse(line) as Record<string, unknown>
            last = o
            onLine(o)
          } catch {
            /* not JSON */
          }
        }
      })
      child.stderr.on('data', (d: Buffer) => (err += d.toString()).length > 4000 && (err = err.slice(-4000)))
      child.on('error', reject)
      child.on('close', (code) => {
        signal?.removeEventListener('abort', abort)
        if (signal?.aborted) return reject(new Error('Cancelled'))
        const l = last as Record<string, unknown> | null
        if (l && typeof l.error === 'string') return reject(new Error(l.error))
        if (code !== 0) return reject(new Error(`Renderer exited with code ${code}${err ? `: ${err.trim().split('\n').pop()}` : ''}`))
        resolve(l ?? {})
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
  calendars(): Promise<{ eventCalendars: { title: string; source: string }[]; defaultEventCalendar: string; reminderLists: { title: string }[]; allEventCalendars: CalendarInfo[] }> {
    return this.call('calendars')
  }
  async events(start: Date, end: Date): Promise<CalendarEvent[]> {
    return (await this.call<{ events: CalendarEvent[] }>('events', { start: start.toISOString(), end: end.toISOString() })).events
  }
  async createEvent(e: { title: string; start: string; end?: string; allDay?: boolean; location?: string; notes?: string; calendar?: string; alertMinutes?: number; repeat?: { frequency: 'daily' | 'weekly'; count: number } }): Promise<CalendarEvent> {
    return (await this.call<{ event: CalendarEvent }>('create-event', e)).event
  }
  async updateEvent(id: string, patch: EventPatch): Promise<CalendarEvent> {
    return (await this.call<{ event: CalendarEvent }>('update-event', { id, ...patch })).event
  }
  /** One calendar by id or exact name, with whether it may be removed and how many events it has ahead. */
  calendarInfo(calendar: string): Promise<CalendarDetails> {
    return this.call('calendar-info', { calendar })
  }
  /** Unsubscribes from / removes a subscribed or shared read-only calendar (EventKit removeCalendar), verified. */
  removeCalendar(calendar: string): Promise<{ removed: boolean; verified: boolean; title: string; source: string; upcomingEvents: number }> {
    return this.call('remove-calendar', { calendar }, 60000)
  }
  /** Deletes the approved event (EventKit remove(_:span:commit:)) and reports whether it is verifiably gone. */
  deleteEvent(id: string, span: DeleteSpan = 'occurrence'): Promise<DeleteResult> {
    return this.call('delete-event', { id, span })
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
  /** Text recognition for a scanned PDF (Apple Vision, on this Mac). */
  pdfOcr(path: string, maxPages = 25): Promise<{ pages: number; read: number; text: string }> {
    return this.call('pdf-ocr', { path, maxPages }, 60000 + maxPages * 6000)
  }
  pdfText(path: string): Promise<{ pages: number; text: string; locked?: boolean }> {
    return this.call('pdf-text', { path }, 120000)
  }

  // System control (System.swift). Each reads back the state macOS reports after a change.
  audio(): Promise<AudioStatus> {
    return this.call('audio', {}, 10000)
  }
  setAudio(a: { direction: 'output' | 'input'; level?: number; mute?: boolean; device?: string }): Promise<{ device: AudioDevice }> {
    return this.call('audio-set', a, 10000)
  }
  async displays(): Promise<DisplayInfo[]> {
    return (await this.call<{ displays: DisplayInfo[] }>('displays', {}, 10000)).displays
  }
  appearance(): Promise<AppearanceState> {
    return this.call('appearance', {}, 10000)
  }
  wifi(): Promise<WifiStatus> {
    return this.call('wifi', {}, 10000)
  }
  wifiPower(on: boolean): Promise<WifiStatus> {
    return this.call('wifi-power', { on }, 20000)
  }
  /** Shows macOS's Location prompt (needed to read the Wi-Fi network name) and waits for the answer. */
  requestLocation(): Promise<{ location: string }> {
    return this.call('request-location', {}, 130000)
  }
  /** Paired devices (and nearby ones when discovering). Can show the Bluetooth prompt the first time. */
  bluetooth(discover = false): Promise<BluetoothStatus> {
    return this.call('bluetooth', { discover }, discover ? 30000 : 10000)
  }
  async bluetoothAuth(): Promise<string> {
    return (await this.call<{ authorization: string }>('bluetooth-auth', {}, 5000)).authorization
  }
  bluetoothConnect(device: string, connect: boolean): Promise<{ device: BluetoothDevice; verified: boolean }> {
    return this.call('bluetooth-connect', { device, connect }, 30000)
  }
  activateApp(app: string): Promise<{ name: string; bundleId: string; active: boolean }> {
    return this.call('app-activate', { app }, 10000)
  }
  /** A normal quit request (like ⌘Q); the app may show its own save dialog. Never force-quits. */
  quitApp(app: string): Promise<{ name: string; quit: boolean }> {
    return this.call('app-quit', { app }, 15000)
  }
  privacy(): Promise<{ accessibility: string; screen: string; bluetooth: string; location: string; automationSystemEvents: string }> {
    return this.call('privacy', {}, 10000)
  }
  // Accessibility (Accessibility.swift).
  axTree(a: { app?: string; query?: string; depth?: number; max?: number; menus?: boolean }): Promise<AxTree> {
    return this.call('ax-tree', a, 30000)
  }
  axAct(a: { app?: string; path: string; action: string; value?: string; expectRole?: string; expectName?: string }): Promise<{ app: string; before: AxElement; after: AxElement | null; windows: string[] }> {
    return this.call('ax-act', a, 20000)
  }
  axMenu(a: { app?: string; menu: string[] }): Promise<{ app: string; chose: string[]; windows: string[] }> {
    return this.call('ax-menu', a, 20000)
  }
}
