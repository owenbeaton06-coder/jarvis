// System Intelligence: structured Mac metrics. Every metric is either a real reading or carries an
// explicit status saying why it is missing (unsupported on this Mac / needs permission / not readable
// right now). Parsers here are pure so they can be tested against real command output.

export type MetricStatus = 'available' | 'unsupported' | 'restricted' | 'unavailable'
export interface Availability {
  metric: string
  status: MetricStatus
  detail: string
}

export interface ProcessRow {
  pid: number
  name: string
  cpu: number
  /** Resident memory, bytes. */
  memBytes: number
}

export interface SystemDetail {
  info: {
    model: string | null
    modelId: string | null
    chip: string | null
    arch: string
    cores: { total: number; performance: number | null; efficiency: number | null }
    memoryBytes: number
    gpuCores: number | null
    macos: { version: string | null; build: string | null }
    uptimeSec: number
  }
  cpu: { load: number; cores: number[] }
  memory: {
    total: number
    /** As Activity Monitor computes it: app + wired + compressed. */
    used: number
    app: number | null
    wired: number | null
    compressed: number | null
    cached: number | null
    available: number
    percent: number
    pressure: 'normal' | 'warning' | 'critical' | null
    swapUsed: number | null
    swapTotal: number | null
  }
  gpu: { model: string | null; cores: number | null; utilization: number | null; memoryInUse: number | null }
  battery: {
    present: boolean
    percent: number | null
    state: 'charging' | 'charged' | 'discharging' | 'not charging' | null
    source: 'ac' | 'battery' | 'ups' | null
    timeRemainingMin: number | null
    cycleCount: number | null
    maxCapacityPct: number | null
    condition: string | null
  }
  storage: { mount: string | null; total: number | null; used: number | null; available: number | null; readSec: number | null; writeSec: number | null }
  thermal: {
    state: 'nominal' | 'warning' | null
    detail: string | null
    /** macOS thermal pressure (OSThermalNotification): how hard the system is working to stay cool. */
    pressure: ThermalPressure | null
    /** Whether macOS is limiting performance to manage heat, and how we know. */
    throttling: { state: 'none' | 'likely' | 'limited' | null; detail: string }
    /** Every temperature/fan source, with a real value or the reason there is none. */
    sensors: { name: string; celsius: number | null; rpm?: number | null; status: MetricStatus; detail: string }[]
  }
  network: { online: boolean; iface: string | null; type: string | null; ssid: string | null; rxSec: number; txSec: number }
  processes: { byCpu: ProcessRow[]; byMemory: ProcessRow[]; at: string | null }
  availability: Availability[]
  monitor: MonitorStatus
  at: string
}

export const THERMAL_LEVELS = ['nominal', 'moderate', 'heavy', 'trapping', 'sleeping'] as const
export type ThermalPressure = (typeof THERMAL_LEVELS)[number]

export interface MonitorStatus {
  paused: boolean
  intervalSec: number
  /** Measured cost of collecting one sample in JARVIS's own process (ms of CPU time and wall time). */
  sampleCpuMs: number | null
  sampleWallMs: number | null
  samples: number
  alerts: { at: string; title: string; body: string }[]
}

/** One point of history (all real readings; null where the metric is not available). */
export interface SystemSample {
  t: number
  cpu: number
  mem: number
  gpu: number | null
  rx: number
  tx: number
  diskR: number | null
  diskW: number | null
  battery: number | null
  /** Thermal pressure level 0 (nominal) … 4 (sleeping); null when unavailable. */
  thermal: number | null
  /** Battery temperature °C, only where the battery reports one. */
  batteryTemp?: number | null
}

export interface MonitorSettings {
  /** Seconds between samples (1–60). */
  intervalSec: number
  paused: boolean
  /** Temperature display unit. */
  tempUnit: 'C' | 'F'
  alerts: {
    enabled: boolean
    /** CPU % sustained for `sustainSec`. */
    cpu: number
    /** Memory % sustained for `sustainSec` (critical memory pressure always alerts). */
    memory: number
    /** Battery % when discharging (the low-battery notification). */
    battery: number
    /** Free space below this many GB. */
    storageFreeGb: number
    sustainSec: number
    /** Alert when thermal pressure reaches this level ('off' = never). */
    thermal: 'off' | 'moderate' | 'heavy'
  }
}

