import type { UpdateState } from '@shared/update'
import { useEffect, useState, type ReactNode } from 'react'
import { motion } from 'framer-motion'
import { Activity, Orbit, Bot, CloudCog, Brain, CheckCircle2, Cog, FolderOpen, Info, KeyRound, Loader2, Mic, Palette, Play, Plus, RefreshCw, Search, Trash2, X, XCircle, Plug, Sparkles, Images } from 'lucide-react'
import type { PronunciationView, VoiceEngineView, VoiceProfileId } from '@shared/api'
import type { GoogleStatus, PermissionMode, ProviderId, SecretName, ServiceStatus, Settings as S, WhisperModel } from '@shared/types'
import { load, toast, updateSettings, useStore, type SettingsSection } from '../state/store'
import { call, errText } from '../lib/rpc'
import { makeHome, PlaceSearch, removePlace, usePlaces } from '../panels/places'
import { listMicrophones } from '../audio/capture'
import { providerChip } from '../lib/status'
import { DiagnosticsSection } from './Diagnostics'
import { MacAccessCard } from '../components/MacAccessCard'
import { AccountSection, isWeb } from './Account'
import { AppearanceSection, CompanionSection } from './Ambient'
import { PluginsSection } from './Plugins'
import { PersonalitySection } from './Personality'
import { ArchiveSection } from './Archive'

const SECTIONS: { id: SettingsSection; label: string; icon: ReactNode }[] = [
  { id: 'account', label: 'Account', icon: <CloudCog size={15} /> },
  { id: 'providers', label: 'AI Providers', icon: <Bot size={15} /> },
  { id: 'voice', label: 'Voice', icon: <Mic size={15} /> },
  { id: 'personality', label: 'Personality', icon: <Sparkles size={15} /> },
  { id: 'plugins', label: 'Plugins & Integrations', icon: <Plug size={15} /> },
  { id: 'archive', label: 'Archive', icon: <Images size={15} /> },
  { id: 'system', label: 'System', icon: <Cog size={15} /> },
  { id: 'memory', label: 'Memory', icon: <Brain size={15} /> },
  { id: 'appearance', label: 'Appearance', icon: <Palette size={15} /> },
  { id: 'companion', label: 'Companion', icon: <Orbit size={15} /> },
  { id: 'diagnostics', label: 'Diagnostics', icon: <Activity size={15} /> },
  { id: 'about', label: 'About', icon: <Info size={15} /> }
]

/** On the website, only what applies to the account (voice, system and diagnostics belong to the Mac). */
const WEB_SECTIONS = new Set<SettingsSection>(['account', 'providers', 'memory', 'appearance', 'about'])

export function Settings() {
  const open = useStore((s) => s.settingsOpen)
  const section = useStore((s) => s.settingsSection)
  const settings = useStore((s) => s.settings)
  if (!open || !settings) return null
  const close = () => useStore.setState({ settingsOpen: false })
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <motion.div initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} className="hud-panel surface-settings flex h-[100dvh] w-full flex-col md:h-[min(800px,90vh)] md:w-[min(1080px,94vw)] md:flex-row">
        <nav className="flex shrink-0 gap-1 overflow-x-auto border-b border-[rgba(var(--accent-rgb),0.12)] p-2 pr-12 md:block md:w-52 md:overflow-visible md:border-r md:border-b-0 md:p-3 scroll-thin">
          <div className="hud-label mb-4 hidden px-2 pt-1 md:block">System config</div>
          {SECTIONS.filter((s) => !isWeb() || WEB_SECTIONS.has(s.id)).map((s) => (
            <button key={s.id} onClick={() => useStore.setState({ settingsSection: s.id })} className={`mb-0.5 flex shrink-0 items-center gap-2.5 rounded-sm px-2.5 py-2 text-left text-[14px] whitespace-nowrap transition md:w-full ${section === s.id ? 'bg-accent-soft text-accent' : 'text-ink/80 hover:bg-white/5'}`}>
              {s.icon}
              {s.label}
            </button>
          ))}
        </nav>
        <div key={section} className="selectable relative min-w-0 flex-1 overflow-x-hidden overflow-y-auto p-4 md:p-6 scroll-thin">
          <button className="absolute top-4 right-4 text-muted hover:text-accent" onClick={close} title="Close (Esc)">
            <X size={18} />
          </button>
          {section === 'account' && <AccountSection s={settings} />}
          {section === 'providers' && <Providers s={settings} />}
          {section === 'voice' && <Voice s={settings} />}
          {section === 'personality' && <PersonalitySection s={settings} />}
          {section === 'plugins' && <PluginsSection />}
          {section === 'archive' && <ArchiveSection s={settings} />}
          {section === 'system' && <System s={settings} />}
          {section === 'memory' && <MemorySettings s={settings} />}
          {section === 'appearance' && (isWeb() ? <Appearance s={settings} /> : <AppearanceSection s={settings} />)}
          {section === 'companion' && <CompanionSection s={settings} />}
          {section === 'diagnostics' && <DiagnosticsSection />}
          {section === 'about' && <About />}
        </div>
      </motion.div>
    </div>
  )
}

// ---------- primitives ----------

