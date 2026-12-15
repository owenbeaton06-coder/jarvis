// HOCKEY INTELLIGENCE — shared model and pure rules: analytics formulas (documented with each metric),
// era adjustment, league equivalencies for prospects, the JARVIS prospect model, team weaknesses, trade
// evaluation and the tactical library. Every number derived here says how it was calculated; JARVIS's
// own projections are labelled as such and never mixed with statistics or external scouting opinions.

export const HOCKEY_DIVISIONS = ['dashboard', 'nhl', 'teams', 'players', 'prospects', 'draft', 'analytics', 'trade', 'tactics', 'history', 'development', 'research'] as const
export type HockeyDivision = (typeof HOCKEY_DIVISIONS)[number]

/** NHL season id (20262027) for a date: the season starts in September. */
export function seasonOf(d: Date): number {
  const y = d.getUTCFullYear()
  const start = d.getUTCMonth() >= 8 ? y : y - 1
  return start * 10000 + start + 1
}
export const seasonLabel = (s: number) => `${String(s).slice(0, 4)}–${String(s).slice(6, 8)}`
/** The next NHL draft year for a date (the draft is in late June). */
export function nextDraftYear(d: Date): number {
  return d.getUTCMonth() >= 6 ? d.getUTCFullYear() + 1 : d.getUTCFullYear()
}
/** Age on September 15 of the draft year: the NHL's draft-eligibility cutoff date. */
export function draftAge(birthDate: string, draftYear: number): number {
  const b = new Date(`${birthDate}T00:00:00Z`)
  const ref = new Date(Date.UTC(draftYear, 8, 15))
  return (ref.getTime() - b.getTime()) / (365.2425 * 86400_000)
}
/**
 * Draft-eligible for `year` (calendar dates, not fractional years): 18 by Sept 15 of that year and no
 * older than 20 on Dec 31 of it. Simplified: re-entry and over-age European exceptions are not modelled.
 */
export function draftEligible(birthDate: string, year: number): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(birthDate)
  if (!m) return false
  const md = Number(m[2]) * 100 + Number(m[3])
  const by = Number(m[1])
  const eighteenBySept15 = by < year - 18 || (by === year - 18 && md <= 915)
  return eighteenBySept15 && by >= year - 20
}

// ---------------------------------------------------------------- sources
export interface SourceInfo {
  id: string
  name: string
  kind: 'official' | 'analytics' | 'scouting' | 'contracts' | 'research' | 'reference'
  /** How it is accessed, and the terms that apply. */
  access: string
  reliability: 'high' | 'medium' | 'varies'
  needsKey: boolean
  url: string
}
export const SOURCES: SourceInfo[] = [
  { id: 'nhl', name: 'NHL (api-web.nhle.com, api.nhle.com)', kind: 'official', access: 'Public, key-free endpoints used by NHL.com (undocumented; personal use, cached and rate-limited)', reliability: 'high', needsKey: false, url: 'https://www.nhl.com' },
  { id: 'moneypuck', name: 'MoneyPuck', kind: 'analytics', access: 'Downloadable season data, free for non-commercial use with credit to MoneyPuck.com (no scraping of other pages)', reliability: 'high', needsKey: false, url: 'https://moneypuck.com/data.htm' },
  { id: 'liiga', name: 'Liiga (liiga.fi)', kind: 'official', access: 'Public, key-free endpoints used by liiga.fi (undocumented; personal use, cached and rate-limited): standings, clubs, player statistics, schedule and results', reliability: 'high', needsKey: false, url: 'https://liiga.fi' },
  { id: 'hockeytech', name: 'HockeyTech league feeds (AHL, ECHL, OHL, WHL, QMJHL, USHL, BCHL)', kind: 'official', access: 'The stats platform these leagues use for their own sites. Needs a key issued by each league; JARVIS bundles none, so these leagues stay unavailable until you add one. Connector unverified until its first sync.', reliability: 'high', needsKey: true, url: 'https://hockeytech.com' },
  { id: 'wikidata', name: 'Wikidata and Wikimedia Commons', kind: 'reference', access: 'Open data (CC0) for league and club identity (country, founding, arena); logos only where Commons hosts them, shown with their licence and author', reliability: 'medium', needsKey: false, url: 'https://www.wikidata.org' },
  { id: 'eliteprospects', name: 'Elite Prospects', kind: 'scouting', access: 'Paid API (needs your API key); junior and European league statistics', reliability: 'high', needsKey: true, url: 'https://www.eliteprospects.com/api' },
  { id: 'puckpedia', name: 'PuckPedia', kind: 'contracts', access: 'Contract data by licence (needs an API agreement); until then contracts are entered by you with a source', reliability: 'high', needsKey: true, url: 'https://puckpedia.com' },
  { id: 'web', name: 'Web research (Tavily)', kind: 'research', access: 'Search results with citations (Hockey-Reference, Natural Stat Trick, IIHF, The Hockey News, team sites…); pages are cited, not scraped', reliability: 'varies', needsKey: true, url: 'https://tavily.com' }
]