// ---- parsers (real command output → numbers) ----

/** `vm_stat`: Activity Monitor's memory breakdown (bytes). */
export function parseVmStat(out: string): { app: number; wired: number; compressed: number; cached: number } | null {
  const page = Number(/page size of (\d+) bytes/.exec(out)?.[1])
  if (!page) return null
  const v = (label: string) => {
    const m = new RegExp(`^"?${label}"?:\\s+(\\d+)\\.`, 'm').exec(out)
    return m ? Number(m[1]) : null
  }
  const anon = v('Anonymous pages')
  const purgeable = v('Pages purgeable')
  const wired = v('Pages wired down')
  const comp = v('Pages occupied by compressor')
  const file = v('File-backed pages')
  if (anon === null || wired === null || comp === null) return null
  return { app: Math.max(0, anon - (purgeable ?? 0)) * page, wired: wired * page, compressed: comp * page, cached: ((file ?? 0) + (purgeable ?? 0)) * page }
}

/** `sysctl -n kern.memorystatus_vm_pressure_level`: 1 normal, 2 warning, 4 critical. */
export function parsePressure(out: string): MemoryPressure {
  const n = Number(out.trim())
  return n === 1 ? 'normal' : n === 2 ? 'warning' : n === 4 ? 'critical' : null
}
type MemoryPressure = SystemDetail['memory']['pressure']

/** `sysctl -n vm.swapusage`: "total = 3072.00M  used = 2436.69M  free = …". */
export function parseSwap(out: string): { total: number; used: number } | null {
  const unit = (n: string, u: string) => Number(n) * ({ K: 1024, M: 1024 ** 2, G: 1024 ** 3 }[u as 'K'] ?? 1)
  const t = /total = ([\d.]+)([KMG])/.exec(out)
  const u = /used = ([\d.]+)([KMG])/.exec(out)
  return t && u ? { total: unit(t[1], t[2]), used: unit(u[1], u[2]) } : null
}

/** `ioreg -r -d 1 -w 0 -c IOAccelerator`: GPU utilisation % and memory in use (bytes). */
export function parseGpu(out: string): { utilization: number | null; memoryInUse: number | null } {
  const util = /"Device Utilization %"=(\d+)/.exec(out)
  const mem = /"In use system memory"=(\d+)/.exec(out)
  return { utilization: util ? Number(util[1]) : null, memoryInUse: mem ? Number(mem[1]) : null }
}

/** `pmset -g therm`: macOS's own thermal/performance warning state. */
export function parseTherm(out: string): { state: 'nominal' | 'warning'; detail: string } | null {
  if (!out.trim()) return null
  const warn = /(?:thermal|performance) warning level\s*(?:is|:|=)?\s*(\d+)/i.exec(out)
  const speed = /CPU_Speed_Limit\s*=\s*(\d+)/.exec(out)
  if (speed && Number(speed[1]) < 100) return { state: 'warning', detail: `CPU speed limited to ${speed[1]}% by macOS` }
  if (warn && Number(warn[1]) > 0) return { state: 'warning', detail: `macOS thermal warning level ${warn[1]}` }
  return { state: 'nominal', detail: 'No thermal or performance warning recorded by macOS' }
}

/** `system_profiler SPPowerDataType -json`: cycle count, condition, maximum capacity (Apple's own figures). */
export function parsePowerProfile(json: string): { cycleCount: number | null; condition: string | null; maxCapacityPct: number | null } | null {
  try {
    const d = JSON.parse(json) as { SPPowerDataType?: Record<string, unknown>[] }
    const bat = d.SPPowerDataType?.find((x) => x.sppower_battery_health_info) as { sppower_battery_health_info?: Record<string, unknown> } | undefined
    const h = bat?.sppower_battery_health_info
    if (!h) return null
    const max = typeof h.sppower_battery_health_maximum_capacity === 'string' ? Number(h.sppower_battery_health_maximum_capacity.replace('%', '')) : null
    const cond = typeof h.sppower_battery_health === 'string' ? h.sppower_battery_health : null
    return { cycleCount: typeof h.sppower_battery_cycle_count === 'number' ? h.sppower_battery_cycle_count : null, condition: cond ? cond.replace(/^sppower_battery_health_/, '').replace(/^Good$/i, 'Normal') : null, maxCapacityPct: Number.isFinite(max) ? max : null }
  } catch {
    return null
  }
}

