// Hockey fixtures in the shapes the NHL public endpoints and MoneyPuck's season files return (trimmed to
// the fields JARVIS reads). Served by a fake fetch in unit tests and by a local HTTP server in e2e tests.
// Fictional players; real team abbreviations. Clock: 13 Dec 2026 → season 20262027, next draft 2027.

const TEAMS = [
  { abbrev: 'TOR', name: 'Toronto Maple Leafs', conf: 'Eastern', div: 'Atlantic', gp: 30, w: 19, l: 8, otl: 3, gf: 105, ga: 82, pp: 0.27, pk: 0.84, sf: 33.1, sa: 27.0 },
  { abbrev: 'MTL', name: 'Montréal Canadiens', conf: 'Eastern', div: 'Atlantic', gp: 30, w: 12, l: 15, otl: 3, gf: 80, ga: 101, pp: 0.17, pk: 0.76, sf: 26.2, sa: 32.4 },
  { abbrev: 'EDM', name: 'Edmonton Oilers', conf: 'Western', div: 'Pacific', gp: 31, w: 18, l: 10, otl: 3, gf: 110, ga: 90, pp: 0.3, pk: 0.8, sf: 32.0, sa: 28.5 },
  { abbrev: 'VAN', name: 'Vancouver Canucks', conf: 'Western', div: 'Pacific', gp: 30, w: 14, l: 13, otl: 3, gf: 88, ga: 92, pp: 0.21, pk: 0.79, sf: 28.0, sa: 29.9 }
]

const SKATERS = [
  { id: 8470001, first: 'Aleksi', last: 'Korhonen', pos: 'C', shoots: 'L', team: 'TOR', gp: 30, g: 18, a: 25, pm: 12, toi: 1260 },
  { id: 8470002, first: 'Brody', last: 'MacLeod', pos: 'D', shoots: 'R', team: 'TOR', gp: 30, g: 4, a: 15, pm: 6, toi: 1380 },
  { id: 8470003, first: 'Cédric', last: 'Thibault', pos: 'L', shoots: 'L', team: 'MTL', gp: 30, g: 9, a: 8, pm: -9, toi: 1020 },
  { id: 8470004, first: 'Dmitri', last: 'Volkov', pos: 'R', shoots: 'R', team: 'EDM', gp: 31, g: 21, a: 30, pm: 15, toi: 1290 },
  { id: 8470005, first: 'Erik', last: 'Lindqvist', pos: 'C', shoots: 'L', team: 'VAN', gp: 30, g: 11, a: 13, pm: -2, toi: 1110 }
]
const GOALIES = [{ id: 8470100, first: 'Finn', last: 'Halvorsen', team: 'TOR', gp: 22, w: 15, l: 5, gaa: 2.41, sv: 0.917, so: 2 }]

// Prospects (not on rosters). Profiles hold their junior/college careers.
const PROSPECTS: Record<string, { id: number; first: string; last: string; pos: string; shoots: string; birth: string }[]> = {
  TOR: [{ id: 8490001, first: 'Gavin', last: 'Pelletier', pos: 'C', shoots: 'L', birth: '2007-03-02' }],
  MTL: [{ id: 8490002, first: 'Henrik', last: 'Sundqvist', pos: 'D', shoots: 'L', birth: '2006-11-20' }],
  EDM: [],
  VAN: [{ id: 8490003, first: 'Isaac', last: 'Nakamura', pos: 'R', shoots: 'R', birth: '2007-08-15' }]
}

const landing = (o: { id: number; first: string; last: string; pos: string; shoots: string; birth: string; team: string | null; draft?: [number, string, number, number]; seasons: [number, string, string, number, number, number][] }) => ({
  playerId: o.id,
  firstName: { default: o.first },
  lastName: { default: o.last },
  position: o.pos,
  shootsCatches: o.shoots,
  heightInInches: 73,
  weightInPounds: 190,
  birthDate: o.birth,
  birthCity: { default: 'Kingston' },
  birthCountry: 'CAN',
  currentTeamAbbrev: o.team ?? undefined,
  sweaterNumber: 17,
  headshot: '',
  isActive: true,
  draftDetails: o.draft ? { year: o.draft[0], teamAbbrev: o.draft[1], round: o.draft[2], overallPick: o.draft[3] } : undefined,
  seasonTotals: o.seasons.map(([season, league, team, gp, g, a]) => ({ season, leagueAbbrev: league, teamName: { default: team }, gameTypeId: 2, sequence: 1, gamesPlayed: gp, goals: g, assists: a, points: g + a, plusMinus: 0, avgToi: league === 'NHL' ? '20:30' : undefined }))
})

