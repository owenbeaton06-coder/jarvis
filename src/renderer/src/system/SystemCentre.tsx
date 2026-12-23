// System Intelligence centre: the live System view (Overview) plus investigations — Process Explorer,
// Thermal Intelligence, Security Investigation, Crypto Miner Detection, Performance History and the
// Optimisation Centre. Everything is live data from the Mac; every change asks you first.
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Activity, AlertTriangle, Bitcoin, Cpu, Flame, History, Loader2, ShieldCheck, Sparkles, Wrench } from 'lucide-react'
import { LineChart, SERIES } from '../finance/charts'
import { fmtBytes } from '../lib/format'
import { call, errText } from '../lib/rpc'
import { toast } from '../state/store'
import { SystemIntelligence } from './SystemIntelligence'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Tab = 'overview' | 'processes' | 'thermal' | 'security' | 'miners' | 'history' | 'optimize'
const TABS: { id: Tab; label: string; icon: ReactNode }[] = [
  { id: 'overview', label: 'Overview', icon: <Activity size={13} /> },
  { id: 'processes', label: 'Processes', icon: <Cpu size={13} /> },
  { id: 'thermal', label: 'Thermal', icon: <Flame size={13} /> },
  { id: 'security', label: 'Security', icon: <ShieldCheck size={13} /> },
  { id: 'miners', label: 'Crypto miners', icon: <Bitcoin size={13} /> },
  { id: 'history', label: 'History', icon: <History size={13} /> },
  { id: 'optimize', label: 'Optimisation', icon: <Wrench size={13} /> }
]
const VERDICT: Record<string, string> = { CONFIRMED: 'text-crimson border-crimson/60', 'HIGH RISK': 'text-crimson border-crimson/40', INVESTIGATE: 'text-amber border-amber/40', NORMAL: 'text-ok border-ok/40' }

function useAsync<T>(fn: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const run = async () => {
    setBusy(true)
    setErr(null)
    try {
      setData(await fn())
    } catch (e) {
      setErr(errText(e))
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    void run()
  }, deps) // eslint-disable-line react-hooks/exhaustive-deps
  return { data, busy, err, run }
}
const act = async (q: string, p: () => Promise<string>, after?: () => void) => {
  if (!window.confirm(q)) return
  try {
    toast(await p())
    after?.()
  } catch (e) {
    toast(errText(e), 'error')
  }
}
const Panel = ({ title, right, children }: { title: string; right?: ReactNode; children: ReactNode }) => (
  <section className="hud-panel p-3">
    <div className="mb-2 flex items-center gap-2">
      <h3 className="font-display text-[10.5px] tracking-[0.22em] text-muted uppercase">{title}</h3>
      <span className="ml-auto flex items-center gap-1.5">{right}</span>
    </div>
    {children}
  </section>
)
const Busy = ({ text }: { text: string }) => (
  <p className="flex items-center gap-2 p-4 text-[12.5px] text-muted">
    <Loader2 size={13} className="animate-spin" /> {text}
  </p>
)
const Badge = ({ v, c }: { v: string; c?: number }) => (
  <span className={`shrink-0 rounded-sm border px-1.5 py-[1px] text-[10px] tracking-wide uppercase ${VERDICT[v] ?? 'text-muted border-white/20'}`}>
    {v}
    {c !== undefined ? ` · ${Math.round(c * 100)}%` : ''}
  </span>
)
const Evidence = ({ a }: { a: any }) => (
  <div className="rounded border border-white/10 bg-black/20 p-2 text-[12.5px]" data-testid="sysi-assessment">
    <div className="flex items-start gap-2">
      <Badge v={a.verdict} c={a.confidence} />
      <span className="text-ink">{a.summary}</span>
    </div>
    {a.path && <div className="mt-0.5 truncate font-mono text-[11px] text-faint">{a.path}</div>}
    <ul className="mt-1 space-y-0.5">
      {a.evidence.map((e: any, i: number) => (
        <li key={i} className="text-[12px] text-muted">
          <span className="text-ink/80">{e.signal}:</span> {e.detail}
        </li>
      ))}
    </ul>
  </div>
)

export function SystemCentre() {
  const [tab, setTab] = useState<Tab>('overview')
  return (
    <div className="flex min-h-0 flex-col" data-testid="system-centre">
      <nav className="flex flex-wrap gap-1 border-b border-white/10 px-4 pt-3 pb-2" aria-label="System Intelligence views">
        {TABS.map((t) => (
          <button key={t.id} data-testid={`sysi-tab-${t.id}`} onClick={() => setTab(t.id)} className={`flex items-center gap-1.5 rounded px-2.5 py-1 text-[12px] ${tab === t.id ? 'bg-accent-soft text-ink' : 'text-muted hover:text-ink'}`}>
            {t.icon} {t.label}
          </button>
        ))}
      </nav>
      {tab === 'overview' && (
        <>
          <HealthStrip />
          <SystemIntelligence />
        </>
      )}
      {tab === 'processes' && <Processes />}
      {tab === 'thermal' && <Thermal />}
      {tab === 'security' && <Security />}
      {tab === 'miners' && <Miners />}
      {tab === 'history' && <HistoryView />}
      {tab === 'optimize' && <Optimize />}
    </div>
  )
}

