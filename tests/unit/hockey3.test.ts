// Hockey Intelligence 3.0: goaltending, Player DNA, comparables, league translation, regression, lines,
// shot maps, aging, draft history, discovery and the autopilot, data quality, the news network and
// briefing, relationships and the world map, game preparation and post-game analysis, the debate room,
// the franchise planner and team predictions, and Hockey University — on fixture and synthetic data.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createRepos } from '../../src/main/db'
import { HockeyCoaching } from '../../src/main/hockey/coaching'
import { HockeyDebate } from '../../src/main/hockey/debate'
import { HockeyDiscovery } from '../../src/main/hockey/discovery'
import { HockeyDraftIntel } from '../../src/main/hockey/draftintel'
import { HockeyFrontOffice, projectPoints } from '../../src/main/hockey/frontoffice'
import { HockeyGlobal } from '../../src/main/hockey/global'
import { dnaDistance, dnaProfiles, goalieMetrics, HockeyIntel, pctRank } from '../../src/main/hockey/intel'
import { classify, HockeyNews } from '../../src/main/hockey/newsnet'
import { HockeyPredictions } from '../../src/main/hockey/predictions'
import { HockeyRelations } from '../../src/main/hockey/relations'
import { HockeyScouting } from '../../src/main/hockey/scouting'
import { HockeyService } from '../../src/main/hockey/service'
import { HockeyUniversity } from '../../src/main/hockey/university'
import { HockeyWatch } from '../../src/main/hockey/watch'
import { ALL_LESSONS, COURSES } from '@shared/hockeyUniversity'

const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: { 'content-type': 'application/json' } })
const RSS = `<?xml version="1.0"?><rss version="2.0"><channel><title>Feed</title>
<item><title>Maple Leafs reportedly interested in trading for Dmitri Volkov</title><link>https://example.org/a</link><pubDate>Sun, 13 Dec 2026 10:00:00 GMT</pubDate><description>Sources say talks are ongoing.</description></item>
<item><title>Aleksi Korhonen out week-to-week with upper-body injury</title><link>https://example.org/b</link><pubDate>Sun, 13 Dec 2026 09:00:00 GMT</pubDate><description>The Maple Leafs centre was hurt on Saturday.</description></item>
<item><title>Oilers win fifth straight behind strong goaltending</title><link>https://example.org/c</link><pubDate>Sun, 13 Dec 2026 08:00:00 GMT</pubDate><description>A great night.</description></item>
</channel></rss>`

