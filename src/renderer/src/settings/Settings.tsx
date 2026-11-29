import { useEffect, useState, type ReactNode } from 'react'
import { motion } from 'framer-motion'
import { Bot, Cable, FolderOpen, Info, KeyRound, Mic, Monitor, Shield, SlidersHorizontal, Trash2, X } from 'lucide-react'
import type { Location, PermissionMode, SecretName, Settings as S } from '@shared/types'
import { load, toast, updateSettings, useStore, type SettingsSection } from '../state/store'
import { call, errText } from '../lib/rpc'

const SECTIONS: { id: SettingsSection; label: string; icon: ReactNode }[] = [
  { id: 'general', label: 'General', icon: <SlidersHorizontal size={15} /> },
  { id: 'ai', label: 'AI Provider', icon: <Bot size={15} /> },
  { id: 'voice', label: 'Voice', icon: <Mic size={15} /> },
  { id: 'integrations', label: 'Integrations', icon: <Cable size={15} /> },
  { id: 'desktop', label: 'Desktop', icon: <Monitor size={15} /> },
  { id: 'permissions', label: 'Permissions', icon: <Shield size={15} /> },
  { id: 'about', label: 'About', icon: <Info size={15} /> }
]

export function Settings() {
  const open = useStore((s) => s.settingsOpen)
  const section = useStore((s) => s.settingsSection)
  const settings = useStore((s) => s.settings)
  if (!open || !settings) return null
  const close = () => useStore.setState({ settingsOpen: false })
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && close()} onKeyDown={(e) => e.key === 'Escape' && close()}>
      <motion.div initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} className="hud-panel flex h-[min(760px,88vh)] w-[min(1040px,92vw)]">
        <nav className="w-52 shrink-0 border-r border-[rgba(var(--accent-rgb),0.12)] p-3">
          <div className="hud-label mb-4 px-2 pt-1">System config</div>
          {SECTIONS.map((s) => (
            <button key={s.id} onClick={() => useStore.setState({ settingsSection: s.id })} className={`mb-0.5 flex w-full items-center gap-2.5 rounded-sm px-2.5 py-2 text-left text-[14px] transition ${section === s.id ? 'bg-accent-soft text-accent' : 'text-ink/80 hover:bg-white/5'}`}>
              {s.icon}
              {s.label}
            </button>
          ))}
        </nav>
        <div className="relative min-w-0 flex-1 overflow-y-auto p-6 scroll-thin selectable">
          <button className="absolute top-4 right-4 text-muted hover:text-accent" onClick={close} title="Close (Esc)">
            <X size={18} />
          </button>
          {section === 'general' && <General s={settings} />}
          {section === 'ai' && <AI s={settings} />}
          {section === 'voice' && <Voice s={settings} />}
          {section === 'integrations' && <Integrations s={settings} />}
          {section === 'desktop' && <Desktop s={settings} />}
          {section === 'permissions' && <Permissions />}
          {section === 'about' && <About />}
        </div>
      </motion.div>
    </div>
  )
}

function H(props: { children: ReactNode; sub?: ReactNode }) {
  return (
    <div className="mb-5">
      <h3 className="font-display text-[14px] tracking-[0.22em] text-accent uppercase">{props.children}</h3>
      {props.sub && <p className="mt-1 text-[13.5px] text-muted">{props.sub}</p>}
    </div>
  )
}
function Row(props: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="mb-4 grid grid-cols-[200px_1fr] items-start gap-4">
      <div className="pt-2">
        <div className="text-[14px] text-ink">{props.label}</div>
        {props.hint && <div className="mt-0.5 text-[12px] leading-snug text-muted">{props.hint}</div>}
      </div>
      <div>{props.children}</div>
    </div>
  )
}
function Toggle(props: { value: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <button onClick={() => props.onChange(!props.value)} className="flex items-center gap-2.5 pt-1.5">
      <span className={`relative h-5 w-9 rounded-full border transition ${props.value ? 'border-accent bg-accent-soft' : 'border-faint bg-black/40'}`}>
        <span className={`absolute top-0.5 h-3.5 w-3.5 rounded-full transition-all ${props.value ? 'left-[18px] bg-accent shadow-[0_0_8px_var(--accent)]' : 'left-0.5 bg-muted'}`} />
      </span>
      {props.label && <span className="text-[13.5px] text-ink/85">{props.label}</span>}
    </button>
  )
}

