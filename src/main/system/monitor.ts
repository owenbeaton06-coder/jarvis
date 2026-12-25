// System Intelligence monitor: samples the Mac at the configured interval (one sampler for every
// window), keeps an hour of history, raises threshold alerts, and measures its own cost. Sources are
// public: systeminformation/Mach statistics, sysctl, vm_stat, ioreg (IOAccelerator), pmset and
// system_profiler. CPU/GPU temperatures and fan speeds need private SMC/HID interfaces, so they are
// reported as unsupported rather than read. Nothing here changes the system or ends processes.
import { execFile } from 'node:child_process'
import { arch } from 'node:os'
import si from 'systeminformation'
import type { SystemSnapshot } from '@shared/types'
import type { AlertState, Availability, MonitorSettings, MonitorStatus, ProcessRow, SystemDetail, SystemSample } from '@shared/system'
import { THERMAL_LEVELS, evaluateAlerts, parseBatteryTemp, parseGpu, parseThermalPressure, parsePowerProfile, parsePressure, parseSwap, parseTherm, parseVmStat } from '@shared/system'
import { storageNow, systemSnapshot } from '../integrations/system'
import type { NativeBridge } from '../integrations/native'

const run = (cmd: string, args: string[], timeout = 5000) =>
  new Promise<string>((res, rej) => execFile(cmd, args, { timeout, maxBuffer: 4 * 1024 * 1024 }, (e, out) => (e ? rej(e) : res(out.toString()))))

const HISTORY_MS = 60 * 60_000
const HISTORY_MAX = 3600

interface Static {
  model: string | null
  modelId: string | null
  chip: string | null
  gpuModel: string | null
  gpuCores: number | null
  macos: { version: string | null; build: string | null }
  perf: number | null
  eff: number | null
}

export interface MonitorDeps {
  native?: NativeBridge
  settings: () => MonitorSettings
  /** New sample for the windows (live updates). */
  onSample: (snapshot: SystemSnapshot, sample: SystemSample) => void
  onAlert: (title: string, body: string) => void
  log?: (msg: string, err?: unknown) => void
}

export class SystemMonitor {
  private timer: NodeJS.Timeout | null = null
  private history: SystemSample[] = []
  private latest: SystemSnapshot | null = null
  private fast: { gpu: ReturnType<typeof parseGpu>; mem: ReturnType<typeof parseVmStat>; pressure: SystemDetail['memory']['pressure']; swap: ReturnType<typeof parseSwap>; disk: { r: number; w: number } | null; thermal: number | null; batteryTemp: number | null } = { gpu: { utilization: null, memoryInUse: null }, mem: null, pressure: null, swap: null, disk: null, thermal: null, batteryTemp: null }
  /** Whether this Mac's battery reports a temperature at all (checked once; most Apple silicon Macs do not). */
  private batteryTempSupported: boolean | null = null
  private slow: { at: number; power: ReturnType<typeof parsePowerProfile>; therm: ReturnType<typeof parseTherm> } = { at: 0, power: null, therm: null }
  private procs: { at: number; byCpu: ProcessRow[]; byMemory: ProcessRow[] } = { at: 0, byCpu: [], byMemory: [] }
  private procBusy = false
  private stat: Static | null = null
  private alertState: AlertState = { cpuSince: null, memSince: null, fired: {} }
  private alerts: MonitorStatus['alerts'] = []
  private cost = { cpuMs: null as number | null, wallMs: null as number | null, n: 0 }
  private ticking = false
  /** While the System Intelligence view is open, processes refresh more often. */
  private focused = false

  constructor(private d: MonitorDeps) {}

