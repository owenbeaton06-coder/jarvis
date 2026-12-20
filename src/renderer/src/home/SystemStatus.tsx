import { useEffect, useState } from 'react'
import { call } from '../lib/rpc'
// Home screen System Status: thermal pressure, CPU, memory, battery and time remaining, live from the
// main-process monitor with short sparklines. Opens System Intelligence. Temperatures are not shown
// because this Mac exposes no temperature sensor through public interfaces; thermal pressure is the
// real macOS reading.
import type { ReactNode } from 'react'
import { BatteryCharging, BatteryMedium, Clock, Cpu, Database, Thermometer } from 'lucide-react'
import { THERMAL_LEVELS } from '@shared/system'
import { Spark } from '../components/Spark'
import { load, useStore } from '../state/store'
import { openSystem } from './HomeTiles'

const COLORS = { heat: '#4fb3ff', cpu: '#4fb3ff', mem: '#a46ee8', bat: '#3ddc84', time: '#4fb3ff' }

function Row({ icon, color, label, value, unit, bar, spark, max }: { icon: ReactNode; color: string; label: string; value: string; unit?: string; bar?: number | null; spark?: number[]; max?: number }) {
  return (
    <div className="grid grid-cols-[46px_minmax(0,1fr)_minmax(0,0.9fr)] items-center gap-3">
      <span className="flex h-11 w-11 items-center justify-center rounded-full border" style={{ borderColor: `${color}66`, color, boxShadow: `inset 0 0 14px ${color}22, 0 0 12px -4px ${color}` }}>
        {icon}
      </span>
      <div className="min-w-0">
        <div className="font-display text-[10px] tracking-[0.16em] text-muted uppercase">{label}</div>
        <div className="data text-[22px] leading-tight text-ink">
          {value}
          {unit && <span className="ml-0.5 text-[13px] text-muted">{unit}</span>}
        </div>
        {bar !== undefined && (
          <div className="mt-1 h-[3px] rounded-full bg-white/[0.06]">
            {bar !== null && <div className="h-[3px] rounded-full transition-[width] duration-700" style={{ width: `${Math.max(0, Math.min(100, bar))}%`, background: color, boxShadow: `0 0 8px ${color}` }} />}
          </div>
        )}
      </div>
      <div className="min-w-0">{spark && spark.length > 1 && <Spark values={spark} max={max} height={30} color={color} label={`${label} history`} />}</div>
    </div>
  )
}

/** `from`: on the website, when the Mac last sent these readings (they are the Mac's, not this device's). */
export function SystemStatus({ className = '', from: given }: { className?: string; from?: string | null }) {
  // On the website these are the Mac's readings: refresh them, and say when the Mac sent them.
  const web = window.jarvis.platform === 'web'
  const [sent, setSent] = useState<string | null>(null)
  useEffect(() => {
    if (!web) return
    const get = () => (void call('mirror.at').then(setSent, () => undefined), void load.system())
    get()
    const t = setInterval(get, 60_000)
    return () => clearInterval(t)
  }, [web])
  const from = given !== undefined ? given : web ? sent : undefined
  const s = useStore((st) => st.system)
  const hist = useStore((st) => st.history)
  const paused = useStore((st) => st.settings?.monitor.paused)
  const b = s?.battery
  const recent = hist.slice(-40)
  const thermal = recent.at(-1)?.thermal ?? null
  const mem = recent.at(-1)?.mem ?? (s ? (s.memUsed / s.memTotal) * 100 : null)
  const remaining = b?.timeRemaining ?? null
  return (
    <section className={`hud-panel flex min-h-0 flex-col ${className}`}>
      <button className="flex items-center justify-between border-b border-[rgba(var(--accent-rgb),0.1)] px-3.5 py-2 text-left" onClick={openSystem} title="Open System Intelligence">
        <span className="flex items-center gap-2">
          <span className="h-1.5 w-1.5 rotate-45 bg-accent shadow-[0_0_8px_var(--accent)]" />
          <span className="hud-label">System status</span>
        </span>
        <span className={`flex items-center gap-1.5 font-display text-[10px] tracking-[0.18em] uppercase ${paused || from !== undefined ? 'text-amber' : 'text-[#3ddc84]'}`}>
          <span className={`h-1.5 w-1.5 rounded-full ${paused || from !== undefined ? 'bg-amber' : 'animate-pulse bg-[#3ddc84]'}`} />
          {from !== undefined ? (from ? `Mac · ${new Date(from).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : 'Mac offline') : paused ? 'Paused' : 'Live'}
        </span>
      </button>
      <button className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3.5 py-3 text-left scroll-thin" onClick={openSystem}>
        <Row icon={<Thermometer size={18} />} color={COLORS.heat} label="System heat" value={thermal === null ? '—' : THERMAL_LEVELS[thermal][0].toUpperCase() + THERMAL_LEVELS[thermal].slice(1)} bar={thermal === null ? null : ((thermal + 1) / 5) * 100} spark={recent.map((p) => p.thermal ?? 0)} max={4} />
        <Row icon={<Cpu size={18} />} color={COLORS.cpu} label="CPU usage" value={s ? String(Math.round(s.cpuLoad)) : '—'} unit="%" bar={s?.cpuLoad ?? null} spark={recent.map((p) => p.cpu)} max={100} />
        <Row icon={<Database size={18} />} color={COLORS.mem} label="Memory usage" value={mem === null ? '—' : String(Math.round(mem))} unit="%" bar={mem} spark={recent.map((p) => p.mem)} max={100} />
        <Row icon={b?.charging ? <BatteryCharging size={18} /> : <BatteryMedium size={18} />} color={COLORS.bat} label={b?.charging ? 'Battery · charging' : 'Battery'} value={b ? String(b.percent) : s ? 'AC' : '—'} unit={b ? '%' : undefined} bar={b?.percent ?? null} spark={recent.map((p) => p.battery ?? 0)} max={100} />
        <Row icon={<Clock size={18} />} color={COLORS.time} label={b?.charging ? 'Until full' : 'Est. time remaining'} value={remaining !== null ? `${Math.floor(remaining / 60)}h ${remaining % 60}m` : b?.charged ? 'Charged' : b ? 'Calculating…' : '—'} />
      </button>
    </section>
  )
}
