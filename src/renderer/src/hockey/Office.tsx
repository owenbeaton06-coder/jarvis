// Coaching (game preparation, the AI coaching staff, post-game analysis) and the Front Office (franchise
// planner, cap sheet from entered contracts, team predictions). Simulations are labelled hypothetical;
// AI recommendations must cite the numbered facts of the preparation report.
import { useState } from 'react'
import { Sparkles } from 'lucide-react'
import { errText } from '../lib/rpc'
import { toast } from '../state/store'
import { Btn, day, Empty, f2, hk, Label, Panel, Pill, Tabs, Td, Th, useHk, type R } from './kit'

function useTeams() {
  const st = useHk('hockey.standings')
  return ((st.data?.rows ?? []) as R[]).map((r) => ({ t: String(r.team), name: String(r.name), logo: r.logo as string | null })).sort((a, b) => a.name.localeCompare(b.name))
}
const TeamSelect = ({ value, onChange, label, teams }: { value: string; onChange: (v: string) => void; label: string; teams: { t: string; name: string }[] }) => (
  <select className="hud-input !h-7 !py-0 text-[11.5px]" value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
    <option value="">{label}…</option>
    {teams.map((x) => (
      <option key={x.t} value={x.t}>
        {x.name}
      </option>
    ))}
  </select>
)

