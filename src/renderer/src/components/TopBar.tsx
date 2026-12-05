import { useEffect, useState } from 'react'
import { AudioLines, Camera, Eye, LayoutDashboard, Mail, BatteryCharging, BatteryFull, BatteryLow, BatteryMedium, Brain, Mic, MicOff, Plug, Radio, Settings as Gear, Layers, ChevronDown, Wallet, Wifi, WifiOff } from 'lucide-react'
import type { OperatingMode } from '@shared/types'
import { openSettings, openWorkspace, setMode, updateSettings, useStore } from '../state/store'
import { TRANSPARENCY_LEVELS } from '@shared/appearance'
import { providerChip, serviceChip } from '../lib/status'

type Tone = 'ok' | 'warn' | 'bad' | 'off' | 'busy'
const TONE: Record<Tone, string> = { ok: 'var(--accent)', warn: 'var(--color-amber)', bad: 'var(--color-crimson)', off: 'var(--color-faint)', busy: 'var(--color-amber)' }

/** Status chip. `compact` chips show only their icon (the label stays available as the accessible name and tooltip). */
function Chip(props: { icon: React.ReactNode; label: string; tone: Tone; title?: string; onClick?: () => void; compact?: boolean; shrink?: boolean }) {
  const color = TONE[props.tone]
  return (
    <button
      onClick={props.onClick}
      title={props.title ? `${props.label} — ${props.title}` : props.label}
      aria-label={props.label}
      className={`no-drag flex h-7 ${props.shrink ? 'min-w-0 shrink' : 'shrink-0'} items-center gap-1.5 rounded-sm border font-display text-[9px] tracking-[0.16em] whitespace-nowrap uppercase transition hover:bg-white/5 ${props.compact ? 'w-7 justify-center' : 'px-2'} ${props.tone === 'busy' ? 'animate-pulse' : ''}`}
      style={{ borderColor: `color-mix(in srgb, ${color} 38%, transparent)`, color }}
    >
      {props.icon}
      {!props.compact && <span className="min-w-0 max-w-[150px] truncate">{props.label}</span>}
    </button>
  )
}

const MODES: { id: OperatingMode; label: string; hint: string }[] = [
  { id: 'standby', label: 'Standby', hint: 'Core, diagnostics and general assistance' },
  { id: 'voice', label: 'Voice', hint: 'Hands-free continuous conversation' },
  { id: 'intelligence', label: 'Intel', hint: 'Deep research, analysis and reports' },
  { id: 'command', label: 'Command', hint: 'Execute approved operations on this Mac' }
]

