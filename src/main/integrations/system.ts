import si from 'systeminformation'
import type { SystemSnapshot } from '@shared/types'

let procCache: { at: number; top: SystemSnapshot['topProcesses'] } = { at: 0, top: [] }
let procRefreshing = false
let ssidCache: { at: number; ssid: string | null } = { at: 0, ssid: null }

export async function systemSnapshot(): Promise<SystemSnapshot> {
  const [load, mem, battery, ifaceDefault, stats, time] = await Promise.all([
    si.currentLoad(),
    si.mem(),
    si.battery().catch(() => null),
    si.networkInterfaceDefault().catch(() => null),
    si.networkStats().catch(() => []),
    Promise.resolve(si.time())
  ])
  // Process listing is comparatively expensive; refresh at most every 10 s.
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
    ssidCache.at = Date.now() // refresh in the background; Wi-Fi queries can take seconds on macOS
    si.wifiConnections()
      .then((w) => (ssidCache = { at: Date.now(), ssid: w[0]?.ssid || null }))
      .catch(() => undefined)
  }
  const st = stats.find((s) => s.iface === ifaceDefault) ?? stats[0]
  const online = onlineNow()
  return {
    cpuLoad: Math.round(load.currentLoad * 10) / 10,
    cpuCores: load.cpus.map((c) => Math.round(c.load)),
    memUsed: mem.active,
    memTotal: mem.total,
    battery: battery ? { hasBattery: battery.hasBattery, percent: battery.percent, charging: battery.isCharging, timeRemaining: battery.timeRemaining > 0 ? battery.timeRemaining : null } : null,
    network: { online, iface: ifaceDefault, ssid: ssidCache.ssid, rxSec: Math.max(0, st?.rx_sec ?? 0), txSec: Math.max(0, st?.tx_sec ?? 0) },
    uptime: time.uptime,
    topProcesses: procCache.top,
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
