// HOCKEY INTELLIGENCE 3.0 — the analytics core, computed from stored real data only:
//   goaltending (MoneyPuck goalie files: goals saved above expected, danger-zone save %, rebound control),
//   Player DNA (percentile fingerprints of playing style) and style similarity, historical comparables with
//   their known NHL outcomes, the league-translation engine (empirical next-season NHL/league ratios with
//   intervals), regression flags (finishing and PDO), line chemistry (MoneyPuck 5v5 lines), shot maps and
//   shot quality from NHL play-by-play, and an empirical aging curve. Every result states its method, its
//   sample and its limits; none of it is presented as a forecast of a certain outcome.
import type Database from 'better-sqlite3'
import { seasonLabel } from '@shared/hockey'
import type { HockeyGlobal } from './global'
import { SourceError } from './providers'
import type { HockeyService } from './service'

type Row = Record<string, unknown>
const J = <T>(v: unknown, d: T): T => {
  try {
    return typeof v === 'string' ? (JSON.parse(v) as T) : d
  } catch {
    return d
  }
}
const num = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0)
const quantile = (xs: number[], q: number): number | null => {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  const i = (s.length - 1) * q
  const lo = Math.floor(i)
  const hi = Math.ceil(i)
  return s[lo] + (s[hi] - s[lo]) * (i - lo)
}
/** Percentile rank of v within xs (0–100). */
export const pctRank = (xs: number[], v: number): number => (xs.length ? (100 * xs.filter((x) => x < v).length + 50 * xs.filter((x) => x === v).length) / xs.length : 50)
const ageAt = (birth: string | null | undefined, season: number): number | null => (birth ? (Date.UTC(Math.floor(season / 10000), 0, 1) - Date.parse(`${birth}T00:00:00Z`)) / (365.2425 * 86400_000) + 1 : null)

// ---------------------------------------------------------------- Player DNA
export const DNA_TRAITS = [
  { id: 'scoring', label: 'Goal scoring', about: 'goals and individual expected goals per 60' },
  { id: 'playmaking', label: 'Playmaking', about: 'primary (and, at half weight, secondary) assists per 60' },
  { id: 'volume', label: 'Shot volume', about: 'shot attempts per 60' },
  { id: 'quality', label: 'Shot quality', about: 'expected goals per unblocked attempt (where he shoots from)' },
  { id: 'physical', label: 'Physical play', about: 'hits and blocked shots per 60' },
  { id: 'puckwinning', label: 'Puck winning', about: 'takeaways and penalties drawn per 60' },
  { id: 'impact', label: 'Two-way impact', about: 'on-ice expected-goals share at 5v5 (team-dependent)' },
  { id: 'deployment', label: 'Defensive deployment', about: 'share of his shifts started in the defensive zone (a role, not a skill)' },
  { id: 'discipline', label: 'Discipline', about: 'fewer penalty minutes per 60' }
] as const
export type TraitId = (typeof DNA_TRAITS)[number]['id']

interface DnaInput {
  id: number
  name: string
  pos: 'F' | 'D'
  min: number
  raw: Record<string, number>
}

/** Per-60 style features from a MoneyPuck "all situations" row. */
export function dnaFeatures(x: Record<string, number | null>, fiveOnFive?: Record<string, number | null> | null): Record<string, number> | null {
  const sec = num(x.icetime)
  if (sec < 200 * 60) return null
  const p60 = (k: string) => (num(x[k]) / sec) * 3600
  const zones = num(x.I_F_oZoneShiftStarts) + num(x.I_F_dZoneShiftStarts) + num(x.I_F_neutralZoneShiftStarts)
  const ev = fiveOnFive ?? x
  const xgf = num(ev.OnIce_F_xGoals)
  const xga = num(ev.OnIce_A_xGoals)
  return {
    goals60: p60('I_F_goals'),
    ixg60: p60('I_F_xGoals'),
    a1_60: p60('I_F_primaryAssists'),
    a2_60: p60('I_F_secondaryAssists'),
    att60: p60('I_F_shotAttempts'),
    xgPerShot: num(x.I_F_unblockedShotAttempts) > 0 ? num(x.I_F_xGoals) / num(x.I_F_unblockedShotAttempts) : 0,
    hits60: p60('I_F_hits'),
    blocks60: p60('shotsBlockedByPlayer'),
    take60: p60('I_F_takeaways'),
    drawn60: p60('penaltiesDrawn'),
    xgfPct: xgf + xga > 0 ? xgf / (xgf + xga) : 0.5,
    dzShare: zones > 0 ? num(x.I_F_dZoneShiftStarts) / zones : 0,
    pim60: p60('I_F_penalityMinutes')
  }
}

/** Trait percentiles for each player against his position group (pure; tested). */
export function dnaProfiles(players: DnaInput[]): Map<number, Record<TraitId, number>> {
  const out = new Map<number, Record<TraitId, number>>()
  for (const pos of ['F', 'D'] as const) {
    const grp = players.filter((p) => p.pos === pos)
    const col = (k: string) => grp.map((p) => p.raw[k])
    const cache: Record<string, number[]> = {}
    const pr = (k: string, v: number) => pctRank((cache[k] ??= col(k)), v)
    for (const p of grp) {
      const r = p.raw
      out.set(p.id, {
        scoring: (pr('goals60', r.goals60) + pr('ixg60', r.ixg60)) / 2,
        playmaking: (2 * pr('a1_60', r.a1_60) + pr('a2_60', r.a2_60)) / 3,
        volume: pr('att60', r.att60),
        quality: pr('xgPerShot', r.xgPerShot),
        physical: (pr('hits60', r.hits60) + pr('blocks60', r.blocks60)) / 2,
        puckwinning: (pr('take60', r.take60) + pr('drawn60', r.drawn60)) / 2,
        impact: pr('xgfPct', r.xgfPct),
        deployment: pr('dzShare', r.dzShare),
        discipline: 100 - pr('pim60', r.pim60)
      })
    }
  }
  return out
}
/** Distance between two DNA fingerprints (0 = identical; deployment weighted less: it is a role). */
export function dnaDistance(a: Record<TraitId, number>, b: Record<TraitId, number>): number {
  let s = 0
  for (const t of DNA_TRAITS) s += (t.id === 'deployment' || t.id === 'discipline' ? 0.5 : 1) * (a[t.id] - b[t.id]) ** 2
  return Math.sqrt(s / DNA_TRAITS.length)
}