// ---------------------------------------------------------------- analytics (documented)
export interface MetricDef {
  id: string
  label: string
  formula: string
  note?: string
}
export const METRICS: MetricDef[] = [
  { id: 'cfPct', label: 'Corsi For %', formula: 'CF ÷ (CF + CA): all shot attempts (goals, saves, misses, blocks) for vs against while on ice', note: 'A possession proxy; correlates with, but does not cause, winning.' },
  { id: 'ffPct', label: 'Fenwick For %', formula: 'FF ÷ (FF + FA): unblocked shot attempts for vs against while on ice' },
  { id: 'xgfPct', label: 'Expected Goals For %', formula: 'xGF ÷ (xGF + xGA): MoneyPuck shot-quality model, on ice', note: 'Model-based: depends on MoneyPuck’s xG model.' },
  { id: 'pdo', label: 'PDO', formula: 'on-ice shooting % + on-ice save % (×100); ~100 is league average', note: 'Tends to regress toward 100: high PDO often signals luck, not skill alone.' },
  { id: 'p60', label: 'Points per 60', formula: 'points ÷ time on ice (minutes) × 60' },
  { id: 'hdcfPct', label: 'High-danger share', formula: 'HDF ÷ (HDF + HDA): MoneyPuck high-danger shots for vs against while on ice' },
  { id: 'ixG', label: 'Individual expected goals', formula: 'sum of MoneyPuck xG of the player’s own unblocked shot attempts', note: 'Model-based: depends on MoneyPuck’s xG model.' },
  { id: 'shPct', label: 'Shooting %', formula: 'goals ÷ shots on goal' },
  { id: 'ppPct', label: 'Power-play %', formula: 'power-play goals ÷ power-play opportunities (NHL official)' },
  { id: 'pkPct', label: 'Penalty-kill %', formula: '1 − power-play goals against ÷ times shorthanded (NHL official)' },
  { id: 'gar', label: 'Goals/Wins Above Replacement', formula: 'JARVIS xGAR: even-strength on-ice minus off-ice expected-goal rates, power-play xG, finishing, penalties and (goalies) GSAx, each against replacement level; xWAR = xGAR ÷ 6', note: 'A transparent approximation from MoneyPuck data — not the proprietary Evolving-Hockey/TopDownHockey models; no teammate or competition adjustment.' }
]

export interface OnIce {
  icetime: number
  cf: number
  ca: number
  ff: number
  fa: number
  xgf: number
  xga: number
  gf: number
  ga: number
  sf: number
  sa: number
  hdf: number
  hda: number
}
const ratio = (a: number, b: number) => (a + b > 0 ? a / (a + b) : null)
export function onIceMetrics(o: OnIce) {
  const sh = o.sf > 0 ? o.gf / o.sf : null
  const sv = o.sa > 0 ? 1 - o.ga / o.sa : null
  return { cfPct: ratio(o.cf, o.ca), ffPct: ratio(o.ff, o.fa), xgfPct: ratio(o.xgf, o.xga), pdo: sh !== null && sv !== null ? (sh + sv) * 100 : null, hdcfPct: ratio(o.hdf, o.hda) }
}
export const per60 = (n: number, toiSeconds: number) => (toiSeconds > 0 ? (n / toiSeconds) * 3600 : null)