function harness(o: { complete?: (p: { system: string; prompt: string }) => Promise<string> } = {}) {
  const db = createRepos(join(mkdtempSync(join(tmpdir(), 'jarvis-hk3-')), 'db.sqlite')).db.$raw
  let clock = new Date('2026-12-13T12:00:00Z')
  const fetch = async (url: string) => {
    const u = new URL(url)
    if (u.hostname === 'feeds.test') return new Response(RSS, { status: 200, headers: { 'content-type': 'application/rss+xml' } })
    if (u.pathname.includes('/club-schedule-season/'))
      return json({
        games: [
          { id: 2026020001, gameDate: '2026-12-10', gameState: 'OFF', gameType: 2, homeTeam: { abbrev: 'MTL', score: 2 }, awayTeam: { abbrev: 'TOR', score: 4 } },
          { id: 2026020002, gameDate: '2026-12-12', gameState: 'OFF', gameType: 2, homeTeam: { abbrev: 'MTL', score: 5 }, awayTeam: { abbrev: 'EDM', score: 1 } },
          { id: 2026020003, gameDate: '2026-12-20', gameState: 'FUT', gameType: 2, homeTeam: { abbrev: 'TOR', score: null }, awayTeam: { abbrev: 'MTL', score: null } }
        ]
      })
    if (u.pathname.endsWith('/play-by-play'))
      return json({
        season: 20262027,
        homeTeam: { id: 8, abbrev: 'MTL' },
        awayTeam: { id: 10, abbrev: 'TOR' },
        plays: [
          // Home (MTL) defends the left net, so it attacks right: its coordinates stay; TOR's are mirrored.
          {
            eventId: 1,
            typeDescKey: 'shot-on-goal',
            homeTeamDefendingSide: 'left',
            periodDescriptor: { number: 1 },
            situationCode: '1551',
            details: { xCoord: 80, yCoord: 5, eventOwnerTeamId: 8, shootingPlayerId: 8470002, goalieInNetId: 8470099, shotType: 'wrist' }
          },
          {
            eventId: 2,
            typeDescKey: 'goal',
            homeTeamDefendingSide: 'left',
            periodDescriptor: { number: 2 },
            timeInPeriod: '05:10',
            situationCode: '1541',
            details: { xCoord: -84, yCoord: -2, eventOwnerTeamId: 10, scoringPlayerId: 8470001, goalieInNetId: 8470098, shotType: 'snap' }
          },
          {
            eventId: 3,
            typeDescKey: 'missed-shot',
            homeTeamDefendingSide: 'left',
            periodDescriptor: { number: 2 },
            situationCode: '1551',
            details: { xCoord: -40, yCoord: 20, eventOwnerTeamId: 10, shootingPlayerId: 8470001, shotType: 'slap' }
          },
          { eventId: 4, typeDescKey: 'blocked-shot', homeTeamDefendingSide: 'left', periodDescriptor: { number: 2 }, details: { xCoord: 60, yCoord: 0, eventOwnerTeamId: 8 } }
        ]
      })
    if (u.pathname.endsWith('/right-rail')) return json({ gameInfo: { homeTeam: { headCoach: { default: 'Martin St. Louis' }, scratches: [] }, awayTeam: { headCoach: { default: 'Craig Berube' }, scratches: [{ id: 8470001, firstName: { default: 'Aleksi' }, lastName: { default: 'Korhonen' } }] } } })
    if (u.pathname.endsWith('/boxscore'))
      return json({
        gameState: 'OFF',
        gameDate: '2026-12-10',
        homeTeam: { id: 8, abbrev: 'MTL', score: 2, sog: 25 },
        awayTeam: { id: 10, abbrev: 'TOR', score: 4, sog: 31 },
        gameOutcome: { lastPeriodType: 'REG' },
        playerByGameStats: {
          awayTeam: {
            forwards: [{ playerId: 8470001, name: { default: 'A. Korhonen' }, goals: 2, assists: 1, points: 3, sog: 6, toi: '19:30', plusMinus: 2 }],
            defense: [],
            goalies: [{ playerId: 8470098, name: { default: 'T. Goalie' }, saveShotsAgainst: '23/25', savePctg: 0.92, toi: '60:00' }]
          },
          homeTeam: { forwards: [], defense: [], goalies: [] }
        }
      })
    if (u.pathname.includes('/bios')) {
      const yr = Number(/draftYear=(\d+)/.exec(decodeURIComponent(u.search))?.[1])
      if (u.pathname.includes('goalie')) return json({ data: [] })
      return json({
        data: [
          { playerId: 1001, skaterFullName: 'Top Pick', draftOverall: 1, positionCode: 'C', gamesPlayed: 700, goals: 300, assists: 400, points: 700, isInHallOfFameYn: 'N' },
          { playerId: 1002, skaterFullName: 'Late Steal', draftOverall: 150, positionCode: 'D', gamesPlayed: 450, goals: 40, assists: 160, points: 200, isInHallOfFameYn: 'N' }
        ].map((x) => ({ ...x, draftYear: yr }))
      })
    }
    if (u.pathname.includes('/summary') && u.search.includes('isAggregate'))
      return json({ data: [{ playerId: 8447400, skaterFullName: 'Wayne Gretzky', positionCode: 'C', points: 2857, goals: 894, assists: 1963, gamesPlayed: 1487 }] })
    if (u.pathname.includes('/draft/picks/'))
      return json({
        picks: [
          { round: 1, overallPick: 1, teamAbbrev: 'TOR', firstName: { default: 'Top' }, lastName: { default: 'Pick' }, positionCode: 'C' },
          { round: 5, overallPick: 150, teamAbbrev: 'MTL', firstName: { default: 'Late' }, lastName: { default: 'Steal' }, positionCode: 'D' }
        ]
      })
    return new Response('nf', { status: 404 })
  }
  const hk = new HockeyService({ db, fetch: fetch as never, now: () => clock, minGapMs: 0 })
  const g = new HockeyGlobal({ db, http: hk.http, base: hk, keys: () => ({}) })
  g.seed()
  const watch = new HockeyWatch({ db, base: hk, global: g })
  const intel = new HockeyIntel({ db, base: hk, global: g })
  const preds = new HockeyPredictions({ db, base: hk, global: g })
  const draft = new HockeyDraftIntel({ db, base: hk })
  const sc = new HockeyScouting({
    db,
    base: hk,
    global: g,
    predictions: preds,
    complete: o.complete,
    aiReady: () => !!o.complete,
    goalieEvidence: (pid) => intel.goalie(pid).seasons.map((s) => ({ text: `GSAx ${s.gsax?.toFixed(1)}`, asOf: s.retrievedAt }))
  })
  return { db, hk, g, watch, intel, preds, draft, sc, setClock: (d: Date) => (clock = d) }
}
const P = (db: ReturnType<typeof harness>['db'], id: number, name: string, pos: string, birth: string | null, extra: Record<string, unknown> = {}) => {
  const cols = { id, first_name: name.split(' ')[0], last_name: name.split(' ').slice(1).join(' '), full_name: name, position: pos, birth_date: birth, source: 'nhl', retrieved_at: '2026-12-13T00:00:00Z', ...extra }
  db.prepare(
    `INSERT INTO hk_players (${Object.keys(cols).join(',')}) VALUES (${Object.keys(cols)
      .map(() => '?')
      .join(',')})`
  ).run(...Object.values(cols))
}
const S = (db: ReturnType<typeof harness>['db'], pid: number, season: number, league: string, team: string, gp: number, g: number, a: number, seq = 1, extra: Record<string, unknown> = {}) => {
  const cols = { player_id: pid, season, league, team, game_type: 2, seq, gp, g, a, pts: g + a, source: 'nhl', retrieved_at: '2026-12-13T00:00:00Z', ...extra }
  db.prepare(
    `INSERT INTO hk_player_seasons (${Object.keys(cols).join(',')}) VALUES (${Object.keys(cols)
      .map(() => '?')
      .join(',')})`
  ).run(...Object.values(cols))
}
const MP = (db: ReturnType<typeof harness>['db'], pid: number, kind: string, situation: string, data: Record<string, unknown>, season = 20262027) =>
  db.prepare("INSERT INTO hk_advanced (player_id, season, situation, kind, data, source, retrieved_at) VALUES (?, ?, ?, ?, ?, 'moneypuck', '2026-12-13T00:00:00Z')").run(pid, season, situation, kind, JSON.stringify(data))