export class HockeyIntel {
  constructor(private d: { db: Database.Database; base: HockeyService; global: HockeyGlobal }) {}
  private get db() {
    return this.d.db
  }
  /** The latest season with MoneyPuck data of a kind (the current one, or the last completed). */
  private mpSeason(kind: 'moneypuck' | 'moneypuck-goalie'): number | null {
    return (this.db.prepare('SELECT max(season) AS s FROM hk_advanced WHERE kind = ?').get(kind) as { s: number | null }).s
  }

  // ================================================================ goaltending
  goalies(o: { minGp?: number } = {}) {
    const season = this.mpSeason('moneypuck-goalie')
    if (!season) return { season: null, rows: [] as GoalieRow[], method: GOALIE_METHOD, note: 'No MoneyPuck goalie data yet (it loads with the daily MoneyPuck sync).' }
    const rows = this.db
      .prepare(
        "SELECT a.player_id, a.data, a.retrieved_at, p.full_name AS name, p.team, p.headshot, p.birth_date FROM hk_advanced a JOIN hk_players p ON p.id = a.player_id WHERE a.kind = 'moneypuck-goalie' AND a.situation = 'all' AND a.season = ?"
      )
      .all(season) as Row[]
    const teamIce = new Map<string, number>()
    const parsed = rows.map((r) => ({ r, x: J<Record<string, number | null>>(r.data, {}) }))
    for (const { x } of parsed) teamIce.set(String(x.teamAbbrev), (teamIce.get(String(x.teamAbbrev)) ?? 0) + num(x.icetime))
    const out = parsed
      .map(({ r, x }): GoalieRow => ({
        id: Number(r.player_id),
        name: String(r.name),
        team: String(x.teamAbbrev ?? r.team ?? ''),
        headshot: r.headshot as string | null,
        retrievedAt: String(r.retrieved_at),
        ...goalieMetrics(x),
        workload: teamIce.get(String(x.teamAbbrev)) ? num(x.icetime) / (teamIce.get(String(x.teamAbbrev)) as number) : null
      }))
      .filter((g) => g.gp >= (o.minGp ?? 5))
      .sort((a, b) => (b.gsax ?? -99) - (a.gsax ?? -99))
    return { season, rows: out, method: GOALIE_METHOD, note: null as string | null }
  }
  goalie(id: number) {
    const seasons = (this.db.prepare("SELECT season, situation, data, retrieved_at FROM hk_advanced WHERE player_id = ? AND kind = 'moneypuck-goalie' ORDER BY season DESC").all(id) as Row[]).map((r) => ({
      season: Number(r.season),
      situation: String(r.situation),
      retrievedAt: String(r.retrieved_at),
      ...goalieMetrics(J(r.data, {}))
    }))
    const nhl = this.db
      .prepare("SELECT season, team, gp, wins, losses, gaa, save_pct, shutouts FROM hk_player_seasons WHERE player_id = ? AND league = 'NHL' AND game_type = 2 AND seq >= 0 ORDER BY season")
      .all(id) as Row[]
    const league = this.goalies({ minGp: 5 }).rows
    const me = league.find((g) => g.id === id)
    const ranks = me ? { gsax: league.filter((g) => (g.gsax ?? -99) > (me.gsax ?? -99)).length + 1, hdSv: league.filter((g) => (g.hdSvPct ?? 0) > (me.hdSvPct ?? 0)).length + 1, of: league.length } : null
    return { seasons, nhl, ranks, method: GOALIE_METHOD }
  }

