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
    const wifi = await si.wifiConnections().catch(() => [])
    ssidCache = { at: Date.now(), ssid: wifi[0]?.ssid || null }
  }
  const st = stats.find((s) => s.iface === ifaceDefault) ?? stats[0]
  const online = await isOnline()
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

let onlineCache = { at: 0, online: false }
async function isOnline(): Promise<boolean> {
  if (Date.now() - onlineCache.at < 15000) return onlineCache.online
  let online = false
  try {
    const r = await fetch('https://www.apple.com/library/test/success.html', { method: 'HEAD', signal: AbortSignal.timeout(4000) })
    online = r.ok
  } catch {
    online = false
  }
  onlineCache = { at: Date.now(), online }
  return online
}