export const LANDINGS: Record<number, unknown> = {
  8470001: landing({ id: 8470001, first: 'Aleksi', last: 'Korhonen', pos: 'C', shoots: 'L', birth: '1999-05-04', team: 'TOR', draft: [2017, 'TOR', 1, 9], seasons: [[20172018, 'Liiga', 'Tappara', 50, 14, 20], [20182019, 'NHL', 'Toronto Maple Leafs', 70, 15, 22], [20252026, 'NHL', 'Toronto Maple Leafs', 82, 38, 51], [20262027, 'NHL', 'Toronto Maple Leafs', 30, 18, 25]] }),
  8470004: landing({ id: 8470004, first: 'Dmitri', last: 'Volkov', pos: 'R', shoots: 'R', birth: '1993-01-10', team: 'EDM', draft: [2011, 'EDM', 2, 40], seasons: [[20252026, 'NHL', 'Edmonton Oilers', 80, 40, 48], [20262027, 'NHL', 'Edmonton Oilers', 31, 21, 30]] }),
  // OHL scorer whose production jumped: a breakout and a sleeper (drafted late).
  8490001: landing({ id: 8490001, first: 'Gavin', last: 'Pelletier', pos: 'C', shoots: 'L', birth: '2007-03-02', team: null, draft: [2025, 'TOR', 5, 150], seasons: [[20242025, 'OHL', 'Kingston Frontenacs', 60, 15, 20], [20252026, 'OHL', 'Kingston Frontenacs', 64, 41, 52]] }),
  // A first-rounder with modest numbers.
  8490002: landing({ id: 8490002, first: 'Henrik', last: 'Sundqvist', pos: 'D', shoots: 'L', birth: '2006-11-20', team: null, draft: [2025, 'MTL', 1, 12], seasons: [[20242025, 'J20 Nationell', 'Frölunda HC J20', 40, 5, 10], [20252026, 'SHL', 'Frölunda HC', 44, 2, 6]] }),
  8490003: landing({ id: 8490003, first: 'Isaac', last: 'Nakamura', pos: 'R', shoots: 'R', birth: '2007-08-15', team: null, draft: [2025, 'VAN', 3, 80], seasons: [[20252026, 'NCAA', 'Boston University', 36, 18, 22]] })
}

const standings = () => ({
  wildCardIndicator: true,
  standings: TEAMS.map((t) => ({ date: '2026-12-13', teamAbbrev: { default: t.abbrev }, teamName: { default: t.name }, conferenceName: t.conf, divisionName: t.div, teamLogo: '', gamesPlayed: t.gp, wins: t.w, losses: t.l, otLosses: t.otl, points: t.w * 2 + t.otl, goalFor: t.gf, goalAgainst: t.ga, pointPctg: (t.w * 2 + t.otl) / (t.gp * 2), l10Wins: 6, l10Losses: 3, l10OtLosses: 1, streakCode: 'W', streakCount: 2 }))
})

const skaterSummary = () => ({ data: SKATERS.map((s) => ({ playerId: s.id, skaterFullName: `${s.first} ${s.last}`, lastName: s.last, positionCode: s.pos, shootsCatches: s.shoots, teamAbbrevs: s.team, gamesPlayed: s.gp, goals: s.g, assists: s.a, points: s.g + s.a, plusMinus: s.pm, penaltyMinutes: 6, shots: s.g * 7, shootingPct: 1 / 7, timeOnIcePerGame: s.toi, ppGoals: 2, ppPoints: 6, shGoals: 0 })), total: SKATERS.length })
const goalieSummary = () => ({ data: GOALIES.map((g) => ({ playerId: g.id, goalieFullName: `${g.first} ${g.last}`, lastName: g.last, shootsCatches: 'L', teamAbbrevs: g.team, gamesPlayed: g.gp, wins: g.w, losses: g.l, goalsAgainstAverage: g.gaa, savePct: g.sv, shutouts: g.so, timeOnIce: g.gp * 3600, goals: 0, assists: 1, points: 1 })), total: GOALIES.length })
const teamSummary = () => ({ data: TEAMS.map((t) => ({ teamFullName: t.name, gamesPlayed: t.gp, wins: t.w, losses: t.l, otLosses: t.otl, points: t.w * 2 + t.otl, goalsFor: t.gf, goalsAgainst: t.ga, powerPlayPct: t.pp, penaltyKillPct: t.pk, shotsForPerGame: t.sf, shotsAgainstPerGame: t.sa, faceoffWinPct: 0.5 })) })

