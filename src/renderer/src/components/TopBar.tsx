import { useEffect, useState } from 'react'
import { AudioLines, Camera, Eye, LayoutDashboard, Mail, BatteryCharging, BatteryFull, BatteryLow, BatteryMedium, Brain, Mic, MicOff, Plug, Radio, Settings as Gear, Layers, ChevronDown, Wallet, Wifi, WifiOff, Images, Clapperboard, FolderTree, Target, Telescope, Wrench, Newspaper, MonitorPlay } from 'lucide-react'
import type { OperatingMode } from '@shared/types'
import { load, openSettings, openWorkspace, setMode, toast, updateSettings, useStore } from '../state/store'
import { call, errText } from '../lib/rpc'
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
  { id: 'nexus', label: 'Nexus', hint: 'Live map of every system and the work flowing between them' },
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
    <header className="drag grid h-[58px] shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(max-content,1fr)] items-center gap-4 pl-[88px] pr-4">
      <div className="flex min-w-0 items-baseline gap-3 overflow-hidden">
        <h1 className="font-display text-[19px] font-bold tracking-[0.42em] text-[#e6f7ff] glow-text">J.A.R.V.I.S.</h1>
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
        <ScreenAwareChip />
        <VisionChip />
        {google?.connected && mail && mail.importantUnread > 0 && <IconChip icon={<Mail size={15} />} tone="warn" title={`${mail.importantUnread} important unread email(s)`} onClick={() => useStore.setState({ mailOpen: true })} badge={String(mail.importantUnread)} />}
        {ai.tone === 'bad' && <IconChip icon={<Brain size={15} />} tone="bad" title={ai.title} onClick={() => openSettings('providers')} />}
        <IconChip icon={online === false ? <WifiOff size={15} /> : <Wifi size={15} />} tone={online === false ? 'bad' : 'ok'} title={online === false ? 'Offline' : system?.network.ssid ? `Wi-Fi: ${system.network.ssid}` : `Online${system?.network.iface ? ` (${system.network.iface})` : ''}`} />
        <MicToggle />
        {voice.micOn && (
          <IconChip
            icon={<Radio size={15} />}
            tone={voice.wakeWord === 'error' || voice.wakeWord === 'missing-model' ? 'bad' : wakeOn ? 'ok' : 'off'}
            title={`${wakeOn ? 'Listening for “Hey JARVIS” (on this Mac)' : 'Wake word off'} · ${tts.title}. Click for voice settings.`}
            onClick={() => openSettings('voice')}
          />
        )}
        <button
          className={`no-drag flex h-8 items-center gap-1 rounded-md border px-2 font-display text-[11px] ${!b ? 'border-white/15 text-muted' : !b.charging && b.percent <= 15 ? 'border-crimson/50 text-crimson' : !b.charging && b.percent <= 30 ? 'border-amber/50 text-amber' : 'border-[#3ddc84]/40 text-[#3ddc84]'}`}
          title={b ? `Battery ${b.percent}% · ${b.charging ? 'charging' : b.charged ? 'charged' : 'on battery'}${b.timeRemaining ? ` · ${Math.floor(b.timeRemaining / 60)}h ${b.timeRemaining % 60}m ${b.charging ? 'to full' : 'left'}` : ''}` : 'No battery detected'}
          onClick={() => useStore.setState({ centerView: 'system', workspace: null })}
        >
          <BatIcon size={14} /> {b ? `${b.percent}%` : 'AC'}
        </button>
        <span className="data mx-1.5 shrink-0 text-[16px] text-ink/90">{now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}</span>
        <IconChip icon={<Newspaper size={15} />} tone="off" title="Daily briefing: weather, calendar, tasks, reminders and news" onClick={() => void load.briefing()} />
        <IconChip icon={<Target size={15} />} tone="off" title="Performance Intelligence: goals, habits, time" onClick={() => useStore.setState({ centerView: 'performance', workspace: null, financeOverlay: false })} />
        <IconChip icon={<Telescope size={15} />} tone="off" title="Scientific Intelligence: Planet Discovery" onClick={() => useStore.setState({ centerView: 'science', workspace: null, financeOverlay: false })} />
        <IconChip icon={<FolderTree size={15} />} tone="off" title="Document Centre: organize your files" onClick={() => useStore.setState({ centerView: 'documents', workspace: null, financeOverlay: false })} />
        <IconChip icon={<Wrench size={15} />} tone="off" title="Tools: 3D Design Studio, Video Creation Studio and more" onClick={() => useStore.setState({ centerView: 'tools', workspace: null, financeOverlay: false })} />
        <IconChip icon={<Images size={15} />} tone="off" title="Archive Centre: your photos, videos and screenshots" onClick={() => useStore.setState({ centerView: 'archive', workspace: null, financeOverlay: false })} />
        <IconChip icon={<MonitorPlay size={15} />} tone="off" title="Video Library: videos JARVIS watched — summaries, key points and how to apply them" onClick={() => useStore.setState({ centerView: 'videos', workspace: null, financeOverlay: false })} />
        <IconChip icon={<LayoutDashboard size={15} />} tone="off" title="Workspaces: timeline, projects, profile, knowledge graph, Second Brain, branches" onClick={() => openWorkspace('timeline')} />
        <IconChip icon={<Gear size={16} />} tone="off" title="Settings (⌘,)" onClick={() => openSettings('providers')} />
      </div>
    </header>
  )
}

