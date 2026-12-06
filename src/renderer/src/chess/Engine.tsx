// Engine Settings: connect the user's EXISTING Stockfish (never downloaded). Detect, browse, test,
// reconnect, disconnect, see the executable and version, and configure threads, hash, depth and time.
import { useState } from 'react'
import { Cpu, FolderOpen, PlugZap, Power, RefreshCw, Search, ShieldAlert, TestTube2 } from 'lucide-react'
import type { EngineCandidate, EngineSettings } from '@shared/chess/types'
import { act, call, Section, toast, useChess } from './ui'

export function EngineSettings() {
  const [st, reload] = useChess(() => call('chess.engineStatus'))
  const [cands, setCands] = useState<EngineCandidate[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [cfg, setCfg] = useState<Partial<EngineSettings>>({})
  if (!st) return <div className="text-[13px] text-faint">Loading…</div>
  const ready = st.state === 'ready' || st.state === 'busy'
  const run = async (label: string, f: () => Promise<unknown>) => {
    setBusy(label)
    try {
      await f()
    } finally {
      setBusy(null)
      reload()
    }
  }
  const connect = (path?: string) =>
    run('connect', async () => {
      const s = await call('chess.engineConnect', path ?? null)
      if (s.state === 'ready') toast(`Connected to ${s.name}.`, 'info')
      else if (s.error) toast(s.error, 'error')
    })
  const s = { ...st.settings, ...cfg }
  return (
    <div className="space-y-3">
      <Section title="Stockfish connection">
        <div className="flex flex-wrap items-start gap-3">
          <Cpu size={26} className={ready ? 'text-[#3ddc84]' : st.state === 'error' ? 'text-crimson' : 'text-faint'} />
          <div className="min-w-0 flex-1 text-[12.5px]">
            <div className="text-[14px] text-ink">{ready ? `Connected · ${st.name}` : st.state === 'connecting' ? 'Connecting…' : st.state === 'error' ? 'Not connected — error' : 'Not connected'}</div>
            <div className="mt-0.5 break-all text-faint">Executable: {st.path ?? 'none selected'}</div>
            {st.author && <div className="text-faint">Author: {st.author}</div>}
            {st.error && <div className="mt-1 text-amber">{st.error}</div>}
            {st.lastTest && <div className={`mt-1 ${st.lastTest.ok ? 'text-[#3ddc84]' : 'text-amber'}`}>Last test ({new Date(st.lastTest.at).toLocaleTimeString()}): {st.lastTest.detail}</div>}
          </div>
        </div>
        {st.advice && (
          <div className="mt-3 flex gap-2 rounded-sm border border-amber/30 bg-amber/[0.05] p-3 text-[12.5px] text-amber">
            <ShieldAlert size={16} className="mt-0.5 shrink-0" />
            <div className="space-y-1">
              {st.advice.split('  ').map((p, i) => (
                <p key={i} className={/^xattr/.test(p.trim()) ? 'rounded-sm bg-black/40 px-2 py-1 font-mono text-[11.5px] text-ink select-all' : ''}>{p.trim()}</p>
              ))}
            </div>
          </div>
        )}
        <div className="mt-3 flex flex-wrap gap-1.5">
          <button className="hud-btn flex items-center gap-1" disabled={!!busy} onClick={() => run('detect', async () => setCands(await call('chess.engineDetect')))}><Search size={13} /> {busy === 'detect' ? 'Searching…' : 'Detect Stockfish'}</button>
          <button className="hud-btn flex items-center gap-1" disabled={!!busy} onClick={() => run('browse', async () => { const c = await call('chess.engineBrowse'); if (c) setCands([c]) })}><FolderOpen size={13} /> Browse…</button>
          {st.path && !ready && <button className="hud-btn primary flex items-center gap-1" disabled={!!busy} onClick={() => connect()}><PlugZap size={13} /> {busy === 'connect' ? 'Connecting…' : st.state === 'error' ? 'Reconnect' : 'Connect'}</button>}
          {ready && <button className="hud-btn flex items-center gap-1" disabled={!!busy} onClick={() => connect()}><RefreshCw size={13} /> Reconnect</button>}
          <button className="hud-btn flex items-center gap-1" disabled={!!busy || !st.path} onClick={() => run('test', async () => { const r = await call('chess.engineTest'); toast(r.detail, r.ok ? 'info' : 'error') })}><TestTube2 size={13} /> {busy === 'test' ? 'Testing…' : 'Test connection'}</button>
          {ready && <button className="hud-btn flex items-center gap-1" disabled={!!busy} onClick={() => run('disc', () => call('chess.engineDisconnect', false))}><Power size={13} /> Disconnect</button>}
          {st.path && <button className="text-[11px] text-muted hover:text-crimson" onClick={() => confirm('Forget the selected Stockfish path?') && run('forget', () => call('chess.engineDisconnect', true))}>Forget path</button>}
        </div>
        {cands && (
          <div className="mt-3 rounded-sm border border-white/[0.07] p-2">
            <div className="hud-label mb-1 !text-[9.5px]">{cands.length ? 'Found' : 'Nothing found'}</div>
            {!cands.length && <p className="text-[12px] text-muted">No Stockfish executable was found in your usual folders. Use Browse to choose the file you downloaded (for example ~/Downloads/stockfish/stockfish-macos-…).</p>}
            {cands.map((c) => (
              <div key={c.path} className="flex items-center gap-2 py-1 text-[12px]">
                <span className="min-w-0 flex-1 break-all">{c.path} <span className="text-faint">({c.source})</span>{c.note && <span className="block text-amber">{c.note}</span>}</span>
                <button className="hud-btn !text-[11px]" disabled={!c.plausible || !!busy} onClick={() => connect(c.path)}>Use this</button>
              </div>
            ))}
            <p className="mt-1 text-[10.5px] text-faint">JARVIS asks before using any file, runs only the program you choose (directly, no shell), and speaks to it only through the UCI chess protocol.</p>
          </div>
        )}
      </Section>
      <Section title="Engine configuration">
        <div className="grid gap-3 text-[12.5px] md:grid-cols-3">
          <Num label={`Threads (1–${Math.max(1, st.cpus - 1)})`} value={s.threads} min={1} max={Math.max(1, st.cpus - 1)} onChange={(v) => setCfg({ ...cfg, threads: v })} hint={`This Mac has ${st.cpus} cores; one is always left free.`} />
          <Num label="Hash (MB)" value={s.hashMb} min={16} max={2048} step={16} onChange={(v) => setCfg({ ...cfg, hashMb: v })} hint={`Capped at 1/8 of memory (${Math.floor(st.memoryMb / 8)} MB).`} />
          <Num label="Analysis depth" value={s.depth} min={6} max={40} onChange={(v) => setCfg({ ...cfg, depth: v })} hint="Default depth for tutor and position analysis." />
          <Num label="Analysis time (ms)" value={s.movetimeMs} min={100} max={30000} step={100} onChange={(v) => setCfg({ ...cfg, movetimeMs: v })} hint="Used when a time limit is requested." />
          <Num label="Lines shown (MultiPV)" value={s.multiPv} min={1} max={5} onChange={(v) => setCfg({ ...cfg, multiPv: v })} hint="Alternative lines per analysis." />
          <label className="flex items-center gap-1.5 self-center"><input type="checkbox" checked={s.autoConnect} onChange={(e) => setCfg({ ...cfg, autoConnect: e.target.checked })} /> Connect automatically when JARVIS starts</label>
        </div>
        <button className="hud-btn primary mt-3" disabled={!Object.keys(cfg).length} onClick={() => act(call('chess.engineConfigure', cfg), 'Engine settings saved.').then(() => (setCfg({}), reload()))}>Save configuration</button>
        {ready && st.options.length > 0 && <p className="mt-2 text-[10.5px] text-faint">Engine options reported: {st.options.map((o) => `${o.name}${o.min !== undefined ? ` (${o.min}–${o.max})` : ''}`).join(', ')}.</p>}
      </Section>
      <Section title="Without Stockfish">
        <p className="text-[12.5px] text-muted">Lessons, puzzles (validated by the rules engine), openings, the library and the tutor keep working. Objective evaluations, game analysis, evaluation exercises and engine hints are unavailable and the interface says so; practice games use a clearly-labelled basic built-in opponent instead.</p>
      </Section>
    </div>
  )
}

function Num({ label, value, min, max, step = 1, onChange, hint }: { label: string; value: number; min: number; max: number; step?: number; onChange: (v: number) => void; hint?: string }) {
  return (
    <label className="block">
      <span className="text-faint">{label}</span>
      <input type="number" className="hud-input mt-0.5 w-full !py-1 !text-[12.5px]" value={value} min={min} max={max} step={step} onChange={(e) => onChange(Number(e.target.value))} />
      {hint && <span className="text-[10.5px] text-faint">{hint}</span>}
    </label>
  )
}
