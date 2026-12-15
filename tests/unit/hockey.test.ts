// Hockey Intelligence: the pure analytics (metrics, era adjustment, NHLe projection, breakouts, team
// weaknesses, trade model, draft eligibility) and the service end to end against fixture NHL/MoneyPuck
// responses — sync, caching, roster-move detection, source disagreements, views, labelling and the
// separate personal data.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createRepos } from '../../src/main/db'
import { HockeyService } from '../../src/main/hockey/service'
import { parseCsv } from '../../src/main/hockey/providers'
import { breakout, draftAge, draftEligible, eraAdjust, evaluateTrade, METRICS, nextDraftYear, nhleFactor, onIceMetrics, per60, pickValue, prospectScore, seasonLabel, seasonOf, TACTICS, weaknesses, type TeamLine, type TradePlayer } from '@shared/hockey'
import { FIXTURE_ROSTER, hockeyFixture, LANDINGS } from './hockeyFixtures'

describe('hockey — seasons and the draft calendar', () => {
  it('maps dates to NHL seasons and the next draft', () => {
    expect(seasonOf(new Date('2026-12-13T12:00:00Z'))).toBe(20262027)
    expect(seasonOf(new Date('2027-03-01T12:00:00Z'))).toBe(20262027)
    expect(seasonOf(new Date('2027-09-20T12:00:00Z'))).toBe(20272028)
    expect(seasonLabel(20262027)).toBe('2026–27')
    expect(nextDraftYear(new Date('2026-12-13T12:00:00Z'))).toBe(2027)
  })
  it('applies the September 15 eligibility rule', () => {
    expect(draftEligible('2009-09-15', 2027)).toBe(true) // 18 on Sept 15, 2027
    expect(draftEligible('2009-09-16', 2027)).toBe(false) // turns 18 a day late
    expect(draftEligible('2006-06-01', 2027)).toBe(false) // 21 by Dec 31
    expect(draftEligible('2007-12-31', 2027)).toBe(true) // 20 on Dec 31: still eligible
    expect(draftEligible('not a date', 2027)).toBe(false)
    expect(draftAge('2009-03-15', 2027)).toBeCloseTo(18.5, 1)
  })
})

describe('hockey — analytics formulas', () => {
  it('computes Corsi, Fenwick, xG share, PDO and high-danger share from on-ice counts', () => {
    const m = onIceMetrics({ icetime: 3600, cf: 60, ca: 40, ff: 45, fa: 30, xgf: 3, xga: 1, gf: 3, ga: 1, sf: 30, sa: 25, hdf: 8, hda: 2 })
    expect(m.cfPct).toBeCloseTo(0.6)
    expect(m.ffPct).toBeCloseTo(0.6)
    expect(m.xgfPct).toBeCloseTo(0.75)
    expect(m.pdo).toBeCloseTo((3 / 30 + (1 - 1 / 25)) * 100)
    expect(m.hdcfPct).toBeCloseTo(0.8)
    expect(onIceMetrics({ icetime: 0, cf: 0, ca: 0, ff: 0, fa: 0, xgf: 0, xga: 0, gf: 0, ga: 0, sf: 0, sa: 0, hdf: 0, hda: 0 })).toEqual({ cfPct: null, ffPct: null, xgfPct: null, pdo: null, hdcfPct: null })
  })
  it('rates per 60 minutes and era-adjusts to 3.0 goals per team-game', () => {
    expect(per60(10, 300 * 60)).toBeCloseTo(2)
    expect(per60(5, 0)).toBeNull()
    expect(eraAdjust(100, 4.0)).toBeCloseTo(75) // high-scoring era deflated
    expect(eraAdjust(60, 2.5)).toBeCloseTo(72)
  })
  it('documents every metric, and labels GAR/WAR as JARVIS’s own approximation, not the proprietary models', () => {
    for (const id of ['cfPct', 'ffPct', 'xgfPct', 'pdo', 'p60', 'hdcfPct', 'ixG', 'ppPct', 'pkPct']) expect(METRICS.find((m) => m.id === id)?.formula, id).toBeTruthy()
    expect(METRICS.find((m) => m.id === 'gar')?.note).toMatch(/not the proprietary/)
  })
})

