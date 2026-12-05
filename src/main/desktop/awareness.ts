// Desktop Awareness. A long-running helper process reports the frontmost app whenever macOS says it
// changed (no polling of the screen). That feeds three things, each gated by settings:
//   - smart hiding of the companion during fullscreen games, video and presentations
//   - an "Active app" line in JARVIS's context (Application or Screen awareness)
//   - subtle suggestions in the companion (rate-limited, rule-based: nothing leaves the Mac)
// Screen content is captured only by captureFront(), only in Screen awareness, only for the app the
// user was just using, never for private apps or while a password field has focus.
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { randomUUID } from 'node:crypto'
import type { CompanionSuggestion, FrontmostInfo, Settings, VisionFrame } from '@shared/types'
import { contextLine, isPrivate, JARVIS_BUNDLE, mayShow, suggestionFor } from './logic'

export interface AwarenessDeps {
  bin: string
  settings: () => Settings
  log: (msg: string, err?: unknown) => void
  /** Screen Recording permission (Electron getMediaAccessStatus('screen')). */
  screenStatus: () => string
  /** Captures one window by CGWindowID (Electron desktopCapturer), as JPEG base64, or null if not found. */
  captureWindow: (windowId: number) => Promise<string | null>
  onSuggestion: (s: CompanionSuggestion | null) => void
  onCapture: (app: string) => void
}

export class DesktopAwareness {
  private proc: ChildProcess | null = null
  private listeners = new Set<(f: FrontmostInfo) => void>()
  /** What is in front right now (may be JARVIS itself). */
  current: FrontmostInfo | null = null
  /** The last app in front that was not JARVIS: what "my screen" / "this app" means to the user. */
  lastExternal: FrontmostInfo | null = null
  private shown = new Map<string, number>()
  private lastShown = 0
  suggestion: CompanionSuggestion | null = null
  private restarts = 0

  constructor(private d: AwarenessDeps) {}

  /** The watcher runs when anything needs it: awareness on, or smart hiding for a visible companion. */
  needed(s = this.d.settings()): boolean {
    const hide = s.companion.enabled && Object.values(s.companion.smartHide).some((v) => v !== 'none')
    return process.platform === 'darwin' && (s.awareness.mode !== 'off' || hide)
  }

  sync(): void {
    if (this.needed()) this.start()
    else this.stop()
  }

  start(): void {
    if (this.proc || !existsSync(this.d.bin)) return
    const p = spawn(this.d.bin, ['watch-frontmost'], { stdio: ['pipe', 'pipe', 'ignore'] })
    this.proc = p
    createInterface({ input: p.stdout! }).on('line', (line) => {
      try {
        this.update(JSON.parse(line) as FrontmostInfo)
      } catch {
        // ignore a partial line
      }
    })
    p.on('exit', (code) => {
      if (this.proc !== p) return
      this.proc = null
      // Crashed (not stopped by us): restart a few times, then give up and say so.
      if (this.restarts++ < 3) setTimeout(() => this.sync(), 2000)
      else this.d.log(`desktop watcher stopped (exit ${code}); smart hiding and app awareness are paused`)
    })
  }

  stop(): void {
    const p = this.proc
    this.proc = null
    if (p) {
      p.stdin?.end() // the helper exits when its stdin closes
      setTimeout(() => p.kill(), 500)
    }
    this.current = null
  }

  onChange(fn: (f: FrontmostInfo) => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  /** Exposed for tests; normally fed by the watcher. */
  update(f: FrontmostInfo): void {
    this.current = f
    if (f.bundleId && f.bundleId !== JARVIS_BUNDLE) this.lastExternal = f
    for (const fn of this.listeners) fn(f)
    this.suggest(f)
  }

  private suggest(f: FrontmostInfo): void {
    if (f.bundleId === JARVIS_BUNDLE) return // switching to JARVIS keeps the current suggestion
    const a = this.d.settings().awareness
    const s = suggestionFor(f, a)
    const now = Date.now()
    if (!s) {
      if (this.suggestion) this.d.onSuggestion((this.suggestion = null))
      return
    }
    if (!mayShow(a.suggestions, this.shown, this.lastShown, f.bundleId, now)) return
    this.shown.set(f.bundleId, now)
    this.lastShown = now
    this.suggestion = { id: randomUUID(), app: f.name, bundleId: f.bundleId, text: s.text, prompt: s.prompt, at: new Date().toISOString() }
    this.d.onSuggestion(this.suggestion)
  }

  dismissSuggestion(): void {
    this.suggestion = null
    this.d.onSuggestion(null)
  }

  /** For the per-message context. Uses the last app outside JARVIS (you are typing in JARVIS). */
  context(): string | null {
    return contextLine(this.lastExternal, this.d.settings().awareness)
  }

  /** One screenshot of the front window of the app the user was using, after every check. */
  async captureFront(): Promise<{ frame: VisionFrame; app: string }> {
    const s = this.d.settings().awareness
    if (s.mode !== 'screen') throw new Error('Screen awareness is off. The user can turn it on in Settings → Companion → Desktop awareness.')
    const st = this.d.screenStatus()
    if (st !== 'granted') throw new Error(`macOS Screen Recording permission is ${st} for JARVIS. The user can allow it in System Settings → Privacy & Security → Screen & System Audio Recording (request_permission "screen").`)
    const f = this.lastExternal
    if (!f || !f.windowId) throw new Error('There is no app window in front to look at.')
    if (isPrivate(f, s)) throw new Error(f.secureInput ? 'A password field is active, so JARVIS will not capture the screen right now.' : `${f.name} is a private app; JARVIS does not capture it.`)
    // Re-check secure input at capture time: the user may have moved to a password field since.
    if (this.current?.secureInput) throw new Error('A password field is active, so JARVIS will not capture the screen right now.')
    const data = await this.d.captureWindow(f.windowId)
    if (!data) throw new Error(`Could not capture the ${f.name} window (it may be minimized or on another Space).`)
    this.d.onCapture(f.name)
    return { frame: { data, mediaType: 'image/jpeg', label: `${f.name} window${f.windowTitle ? ` “${f.windowTitle}”` : ''}` }, app: f.name }
  }
}
