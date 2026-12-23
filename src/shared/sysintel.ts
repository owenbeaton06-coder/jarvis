// SYSTEM INTELLIGENCE — investigation layer: process intelligence, crypto-miner and threat assessment,
// thermal/performance diagnosis and optimisation. Pure rules live here so they can be tested; every
// conclusion carries the evidence it was drawn from. Nothing is concluded from one signal alone.

export interface ProcInfo {
  pid: number
  ppid: number
  user: string
  cpu: number
  memBytes: number
  /** Seconds since the process started. */
  ageSec: number
  name: string
  path: string
  /** Command line with secrets redacted. */
  args: string
}

export interface Signing {
  /** apple: Apple-signed system/app; developer: Developer ID or App Store; adhoc: ad-hoc signed; unsigned; unknown: unreadable. */
  kind: 'apple' | 'developer' | 'adhoc' | 'unsigned' | 'unknown'
  authority: string | null
  teamId: string | null
  identifier: string | null
  notarized: boolean | null
  /** Gatekeeper assessment of the containing app, when assessed. */
  gatekeeper: 'accepted' | 'rejected' | null
  detail: string
}

export interface Connection {
  pid: number
  proc: string
  proto: 'TCP' | 'UDP'
  local: string
  remote: string | null
  remotePort: number | null
  state: string | null
}

export interface LaunchItem {
  label: string
  plist: string
  scope: 'user-agent' | 'agent' | 'daemon' | 'system-agent' | 'system-daemon'
  program: string | null
  args: string[]
  runAtLoad: boolean
  keepAlive: boolean
  loaded: boolean | null
  pid: number | null
  programExists: boolean | null
  signing: Signing | null
  /** User-writable plist (JARVIS may disable it, with approval). */
  editable: boolean
  apple: boolean
}

export type Verdict = 'CONFIRMED' | 'HIGH RISK' | 'INVESTIGATE' | 'NORMAL'
export interface Evidence {
  signal: string
  detail: string
  weight: number
}
export interface Assessment {
  pid: number | null
  subject: string
  path: string | null
  verdict: Verdict
  confidence: number
  evidence: Evidence[]
  summary: string
}

// ---------------------------------------------------------------- miner indicators
export const MINER_NAMES = /^(xmrig|xmr-stak|xmrstak|minerd|cpuminer|cpuminer-multi|ccminer|cgminer|bfgminer|ethminer|nbminer|t-rex|trex|lolminer|phoenixminer|nanominer|srbminer|srbminer-multi|gminer|teamredminer|wildrig|nheqminer|claymore|ewbf|bminer|kawpowminer|xmrminer|coinhive|moneroocean|c3pool|minergate)$/i
export const MINER_ARGS = /stratum\+(tcp|ssl|tls):\/\/|--donate-level|--randomx|\b(cryptonight|randomx|kawpow|ethash|etchash|autolykos|rx\/0|cn\/r)\b|--algo[= ]|-a (rx|cn|kawpow|ethash)\b|--coin[= ](monero|xmr|eth|rvn|etc)|\b4[0-9AB][0-9a-zA-Z]{93}\b|--nicehash|--cpu-max-threads-hint|--max-cpu-usage/i
export const POOL_HOSTS = /(minexmr|supportxmr|nanopool|f2pool|2miners|ethermine|hashvault|moneroocean|nicehash|unmineable|c3pool|herominers|xmrpool|minergate|viabtc|antpool|slushpool|braiins|poolin|zergpool|miningpoolhub|prohashing|hiveon|flexpool|kryptex|woolypooly|zpool)\./i
export const POOL_PORTS = new Set([3333, 3334, 3335, 4444, 5555, 6666, 7777, 8888, 9999, 14433, 14444, 45560, 45700, 10128, 10343, 1800, 2222, 20535, 20580, 3380])