// ---------------------------------------------------------------- pure functions
describe('hockey 3.0 — formulas', () => {
  it('computes goalie metrics, percentiles and DNA distances', () => {
    const m = goalieMetrics({ games_played: 20, icetime: 72000, ongoal: 500, goals: 40, xGoals: 46, highDangerShots: 100, highDangerGoals: 18, xRebounds: 30, rebounds: 24 })
    expect(m.svPct).toBeCloseTo(0.92)
    expect(m.gsax).toBeCloseTo(6)
    expect(m.gsax60).toBeCloseTo(0.3)
    expect(m.hdSvPct).toBeCloseTo(0.82)
    expect(m.reboundControl).toBeCloseTo(0.8)
    expect(pctRank([1, 2, 3, 4], 3)).toBe(62.5)
    const base = { goals60: 1, ixg60: 1, a1_60: 1, a2_60: 1, att60: 10, xgPerShot: 0.1, hits60: 2, blocks60: 1, take60: 1, drawn60: 0.5, xgfPct: 0.5, dzShare: 0.3, pim60: 1 }
    const prof = dnaProfiles([
      { id: 1, name: 'A', pos: 'F', min: 0, raw: { ...base, goals60: 2 } },
      { id: 2, name: 'B', pos: 'F', min: 0, raw: { ...base, goals60: 1.9 } },
      { id: 3, name: 'C', pos: 'F', min: 0, raw: { ...base, goals60: 0.2, hits60: 9 } },
      { id: 4, name: 'D', pos: 'D', min: 0, raw: base }
    ])
    expect(prof.get(1)!.scoring).toBeGreaterThan(prof.get(3)!.scoring)
    expect(dnaDistance(prof.get(1)!, prof.get(2)!)).toBeLessThan(dnaDistance(prof.get(1)!, prof.get(3)!))
    expect(prof.get(4)!.scoring).toBe(50) // compared only with defencemen (alone in his group)
  })
  it('classifies news by topic, reliability and tone', () => {
    expect(classify('Maple Leafs reportedly interested in a trade for a defenceman')).toMatchObject({ category: 'trade', reliability: 'rumour' })
    expect(classify('Player placed on injured reserve with lower-body injury')).toMatchObject({ category: 'injury', reliability: 'credible' })
    expect(classify('Oilers win fifth straight').tone).toBeGreaterThan(0)
    expect(classify('Team fired its coach after a loss').category).toBe('coaching')
  })
  it('projects standings points with regression and an interval', () => {
    const p = projectPoints(40, 30)
    expect(p.remaining).toBe(52)
    expect(p.expected).toBeGreaterThan(40 + 52 * 2 * 0.555 - 1)
    expect(p.expected).toBeLessThan(40 + (40 / 60) * 2 * 52) // regressed below the raw pace
    expect(p.high - p.low).toBeCloseTo(2 * 1.28 * 0.9 * Math.sqrt(52))
  })
})

