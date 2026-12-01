// PermissionManager: one place that knows JARVIS's macOS privacy permissions. It reads status, shows
// macOS's own prompt when macOS still allows one, and otherwise opens the right System Settings page.
// It never grants anything itself and never touches the privacy database.
import type { PermissionId, PermissionInfo, PermissionState } from '@shared/types'
import type { NativeBridge } from '../integrations/native'
import { privacyPaneUrl } from './controller'

export interface PermissionDeps {
  native: NativeBridge
  /** Electron systemPreferences.getMediaAccessStatus. */
  mediaStatus: (kind: 'camera' | 'microphone' | 'screen') => string
  /** Electron systemPreferences.askForMediaAccess. */
  askMedia: (kind: 'camera' | 'microphone') => Promise<boolean>
  /** Electron systemPreferences.isTrustedAccessibilityClient (prompt=true shows macOS's dialog). */
  axTrusted: (prompt: boolean) => boolean
  /** Runs a harmless Apple Event to System Events, which makes macOS ask for Automation the first time. */
  pingSystemEvents: () => Promise<void>
  openExternal: (url: string) => Promise<void>
}

const META: Record<PermissionId, { label: string; description: string; mechanism: string }> = {
  accessibility: { label: 'Accessibility', description: 'Read and operate other apps’ controls when you ask (buttons, menus, text fields).', mechanism: 'Switch on JARVIS in System Settings (macOS has no in-app prompt)' },
  automation: { label: 'Automation', description: 'Control System Events (light/dark mode) and Safari through Apple Events.', mechanism: 'macOS prompt the first time, per app being controlled' },
  camera: { label: 'Camera', description: 'JARVIS Vision, only while you have it open.', mechanism: 'macOS prompt' },
  microphone: { label: 'Microphone', description: 'Wake word and spoken requests.', mechanism: 'macOS prompt' },
  screen: { label: 'Screen Recording', description: 'Screenshots of pages and windows when you ask.', mechanism: 'Switch on JARVIS in System Settings' },
  calendars: { label: 'Calendars', description: 'Read and edit events on your Mac calendars.', mechanism: 'macOS prompt' },
  reminders: { label: 'Reminders', description: 'Read and create reminders.', mechanism: 'macOS prompt' },
  bluetooth: { label: 'Bluetooth', description: 'List, connect and disconnect your Bluetooth devices.', mechanism: 'macOS prompt' },
  location: { label: 'Location', description: 'Only to read the Wi-Fi network name, which macOS hides otherwise.', mechanism: 'macOS prompt' },
  files: { label: 'Files and folders', description: 'Desktop, Documents and Downloads, asked by macOS per folder the first time JARVIS opens one.', mechanism: 'macOS prompt per folder' }
}

const norm = (s: string): string => (s === 'unknown' || s === 'not-determined' ? 'not-determined' : s)

function stateOf(status: string): PermissionState {
  if (status === 'granted') return 'authorized'
  if (status === 'denied' || status === 'not-determined') return 'not-authorized'
  if (status === 'unsupported' || status === 'per-folder') return 'not-supported'
  return 'needs-attention' // restricted, write-only, not-running, errors
}

export class PermissionManager {
  private last = new Map<PermissionId, PermissionInfo>()
  constructor(private d: PermissionDeps) {}

  private info(id: PermissionId, status: string, error: string | null = null): PermissionInfo {
    const s = norm(status)
    const i: PermissionInfo = { id, ...META[id], status: s, state: error ? 'needs-attention' : stateOf(s), canRequest: s === 'not-determined', checkedAt: new Date().toISOString(), error }
    this.last.set(id, i)
    return i
  }

  async list(): Promise<PermissionInfo[]> {
    if (process.platform !== 'darwin' || !this.d.native.available) return (Object.keys(META) as PermissionId[]).map((id) => this.info(id, 'unsupported'))
    const [priv, cal] = await Promise.all([this.d.native.privacy().catch((e: Error) => e), this.d.native.access().catch((e: Error) => e)])
    const p = priv instanceof Error ? null : priv
    const c = cal instanceof Error ? null : cal
    const e1 = priv instanceof Error ? priv.message : null
    const e2 = cal instanceof Error ? cal.message : null
    const automation = p?.automationSystemEvents ?? 'unknown'
    return [
      this.info('accessibility', this.d.axTrusted(false) ? 'granted' : 'denied'),
      // "not-running": macOS can only answer once System Events is running; it starts on first use.
      this.info('automation', automation === 'not-running' ? 'not-determined' : automation, e1),
      this.info('camera', this.d.mediaStatus('camera')),
      this.info('microphone', this.d.mediaStatus('microphone')),
      this.info('screen', this.d.mediaStatus('screen')),
      this.info('calendars', c?.calendar ?? 'unknown', e2),
      this.info('reminders', c?.reminders ?? 'unknown', e2),
      this.info('bluetooth', p?.bluetooth ?? 'unknown', e1),
      this.info('location', p?.location ?? 'unknown', e1),
      // macOS offers no way to check folder access without triggering the prompt itself.
      this.info('files', 'per-folder')
    ]
  }

  async get(id: PermissionId): Promise<PermissionInfo> {
    return (await this.list()).find((x) => x.id === id)!
  }

  /** Shows macOS's own prompt when it can; otherwise opens the System Settings page. Never grants anything. */
  async request(id: PermissionId): Promise<{ info: PermissionInfo; action: 'prompted' | 'opened-settings' | 'already-granted' }> {
    const now = await this.get(id)
    if (now.status === 'granted') return { info: now, action: 'already-granted' }
    if (!now.canRequest) {
      if (id === 'accessibility') this.d.axTrusted(true)
      await this.openSettings(id)
      return { info: now, action: 'opened-settings' }
    }
    try {
      if (id === 'camera' || id === 'microphone') await this.d.askMedia(id)
      else if (id === 'calendars' || id === 'reminders') await this.d.native.requestAccess(id === 'calendars' ? 'calendar' : 'reminders')
      else if (id === 'bluetooth') await this.d.native.bluetooth(false)
      else if (id === 'location') await this.d.native.requestLocation()
      else if (id === 'automation') await this.d.pingSystemEvents()
      else {
        await this.openSettings(id)
        return { info: now, action: 'opened-settings' }
      }
    } catch {
      // A refused prompt surfaces as an error; the status read below says what happened.
    }
    return { info: await this.get(id), action: 'prompted' }
  }

  async openSettings(id: PermissionId): Promise<void> {
    await this.d.openExternal(privacyPaneUrl(id))
  }

  cached(): PermissionInfo[] {
    return [...this.last.values()]
  }
}
