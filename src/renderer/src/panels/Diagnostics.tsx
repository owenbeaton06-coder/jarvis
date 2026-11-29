import { BatteryCharging, Cpu, HardDrive, MemoryStick, Network, Plug, Timer, AppWindow } from 'lucide-react'
import { Meter, Panel } from '../components/Panel'
import { Spark } from '../components/Spark'
import { useStore } from '../state/store'
import { fmtBytes, fmtRate } from '../lib/format'

const Unavailable = ({ what }: { what: string }) => <span className="text-[11.5px] text-faint italic">{what} unavailable</span>

function Row(props: { icon: React.ReactNode; label: string; value: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div>
      <div className="mb-1 flex items-center justify-between gap-2 text-[12px]">
        <span className="flex items-center gap-1.5 tracking-wider text-muted uppercase">
          {props.icon}
          {props.label}
        </span>
        <span className="data truncate text-ink">{props.value}</span>
      </div>
      {props.children}
    </div>
  )
}

export function Diagnostics({ expanded = false }: { expanded?: boolean }) {
  const s = useStore((st) => st.system)
  const hist = useStore((st) => st.history)
  if (!s)
    return (
      <Panel title="Diagnostics" code="02">
        <div className="text-sm text-muted">Reading sensors…</div>
      </Panel>
    )
  const memPct = (s.memUsed / s.memTotal) * 100
  const b = s.battery
  const up = s.uptime
  const upText = up >= 86400 ? `${Math.floor(up / 86400)}d ${Math.floor((up % 86400) / 3600)}h` : `${Math.floor(up / 3600)}h ${Math.floor((up % 3600) / 60)}m`
  const cpuColor = s.cpuLoad > 85 ? 'var(--color-crimson)' : s.cpuLoad > 65 ? 'var(--color-amber)' : 'var(--accent)'
  const memColor = memPct > 92 ? 'var(--color-crimson)' : memPct > 80 ? 'var(--color-amber)' : 'var(--accent)'

  return (
    <Panel title="Diagnostics" code="02" className={expanded ? 'min-h-0 flex-1' : ''} bodyClass="p-3.5 overflow-y-auto scroll-thin" right={<span className="data flex items-center gap-1 text-[10px] text-faint"><Timer size={10} />up {upText}</span>}>
      <div className="space-y-3">
        <Row icon={<Cpu size={12} />} label="CPU" value={`${s.cpuLoad.toFixed(0)}% · ${s.cpuCores.length} cores`}>
          <Spark values={hist.map((p) => p.cpu)} max={100} color={cpuColor} label="CPU history" />
        </Row>
        <Row icon={<MemoryStick size={12} />} label="Memory" value={`${fmtBytes(s.memUsed)} used · ${fmtBytes(s.memAvailable)} free`}>
          <Meter value={memPct} warnAt={80} dangerAt={92} />
          {expanded && <div className="mt-1.5"><Spark values={hist.map((p) => p.mem)} max={100} color={memColor} height={26} label="Memory history" /></div>}
        </Row>
        <Row icon={<HardDrive size={12} />} label="Storage" value={s.storage ? `${fmtBytes(s.storage.total - s.storage.used)} free of ${fmtBytes(s.storage.total)}` : <Unavailable what="Storage" />}>
          {s.storage && <Meter value={(s.storage.used / s.storage.total) * 100} warnAt={85} dangerAt={95} />}
        </Row>
        <Row
          icon={b?.charging ? <BatteryCharging size={12} /> : <Plug size={12} />}
          label="Power"
          value={
            b ? (
              <span className={!b.charging && b.percent <= 15 ? 'text-crimson' : !b.charging && b.percent <= 30 ? 'text-amber' : ''}>
                {b.percent}% · {b.charging ? 'charging' : b.charged ? 'charged' : 'battery'}
                {b.timeRemaining ? ` · ${Math.floor(b.timeRemaining / 60)}h${String(b.timeRemaining % 60).padStart(2, '0')}m` : ''}
              </span>
            ) : s.power.source === 'ac' ? (
              'AC power · no battery'
            ) : (
              <Unavailable what="Battery" />
            )
          }
        >
          {b && <Meter value={b.percent} warnAt={101} dangerAt={101} />}
        </Row>
        <Row
          icon={<Network size={12} />}
          label={s.network.ssid ? `Wi-Fi · ${s.network.ssid}` : 'Network'}
          value={s.network.online ? <>↓{fmtRate(s.network.rxSec)} ↑{fmtRate(s.network.txSec)}</> : <span className="text-crimson">OFFLINE</span>}
        >
          <div className="relative">
            <Spark values={hist.map((p) => p.rx)} color="var(--accent)" height={expanded ? 30 : 22} label="Download history" />
            <div className="absolute inset-0 opacity-70">
              <Spark values={hist.map((p) => p.tx)} max={Math.max(1, ...hist.map((p) => p.rx), ...hist.map((p) => p.tx)) * 1.15} color="var(--color-amber)" height={expanded ? 30 : 22} label="Upload history" />
            </div>
          </div>
        </Row>
        <div>
          <div className="mb-1 flex items-center gap-1.5 text-[12px] tracking-wider text-muted uppercase">
            <AppWindow size={12} /> Applications {s.apps && <span className="data text-faint normal-case">({s.apps.length})</span>}
          </div>
          {s.apps ? (
            <div className="flex flex-wrap gap-1">
              {s.apps.slice(0, expanded ? 40 : 12).map((a) => (
                <span key={a.bundleId || a.name} className={`rounded-sm border px-1.5 py-0.5 text-[11px] ${a.active ? 'border-accent/60 text-accent' : 'border-white/10 text-ink/75'}`} title={a.bundleId}>
                  {a.name}
                </span>
              ))}
            </div>
          ) : (
            <Unavailable what="Application list" />
          )}
        </div>
        {expanded && s.topProcesses.length > 0 && (
          <div>
            <div className="mb-1 text-[12px] tracking-wider text-muted uppercase">Busiest processes</div>
            {s.topProcesses.map((p) => (
              <div key={p.name} className="flex justify-between text-[12px] leading-5">
                <span className="truncate pr-2 text-ink/85">{p.name}</span>
                <span className="data text-muted">{p.cpu.toFixed(0)}% CPU</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </Panel>
  )
}
