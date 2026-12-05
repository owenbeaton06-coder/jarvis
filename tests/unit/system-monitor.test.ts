// System Intelligence: parsers against real macOS command output (captured on an M4 MacBook Air),
// alert logic, and the monitor's availability reporting.
import { describe, expect, it } from 'vitest'
import { evaluateAlerts, parseBatteryTemp, parseThermalPressure, toUnit, parseGpu, parsePowerProfile, parsePressure, parseSwap, parseTherm, parseVmStat, type AlertState, type SystemSample } from '../../src/shared/system'
import { DEFAULT_SETTINGS } from '../../src/main/db/repos/settings'

const VM_STAT = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                                     7013.
Pages active:                                 301389.
Pages inactive:                               299787.
Pages speculative:                               659.
Pages throttled:                                   0.
Pages wired down:                             162506.
Pages purgeable:                               48982.
"Translation faults":                      121224500.
File-backed pages:                            146810.
Anonymous pages:                              455025.
Pages stored in compressor:                   512742.
Pages occupied by compressor:                 238516.
`
const IOREG = `"PerformanceStatistics" = {"In use system memory (driver)"=0,"Alloc system memory"=5310562304,"Tiler Utilization %"=73,"Renderer Utilization %"=73,"Device Utilization %"=73,"In use system memory"=1066582016}`
const POWER = JSON.stringify({ SPPowerDataType: [{ _name: 'spbattery_information', sppower_battery_health_info: { sppower_battery_cycle_count: 144, sppower_battery_health: 'Good', sppower_battery_health_maximum_capacity: '98%' } }, { _name: 'sppower_ac_charger_information' }] })

describe('macOS metric parsers', () => {
  it('computes memory the way Activity Monitor does (app + wired + compressed)', () => {
    const m = parseVmStat(VM_STAT)!
    const page = 16384
    expect(m.app).toBe((455025 - 48982) * page)
    expect(m.wired).toBe(162506 * page)
    expect(m.compressed).toBe(238516 * page)
    expect(m.cached).toBe((146810 + 48982) * page)
    const usedGb = (m.app + m.wired + m.compressed) / 1024 ** 3
    expect(usedGb).toBeGreaterThan(11)
    expect(usedGb).toBeLessThan(13) // ~12.3 GB used of 16 GB on that machine
    expect(parseVmStat('garbage')).toBeNull()
  })
  it('reads memory pressure, swap, GPU and thermal state', () => {
    expect(parsePressure('1\n')).toBe('normal')
    expect(parsePressure('2')).toBe('warning')
    expect(parsePressure('4')).toBe('critical')
    expect(parsePressure('')).toBeNull()
    expect(parseSwap('total = 3072.00M  used = 2436.69M  free = 635.31M  (encrypted)')).toEqual({ total: 3072 * 1024 ** 2, used: 2436.69 * 1024 ** 2 })
    expect(parseGpu(IOREG)).toEqual({ utilization: 73, memoryInUse: 1066582016 })
    expect(parseGpu('')).toEqual({ utilization: null, memoryInUse: null }) // no accelerator stats → unavailable, not 0
    expect(parseTherm('Note: No thermal warning level has been recorded\nNote: No performance warning level has been recorded')?.state).toBe('nominal')
    expect(parseTherm('CPU_Scheduler_Limit \t= 100\nCPU_Available_CPUs \t= 10\nCPU_Speed_Limit \t= 70')).toMatchObject({ state: 'warning', detail: expect.stringMatching(/70%/) })
  })
  it('takes battery health from Apple’s own figures', () => {
    expect(parsePowerProfile(POWER)).toEqual({ cycleCount: 144, condition: 'Normal', maxCapacityPct: 98 })
    expect(parsePowerProfile(JSON.stringify({ SPPowerDataType: [{ _name: 'sppower_ac_charger_information' }] }))).toBeNull() // desktop Mac: no battery
  })
})

describe('thermal', () => {
  it('reads thermal pressure, battery temperature where reported, and converts units', () => {
    expect(parseThermalPressure('com.apple.system.thermalpressurelevel 0\n')).toBe(0)
    expect(parseThermalPressure('com.apple.system.thermalpressurelevel 2')).toBe(2)
    expect(parseThermalPressure('')).toBeNull()
    expect(parseBatteryTemp('    "Temperature" = 3012\n')).toBe(30.1)
    expect(parseBatteryTemp('"AverageBattSkinTemp" = 0')).toBeNull() // M4 Air: no battery temperature
    expect(toUnit(30.1, 'C')).toBe(30.1)
    expect(toUnit(30, 'F')).toBe(86)
  })
  it('alerts on thermal pressure at the configured level', () => {
    const cfg = DEFAULT_SETTINGS.monitor.alerts
    const st: AlertState = { cpuSince: null, memSince: null, fired: {} }
    const at = (t: number, thermal: number) => evaluateAlerts({ t, cpu: 10, mem: 10, gpu: null, rx: 0, tx: 0, diskR: null, diskW: null, battery: null, thermal }, { pressure: 'normal', storageFree: null }, cfg, st).map((a) => a.key)
    expect(at(0, 1)).toEqual([]) // moderate: below the default "heavy"
    expect(at(1, 2)).toEqual(['thermal'])
    expect(at(2, 3)).toEqual([])
    expect(at(3, 0)).toEqual([])
    expect(at(4, 2)).toEqual(['thermal'])
    expect(evaluateAlerts({ t: 0, cpu: 0, mem: 0, gpu: null, rx: 0, tx: 0, diskR: null, diskW: null, battery: null, thermal: 4 }, { pressure: 'normal', storageFree: null }, { ...cfg, thermal: 'off' }, { cpuSince: null, memSince: null, fired: {} })).toEqual([])
  })
})

describe('resource alerts', () => {
  const cfg = DEFAULT_SETTINGS.monitor.alerts
  const sample = (t: number, cpu: number, mem = 50): SystemSample => ({ t, cpu, mem, gpu: null, rx: 0, tx: 0, diskR: null, diskW: null, battery: null, thermal: null })
  it('fires only after the threshold is sustained, once per episode, and re-arms after recovery', () => {
    const st: AlertState = { cpuSince: null, memSince: null, fired: {} }
    const run = (t: number, cpu: number) => evaluateAlerts(sample(t * 1000, cpu), { pressure: 'normal', storageFree: 100 * 1024 ** 3 }, cfg, st).map((a) => a.key)
    expect(run(0, 95)).toEqual([])
    expect(run(30, 96)).toEqual([])
    expect(run(60, 97)).toEqual(['cpu']) // 60 s sustained
    expect(run(90, 99)).toEqual([]) // not repeated
    expect(run(95, 85)).toEqual([]) // below threshold but within hysteresis: still armed-off
    expect(run(100, 95)).toEqual([])
    expect(run(130, 40)).toEqual([]) // recovered → re-armed
    expect(run(140, 95)).toEqual([])
    expect(run(200, 95)).toEqual(['cpu'])
  })
  it('a brief spike does not alert; critical memory pressure and low storage do; disabled means silent', () => {
    const st: AlertState = { cpuSince: null, memSince: null, fired: {} }
    expect(evaluateAlerts(sample(0, 100), { pressure: 'normal', storageFree: null }, cfg, st)).toEqual([])
    expect(evaluateAlerts(sample(5000, 10), { pressure: 'normal', storageFree: null }, cfg, st)).toEqual([])
    expect(evaluateAlerts(sample(70000, 100), { pressure: 'normal', storageFree: null }, cfg, st)).toEqual([]) // restarted at 70 s
    expect(evaluateAlerts(sample(80000, 10), { pressure: 'critical', storageFree: 5 * 1024 ** 3 }, cfg, st).map((a) => a.key).sort()).toEqual(['pressure', 'storage'])
    expect(evaluateAlerts(sample(90000, 100), { pressure: 'critical', storageFree: 1 }, { ...cfg, enabled: false }, { cpuSince: null, memSince: null, fired: {} })).toEqual([])
  })
})

describe('SystemMonitor on this machine', () => {
  it.runIf(process.platform === 'darwin')('takes real samples, labels unsupported metrics, measures its own cost, and pauses', async () => {
    const { SystemMonitor } = await import('../../src/main/system/monitor')
    const settings = structuredClone(DEFAULT_SETTINGS.monitor)
    const got: SystemSample[] = []
    const m = new SystemMonitor({ settings: () => settings, onSample: (_s, x) => got.push(x), onAlert: () => undefined })
    const a = await m.tick()
    const b = await m.tick()
    expect(a && b).toBeTruthy()
    expect(got).toHaveLength(2)
    expect(b!.cpu).toBeGreaterThanOrEqual(0)
    expect(b!.cpu).toBeLessThanOrEqual(100)
    expect(b!.mem).toBeGreaterThan(5)
    expect(b!.mem).toBeLessThanOrEqual(100)
    const d = await m.detail()
    expect(d.info.cores.total).toBeGreaterThan(0)
    expect(d.memory.total).toBeGreaterThan(1024 ** 3)
    expect(d.memory.used).toBeLessThanOrEqual(d.memory.total)
    expect(d.storage.total).toBeGreaterThan(0)
    expect(d.storage.available!).toBeGreaterThan(0)
    expect(d.storage.available!).toBeLessThanOrEqual(d.storage.total! - d.storage.used!) // APFS: free space is what the file system reports, never total − used
    expect(d.availability.find((x) => x.metric === 'CPU frequency')?.status).toBe('unsupported')
    // Temperatures: real values only; CPU/GPU/SSD are never invented.
    for (const name of ['CPU', 'GPU', 'SSD']) expect(d.thermal.sensors.find((x) => x.name === name)).toMatchObject({ celsius: null, status: 'unsupported' })
    expect(d.thermal.pressure).not.toBeNull() // public thermal pressure is readable on macOS
    expect(b!.thermal).toBeGreaterThanOrEqual(0)
    expect(d.monitor.sampleWallMs).not.toBeNull()
    expect(d.processes.byCpu.length).toBeGreaterThan(0)
    expect(d.processes.byMemory[0].memBytes).toBeGreaterThan(0)
    settings.paused = true
    m.reconfigure()
    m.start()
    await new Promise((r) => setTimeout(r, 300))
    expect(got).toHaveLength(2) // paused: no sampling
    m.stop()
  }, 60_000)
})
