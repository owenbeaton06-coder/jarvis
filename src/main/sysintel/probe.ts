// macOS system probes for System Intelligence. Read-only, public interfaces only (ps, codesign, spctl,
// lsof, launchctl, plutil, top, nettop, ioreg, csrutil, fdesetup, socketfilterfw). Anything macOS does
// not let a normal app read is reported as restricted, never guessed.
import { execFile } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { join } from 'node:path'
import { redactArgs, type Connection, type LaunchItem, type ProcInfo, type Signing } from '@shared/sysintel'

export const run = (cmd: string, args: string[], timeout = 8000, maxBuffer = 32 * 1024 * 1024) =>
  new Promise<{ out: string; err: string; code: number }>((ok) =>
    execFile(cmd, args, { timeout, maxBuffer, env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LANG: 'C' } }, (e, out, err) => ok({ out: String(out ?? ''), err: String(err ?? ''), code: e ? Number((e as { code?: number }).code ?? 1) : 0 }))
  )

const etimeSec = (s: string) => {
  const m = s.trim().match(/^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/)
  return m ? Number(m[1] ?? 0) * 86400 + Number(m[2] ?? 0) * 3600 + Number(m[3]) * 60 + Number(m[4]) : 0
}

/** Every process (path, parent, user, CPU, memory, age, redacted command line). */
export async function processes(): Promise<ProcInfo[]> {
  const [{ out: a }, { out: b }] = await Promise.all([run('/bin/ps', ['-axww', '-o', 'pid=,ppid=,user=,pcpu=,rss=,etime=,comm=']), run('/bin/ps', ['-axww', '-o', 'pid=,args='])])
  const args = new Map<number, string>()
  for (const l of b.split('\n')) {
    const m = l.match(/^\s*(\d+)\s(.*)$/)
    if (m) args.set(Number(m[1]), m[2])
  }
  const out: ProcInfo[] = []
  for (const l of a.split('\n')) {
    const m = l.match(/^\s*(\d+)\s+(\d+)\s+(\S+)\s+([\d.]+)\s+(\d+)\s+(\S+)\s+(.+)$/)
    if (!m) continue
    const path = m[7].trim()
    const pid = Number(m[1])
    out.push({ pid, ppid: Number(m[2]), user: m[3], cpu: Number(m[4]), memBytes: Number(m[5]) * 1024, ageSec: etimeSec(m[6]), name: path.split('/').pop() ?? path, path, args: redactArgs(args.get(pid) ?? '') })
  }
  // Started by bare name (e.g. "node"): the executable path comes from the open program file (one lsof call).
  const rel = out.filter((p) => !p.path.startsWith('/') && p.user === me())
  if (rel.length) {
    const { out: l } = await run('/usr/sbin/lsof', ['-a', '-d', 'txt', '-Fpn', '-p', rel.map((p) => p.pid).join(',')], 8000)
    let cur = 0
    const exe = new Map<number, string>()
    for (const line of l.split('\n')) {
      if (line.startsWith('p')) cur = Number(line.slice(1))
      else if (line.startsWith('n/') && !exe.has(cur) && !/\.(dylib|so|node|bundle)$|\/dyld/.test(line)) exe.set(cur, line.slice(1))
    }
    for (const p of rel) if (exe.has(p.pid)) p.path = exe.get(p.pid)!
  }
  return out
}

