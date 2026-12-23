// System Intelligence rules: miner correlation (never CPU alone), threat assessment, secret redaction,
// locations, thermal diagnosis and leak detection.
import { describe, expect, it } from 'vitest'
import { assessMiner, assessProcess, diagnoseHeat, leakSlope, redactArgs, suspiciousLocation, type MinerInput, type ProcInfo, type Signing } from '../../src/shared/sysintel'

const proc = (o: Partial<ProcInfo> = {}): ProcInfo => ({ pid: 4242, ppid: 1, user: 'me', cpu: 5, memBytes: 1e8, ageSec: 600, name: 'helper', path: '/Applications/Helper.app/Contents/MacOS/helper', args: '', ...o })
const dev: Signing = { kind: 'developer', authority: 'Developer ID Application: Example (ABC)', teamId: 'ABC', identifier: 'x', notarized: true, gatekeeper: 'accepted', detail: '' }
const unsigned: Signing = { ...dev, kind: 'unsigned', authority: null }
const apple: Signing = { ...dev, kind: 'apple', authority: 'Apple' }
const base = (o: Partial<MinerInput> = {}): MinerInput => ({ proc: proc(), signing: dev, sustainedCpu: 5, observedMin: 30, busyWhileIdle: false, gpuHigh: false, connections: [], persistent: null, ...o })

describe('crypto-miner detection', () => {
  it('never calls high CPU alone a miner', () => {
    expect(assessMiner(base({ sustainedCpu: 400, busyWhileIdle: true, gpuHigh: true })).verdict).toBe('NORMAL') // signed app working hard
    const u = assessMiner(base({ signing: unsigned, sustainedCpu: 400 }))
    expect(['INVESTIGATE', 'NORMAL']).toContain(u.verdict)
    expect(assessMiner(base({ signing: apple, sustainedCpu: 900 })).verdict).toBe('NORMAL')
  })
  it('confirms with correlated direct evidence', () => {
    const a = assessMiner(base({ proc: proc({ name: 'xmrig', path: '/private/tmp/x/xmrig', args: 'xmrig -o stratum+tcp://pool.supportxmr.com:3333 --donate-level 1' }), signing: unsigned, sustainedCpu: 390 }))
    expect(a.verdict).toBe('CONFIRMED')
    expect(a.evidence.map((e) => e.signal)).toEqual(expect.arrayContaining(['Known miner', 'Mining configuration', 'Unusual location']))
    expect(a.confidence).toBeGreaterThan(0.8)
  })
  it('a mining-pool connection is high risk on its own', () => {
    const a = assessMiner(base({ connections: [{ pid: 4242, proc: 'helper', proto: 'TCP', local: '1:1', remote: 'xmr-eu1.nanopool.org', remotePort: 14433, state: 'ESTABLISHED' }] }))
    expect(a.verdict).toBe('HIGH RISK')
  })
  it('renamed miner: mining command line in an unusual place with persistence and idle CPU', () => {
    const a = assessMiner(base({ proc: proc({ name: 'updater', path: '/Users/me/.cache/x/updater', args: 'updater --algo rx/0 --cpu-max-threads-hint 75' }), signing: unsigned, sustainedCpu: 300, busyWhileIdle: true, persistent: { label: 'com.update', plist: '/Users/me/Library/LaunchAgents/com.update.plist', scope: 'user-agent', program: '/Users/me/.cache/x/updater', args: [], runAtLoad: true, keepAlive: true, loaded: true, pid: 4242, programExists: true, signing: unsigned, editable: true, apple: false } }))
    expect(a.verdict).toBe('CONFIRMED')
  })
})

describe('threat assessment', () => {
  it('flags remote-access tools and hidden persistence, trusts Apple', () => {
    expect(assessProcess(proc({ name: 'AnyDesk', path: '/Applications/AnyDesk.app/Contents/MacOS/AnyDesk' }), dev, [], null, []).verdict).toBe('INVESTIGATE')
    expect(assessProcess(proc({ path: '/private/tmp/.x/agent', name: 'agent' }), unsigned, [], { label: 'x', plist: '/Users/me/Library/LaunchAgents/x.plist', scope: 'user-agent', program: '/private/tmp/.x/agent', args: [], runAtLoad: true, keepAlive: false, loaded: true, pid: 1, programExists: true, signing: unsigned, editable: true, apple: false }, []).verdict).toBe('HIGH RISK')
    expect(assessProcess(proc({ path: '/System/Library/X' }), apple, [], null, []).verdict).toBe('NORMAL')
    expect(assessProcess(proc(), dev, [], null, []).verdict).toBe('NORMAL')
  })
  it('knows unusual locations', () => {
    expect(suspiciousLocation('/private/tmp/a')).toMatch(/temporary/)
    expect(suspiciousLocation('/Users/me/.hidden/miner')).toMatch(/hidden/)
    expect(suspiciousLocation('/Users/me/.nvm/versions/node/v24/bin/node')).toBeNull()
    expect(suspiciousLocation('/Applications/Safari.app/Contents/MacOS/Safari')).toBeNull()
    expect(suspiciousLocation('/Users/me/Downloads/thing')).toMatch(/Downloads/)
  })
  it('redacts secrets from command lines', () => {
    const r = redactArgs('tool --token abc123 --api-key=XYZ password=hunter2 sk-abcdefghijklmnop https://user:pw@host/x')
    expect(r).not.toMatch(/abc123|XYZ|hunter2|sk-abcdefghijklmnop|:pw@/)
  })
})

describe('thermal diagnosis and leaks', () => {
  it('explains heat with the responsible process, duration and advice', () => {
    const d = diagnoseHeat({ thermal: 'heavy', cpuNow: 90, cpuAvg15: 85, gpu: 10, pressure: 'normal', swapUsedBytes: 0, charging: false, diskBusy: false, busyMin: 40, cores: 10, trends: [{ pid: 1, name: 'Spotify', path: '/Applications/Spotify.app/x', avgCpu: 180, busyMin: 40, since: Date.now() - 40 * 60_000, memNow: 1e9, memGrowth: 0, energy: null }] })
    expect(d[0].title).toBe('Thermal pressure')
    const cpu = d.find((x) => x.title === 'Heavy CPU work')!
    expect(cpu.who[0]).toMatch(/Spotify/)
    expect(cpu.howLong).toMatch(/40 min/)
    expect(cpu.recommend.join(' ')).toMatch(/Spotify/)
  })
  it('reports nothing unusual when idle', () => {
    expect(diagnoseHeat({ thermal: 'nominal', cpuNow: 5, cpuAvg15: 6, gpu: 2, pressure: 'normal', swapUsedBytes: 0, charging: false, diskBusy: false, busyMin: 0, cores: 10, trends: [] })).toEqual([])
  })
  it('detects steady memory growth only', () => {
    const t0 = Date.now()
    expect(leakSlope(Array.from({ length: 30 }, (_, i) => ({ t: t0 + i * 60_000, mem: 1e9 + i * 2e7 })))! / 1e9).toBeCloseTo(1.2, 1)
    expect(leakSlope(Array.from({ length: 30 }, (_, i) => ({ t: t0 + i * 60_000, mem: 1e9 + (i % 2) * 5e8 })))).toBeNull()
  })
})