// ---------------------------------------------------------------- analytics core
describe('hockey 3.0 — goaltending, DNA, comparables, translation, regression, lines, shots, aging', () => {
  it('ranks goalies by goals saved above expected and feeds the goaltending scout', async () => {
    const answers: string[] = []
    const h = harness({
      complete: async (p) => (
        answers.push(p.system),
        /lead scout/.test(p.system)
          ? JSON.stringify({ summary: 'Elite shot-stopper.', strengths: ['GSAx [E3]'], weaknesses: [], confidence: 0.6 })
          : JSON.stringify({ grade: 8, strengths: ['Saves above expected [E3]'], weaknesses: [], confidence: 0.6 })
      )
    })
    P(h.db, 30, 'Good Goalie', 'G', '1995-01-01', { team: 'TOR' })
    P(h.db, 31, 'Busy Goalie', 'G', '1996-01-01', { team: 'MTL' })
    MP(h.db, 30, 'moneypuck-goalie', 'all', { games_played: 20, icetime: 72000, ongoal: 600, goals: 40, xGoals: 50, highDangerShots: 120, highDangerGoals: 20, teamAbbrev: 'TOR' })
    MP(h.db, 31, 'moneypuck-goalie', 'all', { games_played: 25, icetime: 90000, ongoal: 700, goals: 70, xGoals: 62, highDangerShots: 150, highDangerGoals: 35, teamAbbrev: 'MTL' })
    S(h.db, 30, 20262027, 'NHL', 'Toronto', 20, 0, 1, 1, { save_pct: 0.933 })
    const g = h.intel.goalies()
    expect(g.rows.map((x) => x.name)).toEqual(['Good Goalie', 'Busy Goalie'])
    expect(g.rows[0].gsax).toBeCloseTo(10)
    expect(g.rows[0].workload).toBe(1)
    expect(h.intel.goalie(30).ranks).toEqual({ gsax: 1, hdSv: 1, of: 2 })
    const id = await h.sc.scout(30)
    const reps = h.sc.run_(id).reports
    expect(reps.find((r) => r.scout === 'offense')).toMatchObject({ insufficient: 1 })
    expect(String(reps.find((r) => r.scout === 'skating')!.uncertainty)).toMatch(/not apply to a goaltender/)
    expect(reps.find((r) => r.scout === 'goaltending')).toMatchObject({ insufficient: 0, grade: 8 })
    expect(answers.some((s) => /Goaltending scout/.test(s))).toBe(true)
  })
  it('builds Player DNA from MoneyPuck and finds similar players of the same position', () => {
    const h = harness()
    const mk = (id: number, pos: string, goals: number, hits: number) => {
      P(h.db, id, `Player ${id}`, pos, '1998-01-01', { team: 'TOR' })
      MP(h.db, id, 'moneypuck', 'all', {
        icetime: 60000,
        I_F_goals: goals,
        I_F_xGoals: goals * 0.9,
        I_F_primaryAssists: 10,
        I_F_secondaryAssists: 5,
        I_F_shotAttempts: goals * 8,
        I_F_unblockedShotAttempts: goals * 6,
        I_F_hits: hits,
        shotsBlockedByPlayer: 10,
        I_F_takeaways: 8,
        penaltiesDrawn: 4,
        I_F_penalityMinutes: 10,
        I_F_oZoneShiftStarts: 50,
        I_F_dZoneShiftStarts: 30,
        I_F_neutralZoneShiftStarts: 20
      })
      MP(h.db, id, 'moneypuck', '5on5', { icetime: 45000, OnIce_F_xGoals: 20, OnIce_A_xGoals: 18 })
    }
    for (let i = 0; i < 8; i++) mk(100 + i, 'C', 5 + i * 3, 20 + i)
    mk(200, 'D', 30, 5)
    const d = h.intel.dna(107)
    expect(d.kind).toBe('tracking')
    expect(d.traits!.find((t) => t.id === 'scoring')!.pct).toBeGreaterThan(80)
    expect(d.similar[0].id).toBe(106)
    expect(d.similar.some((s) => s.id === 200)).toBe(false) // defencemen are a different pool
    expect(d.note).toMatch(/not a projection/)
    P(h.db, 300, 'Junior Kid', 'C', '2008-03-01')
    S(h.db, 300, 20262027, 'OHL', 'Kingston', 25, 15, 20)
    expect(h.intel.dna(300)).toMatchObject({ kind: 'basic' })
  })
  it('finds historical comparables with their outcomes, and translates leagues empirically', () => {
    const h = harness()
    // Ten former OHL players with similar age-18 seasons, then NHL careers of varying length.
    for (let i = 0; i < 10; i++) {
      P(h.db, 500 + i, `Old Comp${i}`, 'C', '2001-02-01')
      S(h.db, 500 + i, 20192020, 'OHL', 'Team', 60, 40, 45 + i)
      S(h.db, 500 + i, 20202021, 'NHL', 'NHL Team', 50, 10, 15) // next-season jump: translation pairs
      if (i < 6) S(h.db, 500 + i, 20212022, 'NHL', 'NHL Team', 82, 20, 25)
      if (i < 3) S(h.db, 500 + i, 20222023, 'NHL', 'NHL Team', 82, 20, 30)
    }
    P(h.db, 600, 'Now Kid', 'C', '2007-02-01')
    S(h.db, 600, 20252026, 'OHL', 'Team', 62, 42, 48)
    const c = h.intel.comparables(600)
    expect(c.summary).toMatchObject({ n: 10 })
    expect(c.summary!.reached82).toBeCloseTo(0.6) // six of ten reached 82 NHL games
    expect(c.summary!.reached200).toBeCloseTo(0.3)
    expect(c.note).toMatch(/biased upward/)
    const t = h.intel.translationTable().find((x) => x.league === 'OHL')!
    expect(t.n).toBe(10)
    expect(t.median!).toBeGreaterThan(0.3)
    const tr = h.intel.translate(600)!
    expect(tr.empirical!.low).toBeLessThan(tr.empirical!.high)
    expect(tr.nhle).toBeCloseTo((90 / 62) * 82 * 0.14)
    expect(tr.confidence).toBe('very low')
  })
  it('flags regression candidates, reads lines and chemistry, and draws shot maps from play-by-play', async () => {
    const h = harness()
    P(h.db, 8470001, 'Aleksi Korhonen', 'C', '1999-05-04', { team: 'TOR' })
    P(h.db, 8470002, 'Cedric Thibault', 'C', '1997-01-01', { team: 'MTL' })
    MP(h.db, 8470001, 'moneypuck', 'all', { icetime: 40000, I_F_goals: 18, I_F_xGoals: 9 })
    MP(h.db, 8470001, 'moneypuck', '5on5', { icetime: 30000, OnIce_F_shotsOnGoal: 200, OnIce_A_shotsOnGoal: 200, OnIce_F_goals: 24, OnIce_A_goals: 10, OnIce_F_xGoals: 12, OnIce_A_xGoals: 10 })
    const r = h.intel.regression()
    expect(r.players.map((p) => p.flag).sort()).toEqual(['PDO', 'finishing'])
    expect(r.players.every((p) => p.direction === 'down')).toBe(true)
    h.db
      .prepare(
        "INSERT INTO hk_lines (team, season, line_id, kind, players, names, gp, icetime, xgf_pct, cf_pct, xgf, xga, gf, ga, source, retrieved_at) VALUES ('TOR', 20262027, '847000184700038470004', 'line', '[8470001,8470003,8470004]', 'Korhonen-X-Y', 20, 12000, 0.6, 0.55, 8, 5, 7, 3, 'moneypuck', 'x'), ('TOR', 20262027, '847000584700068470007', 'pairing', '[8470005,8470006]', 'D1-D2', 20, 15000, 0.5, 0.5, 6, 6, 4, 4, 'moneypuck', 'x')"
      )
      .run()
    const l = h.intel.lines('TOR')
    expect(l.forwards[0]).toMatchObject({ names: 'Korhonen-X-Y', minutes: 200 })
    expect(l.pairs).toHaveLength(1)
    const ch = h.intel.chemistry(8470001)
    expect(ch.own).toBeCloseTo(12 / 22)
    expect(ch.combos[0].delta).toBeCloseTo(0.6 - 12 / 22)
    // Two finished games (the fixture serves the same play-by-play for both); the blocked shot is not a location.
    expect(await h.intel.syncShots('TOR', 10)).toBe(6)
    expect(await h.intel.syncShots('TOR', 10)).toBe(0) // finished games are stored once
    const m = h.intel.shotMap(8470001)
    expect(m.summary).toMatchObject({ attempts: 4, goals: 2 })
    expect(m.games).toBe(2)
    // TOR (away) attacks the left net here: its coordinates are mirrored so every shot attacks x = +89.
    expect(m.shots.find((s) => s.kind === 'goal')).toMatchObject({ x: 84, y: 2 })
    expect(m.summary!.slotShare).toBe(0.5)
    expect(h.intel.shotMap(8470099, { against: true }).summary).toMatchObject({ attempts: 2 })
  })
  it('measures an aging curve from consecutive NHL seasons', () => {
    const h = harness()
    for (let i = 0; i < 10; i++) {
      P(h.db, 700 + i, `Ager${i}`, 'C', '1990-03-01')
      S(h.db, 700 + i, 20142015, 'NHL', 'T', 70, 10, 20) // age 24
      S(h.db, 700 + i, 20152016, 'NHL', 'T', 70, 12, 22) // 25
      S(h.db, 700 + i, 20212022, 'NHL', 'T', 70, 8, 10) // 31
      S(h.db, 700 + i, 20222023, 'NHL', 'T', 70, 5, 8) // 32
    }
    const a = h.intel.agingCurve()
    // Ages during the season: 24→25 (+4 points per 70 games) and 31→32 (−5).
    expect(a.curve.find((c) => c.age === 24)!.delta).toBeCloseTo(4 / 70)
    expect(a.curve.find((c) => c.age === 31)!.delta).toBeCloseTo(-5 / 70)
    expect(h.intel.ageDelta(31, 33, a.curve)).toBeCloseTo(-5 / 70)
  })
})