const roster = (team: string) => {
  const ps = [...SKATERS.filter((s) => s.team === team), ...GOALIES.filter((g) => g.team === team).map((g) => ({ ...g, pos: 'G', shoots: 'L' }))]
  const m = (p: { id: number; first: string; last: string; pos: string; shoots: string }) => ({ id: p.id, firstName: { default: p.first }, lastName: { default: p.last }, positionCode: p.pos, shootsCatches: p.shoots, sweaterNumber: 10, heightInInches: 72, weightInPounds: 195, birthDate: '1998-01-01', birthCountry: 'CAN', headshot: '' })
  return { forwards: ps.filter((p) => ['C', 'L', 'R'].includes(p.pos)).map(m), defensemen: ps.filter((p) => p.pos === 'D').map(m), goalies: ps.filter((p) => p.pos === 'G').map(m) }
}
const prospects = (team: string) => {
  const ps = PROSPECTS[team] ?? []
  const m = (p: (typeof ps)[number]) => ({ id: p.id, firstName: { default: p.first }, lastName: { default: p.last }, positionCode: p.pos, shootsCatches: p.shoots, birthDate: p.birth, birthCountry: 'CAN' })
  return { forwards: ps.filter((p) => p.pos !== 'D' && p.pos !== 'G').map(m), defensemen: ps.filter((p) => p.pos === 'D').map(m), goalies: [] }
}

const CAT = ['north-american-skater', 'international-skater', 'north-american-goalie', 'international-goalie']
const rankings = (cat: string, year = 2027) => ({
  draftYear: year,
  categoryKey: cat,
  rankings:
    cat === 'north-american-skater'
      ? [
          { firstName: 'Jacob', lastName: 'Ouellette', positionCode: 'C', shootsCatches: 'L', heightInInches: 74, weightInPounds: 185, birthDate: '2009-02-11', birthCountry: 'CAN', lastAmateurClub: 'Saginaw', lastAmateurLeague: 'OHL', midtermRank: 1, finalRank: null },
          { firstName: 'Kyle', lastName: 'Brennan', positionCode: 'D', shootsCatches: 'R', heightInInches: 75, weightInPounds: 200, birthDate: '2009-06-30', birthCountry: 'USA', lastAmateurClub: 'USNTDP', lastAmateurLeague: 'USHL', midtermRank: 2, finalRank: null }
        ]
      : cat === 'international-skater'
        ? [{ firstName: 'Lauri', lastName: 'Mäkinen', positionCode: 'R', shootsCatches: 'R', heightInInches: 71, weightInPounds: 175, birthDate: '2009-04-04', birthCountry: 'FIN', lastAmateurClub: 'HIFK', lastAmateurLeague: 'Liiga', midtermRank: 1, finalRank: null }]
        : []
})
const picks = (year: number) => ({ picks: year === 2017 ? [{ round: 1, overallPick: 9, teamAbbrev: 'TOR', firstName: { default: 'Aleksi' }, lastName: { default: 'Korhonen' }, positionCode: 'C', countryCode: 'FIN', amateurClubName: 'Tappara', amateurLeague: 'Liiga' }] : [] })