// ================================================================ coaching
export function Coaching() {
  const [tab, setTab] = useState<'prep' | 'post'>('prep')
  return (
    <div className="space-y-3" data-testid="hockey-coaching">
      <Tabs
        tabs={[
          { id: 'prep', label: 'Game preparation' },
          { id: 'post', label: 'Post-game analysis' }
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === 'prep' ? <GamePrep /> : <PostGame />}
    </div>
  )
}

function GamePrep() {
  const teams = useTeams()
  const [a, setA] = useState('')
  const [b, setB] = useState('')
  const [prep, setPrep] = useState<R | null>(null)
  const [staff, setStaff] = useState<R | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const run = (k: string, m: string, f: (r: R) => void) => (
    setBusy(k),
    void hk(m, a, b)
      .then(f, (e) => toast(errText(e), 'error'))
      .finally(() => setBusy(null))
  )
  return (
    <div className="space-y-3">
      <Panel title="Matchup">
        <div className="flex flex-wrap items-center gap-1.5">
          <TeamSelect value={a} onChange={setA} label="Your team" teams={teams} />
          <span className="text-faint">vs</span>
          <TeamSelect value={b} onChange={setB} label="Opponent" teams={teams} />
          <Btn primary disabled={!a || !b || a === b} busy={busy === 'prep'} onClick={() => run('prep', 'hockey.gamePrep', (r) => (setPrep(r), setStaff(null)))} testid="hockey-gameprep-run">
            Prepare
          </Btn>
          <Btn disabled={!a || !b || a === b} busy={busy === 'staff'} onClick={() => run('staff', 'hockey.coachingStaff', (r) => (setStaff(r), setPrep(r.prep)))}>
            <Sparkles size={11} /> Ask the coaching staff
          </Btn>
        </div>
      </Panel>
      {prep && (
        <>
          <div className="grid gap-3 xl:grid-cols-[1.3fr_1fr]">
            <Panel title={`Scouting report: ${prep.opp}`} right={<Label kind="stat" />} testid="hockey-gameprep">
              <ol className="space-y-0.5 text-[11.5px]">
                {(prep.facts as R[]).map((f) => (
                  <li key={f.id}>
                    <span className="text-[#8fd3ff]">[{f.id}]</span> {f.text} <span className="text-faint">({f.source})</span>
                  </li>
                ))}
              </ol>
              <p className="mt-1.5 text-[10.5px] text-faint">{prep.note}</p>
            </Panel>
            <Panel title="Statistical edges">
              {(prep.edges as R[]).length ? (
                (prep.edges as R[]).map((e) => (
                  <div key={e.measure} className="text-[11.5px]">
                    <Pill tone={e.favours === prep.team ? 'good' : 'warn'}>{e.favours}</Pill> {e.measure} <span className="text-faint">({e.ranks})</span>
                  </div>
                ))
              ) : (
                <p className="text-[12px] text-faint">No measure separates the teams by 8+ league places.</p>
              )}
              <div className="mt-2 text-[11.5px] text-muted">
                Recent form ({prep.opp}): {(prep.form as R[]).map((f) => f.result).join(' ') || '—'}
              </div>
            </Panel>
          </div>
          {staff && (
            <Panel title="Coaching staff" right={<Label kind="ai" />} testid="hockey-staff">
              <div className="grid gap-3 lg:grid-cols-2">
                {(staff.staff as R[]).map((s) => (
                  <div key={s.role} className="rounded-md border border-white/[0.06] bg-black/20 p-2.5 text-[11.5px]">
                    <div className="text-ink">{s.role}</div>
                    <ul className="mt-1 list-disc space-y-0.5 pl-4 text-muted">
                      {(s.recommendations as string[]).map((r, i) => (
                        <li key={i}>{r}</li>
                      ))}
                    </ul>
                    {(s.risks as string[]).length > 0 && <div className="mt-1 text-amber">Risks: {(s.risks as string[]).join(' · ')}</div>}
                    {s.unknowns && <div className="mt-1 text-[10.5px] text-faint">Unknowns: {s.unknowns}</div>}
                  </div>
                ))}
              </div>
              <p className="mt-1.5 text-[10.5px] text-faint">{staff.label}</p>
            </Panel>
          )}
        </>
      )}
    </div>
  )
}

function PostGame() {
  const games = useHk('hockey.recentGames')
  const [g, setG] = useState<R | null>(null)
  const [busy, setBusy] = useState(false)
  return (
    <div className="space-y-3">
      <Panel title="Recent NHL games">
        {((games.data as unknown as R[]) ?? []).length ? (
          <div className="flex flex-wrap gap-1.5">
            {((games.data as unknown as R[]) ?? []).map((x) => (
              <button
                key={x.id}
                className="rounded-sm border border-white/10 px-2 py-0.5 text-[11px] text-muted hover:border-[#8fd3ff]/40"
                onClick={() => (
                  setBusy(true),
                  void hk('hockey.postGame', x.id)
                    .then(setG, (e) => toast(errText(e), 'error'))
                    .finally(() => setBusy(false))
                )}
              >
                {day(x.start)} {x.away} {x.away_score}–{x.home_score} {x.home}
              </button>
            ))}
          </div>
        ) : (
          <Empty>No finished NHL games stored yet (they load with the schedule).</Empty>
        )}
        {busy && <p className="mt-1 text-[11px] text-faint">Reading the boxscore and play-by-play…</p>}
      </Panel>
      {g && (
        <Panel title={`${g.away.abbrev} ${g.away.score} – ${g.home.score} ${g.home.abbrev}${g.ending && g.ending !== 'REG' ? ` (${g.ending})` : ''}`} right={g.date} testid="hockey-postgame">
          <div className="grid gap-3 lg:grid-cols-3 text-[11.5px]">
            <div>
              <div className="mb-1 text-[10px] tracking-wider text-faint uppercase">Shots on goal by period</div>
              {(g.shotsByPeriod as R[]).map((p) => (
                <div key={p.period}>
                  P{p.period}: {g.away.abbrev} {p.away} – {p.home} {g.home.abbrev}
                </div>
              ))}
              <div className="text-ink">
                Total: {g.away.sog} – {g.home.sog}
              </div>
            </div>
            <div>
              <div className="mb-1 text-[10px] tracking-wider text-faint uppercase">Goals</div>
              {(g.goals as R[]).map((x, i) => (
                <div key={i}>
                  P{x.period} {x.time} <span className="text-ink">{x.team}</span> {x.scorer} {x.strength !== 'even strength' && <Pill>{x.strength}</Pill>}
                </div>
              ))}
            </div>
            <div>
              <div className="mb-1 text-[10px] tracking-wider text-faint uppercase">Top performers · goalies</div>
              {(g.stars as R[]).slice(0, 5).map((s, i) => (
                <div key={i}>
                  {s.name} ({s.team}) {s.g}G {s.a}A · {s.sog} SOG
                </div>
              ))}
              {(g.goalies as R[]).map((x, i) => (
                <div key={i} className="text-muted">
                  {x.name} ({x.team}) {x.saves} · {x.svPct !== null ? Number(x.svPct).toFixed(3) : '—'}
                </div>
              ))}
            </div>
          </div>
          <p className="mt-1.5 text-[10.5px] text-faint">{g.note}</p>
        </Panel>
      )}
    </div>
  )
}

// ================================================================ front office
export function FrontOffice() {
  const teams = useTeams()
  const [team, setTeam] = useState('')
  const [tab, setTab] = useState<'plan' | 'cap' | 'predictions'>('plan')
  return (
    <div className="space-y-3" data-testid="hockey-frontoffice">
      <div className="flex flex-wrap items-center gap-2">
        <TeamSelect value={team} onChange={setTeam} label="Team" teams={teams} />
        <Tabs
          tabs={[
            { id: 'plan', label: 'Franchise planner' },
            { id: 'cap', label: 'Cap sheet' },
            { id: 'predictions', label: 'Team predictions' }
          ]}
          value={tab}
          onChange={setTab}
        />
      </div>
      {tab === 'predictions' ? <TeamPredictions team={team} /> : !team ? <Empty>Choose a team.</Empty> : tab === 'plan' ? <Franchise team={team} /> : <CapSheet team={team} />}
    </div>
  )
}

function Franchise({ team }: { team: string }) {
  const f = useHk('hockey.franchise', [team], [team])
  if (f.error) return <Empty>{f.error}</Empty>
  if (!f.data) return null
  const d = f.data
  return (
    <div className="space-y-3" data-testid="hockey-franchise">
      <p className="rounded-sm border border-amber/30 bg-amber/5 px-3 py-2 text-[12px] text-amber">
        {d.label} {d.method}
      </p>
      <Panel title="Roster projection (points per 82)">
        <table className="w-full text-[11.5px]">
          <thead className="text-[10px] tracking-wider text-faint uppercase">
            <tr>
              <Th>Player</Th>
              <Th right>Age</Th>
              {(d.years as string[]).map((y) => (
                <Th key={y} right>
                  {y}
                </Th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(d.players as R[]).map((p) => (
              <tr key={p.id} className="border-t border-white/5">
                <Td>
                  {p.name} <span className="text-faint">{p.position}</span>
                </Td>
                <Td right>{p.age ?? '—'}</Td>
                {(p.projected82 as (number | null)[]).map((x, i) => (
                  <Td key={i} right className={i === 0 ? 'text-ink' : ''}>
                    {x === null ? '—' : x.toFixed(0)}
                  </Td>
                ))}
              </tr>
            ))}
            <tr className="border-t border-white/15 text-ink">
              <Td>Total (current skaters)</Td>
              <Td />
              {(d.totals as number[]).map((t, i) => (
                <Td key={i} right>
                  {t.toFixed(0)}
                </Td>
              ))}
            </tr>
          </tbody>
        </table>
      </Panel>
      <div className="grid gap-3 xl:grid-cols-2">
        <Panel title="Prospect pipeline" right="translated to the NHL">
          {(d.prospects as R[]).length ? (
            (d.prospects as R[]).slice(0, 12).map((p) => (
              <div key={p.id} className="text-[11.5px]">
                {p.name}{' '}
                <span className="text-faint">
                  {p.position}, {p.age ?? '?'}
                </span>{' '}
                {p.translation ? (
                  <span className="text-muted">
                    — {p.translation.low.toFixed(0)}–{p.translation.high.toFixed(0)} NHL pts/82 from {p.translation.from} ({p.translation.confidence})
                  </span>
                ) : (
                  <span className="text-faint">— no translatable season yet</span>
                )}
              </div>
            ))
          ) : (
            <p className="text-[12px] text-faint">No prospects loaded.</p>
          )}
        </Panel>
        <Panel title="Own first-round picks" right="valued by historical outcomes">
          {(d.picks as R[]).map((p) => (
            <div key={p.year} className="text-[11.5px]">
              {p.year} round 1 — likely #{p.likelySlot}:{' '}
              {p.value?.regular !== null && p.value?.regular !== undefined ? `${Math.round(p.value.regular * 100)}% of such picks reached 82 NHL games` : 'not enough draft history loaded yet'}
            </div>
          ))}
        </Panel>
      </div>
      <Panel title="Strategies">
        <div className="grid gap-3 lg:grid-cols-3">
          {(d.strategies as R[]).map((s) => (
            <div key={s.id} className="rounded-md border border-white/[0.06] bg-black/20 p-2.5 text-[11.5px]">
              <div className="text-ink">{s.title}</div>
              <p className="text-muted">{s.detail}</p>
              <p className="mt-1 text-faint">Relies on: {(s.relies as string[]).join(', ') || '—'}</p>
            </div>
          ))}
        </div>
      </Panel>
    </div>
  )
}

function CapSheet({ team }: { team: string }) {
  const c = useHk('hockey.capSheet', [team], [team])
  const [cap, setCap] = useState('')
  if (!c.data) return null
  return (
    <Panel title="Cap sheet" right={`cap $${c.data.cap}M · ${c.data.capSource}`} testid="hockey-capsheet">
      <p className={`mb-2 text-[12px] ${c.data.space === null ? 'text-amber' : 'text-[#4dffb8]'}`}>{c.data.space === null ? c.data.note : `Cap space: $${f2(c.data.space)}M (used $${f2(c.data.used)}M).`}</p>
      <table className="w-full text-[11.5px]">
        <tbody>
          {(c.data.rows as R[]).map((r) => (
            <tr key={r.id} className="border-t border-white/5 first:border-0">
              <Td>{r.name}</Td>
              <Td className="text-faint">{r.position}</Td>
              <Td right>{r.cap_hit !== null ? `$${f2(r.cap_hit)}M × ${r.years}` : <span className="text-faint">not recorded</span>}</Td>
              <Td className="text-faint">{r.source ?? ''}</Td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-2 flex items-center gap-1.5 text-[11.5px]">
        <input className="hud-input !h-7 w-28 !py-0" placeholder="Cap ($M)" value={cap} onChange={(e) => setCap(e.target.value)} aria-label="Salary cap" />
        <Btn disabled={!Number(cap)} onClick={() => void hk('hockey.setCap', Number(cap), 'Entered by you').then(() => (setCap(''), c.reload()))}>
          Set cap
        </Btn>
        <span className="text-faint">Enter contracts with their source on each player’s profile (Overview → Contract).</span>
      </div>
    </Panel>
  )
}

function TeamPredictions({ team }: { team: string }) {
  const p = useHk('hockey.teamPredictions', [team || undefined], [team])
  if (!p.data) return null
  return (
    <Panel
      title="Team predictions (permanent record)"
      right={p.data.accuracy !== null ? `accuracy ${Math.round(p.data.accuracy * 100)}% · MAE ${f2(p.data.meanAbsError, 1)} pts` : 'none resolved yet'}
      testid="hockey-team-predictions"
    >
      {(p.data.rows as R[]).length ? (
        <table className="w-full text-[11.5px]">
          <tbody>
            {(p.data.rows as R[]).slice(0, 60).map((r) => (
              <tr key={r.id} className="border-t border-white/5 first:border-0">
                <Td className="text-faint">{String(r.made_at).slice(0, 10)}</Td>
                <Td>{r.statement}</Td>
                <Td right>{Math.round(r.confidence * 100)}%</Td>
                <Td>{r.hit === null || r.hit === undefined ? <span className="text-faint">open</span> : r.hit === 1 ? <Pill tone="good">correct ({r.actual})</Pill> : <Pill tone="bad">missed ({r.actual})</Pill>}</Td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <Empty>No team predictions yet (recorded monthly by the research job).</Empty>
      )}
      <p className="mt-1.5 text-[10.5px] text-faint">{p.data.note}</p>
    </Panel>
  )
}
