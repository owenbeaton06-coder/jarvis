// COACHING AND TACTICAL INTELLIGENCE — game preparation and post-game analysis from real data:
//   Game preparation: an opponent scouting report (recent form, special teams, 5v5 shares, most-used lines,
//     goalies, top scorers, head-to-head) and the statistical edges between the two teams.
//   Post-game: score, shots by period, goals with strength, top performers, goalies, from the NHL boxscore
//     and play-by-play.
//   Coaching staff (AI, optional): head coach, offensive, defensive and special-teams coordinators and a
//     game-preparation analyst read the report and give recommendations that must cite its numbered facts.
import type Database from 'better-sqlite3'
import { seasonLabel } from '@shared/hockey'
import type { HockeyIntel } from './intel'
import { citedOnly, jsonOf } from './scouting'
import type { HockeyService } from './service'

type Row = Record<string, unknown>
const num = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0)
const pct = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${(v * 100).toFixed(1)}%`)

export const COACHES = [
  { id: 'head', name: 'Head coach', focus: 'the overall game plan: where this matchup is won or lost' },
  { id: 'offense', name: 'Offensive coordinator', focus: 'how to generate offence against this opponent at 5v5' },
  { id: 'defense', name: 'Defensive coordinator', focus: 'how to limit this opponent’s offence and which of their players and lines to watch' },
  { id: 'special', name: 'Special teams coordinator', focus: 'power play and penalty kill against this opponent' },
  { id: 'prep', name: 'Game preparation analyst', focus: 'the three facts every player should know before the game' }
] as const

export class HockeyCoaching {
  constructor(private d: { db: Database.Database; base: HockeyService; intel: HockeyIntel; complete?: (p: { system: string; prompt: string; maxTokens?: number }) => Promise<string>; aiReady?: () => boolean }) {}
  private get db() {
    return this.d.db
  }

  /** The opponent report and the statistical edges between two NHL teams. */
  async gamePrep(team: string, opp: string) {
    const cmp = this.d.base.teamCompare(team, opp)
    const facts: { id: string; text: string; source: string }[] = []
    const add = (text: string, source: string) => facts.push({ id: `F${facts.length + 1}`, text, source })
    // Recent form and head-to-head from the opponent's schedule.
    let form: { date: string; vs: string; result: string; score: string }[] = []
    let h2h: string[] = []
    try {
      const s = await this.d.base.nhl.clubSchedule(opp)
      const done = s.games.filter((g) => (g.state === 'OFF' || g.state === 'FINAL') && g.gameType === 2)
      form = done.slice(-10).map((g) => {
        const home = g.home === opp
        const us = home ? num(g.homeScore) : num(g.awayScore)
        const them = home ? num(g.awayScore) : num(g.homeScore)
        return { date: g.date, vs: home ? g.away : g.home, result: us > them ? 'W' : 'L', score: `${us}–${them}` }
      })
      h2h = done.filter((g) => g.home === team || g.away === team).map((g) => `${g.date}: ${g.away} ${g.awayScore}–${g.homeScore} ${g.home}`)
    } catch {
      form = []
    }
    if (form.length) add(`${opp} last ${form.length} games: ${form.filter((f) => f.result === 'W').length} wins (${form.map((f) => f.result).join('')}).`, 'NHL schedule')
    if (h2h.length) add(`Head-to-head this season: ${h2h.join('; ')}.`, 'NHL schedule')
    for (const r of cmp.rows)
      add(
        `${r.label}: ${team} ${r.fmt === 'pct' ? pct(r.a as number) : num(r.a).toFixed(2)} (rank ${r.rankA ?? '—'}/${cmp.of}), ${opp} ${r.fmt === 'pct' ? pct(r.b as number) : num(r.b).toFixed(2)} (rank ${r.rankB ?? '—'}/${cmp.of}).`,
        'NHL / MoneyPuck'
      )
    const lines = this.d.intel.lines(opp)
    for (const l of lines.forwards.slice(0, 3)) add(`${opp} forward line ${l.names}: ${l.minutes.toFixed(0)} 5v5 minutes, xGF% ${pct(l.xgf_pct as number)}.`, 'MoneyPuck')
    for (const l of lines.pairs.slice(0, 2)) add(`${opp} pairing ${l.names}: ${l.minutes.toFixed(0)} 5v5 minutes, xGF% ${pct(l.xgf_pct as number)}.`, 'MoneyPuck')
    const goalies = this.d.intel.goalies({ minGp: 3 }).rows.filter((g) => g.team === opp)
    for (const g of goalies)
      add(`${opp} goalie ${g.name}: ${g.gp} GP, save % ${g.svPct?.toFixed(3) ?? '—'}, goals saved above expected ${g.gsax?.toFixed(1) ?? '—'}, high-danger save % ${g.hdSvPct?.toFixed(3) ?? '—'}.`, 'MoneyPuck')
    const scorers = this.db
      .prepare(
        "SELECT p.full_name AS name, s.gp, s.g, s.pts FROM hk_player_seasons s JOIN hk_players p ON p.id = s.player_id WHERE s.team = ? AND s.league = 'NHL' AND s.seq = -1 AND s.season = ? ORDER BY s.pts DESC LIMIT 5"
      )
      .all(opp, this.d.base.season()) as Row[]
    const st = this.staff(opp)
    if (st.headCoach) add(`${opp} head coach: ${st.headCoach}.${st.scratchDate ? ` Scratched on ${st.scratchDate}: ${(st.scratches as Row[]).map((x) => x.name).join(', ') || 'none'}.` : ''}`, 'NHL game centre')
    if (scorers.length) add(`${opp} top scorers: ${scorers.map((s) => `${s.name} ${s.pts} P (${s.g} G) in ${s.gp} GP`).join('; ')}.`, 'NHL')
    // Edges: measures where the two teams' league ranks differ by 8 or more.
    const edges = cmp.rows
      .filter((r) => r.rankA && r.rankB && Math.abs(r.rankA - r.rankB) >= 8)
      .map((r) => ({ measure: r.label, favours: (r.rankA as number) < (r.rankB as number) ? team : opp, ranks: `${team} ${r.rankA}, ${opp} ${r.rankB}` }))
    return {
      team,
      opp,
      season: seasonLabel(cmp.season),
      form,
      h2h,
      lines,
      goalies,
      scorers,
      edges,
      facts,
      note: 'Statistical preparation from official NHL data and MoneyPuck. Ranks are this season’s; line usage is season-to-date, not tonight’s lineup; injuries and lineup news are not in the data.'
    }
  }

  /** AI coaching staff on top of the preparation report: each recommendation must cite a fact [F#]. */
  async coachingStaff(team: string, opp: string) {
    if (!this.d.complete || !this.d.aiReady?.()) throw new Error('The coaching staff needs an AI provider.')
    const prep = await this.gamePrep(team, opp)
    const ids = new Set(prep.facts.map((f) => f.id))
    const factText = prep.facts.map((f) => `[${f.id}] ${f.text} (${f.source})`).join('\n')
    const staff = []
    for (const c of COACHES) {
      const raw = await this.d.complete({
        system: `You are the ${c.name} of ${team}, preparing to play ${opp}. Focus: ${c.focus}. Use ONLY the numbered facts; cite them like [F3] in every recommendation. Do not invent injuries, lineups or tendencies that are not in the facts. Reply with ONLY JSON: {"recommendations": ["... [F#]"], "risks": ["... [F#]"], "unknowns": "what the facts cannot tell you"}`,
        prompt: factText,
        maxTokens: 700
      })
      const j = jsonOf(raw) ?? {}
      const rec = citedOnly(j.recommendations, ids)
      const risk = citedOnly(j.risks, ids)
      staff.push({ role: c.name, recommendations: rec.kept, risks: risk.kept, unknowns: String(j.unknowns ?? '').slice(0, 400), removed: rec.dropped + risk.dropped })
    }
    return { prep, staff, label: 'AI-written from the numbered facts above; uncited recommendations were removed.' }
  }

  /** Post-game analysis of a finished NHL game. */
  async postGame(gameId: string) {
    const [box, pbp] = await Promise.all([this.d.base.nhl.boxscore(gameId, true), this.d.base.nhl.playByPlay(gameId, true)])
    const b = box.body as Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
    if (!['OFF', 'FINAL'].includes(String(b.gameState))) throw new Error('That game has not finished.')
    const home = b.homeTeam ?? {}
    const away = b.awayTeam ?? {}
    const plays = (pbp.body.plays as Record<string, any>[]) ?? [] // eslint-disable-line @typescript-eslint/no-explicit-any
    const owner = (id: unknown) => (id === home.id ? home.abbrev : away.abbrev)
    const byPeriod = new Map<number, Record<string, number>>()
    const goals: { period: number; time: string; team: string; scorer: string; strength: string }[] = []
    const names = new Map<number, string>()
    for (const side of ['homeTeam', 'awayTeam'] as const)
      for (const grp of ['forwards', 'defense', 'goalies']) for (const p of b.playerByGameStats?.[side]?.[grp] ?? []) names.set(Number(p.playerId), String(p.name?.default ?? ''))
    for (const p of plays) {
      const k = String(p.typeDescKey)
      const per = Number(p.periodDescriptor?.number ?? 0)
      if (k === 'shot-on-goal' || k === 'goal') {
        const t = owner(p.details?.eventOwnerTeamId)
        const m = byPeriod.get(per) ?? {}
        m[t] = (m[t] ?? 0) + 1
        byPeriod.set(per, m)
      }
      if (k === 'goal') {
        // situationCode: away goalie, away skaters, home skaters, home goalie.
        const sc = String(p.situationCode ?? '1551')
        const isHome = p.details?.eventOwnerTeamId === home.id
        const mine = Number(isHome ? sc[2] : sc[1])
        const theirs = Number(isHome ? sc[1] : sc[2])
        const emptyNet = (isHome ? sc[0] : sc[3]) === '0'
        goals.push({
          period: per,
          time: String(p.timeInPeriod ?? ''),
          team: owner(p.details?.eventOwnerTeamId),
          scorer: names.get(Number(p.details?.scoringPlayerId)) ?? `#${p.details?.scoringPlayerId}`,
          strength: emptyNet ? 'empty net' : mine > theirs ? 'power play' : mine < theirs ? 'shorthanded' : 'even strength'
        })
      }
    }
    const skaters = (['homeTeam', 'awayTeam'] as const).flatMap((side) =>
      [...(b.playerByGameStats?.[side]?.forwards ?? []), ...(b.playerByGameStats?.[side]?.defense ?? [])].map((p: Record<string, any>) => ({
        team: side === 'homeTeam' ? home.abbrev : away.abbrev,
        name: String(p.name?.default ?? ''),
        g: num(p.goals),
        a: num(p.assists),
        pts: num(p.points),
        sog: num(p.sog),
        toi: String(p.toi ?? ''),
        pm: num(p.plusMinus)
      }))
    ) // eslint-disable-line @typescript-eslint/no-explicit-any
    const goalies = (['homeTeam', 'awayTeam'] as const).flatMap((side) =>
      (b.playerByGameStats?.[side]?.goalies ?? [])
        .filter((g: Record<string, any>) => g.toi && g.toi !== '00:00')
        .map((g: Record<string, any>) => ({
          team: side === 'homeTeam' ? home.abbrev : away.abbrev,
          name: String(g.name?.default ?? ''),
          saves: String(g.saveShotsAgainst ?? ''),
          svPct: g.savePctg ?? null,
          toi: String(g.toi ?? '')
        }))
    ) // eslint-disable-line @typescript-eslint/no-explicit-any
    // Store this game's shots for shot maps.
    this.d.intel.storeShots(gameId, String(b.gameDate ?? ''), pbp.body)
    return {
      id: gameId,
      date: String(b.gameDate ?? ''),
      home: { abbrev: home.abbrev, score: num(home.score), sog: num(home.sog), logo: home.logo ?? null },
      away: { abbrev: away.abbrev, score: num(away.score), sog: num(away.sog), logo: away.logo ?? null },
      ending: String(b.gameOutcome?.lastPeriodType ?? ''),
      shotsByPeriod: [...byPeriod.entries()].sort((x, y) => x[0] - y[0]).map(([period, m]) => ({ period, home: m[home.abbrev] ?? 0, away: m[away.abbrev] ?? 0 })),
      goals,
      stars: skaters.sort((x, y) => y.pts - x.pts || y.g - x.g || y.sog - x.sog).slice(0, 6),
      goalies,
      note: 'From the NHL’s official boxscore and play-by-play. Shots by period count shots on goal including goals.'
    }
  }
  // ---------------------------------------------------------------- staff and lineup availability
  /** Head coaches and scratches from each team's latest finished NHL game; coaching changes are recorded. */
  async syncStaff(): Promise<string> {
    const teams = (this.db.prepare('SELECT abbrev FROM hk_teams').all() as { abbrev: string }[]).map((r) => r.abbrev)
    const games = new Map<string, Row>()
    for (const t of teams) {
      const g = this.db.prepare("SELECT id, start, home, away FROM hk_games WHERE league = 'NHL' AND state = 'final' AND (home = ? OR away = ?) ORDER BY start DESC LIMIT 1").get(t, t) as Row | undefined
      if (g) games.set(String(g.id), g)
    }
    const staff = this.db.prepare("INSERT OR IGNORE INTO hk_staff (team, game_id, game_date, head_coach, source, retrieved_at) VALUES (?, ?, ?, ?, 'nhl game centre', ?)")
    const scr = this.db.prepare("INSERT OR IGNORE INTO hk_scratches (game_id, team, game_date, player_id, name, source) VALUES (?, ?, ?, ?, ?, 'nhl game centre')")
    let n = 0
    for (const g of games.values()) {
      if (this.db.prepare('SELECT 1 FROM hk_staff WHERE game_id = ? LIMIT 1').get(g.id)) continue
      try {
        const r = await this.d.base.nhl.rightRail(String(g.id), true)
        const date = String(g.start).slice(0, 10)
        for (const [team, side] of [[String(g.home), r.home], [String(g.away), r.away]] as const) {
          if (side.coach) {
            const prev = this.db.prepare('SELECT head_coach FROM hk_staff WHERE team = ? ORDER BY game_date DESC LIMIT 1').get(team) as { head_coach: string } | undefined
            staff.run(team, String(g.id), date, side.coach, r.retrievedAt)
            if (prev && prev.head_coach !== side.coach) this.d.base.finding('coaching', `${team}: ${side.coach} behind the bench (previously ${prev.head_coach})`, `Head coach listed by the NHL game centre for the ${date} game. Detected from official game data.`, { team, importance: 3, dedupe: `coach:${team}:${side.coach}` })
          }
          for (const x of side.scratches) scr.run(String(g.id), team, date, x.id, x.name)
        }
        n++
      } catch {
        /* one game missing does not stop the rest */
      }
    }
    return `staff and lineups (${n} game(s) read)`
  }
  /** A team's head coach (with how long JARVIS has seen him there), past coaches and the latest scratches. */
  staff(team: string) {
    const rows = this.db.prepare('SELECT head_coach, min(game_date) AS since, max(game_date) AS last, count(*) AS games FROM hk_staff WHERE team = ? GROUP BY head_coach ORDER BY last DESC').all(team) as Row[]
    const latest = this.db.prepare('SELECT game_id, game_date FROM hk_scratches WHERE team = ? ORDER BY game_date DESC LIMIT 1').get(team) as Row | undefined
    const scratches = latest ? (this.db.prepare('SELECT player_id, name FROM hk_scratches WHERE team = ? AND game_id = ?').all(team, latest.game_id) as Row[]) : []
    return { headCoach: rows[0] ? String(rows[0].head_coach) : null, since: rows[0]?.since ?? null, history: rows, scratches, scratchDate: latest?.game_date ?? null, note: 'Head coach and scratches as listed by the NHL game centre for the team’s games JARVIS has read (history starts when JARVIS began reading). Assistant coaches are not published there; scratch reasons are not given.' }
  }
  /** Whether a player sat out his team's latest game (official scratch list) plus outlets' injury reporting. */
  availability(playerId: number) {
    const p = this.db.prepare('SELECT team FROM hk_players WHERE id = ?').get(playerId) as { team: string | null } | undefined
    if (!p?.team) return null
    const g = this.db.prepare('SELECT game_id, game_date FROM hk_staff WHERE team = ? ORDER BY game_date DESC LIMIT 1').get(p.team) as Row | undefined
    if (!g) return null
    const s = this.db.prepare('SELECT 1 FROM hk_scratches WHERE game_id = ? AND player_id = ?').get(g.game_id, playerId)
    const recent = (this.db.prepare('SELECT count(*) AS n FROM hk_scratches WHERE player_id = ? AND game_date >= ?').get(playerId, new Date(Date.parse(String(g.game_date)) - 30 * 86400_000).toISOString().slice(0, 10)) as { n: number }).n
    return { team: p.team, gameDate: String(g.game_date), scratched: !!s, scratchesLast30: recent, source: 'NHL game centre (official lineup; reason not published)' }
  }

  /** Recent finished NHL games to analyse. */
  recentGames(limit = 30) {
    return this.db.prepare("SELECT id, start, home, away, home_score, away_score, ending FROM hk_games WHERE league = 'NHL' AND state = 'final' ORDER BY start DESC LIMIT ?").all(limit) as Row[]
  }
}