/**
 * Era adjustment: scale production to a common scoring environment (default 3.0 goals per team-game),
 * as reference sites do. It accounts for league scoring levels only — not roster size, schedule length,
 * ice time or competition quality — and is labelled as an approximation wherever shown.
 */
export function eraAdjust(points: number, seasonGoalsPerTeamGame: number, reference = 3.0): number {
  return seasonGoalsPerTeamGame > 0 ? (points * reference) / seasonGoalsPerTeamGame : points
}

// ---------------------------------------------------------------- prospects
/**
 * League equivalency (NHLe): the share of a league's scoring rate that typically carries over to the NHL.
 * Approximate values from public hockey-analytics research; estimates vary by study and season, and they
 * are editable in the Hockey settings. Leagues without a factor are not translated.
 */
export const NHLE: Record<string, number> = {
  NHL: 1, KHL: 0.77, AHL: 0.39, SHL: 0.57, Liiga: 0.44, SM_liiga: 0.44, NL: 0.46, DEL: 0.4, Czechia: 0.4, ExtraLiga: 0.4, Allsvenskan: 0.3, Mestis: 0.18, VHL: 0.27, MHL: 0.14,
  NCAA: 0.19, 'NCAA (NCHC)': 0.2, BIG10: 0.2, 'BIG 10': 0.2, HE: 0.19, NCHC: 0.2, ECAC: 0.17, AHA: 0.14, CCHA: 0.16, OHL: 0.14, WHL: 0.14, QMJHL: 0.11, USHL: 0.1, 'USNTDP': 0.12, 'USDP': 0.12, NTDP: 0.12, BCHL: 0.06, AJHL: 0.05, 'J20 Nationell': 0.1, 'J20 Nat': 0.1, 'U20 SM-sarja': 0.09, 'Jr. A SM-liiga': 0.09
}
export function nhleFactor(league: string, overrides: Record<string, number> = {}): number | null {
  const k = Object.keys({ ...NHLE, ...overrides }).find((x) => x.toLowerCase() === league.toLowerCase())
  return k ? ({ ...NHLE, ...overrides } as Record<string, number>)[k] : null
}

export interface ProspectSeason {
  season: number
  league: string
  gp: number
  pts: number
}
export interface ProspectScore {
  score: number | null
  nhle82: number | null
  ppg: number | null
  league: string | null
  season: number | null
  ageAtSeason: number | null
  explain: string
}
/**
 * The JARVIS prospect model (a projection, labelled as such): the most recent season with ≥15 games in a
 * league with an equivalency factor → NHL-equivalent points per 82 games, multiplied by an age factor
 * (×1.15 per year younger than 19 on Sept 15 of that season, ÷1.15 per year older), because the same
 * production at a younger age projects better. Forwards and defencemen are ranked separately.
 */
export function prospectScore(birthDate: string | null, seasons: ProspectSeason[], overrides: Record<string, number> = {}): ProspectScore {
  const usable = [...seasons].filter((s) => s.gp >= 15 && nhleFactor(s.league, overrides) !== null && s.league !== 'NHL').sort((a, b) => b.season - a.season || b.gp - a.gp)
  const s = usable[0]
  if (!s) return { score: null, nhle82: null, ppg: null, league: null, season: null, ageAtSeason: null, explain: 'No recent season of 15+ games in a league with an equivalency factor.' }
  const ppg = s.pts / s.gp
  const nhle82 = ppg * nhleFactor(s.league, overrides)! * 82
  const startYear = Math.floor(s.season / 10000)
  const age = birthDate ? draftAge(birthDate, startYear) : null
  const ageFactor = age === null ? 1 : 1.15 ** (19 - age)
  return { score: nhle82 * ageFactor, nhle82, ppg, league: s.league, season: s.season, ageAtSeason: age, explain: `${s.pts} pts in ${s.gp} GP (${ppg.toFixed(2)}/GP) in the ${s.league}, ${seasonLabel(s.season)} × league factor ${nhleFactor(s.league, overrides)} × 82 = ${nhle82.toFixed(1)} NHL-equivalent points${age !== null ? `; age ${age.toFixed(1)} → ×${ageFactor.toFixed(2)}` : ''}.` }
}

