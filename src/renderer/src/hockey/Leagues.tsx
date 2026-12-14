// League Centre — every competition in the registry, grouped by region with its mark, country flag and
// coverage (what JARVIS actually has for it); a league page with standings, clubs, scorers, schedule,
// results and players from the NHL database who played there; club pages for league-feed clubs; and
// settings to connect a league's feed (a league-issued key) or add a new competition — no rebuild needed.
import { useState } from 'react'
import { ArrowLeft, Plus, RefreshCw } from 'lucide-react'
import { seasonLabel } from '@shared/hockey'
import { errText } from '../lib/rpc'
import { toast } from '../state/store'
import { Btn, day, Empty, f2, Flag, Headshot, hk, Logo, Panel, Pill, Td, Th, time, toi, useHk, when, type R } from './kit'

const REGIONS: { id: string; label: string }[] = [
  { id: 'north-america', label: 'North America' },
  { id: 'eurasia', label: 'Russia and Eurasia' },
  { id: 'europe', label: 'Europe' },
  { id: 'international', label: 'International' }
]

export function LeagueCentre({
  league,
  setLeague,
  openPlayer,
  openTeam,
  openLeaguePlayer
}: {
  league: string | null
  setLeague: (id: string | null) => void
  openPlayer: (id: number) => void
  openTeam: (t: string) => void
  openLeaguePlayer: (league: string, ext: string) => void
}) {
  const [club, setClub] = useState<string | null>(null)
  if (league && club) return <ClubView league={league} club={club} back={() => setClub(null)} openPlayer={openPlayer} openLeaguePlayer={openLeaguePlayer} />
  if (league) return <LeagueView id={league} back={() => setLeague(null)} openClub={(k) => (league === 'NHL' ? openTeam(k) : setClub(k))} openPlayer={openPlayer} openLeaguePlayer={openLeaguePlayer} />
  return <LeagueGrid open={(id) => (setClub(null), setLeague(id))} />
}

function LeagueGrid({ open }: { open: (id: string) => void }) {
  const l = useHk('hockey.leagues')
  const [adding, setAdding] = useState(false)
  if (l.error) return <Empty>{l.error}</Empty>
  if (!l.data) return null
  const rows = l.data as unknown as R[]
  return (
    <div className="space-y-3" data-testid="hockey-leagues">
      <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-muted">
        <span>
          {rows.length} competitions · {rows.filter((r) => r.connected).length} with a connected data feed · the rest show identity and the career records of players in the NHL database.
        </span>
        <span className="ml-auto">
          <Btn onClick={() => setAdding(!adding)} testid="hockey-add-league">
            <Plus size={11} /> Add a competition
          </Btn>
        </span>
      </div>
      {adding && <AddLeague done={() => (setAdding(false), l.reload())} />}
      {REGIONS.map((reg) => (
        <Panel key={reg.id} title={reg.label}>
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
            {rows
              .filter((r) => r.region === reg.id)
              .map((r) => (
                <button
                  key={r.id}
                  onClick={() => open(r.id)}
                  className="flex items-center gap-2.5 rounded-md border border-white/[0.07] bg-black/20 px-2.5 py-2 text-left hover:border-[#8fd3ff]/40"
                  data-testid={`hockey-league-${r.id}`}
                >
                  <Logo src={r.logo} name={r.name} size={34} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 truncate text-[12.5px] text-ink">
                      {r.short} <Flag code={r.country} />
                    </div>
                    <div className="truncate text-[10.5px] text-faint">{r.name}</div>
                    <div className="mt-0.5 flex flex-wrap gap-1">
                      {r.connected ? <Pill tone="good">live data</Pill> : r.provider === 'hockeytech' ? <Pill tone="warn">needs key</Pill> : <Pill>no open feed</Pill>}
                      {r.coverage.careerPlayers > 0 && <Pill tone="accent">{r.coverage.careerPlayers} careers</Pill>}
                      {r.nhle !== null && <Pill tone="violet">NHLe {r.nhle}</Pill>}
                    </div>
                  </div>
                </button>
              ))}
          </div>
        </Panel>
      ))}
      <p className="text-[10.5px] text-faint">
        League marks come from the leagues’ own asset hosts or Wikimedia Commons (with licence); where none is available a monogram is shown instead — JARVIS never draws its own logos.
      </p>
    </div>
  )
}