// ---------------------------------------------------------------- overview health
function HealthStrip() {
  const h = useAsync(() => call('sysi.health'))
  const st = useAsync(() => call('sysi.status'))
  const s = h.data
  return (
    <div className="px-4 pt-3" data-testid="sysi-health">
      <Panel title="System health" right={<button className="hud-btn !py-0.5 text-[11px]" onClick={() => void h.run()} disabled={h.busy}>{h.busy ? 'Assessing…' : 'Run full assessment'}</button>}>
        {!s ? (
          h.err ? <p className="text-[12px] text-crimson">{h.err}</p> : <Busy text="Assessing this Mac…" />
        ) : (
          <div className="flex flex-wrap items-start gap-4">
            <div className="text-center">
              <div className={`font-display text-[34px] leading-none ${s.score >= 85 ? 'text-ok' : s.score >= 65 ? 'text-amber' : 'text-crimson'}`} data-testid="sysi-score">
                {s.score}
              </div>
              <div className="text-[10px] tracking-[0.2em] text-faint uppercase">of 100</div>
            </div>
            <div className="grid min-w-0 flex-1 gap-x-4 gap-y-1 sm:grid-cols-2 lg:grid-cols-4">
              {s.parts.map((p: any) => (
                <div key={p.area} className="text-[12px]">
                  <span className={p.score >= 85 ? 'text-ok' : p.score >= 65 ? 'text-amber' : 'text-crimson'}>●</span> <span className="text-ink">{p.area}</span> <span className="text-muted">— {p.note}</span>
                </div>
              ))}
            </div>
          </div>
        )}
        {st.data && (
          <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] text-faint">
            <span>
              Background checks: {st.data.settings.background ? `on, every ${st.data.settings.checkEveryMin} min` : 'off'} · tracking {st.data.tracked} processes · {st.data.historyRows} min of history · last pass {st.data.cost.lastMs} ms (avg {st.data.cost.avgMs} ms, once a minute)
            </span>
            <label className="flex items-center gap-1">
              <input type="checkbox" checked={st.data.settings.background} onChange={async (e) => (await call('sysi.setSettings', { background: e.target.checked }), st.run())} /> Background monitoring
            </label>
            <label className="flex items-center gap-1">
              <input type="checkbox" checked={st.data.settings.notify} onChange={async (e) => (await call('sysi.setSettings', { notify: e.target.checked }), st.run())} /> Alerts
            </label>
          </div>
        )}
      </Panel>
    </div>
  )
}

