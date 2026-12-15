// HOCKEY INTELLIGENCE CENTRE — dashboard, NHL, teams, players (profiles, comparisons), prospects, draft
// centre, analytics, trade simulator, tactics (rink diagrams), history, personal development and research
// activity, with a global hockey search. Everything is read from hockey.* (the hockey database); every
// figure carries its source and as-of time; statistics, external opinions and JARVIS projections are
// shown separately and labelled.
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  Activity,
  BarChart3,
  BookOpen,
  Brain,
  Building2,
  ChevronRight,
  ClipboardCheck,
  Dumbbell,
  GitCompare,
  Globe2,
  History,
  Loader2,
  ListOrdered,
  RefreshCw,
  Search,
  Send,
  Shield,
  Star,
  Swords,
  Trophy,
  Users,
  Video,
  Newspaper,
  ShieldCheck,
  Megaphone,
  Briefcase,
  Map as MapIcon,
  GraduationCap
} from 'lucide-react'
import type { Tactic } from '@shared/hockey'
import { METRICS, seasonLabel, SOURCES } from '@shared/hockey'
import { call, errText } from '../lib/rpc'
import { Btn, Empty, Flag, Headshot, hk, ht, Label, Logo, Panel, Tabs, Td, Th, f2, pctf, toi, useHk, when, type R } from './kit'
import { CareerTab, ProfileHero, ScoutingTab } from './Profile'
import { GameList, LeagueCentre, LeaguePlayerView } from './Leagues'
import { Directory } from './Directory'
import { ProspectCards, Watchlists } from './Watchlists'
import { ScoutingCentre } from './Scouting'
import { VideoCentre } from './Video'
import { AnalyticsLab, DraftHistory, GoaliePanel, GoaliesView, Leaders, QualityPanel, ShotMapPanel, StyleTab, TeamLines, TeamStaff } from './Intel'
import { Desk } from './Desk'
import { Coaching, FrontOffice } from './Office'
import { University, WorldMap } from './World'
import { send, toast, useStore } from '../state/store'
import { LineChart, SERIES } from '../finance/charts'

type Sec = 'dashboard' | 'news' | 'leagues' | 'nhl' | 'teams' | 'players' | 'goalies' | 'prospects' | 'draft' | 'scouting' | 'analytics' | 'coaching' | 'frontoffice' | 'trade' | 'tactics' | 'history' | 'world' | 'university' | 'video' | 'development' | 'research'
const NAV: { id: Sec; label: string; icon: ReactNode; group: string }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: <Activity size={13} />, group: 'Overview' },
  { id: 'news', label: 'News & Briefing', icon: <Newspaper size={13} />, group: 'Overview' },
  { id: 'leagues', label: 'League Centre', icon: <Globe2 size={13} />, group: 'Hockey data' },
  { id: 'nhl', label: 'NHL Standings', icon: <Trophy size={13} />, group: 'Hockey data' },
  { id: 'teams', label: 'Teams', icon: <Building2 size={13} />, group: 'Hockey data' },
  { id: 'players', label: 'Players', icon: <Users size={13} />, group: 'Hockey data' },
  { id: 'goalies', label: 'Goaltending', icon: <ShieldCheck size={13} />, group: 'Hockey data' },
  { id: 'prospects', label: 'Prospect Centre', icon: <Star size={13} />, group: 'Scouting' },
  { id: 'draft', label: 'Draft Centre', icon: <ListOrdered size={13} />, group: 'Scouting' },
  { id: 'scouting', label: 'Scouting & Predictions', icon: <ClipboardCheck size={13} />, group: 'Scouting' },
  { id: 'analytics', label: 'Analytics Lab', icon: <BarChart3 size={13} />, group: 'Analysis' },
  { id: 'coaching', label: 'Coaching', icon: <Megaphone size={13} />, group: 'Analysis' },
  { id: 'frontoffice', label: 'Front Office', icon: <Briefcase size={13} />, group: 'Analysis' },
  { id: 'trade', label: 'Trade Simulator', icon: <Swords size={13} />, group: 'Analysis' },
  { id: 'tactics', label: 'Tactics', icon: <Shield size={13} />, group: 'Analysis' },
  { id: 'history', label: 'History', icon: <History size={13} />, group: 'Knowledge' },
  { id: 'world', label: 'World Map', icon: <MapIcon size={13} />, group: 'Knowledge' },
  { id: 'university', label: 'Hockey University', icon: <GraduationCap size={13} />, group: 'Knowledge' },
  { id: 'video', label: 'Video Intelligence', icon: <Video size={13} />, group: 'Personal' },
  { id: 'development', label: 'My Development', icon: <Dumbbell size={13} />, group: 'Personal' },
  { id: 'research', label: 'Research & Data Quality', icon: <Brain size={13} />, group: 'System' }
]
export function HockeyCentre() {
  const focus = useStore((s) => s.hockeyFocus)
  const [sec, setSec] = useState<Sec>('dashboard')
  const [player, setPlayer] = useState<number | null>(null)
  const [team, setTeam] = useState<string | null>(null)
  const [compare, setCompare] = useState<number[]>([])
  const [tactic, setTactic] = useState<string | null>(null)
  const [league, setLeague] = useState<string | null>(null)
  const [lp, setLp] = useState<{ league: string; ext: string } | null>(null)
  useEffect(() => {
    if (!focus) return
    const t = focus.tab
    if (t?.startsWith('player:')) (setPlayer(Number(t.slice(7))), setSec('players'))
    else if (t?.startsWith('tactics:')) (setTactic(t.slice(8)), setSec('tactics'))
    else if (t?.startsWith('league:')) (setLeague(t.slice(7)), setSec('leagues'))
    else if (t) setSec(t as Sec)
  }, [focus?.at])
  const openPlayer = (id: number) => (setLp(null), setPlayer(id), setSec('players'))
  const openLeague = (id: string) => (setLeague(id), setSec('leagues'))
  const openLeaguePlayer = (l: string, ext: string) => (setLp({ league: l, ext }), setSec('players'))
  const openTeam = (t: string) => (setTeam(t), setSec('teams'))
  const addCompare = (id: number) => setCompare((c) => (c.includes(id) ? c : [...c, id].slice(-4)))
  return (
    <div className="flex min-h-0 flex-1" data-testid="hockey-centre">
      <aside className="flex w-[190px] shrink-0 flex-col border-r border-white/[0.06] bg-black/20 px-2 py-3">
        <div className="mb-3 flex items-center gap-2 px-2">
          <svg width="26" height="26" viewBox="0 0 32 32" aria-hidden>
            <circle cx="16" cy="16" r="14" fill="none" stroke="#8fd3ff" strokeWidth="1.5" />
            <path d="M9 8 L18 22 L24 22" fill="none" stroke="#8fd3ff" strokeWidth="2.2" strokeLinecap="round" />
            <ellipse cx="22" cy="24.5" rx="3.4" ry="1.4" fill="#e9f4ff" />
          </svg>
          <div className="leading-tight">
            <div className="font-display text-[12px] tracking-[0.22em] text-ink">HOCKEY</div>
            <div className="text-[9px] tracking-[0.18em] text-faint uppercase">Intelligence Centre</div>
          </div>
        </div>
        <nav aria-label="Hockey" className="space-y-0.5">
          {NAV.map((n, i) => (
            <div key={n.id}>
            {(i === 0 || NAV[i - 1].group !== n.group) && <div className="px-2 pt-2 pb-0.5 text-[9px] tracking-[0.18em] text-faint uppercase">{n.group}</div>}
            <button
              key={n.id}
              onClick={() => (setSec(n.id), n.id === 'players' && (setPlayer(null), setLp(null)), n.id === 'leagues' && setLeague(null))}
              aria-current={sec === n.id ? 'page' : undefined}
              className={`flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-[12px] ${sec === n.id ? 'bg-[#8fd3ff]/12 text-[#bfe6ff]' : 'text-muted hover:bg-white/[0.04] hover:text-ink'}`}
            >
              {n.icon}
              {n.label}
            </button>
            </div>
          ))}
        </nav>
        {compare.length > 0 && (
          <div className="mt-3 rounded-sm border border-white/10 p-2 text-[11px]">
            <div className="mb-1 flex items-center gap-1 text-[#8fd3ff]">
              <GitCompare size={11} /> Compare ({compare.length})
            </div>
            <button className="text-accent hover:underline" onClick={() => setSec('players')}>
              Open comparison
            </button>
            <button className="ml-2 text-faint hover:text-ink" onClick={() => setCompare([])}>
              clear
            </button>
          </div>
        )}
        <p className="mt-auto px-2 pt-3 text-[9.5px] leading-snug text-faint">Data: NHL and Liiga public data · advanced stats from MoneyPuck.com · identity from Wikidata · cited web research.</p>
      </aside>
      <div className="min-w-0 flex-1 space-y-3 overflow-y-auto p-4 scroll-thin">
        <TopBar openPlayer={openPlayer} openTeam={openTeam} openLeague={openLeague} openLeaguePlayer={openLeaguePlayer} />
        {sec === 'dashboard' && <Dashboard openPlayer={openPlayer} openTeam={openTeam} go={setSec} openLeague={openLeague} openLeaguePlayer={openLeaguePlayer} />}
        {sec === 'leagues' && <LeagueCentre league={league} setLeague={setLeague} openPlayer={openPlayer} openTeam={openTeam} openLeaguePlayer={openLeaguePlayer} />}
        {sec === 'scouting' && <ScoutingCentre openPlayer={openPlayer} />}
        {sec === 'video' && <VideoCentre />}
        {sec === 'news' && <Desk openPlayer={openPlayer} />}
        {sec === 'goalies' && <GoaliesView openPlayer={openPlayer} />}
        {sec === 'coaching' && <Coaching />}
        {sec === 'frontoffice' && <FrontOffice />}
        {sec === 'world' && <WorldMap openPlayer={openPlayer} openLeague={openLeague} />}
        {sec === 'university' && <University openTactic={(t) => (setTactic(t), setSec('tactics'))} />}
        {sec === 'nhl' && <Standings openTeam={openTeam} />}
        {sec === 'teams' && <Teams team={team} setTeam={setTeam} openPlayer={openPlayer} />}
        {sec === 'players' &&
          (lp ? (
            <LeaguePlayerView league={lp.league} ext={lp.ext} back={() => setLp(null)} openPlayer={openPlayer} />
          ) : (
            <Players
              id={player}
              openPlayer={openPlayer}
              compare={compare}
              addCompare={addCompare}
              setCompare={setCompare}
              openTeam={openTeam}
              openLeague={openLeague}
              openLeaguePlayer={openLeaguePlayer}
              back={() => setPlayer(null)}
            />
          ))}
        {sec === 'prospects' && <ProspectCentre openPlayer={openPlayer} openLeaguePlayer={openLeaguePlayer} addCompare={addCompare} />}
        {sec === 'draft' && <Draft openPlayer={openPlayer} />}
        {sec === 'analytics' && <Analytics openPlayer={openPlayer} />}
        {sec === 'trade' && <Trade />}
        {sec === 'tactics' && <Tactics focus={tactic} setFocus={setTactic} />}
        {sec === 'history' && <HistoryView openPlayer={openPlayer} />}
        {sec === 'development' && <Development />}
        {sec === 'research' && <Research openPlayer={openPlayer} />}
      </div>
    </div>
  )
}