/** Executables in places legitimate Mac software rarely lives. */
export function suspiciousLocation(path: string): string | null {
  if (!path || path.startsWith('/System/') || path.startsWith('/usr/') || path.startsWith('/bin/') || path.startsWith('/sbin/') || path.startsWith('/Applications/') || path.startsWith('/Library/Apple/')) return null
  if (/^\/(private\/)?tmp\//.test(path)) return 'runs from a temporary folder (/tmp)'
  if (/^\/(private\/)?var\/folders\//.test(path) && !/\/(com\.apple|T\/AppTranslocation)/.test(path)) return 'runs from a per-user temporary folder'
  if (/^\/Users\/Shared\//.test(path)) return 'runs from /Users/Shared (writable by every user)'
  if (/\/\.[^/]+\/[^/]*$/.test(path) || /\/\.[^/]+\//.test(path.replace(/\/Users\/[^/]+\/\.(nvm|npm|cargo|rustup|local|vscode|cursor|bun|deno|pyenv|volta|docker|orbstack|colima|claude|config|codeium|windsurf)\//, '/'))) return 'runs from a hidden folder'
  if (/\/Library\/(Caches|Logs)\//.test(path)) return 'runs from a cache or log folder'
  if (/\/Downloads\//.test(path)) return 'runs from Downloads'
  return null
}

const REMOTE_ACCESS = /^(teamviewer|teamviewer_service|teamviewer_desktop|anydesk|splashtop|srstreamer|logmein|logmeinguiagent|connectwisecontrol|screenconnect|rustdesk|remotix|nomachine|nxserver|chrome remote desktop|remoting_me2me_host|vncserver|x11vnc|tightvnc|realvnc|vnc server|ngrok|chisel|frpc|cloudflared|tailscaled|zerotier-one|parsecd|jumpdesktop|jump desktop connect)$/i
export function remoteAccessTool(name: string): boolean {
  return REMOTE_ACCESS.test(name.replace(/\.app$/, ''))
}

/** Process classes, from path and signature (no guessing from names alone). */
export function processClass(p: Pick<ProcInfo, 'path' | 'user' | 'name'>, s: Signing | null): 'macOS system' | 'Apple app' | 'signed app' | 'developer tool' | 'unsigned' | 'unknown' {
  if (s?.kind === 'apple') return p.path.startsWith('/System/') || p.path.startsWith('/usr/') || p.path.startsWith('/sbin/') || p.path.startsWith('/bin/') || p.path.startsWith('/Library/Apple/') ? 'macOS system' : 'Apple app'
  if (s?.kind === 'developer') return 'signed app'
  if (s?.kind === 'adhoc' || s?.kind === 'unsigned') return /\/(node_modules|\.nvm|\.cargo|\.rustup|Projects|Developer|go\/bin|\.local)\//.test(p.path) || /^(node|python3?|ruby|java|cargo|rustc|go|deno|bun)$/.test(p.name) ? 'developer tool' : 'unsigned'
  return 'unknown'
}

/** Never terminated by JARVIS, even with approval. */
export const CRITICAL = /^(kernel_task|launchd|WindowServer|loginwindow|logd|configd|mds|mds_stores|mdworker|opendirectoryd|securityd|trustd|syspolicyd|coreaudiod|powerd|notifyd|distnoted|cfprefsd|UserEventAgent|Dock|Finder|SystemUIServer|ControlCenter|fseventsd|diskarbitrationd|kextd|kernelmanagerd|sandboxd|tccd|bluetoothd|airportd|watchdogd|backupd|runningboardd|coreservicesd|launchservicesd|lsd|hidd|apsd|nsurlsessiond|symptomsd|mDNSResponder|thermalmonitord|amfid)$/

export interface MinerInput {
  proc: ProcInfo
  signing: Signing | null
  /** Average CPU over the observation window (percent of one core), and minutes observed. */
  sustainedCpu: number | null
  observedMin: number
  /** Share of the observation while the user was idle (no keyboard/mouse for 2+ min) with this process busy. */
  busyWhileIdle: boolean
  gpuHigh: boolean
  connections: Connection[]
  persistent: LaunchItem | null
}

/** Correlate indicators. CPU alone can never reach HIGH RISK or CONFIRMED. */
export function assessMiner(i: MinerInput): Assessment {
  const ev: Evidence[] = []
  const add = (signal: string, detail: string, weight: number) => ev.push({ signal, detail, weight })
  const base = i.proc.path.split('/').pop() ?? i.proc.name
  if (MINER_NAMES.test(base) || MINER_NAMES.test(i.proc.name)) add('Known miner', `“${base}” is the name of known cryptocurrency-mining software.`, 5)
  if (MINER_ARGS.test(i.proc.args)) add('Mining configuration', 'Its command line contains mining options (pool address, algorithm, donate level or wallet).', 5)
  const pool = i.connections.filter((c) => c.remote && (POOL_HOSTS.test(c.remote) || (c.remotePort !== null && POOL_PORTS.has(c.remotePort))))
  if (pool.some((c) => c.remote && POOL_HOSTS.test(c.remote))) add('Mining pool connection', `Connected to a known mining pool: ${pool.map((c) => c.remote).join(', ')}.`, 5)
  else if (pool.length) add('Pool-style port', `Connected on a port commonly used by mining pools (${pool.map((c) => c.remotePort).join(', ')}).`, 1.5)
  const loc = suspiciousLocation(i.proc.path)
  if (loc) add('Unusual location', `The program ${loc}: ${i.proc.path}`, 1.5)
  if (i.signing && (i.signing.kind === 'unsigned' || i.signing.kind === 'adhoc') && !/\/(node_modules|Projects|\.nvm|\.cargo)\//.test(i.proc.path)) add('Unsigned', `Not signed by an identified developer (${i.signing.kind}).`, 1)
  if (i.persistent && !i.persistent.apple) add('Starts automatically', `Launched by ${i.persistent.label} (${i.persistent.plist}).`, i.persistent.editable && loc ? 1.5 : 0.5)
  const cpuHigh = i.sustainedCpu !== null && i.sustainedCpu >= 80 && i.observedMin >= 10
  if (cpuHigh) add('Sustained CPU', `Averaged ${Math.round(i.sustainedCpu!)}% CPU for ${Math.round(i.observedMin)} min.`, 1)
  if (i.busyWhileIdle && cpuHigh) add('Busy while you were away', 'Kept working hard while the Mac was idle.', 1)
  if (i.gpuHigh && cpuHigh) add('GPU busy', 'The GPU was busy at the same time.', 0.5)
  const score = ev.reduce((a, e) => a + e.weight, 0)
  const strong = ev.filter((e) => e.weight >= 5).length
  const apple = i.signing?.kind === 'apple'
  let verdict: Verdict = 'NORMAL'
  if (strong >= 2 || (strong >= 1 && score >= 7)) verdict = 'CONFIRMED'
  else if (strong >= 1 || score >= 4) verdict = 'HIGH RISK'
  else if (score >= 2 || (cpuHigh && !apple && i.signing?.kind !== 'developer')) verdict = 'INVESTIGATE'
  // Apple-signed, or identified-developer software in a normal place, with no direct mining sign: resource
  // use is a performance question (Thermal / Optimisation), not a mining one.
  if (strong === 0 && (apple || (i.signing?.kind === 'developer' && i.signing.gatekeeper !== 'rejected' && !loc))) verdict = 'NORMAL'
  const confidence = verdict === 'NORMAL' ? Math.min(0.95, 0.6 + (apple ? 0.3 : 0) + (i.signing?.kind === 'developer' ? 0.2 : 0)) : Math.min(0.98, 0.35 + score * 0.08)
  const summary =
    verdict === 'CONFIRMED'
      ? `${base} is mining cryptocurrency.`
      : verdict === 'HIGH RISK'
        ? `${base} shows several signs of cryptocurrency mining.`
        : verdict === 'INVESTIGATE'
          ? `${base} is behaving unusually and is worth a look; there is no direct sign of mining.`
          : `${base} shows no sign of mining.`
  return { pid: i.proc.pid, subject: base, path: i.proc.path, verdict, confidence: Math.round(confidence * 100) / 100, evidence: ev, summary }
}

/** General security assessment of a process (remote access, location, signing, persistence, network). */
export function assessProcess(p: ProcInfo, s: Signing | null, conns: Connection[], persistent: LaunchItem | null, listening: Connection[]): Assessment {
  const ev: Evidence[] = []
  const add = (signal: string, detail: string, weight: number) => ev.push({ signal, detail, weight })
  const base = p.path.split('/').pop() ?? p.name
  if (s?.kind === 'apple') return { pid: p.pid, subject: base, path: p.path, verdict: 'NORMAL', confidence: 0.95, evidence: [{ signal: 'Apple-signed', detail: s.authority ?? 'Signed by Apple', weight: 0 }], summary: `${base} is part of macOS or an Apple app.` }
  if (remoteAccessTool(base) || remoteAccessTool(p.name)) add('Remote-access software', `${base} lets another computer see or control this Mac. Fine if you installed it; otherwise remove it.`, 2.5)
  const loc = suspiciousLocation(p.path)
  if (loc) add('Unusual location', `The program ${loc}.`, 1.5)
  if (s?.kind === 'unsigned' || s?.kind === 'adhoc') add('Unsigned', `Not signed by an identified developer (${s.kind}).`, processClass(p, s) === 'developer tool' ? 0.3 : 1)
  if (s?.gatekeeper === 'rejected') add('Gatekeeper rejects it', 'macOS Gatekeeper would not allow this app to open normally.', 1.5)
  if (persistent && !persistent.apple && (loc || s?.kind === 'unsigned')) add('Hidden persistence', `It starts automatically through ${persistent.plist}.`, 1.5)
  if (listening.length && s?.kind !== 'developer') add('Accepts connections', `Listening for network connections on ${listening.map((l) => l.local).join(', ')}.`, 1)
  if (conns.length > 30) add('Many connections', `${conns.length} open network connections.`, 0.5)
  const score = ev.reduce((a, e) => a + e.weight, 0)
  const verdict: Verdict = score >= 4 ? 'HIGH RISK' : score >= 1.5 ? 'INVESTIGATE' : 'NORMAL'
  return { pid: p.pid, subject: base, path: p.path, verdict, confidence: Math.round(Math.min(0.95, verdict === 'NORMAL' ? 0.7 + (s?.kind === 'developer' ? 0.2 : 0) : 0.4 + score * 0.1) * 100) / 100, evidence: ev, summary: verdict === 'NORMAL' ? `${base} looks like ordinary software${s?.authority ? ` (${s.authority.replace(/^Developer ID Application: /, '')})` : ''}.` : `${base}: ${ev.map((e) => e.signal.toLowerCase()).join(', ')}.` }
}

/** Secrets never leave the process table: tokens, keys and passwords in command lines are masked. */
export function redactArgs(a: string): string {
  return a
    .replace(/((?:--?|\b)(?:token|api[-_]?key|apikey|secret|password|passwd|pwd|auth|access[-_]?key|private[-_]?key|bearer)[=: ]+)\S+/gi, '$1•••')
    .replace(/\b(sk-[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{10,}|gho_[A-Za-z0-9]{10,}|xox[abp]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{12,}|eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)/g, '•••')
    .replace(/(https?:\/\/[^:/\s]+:)[^@\s]+@/g, '$1•••@')
    .slice(0, 2000)
}

// ---------------------------------------------------------------- thermal / performance diagnosis
export interface ProcTrend {
  pid: number
  name: string
  path: string
  /** Average CPU% over the window and how many minutes it was above 50%. */
  avgCpu: number
  busyMin: number
  /** First seen (ms) and memory growth over the window (bytes). */
  since: number
  memNow: number
  memGrowth: number
  energy: number | null
}
export interface Diagnosis {
  title: string
  what: string
  who: string[]
  howLong: string
  normal: boolean
  why: string[]
  recommend: string[]
  severity: 'info' | 'warn' | 'bad'
}

const mins = (m: number) => (m >= 90 ? `${Math.round(m / 60)} h` : `${Math.max(1, Math.round(m))} min`)

export interface HeatInput {
  thermal: string | null
  cpuNow: number
  cpuAvg15: number
  gpu: number | null
  pressure: 'normal' | 'warning' | 'critical' | null
  swapUsedBytes: number | null
  charging: boolean
  diskBusy: boolean
  trends: ProcTrend[]
  /** Minutes the CPU has been above 50% (from history). */
  busyMin: number
  cores: number
}

/** Why is the Mac hot / slow? Evidence-based, per contributing factor. */
export function diagnoseHeat(h: HeatInput): Diagnosis[] {
  const out: Diagnosis[] = []
  const heavy = h.trends.filter((t) => t.avgCpu >= 40).sort((a, b) => b.avgCpu - a.avgCpu)
  const hot = h.thermal && !['nominal', null].includes(h.thermal)
  if (heavy.length || h.cpuAvg15 >= 40) {
    const top = heavy.slice(0, 4)
    const total = top.reduce((a, t) => a + t.avgCpu, 0)
    const dev = top.some((t) => /node|python|tsc|vitest|esbuild|clang|swift|cargo|rustc|xcodebuild|java|electron|Helper \(Renderer\)/i.test(t.name))
    out.push({
      title: 'Heavy CPU work',
      what: `The processor has averaged ${Math.round(h.cpuAvg15)}% over the last 15 minutes (${Math.round(h.cpuNow)}% now).`,
      who: top.map((t) => `${t.name} (${Math.round(t.avgCpu)}% of a core${t.busyMin >= 5 ? `, busy ${mins(t.busyMin)}` : ''})`),
      howLong: h.busyMin >= 1 ? `About ${mins(h.busyMin)}.` : 'Just started.',
      normal: dev || total < 150,
      why: [top.length ? `${top.map((t) => t.name).join(', ')} account for about ${Math.round(total)}% of one core (this Mac has ${h.cores} cores).` : 'Many small processes add up.', ...(dev ? ['Builds, tests and development tools are expected to use a lot of CPU while they run.'] : [])],
      recommend: top.length ? [`If you are not using ${top[0].name}, quit it.`, ...(top[0].busyMin >= 30 ? [`${top[0].name} has been busy for ${mins(top[0].busyMin)} — if that is unexpected, it may be stuck; restart it.`] : [])] : ['Close apps you are not using.'],
      severity: hot || h.cpuAvg15 >= 75 ? 'bad' : 'warn'
    })
  }
  if (h.gpu !== null && h.gpu >= 50) out.push({ title: 'Graphics work', what: `The GPU is ${Math.round(h.gpu)}% busy.`, who: [], howLong: 'Now.', normal: true, why: ['Video, games, 3D, screen recording, external displays and browser tabs with animations or WebGL all use the GPU.'], recommend: ['Close video or 3D apps and heavy browser tabs you are not watching.'], severity: h.gpu >= 85 ? 'warn' : 'info' })
  if (h.pressure && h.pressure !== 'normal') {
    const big = [...h.trends].sort((a, b) => b.memNow - a.memNow).slice(0, 4)
    out.push({ title: 'Memory pressure', what: `macOS reports ${h.pressure} memory pressure${h.swapUsedBytes ? ` and is swapping ${(h.swapUsedBytes / 1024 ** 3).toFixed(1)} GB to disk` : ''}.`, who: big.map((t) => `${t.name} (${(t.memNow / 1024 ** 3).toFixed(1)} GB)`), howLong: 'Now.', normal: false, why: ['When memory runs short, macOS compresses and swaps memory, which costs CPU and disk activity — and heat.'], recommend: [`Quit ${big[0]?.name ?? 'large apps'} or close browser tabs.`], severity: h.pressure === 'critical' ? 'bad' : 'warn' })
  }
  const leaks = h.trends.filter((t) => t.memGrowth > 1024 ** 3 && t.memGrowth > t.memNow * 0.5)
  for (const l of leaks.slice(0, 3)) out.push({ title: 'Possible memory leak', what: `${l.name} grew by ${(l.memGrowth / 1024 ** 3).toFixed(1)} GB to ${(l.memNow / 1024 ** 3).toFixed(1)} GB while JARVIS was watching.`, who: [l.name], howLong: `Since ${new Date(l.since).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.`, normal: false, why: ['Memory that keeps growing without being released is the typical sign of a leak.'], recommend: [`Restart ${l.name} to release the memory.`], severity: 'warn' })
  if (h.charging && (hot || h.cpuAvg15 >= 30)) out.push({ title: 'Charging', what: 'The battery is charging.', who: [], howLong: 'Now.', normal: true, why: ['Charging produces heat on its own, and adds to heat from work.'], recommend: ['Normal. Keep the vents and the area under the Mac clear.'], severity: 'info' })
  if (h.diskBusy) out.push({ title: 'Heavy disk activity', what: 'The disk is reading or writing heavily.', who: [], howLong: 'Now.', normal: true, why: ['Spotlight indexing, Time Machine, iCloud sync, updates or large copies cause this.'], recommend: ['Usually finishes on its own.'], severity: 'info' })
  if (hot && !out.length) out.push({ title: 'Warm without heavy work', what: `macOS thermal pressure is ${h.thermal} but no heavy process is visible.`, who: [], howLong: 'Now.', normal: false, why: ['Hot surroundings, sunlight, a soft surface blocking airflow, or work that finished recently can keep the Mac warm.'], recommend: ['Move it to a hard, cool surface; check again in a few minutes.'], severity: 'warn' })
  if (hot) out.unshift({ title: 'Thermal pressure', what: `macOS reports thermal pressure “${h.thermal}”: it is working to stay cool${h.thermal === 'heavy' || h.thermal === 'trapping' ? ' and is likely slowing the processor' : ''}.`, who: [], howLong: 'Now.', normal: false, why: ['See the contributing factors below.'], recommend: ['Reduce the work below; MacBook Air models have no fan and slow down to cool.'], severity: 'bad' })
  return out
}

/** Linear memory growth over samples (bytes per hour), only when consistently rising. */
export function leakSlope(points: { t: number; mem: number }[]): number | null {
  if (points.length < 6) return null
  const n = points.length
  const mx = points.reduce((a, p) => a + p.t, 0) / n
  const my = points.reduce((a, p) => a + p.mem, 0) / n
  const num = points.reduce((a, p) => a + (p.t - mx) * (p.mem - my), 0)
  const den = points.reduce((a, p) => a + (p.t - mx) ** 2, 0)
  if (!den) return null
  const slope = num / den
  const rises = points.slice(1).filter((p, i) => p.mem >= points[i].mem).length / (n - 1)
  return rises >= 0.7 && slope > 0 ? slope * 3600_000 : null
}