// ---------------------------------------------------------------- draft history
describe('hockey 3.0 — draft history and records', () => {
  it('loads class outcomes, backfills older classes, values slots and reviews classes', async () => {
    const h = harness()
    expect(await h.draft.backfillPicks(10, 2018)).toMatch(/16 picks from 8 older class/)
    expect(await h.draft.syncOutcomes(10)).toMatch(/8 of 8 classes refreshed/)
    const hist = h.draft.history({ minAge: 6 })
    expect(hist.classes).toEqual([2018, 2019, 2020])
    expect(hist.buckets.find((b) => b.label === '1st overall')).toMatchObject({ picks: 3, regular: 1, established: 1 })
    expect(h.draft.pickValue(150)).toMatchObject({ bucket: '5th–7th rounds', established: 1 })
    const rev = h.draft.classReview(2019)
    expect(rev.steals.map((s) => s.name)).toEqual(['Late Steal Steal'.slice(0, 10)])
    expect(rev.mature).toBe(true)
    expect(await h.draft.syncLeaders()).toMatch(/rows/)
    expect(h.draft.leaders('points').rows[0]).toMatchObject({ name: 'Wayne Gretzky', value: 2857 })
  })
})

// ---------------------------------------------------------------- discovery and quality
describe('hockey 3.0 — discovery, autopilot and data quality', () => {
  it('finds hidden gems with evidence, investigates them and keeps a separate suggested list', () => {
    const h = harness()
    const disc = new HockeyDiscovery({ db: h.db, base: h.hk, global: h.g, intel: h.intel, watch: h.watch })
    // A teenager producing in the SHL, undrafted; and a junior whose production jumped.
    P(h.db, 800, 'Young Swede', 'C', '2008-02-01')
    S(h.db, 800, 20262027, 'SHL', 'Frölunda', 25, 6, 8)
    P(h.db, 801, 'Rising Junior', 'R', '2007-06-01', { draft_round: 6, draft_year: 2025, draft_overall: 170 })
    S(h.db, 801, 20252026, 'OHL', 'Kingston', 60, 15, 20)
    S(h.db, 801, 20262027, 'OHL', 'Kingston', 30, 22, 25)
    h.db.prepare("INSERT INTO hk_league_players (league, ext_id, first_name, last_name, full_name, team_key, u20, source, retrieved_at) VALUES ('LIIGA', '77', 'Teen', 'Finn', 'Teen Finn', '1', 1, 'liiga', 'x')").run()
    h.db.prepare("INSERT INTO hk_league_player_seasons (league, ext_id, season, team_key, gp, g, a, pts, source, retrieved_at) VALUES ('LIIGA', '77', 20262027, '1', 20, 5, 5, 10, 'liiga', 'x')").run()
    const found = disc.find()
    expect(found.find((d) => d.subject === 'p:800')?.kind).toBe('young-in-men')
    expect(found.find((d) => d.subject === 'p:801' && d.kind === 'accelerating')?.title).toMatch(/production up/)
    expect(found.find((d) => d.subject === 'x:LIIGA:77')?.kind).toBe('young-in-men')
    expect(found.every((d) => d.evidence.length > 0 && d.explanation.length > 20)).toBe(true)
    const r = disc.autopilot({ investigate: 5, suggest: 5 })
    expect(r).toMatch(/new/)
    expect(disc.scan()).toBe(0) // deduplicated
    const list = disc.list()
    expect(list[0].investigation).toBeTruthy()
    expect((list[0].investigation as { steps: { step: string }[] }).steps.map((s) => s.step)).toContain('Explanations still to rule out')
    const sugg = h.watch.lists().find((l) => l.name === 'Suggested by JARVIS')!
    expect(sugg.items.length).toBeGreaterThan(0)
    expect(h.watch.lists().filter((l) => l.name !== 'Suggested by JARVIS')).toHaveLength(0) // never touches the user's lists
  })
  it('detects data-quality issues and resolves them when fixed', () => {
    const h = harness()
    const disc = new HockeyDiscovery({ db: h.db, base: h.hk, global: h.g, intel: h.intel, watch: h.watch })
    P(h.db, 900, 'Same Name', 'C', '2000-01-01')
    P(h.db, 901, 'Same Name', 'C', '2000-01-01')
    P(h.db, 902, 'Ghost Team', 'C', '2000-01-01', { team: 'XXX' })
    S(h.db, 900, 20252026, 'Narnia League', 'T', 20, 5, 5)
    h.db.prepare('UPDATE hk_player_seasons SET pts = 99 WHERE player_id = 900').run()
    for (let i = 0; i < 10; i++) S(h.db, 950 + i, 20252026, 'Narnia League', 'T', 10, 1, 1)
    const q = disc.scanQuality()
    const kinds = disc.quality().open.map((x) => x.kind)
    expect(kinds).toEqual(expect.arrayContaining(['duplicate-identity', 'invalid-stat', 'unknown-team', 'unclassified-league']))
    expect(q.new).toBe(q.open)
    h.db.prepare('DELETE FROM hk_players WHERE id = 901').run()
    h.db.prepare('UPDATE hk_player_seasons SET pts = 10 WHERE player_id = 900').run()
    const q2 = disc.scanQuality()
    expect(q2.resolved).toBe(2)
    expect(
      disc
        .quality()
        .resolved.map((x) => x.kind)
        .sort()
    ).toEqual(['duplicate-identity', 'invalid-stat'])
  })
})