function SecretField(props: { name: SecretName; placeholder: string; help: ReactNode }) {
  const status = useStore((s) => s.secrets.find((x) => x.name === props.name))
  const [value, setValue] = useState('')
  const save = async () => {
    try {
      await call('secrets.set', props.name, value)
      setValue('')
      await load.settings()
      toast('Key stored in the macOS Keychain-backed vault.')
    } catch (e) {
      toast(errText(e), 'error')
    }
  }
  return (
    <div>
      <div className="flex gap-2">
        <input type="password" autoComplete="off" spellCheck={false} className="hud-input data flex-1 text-[13px]" placeholder={status?.configured ? `•••• stored${status.hint ? ` (ends ${status.hint})` : ''} — paste to replace` : props.placeholder} value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && value && save()} />
        <button className="hud-btn primary" disabled={!value} onClick={save}>
          <KeyRound size={13} className="mr-1 inline" />
          Save
        </button>
        {status?.configured && (
          <button className="hud-btn danger" onClick={async () => (await call('secrets.clear', props.name), load.settings())} title="Remove key">
            <Trash2 size={13} />
          </button>
        )}
      </div>
      <div className="mt-1 text-[12px] text-muted">{props.help}</div>
    </div>
  )
}

const ext = (url: string, label: string) => (
  <a href={url} target="_blank" rel="noreferrer" className="text-accent underline">
    {label}
  </a>
)

function General({ s }: { s: S }) {
  const [name, setName] = useState(s.userName)
  const [q, setQ] = useState('')
  const [results, setResults] = useState<Location[]>([])
  const search = async () => {
    try {
      setResults(await call('weather.geocode', q))
    } catch (e) {
      toast(errText(e), 'error')
    }
  }
  return (
    <>
      <H sub="How JARVIS addresses you and where you are.">General</H>
      <Row label="Your name" hint="Used in greetings. JARVIS also remembers what you tell it.">
        <input className="hud-input w-72" value={name} onChange={(e) => setName(e.target.value)} onBlur={() => name !== s.userName && updateSettings({ userName: name })} placeholder="e.g. Tony" />
      </Row>
      <Row label="Location" hint="For weather and local time. Geocoded with Open-Meteo; nothing else is shared.">
        <div className="text-[14px] text-ink">{s.location ? `${s.location.name} · ${s.location.timezone}` : 'Not set'}</div>
        <div className="mt-2 flex gap-2">
          <input className="hud-input w-72" placeholder="Search city…" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && search()} />
          <button className="hud-btn" onClick={search}>
            Search
          </button>
        </div>
        {results.length > 0 && (
          <div className="mt-2 w-[28rem] rounded-sm border border-[rgba(var(--accent-rgb),0.15)]">
            {results.map((r) => (
              <button key={`${r.latitude},${r.longitude}`} className="block w-full px-3 py-1.5 text-left text-[13.5px] hover:bg-accent-soft" onClick={async () => {
                await updateSettings({ location: r })
                setResults([])
                setQ('')
                void load.weather()
              }}>
                {r.name} <span className="text-faint">· {r.timezone}</span>
              </button>
            ))}
          </div>
        )}
      </Row>
      <Row label="Accent" hint="HUD colour scheme.">
        <div className="flex gap-2 pt-1">
          {(['cyan', 'amber', 'crimson'] as const).map((a) => (
            <button key={a} onClick={() => updateSettings({ appearance: { ...s.appearance, accent: a } })} className={`hud-btn ${s.appearance.accent === a ? 'primary' : ''}`}>
              {a === 'cyan' ? 'Arc cyan' : a === 'amber' ? 'Gold titanium' : 'Hot rod red'}
            </button>
          ))}
        </div>
      </Row>
      <Row label="Reduce motion">
        <Toggle value={s.appearance.reduceMotion} onChange={(v) => updateSettings({ appearance: { ...s.appearance, reduceMotion: v } })} label="Calmer reactor animation" />
      </Row>
      <Row label="Launch at login" hint="Applies to the packaged app.">
        <Toggle value={s.launchAtLogin} onChange={(v) => updateSettings({ launchAtLogin: v })} />
      </Row>
      <Row label="Global shortcut" hint={<>Summons JARVIS and starts listening from any app. Electron accelerator syntax, e.g. <code className="data">Alt+Space</code>, <code className="data">CommandOrControl+Shift+J</code>.</>}>
        <input className="hud-input data w-72" defaultValue={s.hotkey} onBlur={(e) => e.target.value !== s.hotkey && updateSettings({ hotkey: e.target.value })} />
      </Row>
    </>
  )
}