const signCache = new Map<string, { key: string; s: Signing }>()
/** Code-signing identity of an executable (cached per path + modification time). */
const signing_ = new Map<string, Promise<Signing>>()
/** One check per program at a time: an app's many helper processes share the answer. */
export function signing(path: string): Promise<Signing> {
  const busy = signing_.get(path)
  if (busy) return busy
  const p = checkSigning(path).finally(() => signing_.delete(path))
  signing_.set(path, p)
  return p
}
/** Gatekeeper's answer per app bundle, for as long as the bundle is unchanged. */
const gate = new Map<string, { key: number; r: ReturnType<typeof run> }>()
function assessApp(app: string): ReturnType<typeof run> {
  let key = 0
  try {
    key = statSync(`${app}/Contents/Info.plist`).mtimeMs
  } catch {
    /* no Info.plist */
  }
  const c = gate.get(app)
  if (c && c.key === key) return c.r
  const r = run('/usr/sbin/spctl', ['-a', '-vv', '-t', 'exec', app], 8000)
  gate.set(app, { key, r })
  // An answer that timed out is not an answer: ask again next time.
  void r.then((g) => { if (!/: accepted|rejected/.test(g.err + g.out)) gate.delete(app) })
  return r
}
async function checkSigning(path: string): Promise<Signing> {
  if (!path.startsWith('/') || !existsSync(path)) return { kind: 'unknown', authority: null, teamId: null, identifier: null, notarized: null, gatekeeper: null, detail: path.startsWith('/') ? 'The program file no longer exists.' : 'The program’s location is not visible.' }
  let key = ''
  try {
    key = `${statSync(path).mtimeMs}`
  } catch {
    /* unreadable */
  }
  const c = signCache.get(path)
  if (c && c.key === key) return c.s
  const { err } = await run('/usr/bin/codesign', ['-dv', '--verbose=2', path], 6000)
  const auth = [...err.matchAll(/^Authority=(.+)$/gm)].map((m) => m[1])
  const team = err.match(/^TeamIdentifier=(.+)$/m)?.[1] ?? null
  const ident = err.match(/^Identifier=(.+)$/m)?.[1] ?? null
  let s: Signing
  if (/not signed at all/.test(err)) s = { kind: 'unsigned', authority: null, teamId: null, identifier: null, notarized: null, gatekeeper: null, detail: 'Not code-signed.' }
  else if (/Signature=adhoc/.test(err) || (!auth.length && /flags=.*adhoc/.test(err))) s = { kind: 'adhoc', authority: null, teamId: null, identifier: ident, notarized: null, gatekeeper: null, detail: 'Ad-hoc signature (no developer identity) — common for self-built and developer tools.' }
  else if (auth[0] === 'Software Signing' || auth.includes('Apple Code Signing Certification Authority') && (auth[0] ?? '').startsWith('Software Signing')) s = { kind: 'apple', authority: 'Apple (Software Signing)', teamId: team, identifier: ident, notarized: null, gatekeeper: null, detail: 'Signed by Apple.' }
  else if (auth[0]?.startsWith('Apple Mac OS Application Signing') || auth[0]?.startsWith('Apple iPhone OS Application Signing')) s = { kind: 'developer', authority: 'Mac App Store', teamId: team, identifier: ident, notarized: true, gatekeeper: null, detail: 'Distributed through the App Store.' }
  else if (auth.length) s = { kind: 'developer', authority: auth[0], teamId: team === 'not set' ? null : team, identifier: ident, notarized: null, gatekeeper: null, detail: `Signed: ${auth[0]}${team && team !== 'not set' ? ` (team ${team})` : ''}.` }
  else s = { kind: 'unknown', authority: null, teamId: null, identifier: ident, notarized: null, gatekeeper: null, detail: err.trim().split('\n')[0]?.slice(0, 200) || 'Signature could not be read.' }
  // Gatekeeper/notarization is assessed for app bundles (spctl assesses apps, not bare tools).
  const app = path.match(/^(.+?\.app)\//)?.[1]
  if (app && s.kind === 'developer') {
    const g = await assessApp(app)
    const txt = g.err + g.out
    s.gatekeeper = /: accepted/.test(txt) ? 'accepted' : /rejected/.test(txt) ? 'rejected' : null
    s.notarized = /Notarized/.test(txt) ? true : s.notarized
  }
  signCache.set(path, { key, s })
  return s
}

/** Open network connections and listening sockets (your processes; others need administrator rights). */
export async function connections(pid?: number): Promise<Connection[]> {
  const { out } = await run('/usr/sbin/lsof', ['-nP', '-i', ...(pid ? ['-a', '-p', String(pid)] : [])], 10000)
  const res: Connection[] = []
  for (const l of out.split('\n').slice(1)) {
    const c = l.trim().split(/\s+/)
    if (c.length < 9) continue
    const name = c.slice(8).join(' ')
    const m = name.match(/^(\S+?)(?:->(\S+))?(?: \((\w+)\))?$/)
    if (!m) continue
    const remote = m[2] ?? null
    const port = remote ? Number(remote.match(/:(\d+)$/)?.[1] ?? NaN) : NaN
    res.push({ pid: Number(c[1]), proc: c[0].replace(/\\x20/g, ' '), proto: c[7] === 'UDP' ? 'UDP' : 'TCP', local: m[1], remote: remote ? remote.replace(/:\d+$/, '') : null, remotePort: Number.isFinite(port) ? port : null, state: m[3] ?? null })
  }
  return res
}

/** Per-process network bytes since each process started (nettop, one sample). */
export async function networkBytes(): Promise<Map<number, { name: string; rx: number; tx: number }>> {
  const { out } = await run('/usr/bin/nettop', ['-P', '-L', '1', '-x', '-J', 'bytes_in,bytes_out'], 10000)
  const m = new Map<number, { name: string; rx: number; tx: number }>()
  for (const l of out.split('\n').slice(1)) {
    const c = l.split(',')
    const id = c[0]?.match(/^(.*)\.(\d+)$/)
    if (!id) continue
    m.set(Number(id[2]), { name: id[1], rx: Number(c[1]) || 0, tx: Number(c[2]) || 0 })
  }
  return m
}

/** Energy impact per process (top's POWER column; two samples one second apart). */
export async function energy(): Promise<Map<number, number>> {
  const { out } = await run('/usr/bin/top', ['-l', '2', '-s', '1', '-n', '40', '-o', 'power', '-stats', 'pid,power'], 12000)
  const part = out.split(/^PID\s+POWER/m).pop() ?? ''
  const m = new Map<number, number>()
  for (const l of part.split('\n')) {
    const x = l.trim().match(/^(\d+)\s+([\d.]+)/)
    if (x) m.set(Number(x[1]), Number(x[2]))
  }
  return m
}

/** Seconds since the last keyboard/mouse input. */
export async function idleSeconds(): Promise<number | null> {
  const { out } = await run('/usr/sbin/ioreg', ['-c', 'IOHIDSystem', '-d', '4'], 4000)
  const ns = out.match(/"HIDIdleTime" = (\d+)/)?.[1]
  return ns ? Number(ns) / 1e9 : null
}

const LAUNCH_DIRS: { dir: string; scope: LaunchItem['scope']; editable: boolean }[] = [
  { dir: join(homedir(), 'Library/LaunchAgents'), scope: 'user-agent', editable: true },
  { dir: '/Library/LaunchAgents', scope: 'agent', editable: false },
  { dir: '/Library/LaunchDaemons', scope: 'daemon', editable: false }
]

/** LaunchAgents and LaunchDaemons outside macOS itself, with what they run and whether it is loaded. */
export async function launchItems(): Promise<{ items: LaunchItem[]; systemCount: number }> {
  const { out } = await run('/bin/launchctl', ['list'], 6000)
  const loaded = new Map<string, number | null>()
  for (const l of out.split('\n').slice(1)) {
    const c = l.split('\t')
    if (c.length >= 3) loaded.set(c[2].trim(), c[0] === '-' ? null : Number(c[0]))
  }
  const items: LaunchItem[] = []
  for (const d of LAUNCH_DIRS) {
    let files: string[] = []
    try {
      files = readdirSync(d.dir).filter((f) => f.endsWith('.plist'))
    } catch {
      continue
    }
    for (const f of files) {
      const plist = join(d.dir, f)
      const { out: json, code } = await run('/usr/bin/plutil', ['-convert', 'json', '-o', '-', plist], 4000)
      if (code !== 0) continue
      let p: Record<string, unknown> = {}
      try {
        p = JSON.parse(json)
      } catch {
        continue
      }
      const args = (Array.isArray(p.ProgramArguments) ? p.ProgramArguments : []).map(String)
      const program = typeof p.Program === 'string' ? p.Program : (args[0] ?? null)
      const label = String(p.Label ?? f.replace(/\.plist$/, ''))
      const inUser = d.scope === 'user-agent'
      items.push({
        label,
        plist,
        scope: d.scope,
        program,
        args: args.slice(1).map((a) => redactArgs(a)),
        runAtLoad: p.RunAtLoad === true,
        keepAlive: p.KeepAlive === true || (typeof p.KeepAlive === 'object' && p.KeepAlive !== null),
        loaded: inUser || d.scope === 'agent' ? loaded.has(label) : null,
        pid: inUser || d.scope === 'agent' ? (loaded.get(label) ?? null) : null,
        programExists: program ? existsSync(program) : null,
        signing: program && existsSync(program) ? await signing(program) : null,
        editable: d.editable,
        apple: label.startsWith('com.apple.')
      })
    }
  }
  let systemCount = 0
  for (const dir of ['/System/Library/LaunchAgents', '/System/Library/LaunchDaemons'])
    try {
      systemCount += readdirSync(dir).length
    } catch {
      /* protected */
    }
  return { items, systemCount }
}

/** Login items (asks macOS’s permission to read System Events the first time). */
export async function loginItems(): Promise<{ names: string[]; restricted: boolean }> {
  const r = await run('/usr/bin/osascript', ['-e', 'tell application "System Events" to get the name of every login item'], 15000)
  if (r.code !== 0) return { names: [], restricted: true }
  return { names: r.out.trim() ? r.out.trim().split(/,\s*/) : [], restricted: false }
}

export interface Posture {
  gatekeeper: boolean | null
  sip: boolean | null
  fileVault: boolean | null
  firewall: boolean | null
  stealth: boolean | null
  xprotect: string | null
  xprotectRemediator: string | null
  xprotectUpdated: string | null
  autoUpdates: boolean | null
  notes: string[]
}

/** macOS security settings: Gatekeeper, SIP, FileVault, firewall, XProtect versions. */
export async function posture(withHistory = false): Promise<Posture> {
  const fw = '/usr/libexec/ApplicationFirewall/socketfilterfw'
  const [gk, sip, fv, f1, f2, au] = await Promise.all([run('/usr/sbin/spctl', ['--status']), run('/usr/bin/csrutil', ['status']), run('/usr/bin/fdesetup', ['status']), run(fw, ['--getglobalstate']), run(fw, ['--getstealthmode']), run('/usr/bin/defaults', ['read', '/Library/Preferences/com.apple.SoftwareUpdate', 'AutomaticallyInstallMacOSUpdates'])])
  const ver = (p: string) => {
    try {
      return readFileSync(p, 'utf8').match(/<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)</)?.[1] ?? null
    } catch {
      return null
    }
  }
  const p: Posture = {
    gatekeeper: /assessments enabled/.test(gk.out + gk.err) ? true : /disabled/.test(gk.out + gk.err) ? false : null,
    sip: /status: enabled/.test(sip.out) ? true : /status: disabled/.test(sip.out) ? false : null,
    fileVault: /FileVault is On/.test(fv.out) ? true : /FileVault is Off/.test(fv.out) ? false : null,
    firewall: /enabled|State = 1|State = 2/i.test(f1.out) && !/disabled/i.test(f1.out) ? true : /disabled|State = 0/i.test(f1.out) ? false : null,
    stealth: /enabled|on/i.test(f2.out) && !/disabled|off/i.test(f2.out) ? true : /disabled|off/i.test(f2.out) ? false : null,
    xprotect: ver('/Library/Apple/System/Library/CoreServices/XProtect.bundle/Contents/Info.plist'),
    xprotectRemediator: ver('/Library/Apple/System/Library/CoreServices/XProtect.app/Contents/Info.plist'),
    xprotectUpdated: null,
    autoUpdates: au.code === 0 ? au.out.trim() === '1' : null,
    notes: []
  }
  if (withHistory) {
    const h = await run('/usr/sbin/system_profiler', ['SPInstallHistoryDataType', '-json'], 30000)
    try {
      const items = (JSON.parse(h.out).SPInstallHistoryDataType ?? []) as { _name: string; install_date: string }[]
      const x = items.filter((i) => /XProtect/i.test(i._name)).sort((a, b) => b.install_date.localeCompare(a.install_date))[0]
      p.xprotectUpdated = x?.install_date ?? null
    } catch {
      /* not readable */
    }
  }
  p.notes.push('XProtect is Apple’s built-in malware scanner. It runs automatically; JARVIS reports its version but cannot run a full antivirus scan with it.')
  return p
}