// ---------------------------------------------------------------- news and briefing
describe('hockey 3.0 — news network and daily briefing', () => {
  it('reads feeds, labels rumours, matches players and teams, verifies against rosters and builds the briefing', async () => {
    const h = harness()
    h.db.prepare("INSERT INTO hk_teams (abbrev, name, source, retrieved_at) VALUES ('TOR', 'Toronto Maple Leafs', 'nhl', 'x'), ('EDM', 'Edmonton Oilers', 'nhl', 'x')").run()
    P(h.db, 8470001, 'Aleksi Korhonen', 'C', '1999-05-04', { team: 'TOR' })
    P(h.db, 8470004, 'Dmitri Volkov', 'R', '1993-01-10', { team: 'EDM' })
    const news = new HockeyNews({ db: h.db, http: h.hk.http, base: h.hk, feeds: [{ id: 't', name: 'Test Feed', url: 'https://feeds.test/rss' }] })
    expect(await news.sync()).toMatch(/3 new items from 1 of 1 feeds/)
    const all = news.list()
    const trade = all.find((n) => /Volkov/.test(String(n.title)))!
    expect(trade).toMatchObject({ category: 'trade', reliability: 'rumour', verification: 'Not confirmed by official NHL rosters yet.' })
    expect(trade.teams).toContain('TOR')
    expect(trade.players).toEqual([{ id: 8470004, name: 'Dmitri Volkov' }])
    h.db
      .prepare("INSERT INTO hk_transactions (player_id, player_name, from_team, to_team, kind, detected_at, source) VALUES (8470004, 'Dmitri Volkov', 'EDM', 'TOR', 'roster change', '2026-12-14T00:00:00Z', 'nhl roster')")
      .run()
    news.verify()
    expect(news.list().find((n) => /Volkov/.test(String(n.title)))!.verification).toMatch(/Confirmed by the official NHL roster/)
    const inj = news.injuries()
    expect(inj.players[0]).toMatchObject({ id: 8470001, name: 'Aleksi Korhonen' })
    expect(inj.note).toMatch(/not an official/)
    h.db
      .prepare(
        "INSERT INTO hk_games (league, id, season, start, home, away, home_score, away_score, state, source, retrieved_at) VALUES ('NHL', '1', 20262027, '2026-12-13T01:00:00Z', 'TOR', 'EDM', 3, 2, 'final', 'nhl', 'x'), ('LIIGA', '2', 20262027, '2026-12-13T02:00:00Z', 'a', 'b', 1, 0, 'final', 'liiga', 'x')"
      )
      .run()
    const b = news.briefing()
    expect(b.results).toHaveLength(2)
    expect(b.news.map((n) => n.category)[0]).toBe('trade') // trades lead the news
    news.setPrefs({ leagues: ['NHL'], teams: [], players: [] })
    expect(news.briefing().results.map((g) => g.league)).toEqual(['NHL'])
  })
})

// ---------------------------------------------------------------- relationships and world
describe('hockey 3.0 — relationships and the world map', () => {
  it('finds teammates, the shortest teammate chain, club alumni and movement between countries', () => {
    const h = harness()
    const rel = new HockeyRelations({ db: h.db, global: h.g })
    P(h.db, 1, 'Alpha One', 'C', '2000-01-01', { birth_country: 'SWE' })
    P(h.db, 2, 'Bravo Two', 'C', '2000-01-01', { birth_country: 'CAN' })
    P(h.db, 3, 'Charlie Three', 'C', '2000-01-01', { birth_country: 'FIN' })
    S(h.db, 1, 20182019, 'SHL', 'Frölunda HC', 40, 5, 5)
    S(h.db, 2, 20182019, 'SHL', 'Frölunda HC', 40, 5, 5)
    S(h.db, 2, 20202021, 'NHL', 'Toronto Maple Leafs', 40, 5, 5)
    S(h.db, 3, 20202021, 'NHL', 'Toronto Maple Leafs', 40, 5, 5)
    S(h.db, 1, 20212022, 'NHL', 'Boston Bruins', 82, 20, 20)
    expect(
      rel
        .teammates(2)
        .teammates.map((t) => t.name)
        .sort()
    ).toEqual(['Alpha One', 'Charlie Three'])
    const p = rel.path(1, 3)
    expect(p.found).toBe(true)
    expect((p.chain as { toName: string }[]).map((c) => c.toName)).toEqual(['Bravo Two', 'Charlie Three'])
    expect((p.chain as { via: string }[])[0].via).toMatch(/Frölunda HC \(SHL 2018–19\)/)
    expect(rel.path(1, 999).found).toBe(false)
    const alumni = rel.clubAlumni('Frölunda HC')
    expect(alumni.summary).toMatchObject({ n: 2, reachedNhl: 2 })
    const w = rel.world()
    expect(w.countries.find((c) => c.code === 'SE')).toMatchObject({ players: 1, latlon: [59.33, 18.07] })
    expect(w.flows.find((f) => f.from === 'SE' && f.to === 'NA')?.n).toBe(2)
    expect(rel.country('SE').players.map((x) => x.name)).toEqual(['Alpha One'])
  })
})

