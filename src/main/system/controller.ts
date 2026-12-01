// MacSystemController: the one path from JARVIS to macOS system settings. Every read and change goes
// through the Swift helper (public Apple frameworks), System Events (appearance only), Shortcuts (Focus)
// or System Settings URLs. Changes are read back from macOS before they are reported.
import { execFile } from 'node:child_process'
import type { AppearanceState, AudioStatus, AxTree, BluetoothStatus, DisplayInfo, MacSystemOverview, PermissionId, SettingsPane, WifiStatus } from '@shared/types'
import type { NativeBridge } from '../integrations/native'
import { storageNow, systemSnapshot } from '../integrations/system'

const run = (cmd: string, args: string[], timeout = 15000) =>
  new Promise<string>((res, rej) => execFile(cmd, args, { timeout }, (e, out, err) => (e ? rej(new Error((err?.toString() || e.message).trim())) : res(out.toString()))))

const PANES: Record<SettingsPane, string> = {
  wifi: 'com.apple.wifi-settings-extension',
  bluetooth: 'com.apple.BluetoothSettings',
  network: 'com.apple.Network-Settings.extension',
  sound: 'com.apple.Sound-Settings.extension',
  displays: 'com.apple.Displays-Settings.extension',
  appearance: 'com.apple.Appearance-Settings.extension',
  focus: 'com.apple.Focus-Settings.extension',
  notifications: 'com.apple.Notifications-Settings.extension',
  battery: 'com.apple.Battery-Settings.extension',
  storage: 'com.apple.settings.Storage',
  general: 'com.apple.systempreferences.GeneralSettings',
  privacy: 'com.apple.settings.PrivacySecurity.extension',
  accessibility: 'com.apple.preference.security?Privacy_Accessibility',
  automation: 'com.apple.preference.security?Privacy_Automation',
  camera: 'com.apple.preference.security?Privacy_Camera',
  microphone: 'com.apple.preference.security?Privacy_Microphone',
  screen: 'com.apple.preference.security?Privacy_ScreenCapture',
  calendars: 'com.apple.preference.security?Privacy_Calendars',
  reminders: 'com.apple.preference.security?Privacy_Reminders',
  bluetooth_privacy: 'com.apple.preference.security?Privacy_Bluetooth',
  location: 'com.apple.preference.security?Privacy_LocationServices',
  files: 'com.apple.preference.security?Privacy_FilesAndFolders'
} as Record<SettingsPane, string>

export function settingsUrl(pane: SettingsPane, appBundleId?: string): string {
  if (pane === 'notifications' && appBundleId) return `x-apple.systempreferences:${PANES.notifications}?id=${encodeURIComponent(appBundleId)}`
  return `x-apple.systempreferences:${PANES[pane] ?? PANES.general}`
}
export const privacyPaneUrl = (id: PermissionId) => `x-apple.systempreferences:${id === 'bluetooth' ? (PANES as Record<string, string>).bluetooth_privacy : PANES[id]}`

// ---- Accessibility safety policy ----

/** Apps JARVIS never reads or operates: itself (it could approve its own requests), credential stores
 *  and the system's authentication dialogs. */
const AX_BLOCKED = /^(com\.jarvis\.assistant|com\.github\.Electron|com\.apple\.keychainaccess|com\.apple\.Passwords|com\.apple\.SecurityAgent|com\.apple\.loginwindow|com\.apple\.LocalAuthentication.*|com\.1password\..*|com\.agilebits\..*|com\.bitwarden\..*|com\.lastpass\..*|com\.dashlane\..*|org\.keepassxc\..*)$/i
/** Apps JARVIS may read but never operate, because typing into them would run arbitrary code. */
const AX_NO_ACT = /^(com\.apple\.Terminal|com\.googlecode\.iterm2|dev\.warp\..*|com\.mitchellh\.ghostty|net\.kovidgoyal\.kitty|org\.alacritty|io\.alacritty|com\.github\.wez\.wezterm|com\.apple\.ScriptEditor2|com\.apple\.Automator|com\.apple\.shortcuts)$/i
/** System Settings panes where JARVIS must not click: permissions and security stay the user's own act. */
const SETTINGS_PROTECTED = /privacy|security|password|users|login|accessibility|full disk|recording|camera|microphone|automation|input monitoring|location|files|developer tools|app management|lock screen|filevault|touch id|passkey|profiles|sharing|extensions|device management/i

export function axPolicy(bundleId: string, act: boolean, windowTitle?: string): string | null {
  if (AX_BLOCKED.test(bundleId)) return 'JARVIS does not read or operate this app (it holds credentials, or it is JARVIS itself).'
  if (act && AX_NO_ACT.test(bundleId)) return 'JARVIS does not operate terminals or script editors through Accessibility; typing there would run arbitrary commands.'
  if (act && bundleId === 'com.apple.systempreferences' && windowTitle && SETTINGS_PROTECTED.test(windowTitle))
    return `JARVIS does not change “${windowTitle}” in System Settings. Privacy and security settings are changed only by you.`
  return null
}

export class MacSystemController {
  constructor(
    private native: NativeBridge,
    private openExternal: (url: string) => Promise<void>
  ) {}

  get available(): boolean {
    return this.native.available
  }

