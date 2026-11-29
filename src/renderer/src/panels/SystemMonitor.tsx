import { BatteryCharging, BatteryFull, BatteryLow, BatteryMedium, Plug } from 'lucide-react'
import { Meter, Panel } from '../components/Panel'
import { useStore } from '../state/store'
import { fmtBytes, fmtRate } from '../lib/format'

export function SystemMonitor() {
  const s = useStore((st) => st.system)
  if (!s)
    return (
      <Panel title="Diagnostics" code="02">
        <div className="text-sm text-muted">Reading sensors…</div>
      </Panel>
    )
  const memPct = (s.memUsed / s.memTotal) * 100
  const b = s.battery
  const BatIcon = !b?.hasBattery ? Plug : b.charging ? BatteryCharging : b.percent > 70 ? BatteryFull : b.percent > 30 ? BatteryMedium : BatteryLow
  return (
    <Panel title="Diagnostics" code="02" right={<span className="data text-[10px] text-faint">up {Math.floor(s.uptime / 3600)}h</span>}>
      <div className="space-y-3">
        <div>
          <div className="mb-1 flex justify-between text-[12px]"><span className="tracking-wider text-muted uppercase">CPU</span><span className="data text-ink">{s.cpuLoad.toFixed(0)}%</span></div>
          <Meter value={s.cpuLoad} />
          <div className="mt-1.5 flex h-5 items-end gap-[2px]">
            {s.cpuCores.map((c, i) => (
              <div key={i} className="flex-1 rounded-[1px] bg-[rgba(var(--accent-rgb),0.12)]">
                <div className="w-full rounded-[1px] bg-accent/70 transition-[height] duration-700" style={{ height: `${Math.max(6, c) * 0.2}px` }} />
              </div>
            ))}
          </div>
        </div>
        <div>
          <div className="mb-1 flex justify-between text-[12px]"><span className="tracking-wider text-muted uppercase">Memory</span><span className="data text-ink">{fmtBytes(s.memUsed)} / {fmtBytes(s.memTotal)}</span></div>
          <Meter value={memPct} warnAt={80} dangerAt={92} />
        </div>
        <div className="grid grid-cols-2 gap-2 text-[12px]">
          <div className="rounded-sm border border-[rgba(var(--accent-rgb),0.1)] p-2">
            <div className="flex items-center gap-1.5 tracking-wider text-muted uppercase"><BatIcon size={13} /> Power</div>
            <div className={`data mt-1 ${b?.hasBattery && b.percent < 20 && !b.charging ? 'text-crimson' : 'text-ink'}`}>
              {b?.hasBattery ? `${b.percent}%${b.charging ? ' ⚡' : ''}${b.timeRemaining ? ` · ${Math.floor(b.timeRemaining / 60)}h${b.timeRemaining % 60}m` : ''}` : 'AC power'}
            </div>
          </div>
          <div className="rounded-sm border border-[rgba(var(--accent-rgb),0.1)] p-2">
            <div className="tracking-wider text-muted uppercase">{s.network.ssid ? `Wi-Fi` : 'Network'}</div>
            <div className={`data mt-1 truncate ${s.network.online ? 'text-ink' : 'text-crimson'}`} title={s.network.ssid ?? s.network.iface ?? ''}>
              {s.network.online ? `↓${fmtRate(s.network.rxSec)} ↑${fmtRate(s.network.txSec)}` : 'OFFLINE'}
            </div>
          </div>
        </div>
        {s.topProcesses.length > 0 && (
          <div>
            <div className="mb-1 text-[11px] tracking-wider text-muted uppercase">Active processes</div>
            {s.topProcesses.slice(0, 4).map((p) => (
              <div key={p.name} className="flex justify-between text-[12px] leading-5">
                <span className="truncate pr-2 text-ink/85">{p.name}</span>
                <span className="data text-muted">{p.cpu.toFixed(0)}%</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </Panel>
  )
}