export function H(props: { children: ReactNode; sub?: ReactNode }) {
  return (
    <div className="mb-5">
      <h3 className="font-display text-[14px] tracking-[0.22em] text-accent uppercase">{props.children}</h3>
      {props.sub && <p className="mt-1 text-[13.5px] text-muted">{props.sub}</p>}
    </div>
  )
}
export function Sub(props: { children: ReactNode }) {
  return <h4 className="hud-label mt-7 mb-3 border-t border-white/5 pt-5">{props.children}</h4>
}
export function Row(props: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="mb-4 grid grid-cols-1 items-start gap-1 md:grid-cols-[200px_minmax(0,1fr)] md:gap-4">
      <div className="md:pt-2">
        <div className="text-[14px] text-ink">{props.label}</div>
        {props.hint && <div className="mt-0.5 text-[12px] leading-snug text-muted">{props.hint}</div>}
      </div>
      <div className="min-w-0">{props.children}</div>
    </div>
  )
}
export function Toggle(props: { value: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <button onClick={() => props.onChange(!props.value)} className="flex items-center gap-2.5 pt-1.5 text-left">
      <span className={`relative h-5 w-9 shrink-0 rounded-full border transition ${props.value ? 'border-accent bg-accent-soft' : 'border-faint bg-black/40'}`}>
        <span className={`absolute top-0.5 h-3.5 w-3.5 rounded-full transition-all ${props.value ? 'left-[18px] bg-accent shadow-[0_0_8px_var(--accent)]' : 'left-0.5 bg-muted'}`} />
      </span>
      {props.label && <span className="text-[13.5px] text-ink/85">{props.label}</span>}
    </button>
  )
}
export function Seg<T extends string>(props: { value: T; options: { id: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-wrap gap-2 pt-1">
      {props.options.map((o) => (
        <button key={o.id} className={`hud-btn ${props.value === o.id ? 'primary' : ''}`} onClick={() => props.onChange(o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}
const ext = (url: string, label: string) => (
  <a href={url} target="_blank" rel="noreferrer" className="text-accent underline">
    {label}
  </a>
)

function SecretField(props: { name: SecretName; placeholder: string; help: ReactNode }) {
  const status = useStore((s) => s.secrets.find((x) => x.name === props.name))
  const [value, setValue] = useState('')
  const [saving, setSaving] = useState(false)
  const save = async () => {
    setSaving(true)
    try {
      await call('secrets.set', props.name, value)
      setValue('')
      await load.settings()
      toast(isWeb() ? 'Key encrypted on the JARVIS server and shared with your Mac. Verifying…' : 'Key encrypted and stored in the Keychain-backed vault. Verifying…')
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setSaving(false)
    }
  }
  return (
    <div>
      <div className="flex gap-2">
        <input
          type="password"
          autoComplete="off"
          spellCheck={false}
          className="hud-input data flex-1 text-[13px]"
          placeholder={status?.configured ? `•••• stored${status.hint ? ` (ends ${status.hint})` : ''} — paste to replace` : props.placeholder}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && value && save()}
        />
        <button className="hud-btn primary" disabled={!value || saving} onClick={save}>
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

// ---------- AI providers ----------

function ModelPicker(props: { value: string; onChange: (v: string) => void; placeholder: string; suggestions?: string[] }) {
  const provider = useStore((s) => s.provider)
  const [models, setModels] = useState<string[]>(props.suggestions ?? [])
  const [loading, setLoading] = useState(false)
  const [v, setV] = useState(props.value)
  useEffect(() => setV(props.value), [props.value])
  const fetchModels = async () => {
    setLoading(true)
    try {
      const m = await call('provider.models')
      setModels(m)
      if (!m.length) toast('The provider returned no models.', 'warn')
    } catch (e) {
      toast(`Could not list models: ${errText(e)}`, 'error')
    } finally {
      setLoading(false)
    }
  }
  return (
    <div className="flex gap-2">
      <input className="hud-input data w-80 text-[13px]" list="model-list" value={v} placeholder={props.placeholder} onChange={(e) => setV(e.target.value)} onBlur={() => v.trim() !== props.value && props.onChange(v.trim())} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
      <datalist id="model-list">{models.map((m) => <option key={m} value={m} />)}</datalist>
      <button className="hud-btn" onClick={fetchModels} disabled={loading || provider?.state === 'unconfigured'} title="List models available to this key">
        {loading ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
      </button>
    </div>
  )
}

function ProviderStatusCard() {
  const p = useStore((s) => s.provider)
  const [testing, setTesting] = useState(false)
  if (!p) return null
  const chip = providerChip(p)
  const good = p.state === 'online'
  return (
    <div className={`mb-6 rounded-sm border p-4 ${good ? 'border-ok/40 bg-ok/5' : p.state === 'testing' || p.state === 'untested' ? 'border-amber/40 bg-amber/5' : 'border-crimson/40 bg-crimson/5'}`}>
      <div className="flex items-center gap-3">
        {good ? <CheckCircle2 className="text-ok" size={22} /> : p.state === 'testing' ? <Loader2 className="animate-spin text-amber" size={22} /> : <XCircle className={p.state === 'untested' ? 'text-amber' : 'text-crimson'} size={22} />}
        <div className="flex-1">
          <div className="font-display text-[12px] tracking-[0.18em] text-ink uppercase">{good ? 'Connected' : chip.label}</div>
          <div className="text-[13px] text-muted">
            {good ? `${p.model} responded in ${p.latencyMs ?? '?'} ms · verified ${p.checkedAt ? new Date(p.checkedAt).toLocaleTimeString() : ''}` : (p.message ?? (p.state === 'untested' ? 'Configured — run a test to verify.' : 'Testing…'))}
          </div>
        </div>
        <button
          className="hud-btn primary"
          disabled={testing || p.state === 'unconfigured'}
          onClick={async () => {
            setTesting(true)
            const r = await call('provider.test').finally(() => setTesting(false))
            toast(r.state === 'online' ? `Connected to ${r.model}.` : (r.message ?? 'Connection failed.'), r.state === 'online' ? 'info' : 'error')
          }}
        >
          {testing ? 'Testing…' : 'Test connection'}
        </button>
      </div>
      <div className="mt-2 text-[11.5px] text-faint">The test verifies the key and model access, then generates a short reply. JARVIS is never shown as online until a real request succeeds.</div>
    </div>
  )
}

function ServiceCard({ title, st, onTest, testLabel = 'Test connection' }: { title: string; st: ServiceStatus | undefined; onTest: () => Promise<unknown>; testLabel?: string }) {
  const [testing, setTesting] = useState(false)
  if (!st) return null
  const good = st.state === 'online'
  const warn = st.state === 'testing' || st.state === 'untested'
  return (
    <div className={`mb-4 rounded-sm border p-3.5 ${good ? 'border-ok/40 bg-ok/5' : warn ? 'border-amber/40 bg-amber/5' : st.state === 'unconfigured' ? 'border-white/10 bg-white/[0.02]' : 'border-crimson/40 bg-crimson/5'}`}>
      <div className="flex items-center gap-3">
        {good ? <CheckCircle2 className="text-ok" size={20} /> : st.state === 'testing' ? <Loader2 className="animate-spin text-amber" size={20} /> : <XCircle className={warn ? 'text-amber' : st.state === 'unconfigured' ? 'text-faint' : 'text-crimson'} size={20} />}
        <div className="min-w-0 flex-1">
          <div className="font-display text-[11px] tracking-[0.18em] text-ink uppercase">
            {title} · {st.label} · {good ? 'connected' : st.state === 'untested' ? 'not yet verified' : st.state}
          </div>
          <div className="text-[12.5px] text-muted">
            {good ? `${st.latencyMs != null ? `${st.latencyMs} ms` : ''}${st.detail ? ` · ${st.detail}` : ''}${st.checkedAt ? ` · verified ${new Date(st.checkedAt).toLocaleTimeString()}` : ''}` : (st.message ?? 'Not yet tested.')}
            {st.fallback && !good && <span className="text-amber"> Using {st.fallback} until this is fixed.</span>}
          </div>
        </div>
        <button className="hud-btn primary shrink-0" disabled={testing || st.state === 'unconfigured'} onClick={async () => (setTesting(true), await onTest().catch((e) => toast(errText(e), 'error')), setTesting(false))}>
          {testing ? 'Testing…' : testLabel}
        </button>
      </div>
    </div>
  )
}

function Providers({ s }: { s: S }) {
  const services = useStore((st) => st.services)
  const PROVIDERS: { id: ProviderId; label: string; sub: string }[] = [
    { id: 'groq', label: 'GroqCloud', sub: 'Default · very fast' },
    { id: 'anthropic', label: 'Anthropic Claude', sub: 'Deepest reasoning' },
    { id: 'openai', label: 'OpenAI', sub: 'GPT models' },
    { id: 'custom', label: 'Custom', sub: 'Ollama, OpenRouter…' }
  ]
  return (
    <>
      <H sub={isWeb() ? 'Keys you enter here are encrypted on the JARVIS server, shared with your Mac when it is signed in, and never sent back to a browser.' : 'Intelligence, voice and transcription are independent — each has its own provider and its own verified status. Keys are encrypted with the macOS Keychain and never leave the main process. When you are signed in to your JARVIS account they are also shared, encrypted, with your account.'}>AI Providers</H>
      <h4 className="hud-label mb-3">Intelligence</h4>
      <ProviderStatusCard />
      <Row label="AI provider">
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
          {PROVIDERS.filter((p) => !isWeb() || p.id !== 'custom').map((p) => (
            <button key={p.id} onClick={() => updateSettings({ provider: p.id })} className={`rounded-sm border p-3 text-left transition ${s.provider === p.id ? 'border-[rgba(var(--accent-rgb),0.7)] bg-accent-soft' : 'border-white/10 hover:border-white/25'}`}>
              <div className="text-[14px] text-ink">{p.label}</div>
              <div className="text-[11.5px] text-muted">{p.sub}</div>
            </button>
          ))}
        </div>
      </Row>
      {s.provider === 'groq' && (
        <>
          <Row label="GroqCloud API key" hint="Required. Also powers fast speech recognition.">
            <SecretField name="groq" placeholder="gsk_…" help={<>Create one at {ext('https://console.groq.com/keys', 'console.groq.com/keys')} (free tier available; rate limits apply — JARVIS retries automatically with backoff).</>} />
          </Row>
          <Row label="Model" hint="Must support tool calling. Click ↻ to list the models available to your key.">
            <ModelPicker value={s.groqModel} onChange={(v) => updateSettings({ groqModel: v })} placeholder="openai/gpt-oss-120b" suggestions={['openai/gpt-oss-120b', 'llama-3.3-70b-versatile', 'openai/gpt-oss-20b']} />
          </Row>
          <Row label="Utility model" hint="Fast model for summaries and memory extraction.">
            <ModelPicker value={s.groqUtilityModel} onChange={(v) => updateSettings({ groqUtilityModel: v })} placeholder="openai/gpt-oss-20b" suggestions={['openai/gpt-oss-20b', 'openai/gpt-oss-120b']} />
          </Row>
        </>
      )}
      {s.provider === 'anthropic' && (
        <>
          <Row label="API key" hint="Required.">
            <SecretField name="anthropic" placeholder="sk-ant-…" help={<>Create one at {ext('https://console.anthropic.com/settings/keys', 'console.anthropic.com')} → API Keys. Usage is billed to your Anthropic account (add credit under Billing).</>} />
          </Row>
          <Row label="Model" hint="Main conversational model.">
            <ModelPicker value={s.anthropicModel} onChange={(v) => updateSettings({ anthropicModel: v })} placeholder="claude-opus-5-5" suggestions={['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']} />
          </Row>
          <Row label="Utility model" hint="Summaries and memory extraction (fast and inexpensive).">
            <ModelPicker value={s.utilityModel} onChange={(v) => updateSettings({ utilityModel: v })} placeholder="claude-haiku-5-5" suggestions={['claude-haiku-5-5', 'claude-sonnet-5-5']} />
          </Row>
          <Row label="Default effort" hint="How long JARVIS thinks. Voice mode always uses low; Intelligence mode always uses high.">
            <Seg value={s.effort} options={[{ id: 'low', label: 'Low' }, { id: 'medium', label: 'Medium' }, { id: 'high', label: 'High' }]} onChange={(v) => updateSettings({ effort: v })} />
          </Row>
        </>
      )}
      {s.provider === 'openai' && (
        <>
          <Row label="API key" hint="Required.">
            <SecretField name="openai" placeholder="sk-…" help={<>Create one at {ext('https://platform.openai.com/api-keys', 'platform.openai.com')}. This key also enables OpenAI voices and cloud transcription.</>} />
          </Row>
          <Row label="Model" hint="Click ↻ after saving the key to list the models your account can use. Must support tool calling.">
            <ModelPicker value={s.openaiModel} onChange={(v) => updateSettings({ openaiModel: v })} placeholder="Choose a model" />
          </Row>
        </>
      )}
      {s.provider === 'custom' && (
        <>
          <Row label="Base URL" hint={<>Ollama <code className="data">http://localhost:11434/v1</code> · OpenRouter <code className="data">https://openrouter.ai/api/v1</code> · LM Studio <code className="data">http://localhost:1234/v1</code></>}>
            <input className="hud-input data w-[26rem] text-[13px]" defaultValue={s.customBaseUrl} onBlur={(e) => e.target.value.trim() !== s.customBaseUrl && updateSettings({ customBaseUrl: e.target.value.trim() })} />
          </Row>
          <Row label="API key" hint="Leave empty for local servers.">
            <SecretField name="custom" placeholder="optional" help="Stored encrypted like the others." />
          </Row>
          <Row label="Model" hint="Must support tool / function calling (e.g. qwen2.5, llama3.1).">
            <ModelPicker value={s.customModel} onChange={(v) => updateSettings({ customModel: v })} placeholder="e.g. qwen2.5:7b" />
          </Row>
        </>
      )}

      {!isWeb() && (
        <>
      <Sub>Voice (speech synthesis)</Sub>
      <ServiceCard title="Voice" st={services?.tts} onTest={() => call('voice.testTts')} testLabel="Test & speak" />
      <Row label="Voice provider" hint="The JARVIS Original Voice is generated on this Mac. Configure it in Settings → Voice.">
        <Seg value={s.voice.tts} options={[{ id: 'jarvis', label: 'JARVIS voice' }, { id: 'macsay', label: 'macOS (on-device)' }, { id: 'openai', label: 'OpenAI' }, { id: 'elevenlabs', label: 'ElevenLabs' }]} onChange={(v) => updateSettings({ voice: { ...s.voice, tts: v } })} />
      </Row>

      <Sub>Transcription (speech recognition)</Sub>
      <ServiceCard title="Transcription" st={services?.stt} onTest={() => call('voice.testStt')} />
      <Row label="Transcription provider" hint="The wake word is always verified on-device; this engine transcribes your requests. Cloud engines fall back to on-device Whisper if unavailable.">
        <Seg value={s.voice.stt} options={[{ id: 'groq', label: 'Groq Whisper' }, { id: 'local', label: 'On-device Whisper' }, { id: 'openai', label: 'OpenAI' }]} onChange={(v) => updateSettings({ voice: { ...s.voice, stt: v } })} />
      </Row>
      {s.voice.stt === 'groq' && (
        <Row label="Groq speech model" hint="Uses your GroqCloud key above.">
          <select className="hud-input w-80" value={s.voice.groqSttModel} onChange={(e) => updateSettings({ voice: { ...s.voice, groqSttModel: e.target.value } })}>
            <option value="whisper-large-v3-turbo">whisper-large-v3-turbo (fast)</option>
            <option value="whisper-large-v3">whisper-large-v3 (most accurate)</option>
          </select>
        </Row>
      )}
        </>
      )}
    </>
  )
}

// ---------- JARVIS Voice Engine ----------

const PROFILE_SAMPLES: { id: VoiceProfileId; label: string }[] = [
  { id: 'conversation', label: 'Conversation' },
  { id: 'briefing', label: 'System briefing' },
  { id: 'critical', label: 'Notification' },
  { id: 'casual', label: 'Casual' },
  { id: 'research', label: 'Research' }
]

function JarvisVoiceSettings({ s }: { s: S }) {
  const services = useStore((st) => st.services)
  const [e, setE] = useState<VoiceEngineView | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [prons, setProns] = useState<PronunciationView[]>([])
  const [term, setTerm] = useState('')
  const [say, setSay] = useState('')
  const [ipa, setIpa] = useState('')
  const [cat, setCat] = useState<PronunciationView['category']>('name')
  const [probe, setProbe] = useState('')
  const [probed, setProbed] = useState<{ spoken: string; phonemes: string } | null>(null)
  const load = () => void call('voice.engine').then(setE, () => undefined)
  useEffect(() => {
    load()
    void call('voice.pronunciations').then(setProns, () => undefined)
    const off = window.jarvis.on((ev) => ev.type === 'data-changed' && ev.entity === 'settings' && load())
    const t = setInterval(() => e?.downloading && load(), 700)
    return () => (off(), clearInterval(t))
  }, [e?.downloading])
  if (!e) return null
  const cfg = { ...e.settings, ...s.voice.engine }
  const setCfg = (patch: Partial<S['voice']['engine']>) => updateSettings({ voice: { ...s.voice, engine: { ...cfg, ...patch } } })
  const installed = e.installed[cfg.quality]
  const mb = (b: number) => `${Math.round(b / 1e6)} MB`
  const test = async (profile: VoiceProfileId) => {
    setBusy(profile)
    try {
      const r = await call('voice.testEngine', profile)
      toast(`Generated in ${(r.ms / 1000).toFixed(2)} s on this Mac`, 'info')
      load()
    } catch (err) {
      toast(errText(err), 'error')
    } finally {
      setBusy(null)
    }
  }
  return (
    <>
      <Sub>JARVIS voice</Sub>
      <div className="mb-3 rounded-sm border border-[rgba(var(--accent-rgb),0.25)] bg-[rgba(var(--accent-rgb),0.04)] px-4 py-3" data-testid="voice-identity">
        <div className="flex flex-wrap items-baseline gap-3">
          <span className="font-display text-[13px] tracking-[0.2em] text-ink uppercase">{e.identity.name}</span>
          <span className="text-[12px] text-accent">{e.identity.direction}</span>
          <span className={`ml-auto font-display text-[10px] tracking-[0.16em] uppercase ${installed ? 'text-ok' : 'text-amber'}`}>{installed ? (e.active ? 'Active · on this Mac' : 'Installed') : 'Not installed'}</span>
        </div>
        <ul className="mt-1.5 grid gap-x-6 text-[12.5px] text-muted sm:grid-cols-2">
          {e.identity.description.map((d) => (
            <li key={d}>· {d}</li>
          ))}
        </ul>
        <div className="mt-1.5 text-[11px] text-faint">An original voice blended from Kokoro-82M’s British voices (Apache-2.0), generated entirely on this Mac. It imitates no actor or existing character.</div>
      </div>
      <ServiceCard title="Voice" st={s.voice.tts === 'jarvis' ? services?.tts : undefined} onTest={() => call('voice.testTts')} testLabel="Check engine" />
      {!installed && (
        <Row label="Install" hint={`One-time download from Hugging Face, checked against published checksums. ${cfg.quality === 'high' ? 'High quality uses the full-precision model.' : 'Standard quality uses the compact model.'}`}>
          <div className="flex items-center gap-3" data-testid="voice-install">
            <button className="hud-btn primary" disabled={e.downloading} onClick={() => (setBusy('install'), void call('voice.installEngine', cfg.quality).then(() => (toast('JARVIS voice installed', 'info'), load()), (err) => toast(errText(err), 'error')).finally(() => setBusy(null)))}>
              {e.downloading ? <Loader2 size={13} className="animate-spin" /> : null} Install voice ({mb(e.missingBytes[cfg.quality])})
            </button>
            {e.progress && <span className="data text-[12px] text-muted">{Math.round((e.progress.done / Math.max(1, e.progress.total)) * 100)}% · {e.progress.file}</span>}
          </div>
        </Row>
      )}
      {s.voice.tts !== 'jarvis' && (
        <div className="mb-4 flex items-center gap-3 text-[13px] text-muted">
          The JARVIS voice is not the active voice.
          <button className="hud-btn primary" onClick={() => updateSettings({ voice: { ...s.voice, tts: 'jarvis' } })}>
            Use the JARVIS voice
          </button>
        </div>
      )}
      <Row label="Test voice" hint="Generated now by the production engine with your settings (not a recording).">
        <div className="flex flex-wrap gap-2" data-testid="voice-tests">
          <button className="hud-btn primary" disabled={!installed || !!busy} onClick={() => void test(cfg.profile)} data-testid="voice-test">
            {busy === cfg.profile ? <Loader2 size={13} className="animate-spin" /> : <Play size={12} />} TEST VOICE
          </button>
          {PROFILE_SAMPLES.map((p) => (
            <button key={p.id} className="hud-btn" disabled={!installed || !!busy} onClick={() => void test(p.id)} data-testid={`voice-sample-${p.id}`}>
              {busy === p.id ? <Loader2 size={12} className="animate-spin" /> : null} {p.label}
            </button>
          ))}
        </div>
      </Row>
      <Row label="Speaking speed">
        <div className="flex items-center gap-3 pt-1.5">
          <input type="range" min={0.8} max={1.25} step={0.01} value={cfg.speed} onChange={(ev) => setCfg({ speed: Number(ev.target.value) })} className="w-64 accent-[var(--accent)]" />
          <span className="data text-[13px]">{cfg.speed.toFixed(2)}×</span>
        </div>
      </Row>
      <Row label="Pitch" hint="Small adjustments keep the voice natural; larger shifts sound processed.">
        <div className="flex items-center gap-3 pt-1.5">
          <input type="range" min={-2} max={2} step={0.25} value={cfg.pitch} onChange={(ev) => setCfg({ pitch: Number(ev.target.value) })} className="w-64 accent-[var(--accent)]" />
          <span className="data text-[13px]">{cfg.pitch > 0 ? '+' : ''}{cfg.pitch} semitones</span>
        </div>
      </Row>
      <Row label="Character" hint="How much of the subtle synthetic precision to add on top of the natural voice.">
        <div className="flex items-center gap-3 pt-1.5">
          <input type="range" min={0} max={1} step={0.05} value={cfg.character} onChange={(ev) => setCfg({ character: Number(ev.target.value) })} className="w-64 accent-[var(--accent)]" />
          <span className="data text-[13px]">{Math.round(cfg.character * 100)}%</span>
        </div>
      </Row>
      <Row label="Volume">
        <div className="flex items-center gap-3 pt-1.5">
          <input type="range" min={0.3} max={1.3} step={0.05} value={cfg.volume} onChange={(ev) => setCfg({ volume: Number(ev.target.value) })} className="w-64 accent-[var(--accent)]" />
          <span className="data text-[13px]">{Math.round(cfg.volume * 100)}%</span>
        </div>
      </Row>
      <Row label="Default delivery" hint="Briefings and notifications use their own delivery automatically.">
        <Seg value={cfg.profile} options={PROFILE_SAMPLES.map((p) => ({ id: p.id, label: p.label }))} onChange={(v) => setCfg({ profile: v as VoiceProfileId })} />
      </Row>
      <Row label="Quality" hint={`Standard: compact model, about 7× faster than real time on this Mac. High: full-precision model (≈${mb(325532232)}), about half the speed.`}>
        <Seg value={cfg.quality} options={[{ id: 'standard', label: 'Standard' }, { id: 'high', label: 'High' }]} onChange={(v) => setCfg({ quality: v as 'standard' | 'high' })} />
      </Row>
      <Row label="Measurements" hint="From the most recent real generation on this Mac.">
        <div className="data text-[12.5px] text-muted" data-testid="voice-stats">
          {e.stats.lastLatencyMs !== null ? `${e.stats.lastLatencyMs} ms for ${e.stats.lastAudioS} s of speech (real-time factor ${e.stats.lastRtf})` : 'No generation yet'} · model {e.stats.loaded ? 'loaded' : 'not loaded'}
          {e.stats.loadMs ? ` (${e.stats.loadMs} ms to load)` : ''} · {e.stats.cacheHits} cached · JARVIS {e.stats.rssMB} MB
          {e.stats.lastError && <div className="text-crimson">{e.stats.lastError}</div>}
        </div>
      </Row>
      <Sub>Pronunciation</Sub>
      <Row label="Custom pronunciations" hint="Names, companies, players and terms. Give a respelling (shiv-awn) or IPA (mˈɪtʃkɒf). Used everywhere JARVIS speaks.">
        <div className="flex flex-wrap gap-2" data-testid="voice-pron-form">
          <input className="hud-input w-40" placeholder="Term" value={term} onChange={(ev) => setTerm(ev.target.value)} />
          <input className="hud-input w-40" placeholder="Say it like…" value={say} onChange={(ev) => setSay(ev.target.value)} />
          <input className="hud-input data w-40" placeholder="…or IPA" value={ipa} onChange={(ev) => setIpa(ev.target.value)} />
          <select className="hud-input w-32" value={cat} onChange={(ev) => setCat(ev.target.value as PronunciationView['category'])}>
            {['name', 'company', 'hockey', 'ticker', 'technical', 'science', 'acronym', 'other'].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
          <button className="hud-btn primary" disabled={!term.trim() || (!say.trim() && !ipa.trim())} onClick={() => void call('voice.addPronunciation', { term, say: say || null, ipa: ipa || null, category: cat }).then((l) => (setProns(l), setTerm(''), setSay(''), setIpa('')), (err) => toast(errText(err), 'error'))}>
            Add
          </button>
        </div>
        {prons.length > 0 && (
          <div className="mt-2 max-h-48 overflow-y-auto rounded-sm border border-white/10 scroll-thin">
            {prons.map((p) => (
              <div key={p.term} className="flex items-center gap-3 border-b border-white/5 px-3 py-1.5 text-[12.5px]">
                <span className="w-40 truncate text-ink">{p.term}</span>
                <span className="data flex-1 truncate text-muted">{p.ipa ? `/${p.ipa}/` : p.say}</span>
                <span className="text-[11px] text-faint">{p.category}</span>
                <button className="text-faint hover:text-crimson" onClick={() => void call('voice.removePronunciation', p.term).then(setProns)} aria-label={`Remove ${p.term}`}>
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="mt-2 flex gap-2">
          <input className="hud-input flex-1" placeholder="Check how JARVIS will read something (dates, money, tickers, names)…" value={probe} onChange={(ev) => setProbe(ev.target.value)} onKeyDown={(ev) => ev.key === 'Enter' && probe.trim() && void call('voice.previewPronunciation', probe).then(setProbed)} data-testid="voice-probe" />
          <button className="hud-btn" disabled={!probe.trim()} onClick={() => void call('voice.previewPronunciation', probe).then(setProbed)}>
            Check
          </button>
        </div>
        {probed && (
          <div className="mt-1.5 text-[12.5px]" data-testid="voice-probed">
            <div className="text-ink">“{probed.spoken}”</div>
            <div className="data text-[11.5px] text-faint">/{probed.phonemes}/</div>
          </div>
        )}
      </Row>
    </>
  )
}

// ---------- Voice ----------

function Voice({ s }: { s: S }) {
  const voice = useStore((st) => st.voice)
  const secrets = useStore((st) => st.secrets)
  const [voices, setVoices] = useState<{ name: string; locale: string; quality: string }[]>([])
  const [mics, setMics] = useState<{ id: string; label: string }[]>([])
  const [perm, setPerm] = useState<string>('unknown')
  const integ = useStore((st) => st.integrations)
  useEffect(() => {
    void call('voice.voices').then(setVoices)
    void call('voice.micPermission').then(setPerm)
    void listMicrophones().then(setMics).catch(() => undefined)
  }, [voice.micOn])
  const v = s.voice
  const setV = (patch: Partial<S['voice']>) => updateSettings({ voice: { ...v, ...patch } })
  const has = (n: SecretName) => secrets.find((x) => x.name === n)?.configured
  const preview = () => call('voice.speak', 'Good evening. All systems are operating within normal parameters.')
  return (
    <>
      <H sub="Wake word, speech recognition and speech synthesis run on this Mac by default. Audio never leaves the computer unless you choose a cloud engine.">Voice</H>
      <Row label="Microphone access" hint="macOS privacy permission.">
        <div className="flex items-center gap-3 pt-1">
          <span className={`font-display text-[11px] tracking-[0.16em] uppercase ${perm === 'granted' ? 'text-ok' : perm === 'denied' || perm === 'restricted' ? 'text-crimson' : 'text-amber'}`}>{perm === 'not-determined' ? 'Not yet requested' : perm}</span>
          {perm !== 'granted' && (
            <button className="hud-btn" onClick={() => call('app.openPrivacy', 'microphone')}>
              Open System Settings
            </button>
          )}
        </div>
      </Row>
      <Row label="Microphone" hint={voice.error ?? (voice.micOn ? 'Live — streaming to the on-device voice engine.' : 'Off — JARVIS cannot hear you.')}>
        <div className="flex flex-wrap items-center gap-3">
          <button className={`hud-btn ${voice.micOn ? 'danger' : 'primary'}`} onClick={() => call(voice.micOn ? 'voice.stop' : 'voice.start').catch((e) => toast(errText(e), 'error'))}>
            {voice.micOn ? 'Turn off' : 'Turn on'}
          </button>
          <Toggle value={s.micOnLaunch} onChange={(x) => updateSettings({ micOnLaunch: x })} label="On when JARVIS starts" />
        </div>
        <select className="hud-input mt-2 w-80" value={v.micDeviceId} onChange={(e) => setV({ micDeviceId: e.target.value })}>
          <option value="">System default</option>
          {mics.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
        {mics.length === 0 && <div className="mt-1 text-[12px] text-muted">Device names appear after microphone access is granted.</div>}
      </Row>
      <Row label="Wake word" hint={'“Hey JARVIS” via openWakeWord, then confirmed by Whisper so sound-alikes (“Hey Travis”) are rejected.'}>
        <Toggle value={v.wakeWordEnabled} onChange={(x) => setV({ wakeWordEnabled: x })} label={`Enabled · engine ${integ?.wakeWord ?? '…'}`} />
      </Row>
      <Row label="Wake sensitivity" hint="Lower = triggers more easily. Verification keeps false wakes low either way.">
        <div className="flex items-center gap-3 pt-1.5">
          <input type="range" min={0.2} max={0.9} step={0.05} value={v.wakeThreshold} onChange={(e) => setV({ wakeThreshold: Number(e.target.value) })} className="w-64 accent-[var(--accent)]" />
          <span className="data text-[13px]">{v.wakeThreshold.toFixed(2)}</span>
        </div>
      </Row>
      <Row label="Continuous conversation">
        <Toggle value={v.continuous} onChange={(x) => setV({ continuous: x })} label="After replying, keep listening for a follow-up without the wake word" />
      </Row>
      <Row label="Automatic speech">
        <Toggle value={v.autoSpeak} onChange={(x) => setV({ autoSpeak: x })} label="Speak JARVIS's replies aloud automatically" />
      </Row>
      <Row label="Speak typed replies">
        <Toggle value={v.speakResponses} onChange={(x) => setV({ speakResponses: x })} label="Also speak replies to typed messages (spoken requests are always answered aloud)" />
      </Row>
      <JarvisVoiceSettings s={s} />
      <Sub>Speech recognition</Sub>
      <Row label="Engine">
        <select className="hud-input w-80" value={v.stt} onChange={(e) => setV({ stt: e.target.value as S['voice']['stt'] })}>
          <option value="groq" disabled={!has('groq')}>Groq Whisper (fast, cloud) {has('groq') ? '' : '(needs GroqCloud key)'}</option>
          <option value="local">On-device Whisper (private)</option>
          <option value="openai" disabled={!has('openai')}>OpenAI transcription {has('openai') ? '' : '(needs OpenAI key)'}</option>
        </select>
      </Row>
      {(
        <Row label="On-device accuracy" hint={`Measured on this Mac (synthesized speech with background noise).${v.stt === 'local' ? '' : ' Used for wake-word verification and as the fallback.'}`}>
          <select className="hud-input w-80" value={v.whisperModel} onChange={(e) => setV({ whisperModel: e.target.value as WhisperModel })}>
            <option value="base.en">Fast — base.en (~0.1 s, 15% errors in noise)</option>
            <option value="small.en">Balanced — small.en (~0.3 s, 5% errors) · default</option>
            <option value="large-v3-turbo-q5_0">Maximum — large-v3-turbo (~1.5 s, 5% errors)</option>
          </select>
          {integ?.stt === 'missing-model' && <div className="mt-1 text-[12px] text-amber">This model isn't downloaded. Run <code className="data">npm run models{v.whisperModel.startsWith('large') ? ' -- --max' : ''}</code>.</div>}
        </Row>
      )}
      <Sub>Speech synthesis</Sub>
      <Row label="Engine">
        <select className="hud-input w-80" value={v.tts} onChange={(e) => setV({ tts: e.target.value as S['voice']['tts'] })}>
          <option value="jarvis">JARVIS Original Voice (on-device)</option>
          <option value="macsay">macOS voices (on-device)</option>
          <option value="openai" disabled={!has('openai')}>OpenAI voices {has('openai') ? '' : '(needs OpenAI key)'}</option>
          <option value="elevenlabs" disabled={!has('elevenlabs')}>ElevenLabs {has('elevenlabs') ? '' : '(needs ElevenLabs key)'}</option>
        </select>
      </Row>
      {(v.tts === 'macsay' || v.tts === 'jarvis') && (
        <Row label={v.tts === 'macsay' ? 'Voice' : 'Fallback voice'} hint={<>{v.tts === 'jarvis' ? 'Used until the JARVIS voice is installed, or if it fails. ' : ''}For a far more natural voice, download an <b>Enhanced</b> or <b>Premium</b> English voice in System Settings → Accessibility → Spoken Content → System Voice → Manage Voices, then pick it here.</>}>
          <div className="flex gap-2">
            <select className="hud-input w-80" value={v.macVoice} onChange={(e) => setV({ macVoice: e.target.value })}>
              {voices.map((x) => (
                <option key={x.name} value={x.name}>
                  {x.name} · {x.locale}
                  {x.quality !== 'standard' ? ` · ${x.quality}` : ''}
                </option>
              ))}
            </select>
            <button className="hud-btn" onClick={preview}>
              Preview
            </button>
          </div>
        </Row>
      )}
      {v.tts === 'openai' && (
        <Row label="Voice">
          <div className="flex gap-2">
            <select className="hud-input w-80" value={v.openaiVoice} onChange={(e) => setV({ openaiVoice: e.target.value })}>
              {['onyx', 'echo', 'fable', 'ash', 'sage', 'alloy', 'ballad', 'coral', 'verse'].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
            <button className="hud-btn" onClick={preview}>
              Preview
            </button>
          </div>
        </Row>
      )}
      <Row label="ElevenLabs" hint="Optional premium voice.">
        <SecretField name="elevenlabs" placeholder="ElevenLabs API key" help={<>Keys at {ext('https://elevenlabs.io/app/settings/api-keys', 'elevenlabs.io')}. Then paste a voice ID below.</>} />
        <input className="hud-input data mt-2 w-80 text-[13px]" placeholder="Voice ID" defaultValue={v.elevenVoiceId} onBlur={(e) => setV({ elevenVoiceId: e.target.value.trim() })} />
      </Row>
      <Row label="macOS speaking speed" hint="Words per minute (macOS voice); scaled for OpenAI.">
        <div className="flex items-center gap-3 pt-1.5">
          <input type="range" min={130} max={260} step={5} value={v.rate} onChange={(e) => setV({ rate: Number(e.target.value) })} className="w-64 accent-[var(--accent)]" />
          <span className="data text-[13px]">{v.rate} wpm</span>
        </div>
      </Row>
    </>
  )
}

// ---------- System ----------

const CATEGORY_LABEL: Record<string, string> = { memory: 'Memory', productivity: 'Tasks & notes', information: 'Information & research', calendar: 'Calendar & reminders', desktop: 'Desktop control', files: 'Files', system: 'System' }

function System({ s }: { s: S }) {
  const tools = useStore((st) => st.tools)
  const integ = useStore((st) => st.integrations)
  const { places } = usePlaces()
  const [feeds, setFeeds] = useState(s.newsFeeds.join('\n'))
  const [script, setScript] = useState({ name: '', command: '', cwd: '', description: '' })
  const setPerm = (name: string, mode: PermissionMode) => updateSettings({ permissions: { ...s.permissions, [name]: mode } })
  const grouped = Object.entries(
    tools.reduce<Record<string, typeof tools>>((acc, t) => {
      ;(acc[t.category] ??= []).push(t)
      return acc
    }, {})
  )
  const RISK = { safe: 'text-ok border-ok/40', confirm: 'text-amber border-amber/40', 'always-confirm': 'text-crimson border-crimson/40' }
  const n = s.notifications
  return (
    <>
      <H sub="Permissions, integrations, desktop access and notifications.">System</H>

      <Sub>Integrations</Sub>
      <Row label="Web research" hint="Tavily powers search, research, news and page reading.">
        <SecretField name="tavily" placeholder="tvly-…" help={<>Free tier (1,000 searches/month) at {ext('https://app.tavily.com', 'app.tavily.com')}.</>} />
      </Row>
      <Row label="Apple Calendar & Reminders" hint="Native macOS Calendar and Reminders (any iCloud, Google or Exchange account added in System Settings → Internet Accounts). Separate from the Google Calendar connection below.">
        <div className="grid gap-2 xl:grid-cols-2">
          <MacAccessCard which="calendar" />
          <MacAccessCard which="reminders" />
        </div>
      </Row>
      <Row label="Locations" hint="Saved cities for weather (Open-Meteo, no key). Home also sets local time for your calendar and briefing.">
        <div className="w-[28rem] max-w-full" data-testid="saved-places">
          {places.map((p) => (
            <div key={p.key} className="flex items-center gap-2 border-b border-white/[0.06] py-1.5 text-[13.5px]">
              <span className="min-w-0 truncate text-ink">{p.place.name}</span>
              <span className="ml-auto" />
              {p.home ? (
                <span className="text-[11.5px] text-accent">Home</span>
              ) : (
                <>
                  <button className="hud-btn !py-0.5 !text-[11px]" onClick={() => void makeHome(p.place)}>Make home</button>
                  <button className="text-faint hover:text-ink" aria-label={`Remove ${p.place.name}`} onClick={() => void removePlace(p.key)}><X size={13} /></button>
                </>
              )}
            </div>
          ))}
          <div className="mt-2"><PlaceSearch /></div>
        </div>
      </Row>
      <Row label="News feeds" hint="RSS/Atom URLs, one per line.">
        <textarea className="hud-input data h-24 w-full text-[12.5px]" value={feeds} onChange={(e) => setFeeds(e.target.value)} onBlur={() => updateSettings({ newsFeeds: feeds.split('\n').map((x) => x.trim()).filter(Boolean) })} />
      </Row>

      <GoogleSection s={s} />

      <Sub>Desktop access</Sub>
      <Row label="Development environment" hint={'Used by “Open my development environment”.'}>
        <div className="flex gap-2">
          <input className="hud-input w-44" defaultValue={s.devEnv.app} onBlur={(e) => updateSettings({ devEnv: { ...s.devEnv, app: e.target.value.trim() } })} placeholder="Editor, e.g. Cursor" />
          <input className="hud-input data flex-1 text-[12.5px]" readOnly value={s.devEnv.path} placeholder="Project folder" />
          <button className="hud-btn" onClick={async () => { const p = await call('app.pickFolder'); if (p) await updateSettings({ devEnv: { ...s.devEnv, path: p } }) }}>
            <FolderOpen size={13} />
          </button>
        </div>
      </Row>
      <Row label="Readable folders" hint="JARVIS can read, list and search here without asking. Elsewhere it must ask. New documents go to ~/Documents/JARVIS.">
        {s.allowedFolders.length === 0 && <div className="pt-2 text-[13.5px] text-muted">None — every file read asks first.</div>}
        {s.allowedFolders.map((f) => (
          <div key={f} className="flex items-center gap-2 py-1">
            <span className="data flex-1 text-[12.5px]">{f}</span>
            <button className="text-faint hover:text-crimson" onClick={() => updateSettings({ allowedFolders: s.allowedFolders.filter((x) => x !== f) })}>
              <Trash2 size={13} />
            </button>
          </div>
        ))}
        <button className="hud-btn mt-2" onClick={async () => { const p = await call('app.pickFolder'); if (p && !s.allowedFolders.includes(p)) await updateSettings({ allowedFolders: [...s.allowedFolders, p] }) }}>
          Add folder
        </button>
      </Row>
      <Row label="Scripts" hint="Commands JARVIS may run by name in Command mode (it still asks first unless you allow run_script below).">
        {s.scripts.map((x) => (
          <div key={x.name} className="flex items-center gap-2 py-1 text-[13px]">
            <span className="w-28 truncate text-ink">{x.name}</span>
            <code className="data flex-1 truncate text-[12px] text-muted">{x.command}</code>
            <button className="text-faint hover:text-crimson" onClick={() => updateSettings({ scripts: s.scripts.filter((y) => y.name !== x.name) })}>
              <Trash2 size={13} />
            </button>
          </div>
        ))}
        <div className="mt-2 grid grid-cols-[120px_1fr] gap-1.5">
          <input className="hud-input !py-1.5 text-sm" placeholder="Name" value={script.name} onChange={(e) => setScript({ ...script, name: e.target.value })} />
          <input className="hud-input data !py-1.5 text-[12.5px]" placeholder="Command, e.g. npm test" value={script.command} onChange={(e) => setScript({ ...script, command: e.target.value })} />
          <input className="hud-input !py-1.5 text-sm" placeholder="Description" value={script.description} onChange={(e) => setScript({ ...script, description: e.target.value })} />
          <div className="flex gap-1.5">
            <input className="hud-input data flex-1 !py-1.5 text-[12.5px]" placeholder="Working folder (optional)" value={script.cwd} onChange={(e) => setScript({ ...script, cwd: e.target.value })} />
            <button
              className="hud-btn primary"
              disabled={!script.name.trim() || !script.command.trim()}
              onClick={async () => {
                await updateSettings({ scripts: [...s.scripts.filter((y) => y.name !== script.name.trim()), { ...script, name: script.name.trim() }] })
                setScript({ name: '', command: '', cwd: '', description: '' })
              }}
            >
              <Plus size={13} />
            </button>
          </div>
        </div>
      </Row>

      <Sub>Permissions</Sub>
      <p className="-mt-1 mb-3 text-[12.5px] text-muted">
        Every action is recorded in Activity. “Always ask” capabilities (terminal, moving or trashing files) can be disabled but never set to run silently. Terminal, scripts and file moves are only offered to JARVIS in Command mode.
      </p>
      {grouped.map(([cat, list]) => (
        <div key={cat} className="mb-4">
          <div className="hud-label-sm mb-1.5">{CATEGORY_LABEL[cat] ?? cat}</div>
          <table className="w-full text-[13.5px]">
            <tbody>
              {list.map((t) => (
                <tr key={t.name} className="border-t border-white/[0.04]">
                  <td className="py-1.5 pr-3">
                    <div className="data text-[12.5px] text-ink">
                      {t.name} {t.modes && <span className="chip ml-1 text-amber">command mode</span>}
                    </div>
                    <div className="text-[12px] text-muted">{t.description}</div>
                  </td>
                  <td className="w-28 pr-3">
                    <span className={`rounded-sm border px-1.5 py-0.5 font-display text-[8.5px] tracking-[0.14em] uppercase ${RISK[t.risk]}`}>{t.risk === 'always-confirm' ? 'always ask' : t.risk}</span>
                  </td>
                  <td className="w-32">
                    <select className="hud-input w-full !py-1 text-[13px]" value={t.mode} onChange={(e) => setPerm(t.name, e.target.value as PermissionMode)}>
                      {t.risk !== 'always-confirm' && <option value="auto">Allow</option>}
                      <option value="ask">Ask first</option>
                      <option value="deny">Disable</option>
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}

      <Sub>Notifications</Sub>
      <Row label="Desktop notifications">
        <div className="space-y-1">
          <Toggle value={n.taskDue} onChange={(x) => updateSettings({ notifications: { ...n, taskDue: x } })} label="Tasks due within 15 minutes or overdue" />
          <Toggle value={n.lowBattery} onChange={(x) => updateSettings({ notifications: { ...n, lowBattery: x } })} label="Battery at 15% or below" />
          <Toggle value={n.replyWhenHidden} onChange={(x) => updateSettings({ notifications: { ...n, replyWhenHidden: x } })} label="JARVIS replies while the window is in the background" />
          <Toggle value={n.failedActions} onChange={(x) => updateSettings({ notifications: { ...n, failedActions: x } })} label="An action fails" />
        </div>
      </Row>
      <Row label="Global shortcut" hint={<>Summons JARVIS and starts listening from any app, e.g. <code className="data">Alt+Space</code>.</>}>
        <input className="hud-input data w-72" defaultValue={s.hotkey} onBlur={(e) => e.target.value !== s.hotkey && updateSettings({ hotkey: e.target.value })} />
      </Row>
      <Row label="Launch at login" hint="Applies to the installed app.">
        <Toggle value={s.launchAtLogin} onChange={(x) => updateSettings({ launchAtLogin: x })} />
      </Row>
    </>
  )
}

// ---------- Google / Gmail ----------

const SCOPE_NAMES: Record<string, string> = { 'gmail.readonly': 'read mail', 'gmail.compose': 'drafts & send', 'calendar.calendarlist.readonly': 'calendar list', 'calendar.events': 'read & edit events' }

function GoogleServiceCard({ service, st }: { service: 'gmail' | 'calendar'; st: GoogleStatus | null }) {
  const [busy, setBusy] = useState(false)
  const label = service === 'gmail' ? 'Gmail' : 'Google Calendar'
  const scopes = service === 'gmail' ? 'read & search mail, create drafts, send only with your approval' : 'see your calendar list, read, create and edit events'
  const connect = async () => {
    setBusy(true)
    try {
      const res = await call('google.connect', service)
      toast(res.message ?? `${label} connected${res.email ? ` as ${res.email}` : ''}.`)
      void load.google()
      if (service === 'calendar') void load.calendar()
    } catch (e) {
      toast(errText(e), 'error')
      void load.google()
    } finally {
      setBusy(false)
    }
  }
  const connected = !!st?.connected
  const tone = connected ? 'border-ok/40 bg-ok/5' : st?.state === 'error' ? 'border-crimson/40 bg-crimson/5' : st?.state === 'connecting' ? 'border-amber/40 bg-amber/5' : 'border-white/10'
  return (
    <div className={`mb-3 rounded-sm border p-3.5 ${tone}`} data-testid={`google-${service}`}>
      <div className="flex items-center gap-3">
        {connected ? <CheckCircle2 size={20} className="text-ok" /> : st?.state === 'connecting' || busy ? <Loader2 size={20} className="animate-spin text-amber" /> : <XCircle size={20} className={st?.state === 'error' ? 'text-crimson' : 'text-faint'} />}
        <div className="min-w-0 flex-1">
          <div className="font-display text-[11px] tracking-[0.18em] text-ink uppercase">
            {label} · {connected ? `connected${st?.email ? ` as ${st.email}` : ''}` : busy || st?.state === 'connecting' ? 'waiting for browser' : (st?.state ?? '…')}
          </div>
          <div className={`text-[12.5px] ${st?.missingScopes.length ? 'text-amber' : 'text-muted'}`}>{st?.message ?? (connected ? `Permissions: ${scopes}. Tokens refresh automatically.` : `Permissions requested: ${scopes}.`)}</div>
          {connected && (
            <div className="mt-1.5 flex flex-wrap gap-1" aria-label="Granted permissions">
              {[...(st?.scopes ?? []).filter((x) => SCOPE_NAMES[x.split('/').pop()!]), ...(st?.missingScopes ?? [])].map((x) => {
                const missing = st?.missingScopes.includes(x)
                return (
                  <span key={x} className={`rounded-sm border px-1.5 py-px text-[10.5px] ${missing ? 'border-amber/40 text-amber' : 'border-ok/30 text-ok'}`} title={x}>
                    {missing ? '✗' : '✓'} {SCOPE_NAMES[x.split('/').pop()!] ?? x.split('/').pop()}
                  </span>
                )
              })}
            </div>
          )}
        </div>
        {connected && !busy && (
          <button className={`hud-btn ${st?.missingScopes.length ? 'primary' : ''}`} onClick={connect} title="Run Google sign-in again (to grant missing permissions, switch account or renew access)">
            Reconnect
          </button>
        )}
        {connected ? (
          <button
            className="hud-btn danger"
            onClick={async () => {
              if (!confirm(`Disconnect ${label}?`)) return
              const res = await call('google.disconnect', service)
              toast(res.message ?? `${label} disconnected.`)
              void load.google()
              if (service === 'calendar') void load.calendar()
            }}
          >
            Disconnect
          </button>
        ) : busy || st?.state === 'connecting' ? (
          <button className="hud-btn" onClick={() => call('google.cancel', service).then(() => load.google())}>
            Cancel
          </button>
        ) : (
          <button className="hud-btn primary" onClick={connect}>
            Connect {label}
          </button>
        )}
      </div>
    </div>
  )
}

function GoogleSection({ s }: { s: S }) {
  const gmail = useStore((st) => st.google)
  const gcal = useStore((st) => st.googleCalendar)
  const secretStored = useStore((st) => st.secrets.find((x) => x.name === 'google_client_secret')?.configured)
  const [clientId, setClientId] = useState(s.google.clientId)
  const [secret, setSecret] = useState('')
  const save = async () => {
    const st = await call('google.setClient', clientId, secret)
    setSecret('')
    useStore.setState({ google: st.gmail, googleCalendar: st.calendar })
    await load.settings()
    toast('Google OAuth client saved (secret encrypted). You can connect Gmail and Calendar now.')
  }
  const configured = !!gmail?.clientConfigured
  return (
    <>
      <Sub>Google · Gmail & Calendar</Sub>
      <p className="-mt-1 mb-3 text-[12.5px] text-muted">
        Gmail and Google Calendar connect separately — each asks Google only for its own permissions and can be disconnected on its own. Both use your Google OAuth client below.
      </p>
      {!configured && (
        <div className="banner mb-3 rounded-sm px-3 py-2 text-[12.5px]">
          Step 1: create a Google OAuth client (instructions below) and save its client ID and secret. Step 2: click Connect for Gmail and/or Google Calendar.
        </div>
      )}
      <GoogleServiceCard service="gmail" st={gmail} />
      <GoogleServiceCard service="calendar" st={gcal} />
      <Row label="Schedule source" hint="Where JARVIS reads and creates events.">
        <Seg value={s.calendarSource} options={[{ id: 'auto', label: 'Automatic' }, { id: 'google', label: 'Google Calendar' }, { id: 'macos', label: 'macOS Calendar' }]} onChange={async (v) => (await updateSettings({ calendarSource: v }), void load.calendar())} />
        <div className="mt-1 text-[12px] text-muted">Automatic uses Google Calendar when it's connected, otherwise macOS Calendar.</div>
      </Row>
      <Row label="OAuth client ID" hint="From your own Google Cloud project.">
        <input className="hud-input data w-full text-[12.5px]" placeholder="1234567890-abc.apps.googleusercontent.com" value={clientId} onChange={(e) => setClientId(e.target.value)} />
      </Row>
      <Row label="OAuth client secret" hint="Stored encrypted in the Keychain-backed vault.">
        <div className="flex gap-2">
          <input type="password" autoComplete="off" className="hud-input data flex-1 text-[12.5px]" placeholder={secretStored ? '•••• stored — paste to replace' : 'GOCSPX-…'} value={secret} onChange={(e) => setSecret(e.target.value)} />
          <button className="hud-btn primary" disabled={!clientId.trim() || (!secret.trim() && !secretStored)} onClick={save}>
            Save
          </button>
        </div>
      </Row>
      <details className="mb-4 rounded-sm border border-white/10 p-3 text-[12.5px] leading-relaxed text-muted" open={!configured}>
        <summary className="cursor-pointer text-ink">One-time Google Cloud setup (about 5 minutes)</summary>
        <ol className="mt-2 list-decimal space-y-1 pl-5">
          <li>Open {ext('https://console.cloud.google.com/projectcreate', 'console.cloud.google.com')} and create a project (e.g. “JARVIS”).</li>
          <li>Enable the APIs you want: {ext('https://console.cloud.google.com/apis/library/gmail.googleapis.com', 'Gmail API')} and/or {ext('https://console.cloud.google.com/apis/library/calendar-json.googleapis.com', 'Google Calendar API')}.</li>
          <li>Under <b>Google Auth Platform → Branding</b>, set an app name and your email. <b>Audience</b>: External, publishing status <b>Testing</b>, and add your own Google address as a <b>test user</b>.</li>
          <li>Under <b>Data Access</b>, add the scopes: <code className="data">gmail.readonly</code>, <code className="data">gmail.compose</code>, <code className="data">calendar.calendarlist.readonly</code>, <code className="data">calendar.events</code>.</li>
          <li>Under <b>Clients → Create client</b>, choose application type <b>Desktop app</b>. Copy the client ID and secret above and click Save. No redirect URI needs to be entered — desktop clients accept JARVIS's 127.0.0.1 loopback address automatically.</li>
          <li>Click <b>Connect Gmail</b> and/or <b>Connect Google Calendar</b>, sign in and approve. Google warns the app is unverified — expected for your own private project; choose “Continue”.</li>
        </ol>
        <p className="mt-2">While the project is in “Testing”, Google ends the sign-in after 7 days; JARVIS will show “connect again”. Gmail scopes are “restricted”, so moving to production may require Google's verification — staying in Testing and reconnecting weekly is the simplest option for a private assistant.</p>
      </details>
    </>
  )
}

// ---------- Memory ----------

function MemorySettings({ s }: { s: S }) {
  const stats = useStore((st) => st.memStats)
  const [name, setName] = useState(s.userName)
  const [about, setAbout] = useState(s.profile.about)
  const p = s.profile
  return (
    <>
      <H sub="What JARVIS remembers, for how long, and how it addresses you.">Memory & personalization</H>
      <Row label="Your name">
        <input className="hud-input w-72" value={name} onChange={(e) => setName(e.target.value)} onBlur={() => name !== s.userName && updateSettings({ userName: name })} placeholder="e.g. Alex" />
      </Row>
      <Row label="Form of address" hint='e.g. "sir", "boss", or leave blank for your name.'>
        <input className="hud-input w-72" defaultValue={p.honorific} onBlur={(e) => updateSettings({ profile: { ...p, honorific: e.target.value.trim() } })} />
      </Row>
      <Row label="Response style">
        <Seg value={p.responseStyle} options={[{ id: 'concise', label: 'Concise' }, { id: 'balanced', label: 'Balanced' }, { id: 'detailed', label: 'Detailed' }]} onChange={(v) => updateSettings({ profile: { ...p, responseStyle: v } })} />
      </Row>
      <Row label="Units">
        <Seg value={p.units} options={[{ id: 'metric', label: 'Metric' }, { id: 'imperial', label: 'Imperial' }]} onChange={(v) => updateSettings({ profile: { ...p, units: v } })} />
      </Row>
      <Row label="About you" hint="Background JARVIS should always keep in mind (work, interests, constraints).">
        <textarea className="hud-input h-24 w-full text-[13.5px]" value={about} onChange={(e) => setAbout(e.target.value)} onBlur={() => about !== p.about && updateSettings({ profile: { ...p, about } })} />
      </Row>
      <Sub>Long-term memory</Sub>
      <Row label="Learn automatically" hint="After conversations, JARVIS extracts durable facts you stated (never secrets). You can review every memory.">
        <Toggle value={s.memory.autoExtract} onChange={(x) => updateSettings({ memory: { ...s.memory, autoExtract: x } })} label={`${stats.memories} memories stored`} />
      </Row>
      <Row label="Review personal details" hint="Memories that mention health, finances, addresses, phone numbers or similar wait in Memory → Review until you approve them. Passwords, keys and card numbers are never stored.">
        <Toggle value={s.memory.askBeforeSensitive} onChange={(x) => updateSettings({ memory: { ...s.memory, askBeforeSensitive: x } })} label="Ask before keeping sensitive memories" />
      </Row>
      <Row label="Knowledge graph AI" hint="Every 30 minutes JARVIS can use your AI provider to find people, organisations and ideas in new records and link them. Each call reads up to 6 records. Off keeps the graph built from your records' own links and on-device similarity only.">
        <select aria-label="Knowledge graph AI calls" className="hud-input w-72" value={s.memory.graphAiCalls ?? 4} onChange={(e) => updateSettings({ memory: { ...s.memory, graphAiCalls: Number(e.target.value) } })}>
          <option value={0}>Off</option>
          <option value={1}>1 call per update</option>
          <option value={2}>2 calls per update</option>
          <option value={4}>4 calls per update</option>
          <option value={8}>8 calls per update</option>
          <option value={12}>12 calls per update</option>
        </select>
      </Row>
      <Row label="Manage memories">
        <button className="hud-btn" onClick={() => useStore.setState({ settingsOpen: false, deckTab: 'memory' })}>
          Open memory manager
        </button>
      </Row>
      <Sub>Conversation retention</Sub>
      <Row label="Keep conversations" hint="Older sessions are deleted automatically. Long-term memories, tasks and notes are kept.">
        <select className="hud-input w-72" value={s.memory.retentionDays} onChange={(e) => updateSettings({ memory: { ...s.memory, retentionDays: Number(e.target.value) } })}>
          <option value={0}>Forever</option>
          <option value={7}>7 days</option>
          <option value={30}>30 days</option>
          <option value={90}>90 days</option>
          <option value={365}>1 year</option>
        </select>
        <div className="mt-1 text-[12px] text-muted">
          {stats.conversations} sessions · {stats.messages} messages stored
        </div>
      </Row>
    </>
  )
}

// ---------- Appearance ----------

function Appearance({ s }: { s: S }) {
  const a = s.appearance
  const set = (patch: Partial<S['appearance']>) => updateSettings({ appearance: { ...a, ...patch } })
  return (
    <>
      <H sub="The interface tints to the active mode: Intelligence glows electric blue, Command glows amber.">Appearance</H>
      <Row label="Theme">
        <Seg value={a.theme} options={[{ id: 'arc', label: 'Arc lab' }, { id: 'mark', label: 'Mark armor' }, { id: 'stealth', label: 'Stealth' }]} onChange={(v) => set({ theme: v })} />
      </Row>
      <Row label="Accent">
        <Seg value={a.accent} options={[{ id: 'azure', label: 'Holo blue' }, { id: 'cyan', label: 'Arc cyan' }, { id: 'amber', label: 'Gold titanium' }, { id: 'crimson', label: 'Hot rod red' }]} onChange={(v) => set({ accent: v })} />
      </Row>
      <Row label="Animation intensity" hint="Low renders the core at 30 fps without particles — gentler on battery.">
        <Seg value={a.intensity} options={[{ id: 'low', label: 'Low' }, { id: 'medium', label: 'Medium' }, { id: 'high', label: 'High' }]} onChange={(v) => set({ intensity: v })} />
      </Row>
      <Row label="Reduce motion">
        <Toggle value={a.reduceMotion} onChange={(v) => set({ reduceMotion: v })} label="Slow, calm animations" />
      </Row>
    </>
  )
}

// ---------- About ----------

function UpdateRow() {
  const [u, setU] = useState<UpdateState | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    void call('app.update').then(setU)
  }, [])
  const check = async () => {
    setBusy(true)
    setU(await call('app.update', true).finally(() => setBusy(false)))
  }
  return (
    <Row label="Updates" hint="JARVIS checks the website twice a day. Updating replaces the app; your data, keys and settings are kept.">
      <div className="flex flex-wrap items-center gap-2 pt-1.5 text-[13px]" data-testid="update-status">
        {u?.available && u.url ? (
          <>
            <span className="text-accent">JARVIS {u.latest} is available.</span>
            <button className="hud-btn primary" onClick={() => void call('app.openExternal', u.url!)}>
              Download
            </button>
          </>
        ) : (
          <span className="text-muted">{u?.error ?? (u?.checkedAt ? `Up to date (checked ${new Date(u.checkedAt).toLocaleString()}).` : 'Not checked yet.')}</span>
        )}
        <button className="hud-btn" disabled={busy} onClick={() => void check()}>
          {busy ? 'Checking…' : 'Check now'}
        </button>
      </div>
    </Row>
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
      <UpdateRow />
      <Row label="Data" hint="SQLite: conversations, memories, tasks, notes, reports, activity log. Keys are encrypted separately.">
        <div className="data pt-2 text-[12.5px] break-all">{info?.dataDir}/jarvis.db</div>
      </Row>
      <Row label="Voice models">
        <div className="pt-2 text-[13.5px]">
          Wake word <b>{integ?.wakeWord}</b> · Speech recognition <b>{integ?.stt}</b>
          {(integ?.wakeWord === 'missing-model' || integ?.stt === 'missing-model') && (
            <div className="mt-1 text-amber">
              Run <code className="data">npm run models</code> in the project folder.
            </div>
          )}
        </div>
      </Row>
      <Row label="Credits">
        <div className="pt-2 text-[12.5px] leading-6 text-muted">openWakeWord (Apache-2.0; “hey jarvis” model CC BY-NC-SA 4.0, personal use) · whisper.cpp & Silero VAD (MIT) · Open-Meteo (CC BY 4.0)</div>
      </Row>
    </>
  )
}
