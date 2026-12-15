// Player Profile 2.0 — the hero header (portrait, team and league marks, flag, number, status), career
// across leagues (timeline, moves, season selector, league-adjusted production chart, international play,
// awards, linked league feeds), the AI scouting department's reports and the prediction record, and
// watchlist controls. Statistics, model output and AI opinion are labelled separately.
import { useState } from 'react'
import { Eye, GitCompare, Loader2, RefreshCw, Sparkles } from 'lucide-react'
import { seasonLabel } from '@shared/hockey'
import { errText } from '../lib/rpc'
import { toast } from '../state/store'
import { LineChart, SERIES } from '../finance/charts'
import { Btn, Empty, Flag, f2, Headshot, hk, ht, Label, Logo, Panel, Pill, Stat, Td, Th, useHk, when, type R } from './kit'

export function ProfileHero({
  v,
  id,
  onCompare,
  onRefresh,
  refreshing,
  openTeam,
  openLeague,
  followed,
  onFollow
}: {
  v: R
  id: number
  onCompare: () => void
  onRefresh: () => void
  refreshing: boolean
  openTeam: (t: string) => void
  openLeague: (id: string) => void
  followed: boolean
  onFollow: () => void
}) {
  const pl = v.player
  const x = v.extras?.identity ?? {}
  const cur = v.current
  const nhl = (v.seasons as R[]).filter((s) => s.game_type === 2 && s.league === 'NHL')
  const tot = nhl.reduce((a, s) => ({ gp: a.gp + (s.gp ?? 0), g: a.g + (s.g ?? 0), a: a.a + (s.a ?? 0), pts: a.pts + (s.pts ?? 0) }), { gp: 0, g: 0, a: 0, pts: 0 })
  return (
    <div className="relative overflow-hidden rounded-lg border border-white/[0.08] bg-[linear-gradient(115deg,rgba(28,72,128,0.35),rgba(6,12,22,0.85)_60%)]" data-testid="hockey-profile-hero">
      {x.teamLogo && <Logo src={x.teamLogo} name={String(pl.team)} size={260} className="pointer-events-none absolute -top-10 -right-12 opacity-[0.07]" />}
      <div className="relative flex flex-wrap items-end gap-5 p-5">
        <Headshot src={pl.headshot} name={String(pl.full_name)} size={132} className="ring-1 ring-white/10" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted">
            {pl.sweater ? <span className="font-display text-[34px] leading-none text-[#8fd3ff]/80 tabular-nums">#{pl.sweater}</span> : null}
            <span className="rounded-sm border border-white/15 px-1.5 py-px font-display tracking-wider">{pl.position ?? '?'}</span>
            <Pill tone={pl.team ? 'good' : pl.is_prospect_of ? 'accent' : 'muted'} testid="hockey-player-status">
              {x.status ?? '—'}
            </Pill>
            {x.draftEligibleNext && <Pill tone="warn">Draft-eligible {x.draftEligibleNext}</Pill>}
            {v.availability?.scratched && <Pill tone="warn" testid="hockey-scratched">not in lineup {v.availability.gameDate} (official; reason not published)</Pill>}
          </div>
          <h2 className="mt-1 text-[28px] leading-tight text-ink" data-testid="hockey-player-name">
            {pl.full_name}
          </h2>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-muted">
            {pl.team ? (
              <button className="inline-flex items-center gap-1.5 hover:text-accent" onClick={() => openTeam(pl.team)}>
                <Logo src={x.teamLogo} name={String(pl.team)} size={20} /> {pl.team}
              </button>
            ) : pl.is_prospect_of ? (
              <span>{pl.is_prospect_of} prospect</span>
            ) : null}
            {x.league && (
              <button className="inline-flex items-center gap-1.5 hover:text-accent" onClick={() => openLeague(x.league.id)}>
                <Logo src={x.league.logo} name={String(x.league.name)} size={18} /> {x.league.short}
              </button>
            )}
            {x.nat2 && <Flag code={x.nat2} withName />}
            <span>
              {x.age !== null && x.age !== undefined ? `Age ${x.age}` : 'Age —'} · born {pl.birth_date ?? '—'}
              {x.birthPlace ? `, ${x.birthPlace}` : ''}
            </span>
          </div>
          <div className="mt-0.5 text-[12px] text-muted">
            {ht(pl.height_in)} · {pl.weight_lb ?? '—'} lb · {pl.position === 'G' ? 'catches' : 'shoots'} {pl.shoots ?? '?'} ·{' '}
            {pl.draft_year ? `drafted ${pl.draft_year} round ${pl.draft_round}, #${pl.draft_overall} by ${pl.draft_team}` : 'undrafted'}
          </div>
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            <Btn onClick={onCompare}>
              <GitCompare size={11} /> Compare
            </Btn>
            <Btn onClick={onFollow}>{followed ? 'Following' : 'Follow'}</Btn>
            <WatchButton id={id} watched={(v.watched as R[]) ?? []} />
            <Btn busy={refreshing} onClick={onRefresh}>
              <RefreshCw size={11} /> Refresh
            </Btn>
          </div>
        </div>
        <div className="grid grid-cols-4 gap-2">
          {cur ? (
            <>
              <Stat label="GP" value={cur.gp} big />
              <Stat label="G" value={cur.g} big />
              <Stat label="A" value={cur.a} big />
              <Stat label="P" value={cur.pts} big />
              <div className="col-span-4 text-center text-[10px] text-faint">This season · NHL · {when(cur.retrieved_at)}</div>
            </>
          ) : tot.gp ? (
            <>
              <Stat label="NHL GP" value={tot.gp} />
              <Stat label="G" value={tot.g} />
              <Stat label="A" value={tot.a} />
              <Stat label="P" value={tot.pts} />
              <div className="col-span-4 text-center text-[10px] text-faint">NHL career (regular season)</div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  )
}

function WatchButton({ id, watched }: { id: number; watched: R[] }) {
  const [open, setOpen] = useState(false)
  const lists = useHk('hockey.watchlists', [], [open])
  const [priority, setPriority] = useState(2)
  const [notes, setNotes] = useState('')
  const [listId, setListId] = useState<number | ''>('')
  const add = () =>
    void hk('hockey.watch', { kind: 'player', id }, { listId: listId || undefined, priority, notes }).then(
      () => (toast('Added to your watchlist — JARVIS will monitor him.', 'info'), setOpen(false)),
      (e) => toast(errText(e), 'error')
    )
  return (
    <span className="relative">
      <Btn onClick={() => setOpen(!open)} testid="hockey-watch-btn">
        <Eye size={11} /> {watched.length ? `Watching (${watched.length})` : 'Watch'}
      </Btn>
      {open && (
        <div className="absolute z-30 mt-1 w-72 space-y-1.5 rounded-md border border-white/10 bg-[#07101c] p-2.5 text-[11.5px] shadow-xl" data-testid="hockey-watch-form">
          <select className="hud-input w-full" value={listId} onChange={(e) => setListId(e.target.value ? Number(e.target.value) : '')} aria-label="Watchlist">
            <option value="">{(lists.data as R[] | null)?.length ? 'First list' : 'New “Watchlist”'}</option>
            {((lists.data as R[] | null) ?? []).map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
          <select className="hud-input w-full" value={priority} onChange={(e) => setPriority(Number(e.target.value))} aria-label="Priority">
            <option value={1}>High priority (alerts notify)</option>
            <option value={2}>Normal priority</option>
            <option value={3}>Low priority</option>
          </select>
          <textarea className="hud-input w-full" rows={2} placeholder="Your notes (optional) — scouts may cite your observations" value={notes} onChange={(e) => setNotes(e.target.value)} aria-label="Notes" />
          <div className="flex gap-1.5">
            <Btn primary onClick={add} testid="hockey-watch-add">
              Add
            </Btn>
            {watched.map((w) => (
              <Btn key={w.itemId} onClick={() => void hk('hockey.unwatch', w.itemId).then(() => (toast('Removed from the watchlist.', 'info'), setOpen(false)))}>
                Remove from list {w.listId}
              </Btn>
            ))}
          </div>
        </div>
      )}
    </span>
  )
}

// ---------------------------------------------------------------- career
export function CareerTab({ v, openLeague }: { v: R; openLeague: (id: string) => void }) {
  const x = v.extras ?? {}
  const career = (x.career ?? []) as R[]
  const seasons = [...new Set(career.map((r) => Number(r.season)))].sort((a, b) => b - a)
  const [season, setSeason] = useState<number | null>(seasons[0] ?? null)
  // Per-season production across leagues (the league where he played most games), raw and NHL-equivalent.
  const bySeason = new Map<number, { gp: number; pts: number; adj: number | null; league: string }>()
  for (const r of career.filter((r) => r.level !== 'international')) {
    const cur = bySeason.get(Number(r.season))
    if (!cur || Number(r.gp ?? 0) > cur.gp) bySeason.set(Number(r.season), { gp: Number(r.gp ?? 0), pts: Number(r.pts ?? 0), adj: r.adjusted82 ?? null, league: String(r.league) })
  }
  const pts = [...bySeason.entries()].filter(([, s]) => s.gp >= 5).sort((a, b) => a[0] - b[0])
  const series = [
    { id: 'raw', label: 'Raw P/GP', color: SERIES[0], points: pts.map(([k, s]) => ({ x: Math.floor(k / 10000), y: s.pts / s.gp })) },
    ...(pts.some(([, s]) => s.adj !== null)
      ? [{ id: 'adj', label: 'NHLe P/GP', color: SERIES[1], points: pts.filter(([, s]) => s.adj !== null).map(([k, s]) => ({ x: Math.floor(k / 10000), y: (s.adj as number) / 82 })) }]
      : [])
  ]
  const seasonRows = (v.seasons as R[]).filter((r) => Number(r.season) === season)
  return (
    <div className="space-y-3" data-testid="hockey-career">
      <Panel title="Career timeline" right={<Label kind="stat" />}>
        {(x.stints as R[])?.length ? (
          <div className="flex flex-wrap items-stretch gap-1.5" data-testid="hockey-timeline">
            {(x.stints as R[]).map((s, i) => (
              <button key={i} onClick={() => s.leagueId && openLeague(s.leagueId)} className="min-w-[120px] rounded-md border border-white/[0.08] bg-black/25 px-2.5 py-1.5 text-left hover:border-[#8fd3ff]/40">
                <div className="text-[10px] text-faint">
                  {seasonLabel(s.from)}
                  {s.to !== s.from ? ` → ${seasonLabel(s.to)}` : ''}
                </div>
                <div className="truncate text-[12px] text-ink">{s.team}</div>
                <div className="text-[10.5px] text-[#8fd3ff]">{s.league}</div>
                <div className="text-[10px] text-faint">
                  {s.gp} GP · {s.pts} P
                </div>
              </button>
            ))}
          </div>
        ) : (
          <Empty>No career record loaded yet.</Empty>
        )}
        {(x.transfers as R[])?.filter((t) => t.crossLeague).length ? (
          <div className="mt-2 text-[11px] text-muted">
            League moves:{' '}
            {(x.transfers as R[])
              .filter((t) => t.crossLeague)
              .map((t) => `${seasonLabel(t.season)}: ${t.from} → ${t.to}`)
              .join(' · ')}
          </div>
        ) : null}
      </Panel>
      {series[0].points.length >= 2 && (
        <Panel title="Production by season" right="raw and league-adjusted">
          <LineChart title="Points per game by season" series={series} formatX={(x2) => `${x2}–${String(x2 + 1).slice(2)}`} formatY={(y) => y.toFixed(2)} height={200} />
          <p className="mt-1 text-[10.5px] text-faint">
            Each season shows the league where he played most games. NHL-equivalent = the league’s equivalency factor applied (approximate, from public research); leagues without a factor are not translated.
          </p>
        </Panel>
      )}
      <Panel
        title="Season"
        right={
          <select className="hud-input !h-6 !py-0 text-[11px]" value={season ?? ''} onChange={(e) => setSeason(Number(e.target.value))} aria-label="Season" data-testid="hockey-season-select">
            {seasons.map((s) => (
              <option key={s} value={s}>
                {seasonLabel(s)}
              </option>
            ))}
          </select>
        }
      >
        <table className="w-full text-[11.5px]">
          <thead className="text-[10px] tracking-wider text-faint uppercase">
            <tr>
              <Th>League</Th>
              <Th>Team</Th>
              <Th>Type</Th>
              <Th right>GP</Th>
              <Th right>G</Th>
              <Th right>A</Th>
              <Th right>P</Th>
              <Th right>+/-</Th>
              <Th right>PIM</Th>
              <Th right>PPP</Th>
            </tr>
          </thead>
          <tbody>
            {seasonRows.map((r, i) => (
              <tr key={i} className="border-t border-white/5">
                <Td className="text-[#8fd3ff]">{r.league}</Td>
                <Td>{r.team}</Td>
                <Td className="text-faint">{r.game_type === 3 ? 'Playoffs' : 'Regular'}</Td>
                <Td right>{r.gp ?? '—'}</Td>
                <Td right>{r.g ?? '—'}</Td>
                <Td right>{r.a ?? '—'}</Td>
                <Td right className="text-ink">
                  {r.pts ?? '—'}
                </Td>
                <Td right>{r.plus_minus ?? '—'}</Td>
                <Td right>{r.pim ?? '—'}</Td>
                <Td right>{r.pp_points ?? '—'}</Td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
      <div className="grid gap-3 lg:grid-cols-2">
        <Panel title="International" right="national team">
          {(x.international as R[])?.length ? (
            <table className="w-full text-[11.5px]" data-testid="hockey-international">
              <tbody>
                {(x.international as R[]).map((r, i) => (
                  <tr key={i} className="border-t border-white/5 first:border-0">
                    <Td className="text-faint">{seasonLabel(r.season)}</Td>
                    <Td>{r.leagueName}</Td>
                    <Td>{r.team}</Td>
                    <Td right>
                      {r.gp} GP · {r.pts ?? '—'} P
                    </Td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="text-[12px] text-faint">No international appearances in the NHL’s record of his career.</p>
          )}
        </Panel>
        <Panel title="Awards" right="NHL">
          {(x.awards as R[])?.length ? (
            <div className="space-y-0.5 text-[11.5px]" data-testid="hockey-awards">
              {(x.awards as R[]).map((a, i) => (
                <div key={i}>
                  🏆 <span className="text-ink">{a.trophy}</span> <span className="text-faint">{seasonLabel(a.season)}</span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-[12px] text-faint">No NHL awards recorded. Junior, European and international honours are not in the NHL’s record.</p>
          )}
        </Panel>
      </div>
      {(x.linked as R[])?.length ? (
        <Panel title="League feeds (linked records)" right="identity linked by name + birth date or nationality">
          <table className="w-full text-[11.5px]">
            <tbody>
              {(x.linked as R[]).map((r, i) => (
                <tr key={i} className="border-t border-white/5 first:border-0">
                  <Td className="text-[#8fd3ff]">{r.league}</Td>
                  <Td>{r.season ? seasonLabel(r.season) : '—'}</Td>
                  <Td>{r.team}</Td>
                  <Td right>
                    {r.gp ?? '—'} GP · {r.g ?? '—'} G · {r.pts ?? '—'} P
                  </Td>
                  <Td right>{r.xg !== null && r.xg !== undefined ? `xG ${f2(r.xg, 1)}` : ''}</Td>
                  <Td className="text-faint">
                    {r.link_method} ({Math.round(Number(r.link_confidence) * 100)}%)
                  </Td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      ) : null}
    </div>
  )
}

// ---------------------------------------------------------------- scouting
const scoutTone = (g: number | null) => (g === null ? 'muted' : g >= 7 ? 'good' : g >= 5 ? 'accent' : 'warn')

export function ScoutingTab({ id, v }: { id: number; v: R }) {
  const runs = (v.scouting ?? []) as R[]
  const latest = runs[0]
  const [open, setOpen] = useState<number | null>(null)
  const runId = open ?? latest?.id ?? null
  const run = useHk('hockey.scoutRun', [runId], [runId, latest?.status])
  const [busy, setBusy] = useState(false)
  const start = () => (
    setBusy(true),
    void hk('hockey.scout', id)
      .then(
        () => toast('The scouting department is evaluating him — reports appear here as they finish.', 'info'),
        (e) => toast(errText(e), 'error')
      )
      .finally(() => setBusy(false))
  )
  return (
    <div className="space-y-3" data-testid="hockey-scouting-tab">
      <Panel
        title="AI scouting department"
        right={
          <>
            <Label kind="ai" />
            <Btn primary busy={busy || latest?.status === 'running'} onClick={start} testid="hockey-scout-run">
              <Sparkles size={11} /> {latest ? 'New evaluation' : 'Evaluate'}
            </Btn>
          </>
        }
      >
        <p className="text-[11.5px] text-muted">
          Five specialist scouts (skating, offence, defence, analytics, development) and a lead scout. None has watched him: each works only from the numbered evidence in the database and must cite it; uncited claims are
          removed, and a scout without evidence in its area files “insufficient evidence”. Reports are permanent.
        </p>
        {runs.length > 1 && (
          <div className="mt-2 flex flex-wrap gap-1 text-[11px]">
            {runs.map((r) => (
              <button key={r.id} onClick={() => setOpen(r.id)} className={`rounded-sm border px-1.5 py-px ${r.id === runId ? 'border-[#8fd3ff]/50 text-[#bfe6ff]' : 'border-white/10 text-muted'}`}>
                {when(r.at)} · {r.status}
              </button>
            ))}
          </div>
        )}
      </Panel>
      {!latest && <Empty>No evaluation yet. Run one (it uses your AI provider: six short calls at most).</Empty>}
      {latest?.status === 'running' && (
        <Empty>
          <Loader2 size={14} className="mr-1 inline animate-spin" /> Scouts at work…
        </Empty>
      )}
      {run.data && run.data.run.status !== 'running' && <ScoutRun data={run.data} />}
    </div>
  )
}

export function ScoutRun({ data }: { data: R }) {
  const r = data.run
  const reports = data.reports as R[]
  const lead = reports.find((x) => x.scout === 'lead')
  return (
    <div className="space-y-3" data-testid="hockey-scout-run-view">
      {r.status === 'failed' && <Empty>The run failed: {r.error}</Empty>}
      {lead && (
        <Panel
          title={`Lead scout · ${when(r.at)}`}
          right={
            <>
              {r.model} · confidence {Math.round(lead.confidence * 100)}%
            </>
          }
        >
          {r.summary && <p className="text-[12.5px] text-ink">{r.summary}</p>}
          <div className="mt-2 grid gap-3 md:grid-cols-2">
            <ClaimList title="Strengths" items={lead.strengths} tone="text-[#4dffb8]" />
            <ClaimList title="Weaknesses" items={lead.weaknesses} tone="text-amber" />
          </div>
          {lead.projection && (
            <p className="mt-2 text-[12px] text-muted">
              <span className="text-faint">Projection: </span>
              {lead.projection}
            </p>
          )}
          {lead.uncertainty && (
            <p className="mt-1 text-[11.5px] text-faint">
              <span>Uncertainty: </span>
              {lead.uncertainty}
            </p>
          )}
        </Panel>
      )}
      {(r.disagreements as R[]).length > 0 && (
        <Panel title="Disagreements" right="recorded, with the reasoning" testid="hockey-disagreements">
          {(r.disagreements as R[]).map((d, i) => (
            <div key={i} className="border-t border-white/5 py-1.5 text-[12px] first:border-0">
              <div className="text-ink">
                {d.topic} <span className="text-faint">({(d.scouts as string[]).join(' vs ')})</span>
              </div>
              <div className="text-muted">{d.positions}</div>
              {d.resolution && <div className="text-[#8fd3ff]">Resolution: {d.resolution}</div>}
            </div>
          ))}
          {r.resolution && <p className="mt-1.5 text-[11.5px] text-muted">How the final assessment was reached: {r.resolution}</p>}
        </Panel>
      )}
      <div className="grid gap-3 lg:grid-cols-2">
        {reports
          .filter((x) => x.scout !== 'lead')
          .map((x) => (
            <Panel
              key={x.id}
              title={x.scoutName}
              right={x.insufficient ? <Pill tone="muted">insufficient evidence</Pill> : <Pill tone={scoutTone(x.grade) as never}>{x.grade !== null ? `${x.grade}/10` : 'no grade'}</Pill>}
            >
              {x.insufficient ? (
                <p className="text-[11.5px] text-faint">{x.uncertainty}</p>
              ) : (
                <>
                  <ClaimList title="Strengths" items={x.strengths} tone="text-[#4dffb8]" />
                  <ClaimList title="Weaknesses" items={x.weaknesses} tone="text-amber" />
                  {x.stat_context && <p className="mt-1 text-[11px] text-muted">{x.stat_context}</p>}
                  {x.projection && <p className="mt-1 text-[11px] text-muted">Projection: {x.projection}</p>}
                  <p className="mt-1 text-[10.5px] text-faint">
                    Uncertainty: {x.uncertainty} · confidence {Math.round(x.confidence * 100)}% · {x.model}
                  </p>
                </>
              )}
              <p className="mt-1 text-[10px] text-faint">Sources: {(x.sources as R[]).map((s) => s.source).join(' · ') || '—'}</p>
            </Panel>
          ))}
      </div>
      {(data.evidenceNow as R[]).length > 0 && (
        <details className="rounded-md border border-white/[0.07] bg-black/20 p-2.5 text-[11px]">
          <summary className="cursor-pointer text-muted">Evidence list ({(data.evidenceNow as R[]).length} items)</summary>
          <p className="mt-1 text-faint">{data.note}</p>
          {(data.evidenceNow as R[]).map((e) => (
            <div key={e.id} className="border-t border-white/5 py-0.5">
              <span className="text-[#8fd3ff]">[{e.id}]</span> <span className="text-faint">{e.kind}</span> {e.text} <span className="text-faint">— {e.source}</span>
            </div>
          ))}
        </details>
      )}
      {(data.predictions as R[]).length > 0 && <PredictionTable rows={data.predictions} />}
    </div>
  )
}

const ClaimList = ({ title, items, tone }: { title: string; items: string[]; tone: string }) =>
  items?.length ? (
    <div className="mt-1">
      <div className={`text-[10px] tracking-wider uppercase ${tone}`}>{title}</div>
      <ul className="mt-0.5 list-disc space-y-0.5 pl-4 text-[11.5px] text-muted">
        {items.map((s, i) => (
          <li key={i}>{s}</li>
        ))}
      </ul>
    </div>
  ) : null

export function PredictionTable({ rows, showPlayer = false, openPlayer }: { rows: R[]; showPlayer?: boolean; openPlayer?: (id: number) => void }) {
  return (
    <Panel title="Predictions (permanent record)" right="never rewritten; outcomes appended" testid="hockey-predictions-table">
      <table className="w-full text-[11.5px]">
        <thead className="text-[10px] tracking-wider text-faint uppercase">
          <tr>
            <Th>Made</Th>
            {showPlayer && <Th>Player</Th>}
            <Th>By</Th>
            <Th>Prediction</Th>
            <Th right>Conf.</Th>
            <Th>Outcome</Th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p.id} className="border-t border-white/5 align-top">
              <Td className="whitespace-nowrap text-faint">{String(p.made_at).slice(0, 10)}</Td>
              {showPlayer && (
                <Td>
                  <button className="hover:text-accent" onClick={() => openPlayer?.(p.player_id)}>
                    {p.player_name}
                  </button>
                </Td>
              )}
              <Td>{String(p.by).startsWith('model:') ? <Label kind="model" /> : <span className="text-[#cbb8ff]">{p.by}</span>}</Td>
              <Td className="text-muted">
                {p.statement}
                <span className="block text-[10px] text-faint">resolves after {String(p.horizon).slice(0, 10)}</span>
              </Td>
              <Td right>{Math.round(p.confidence * 100)}%</Td>
              <Td>
                {p.hit === null || p.hit === undefined ? (
                  <span className="text-faint">open</span>
                ) : p.hit === 1 ? (
                  <Pill tone="good">correct</Pill>
                ) : p.hit === 0 ? (
                  <Pill tone="bad">missed</Pill>
                ) : (
                  <Pill>unverifiable</Pill>
                )}
                {p.actual?.text && <span className="block text-[10px] text-faint">{p.actual.text}</span>}
              </Td>
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  )
}
