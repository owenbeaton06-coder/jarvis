// HOCKEY INTELLIGENCE 3.0 — discovery and data quality.
//   Hidden Gem Discovery: rules over stored statistics that surface late-round or undrafted outperformers,
//     accelerating development, teenagers producing in men's leagues, defensive value the box score misses,
//     and statistical outliers for age and league. Every discovery carries its evidence and explanation.
//   Research autopilot: investigates new discoveries (checks the numbers, scouting on file, historical
//     comparables, possible explanations), keeps a separate "Suggested by JARVIS" watchlist and, with an AI
//     provider, queues a scouting evaluation — within budgets, without notification spam.
//   Data quality: duplicate identities, conflicting links, impossible statistics, unclassified leagues,
//     stale sources and rosters, missing timestamps; issues resolve themselves when no longer detected.
import type Database from 'better-sqlite3'
import { seasonLabel } from '@shared/hockey'
import type { HockeyGlobal } from './global'
import { nameKey } from './global'
import type { HockeyIntel } from './intel'
import type { HockeyService } from './service'
import type { HockeyWatch } from './watch'

type Row = Record<string, unknown>
const num = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0)
const J = <T>(v: unknown, d: T): T => {
  try {
    return typeof v === 'string' ? (JSON.parse(v) as T) : d
  } catch {
    return d
  }
}
const DAY = 86400_000
const MEN = ['KHL', 'SHL', 'LIIGA', 'NL', 'DEL', 'CZE', 'SVK', 'HA', 'MESTIS', 'VHL', 'AHL', 'ICEHL', 'SL', 'DEL2', 'NOR', 'DEN']

export interface Discovery {
  kind: 'late-pick' | 'accelerating' | 'young-in-men' | 'defensive-value' | 'outlier'
  subject: string
  playerId: number | null
  name: string
  title: string
  explanation: string
  evidence: { label: string; value: string; source: string }[]
  score: number
  season: number
}
export const DISCOVERY_KINDS: Record<Discovery['kind'], string> = {
  'late-pick': 'Late-round or undrafted outperformer',
  accelerating: 'Development accelerating',
  'young-in-men': 'Teenager producing in a men’s league',
  'defensive-value': 'Defensive value the box score misses',
  outlier: 'Statistical outlier for age and league'
}

export class HockeyDiscovery {
  constructor(private d: { db: Database.Database; base: HockeyService; global: HockeyGlobal; intel: HockeyIntel; watch: HockeyWatch }) {}
  private get db() {
    return this.d.db
  }
  private iso() {
    return this.d.base.iso()
  }