/** Apps with privacy permissions (Screen Recording, Accessibility, Input Monitoring, Camera, Microphone, Full Disk Access).
 *  Needs Full Disk Access for JARVIS; otherwise reported as restricted. */
export function privacyGrants(readDb: (path: string) => { client: string; service: string; auth: number }[] | null): { grants: { app: string; permission: string }[]; restricted: boolean } {
  const SERVICES: Record<string, string> = { kTCCServiceScreenCapture: 'Screen Recording', kTCCServiceAccessibility: 'Accessibility', kTCCServiceListenEvent: 'Input Monitoring', kTCCServicePostEvent: 'Control the computer', kTCCServiceCamera: 'Camera', kTCCServiceMicrophone: 'Microphone', kTCCServiceSystemPolicyAllFiles: 'Full Disk Access', kTCCServiceEndpointSecurityClient: 'Endpoint security' }
  const rows = [readDb(join(homedir(), 'Library/Application Support/com.apple.TCC/TCC.db')), readDb('/Library/Application Support/com.apple.TCC/TCC.db')]
  if (rows.every((r) => r === null)) return { grants: [], restricted: true }
  const grants = rows
    .flat()
    .filter((r): r is { client: string; service: string; auth: number } => !!r && r.auth === 2 && r.service in SERVICES)
    .map((r) => ({ app: r.client, permission: SERVICES[r.service] }))
  return { grants: [...new Map(grants.map((g) => [`${g.app}|${g.permission}`, g])).values()], restricted: rows.some((r) => r === null) }
}

/** Large caches in your Library (candidates for cleanup — moved to the Trash only with approval). */
export async function caches(): Promise<{ path: string; bytes: number }[]> {
  const dir = join(homedir(), 'Library/Caches')
  const { out } = await run('/usr/bin/du', ['-sk', ...readdirSync(dir).map((d) => join(dir, d))], 30000)
  return out
    .split('\n')
    .map((l) => l.match(/^(\d+)\s+(.+)$/))
    .filter((m): m is RegExpMatchArray => !!m)
    .map((m) => ({ path: m[2], bytes: Number(m[1]) * 1024 }))
    .filter((c) => c.bytes > 100 * 1024 * 1024)
    .sort((a, b) => b.bytes - a.bytes)
}

export const me = () => userInfo().username
