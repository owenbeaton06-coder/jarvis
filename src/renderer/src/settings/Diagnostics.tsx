import { useEffect, useState } from 'react'
import { CheckCircle2, Info, Loader2, Play, XCircle } from 'lucide-react'
import type { DiagnosticsResult, ProviderDiagView } from '@shared/api'
import { call, errText } from '../lib/rpc'
import { toast } from '../state/store'

const CONFIG_LABEL: Record<string, string> = {
  baseUrl: 'Base URL',
  endpoint: 'Endpoint',
  model: 'AI model',
  utilityModel: 'Utility model',
  sttModel: 'Speech-to-text model',
  activeProvider: 'Active AI provider',
  configuredModel: 'Voice model (configured)',
  testModel: 'Voice model (test)',
  voiceId: 'Voice ID',
  voiceName: 'Voice name',
  format: 'Audio format',
  activeVoiceEngine: 'Active voice engine',
  keySource: 'Key source',
  envVarGROQ_API_KEY: 'GROQ_API_KEY env var set',
  envVarFISH_API_KEY: 'FISH_API_KEY env var set',
  keyPresent: 'Key present',
  keyLength: 'Key length',
  keyExpectedPrefix: 'Key has expected prefix (gsk_)',
  keyHasWhitespace: 'Key contains whitespace',
  keyHasQuotes: 'Key contains quotes',
  keyNonAscii: 'Key contains unusual characters',
  keyLooksLikeBearer: 'Key starts with "Bearer"'
}
const BAD_IF_TRUE = new Set(['keyHasWhitespace', 'keyHasQuotes', 'keyNonAscii', 'keyLooksLikeBearer'])

/** Plays the Fish test clip in the renderer and reports whether it decoded and played. */
async function playClip(bytes: Uint8Array): Promise<{ ok: boolean; seconds: number | null; error: string | null }> {
  try {
    const ctx = new AudioContext()
    const buf = await ctx.decodeAudioData(bytes.slice().buffer as ArrayBuffer)
    const src = ctx.createBufferSource()
    src.buffer = buf
    src.connect(ctx.destination)
    await new Promise<void>((res) => {
      src.onended = () => res()
      src.start()
    })
    await ctx.close()
    return { ok: buf.duration > 0.3, seconds: Math.round(buf.duration * 100) / 100, error: null }
  } catch (e) {
    return { ok: false, seconds: null, error: errText(e) }
  }
}

function ProviderCard({ d, title, lastSuccess, extra }: { d: ProviderDiagView; title: string; lastSuccess: string | null; extra?: React.ReactNode }) {
  return (
    <div className={`mb-5 rounded-sm border p-4 ${d.ok ? 'border-ok/40 bg-ok/5' : 'border-crimson/40 bg-crimson/5'}`}>
      <div className="flex items-start gap-3">
        {d.ok ? <CheckCircle2 size={22} className="mt-0.5 text-ok" /> : <XCircle size={22} className="mt-0.5 text-crimson" />}
        <div className="min-w-0 flex-1">
          <div className="font-display text-[12px] tracking-[0.18em] text-ink uppercase">
            {title} · {d.ok ? 'connected' : 'failing'}
          </div>
          <div className="mt-0.5 text-[13px] text-ink/90">{d.summary}</div>
          <div className="mt-1 text-[11.5px] text-muted">
            Tested {new Date(d.ranAt).toLocaleString()} · Last successful test: {lastSuccess ? new Date(lastSuccess).toLocaleString() : 'never'}
          </div>
        </div>
      </div>
      <table className="mt-3 w-full text-[12.5px]">
        <tbody>
          {d.steps.map((s, i) => (
            <tr key={i} className="border-t border-white/5 align-top">
              <td className="w-5 py-1.5">{s.ok ? <CheckCircle2 size={13} className="text-ok" /> : s.info ? <Info size={13} className="text-amber" /> : <XCircle size={13} className="text-crimson" />}</td>
              <td className="w-[44%] py-1.5 pr-3 text-ink">{s.name}</td>
              <td className="data w-20 py-1.5 text-muted">{s.status ? `HTTP ${s.status}` : '—'}</td>
              <td className="data w-16 py-1.5 text-faint">{s.ms != null ? `${s.ms} ms` : ''}</td>
              <td className={`py-1.5 break-words ${s.ok ? 'text-muted' : s.info ? 'text-amber' : 'text-crimson'}`}>{s.detail}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {extra}
      <details className="mt-3">
        <summary className="cursor-pointer text-[12px] text-muted hover:text-accent">Configuration (non-sensitive)</summary>
        <table className="mt-2 w-full text-[12px]">
          <tbody>
            {Object.entries(d.config).map(([k, v]) => (
              <tr key={k} className="border-t border-white/5">
                <td className="w-1/2 py-1 text-muted">{CONFIG_LABEL[k] ?? k}</td>
                <td className={`data py-1 ${BAD_IF_TRUE.has(k) && v === true ? 'text-crimson' : k === 'keyExpectedPrefix' && v === false ? 'text-amber' : 'text-ink'}`}>{v === null ? '—' : String(v)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  )
}

export function DiagnosticsSection() {
  const [r, setR] = useState<DiagnosticsResult | null>(null)
  const [running, setRunning] = useState(false)
  useEffect(() => {
    void call('diagnostics.last').then(setR)
  }, [])
  const run = async () => {
    setRunning(true)
    try {
      const res = await call('diagnostics.run')
      setR(res)
      if (res.fishClip?.length) {
        const pb = await playClip(res.fishClip)
        const saved = await call('diagnostics.recordPlayback', pb)
        if (saved) setR({ ...saved })
      }
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setRunning(false)
    }
  }
  return (
    <>
      <div className="mb-5 flex items-start justify-between gap-4">
        <div>
          <h3 className="font-display text-[14px] tracking-[0.22em] text-accent uppercase">Diagnostics</h3>
          <p className="mt-1 text-[13.5px] text-muted">
            Sends real requests to GroqCloud and Fish Audio with your saved keys and shows exactly what each one returned. Keys are never displayed or logged — only whether they look well-formed. Generating the test audio uses a little Fish Audio credit (the free s2.1-pro-free model is tested first).
          </p>
        </div>
        <button className="hud-btn primary shrink-0" onClick={run} disabled={running}>
          {running ? <Loader2 size={13} className="mr-1 inline animate-spin" /> : null}
          {running ? 'Testing…' : r ? 'Run again' : 'Run diagnostics'}
        </button>
      </div>
      {!r && !running && <div className="text-[13.5px] text-muted">No diagnostics have been run yet.</div>}
      {r && (
        <>
          <ProviderCard d={r.groq} title="GroqCloud" lastSuccess={r.lastSuccess.groq} />
          <ProviderCard
            d={r.fish}
            title="Fish Audio"
            lastSuccess={r.lastSuccess.fish}
            extra={
              r.playback && (
                <div className={`mt-2 flex items-center gap-2 text-[12.5px] ${r.playback.ok ? 'text-ok' : 'text-crimson'}`}>
                  <Play size={12} />
                  Frontend playback: {r.playback.ok ? `decoded and played ${r.playback.seconds}s of audio` : `failed — ${r.playback.error ?? 'no audio'}`} ({new Date(r.playback.at).toLocaleTimeString()})
                </div>
              )
            }
          />
        </>
      )}
    </>
  )
}