  // ================================================================ Player DNA and similarity
  private dnaPool(season: number) {
    const rows = this.db
      .prepare(
        "SELECT a.player_id, a.data, b.data AS ev, p.full_name AS name, p.position FROM hk_advanced a JOIN hk_players p ON p.id = a.player_id LEFT JOIN hk_advanced b ON b.player_id = a.player_id AND b.season = a.season AND b.situation = '5on5' AND b.kind = 'moneypuck' WHERE a.kind = 'moneypuck' AND a.situation = 'all' AND a.season = ? AND p.position != 'G'"
      )
      .all(season) as Row[]
    const inputs: DnaInput[] = []
    for (const r of rows) {
      const raw = dnaFeatures(J(r.data, {}), J(r.ev, null))
      if (raw) inputs.push({ id: Number(r.player_id), name: String(r.name), pos: r.position === 'D' ? 'D' : 'F', min: 0, raw })
    }
    return { inputs, profiles: dnaProfiles(inputs) }
  }
  /** A player's style fingerprint and the most similar players (same position group, same season). */
  dna(id: number) {
    const season = this.mpSeason('moneypuck')
    const basic = this.basicDna(id)
    if (!season) return { kind: 'basic' as const, season: null, traits: null, similar: [], basic, note: 'No MoneyPuck data loaded yet.' }
    const { inputs, profiles } = this.dnaPool(season)
    const me = profiles.get(id)
    if (!me) return { kind: 'basic' as const, season, traits: null, similar: [], basic, note: 'Under 200 NHL minutes this season (or not an NHL skater): only the box-score fingerprint is available.' }
    const pos = inputs.find((p) => p.id === id)!.pos
    const similar = inputs
      .filter((p) => p.pos === pos && p.id !== id)
      .map((p) => {
        const t = profiles.get(p.id)!
        const diffs = DNA_TRAITS.map((x) => ({ trait: x.label, me: Math.round(me[x.id]), them: Math.round(t[x.id]), gap: t[x.id] - me[x.id] }))
        return {
          id: p.id,
          name: p.name,
          distance: dnaDistance(me, t),
          shared: diffs.filter((x) => Math.abs(x.gap) <= 12 && (x.me >= 70 || x.me <= 30)).map((x) => x.trait),
          differences: diffs.filter((x) => Math.abs(x.gap) >= 25).map((x) => `${x.trait} ${x.gap > 0 ? 'higher' : 'lower'} (${x.them} vs ${x.me})`)
        }
      })
      .sort((a, b) => a.distance - b.distance)
      .slice(0, 8)
      .map((s) => ({ ...s, similarity: Math.max(0, Math.round(100 - s.distance)) }))
    return {
      kind: 'tracking' as const,
      season,
      position: pos,
      traits: DNA_TRAITS.map((t) => ({ id: t.id, label: t.label, about: t.about, pct: Math.round(me[t.id]) })),
      similar,
      basic,
      note: `Percentiles against NHL ${pos === 'D' ? 'defencemen' : 'forwards'} with 200+ minutes in ${seasonLabel(season)} (MoneyPuck). Style similarity is not a projection: a prospect resembling a star statistically will not necessarily become one.`
    }
  }
  /** Box-score fingerprint for any player: his latest season against the same league and season in the database. */
  basicDna(id: number) {
    const p = this.db.prepare('SELECT birth_date, position FROM hk_players WHERE id = ?').get(id) as Row | undefined
    const s = this.db
      .prepare(
        'SELECT season, league, sum(gp) AS gp, sum(g) AS g, sum(a) AS a, sum(pts) AS pts, sum(pim) AS pim, sum(plus_minus) AS pm FROM hk_player_seasons WHERE player_id = ? AND game_type = 2 AND seq >= 0 GROUP BY season, league HAVING sum(gp) >= 10 ORDER BY season DESC, sum(gp) DESC LIMIT 1'
      )
      .get(id) as Row | undefined
    if (!p || !s) return null
    const peers = this.db
      .prepare(
        "SELECT sum(gp) AS gp, sum(g) AS g, sum(pts) AS pts, sum(pim) AS pim, sum(plus_minus) AS pm FROM hk_player_seasons x JOIN hk_players q ON q.id = x.player_id WHERE x.season = ? AND x.league = ? AND x.game_type = 2 AND x.seq >= 0 AND (q.position = 'D') = (? = 'D') AND q.position != 'G' GROUP BY x.player_id HAVING sum(gp) >= 10"
      )
      .all(s.season, s.league, p.position) as Row[]
    const v = (r: Row) => ({ ppg: num(r.pts) / num(r.gp), goalShare: num(r.pts) ? num(r.g) / num(r.pts) : 0, pim: num(r.pim) / num(r.gp), pm: num(r.pm) / num(r.gp) })
    const mine = v(s)
    const all = peers.map(v)
    const age = ageAt(p.birth_date as string | null, Number(s.season))
    return {
      season: Number(s.season),
      league: String(s.league),
      peers: peers.length,
      age: age !== null ? Math.round(age * 10) / 10 : null,
      traits: [
        {
          label: 'Production (points per game)',
          pct: Math.round(
            pctRank(
              all.map((x) => x.ppg),
              mine.ppg
            )
          ),
          value: mine.ppg.toFixed(2)
        },
        {
          label: 'Shooter vs passer (goal share of points)',
          pct: Math.round(
            pctRank(
              all.map((x) => x.goalShare),
              mine.goalShare
            )
          ),
          value: `${Math.round(mine.goalShare * 100)}% goals`
        },
        {
          label: 'Penalty minutes per game',
          pct: Math.round(
            pctRank(
              all.map((x) => x.pim),
              mine.pim
            )
          ),
          value: mine.pim.toFixed(2)
        },
        {
          label: 'Plus/minus per game (team-dependent)',
          pct: Math.round(
            pctRank(
              all.map((x) => x.pm),
              mine.pm
            )
          ),
          value: mine.pm.toFixed(2)
        }
      ],
      note: `Box-score only, against the ${peers.length} players in the database with 10+ games in ${s.league} ${seasonLabel(Number(s.season))} (the database holds NHL-connected players, not the whole league).`
    }
  }

