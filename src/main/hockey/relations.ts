// HOCKEY RELATIONSHIP INTELLIGENCE AND THE WORLD MAP — relationships derived from stored career records:
// teammates (same team, league and season), the shortest chain of teammates linking two players, club
// alumni (players who came through the same club and what they became), and the global picture: where
// players come from, which leagues each country has, and how players move between countries. Shared
// history is shown as a fact; no relationship is presented as a cause of an outcome.
import type Database from 'better-sqlite3'
import { seasonLabel } from '@shared/hockey'
import { CAPITALS, COUNTRIES, countryName, iso2 } from '@shared/hockeyLeagues'
import type { HockeyGlobal } from './global'

type Row = Record<string, unknown>
const num = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0)

export class HockeyRelations {
  constructor(private d: { db: Database.Database; global: HockeyGlobal }) {}
  private get db() {
    return this.d.db
  }

  /** Teammates in the database: players who shared a team in a league in the same season. */
  teammates(id: number) {
    const rows = this.db
      .prepare(
        'SELECT o.player_id AS id, p.full_name AS name, p.position, p.headshot, o.season, o.league, o.team FROM hk_player_seasons m JOIN hk_player_seasons o ON o.season = m.season AND o.league = m.league AND o.team = m.team AND o.game_type = 2 AND o.player_id != m.player_id JOIN hk_players p ON p.id = o.player_id WHERE m.player_id = ? AND m.game_type = 2 AND m.seq >= 0'
      )
      .all(id) as Row[]
    const by = new Map<number, { id: number; name: string; position: string; headshot: string | null; stints: { season: number; league: string; team: string }[] }>()
    for (const r of rows) {
      const t = by.get(Number(r.id)) ?? { id: Number(r.id), name: String(r.name), position: String(r.position ?? ''), headshot: (r.headshot as string) ?? null, stints: [] }
      if (!t.stints.some((s) => s.season === Number(r.season) && s.team === r.team)) t.stints.push({ season: Number(r.season), league: String(r.league), team: String(r.team) })
      by.set(Number(r.id), t)
    }
    const list = [...by.values()].sort((a, b) => b.stints.length - a.stints.length || a.name.localeCompare(b.name))
    return {
      total: list.length,
      teammates: list.slice(0, 80).map((t) => ({ ...t, seasons: t.stints.length, together: t.stints.map((s) => `${s.team} (${s.league} ${seasonLabel(s.season)})`).join(', ') })),
      note: 'Teammates among players in the JARVIS database (NHL-connected players), from their season records — not complete rosters of every club.'
    }
  }