function AI({ s }: { s: S }) {
  const [testing, setTesting] = useState(false)
  const [result, setResult] = useState<string | null>(null)
  const test = async () => {
    setTesting(true)
    setResult(null)
    const r = await call('provider.test')
    setTesting(false)
    setResult(r.ok ? `✓ Connected — ${r.model}` : `✗ ${r.error}`)
  }
  return (
    <>
      <H sub="JARVIS's reasoning engine. Keys are encrypted with the macOS Keychain and never leave the main process.">AI Provider</H>
      <Row label="Provider">
        <div className="flex gap-2 pt-1">
          <button className={`hud-btn ${s.provider === 'anthropic' ? 'primary' : ''}`} onClick={() => updateSettings({ provider: 'anthropic' })}>
            Anthropic Claude
          </button>
          <button className={`hud-btn ${s.provider === 'openai-compatible' ? 'primary' : ''}`} onClick={() => updateSettings({ provider: 'openai-compatible' })}>
            OpenAI-compatible
          </button>
        </div>
      </Row>
      {s.provider === 'anthropic' ? (
        <>
          <Row label="Anthropic API key" hint="Required.">
            <SecretField name="anthropic" placeholder="sk-ant-…" help={<>Create one at {ext('https://console.anthropic.com/settings/keys', 'console.anthropic.com')} → API Keys. Usage is billed to your Anthropic account.</>} />
          </Row>
          <Row label="Model" hint="Main conversational model.">
            <input className="hud-input data w-72 text-[13px]" defaultValue={s.anthropicModel} onBlur={(e) => e.target.value && updateSettings({ anthropicModel: e.target.value.trim() })} />
          </Row>
          <Row label="Effort" hint="Higher effort thinks longer: better on hard questions, slower to answer. Low suits voice.">
            <div className="flex gap-2 pt-1">
              {(['low', 'medium', 'high'] as const).map((e) => (
                <button key={e} className={`hud-btn ${s.effort === e ? 'primary' : ''}`} onClick={() => updateSettings({ effort: e })}>
                  {e}
                </button>
              ))}
            </div>
          </Row>
          <Row label="Utility model" hint="Used for conversation summaries and memory extraction.">
            <input className="hud-input data w-72 text-[13px]" defaultValue={s.utilityModel} onBlur={(e) => e.target.value && updateSettings({ utilityModel: e.target.value.trim() })} />
          </Row>
        </>
      ) : (
        <>
          <Row label="Base URL" hint={<>OpenAI: <code className="data">https://api.openai.com/v1</code> · Ollama: <code className="data">http://localhost:11434/v1</code> · OpenRouter: <code className="data">https://openrouter.ai/api/v1</code></>}>
            <input className="hud-input data w-[26rem] text-[13px]" defaultValue={s.openaiBaseUrl} onBlur={(e) => updateSettings({ openaiBaseUrl: e.target.value.trim() })} />
          </Row>
          <Row label="Model" hint="Must support tool/function calling.">
            <input className="hud-input data w-72 text-[13px]" defaultValue={s.openaiModel} onBlur={(e) => updateSettings({ openaiModel: e.target.value.trim() })} />
          </Row>
          <Row label="API key" hint="Not needed for local servers like Ollama.">
            <SecretField name="openai" placeholder="sk-…" help={<>OpenAI keys: {ext('https://platform.openai.com/api-keys', 'platform.openai.com')}. This key also enables OpenAI voices and transcription.</>} />
          </Row>
        </>
      )}
      <Row label="Connection test">
        <div className="flex items-center gap-3">
          <button className="hud-btn primary" onClick={test} disabled={testing}>
            {testing ? 'Testing…' : 'Test connection'}
          </button>
          {result && <span className={`text-[13.5px] ${result.startsWith('✓') ? 'text-ok' : 'text-crimson'}`}>{result}</span>}
        </div>
      </Row>
    </>
  )
}

function Voice({ s }: { s: S }) {
  const voice = useStore((st) => st.voice)
  const secrets = useStore((st) => st.secrets)
  const [voices, setVoices] = useState<{ name: string; locale: string; quality: string }[]>([])
  useEffect(() => {
    void call('voice.voices').then(setVoices)
  }, [])
  const v = s.voice
  const setV = (patch: Partial<S['voice']>) => updateSettings({ voice: { ...v, ...patch } })
  const has = (n: SecretName) => secrets.find((x) => x.name === n)?.configured
  return (
    <>
      <H sub="Wake word, speech recognition and speech synthesis run on this Mac by default. Audio is never uploaded unless you choose a cloud engine.">Voice</H>
      <Row label="Microphone" hint={voice.error ?? (voice.micOn ? 'Streaming to the on-device voice engine.' : 'Off.')}>
        <div className="flex items-center gap-3">
          <button className={`hud-btn ${voice.micOn ? 'danger' : 'primary'}`} onClick={() => call(voice.micOn ? 'voice.stop' : 'voice.start').catch((e) => toast(errText(e), 'error'))}>
            {voice.micOn ? 'Turn off' : 'Turn on'}
          </button>
          <Toggle value={s.micOnLaunch} onChange={(x) => updateSettings({ micOnLaunch: x })} label="Turn on when JARVIS starts" />
        </div>
      </Row>
      <Row label="Wake word" hint={'“Hey JARVIS” via openWakeWord, confirmed by Whisper to reject sound-alikes.'}>
        <Toggle value={v.wakeWordEnabled} onChange={(x) => setV({ wakeWordEnabled: x })} label={`Status: ${voice.wakeWord}`} />
      </Row>
      <Row label="Wake sensitivity" hint="Lower threshold = triggers more easily (more false wakes).">
        <div className="flex items-center gap-3 pt-1.5">
          <input type="range" min={0.2} max={0.9} step={0.05} value={v.wakeThreshold} onChange={(e) => setV({ wakeThreshold: Number(e.target.value) })} className="w-64 accent-[var(--accent)]" />
          <span className="data text-[13px]">{v.wakeThreshold.toFixed(2)}</span>
        </div>
      </Row>
      <Row label="Conversation mode">
        <Toggle value={v.continuous} onChange={(x) => setV({ continuous: x })} label="After replying, listen briefly for a follow-up without the wake word" />
      </Row>
      <Row label="Speak typed replies">
        <Toggle value={v.speakResponses} onChange={(x) => setV({ speakResponses: x })} label="Read replies aloud even when you type (voice requests are always spoken)" />
      </Row>
      <Row label="Speech recognition">
        <select className="hud-input w-72" value={v.stt} onChange={(e) => setV({ stt: e.target.value as S['voice']['stt'] })}>
          <option value="local">On-device Whisper (private)</option>
          <option value="openai" disabled={!has('openai')}>OpenAI transcription {has('openai') ? '' : '(needs OpenAI key)'}</option>
        </select>
        {v.stt === 'local' && (
          <select className="hud-input mt-2 w-72" value={v.whisperModel} onChange={(e) => setV({ whisperModel: e.target.value as S['voice']['whisperModel'] })}>
            <option value="base.en">base.en — fast (default)</option>
            <option value="small.en">small.en — more accurate (run npm run models -- --small)</option>
          </select>
        )}
      </Row>
      <Row label="Voice engine">
        <select className="hud-input w-72" value={v.tts} onChange={(e) => setV({ tts: e.target.value as S['voice']['tts'] })}>
          <option value="macsay">macOS voices (on-device)</option>
          <option value="openai" disabled={!has('openai')}>OpenAI voices {has('openai') ? '' : '(needs OpenAI key)'}</option>
          <option value="elevenlabs" disabled={!has('elevenlabs')}>ElevenLabs {has('elevenlabs') ? '' : '(needs ElevenLabs key)'}</option>
        </select>
      </Row>
      {v.tts === 'macsay' && (
        <Row label="macOS voice" hint={<>For a more natural voice, download an Enhanced or Premium English voice in System Settings → Accessibility → Spoken Content → System Voice → Manage Voices, then pick it here.</>}>
          <div className="flex gap-2">
            <select className="hud-input w-72" value={v.macVoice} onChange={(e) => setV({ macVoice: e.target.value })}>
              {voices.map((x) => (
                <option key={x.name} value={x.name}>
                  {x.name} · {x.locale}
                  {x.quality !== 'standard' ? ` · ${x.quality}` : ''}
                </option>
              ))}
            </select>
            <button className="hud-btn" onClick={() => call('voice.speak', 'Good evening. All systems are operating within normal parameters.')}>
              Preview
            </button>
          </div>
        </Row>
      )}
      {v.tts === 'openai' && (
        <Row label="OpenAI voice">
          <select className="hud-input w-72" value={v.openaiVoice} onChange={(e) => setV({ openaiVoice: e.target.value })}>
            {['onyx', 'echo', 'fable', 'ash', 'sage', 'alloy', 'ballad', 'coral', 'verse'].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
          <button className="hud-btn ml-2" onClick={() => call('voice.speak', 'Good evening. All systems are operating within normal parameters.')}>
            Preview
          </button>
        </Row>
      )}
      <Row label="ElevenLabs" hint="Optional premium voice.">
        <SecretField name="elevenlabs" placeholder="ElevenLabs API key" help={<>Keys at {ext('https://elevenlabs.io/app/settings/api-keys', 'elevenlabs.io')}. Then paste a voice ID below.</>} />
        <input className="hud-input data mt-2 w-72 text-[13px]" placeholder="Voice ID" defaultValue={v.elevenVoiceId} onBlur={(e) => setV({ elevenVoiceId: e.target.value.trim() })} />
      </Row>
      <Row label="Speaking rate" hint="Words per minute (macOS); scaled for OpenAI.">
        <div className="flex items-center gap-3 pt-1.5">
          <input type="range" min={130} max={260} step={5} value={v.rate} onChange={(e) => setV({ rate: Number(e.target.value) })} className="w-64 accent-[var(--accent)]" />
          <span className="data text-[13px]">{v.rate} wpm</span>
        </div>
      </Row>
    </>
  )
}

function Integrations({ s }: { s: S }) {
  const integ = useStore((st) => st.integrations)
  const [feeds, setFeeds] = useState(s.newsFeeds.join('\n'))
  const request = async () => {
    try {
      useStore.setState({ integrations: await call('integrations.requestCalendarAccess') })
      void load.calendar()
    } catch (e) {
      toast(errText(e), 'error')
    }
  }
  return (
    <>
      <H sub="Live data sources. Widgets only show information that came from these integrations.">Integrations</H>
      <Row label="Web research" hint="Tavily powers search, research, news queries and page reading.">
        <SecretField name="tavily" placeholder="tvly-…" help={<>Free tier (1,000 searches/month) at {ext('https://app.tavily.com', 'app.tavily.com')}.</>} />
      </Row>
      <Row label="Calendar & Reminders" hint="Uses macOS Calendar, so any iCloud, Google or Exchange account added in System Settings → Internet Accounts is included.">
        <div className="text-[14px]">
          Calendar: <b className={integ?.calendar === 'granted' ? 'text-ok' : 'text-amber'}>{integ?.calendar ?? '…'}</b> · Reminders: <b className={integ?.reminders === 'granted' ? 'text-ok' : 'text-amber'}>{integ?.reminders ?? '…'}</b>
        </div>
        {(integ?.calendar === 'unknown' || integ?.reminders === 'unknown') && (
          <button className="hud-btn primary mt-2" onClick={request}>
            Request access
          </button>
        )}
        {(integ?.calendar === 'denied' || integ?.reminders === 'denied') && (
          <p className="mt-2 text-[12.5px] text-muted">Access was denied. Open System Settings → Privacy &amp; Security → Calendars (and Reminders) and enable JARVIS (shown as “Electron” when running from source), then restart JARVIS.</p>
        )}
      </Row>
      <Row label="Weather" hint="Open-Meteo, no key needed.">
        <div className="pt-2 text-[14px]">{s.location ? `Using ${s.location.name}` : 'Set a location under General.'}</div>
      </Row>
      <Row label="News feeds" hint="RSS/Atom URLs, one per line, for headlines and briefings.">
        <textarea className="hud-input data h-28 w-full text-[12.5px]" value={feeds} onChange={(e) => setFeeds(e.target.value)} onBlur={() => updateSettings({ newsFeeds: feeds.split('\n').map((x) => x.trim()).filter(Boolean) })} />
      </Row>
    </>
  )
}

function Desktop({ s }: { s: S }) {
  const pick = async () => {
    const p = await call('app.pickFolder')
    if (p) await updateSettings({ devEnv: { ...s.devEnv, path: p } })
  }
  const addFolder = async () => {
    const p = await call('app.pickFolder')
    if (p && !s.allowedFolders.includes(p)) await updateSettings({ allowedFolders: [...s.allowedFolders, p] })
  }
  return (
    <>
      <H sub="What JARVIS may touch on this Mac without asking each time.">Desktop</H>
      <Row label="Development environment" hint={'Used by “Open my development environment”.'}>
        <div className="flex gap-2">
          <input className="hud-input w-48" defaultValue={s.devEnv.app} onBlur={(e) => updateSettings({ devEnv: { ...s.devEnv, app: e.target.value.trim() } })} placeholder="Editor app, e.g. Cursor" />
          <input className="hud-input data flex-1 text-[12.5px]" readOnly value={s.devEnv.path || ''} placeholder="Project folder" />
          <button className="hud-btn" onClick={pick}>
            <FolderOpen size={13} />
          </button>
        </div>
      </Row>
      <Row label="Readable folders" hint="JARVIS can read and list files here without an approval prompt. Elsewhere it must ask. New documents go to ~/Documents/JARVIS.">
        {s.allowedFolders.length === 0 && <div className="pt-2 text-[13.5px] text-muted">None — every file read asks first.</div>}
        {s.allowedFolders.map((f) => (
          <div key={f} className="flex items-center gap-2 py-1">
            <span className="data flex-1 text-[12.5px]">{f}</span>
            <button className="text-faint hover:text-crimson" onClick={() => updateSettings({ allowedFolders: s.allowedFolders.filter((x) => x !== f) })}>
              <Trash2 size={13} />
            </button>
          </div>
        ))}
        <button className="hud-btn mt-2" onClick={addFolder}>
          Add folder
        </button>
      </Row>
    </>
  )
}

function Permissions() {
  const tools = useStore((s) => s.tools)
  const settings = useStore((s) => s.settings)!
  const set = (name: string, mode: PermissionMode) => updateSettings({ permissions: { ...settings.permissions, [name]: mode } })
  const RISK = { safe: 'text-ok border-ok/40', confirm: 'text-amber border-amber/40', 'always-confirm': 'text-crimson border-crimson/40' }
  return (
    <>
      <H sub="Every action is recorded in the Activity log. “Always ask” tools (terminal, moving or trashing files) can be disabled but never set to run silently.">Permissions</H>
      <table className="w-full text-[13.5px]">
        <thead>
          <tr className="text-left font-display text-[9.5px] tracking-[0.18em] text-muted uppercase">
            <th className="pb-2">Capability</th>
            <th className="pb-2">Risk</th>
            <th className="pb-2">Mode</th>
          </tr>
        </thead>
        <tbody>
          {tools.map((t) => (
            <tr key={t.name} className="border-t border-white/[0.04]">
              <td className="py-1.5 pr-3">
                <div className="data text-[12.5px] text-ink">{t.name}</div>
                <div className="text-[12px] text-muted">{t.description}</div>
              </td>
              <td className="pr-3">
                <span className={`rounded-sm border px-1.5 py-0.5 font-display text-[8.5px] tracking-[0.14em] uppercase ${RISK[t.risk]}`}>{t.risk === 'always-confirm' ? 'always ask' : t.risk}</span>
              </td>
              <td>
                <select className="hud-input !py-1 text-[13px]" value={t.mode} onChange={(e) => set(t.name, e.target.value as PermissionMode)}>
                  {t.risk !== 'always-confirm' && <option value="auto">Allow</option>}
                  <option value="ask">Ask first</option>
                  <option value="deny">Disable</option>
                </select>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  )
}

function About() {
  const [info, setInfo] = useState<{ version: string; dataDir: string } | null>(null)
  const integ = useStore((s) => s.integrations)
  useEffect(() => {
    void call('app.info').then(setInfo)
  }, [])
  return (
    <>
      <H sub="Just A Rather Very Intelligent System.">About</H>
      <Row label="Version">
        <div className="data pt-2 text-[13px]">{info?.version}</div>
      </Row>
      <Row label="Data" hint="SQLite database with conversations, memories, tasks, notes and the activity log. Keys are encrypted separately.">
        <div className="data pt-2 text-[12.5px] break-all">{info?.dataDir}/jarvis.db</div>
      </Row>
      <Row label="Voice models">
        <div className="pt-2 text-[13.5px]">
          Wake word: <b>{integ?.wakeWord}</b> · Speech recognition: <b>{integ?.stt}</b>
          {(integ?.wakeWord === 'missing-model' || integ?.stt === 'missing-model') && <div className="mt-1 text-amber">Run <code className="data">npm run models</code> in the project folder.</div>}
        </div>
      </Row>
      <Row label="Credits" hint="Open-source components that make on-device voice possible.">
        <div className="pt-2 text-[12.5px] leading-6 text-muted">
          openWakeWord (Apache-2.0; “hey jarvis” model CC BY-NC-SA 4.0, personal use) · whisper.cpp & Silero VAD (MIT) · Open-Meteo (CC BY 4.0)
        </div>
      </Row>
    </>
  )
}