  // ================================================================ historical comparables
  /**
   * Players in the database who had a similar season in the same league at a similar age (±0.6 years,
   * similar points per game, same position group), at least four seasons ago, and what they did in the
   * NHL afterwards. The database holds NHL-connected players, so outcomes are biased upward.
   */
  comparables(id: number) {
    const p = this.db.prepare('SELECT birth_date, position FROM hk_players WHERE id = ?').get(id) as Row | undefined
    if (!p?.birth_date) return { base: null, rows: [], summary: null, note: 'Needs a birth date and a junior, college or European season.' }
    const base = this.db
      .prepare(
        "SELECT season, league, sum(gp) AS gp, sum(pts) AS pts FROM hk_player_seasons WHERE player_id = ? AND game_type = 2 AND seq >= 0 AND league != 'NHL' GROUP BY season, league HAVING sum(gp) >= 20 ORDER BY season DESC, sum(gp) DESC LIMIT 1"
      )
      .get(id) as Row | undefined
    if (!base) return { base: null, rows: [], summary: null, note: 'No non-NHL season of 20+ games to compare.' }
    const age = ageAt(p.birth_date as string, Number(base.season))!
    const ppg = num(base.pts) / num(base.gp)
    const l = this.d.global.idOf(String(base.league))
    const aliases = l ? [l, ...this.d.global.leagueRow(l).aliases] : [String(base.league)]
    const cutoff = this.d.base.season() - 40004
    const cands = this.db
      .prepare(
        `SELECT x.player_id, q.full_name AS name, q.birth_date, x.season, sum(x.gp) AS gp, sum(x.pts) AS pts FROM hk_player_seasons x JOIN hk_players q ON q.id = x.player_id WHERE x.league IN (${aliases.map(() => '?').join(',')}) AND x.game_type = 2 AND x.seq >= 0 AND x.season <= ? AND x.player_id != ? AND q.birth_date IS NOT NULL AND (q.position = 'D') = (? = 'D') AND q.position != 'G' GROUP BY x.player_id, x.season HAVING sum(x.gp) >= 20`
      )
      .all(...aliases, cutoff, id, p.position) as Row[]
    const tol = Math.max(0.15, ppg * 0.15)
    const nhl = this.db.prepare("SELECT sum(gp) AS gp, sum(pts) AS pts FROM hk_player_seasons WHERE player_id = ? AND league = 'NHL' AND game_type = 2 AND seq >= 0")
    const rows = cands
      .map((c) => ({ c, a: ageAt(String(c.birth_date), Number(c.season))!, v: num(c.pts) / num(c.gp) }))
      .filter((x) => Math.abs(x.a - age) <= 0.6 && Math.abs(x.v - ppg) <= tol)
      .map((x) => {
        const o = nhl.get(x.c.player_id) as { gp: number | null; pts: number | null }
        return {
          id: Number(x.c.player_id),
          name: String(x.c.name),
          season: Number(x.c.season),
          age: Math.round(x.a * 10) / 10,
          ppg: x.v,
          nhlGp: o.gp ?? 0,
          nhlPpg: o.gp ? (o.pts ?? 0) / o.gp : null,
          closeness: Math.abs(x.v - ppg) / tol + Math.abs(x.a - age) / 0.6
        }
      })
      .sort((a, b) => a.closeness - b.closeness)
    const n = rows.length
    const summary = n
      ? {
          n,
          reached82: rows.filter((r) => r.nhlGp >= 82).length / n,
          reached200: rows.filter((r) => r.nhlGp >= 200).length / n,
          medianNhlPpg: quantile(
            rows.filter((r) => r.nhlGp >= 82).map((r) => r.nhlPpg ?? 0),
            0.5
          )
        }
      : null
    return {
      base: { season: Number(base.season), league: String(base.league), age: Math.round(age * 10) / 10, ppg, gp: num(base.gp) },
      rows: rows.slice(0, 15),
      summary,
      note: 'Comparable seasons from at least four seasons ago, so their NHL outcomes are observable. The database holds NHL-connected players (drafted, signed or NHL players), not everyone who played in the league, so these outcomes are biased upward. History rhymes; it does not repeat.'
    }
  }

  // ================================================================ league translation
  /** Empirical next-season NHL/league production ratios from players in the database who made the jump. */
  translationTable() {
    const rows = this.db
      .prepare(
        "SELECT a.player_id, a.league, a.season, sum(a.gp) AS gp, sum(a.pts) AS pts, n.gp AS ngp, n.pts AS npts, p.birth_date FROM hk_player_seasons a JOIN (SELECT player_id, season, sum(gp) AS gp, sum(pts) AS pts FROM hk_player_seasons WHERE league = 'NHL' AND game_type = 2 AND seq >= 0 GROUP BY player_id, season) n ON n.player_id = a.player_id AND n.season = a.season + 10001 JOIN hk_players p ON p.id = a.player_id WHERE a.league != 'NHL' AND a.game_type = 2 AND a.seq >= 0 AND p.position != 'G' GROUP BY a.player_id, a.season, a.league HAVING sum(a.gp) >= 20 AND n.gp >= 20 AND sum(a.pts) > 0"
      )
      .all() as Row[]
    const by = new Map<string, { ratio: number; age: number | null }[]>()
    for (const r of rows) {
      const id = this.d.global.idOf(String(r.league)) ?? String(r.league)
      by.set(id, [...(by.get(id) ?? []), { ratio: num(r.npts) / num(r.ngp) / (num(r.pts) / num(r.gp)), age: ageAt(r.birth_date as string | null, Number(r.season)) }])
    }
    return [...by.entries()]
      .map(([league, xs]) => {
        const rs = xs.map((x) => x.ratio)
        const bucket = (f: (a: number) => boolean) => {
          const b = xs.filter((x) => x.age !== null && f(x.age)).map((x) => x.ratio)
          return { n: b.length, median: quantile(b, 0.5) }
        }
        const reg = this.d.global.registry().find((l) => l.id === league)
        return {
          league,
          name: reg?.name ?? league,
          n: rs.length,
          p25: quantile(rs, 0.25),
          median: quantile(rs, 0.5),
          p75: quantile(rs, 0.75),
          nhle: reg?.nhle ?? null,
          byAge: { under21: bucket((a) => a < 21), age21to23: bucket((a) => a >= 21 && a < 24), age24plus: bucket((a) => a >= 24) }
        }
      })
      .filter((x) => x.n >= 3)
      .sort((a, b) => b.n - a.n)
  }
  /** How a player's latest non-NHL season might translate to the NHL next season (interval, sample, confidence). */
  translate(id: number) {
    const s = this.db
      .prepare(
        "SELECT season, league, sum(gp) AS gp, sum(pts) AS pts FROM hk_player_seasons WHERE player_id = ? AND game_type = 2 AND seq >= 0 AND league != 'NHL' GROUP BY season, league HAVING sum(gp) >= 15 ORDER BY season DESC, sum(gp) DESC LIMIT 1"
      )
      .get(id) as Row | undefined
    if (!s) return null
    const birth = (this.db.prepare('SELECT birth_date FROM hk_players WHERE id = ?').get(id) as { birth_date: string | null } | undefined)?.birth_date ?? null
    const league = this.d.global.idOf(String(s.league)) ?? String(s.league)
    const t = this.translationTable().find((x) => x.league === league)
    const ppg = num(s.pts) / num(s.gp)
    const age = ageAt(birth, Number(s.season))
    const ageKey = age === null ? null : age < 21 ? 'under21' : age < 24 ? 'age21to23' : 'age24plus'
    const ab = ageKey && t ? t.byAge[ageKey as 'under21'] : null
    const useAge = ab && ab.n >= 15 && ab.median !== null
    const nhle = this.d.global.registry().find((l) => l.id === league)?.nhle ?? null
    const confidence = !t ? 'none' : t.n >= 40 ? 'moderate' : t.n >= 12 ? 'low' : 'very low'
    return {
      from: { league: String(s.league), season: Number(s.season), gp: num(s.gp), ppg, age: age !== null ? Math.round(age * 10) / 10 : null },
      empirical: t ? { n: t.n, low: t.p25! * ppg * 82, mid: (useAge ? ab!.median! : t.median!) * ppg * 82, high: t.p75! * ppg * 82, ageAdjusted: !!useAge } : null,
      nhle: nhle !== null ? ppg * 82 * nhle : null,
      confidence,
      note: `Points per 82 NHL games if he played in the NHL next season. Empirical: from ${t?.n ?? 0} players in the database who went straight from ${String(s.league)} to 20+ NHL games the next season (middle 50% of outcomes shown). Only players who made the jump are counted, so it describes those who were ready, not everyone. NHLe: the league's published-research factor. Role and ice time are not known in advance.`
    }
  }