  async overview(): Promise<MacSystemOverview> {
    const errors: Record<string, string> = {}
    const take = async <T>(k: string, p: Promise<T>): Promise<T | null> => {
      try {
        return await p
      } catch (e) {
        errors[k] = e instanceof Error ? e.message : String(e)
        return null
      }
    }
    const [wifi, bluetooth, audio, displays, appearance, snap, apps] = await Promise.all([
      take('wifi', this.wifi()),
      take('bluetooth', this.bluetooth(false, true)),
      take('audio', this.audio()),
      take('displays', this.displays()),
      take('appearance', this.appearance()),
      take('power', systemSnapshot(this.native)),
      take('apps', this.native.runningApps())
    ])
    return { wifi, bluetooth, audio, displays, appearance, battery: snap?.battery ?? null, power: snap?.power ?? { source: null }, storage: snap?.storage ?? (await storageNow().catch(() => null)), apps, errors, at: new Date().toISOString() }
  }

  wifi(): Promise<WifiStatus> {
    return this.native.wifi()
  }
  setWifiPower(on: boolean): Promise<WifiStatus> {
    return this.native.wifiPower(on)
  }

  /** passive: never touch IOBluetooth unless Bluetooth access is already granted (no surprise prompt). */
  async bluetooth(discover = false, passive = false): Promise<BluetoothStatus> {
    if (passive) {
      const auth = await this.native.bluetoothAuth()
      if (auth !== 'granted') return { authorization: auth, power: null, devices: [] }
    }
    return this.native.bluetooth(discover)
  }
  connectBluetooth(device: string, connect: boolean) {
    return this.native.bluetoothConnect(device, connect)
  }

  audio(): Promise<AudioStatus> {
    return this.native.audio()
  }
  setAudio(a: { direction: 'output' | 'input'; level?: number; mute?: boolean; device?: string }) {
    return this.native.setAudio(a)
  }

  displays(): Promise<DisplayInfo[]> {
    return this.native.displays()
  }

  appearance(): Promise<AppearanceState> {
    return this.native.appearance()
  }
  /** Light or dark through System Events (macOS asks once for permission to control it). */
  async setAppearance(mode: 'light' | 'dark'): Promise<AppearanceState> {
    try {
      await run('/usr/bin/osascript', ['-e', `tell application "System Events" to tell appearance preferences to set dark mode to ${mode === 'dark'}`])
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e)
      if (/-1743|not allowed|not authori/i.test(m)) throw new Error('macOS is blocking JARVIS from controlling System Events. Allow it in System Settings > Privacy & Security > Automation > JARVIS.')
      throw new Error(`Could not change the appearance: ${m}`)
    }
    await new Promise((r) => setTimeout(r, 600))
    return this.appearance()
  }

  // Focus: macOS has no public API to read or set Focus. The supported route is the user's own
  // Shortcuts ("Set Focus" action), which JARVIS can run by name.
  async focusShortcuts(): Promise<string[]> {
    const out = await run('/usr/bin/shortcuts', ['list']).catch(() => '')
    return out.split('\n').map((s) => s.trim()).filter((s) => /focus|do not disturb|\bdnd\b|sleep mode|work mode|personal mode/i.test(s))
  }
  async runFocusShortcut(name: string): Promise<string> {
    const list = await this.focusShortcuts()
    const match = list.find((s) => s.toLowerCase() === name.toLowerCase()) ?? list.find((s) => s.toLowerCase().includes(name.toLowerCase()))
    if (!match)
      throw new Error(
        list.length
          ? `No Focus shortcut matches “${name}”. Available: ${list.join(', ')}.`
          : 'There are no Focus shortcuts yet. In the Shortcuts app, create one with the “Set Focus” action and a name containing “Focus” (e.g. “Work Focus On”), then ask again.'
      )
    await run('/usr/bin/shortcuts', ['run', match], 60000)
    return match
  }

  async apps() {
    return this.native.runningApps()
  }
  async openApp(name: string): Promise<string> {
    await run('/usr/bin/open', ['-a', name]).catch(() => {
      throw new Error(`No application named “${name}” was found.`)
    })
    return name
  }
  activateApp(name: string) {
    return this.native.activateApp(name)
  }
  quitApp(name: string) {
    return this.native.quitApp(name)
  }

  async openSettings(pane: SettingsPane, appBundleId?: string): Promise<string> {
    const url = settingsUrl(pane, appBundleId)
    await this.openExternal(url)
    return url
  }

  // ---- Accessibility ----
  async inspect(a: { app?: string; query?: string; depth?: number; max?: number; menus?: boolean }): Promise<AxTree> {
    const tree = await this.native.axTree(a)
    const block = axPolicy(tree.bundleId, false)
    if (block) throw new Error(block)
    return tree
  }

  /** Checks policy against the live window, then acts; the helper verifies the element and reads it back. */
  async act(a: { app?: string; path: string; action: string; value?: string; expectRole?: string; expectName?: string }) {
    const head = await this.native.axTree({ app: a.app, depth: 0, max: 1 })
    const w = /^w(\d+)/.exec(a.path)
    const block = axPolicy(head.bundleId, true, w ? head.windows[Number(w[1])] : undefined)
    if (block) throw new Error(block)
    return { ...(await this.native.axAct({ ...a, app: a.app ?? head.bundleId })), bundleId: head.bundleId }
  }

  async menu(a: { app?: string; menu: string[] }) {
    const head = await this.native.axTree({ app: a.app, depth: 0, max: 1 })
    const block = axPolicy(head.bundleId, true, head.windows[0])
    if (block) throw new Error(block)
    return this.native.axMenu({ ...a, app: a.app ?? head.bundleId })
  }
}