function TopBar({
  openPlayer,
  openTeam,
  openLeague,
  openLeaguePlayer
}: {
  openPlayer: (id: number) => void
  openTeam: (t: string) => void
  openLeague: (id: string) => void
  openLeaguePlayer: (league: string, ext: string) => void
}) {
  const [q, setQ] = useState('')
  const [res, setRes] = useState<R | null>(null)
  const [ask, setAsk] = useState('')
  useEffect(() => {
    if (q.trim().length < 2) return setRes(null)
    const t = setTimeout(() => void hk('hockey.searchAll', q).then(setRes, () => undefined), 250)
    return () => clearTimeout(t)
  }, [q])
  return (
    <div className="flex flex-wrap items-start gap-2">
      <div className="relative min-w-[280px] flex-1">
        <Search size={13} className="absolute top-2.5 left-2.5 text-faint" />
        <input
          className="hud-input w-full !pl-8"
          placeholder="Search players (all eras and leagues), prospects, teams, leagues, draft picks…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="Hockey search"
          data-testid="hockey-search"
        />
        {res && (
          <div className="absolute z-20 mt-1 max-h-80 w-full overflow-y-auto rounded-sm border border-white/10 bg-[#07101c] p-1 shadow-xl scroll-thin" data-testid="hockey-search-results">
            {((res.leagues ?? []) as R[]).map((l) => (
              <button key={`l${l.id}`} className="flex w-full items-center gap-1.5 rounded-sm px-2 py-1 text-left text-[12px] hover:bg-white/5" onClick={() => (openLeague(l.id), setQ(''))}>
                <Logo src={l.logo} name={l.name} size={16} /> <span className="text-[#8fd3ff]">League</span> {l.name}
              </button>
            ))}
            {(res.teams as R[]).map((t) => (
              <button key={t.abbrev} className="block w-full rounded-sm px-2 py-1 text-left text-[12px] hover:bg-white/5" onClick={() => (openTeam(t.abbrev), setQ(''))}>
                <span className="text-[#8fd3ff]">Team</span> {t.name}
              </button>
            ))}
            {(res.players as R[]).map((p) => (
              <button key={p.id} className="block w-full rounded-sm px-2 py-1 text-left text-[12px] hover:bg-white/5" onClick={() => (openPlayer(p.id), setQ(''))}>
                <span className="text-ink">{p.name}</span>{' '}
                <span className="text-faint">
                  {p.position} · {p.team ?? (p.prospectOf ? `${p.prospectOf} prospect` : '—')}
                </span>
              </button>
            ))}
            {((res.leaguePlayers ?? []) as R[]).map((p) => (
              <button key={`x${p.league}${p.extId}`} className="block w-full rounded-sm px-2 py-1 text-left text-[12px] hover:bg-white/5" onClick={() => (openLeaguePlayer(p.league, p.extId), setQ(''))}>
                <span className="text-ink">{p.name}</span> <Flag code={p.nationality} />{' '}
                <span className="text-faint">
                  {p.position ?? ''} · {p.teamName ?? p.team} ({p.league})
                </span>
              </button>
            ))}
            {((res.clubs ?? []) as R[]).map((c) => (
              <button key={`c${c.league}${c.key}`} className="flex w-full items-center gap-1.5 rounded-sm px-2 py-1 text-left text-[12px] hover:bg-white/5" onClick={() => (openLeague(c.league), setQ(''))}>
                <Logo src={c.logo} name={c.name} size={16} /> <span className="text-[#8fd3ff]">Club</span> {c.name} <span className="text-faint">({c.league})</span>
              </button>
            ))}
            {((res.historical ?? []) as R[]).map((p) => (
              <button key={`h${p.id}`} className="block w-full rounded-sm px-2 py-1 text-left text-[12px] hover:bg-white/5" onClick={() => (openPlayer(p.id), setQ(''))} data-testid="hockey-search-historical">
                <span className="text-ink">{p.name}</span> <Flag code={p.birthCountry} />{' '}
                <span className="text-faint">
                  {p.position ?? ''} · {p.active ? (p.team ?? 'active') : `historical${p.lastTeam ? `, last ${p.lastTeam}` : ''}${p.lastSeason ? ` ${String(p.lastSeason).slice(4)}` : ''}`} · NHL all-time search
                </span>
              </button>
            ))}
            {(res.ranked as R[]).map((p, i) => (
              <div key={`r${i}`} className="px-2 py-1 text-[12px] text-muted">
                <span className="text-amber">Draft-eligible</span> {p.name} · {p.position} · {p.club} ({p.league}) · {p.draftYear}
              </div>
            ))}
            {(res.picks as R[]).map((p, i) => (
              <button key={`p${i}`} disabled={!p.playerId} className="block w-full rounded-sm px-2 py-1 text-left text-[12px] text-muted hover:bg-white/5" onClick={() => p.playerId && (openPlayer(p.playerId), setQ(''))}>
                {p.year} draft #{p.overall} {p.team}: {p.name}
              </button>
            ))}
            {!res.players.length && !res.teams.length && !res.ranked.length && !res.picks.length && !res.historical?.length && !res.leaguePlayers?.length && !res.leagues?.length && !res.clubs?.length && (
              <div className="p-2 text-[12px] text-faint">No matches in the hockey database.</div>
            )}
          </div>
        )}
      </div>
      <form
        className="flex min-w-[320px] flex-1 gap-1.5"
        onSubmit={(e) => {
          e.preventDefault()
          if (!ask.trim()) return
          void send(ask).then((ok) => ok && toast('Asked JARVIS — the answer is in your conversation.', 'info'))
          setAsk('')
        }}
      >
        <input className="hud-input min-w-0 flex-1" placeholder="Ask JARVIS about hockey…" value={ask} onChange={(e) => setAsk(e.target.value)} aria-label="Ask JARVIS about hockey" />
        <button className="hud-btn" aria-label="Ask">
          <Send size={12} />
        </button>
      </form>
    </div>
  )
}

// ================================================================ dashboard
function Dashboard({
  openPlayer,
  openTeam,
  go,
  openLeague,
  openLeaguePlayer
}: {
  openPlayer: (id: number) => void
  openTeam: (t: string) => void
  go: (s: Sec) => void
  openLeague: (id: string) => void
  openLeaguePlayer: (league: string, ext: string) => void
}) {
  const d = useHk('hockey.dashboard')
  const [lg, setLg] = useState<string>('')
  const [busy, setBusy] = useState(false)
  if (d.error) return <Empty>{d.error}</Empty>
  if (!d.data) return null
  const x = d.data
  const empty = !x.counts.teams
  return (
    <div className="space-y-3" data-testid="hockey-dashboard">
      <div className="flex flex-wrap items-center gap-3 rounded-md border border-[#8fd3ff]/15 bg-[radial-gradient(ellipse_at_top_left,rgba(60,150,255,0.14),transparent_60%)] px-4 py-3">
        <div>
          <div className="font-display text-[13px] tracking-[0.24em] text-ink uppercase">{seasonLabel(x.season)} season</div>
          <div className="text-[11px] text-muted">
            {x.counts.players} players · {x.counts.profiles} full profiles · {x.counts.prospects} prospects · {x.counts.ranked} draft-ranked · {x.counts.picks} historical picks
          </div>
        </div>
        <div className="ml-auto flex items-center gap-2 text-[11px] text-faint">
          Last research {when(x.lastCycle?.at)}
          <Btn
            busy={busy}
            onClick={() => (
              setBusy(true),
              void hk('hockey.cycle')
                .then(
                  () => toast('Hockey research finished — details under Research Activity.', 'info'),
                  (e) => toast(errText(e), 'error')
                )
                .finally(() => (setBusy(false), d.reload()))
            )}
            testid="hockey-update"
          >
            <RefreshCw size={11} /> Update now
          </Btn>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5" data-testid="hockey-league-selector">
        <span className="text-[10px] tracking-[0.18em] text-faint uppercase">Leagues</span>
        <button onClick={() => setLg('')} aria-pressed={!lg} className={`rounded-sm border px-2 py-0.5 text-[11px] ${!lg ? 'border-[#8fd3ff]/50 text-[#bfe6ff]' : 'border-white/10 text-muted'}`}>
          All
        </button>
        {((x.leagues ?? []) as R[])
          .filter((l) => l.connected || l.coverage?.games)
          .map((l) => (
            <button
              key={l.id}
              onClick={() => setLg(lg === l.id ? '' : l.id)}
              aria-pressed={lg === l.id}
              className={`inline-flex items-center gap-1 rounded-sm border px-2 py-0.5 text-[11px] ${lg === l.id ? 'border-[#8fd3ff]/50 text-[#bfe6ff]' : 'border-white/10 text-muted'}`}
            >
              <Logo src={l.logo} name={l.name} size={14} /> {l.short}
            </button>
          ))}
        <button className="ml-1 text-[11px] text-accent hover:underline" onClick={() => (lg ? openLeague(lg) : go('leagues'))}>
          {lg ? 'Open league' : `All ${(x.leagues ?? []).length} competitions`}
        </button>
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        <GameList title="Upcoming games" games={((x.games?.upcoming ?? []) as R[]).filter((g) => !lg || g.league === lg).slice(0, 10)} empty="No upcoming games in the next 48 hours." showLeague={!lg} />
        <GameList title="Recent results" games={((x.games?.results ?? []) as R[]).filter((g) => !lg || g.league === lg).slice(0, 10)} empty="No results in the last 48 hours." showLeague={!lg} />
      </div>
      <div className="grid gap-3 lg:grid-cols-3">
        <Panel title="Trending players" right={x.trending?.window ? `last 7 days` : ''} testid="hockey-trending">
          {(x.trending?.rows ?? []).length ? (
            ((x.trending.rows ?? []) as R[])
              .filter((t) => !lg || t.league === lg)
              .map((t) => (
                <button
                  key={t.subject}
                  className="flex w-full items-center gap-1.5 border-t border-white/5 py-1 text-left text-[11.5px] first:border-0 hover:text-accent"
                  onClick={() => (t.league === 'NHL' ? openPlayer(Number(t.id)) : t.id ? openPlayer(Number(t.id)) : t.extKey && openLeaguePlayer(...(String(t.extKey).split(':') as [string, string])))}
                >
                  <Headshot src={t.headshot} name={String(t.name)} size={22} />
                  <span className="min-w-0 flex-1 truncate">
                    {t.name} <span className="text-faint">{t.league}</span>
                  </span>
                  <span className="tabular-nums text-ink">
                    {t.pts} P / {t.gp} GP
                  </span>
                </button>
              ))
          ) : (
            <p className="text-[11.5px] text-faint">{x.trending?.note ?? 'Collecting daily snapshots.'}</p>
          )}
        </Panel>
        <Panel title="Trending prospects" right="season over season">
          {(x.trendingProspects ?? []).length ? (
            ((x.trendingProspects ?? []) as R[]).map((p) => (
              <button key={p.id} className="flex w-full items-center gap-1.5 border-t border-white/5 py-1 text-left text-[11.5px] first:border-0 hover:text-accent" onClick={() => openPlayer(p.id)}>
                <Headshot src={p.headshot} name={String(p.name)} size={22} />
                <span className="min-w-0 flex-1 truncate">
                  {p.name}{' '}
                  <span className="text-faint">
                    {p.org} · {p.league}
                  </span>
                </span>
                <span className="tabular-nums text-[#4dffb8]">+{Math.round((p.change ?? 0) * 100)}%</span>
              </button>
            ))
          ) : (
            <p className="text-[11.5px] text-faint">No prospect has improved his points per game by 25% or more on last season (among loaded profiles).</p>
          )}
        </Panel>
        <Panel
          title="Watchlist alerts"
          right={
            <button className="text-accent hover:underline" onClick={() => go('prospects')}>
              Watchlists
            </button>
          }
        >
          {(x.alerts ?? []).length ? (
            ((x.alerts ?? []) as R[]).map((a) => (
              <button
                key={a.id}
                disabled={!a.player_id}
                className="block w-full border-t border-white/5 py-1 text-left text-[11.5px] first:border-0 hover:text-accent"
                onClick={() => a.player_id && openPlayer(a.player_id)}
              >
                <span className="text-faint">{when(a.at)}</span> {a.title}
              </button>
            ))
          ) : (
            <p className="text-[11.5px] text-faint">No alerts. Watch players to have JARVIS monitor them.</p>
          )}
        </Panel>
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        <Panel
          title="Scouting discoveries"
          right={
            <button className="text-accent hover:underline" onClick={() => go('scouting')}>
              Scouting
            </button>
          }
        >
          {(x.scoutRuns ?? []).length ? (
            ((x.scoutRuns ?? []) as R[]).map((r) => (
              <button key={r.id} className="block w-full border-t border-white/5 py-1 text-left text-[11.5px] first:border-0 hover:text-accent" onClick={() => openPlayer(r.player_id)}>
                <span className="text-faint">{when(r.at)}</span> <span className="text-ink">{r.name}</span> <span className="text-muted">{String(r.summary ?? r.status).slice(0, 140)}</span>
              </button>
            ))
          ) : (
            <p className="text-[11.5px] text-faint">No scouting evaluations yet.</p>
          )}
        </Panel>
        <Panel title="News" right="cited">
          {(x.news ?? []).length ? (
            ((x.news ?? []) as R[]).map((n) => (
              <div key={n.id} className="border-t border-white/5 py-1 text-[11.5px] first:border-0">
                <a className="text-accent hover:underline" href={n.url} onClick={(e) => (e.preventDefault(), void call('app.openExternal', n.url))}>
                  {n.title}
                </a>
                <span className="text-faint"> · {n.source}</span>
              </div>
            ))
          ) : (
            <p className="text-[11.5px] text-faint">No news stored (needs a web-search key).</p>
          )}
        </Panel>
      </div>
      {empty && <Empty>The hockey database is empty. Press “Update now” (or wait for the research job) to load standings, stats, rosters, prospects and the draft from the NHL.</Empty>}
      <div className="grid gap-3 xl:grid-cols-[1.2fr_1fr]">
        <Panel title="Standings" right={<>as of {when(x.standingsAsOf)} · NHL</>}>
          <div className="grid grid-cols-2 gap-x-4">
            {['Eastern', 'Western'].map((conf) => (
              <table key={conf} className="w-full text-[11.5px]">
                <thead className="text-[10px] tracking-wider text-faint uppercase">
                  <tr>
                    <Th>{conf}</Th>
                    <Th right>GP</Th>
                    <Th right>PTS</Th>
                  </tr>
                </thead>
                <tbody>
                  {(x.standings as R[])
                    .filter((s) => s.conference === conf)
                    .slice(0, 8)
                    .map((s) => (
                      <tr key={s.team} className="border-t border-white/5 hover:bg-white/[0.03]">
                        <Td>
                          <button className="flex items-center gap-1.5 hover:text-accent" onClick={() => openTeam(s.team)}>
                            <Logo src={s.logo} name={String(s.name ?? s.team)} size={16} />
                            {s.team}
                          </button>
                        </Td>
                        <Td right>{s.gp}</Td>
                        <Td right className="text-ink">
                          {s.pts}
                        </Td>
                      </tr>
                    ))}
                </tbody>
              </table>
            ))}
          </div>
          <button className="mt-1 text-[11px] text-accent hover:underline" onClick={() => go('nhl')}>
            Full standings
          </button>
        </Panel>
        <Panel title="Scoring leaders" right="NHL official">
          <div className="grid grid-cols-3 gap-3">
            {(['points', 'goals', 'assists'] as const).map((k) => (
              <div key={k}>
                <div className="mb-1 text-[10px] tracking-wider text-faint uppercase">{k}</div>
                {(x.leaders[k] as R[]).map((p) => (
                  <button key={p.id} className="flex w-full items-center gap-1 text-left text-[11.5px] hover:text-accent" onClick={() => openPlayer(p.id)}>
                    <span className="min-w-0 flex-1 truncate">{p.name}</span>
                    <span className="tabular-nums text-ink">{p.v}</span>
                  </button>
                ))}
              </div>
            ))}
          </div>
        </Panel>
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        <Panel
          title="Developments"
          right={
            <button className="text-accent hover:underline" onClick={() => go('research')}>
              All
            </button>
          }
        >
          {(x.findings as R[]).length ? (
            (x.findings as R[]).map((f) => (
              <button
                key={f.id}
                disabled={!f.player_id}
                className="block w-full border-t border-white/5 py-1 text-left text-[11.5px] first:border-0 hover:text-accent"
                onClick={() => f.player_id && openPlayer(f.player_id)}
              >
                <span className="text-faint">{when(f.at)}</span> <span className="text-[#8fd3ff]">{f.kind}</span> {f.title}
              </button>
            ))
          ) : (
            <p className="text-[12px] text-faint">Nothing detected yet.</p>
          )}
        </Panel>
        <Panel title="Roster moves (detected)">
          {(x.transactions as R[]).length ? (
            (x.transactions as R[]).map((t) => (
              <div key={t.id} className="border-t border-white/5 py-1 text-[11.5px] first:border-0">
                <span className="text-faint">{when(t.detected_at)}</span> {t.player_name}: {t.from_team} → {t.to_team}
              </div>
            ))
          ) : (
            <p className="text-[12px] text-faint">No roster changes detected yet (needs two roster checks).</p>
          )}
        </Panel>
      </div>
    </div>
  )
}