  // ================================================================ regression and trends
  /** Players and teams whose results sit far from their underlying numbers (likely to move back). */
  regression(o: { minMin?: number } = {}) {
    const season = this.mpSeason('moneypuck')
    if (!season) return { season: null, players: [], teams: [] }
    const rows = this.db
      .prepare(
        "SELECT a.player_id, a.data, e.data AS ev, p.full_name AS name, p.team FROM hk_advanced a JOIN hk_players p ON p.id = a.player_id LEFT JOIN hk_advanced e ON e.player_id = a.player_id AND e.season = a.season AND e.situation = '5on5' AND e.kind = 'moneypuck' WHERE a.kind = 'moneypuck' AND a.situation = 'all' AND a.season = ?"
      )
      .all(season) as Row[]
    const players: { id: number; name: string; team: string; flag: string; direction: 'down' | 'up'; evidence: string }[] = []
    for (const r of rows) {
      const x = J<Record<string, number | null>>(r.data, {})
      if (num(x.icetime) < (o.minMin ?? 300) * 60) continue
      const diff = num(x.I_F_goals) - num(x.I_F_xGoals)
      if (Math.abs(diff) >= 4)
        players.push({
          id: Number(r.player_id),
          name: String(r.name),
          team: String(r.team ?? ''),
          flag: 'finishing',
          direction: diff > 0 ? 'down' : 'up',
          evidence: `${num(x.I_F_goals)} goals from ${num(x.I_F_xGoals).toFixed(1)} expected (${diff > 0 ? '+' : ''}${diff.toFixed(1)})`
        })
      const e = J<Record<string, number | null>>(r.ev, {})
      const sf = num(e.OnIce_F_shotsOnGoal)
      const sa = num(e.OnIce_A_shotsOnGoal)
      if (sf >= 150 && sa >= 150) {
        const pdo = (num(e.OnIce_F_goals) / sf + 1 - num(e.OnIce_A_goals) / sa) * 100
        if (pdo >= 103 || pdo <= 97)
          players.push({
            id: Number(r.player_id),
            name: String(r.name),
            team: String(r.team ?? ''),
            flag: 'PDO',
            direction: pdo > 100 ? 'down' : 'up',
            evidence: `5v5 on-ice PDO ${pdo.toFixed(1)} (shooting % + save % on ice; ~100 is typical)`
          })
      }
    }
    const teams = (this.db.prepare("SELECT team, data FROM hk_team_advanced WHERE season = ? AND situation = '5on5'").all(season) as Row[])
      .map((r) => {
        const x = J<Record<string, number | null>>(r.data, {})
        const pdo = num(x.sf) && num(x.sa) ? (num(x.gf) / num(x.sf) + 1 - num(x.ga) / num(x.sa)) * 100 : null
        return { team: String(r.team), pdo, xgfPct: x.xgfPct ?? null, goalShare: num(x.gf) + num(x.ga) ? num(x.gf) / (num(x.gf) + num(x.ga)) : null }
      })
      .filter((t) => t.pdo !== null && (t.pdo >= 102 || t.pdo <= 98))
    return {
      season,
      players: players.sort((a, b) => a.name.localeCompare(b.name)),
      teams,
      method:
        'Finishing: goals minus individual expected goals (MoneyPuck), ±4 or more. PDO: on-ice shooting % plus save % at 5v5, 103+ or 97−. Both tend to move back toward typical levels over time; elite shooters can sustain some finishing above expected. A flag is a statistical tendency, not a prediction for this player and not a cause.'
    }
  }

  // ================================================================ lines and chemistry
  lines(team: string) {
    const season = (this.db.prepare('SELECT max(season) AS s FROM hk_lines WHERE team = ?').get(team) as { s: number | null }).s
    if (!season) return { season: null, forwards: [], pairs: [], note: 'No line data for this team yet (MoneyPuck lines load with the daily sync).' }
    const rows = this.db.prepare('SELECT * FROM hk_lines WHERE team = ? AND season = ? ORDER BY icetime DESC').all(team, season) as Row[]
    const shape = (r: Row): Row & { players: number[]; minutes: number } => ({ ...r, players: J<number[]>(r.players, []), minutes: num(r.icetime) / 60 })
    return {
      season,
      forwards: rows
        .filter((r) => r.kind === 'line')
        .slice(0, 6)
        .map(shape),
      pairs: rows
        .filter((r) => r.kind === 'pairing')
        .slice(0, 4)
        .map(shape),
      note: 'The most-used 5v5 combinations this season by ice time (MoneyPuck). Line usage changes game to game; this is usage so far, not tonight’s lineup.'
    }
  }
  /** A player's 5v5 combinations compared with his own on-ice expected-goals share. */
  chemistry(id: number) {
    const season = (this.db.prepare('SELECT max(season) AS s FROM hk_lines').get() as { s: number | null }).s
    if (!season) return { season: null, own: null, combos: [] }
    const ev = this.db.prepare("SELECT data FROM hk_advanced WHERE player_id = ? AND season = ? AND situation = '5on5' AND kind = 'moneypuck'").get(id, season) as { data: string } | undefined
    const x = J<Record<string, number | null>>(ev?.data, {})
    const own = num(x.OnIce_F_xGoals) + num(x.OnIce_A_xGoals) ? num(x.OnIce_F_xGoals) / (num(x.OnIce_F_xGoals) + num(x.OnIce_A_xGoals)) : null
    const combos = (this.db.prepare('SELECT * FROM hk_lines WHERE season = ? AND players LIKE ? AND icetime >= 1800 ORDER BY icetime DESC LIMIT 12').all(season, `%${id}%`) as Row[]).map((r) => ({
      names: String(r.names),
      kind: String(r.kind),
      minutes: num(r.icetime) / 60,
      xgfPct: r.xgf_pct as number | null,
      delta: own !== null && r.xgf_pct !== null ? Number(r.xgf_pct) - own : null,
      gf: r.gf,
      ga: r.ga
    }))
    return { season, own, combos, note: 'Combinations with 30+ minutes together at 5v5. A higher share with some linemates is consistent with chemistry but also reflects deployment, opponents and sample size.' }
  }