// MoneyPuck season files (subset of columns, same names).
const MP_SK_HEAD = 'playerId,season,name,team,position,situation,games_played,icetime,I_F_xGoals,I_F_shotsOnGoal,I_F_points,I_F_goals,I_F_highDangerShots,OnIce_F_xGoals,OnIce_A_xGoals,OnIce_F_shotAttempts,OnIce_A_shotAttempts,OnIce_F_unblockedShotAttempts,OnIce_A_unblockedShotAttempts,OnIce_F_goals,OnIce_A_goals,OnIce_F_shotsOnGoal,OnIce_A_shotsOnGoal,OnIce_F_highDangerShots,OnIce_A_highDangerShots'
const mpRow = (id: number, sit: string, toiMin: number, goals: number, pts: number, cf: number, ca: number, xgf: number, xga: number) => [id, 2026, 'x', 'TOR', 'C', sit, 30, toiMin * 60, goals * 0.9, goals * 6, pts, goals, 10, xgf, xga, cf, ca, cf * 0.75, ca * 0.75, xgf * 1.1, xga * 0.95, cf * 0.5, ca * 0.5, 30, 20].join(',')
export const MP_SKATERS = [
  MP_SK_HEAD,
  mpRow(8470001, '5on5', 450, 12, 30, 480, 400, 22, 17),
  mpRow(8470001, 'all', 630, 18, 43, 600, 500, 30, 24),
  mpRow(8470002, '5on5', 520, 3, 14, 450, 430, 18, 18),
  mpRow(8470003, '5on5', 380, 7, 13, 300, 380, 12, 17),
  // NHL says 21 goals; MoneyPuck 'all' says 18 → a recorded source disagreement.
  mpRow(8470004, '5on5', 470, 14, 36, 520, 410, 25, 18),
  mpRow(8470004, 'all', 660, 18, 51, 640, 520, 33, 25),
  mpRow(8470005, '5on5', 120, 4, 9, 100, 110, 5, 6), // under the 200-minute minimum
  mpRow(8470005, '5on4', 60, 2, 5, 60, 10, 4, 1)
].join('\n')
export const MP_TEAMS = ['team,season,name,team,position,situation,games_played,xGoalsPercentage,corsiPercentage,fenwickPercentage,xGoalsFor,xGoalsAgainst,goalsFor,goalsAgainst,shotsOnGoalFor,shotsOnGoalAgainst,highDangerShotsFor,highDangerShotsAgainst', 'TOR,2026,TOR,TOR,Team Level,5on5,30,0.56,0.55,0.55,60,47,62,50,800,700,90,70', 'MTL,2026,MTL,MTL,Team Level,5on5,30,0.42,0.43,0.43,40,55,45,60,650,820,60,90', 'EDM,2026,EDM,EDM,Team Level,5on5,31,0.53,0.52,0.52,58,51,64,55,780,720,85,75', 'VAN,2026,VAN,VAN,Team Level,5on5,30,0.49,0.5,0.5,50,52,51,55,700,710,70,72', 'TOR,2026,TOR,TOR,Team Level,all,30,0.55,0.54,0.54,90,72,105,82,990,810,120,95', 'MTL,2026,MTL,MTL,Team Level,all,30,0.43,0.44,0.44,62,82,80,101,786,972,80,120'].join('\n')

/** Route a request path (after the configured base URL) to its fixture; null = 404. */
export function hockeyFixture(kind: 'web' | 'stats' | 'moneypuck', path: string, o: { landings?: Record<number, unknown>; roster?: (team: string) => unknown; skaters?: number; rankingsYear?: number } = {}): { body: string; type: string } | null {
  const [p0, query = ''] = path.split('?')
  path = p0
  const qs = new URLSearchParams(query)
  const json = (v: unknown) => ({ body: JSON.stringify(v), type: 'application/json' })
  let m: RegExpExecArray | null
  if (kind === 'web') {
    if (path === 'standings/now') return json(standings())
    if ((m = /^roster\/([A-Z]{3})\/current$/.exec(path))) return json((o.roster ?? roster)(m[1]))
    if ((m = /^prospects\/([A-Z]{3})$/.exec(path))) return json(prospects(m[1]))
    if ((m = /^player\/(\d+)\/landing$/.exec(path))) {
      const l = (o.landings ?? LANDINGS)[Number(m[1])]
      return l ? json(l) : null
    }
    // Central Scouting publishes one draft year at a time (o.rankingsYear, default 2027); other years 404.
    if (path === 'draft/rankings/now') return json({ ...rankings('north-american-skater', o.rankingsYear ?? 2027), categoryId: 1 })
    if ((m = /^draft\/rankings\/(\d+)\/([1-4])$/.exec(path))) return Number(m[1]) === (o.rankingsYear ?? 2027) ? json(rankings(CAT[Number(m[2]) - 1], Number(m[1]))) : null
    if ((m = /^draft\/picks\/(\d+)\/all$/.exec(path))) return json(picks(Number(m[1])))
    return null
  }
  if (kind === 'stats') {
    if (path.startsWith('skater/summary')) {
      // Pages of at most 100, like the real API; o.skaters pads the league with generated depth players.
      const all = skaterSummary().data
      for (let i = all.length; i < (o.skaters ?? all.length); i++) all.push({ ...all[4], playerId: 8480000 + i, skaterFullName: `Depth Player${i}`, lastName: `Player${i}`, points: 1, goals: 0, assists: 1 })
      const start = Number(qs.get('start') ?? 0)
      return json({ data: all.slice(start, start + Math.min(100, Number(qs.get('limit') ?? 100))), total: all.length })
    }
    if (path.startsWith('goalie/summary')) return json(goalieSummary())
    if (path.startsWith('team/summary')) return json(teamSummary())
    return null
  }
  if ((m = /^(\d{4})\/regular\/(skaters|goalies|teams)\.csv$/.exec(path))) return { body: m[2] === 'skaters' ? MP_SKATERS : m[2] === 'teams' ? MP_TEAMS : 'playerId,season,name,team,position,situation\n', type: 'text/csv' }
  return null
}
export const FIXTURE_ROSTER = roster
