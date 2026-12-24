// What differs between computers, behind one shape. The Mac is complete. Windows reads the same facts through
// PowerShell but has not been tried on a real Windows computer, and says so. iOS gives apps none of this, so it
// will use the JARVIS server's own session list, which already works for any device.
import { existsSync } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import { homedir, hostname, release } from 'node:os'
import { join } from 'node:path'
import type { AppCopy, DeviceCheck, ExtFacts, StartupFact } from '@shared/security'
import * as P from '../sysintel/probe'

export interface DeviceFacts { name: string; os: string; version: string; checks: DeviceCheck[] }
export interface SecurityPlatform {
  id: 'mac' | 'windows' | 'other'
  /** Null when this platform has been tested for real. */
  untested: string | null
  device(): Promise<DeviceFacts>
  startup(): Promise<StartupFact[]>
  apps(): Promise<AppCopy[]>
  extensions(): Promise<{ list: ExtFacts[]; browsers: string[]; blocked: string[] }>
}
type Run = typeof P.run
const PANE = 'x-apple.systempreferences:com.apple.'
const check = (id: string, label: string, ok: boolean | null, weight: number, detail: string, fix: string, pane: string | null = null): DeviceCheck => ({ id, label, ok, weight, detail, fix, pane })
const J = async (p: string): Promise<Record<string, unknown> | null> => {
  try {
    return JSON.parse((await readFile(p, 'utf8')).replace(/^\uFEFF/, '')) as Record<string, unknown>
  } catch {
    return null
  }
}
const dirs = async (p: string): Promise<string[]> => (await readdir(p, { withFileTypes: true }).catch(() => [])).filter((d) => d.isDirectory()).map((d) => d.name)

/** Browsers built on Chromium keep each extension's manifest in a plain folder per profile. */
export async function chromiumExtensions(root: string, browser: string): Promise<ExtFacts[]> {
  const out: ExtFacts[] = []
  for (const prof of (await dirs(root)).filter((d) => d === 'Default' || /^Profile \d+$/.test(d))) {
    const base = join(root, prof, 'Extensions')
    for (const id of await dirs(base)) {
      const versions = (await dirs(join(base, id))).sort()
      const v = versions.at(-1)
      const m = v ? await J(join(base, id, v, 'manifest.json')) : null
      if (!m || m.theme || out.some((e) => e.id === id)) continue
      let name = String(m.name ?? id)
      const msg = /^__MSG_(.+)__$/.exec(name)?.[1]
      if (msg) {
        const loc = await J(join(base, id, v!, '_locales', String(m.default_locale ?? 'en'), 'messages.json'))
        const hit = loc && Object.entries(loc).find(([k]) => k.toLowerCase() === msg.toLowerCase())?.[1]
        name = String((hit as { message?: string } | undefined)?.message ?? id)
      }
      const s = (x: unknown) => (Array.isArray(x) ? x.filter((p): p is string => typeof p === 'string') : [])
      const perms = s(m.permissions)
      const scripts = Array.isArray(m.content_scripts) ? (m.content_scripts as { matches?: unknown }[]).flatMap((c) => s(c.matches)) : []
      out.push({ id, name: name.slice(0, 120), version: String(m.version ?? ''), browser, permissions: perms.filter((p) => !p.includes('://') && p !== '<all_urls>'), hosts: [...new Set([...s(m.host_permissions), ...scripts, ...perms.filter((p) => p.includes('://') || p === '<all_urls>')])], store: typeof m.update_url === 'string' ? /google\.com|microsoft\.com/.test(m.update_url) : false, enabled: null })
    }
  }
  return out
}
export async function firefoxExtensions(root: string): Promise<ExtFacts[]> {
  const out: ExtFacts[] = []
  for (const prof of await dirs(root)) {
    const j = await J(join(root, prof, 'extensions.json'))
    for (const a of (Array.isArray(j?.addons) ? j.addons : []) as Record<string, any>[]) { // eslint-disable-line @typescript-eslint/no-explicit-any
      if (a.type !== 'extension' || /^app-(?:builtin|system)/.test(String(a.location))) continue
      out.push({ id: String(a.id), name: String(a.defaultLocale?.name ?? a.id), version: String(a.version ?? ''), browser: 'Firefox', permissions: a.userPermissions?.permissions ?? [], hosts: a.userPermissions?.origins ?? [], store: a.signedState === undefined ? null : a.signedState > 0, enabled: a.active === true })
    }
  }
  return out
}
async function readBrowsers(chromium: [string, string][], firefox: string): Promise<{ list: ExtFacts[]; browsers: string[]; blocked: string[] }> {
  const list: ExtFacts[] = []
  const browsers: string[] = []
  const blocked: string[] = []
  for (const [name, root] of [...chromium, ['Firefox', firefox] as [string, string]]) {
    if (!existsSync(root)) continue
    try {
      await readdir(root)
      browsers.push(name)
      list.push(...(name === 'Firefox' ? await firefoxExtensions(root) : await chromiumExtensions(root, name)))
    } catch {
      blocked.push(name)
    }
  }
  return { list, browsers, blocked }
}

