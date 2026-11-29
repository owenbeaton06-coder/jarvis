import { Brain, Cpu, Mic, MicOff, Radio, Settings as Gear, Wifi, WifiOff } from 'lucide-react'
import { useStore, openSettings } from '../state/store'

function Chip(props: { icon: React.ReactNode; label: string; tone: 'ok' | 'warn' | 'bad' | 'off'; title?: string; onClick?: () => void }) {
  const color = { ok: 'var(--accent)', warn: 'var(--color-amber)', bad: 'var(--color-crimson)', off: 'var(--color-faint)' }[props.tone]
  return (
    <button onClick={props.onClick} title={props.title} className="no-drag flex items-center gap-1.5 rounded-sm border px-2 py-1 font-display text-[9.5px] tracking-[0.16em] uppercase transition hover:bg-white/5" style={{ borderColor: `color-mix(in srgb, ${color} 40%, transparent)`, color }}>
      {props.icon}
      {props.label}
    </button>
  )
}

export function TopBar() {
  const settings = useStore((s) => s.settings)
  const secrets = useStore((s) => s.secrets)
  const voice = useStore((s) => s.voice)
  const system = useStore((s) => s.system)
  const providerOk = settings?.provider === 'anthropic' ? secrets.find((x) => x.name === 'anthropic')?.configured : !!settings?.openaiBaseUrl
  const model = settings?.provider === 'anthropic' ? settings.anthropicModel.replace('claude-', '').replace(/-(\d)-(\d)$/, ' $1.$2') : settings?.openaiModel
  const online = system?.network.online

  return (
    <header className="drag flex h-14 shrink-0 items-center justify-between pl-24 pr-4">
      <div className="flex items-baseline gap-3">
        <h1 className="font-display text-[17px] font-bold tracking-[0.42em] text-accent glow-text">J.A.R.V.I.S.</h1>
        <span className="hidden text-[11px] tracking-[0.18em] text-muted uppercase xl:inline">Just A Rather Very Intelligent System</span>
      </div>
      <div className="flex items-center gap-2">
        <Chip icon={<Brain size={12} />} label={providerOk ? model ?? 'AI' : 'AI offline'} tone={providerOk ? 'ok' : 'bad'} title={providerOk ? 'AI provider configured' : 'Configure an AI provider'} onClick={() => openSettings('ai')} />
        <Chip
          icon={voice.micOn ? <Mic size={12} /> : <MicOff size={12} />}
          label={voice.micOn ? 'Mic live' : 'Mic off'}
          tone={voice.error ? 'bad' : voice.micOn ? 'ok' : 'off'}
          title={voice.error ?? (voice.micOn ? 'Microphone is streaming to the on-device voice engine' : 'Microphone is off')}
          onClick={() => openSettings('voice')}
        />
        <Chip
          icon={<Radio size={12} />}
          label={voice.wakeWord === 'ready' && voice.micOn ? 'Wake word' : voice.wakeWord === 'disabled' ? 'Wake off' : voice.micOn ? 'Wake ' + voice.wakeWord : 'Wake idle'}
          tone={voice.wakeWord === 'ready' && voice.micOn ? 'ok' : voice.wakeWord === 'error' || voice.wakeWord === 'missing-model' ? 'bad' : 'off'}
          title='Listening for "Hey JARVIS" on-device'
          onClick={() => openSettings('voice')}
        />
        <Chip icon={online === false ? <WifiOff size={12} /> : <Wifi size={12} />} label={online === undefined ? 'Net —' : online ? 'Online' : 'Offline'} tone={online === undefined ? 'off' : online ? 'ok' : 'bad'} />
        <Chip icon={<Cpu size={12} />} label={system ? `${Math.round(system.cpuLoad)}%` : '—'} tone={!system ? 'off' : system.cpuLoad > 85 ? 'bad' : system.cpuLoad > 65 ? 'warn' : 'ok'} title="CPU load" />
        <button onClick={() => openSettings('general')} className="no-drag ml-2 rounded-sm p-2 text-muted transition hover:bg-white/5 hover:text-accent" title="Settings">
          <Gear size={17} />
        </button>
      </div>
    </header>
  )
}