  // ================================================================ hidden gems
  /** Run every rule; returns the candidates (not yet stored). */
  find(): Discovery[] {
    const out: Discovery[] = []
    const season = this.d.base.season()
    const men = new Set(
      MEN.flatMap((id) => {
        try {
          const l = this.d.global.leagueRow(id)
          return [l.id, ...l.aliases]
        } catch {
          return []
        }
      })
    )
    // 1. Late-round or undrafted prospects the JARVIS model ranks highly.
    const pr = this.d.base.prospects({ limit: 500 })
    const total = pr.total || 1
    for (const r of pr.rows as Row[]) {
      const rank = num(r.jarvisRank)
      const late = !r.draftRound || num(r.draftRound) >= 4
      if (!late || rank > Math.max(10, total * 0.25)) continue
      const proj = r.projection as { nhle82: number | null; explain: string; season: number | null; league: string | null }
      const lt = r.latest as { league: string; season: number; gp: number; pts: number } | null
      out.push({
        kind: 'late-pick',
        subject: `p:${r.id}`,
        playerId: Number(r.id),
        name: String(r.name),
        season: proj.season ?? season,
        title: `${r.name}: ${r.draftRound ? `round-${r.draftRound} pick` : 'undrafted'} ranked #${rank} of ${total} prospects by production`,
        explanation: `Drafted ${r.draftRound ? `in round ${r.draftRound} (#${r.draftOverall})` : 'by no team'} yet his league-adjusted, age-adjusted production ranks in the top ${Math.round((rank / total) * 100)}% of NHL-organisation prospects. Production is one signal; skating and hockey sense are not measured.`,
        evidence: [
          { label: 'Latest season', value: lt ? `${lt.pts} P in ${lt.gp} GP, ${lt.league} ${seasonLabel(lt.season)}` : '—', source: 'NHL player record' },
          { label: 'NHL-equivalent points per 82', value: proj.nhle82 !== null ? proj.nhle82.toFixed(1) : '—', source: 'JARVIS model (league factor, age)' },
          { label: 'Draft slot', value: r.draftRound ? `${r.draftYear} round ${r.draftRound}, #${r.draftOverall}` : 'undrafted', source: 'NHL' }
        ],
        score: 60 + (1 - rank / total) * 30
      })
    }
    // 2. Development accelerating; 3. young players producing in men's leagues; 5. outliers for age and league.
    const rows = this.db
      .prepare(
        "SELECT s.player_id, p.full_name AS name, p.birth_date, p.position, p.draft_round, p.team, s.season, s.league, sum(s.gp) AS gp, sum(s.pts) AS pts FROM hk_player_seasons s JOIN hk_players p ON p.id = s.player_id WHERE s.game_type = 2 AND s.seq >= 0 AND s.league != 'NHL' AND p.position != 'G' AND s.season >= ? GROUP BY s.player_id, s.season, s.league HAVING sum(s.gp) >= 15"
      )
      .all(season - 20002) as Row[]
    const by = new Map<number, Row[]>()
    for (const r of rows) by.set(Number(r.player_id), [...(by.get(Number(r.player_id)) ?? []), r])
    const nhle = this.d.global.nhleMap()
    const age = (b: unknown, s: number) => (b ? (Date.UTC(Math.floor(s / 10000), 0, 1) - Date.parse(`${b}T00:00:00Z`)) / (365.2425 * DAY) : null)
    for (const [pid, list] of by) {
      list.sort((a, b) => num(b.season) - num(a.season))
      const cur = list[0]
      if (num(cur.season) < season - 10001 || cur.team) continue // recent, and not already an NHL regular
      const prev = list.find((x) => num(x.season) === num(cur.season) - 10001 && num(x.gp) >= 20)
      const ppg = num(cur.pts) / num(cur.gp)
      const f = nhle[String(cur.league)] ?? null
      if (prev && num(cur.gp) >= 20) {
        const pp = num(prev.pts) / num(prev.gp)
        const fp = nhle[String(prev.league)] ?? null
        // Compare in NHL-equivalent terms when both leagues have a factor (a league change is accounted for).
        const a = f !== null && fp !== null ? ppg * f : ppg
        const b = f !== null && fp !== null ? pp * fp : pp
        if (b > 0 && (f !== null && fp !== null ? true : cur.league === prev.league) && a / b >= 1.4 && ppg >= 0.5)
          out.push({
            kind: 'accelerating',
            subject: `p:${pid}`,
            playerId: pid,
            name: String(cur.name),
            season: num(cur.season),
            title: `${cur.name}: production up ${Math.round((a / b - 1) * 100)}% ${f !== null && fp !== null ? '(league-adjusted)' : ''}`,
            explanation: `${pp.toFixed(2)} → ${ppg.toFixed(2)} points per game (${prev.league} ${seasonLabel(num(prev.season))} → ${cur.league} ${seasonLabel(num(cur.season))}). Possible explanations to check: a bigger role or ice time, a stronger team, age-typical growth, or a hot stretch in a small sample.`,
            evidence: [
              { label: 'Previous season', value: `${prev.pts} P in ${prev.gp} GP (${prev.league})`, source: 'NHL player record' },
              { label: 'Latest season', value: `${cur.pts} P in ${cur.gp} GP (${cur.league})`, source: 'NHL player record' }
            ],
            score: 50 + Math.min(30, (a / b - 1) * 40)
          })
      }
      const ag = age(cur.birth_date, num(cur.season))
      if (ag !== null && ag < 20 && men.has(String(cur.league)) && num(cur.gp) >= 20 && ppg >= 0.3 && (!cur.draft_round || num(cur.draft_round) >= 3))
        out.push({
          kind: 'young-in-men',
          subject: `p:${pid}`,
          playerId: pid,
          name: String(cur.name),
          season: num(cur.season),
          title: `${cur.name}: ${ppg.toFixed(2)} P/GP in the ${cur.league} at ${ag.toFixed(1)}`,
          explanation: `Holding a role and producing against adults before 20 is a meaningful development signal, and he was ${cur.draft_round ? `a round-${cur.draft_round} pick` : 'undrafted'}.`,
          evidence: [
            { label: 'Season', value: `${cur.pts} P in ${cur.gp} GP, ${cur.league} ${seasonLabel(num(cur.season))}`, source: 'NHL player record' },
            { label: 'Age during the season', value: ag.toFixed(1), source: 'birth date (NHL)' }
          ],
          score: 65 + Math.min(20, ppg * 20)
        })
    }
    // Outliers: production two standard deviations above players of the same league, season and age band.
    const cohorts = new Map<string, { pid: number; v: number; row: Row }[]>()
    for (const r of rows) {
      const ag = age(r.birth_date, num(r.season))
      if (ag === null || num(r.gp) < 20) continue
      const key = `${r.league}|${r.season}|${Math.floor(ag)}|${r.position === 'D' ? 'D' : 'F'}`
      cohorts.set(key, [...(cohorts.get(key) ?? []), { pid: Number(r.player_id), v: num(r.pts) / num(r.gp), row: r }])
    }
    for (const [key, xs] of cohorts) {
      if (xs.length < 8) continue
      const mean = xs.reduce((a, x) => a + x.v, 0) / xs.length
      const sd = Math.sqrt(xs.reduce((a, x) => a + (x.v - mean) ** 2, 0) / xs.length)
      if (!sd) continue
      for (const x of xs) {
        const z = (x.v - mean) / sd
        if (z < 2 || num(x.row.season) < season - 10001 || (x.row.draft_round && num(x.row.draft_round) < 3) || x.row.team) continue
        const [league, s, a, pos] = key.split('|')
        out.push({
          kind: 'outlier',
          subject: `p:${x.pid}`,
          playerId: x.pid,
          name: String(x.row.name),
          season: Number(s),
          title: `${x.row.name}: ${z.toFixed(1)} standard deviations above his ${league} age group`,
          explanation: `${x.v.toFixed(2)} points per game against an average of ${mean.toFixed(2)} for ${xs.length} ${pos === 'D' ? 'defencemen' : 'forwards'} aged ${a} in ${league} ${seasonLabel(Number(s))} in the database.`,
          evidence: [
            { label: 'His rate', value: x.v.toFixed(2), source: 'NHL player record' },
            { label: 'Cohort mean (sd)', value: `${mean.toFixed(2)} (${sd.toFixed(2)}), n=${xs.length}`, source: 'JARVIS calculation' }
          ],
          score: 55 + Math.min(25, (z - 2) * 15)
        })
      }
    }
    // Liiga under-20 players without an NHL record (Liiga publishes the flag, not birth dates).
    for (const r of this.db
      .prepare(
        "SELECT lp.ext_id, lp.full_name, lp.position, s.season, s.gp, s.pts FROM hk_league_players lp JOIN hk_league_player_seasons s ON s.league = lp.league AND s.ext_id = lp.ext_id WHERE lp.league = 'LIIGA' AND lp.u20 = 1 AND lp.player_id IS NULL AND s.season = ? AND s.gp >= 10"
      )
      .all(season) as Row[]) {
      const ppg = num(r.pts) / num(r.gp)
      if (ppg < 0.3) continue
      out.push({
        kind: 'young-in-men',
        subject: `x:LIIGA:${r.ext_id}`,
        playerId: null,
        name: String(r.full_name),
        season,
        title: `${r.full_name}: under-20 with ${ppg.toFixed(2)} P/GP in Liiga`,
        explanation: 'An under-20 player producing in Finland’s top men’s league, with no NHL record in the database (not a known NHL-organisation prospect).',
        evidence: [
          { label: 'Season', value: `${r.pts} P in ${r.gp} GP, Liiga ${seasonLabel(season)}`, source: 'Liiga' },
          { label: 'Age', value: 'under 20 (Liiga’s U20 flag)', source: 'Liiga' }
        ],
        score: 62 + Math.min(20, ppg * 20)
      })
    }
    // 4. Defensive value: strong on-ice expected-goals share at 5v5 with modest points.
    const reg = this.db
      .prepare(
        "SELECT a.player_id, a.data, e.data AS ev, p.full_name AS name, p.position, p.team FROM hk_advanced a JOIN hk_players p ON p.id = a.player_id JOIN hk_advanced e ON e.player_id = a.player_id AND e.season = a.season AND e.situation = '5on5' AND e.kind = 'moneypuck' WHERE a.kind = 'moneypuck' AND a.situation = 'all' AND a.season = (SELECT max(season) FROM hk_advanced WHERE kind = 'moneypuck') AND p.position = 'D'"
      )
      .all() as Row[]
    const ds = reg
      .map((r) => {
        const x = J<Record<string, number>>(r.data, {})
        const e = J<Record<string, number>>(r.ev, {})
        const sec = num(e.icetime)
        return { r, sec, p60: num(x.icetime) ? (num(x.I_F_points) / num(x.icetime)) * 3600 : 0, xga60: sec ? (num(e.OnIce_A_xGoals) / sec) * 3600 : 0, xgf: num(e.OnIce_F_xGoals), xga: num(e.OnIce_A_xGoals) }
      })
      .filter((x) => x.sec >= 500 * 60)
    if (ds.length >= 20) {
      const median = (k: 'p60' | 'xga60') => [...ds.map((x) => x[k])].sort((a, b) => a - b)[Math.floor(ds.length / 2)]
      const mp = median('p60')
      const q25 = [...ds.map((x) => x.xga60)].sort((a, b) => a - b)[Math.floor(ds.length / 4)]
      for (const x of ds)
        if (x.p60 < mp && x.xga60 <= q25)
          out.push({
            kind: 'defensive-value',
            subject: `p:${x.r.player_id}`,
            playerId: Number(x.r.player_id),
            name: String(x.r.name),
            season,
            title: `${x.r.name}: among the stingiest defencemen at 5v5, with below-median points`,
            explanation: `Expected goals against while he is on the ice at 5v5 are in the lowest quarter of NHL defencemen with 500+ minutes, while his scoring is below the median — value that point totals miss. On-ice numbers also reflect partners, deployment and team system.`,
            evidence: [
              { label: '5v5 on-ice xGA/60', value: x.xga60.toFixed(2), source: 'MoneyPuck.com' },
              { label: 'Points/60 (all situations)', value: x.p60.toFixed(2), source: 'MoneyPuck.com' },
              { label: '5v5 on-ice xGF%', value: `${((x.xgf / (x.xgf + x.xga || 1)) * 100).toFixed(1)}%`, source: 'MoneyPuck.com' }
            ],
            score: 55
          })
    }
    return out
  }

  /** Store new discoveries (deduplicated per player, kind and season); returns how many are new. */
  scan(): number {
    const ins = this.db.prepare('INSERT OR IGNORE INTO hk_discoveries (at, kind, subject, player_id, name, title, explanation, evidence, score, dedupe) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    let n = 0
    this.db.transaction(() => {
      for (const x of this.find()) n += ins.run(this.iso(), x.kind, x.subject, x.playerId, x.name, x.title, x.explanation, JSON.stringify(x.evidence), x.score, `${x.kind}:${x.subject}:${x.season}`).changes
    })()
    return n
  }
  list(o: { status?: string; kind?: string; limit?: number } = {}) {
    return (
      this.db
        .prepare(`SELECT * FROM hk_discoveries WHERE (? IS NULL OR status = ?) AND (? IS NULL OR kind = ?) ORDER BY (status = 'new') DESC, score DESC, id DESC LIMIT ?`)
        .all(o.status ?? null, o.status ?? null, o.kind ?? null, o.kind ?? null, o.limit ?? 100) as Row[]
    ).map((r): Row => ({ ...r, kindLabel: DISCOVERY_KINDS[r.kind as Discovery['kind']] ?? r.kind, evidence: J(r.evidence, []), investigation: J(r.investigation, null) }))
  }
  setStatus(id: number, status: 'new' | 'watched' | 'dismissed'): void {
    this.db.prepare('UPDATE hk_discoveries SET status = ? WHERE id = ?').run(status, id)
  }

  /**
   * The autopilot's investigation of one discovery: re-check the numbers, scouting on file, historical
   * comparables and league translation, and list explanations still to rule out. Deterministic; recorded.
   */
  investigate(id: number) {
    const d = this.db.prepare('SELECT * FROM hk_discoveries WHERE id = ?').get(id) as Row | undefined
    if (!d) throw new Error('No such discovery.')
    const pid = d.player_id ? Number(d.player_id) : null
    const steps: { step: string; result: string }[] = [{ step: 'Detected', result: String(d.title) }]
    if (pid) {
      const seasons = this.db
        .prepare('SELECT season, league, sum(gp) AS gp, sum(pts) AS pts FROM hk_player_seasons WHERE player_id = ? AND game_type = 2 AND seq >= 0 GROUP BY season, league ORDER BY season DESC LIMIT 4')
        .all(pid) as Row[]
      steps.push({ step: 'Checked the statistics', result: seasons.map((s) => `${seasonLabel(num(s.season))} ${s.league}: ${s.pts} P / ${s.gp} GP`).join('; ') || 'no seasons on record' })
      const notes = (this.db.prepare("SELECT count(*) AS n FROM hk_notes WHERE player_id = ? AND kind = 'external'").get(pid) as { n: number }).n
      const runs = (this.db.prepare("SELECT count(*) AS n FROM hk_scout_runs WHERE player_id = ? AND status = 'done'").get(pid) as { n: number }).n
      steps.push({ step: 'Reviewed scouting on file', result: `${notes} external scouting note(s), ${runs} AI scouting evaluation(s). ${notes ? '' : 'Little or no scouting attention in JARVIS’s sources.'}` })
      const c = this.d.intel.comparables(pid)
      steps.push({
        step: 'Compared historical players',
        result: c.summary
          ? `${c.summary.n} similar seasons (same league, age ±0.6, similar rate): ${Math.round(c.summary.reached82 * 100)}% reached 82 NHL games, ${Math.round(c.summary.reached200 * 100)}% reached 200 (biased upward: database of NHL-connected players).`
          : c.note
      })
      const t = this.d.intel.translate(pid)
      if (t?.empirical)
        steps.push({
          step: 'Translated to the NHL',
          result: `${t.empirical.low.toFixed(0)}–${t.empirical.high.toFixed(0)} points per 82 (middle 50% of ${t.empirical.n} league-to-NHL jumps; confidence ${t.confidence}).`
        })
    }
    steps.push({
      step: 'Explanations still to rule out',
      result: 'Role and ice-time changes, team strength, sample size, and age relative to the league — none are in the data JARVIS can read; a scouting evaluation or viewing would address them.'
    })
    this.db.prepare('UPDATE hk_discoveries SET investigation = ? WHERE id = ?').run(JSON.stringify({ at: this.iso(), steps }), id)
    return steps
  }

  /** The autopilot pass: scan, investigate the best new discoveries, keep the suggested list current. */
  autopilot(o: { investigate?: number; suggest?: number } = {}): string {
    const found = this.scan()
    const fresh = this.db.prepare("SELECT id, subject, player_id FROM hk_discoveries WHERE status = 'new' AND investigation IS NULL ORDER BY score DESC LIMIT ?").all(o.investigate ?? 5) as Row[]
    for (const r of fresh) this.investigate(Number(r.id))
    // A separate, clearly named list: the user's own lists are never changed by the autopilot.
    let listId = (this.db.prepare("SELECT id FROM hk_watchlists WHERE name = 'Suggested by JARVIS'").get() as { id: number } | undefined)?.id
    let suggested = 0
    const top = this.db.prepare("SELECT id, subject, player_id, name FROM hk_discoveries WHERE status = 'new' AND score >= 65 AND player_id IS NOT NULL ORDER BY score DESC LIMIT ?").all(o.suggest ?? 5) as Row[]
    for (const r of top) {
      if (this.db.prepare('SELECT 1 FROM hk_watch_items WHERE subject = ?').get(r.subject)) continue
      listId ??= this.d.watch.createList('Suggested by JARVIS', 'Players the research autopilot found worth a look (from discoveries, with evidence). Move them to your own lists or remove them.')
      this.d.watch.add({ kind: 'player', id: Number(r.player_id) }, { listId, priority: 3, notes: '' })
      this.setStatus(Number(r.id), 'watched')
      suggested++
    }
    return `discoveries (${found} new, ${fresh.length} investigated, ${suggested} suggested)`
  }

  // ================================================================ data quality
  checks(): { kind: string; subject: string; detail: string; severity: number }[] {
    const out: { kind: string; subject: string; detail: string; severity: number }[] = []
    // Duplicate identities: same name and birth date under different ids.
    const people = this.db.prepare('SELECT id, full_name, birth_date FROM hk_players WHERE birth_date IS NOT NULL').all() as { id: number; full_name: string; birth_date: string }[]
    const seen = new Map<string, number[]>()
    for (const p of people) seen.set(`${nameKey(p.full_name)}|${p.birth_date}`, [...(seen.get(`${nameKey(p.full_name)}|${p.birth_date}`) ?? []), p.id])
    for (const [k, ids] of seen)
      if (ids.length > 1)
        out.push({ kind: 'duplicate-identity', subject: ids.join(','), detail: `Possible duplicate player records ${ids.map((i) => `#${i}`).join(', ')} (same name and birth date: ${k.split('|')[1]}).`, severity: 3 })
    // Two league records linked to one NHL player in the same league.
    for (const r of this.db
      .prepare("SELECT league, player_id, count(*) AS n, group_concat(full_name, ' / ') AS names FROM hk_league_players WHERE player_id IS NOT NULL GROUP BY league, player_id HAVING n > 1")
      .all() as Row[])
      out.push({ kind: 'conflicting-link', subject: `${r.league}:${r.player_id}`, detail: `${r.n} ${r.league} records (${r.names}) are linked to the same NHL player #${r.player_id}.`, severity: 3 })
    // Impossible statistics.
    for (const r of this.db
      .prepare(
        'SELECT player_id, season, league, team, gp, g, a, pts, save_pct FROM hk_player_seasons WHERE gp < 0 OR g < 0 OR a < 0 OR (g IS NOT NULL AND a IS NOT NULL AND pts IS NOT NULL AND pts != g + a) OR save_pct > 1 OR save_pct < 0 OR (g IS NOT NULL AND pts IS NOT NULL AND g > pts) LIMIT 200'
      )
      .all() as Row[])
      out.push({
        kind: 'invalid-stat',
        subject: `${r.player_id}:${r.season}:${r.league}:${r.team}`,
        detail: `Player #${r.player_id}, ${r.league} ${seasonLabel(num(r.season))}: ${r.g} G + ${r.a} A ≠ ${r.pts} P${num(r.save_pct) > 1 ? `, save % ${r.save_pct}` : ''}.`,
        severity: 2
      })
    for (const r of this.db.prepare('SELECT DISTINCT season FROM hk_player_seasons WHERE season % 10000 != (season / 10000) + 1').all() as Row[])
      out.push({ kind: 'season-format', subject: String(r.season), detail: `Season id ${r.season} is not a valid start/end year pair.`, severity: 2 })
    // Career rows in competitions the registry does not classify (shown raw, never translated).
    const unk = (this.db.prepare('SELECT league, count(*) AS n FROM hk_player_seasons WHERE game_type = 2 GROUP BY league ORDER BY n DESC').all() as { league: string; n: number }[]).filter(
      (r) => !this.d.global.idOf(r.league)
    )
    const big = unk.filter((r) => r.n >= 10).slice(0, 15)
    if (big.length)
      out.push({
        kind: 'unclassified-league',
        subject: big.map((r) => r.league).join(','),
        detail: `Career rows in competitions not in the league registry (no quality factor): ${big.map((r) => `${r.league} (${r.n})`).join(', ')}${unk.length > big.length ? ` and ${unk.length - big.length} smaller ones` : ''}. Add them in the League Centre to classify them.`,
        severity: 1
      })
    // Rostered players whose team is unknown.
    for (const r of this.db.prepare('SELECT p.team, count(*) AS n FROM hk_players p LEFT JOIN hk_teams t ON t.abbrev = p.team WHERE p.team IS NOT NULL AND t.abbrev IS NULL GROUP BY p.team').all() as Row[])
      out.push({ kind: 'unknown-team', subject: String(r.team), detail: `${r.n} player(s) listed with team “${r.team}”, which is not an NHL team in the database.`, severity: 2 })
    // Stale sources and rosters.
    const now = this.d.base.now().getTime()
    for (const s of this.db.prepare('SELECT id, status, last_ok, last_error FROM hk_sources').all() as Row[]) {
      if (s.status === 'error') out.push({ kind: 'source-error', subject: String(s.id), detail: `Source ${s.id}: last request failed (${s.last_error ?? 'error'}). Data from it may be out of date.`, severity: 2 })
      else if (s.last_ok && now - Date.parse(String(s.last_ok)) > 3 * DAY)
        out.push({ kind: 'stale-source', subject: String(s.id), detail: `Source ${s.id} has not answered successfully since ${String(s.last_ok).slice(0, 10)}.`, severity: 2 })
    }
    const stale = (this.db.prepare('SELECT count(*) AS n FROM hk_players WHERE team IS NOT NULL AND retrieved_at < ?').get(new Date(now - 7 * DAY).toISOString()) as { n: number }).n
    if (stale) out.push({ kind: 'stale-roster', subject: 'rosters', detail: `${stale} rostered player(s) not confirmed by an official roster in over a week.`, severity: 2 })
    const noTs = (
      this.db.prepare("SELECT (SELECT count(*) FROM hk_player_seasons WHERE retrieved_at IS NULL OR retrieved_at = '') + (SELECT count(*) FROM hk_players WHERE retrieved_at IS NULL OR retrieved_at = '') AS n").get() as {
        n: number
      }
    ).n
    if (noTs) out.push({ kind: 'missing-timestamp', subject: 'records', detail: `${noTs} record(s) without a retrieval time.`, severity: 1 })
    const weak = (this.db.prepare('SELECT count(*) AS n FROM hk_league_players WHERE player_id IS NOT NULL AND link_confidence < 0.95').get() as { n: number }).n
    if (weak) out.push({ kind: 'weak-link', subject: 'links', detail: `${weak} cross-league identity link(s) rest on name + nationality + career row (no birth date to confirm).`, severity: 1 })
    return out
  }
  /** Record current issues and resolve the ones no longer detected. */
  scanQuality(): { open: number; new: number; resolved: number } {
    const issues = this.checks()
    const keys = new Set(issues.map((i) => `${i.kind}:${i.subject}`))
    const ins = this.db.prepare(
      'INSERT INTO hk_quality_issues (kind, subject, detail, severity, detected_at, dedupe) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(dedupe) DO UPDATE SET detail = excluded.detail, severity = excluded.severity, resolved_at = NULL'
    )
    let fresh = 0
    let resolved = 0
    this.db.transaction(() => {
      for (const i of issues) {
        const existed = this.db.prepare('SELECT 1 FROM hk_quality_issues WHERE dedupe = ? AND resolved_at IS NULL').get(`${i.kind}:${i.subject}`)
        ins.run(i.kind, i.subject, i.detail, i.severity, this.iso(), `${i.kind}:${i.subject}`)
        if (!existed) fresh++
      }
      for (const r of this.db.prepare('SELECT id, dedupe FROM hk_quality_issues WHERE resolved_at IS NULL').all() as { id: number; dedupe: string }[])
        if (!keys.has(r.dedupe)) resolved += this.db.prepare('UPDATE hk_quality_issues SET resolved_at = ? WHERE id = ?').run(this.iso(), r.id).changes
    })()
    return { open: keys.size, new: fresh, resolved }
  }
  quality() {
    const open = this.db.prepare('SELECT * FROM hk_quality_issues WHERE resolved_at IS NULL ORDER BY severity DESC, id DESC').all() as Row[]
    const resolved = this.db.prepare('SELECT * FROM hk_quality_issues WHERE resolved_at IS NOT NULL ORDER BY resolved_at DESC LIMIT 20').all() as Row[]
    const sources = (this.db.prepare('SELECT id, status, last_ok, last_error, calls FROM hk_sources ORDER BY id').all() as Row[]).map((s) => ({
      ...s,
      freshness: s.last_ok ? Math.round((this.d.base.now().getTime() - Date.parse(String(s.last_ok))) / 3600_000) : null
    }))
    return {
      open,
      resolved,
      sources,
      policy:
        'Identity links need a confirming fact (birth date, or nationality plus a career row); league feeds never overwrite NHL records; the user’s notes, AI reports and external opinions are stored apart from statistics; NHL official figures win when sources disagree, and the disagreement is recorded.'
    }
  }
}
