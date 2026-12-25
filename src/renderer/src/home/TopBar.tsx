import { useEffect, useState } from 'react'
import { Camera, Eye, LayoutDashboard, Mail, BatteryCharging, BatteryFull, BatteryLow, BatteryMedium, Brain, Mic, MicOff, Plug, Radio, Settings as Gear, Layers, ChevronDown, Wifi, WifiOff, Newspaper, LayoutGrid, Gauge } from 'lucide-react'
import { openFeatureHub } from '../features/FeatureHub'
import type { OperatingMode } from '@shared/types'
import { load, openSettings, openWorkspace, setMode, toast, updateSettings, useStore } from '../state/store'
import { call, errText } from '../lib/rpc'
import { TRANSPARENCY_LEVELS } from '@shared/appearance'
import { providerChip, serviceChip } from '../lib/status'

type Tone = 'ok' | 'warn' | 'bad' | 'off' | 'busy'
const TONE: Record<Tone, string> = {
  ok: 'var(--accent)',
  warn: 'var(--color-amber)',
  bad: 'var(--color-crimson)',
  off: 'var(--color-faint)',
  busy: 'var(--color-amber)',
}

const MODES: { id: OperatingMode; label: string; hint: string }[] = [
  {
    id: 'standby',
    label: 'Standby',
    hint: 'Core, diagnostics and general assistance',
  },
  { id: 'voice', label: 'Voice', hint: 'Hands-free continuous conversation' },
  {
    id: 'nexus',
    label: 'Nexus',
    hint: 'Live map of every system and the work flowing between them',
  },
]
const COMMAND_MODE = {
  id: 'command' as OperatingMode,
  label: 'Command',
  hint: 'Execute approved operations on this Mac (open from All Features)',
}

/** The arc-reactor mark beside the wordmark. */
export function BrandMark() {
  return (
    <svg viewBox="0 0 32 32" className="topbar-mark h-[26px] w-[26px] shrink-0" aria-hidden="true">
      <circle cx="16" cy="16" r="14" fill="none" stroke="rgba(var(--accent-rgb),0.35)" strokeWidth="1" />
      <circle cx="16" cy="16" r="10.5" fill="none" stroke="var(--accent)" strokeWidth="1.4" strokeDasharray="4.2 2.4" />
      <circle cx="16" cy="16" r="5" fill="rgba(var(--accent-rgb),0.18)" stroke="var(--accent)" strokeWidth="1.2" />
      <circle cx="16" cy="16" r="2" fill="#e6f7ff" />
    </svg>
  )
}

export function TopBar() {
  const settings = useStore((s) => s.settings)
  const mode = settings?.mode
  const modes = mode === 'command' ? [...MODES, COMMAND_MODE] : MODES

  return (
    <header className={`topbar drag relative flex h-[58px] shrink-0 items-center justify-between gap-4 pr-4 ${window.jarvis.platform === 'web' ? 'pl-5' : 'pl-[92px]'}`}>
      <div className="flex min-w-0 items-center gap-3 pr-6">
        <BrandMark />
        <h1 className="font-display text-[18px] font-bold tracking-[0.42em] whitespace-nowrap text-[#e6f7ff] glow-text">J.A.R.V.I.S.</h1>
      </div>

      {/* Centred on the whole window, not on the space left between the two sides. */}
      <nav className="seg topbar-modes no-drag absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2" aria-label="Operating mode" data-testid="mode-nav">
        {modes.map((m) => (
          <button key={m.id} data-active={mode === m.id} aria-pressed={mode === m.id} title={m.hint} onClick={() => setMode(m.id)}>
            {m.label}
          </button>
        ))}
      </nav>

      <div className="flex shrink-0 items-center gap-2">
        <PrivacyIndicators />
        <MicToggle />
        <StatusClock />
        <AnimationToggle />
        <IconChip icon={<Gear size={16} />} tone="off" title="Settings (⌘,)" onClick={() => openSettings('providers')} testid="open-settings" />
        <button
          className="no-drag flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-[rgba(var(--accent-rgb),0.45)] bg-[rgba(var(--accent-rgb),0.10)] px-2.5 font-display text-[10.5px] tracking-[0.16em] text-ink uppercase shadow-[0_0_14px_-4px_rgba(var(--accent-rgb),0.6)] transition-colors hover:bg-[rgba(var(--accent-rgb),0.2)]"
          title="All Features: every JARVIS feature in one place (⇧⌘K). Search and commands: ⌘K"
          onClick={openFeatureHub}
          data-testid="all-features"
        >
          <LayoutGrid size={14} className="text-accent" /> All Features
        </button>
      </div>
    </header>
  )
}