export function TopBar() {
  const settings = useStore((s) => s.settings)
  const provider = useStore((s) => s.provider)
  const voice = useStore((s) => s.voice)
  const system = useStore((s) => s.system)
  const [now, setNow] = useState(new Date())
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 15000)
    return () => clearInterval(t)
  }, [])
  const ai = providerChip(provider)
  const services = useStore((s) => s.services)
  const google = useStore((s) => s.google)
  const mail = useStore((s) => s.mailOverview)
  const tts = serviceChip(services?.tts, services?.tts.engine === 'fishaudio' ? 'Fish' : 'Voice')
  const b = system?.battery
  const BatIcon = !b ? Plug : b.charging ? BatteryCharging : b.percent > 70 ? BatteryFull : b.percent > 30 ? BatteryMedium : BatteryLow
  const online = system?.network.online
  const wakeOn = voice.micOn && settings?.voice.wakeWordEnabled && voice.wakeWord === 'ready'

  return (
    <header className="drag grid h-[54px] shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-4 pl-[88px] pr-4">
      <div className="flex min-w-0 items-baseline gap-3">
        <h1 className="font-display text-[16px] font-bold tracking-[0.42em] text-accent glow-text">J.A.R.V.I.S.</h1>
        <span className="hidden truncate text-[10.5px] tracking-[0.18em] text-faint uppercase 2xl:inline">Just A Rather Very Intelligent System</span>
      </div>

      <div className="flex items-center gap-2">
        <nav className="seg no-drag" aria-label="Operating mode">
          {MODES.map((m) => (
            <button key={m.id} data-active={settings?.mode === m.id} title={m.hint} onClick={() => setMode(m.id)}>
              {m.label}
            </button>
          ))}
        </nav>
        <TransparentToggle />
      </div>

      <div className="flex min-w-0 items-center justify-end gap-1.5">
        <Chip shrink icon={<Brain size={12} />} label={ai.label} tone={ai.tone} title={ai.title} onClick={() => openSettings('providers')} />
        <Chip
          icon={<Mail size={12} />}
          label={google?.connected && mail ? `${mail.unreadInbox}` : 'Mail'}
          compact={!(google?.connected && mail)}
          tone={!google?.connected ? 'off' : google.state === 'error' ? 'bad' : mail?.importantUnread ? 'warn' : 'ok'}
          title={google?.connected ? `${google.email ?? 'Gmail'} · ${mail?.unreadInbox ?? '?'} unread · ${mail?.importantUnread ?? '?'} important` : (google?.message ?? 'Gmail not connected')}
          onClick={() => useStore.setState({ mailOpen: true })}
        />
        <Chip compact icon={<AudioLines size={12} />} label={tts.label} tone={tts.tone} title={tts.title} onClick={() => openSettings('voice')} />
        <Chip compact icon={voice.micOn ? <Mic size={12} /> : <MicOff size={12} />} label={voice.micOn ? 'Mic' : 'Mic off'} tone={voice.error ? 'bad' : voice.micOn ? 'ok' : 'off'} title={voice.error ?? (voice.micOn ? 'Microphone live (processed on this Mac)' : 'Microphone off')} onClick={() => openSettings('voice')} />
        <Chip compact icon={<Radio size={12} />} label="Wake" tone={wakeOn ? 'ok' : voice.wakeWord === 'error' || voice.wakeWord === 'missing-model' ? 'bad' : 'off'} title={wakeOn ? 'Listening for “Hey JARVIS” on-device' : 'Wake word inactive'} onClick={() => openSettings('voice')} />
        <Chip compact icon={online === false ? <WifiOff size={12} /> : <Wifi size={12} />} label={online === undefined ? 'Net' : online ? 'Net' : 'Offline'} tone={online === undefined ? 'off' : online ? 'ok' : 'bad'} title={system?.network.ssid ? `Wi-Fi: ${system.network.ssid}` : (system?.network.iface ?? '')} />
        <Chip
          icon={<BatIcon size={13} />}
          label={b ? `${b.percent}%` : system ? 'AC' : '—'}
          tone={!b ? 'off' : !b.charging && b.percent <= 15 ? 'bad' : !b.charging && b.percent <= 30 ? 'warn' : 'ok'}
          title={b ? `Battery ${b.percent}% · ${b.charging ? 'charging' : b.charged ? 'charged' : 'on battery'}${b.timeRemaining ? ` · ${Math.floor(b.timeRemaining / 60)}h ${b.timeRemaining % 60}m ${b.charging ? 'to full' : 'left'}` : ''}` : 'No battery detected'}
        />
        <span className="data ml-2 hidden shrink-0 text-[13px] text-ink/80 xl:inline">{now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}</span>
        <ScreenAwareChip />
        <VisionChip />
        <button onClick={() => useStore.setState({ financeOverlay: true })} className="no-drag ml-1 flex h-7 items-center gap-1.5 rounded-sm border border-white/15 px-2 font-display text-[9px] tracking-[0.16em] text-muted uppercase transition hover:border-[rgba(var(--accent-rgb),0.4)] hover:text-accent" title="Financial Intelligence: quick view (full workspace from there)" aria-label="Finance">
          <Wallet size={13} /> Finance
        </button>
        <button onClick={() => openWorkspace('timeline')} className="no-drag ml-1 rounded-sm p-1.5 text-muted transition hover:bg-white/5 hover:text-accent" title="Workspaces: timeline, projects, profile, knowledge graph, Second Brain" aria-label="Workspaces">
          <LayoutDashboard size={16} />
        </button>
        <button onClick={() => openSettings('providers')} className="no-drag rounded-sm p-1.5 text-muted transition hover:bg-white/5 hover:text-accent" title="Settings (⌘,)">
          <Gear size={16} />
        </button>
      </div>
    </header>
  )
}