  private neighbours(id: number): { id: number; via: string }[] {
    return this.db
      .prepare(
        "SELECT DISTINCT o.player_id AS id, o.team || ' (' || o.league || ' ' || o.season || ')' AS via FROM hk_player_seasons m JOIN hk_player_seasons o ON o.season = m.season AND o.league = m.league AND o.team = m.team AND o.game_type = 2 AND o.player_id != m.player_id WHERE m.player_id = ? AND m.game_type = 2 AND m.seq >= 0"
      )
      .all(id) as { id: number; via: string }[]
  }
  /** The shortest teammate chain between two players (breadth-first, at most `maxDepth` links). */
  path(a: number, b: number, maxDepth = 4) {
    if (a === b) return { found: true, chain: [] as { from: number; to: number; via: string }[] }
    const prev = new Map<number, { from: number; via: string }>([[a, { from: a, via: '' }]])
    let frontier = [a]
    for (let depth = 0; depth < maxDepth && frontier.length; depth++) {
      const next: number[] = []
      for (const id of frontier) {
        for (const n of this.neighbours(id)) {
          if (prev.has(n.id)) continue
          prev.set(n.id, { from: id, via: n.via })
          if (n.id === b) {
            const chain: { from: number; to: number; via: string }[] = []
            for (let cur = b; cur !== a; cur = prev.get(cur)!.from) chain.unshift({ from: prev.get(cur)!.from, to: cur, via: prev.get(cur)!.via.replace(/ (\d{8})\)$/, (_m, s) => ` ${seasonLabel(Number(s))})`) })
            const names = new Map(
              (this.db.prepare(`SELECT id, full_name FROM hk_players WHERE id IN (${[a, ...chain.map((c) => c.to)].join(',')})`).all() as { id: number; full_name: string }[]).map((r) => [r.id, r.full_name])
            )
            return { found: true, chain: chain.map((c) => ({ ...c, fromName: names.get(c.from) ?? `#${c.from}`, toName: names.get(c.to) ?? `#${c.to}` })) }
          }
          next.push(n.id)
        }
        if (prev.size > 20000) break
      }
      frontier = next
    }
    return { found: false, chain: [], note: `No teammate chain of ${maxDepth} links or fewer among players in the database.` }
  }

  /** Players who came through the same club (any season), with what they went on to do in the NHL. */
  clubAlumni(team: string, league?: string) {
    const rows = this.db
      .prepare(
        `SELECT s.player_id AS id, p.full_name AS name, p.position, min(s.season) AS first, max(s.season) AS last, s.league, (SELECT coalesce(sum(gp), 0) FROM hk_player_seasons n WHERE n.player_id = s.player_id AND n.league = 'NHL' AND n.game_type = 2 AND n.seq >= 0) AS nhl_gp, (SELECT coalesce(sum(pts), 0) FROM hk_player_seasons n WHERE n.player_id = s.player_id AND n.league = 'NHL' AND n.game_type = 2 AND n.seq >= 0) AS nhl_pts FROM hk_player_seasons s JOIN hk_players p ON p.id = s.player_id WHERE s.team = ? ${league ? 'AND s.league = ?' : ''} AND s.game_type = 2 GROUP BY s.player_id ORDER BY nhl_gp DESC`
      )
      .all(...(league ? [team, league] : [team])) as Row[]
    const n = rows.length
    return {
      team,
      league: league ?? null,
      players: rows,
      summary: n ? { n, reachedNhl: rows.filter((r) => num(r.nhl_gp) > 0).length, established: rows.filter((r) => num(r.nhl_gp) >= 200).length } : null,
      note: 'Players in the database (NHL-connected) who played for this club. Coaching staffs are not in any connected source, so programmes are compared by club, not by coach; shared outcomes are not evidence that the club caused them.'
    }
  }

  /** The world picture: players by birth country, leagues by country, and movement between countries. */
  world() {
    const countries = new Map<string, { code: string; name: string; players: number; nhl: number; prospects: number; leagues: string[]; latlon: [number, number] | null }>()
    const get = (raw: string | null | undefined) => {
      const c = iso2(raw)
      if (!c) return null
      if (!countries.has(c)) countries.set(c, { code: c, name: countryName(c) ?? c, players: 0, nhl: 0, prospects: 0, leagues: [], latlon: CAPITALS[c] ?? null })
      return countries.get(c)!
    }
    for (const r of this.db.prepare('SELECT birth_country, team, is_prospect_of FROM hk_players').all() as Row[]) {
      const c = get(r.birth_country as string)
      if (!c) continue
      c.players++
      if (r.team) c.nhl++
      if (r.is_prospect_of) c.prospects++
    }
    for (const r of this.db.prepare('SELECT nationality FROM hk_league_players WHERE player_id IS NULL').all() as Row[]) {
      const c = get(r.nationality as string)
      if (c) c.players++
    }
    const reg = this.d.global.registry()
    for (const l of reg) for (const code of (l.country ?? '').split(',').filter(Boolean)) get(code)?.leagues.push(l.short)
    // Movement: consecutive club seasons whose leagues are in different countries.
    const lc = new Map<string, string>()
    for (const l of reg) if (l.country && !l.country.includes(',')) for (const a of [l.id, ...l.aliases]) lc.set(a, l.country)
    for (const l of reg) if (l.country?.includes(',')) for (const a of [l.id, ...l.aliases]) lc.set(a, 'NA') // NHL, AHL, CHL…: Canada/US together
    const seasons = this.db.prepare('SELECT player_id, season, league FROM hk_player_seasons WHERE game_type = 2 AND seq >= 0 ORDER BY player_id, season, seq').all() as {
      player_id: number
      season: number
      league: string
    }[]
    const flows = new Map<string, number>()
    let prevId = -1
    let prevC: string | null = null
    for (const s of seasons) {
      const c = lc.get(s.league) ?? null
      if (s.player_id !== prevId) {
        prevId = s.player_id
        prevC = c
        continue
      }
      if (c && prevC && c !== prevC) flows.set(`${prevC}>${c}`, (flows.get(`${prevC}>${c}`) ?? 0) + 1)
      if (c) prevC = c
    }
    const label = (c: string) => (c === 'NA' ? 'North America (Canada/US leagues)' : (countryName(c) ?? c))
    return {
      countries: [...countries.values()].sort((a, b) => b.players - a.players),
      flows: [...flows.entries()]
        .map(([k, n]) => ({ from: k.split('>')[0], to: k.split('>')[1], fromName: label(k.split('>')[0]), toName: label(k.split('>')[1]), n }))
        .sort((a, b) => b.n - a.n)
        .slice(0, 30),
      note: 'Players by birth country (database of NHL-connected players plus league-feed players). Movement counts club-to-club moves between leagues of different countries in their career records (Canadian and US leagues are grouped as North America). Markers sit at national capitals.'
    }
  }
  country(code: string) {
    const c = iso2(code)
    if (!c) throw new Error('Unknown country.')
    // The NHL records birth countries as three-letter codes; accept every spelling of this country.
    const codes = [
      c,
      ...Object.entries(COUNTRIES)
        .filter(([, [a2]]) => a2 === c)
        .map(([a3]) => a3)
    ]
    const players = this.db
      .prepare(
        `SELECT id, full_name AS name, position, team, is_prospect_of AS org, headshot FROM hk_players WHERE upper(birth_country) IN (${codes.map(() => '?').join(',')}) ORDER BY (team IS NOT NULL) DESC, full_name LIMIT 200`
      )
      .all(...codes) as Row[]
    const leagues = this.d.global
      .registry()
      .filter((l) => (l.country ?? '').split(',').includes(c))
      .map((l) => ({ id: l.id, name: l.name, short: l.short, logo: l.logo, level: l.level }))
    const clubs = this.db.prepare('SELECT league, key, name, logo, city, arena FROM hk_league_teams WHERE country = ? ORDER BY league, name').all(c) as Row[]
    return { code: c, name: countryName(c), players, leagues, clubs }
  }
}