/** Production jump: points per game up ≥40% on ≥15 games each, in the same league tier or a stronger one. */
export function breakout(prev: ProspectSeason | null, cur: ProspectSeason | null): { breakout: boolean; change: number | null } {
  if (!prev || !cur || prev.gp < 15 || cur.gp < 15) return { breakout: false, change: null }
  const a = prev.pts / prev.gp
  const b = cur.pts / cur.gp
  if (a <= 0) return { breakout: b >= 0.5, change: null }
  const change = b / a - 1
  const tierOk = (nhleFactor(cur.league) ?? 0) >= (nhleFactor(prev.league) ?? 0) - 0.02
  return { breakout: change >= 0.4 && tierOk, change }
}

// ---------------------------------------------------------------- teams
export interface TeamLine {
  team: string
  gfpg: number | null
  gapg: number | null
  ppPct: number | null
  pkPct: number | null
  sfpg: number | null
  sapg: number | null
  xgfPct: number | null
  cfPct: number | null
  savePct: number | null
}
/** A team's weakest areas: where it ranks in the bottom third of the league, worst first, with the numbers. */
export function weaknesses(t: TeamLine, league: TeamLine[]): { area: string; value: string; rank: number; of: number }[] {
  const areas: { key: keyof TeamLine; label: string; higherBetter: boolean; fmt: (v: number) => string }[] = [
    { key: 'gfpg', label: 'Goals for per game', higherBetter: true, fmt: (v) => v.toFixed(2) },
    { key: 'gapg', label: 'Goals against per game', higherBetter: false, fmt: (v) => v.toFixed(2) },
    { key: 'ppPct', label: 'Power play', higherBetter: true, fmt: (v) => `${(v * 100).toFixed(1)}%` },
    { key: 'pkPct', label: 'Penalty kill', higherBetter: true, fmt: (v) => `${(v * 100).toFixed(1)}%` },
    { key: 'sfpg', label: 'Shots for per game', higherBetter: true, fmt: (v) => v.toFixed(1) },
    { key: 'sapg', label: 'Shots against per game', higherBetter: false, fmt: (v) => v.toFixed(1) },
    { key: 'xgfPct', label: '5v5 expected goals share (MoneyPuck)', higherBetter: true, fmt: (v) => `${(v * 100).toFixed(1)}%` },
    { key: 'cfPct', label: '5v5 shot-attempt share (Corsi)', higherBetter: true, fmt: (v) => `${(v * 100).toFixed(1)}%` },
    { key: 'savePct', label: 'Team save % (all goals against, incl. empty-net)', higherBetter: true, fmt: (v) => (v * 100).toFixed(1) }
  ]
  const out: { area: string; value: string; rank: number; of: number }[] = []
  for (const a of areas) {
    const v = t[a.key] as number | null
    if (v === null) continue
    const vals = league.map((x) => x[a.key] as number | null).filter((x): x is number => x !== null)
    const rank = 1 + vals.filter((x) => (a.higherBetter ? x > v : x < v)).length
    if (rank > (vals.length * 2) / 3) out.push({ area: a.label, value: a.fmt(v), rank, of: vals.length })
  }
  return out.sort((a, b) => b.rank / b.of - a.rank / a.of)
}

// ---------------------------------------------------------------- trades
export interface TradePlayer {
  id: number
  name: string
  position: string
  age: number | null
  /** Most recent NHL regular season. */
  gp: number
  pts: number
  toiSec: number
  xgfPct: number | null
  savePct: number | null
  capHit: number | null
  years: number | null
}
export interface TradePick {
  year: number
  round: number
  /** Expected position (1 = earliest), when known from the standings; otherwise mid-round. */
  expectedOverall: number | null
}
export interface TradeSide {
  team: string
  players: TradePlayer[]
  picks: TradePick[]
}
/** A pick's value on the same 0–100 scale as players: historical NHL hit rates fall steeply by draft slot (heuristic curve). */
export function pickValue(p: TradePick): number {
  const overall = p.expectedOverall ?? (p.round - 1) * 32 + 16
  return Math.max(1, 60 * Math.exp(-overall / 18))
}
/**
 * Player value (0–100, a JARVIS heuristic): production rate (points/60 for skaters, save % above .900 for
 * goalies), adjusted for age (+5%/yr under 24, −6%/yr over 29) and, when known, what each point costs
 * against the cap. Unknown contract terms are reported as a risk, never assumed.
 */