  start(): void {
    this.schedule()
    void this.loadStatic()
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  /** Re-read the interval/pause setting (called after settings change). */
  reconfigure(): void {
    this.stop()
    this.schedule()
  }

  focus(on: boolean): void {
    this.focused = on
    if (on && Date.now() - this.procs.at > 3000) void this.refreshProcesses()
  }

  private schedule(): void {
    const s = this.d.settings()
    if (s.paused) return
    const ms = Math.max(1, Math.min(60, s.intervalSec)) * 1000
    this.timer = setTimeout(() => void this.tick().finally(() => this.timer !== null && this.schedule()), this.history.length ? ms : 0)
  }

  /** The most recent snapshot, if any (no new reading). */
  latestSnapshot(): SystemSnapshot | null {
    return this.latest
  }

  /** Latest snapshot (taking one if the monitor has none yet, e.g. while paused). */
  async snapshot(): Promise<SystemSnapshot> {
    return this.latest ?? (this.latest = await systemSnapshot(this.d.native))
  }

  samples(sinceMs = HISTORY_MS): SystemSample[] {
    const since = Date.now() - sinceMs
    return this.history.filter((p) => p.t >= since)
  }

  async tick(): Promise<SystemSample | null> {
    if (this.ticking) return null
    this.ticking = true
    const c0 = process.cpuUsage()
    const t0 = performance.now()
    try {
      const mac = process.platform === 'darwin'
      const [snap, gpu, vm, pressure, swap, disk, thermal, batteryTemp] = await Promise.all([
        systemSnapshot(this.d.native),
        mac ? run('/usr/sbin/ioreg', ['-r', '-d', '1', '-w', '0', '-c', 'IOAccelerator']).then(parseGpu).catch(() => ({ utilization: null, memoryInUse: null })) : Promise.resolve({ utilization: null, memoryInUse: null }),
        mac ? run('/usr/bin/vm_stat', []).then(parseVmStat).catch(() => null) : Promise.resolve(null),
        mac ? run('/usr/sbin/sysctl', ['-n', 'kern.memorystatus_vm_pressure_level']).then(parsePressure).catch(() => null) : Promise.resolve(null),
        mac ? run('/usr/sbin/sysctl', ['-n', 'vm.swapusage']).then(parseSwap).catch(() => null) : Promise.resolve(null),
        si.fsStats().then((f) => (f && f.rx_sec !== null && f.rx_sec >= 0 ? { r: f.rx_sec, w: f.wx_sec ?? 0 } : null)).catch(() => null),
        mac ? run('/usr/bin/notifyutil', ['-g', 'com.apple.system.thermalpressurelevel']).then(parseThermalPressure).catch(() => null) : Promise.resolve(null),
        mac && this.batteryTempSupported !== false
          ? run('/usr/sbin/ioreg', ['-rn', 'AppleSmartBattery'])
              .then((o) => {
                const c = parseBatteryTemp(o)
                if (this.batteryTempSupported === null) this.batteryTempSupported = c !== null
                return c
              })
              .catch(() => null)
          : Promise.resolve(null)
      ])
      this.fast = { gpu, mem: vm, pressure, swap, disk, thermal, batteryTemp }
      if (Date.now() - this.slow.at > 10 * 60_000) void this.refreshSlow()
      if (Date.now() - this.procs.at > (this.focused ? 5000 : 30_000)) void this.refreshProcesses()
      this.latest = snap
      const used = this.memUsed(snap)
      const sample: SystemSample = {
        t: Date.now(),
        cpu: snap.cpuLoad,
        mem: (used / snap.memTotal) * 100,
        gpu: gpu.utilization,
        rx: snap.network.rxSec,
        tx: snap.network.txSec,
        diskR: disk?.r ?? null,
        diskW: disk?.w ?? null,
        battery: snap.battery?.percent ?? null,
        thermal,
        batteryTemp
      }
      this.history.push(sample)
      const cut = Date.now() - HISTORY_MS
      while (this.history.length > HISTORY_MAX || (this.history[0] && this.history[0].t < cut)) this.history.shift()
      const free = snap.storage ? snap.storage.available : null
      for (const a of evaluateAlerts(sample, { pressure, storageFree: free }, this.d.settings().alerts, this.alertState)) {
        this.alerts.unshift({ at: new Date().toISOString(), title: a.title, body: a.body })
        this.alerts = this.alerts.slice(0, 20)
        this.d.onAlert(a.title, a.body)
      }
      this.d.onSample({ ...snap, memUsed: used }, sample)
      return sample
    } catch (e) {
      this.d.log?.('system sample failed', e)
      return null
    } finally {
      const c = process.cpuUsage(c0)
      this.cost = { cpuMs: (c.user + c.system) / 1000, wallMs: performance.now() - t0, n: this.cost.n + 1 }
      this.ticking = false
    }
  }

  /** Memory used as Activity Monitor shows it (app + wired + compressed), else the systeminformation figure. */
  private memUsed(snap: SystemSnapshot): number {
    const m = this.fast.mem
    return m ? Math.min(snap.memTotal, m.app + m.wired + m.compressed) : snap.memUsed
  }

  private slowRun: Promise<void> | null = null
  private refreshSlow(): Promise<void> {
    // One refresh at a time; callers that need the data await the same run.
    return (this.slowRun ??= this.readSlow().finally(() => (this.slowRun = null)))
  }

  private async readSlow(): Promise<void> {
    this.slow.at = Date.now()
    if (process.platform !== 'darwin') return
    const [power, therm] = await Promise.all([run('/usr/sbin/system_profiler', ['SPPowerDataType', '-json'], 15000).then(parsePowerProfile).catch(() => null), run('/usr/bin/pmset', ['-g', 'therm']).then(parseTherm).catch(() => null)])
    this.slow = { at: this.slow.at, power, therm }
  }

  private async refreshProcesses(): Promise<void> {
    if (this.procBusy) return
    this.procBusy = true
    try {
      const p = await si.processes()
      const rows = p.list.map((x) => ({ pid: x.pid, name: x.name, cpu: Math.round(x.cpu * 10) / 10, memBytes: (x.memRss ?? 0) * 1024 }))
      this.procs = { at: Date.now(), byCpu: [...rows].sort((a, b) => b.cpu - a.cpu).slice(0, 10), byMemory: [...rows].sort((a, b) => b.memBytes - a.memBytes).slice(0, 10) }
    } catch (e) {
      this.d.log?.('process list failed', e)
    } finally {
      this.procBusy = false
    }
  }

  private async loadStatic(): Promise<Static> {
    if (this.stat) return this.stat
    const st: Static = { model: null, modelId: null, chip: null, gpuModel: null, gpuCores: null, macos: { version: null, build: null }, perf: null, eff: null }
    if (process.platform === 'darwin') {
      const [hw, sw, perf, eff] = await Promise.all([
        run('/usr/sbin/system_profiler', ['SPHardwareDataType', 'SPDisplaysDataType', '-json'], 15000).catch(() => null),
        run('/usr/bin/sw_vers', []).catch(() => ''),
        run('/usr/sbin/sysctl', ['-n', 'hw.perflevel0.physicalcpu']).catch(() => ''),
        run('/usr/sbin/sysctl', ['-n', 'hw.perflevel1.physicalcpu']).catch(() => '')
      ])
      try {
        const d = hw ? (JSON.parse(hw) as { SPHardwareDataType?: Record<string, string>[]; SPDisplaysDataType?: Record<string, string>[] }) : {}
        const h = d.SPHardwareDataType?.[0]
        const g = d.SPDisplaysDataType?.find((x) => x.sppci_device_type === 'spdisplays_gpu') ?? d.SPDisplaysDataType?.[0]
        // Serial number and hardware UUIDs are deliberately not read.
        st.model = h?.machine_name ?? null
        st.modelId = h?.machine_model ?? null
        st.chip = h?.chip_type ?? h?.cpu_type ?? null
        st.gpuModel = g?.sppci_model ?? null
        st.gpuCores = g?.sppci_cores ? Number(g.sppci_cores) || null : null
      } catch {
        /* leave nulls: shown as unavailable */
      }
      st.macos = { version: /ProductVersion:\s*(\S+)/.exec(sw)?.[1] ?? null, build: /BuildVersion:\s*(\S+)/.exec(sw)?.[1] ?? null }
      st.perf = Number(perf.trim()) || null
      st.eff = Number(eff.trim()) || null
    }
    this.stat = st
    return st
  }

  private thermalDetail(st: Static): SystemDetail['thermal'] {
    const lvl = this.fast.thermal
    const pressure = lvl === null ? null : THERMAL_LEVELS[lvl]
    const limit = this.slow.therm?.state === 'warning' ? this.slow.therm.detail : null
    const fanless = !!st.model && /MacBook Air/i.test(st.model)
    const privateOnly = 'On Apple silicon this sensor is only readable through undocumented interfaces (IOHIDEventSystemClient / AppleSMC), which JARVIS does not use.'
    const bt = this.fast.batteryTemp
    return {
      state: this.slow.therm?.state ?? null,
      detail: this.slow.therm?.detail ?? null,
      pressure,
      throttling:
        limit !== null
          ? { state: 'limited', detail: limit ?? 'macOS reports a CPU speed limit' }
          : lvl === null
            ? { state: null, detail: 'Thermal pressure not readable' }
            : lvl >= 2
              ? { state: 'likely', detail: `macOS reports ${pressure} thermal pressure, at which it reduces performance to manage heat` }
              : { state: 'none', detail: lvl === 1 ? 'Moderate pressure: no performance reduction expected yet' : 'Nominal: no thermal limits in effect' },
      sensors: [
        { name: 'CPU', celsius: null, status: 'unsupported', detail: privateOnly },
        { name: 'GPU', celsius: null, status: 'unsupported', detail: privateOnly },
        { name: 'SSD', celsius: null, status: 'unsupported', detail: 'The internal SSD’s temperature is not exposed through a public macOS interface.' },
        bt !== null
          ? { name: 'Battery', celsius: bt, status: 'available', detail: 'Battery gas gauge (ioreg AppleSmartBattery)' }
          : { name: 'Battery', celsius: null, status: 'unsupported', detail: this.batteryTempSupported === false ? 'This Mac’s battery does not report a temperature.' : 'Not reported.' },
        { name: 'Fans', celsius: null, rpm: null, status: 'unsupported', detail: fanless ? 'This Mac has no fan.' : 'Fan speeds are only readable through the undocumented SMC interface.' }
      ]
    }
  }

  status(): MonitorStatus {
    const s = this.d.settings()
    return { paused: s.paused, intervalSec: s.intervalSec, sampleCpuMs: this.cost.cpuMs, sampleWallMs: this.cost.wallMs, samples: this.cost.n, alerts: this.alerts }
  }

  /** The processes that use the processor most, not older than ten seconds. */
  async busiest(): Promise<ProcessRow[]> {
    if (Date.now() - this.procs.at > 10_000) await this.refreshProcesses()
    return this.procs.byCpu
  }

  /** Everything the System Intelligence view shows, with explicit availability for each metric. */
  async detail(): Promise<SystemDetail> {
    const snap = await this.snapshot()
    const st = await this.loadStatic()
    if (!this.slow.at || this.slowRun) await this.refreshSlow()
    if (!this.procs.at) await this.refreshProcesses()
    const storage = snap.storage ?? (await storageNow().catch(() => null))
    const m = this.fast.mem
    const used = this.memUsed(snap)
    const b = snap.battery
    const p = this.slow.power
    const net = await si.networkInterfaces().catch(() => [])
    const iface = (Array.isArray(net) ? net : [net]).find((i) => i.iface === snap.network.iface)
    const availability: Availability[] = [
      { metric: 'CPU frequency', status: 'unsupported', detail: 'macOS does not expose live core frequency on Apple silicon without administrator tools (powermetrics); JARVIS does not show a guessed value.' },
      { metric: 'Thermal pressure', status: this.fast.thermal === null ? 'unavailable' : 'available', detail: 'com.apple.system.thermalpressurelevel (public macOS notification)' },
      { metric: 'GPU utilisation', status: this.fast.gpu.utilization === null ? 'unavailable' : 'available', detail: 'IOAccelerator performance statistics' },
      { metric: 'Memory pressure', status: this.fast.pressure ? 'available' : 'unavailable', detail: 'kern.memorystatus_vm_pressure_level' },
      { metric: 'Battery health', status: !b ? 'unsupported' : p ? 'available' : 'unavailable', detail: b ? 'system_profiler (Apple’s own maximum-capacity figure)' : 'No battery' },
      { metric: 'Disk activity', status: this.fast.disk ? 'available' : 'unavailable', detail: 'File system read/write throughput' },
      { metric: 'Running apps list', status: snap.apps ? 'available' : 'restricted', detail: snap.apps ? 'on-device helper' : 'Native helper unavailable' }
    ]
    const state = !b ? null : b.charging ? 'charging' : b.charged ? 'charged' : snap.power.source === 'ac' ? 'not charging' : 'discharging'
    return {
      info: {
        model: st.model,
        modelId: st.modelId,
        chip: st.chip,
        arch: arch(),
        cores: { total: snap.cpuCores.length, performance: st.perf, efficiency: st.eff },
        memoryBytes: snap.memTotal,
        gpuCores: st.gpuCores,
        macos: st.macos,
        uptimeSec: snap.uptime
      },
      cpu: { load: snap.cpuLoad, cores: snap.cpuCores },
      memory: {
        total: snap.memTotal,
        used,
        app: m?.app ?? null,
        wired: m?.wired ?? null,
        compressed: m?.compressed ?? null,
        cached: m?.cached ?? null,
        available: Math.max(0, snap.memTotal - used),
        percent: (used / snap.memTotal) * 100,
        pressure: this.fast.pressure,
        swapUsed: this.fast.swap?.used ?? null,
        swapTotal: this.fast.swap?.total ?? null
      },
      gpu: { model: st.gpuModel, cores: st.gpuCores, utilization: this.fast.gpu.utilization, memoryInUse: this.fast.gpu.memoryInUse },
      battery: { present: !!b, percent: b?.percent ?? null, state, source: snap.power.source, timeRemainingMin: b?.timeRemaining ?? null, cycleCount: p?.cycleCount ?? null, maxCapacityPct: p?.maxCapacityPct ?? null, condition: p?.condition ?? null },
      storage: { mount: storage?.mount ?? null, total: storage?.total ?? null, used: storage?.used ?? null, available: storage?.available ?? null, readSec: this.fast.disk?.r ?? null, writeSec: this.fast.disk?.w ?? null },
      thermal: this.thermalDetail(st),
      network: { online: snap.network.online, iface: snap.network.iface, type: iface ? (iface.type === 'wireless' ? 'Wi-Fi' : iface.type === 'wired' ? 'Ethernet' : iface.type) : null, ssid: snap.network.ssid, rxSec: snap.network.rxSec, txSec: snap.network.txSec },
      processes: { byCpu: this.procs.byCpu, byMemory: this.procs.byMemory, at: this.procs.at ? new Date(this.procs.at).toISOString() : null },
      availability,
      monitor: this.status(),
      at: new Date().toISOString()
    }
  }
}