/** Microphone on/off: always visible; green and labelled when live, so it is never on unnoticed. */
function MicToggle() {
  const voice = useStore((s) => s.voice)
  const [busy, setBusy] = useState(false)
  const on = voice.micOn
  const live = on && (voice.mode === 'capturing' || voice.mode === 'transcribing')
  const toggle = async () => {
    setBusy(true)
    try {
      await call(on ? 'voice.stop' : 'voice.start')
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setBusy(false)
    }
  }
  return (
    <button
      onClick={() => void toggle()}
      disabled={busy}
      aria-pressed={on}
      aria-label={on ? 'Turn microphone off' : 'Turn microphone on'}
      title={voice.error ?? (on ? 'Microphone on (audio stays on this Mac). Click to turn off.' : 'Microphone off. Click to turn on.')}
      className={`no-drag relative flex h-8 items-center gap-1.5 rounded-md border px-2.5 font-display text-[10.5px] tracking-[0.12em] uppercase transition disabled:opacity-60 ${
        voice.error ? 'border-crimson/50 text-crimson' : on ? 'border-[#3ddc84]/50 bg-[#3ddc84]/10 text-[#3ddc84] shadow-[0_0_12px_-4px_#3ddc84]' : 'border-white/15 text-muted hover:border-[rgba(var(--accent-rgb),0.45)] hover:text-ink'
      }`}
    >
      {on ? <Mic size={15} /> : <MicOff size={15} />}
      {on ? 'Mic on' : 'Mic off'}
      {live && <span className="absolute -top-1 -right-1 h-2 w-2 animate-pulse rounded-full bg-[#3ddc84]" />}
    </button>
  )
}

/** Square icon button used across the top bar (status colour + text title; never colour alone). */
function IconChip({ icon, tone, title, onClick, badge }: { icon: React.ReactNode; tone: Tone; title: string; onClick?: () => void; badge?: string }) {
  const color = tone === 'off' ? 'var(--color-muted)' : TONE[tone]
  return (
    <button onClick={onClick} disabled={!onClick} title={title} aria-label={title} className="no-drag relative flex h-8 w-8 items-center justify-center rounded-md border border-white/12 transition hover:border-[rgba(var(--accent-rgb),0.45)] disabled:cursor-default" style={{ color }}>
      {icon}
      {badge && <span className="absolute -top-1 -right-1 rounded-full bg-amber px-1 text-[9px] text-black">{badge}</span>}
    </button>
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