/** Camera and screen-awareness warnings: shown only while active, so they can never be on unnoticed. */
function PrivacyIndicators() {
  const camera = useStore((s) => s.visionActive)
  const screen = useStore((s) => s.settings?.awareness.mode === 'screen')
  return (
    <>
      {screen && (
        <button
          onClick={() => openSettings('companion')}
          className="no-drag flex h-8 items-center gap-1.5 rounded-md border border-amber/60 px-2 font-display text-[9.5px] tracking-[0.14em] text-amber uppercase"
          title="Screen awareness is on: JARVIS may take one screenshot of your front window when answering, after asking you. Click to change."
        >
          <Eye size={13} /> Screen aware
        </button>
      )}
      {camera && (
        <button
          onClick={() => useStore.setState({ visionOpen: true })}
          className="no-drag flex h-8 animate-pulse items-center gap-1.5 rounded-md border border-crimson/70 px-2 font-display text-[9.5px] tracking-[0.14em] text-crimson uppercase"
          title="The camera is on — open JARVIS Vision to stop it"
          aria-label="Camera on"
        >
          <Camera size={13} /> Camera on
        </button>
      )}
    </>
  )
}

/** The clock. Clicking it opens the system status panel (connectivity, power, AI, voice, camera and shortcuts). A dot flags anything needing attention. */
function StatusClock() {
  const [now, setNow] = useState(new Date())
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 15000)
    return () => clearInterval(t)
  }, [])
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])
  const st = useSystemStatus()
  const alert = st.items.some((i) => i.tone === 'bad') ? 'bad' : st.items.some((i) => i.tone === 'warn') ? 'warn' : null
  return (
    <div className="no-drag relative">
      <button onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label="System status" title={alert ? 'System status: something needs attention' : 'System status'} data-testid="system-status" className="relative flex h-8 items-center rounded-md px-2 transition hover:bg-white/5">
        <span className="data text-[16px] text-ink/90">
          {now.toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
            hourCycle: 'h23',
          })}
        </span>
        {alert && <span className="absolute top-1 right-0.5 h-1.5 w-1.5 rounded-full" style={{ background: TONE[alert] }} aria-hidden="true" />}
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute top-10 right-0 z-50 w-[320px]">
            <div role="dialog" aria-label="System status" className="hud-panel p-3" onClick={(e) => (e.target as HTMLElement).closest('[data-close]') && setOpen(false)}>
              <div className="mb-2 font-display text-[10px] tracking-[0.2em] text-muted uppercase">System status</div>
              <div className="grid gap-1">
                {st.items.map((i) => (
                  <button key={i.key} data-close={i.onClick ? '' : undefined} disabled={!i.onClick} onClick={i.onClick} title={i.title} className="flex items-center gap-2.5 rounded-sm px-2 py-1.5 text-left text-[12.5px] text-ink/90 enabled:hover:bg-white/5 disabled:cursor-default">
                    <span
                      style={{
                        color: i.tone === 'off' ? 'var(--color-muted)' : TONE[i.tone],
                      }}
                    >
                      {i.icon}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{i.label}</span>
                    <span
                      className="shrink-0 font-display text-[9.5px] tracking-[0.12em] uppercase"
                      style={{
                        color: i.tone === 'off' ? 'var(--color-muted)' : TONE[i.tone],
                      }}
                    >
                      {i.value}
                    </span>
                  </button>
                ))}
              </div>
              <div className="mt-3 mb-2 border-t border-white/10 pt-3 font-display text-[10px] tracking-[0.2em] text-muted uppercase">Quick access</div>
              <div className="grid grid-cols-2 gap-1.5">
                <QuickBtn icon={<Gauge size={14} />} label="Command Centre" title="Command Centre (⌘J)" testid="open-command" onClick={() => useStore.setState({ centerView: 'command', workspace: null, financeOverlay: false })} />
                <QuickBtn icon={<Newspaper size={14} />} label="Briefing" onClick={() => void load.briefing()} />
                <QuickBtn icon={<LayoutDashboard size={14} />} label="Workspaces" onClick={() => openWorkspace('timeline')} />
                <QuickBtn icon={<Camera size={14} />} label="Vision" onClick={() => useStore.setState({ visionOpen: true })} />
              </div>
              <div className="mt-3 flex items-center justify-between border-t border-white/10 pt-3">
                <span className="font-display text-[10px] tracking-[0.2em] text-muted uppercase">Transparency</span>
                <TransparentToggle />
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  )
}