export function macPlatform(run: Run = P.run, probe: Pick<typeof P, 'posture' | 'launchItems'> = P, home = homedir()): SecurityPlatform {
  return {
    id: 'mac',
    untested: null,
    async device() {
      const [p, ver, lock, guest, auto, au] = await Promise.all([
        probe.posture(false), run('/usr/bin/sw_vers', ['-productVersion']), run('/usr/sbin/sysadminctl', ['-screenLock', 'status']),
        run('/usr/bin/defaults', ['read', '/Library/Preferences/com.apple.loginwindow', 'GuestEnabled']), run('/usr/bin/defaults', ['read', '/Library/Preferences/com.apple.loginwindow', 'autoLoginUser']),
        run('/usr/bin/defaults', ['read', '/Library/Preferences/com.apple.SoftwareUpdate', 'AutomaticallyInstallMacOSUpdates'])
      ])
      const l = `${lock.out}${lock.err}`
      const secs = /screenLock delay is (\d+) seconds/.exec(l)?.[1]
      const locks = /is immediate/.test(l) ? 0 : secs ? Number(secs) : null
      const on = (b: boolean | null, yes: string, no: string) => (b === null ? 'macOS did not say.' : b ? yes : no)
      const checks = [
        check('filevault', 'Disk encryption (FileVault)', p.fileVault, 20, on(p.fileVault, 'On. A stolen Mac can’t be read without your password.', 'Off. Anyone with this Mac could read its files.'), 'System Settings → Privacy & Security → FileVault → Turn On.', `${PANE}settings.PrivacySecurity.extension?FileVault`),
        check('firewall', 'Firewall', p.firewall, 10, on(p.firewall, 'On. Unasked-for incoming connections are controlled.', 'Off. Programs on this Mac can accept connections from the network.'), 'System Settings → Network → Firewall → turn it on.', `${PANE}Network-Settings.extension?Firewall`),
        check('gatekeeper', 'App checks (Gatekeeper)', p.gatekeeper, 20, on(p.gatekeeper, 'On. macOS checks apps before they open.', 'Off. Apps open without being checked.'), 'System Settings → Privacy & Security → Allow applications from: App Store & Known Developers.', `${PANE}settings.PrivacySecurity.extension`),
        check('sip', 'System protection (SIP)', p.sip, 20, on(p.sip, 'On. macOS’s own files can’t be changed.', 'Off. Software can change macOS itself.'), 'Start in Recovery mode and run “csrutil enable” in Terminal.'),
        check('updates', 'Automatic updates', p.autoUpdates === null && au.code !== 0 ? null : au.code === 0 ? au.out.trim() === '1' : p.autoUpdates, 10, on(au.code === 0 ? au.out.trim() === '1' : p.autoUpdates, 'On.', 'Off. Security fixes wait for you.'), 'System Settings → General → Software Update → Automatic updates.', `${PANE}Software-Update-Settings.extension`),
        check('screenlock', 'Password after sleep', locks === null ? (/is off|disabled/i.test(l) ? false : null) : locks <= 300, 8, locks === null ? on(/is off|disabled/i.test(l) ? false : null, '', 'Off. Anyone can use the Mac when it wakes.') : locks === 0 ? 'Asked for right away.' : `Asked for ${locks < 60 ? `${locks} seconds` : `${Math.round(locks / 60)} minute${locks >= 90 ? 's' : ''}`} after the screen turns off.`, 'System Settings → Lock Screen → Require password.', `${PANE}Lock-Screen-Settings.extension`),
        check('autologin', 'No automatic login', auto.code === 0 ? !auto.out.trim() : /not find key|does not exist/i.test(auto.err + auto.out) ? true : null, 7, auto.code === 0 && auto.out.trim() ? 'The Mac signs in by itself when it starts.' : 'The Mac asks who you are when it starts.', 'System Settings → Users & Groups → Automatically log in as: Off.', `${PANE}Users-Groups-Settings.extension`),
        check('guest', 'Guest user off', guest.code === 0 ? guest.out.trim() !== '1' : /not find key|does not exist/i.test(guest.err + guest.out) ? true : null, 5, guest.code === 0 && guest.out.trim() === '1' ? 'Anyone can sign in as a guest.' : 'Guests can’t sign in.', 'System Settings → Users & Groups → Guest User → off.', `${PANE}Users-Groups-Settings.extension`)
      ]
      return { name: hostname().replace(/\.local$/, ''), os: 'macOS', version: ver.out.trim() || 'unknown', checks }
    },
    async startup() {
      const [li, cron, prof, ext] = await Promise.all([probe.launchItems(), run('/usr/bin/crontab', ['-l']), run('/usr/bin/profiles', ['list']), run('/usr/bin/systemextensionsctl', ['list'])])
      const f = (o: Partial<StartupFact> & Pick<StartupFact, 'key' | 'kind' | 'label'>): StartupFact => ({ path: null, program: null, args: '', signed: null, by: null, exists: null, editable: false, system: false, ...o })
      return [
        ...li.items.map((i) => f({ key: i.plist, kind: 'launch', label: i.label, path: i.plist, program: i.program, args: i.args.join(' ').slice(0, 300), signed: i.signing?.kind ?? null, by: i.signing?.authority ?? null, exists: i.programExists, editable: i.editable, system: true })),
        ...cron.out.split('\n').filter((l) => l.trim() && !l.trim().startsWith('#')).map((l) => f({ key: `cron:${l.trim().slice(0, 200)}`, kind: 'cron', label: 'Scheduled command', args: l.trim().slice(0, 300) })),
        ...[...prof.out.matchAll(/profileIdentifier: (\S+)/g)].map((m) => f({ key: `profile:${m[1]}`, kind: 'profile', label: m[1], system: false })),
        ...[...ext.out.matchAll(/^\s*\*?\s*\*?\s+(\w{10})\s+(\S+)\s+\(([^)]*)\)\s+(.*?)\s+\[(.*?)\]/gm)].map((m) => f({ key: `sysext:${m[2]}`, kind: 'extension', label: m[4] || m[2], by: `team ${m[1]}`, signed: 'developer' }))
      ]
    },
    async apps() {
      const out: AppCopy[] = []
      for (const dir of ['/Applications', join(home, 'Applications')])
        for (const d of (await dirs(dir)).filter((x) => x.endsWith('.app'))) {
          const info = join(dir, d, 'Contents/Info.plist')
          const s = await stat(info).catch(() => null)
          if (!s) continue
          const v = await run('/usr/bin/plutil', ['-extract', 'CFBundleShortVersionString', 'raw', '-o', '-', info], 3000)
          out.push({ name: d.replace(/\.app$/, ''), version: v.code === 0 ? v.out.trim() : '', updatedAt: s.mtimeMs, path: join(dir, d) })
        }
      return out
    },
    async extensions() {
      const as = join(home, 'Library/Application Support')
      const r = await readBrowsers([['Chrome', join(as, 'Google/Chrome')], ['Brave', join(as, 'BraveSoftware/Brave-Browser')], ['Edge', join(as, 'Microsoft Edge')], ['Arc', join(as, 'Arc/User Data')], ['Vivaldi', join(as, 'Vivaldi')], ['Chromium', join(as, 'Chromium')]], join(as, 'Firefox/Profiles'))
      // Safari only tells which extensions exist, not which websites each may read.
      const pk = await Promise.all(['com.apple.Safari.web-extension', 'com.apple.Safari.extension'].map((x) => run('/usr/bin/pluginkit', ['-mAv', '-p', x], 5000)))
      for (const m of pk.map((x) => x.out).join('\n').matchAll(/^\s*([+-]?)\s*([\w.-]+)\(([^)]*)\).*?(\/.*)$/gm)) r.list.push({ id: m[2], name: /\/([^/]+)\.app\//.exec(m[4])?.[1] ?? m[2], version: m[3], browser: 'Safari', permissions: [], hosts: [], store: null, enabled: m[1] === '-' ? false : m[1] === '+' ? true : null })
      return { ...r, browsers: ['Safari', ...r.browsers] }
    }
  }
}