  // ================================================================ shots from play-by-play
  /** Store shot events from a team's most recent finished regular-season games (cached; finished games never change). */
  async syncShots(team: string, games = 10): Promise<number> {
    const sched = await this.d.base.nhl.clubSchedule(team)
    const done = sched.games.filter((g) => (g.state === 'OFF' || g.state === 'FINAL') && g.gameType === 2).slice(-games)
    const have = new Set((this.db.prepare('SELECT DISTINCT game_id FROM hk_shots').all() as { game_id: string }[]).map((r) => r.game_id))
    let stored = 0
    for (const g of done) {
      if (have.has(g.id)) continue
      try {
        const { body } = await this.d.base.nhl.playByPlay(g.id, true)
        stored += this.storeShots(g.id, g.date, body)
      } catch (e) {
        if (e instanceof SourceError && e.outage) break
      }
    }
    return stored
  }
  storeShots(gameId: string, date: string, b: Record<string, unknown>): number {
    const home = (b.homeTeam ?? {}) as { id?: number; abbrev?: string }
    const away = (b.awayTeam ?? {}) as { id?: number; abbrev?: string }
    const ins = this.db.prepare(
      'INSERT OR IGNORE INTO hk_shots (game_id, event_id, season, game_date, team, shooter, goalie, kind, x, y, distance, angle, shot_type, period, situation, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    )
    let n = 0
    this.db.transaction(() => {
      for (const p of (b.plays as Record<string, unknown>[]) ?? []) {
        const k = String(p.typeDescKey)
        if (!['shot-on-goal', 'goal', 'missed-shot'].includes(k)) continue
        const d = (p.details ?? {}) as Record<string, unknown>
        if (typeof d.xCoord !== 'number' || typeof d.yCoord !== 'number') continue
        const isHome = d.eventOwnerTeamId === home.id
        const defLeft = String(p.homeTeamDefendingSide ?? '') === 'left'
        // Normalise so every shot attacks the net at x = +89 ft.
        const attackRight = isHome ? defLeft : !defLeft
        const x = attackRight ? d.xCoord : -d.xCoord
        const y = attackRight ? d.yCoord : -d.yCoord
        const dist = Math.hypot(89 - x, y)
        const angle = (Math.atan2(Math.abs(y), Math.max(0.1, 89 - x)) * 180) / Math.PI
        ins.run(
          gameId,
          Number(p.eventId),
          Number(b.season ?? 0),
          date,
          isHome ? home.abbrev : away.abbrev,
          Number(d.shootingPlayerId ?? d.scoringPlayerId ?? 0) || null,
          Number(d.goalieInNetId ?? 0) || null,
          k === 'goal' ? 'goal' : k === 'shot-on-goal' ? 'shot' : 'miss',
          x,
          y,
          dist,
          angle,
          (d.shotType as string) ?? null,
          Number((p.periodDescriptor as { number?: number })?.number ?? 0),
          String(p.situationCode ?? ''),
          'nhl play-by-play'
        )
        n++
      }
    })()
    return n
  }
  /** A shot map and shot-quality summary for a shooter (or, with `against`, a goalie). */
  shotMap(id: number, o: { against?: boolean } = {}) {
    const rows = this.db.prepare(`SELECT kind, x, y, distance, angle, shot_type, game_date FROM hk_shots WHERE ${o.against ? 'goalie' : 'shooter'} = ? ORDER BY game_date DESC`).all(id) as {
      kind: string
      x: number
      y: number
      distance: number
      angle: number
      shot_type: string | null
      game_date: string
    }[]
    const games = (this.db.prepare(`SELECT count(DISTINCT game_id) AS n FROM hk_shots WHERE ${o.against ? 'goalie' : 'shooter'} = ?`).get(id) as { n: number }).n
    const onNet = rows.filter((r) => r.kind !== 'miss')
    const slot = rows.filter((r) => r.distance <= 25 && r.angle <= 45)
    const goals = rows.filter((r) => r.kind === 'goal')
    const types = new Map<string, { n: number; g: number }>()
    for (const r of rows) {
      const t = r.shot_type ?? 'unknown'
      const c = types.get(t) ?? { n: 0, g: 0 }
      types.set(t, { n: c.n + 1, g: c.g + (r.kind === 'goal' ? 1 : 0) })
    }
    return {
      games,
      shots: rows.map((r) => ({ kind: r.kind, x: r.x, y: r.y })),
      summary: rows.length
        ? {
            attempts: rows.length,
            onNet: onNet.length,
            goals: goals.length,
            avgDistance: rows.reduce((a, r) => a + r.distance, 0) / rows.length,
            slotShare: slot.length / rows.length,
            slotGoals: slot.filter((r) => r.kind === 'goal').length,
            byType: [...types.entries()].map(([type, c]) => ({ type, ...c })).sort((a, b) => b.n - a.n)
          }
        : null,
      note: `${o.against ? 'Shots faced' : 'Unblocked shot attempts'} in the ${games} game(s) of his team stored from NHL play-by-play (coordinates in feet; the slot = within 25 ft and 45° of the net). A small sample: patterns over a few games are noisy.`
    }
  }

  // ================================================================ value above replacement (JARVIS xGAR)
  /**
   * JARVIS xGAR: a transparent goals-above-replacement estimate built only from MoneyPuck data. Components:
   * even-strength offence and defence (5v5 on-ice minus off-ice expected-goal rates, per 60, times his 5v5
   * minutes), power-play offence (on-ice xGF per 60 at 5-on-4), finishing (goals − individual xG), and
   * penalties (drawn − taken × 0.17 goals). Each component is measured against replacement level: the
   * average rate of players outside the top 13 forwards / 7 defencemen per team by ice time. Goalies:
   * goals saved above expected against replacement goalies (outside the top 2 per team). xWAR = xGAR ÷ 6.
   * Not the proprietary GAR/WAR models (Evolving-Hockey, TopDownHockey): no regression adjustment for
   * teammates or competition, so linemates' quality leaks into the on-ice parts.
   */
  valueAboveReplacement(o: { position?: 'F' | 'D' | 'G' } = {}) {
    const season = this.mpSeason('moneypuck')
    if (!season) return { season: null, rows: [] as XgarRow[], method: XGAR_METHOD }
    const teams = new Map((this.db.prepare("SELECT team, data FROM hk_team_advanced WHERE season = ? AND situation = '5on5'").all(season) as Row[]).map((r) => [String(r.team), num(J<Record<string, number>>(r.data, {}).icetime)]))
    const rows = this.db.prepare("SELECT a.player_id, a.data AS allx, e.data AS ev, pp.data AS ppx, p.full_name AS name, p.position, p.team, p.headshot FROM hk_advanced a JOIN hk_players p ON p.id = a.player_id LEFT JOIN hk_advanced e ON e.player_id = a.player_id AND e.season = a.season AND e.situation = '5on5' AND e.kind = 'moneypuck' LEFT JOIN hk_advanced pp ON pp.player_id = a.player_id AND pp.season = a.season AND pp.situation = '5on4' AND pp.kind = 'moneypuck' WHERE a.kind = 'moneypuck' AND a.situation = 'all' AND a.season = ? AND p.position != 'G'").all(season) as Row[]
    const sk = rows.map((r) => {
      const a = J<Record<string, number>>(r.allx, {})
      const e = J<Record<string, number>>(r.ev, {})
      const pp = J<Record<string, number>>(r.ppx, {})
      const evMin = num(e.icetime) / 60
      const teamMin = (teams.get(String(r.team)) ?? 0) / 60
      const offMin = Math.max(1, teamMin - evMin)
      const rate = (v: number, m: number) => (m > 0 ? (v / m) * 60 : 0)
      return {
        id: Number(r.player_id), name: String(r.name), team: String(r.team ?? ''), headshot: (r.headshot as string) ?? null, pos: (r.position === 'D' ? 'D' : 'F') as 'F' | 'D', minutes: num(a.icetime) / 60, evMin, ppMin: num(pp.icetime) / 60,
        evOff: teamMin ? rate(num(e.OnIce_F_xGoals), evMin) - rate(num(e.OffIce_F_xGoals), offMin) : rate(num(e.OnIce_F_xGoals), evMin),
        evDef: teamMin ? rate(num(e.OffIce_A_xGoals), offMin) - rate(num(e.OnIce_A_xGoals), evMin) : -rate(num(e.OnIce_A_xGoals), evMin),
        pp: rate(num(pp.OnIce_F_xGoals), num(pp.icetime) / 60),
        finishing: num(a.I_F_goals) - num(a.I_F_xGoals),
        penalties: (num(a.penaltiesDrawn) - num(a.penalties)) * 0.17
      }
    })
    const repl = (pos: 'F' | 'D') => {
      const grp = sk.filter((x) => x.pos === pos).sort((a, b) => b.minutes - a.minutes)
      const cut = (pos === 'F' ? 13 : 7) * Math.max(teams.size, 1)
      const rest = grp.slice(cut).filter((x) => x.minutes >= 60)
      const avg = (f: (x: (typeof sk)[number]) => number, m: (x: (typeof sk)[number]) => number) => {
        const tm = rest.reduce((s, x) => s + m(x), 0)
        return tm ? rest.reduce((s, x) => s + f(x) * m(x), 0) / tm : 0
      }
      return { evOff: avg((x) => x.evOff, (x) => x.evMin), evDef: avg((x) => x.evDef, (x) => x.evMin), pp: avg((x) => x.pp, (x) => x.ppMin), finishing60: avg((x) => (x.minutes ? (x.finishing / x.minutes) * 60 : 0), (x) => x.minutes), penalties60: avg((x) => (x.minutes ? (x.penalties / x.minutes) * 60 : 0), (x) => x.minutes), n: rest.length }
    }
    const R = { F: repl('F'), D: repl('D') }
    const out: XgarRow[] = sk.filter((x) => x.minutes >= 100).map((x) => {
      const r = R[x.pos]
      const parts = { evOffence: ((x.evOff - r.evOff) * x.evMin) / 60, evDefence: ((x.evDef - r.evDef) * x.evMin) / 60, powerPlay: ((x.pp - r.pp) * x.ppMin) / 60, finishing: x.finishing - (r.finishing60 * x.minutes) / 60, penalties: x.penalties - (r.penalties60 * x.minutes) / 60 }
      const gar = Object.values(parts).reduce((s, v) => s + v, 0)
      return { id: x.id, name: x.name, team: x.team, headshot: x.headshot, position: x.pos, minutes: x.minutes, parts, xgar: gar, xwar: gar / 6 }
    })
    // Goalies: goals saved above expected versus replacement goalies.
    const gl = this.goalies({ minGp: 1 }).rows
    const gCut = 2 * Math.max(teams.size, 1)
    const gRest = [...gl].sort((a, b) => b.minutes - a.minutes).slice(gCut)
    const gRepl = gRest.reduce((s, g) => s + g.minutes, 0) ? gRest.reduce((s, g) => s + (g.gsax ?? 0), 0) / gRest.reduce((s, g) => s + g.minutes, 0) : 0
    for (const g of gl.filter((x) => x.minutes >= 300)) {
      const gar = (g.gsax ?? 0) - gRepl * g.minutes
      out.push({ id: g.id, name: g.name, team: g.team, headshot: g.headshot, position: 'G', minutes: g.minutes, parts: { goaltending: gar }, xgar: gar, xwar: gar / 6 })
    }
    const list = out.filter((x) => !o.position || x.position === o.position).sort((a, b) => b.xgar - a.xgar)
    return { season, rows: list, replacement: { F: R.F, D: R.D, goaliesGsaxPerMinute: gRepl }, method: XGAR_METHOD }
  }

  // ================================================================ aging curve
  /** Average change in NHL points per game from one age to the next (delta method; 40+ games both seasons). */
  agingCurve() {
    const rows = this.db
      .prepare(
        "SELECT s.player_id, s.season, sum(s.gp) AS gp, sum(s.pts) AS pts, p.birth_date FROM hk_player_seasons s JOIN hk_players p ON p.id = s.player_id WHERE s.league = 'NHL' AND s.game_type = 2 AND s.seq >= 0 AND p.birth_date IS NOT NULL AND p.position != 'G' GROUP BY s.player_id, s.season HAVING sum(s.gp) >= 40"
      )
      .all() as Row[]
    const by = new Map<number, Map<number, number>>()
    for (const r of rows) {
      const age = Math.floor(ageAt(String(r.birth_date), Number(r.season))!)
      const m = by.get(Number(r.player_id)) ?? new Map<number, number>()
      m.set(age, num(r.pts) / num(r.gp))
      by.set(Number(r.player_id), m)
    }
    const deltas = new Map<number, number[]>()
    for (const m of by.values()) for (const [age, v] of m) if (m.has(age + 1)) deltas.set(age, [...(deltas.get(age) ?? []), m.get(age + 1)! - v])
    const curve: { age: number; n: number; delta: number }[] = []
    for (let a = 19; a <= 38; a++) {
      const d = deltas.get(a) ?? []
      if (d.length >= 8) curve.push({ age: a, n: d.length, delta: d.reduce((x, y) => x + y, 0) / d.length })
    }
    return {
      curve,
      players: by.size,
      note: 'From NHL careers in the database (40+ games in consecutive seasons). Players who stay in the NHL are over-represented at older ages (survivor bias), which flattens the decline.'
    }
  }
  /** Expected points-per-game change from age a to age b along the curve (0 outside the measured range). */
  ageDelta(from: number, to: number, curve = this.agingCurve().curve): number {
    let d = 0
    for (let a = Math.floor(from); a < Math.floor(to); a++) d += curve.find((c) => c.age === a)?.delta ?? 0
    return d
  }
}

export interface XgarRow {
  id: number
  name: string
  team: string
  headshot: string | null
  position: 'F' | 'D' | 'G'
  minutes: number
  parts: Record<string, number>
  xgar: number
  xwar: number
}
const XGAR_METHOD = 'JARVIS xGAR — a transparent estimate from MoneyPuck data, not the proprietary GAR/WAR models. Even-strength offence and defence: 5v5 on-ice minus off-ice expected-goal rates per 60, times his 5v5 minutes. Power play: on-ice expected goals per 60 at 5-on-4. Finishing: goals minus individual expected goals. Penalties: (drawn − taken) × 0.17 goals. Each part is measured against replacement level (players outside the top 13 forwards / 7 defencemen per team by ice time). Goalies: goals saved above expected against goalies outside the top two per team. xWAR = xGAR ÷ 6 (about six goals per win). No adjustment for teammates or opponents, so linemates’ quality leaks into the on-ice parts.'
export type GoalieRow = ReturnType<typeof goalieMetrics> & { id: number; name: string; team: string; headshot: string | null; retrievedAt: string; workload: number | null }
const GOALIE_METHOD =
  'MoneyPuck goalie data, all situations. Goals saved above expected (GSAx) = expected goals against − goals against (MoneyPuck’s shot model on unblocked attempts; it does not see screens or passes before the shot). High-danger save % = 1 − high-danger goals ÷ high-danger shots. Rebound control = rebounds allowed ÷ expected rebounds (below 1 is better). Workload = his share of his team’s goalie ice time.'
export function goalieMetrics(x: Record<string, number | null>) {
  const shots = num(x.ongoal)
  const ga = num(x.goals)
  const hd = num(x.highDangerShots)
  return {
    gp: num(x.games_played),
    minutes: num(x.icetime) / 60,
    shots,
    goalsAgainst: ga,
    svPct: shots ? 1 - ga / shots : null,
    xGoalsAgainst: num(x.xGoals),
    gsax: x.xGoals !== null && x.xGoals !== undefined ? num(x.xGoals) - ga : null,
    gsax60: num(x.icetime) ? ((num(x.xGoals) - ga) / num(x.icetime)) * 3600 : null,
    hdShots: hd,
    hdSvPct: hd ? 1 - num(x.highDangerGoals) / hd : null,
    mdSvPct: num(x.mediumDangerShots) ? 1 - num(x.mediumDangerGoals) / num(x.mediumDangerShots) : null,
    ldSvPct: num(x.lowDangerShots) ? 1 - num(x.lowDangerGoals) / num(x.lowDangerShots) : null,
    reboundControl: num(x.xRebounds) ? num(x.rebounds) / num(x.xRebounds) : null,
    freezeRate: num(x.xFreeze) ? num(x.freeze) / num(x.xFreeze) : null
  }
}