describe('hockey — prospect model', () => {
  it('translates league scoring with NHLe factors and rewards youth', () => {
    expect(nhleFactor('ohl')).toBe(0.14)
    expect(nhleFactor('Unknown League')).toBeNull()
    const young = prospectScore('2008-08-01', [{ season: 20252026, league: 'OHL', gp: 60, pts: 60 }])
    const old = prospectScore('2005-08-01', [{ season: 20252026, league: 'OHL', gp: 60, pts: 60 }])
    expect(young.nhle82).toBeCloseTo(0.14 * 82)
    expect(young.score!).toBeGreaterThan(old.score!)
    expect(young.explain).toMatch(/OHL.*× league factor 0.14/)
    expect(prospectScore(null, [{ season: 20252026, league: 'OHL', gp: 10, pts: 20 }]).score).toBeNull() // too few games
    expect(prospectScore(null, [{ season: 20252026, league: 'OHL', gp: 60, pts: 60 }], { OHL: 0.2 }).nhle82).toBeCloseTo(0.2 * 82)
  })
  it('flags breakouts only for real jumps on real samples, not drops to weaker leagues', () => {
    expect(breakout({ season: 20242025, league: 'OHL', gp: 60, pts: 30 }, { season: 20252026, league: 'OHL', gp: 60, pts: 60 })).toMatchObject({ breakout: true })
    expect(breakout({ season: 20242025, league: 'OHL', gp: 60, pts: 50 }, { season: 20252026, league: 'OHL', gp: 60, pts: 60 }).breakout).toBe(false)
    expect(breakout({ season: 20242025, league: 'OHL', gp: 60, pts: 30 }, { season: 20252026, league: 'OHL', gp: 10, pts: 20 }).breakout).toBe(false)
    expect(breakout({ season: 20242025, league: 'AHL', gp: 60, pts: 30 }, { season: 20252026, league: 'OHL', gp: 60, pts: 60 }).breakout).toBe(false)
  })
})

describe('hockey — teams and trades', () => {
  const line = (team: string, v: number): TeamLine => ({ team, gfpg: v, gapg: 4 - v, ppPct: v / 10, pkPct: 0.8, sfpg: 30, sapg: 30, xgfPct: null, cfPct: null, savePct: null })
  it('reports a team’s bottom-third areas, worst first', () => {
    const league = [line('A', 3.5), line('B', 3.0), line('C', 2.5)]
    const w = weaknesses(league[2], league)
    expect(w.map((x) => x.area)).toEqual(['Goals for per game', 'Goals against per game', 'Power play'])
    expect(w[0]).toMatchObject({ rank: 3, of: 3 })
    expect(weaknesses(league[0], league)).toEqual([])
  })
  const P = (o: Partial<TradePlayer>): TradePlayer => ({ id: 1, name: 'X', position: 'C', age: 26, gp: 70, pts: 50, toiSec: 70 * 1000, xgfPct: 0.5, savePct: null, capHit: 5, years: 3, ...o })
  it('values picks by slot and evaluates both sides with arguments and risks', () => {
    expect(pickValue({ year: 2027, round: 1, expectedOverall: 1 })).toBeGreaterThan(pickValue({ year: 2027, round: 1, expectedOverall: 30 }))
    expect(pickValue({ year: 2027, round: 3, expectedOverall: null })).toBeLessThan(pickValue({ year: 2027, round: 1, expectedOverall: null }))
    const ev = evaluateTrade({ team: 'TOR', players: [P({ name: 'Star', pts: 80, age: 33, capHit: 9 })], picks: [] }, { team: 'MTL', players: [P({ id: 2, name: 'Kid', pts: 30, age: 21, capHit: null, gp: 15 })], picks: [{ year: 2027, round: 1, expectedOverall: 5 }] })
    expect(ev.sides).toHaveLength(2)
    expect(ev.risks.join(' ')).toMatch(/Kid: contract unknown/)
    expect(ev.risks.join(' ')).toMatch(/Kid: only 15 NHL games/)
    expect(ev.risks.join(' ')).toMatch(/Star: age 33/)
    expect(ev.risks.join(' ')).toMatch(/Draft picks are uncertain/)
    expect(ev.forA.join(' ')).toMatch(/younger players \(Kid\)/)
    expect(ev.sides[1].capOut).toBeNull() // unknown contract → unknown cap, never assumed
    expect(ev.verdict).toBeTruthy()
  })
  it('ships complete tactics with diagrams inside the rink', () => {
    expect(TACTICS.length).toBeGreaterThanOrEqual(10)
    for (const t of TACTICS) {
      expect(t.how.length && t.strengths.length && t.weaknesses.length, t.id).toBeTruthy()
      for (const p of t.diagram.players) expect(p.x >= 0 && p.x <= 200 && p.y >= 0 && p.y <= 85, `${t.id}/${p.id}`).toBe(true)
    }
  })
  it('parses MoneyPuck CSV', () => {
    expect(parseCsv('a,b\n1,2\n3,4\n')).toEqual([
      { a: '1', b: '2' },
      { a: '3', b: '4' }
    ])
  })
})

