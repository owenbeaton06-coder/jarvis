// System Intelligence: this Mac's hardware and OS state, from the main-process monitor. Every metric
// is a real reading or says why it is missing. Read-only: nothing here ends processes or changes settings.
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Pause, Play, RefreshCw } from 'lucide-react'
import type { MonitorSettings, ProcessRow, SystemDetail, SystemSample } from '@shared/system'
import { THERMAL_LEVELS, toUnit } from '@shared/system'
import { LineChart, SERIES } from '../finance/charts'
import { fmtBytes, fmtRate } from '../lib/format'
import { call, errText } from '../lib/rpc'
import { toast, updateSettings, useStore } from '../state/store'

const RANGES: [string, number][] = [
  ['5 min', 5 * 60_000],
  ['15 min', 15 * 60_000],
  ['1 hour', 60 * 60_000]
]
const INTERVALS = [1, 2, 3, 5, 10, 30, 60]
const pct = (n: number | null | undefined, d = 0) => (n === null || n === undefined ? '—' : `${n.toFixed(d)}%`)
const time = (x: number) => new Date(x).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
const uptime = (s: number) => (s >= 86400 ? `${Math.floor(s / 86400)} d ${Math.floor((s % 86400) / 3600)} h` : `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`)

export function SystemIntelligence() {
  const settings = useStore((s) => s.settings)
  const mon = settings?.monitor
  const [d, setD] = useState<SystemDetail | null>(null)
  const [hist, setHist] = useState<SystemSample[]>([])
  const [range, setRange] = useState(15 * 60_000)
  useEffect(() => {
    let alive = true
    let last = 0
    void call('system.monitorFocus', true)
    void call('system.detail').then((x) => alive && setD(x), (e) => toast(errText(e), 'error'))
    void call('system.history').then((h) => alive && setHist(h))
    const off = window.jarvis.on((e) => {
      if (e.type !== 'system-sample') return
      setHist((h) => [...h, e.sample].slice(-3600))
      // Details (processes, battery health…) refresh at most every 3 s even with a 1 s sample interval.
      if (Date.now() - last > 2900) {
        last = Date.now()
        void call('system.detail').then((x) => alive && setD(x), () => undefined)
      }
    })
    return () => {
      alive = false
      off()
      void call('system.monitorFocus', false)
    }
  }, [])
  const setMon = (patch: Partial<MonitorSettings>) => mon && void updateSettings({ monitor: { ...mon, ...patch } })
  const refresh = async () => {
    try {
      setD(await call('system.refresh'))
    } catch (e) {
      toast(errText(e), 'error')
    }
  }
  const shown = useMemo(() => hist.filter((p) => p.t >= Date.now() - range), [hist, range])
  if (!d || !mon) return <div className="p-5 text-[13px] text-muted">Reading this Mac…</div>
  const i = d.info
  const m = d.memory
  return (
    <div className="space-y-3 p-4">
      <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
        <span className="text-ink">
          {i.model ?? 'Mac'} · {i.chip ?? i.arch} · macOS {i.macos.version ?? '?'}
        </span>
        <span className={`rounded-sm border px-1.5 text-[10.5px] uppercase ${mon.paused ? 'border-amber/50 text-amber' : 'border-[rgba(var(--accent-rgb),0.4)] text-accent'}`}>{mon.paused ? 'Monitoring paused' : `Live · every ${mon.intervalSec} s`}</span>
        <div className="ml-auto flex items-center gap-1.5">
          <label className="flex items-center gap-1 text-muted">
            Interval
            <select className="hud-input !w-20 !py-0.5" value={mon.intervalSec} onChange={(e) => setMon({ intervalSec: Number(e.target.value) })}>
              {INTERVALS.map((s) => (
                <option key={s} value={s}>
                  {s} s
                </option>
              ))}
            </select>
          </label>
          <button className="hud-btn flex items-center gap-1" onClick={() => setMon({ paused: !mon.paused })}>
            {mon.paused ? <Play size={12} /> : <Pause size={12} />} {mon.paused ? 'Resume' : 'Pause'}
          </button>
          <button className="hud-btn flex items-center gap-1" onClick={() => void refresh()} title="Take a reading now">
            <RefreshCw size={12} /> Refresh
          </button>
        </div>
      </div>

      <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-4">
        <Card title="CPU" big={pct(d.cpu.load)}>
          <Row k="Chip" v={`${i.chip ?? '—'} (${i.arch})`} />
          <Row k="Cores" v={`${i.cores.total}${i.cores.performance ? ` (${i.cores.performance}P + ${i.cores.efficiency}E)` : ''}`} />
          <Row k="Frequency" v={<span className="text-faint">not exposed by macOS</span>} />
          <div className="mt-1.5 flex h-8 items-end gap-[2px]" aria-label="Per-core load">
            {d.cpu.cores.map((c, n) => (
              <div key={n} className="flex-1 rounded-t-[2px]" style={{ height: `${Math.max(3, c)}%`, background: SERIES[0], opacity: 0.85 }} title={`Core ${n + 1}: ${c}%`} />
            ))}
          </div>
        </Card>
        <Card title="Memory" big={pct(m.percent)} sub={m.pressure ? `pressure: ${m.pressure}` : undefined} tone={m.pressure === 'critical' ? 'bad' : m.pressure === 'warning' ? 'warn' : undefined}>
          <Row k="Used" v={`${fmtBytes(m.used)} of ${fmtBytes(m.total)}`} />
          <Row k="Available" v={fmtBytes(m.available)} />
          {m.app !== null && (
            <>
              <Row k="App memory" v={fmtBytes(m.app)} />
              <Row k="Wired · compressed" v={`${fmtBytes(m.wired!)} · ${fmtBytes(m.compressed!)}`} />
            </>
          )}
          {m.cached !== null && <Row k="Cached files" v={fmtBytes(m.cached)} />}
          <Row k="Swap" v={m.swapUsed !== null ? `${fmtBytes(m.swapUsed)} of ${fmtBytes(m.swapTotal!)}` : '—'} />
        </Card>
        <Card title="GPU" big={pct(d.gpu.utilization)}>
          <Row k="Model" v={`${d.gpu.model ?? '—'}${d.gpu.cores ? ` · ${d.gpu.cores} cores` : ''}`} />
          <Row k="Memory in use" v={d.gpu.memoryInUse !== null ? `${fmtBytes(d.gpu.memoryInUse)} (shared)` : '—'} />
          <Row k="Temperature" v={<span className="text-faint">not available</span>} />
        </Card>
        <Card title="Battery" big={d.battery.present ? pct(d.battery.percent) : 'No battery'} sub={d.battery.state ?? undefined}>
          <Row k="Power source" v={d.battery.source === 'ac' ? 'Power adapter' : d.battery.source === 'battery' ? 'Battery' : (d.battery.source ?? '—')} />
          {d.battery.timeRemainingMin !== null && <Row k={d.battery.state === 'charging' ? 'Until full' : 'Remaining'} v={`${Math.floor(d.battery.timeRemainingMin / 60)} h ${d.battery.timeRemainingMin % 60} min`} />}
          <Row k="Health" v={d.battery.maxCapacityPct !== null ? `${d.battery.maxCapacityPct}% maximum capacity${d.battery.condition ? ` · ${d.battery.condition}` : ''}` : '—'} />
          <Row k="Cycle count" v={d.battery.cycleCount ?? '—'} />
        </Card>
        <Card title="Storage" big={d.storage.available !== null ? `${fmtBytes(d.storage.available)} free` : '—'}>
          <Row k="Used" v={d.storage.used !== null ? `${fmtBytes(d.storage.used)} of ${fmtBytes(d.storage.total!)}` : '—'} />
          {d.storage.total !== null && (
            <div className="my-1 h-1.5 rounded-sm bg-white/[0.06]">
              <div className="h-1.5 rounded-sm" style={{ width: `${(d.storage.used! / d.storage.total) * 100}%`, background: SERIES[0] }} />
            </div>
          )}
          <Row k="Read · write" v={d.storage.readSec !== null ? `${fmtRate(d.storage.readSec)} · ${fmtRate(d.storage.writeSec ?? 0)}` : '—'} />
        </Card>
        <Card title="Thermal" big={d.thermal.pressure ? d.thermal.pressure[0].toUpperCase() + d.thermal.pressure.slice(1) : '—'} sub="thermal pressure (macOS)" tone={d.thermal.pressure === 'heavy' || d.thermal.pressure === 'trapping' || d.thermal.pressure === 'sleeping' ? 'bad' : d.thermal.pressure === 'moderate' ? 'warn' : undefined}>
          <Row k="Throttling" v={d.thermal.throttling.state === 'none' ? 'none' : d.thermal.throttling.state === 'likely' ? 'likely' : d.thermal.throttling.state === 'limited' ? 'limited' : '—'} />
          {d.thermal.sensors
            .filter((x) => x.celsius !== null)
            .map((x) => (
              <Row key={x.name} k={`${x.name} temperature`} v={`${toUnit(x.celsius!, mon.tempUnit)} °${mon.tempUnit}`} />
            ))}
          <Row k="Sensors" v={`${d.thermal.sensors.filter((x) => x.status === 'available').length} of ${d.thermal.sensors.length} readable`} />
        </Card>
        <Card title="Network" big={d.network.online ? 'Online' : 'Offline'} tone={d.network.online ? undefined : 'bad'}>
          <Row k="Interface" v={`${d.network.type ?? ''} ${d.network.iface ?? '—'}${d.network.ssid ? ` · ${d.network.ssid}` : ''}`} />
          <Row k="Down · up" v={`${fmtRate(d.network.rxSec)} · ${fmtRate(d.network.txSec)}`} />
        </Card>
        <Card title="This Mac" big={uptime(i.uptimeSec)} sub="uptime">
          <Row k="Model" v={`${i.model ?? '—'}${i.modelId ? ` (${i.modelId})` : ''}`} />
          <Row k="macOS" v={`${i.macos.version ?? '—'}${i.macos.build ? ` (${i.macos.build})` : ''}`} />
          <Row k="Memory · GPU" v={`${fmtBytes(i.memoryBytes)} · ${i.gpuCores ?? '?'} GPU cores`} />
        </Card>
      </div>

      <div className="flex items-center gap-1">
        <span className="mr-1 text-[11px] tracking-wider text-muted uppercase">History</span>
        {RANGES.map(([l, ms]) => (
          <button key={l} className={`rounded-sm px-2 py-0.5 text-[11.5px] ${range === ms ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'}`} onClick={() => setRange(ms)}>
            {l}
          </button>
        ))}
        <span className="ml-2 text-[11px] text-faint">{shown.length} samples kept in memory (not saved)</span>
      </div>
      {shown.length >= 2 ? (
        <div className="grid gap-3 xl:grid-cols-3">
          <Panel title="CPU · memory · GPU (%)">
            <LineChart
              title="Utilisation, percent"
              height={170}
              series={[
                { id: 'cpu', label: 'CPU', color: SERIES[0], points: shown.map((p) => ({ x: p.t, y: p.cpu })) },
                { id: 'mem', label: 'Memory', color: SERIES[1], points: shown.map((p) => ({ x: p.t, y: p.mem })) },
                ...(shown.some((p) => p.gpu !== null) ? [{ id: 'gpu', label: 'GPU', color: SERIES[2], points: shown.filter((p) => p.gpu !== null).map((p) => ({ x: p.t, y: p.gpu! })) }] : [])
              ]}
              formatX={time}
              formatY={(y) => `${Math.round(y)}%`}
            />
          </Panel>
          <Panel title="Network">
            <LineChart
              title="Network throughput"
              height={170}
              series={[
                { id: 'rx', label: 'Download', color: SERIES[0], points: shown.map((p) => ({ x: p.t, y: p.rx })) },
                { id: 'tx', label: 'Upload', color: SERIES[1], points: shown.map((p) => ({ x: p.t, y: p.tx })) }
              ]}
              formatX={time}
              formatY={fmtRate}
            />
          </Panel>
          <Panel title="Thermal pressure">
            {shown.some((p) => p.thermal !== null) ? (
              <LineChart
                title="0 nominal · 1 moderate · 2 heavy · 3 trapping · 4 sleeping"
                height={170}
                series={[{ id: 'thermal', label: 'Thermal pressure', color: SERIES[1], points: shown.filter((p) => p.thermal !== null).map((p) => ({ x: p.t, y: p.thermal! })) }]}
                formatX={time}
                formatY={(y) => THERMAL_LEVELS[Math.max(0, Math.min(4, Math.round(y)))]}
              />
            ) : (
              <p className="text-[12.5px] text-muted">Thermal pressure is not available.</p>
            )}
            <TempHistory shown={shown} unit={mon.tempUnit} hasBattery={d.thermal.sensors.some((x) => x.name === 'Battery' && x.celsius !== null)} />
          </Panel>
          <Panel title="Disk">
            {shown.some((p) => p.diskR !== null) ? (
              <LineChart
                title="Disk throughput"
                height={170}
                series={[
                  { id: 'r', label: 'Read', color: SERIES[0], points: shown.filter((p) => p.diskR !== null).map((p) => ({ x: p.t, y: p.diskR! })) },
                  { id: 'w', label: 'Write', color: SERIES[1], points: shown.filter((p) => p.diskW !== null).map((p) => ({ x: p.t, y: p.diskW! })) }
                ]}
                formatX={time}
                formatY={fmtRate}
              />
            ) : (
              <p className="text-[12.5px] text-muted">Disk activity is not available.</p>
            )}
          </Panel>
        </div>
      ) : (
        <p className="text-[12.5px] text-muted">{mon.paused ? 'Monitoring is paused, so no history is being recorded.' : 'Collecting history…'}</p>
      )}

      <div className="grid gap-3 lg:grid-cols-2">
        <Panel title={`Top processes by CPU${d.processes.at ? ` · ${new Date(d.processes.at).toLocaleTimeString()}` : ''}`}>
          <Procs rows={d.processes.byCpu} by="cpu" />
        </Panel>
        <Panel title="Top processes by memory">
          <Procs rows={d.processes.byMemory} by="mem" />
        </Panel>
      </div>

      <Panel title="Temperature sensors">
        <div className="mb-2 flex items-center gap-2 text-[12px]">
          <span className="text-muted">Units</span>
          {(['C', 'F'] as const).map((u) => (
            <button key={u} className={`rounded-sm px-2 py-0.5 ${mon.tempUnit === u ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'}`} onClick={() => setMon({ tempUnit: u })}>
              °{u}
            </button>
          ))}
          <span className="ml-auto text-faint">{d.thermal.throttling.detail}</span>
        </div>
        <table className="w-full text-[12.5px]">
          <tbody>
            {d.thermal.sensors.map((x) => (
              <tr key={x.name} className="border-b border-white/5 align-top">
                <td className="w-24 py-1 text-ink">{x.name}</td>
                <td className="data w-28 py-1">{x.celsius !== null ? `${toUnit(x.celsius, mon.tempUnit)} °${mon.tempUnit}` : <span className="text-faint">—</span>}</td>
                <td className={`w-28 py-1 text-[11px] uppercase ${x.status === 'available' ? 'text-accent' : 'text-faint'}`}>{x.status === 'available' ? 'sensor reading' : x.status}</td>
                <td className="py-1 text-muted">{x.detail}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>

      <div className="grid gap-3 lg:grid-cols-2">
        <Panel title="Alerts">
          <Alerts mon={mon} set={setMon} recent={d.monitor.alerts} />
        </Panel>
        <Panel title="What this Mac exposes">
          <table className="w-full text-[12px]">
            <tbody>
              {d.availability.map((a) => (
                <tr key={a.metric} className="border-b border-white/5 align-top">
                  <td className="w-36 py-1 text-ink">{a.metric}</td>
                  <td className={`w-24 py-1 text-[11px] uppercase ${a.status === 'available' ? 'text-accent' : a.status === 'restricted' ? 'text-amber' : 'text-faint'}`}>{a.status}</td>
                  <td className="py-1 text-muted">{a.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-[11.5px] text-faint">
            Monitoring cost: {d.monitor.sampleCpuMs !== null ? `${d.monitor.sampleCpuMs.toFixed(1)} ms of JARVIS CPU time per sample (${d.monitor.sampleWallMs!.toFixed(0)} ms elapsed)` : 'not measured yet'}; {d.monitor.samples} samples since launch. JARVIS reads only; it never ends processes or changes settings from here.
          </p>
        </Panel>
      </div>
    </div>
  )
}

function Card({ title, big, sub, tone, children }: { title: string; big: ReactNode; sub?: string; tone?: 'warn' | 'bad'; children: ReactNode }) {
  return (
    <section className="hud-panel p-3">
      <div className="font-display text-[10px] tracking-[0.18em] text-accent uppercase">{title}</div>
      <div className={`data mt-0.5 text-[20px] leading-tight ${tone === 'bad' ? 'text-crimson' : tone === 'warn' ? 'text-amber' : 'text-ink'}`}>{big}</div>
      {sub && <div className={`text-[11px] ${tone === 'bad' ? 'text-crimson' : tone === 'warn' ? 'text-amber' : 'text-muted'}`}>{sub}</div>}
      <div className="mt-1.5 space-y-0.5">{children}</div>
    </section>
  )
}

const Row = ({ k, v }: { k: string; v: ReactNode }) => (
  <div className="flex items-baseline justify-between gap-2 text-[12px]">
    <span className="shrink-0 text-muted">{k}</span>
    <span className="data min-w-0 text-right break-words text-ink">{v}</span>
  </div>
)

const Panel = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="hud-panel p-3">
    <h3 className="mb-2 font-display text-[10px] tracking-[0.18em] text-accent uppercase">{title}</h3>
    {children}
  </section>
)

function Procs({ rows, by }: { rows: ProcessRow[]; by: 'cpu' | 'mem' }) {
  if (!rows.length) return <p className="text-[12.5px] text-muted">Reading processes…</p>
  return (
    <table className="w-full text-[12.5px]">
      <tbody>
        {rows.map((p) => (
          <tr key={`${p.pid}`} className="border-b border-white/5">
            <td className="py-0.5 text-ink">{p.name}</td>
            <td className="data w-16 text-faint">{p.pid}</td>
            <td className={`data w-20 text-right ${by === 'cpu' ? 'text-ink' : 'text-muted'}`}>{p.cpu.toFixed(1)}%</td>
            <td className={`data w-24 text-right ${by === 'mem' ? 'text-ink' : 'text-muted'}`}>{fmtBytes(p.memBytes)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function Alerts({ mon, set, recent }: { mon: MonitorSettings; set: (p: Partial<MonitorSettings>) => void; recent: SystemDetail['monitor']['alerts'] }) {
  const a = mon.alerts
  const field = (k: keyof MonitorSettings['alerts'], label: string, unit: string, min: number, max: number) => (
    <label className="flex items-center justify-between gap-2 text-[12.5px]">
      <span className="text-muted">{label}</span>
      <span className="flex items-center gap-1">
        <input type="number" min={min} max={max} className="hud-input !w-20 !py-0.5" value={a[k] as number} onChange={(e) => set({ alerts: { ...a, [k]: Math.max(min, Math.min(max, Number(e.target.value) || min)) } })} />
        <span className="w-8 text-faint">{unit}</span>
      </span>
    </label>
  )
  return (
    <div className="space-y-1.5">
      <label className="flex items-center gap-2 text-[12.5px]">
        <input type="checkbox" checked={a.enabled} onChange={(e) => set({ alerts: { ...a, enabled: e.target.checked } })} /> Notify me when a threshold is crossed
      </label>
      {field('cpu', 'CPU at or above', '%', 50, 100)}
      {field('memory', 'Memory at or above', '%', 50, 100)}
      {field('sustainSec', '…for at least', 's', 10, 600)}
      {field('storageFreeGb', 'Free storage below', 'GB', 1, 500)}
      {field('battery', 'Battery below (unplugged)', '%', 5, 50)}
      <label className="flex items-center justify-between gap-2 text-[12.5px]">
        <span className="text-muted">Thermal pressure at</span>
        <select className="hud-input !w-32 !py-0.5" value={a.thermal} onChange={(e) => set({ alerts: { ...a, thermal: e.target.value as MonitorSettings['alerts']['thermal'] } })}>
          <option value="off">never</option>
          <option value="moderate">moderate or higher</option>
          <option value="heavy">heavy or higher</option>
        </select>
      </label>
      <p className="text-[11.5px] text-faint">Critical memory pressure always alerts. Alerts go to the notification list and macOS notifications, once per episode.</p>
      {recent.length > 0 && (
        <div className="mt-1 border-t border-white/5 pt-1.5">
          {recent.slice(0, 5).map((r, n) => (
            <div key={n} className="text-[12px]">
              <span className="text-faint">{new Date(r.at).toLocaleTimeString()}</span> <span className="text-amber">{r.title}</span> <span className="text-muted">{r.body}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/** Battery temperature history, only on Macs whose battery reports it (samples carry no invented values). */
function TempHistory({ shown, unit, hasBattery }: { shown: SystemSample[]; unit: 'C' | 'F'; hasBattery: boolean }) {
  if (!hasBattery) return <p className="mt-1 text-[11px] text-faint">No temperature sensor on this Mac is readable through public interfaces, so there is no temperature history.</p>
  const pts = shown.filter((p) => p.batteryTemp !== undefined && p.batteryTemp !== null).map((p) => ({ x: p.t, y: toUnit(p.batteryTemp!, unit) }))
  return pts.length >= 2 ? <LineChart title={`Battery temperature (°${unit})`} height={120} series={[{ id: 'bt', label: 'Battery', color: SERIES[2], points: pts }]} formatX={time} formatY={(y) => `${y.toFixed(1)}°`} /> : null
}