function Standings({ openTeam }: { openTeam: (t: string) => void }) {
  const s = useHk('hockey.standings')
  if (!s.data) return null
  const rows = s.data.rows as R[]
  const divisions = [...new Set(rows.map((r) => r.division))]
  return (
    <div className="space-y-3" data-testid="hockey-standings">
      <div className="text-[11px] text-faint">
        NHL official standings for {s.data.day ?? '—'} · retrieved {when(s.data.asOf)}
        {s.data.stale ? ' · not current (update to refresh)' : ''}
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        {divisions.map((dv) => (
          <Panel key={dv} title={`${dv} division`}>
            <table className="w-full text-[11.5px]">
              <thead className="text-[10px] tracking-wider text-faint uppercase">
                <tr>
                  <Th>Team</Th>
                  <Th right>GP</Th>
                  <Th right>W</Th>
                  <Th right>L</Th>
                  <Th right>OTL</Th>
                  <Th right>PTS</Th>
                  <Th right>P%</Th>
                  <Th right>GF</Th>
                  <Th right>GA</Th>
                  <Th right>L10</Th>
                  <Th right>Streak</Th>
                </tr>
              </thead>
              <tbody>
                {rows
                  .filter((r) => r.division === dv)
                  .map((r) => (
                    <tr key={r.team} className="border-t border-white/5 hover:bg-white/[0.03]">
                      <Td>
                        <button className="flex items-center gap-1.5 hover:text-accent" onClick={() => openTeam(r.team)}>
                          <Logo src={r.logo} name={String(r.name ?? r.team)} size={16} />
                          {r.name}
                        </button>
                      </Td>
                      <Td right>{r.gp}</Td>
                      <Td right>{r.w}</Td>
                      <Td right>{r.l}</Td>
                      <Td right>{r.otl}</Td>
                      <Td right className="text-ink">
                        {r.pts}
                      </Td>
                      <Td right>{f2(r.pointPct, 3)}</Td>
                      <Td right>{r.gf}</Td>
                      <Td right>{r.ga}</Td>
                      <Td right>{r.l10}</Td>
                      <Td right>{r.streak}</Td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </Panel>
        ))}
      </div>
      {!rows.length && <Empty>No standings yet.</Empty>}
    </div>
  )
}

// ================================================================ teams
function Teams({ team, setTeam, openPlayer }: { team: string | null; setTeam: (t: string) => void; openPlayer: (id: number) => void }) {
  const s = useHk('hockey.standings')
  const rows = (s.data?.rows ?? []) as R[]
  return (
    <div className="grid gap-3 xl:grid-cols-[220px_1fr]">
      <div className="grid max-h-[calc(100vh-200px)] grid-cols-2 gap-1 overflow-y-auto scroll-thin xl:grid-cols-1">
        {[...rows]
          .sort((a, b) => String(a.name).localeCompare(String(b.name)))
          .map((t) => (
            <button
              key={t.team}
              onClick={() => setTeam(t.team)}
              className={`flex items-center gap-2 rounded-sm px-2 py-1 text-left text-[11.5px] ${team === t.team ? 'bg-[#8fd3ff]/10 text-[#bfe6ff]' : 'text-muted hover:bg-white/[0.04]'}`}
            >
              <Logo src={t.logo} name={String(t.name)} size={16} />
              {t.name}
            </button>
          ))}
      </div>
      {team ? <TeamView abbrev={team} openPlayer={openPlayer} /> : <Empty>Choose a team.</Empty>}
    </div>
  )
}

function TeamView({ abbrev, openPlayer }: { abbrev: string; openPlayer: (id: number) => void }) {
  const t = useHk('hockey.team', [abbrev], [abbrev])
  if (t.error) return <Empty>{t.error}</Empty>
  if (!t.data) return null
  const v = t.data
  const sk = (v.roster as R[]).filter((p) => p.position !== 'G')
  const gk = (v.roster as R[]).filter((p) => p.position === 'G')
  return (
    <div className="space-y-3" data-testid="hockey-team">
      <div className="flex items-center gap-3">
        <Logo src={v.team.logo} name={String(v.team.name)} size={44} />
        <div>
          <div className="text-[16px] text-ink">{v.team.name}</div>
          <div className="text-[11px] text-faint">
            {v.team.conference} · {v.team.division}
          </div>
        </div>
        <button className="ml-auto text-[11.5px] text-accent hover:underline" onClick={() => void hk('hockey.follow', 'team', abbrev, !v.followed).then(t.reload)}>
          {v.followed ? 'Following' : 'Follow'}
        </button>
      </div>
      <Panel title="Statistical weaknesses" right={<Label kind="stat" />}>
        {(v.weaknesses as R[]).length ? (
          <div className="space-y-1 text-[12px]">
            {(v.weaknesses as R[]).map((w) => (
              <div key={w.area} className="flex items-center gap-2">
                <span className="text-crimson">▼</span> {w.area}: <span className="text-ink">{w.value}</span>
                <span className="text-faint">
                  ({w.rank} of {w.of})
                </span>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-[12px] text-faint">No area in the league’s bottom third (or not enough data yet).</p>
        )}
        <p className="mt-1.5 text-[10.5px] text-faint">{v.method}</p>
      </Panel>
      <TeamStaff team={abbrev} openPlayer={openPlayer} />
      <TeamLines team={abbrev} />
      <Panel title="Roster — this season" right="NHL">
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
              <Th right>TOI</Th>
            </tr>
          </thead>
          <tbody>
            {sk.map((p) => (
              <tr key={p.id} className="border-t border-white/5 hover:bg-white/[0.03]">
                <Td>
                  <button className="hover:text-accent" onClick={() => openPlayer(p.id)}>
                    {p.sweater ? <span className="mr-1 text-faint">#{p.sweater}</span> : null}
                    {p.name}
                  </button>
                </Td>
                <Td>{p.position}</Td>
                <Td right>{p.gp ?? '—'}</Td>
                <Td right>{p.g ?? '—'}</Td>
                <Td right>{p.a ?? '—'}</Td>
                <Td right className="text-ink">
                  {p.pts ?? '—'}
                </Td>
                <Td right>{p.pm ?? '—'}</Td>
                <Td right>{toi(p.toi)}</Td>
              </tr>
            ))}
            {gk.map((p) => (
              <tr key={p.id} className="border-t border-white/5">
                <Td>
                  <button className="hover:text-accent" onClick={() => openPlayer(p.id)}>
                    {p.name}
                  </button>
                </Td>
                <Td>G</Td>
                <Td right>{p.gp ?? '—'}</Td>
                <Td right colSpan={2}>
                  SV% {f2(p.sv, 3)}
                </Td>
                <Td right>GAA {f2(p.gaa)}</Td>
                <Td right>—</Td>
                <Td right>—</Td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
      <div className="grid gap-3 lg:grid-cols-2">
        <Panel title="Season history" right="NHL official">
          {(v.seasons as R[]).length ? (
            <table className="w-full text-[11.5px]" data-testid="hockey-team-history">
              <thead className="text-[10px] tracking-wider text-faint uppercase">
                <tr>
                  <Th>Season</Th>
                  <Th right>GP</Th>
                  <Th right>W</Th>
                  <Th right>L</Th>
                  <Th right>OTL</Th>
                  <Th right>PTS</Th>
                  <Th right>GF</Th>
                  <Th right>GA</Th>
                </tr>
              </thead>
              <tbody>
                {(v.seasons as R[]).map((x) => (
                  <tr key={x.season} className="border-t border-white/5">
                    <Td>{seasonLabel(x.season)}</Td>
                    <Td right>{x.gp}</Td>
                    <Td right>{x.w}</Td>
                    <Td right>{x.l}</Td>
                    <Td right>{x.otl}</Td>
                    <Td right className="text-ink">
                      {x.pts}
                    </Td>
                    <Td right>{x.gf}</Td>
                    <Td right>{x.ga}</Td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="text-[12px] text-faint">No seasons stored yet.</p>
          )}
          <p className="mt-1 text-[10.5px] text-faint">Seasons accumulate as JARVIS records them; earlier history is in History (cited research).</p>
        </Panel>
        <Panel title="Player movements (detected)" right="from official rosters">
          {(v.moves as R[]).length ? (
            (v.moves as R[]).map((m) => (
              <div key={m.id} className="border-t border-white/5 py-1 text-[11.5px] first:border-0">
                <span className="text-faint">{when(m.detected_at)}</span> {m.player_name}: {m.from_team ?? '—'} → {m.to_team ?? '—'}
              </div>
            ))
          ) : (
            <p className="text-[12px] text-faint">No roster changes detected for this team yet.</p>
          )}
          <p className="mt-1 text-[10.5px] text-faint">Line combinations are not published by any connected source, so none are shown.</p>
        </Panel>
      </div>
      <Panel title={`Prospects (${v.prospects.length})`} right="NHL">
        <div className="grid gap-x-4 md:grid-cols-3">
          {(v.prospects as R[]).map((p) => (
            <button key={p.id} className="truncate py-0.5 text-left text-[11.5px] hover:text-accent" onClick={() => openPlayer(p.id)}>
              {p.name} <span className="text-faint">{p.position}</span>
            </button>
          ))}
        </div>
      </Panel>
    </div>
  )
}

// ================================================================ players
function Players({
  id,
  openPlayer,
  compare,
  addCompare,
  setCompare,
  openTeam,
  openLeague,
  openLeaguePlayer,
  back
}: {
  id: number | null
  openPlayer: (id: number) => void
  compare: number[]
  addCompare: (id: number) => void
  setCompare: (ids: number[]) => void
  openTeam: (t: string) => void
  openLeague: (id: string) => void
  openLeaguePlayer: (league: string, ext: string) => void
  back: () => void
}) {
  return (
    <div className="space-y-3">
      {compare.length >= 2 && <Compare ids={compare} setIds={setCompare} openPlayer={openPlayer} />}
      {id ? (
        <>
          <button className="text-[11.5px] text-accent hover:underline" onClick={back}>
            ← Player database
          </button>
          <PlayerProfile id={id} addCompare={addCompare} openTeam={openTeam} openLeague={openLeague} openPlayer={openPlayer} />
        </>
      ) : (
        <Directory openPlayer={openPlayer} openLeaguePlayer={openLeaguePlayer} />
      )}
    </div>
  )
}

function ProspectCentre({ openPlayer, openLeaguePlayer, addCompare }: { openPlayer: (id: number) => void; openLeaguePlayer: (league: string, ext: string) => void; addCompare: (id: number) => void }) {
  const [tab, setTab] = useState<'rankings' | 'cards' | 'watchlists'>('rankings')
  return (
    <div className="space-y-3">
      <Tabs
        tabs={[
          { id: 'rankings', label: 'Rankings' },
          { id: 'cards', label: 'Prospect cards' },
          { id: 'watchlists', label: 'Watchlists' }
        ]}
        value={tab}
        onChange={setTab}
        testid="hockey-prospect-tabs"
      />
      {tab === 'rankings' && <Prospects openPlayer={openPlayer} />}
      {tab === 'cards' && <ProspectCards openPlayer={openPlayer} />}
      {tab === 'watchlists' && <Watchlists openPlayer={openPlayer} openLeaguePlayer={openLeaguePlayer} addCompare={addCompare} />}
    </div>
  )
}

function PlayerProfile({ id, addCompare, openTeam, openLeague, openPlayer }: { id: number; addCompare: (id: number) => void; openTeam: (t: string) => void; openLeague: (id: string) => void; openPlayer: (id: number) => void }) {
  const p = useHk('hockey.profile', [id], [id])
  const [tab, setTab] = useState<'overview' | 'career' | 'style' | 'scouting'>('overview')
  const [busy, setBusy] = useState<string | null>(null)
  const [contract, setContract] = useState({
    capHit: '',
    years: '',
    source: '',
    url: ''
  })
  const [note, setNote] = useState({
    title: '',
    body: '',
    source: '',
    url: ''
  })
  if (p.error) return <Empty>{p.error}</Empty>
  if (!p.data) return <Loader2 className="animate-spin text-accent" />
  const v = p.data
  const pl = v.player
  const regular = (v.seasons as R[]).filter((s) => s.game_type === 2)
  const nhl = regular.filter((s) => s.league === 'NHL')
  // Points per game (not totals), so a season in progress or a shortened one is comparable; split seasons combined.
  const bySeason = new Map<number, { gp: number; pts: number }>()
  for (const s of nhl) {
    const t = bySeason.get(s.season) ?? { gp: 0, pts: 0 }
    bySeason.set(s.season, { gp: t.gp + (s.gp ?? 0), pts: t.pts + (s.pts ?? 0) })
  }
  const ppgPoints = [...bySeason.entries()].filter(([, t]) => t.gp > 0).map(([season, t]) => ({ x: Math.floor(season / 10000), y: t.pts / t.gp }))
  const chart = ppgPoints.length >= 2 ? [{ id: 'ppg', label: 'NHL points per game', color: SERIES[0], points: ppgPoints }] : null
  const career = [...bySeason.values()].reduce((a, t) => ({ gp: a.gp + t.gp, pts: a.pts + t.pts }), { gp: 0, pts: 0 })
  const careerG = nhl.reduce((a, s) => a + (s.g ?? 0), 0)
  const careerA = nhl.reduce((a, s) => a + (s.a ?? 0), 0)
  const best = [...bySeason.entries()].sort((a, b) => b[1].pts - a[1].pts)[0]
  const latestOther = [...regular].reverse().find((s) => s.league !== 'NHL' && (s.gp ?? 0) > 0)
  const isProspect = career.gp < 82
  const adv = (v.advanced as R[]).find((x) => x.situation === '5on5')
  const run = (k: string, f: () => Promise<unknown>, ok: string) => (
    setBusy(k),
    void f()
      .then(
        () => (toast(ok, 'info'), p.reload()),
        (e) => toast(errText(e), 'error')
      )
      .finally(() => setBusy(null))
  )
  return (
    <div className="space-y-3" data-testid="hockey-player">
      <ProfileHero
        v={v}
        id={id}
        onCompare={() => addCompare(id)}
        onRefresh={() => run('ref', () => hk('hockey.player', id, true), 'Profile refreshed')}
        refreshing={busy === 'ref'}
        openTeam={openTeam}
        openLeague={openLeague}
        followed={!!v.followed}
        onFollow={() => void hk('hockey.follow', 'player', String(id), !v.followed).then(p.reload)}
      />
      <Tabs
        tabs={[
          { id: 'overview', label: 'Overview' },
          { id: 'career', label: 'Career & timeline' },
          { id: 'style', label: v.player.position === 'G' ? 'Goaltending & comparisons' : 'Style & comparisons' },
          { id: 'scouting', label: `Scouting & predictions${(v.predictions as R[]).length ? ` (${(v.predictions as R[]).length})` : ''}` }
        ]}
        value={tab}
        onChange={setTab}
        testid="hockey-profile-tabs"
      />
      {tab === 'career' && <CareerTab v={v} openLeague={openLeague} />}
      {tab === 'scouting' && <ScoutingTab id={id} v={v} />}
      {tab === 'style' && (v.player.position === 'G' ? <div className="space-y-3"><GoaliePanel id={id} /><ShotMapPanel id={id} against /></div> : <StyleTab id={id} openPlayer={openPlayer} />)}
      {tab === 'overview' && (
        <>
          <div className="flex flex-wrap gap-1.5">
            <Btn busy={busy === 'sum'} onClick={() => run('sum', () => hk('hockey.scoutingSummary', id), 'JARVIS statistical profile written')}>
              JARVIS statistical profile
            </Btn>
          </div>
          <div className="grid gap-3 xl:grid-cols-[1.3fr_1fr]">
            <Panel title="Career — season by season" right={<Label kind="stat" />}>
              <div className="max-h-80 overflow-y-auto scroll-thin">
                <table className="w-full text-[11.5px]">
                  <thead className="sticky top-0 bg-[#08111d] text-[10px] tracking-wider text-faint uppercase">
                    <tr>
                      <Th>Season</Th>
                      <Th>League</Th>
                      <Th>Team</Th>
                      <Th right>GP</Th>
                      <Th right>G</Th>
                      <Th right>A</Th>
                      <Th right>P</Th>
                      <Th right>P/GP</Th>
                      <Th right>{pl.position === 'G' ? 'SV%' : '+/-'}</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...regular].reverse().map((s, i) => (
                      <tr key={i} className={`border-t border-white/5 ${s.league === 'NHL' ? 'text-ink' : 'text-ink/80'}`}>
                        <Td>{seasonLabel(s.season)}</Td>
                        <Td>{s.league}</Td>
                        <Td className="max-w-[160px] truncate">{s.team}</Td>
                        <Td right>{s.gp ?? '—'}</Td>
                        <Td right>{s.g ?? '—'}</Td>
                        <Td right>{s.a ?? '—'}</Td>
                        <Td right>{s.pts ?? '—'}</Td>
                        <Td right>{s.gp ? f2((s.pts ?? 0) / s.gp) : '—'}</Td>
                        <Td right>{pl.position === 'G' ? f2(s.save_pct, 3) : (s.plus_minus ?? '—')}</Td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {!regular.length && <p className="text-[12px] text-faint">No seasons loaded — press Refresh.</p>}
            </Panel>
            <div className="space-y-3">
              <Panel title="Advanced — 5v5" right={adv ? <>MoneyPuck.com · {seasonLabel(adv.season)}</> : null}>
                {adv ? (
                  <div className="grid grid-cols-3 gap-2 text-center text-[11px]">
                    {[
                      ['xGF%', pctf(adv.xgfPct), 'xgfPct'],
                      ['CF%', pctf(adv.cfPct), 'cfPct'],
                      ['FF%', pctf(adv.ffPct), 'ffPct'],
                      ['PDO', f2(adv.pdo, 1), 'pdo'],
                      ['P/60', f2(adv.p60), 'p60'],
                      ['HDCF%', pctf(adv.hdcfPct), 'hdcfPct']
                    ].map(([k, val, mid]) => (
                      <div key={k} className="rounded-sm border border-white/[0.06] bg-black/20 py-1.5" title={METRICS.find((m) => m.id === mid)?.formula}>
                        <div className="text-[9.5px] tracking-wider text-faint">{k}</div>
                        <div className="font-display text-[16px] text-ink tabular-nums">{val}</div>
                      </div>
                    ))}
                    <div className="col-span-3 text-[10px] text-faint">
                      {Number(adv.toiMin).toFixed(0)} min at 5v5 · hover a number for its formula · retrieved {when(adv.retrievedAt)}
                    </div>
                  </div>
                ) : (
                  <p className="text-[12px] text-faint">No advanced stats (MoneyPuck covers NHL games only).</p>
                )}
              </Panel>
              {chart && (
                <Panel title="NHL points per game, by season">
                  <LineChart title="Points per game" height={150} series={chart} formatX={(x) => `${x}–${String(x + 1).slice(2)}`} formatY={(y) => y.toFixed(2)} />
                </Panel>
              )}
            </div>
          </div>
          <div className="grid gap-3 lg:grid-cols-3">
            <Panel title="Statistical evidence" right={<Label kind="stat" />}>
              <div className="space-y-1 text-[12px] text-ink/85" data-testid="hockey-evidence">
                {career.gp > 0 ? (
                  <p>
                    NHL regular season: {career.gp} GP, {careerG} G, {careerA} A, {career.pts} P ({(career.pts / career.gp).toFixed(2)} per game).
                    {best ? ` Best: ${best[1].pts} P in ${seasonLabel(best[0])}.` : ''}
                  </p>
                ) : (
                  <p>No NHL games on record.</p>
                )}
                {v.current?.gp ? (
                  <p>
                    This season: {v.current.pts ?? 0} P in {v.current.gp} GP — an 82-game pace of {Math.round(((v.current.pts ?? 0) / v.current.gp) * 82)} (a pace, not a prediction).
                  </p>
                ) : null}
                {latestOther && (isProspect || !career.gp) ? (
                  <p>
                    Latest outside the NHL: {latestOther.pts ?? 0} P in {latestOther.gp} GP, {latestOther.league} {seasonLabel(latestOther.season)}.
                  </p>
                ) : null}
              </div>
            </Panel>
            <Panel title="External scouting" right={<Label kind="external" />}>
              {(v.notes.external as R[]).length ? (
                (v.notes.external as R[]).map((n) => (
                  <div key={n.id} className="mb-1.5 text-[12px]">
                    <div className="text-ink">{n.title}</div>
                    <div className="text-ink/80">{n.body}</div>
                    <div className="text-[10.5px] text-faint">
                      {n.source}
                      {n.published_at ? ` · ${String(n.published_at).slice(0, 10)}` : ''}
                      {n.url ? ' · ' : ''}
                      {n.url && (
                        <a className="text-accent hover:underline" href={n.url} onClick={(e) => (e.preventDefault(), void call('app.openExternal', n.url))}>
                          link
                        </a>
                      )}
                    </div>
                  </div>
                ))
              ) : (
                <p className="text-[12px] text-faint">No external reports stored. JARVIS never writes scouting observations it did not get from a source.</p>
              )}
              <details className="mt-1 text-[11.5px]">
                <summary className="cursor-pointer text-muted">Add a sourced report</summary>
                <div className="mt-1 space-y-1">
                  <input className="hud-input w-full" placeholder="Title" value={note.title} onChange={(e) => setNote({ ...note, title: e.target.value })} />
                  <textarea className="hud-input h-16 w-full" placeholder="What the source says" value={note.body} onChange={(e) => setNote({ ...note, body: e.target.value })} />
                  <input className="hud-input w-full" placeholder="Source (required)" value={note.source} onChange={(e) => setNote({ ...note, source: e.target.value })} />
                  <input className="hud-input w-full" placeholder="URL (optional)" value={note.url} onChange={(e) => setNote({ ...note, url: e.target.value })} />
                  <Btn
                    disabled={!note.title || !note.body || !note.source}
                    onClick={() =>
                      run(
                        'note',
                        () =>
                          hk('hockey.addNote', {
                            playerId: id,
                            kind: 'external',
                            title: note.title,
                            body: note.body,
                            source: note.source,
                            url: note.url || null
                          }),
                        'Report saved'
                      )
                    }
                  >
                    Save
                  </Btn>
                </div>
              </details>
            </Panel>
            <Panel title="JARVIS" right={<Label kind="jarvis" />}>
              {isProspect && v.projection.score !== null && (
                <p className="mb-1.5 text-[12px] text-ink/85" data-testid="hockey-projection">
                  <span className="block text-[10px] tracking-wider text-faint uppercase">Prospect projection (NHL-equivalent)</span>
                  {v.projection.explain}
                </p>
              )}
              {(v.notes.jarvis as R[]).length ? (
                (v.notes.jarvis as R[]).map((n) => (
                  <p key={n.id} className="mb-1 text-[12px] whitespace-pre-wrap text-ink/85">
                    {n.body}
                    <span className="block text-[10px] text-faint">
                      {n.source} · {when(n.retrieved_at)}
                    </span>
                  </p>
                ))
              ) : (
                <p className="text-[12px] text-faint">Press “JARVIS profile” for an AI-written profile from the statistics only (no claims about skating, hands or hockey sense).</p>
              )}
            </Panel>
          </div>
          <div className="grid gap-3 lg:grid-cols-2">
            <Panel title="Contract" right={v.contracts.length ? `source: ${v.contracts[0].source}` : 'not recorded'}>
              {(v.contracts as R[]).length ? (
                <div className="text-[12.5px]">
                  ${f2(v.contracts[0].cap_hit)}M cap hit × {v.contracts[0].years} yr
                  {v.contracts[0].expires ? ` (expires ${v.contracts[0].expires})` : ''} {v.contracts[0].status ?? ''}
                </div>
              ) : (
                <p className="text-[12px] text-faint">No contract data source is connected (PuckPedia needs a licence). Enter it from a source:</p>
              )}
              <div className="mt-1.5 flex flex-wrap gap-1.5 text-[11.5px]">
                <input className="hud-input w-24" placeholder="Cap hit $M" value={contract.capHit} onChange={(e) => setContract({ ...contract, capHit: e.target.value })} />
                <input className="hud-input w-16" placeholder="Years" value={contract.years} onChange={(e) => setContract({ ...contract, years: e.target.value })} />
                <input className="hud-input w-40" placeholder="Source (required)" value={contract.source} onChange={(e) => setContract({ ...contract, source: e.target.value })} />
                <Btn
                  disabled={!Number(contract.capHit) || !contract.source}
                  onClick={() =>
                    run(
                      'c',
                      () =>
                        hk('hockey.addContract', {
                          playerId: id,
                          capHit: Number(contract.capHit),
                          years: Number(contract.years) || 1,
                          source: contract.source
                        }),
                      'Contract saved'
                    )
                  }
                >
                  Save
                </Btn>
              </div>
            </Panel>
            <Panel title="Sources">
              {(v.sources as R[]).map((s, i) => (
                <div key={i} className="text-[11.5px] text-muted">
                  {s.what}: <span className="text-ink">{s.source}</span> · retrieved {when(s.retrievedAt)}
                </div>
              ))}
              {(v.transactions as R[]).map((t) => (
                <div key={t.id} className="text-[11.5px] text-muted">
                  Roster change {when(t.detected_at)}: {t.from_team} → {t.to_team}
                </div>
              ))}
            </Panel>
          </div>
        </>
      )}
    </div>
  )
}

function Compare({ ids, setIds, openPlayer }: { ids: number[]; setIds: (ids: number[]) => void; openPlayer: (id: number) => void }) {
  const [era, setEra] = useState(false)
  const c = useHk('hockey.compare', [ids, era], [ids.join(','), era])
  return (
    <Panel
      title="Comparison"
      right={
        <>
          <label className="flex items-center gap-1">
            <input type="checkbox" checked={era} onChange={(e) => setEra(e.target.checked)} /> era-adjusted
          </label>
          <button className="text-accent hover:underline" onClick={() => setIds([])}>
            close
          </button>
        </>
      }
      testid="hockey-compare"
    >
      {c.loading && !c.data ? (
        <Loader2 className="animate-spin text-accent" />
      ) : c.data ? (
        <>
          <table className="w-full text-[12px]">
            <thead className="text-[10px] tracking-wider text-faint uppercase">
              <tr>
                <Th>Player</Th>
                <Th right>NHL GP</Th>
                <Th right>G</Th>
                <Th right>A</Th>
                <Th right>P</Th>
                <Th right>P/GP</Th>
                {era && <Th right>Adj. P/GP</Th>}
                <Th right>Best season</Th>
                <Th right>5v5 xGF%</Th>
              </tr>
            </thead>
            <tbody>
              {(c.data.rows as R[]).map((r) => (
                <tr key={r.id} className="border-t border-white/5">
                  <Td>
                    <button className="hover:text-accent" onClick={() => openPlayer(r.id)}>
                      {r.name} <span className="text-faint">{r.position}</span>
                    </button>
                  </Td>
                  <Td right>{r.nhl.gp}</Td>
                  <Td right>{r.nhl.g}</Td>
                  <Td right>{r.nhl.a}</Td>
                  <Td right className="text-ink">
                    {r.nhl.pts}
                  </Td>
                  <Td right>{f2(r.ppg)}</Td>
                  {era && (
                    <Td right className="text-[#cbb8ff]">
                      {f2(r.adjustedPpg)}
                    </Td>
                  )}
                  <Td right>{r.best ? `${seasonLabel(r.best.season)}: ${r.best.pts}` : '—'}</Td>
                  <Td right>{pctf(r.advanced?.xgfPct)}</Td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-1.5 text-[10.5px] text-faint">{c.data.method}</p>
        </>
      ) : (
        <p className="text-[12px] text-crimson">{c.error}</p>
      )}
    </Panel>
  )
}

// ================================================================ prospects
function Prospects({ openPlayer }: { openPlayer: (id: number) => void }) {
  const [f, setF] = useState<{
    position?: string
    shoots?: string
    league?: string
    flag?: string
  }>({})
  const p = useHk('hockey.prospects', [{ ...f, limit: 300 }], [JSON.stringify(f)])
  const flagTone: Record<string, string> = {
    sleeper: 'text-[#8fd3ff]',
    underrated: 'text-[#4dffb8]',
    overrated: 'text-amber'
  }
  return (
    <div className="space-y-3" data-testid="hockey-prospects">
      <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
        <select className="hud-input !h-7 !py-0" value={f.position ?? ''} onChange={(e) => setF({ ...f, position: e.target.value || undefined })} aria-label="Position">
          <option value="">All positions</option>
          <option value="F">Forwards</option>
          <option value="C">Centres</option>
          <option value="L">Left wings</option>
          <option value="R">Right wings</option>
          <option value="D">Defence</option>
          <option value="G">Goalies</option>
        </select>
        <select className="hud-input !h-7 !py-0" value={f.shoots ?? ''} onChange={(e) => setF({ ...f, shoots: e.target.value || undefined })} aria-label="Shoots">
          <option value="">Either hand</option>
          <option value="L">Shoots left</option>
          <option value="R">Shoots right</option>
        </select>
        <input className="hud-input !h-7 w-32 !py-0" placeholder="League (OHL…)" value={f.league ?? ''} onChange={(e) => setF({ ...f, league: e.target.value || undefined })} aria-label="League" />
        {(['sleeper', 'breakout', 'underrated', 'overrated'] as const).map((x) => (
          <button
            key={x}
            onClick={() => setF({ ...f, flag: f.flag === x ? undefined : x })}
            aria-pressed={f.flag === x}
            className={`rounded-sm border px-2 py-0.5 capitalize ${f.flag === x ? 'border-[#8fd3ff]/50 text-[#bfe6ff]' : 'border-white/10 text-muted'}`}
          >
            {x}
          </button>
        ))}
        {p.data && (
          <span className="ml-auto text-faint">
            {p.data.rows.length} shown · {p.data.total} ranked · {p.data.unranked} not yet profiled or without a usable season
          </span>
        )}
      </div>
      {p.data && !p.data.flagsReady && (
        <p className="rounded-sm border border-amber/30 bg-amber/5 px-3 py-2 text-[12px] text-amber" data-testid="hockey-flags-pending">
          Underrated / overrated / sleeper flags appear once most prospects are profiled ({Math.round(p.data.coverage * 100)}% so far — the research job loads 120 profiles per run). Rankings below cover profiled prospects only.
        </p>
      )}
      {p.data && (
        <Panel title="JARVIS prospect ranking" right={<Label kind="jarvis" />}>
          <p className="mb-2 text-[10.5px] text-faint">{p.data.method}</p>
          {(p.data.rows as R[]).length ? (
            <table className="w-full text-[11.5px]">
              <thead className="text-[10px] tracking-wider text-faint uppercase">
                <tr>
                  <Th right>#</Th>
                  <Th>Prospect</Th>
                  <Th>Pos</Th>
                  <Th>Org</Th>
                  <Th>Drafted</Th>
                  <Th>Latest season</Th>
                  <Th right>P/GP</Th>
                  <Th right>NHLe/82</Th>
                  <Th>Flags</Th>
                </tr>
              </thead>
              <tbody>
                {(p.data.rows as R[]).map((r) => (
                  <tr key={r.id} className="border-t border-white/5 hover:bg-white/[0.03]">
                    <Td right>{r.jarvisRank}</Td>
                    <Td>
                      <button className="hover:text-accent" onClick={() => openPlayer(r.id)}>
                        {r.name}
                      </button>
                    </Td>
                    <Td>
                      {r.position} {r.shoots}
                    </Td>
                    <Td>{r.org}</Td>
                    <Td>{r.draftOverall ? `${r.draftYear} #${r.draftOverall}` : 'undrafted'}</Td>
                    <Td>{r.latest ? `${r.latest.league} ${seasonLabel(r.latest.season)} · ${r.latest.pts} P / ${r.latest.gp} GP` : '—'}</Td>
                    <Td right>{f2(r.projection.ppg)}</Td>
                    <Td right className="text-ink">
                      {f2(r.projection.nhle82, 1)}
                    </Td>
                    <Td>
                      {r.flag && <span className={`mr-1 ${flagTone[r.flag]}`}>{r.flag}</span>}
                      {r.breakout && <span className="text-[#ff9f43]">breakout +{Math.round((r.ppgChange ?? 0) * 100)}%</span>}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Empty>No prospects match. Prospect profiles load gradually with the research job (120 per run).</Empty>
          )}
        </Panel>
      )}
    </div>
  )
}

// ================================================================ draft
function Draft({ openPlayer }: { openPlayer: (id: number) => void }) {
  const d = useHk('hockey.draft')
  const [cat, setCat] = useState('north-american-skater')
  const [tab, setTab] = useState<'rankings' | 'mock' | 'history'>('rankings')
  const [year, setYear] = useState<number | null>(null)
  if (!d.data) return null
  const lists = d.data.lists as Record<string, R[]>
  return (
    <div className="space-y-3" data-testid="hockey-draft">
      <details className="rounded-md border border-white/[0.07] bg-black/20 p-2.5" data-testid="hockey-draft-history-toggle">
        <summary className="cursor-pointer text-[11.5px] text-[#8fd3ff]">Draft history: what each pick slot became, class reviews</summary>
        <div className="mt-2">
          <DraftHistory openPlayer={openPlayer} />
        </div>
      </details>
      <div className="flex flex-wrap items-center gap-2">
        <div className="font-display text-[13px] tracking-[0.2em] text-ink uppercase">{d.data.upcoming} NHL Draft</div>
        {(['rankings', 'mock', 'history'] as const).map((t) => (
          <button key={t} onClick={() => setTab(t)} aria-pressed={tab === t} className={`rounded-sm px-2 py-0.5 text-[11.5px] capitalize ${tab === t ? 'bg-[#8fd3ff]/12 text-[#bfe6ff]' : 'text-muted hover:text-ink'}`}>
            {t === 'mock' ? 'Mock draft' : t === 'history' ? 'Past drafts' : 'Central Scouting'}
          </button>
        ))}
        <span className="ml-auto text-[11px] text-faint">
          {d.data.year !== d.data.upcoming ? `Lists shown: ${d.data.year} draft · ` : ''}Rankings as of {d.data.day ?? '—'}
        </span>
      </div>
      {d.data.notice && (
        <p className="rounded-sm border border-amber/30 bg-amber/5 px-3 py-2 text-[12px] text-amber" data-testid="hockey-draft-notice">
          {d.data.notice}
        </p>
      )}
      {tab === 'rankings' && (
        <Panel title="NHL Central Scouting rankings" right={<Label kind="external" />}>
          <div className="mb-2 flex flex-wrap gap-1">
            {Object.keys(lists).map((c) => (
              <button
                key={c}
                onClick={() => setCat(c)}
                aria-pressed={cat === c}
                className={`rounded-sm border px-2 py-0.5 text-[11px] capitalize ${cat === c ? 'border-[#8fd3ff]/50 text-[#bfe6ff]' : 'border-white/10 text-muted'}`}
              >
                {c.replace(/-/g, ' ')} ({lists[c].length})
              </button>
            ))}
          </div>
          {(lists[cat] ?? []).length ? (
            <table className="w-full text-[11.5px]">
              <thead className="text-[10px] tracking-wider text-faint uppercase">
                <tr>
                  <Th right>Final</Th>
                  <Th right>Mid</Th>
                  <Th>Prospect</Th>
                  <Th>Pos</Th>
                  <Th>Ht/Wt</Th>
                  <Th>Club</Th>
                  <Th>League</Th>
                  <Th>Nation</Th>
                  <Th right>Age</Th>
                </tr>
              </thead>
              <tbody>
                {(lists[cat] ?? []).map((r, i) => (
                  <tr key={i} className="border-t border-white/5">
                    <Td right className="text-ink">
                      {r.final_rank ?? '—'}
                    </Td>
                    <Td right>{r.midterm_rank ?? '—'}</Td>
                    <Td>{r.name}</Td>
                    <Td>
                      {r.position} {r.shoots}
                    </Td>
                    <Td>
                      {ht(r.height_in)} {r.weight_lb ?? ''}
                    </Td>
                    <Td>{r.club}</Td>
                    <Td>{r.league}</Td>
                    <Td>{r.country}</Td>
                    <Td right>{f2(r.age, 1)}</Td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Empty>No rankings stored for this list.</Empty>
          )}
          <p className="mt-1.5 text-[10.5px] text-faint">Central Scouting lists rank prospects within their category; statistics for players without an NHL profile need the Elite Prospects connector (not connected).</p>
        </Panel>
      )}
      {tab === 'mock' && (
        <Panel title="JARVIS mock draft — first round" right={<Label kind="jarvis" />}>
          <p className="mb-2 text-[10.5px] text-faint">{d.data.method}</p>
          {!(d.data.mock as R[]).length && <Empty>No mock draft until Central Scouting publishes rankings for the {d.data.upcoming} draft.</Empty>}
          <div className="grid gap-x-6 md:grid-cols-2">
            {(d.data.mock as R[]).map((m) => (
              <div key={m.pick} className="flex items-center gap-2 border-t border-white/5 py-1 text-[12px]">
                <span className="w-6 text-right tabular-nums text-faint">{m.pick}</span>
                <span className="w-10 text-[#8fd3ff]">{m.team}</span>
                {m.prospect ? (
                  <span>
                    {m.prospect.name}{' '}
                    <span className="text-faint">
                      {m.prospect.position} · {m.prospect.club} ({m.prospect.league})
                    </span>
                  </span>
                ) : (
                  <span className="text-faint">—</span>
                )}
              </div>
            ))}
          </div>
        </Panel>
      )}
      {tab === 'history' && (
        <Panel title="Past drafts" right={<Label kind="stat" />}>
          <div className="mb-2 flex flex-wrap gap-1">
            {(d.data.history as R[]).map((h) => (
              <button
                key={h.year}
                onClick={() => setYear(h.year)}
                aria-pressed={year === h.year}
                className={`rounded-sm border px-2 py-0.5 text-[11px] ${year === h.year ? 'border-[#8fd3ff]/50 text-[#bfe6ff]' : 'border-white/10 text-muted'}`}
              >
                {h.year}
              </button>
            ))}
          </div>
          {year ? <DraftClass year={year} openPlayer={openPlayer} /> : <p className="text-[12px] text-faint">Choose a year.</p>}
        </Panel>
      )}
    </div>
  )
}

function DraftClass({ year, openPlayer }: { year: number; openPlayer: (id: number) => void }) {
  const cls = useHk('hockey.draftClass', [year], [year])
  if (cls.error) return <p className="text-[12px] text-crimson">{cls.error}</p>
  if (!cls.data) return null
  return (
    <>
      <table className="w-full text-[11.5px]">
        <thead className="text-[10px] tracking-wider text-faint uppercase">
          <tr>
            <Th right>#</Th>
            <Th>Team</Th>
            <Th>Player</Th>
            <Th>Pos</Th>
            <Th>From</Th>
            <Th right>NHL GP</Th>
            <Th right>NHL P</Th>
          </tr>
        </thead>
        <tbody>
          {(cls.data.picks as R[]).slice(0, 64).map((p) => (
            <tr key={p.overall} className="border-t border-white/5">
              <Td right>{p.overall}</Td>
              <Td>{p.team}</Td>
              <Td>
                {p.player_id ? (
                  <button className="hover:text-accent" onClick={() => openPlayer(p.player_id)}>
                    {p.name}
                  </button>
                ) : (
                  p.name
                )}
              </Td>
              <Td>{p.position}</Td>
              <Td>
                {p.amateur_club} ({p.amateur_league})
              </Td>
              <Td right>{p.nhlGp ?? '—'}</Td>
              <Td right>{p.nhlPts ?? '—'}</Td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-1 text-[10.5px] text-faint">{cls.data.note}</p>
    </>
  )
}

// ================================================================ analytics
function TeamCompare() {
  const st = useHk('hockey.standings')
  const teams = ((st.data?.rows ?? []) as R[]).map((r) => ({ t: String(r.team), name: String(r.name), logo: r.logo })).sort((a, b) => a.name.localeCompare(b.name))
  const [a, setA] = useState('')
  const [b, setB] = useState('')
  const c = useHk('hockey.teamCompare', [a, b], [a, b])
  const fmt = (v: unknown, f: string) => (v === null || v === undefined ? '—' : f === 'pct' ? pctf(v) : f2(v))
  return (
    <Panel title="Team comparison" right={<Label kind="stat" />} testid="hockey-team-compare">
      <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
        <select className="hud-input !h-7 !py-0" value={a} onChange={(e) => setA(e.target.value)} aria-label="First team">
          <option value="">First team…</option>
          {teams.map((x) => (
            <option key={x.t} value={x.t}>
              {x.name}
            </option>
          ))}
        </select>
        <span className="text-faint">vs</span>
        <select className="hud-input !h-7 !py-0" value={b} onChange={(e) => setB(e.target.value)} aria-label="Second team">
          <option value="">Second team…</option>
          {teams.map((x) => (
            <option key={x.t} value={x.t}>
              {x.name}
            </option>
          ))}
        </select>
      </div>
      {a && b && c.error && <p className="mt-2 text-[12px] text-faint">{c.error}</p>}
      {a && b && c.data && (
        <table className="mt-2 w-full text-[11.5px]">
          <thead className="text-[10px] tracking-wider text-faint uppercase">
            <tr>
              <Th>Measure</Th>
              <Th right>{a}</Th>
              <Th right>rank</Th>
              <Th right>{b}</Th>
              <Th right>rank</Th>
            </tr>
          </thead>
          <tbody>
            {(c.data.rows as R[]).map((r) => (
              <tr key={r.label} className="border-t border-white/5">
                <Td>{r.label}</Td>
                <Td right className={r.rankA && r.rankB && r.rankA < r.rankB ? 'text-[#4dffb8]' : ''}>
                  {fmt(r.a, r.fmt)}
                </Td>
                <Td right className="text-faint">
                  {r.rankA ?? '—'}/{c.data!.of}
                </Td>
                <Td right className={r.rankA && r.rankB && r.rankB < r.rankA ? 'text-[#4dffb8]' : ''}>
                  {fmt(r.b, r.fmt)}
                </Td>
                <Td right className="text-faint">
                  {r.rankB ?? '—'}/{c.data!.of}
                </Td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {c.data && <p className="mt-1 text-[10.5px] text-faint">{c.data.method}</p>}
    </Panel>
  )
}

function Analytics({ openPlayer }: { openPlayer: (id: number) => void }) {
  const [metric, setMetric] = useState<'xgfPct' | 'cfPct' | 'ffPct' | 'pdo' | 'p60' | 'ixG' | 'hdcfPct'>('xgfPct')
  const [pos, setPos] = useState<string>('')
  const a = useHk('hockey.analytics', [metric, { position: pos || undefined, limit: 50 }], [metric, pos])
  const fmt = (v: number) => (metric === 'p60' || metric === 'ixG' ? v.toFixed(2) : metric === 'pdo' ? v.toFixed(1) : `${(v * 100).toFixed(1)}%`)
  const rows = (a.data?.rows ?? []) as R[]
  const max = Math.max(...rows.map((r) => Number(r.value)), 0.0001)
  return (
    <div className="space-y-3" data-testid="hockey-analytics">
      <TeamCompare />
      <AnalyticsLab openPlayer={openPlayer} />
      <div className="flex flex-wrap items-center gap-1.5">
        {(['xgfPct', 'cfPct', 'ffPct', 'hdcfPct', 'pdo', 'p60', 'ixG'] as const).map((m) => (
          <button
            key={m}
            onClick={() => setMetric(m)}
            aria-pressed={metric === m}
            className={`rounded-sm border px-2 py-0.5 text-[11.5px] ${metric === m ? 'border-[#8fd3ff]/50 text-[#bfe6ff]' : 'border-white/10 text-muted'}`}
          >
            {
              {
                xgfPct: 'xGF%',
                cfPct: 'Corsi %',
                ffPct: 'Fenwick %',
                hdcfPct: 'HD share',
                pdo: 'PDO',
                p60: 'Points/60',
                ixG: 'Individual xG'
              }[m]
            }
          </button>
        ))}
        <select className="hud-input !h-7 !py-0 text-[11.5px]" value={pos} onChange={(e) => setPos(e.target.value)} aria-label="Position">
          <option value="">All skaters</option>
          <option value="F">Forwards</option>
          <option value="D">Defence</option>
        </select>
      </div>
      {a.data?.metric && (
        <p className="text-[11.5px] text-muted">
          <span className="text-ink">{a.data.metric.label}:</span> {a.data.metric.formula}
          {a.data.metric.note ? <span className="text-amber"> {a.data.metric.note}</span> : null}
        </p>
      )}
      <Panel title="League leaders — 5v5, min. 200 minutes" right={<>MoneyPuck.com · {when(a.data?.asOf)}</>}>
        {rows.length ? (
          <div className="space-y-0.5">
            {rows.map((r, i) => (
              <button key={r.id} onClick={() => openPlayer(r.id)} className="grid w-full grid-cols-[24px_1fr_60px_minmax(120px,2fr)_70px] items-center gap-2 text-left text-[11.5px] hover:bg-white/[0.03]">
                <span className="text-right text-faint tabular-nums">{i + 1}</span>
                <span className="truncate">
                  {r.name} <span className="text-faint">{r.position}</span>
                </span>
                <span className="text-faint">{r.team}</span>
                <span className="h-1.5 rounded-sm bg-white/[0.05]">
                  <span
                    className="block h-1.5 rounded-sm"
                    style={{
                      width: `${(Number(r.value) / max) * 100}%`,
                      background: SERIES[0]
                    }}
                  />
                </span>
                <span className="text-right text-ink tabular-nums">{fmt(Number(r.value))}</span>
              </button>
            ))}
          </div>
        ) : (
          <Empty>No advanced stats loaded yet.</Empty>
        )}
      </Panel>
      <Panel title="How each metric is calculated">
        <div className="grid gap-1 text-[11.5px] md:grid-cols-2">
          {METRICS.map((m) => (
            <div key={m.id}>
              <span className="text-ink">{m.label}</span> — <span className="text-muted">{m.formula}</span>
              {m.note && <span className="text-faint"> ({m.note})</span>}
            </div>
          ))}
        </div>
        <p className="mt-1.5 text-[10.5px] text-faint">Correlation is not causation: these describe what happened on the ice, not why.</p>
      </Panel>
    </div>
  )
}

// ================================================================ trade simulator
function PlayerPicker({ onPick }: { onPick: (p: { id: number; name: string }) => void }) {
  const [q, setQ] = useState('')
  const [res, setRes] = useState<R[]>([])
  useEffect(() => {
    if (q.length < 2) return setRes([])
    const t = setTimeout(
      () =>
        void hk('hockey.search', q).then(
          (r) => setRes(r.players),
          () => undefined
        ),
      200
    )
    return () => clearTimeout(t)
  }, [q])
  return (
    <div className="relative">
      <input className="hud-input w-full" placeholder="Add a player…" value={q} onChange={(e) => setQ(e.target.value)} />
      {res.length > 0 && (
        <div className="absolute z-10 mt-0.5 max-h-48 w-full overflow-y-auto rounded-sm border border-white/10 bg-[#07101c] scroll-thin">
          {res.map((p) => (
            <button key={p.id} className="block w-full px-2 py-1 text-left text-[11.5px] hover:bg-white/5" onClick={() => (onPick({ id: p.id, name: p.name }), setQ(''), setRes([]))}>
              {p.name}{' '}
              <span className="text-faint">
                {p.position} · {p.team ?? p.prospectOf ?? ''}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function Trade() {
  const teams = useHk('hockey.standings')
  type Side = {
    team: string
    players: { id: number; name: string; capHit: string }[]
    picks: { year: number; round: number }[]
  }
  const [sides, setSides] = useState<[Side, Side]>([
    { team: '', players: [], picks: [] },
    { team: '', players: [], picks: [] }
  ])
  const [res, setRes] = useState<R | null>(null)
  const [busy, setBusy] = useState(false)
  const year = new Date().getMonth() >= 6 ? new Date().getFullYear() + 1 : new Date().getFullYear()
  const set = (i: 0 | 1, s: Side) => setSides((x) => (i === 0 ? [s, x[1]] : [x[0], s]))
  const conv = (s: Side) => ({
    team: s.team,
    players: s.players.map((p) => ({
      id: p.id,
      capHit: p.capHit ? Number(p.capHit) : null
    })),
    picks: s.picks
  })
  return (
    <div className="space-y-3" data-testid="hockey-trade">
      <div className="grid gap-3 md:grid-cols-2">
        {([0, 1] as const).map((i) => (
          <Panel key={i} title={`Team ${i === 0 ? 'A' : 'B'} sends`}>
            <select className="hud-input mb-1.5 w-full" value={sides[i].team} onChange={(e) => set(i, { ...sides[i], team: e.target.value })} aria-label={`Team ${i === 0 ? 'A' : 'B'}`}>
              <option value="">Choose team…</option>
              {((teams.data?.rows ?? []) as R[]).map((t) => (
                <option key={t.team} value={t.team}>
                  {t.name}
                </option>
              ))}
            </select>
            <PlayerPicker
              onPick={(p) =>
                set(i, {
                  ...sides[i],
                  players: [...sides[i].players, { ...p, capHit: '' }]
                })
              }
            />
            {sides[i].players.map((p, k) => (
              <div key={p.id} className="mt-1 flex items-center gap-1.5 text-[12px]">
                <span className="flex-1">{p.name}</span>
                <input
                  className="hud-input w-24 !py-0"
                  placeholder="cap $M?"
                  value={p.capHit}
                  onChange={(e) =>
                    set(i, {
                      ...sides[i],
                      players: sides[i].players.map((x, j) => (j === k ? { ...x, capHit: e.target.value } : x))
                    })
                  }
                />
                <button
                  className="text-faint hover:text-crimson"
                  onClick={() =>
                    set(i, {
                      ...sides[i],
                      players: sides[i].players.filter((_, j) => j !== k)
                    })
                  }
                >
                  ×
                </button>
              </div>
            ))}
            <div className="mt-1.5 flex flex-wrap items-center gap-1 text-[11.5px]">
              {[1, 2, 3].map((r) => (
                <button
                  key={r}
                  className="rounded-sm border border-white/10 px-1.5 text-muted hover:text-ink"
                  onClick={() =>
                    set(i, {
                      ...sides[i],
                      picks: [...sides[i].picks, { year, round: r }]
                    })
                  }
                >
                  + {year} R{r}
                </button>
              ))}
              {sides[i].picks.map((p, k) => (
                <span key={k} className="rounded-sm bg-white/5 px-1.5">
                  {p.year} R{p.round}{' '}
                  <button
                    className="text-faint hover:text-crimson"
                    onClick={() =>
                      set(i, {
                        ...sides[i],
                        picks: sides[i].picks.filter((_, j) => j !== k)
                      })
                    }
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          </Panel>
        ))}
      </div>
      <Btn
        primary
        busy={busy}
        disabled={!sides[0].team || !sides[1].team || (!sides[0].players.length && !sides[0].picks.length) || (!sides[1].players.length && !sides[1].picks.length)}
        onClick={() => (
          setBusy(true),
          void hk('hockey.trade', conv(sides[0]), conv(sides[1]), true)
            .then(setRes, (e) => toast(errText(e), 'error'))
            .finally(() => setBusy(false))
        )}
        testid="hockey-evaluate"
      >
        Evaluate trade
      </Btn>
      {res && (
        <Panel title="Evaluation" right={<Label kind="jarvis" />} testid="hockey-trade-result">
          <div className="mb-2 text-[13px] text-ink">{res.verdict}</div>
          <div className="grid gap-3 md:grid-cols-2">
            {(res.sides as R[]).map((s) => (
              <div key={s.team} className="text-[12px]">
                <div className="text-[#8fd3ff]">
                  {s.team} sends — value {Number(s.value).toFixed(0)}
                  {s.capOut === null ? ' · cap unknown' : Number(s.capOut) === 0 ? ' · no salary' : ` · $${Number(s.capOut).toFixed(2)}M cap`}
                </div>
                {(s.items as R[]).map((x, i) => (
                  <div key={i} className="text-muted">
                    {x.label}: <span className="text-ink">{Number(x.value).toFixed(0)}</span> <span className="text-faint">({x.detail})</span>
                  </div>
                ))}
              </div>
            ))}
          </div>
          <div className="mt-2 grid gap-3 text-[12px] md:grid-cols-3">
            <div>
              <div className="text-[10px] tracking-wider text-faint uppercase">For {sides[0].team}</div>
              {(res.forA as string[]).map((x, i) => (
                <div key={i}>• {x}</div>
              ))}
            </div>
            <div>
              <div className="text-[10px] tracking-wider text-faint uppercase">For {sides[1].team}</div>
              {(res.forB as string[]).map((x, i) => (
                <div key={i}>• {x}</div>
              ))}
            </div>
            <div>
              <div className="text-[10px] tracking-wider text-faint uppercase">Risks and unknowns</div>
              {(res.risks as string[]).map((x, i) => (
                <div key={i} className="text-amber/90">
                  • {x}
                </div>
              ))}
            </div>
          </div>
          {res.narrative && (
            <p className="mt-2 rounded-sm border border-[#b49cff]/30 px-2 py-1.5 text-[12px] text-ink/85">
              <span className="block text-[9.5px] tracking-wider text-[#cbb8ff] uppercase">{res.narrativeBy}</span>
              {res.narrative}
            </p>
          )}
          <p className="mt-1.5 text-[10.5px] text-faint">{res.method}</p>
        </Panel>
      )}
    </div>
  )
}

// ================================================================ tactics
function Rink({ t }: { t: Tactic }) {
  const W = 600
  const H = 255
  const sx = (x: number) => (x / 200) * W
  const sy = (y: number) => (y / 85) * H
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full rounded-md" role="img" aria-label={`${t.name} diagram`} data-testid="hockey-rink">
      <defs>
        <marker id="ar" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 z" fill="#cfe9ff" />
        </marker>
      </defs>
      <rect x="1" y="1" width={W - 2} height={H - 2} rx="60" fill="#e8f1f8" stroke="#9fb4c8" strokeWidth="2" />
      <line x1={sx(100)} y1="0" x2={sx(100)} y2={H} stroke="#d33" strokeWidth="3" />
      <line x1={sx(75)} y1="0" x2={sx(75)} y2={H} stroke="#2c5fd6" strokeWidth="4" />
      <line x1={sx(125)} y1="0" x2={sx(125)} y2={H} stroke="#2c5fd6" strokeWidth="4" />
      <line x1={sx(11)} y1="12" x2={sx(11)} y2={H - 12} stroke="#d33" strokeWidth="1.5" />
      <line x1={sx(189)} y1="12" x2={sx(189)} y2={H - 12} stroke="#d33" strokeWidth="1.5" />
      {[
        [31, 22],
        [31, 63],
        [169, 22],
        [169, 63]
      ].map(([x, y], i) => (
        <circle key={i} cx={sx(x)} cy={sy(y)} r={sx(15)} fill="none" stroke="#d33" strokeWidth="1.5" />
      ))}
      <circle cx={sx(100)} cy={sy(42.5)} r={sx(15)} fill="none" stroke="#2c5fd6" strokeWidth="1.5" />
      <rect x={sx(9)} y={sy(39.5)} width={sx(2)} height={sy(6)} fill="#999" />
      <rect x={sx(189)} y={sy(39.5)} width={sx(2)} height={sy(6)} fill="#999" />
      {t.diagram.arrows.map((a, i) => (
        <line
          key={i}
          x1={sx(a.from[0])}
          y1={sy(a.from[1])}
          x2={sx(a.to[0])}
          y2={sy(a.to[1])}
          stroke={a.kind === 'pass' ? '#0a7' : a.kind === 'pressure' ? '#d33' : '#334'}
          strokeWidth="2.2"
          strokeDasharray={a.kind === 'pass' ? '6 4' : undefined}
          markerEnd="url(#ar)"
        />
      ))}
      {t.diagram.players.map((p) => (
        <g key={p.id}>
          <circle cx={sx(p.x)} cy={sy(p.y)} r="13" fill={p.team === 'us' ? '#1b4fd1' : '#c62828'} stroke="#fff" strokeWidth="2" />
          <text x={sx(p.x)} y={sy(p.y) + 4} textAnchor="middle" fontSize="10" fill="#fff" fontWeight="700">
            {p.label}
          </text>
        </g>
      ))}
      {t.diagram.puck && <circle cx={sx(t.diagram.puck[0])} cy={sy(t.diagram.puck[1])} r="4.5" fill="#111" />}
    </svg>
  )
}

function Tactics({ focus, setFocus }: { focus: string | null; setFocus: (id: string) => void }) {
  const t = useHk<Tactic[]>('hockey.tactics')
  const list = t.data ?? []
  const cur = list.find((x) => x.id === focus) ?? list[0]
  return (
    <div className="grid gap-3 xl:grid-cols-[240px_1fr]" data-testid="hockey-tactics">
      <div className="space-y-0.5">
        {list.map((x) => (
          <button
            key={x.id}
            onClick={() => setFocus(x.id)}
            className={`flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-[12px] ${cur?.id === x.id ? 'bg-[#8fd3ff]/10 text-[#bfe6ff]' : 'text-muted hover:bg-white/[0.04]'}`}
          >
            <ChevronRight size={11} />
            <span className="min-w-0 flex-1 truncate">{x.name}</span>
            <span className="text-[9.5px] text-faint uppercase">{x.phase}</span>
          </button>
        ))}
      </div>
      {cur && (
        <Panel title={cur.name} right={<>{cur.phase} · illustrative diagram</>}>
          <Rink t={cur} />
          <p className="mt-2 text-[12.5px] text-ink/90">{cur.summary}</p>
          <div className="mt-2 grid gap-3 text-[12px] md:grid-cols-3">
            <div>
              <div className="text-[10px] tracking-wider text-faint uppercase">How it works</div>
              {cur.how.map((x, i) => (
                <div key={i}>• {x}</div>
              ))}
            </div>
            <div>
              <div className="text-[10px] tracking-wider text-faint uppercase">Strengths</div>
              {cur.strengths.map((x, i) => (
                <div key={i} className="text-[#4dffb8]/90">
                  • {x}
                </div>
              ))}
            </div>
            <div>
              <div className="text-[10px] tracking-wider text-faint uppercase">Weaknesses</div>
              {cur.weaknesses.map((x, i) => (
                <div key={i} className="text-amber/90">
                  • {x}
                </div>
              ))}
            </div>
          </div>
          <p className="mt-2 text-[10.5px] text-faint">
            JARVIS’s tactical library: standard coaching concepts (general hockey knowledge). Blue = your team, red = opponents; dashed = pass, red arrow = pressure. Footage of real systems can be reviewed under My
            Development.
          </p>
        </Panel>
      )}
    </div>
  )
}

// ================================================================ history
function HistoryView({ openPlayer }: { openPlayer: (id: number) => void }) {
  const [q, setQ] = useState('')
  const [res, setRes] = useState<R | null>(null)
  const [busy, setBusy] = useState(false)
  return (
    <div className="space-y-3" data-testid="hockey-history">
      <Leaders openPlayer={openPlayer} />
      <form
        className="flex gap-1.5"
        onSubmit={(e) => {
          e.preventDefault()
          if (q.trim().length < 2) return
          setBusy(true)
          void hk('hockey.history', q)
            .then(setRes, (er) => toast(errText(er), 'error'))
            .finally(() => setBusy(false))
        }}
      >
        <input className="hud-input flex-1" placeholder="e.g. 1980s Oilers dynasty, 2003 draft class, Stanley Cup winners of the 1950s" value={q} onChange={(e) => setQ(e.target.value)} aria-label="History question" />
        <button className="hud-btn" disabled={busy}>
          {busy ? <Loader2 size={12} className="animate-spin" /> : <BookOpen size={12} />}
        </button>
      </form>
      {res && (
        <>
          <Panel title="JARVIS records" right={<Label kind="stat" />}>
            {[...(res.local.picks as R[]), ...(res.local.players as R[])].length ? (
              <div className="space-y-0.5 text-[12px]">
                {(res.local.picks as R[]).map((p, i) => (
                  <div key={`p${i}`}>
                    {p.year} draft #{p.overall} {p.team}:{' '}
                    {p.playerId ? (
                      <button className="text-accent hover:underline" onClick={() => openPlayer(p.playerId)}>
                        {p.name}
                      </button>
                    ) : (
                      p.name
                    )}
                  </div>
                ))}
                {(res.local.players as R[]).map((p) => (
                  <button key={p.id} className="block hover:text-accent" onClick={() => openPlayer(p.id)}>
                    {p.name} <span className="text-faint">{p.team ?? ''}</span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-[12px] text-faint">No stored records match.</p>
            )}
          </Panel>
          <Panel title="Web research" right={<Label kind="external" />}>
            {res.note && <p className="text-[12px] text-amber">{res.note}</p>}
            {(res.web as R[]).map((w, i) => (
              <div key={i} className="mb-2 text-[12px]">
                <a className="text-accent hover:underline" href={w.url} onClick={(e) => (e.preventDefault(), void call('app.openExternal', w.url))}>
                  [{i + 1}] {w.title}
                </a>
                <div className="text-ink/80">{String(w.content).slice(0, 400)}</div>
              </div>
            ))}
          </Panel>
        </>
      )}
    </div>
  )
}

// ================================================================ personal development
function Development() {
  const m = useHk('hockey.me')
  const vids = useHk<R[]>('video.list')
  const [p, setP] = useState<R | null>(null)
  const [g, setG] = useState({
    date: new Date().toISOString().slice(0, 10),
    opponent: '',
    goals: '',
    assists: '',
    shots: '',
    notes: ''
  })
  const [goal, setGoal] = useState({ skill: '', goal: '' })
  const [video, setVideo] = useState('')
  const [focus, setFocus] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  useEffect(
    () =>
      setP(
        m.data?.profile ?? {
          team: '',
          league: '',
          position: '',
          shoots: '',
          style: '',
          equipment: '',
          about: ''
        }
      ),
    [m.data?.profile ? JSON.stringify(m.data.profile) : null]
  )
  if (!m.data || !p) return null
  const run = (k: string, f: () => Promise<unknown>, ok: string) => (
    setBusy(k),
    void f()
      .then(
        () => (toast(ok, 'info'), m.reload()),
        (e) => toast(errText(e), 'error')
      )
      .finally(() => setBusy(null))
  )
  const field = (k: string, label: string, w = 'w-full') => (
    <label className="space-y-0.5 text-[11.5px]">
      <span className="text-muted">{label}</span>
      <input className={`hud-input ${w}`} value={p[k] ?? ''} onChange={(e) => setP({ ...p, [k]: e.target.value })} aria-label={label} />
    </label>
  )
  return (
    <div className="space-y-3" data-testid="hockey-development">
      <ProgressPanel />
      <p className="text-[11.5px] text-faint">Your own hockey: kept separately from the public hockey database and used only to tailor JARVIS’s coaching. JARVIS never assumes anything you have not recorded.</p>
      <Panel title="My hockey profile">
        <div className="grid gap-2 md:grid-cols-4">
          {field('team', 'Team')}
          {field('league', 'League / level')}
          {field('position', 'Position')}
          {field('shoots', 'Shoots')}
          <div className="md:col-span-2">{field('style', 'Playing style')}</div>
          <div className="md:col-span-2">{field('equipment', 'Equipment')}</div>
          <div className="md:col-span-4">{field('about', 'Anything else JARVIS should know')}</div>
        </div>
        <Btn primary busy={busy === 'p'} onClick={() => run('p', () => hk('hockey.saveMe', p), 'Profile saved')} testid="hockey-save-me">
          Save
        </Btn>
      </Panel>
      <div className="grid gap-3 xl:grid-cols-2">
        <Panel title={`Games (${m.data.games.length})`} right={m.data.totals.gp ? `${m.data.totals.g ?? 0} G · ${m.data.totals.a ?? 0} A` : null}>
          <div className="mb-2 flex flex-wrap gap-1 text-[11.5px]">
            <input type="date" className="hud-input !py-0" value={g.date} onChange={(e) => setG({ ...g, date: e.target.value })} aria-label="Game date" />
            <input className="hud-input w-28 !py-0" placeholder="Opponent" value={g.opponent} onChange={(e) => setG({ ...g, opponent: e.target.value })} aria-label="Opponent" />
            <input className="hud-input w-12 !py-0" placeholder="G" value={g.goals} onChange={(e) => setG({ ...g, goals: e.target.value })} aria-label="Goals" />
            <input className="hud-input w-12 !py-0" placeholder="A" value={g.assists} onChange={(e) => setG({ ...g, assists: e.target.value })} aria-label="Assists" />
            <input className="hud-input w-12 !py-0" placeholder="S" value={g.shots} onChange={(e) => setG({ ...g, shots: e.target.value })} aria-label="Shots" />
            <input className="hud-input min-w-0 flex-1 !py-0" placeholder="Notes" value={g.notes} onChange={(e) => setG({ ...g, notes: e.target.value })} aria-label="Game notes" />
            <Btn
              busy={busy === 'g'}
              onClick={() =>
                run(
                  'g',
                  () =>
                    hk('hockey.addGame', {
                      date: g.date,
                      opponent: g.opponent,
                      goals: g.goals ? Number(g.goals) : null,
                      assists: g.assists ? Number(g.assists) : null,
                      shots: g.shots ? Number(g.shots) : null,
                      notes: g.notes
                    }),
                  'Game logged'
                )
              }
              testid="hockey-add-game"
            >
              Log
            </Btn>
          </div>
          {(m.data.games as R[]).map((x) => (
            <div key={x.id} className="flex items-center gap-2 border-t border-white/5 py-1 text-[11.5px]">
              <span className="text-faint">{x.date}</span>
              <span>vs {x.opponent || '?'}</span>
              <span className="text-ink">
                {x.goals ?? 0}G {x.assists ?? 0}A {x.shots ?? '–'}S
              </span>
              <span className="min-w-0 flex-1 truncate text-muted">{x.notes}</span>
              <button className="text-faint hover:text-crimson" onClick={() => run('d', () => hk('hockey.deleteGame', x.id), 'Removed')}>
                ×
              </button>
            </div>
          ))}
        </Panel>
        <Panel title="Development goals">
          <div className="mb-2 flex gap-1 text-[11.5px]">
            <input className="hud-input w-32 !py-0" placeholder="Skill (skating…)" value={goal.skill} onChange={(e) => setGoal({ ...goal, skill: e.target.value })} />
            <input className="hud-input flex-1 !py-0" placeholder="Goal" value={goal.goal} onChange={(e) => setGoal({ ...goal, goal: e.target.value })} />
            <Btn disabled={goal.skill.length < 2 || goal.goal.length < 3} onClick={() => run('goal', () => hk('hockey.addGoal', goal.skill, goal.goal), 'Goal added')}>
              Add
            </Btn>
          </div>
          {(m.data.goals as R[]).map((x) => (
            <div key={x.id} className="flex items-center gap-2 border-t border-white/5 py-1 text-[11.5px]">
              <span className="text-[#8fd3ff]">{x.skill}</span>
              <span className={`flex-1 ${x.status !== 'active' ? 'text-faint line-through' : ''}`}>{x.goal}</span>
              {x.status === 'active' && (
                <button className="text-accent hover:underline" onClick={() => run('gd', () => hk('hockey.setGoal', x.id, 'done'), 'Marked done')}>
                  done
                </button>
              )}
            </div>
          ))}
        </Panel>
      </div>
      <Panel title="Footage review" right={<>AI-written · observed vs coaching judgment kept apart</>}>
        <div className="flex flex-wrap gap-1.5 text-[11.5px]">
          <select className="hud-input" value={video} onChange={(e) => setVideo(e.target.value)} aria-label="Video">
            <option value="">Choose a watched video…</option>
            {(vids.data ?? []).map((v) => (
              <option key={v.id} value={v.id}>
                {v.title}
              </option>
            ))}
          </select>
          <input className="hud-input min-w-0 flex-1" placeholder="Focus (e.g. my crossovers, D-zone positioning)" value={focus} onChange={(e) => setFocus(e.target.value)} />
          <Btn busy={busy === 'v'} disabled={!video} onClick={() => run('v', () => hk('hockey.analyzeFootage', Number(video), focus), 'Footage review saved')}>
            Review footage
          </Btn>
        </div>
        <p className="mt-1 text-[10.5px] text-faint">
          Give JARVIS the video first (“watch this video” in chat or the Video Library); it reads the frames and audio, then writes what it observed separately from its coaching opinions.
        </p>
        {(m.data.reports as R[]).map((r) => {
          const list = (s: string) => {
            try {
              return JSON.parse(s) as string[]
            } catch {
              return []
            }
          }
          return (
            <div key={r.id} className="mt-2 rounded-sm border border-white/[0.07] p-2 text-[12px]">
              <div className="text-ink">
                {r.title}{' '}
                <span className="text-faint">
                  · {when(r.at)} · {r.by}
                </span>
              </div>
              <div className="mt-1 grid gap-2 md:grid-cols-3">
                <div>
                  <div className="text-[10px] tracking-wider text-faint uppercase">Observed</div>
                  {list(r.observed).map((x, i) => (
                    <div key={i}>• {x}</div>
                  ))}
                </div>
                <div>
                  <div className="text-[10px] tracking-wider text-faint uppercase">Coaching judgments</div>
                  {list(r.judgments).map((x, i) => (
                    <div key={i}>• {x}</div>
                  ))}
                </div>
                <div>
                  <div className="text-[10px] tracking-wider text-faint uppercase">Drills</div>
                  {list(r.drills).map((x, i) => (
                    <div key={i}>• {x}</div>
                  ))}
                </div>
              </div>
            </div>
          )
        })}
      </Panel>
    </div>
  )
}

// ================================================================ research
function Research({ openPlayer }: { openPlayer: (id: number) => void }) {
  const r = useHk('hockey.research')
  const [busy, setBusy] = useState(false)
  const findings = useMemo(() => (r.data?.findings ?? []) as R[], [r.data])
  if (!r.data) return null
  const d = r.data
  return (
    <div className="space-y-3" data-testid="hockey-research">
      <QualityPanel />
      <Panel
        title="Hockey research agent"
        right={
          <Btn
            busy={busy}
            onClick={() => (
              setBusy(true),
              void hk('hockey.cycle')
                .then(
                  () => toast('Hockey research finished.', 'info'),
                  (e) => toast(errText(e), 'error')
                )
                .finally(() => (setBusy(false), r.reload()))
            )}
          >
            Run now
          </Btn>
        }
      >
        <p className="text-[12px] text-muted">
          Runs every 3 hours on this Mac: standings and season stats, rosters (detecting moves), organisation prospects (weekly), draft rankings (daily snapshots), MoneyPuck advanced stats, cited news (with a web-search
          key) and 120 player profiles per run. Database updates are automatic; it never publishes, buys or contacts anyone.
        </p>
        <div className="mt-2 text-[11.5px]">
          Last run {when(d.lastCycle?.at)}: <span className="text-muted">{(d.lastCycle?.summary ?? []).join(' · ') || '—'}</span>
        </div>
        <div className="mt-1 text-[11.5px] text-faint">
          Gaps: {d.gaps.missingProfiles} player profiles still to load · {d.gaps.prospectsWithoutStats} prospects without league stats · {d.gaps.noAdvanced} NHL players without advanced stats
        </div>
      </Panel>
      <Panel title="Sources">
        <table className="w-full text-[11.5px]">
          <thead className="text-[10px] tracking-wider text-faint uppercase">
            <tr>
              <Th>Source</Th>
              <Th>Access and terms</Th>
              <Th>Status</Th>
              <Th right>Calls</Th>
            </tr>
          </thead>
          <tbody>
            {(d.sources as R[]).map((s) => (
              <tr key={s.id} className="border-t border-white/5 align-top">
                <Td className="text-ink">{s.name}</Td>
                <Td className="text-muted">{s.access}</Td>
                <Td className={s.status === 'ok' ? 'text-[#4dffb8]' : s.status === 'error' ? 'text-crimson' : 'text-faint'}>
                  {s.status}
                  {s.status === 'error' && s.lastError ? ` — ${s.lastError}` : ''}
                </Td>
                <Td right>{s.calls}</Td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-1.5 text-[10.5px] text-faint">
          Not scraped: Hockey-Reference, Natural Stat Trick, Elite Prospects pages, The Hockey News, IIHF — they are cited through web research. {SOURCES.length} source adapters defined.
        </p>
      </Panel>
      <div className="grid gap-3 lg:grid-cols-2">
        <Panel title="Findings">
          {findings.length ? (
            findings.map((f) => (
              <button
                key={f.id}
                disabled={!f.player_id}
                onClick={() => f.player_id && openPlayer(f.player_id)}
                className="block w-full border-t border-white/5 py-1 text-left text-[11.5px] first:border-0 hover:text-accent"
              >
                <span className="text-faint">{when(f.at)}</span> <span className="text-[#8fd3ff]">{f.kind}</span> <span className="text-ink">{f.title}</span>
                <span className="block text-muted">{f.detail}</span>
              </button>
            ))
          ) : (
            <p className="text-[12px] text-faint">No findings yet.</p>
          )}
        </Panel>
        <Panel title="News (cited)">
          {(d.news as R[]).length ? (
            (d.news as R[]).map((n) => (
              <div key={n.id} className="border-t border-white/5 py-1 text-[11.5px] first:border-0">
                <a className="text-accent hover:underline" href={n.url} onClick={(e) => (e.preventDefault(), void call('app.openExternal', n.url))}>
                  {n.title}
                </a>
                <span className="text-faint">
                  {' '}
                  · {n.source} · {String(n.published_at ?? n.retrieved_at).slice(0, 10)}
                </span>
              </div>
            ))
          ) : (
            <p className="text-[12px] text-faint">No news stored (needs a web-search key).</p>
          )}
        </Panel>
      </div>
    </div>
  )
}

/** Personal progress from the user's own game log (rolling form, trends, goal work). */
function ProgressPanel() {
  const p = useHk('hockey.personalProgress')
  if (!p.data) return null
  const d = p.data
  const pts = (d.series as R[]).filter((x) => x.rollPoints !== null).map((x, i) => ({ x: i + 1, y: Number(x.rollPoints) }))
  const tr = (t: R | null, label: string) => (t && t.before !== null && t.recent !== null ? <span className="mr-3">{label}: {Number(t.before).toFixed(2)} → <span className={t.recent >= t.before ? 'text-[#4dffb8]' : 'text-amber'}>{Number(t.recent).toFixed(2)}</span></span> : null)
  return (
    <Panel title="Progress intelligence" right={`${d.games} games logged`} testid="hockey-progress">
      {pts.length >= 2 ? <LineChart title="Points per game, rolling five games" series={[{ id: 'p', label: 'Rolling P/GP', color: SERIES[0], points: pts }]} formatX={(x) => `G${x}`} formatY={(y) => y.toFixed(2)} height={160} /> : null}
      <div className="mt-1 text-[11.5px] text-muted">
        {tr(d.trends.points, 'Points/game')}
        {tr(d.trends.shots, 'Shots/game')}
        {tr(d.trends.rating, 'Self-rating')}
      </div>
      {(d.goals as R[]).length > 0 && <div className="mt-1 text-[11.5px] text-muted">Goals: {(d.goals as R[]).map((g) => `${g.skill} — ${g.sessions} session${g.sessions === 1 ? '' : 's'} logged (${g.status})`).join(' · ')}</div>}
      <p className="mt-1.5 text-[10.5px] text-faint">{d.note}</p>
    </Panel>
  )
}