// ---------------------------------------------------------------- coaching
describe('hockey 3.0 — game preparation, post-game and the coaching staff', () => {
  it('prepares a matchup from real team data and reads a finished game', async () => {
    const facts: string[] = []
    const h = harness({ complete: async (p) => (facts.push(p.prompt), JSON.stringify({ recommendations: ['Attack their penalty kill [F3]', 'Invented tendency'], risks: [], unknowns: 'lineups' })) })
    h.db.prepare("INSERT INTO hk_teams (abbrev, name, source, retrieved_at) VALUES ('TOR', 'Toronto Maple Leafs', 'nhl', 'x'), ('MTL', 'Montréal Canadiens', 'nhl', 'x')").run()
    h.db
      .prepare(
        "INSERT INTO hk_team_seasons (team, season, gp, w, l, otl, pts, gf, ga, pp_pct, pk_pct, shots_for_pg, shots_against_pg, source, retrieved_at) VALUES ('TOR', 20262027, 30, 20, 8, 2, 42, 100, 70, 0.28, 0.85, 33, 27, 'nhl', 'x'), ('MTL', 20262027, 30, 12, 15, 3, 27, 75, 95, 0.15, 0.74, 27, 33, 'nhl', 'x')"
      )
      .run()
    const c = new HockeyCoaching({
      db: h.db,
      base: h.hk,
      intel: h.intel,
      complete: async (p) => (facts.push(p.prompt), JSON.stringify({ recommendations: ['Attack their penalty kill [F3]', 'Invented tendency'], risks: [], unknowns: 'lineups' })),
      aiReady: () => true
    })
    const prep = await c.gamePrep('TOR', 'MTL')
    expect(prep.form.map((f) => f.result)).toEqual(['L', 'W'])
    expect(prep.h2h).toEqual(['2026-12-10: TOR 4–2 MTL'])
    expect(prep.facts.some((f) => /Power play: TOR 28.0%/.test(f.text))).toBe(true)
    const staff = await c.coachingStaff('TOR', 'MTL')
    expect(staff.staff).toHaveLength(5)
    expect(staff.staff[0].recommendations).toEqual(['Attack their penalty kill [F3]'])
    expect(staff.staff[0].removed).toBe(1)
    const pg = await c.postGame('2026020001')
    expect(pg).toMatchObject({ home: { abbrev: 'MTL', score: 2, sog: 25 }, away: { abbrev: 'TOR', score: 4 } })
    expect(pg.goals[0]).toMatchObject({ team: 'TOR', scorer: 'A. Korhonen', strength: 'power play' }) // situation 1541: TOR (away) 5 skaters vs 4
    expect(pg.shotsByPeriod).toEqual([
      { period: 1, home: 1, away: 0 },
      { period: 2, home: 0, away: 1 }
    ])
    expect(pg.goalies[0]).toMatchObject({ name: 'T. Goalie', saves: '23/25' })
  })
})

// ---------------------------------------------------------------- debate
describe('hockey 3.0 — the debate room', () => {
  it('runs independent positions, rebuttals and a moderator report that keeps the split', async () => {
    let n = 0
    const h = harness()
    P(h.db, 801, 'Rising Junior', 'R', '2007-06-01')
    S(h.db, 801, 20252026, 'OHL', 'Kingston', 60, 15, 20)
    S(h.db, 801, 20262027, 'OHL', 'Kingston', 30, 22, 25)
    const complete = async (p: { system: string }) => {
      n++
      if (/moderator/.test(p.system))
        return JSON.stringify({
          conclusion: 'Split: production says yes, missing viewing says wait.',
          confidence: 0.4,
          for: ['Scoring jump [E3]'],
          against: ['One league only [E2]', 'uncited'],
          missing: ['viewing'],
          disagreement: 'Statistician vs scouting record'
        })
      const yes = /Statistician/.test(p.system)
      return JSON.stringify({ position: yes ? 'yes' : 'uncertain', arguments: [yes ? 'Points per game rose [E3]' : 'No scouting on file [E1]', 'Uncited claim'], missing: 'viewing', changed: false })
    }
    const d = new HockeyDebate({ db: h.db, base: h.hk, intel: h.intel, scouting: h.sc, complete, aiReady: () => true })
    const id = await d.debate(801, 'Is he genuinely underrated?')
    const r = d.get(id) as Record<string, unknown> & { rounds: { round: number; arguments: string[] }[]; report: { tally: Record<string, number>; against: string[]; disagreement: string } }
    expect(n).toBe(11)
    expect(r.rounds.filter((x) => x.round === 1)).toHaveLength(5)
    expect(r.rounds.every((x) => x.arguments.every((a) => /\[E\d+\]/.test(a)))).toBe(true)
    expect(r.report.tally).toEqual({ yes: 1, no: 0, uncertain: 4 })
    expect(r.report.against).toEqual(['One league only [E2]'])
    expect(r.report.disagreement).toMatch(/Statistician/)
    expect(() => new HockeyDebate({ db: h.db, base: h.hk, intel: h.intel, scouting: h.sc }).start(801, 'Is he ready?')).toThrow(/AI provider/)
  })
})

// ---------------------------------------------------------------- front office
describe('hockey 3.0 — front office and team predictions', () => {
  it('plans a franchise hypothetically, refuses to guess cap space and keeps team predictions permanent', () => {
    const h = harness()
    const fo = new HockeyFrontOffice({ db: h.db, base: h.hk, intel: h.intel, draft: h.draft })
    h.db.prepare("INSERT INTO hk_teams (abbrev, name, source, retrieved_at) VALUES ('TOR', 'Toronto Maple Leafs', 'nhl', 'x')").run()
    h.db.prepare("INSERT INTO hk_standings (day, team, payload, source, retrieved_at) VALUES ('2026-12-13', 'TOR', ?, 'nhl', 'x')").run(JSON.stringify({ team: 'TOR', gp: 30, pts: 40, pointPct: 0.667 }))
    P(h.db, 1, 'Vet Scorer', 'C', '1994-01-01', { team: 'TOR' })
    S(h.db, 1, 20262027, 'NHL', 'Toronto Maple Leafs', 30, 15, 20, -1)
    h.db.prepare("INSERT INTO hk_contracts (player_id, cap_hit, years, source, entered_by, retrieved_at) VALUES (1, 9.5, 4, 'Team release', 'user', 'x')").run()
    P(h.db, 2, 'Kid Prospect', 'C', '2008-01-01', { is_prospect_of: 'TOR' })
    const f = fo.franchise('TOR')
    expect(f.label).toMatch(/HYPOTHETICAL/)
    expect(f.years).toHaveLength(5)
    expect(f.players[0]).toMatchObject({ name: 'Vet Scorer', age: 32 })
    expect(f.prospects[0].name).toBe('Kid Prospect')
    expect(f.method).toMatch(/ownership is assumed/)
    const cap = fo.capSheet('TOR')
    expect(cap.used).toBe(9.5)
    expect(cap.space).toBe(104 - 9.5)
    P(h.db, 3, 'No Contract', 'D', '1999-01-01', { team: 'TOR' })
    expect(fo.capSheet('TOR')).toMatchObject({ space: null, unknown: 1 })
    expect(fo.recordTeamPredictions()).toBe(1)
    expect(fo.recordTeamPredictions()).toBe(0) // once a month
    expect(() => h.db.prepare('UPDATE hk_team_predictions SET expected = 1').run()).toThrow(/permanent/)
    expect(() => h.db.prepare('DELETE FROM hk_team_predictions').run()).toThrow(/permanent/)
    h.db.prepare("INSERT INTO hk_team_seasons (team, season, gp, pts, source, retrieved_at) VALUES ('TOR', 20262027, 82, 101, 'nhl', 'x')").run()
    h.setClock(new Date('2027-07-02T00:00:00Z'))
    expect(fo.resolveTeams()).toBe(1)
    expect(fo.teamPredictions('TOR').verified).toBe(1)
  })
})

