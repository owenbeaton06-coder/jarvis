// Player Database — every player JARVIS knows (the NHL database plus players known only from league
// feeds), searchable and filterable by league, team, position, age, nationality, draft eligibility,
// status and statistics, with league-adjusted production beside the raw numbers.
import { useEffect, useState } from 'react'
import { nextDraftYear, seasonLabel } from '@shared/hockey'
import { Btn, Empty, f2, Flag, Headshot, Panel, Pill, Td, Th, useHk, type R } from './kit'

type F = {
  q?: string
  league?: string
  team?: string
  position?: string
  nationality?: string
  ageMin?: number
  ageMax?: number
  draftEligible?: number
  minGp?: number
  minPts?: number
  minPpg?: number
  status?: string
  sort?: string
  offset?: number
}

export function Directory({ openPlayer, openLeaguePlayer, initial }: { openPlayer: (id: number) => void; openLeaguePlayer: (league: string, ext: string) => void; initial?: F }) {
  const [f, setF] = useState<F>({ sort: 'pts', ...initial })
  const [q, setQ] = useState(initial?.q ?? '')
  useEffect(() => {
    const t = setTimeout(() => setF((x) => ({ ...x, q: q.trim() || undefined, offset: 0 })), 250)
    return () => clearTimeout(t)
  }, [q])
  const d = useHk('hockey.directory', [{ ...f, limit: 100 }], [JSON.stringify(f)])
  const leagues = useHk('hockey.leagues')
  const nats = useHk('hockey.nationalities')
  const set = (k: keyof F, v: unknown) => setF({ ...f, [k]: v === '' || v === undefined || (typeof v === 'number' && Number.isNaN(v)) ? undefined : v, offset: 0 })
  const draftYear = nextDraftYear(new Date())
  const num = (s: string) => (s === '' ? undefined : Number(s))
  return (
    <div className="space-y-3" data-testid="hockey-directory">
      <Panel title="Player database" right={d.data ? `${d.data.total} players` : ''}>
        <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
          <input className="hud-input !h-7 w-48 !py-0" placeholder="Name…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter by name" data-testid="hockey-directory-q" />
          <select className="hud-input !h-7 !py-0" value={f.league ?? ''} onChange={(e) => set('league', e.target.value)} aria-label="League" data-testid="hockey-directory-league">
            <option value="">All leagues</option>
            {((leagues.data as unknown as R[]) ?? []).map((l) => (
              <option key={l.id} value={l.id}>
                {l.short}
              </option>
            ))}
          </select>
          <input className="hud-input !h-7 w-24 !py-0" placeholder="Team" value={f.team ?? ''} onChange={(e) => set('team', e.target.value)} aria-label="Team" />
          <select className="hud-input !h-7 !py-0" value={f.position ?? ''} onChange={(e) => set('position', e.target.value)} aria-label="Position">
            <option value="">All positions</option>
            <option value="F">Forwards</option>
            <option value="C">Centres</option>
            <option value="L">Left wings</option>
            <option value="R">Right wings</option>
            <option value="D">Defence</option>
            <option value="G">Goalies</option>
          </select>
          <select className="hud-input !h-7 !py-0" value={f.nationality ?? ''} onChange={(e) => set('nationality', e.target.value)} aria-label="Nationality" data-testid="hockey-directory-nat">
            <option value="">All nationalities</option>
            {((nats.data as unknown as R[]) ?? []).map((n) => (
              <option key={n.code} value={n.code}>
                {n.name} ({n.n})
              </option>
            ))}
          </select>
          <input className="hud-input !h-7 w-16 !py-0" placeholder="Age ≥" inputMode="numeric" value={f.ageMin ?? ''} onChange={(e) => set('ageMin', num(e.target.value))} aria-label="Minimum age" />
          <input className="hud-input !h-7 w-16 !py-0" placeholder="Age ≤" inputMode="numeric" value={f.ageMax ?? ''} onChange={(e) => set('ageMax', num(e.target.value))} aria-label="Maximum age" />
          <select className="hud-input !h-7 !py-0" value={f.status ?? ''} onChange={(e) => set('status', e.target.value)} aria-label="Status">
            <option value="">Any status</option>
            <option value="active">Active</option>
            <option value="prospect">NHL prospects</option>
            <option value="historical">Historical / inactive</option>
          </select>
          <button
            aria-pressed={!!f.draftEligible}
            onClick={() => set('draftEligible', f.draftEligible ? undefined : draftYear)}
            className={`rounded-sm border px-2 py-0.5 ${f.draftEligible ? 'border-amber/50 text-amber' : 'border-white/10 text-muted'}`}
            data-testid="hockey-directory-eligible"
          >
            Draft-eligible {draftYear}
          </button>
          <input className="hud-input !h-7 w-16 !py-0" placeholder="GP ≥" inputMode="numeric" value={f.minGp ?? ''} onChange={(e) => set('minGp', num(e.target.value))} aria-label="Minimum games" />
          <input className="hud-input !h-7 w-16 !py-0" placeholder="P ≥" inputMode="numeric" value={f.minPts ?? ''} onChange={(e) => set('minPts', num(e.target.value))} aria-label="Minimum points" />
          <input className="hud-input !h-7 w-20 !py-0" placeholder="P/GP ≥" inputMode="decimal" value={f.minPpg ?? ''} onChange={(e) => set('minPpg', num(e.target.value))} aria-label="Minimum points per game" />
          <select className="hud-input !h-7 !py-0" value={f.sort ?? 'pts'} onChange={(e) => set('sort', e.target.value)} aria-label="Sort">
            <option value="pts">Sort: points</option>
            <option value="ppg">Points per game</option>
            <option value="adjusted">League-adjusted pts/82</option>
            <option value="g">Goals</option>
            <option value="age">Youngest</option>
            <option value="name">Name</option>
          </select>
        </div>
        {d.data && <p className="mt-1.5 text-[10.5px] text-faint">{d.data.method}</p>}
      </Panel>
      {d.error && <Empty>{d.error}</Empty>}
      {d.data && (
        <Panel title="Results" right={`${(f.offset ?? 0) + 1}–${Math.min((f.offset ?? 0) + 100, d.data.total)} of ${d.data.total}`}>
          {(d.data.rows as R[]).length ? (
            <table className="w-full text-[11.5px]" data-testid="hockey-directory-rows">
              <thead className="text-[10px] tracking-wider text-faint uppercase">
                <tr>
                  <Th>Player</Th>
                  <Th>Pos</Th>
                  <Th right>Age</Th>
                  <Th>League · team</Th>
                  <Th>Season</Th>
                  <Th right>GP</Th>
                  <Th right>G</Th>
                  <Th right>P</Th>
                  <Th right>P/GP</Th>
                  <Th right>Adj. pts/82</Th>
                  <Th>Status</Th>
                </tr>
              </thead>
              <tbody>
                {(d.data.rows as R[]).map((r) => (
                  <tr key={r.key} className="border-t border-white/5 hover:bg-white/[0.03]">
                    <Td>
                      <button className="flex items-center gap-1.5 text-left hover:text-accent" onClick={() => (r.kind === 'nhl' ? openPlayer(r.player_id) : openLeaguePlayer(r.ext_league, r.ext_id))}>
                        <Headshot src={r.headshot} name={r.name} size={24} />
                        <span>{r.name}</span> <Flag code={r.nationality} />
                      </button>
                    </Td>
                    <Td>{r.position ?? '—'}</Td>
                    <Td right>{r.age ?? '—'}</Td>
                    <Td>
                      <span className="text-[#8fd3ff]">{r.stat_league ?? r.league ?? '—'}</span> <span className="text-faint">{r.team ?? ''}</span>
                    </Td>
                    <Td className="text-faint">{r.season ? seasonLabel(r.season) : '—'}</Td>
                    <Td right>{r.gp ?? '—'}</Td>
                    <Td right>{r.g ?? '—'}</Td>
                    <Td right className="text-ink">
                      {r.pts ?? '—'}
                    </Td>
                    <Td right>{f2(r.ppg)}</Td>
                    <Td right>{r.adjusted82 !== null ? f2(r.adjusted82, 1) : <span className="text-faint">n/t</span>}</Td>
                    <Td>{r.status === 'prospect' ? <Pill tone="accent">prospect</Pill> : r.status === 'historical' ? <Pill>historical</Pill> : <Pill tone="good">active</Pill>}</Td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Empty>No player matches these filters.</Empty>
          )}
          <div className="mt-2 flex gap-1.5">
            <Btn disabled={!f.offset} onClick={() => setF({ ...f, offset: Math.max(0, (f.offset ?? 0) - 100) })}>
              Previous
            </Btn>
            <Btn disabled={(f.offset ?? 0) + 100 >= d.data.total} onClick={() => setF({ ...f, offset: (f.offset ?? 0) + 100 })}>
              Next
            </Btn>
            <span className="ml-auto text-[10.5px] text-faint">n/t = league without an established NHL-equivalency factor (not translated)</span>
          </div>
        </Panel>
      )}
    </div>
  )
}