// ---------------------------------------------------------------- service, end to end on fixtures
function harness(o: { landings?: Record<number, unknown>; roster?: (t: string) => unknown; failMoneyPuck?: boolean; skaters?: number; rankingsYear?: number } = {}) {
  const repos = createRepos(join(mkdtempSync(join(tmpdir(), 'jarvis-hockey-')), 'db.sqlite'))
  const db = repos.db.$raw
  const calls: string[] = []
  let clock = new Date('2026-12-13T12:00:00Z')
  const notes: string[] = []
  let changed = 0
  const fetch = async (url: string) => {
    calls.push(url)
    const u = new URL(url)
    const kind = u.hostname === 'api-web.nhle.com' ? 'web' : u.hostname === 'api.nhle.com' ? 'stats' : 'moneypuck'
    if (kind === 'moneypuck' && o.failMoneyPuck) return new Response('down', { status: 503 })
    const path = kind === 'web' ? u.pathname.replace(/^\/v1\//, '') + u.search : kind === 'stats' ? u.pathname.replace(/^\/stats\/rest\/en\//, '') + u.search : u.pathname.replace(/^\/moneypuck\/playerData\/seasonSummary\//, '')
    const f = hockeyFixture(kind, decodeURIComponent(path), { landings: o.landings, roster: o.roster, skaters: o.skaters, rankingsYear: o.rankingsYear })
    return f ? new Response(f.body, { status: 200, headers: { 'content-type': f.type } }) : new Response('not found', { status: 404 })
  }
  const hk = new HockeyService({ db, fetch: fetch as never, now: () => clock, minGapMs: 0, notify: (t, b) => notes.push(`${t}: ${b}`), changed: () => changed++ })
  return { hk, db, calls, notes, changed: () => changed, setClock: (d: Date) => (clock = d) }
}

describe('hockey — service', () => {
  it('runs a full research cycle from the sources and records provenance', async () => {
    const h = harness()
    const out = await h.hk.cycle({ force: true, profiles: 10 })
    expect(out).toMatch(/standings \(4 teams, 2026-12-13\)/)
    expect(out).toMatch(/season stats \(5 skaters, 1 goalies, 4 teams\)/)
    expect(out).toMatch(/rosters \(6 players\)/)
    expect(out).toMatch(/prospects \(3 in NHL organisations\)/)
    expect(out).toMatch(/draft \(3 ranked for 2027/)
    expect(out).toMatch(/MoneyPuck/)
    expect(out).toMatch(/news skipped \(no web-search key\)/)
    const c = h.hk.counts()
    expect(c).toMatchObject({ teams: 4, prospects: 3, ranked: 3, picks: 1 })
    expect(c.profiles).toBeGreaterThanOrEqual(5) // the five fixture landings; others 404 and stay unprofiled
    // Every stored row carries its source and retrieval time.
    for (const t of ['hk_players', 'hk_player_seasons', 'hk_standings', 'hk_draft_rankings', 'hk_advanced']) {
      const bad = (h.db.prepare(`SELECT count(*) AS n FROM ${t} WHERE source IS NULL OR source = '' OR retrieved_at IS NULL`).get() as { n: number }).n
      expect(bad, t).toBe(0)
    }
    const src = h.hk.sources()
    expect(src.find((s) => s.id === 'nhl')).toMatchObject({ status: 'ok' })
    expect(src.find((s) => s.id === 'moneypuck')).toMatchObject({ status: 'ok' })
    expect(src.find((s) => s.id === 'eliteprospects')).toMatchObject({ status: 'not configured', connected: false })
    expect(src.find((s) => s.id === 'puckpedia')).toMatchObject({ status: 'not configured', connected: false })
    expect(h.changed()).toBeGreaterThan(0)
  })

  it('retries profiles the source does not have weekly, not every cycle', async () => {
    const h = harness()
    await h.hk.cycle({ force: true, profiles: 40 })
    const landings = () => h.calls.filter((u) => u.includes('/landing')).length
    const first = landings()
    h.setClock(new Date('2026-12-13T15:30:00Z'))
    await h.hk.cycle({ profiles: 40 })
    expect(landings()).toBe(first) // the 404s are not retried yet; the found ones are fresh
    h.setClock(new Date('2026-12-21T12:00:00Z'))
    await h.hk.cycle({ profiles: 40 })
    expect(landings()).toBeGreaterThan(first)
  })

  it('caches responses and only re-runs what is due', async () => {
    const h = harness()
    await h.hk.cycle({ force: true, profiles: 0 })
    const n = h.calls.length
    await h.hk.cycle({ profiles: 0 }) // nothing due a moment later
    expect(h.calls.length).toBe(n)
    h.setClock(new Date('2026-12-13T16:00:00Z')) // 4 h later: standings due, but its response is still cached (1 h TTL passed → refetch)
    await h.hk.cycle({ profiles: 0 })
    expect(h.calls.slice(n).some((u) => u.endsWith('standings/now'))).toBe(true)
    expect(h.calls.slice(n).some((u) => u.includes('/roster/'))).toBe(false) // rosters: daily
  })

  it('survives a source outage and records it', async () => {
    const h = harness({ failMoneyPuck: true })
    const out = await h.hk.cycle({ force: true, profiles: 0 })
    expect(out).toMatch(/moneypuck failed: moneypuck returned HTTP 503/)
    expect(out).toMatch(/standings \(4 teams/)
    expect(h.hk.sources().find((s) => s.id === 'moneypuck')).toMatchObject({ status: 'error', lastError: 'HTTP 503' })
  })

  it('detects roster moves, clears departed players and notifies only for followed players', async () => {
    let moved = false
    const roster = (team: string) => {
      const r = FIXTURE_ROSTER(team) as { forwards: { id: number }[] }
      if (!moved) return r
      if (team === 'TOR') return { ...r, forwards: r.forwards.filter((p) => p.id !== 8470001) }
      if (team === 'VAN') return { ...r, forwards: [...r.forwards, (FIXTURE_ROSTER('TOR') as { forwards: { id: number }[] }).forwards.find((p) => p.id === 8470001)] }
      if (team === 'MTL') return { ...r, forwards: [] } // Thibault sent down
      return r
    }
    const h = harness({ roster })
    await h.hk.cycle({ force: true, profiles: 0 })
    h.hk.follow('player', '8470001', true)
    moved = true
    h.setClock(new Date('2026-12-14T13:00:00Z'))
    await h.hk.cycle({ force: true, profiles: 0 })
    const tx = h.hk.transactions()
    expect(tx).toHaveLength(1)
    expect(tx[0]).toMatchObject({ player_id: 8470001, from_team: 'TOR', to_team: 'VAN' })
    expect(h.hk.findings().find((f) => f.kind === 'transaction')).toMatchObject({ importance: 3 })
    expect(h.notes.join()).toMatch(/Aleksi Korhonen: TOR → VAN/)
    expect((h.db.prepare('SELECT team FROM hk_players WHERE id = 8470003').get() as { team: string | null }).team).toBeNull()
    // A third cycle with the same rosters records nothing new (no daily repeats from the stats feed).
    h.setClock(new Date('2026-12-15T13:00:00Z'))
    await h.hk.cycle({ force: true, profiles: 0 })
    expect(h.hk.transactions()).toHaveLength(1)
  })

  it('reconciles NHL and MoneyPuck and keeps the official figure', async () => {
    const h = harness()
    await h.hk.cycle({ force: true, profiles: 0 })
    const f = h.hk.findings().filter((x) => x.kind === 'conflict')
    expect(f).toHaveLength(1)
    expect(f[0].detail).toMatch(/NHL official: 21; MoneyPuck: 18/)
    expect(f[0].detail).toMatch(/uses the NHL figure/)
  })

  it('builds a player profile with career, advanced metrics, labelled notes and sources', async () => {
    const h = harness()
    await h.hk.cycle({ force: true, profiles: 0 })
    const p = await h.hk.player(8470001)
    expect(p.player).toMatchObject({ full_name: 'Aleksi Korhonen', draft_overall: 9, birth_city: 'Kingston' })
    expect(p.seasons.map((s) => s.league)).toEqual(['Liiga', 'NHL', 'NHL', 'NHL'])
    expect(p.current).toMatchObject({ g: 18, a: 25, pts: 43 })
    const adv = p.advanced.find((a) => a.situation === '5on5')!
    expect(adv.cfPct).toBeCloseTo(480 / 880)
    expect(adv.p60).toBeCloseTo((30 / 450) * 60)
    expect(p.sources.map((s) => s.source)).toEqual(['NHL', 'MoneyPuck.com'])
    expect(() => h.hk.addNote({ playerId: 8470001, kind: 'external', title: 'Report', body: 'Strong on the wall.', source: ' ' })).toThrow(/source/)
    h.hk.addNote({ playerId: 8470001, kind: 'external', title: 'Report', body: 'Strong on the wall.', source: 'The Hockey News' })
    expect((await h.hk.player(8470001)).notes.external[0]).toMatchObject({ source: 'The Hockey News', kind: 'external' })
    expect(() => h.hk.addContract({ playerId: 8470001, capHit: 8.5, years: 6, source: '' })).toThrow(/source/)
    h.hk.addContract({ playerId: 8470001, capHit: 8.5, years: 6, source: 'Team announcement' })
    expect((await h.hk.player(8470001)).contracts[0]).toMatchObject({ cap_hit: 8.5, entered_by: 'user' })
    await expect(h.hk.player(1234567)).rejects.toThrow(/No player 1234567/)
  })

  it('ranks prospects with flags, filters and the method stated', async () => {
    const h = harness()
    await h.hk.cycle({ force: true, profiles: 10 })
    const p = h.hk.prospects()
    expect(p.total).toBe(3)
    expect(p.method).toMatch(/not a scouting opinion/)
    const by = Object.fromEntries(p.rows.map((r) => [r.name, r]))
    expect(by['Gavin Pelletier']).toMatchObject({ breakout: true, flag: 'sleeper' })
    expect(by['Henrik Sundqvist']).toMatchObject({ flag: 'overrated' })
    expect(h.hk.prospects({ position: 'D' }).rows.map((r) => r.name)).toEqual(['Henrik Sundqvist'])
    expect(h.hk.prospects({ league: 'ncaa' }).rows.map((r) => r.name)).toEqual(['Isaac Nakamura'])
    expect(h.hk.prospects({ flag: 'breakout' }).rows.map((r) => r.name)).toEqual(['Gavin Pelletier'])
  })

  it('withholds prospect flags until most prospects are profiled', async () => {
    const h = harness()
    await h.hk.cycle({ force: true, profiles: 0 })
    await h.hk.player(8490001) // one of three prospects profiled
    const p = h.hk.prospects()
    expect(p).toMatchObject({ total: 1, flagsReady: false })
    expect(p.rows.every((r) => !r.flag)).toBe(true)
    expect(p.rows[0].breakout).toBe(true) // a statistical fact about the player, shown regardless
  })

  it('builds the draft centre: Central Scouting lists, a labelled mock, and past classes matched to players', async () => {
    const h = harness()
    await h.hk.cycle({ force: true, profiles: 10 })
    const d = h.hk.draft()
    expect(d.year).toBe(2027)
    expect(Object.keys(d.lists).sort()).toEqual(['international-skater', 'north-american-skater'])
    expect(d.lists['north-american-skater'][0]).toMatchObject({ name: 'Jacob Ouellette', eligible: true })
    expect(d.mock[0].team).toBe('MTL') // worst record picks first (no lottery)
    expect(d.mock[0].prospect?.name).toBe('Jacob Ouellette')
    expect(d.method).toMatch(/lottery is not simulated/)
    const cls = h.hk.draftClass(2017)
    expect(cls.picks[0]).toMatchObject({ name: 'Aleksi Korhonen', player_id: 8470001, nhlGp: 182, nhlPts: 169 })
    expect(h.hk.search('Korhonen').picks[0]).toMatchObject({ playerId: 8470001 })
  })

  it('pages the stats API (100 rows per request) until every skater is loaded', async () => {
    const h = harness({ skaters: 257 })
    const out = await h.hk.cycle({ force: true, profiles: 0 })
    expect(out).toMatch(/season stats \(257 skaters/)
    expect(h.calls.filter((u) => u.includes('skater/summary')).map((u) => new URL(u).searchParams.get('start'))).toEqual(['0', '100', '200'])
    expect((h.db.prepare("SELECT count(*) AS n FROM hk_player_seasons WHERE seq = -1 AND league = 'NHL'").get() as { n: number }).n).toBe(258) // + the goalie
  })

  it('falls back to Central Scouting’s latest lists, says so, and makes no mock for a past draft', async () => {
    const h = harness({ rankingsYear: 2026 })
    const out = await h.hk.cycle({ force: true, profiles: 0 })
    expect(out).toMatch(/draft \(3 ranked for 2026 — Central Scouting has not published 2027 rankings yet/)
    const d = h.hk.draft()
    expect(d).toMatchObject({ year: 2026, upcoming: 2027, mock: [] })
    expect(d.notice).toMatch(/not published rankings for the 2027 draft yet.*2026 draft, which has taken place/)
    expect(Object.keys(d.lists)).toContain('north-american-skater')
  })

  it('serves standings, teams with weaknesses, analytics leaders and comparisons', async () => {
    const h = harness()
    await h.hk.cycle({ force: true, profiles: 10 })
    const s = h.hk.standings()
    expect(s.rows[0].team).toBe('TOR')
    expect(s.stale).toBe(false)
    const mtl = h.hk.team('MTL')
    expect(mtl.weaknesses.map((w) => w.area)).toContain('Goals for per game')
    expect(mtl.method).toMatch(/not a diagnosis/)
    const a = h.hk.analytics('cfPct')
    expect(a.rows.map((r) => r.name)).not.toContain('Erik Lindqvist') // under 200 minutes
    expect(a.rows[0].value).toBeGreaterThanOrEqual(a.rows[a.rows.length - 1].value!)
    expect(a.metric?.formula).toMatch(/CF ÷/)
    expect(h.hk.analytics('xgfPct', { position: 'D' }).rows.map((r) => r.name)).toEqual(['Brody MacLeod'])
    const cmp = await h.hk.compare([8470001, 8470004])
    expect(cmp.rows.map((r) => r.nhl.pts)).toEqual([37 + 89 + 43, 88 + 51])
    const era = await h.hk.compare([8470001, 8470004], { eraAdjust: true })
    expect(era.rows[0].adjustedPpg).not.toBeNull()
    expect(era.method).toMatch(/approximation/)
  })

  it('evaluates a trade from stored data without inventing contracts', async () => {
    const h = harness()
    await h.hk.cycle({ force: true, profiles: 10 })
    const t = await h.hk.trade({ team: 'TOR', players: [{ id: 8470001, name: '', position: '', age: null, gp: 0, pts: 0, toiSec: 0, xgfPct: null, savePct: null, capHit: null, years: null }], picks: [] }, { team: 'EDM', players: [], picks: [{ year: 2027, round: 1, expectedOverall: null }] }, { narrative: true })
    expect(t.sides[0].items[0].label).toBe('Aleksi Korhonen')
    expect(t.risks.join(' ')).toMatch(/Aleksi Korhonen: contract unknown/)
    expect(t.narrative).toBeNull() // no AI configured → no narrative, nothing pretended
    expect(t.sides[1].items[0].detail).toMatch(/expected around #/) // EDM's 2027 first from the standings order
  })

  it('history and news say plainly when web research is unavailable', async () => {
    const h = harness()
    await h.hk.cycle({ force: true, profiles: 0 })
    const r = await h.hk.history('Maple Leafs 1967')
    expect(r.web).toEqual([])
    expect(r.note).toMatch(/needs a Tavily key/)
  })

  it('keeps personal hockey separate and private to its own tables', () => {
    const h = harness()
    expect(h.hk.personalContext()).toBeNull()
    h.hk.saveMe({ team: 'Kingston Jr. Gaels', league: 'U18 AAA', position: 'D', shoots: 'L', style: 'puck-moving', equipment: '', about: '' })
    h.hk.addGame({ date: '2026-12-10', opponent: 'Brockville', goals: 1, assists: 2, shots: 4 })
    const gid = h.hk.addGoal('skating', 'Tighter crossovers on the retrieval')
    h.hk.setGoal(gid, 'done')
    h.hk.addGoal('shooting', 'Get shots through from the point')
    const m = h.hk.me()
    expect(m.totals).toMatchObject({ gp: 1, g: 1, a: 2 })
    expect(h.hk.personalContext()).toMatch(/position D.*1 game\(s\) logged \(1 G, 2 A\).*shooting: Get shots through/)
    expect(h.hk.personalContext()).not.toMatch(/crossovers/) // done goals are not "active"
    // Personal tables are hk_me_*; nothing personal leaks into the public player tables.
    expect((h.db.prepare("SELECT count(*) AS n FROM hk_players WHERE full_name LIKE '%Gaels%' OR team LIKE '%Gaels%'").get() as { n: number }).n).toBe(0)
    h.hk.saveReport({ videoId: 3, title: 'Footage review', observed: ['0:12 retrieval'], judgments: ['head down'], drills: ['shoulder checks'], by: 'AI-written' })
    expect(JSON.parse(String(h.hk.me().reports[0].observed))).toEqual(['0:12 retrieval'])
  })

  it('a profile that drops off the fixtures keeps its last known data', async () => {
    const h = harness()
    await h.hk.cycle({ force: true, profiles: 10 })
    const h2 = harness({ landings: { ...LANDINGS, 8470001: undefined } })
    await h2.hk.cycle({ force: true, profiles: 0 })
    await expect(h2.hk.player(8470001)).resolves.toMatchObject({ player: { full_name: 'Aleksi Korhonen' } }) // known from the stats feed; profile fetch failing is not fatal
  })
})