/** `notifyutil -g com.apple.system.thermalpressurelevel` → 0 nominal … 4 sleeping (public notify key). */
export function parseThermalPressure(out: string): number | null {
  const m = /thermalpressurelevel\s+(\d+)/.exec(out)
  if (!m) return null
  const n = Number(m[1])
  return n >= 0 && n <= 4 ? n : null
}

/** Battery temperature where the battery reports it (`ioreg` "Temperature" in hundredths of °C). */
export function parseBatteryTemp(out: string): number | null {
  const m = /"Temperature"\s*=\s*(\d+)/.exec(out)
  if (!m) return null
  const c = Number(m[1]) / 100
  return c > 0 && c < 90 ? Math.round(c * 10) / 10 : null
}

export const toUnit = (c: number, unit: 'C' | 'F') => (unit === 'F' ? Math.round((c * 9) / 5 + 32) : Math.round(c * 10) / 10)

// ---- alerts ----

export interface AlertState {
  cpuSince: number | null
  memSince: number | null
  fired: Record<string, number>
}

/** Threshold alerts over the sample history; each alert re-arms only after the metric recovers. */
export function evaluateAlerts(s: SystemSample, extra: { pressure: MemoryPressure; storageFree: number | null }, cfg: MonitorSettings['alerts'], st: AlertState): { key: string; title: string; body: string }[] {
  if (!cfg.enabled) return []
  const out: { key: string; title: string; body: string }[] = []
  const sustain = cfg.sustainSec * 1000
  const fire = (key: string, title: string, body: string) => {
    if (st.fired[key]) return
    st.fired[key] = s.t
    out.push({ key, title, body })
  }
  const clear = (key: string) => delete st.fired[key]

  if (s.cpu >= cfg.cpu) {
    st.cpuSince ??= s.t
    if (s.t - st.cpuSince >= sustain) fire('cpu', 'High CPU usage', `CPU has been at or above ${cfg.cpu}% for ${Math.round((s.t - st.cpuSince) / 1000)} s (now ${Math.round(s.cpu)}%).`)
  } else {
    st.cpuSince = null
    if (s.cpu < cfg.cpu - 10) clear('cpu')
  }
  if (s.mem >= cfg.memory) {
    st.memSince ??= s.t
    if (s.t - st.memSince >= sustain) fire('memory', 'High memory usage', `Memory has been at or above ${cfg.memory}% for ${Math.round((s.t - st.memSince) / 1000)} s (now ${Math.round(s.mem)}%).`)
  } else {
    st.memSince = null
    if (s.mem < cfg.memory - 5) clear('memory')
  }
  if (cfg.thermal !== 'off' && s.thermal !== null) {
    const min = cfg.thermal === 'moderate' ? 1 : 2
    if (s.thermal >= min) fire('thermal', 'Mac running hot', `macOS reports ${THERMAL_LEVELS[s.thermal]} thermal pressure; performance may be reduced.`)
    else if (s.thermal === 0) clear('thermal')
  }
  if (extra.pressure === 'critical') fire('pressure', 'Memory pressure critical', 'macOS reports critical memory pressure; closing unused apps would help.')
  else if (extra.pressure === 'normal') clear('pressure')
  if (extra.storageFree !== null) {
    const gb = extra.storageFree / 1024 ** 3
    if (gb < cfg.storageFreeGb) fire('storage', 'Storage almost full', `${gb.toFixed(1)} GB free (alert below ${cfg.storageFreeGb} GB).`)
    else if (gb > cfg.storageFreeGb + 2) clear('storage')
  }
  return out
}