function AddLeague({ done }: { done: () => void }) {
  const [f, setF] = useState({ id: '', name: '', region: 'europe', country: '', level: 'pro', tier: '', aliases: '', nhle: '' })
  const save = () =>
    void hk('hockey.addLeague', {
      id: f.id.trim().toUpperCase(),
      name: f.name.trim(),
      region: f.region,
      country: f.country.trim().toUpperCase() || null,
      level: f.level,
      tier: f.tier ? Number(f.tier) : null,
      aliases: f.aliases
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean),
      nhle: f.nhle ? Number(f.nhle) : null
    }).then(
      () => (toast('Competition added.', 'info'), done()),
      (e) => toast(errText(e), 'error')
    )
  return (
    <Panel title="Add a competition" right="stored in the registry — no rebuild">
      <div className="grid gap-1.5 text-[11.5px] sm:grid-cols-4">
        <input className="hud-input" placeholder="Id (e.g. AlpsHL → ALPS)" value={f.id} onChange={(e) => setF({ ...f, id: e.target.value })} aria-label="League id" />
        <input className="hud-input sm:col-span-2" placeholder="Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} aria-label="League name" />
        <input className="hud-input" placeholder="Country (ISO, e.g. IT,AT)" value={f.country} onChange={(e) => setF({ ...f, country: e.target.value })} aria-label="Country" />
        <select className="hud-input" value={f.region} onChange={(e) => setF({ ...f, region: e.target.value })} aria-label="Region">
          {REGIONS.map((r) => (
            <option key={r.id} value={r.id}>
              {r.label}
            </option>
          ))}
        </select>
        <select className="hud-input" value={f.level} onChange={(e) => setF({ ...f, level: e.target.value })} aria-label="Level">
          <option value="pro">Professional</option>
          <option value="junior">Junior</option>
          <option value="college">College</option>
          <option value="international">International</option>
        </select>
        <input className="hud-input" placeholder="Tier (1 = top)" value={f.tier} onChange={(e) => setF({ ...f, tier: e.target.value })} aria-label="Tier" />
        <input className="hud-input" placeholder="NHLe factor (optional)" value={f.nhle} onChange={(e) => setF({ ...f, nhle: e.target.value })} aria-label="NHLe factor" />
        <input
          className="hud-input sm:col-span-3"
          placeholder="Names other sources use (comma-separated, e.g. AlpsHL, Alps)"
          value={f.aliases}
          onChange={(e) => setF({ ...f, aliases: e.target.value })}
          aria-label="Aliases"
        />
        <Btn primary onClick={save} disabled={!f.id || !f.name} testid="hockey-add-league-save">
          Save
        </Btn>
      </div>
      <p className="mt-1.5 text-[10.5px] text-faint">
        Aliases link career rows from the NHL database (e.g. “AlpsHL”) to this competition. A factor is optional: without one, production there is shown raw and not translated.
      </p>
    </Panel>
  )
}