/** One PowerShell question answered as JSON. Nothing is changed and no administrator rights are asked for. */
const PS = `$ErrorActionPreference='SilentlyContinue';$d=Get-MpComputerStatus;$f=Get-NetFirewallProfile;$o=Get-CimInstance Win32_OperatingSystem;$b=(New-Object -ComObject Shell.Application).NameSpace($env:SystemDrive).Self.ExtendedProperty('System.Volume.BitLockerProtection');@{version=$o.Version;caption=$o.Caption;defender=$d.RealTimeProtectionEnabled;sigAge=$d.AntivirusSignatureAge;firewall=@($f|%{[bool]$_.Enabled});bitlocker=$b;uac=(Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\System').EnableLUA;smartscreen=(Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Explorer').SmartScreenEnabled;startup=@(Get-CimInstance Win32_StartupCommand|select Name,Command,Location)}|ConvertTo-Json -Depth 4 -Compress`
export function parseWindows(j: Record<string, unknown>, name: string): DeviceFacts & { startup: StartupFact[] } {
  const b = (v: unknown) => (typeof v === 'boolean' ? v : null)
  const fw = Array.isArray(j.firewall) && j.firewall.length ? j.firewall.every((x) => x === true) : null
  const bl = typeof j.bitlocker === 'number' ? [1, 3, 5].includes(j.bitlocker) : null
  const uac = typeof j.uac === 'number' ? j.uac === 1 : null
  const ss = typeof j.smartscreen === 'string' ? j.smartscreen !== 'Off' : null
  const say = (v: boolean | null) => (v === null ? 'Windows did not say.' : v ? 'On.' : 'Off.')
  const list = (Array.isArray(j.startup) ? j.startup : j.startup ? [j.startup] : []) as { Name?: string; Command?: string; Location?: string }[]
  return {
    name, os: String(j.caption ?? 'Windows'), version: String(j.version ?? 'unknown'),
    checks: [
      check('filevault', 'Disk encryption (BitLocker)', bl, 20, say(bl), 'Settings → Privacy & security → Device encryption.', 'ms-settings:deviceencryption'),
      check('firewall', 'Firewall', fw, 15, say(fw), 'Windows Security → Firewall & network protection.', 'windowsdefender://network'),
      check('gatekeeper', 'App checks (SmartScreen)', ss, 15, say(ss), 'Windows Security → App & browser control.', 'windowsdefender://appbrowser'),
      check('antivirus', 'Virus protection (Defender)', b(j.defender), 25, say(b(j.defender)), 'Windows Security → Virus & threat protection.', 'windowsdefender://threat'),
      check('sip', 'Asks before changes (UAC)', uac, 15, say(uac), 'Control Panel → User Accounts → Change User Account Control settings.')
    ],
    startup: list.map((s) => ({ key: `win:${s.Location}:${s.Name}`, kind: 'login', label: String(s.Name ?? ''), path: s.Location ?? null, program: /^"([^"]+)"|^(\S+)/.exec(s.Command ?? '')?.slice(1).find(Boolean) ?? null, args: String(s.Command ?? '').slice(0, 300), signed: null, by: null, exists: null, editable: false, system: false }))
  }
}
export function windowsPlatform(run: Run = P.run, home = homedir()): SecurityPlatform {
  const read = async () => {
    const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', PS], 30_000)
    try {
      return parseWindows(JSON.parse(r.out) as Record<string, unknown>, hostname())
    } catch {
      throw new Error('Windows did not answer the security check.')
    }
  }
  return {
    id: 'windows',
    untested: 'Windows support is written but has not been tried on a real Windows computer yet.',
    device: async () => { const { startup: _s, ...d } = await read(); return d },
    startup: async () => (await read()).startup,
    apps: async () => [],
    extensions: () => { const l = join(home, 'AppData/Local'); return readBrowsers([['Chrome', join(l, 'Google/Chrome/User Data')], ['Edge', join(l, 'Microsoft/Edge/User Data')], ['Brave', join(l, 'BraveSoftware/Brave-Browser/User Data')]], join(home, 'AppData/Roaming/Mozilla/Firefox/Profiles')) }
  }
}
export function currentPlatform(): SecurityPlatform {
  if (process.platform === 'darwin') return macPlatform()
  if (process.platform === 'win32') return windowsPlatform()
  return { id: 'other', untested: 'Device checks work on Macs only for now.', device: async () => ({ name: hostname(), os: process.platform, version: release(), checks: [] }), startup: async () => [], apps: async () => [], extensions: async () => ({ list: [], browsers: [], blocked: [] }) }
}