export function playerValue(p: TradePlayer): { value: number; parts: string[] } {
  const parts: string[] = []
  let base: number
  if (p.position === 'G') {
    base = p.savePct !== null ? Math.max(0, (p.savePct - 0.9) * 2000) : 20
    parts.push(p.savePct !== null ? `save % ${(p.savePct * 100).toFixed(1)}` : 'no save % on record')
  } else {
    const p60 = per60(p.pts, p.toiSec) ?? 0
    base = Math.min(80, p60 * 25)
    parts.push(`${p60.toFixed(2)} points/60 over ${p.gp} GP`)
    if (p.xgfPct !== null) {
      base += (p.xgfPct - 0.5) * 60
      parts.push(`xGF% ${(p.xgfPct * 100).toFixed(1)}`)
    }
  }
  if (p.age !== null) {
    const f = p.age < 24 ? 1 + 0.05 * (24 - p.age) : p.age > 29 ? Math.max(0.4, 1 - 0.06 * (p.age - 29)) : 1
    base *= f
    parts.push(`age ${p.age.toFixed(0)} (×${f.toFixed(2)})`)
  }
  if (p.capHit !== null) {
    const perM = base / Math.max(0.75, p.capHit)
    parts.push(`$${p.capHit.toFixed(2)}M cap hit${p.years ? ` × ${p.years} yr` : ''} (${perM.toFixed(1)} value per $1M)`)
  }
  return { value: Math.max(0, base), parts }
}
export interface TradeEvaluation {
  sides: { team: string; value: number; capOut: number | null; items: { label: string; value: number; detail: string }[] }[]
  forA: string[]
  forB: string[]
  risks: string[]
  verdict: string
  method: string
}
export function evaluateTrade(a: TradeSide, b: TradeSide): TradeEvaluation {
  const side = (s: TradeSide) => {
    const items = [
      ...s.players.map((p) => {
        const v = playerValue(p)
        return { label: p.name, value: v.value, detail: v.parts.join(' · ') }
      }),
      ...s.picks.map((p) => ({ label: `${p.year} round ${p.round} pick`, value: pickValue(p), detail: p.expectedOverall ? `expected around #${p.expectedOverall}` : 'position unknown: mid-round assumed' }))
    ]
    const caps = s.players.map((p) => p.capHit)
    return { team: s.team, value: items.reduce((n, i) => n + i.value, 0), capOut: caps.every((c) => c !== null) ? caps.reduce((n: number, c) => n + (c ?? 0), 0) : null, items }
  }
  const A = side(a)
  const B = side(b)
  const risks: string[] = []
  for (const p of [...a.players, ...b.players]) {
    if (p.capHit === null) risks.push(`${p.name}: contract unknown — cap implications cannot be assessed (enter it with a source).`)
    if (p.gp < 20) risks.push(`${p.name}: only ${p.gp} NHL games last season — small sample.`)
    if (p.age !== null && p.age >= 32) risks.push(`${p.name}: age ${p.age.toFixed(0)} — decline risk.`)
  }
  if (a.picks.length || b.picks.length) risks.push('Draft picks are uncertain: most picks after the first round do not become regular NHL players.')
  const reasons = (give: typeof A, get: typeof A, team: string) => {
    const r: string[] = []
    const young = (get === A ? a : b).players.filter((p) => p.age !== null && p.age < 25)
    if (get.value > give.value) r.push(`${team} receives more estimated value (${get.value.toFixed(0)} vs ${give.value.toFixed(0)}).`)
    if (young.length) r.push(`${team} adds younger players (${young.map((p) => p.name).join(', ')}) — long-term upside.`)
    if (give.capOut !== null && get.capOut !== null && give.capOut > get.capOut) r.push(`${team} saves $${(give.capOut - get.capOut).toFixed(2)}M in cap.`)
    const picks = (get === A ? a : b).picks
    if (picks.length) r.push(`${team} gains ${picks.length} pick(s) — future assets.`)
    return r
  }
  const diff = A.value - B.value
  const close = Math.abs(diff) < Math.max(8, 0.15 * Math.max(A.value, B.value))
  return {
    sides: [A, B],
    forA: reasons(A, B, a.team),
    forB: reasons(B, A, b.team),
    risks,
    verdict: close ? 'Roughly balanced on JARVIS’s value model — fit, cap and timing decide it.' : `${diff > 0 ? b.team : a.team} receives more value on JARVIS’s model (${Math.abs(diff).toFixed(0)} points).`,
    method: 'JARVIS heuristic: skaters valued by points/60 and xGF% with an age curve; goalies by save %; picks by an exponential draft-slot curve. A projection — not market value, and not a prediction.'
  }
}