// ---------------------------------------------------------------- university
describe('hockey 3.0 — Hockey University', () => {
  it('has well-formed courses, hides answers until submitted, scores quizzes and tracks the path', () => {
    for (const l of ALL_LESSONS) {
      expect(l.quiz.length).toBeGreaterThanOrEqual(3)
      for (const q of l.quiz) expect(q.answer).toBeLessThan(q.options.length)
    }
    expect(new Set(ALL_LESSONS.map((l) => l.id)).size).toBe(ALL_LESSONS.length)
    expect(COURSES.length).toBeGreaterThanOrEqual(7)
    const h = harness()
    const u = new HockeyUniversity({ db: h.db, now: () => new Date('2026-12-13T12:00:00Z') })
    const first = u.overview().next!
    const lesson = u.lesson(first.id)
    expect(JSON.stringify(lesson.quiz)).not.toContain('"answer"')
    const correct = ALL_LESSONS.find((l) => l.id === first.id)!.quiz.map((q) => q.answer)
    expect(
      u.submit(
        first.id,
        correct.map((a) => (a + 1) % 2)
      )
    ).toMatchObject({ passed: false })
    const ok = u.submit(first.id, correct)
    expect(ok).toMatchObject({ score: 1, passed: true })
    expect(u.overview().completed).toBe(1)
    expect(u.overview().next!.id).not.toBe(first.id)
    expect(u.personalProgress().note).toMatch(/six logged games/)
  })
})

// ---------------------------------------------------------------- value, staff and availability
describe('hockey 3.1 — xGAR, coaches and lineup availability', () => {
  it('measures value above replacement component by component', () => {
    const h = harness()
    h.db.prepare("INSERT INTO hk_team_advanced (team, season, situation, data, source, retrieved_at) VALUES ('TOR', 20262027, '5on5', ?, 'moneypuck', 'x')").run(JSON.stringify({ icetime: 30 * 3600 }))
    // One strong forward, and 13+ depth forwards per team (one team here) defining replacement level.
    // Totals built from per-60 rates (team 5v5 time 1800 min; 5v5 is 80% of each player's minutes).
    const mk = (id: number, min: number, onF: number, onA: number, offF: number, offA: number, goals: number, ixg: number) => {
      const ev = min * 0.8
      P(h.db, id, `F${id}`, 'C', '1998-01-01', { team: 'TOR' })
      MP(h.db, id, 'moneypuck', 'all', { icetime: min * 60, I_F_goals: goals, I_F_xGoals: ixg, penaltiesDrawn: 3, penalties: 2 })
      MP(h.db, id, 'moneypuck', '5on5', { icetime: ev * 60, OnIce_F_xGoals: (onF * ev) / 60, OnIce_A_xGoals: (onA * ev) / 60, OffIce_F_xGoals: (offF * (1800 - ev)) / 60, OffIce_A_xGoals: (offA * (1800 - ev)) / 60 })
    }
    mk(1, 600, 3.6, 2.0, 2.4, 2.6, 15, 10)
    for (let i = 0; i < 15; i++) mk(100 + i, i < 12 ? 500 : 150, 2.4, 2.6, 2.5, 2.5, i < 12 ? 4 : 1, i < 12 ? 4.5 : 1.3)
    const v = h.intel.valueAboveReplacement()
    const top = v.rows[0]
    expect(top.id).toBe(1)
    expect(top.parts.evOffence).toBeGreaterThan(0)
    expect(top.parts.evDefence).toBeGreaterThan(0)
    expect(top.parts.finishing).toBeGreaterThan(4)
    expect(top.xwar).toBeCloseTo(top.xgar / 6)
    expect(v.method).toMatch(/not the proprietary/)
  })
  it('reads head coaches and scratches, detects a coaching change and reports availability', async () => {
    const h = harness()
    h.db.prepare("INSERT INTO hk_teams (abbrev, name, source, retrieved_at) VALUES ('TOR', 'Toronto Maple Leafs', 'nhl', 'x'), ('MTL', 'Montréal Canadiens', 'nhl', 'x')").run()
    P(h.db, 8470001, 'Aleksi Korhonen', 'C', '1999-05-04', { team: 'TOR' })
    h.db.prepare("INSERT INTO hk_games (league, id, season, start, home, away, home_score, away_score, state, source, retrieved_at) VALUES ('NHL', '2026020001', 20262027, '2026-12-10T00:00:00Z', 'MTL', 'TOR', 2, 4, 'final', 'nhl', 'x')").run()
    const c = new HockeyCoaching({ db: h.db, base: h.hk, intel: h.intel })
    // An earlier game with a different Toronto coach, already stored.
    h.db.prepare("INSERT INTO hk_staff (team, game_id, game_date, head_coach, source, retrieved_at) VALUES ('TOR', '2026010999', '2026-11-01', 'Old Coach', 'nhl game centre', 'x')").run()
    expect(await c.syncStaff()).toMatch(/1 game/)
    expect(c.staff('TOR')).toMatchObject({ headCoach: 'Craig Berube' })
    expect(c.staff('TOR').scratches).toEqual([{ player_id: 8470001, name: 'Aleksi Korhonen' }])
    expect(h.hk.findings(10).find((f) => f.kind === 'coaching')?.title).toMatch(/Craig Berube behind the bench \(previously Old Coach\)/)
    expect(c.availability(8470001)).toMatchObject({ scratched: true, gameDate: '2026-12-10' })
  })
})