function QuickBtn({ icon, label, title, onClick, testid }: { icon: React.ReactNode; label: string; title?: string; onClick: () => void; testid?: string }) {
  return (
    <button data-close="" data-testid={testid} title={title} onClick={onClick} className="flex items-center gap-2 rounded-md border border-white/10 px-2 py-1.5 text-left text-[12px] text-ink/90 transition hover:border-[rgba(var(--accent-rgb),0.45)] hover:text-accent">
      <span className="text-accent">{icon}</span>
      <span className="flex-1 truncate">{label}</span>
    </button>
  )
}

type StatusItem = {
  key: string
  icon: React.ReactNode
  label: string
  value: string
  tone: Tone
  title?: string
  onClick?: () => void
}

/** Everything that used to sit in the header as separate chips, gathered for the status panel. */
function useSystemStatus(): { items: StatusItem[] } {
  const settings = useStore((s) => s.settings)
  const provider = useStore((s) => s.provider)
  const voice = useStore((s) => s.voice)
  const system = useStore((s) => s.system)
  const services = useStore((s) => s.services)
  const google = useStore((s) => s.google)
  const mail = useStore((s) => s.mailOverview)
  const ai = providerChip(provider)
  const tts = serviceChip(services?.tts, 'Voice')
  const b = system?.battery
  const BatIcon = !b ? Plug : b.charging ? BatteryCharging : b.percent > 70 ? BatteryFull : b.percent > 30 ? BatteryMedium : BatteryLow
  const online = system?.network.online
  const wakeOn = voice.micOn && settings?.voice.wakeWordEnabled && voice.wakeWord === 'ready'
  const wakeBad = voice.micOn && (voice.wakeWord === 'error' || voice.wakeWord === 'missing-model')
  const items: StatusItem[] = [
    {
      key: 'net',
      icon: online === false ? <WifiOff size={15} /> : <Wifi size={15} />,
      label: online === false ? 'Offline' : system?.network.ssid ? `Wi-Fi · ${system.network.ssid}` : `Online${system?.network.iface ? ` (${system.network.iface})` : ''}`,
      value: online === false ? 'Offline' : 'Online',
      tone: online === false ? 'bad' : 'ok',
    },
    {
      key: 'battery',
      icon: <BatIcon size={15} />,
      label: b ? `Battery · ${b.charging ? 'charging' : b.charged ? 'charged' : 'on battery'}${b.timeRemaining ? ` · ${Math.floor(b.timeRemaining / 60)}h ${b.timeRemaining % 60}m` : ''}` : 'Power adapter',
      value: b ? `${b.percent}%` : 'AC',
      tone: !b ? 'off' : !b.charging && b.percent <= 15 ? 'bad' : !b.charging && b.percent <= 30 ? 'warn' : 'ok',
      title: 'Open the system monitor',
      onClick: () => useStore.setState({ centerView: 'system', workspace: null }),
    },
    {
      key: 'ai',
      icon: <Brain size={15} />,
      label: 'AI provider',
      value: ai.label,
      tone: ai.tone === 'bad' ? 'bad' : ai.tone === 'ok' ? 'ok' : 'warn',
      title: ai.title,
      onClick: () => openSettings('providers'),
    },
    {
      key: 'wake',
      icon: <Radio size={15} />,
      label: wakeOn ? 'Listening for “Hey JARVIS”' : 'Wake word',
      value: wakeBad ? 'Error' : wakeOn ? 'On' : 'Off',
      tone: wakeBad ? 'bad' : wakeOn ? 'ok' : 'off',
      title: `${tts.title}. Click for voice settings.`,
      onClick: () => openSettings('voice'),
    },
  ]
  if (google?.connected && mail)
    items.push({
      key: 'mail',
      icon: <Mail size={15} />,
      label: 'Important unread email',
      value: String(mail.importantUnread),
      tone: mail.importantUnread > 0 ? 'warn' : 'off',
      onClick: () => useStore.setState({ mailOpen: true }),
    })
  return { items }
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
function IconChip({ icon, tone, title, onClick, badge, testid }: { icon: React.ReactNode; tone: Tone; title: string; onClick?: () => void; badge?: string; testid?: string }) {
  const color = tone === 'off' ? 'var(--color-muted)' : TONE[tone]
  return (
    <button onClick={onClick} disabled={!onClick} title={title} aria-label={title} data-testid={testid} className="no-drag relative flex h-8 w-8 items-center justify-center rounded-md border border-white/12 transition hover:border-[rgba(var(--accent-rgb),0.45)] disabled:cursor-default" style={{ color }}>
      {icon}
      {badge && <span className="absolute -top-1 -right-1 rounded-full bg-amber px-1 text-[9px] text-black">{badge}</span>}
    </button>
  )
}

/** Normal or lighter animations (lighter: ~24 fps, no glass blur, no looping effects — much less CPU/GPU). */
function AnimationToggle() {
  const a = useStore((s) => s.settings?.appearance)
  if (!a) return null
  const lite = !!a.lite
  return (
    <button
      onClick={() => void updateSettings({ appearance: { ...a, lite: !lite } })}
      title={lite ? 'Animations: lighter (less CPU). Click for normal.' : 'Animations: normal. Click for lighter (less CPU and battery).'}
      aria-label={lite ? 'Switch to normal animations' : 'Switch to lighter animations'}
      aria-pressed={lite}
      data-testid="animation-toggle"
      className={`no-drag flex h-8 shrink-0 items-center gap-1 rounded-md border px-2 font-display text-[10px] tracking-[0.14em] uppercase transition ${lite ? 'border-ok/50 text-ok' : 'border-white/12 text-muted hover:border-[rgba(var(--accent-rgb),0.45)] hover:text-ink'}`}
    >
      <Gauge size={14} /> <span className="hidden xl:inline">{lite ? 'Lite' : 'Full'}</span>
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
        <Layers size={12} /> <span>{on ? label : 'Off'}</span>
      </button>
      <button onClick={() => setOpen((o) => !o)} className="flex h-7 items-center rounded-r-sm border border-l-0 border-white/15 px-1 text-muted hover:text-accent" aria-label="Transparency level" aria-expanded={open} title="Transparency level">
        <ChevronDown size={12} />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute top-8 right-0 z-50 w-40">
            <div role="menu" className="hud-panel p-1" style={{ background: 'rgba(4, 10, 18, 0.97)' }}>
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
          </div>
        </>
      )}
    </div>
  )
}