// ---------------------------------------------------------------- tactics
/** Rink coordinates: x 0–200 ft (own goal line ≈ 11, own blue line 75, red line 100, far blue 125, far goal 189), y 0–85 ft. */
export interface TacticDiagram {
  players: { id: string; x: number; y: number; team: 'us' | 'them'; label: string }[]
  arrows: { from: [number, number]; to: [number, number]; kind: 'skate' | 'pass' | 'pressure' }[]
  puck?: [number, number]
}
export interface Tactic {
  id: string
  name: string
  phase: 'forecheck' | 'neutral zone' | 'defensive zone' | 'power play' | 'penalty kill' | 'breakout' | 'zone entry'
  summary: string
  how: string[]
  strengths: string[]
  weaknesses: string[]
  diagram: TacticDiagram
}
/** JARVIS's tactical library: standard coaching concepts (general hockey knowledge, illustrative diagrams). */
export const TACTICS: Tactic[] = [
  {
    id: '2-1-2', name: '2-1-2 forecheck', phase: 'forecheck', summary: 'Two forwards pressure the puck carrier deep; the third holds the high slot; both defencemen pinch to the walls.',
    how: ['F1 attacks the puck carrier and takes away time', 'F2 takes the next option (the partner or the wall)', 'F3 sits high in the slot to read rims and outlets', 'D read pinches on wall passes'],
    strengths: ['Creates turnovers deep', 'Sustains offensive-zone time'], weaknesses: ['Vulnerable to quick stretch passes', 'Demanding on skating and conditioning'],
    diagram: { players: [{ id: 'F1', x: 180, y: 30, team: 'us', label: 'F1' }, { id: 'F2', x: 175, y: 60, team: 'us', label: 'F2' }, { id: 'F3', x: 160, y: 42, team: 'us', label: 'F3' }, { id: 'D1', x: 130, y: 15, team: 'us', label: 'D' }, { id: 'D2', x: 130, y: 70, team: 'us', label: 'D' }, { id: 'X', x: 186, y: 25, team: 'them', label: 'X' }], arrows: [{ from: [178, 32], to: [185, 27], kind: 'pressure' }, { from: [175, 58], to: [183, 52], kind: 'skate' }], puck: [187, 24] }
  },
  {
    id: '1-2-2', name: '1-2-2 forecheck', phase: 'forecheck', summary: 'One forward angles the puck carrier to one side; two forwards wait at the top of the circles; two defencemen hold the blue line area.',
    how: ['F1 angles the carrier toward the boards', 'F2/F3 take away the wall and middle options', 'Defence holds a tight gap at the line'], strengths: ['Safer; forces dump-outs and rims', 'Good protecting a lead'], weaknesses: ['Concedes possession', 'Less pressure on skilled breakouts'],
    diagram: { players: [{ id: 'F1', x: 178, y: 40, team: 'us', label: 'F1' }, { id: 'F2', x: 160, y: 20, team: 'us', label: 'F2' }, { id: 'F3', x: 160, y: 65, team: 'us', label: 'F3' }, { id: 'D1', x: 135, y: 25, team: 'us', label: 'D' }, { id: 'D2', x: 135, y: 60, team: 'us', label: 'D' }], arrows: [{ from: [178, 40], to: [186, 30], kind: 'pressure' }], puck: [187, 30] }
  },
  {
    id: '1-3-1-nz', name: '1-3-1 neutral-zone trap', phase: 'neutral zone', summary: 'One forechecker steers the carrier wide, three players form a wall across the red line, one defenceman sweeps behind.',
    how: ['F1 forces the carrier to one side', 'Three skaters line up across the neutral zone to clog passing lanes', 'The last defender protects against stretch passes'], strengths: ['Suffocates transition offence', 'Good for protecting leads or against faster teams'], weaknesses: ['Passive; cedes possession', 'Beaten by quick regroups and chips behind the wall'],
    diagram: { players: [{ id: 'F1', x: 135, y: 42, team: 'us', label: 'F1' }, { id: 'W1', x: 105, y: 15, team: 'us', label: 'W' }, { id: 'C', x: 105, y: 42, team: 'us', label: 'C' }, { id: 'W2', x: 105, y: 70, team: 'us', label: 'W' }, { id: 'D', x: 80, y: 42, team: 'us', label: 'D' }, { id: 'X', x: 145, y: 30, team: 'them', label: 'X' }], arrows: [{ from: [135, 42], to: [143, 33], kind: 'pressure' }], puck: [146, 29] }
  },
  {
    id: 'box-dz', name: 'Man-to-man vs zone coverage (defensive zone)', phase: 'defensive zone', summary: 'Zone ("box +1"): defenders protect areas and collapse to the slot. Man-to-man: each player tracks a specific opponent.',
    how: ['Zone: low defenders own the net front and corner; centre supports low; wingers cover the points', 'Man: switch only on clear communication'], strengths: ['Zone protects the slot', 'Man pressures puck movement'], weaknesses: ['Zone concedes point shots', 'Man is pulled apart by cycling'],
    diagram: { players: [{ id: 'D1', x: 18, y: 30, team: 'us', label: 'D' }, { id: 'D2', x: 18, y: 55, team: 'us', label: 'D' }, { id: 'C', x: 30, y: 42, team: 'us', label: 'C' }, { id: 'W1', x: 55, y: 20, team: 'us', label: 'W' }, { id: 'W2', x: 55, y: 65, team: 'us', label: 'W' }], arrows: [] }
  },
  {
    id: 'umbrella-pp', name: 'Umbrella (1-3-1) power play', phase: 'power play', summary: 'One point man up top, three across the middle (two half-walls and the bumper), one at the net front.',
    how: ['Puck moves around the "umbrella" to open a one-timer from the flank', 'The bumper in the slot creates a 2-on-1 against the PK box', 'The net-front player screens and retrieves rebounds'], strengths: ['Many shooting lanes, especially one-timers', 'Pulls the box apart'], weaknesses: ['A turnover at the top can lead to a shorthanded break'],
    diagram: { players: [{ id: 'P', x: 128, y: 42, team: 'us', label: 'QB' }, { id: 'L', x: 150, y: 12, team: 'us', label: 'LH' }, { id: 'B', x: 160, y: 42, team: 'us', label: 'B' }, { id: 'R', x: 150, y: 72, team: 'us', label: 'RH' }, { id: 'N', x: 182, y: 42, team: 'us', label: 'NF' }], arrows: [{ from: [128, 42], to: [150, 72], kind: 'pass' }, { from: [150, 72], to: [160, 42], kind: 'pass' }], puck: [128, 42] }
  },
  {
    id: 'overload-pp', name: 'Overload power play', phase: 'power play', summary: 'Four players work one side (point, half-wall, low, net front) with the far point as the outlet.',
    how: ['Triangles on the strong side create passing options', 'The weak-side point waits for a cross-ice pass'], strengths: ['Simple reads', 'Good for low plays and net-front goals'], weaknesses: ['Predictable; a collapsing PK can take the strong side away'],
    diagram: { players: [{ id: 'P1', x: 128, y: 20, team: 'us', label: 'P' }, { id: 'HW', x: 150, y: 10, team: 'us', label: 'HW' }, { id: 'LOW', x: 180, y: 15, team: 'us', label: 'L' }, { id: 'NF', x: 180, y: 42, team: 'us', label: 'NF' }, { id: 'P2', x: 128, y: 65, team: 'us', label: 'P' }], arrows: [{ from: [150, 10], to: [180, 15], kind: 'pass' }], puck: [150, 10] }
  },
  {
    id: 'box-pk', name: 'Box penalty kill', phase: 'penalty kill', summary: 'Four killers form a square in front of their net, keeping shots to the outside.',
    how: ['Forwards take the top of the box; defencemen the bottom', 'Stay inside the dots; pressure only on bobbles'], strengths: ['Protects the slot'], weaknesses: ['Concedes point shots and seams through the middle'],
    diagram: { players: [{ id: 'F1', x: 45, y: 28, team: 'us', label: 'F' }, { id: 'F2', x: 45, y: 57, team: 'us', label: 'F' }, { id: 'D1', x: 22, y: 30, team: 'us', label: 'D' }, { id: 'D2', x: 22, y: 55, team: 'us', label: 'D' }], arrows: [] }
  },
  {
    id: 'diamond-pk', name: 'Diamond penalty kill', phase: 'penalty kill', summary: 'One killer high, two wide, one low: pressures the point and the bumper.',
    how: ['Top killer pressures the quarterback', 'Low killer owns the net front'], strengths: ['Takes away the bumper and point shots'], weaknesses: ['Opens the flanks for one-timers'],
    diagram: { players: [{ id: 'T', x: 55, y: 42, team: 'us', label: 'F' }, { id: 'L', x: 35, y: 22, team: 'us', label: 'F' }, { id: 'R', x: 35, y: 63, team: 'us', label: 'D' }, { id: 'B', x: 17, y: 42, team: 'us', label: 'D' }], arrows: [] }
  },
  {
    id: 'reverse-breakout', name: 'Breakouts: up, reverse, wheel', phase: 'breakout', summary: 'Ways for defencemen to escape forecheck pressure and start the attack.',
    how: ['Up: D passes up the wall to the winger', 'Reverse: D1 carries behind the net and reverses to D2', 'Wheel: D skates the puck around the net when there is time'], strengths: ['Several options against different forechecks'], weaknesses: ['Reverses into pressure cause dangerous turnovers'],
    diagram: { players: [{ id: 'D1', x: 8, y: 30, team: 'us', label: 'D1' }, { id: 'D2', x: 15, y: 62, team: 'us', label: 'D2' }, { id: 'W', x: 40, y: 8, team: 'us', label: 'W' }, { id: 'C', x: 30, y: 42, team: 'us', label: 'C' }], arrows: [{ from: [8, 30], to: [15, 62], kind: 'pass' }, { from: [15, 62], to: [40, 78], kind: 'skate' }], puck: [8, 30] }
  },
  {
    id: 'controlled-entry', name: 'Controlled vs dump-in zone entries', phase: 'zone entry', summary: 'Carrying or passing the puck over the blue line keeps possession; dumping it in trades possession for a forecheck.',
    how: ['Carry in with speed and support (drive wide, middle lane drive, late trailer)', 'Dump in when the line is clogged or for a change'], strengths: ['Controlled entries generate roughly twice the shots of dump-ins in public research'], weaknesses: ['Turnovers at the line feed counter-attacks'],
    diagram: { players: [{ id: 'C', x: 122, y: 42, team: 'us', label: 'C' }, { id: 'W1', x: 128, y: 15, team: 'us', label: 'W' }, { id: 'W2', x: 118, y: 70, team: 'us', label: 'W' }], arrows: [{ from: [122, 42], to: [140, 42], kind: 'skate' }, { from: [128, 15], to: [150, 18], kind: 'skate' }], puck: [123, 42] }
  }
]

// ---------------------------------------------------------------- personal profile
export interface PersonalHockey {
  team: string
  league: string
  position: string
  shoots: string
  style: string
  equipment: string
  about: string
}
export const EMPTY_PERSONAL: PersonalHockey = { team: '', league: '', position: '', shoots: '', style: '', equipment: '', about: '' }
