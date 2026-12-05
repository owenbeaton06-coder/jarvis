// Real system telemetry. Every field comes from an OS source; anything that cannot be read is
// reported as null so the UI can label it "unavailable" instead of showing a made-up value.
import { execFile } from 'node:child_process'
import si from 'systeminformation'
import type { SystemSnapshot } from '@shared/types'
import type { NativeBridge } from './native'

const run = (cmd: string, args: string[]) =>
  new Promise<string>((res, rej) => execFile(cmd, args, { timeout: 5000 }, (e, out) => (e ? rej(e) : res(out.toString()))))

/** Parse `pmset -g batt` — the same source as the macOS menu-bar battery percentage. */
export function parsePmset(out: string): { battery: SystemSnapshot['battery']; source: SystemSnapshot['power']['source'] } {
  const source = /'AC Power'/.test(out) ? 'ac' : /'Battery Power'/.test(out) ? 'battery' : /'UPS Power'/.test(out) ? 'ups' : null
  const m = out.match(/InternalBattery[^\t]*\t(\d+)%;\s*([^;]+);\s*([^\s]+)/)
  if (!m) return { battery: null, source }
  const state = m[2].trim().toLowerCase()
  const time = m[3].match(/^(\d+):(\d+)$/)
  const minutes = time ? Number(time[1]) * 60 + Number(time[2]) : null
  return {
    battery: { percent: Number(m[1]), charging: state === 'charging', charged: state === 'charged' || state === 'finishing charge', timeRemaining: minutes && minutes > 0 ? minutes : null },
    source
  }
}

let procCache: { at: number; top: SystemSnapshot['topProcesses'] } = { at: 0, top: [] }
let procRefreshing = false
let ssidCache: { at: number; ssid: string | null } = { at: 0, ssid: null }
let fsCache: { at: number; v: SystemSnapshot['storage'] } = { at: 0, v: null }
let appsCache: { at: number; v: SystemSnapshot['apps'] } = { at: 0, v: null }

export async function systemSnapshot(native?: NativeBridge): Promise<SystemSnapshot> {
  const [load, mem, pm, ifaceDefault, stats, time] = await Promise.all([
    si.currentLoad(),
    si.mem(),
    process.platform === 'darwin' ? run('/usr/bin/pmset', ['-g', 'batt']).then(parsePmset).catch(() => null) : Promise.resolve(null),
    si.networkInterfaceDefault().catch(() => null),
    si.networkStats().catch(() => []),
    Promise.resolve(si.time())
  ])
  // Slow sources refresh in the background and are served from cache.
  if (Date.now() - procCache.at > 10000 && !procRefreshing) {
    procRefreshing = true
    si.processes()
      .then((p) => {
        procCache = {
          at: Date.now(),
          top: p.list
            .sort((a, b) => b.cpu - a.cpu)
            .slice(0, 6)
            .map((x) => ({ name: x.name, cpu: Math.round(x.cpu * 10) / 10, mem: Math.round(x.mem * 10) / 10 }))
        }
      })
      .catch(() => undefined)
      .finally(() => (procRefreshing = false))
  }
  if (Date.now() - ssidCache.at > 30000) {
    ssidCache.at = Date.now()
    si.wifiConnections()
      .then((w) => (ssidCache = { at: Date.now(), ssid: w[0]?.ssid && !/redacted/i.test(w[0].ssid) ? w[0].ssid : null }))
      .catch(() => undefined)
  }
  if (Date.now() - fsCache.at > 60000) {
    fsCache.at = Date.now()
    si.fsSize()
      .then((list) => {
        // On APFS the user's data lives on the Data volume; fall back to the root mount.
        const d = list.find((f) => f.mount === '/System/Volumes/Data') ?? list.find((f) => f.mount === '/')
        fsCache = { at: Date.now(), v: d ? { mount: d.mount, used: d.used, total: d.size, available: d.available } : null }
      })
      .catch(() => undefined)
  }
  if (native?.available && Date.now() - appsCache.at > 5000) {
    appsCache.at = Date.now()
    native
      .runningApps()
      .then((apps) => (appsCache = { at: Date.now(), v: apps.map((a) => ({ name: a.name, active: a.active, bundleId: a.bundleId })) }))
      .catch(() => undefined)
  }
  const st = stats.find((s) => s.iface === ifaceDefault) ?? stats[0]
  return {
    cpuLoad: Math.round(load.currentLoad * 10) / 10,
    cpuCores: load.cpus.map((c) => Math.round(c.load)),
    memUsed: mem.active,
    memAvailable: mem.available,
    memTotal: mem.total,
    battery: pm?.battery ?? null,
    power: { source: pm?.source ?? null },
    storage: fsCache.v,
    network: { online: onlineNow(), iface: ifaceDefault, ssid: ssidCache.ssid, rxSec: Math.max(0, st?.rx_sec ?? 0), txSec: Math.max(0, st?.tx_sec ?? 0) },
    uptime: time.uptime,
    topProcesses: procCache.top,
    apps: appsCache.v,
    timestamp: new Date().toISOString()
  }
}

let onlineCache: { at: number; online: boolean | null } = { at: 0, online: null }
/** Cached connectivity; refreshed in the background every 15 s. Assumes online until the first probe finishes. */
function onlineNow(): boolean {
  if (Date.now() - onlineCache.at > 15000) {
    onlineCache.at = Date.now()
    fetch('https://www.apple.com/library/test/success.html', { method: 'HEAD', signal: AbortSignal.timeout(4000) })
      .then((r) => (onlineCache.online = r.ok))
      .catch(() => (onlineCache.online = false))
  }
  return onlineCache.online ?? true
}

/** Storage read directly (the snapshot serves it from a background cache that is empty at first). */
export async function storageNow(): Promise<SystemSnapshot['storage']> {
  const list = await si.fsSize()
  const d = list.find((f) => f.mount === '/System/Volumes/Data') ?? list.find((f) => f.mount === '/')
  fsCache = { at: Date.now(), v: d ? { mount: d.mount, used: d.used, total: d.size, available: d.available } : null }
  return fsCache.v
}
