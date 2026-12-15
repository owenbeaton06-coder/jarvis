// Scouting Department and Prediction Tracker — every evaluation the AI scouts have filed (with their
// disagreements), and the permanent prediction record: open and resolved projections, accuracy, Brier
// score and calibration overall and by forecaster, league and player type.
import { useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import { errText } from '../lib/rpc'
import { toast } from '../state/store'
import { Bar, Btn, Empty, f2, Headshot, hk, Label, Panel, Pill, Stat, Tabs, Td, Th, useHk, when, type R } from './kit'
import { PredictionTable, ScoutRun } from './Profile'

export function ScoutingCentre({ openPlayer }: { openPlayer: (id: number) => void }) {
  const [tab, setTab] = useState<'reports' | 'discoveries' | 'debate' | 'predictions'>('reports')
  const [run, setRun] = useState<number | null>(null)
  return (
    <div className="space-y-3" data-testid="hockey-scouting">
      <Tabs
        tabs={[
          { id: 'reports', label: 'Scouting reports' },
          { id: 'discoveries', label: 'Hidden gems' },
          { id: 'debate', label: 'Debate room' },
          { id: 'predictions', label: 'Prediction tracker' }
        ]}
        value={tab}
        onChange={(t) => (setTab(t), setRun(null))}
      />
      {tab === 'reports' && (run ? <RunView id={run} back={() => setRun(null)} openPlayer={openPlayer} /> : <Runs open={setRun} openPlayer={openPlayer} />)}
      {tab === 'discoveries' && <Discoveries openPlayer={openPlayer} />}
      {tab === 'debate' && <DebateRoom openPlayer={openPlayer} />}
      {tab === 'predictions' && <Predictions openPlayer={openPlayer} />}
    </div>
  )
}

function Runs({ open, openPlayer }: { open: (id: number) => void; openPlayer: (id: number) => void }) {
  const r = useHk('hockey.scoutRuns')
  const rows = (r.data as unknown as R[]) ?? []
  return (
    <Panel title="Evaluations" right={<Label kind="ai" />}>
      <p className="mb-2 text-[11.5px] text-muted">
        Start an evaluation from a player’s profile (Scouting & predictions tab). Watched players without an evaluation in 30 days are evaluated automatically, one per research run, when an AI provider is configured.
      </p>
      {rows.length ? (
        <table className="w-full text-[11.5px]">
          <thead className="text-[10px] tracking-wider text-faint uppercase">
            <tr>
              <Th>When</Th>
              <Th>Player</Th>
              <Th>Status</Th>
              <Th>Summary</Th>
              <Th>Disagreements</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((x) => (
              <tr key={x.id} className="border-t border-white/5 align-top hover:bg-white/[0.03]">
                <Td className="whitespace-nowrap text-faint">{when(x.at)}</Td>
                <Td>
                  <button className="flex items-center gap-1.5 hover:text-accent" onClick={() => openPlayer(x.player_id)}>
                    <Headshot src={x.headshot} name={x.name} size={22} /> {x.name}
                  </button>
                </Td>
                <Td>{x.status === 'done' ? <Pill tone="good">done</Pill> : x.status === 'running' ? <Pill tone="accent">running</Pill> : <Pill tone="bad">failed</Pill>}</Td>
                <Td className="max-w-[420px] text-muted">
                  <button className="text-left hover:text-ink" onClick={() => open(x.id)}>
                    {x.summary ?? x.error ?? '—'}
                  </button>
                </Td>
                <Td>{(x.disagreements as R[]).length || '—'}</Td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <Empty>No evaluations yet.</Empty>
      )}
    </Panel>
  )
}

function RunView({ id, back, openPlayer }: { id: number; back: () => void; openPlayer: (id: number) => void }) {
  const r = useHk('hockey.scoutRun', [id], [id])
  if (r.error) return <Empty>{r.error}</Empty>
  if (!r.data) return null
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        <button className="inline-flex items-center gap-1 text-[11.5px] text-accent hover:underline" onClick={back}>
          <ArrowLeft size={12} /> All evaluations
        </button>
        <button className="text-[13px] text-ink hover:text-accent" onClick={() => openPlayer(r.data!.run.player_id)}>
          {r.data.run.name}
        </button>
      </div>
      <ScoutRun data={r.data} />
    </div>
  )
}

function Predictions({ openPlayer }: { openPlayer: (id: number) => void }) {
  const perf = useHk('hockey.predictionPerformance')
  const [status, setStatus] = useState<'' | 'open' | 'resolved'>('')
  const list = useHk('hockey.predictions', [{ status: status || undefined, limit: 300 }], [status])
  const [busy, setBusy] = useState(false)
  const p = perf.data
  return (
    <div className="space-y-3" data-testid="hockey-prediction-tracker">
      {p && (
        <Panel
          title="How good is JARVIS at this?"
          right={
            <Btn
              busy={busy}
              onClick={() => (
                setBusy(true),
                void hk('hockey.resolvePredictions')
                  .then(
                    (r) => toast(`${r.resolved} resolved · ${r.unverifiable} unverifiable · ${r.waiting} awaiting data`, 'info'),
                    (e) => toast(errText(e), 'error')
                  )
                  .finally(() => (setBusy(false), perf.reload(), list.reload()))
              )}
            >
              Check outcomes now
            </Btn>
          }
        >
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            <Stat label="Predictions" value={p.total} />
            <Stat label="Open" value={p.open} />
            <Stat label="Verified" value={p.overall.verified} />
            <Stat label="Accuracy" value={p.overall.accuracy !== null ? `${Math.round(p.overall.accuracy * 100)}%` : '—'} />
            <Stat label="Brier" value={f2(p.overall.brier, 3)} sub="lower is better" />
          </div>
          <p className="mt-2 text-[11px] text-faint">{p.note}</p>
          {p.overall.verified > 0 && (
            <div className="mt-3 grid gap-3 xl:grid-cols-2">
              <Breakdown title="By forecaster" rows={p.byForecaster} />
              <Breakdown title="By league (at the time)" rows={p.byLeague} />
              <Breakdown title="By player type" rows={p.byPlayerType} />
              <div>
                <div className="mb-1 text-[10px] tracking-wider text-faint uppercase">Calibration</div>
                <table className="w-full text-[11px]" data-testid="hockey-calibration">
                  <thead className="text-faint">
                    <tr>
                      <Th>Stated</Th>
                      <Th right>n</Th>
                      <Th>Said</Th>
                      <Th>Came true</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {(p.calibration as R[]).map((c) => (
                      <tr key={c.band} className="border-t border-white/5">
                        <Td>{c.band}</Td>
                        <Td right>{c.n}</Td>
                        <Td>
                          {c.stated !== null ? (
                            <>
                              <Bar value={c.stated} max={1} /> {Math.round(c.stated * 100)}%
                            </>
                          ) : (
                            '—'
                          )}
                        </Td>
                        <Td>
                          {c.observed !== null ? (
                            <>
                              <Bar value={c.observed} max={1} tone="#4dffb8" /> {Math.round(c.observed * 100)}%
                            </>
                          ) : (
                            '—'
                          )}
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </Panel>
      )}
      <div className="flex gap-1.5 text-[11.5px]">
        {(['', 'open', 'resolved'] as const).map((s) => (
          <button key={s} onClick={() => setStatus(s)} aria-pressed={status === s} className={`rounded-sm border px-2 py-0.5 ${status === s ? 'border-[#8fd3ff]/50 text-[#bfe6ff]' : 'border-white/10 text-muted'}`}>
            {s || 'all'}
          </button>
        ))}
      </div>
      {((list.data as unknown as R[]) ?? []).length ? (
        <PredictionTable rows={list.data as unknown as R[]} showPlayer openPlayer={openPlayer} />
      ) : (
        <Empty>No predictions recorded yet. They are made by scouting evaluations (the lead scout’s projections and a statistical baseline to measure them against).</Empty>
      )}
    </div>
  )
}

const Breakdown = ({ title, rows }: { title: string; rows: R[] }) => (
  <div>
    <div className="mb-1 text-[10px] tracking-wider text-faint uppercase">{title}</div>
    <table className="w-full text-[11px]">
      <tbody>
        {rows.map((r) => (
          <tr key={r.key} className="border-t border-white/5 first:border-0">
            <Td className="text-ink">{r.key}</Td>
            <Td right>{r.verified}</Td>
            <Td right>{r.accuracy !== null ? `${Math.round(r.accuracy * 100)}%` : '—'}</Td>
            <Td right className="text-faint">
              Brier {f2(r.brier, 3)}
            </Td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
)

// ---------------------------------------------------------------- hidden gems
function Discoveries({ openPlayer }: { openPlayer: (id: number) => void }) {
  const [kind, setKind] = useState('')
  const [status, setStatus] = useState<'new' | 'watched' | 'dismissed' | ''>('new')
  const d = useHk('hockey.discoveries', [{ kind: kind || undefined, status: status || undefined }], [kind, status])
  const [busy, setBusy] = useState(false)
  const rows = (d.data as unknown as R[]) ?? []
  return (
    <div className="space-y-3" data-testid="hockey-discoveries">
      <Panel
        title="Hidden gem discovery"
        right={
          <Btn busy={busy} onClick={() => (setBusy(true), void hk('hockey.runDiscovery').then((r) => toast(String(r), 'info'), (e) => toast(errText(e), 'error')).finally(() => (setBusy(false), d.reload())))} testid="hockey-run-discovery">
            Search now
          </Btn>
        }
      >
        <div className="flex flex-wrap gap-1.5 text-[11px]">
          {([['', 'All'], ['late-pick', 'Late-round/undrafted'], ['accelerating', 'Accelerating'], ['young-in-men', 'Teens in men’s leagues'], ['defensive-value', 'Defensive value'], ['outlier', 'Outliers']] as const).map(([k, l]) => (
            <button key={k} onClick={() => setKind(k)} aria-pressed={kind === k} className={`rounded-sm border px-2 py-0.5 ${kind === k ? 'border-[#8fd3ff]/50 text-[#bfe6ff]' : 'border-white/10 text-muted'}`}>
              {l}
            </button>
          ))}
          <select className="hud-input !h-6 !py-0" value={status} onChange={(e) => setStatus(e.target.value as never)} aria-label="Status">
            <option value="new">New</option>
            <option value="watched">Suggested / watched</option>
            <option value="dismissed">Dismissed</option>
            <option value="">All</option>
          </select>
        </div>
        <p className="mt-1.5 text-[10.5px] text-faint">Rules over stored statistics; each finding carries its evidence. The research autopilot investigates the strongest and adds them to a separate “Suggested by JARVIS” watchlist — your own lists are never changed.</p>
      </Panel>
      {rows.length ? (
        rows.map((x) => (
          <Panel key={x.id} title={x.kindLabel} right={<span>score {Math.round(x.score)}</span>}>
            <div className="text-[12.5px] text-ink">
              {x.player_id ? (
                <button className="hover:text-accent" onClick={() => openPlayer(x.player_id)}>
                  {x.title}
                </button>
              ) : (
                x.title
              )}
            </div>
            <p className="text-[11.5px] text-muted">{x.explanation}</p>
            <div className="mt-1 flex flex-wrap gap-1">
              {(x.evidence as R[]).map((e, i) => (
                <Pill key={i}>
                  {e.label}: {e.value} · {e.source}
                </Pill>
              ))}
            </div>
            {x.investigation && (
              <details className="mt-1.5 text-[11px]">
                <summary className="cursor-pointer text-[#8fd3ff]">Autopilot investigation ({String(x.investigation.at).slice(0, 10)})</summary>
                <ol className="mt-1 list-decimal space-y-0.5 pl-4 text-muted">
                  {(x.investigation.steps as R[]).map((s, i) => (
                    <li key={i}>
                      <span className="text-ink">{s.step}:</span> {s.result}
                    </li>
                  ))}
                </ol>
              </details>
            )}
            <div className="mt-1.5 flex gap-1.5">
              {!x.investigation && <Btn onClick={() => void hk('hockey.investigate', x.id).then(d.reload)}>Investigate</Btn>}
              {x.player_id && x.status !== 'watched' && <Btn onClick={() => void hk('hockey.watch', { kind: 'player', id: x.player_id }, { priority: 2 }).then(() => hk('hockey.discoveryStatus', x.id, 'watched')).then(d.reload)}>Watch</Btn>}
              {x.status !== 'dismissed' && <Btn onClick={() => void hk('hockey.discoveryStatus', x.id, 'dismissed').then(d.reload)}>Dismiss</Btn>}
            </div>
          </Panel>
        ))
      ) : (
        <Empty>No discoveries in this view.</Empty>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- debate room
function DebateRoom({ openPlayer }: { openPlayer: (id: number) => void }) {
  const list = useHk('hockey.debates')
  const qs = useHk('hockey.debateQuestions')
  const [player, setPlayer] = useState<{ id: number; name: string } | null>(null)
  const [q, setQ] = useState('')
  const [search, setSearch] = useState('')
  const [hits, setHits] = useState<R[]>([])
  const [open, setOpen] = useState<number | null>(null)
  const rows = (list.data as unknown as R[]) ?? []
  const current = open ?? (rows[0]?.id as number | undefined) ?? null
  const d = useHk('hockey.debate', [current ?? 0], [current, rows[0]?.status])
  return (
    <div className="space-y-3" data-testid="hockey-debate">
      <Panel title="New debate" right={<Label kind="ai" />}>
        <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
          <span className="relative">
            <input className="hud-input !h-7 w-52 !py-0" placeholder="Player…" value={player ? player.name : search} onChange={(e) => (setPlayer(null), setSearch(e.target.value), e.target.value.length >= 2 ? void hk('hockey.search', e.target.value).then((r) => setHits((r.players as R[]).slice(0, 6))) : setHits([]))} aria-label="Debate player" />
            {!player && hits.length > 0 && (
              <span className="absolute z-20 mt-1 block w-52 rounded-sm border border-white/10 bg-[#07101c] p-1">
                {hits.map((h) => (
                  <button key={h.id} className="block w-full px-1.5 py-0.5 text-left hover:bg-white/5" onClick={() => (setPlayer({ id: h.id, name: h.name }), setHits([]))}>
                    {h.name}
                  </button>
                ))}
              </span>
            )}
          </span>
          <select className="hud-input !h-7 !py-0" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Question">
            <option value="">Question…</option>
            {((qs.data as unknown as string[]) ?? []).map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
          <Btn primary disabled={!player || !q} onClick={() => void hk('hockey.startDebate', player!.id, q).then((id) => (setOpen(Number(id)), list.reload(), toast('The analysts are debating — the report appears here.', 'info')), (e) => toast(errText(e), 'error'))} testid="hockey-debate-start">
            Debate
          </Btn>
        </div>
        <p className="mt-1.5 text-[10.5px] text-faint">Five analysts (statistician, scouting record, style, development, competition level) argue from the same numbered evidence, challenge each other, and a moderator reports — keeping the disagreement instead of forcing consensus. Eleven AI calls.</p>
      </Panel>
      {rows.length > 0 && (
        <div className="flex flex-wrap gap-1 text-[11px]">
          {rows.map((r) => (
            <button key={r.id} onClick={() => setOpen(r.id)} className={`rounded-sm border px-2 py-0.5 ${r.id === current ? 'border-[#8fd3ff]/50 text-[#bfe6ff]' : 'border-white/10 text-muted'}`}>
              {r.name}: {r.question} · {r.status}
            </button>
          ))}
        </div>
      )}
      {d.data && current && <DebateView d={d.data} openPlayer={openPlayer} />}
    </div>
  )
}

function DebateView({ d, openPlayer }: { d: R; openPlayer: (id: number) => void }) {
  if (d.status === 'running') return <Empty>The analysts are debating…</Empty>
  if (d.status === 'failed') return <Empty>The debate failed: {d.error}</Empty>
  const rep = d.report as R
  const r1 = (d.rounds as R[]).filter((r) => r.round === 1)
  const r2 = (d.rounds as R[]).filter((r) => r.round === 2)
  return (
    <div className="space-y-3" data-testid="hockey-debate-view">
      <Panel title={`Moderator — ${d.question}`} right={<>{rep.tally.yes} yes · {rep.tally.no} no · {rep.tally.uncertain} uncertain · confidence {Math.round(rep.confidence * 100)}%</>}>
        <button className="mb-1 text-[12px] text-ink hover:text-accent" onClick={() => openPlayer(d.player_id)}>
          {d.name}
        </button>
        <p className="text-[12.5px] text-ink">{rep.conclusion}</p>
        <div className="mt-2 grid gap-3 md:grid-cols-2 text-[11.5px]">
          <div>
            <div className="text-[10px] tracking-wider text-[#4dffb8] uppercase">For</div>
            <ul className="list-disc pl-4 text-muted">{(rep.for as string[]).map((x, i) => <li key={i}>{x}</li>)}</ul>
          </div>
          <div>
            <div className="text-[10px] tracking-wider text-amber uppercase">Against</div>
            <ul className="list-disc pl-4 text-muted">{(rep.against as string[]).map((x, i) => <li key={i}>{x}</li>)}</ul>
          </div>
        </div>
        <p className="mt-1.5 text-[11.5px] text-muted">Still disputed: {rep.disagreement}</p>
        {(rep.missing as string[]).length > 0 && <p className="text-[11.5px] text-faint">Missing evidence: {(rep.missing as string[]).join('; ')}</p>}
      </Panel>
      <div className="grid gap-3 lg:grid-cols-2">
        {r2.map((r) => {
          const first = r1.find((x) => x.agent === r.agent)
          return (
            <Panel key={r.agent} title={r.agent} right={<Pill tone={r.position === 'yes' ? 'good' : r.position === 'no' ? 'bad' : 'muted'}>{first && first.position !== r.position ? `${first.position} → ${r.position}` : r.position}</Pill>}>
              <ul className="list-disc space-y-0.5 pl-4 text-[11.5px] text-muted">{(r.arguments as string[]).map((a, i) => <li key={i}>{a}</li>)}</ul>
              {r.missing && <p className="mt-1 text-[10.5px] text-faint">Missing: {r.missing}</p>}
            </Panel>
          )
        })}
      </div>
      <details className="rounded-md border border-white/[0.07] bg-black/20 p-2.5 text-[11px]">
        <summary className="cursor-pointer text-muted">Evidence ({(rep.evidence as R[]).length} items)</summary>
        {(rep.evidence as R[]).map((e) => (
          <div key={e.id} className="border-t border-white/5 py-0.5">
            <span className="text-[#8fd3ff]">[{e.id}]</span> {e.text} <span className="text-faint">— {e.source}</span>
          </div>
        ))}
      </details>
      <p className="text-[10.5px] text-faint">{d.label}</p>
    </div>
  )
}