// ---------------------------------------------------------------- process explorer
function Processes() {
  const list = useAsync(() => call('sysi.processes'))
  const [q, setQ] = useState('')
  const [sort, setSort] = useState<'cpu' | 'mem' | 'energy'>('cpu')
  const [cls, setCls] = useState('')
  const [sel, setSel] = useState<number | null>(null)
  const rows = useMemo(
    () =>
      (list.data ?? [])
        .filter((p: any) => (!q || `${p.name} ${p.path} ${p.signer ?? ''}`.toLowerCase().includes(q.toLowerCase())) && (!cls || p.cls === cls))
        .sort((a: any, b: any) => (sort === 'cpu' ? b.cpu - a.cpu : sort === 'mem' ? b.memBytes - a.memBytes : (b.energy ?? 0) - (a.energy ?? 0))),
    [list.data, q, sort, cls]
  )
  return (
    <div className="grid min-h-0 gap-3 p-4 xl:grid-cols-[minmax(0,1fr)_420px]">
      <Panel
        title={`Process explorer${list.data ? ` · ${list.data.length}` : ''}`}
        right={
          <>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter" className="hud-input !w-36 !py-0.5" data-testid="sysi-proc-filter" />
            <select value={cls} onChange={(e) => setCls(e.target.value)} className="hud-input !w-36 !py-0.5">
              <option value="">All kinds</option>
              {['macOS system', 'Apple app', 'signed app', 'developer tool', 'unsigned', 'unknown'].map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
            <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} className="hud-input !w-28 !py-0.5">
              <option value="cpu">By CPU</option>
              <option value="mem">By memory</option>
              <option value="energy">By energy</option>
            </select>
            <button className="hud-btn !py-0.5 text-[11px]" onClick={() => void list.run()} disabled={list.busy}>
              {list.busy ? '…' : 'Refresh'}
            </button>
          </>
        }
      >
        {!list.data ? (
          <Busy text="Reading every process and checking signatures…" />
        ) : (
          <div className="max-h-[62vh] overflow-y-auto scroll-thin" data-testid="sysi-processes">
            <table className="w-full text-[12px]">
              <thead className="sticky top-0 bg-[#060b12] text-left text-[10.5px] tracking-wide text-faint uppercase">
                <tr>
                  <th className="py-1">Process</th>
                  <th>Kind</th>
                  <th className="text-right">CPU</th>
                  <th className="text-right">Memory</th>
                  <th className="text-right">Energy</th>
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, 300).map((p: any) => (
                  <tr key={p.pid} onClick={() => setSel(p.pid)} className={`cursor-pointer border-t border-white/5 ${sel === p.pid ? 'bg-accent-soft' : 'hover:bg-white/5'}`}>
                    <td className="max-w-[260px] truncate py-[3px]" title={p.path}>
                      <span className="text-ink">{p.name}</span> <span className="text-faint">{p.pid}</span>
                      {p.suspicious && <AlertTriangle size={11} className="ml-1 inline text-amber" />}
                    </td>
                    <td className="truncate text-muted" title={p.signer ?? ''}>
                      {p.cls}
                    </td>
                    <td className="text-right tabular-nums">{p.cpu.toFixed(1)}%</td>
                    <td className="text-right tabular-nums">{fmtBytes(p.memBytes)}</td>
                    <td className="text-right tabular-nums text-muted">{p.energy ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      {sel !== null ? <ProcessDetail pid={sel} onGone={() => (setSel(null), void list.run())} /> : <Panel title="Details"><p className="text-[12.5px] text-muted">Select a process to see where it comes from, who signed it, what it connects to and whether it starts automatically.</p></Panel>}
    </div>
  )
}

function ProcessDetail({ pid, onGone }: { pid: number; onGone: () => void }) {
  const d = useAsync(() => call('sysi.process', pid), [pid])
  const [explain, setExplain] = useState<string | null>(null)
  const [explaining, setExplaining] = useState(false)
  useEffect(() => setExplain(null), [pid])
  const x = d.data
  return (
    <Panel title="Process details">
      {d.err ? (
        <p className="text-[12px] text-crimson">{d.err}</p>
      ) : !x ? (
        <Busy text="Investigating…" />
      ) : (
        <div className="space-y-2 text-[12.5px]" data-testid="sysi-proc-detail">
          <div>
            <div className="text-[15px] text-ink">
              {x.proc.name} <span className="text-[12px] text-faint">pid {x.proc.pid}</span>
            </div>
            <div className="break-all font-mono text-[11px] text-faint">{x.proc.path}</div>
          </div>
          <Evidence a={x.assessment} />
          <dl className="grid grid-cols-[110px_1fr] gap-x-2 gap-y-0.5 text-[12px]">
            <dt className="text-faint">Kind</dt>
            <dd>{x.cls}{x.critical ? ' · critical (never ended)' : ''}</dd>
            <dt className="text-faint">Signed by</dt>
            <dd>{x.signing.detail}{x.signing.gatekeeper ? ` · Gatekeeper ${x.signing.gatekeeper}` : ''}</dd>
            <dt className="text-faint">Parent</dt>
            <dd>{x.parent ? `${x.parent.name} (${x.parent.pid})` : '—'}</dd>
            <dt className="text-faint">User</dt>
            <dd>{x.proc.user}</dd>
            <dt className="text-faint">CPU · memory</dt>
            <dd>
              {x.proc.cpu}% · {fmtBytes(x.proc.memBytes)}
              {x.leakPerHour ? <span className="text-amber"> · growing {fmtBytes(x.leakPerHour)}/hour</span> : null}
            </dd>
            <dt className="text-faint">Energy impact</dt>
            <dd>{x.energy ?? '—'}</dd>
            <dt className="text-faint">Running for</dt>
            <dd>{x.proc.ageSec >= 86400 ? `${Math.floor(x.proc.ageSec / 86400)} d` : x.proc.ageSec >= 3600 ? `${Math.floor(x.proc.ageSec / 3600)} h` : `${Math.floor(x.proc.ageSec / 60)} min`}</dd>
            <dt className="text-faint">Starts at login</dt>
            <dd>{x.startup ? x.startup.plist : 'no'}</dd>
            <dt className="text-faint">Network</dt>
            <dd>{x.network.connections.length ? `${x.network.connections.length} connection(s): ${x.network.connections.slice(0, 5).map((c: any) => c.remote ? `${c.remote}:${c.remotePort}` : `listening ${c.local}`).join(', ')}` : 'none open'}</dd>
            <dt className="text-faint">Miner check</dt>
            <dd>
              <Badge v={x.miner.verdict} />
            </dd>
          </dl>
          {x.proc.args && x.proc.args !== x.proc.path && <div className="max-h-20 overflow-auto break-all rounded bg-black/30 p-1.5 font-mono text-[10.5px] text-muted scroll-thin">{x.proc.args}</div>}
          {x.children.length > 0 && <div className="text-[11.5px] text-muted">Children: {x.children.map((c: any) => c.name).join(', ')}</div>}
          {x.trend.length >= 3 && (
            <LineChart title="CPU while JARVIS watched" height={110} series={[{ id: 'cpu', label: 'CPU %', color: SERIES[0], points: x.trend.map((p: any) => ({ x: p.t, y: p.cpu })) }]} formatX={(t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} formatY={(y) => `${Math.round(y)}%`} />
          )}
          <div className="flex flex-wrap gap-1.5 pt-1">
            <button className="hud-btn !py-0.5" data-testid="sysi-explain" disabled={explaining} onClick={async () => (setExplaining(true), setExplain(await call('sysi.explain', pid).catch((e) => errText(e))), setExplaining(false))}>
              <Sparkles size={11} className="mr-1 inline" /> {explaining ? 'Explaining…' : 'Explain this'}
            </button>
            {!x.critical && x.cls !== 'macOS system' && (
              <>
                <button className="hud-btn !py-0.5" onClick={() => act(`Ask ${x.proc.name} (pid ${pid}) to quit?\n\nUnsaved work in it may be lost.`, () => call('sysi.terminate', pid, true, false), onGone)}>
                  End process…
                </button>
                <button className="hud-btn danger !py-0.5" onClick={() => act(`Force-quit ${x.proc.name} (pid ${pid}) immediately?\n\nUse only if it won't quit normally — unsaved work is lost.`, () => call('sysi.terminate', pid, true, true), onGone)}>
                  Force quit…
                </button>
              </>
            )}
          </div>
          {explain && <p className="whitespace-pre-wrap rounded border border-accent/20 bg-accent/5 p-2 text-[12.5px] text-ink/90" data-testid="sysi-explanation">{explain}</p>}
        </div>
      )}
    </Panel>
  )
}

// ---------------------------------------------------------------- thermal
function Thermal() {
  const t = useAsync(() => call('sysi.thermal'))
  const b = useAsync(() => call('sysi.battery'))
  const x = t.data
  return (
    <div className="grid gap-3 p-4 xl:grid-cols-[minmax(0,1fr)_380px]">
      <Panel title="Why is my Mac hot or slow?" right={<button className="hud-btn !py-0.5 text-[11px]" onClick={() => void t.run()} disabled={t.busy}>{t.busy ? 'Analysing…' : 'Analyse again'}</button>}>
        {!x ? (
          <Busy text="Correlating thermal pressure, CPU, GPU, memory and processes…" />
        ) : (
          <div className="space-y-2" data-testid="sysi-thermal">
            <p className="text-[14px] text-ink">{x.verdict}</p>
            <div className="flex flex-wrap gap-4 text-[12px] text-muted">
              <span>Thermal pressure: <b className="text-ink">{x.thermal.pressure ?? 'unknown'}</b></span>
              <span>Throttling: <b className="text-ink">{x.thermal.throttling.state ?? 'unknown'}</b></span>
              <span>CPU: <b className="text-ink">{Math.round(x.cpu.now)}%</b> now · {x.cpu.avg15}% over 15 min{x.cpu.baselineThisHour !== null ? ` · usually ${x.cpu.baselineThisHour}% at this hour` : ''}</span>
              <span>GPU: <b className="text-ink">{x.gpu ?? '—'}%</b></span>
              <span>Memory pressure: <b className="text-ink">{x.memory.pressure ?? '—'}</b></span>
            </div>
            {x.diagnoses.map((d: any, i: number) => (
              <div key={i} className={`rounded border p-2.5 ${d.severity === 'bad' ? 'border-crimson/40 bg-crimson/5' : d.severity === 'warn' ? 'border-amber/40 bg-amber/5' : 'border-white/10'}`}>
                <div className="text-[13px] text-ink">{d.title}</div>
                <dl className="mt-1 grid grid-cols-[120px_1fr] gap-x-2 gap-y-0.5 text-[12px]">
                  <dt className="text-faint">What’s happening</dt>
                  <dd>{d.what}</dd>
                  <dt className="text-faint">Responsible</dt>
                  <dd>{d.who.join(', ') || '—'}</dd>
                  <dt className="text-faint">How long</dt>
                  <dd>{d.howLong}</dd>
                  <dt className="text-faint">Normal?</dt>
                  <dd className={d.normal ? 'text-ok' : 'text-amber'}>{d.normal ? 'Yes — expected for this kind of work' : 'Unusual'}</dd>
                  <dt className="text-faint">Contributing</dt>
                  <dd>{d.why.join(' ')}</dd>
                  <dt className="text-faint">JARVIS recommends</dt>
                  <dd className="text-ink">{d.recommend.join(' ')}</dd>
                </dl>
              </div>
            ))}
            <div className="text-[11.5px] text-faint">
              Sensors: {x.thermal.sensors.map((s: any) => `${s.name}: ${s.celsius !== null ? `${s.celsius} °C` : s.detail}`).join(' · ')}
            </div>
            <p className="text-[11px] text-faint">{x.limits.join(' ')}</p>
          </div>
        )}
      </Panel>
      <div className="space-y-3">
        <Panel title="Energy impact now">
          {!x ? <Busy text="Measuring…" /> : x.energy.map((e: any) => (
            <div key={e.pid} className="flex text-[12px]">
              <span className="truncate text-ink/90">{e.name}</span>
              <span className="ml-auto tabular-nums text-muted">{e.impact.toFixed(1)}</span>
            </div>
          ))}
        </Panel>
        <Panel title="Battery">
          {!b.data ? (
            <Busy text="Reading battery…" />
          ) : (
            <div className="space-y-1 text-[12px]" data-testid="sysi-battery">
              <div>
                {b.data.battery.present ? `${b.data.battery.percent ?? '?'}% · ${b.data.battery.state ?? ''}` : 'No battery'}
                {b.data.drainPerHour ? ` · draining ≈${b.data.drainPerHour}%/hour` : ''}
              </div>
              {b.data.battery.maxCapacityPct !== null && <div className="text-muted">Health {b.data.battery.maxCapacityPct}% · {b.data.battery.cycleCount ?? '?'} cycles</div>}
              {b.data.advice.map((a: string, i: number) => (
                <div key={i} className="text-muted">• {a}</div>
              ))}
            </div>
          )}
        </Panel>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- security
function Security() {
  const [deep, setDeep] = useState(false)
  const s = useAsync(() => call('sysi.security', deep), [deep])
  const f = useAsync(() => call('sysi.findings', 'open'))
  const q = useAsync(() => call('sysi.quarantine'))
  const x = s.data
  const on = (v: boolean | null, good = true) => (v === null ? <span className="text-faint">unknown</span> : v === good ? <span className="text-ok">On</span> : <span className="text-amber">Off</span>)
  return (
    <div className="grid gap-3 p-4 xl:grid-cols-2">
      <Panel title="Security investigation" right={<><button className="hud-btn !py-0.5 text-[11px]" onClick={() => setDeep(true)} disabled={s.busy}>Include XProtect update date</button><button className="hud-btn !py-0.5 text-[11px]" onClick={() => void s.run()} disabled={s.busy}>{s.busy ? 'Investigating…' : 'Investigate again'}</button></>}>
        {!x ? (
          s.err ? <p className="text-crimson">{s.err}</p> : <Busy text="Checking processes, signatures, startup items, connections and macOS protections…" />
        ) : (
          <div className="space-y-2 text-[12.5px]" data-testid="sysi-security">
            <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 text-[12px]">
              <span>Gatekeeper: {on(x.posture.gatekeeper)}</span>
              <span>System Integrity Protection: {on(x.posture.sip)}</span>
              <span>FileVault encryption: {on(x.posture.fileVault)}</span>
              <span>Firewall: {on(x.posture.firewall)}</span>
              <span>XProtect: <span className="text-ink">{x.posture.xprotect ?? '—'}</span>{x.posture.xprotectUpdated ? ` (updated ${String(x.posture.xprotectUpdated).slice(0, 10)})` : ''}</span>
              <span>XProtect Remediator: <span className="text-ink">{x.posture.xprotectRemediator ?? '—'}</span></span>
              <span>Automatic macOS updates: {on(x.posture.autoUpdates)}</span>
            </div>
            <div className="text-muted">Checked {x.scanned} processes outside macOS’s sealed system volume.</div>
            {x.assessments.length ? x.assessments.map((a: any, i: number) => <Evidence key={i} a={a} />) : <p className="text-ok">No running process shows signs of malware, spyware or unauthorised remote access.</p>}
            <div><span className="text-faint">Remote-access software running:</span> {x.remoteAccess.join(', ') || 'none'}</div>
            <div><span className="text-faint">Listening for connections:</span> {x.listening.map((l: any) => `${l.proc} (${l.local})`).slice(0, 12).join(', ') || 'none'}</div>
            <div>
              <span className="text-faint">Privacy permissions:</span>{' '}
              {x.privacy.restricted && !x.privacy.grants.length ? 'needs Full Disk Access for JARVIS to read' : x.privacy.grants.map((g: any) => `${g.app.split('.').pop()} — ${g.permission}`).slice(0, 20).join(', ') || 'none granted'}
            </div>
            <ul className="space-y-0.5 text-[11px] text-faint">{x.limits.map((l: string, i: number) => <li key={i}>• {l}</li>)}</ul>
          </div>
        )}
      </Panel>
      <div className="space-y-3">
        <Panel title={`Startup items & background services${x ? ` · ${x.startup.length} (+${x.systemStartupCount} macOS)` : ''}`}>
          {!x ? <Busy text="Reading LaunchAgents and LaunchDaemons…" /> : (
            <div className="max-h-[38vh] space-y-1 overflow-y-auto scroll-thin" data-testid="sysi-startup">
              {x.startup.map((it: any) => (
                <div key={it.plist} className="border-t border-white/5 pt-1 text-[12px]">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-ink">{it.label}</span>
                    <span className="text-[10.5px] text-faint">{it.scope}{it.loaded ? ' · running' : ''}</span>
                    {it.issues.length > 0 && <AlertTriangle size={11} className="text-amber" />}
                    {it.editable && (
                      <button className="ml-auto text-[11px] text-accent hover:underline" onClick={() => act(`Disable ${it.label}?\n\nIt stops now and won't start at login. The file is kept in JARVIS's quarantine so you can restore it.`, () => call('sysi.disableStartup', it.plist, true), () => (void s.run(), void q.run()))}>
                        Disable…
                      </button>
                    )}
                  </div>
                  <div className="truncate font-mono text-[10.5px] text-faint" title={it.program ?? ''}>{it.program ?? '—'} · {it.signing?.detail ?? 'signature unknown'}</div>
                  {it.issues.length > 0 && <div className="text-[11px] text-amber">{it.issues.join(', ')}</div>}
                </div>
              ))}
            </div>
          )}
        </Panel>
        <Panel title={`Findings${f.data ? ` · ${f.data.length} open` : ''}`}>
          {(f.data ?? []).map((x: any) => (
            <div key={x.id} className="flex items-start gap-2 border-t border-white/5 py-1 text-[12px]">
              <Badge v={x.verdict} />
              <span className="min-w-0 flex-1">{x.summary} <span className="text-faint">· {new Date(x.lastSeen).toLocaleString()}</span></span>
              <button className="text-[11px] text-faint hover:text-ink" onClick={async () => (await call('sysi.setFinding', x.id, 'dismissed'), f.run())}>Dismiss</button>
            </div>
          ))}
          {f.data && !f.data.length && <p className="text-[12px] text-muted">No open findings.</p>}
        </Panel>
        <Panel title="Quarantine">
          {(q.data ?? []).map((x: any) => (
            <div key={x.id} className="flex items-center gap-2 text-[12px]">
              <span className="min-w-0 flex-1 truncate" title={x.original}>{x.original}</span>
              {x.restoredAt ? <span className="text-faint">restored</span> : <button className="text-[11px] text-accent hover:underline" onClick={() => act(`Restore ${x.original}?`, () => call('sysi.restore', x.id, true), () => void q.run())}>Restore…</button>}
            </div>
          ))}
          {q.data && !q.data.length && <p className="text-[12px] text-muted">Nothing quarantined.</p>}
        </Panel>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- miners
function Miners() {
  const m = useAsync(() => call('sysi.miners'))
  return (
    <div className="p-4">
      <Panel title="Crypto miner detection" right={<button className="hud-btn !py-0.5 text-[11px]" data-testid="sysi-miner-scan" onClick={() => void m.run()} disabled={m.busy}>{m.busy ? 'Scanning…' : 'Scan again'}</button>}>
        {!m.data ? (
          m.err ? <p className="text-crimson">{m.err}</p> : <Busy text="Checking every process against mining indicators…" />
        ) : (
          <div className="space-y-2" data-testid="sysi-miners">
            {m.data.assessments.length ? (
              m.data.assessments.map((a: any, i: number) => <Evidence key={i} a={a} />)
            ) : (
              <div className="flex items-center gap-2 text-[14px] text-ok">
                <Badge v="NORMAL" /> No process shows signs of cryptocurrency mining.
              </div>
            )}
            <p className="text-[12px] text-muted">{m.data.note}</p>
            <div className="text-[11.5px] text-faint">
              Verdicts: <b>CONFIRMED</b> strong direct evidence (miner software, mining configuration or pool connection, together) · <b>HIGH RISK</b> one direct sign or several indirect ones · <b>INVESTIGATE</b> unusual behaviour without a direct sign · <b>NORMAL</b>. JARVIS also checks quietly in the background and alerts you to anything above NORMAL.
            </div>
          </div>
        )}
      </Panel>
    </div>
  )
}

// ---------------------------------------------------------------- history
function HistoryView() {
  const [range, setRange] = useState(24 * 3600_000)
  const h = useAsync(() => call('sysi.history', range), [range])
  const r = useAsync(() => call('sysi.reports'))
  const a = useAsync(() => call('sysi.audit'))
  const pts = h.data ?? []
  const fx = (t: number) => (range > 2 * 86400_000 ? new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' }) : new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))
  const topNames = useMemo(() => {
    const c = new Map<string, number>()
    for (const p of pts) for (const t of p.top) c.set(t.n, (c.get(t.n) ?? 0) + t.c)
    return [...c.entries()].sort((x, y) => y[1] - x[1]).slice(0, 8)
  }, [pts])
  return (
    <div className="space-y-3 p-4">
      <div className="flex gap-1">
        {[
          ['6 hours', 6 * 3600_000],
          ['24 hours', 24 * 3600_000],
          ['7 days', 7 * 86400_000],
          ['30 days', 30 * 86400_000]
        ].map(([l, v]) => (
          <button key={l as string} className={`rounded px-2 py-0.5 text-[12px] ${range === v ? 'bg-accent-soft text-ink' : 'text-muted hover:text-ink'}`} onClick={() => setRange(v as number)}>
            {l}
          </button>
        ))}
      </div>
      {pts.length < 2 ? (
        <Panel title="Performance history"><p className="text-[12.5px] text-muted" data-testid="sysi-history-empty">History builds up while JARVIS runs (one record a minute, kept 30 days). Come back in a little while.</p></Panel>
      ) : (
        <div className="grid gap-3 xl:grid-cols-2" data-testid="sysi-history">
          <Panel title="CPU · memory · GPU (%)">
            <LineChart title="Utilisation" height={200} series={[{ id: 'cpu', label: 'CPU', color: SERIES[0], points: pts.filter((p) => p.cpu !== null).map((p) => ({ x: p.t, y: p.cpu! })) }, { id: 'mem', label: 'Memory', color: SERIES[1], points: pts.filter((p) => p.mem !== null).map((p) => ({ x: p.t, y: p.mem! })) }, ...(pts.some((p) => p.gpu !== null) ? [{ id: 'gpu', label: 'GPU', color: SERIES[2], points: pts.filter((p) => p.gpu !== null).map((p) => ({ x: p.t, y: p.gpu! })) }] : [])]} formatX={fx} formatY={(y) => `${Math.round(y)}%`} />
          </Panel>
          <Panel title="Battery (%)">
            {pts.some((p) => p.battery !== null) ? <LineChart title="Battery" height={200} series={[{ id: 'b', label: 'Battery', color: SERIES[0], points: pts.filter((p) => p.battery !== null).map((p) => ({ x: p.t, y: p.battery! })) }]} formatX={fx} formatY={(y) => `${Math.round(y)}%`} /> : <p className="text-[12px] text-muted">No battery readings in this range.</p>}
          </Panel>
          <Panel title="Busiest processes in this period">
            {topNames.map(([n, c]) => (
              <div key={n} className="flex text-[12px]">
                <span className="text-ink/90">{n}</span>
                <span className="ml-auto text-muted">{Math.round(c / pts.length)}% average</span>
              </div>
            ))}
          </Panel>
          <Panel title="Thermal pressure events">
            <p className="text-[12px] text-muted">{pts.filter((p) => (p.thermal ?? 0) > 0).length ? `${pts.filter((p) => (p.thermal ?? 0) > 0).length} minute(s) with elevated thermal pressure in this period.` : 'Thermal pressure stayed nominal.'}</p>
          </Panel>
        </div>
      )}
      <div className="grid gap-3 xl:grid-cols-2">
        <Panel title="Health assessments">
          {(r.data ?? []).slice(0, 12).map((x: any) => (
            <div key={x.id} className="border-t border-white/5 py-0.5 text-[12px]">
              <span className="text-faint">{new Date(x.at).toLocaleString()}</span> · {x.summary}
            </div>
          ))}
          {r.data && !r.data.length && <p className="text-[12px] text-muted">No assessments yet.</p>}
        </Panel>
        <Panel title="Audit log (every action and investigation)">
          <div className="max-h-64 overflow-y-auto scroll-thin" data-testid="sysi-audit">
            {(a.data ?? []).map((x: any) => (
              <div key={x.id} className="border-t border-white/5 py-0.5 text-[12px]">
                <span className="text-faint">{new Date(x.at).toLocaleString()}</span> · <span className={x.ok ? 'text-ink' : 'text-crimson'}>{x.action}</span> · {x.target} · <span className="text-muted">{x.result} (by {x.approvedBy})</span>
              </div>
            ))}
          </div>
        </Panel>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- optimisation
function Optimize() {
  const r = useAsync(() => call('sysi.recommendations'))
  const c = useAsync(() => call('sysi.caches'))
  const [updates, setUpdates] = useState<{ updates: string[] } | null>(null)
  const [checking, setChecking] = useState(false)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const run = (rec: any) => {
    const a = rec.action
    if (!a) return
    if (a.type === 'quit') return act(`Quit ${a.target}?\n\nIt will be asked to quit normally (it can ask you to save).`, () => call('sysi.quit', a.target, true), () => void r.run())
    if (a.type === 'terminate') return act(`End ${a.target} (pid ${a.pid})?`, () => call('sysi.terminate', a.pid, true, false), () => void r.run())
    if (a.type === 'disable-startup') return act(`Disable this startup item?\n\n${a.target}\n\nIt is kept in quarantine and can be restored.`, () => call('sysi.disableStartup', a.target, true), () => void r.run())
  }
  return (
    <div className="grid gap-3 p-4 xl:grid-cols-[minmax(0,1fr)_380px]">
      <Panel title="Optimisation centre" right={<button className="hud-btn !py-0.5 text-[11px]" onClick={() => void r.run()} disabled={r.busy}>{r.busy ? 'Analysing…' : 'Analyse again'}</button>}>
        {!r.data ? (
          <Busy text="Looking for heavy apps, leaks and unnecessary startup items…" />
        ) : (
          <div className="space-y-1.5" data-testid="sysi-recs">
            {r.data.recommendations.map((x: any) => (
              <div key={x.id} className="flex items-start gap-2 rounded border border-white/10 p-2 text-[12.5px]">
                <div className="min-w-0 flex-1">
                  <div className="text-ink">{x.title}</div>
                  <div className="text-[12px] text-muted">{x.why}</div>
                </div>
                {x.action && (
                  <button className="hud-btn shrink-0 !py-0.5 text-[11px]" onClick={() => void run(x)}>
                    {x.action.type === 'quit' ? 'Quit…' : x.action.type === 'terminate' ? 'End…' : 'Disable…'}
                  </button>
                )}
              </div>
            ))}
            {!r.data.recommendations.length && <p className="text-[13px] text-ok">Nothing to optimise right now: no runaway apps, leaks or unnecessary startup items found.</p>}
            {r.data.startupOthers.length > 0 && <p className="pt-1 text-[11.5px] text-faint">System-wide startup items (need an administrator): {r.data.startupOthers.map((o: any) => o.label).join(', ')}.</p>}
            <p className="text-[11px] text-faint">Nothing changes without your approval. Every action is written to the audit log (History).</p>
          </div>
        )}
      </Panel>
      <div className="space-y-3">
        <Panel title="Software updates" right={<button className="hud-btn !py-0.5 text-[11px]" disabled={checking} onClick={async () => (setChecking(true), setUpdates(await call('sysi.updates').catch((e) => (toast(errText(e), 'error'), null))), setChecking(false))}>{checking ? 'Checking (up to a minute)…' : 'Check macOS updates'}</button>}>
          {updates ? (updates.updates.length ? updates.updates.map((u) => <div key={u} className="text-[12px] text-amber">• {u}</div>) : <p className="text-[12px] text-ok">macOS is up to date.</p>) : <p className="text-[12px] text-muted">Asks Apple’s update service. Installing stays in System Settings.</p>}
          {updates?.updates.length ? <button className="mt-1 text-[11.5px] text-accent hover:underline" onClick={() => void call('system.openSettings', 'general')}>Open System Settings → General → Software Update</button> : null}
        </Panel>
        <Panel title="Large caches">
          {!c.data ? (
            <Busy text="Measuring ~/Library/Caches…" />
          ) : (
            <>
              {c.data.map((x) => (
                <label key={x.path} className="flex items-center gap-2 text-[12px]">
                  <input type="checkbox" checked={picked.has(x.path)} onChange={(e) => setPicked((s) => (e.target.checked ? new Set(s).add(x.path) : (s.delete(x.path), new Set(s))))} />
                  <span className="min-w-0 flex-1 truncate">{x.path.split('/').pop()}</span>
                  <span className="text-muted">{fmtBytes(x.bytes)}</span>
                </label>
              ))}
              {!c.data.length && <p className="text-[12px] text-muted">No cache over 100 MB.</p>}
              {picked.size > 0 && (
                <button className="hud-btn mt-1 !py-0.5 text-[11px]" onClick={() => act(`Move ${picked.size} cache folder(s) to the Trash?\n\nApps rebuild their caches when needed; you can restore from the Trash.`, () => call('sysi.trashCaches', [...picked], true), () => (setPicked(new Set()), void c.run()))}>
                  Move {picked.size} to Trash…
                </button>
              )}
            </>
          )}
        </Panel>
      </div>
    </div>
  )
}

