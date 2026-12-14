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
  const [tab, setTab] = useState<'reports' | 'predictions'>('reports')
  const [run, setRun] = useState<number | null>(null)
  return (
    <div className="space-y-3" data-testid="hockey-scouting">
      <Tabs
        tabs={[
          { id: 'reports', label: 'Scouting reports' },
          { id: 'predictions', label: 'Prediction tracker' }
        ]}
        value={tab}
        onChange={(t) => (setTab(t), setRun(null))}
      />
      {tab === 'reports' && (run ? <RunView id={run} back={() => setRun(null)} openPlayer={openPlayer} /> : <Runs open={setRun} openPlayer={openPlayer} />)}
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