function LeagueView({
  id,
  back,
  openClub,
  openPlayer,
  openLeaguePlayer
}: {
  id: string
  back: () => void
  openClub: (k: string) => void
  openPlayer: (id: number) => void
  openLeaguePlayer: (league: string, ext: string) => void
}) {
  const v = useHk('hockey.league', [id], [id])
  const [busy, setBusy] = useState(false)
  const [key, setKey] = useState('')
  if (v.error) return <Empty>{v.error}</Empty>
  if (!v.data) return null
  const d = v.data
  const l = d.league
  const sync = () => (
    setBusy(true),
    void hk('hockey.syncLeague', id)
      .then(
        (r) => toast(String(r), 'info'),
        (e) => toast(errText(e), 'error')
      )
      .finally(() => (setBusy(false), v.reload()))
  )
  return (
    <div className="space-y-3" data-testid="hockey-league-view">
      <button className="inline-flex items-center gap-1 text-[11.5px] text-accent hover:underline" onClick={back}>
        <ArrowLeft size={12} /> All leagues
      </button>
      <div className="flex flex-wrap items-center gap-4 rounded-lg border border-white/[0.08] bg-[linear-gradient(115deg,rgba(28,72,128,0.3),rgba(6,12,22,0.85)_60%)] p-4">
        <Logo src={l.logo} name={l.name} size={72} />
        <div className="min-w-0 flex-1">
          <div className="text-[22px] text-ink" data-testid="hockey-league-name">
            {l.name}
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[12px] text-muted">
            <Flag code={l.country} withName />
            <span className="capitalize">{l.level}</span>
            {l.tier && <span>tier {l.tier}</span>}
            {l.founded && <span>since {l.founded}</span>}
            <span>{l.format}</span>
            {l.website && (
              <a className="text-accent hover:underline" href={l.website} onClick={(e) => (e.preventDefault(), void hk('app.openExternal', l.website))}>
                website
              </a>
            )}
          </div>
          <div className="mt-1 text-[11px] text-faint">{d.nhleNote}</div>
          {l.logo_source && <div className="text-[10px] text-faint">Logo: {l.logo_source}</div>}
        </div>
        <div className="text-right text-[11px]">
          <div className={l.connected ? 'text-[#4dffb8]' : 'text-amber'} data-testid="hockey-league-status">
            {l.status}
          </div>
          {l.connected && (
            <Btn busy={busy} onClick={sync}>
              <RefreshCw size={11} /> Sync now
            </Btn>
          )}
        </div>
      </div>
      {l.provider === 'hockeytech' && (
        <Panel title="Connect this league’s feed">
          <p className="text-[11.5px] text-muted">
            {l.short} publishes its statistics through HockeyTech, whose feed needs a key issued by the league. JARVIS does not include one. If you have a key, it is stored in your Keychain and never shown again.
          </p>
          <div className="mt-1.5 flex gap-1.5">
            <input className="hud-input flex-1" type="password" placeholder="HockeyTech key" value={key} onChange={(e) => setKey(e.target.value)} aria-label="HockeyTech key" />
            <Btn
              onClick={() =>
                void hk('hockey.setLeagueKey', id, key).then(
                  (r) => (toast(r.status, 'info'), setKey(''), v.reload()),
                  (e) => toast(errText(e), 'error')
                )
              }
              disabled={!key.trim()}
            >
              Save key
            </Btn>
            {l.connected && <Btn onClick={() => void hk('hockey.setLeagueKey', id, '').then(() => v.reload())}>Remove</Btn>}
          </div>
        </Panel>
      )}
      {d.missing.length > 0 && (
        <p className="rounded-sm border border-amber/25 bg-amber/5 px-3 py-2 text-[11.5px] text-amber" data-testid="hockey-league-missing">
          Not available for {l.short}: {d.missing.join(', ')}.{!l.connected ? ' No open data source is connected for this league.' : ''}
        </p>
      )}
      <div className="grid gap-3 xl:grid-cols-[1.25fr_1fr]">
        {(d.standings as R[]).length > 0 && (
          <Panel title={`Standings · ${d.season}`} testid="hockey-league-standings">
            <table className="w-full text-[11.5px]">
              <thead className="text-[10px] tracking-wider text-faint uppercase">
                <tr>
                  <Th right>#</Th>
                  <Th>Club</Th>
                  <Th right>GP</Th>
                  <Th right>W</Th>
                  <Th right>L</Th>
                  <Th right>OTL</Th>
                  <Th right>GF</Th>
                  <Th right>GA</Th>
                  <Th right>PTS</Th>
                </tr>
              </thead>
              <tbody>
                {(d.standings as R[]).map((s, i) => (
                  <tr key={s.team_key} className="border-t border-white/5 hover:bg-white/[0.03]">
                    <Td right className="text-faint">
                      {s.rank ?? i + 1}
                    </Td>
                    <Td>
                      <button className="flex items-center gap-1.5 hover:text-accent" onClick={() => openClub(String(s.team_key))}>
                        <Logo src={s.logo} name={String(s.name ?? s.team_key)} size={18} />
                        {s.name ?? s.team_key}
                      </button>
                    </Td>
                    <Td right>{s.gp}</Td>
                    <Td right>{s.w}</Td>
                    <Td right>{s.l}</Td>
                    <Td right>{s.otl ?? '—'}</Td>
                    <Td right>{s.gf}</Td>
                    <Td right>{s.ga}</Td>
                    <Td right className="text-ink">
                      {s.pts}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>
        )}
        {(d.scorers as R[]).length > 0 && (
          <Panel title="Scoring leaders" right={l.short}>
            <table className="w-full text-[11.5px]">
              <tbody>
                {(d.scorers as R[]).slice(0, 15).map((p, i) => (
                  <tr key={i} className="border-t border-white/5 first:border-0">
                    <Td className="text-faint">{i + 1}</Td>
                    <Td>
                      <button className="flex items-center gap-1.5 hover:text-accent" onClick={() => (p.playerId ? openPlayer(p.playerId) : openLeaguePlayer(id, p.extId))}>
                        <Headshot src={p.headshot} name={p.name} size={22} />
                        {p.name} <Flag code={p.nationality} />
                      </button>
                    </Td>
                    <Td className="text-faint">{p.teamName ?? p.team}</Td>
                    <Td right>{p.gp}</Td>
                    <Td right className="text-ink">
                      {p.pts}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>
        )}
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        <GameList title="Schedule" games={d.upcoming as R[]} empty="No upcoming games stored." />
        <GameList title="Results" games={d.results as R[]} empty="No results stored." />
      </div>
      {(d.teams as R[]).length > 0 && (
        <Panel title={`Clubs (${(d.teams as R[]).length})`} testid="hockey-league-clubs">
          {d.teamsNote && <p className="mb-2 text-[10.5px] text-amber/90">{d.teamsNote}</p>}
          <div className="grid gap-1.5 sm:grid-cols-2 xl:grid-cols-4">
            {(d.teams as R[]).map((t) => (
              <button key={t.key} onClick={() => openClub(String(t.key))} className="flex items-center gap-2 rounded-sm px-1.5 py-1 text-left text-[11.5px] hover:bg-white/[0.04]">
                <Logo src={t.logo} name={String(t.name)} size={26} />
                <span className="min-w-0">
                  <span className="block truncate text-ink">{t.name}</span>
                  <span className="block truncate text-[10px] text-faint">{[t.arena, t.city, t.founded ? `est. ${t.founded}` : null].filter(Boolean).join(' · ') || ' '}</span>
                </span>
              </button>
            ))}
          </div>
        </Panel>
      )}
      <Panel title="Players from the NHL database who played here" right="their own career records">
        {(d.alumni as R[]).length ? (
          <table className="w-full text-[11.5px]">
            <thead className="text-[10px] tracking-wider text-faint uppercase">
              <tr>
                <Th>Season</Th>
                <Th>Player</Th>
                <Th>Team</Th>
                <Th right>GP</Th>
                <Th right>G</Th>
                <Th right>A</Th>
                <Th right>P</Th>
              </tr>
            </thead>
            <tbody>
              {(d.alumni as R[]).map((p, i) => (
                <tr key={i} className="border-t border-white/5 hover:bg-white/[0.03]">
                  <Td className="text-faint">{seasonLabel(p.season)}</Td>
                  <Td>
                    <button className="hover:text-accent" onClick={() => openPlayer(p.id)}>
                      {p.name} <Flag code={p.country} />
                    </button>
                  </Td>
                  <Td>{p.team}</Td>
                  <Td right>{p.gp}</Td>
                  <Td right>{p.g ?? '—'}</Td>
                  <Td right>{p.a ?? '—'}</Td>
                  <Td right className="text-ink">
                    {p.pts ?? '—'}
                  </Td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="text-[12px] text-faint">No player in the NHL database has a recorded season in this competition yet (profiles load with each research run).</p>
        )}
      </Panel>
    </div>
  )
}

export function GameList({ title, games, empty, showLeague = false }: { title: string; games: R[]; empty: string; showLeague?: boolean }) {
  return (
    <Panel title={title}>
      {games.length ? (
        <div className="space-y-0.5">
          {games.map((g) => (
            <div key={`${g.league}:${g.id}`} className="flex items-center gap-2 border-t border-white/5 py-1 text-[11.5px] first:border-0" data-testid="hockey-game">
              <span className="w-16 shrink-0 text-faint">
                {day(g.start)}
                <span className="block text-[10px]">
                  {g.state === 'final'
                    ? g.ending && !/REGULAR/i.test(g.ending) && g.ending !== 'REG'
                      ? g.ending.replace('ENDED_DURING_', '').replace('_', ' ').toLowerCase()
                      : 'final'
                    : g.state === 'live'
                      ? 'live'
                      : time(g.start)}
                </span>
              </span>
              {showLeague && <span className="w-12 shrink-0 text-[10px] text-[#8fd3ff]">{g.league}</span>}
              <span className="flex min-w-0 flex-1 items-center justify-end gap-1.5 truncate text-right">
                {g.awayLabel ?? g.away_name ?? g.away} <Logo src={g.awayLogo} name={String(g.awayLabel ?? g.away_name ?? g.away)} size={18} />
              </span>
              <span className="w-12 shrink-0 text-center tabular-nums text-ink">{g.home_score !== null && g.away_score !== null ? `${g.away_score}–${g.home_score}` : '@'}</span>
              <span className="flex min-w-0 flex-1 items-center gap-1.5 truncate">
                <Logo src={g.homeLogo} name={String(g.homeLabel ?? g.home_name ?? g.home)} size={18} /> {g.homeLabel ?? g.home_name ?? g.home}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-[12px] text-faint">{empty}</p>
      )}
    </Panel>
  )
}

function ClubView({ league, club, back, openPlayer, openLeaguePlayer }: { league: string; club: string; back: () => void; openPlayer: (id: number) => void; openLeaguePlayer: (league: string, ext: string) => void }) {
  const v = useHk('hockey.leagueTeam', [league, club], [league, club])
  if (v.error) return <Empty>{v.error}</Empty>
  if (!v.data) return null
  const t = v.data.team
  return (
    <div className="space-y-3" data-testid="hockey-club">
      <button className="inline-flex items-center gap-1 text-[11.5px] text-accent hover:underline" onClick={back}>
        <ArrowLeft size={12} /> {v.data.league.short}
      </button>
      <div className="flex items-center gap-4 rounded-lg border border-white/[0.08] bg-black/25 p-4">
        <Logo src={t.logo} name={String(t.name)} size={64} />
        <div>
          <div className="text-[20px] text-ink">{t.name}</div>
          <div className="text-[11.5px] text-muted">
            {v.data.league.name} {t.city ? `· ${t.city}` : ''} {t.arena ? `· ${t.arena}` : ''} {t.founded ? `· founded ${t.founded}` : ''}
          </div>
          {v.data.standing && (
            <div className="text-[11.5px] text-muted">
              #{v.data.standing.rank} · {v.data.standing.gp} GP · {v.data.standing.pts} points · {v.data.standing.gf}–{v.data.standing.ga} goals
            </div>
          )}
          <div className="text-[10px] text-faint">
            Sources: {t.source}
            {t.logo_source ? ` · logo: ${t.logo_source}` : ''}
          </div>
        </div>
      </div>
      <Panel title="Players this season">
        {(v.data.players as R[]).length ? (
          <table className="w-full text-[11.5px]">
            <thead className="text-[10px] tracking-wider text-faint uppercase">
              <tr>
                <Th>Player</Th>
                <Th>Pos</Th>
                <Th right>GP</Th>
                <Th right>G</Th>
                <Th right>A</Th>
                <Th right>P</Th>
                <Th right>+/-</Th>
                <Th right>xG</Th>
                <Th right>TOI</Th>
              </tr>
            </thead>
            <tbody>
              {(v.data.players as R[]).map((p) => (
                <tr key={p.extId} className="border-t border-white/5 hover:bg-white/[0.03]">
                  <Td>
                    <button className="flex items-center gap-1.5 hover:text-accent" onClick={() => (p.playerId ? openPlayer(p.playerId) : openLeaguePlayer(league, p.extId))}>
                      <Headshot src={p.headshot} name={p.name} size={22} />
                      {p.jersey ? <span className="text-faint">#{p.jersey}</span> : null} {p.name} <Flag code={p.nationality} />
                      {p.status && p.status !== 'active' && <Pill tone="warn">{p.status}</Pill>}
                    </button>
                  </Td>
                  <Td>{p.position ?? '—'}</Td>
                  <Td right>{p.gp ?? '—'}</Td>
                  <Td right>{p.g ?? '—'}</Td>
                  <Td right>{p.a ?? '—'}</Td>
                  <Td right className="text-ink">
                    {p.pts ?? '—'}
                  </Td>
                  <Td right>{p.pm ?? '—'}</Td>
                  <Td right>{f2(p.xg, 1)}</Td>
                  <Td right>{toi(p.toi)}</Td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="text-[12px] text-faint">No player statistics for this club (its league has no connected feed).</p>
        )}
      </Panel>
      <GameList title="Recent and upcoming" games={v.data.games as R[]} empty="No games stored." />
      <p className="text-[10.5px] text-faint">Line combinations are not published by any connected source, so none are shown.</p>
    </div>
  )
}

/** A player known only from a league feed (no NHL record). */
export function LeaguePlayerView({ league, ext, back, openPlayer }: { league: string; ext: string; back: () => void; openPlayer: (id: number) => void }) {
  const v = useHk('hockey.leaguePlayer', [league, ext], [league, ext])
  if (v.error) return <Empty>{v.error}</Empty>
  if (!v.data) return null
  const p = v.data.player
  return (
    <div className="space-y-3" data-testid="hockey-league-player">
      <button className="inline-flex items-center gap-1 text-[11.5px] text-accent hover:underline" onClick={back}>
        <ArrowLeft size={12} /> Back
      </button>
      <div className="flex flex-wrap items-end gap-4 rounded-lg border border-white/[0.08] bg-[linear-gradient(115deg,rgba(28,72,128,0.3),rgba(6,12,22,0.85)_60%)] p-4">
        <Headshot src={p.headshot} name={p.full_name} size={110} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-[11px] text-muted">
            {p.jersey ? <span className="font-display text-[28px] leading-none text-[#8fd3ff]/80">#{p.jersey}</span> : null}
            <span className="rounded-sm border border-white/15 px-1.5 py-px">{p.position ?? '?'}</span>
            <Pill tone={p.status === 'active' ? 'good' : 'warn'}>{p.status}</Pill>
          </div>
          <div className="text-[24px] text-ink" data-testid="hockey-player-name">
            {p.full_name}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-[12px] text-muted">
            <Logo src={p.team_logo} name={String(p.team_name ?? p.team_key)} size={20} /> {p.team_name} · {v.data.league.name} <Flag code={p.nationality} withName />
          </div>
          {v.data.linkedTo && (
            <button className="mt-1 text-[11.5px] text-accent hover:underline" onClick={() => openPlayer(v.data!.linkedTo)}>
              Open his full NHL-database profile
            </button>
          )}
        </div>
      </div>
      <Panel title="Seasons in this league" right={v.data.league.short}>
        <table className="w-full text-[11.5px]">
          <thead className="text-[10px] tracking-wider text-faint uppercase">
            <tr>
              <Th>Season</Th>
              <Th>Team</Th>
              <Th right>GP</Th>
              <Th right>G</Th>
              <Th right>A</Th>
              <Th right>P</Th>
              <Th right>xG</Th>
              <Th right>TOI</Th>
              <Th right>NHLe/82</Th>
            </tr>
          </thead>
          <tbody>
            {(v.data.seasons as R[]).map((s, i) => (
              <tr key={i} className="border-t border-white/5">
                <Td>{seasonLabel(s.season)}</Td>
                <Td>{s.team_name ?? s.team_key}</Td>
                <Td right>{s.gp}</Td>
                <Td right>{s.g}</Td>
                <Td right>{s.a}</Td>
                <Td right className="text-ink">
                  {s.pts}
                </Td>
                <Td right>{f2(s.xg, 1)}</Td>
                <Td right>{toi(s.toi_avg_sec)}</Td>
                <Td right>{f2(s.adjusted82, 1)}</Td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-1.5 text-[10.5px] text-faint">
          From the league’s own feed ({p.source}, {when(p.retrieved_at)}). Not available from this source: {(v.data.missing as string[]).join(', ')}.
        </p>
      </Panel>
    </div>
  )
}