/** Transparent Mode: one click on/off (returns to the last level), and the level picker beside it. */
function TransparentToggle() {
  const t = useStore((s) => s.settings?.transparency)
  const [open, setOpen] = useState(false)
  if (!t) return null
  const on = t.mode !== 'standard'
  const level = t.level ?? 'glass'
  const set = (patch: Partial<typeof t>) => void updateSettings({ transparency: { ...t, ...patch } })
  const label = TRANSPARENCY_LEVELS.find((l) => l.id === (on ? t.mode : level))?.label ?? 'Balanced'
  return (
    <div className="no-drag relative flex">
      <button
        data-on={on}
        aria-pressed={on}
        onClick={() => set(on ? { mode: 'standard' } : { mode: level })}
        className="transparent-toggle flex h-7 items-center gap-1.5 rounded-l-sm border border-white/15 px-2 font-display text-[9px] tracking-[0.16em] text-muted uppercase transition hover:text-accent"
        aria-label="Transparent Mode"
        title={on ? `Transparent Mode on (${label}). Click to turn off.` : `Turn on Transparent Mode (${label}). If macOS “Reduce transparency” is on, JARVIS stays opaque.`}
      >
        <Layers size={12} /> <span className="hidden 2xl:inline">Transparent</span>
      </button>
      <button onClick={() => setOpen((o) => !o)} className="flex h-7 items-center rounded-r-sm border border-l-0 border-white/15 px-1 text-muted hover:text-accent" aria-label="Transparency level" aria-expanded={open} title="Transparency level">
        <ChevronDown size={12} />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div role="menu" className="hud-panel absolute top-8 left-0 z-50 w-40 p-1">
            {TRANSPARENCY_LEVELS.map((l) => (
              <button
                key={l.id}
                role="menuitemradio"
                aria-checked={on && t.mode === l.id}
                onClick={() => (set({ mode: l.id, level: l.id }), setOpen(false))}
                className={`flex w-full items-center justify-between rounded-sm px-2 py-1 text-left text-[12.5px] ${on && t.mode === l.id ? 'bg-accent-soft text-accent' : 'text-ink/85 hover:bg-white/5'}`}
              >
                {l.label}
                {on && t.mode === l.id && <span className="text-[10px]">ON</span>}
              </button>
            ))}
            <button onClick={() => (set({ mode: 'standard' }), setOpen(false))} className={`flex w-full rounded-sm px-2 py-1 text-left text-[12.5px] ${!on ? 'bg-accent-soft text-accent' : 'text-ink/85 hover:bg-white/5'}`}>
              Off
            </button>
            <button onClick={() => (setOpen(false), openSettings('appearance'))} className="mt-1 w-full border-t border-white/10 px-2 pt-1.5 text-left text-[11.5px] text-muted hover:text-accent">
              Fine-tune…
            </button>
          </div>
        </>
      )}
    </div>
  )
}

/** Opens JARVIS Vision; while the camera is on it is a red, always-visible indicator. */
function VisionChip() {
  const active = useStore((s) => s.visionActive)
  return (
    <button
      onClick={() => useStore.setState({ visionOpen: true })}
      className={`no-drag flex h-7 items-center gap-1.5 rounded-sm border px-2 font-display text-[9px] tracking-[0.16em] uppercase transition ${active ? 'animate-pulse border-crimson/70 text-crimson' : 'border-white/15 text-muted hover:text-accent'}`}
      title={active ? 'The camera is on — open JARVIS Vision to stop it' : 'JARVIS Vision (camera)'}
      aria-label={active ? 'Camera on' : 'Open JARVIS Vision'}
    >
      <Camera size={12} />
      {active && 'Camera on'}
    </button>
  )
}

/** Always visible while Screen awareness is on; click to change it. */
function ScreenAwareChip() {
  const on = useStore((s) => s.settings?.awareness.mode === 'screen')
  if (!on) return null
  return (
    <button onClick={() => openSettings('companion')} className="no-drag flex h-7 items-center gap-1.5 rounded-sm border border-amber/60 px-2 font-display text-[9px] tracking-[0.16em] text-amber uppercase" title="Screen awareness is on: JARVIS may take one screenshot of your front window when answering, after asking you. Click to change.">
      <Eye size={12} /> Screen aware
    </button>
  )
}
