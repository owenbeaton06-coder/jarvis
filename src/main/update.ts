// Update check: asks the JARVIS website which macOS release is newest (once at start-up, then every
// 12 hours) and tells the user once per new version. It never downloads or installs anything by itself:
// unsigned builds can't update in place, so the user downloads the new version from the website.
import type { UpdateState } from '@shared/update'
export type { UpdateState }

export function newer(a: string, b: string): boolean {
  const n = (v: string) => v.replace(/^v/, '').split('-')[0].split('.').map((x) => Number(x) || 0)
  const [x, y] = [n(a), n(b)]
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0)
  return false
}

export class UpdateChecker {
  private state: UpdateState
  private timer: NodeJS.Timeout | null = null
  constructor(private d: { current: string; server: () => string; arch: string; fetch?: typeof fetch; notify: (title: string, body: string) => void; seen: { get: () => string | null; set: (v: string) => void }; log?: (m: string, e?: unknown) => void }) {
    this.state = { current: d.current, latest: null, available: false, checkedAt: null, url: null, notes: [], error: null }
  }
  status(): UpdateState {
    return this.state
  }
  start(): void {
    setTimeout(() => void this.check(), 20_000)
    this.timer = setInterval(() => void this.check(), 12 * 3600_000)
  }
  stop(): void {
    if (this.timer) clearInterval(this.timer)
  }
  async check(): Promise<UpdateState> {
    const base = this.d.server().replace(/\/$/, '')
    const at = new Date().toISOString()
    try {
      const res = await (this.d.fetch ?? fetch)(`${base}/api/releases/latest?platform=macos&arch=${encodeURIComponent(this.d.arch)}`, { signal: AbortSignal.timeout(15_000) })
      if (res.status === 404) return (this.state = { ...this.state, latest: null, available: false, checkedAt: at, url: null, notes: [], error: null })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const r = (await res.json()) as { version: string; url: string; notes?: string[] }
      const available = newer(r.version, this.d.current)
      this.state = { current: this.d.current, latest: r.version, available, checkedAt: at, url: available ? new URL(r.url, base + '/').toString() : null, notes: r.notes ?? [], error: null }
      if (available && this.d.seen.get() !== r.version) {
        this.d.seen.set(r.version)
        this.d.notify(`JARVIS ${r.version} is available`, 'Download it from the JARVIS website (Settings → About). Your data, keys and settings are kept when you replace the app.')
      }
    } catch (e) {
      this.state = { ...this.state, checkedAt: at, error: `Couldn't check for updates (${e instanceof Error ? e.message : String(e)}).` }
      this.d.log?.('update check failed', e)
    }
    return this.state
  }
}
