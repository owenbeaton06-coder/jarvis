// TICKR PAPER TRADING LAB — the pure engine: market calendar, execution simulation (fees, spread,
// slippage, partial fills), ledger accounting (cash, positions, realised/unrealised P/L), risk checks and
// sizing, strategy rules, and performance statistics. Everything is integer micro-units and pure, so the
// accounting is exact and unit-tested. Nothing here can place a real order: there is no broker anywhere.

export const SIMULATED = 'SIMULATED — paper trading, no real money'
export const MICRO = 1_000_000

// ================================================================ settings
export interface CostModel {
  /** Commission per share in USD (a common discount-broker schedule), with a minimum and a cap. */
  perShare: number
  minPerOrder: number
  /** Cap as a fraction of the trade value. */
  maxPct: number
  /** Used when no bid/ask is available (the price feed gives only the last trade): half is paid on each side. */
  spreadBps: number
  /** Market impact / delay, paid against you on every fill. */
  slippageBps: number
  /** At most this share of average daily volume fills per order per session (the rest stays open). */
  maxParticipation: number
}
export interface RiskLimits {
  /** Position value as a share of equity. */
  maxPositionPct: number
  /** All positions together as a share of equity. */
  maxExposurePct: number
  maxSectorPct: number
  /** Loss if the stop is hit, as a share of equity (sizes the position). */
  maxLossPerPositionPct: number
  /** From the equity peak; beyond it no new positions open. */
  maxDrawdownPct: number
  /** Cash kept aside at all times, as a share of equity. */
  cashReservePct: number
  maxOpenPositions: number
}
export interface StrategyParams {
  /** Minimum TickR assessment score (−100..100). */
  minScore: number
  minConfidence: 'low' | 'medium' | 'high'
  /** Stop distance below entry. */
  stopPct: number
  /** Target = entry + rewardRisk × (entry − stop). */
  rewardRisk: number
  maxHoldingDays: number
  /** Exit when TickR's assessment turns SELL REVIEW. */
  exitOnSellReview: boolean
  /** Move the stop up to break-even once the price is this far into the target (0..1; 0 = never). */
  breakEvenAt: number
  /** Days after closing a position before the same company may be entered again. */
  cooldownDays: number
}
export interface PaperSettings {
  enabled: boolean
  startingCash: number
  costs: CostModel
  risk: RiskLimits
  /** Symbols scanned besides the watchlist and holdings (no market-wide screener on the plan). */
  universe: string[]
  /** Companies evaluated per cycle (each uses market-data credits). */
  scanPerCycle: number
  /** Leave this share of the daily market-data credits for everything else. */
  creditReservePct: number
  benchmark: string
  aiReviews: boolean
}
export const DEFAULT_COSTS: CostModel = { perShare: 0.005, minPerOrder: 1, maxPct: 0.01, spreadBps: 5, slippageBps: 5, maxParticipation: 0.01 }
export const DEFAULT_RISK: RiskLimits = { maxPositionPct: 0.1, maxExposurePct: 0.6, maxSectorPct: 0.25, maxLossPerPositionPct: 0.01, maxDrawdownPct: 0.15, cashReservePct: 0.2, maxOpenPositions: 8 }
export const DEFAULT_UNIVERSE = ['AAPL', 'MSFT', 'NVDA', 'AMZN', 'GOOGL', 'META', 'JPM', 'V', 'MA', 'UNH', 'JNJ', 'PG', 'HD', 'COST', 'XOM', 'LLY', 'AVGO', 'KO', 'PEP', 'MRK', 'ABBV', 'WMT', 'ORCL', 'CRM', 'ADBE', 'AMD', 'NFLX', 'TMO', 'MCD', 'CAT']
export const DEFAULT_SETTINGS: PaperSettings = { enabled: true, startingCash: 100_000, costs: DEFAULT_COSTS, risk: DEFAULT_RISK, universe: DEFAULT_UNIVERSE, scanPerCycle: 3, creditReservePct: 0.4, benchmark: 'SPY', aiReviews: true }
export const STRATEGY_V1: StrategyParams = { minScore: 25, minConfidence: 'medium', stopPct: 0.08, rewardRisk: 2, maxHoldingDays: 60, exitOnSellReview: true, breakEvenAt: 0.5, cooldownDays: 5 }

const clamp = (v: unknown, lo: number, hi: number, d: number) => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : d)
export function cleanSettings(s: Partial<PaperSettings>): PaperSettings {
  const c = { ...DEFAULT_COSTS, ...(s.costs ?? {}) }
  const r = { ...DEFAULT_RISK, ...(s.risk ?? {}) }
  return {
    enabled: s.enabled !== false,
    startingCash: clamp(s.startingCash, 1000, 100_000_000, 100_000),
    costs: { perShare: clamp(c.perShare, 0, 1, 0.005), minPerOrder: clamp(c.minPerOrder, 0, 100, 1), maxPct: clamp(c.maxPct, 0, 0.05, 0.01), spreadBps: clamp(c.spreadBps, 0, 200, 5), slippageBps: clamp(c.slippageBps, 0, 200, 5), maxParticipation: clamp(c.maxParticipation, 0.0001, 1, 0.01) },
    risk: { maxPositionPct: clamp(r.maxPositionPct, 0.01, 1, 0.1), maxExposurePct: clamp(r.maxExposurePct, 0.05, 1, 0.6), maxSectorPct: clamp(r.maxSectorPct, 0.05, 1, 0.25), maxLossPerPositionPct: clamp(r.maxLossPerPositionPct, 0.001, 0.1, 0.01), maxDrawdownPct: clamp(r.maxDrawdownPct, 0.02, 0.9, 0.15), cashReservePct: clamp(r.cashReservePct, 0, 0.9, 0.2), maxOpenPositions: Math.round(clamp(r.maxOpenPositions, 1, 50, 8)) },
    universe: [...new Set((s.universe ?? DEFAULT_UNIVERSE).map((x) => String(x).trim().toUpperCase()).filter((x) => /^[A-Z0-9.:-]{1,15}$/.test(x)))].slice(0, 200),
    scanPerCycle: Math.round(clamp(s.scanPerCycle, 0, 20, 3)),
    creditReservePct: clamp(s.creditReservePct, 0, 0.95, 0.4),
    benchmark: typeof s.benchmark === 'string' && /^[A-Z.]{1,10}$/.test(s.benchmark) ? s.benchmark : 'SPY',
    aiReviews: s.aiReviews !== false
  }
}

// ================================================================ market calendar
export type Market = 'US' | 'TSX'
/** Exchanges the simulation supports (others are refused, with the reason). */
export function marketOf(exchange: string): Market | null {
  const e = exchange.toUpperCase()
  if (!e || ['NYSE', 'NASDAQ', 'NYSE ARCA', 'NYSEARCA', 'AMEX', 'NYSE AMERICAN', 'BATS', 'CBOE', 'US'].includes(e)) return 'US'
  if (['TSX', 'TSXV', 'NEO', 'CBOE CA'].includes(e)) return 'TSX'
  return null
}

const ymd = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
const dow = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).getUTCDay()
/** n-th weekday (0=Sun) of a month; n = -1 → last. */
function nth(y: number, m: number, weekday: number, n: number): number {
  if (n > 0) {
    const first = dow(y, m, 1)
    return 1 + ((weekday - first + 7) % 7) + (n - 1) * 7
  }
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return last - ((dow(y, m, last) - weekday + 7) % 7)
}
function easter(y: number): { m: number; d: number } {
  const a = y % 19
  const b = Math.floor(y / 100)
  const c = y % 100
  const d = Math.floor(b / 4)
  const e = b % 4
  const f = Math.floor((b + 8) / 25)
  const g = Math.floor((b - f + 1) / 3)
  const h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4)
  const k = c % 4
  const l = (32 + 2 * e + 2 * i - h - k) % 7
  const mm = Math.floor((a + 11 * h + 22 * l) / 451)
  const month = Math.floor((h + l - 7 * mm + 114) / 31)
  const day = ((h + l - 7 * mm + 114) % 31) + 1
  return { m: month, d: day }
}
function shift(y: number, m: number, d: number, days: number): string {
  const t = new Date(Date.UTC(y, m - 1, d + days))
  return ymd(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate())
}
/** A fixed-date holiday observed on Friday when on Saturday, Monday when on Sunday. */
function observed(y: number, m: number, d: number, saturdayToFriday = true): string | null {
  const w = dow(y, m, d)
  if (w === 6) return saturdayToFriday ? shift(y, m, d, -1) : null
  if (w === 0) return shift(y, m, d, 1)
  return ymd(y, m, d)
}

/** Full-day closures (exchange rules as published by NYSE/Nasdaq and TMX), name by date. */
export function holidays(year: number, market: Market): Map<string, string> {
  const h = new Map<string, string>()
  const add = (date: string | null, name: string) => date && date.startsWith(String(year)) && h.set(date, name)
  const e = easter(year)
  // NYSE does not close on Friday Dec 31 when Jan 1 is a Saturday.
  add(market === 'US' ? observed(year, 1, 1, false) : observed(year, 1, 1), "New Year's Day")
  add(shift(year, e.m, e.d, -2), 'Good Friday')
  add(observed(year, 12, 25), 'Christmas Day')
  if (market === 'US') {
    add(ymd(year, 1, nth(year, 1, 1, 3)), 'Martin Luther King Jr. Day')
    add(ymd(year, 2, nth(year, 2, 1, 3)), "Washington's Birthday")
    add(ymd(year, 5, nth(year, 5, 1, -1)), 'Memorial Day')
    add(observed(year, 6, 19), 'Juneteenth')
    add(observed(year, 7, 4), 'Independence Day')
    add(ymd(year, 9, nth(year, 9, 1, 1)), 'Labor Day')
    add(ymd(year, 11, nth(year, 11, 4, 4)), 'Thanksgiving Day')
  } else {
    add(ymd(year, 2, nth(year, 2, 1, 3)), 'Family Day')
    // Victoria Day: the Monday before May 25.
    const v = 24 - ((dow(year, 5, 24) + 6) % 7)
    add(ymd(year, 5, v), 'Victoria Day')
    add(observed(year, 7, 1), 'Canada Day')
    add(ymd(year, 8, nth(year, 8, 1, 1)), 'Civic Holiday')
    add(ymd(year, 9, nth(year, 9, 1, 1)), 'Labour Day')
    add(ymd(year, 10, nth(year, 10, 1, 2)), 'Thanksgiving Day')
    // Boxing Day: observed on the next weekday not already Christmas.
    const xmas = observed(year, 12, 25)!
    let bd = 26
    let bdate = ymd(year, 12, bd)
    while (dow(year, 12, bd) === 0 || dow(year, 12, bd) === 6 || bdate === xmas) bdate = ymd(year, 12, ++bd)
    add(bdate, 'Boxing Day')
  }
  return h
}
/** US half days (13:00 close): the day before Independence Day, the day after Thanksgiving, Christmas Eve. */
export function earlyCloses(year: number, market: Market): Set<string> {
  const s = new Set<string>()
  if (market !== 'US') return s
  const hol = holidays(year, 'US')
  const weekday = (d: string) => {
    const [y, m, dd] = d.split('-').map(Number)
    const w = dow(y, m, dd)
    return w !== 0 && w !== 6 && !hol.has(d)
  }
  const jul3 = ymd(year, 7, 3)
  if (dow(year, 7, 4) !== 0 && dow(year, 7, 4) !== 6 && weekday(jul3)) s.add(jul3)
  s.add(shift(year, 11, nth(year, 11, 4, 4), 1))
  const eve = ymd(year, 12, 24)
  if (weekday(eve)) s.add(eve)
  return s
}

const ET = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short' })
export function eastern(d: Date): { day: string; minutes: number; weekday: string } {
  const p = Object.fromEntries(ET.formatToParts(d).map((x) => [x.type, x.value]))
  return { day: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute), weekday: p.weekday }
}

export interface Session {
  open: boolean
  /** Why it is closed (weekend, a named holiday, before/after hours). */
  reason: string
  day: string
  closesAt: number | null
}
/** Regular trading session (09:30–16:00 Eastern, 13:00 on US half days) for a market at an instant. */
export function session(at: Date, market: Market): Session {
  const e = eastern(at)
  const [y] = e.day.split('-').map(Number)
  if (e.weekday === 'Sat' || e.weekday === 'Sun') return { open: false, reason: 'Weekend', day: e.day, closesAt: null }
  const hol = holidays(y, market).get(e.day)
  if (hol) return { open: false, reason: `${market === 'US' ? 'US markets' : 'TSX'} closed: ${hol}`, day: e.day, closesAt: null }
  const close = earlyCloses(y, market).has(e.day) ? 13 * 60 : 16 * 60
  if (e.minutes < 9 * 60 + 30) return { open: false, reason: 'Before the open (09:30 ET)', day: e.day, closesAt: close }
  if (e.minutes >= close) return { open: false, reason: `After the close (${close === 780 ? '13:00 ET, half day' : '16:00 ET'})`, day: e.day, closesAt: close }
  return { open: true, reason: 'Open', day: e.day, closesAt: close }
}

// ================================================================ execution simulation
export interface PriceObs {
  /** Last trade price (dollars). */
  price: number
  bid?: number | null
  ask?: number | null
  /** When the price was current, per the data provider. */
  asOf: string
  source: string
  freshness: 'realtime' | 'delayed' | 'eod' | 'stale' | 'unavailable'
  avgVolume?: number | null
}
export interface FillResult {
  ok: boolean
  /** Why nothing filled (closed market, stale or future price, unsupported exchange…). */
  reason: string | null
  qtyMicro: number
  /** Execution price per share, micro-dollars. */
  priceMicro: number
  refPriceMicro: number
  feesMicro: number
  spreadMicro: number
  slippageMicro: number
  partial: boolean
  /** Which inputs were assumptions rather than observed (shown with the trade). */
  estimated: string[]
}

/** Maximum age of a price that may be traded on during the session. */
export const MAX_PRICE_AGE_MS = 20 * 60_000

/**
 * Simulate a market order fill at `at`. Refuses: closed sessions, unsupported exchanges, prices newer than
 * the decision (future information), stale or end-of-day prices. Whole shares only.
 */
export function simulateFill(o: { side: 'buy' | 'sell'; qtyMicro: number; exchange: string; at: Date; price: PriceObs; costs: CostModel; alreadyFilledTodayMicro?: number }): FillResult {
  const none = (reason: string): FillResult => ({ ok: false, reason, qtyMicro: 0, priceMicro: 0, refPriceMicro: 0, feesMicro: 0, spreadMicro: 0, slippageMicro: 0, partial: false, estimated: [] })
  const market = marketOf(o.exchange)
  if (!market) return none(`${o.exchange} is not supported by the simulation (US and TSX listings only).`)
  const s = session(o.at, market)
  if (!s.open) return none(`Market closed — ${s.reason}.`)
  const asOf = Date.parse(o.price.asOf)
  if (!Number.isFinite(asOf)) return none('The price has no timestamp.')
  if (asOf > o.at.getTime() + 1000) return none('The price is timestamped after the order (future information); not used.')
  if (o.price.freshness === 'eod' || o.price.freshness === 'unavailable' || o.price.freshness === 'stale') return none(`No intraday price (${o.price.freshness}); orders only fill on a current price.`)
  if (o.at.getTime() - asOf > MAX_PRICE_AGE_MS) return none(`The latest price is ${Math.round((o.at.getTime() - asOf) / 60000)} min old; orders fill only on prices under ${MAX_PRICE_AGE_MS / 60000} min old.`)
  if (!(o.price.price > 0)) return none('No valid price.')
  const estimated: string[] = []
  let qty = Math.floor(o.qtyMicro / MICRO) * MICRO
  if (qty <= 0) return none('Less than one share (whole shares only).')
  let partial = false
  if (o.price.avgVolume && o.price.avgVolume > 0) {
    const cap = Math.floor(o.price.avgVolume * o.costs.maxParticipation) * MICRO - (o.alreadyFilledTodayMicro ?? 0)
    if (cap <= 0) return none(`Volume limit reached for today (${(o.costs.maxParticipation * 100).toFixed(2)}% of average daily volume); the rest stays open.`)
    if (qty > cap) {
      qty = cap
      partial = true
    }
  } else estimated.push('volume unavailable: full fill assumed')
  const ref = o.price.price
  const sign = o.side === 'buy' ? 1 : -1
  let quoteSide: number
  if (o.price.bid && o.price.ask && o.price.ask >= o.price.bid) quoteSide = o.side === 'buy' ? o.price.ask : o.price.bid
  else {
    quoteSide = ref * (1 + (sign * o.costs.spreadBps) / 20_000)
    estimated.push(`spread estimated (${o.costs.spreadBps} bps; no bid/ask in the price feed)`)
  }
  const exec = quoteSide * (1 + (sign * o.costs.slippageBps) / 10_000)
  estimated.push(`slippage modelled (${o.costs.slippageBps} bps)`)
  const priceMicro = Math.round(exec * MICRO)
  const refMicro = Math.round(ref * MICRO)
  const shares = qty / MICRO
  const value = shares * exec
  const fee = Math.min(Math.max(shares * o.costs.perShare, o.costs.minPerOrder), Math.max(o.costs.minPerOrder, value * o.costs.maxPct))
  estimated.push('commission from the configured schedule')
  return {
    ok: true,
    reason: null,
    qtyMicro: qty,
    priceMicro,
    refPriceMicro: refMicro,
    feesMicro: Math.round(fee * MICRO),
    spreadMicro: Math.round(Math.abs(quoteSide - ref) * shares * MICRO),
    slippageMicro: Math.round(Math.abs(exec - quoteSide) * shares * MICRO),
    partial,
    estimated
  }
}

// ================================================================ accounting
export interface LedgerRow {
  id: number
  at: string
  kind: 'deposit' | 'buy' | 'sell'
  symbol: string | null
  exchange: string | null
  qtyMicro: number
  priceMicro: number
  cashMicro: number
  feesMicro: number
  realizedMicro: number | null
  decisionId: string | null
}
export interface Position {
  symbol: string
  exchange: string
  qtyMicro: number
  /** Total cost including buy commissions, micro-dollars. */
  costMicro: number
  /** Average cost per share (micro-dollars per share). */
  avgMicro: number
  openedAt: string
  decisionId: string | null
  realizedMicro: number
}

/** Positions from the ledger (average-cost method; buy commissions are part of the cost basis). */
export function positionsOf(rows: LedgerRow[]): Map<string, Position> {
  const pos = new Map<string, Position>()
  for (const r of rows) {
    if (r.kind === 'deposit' || !r.symbol) continue
    const k = `${r.symbol}:${r.exchange ?? ''}`
    const p = pos.get(k) ?? { symbol: r.symbol, exchange: r.exchange ?? '', qtyMicro: 0, costMicro: 0, avgMicro: 0, openedAt: r.at, decisionId: r.decisionId, realizedMicro: 0 }
    if (r.kind === 'buy') {
      if (p.qtyMicro === 0) (p.openedAt = r.at), (p.decisionId = r.decisionId)
      p.qtyMicro += r.qtyMicro
      p.costMicro += -r.cashMicro
    } else {
      const share = r.qtyMicro / p.qtyMicro
      const costOut = Math.round(p.costMicro * share)
      p.qtyMicro -= r.qtyMicro
      p.costMicro -= costOut
      p.realizedMicro += r.realizedMicro ?? 0
    }
    p.avgMicro = p.qtyMicro > 0 ? Math.round((p.costMicro * MICRO) / p.qtyMicro) : 0
    pos.set(k, p)
  }
  return pos
}

/** Realised P/L of a sell against the average cost (net of the sell commission). */
export function realizedOf(p: Pick<Position, 'qtyMicro' | 'costMicro'>, sellQtyMicro: number, proceedsNetMicro: number): number {
  const costOut = Math.round(p.costMicro * (sellQtyMicro / p.qtyMicro))
  return proceedsNetMicro - costOut
}

export interface Valued extends Position {
  markMicro: number | null
  markAsOf: string | null
  markSource: string | null
  stale: boolean
  valueMicro: number
  unrealizedMicro: number
}
export interface AccountState {
  cashMicro: number
  investedMicro: number
  positionsMicro: number
  equityMicro: number
  realizedMicro: number
  unrealizedMicro: number
  feesMicro: number
  startingMicro: number
  totalReturn: number
  positions: Valued[]
  /** Positions valued at their cost because no price is available (labelled). */
  unpriced: string[]
}
export function accountState(rows: LedgerRow[], marks: (symbol: string, exchange: string) => { priceMicro: number; asOf: string; source: string; stale: boolean } | null): AccountState {
  const cash = rows.reduce((a, r) => a + r.cashMicro, 0)
  const starting = rows.filter((r) => r.kind === 'deposit').reduce((a, r) => a + r.cashMicro, 0)
  const positions: Valued[] = []
  const unpriced: string[] = []
  for (const p of positionsOf(rows).values()) {
    if (p.qtyMicro <= 0) continue
    const m = marks(p.symbol, p.exchange)
    const value = m ? Math.round((m.priceMicro * p.qtyMicro) / MICRO) : p.costMicro
    if (!m) unpriced.push(p.symbol)
    positions.push({ ...p, markMicro: m?.priceMicro ?? null, markAsOf: m?.asOf ?? null, markSource: m?.source ?? null, stale: !m || m.stale, valueMicro: value, unrealizedMicro: value - p.costMicro })
  }
  const posValue = positions.reduce((a, p) => a + p.valueMicro, 0)
  const equity = cash + posValue
  return {
    cashMicro: cash,
    investedMicro: positions.reduce((a, p) => a + p.costMicro, 0),
    positionsMicro: posValue,
    equityMicro: equity,
    realizedMicro: rows.reduce((a, r) => a + (r.realizedMicro ?? 0), 0),
    unrealizedMicro: positions.reduce((a, p) => a + p.unrealizedMicro, 0),
    feesMicro: rows.reduce((a, r) => a + r.feesMicro, 0),
    startingMicro: starting,
    totalReturn: starting ? equity / starting - 1 : 0,
    positions,
    unpriced
  }
}

// ================================================================ risk and sizing
export interface EntryCheck {
  ok: boolean
  qtyMicro: number
  /** Each limit and whether it binds (shown in the decision). */
  checks: { rule: string; ok: boolean; detail: string }[]
}
/**
 * Size a long entry and check every limit: the position is the smallest of the position cap, the loss
 * budget (equity × max loss ÷ stop distance), what exposure and sector room allow, and cash above the
 * reserve. Whole shares only. Drawdown beyond the limit or too many positions refuses any new entry.
 */
export function checkEntry(o: { equityMicro: number; cashMicro: number; positionsMicro: number; sectorMicro: number; peakEquityMicro: number; openPositions: number; priceMicro: number; stopMicro: number; feeGuessMicro: number; limits: RiskLimits }): EntryCheck {
  const L = o.limits
  const checks: EntryCheck['checks'] = []
  const eq = o.equityMicro
  const dd = o.peakEquityMicro > 0 ? 1 - eq / o.peakEquityMicro : 0
  checks.push({ rule: 'Portfolio drawdown', ok: dd < L.maxDrawdownPct, detail: `${(dd * 100).toFixed(1)}% from the peak (limit ${(L.maxDrawdownPct * 100).toFixed(0)}%)` })
  checks.push({ rule: 'Open positions', ok: o.openPositions < L.maxOpenPositions, detail: `${o.openPositions} of ${L.maxOpenPositions}` })
  const stopDist = o.priceMicro - o.stopMicro
  checks.push({ rule: 'Stop-loss', ok: stopDist > 0, detail: stopDist > 0 ? `stop ${(o.stopMicro / MICRO).toFixed(2)} (${((stopDist / o.priceMicro) * 100).toFixed(1)}% below)` : 'no stop below the entry' })
  const caps = [
    { rule: 'Position size', micro: eq * L.maxPositionPct },
    { rule: 'Loss per position', micro: stopDist > 0 ? ((eq * L.maxLossPerPositionPct) / stopDist) * o.priceMicro : 0 },
    { rule: 'Portfolio exposure', micro: eq * L.maxExposurePct - o.positionsMicro },
    { rule: 'Sector exposure', micro: eq * L.maxSectorPct - o.sectorMicro },
    { rule: 'Cash reserve', micro: o.cashMicro - eq * L.cashReservePct - o.feeGuessMicro }
  ]
  const room = Math.max(0, Math.min(...caps.map((c) => c.micro)))
  const qty = Math.floor(room / o.priceMicro) * MICRO
  for (const c of caps) checks.push({ rule: c.rule, ok: c.micro >= o.priceMicro, detail: `room for ${Math.max(0, Math.floor(c.micro / o.priceMicro))} share(s)` })
  const blocking = checks.filter((c) => !c.ok)
  return { ok: !blocking.length && qty >= MICRO, qtyMicro: blocking.length ? 0 : qty, checks }
}

// ================================================================ strategy
export interface Assessment {
  symbol: string
  exchange: string
  name: string
  classification: 'buy-watch' | 'hold-review' | 'sell-review' | 'no-signal'
  score: number
  confidence: 'low' | 'medium' | 'high'
  reasons: string[]
  bull: string[]
  bear: string[]
  risks: string[]
  factors: { label: string; value: string; points: number }[]
  notConsidered: string[]
  asOf: string | null
}
const CONF: Record<string, number> = { low: 0, medium: 1, high: 2 }

/** Whether an assessment meets the strategy's entry criteria, with every reason either way. */
export function entrySignal(a: Assessment, p: StrategyParams): { enter: boolean; reasons: string[] } {
  const reasons: string[] = []
  const ok1 = a.classification === 'buy-watch'
  reasons.push(`${ok1 ? '✓' : '✗'} TickR assessment is ${a.classification.replace('-', ' ').toUpperCase()}${ok1 ? '' : ' (needs BUY WATCH)'}`)
  const ok2 = a.score >= p.minScore
  reasons.push(`${ok2 ? '✓' : '✗'} score ${a.score} ${ok2 ? '≥' : '<'} ${p.minScore}`)
  const ok3 = CONF[a.confidence] >= CONF[p.minConfidence]
  reasons.push(`${ok3 ? '✓' : '✗'} confidence ${a.confidence} (needs ${p.minConfidence} or better)`)
  return { enter: ok1 && ok2 && ok3, reasons }
}
export function levels(entryMicro: number, p: StrategyParams): { stopMicro: number; targetMicro: number } {
  const stop = Math.round(entryMicro * (1 - p.stopPct))
  return { stopMicro: stop, targetMicro: Math.round(entryMicro + p.rewardRisk * (entryMicro - stop)) }
}
/** Exit rule for an open position at the current mark. */
export function exitSignal(o: { markMicro: number; stopMicro: number; targetMicro: number; openedAt: string; at: Date; assessment: Assessment | null; p: StrategyParams }): { exit: boolean; reason: string } {
  if (o.markMicro <= o.stopMicro) return { exit: true, reason: `Stop-loss: ${(o.markMicro / MICRO).toFixed(2)} ≤ stop ${(o.stopMicro / MICRO).toFixed(2)}` }
  if (o.markMicro >= o.targetMicro) return { exit: true, reason: `Target reached: ${(o.markMicro / MICRO).toFixed(2)} ≥ ${(o.targetMicro / MICRO).toFixed(2)}` }
  const days = (o.at.getTime() - Date.parse(o.openedAt)) / 86400_000
  if (days >= o.p.maxHoldingDays) return { exit: true, reason: `Holding period of ${o.p.maxHoldingDays} days reached` }
  if (o.p.exitOnSellReview && o.assessment?.classification === 'sell-review') return { exit: true, reason: 'TickR assessment turned SELL REVIEW' }
  return { exit: false, reason: '' }
}
/** A stop raised to break-even once the price is far enough into the target (stops only ever move up). */
export function trailedStop(o: { entryMicro: number; stopMicro: number; targetMicro: number; markMicro: number; p: StrategyParams }): number {
  if (o.p.breakEvenAt <= 0) return o.stopMicro
  const trigger = o.entryMicro + o.p.breakEvenAt * (o.targetMicro - o.entryMicro)
  return o.markMicro >= trigger ? Math.max(o.stopMicro, o.entryMicro) : o.stopMicro
}

// ================================================================ performance
export interface ClosedTrade {
  decisionId: string
  symbol: string
  sector: string | null
  strategy: string
  openedAt: string
  closedAt: string
  costMicro: number
  pnlMicro: number
  /** Net return on the cost basis. */
  ret: number
  expectedRet: number | null
  exitReason: string
  /** Did the price move the way the thesis predicted (up)? */
  directionCorrect: boolean
  hitTarget: boolean
  hitStop: boolean
  /** Benchmark trend when the trade was opened. */
  regime: 'rising' | 'falling' | 'unknown'
}
export interface PerfStats {
  trades: number
  wins: number
  losses: number
  winRate: number | null
  /** 95% Wilson interval for the win rate (how uncertain it is with this many trades). */
  winRateCI: [number, number] | null
  avgWin: number | null
  avgLoss: number | null
  profitFactor: number | null
  avgHoldingDays: number | null
  predictionAccuracy: number | null
  targetHitRate: number | null
  totalPnlMicro: number
}
export function wilson(k: number, n: number, z = 1.96): [number, number] | null {
  if (!n) return null
  const p = k / n
  const d = 1 + (z * z) / n
  const c = p + (z * z) / (2 * n)
  const m = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))
  return [Math.max(0, (c - m) / d), Math.min(1, (c + m) / d)]
}
export function tradeStats(t: ClosedTrade[]): PerfStats {
  const wins = t.filter((x) => x.pnlMicro > 0)
  const losses = t.filter((x) => x.pnlMicro <= 0)
  const gw = wins.reduce((a, x) => a + x.pnlMicro, 0)
  const gl = -losses.reduce((a, x) => a + x.pnlMicro, 0)
  const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)
  return {
    trades: t.length,
    wins: wins.length,
    losses: losses.length,
    winRate: t.length ? wins.length / t.length : null,
    winRateCI: wilson(wins.length, t.length),
    avgWin: mean(wins.map((x) => x.ret)),
    avgLoss: mean(losses.map((x) => x.ret)),
    profitFactor: gl > 0 ? gw / gl : gw > 0 ? Infinity : null,
    avgHoldingDays: mean(t.map((x) => (Date.parse(x.closedAt) - Date.parse(x.openedAt)) / 86400_000)),
    predictionAccuracy: t.length ? t.filter((x) => x.directionCorrect).length / t.length : null,
    targetHitRate: t.length ? t.filter((x) => x.hitTarget).length / t.length : null,
    totalPnlMicro: t.reduce((a, x) => a + x.pnlMicro, 0)
  }
}

export interface EquityPoint {
  day: string
  equityMicro: number
  benchmarkMicro: number | null
}
export interface CurveStats {
  days: number
  ret: number | null
  benchmarkRet: number | null
  maxDrawdown: number | null
  /** Annualised only with ≥ 90 days of history (shorter periods would mislead). */
  annualized: number | null
  /** Daily Sharpe × √252 (risk-free rate 0), only with ≥ 20 daily returns. */
  sharpe: number | null
  volatility: number | null
}
export function curveStats(points: EquityPoint[]): CurveStats {
  const p = [...points].sort((a, b) => a.day.localeCompare(b.day))
  if (p.length < 2) return { days: p.length, ret: null, benchmarkRet: null, maxDrawdown: p.length ? 0 : null, annualized: null, sharpe: null, volatility: null }
  const first = p[0]
  const last = p[p.length - 1]
  const ret = last.equityMicro / first.equityMicro - 1
  const b0 = p.find((x) => x.benchmarkMicro)?.benchmarkMicro ?? null
  const b1 = [...p].reverse().find((x) => x.benchmarkMicro)?.benchmarkMicro ?? null
  let peak = -Infinity
  let mdd = 0
  for (const x of p) {
    peak = Math.max(peak, x.equityMicro)
    mdd = Math.max(mdd, 1 - x.equityMicro / peak)
  }
  const span = (Date.parse(last.day) - Date.parse(first.day)) / 86400_000
  const daily = p.slice(1).map((x, i) => x.equityMicro / p[i].equityMicro - 1)
  const mean = daily.reduce((a, b) => a + b, 0) / daily.length
  const sd = Math.sqrt(daily.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, daily.length - 1))
  return { days: Math.round(span), ret, benchmarkRet: b0 && b1 ? b1 / b0 - 1 : null, maxDrawdown: mdd, annualized: span >= 90 ? (1 + ret) ** (365 / span) - 1 : null, sharpe: daily.length >= 20 && sd > 0 ? (mean / sd) * Math.sqrt(252) : null, volatility: daily.length >= 20 ? sd * Math.sqrt(252) : null }
}

/** Plain-language limits on what the numbers can show. */
export function reliabilityNote(trades: number, days: number): string {
  if (trades === 0) return 'No completed trades yet: nothing can be concluded about the strategy.'
  if (trades < 30 || days < 90) return `Only ${trades} completed trade${trades === 1 ? '' : 's'} over ${days} day${days === 1 ? '' : 's'}. Results this short are dominated by chance; they do not establish that the strategy works.`
  return `${trades} completed trades over ${days} days. Still a simulation: real fills, taxes and behaviour differ, and past results do not predict future ones.`
}

// ================================================================ records and views (shared with the interface)
export interface Decision {
  id: string
  accountId: number
  kind: 'entry' | 'no-trade'
  symbol: string
  exchange: string
  company: string
  sector: string | null
  at: string
  marketPriceMicro: number | null
  entryMicro: number | null
  targetMicro: number | null
  stopMicro: number | null
  qtyMicro: number | null
  thesis: string
  evidence: { label: string; value: string; points?: number }[]
  news: { title: string; url: string; source: string; publishedAt: string | null }[]
  bull: string[]
  bear: string[]
  risks: string[]
  holdingDays: number | null
  confidence: number | null
  strategyId: string
  strategyVersion: number
  sources: { what: string; source: string; asOf: string | null }[]
  market: Record<string, unknown>
  reasons: string[]
}
export interface JournalEvent {
  id: number
  decisionId: string
  at: string
  kind: 'order' | 'fill' | 'update' | 'risk' | 'exit-signal' | 'close' | 'review' | 'note' | 'outage'
  priceMicro: number | null
  priceSource: string | null
  priceAsOf: string | null
  payload: Record<string, unknown>
}
export interface StrategyVersion {
  id: string
  version: number
  name: string
  description: string
  params: StrategyParams
  parentVersion: number | null
  rationale: string
  createdBy: string
  createdAt: string
  status: 'active' | 'candidate' | 'retired' | 'rejected'
  accountId: number | null
}


export type LedgerView = LedgerRow & { refPriceMicro: number | null; spreadMicro: number; slippageMicro: number; priceSource: string | null; priceAsOf: string | null; estimated: string[]; orderId: number | null; note: string }
export type JournalRow = Decision & { status: 'win' | 'loss' | 'open' | 'pending' | 'no-trade'; trade: ClosedTrade | null }
export interface DecisionDetail {
  decision: Decision
  events: JournalEvent[]
  fills: LedgerView[]
  orders: { id: number; side: string; qtyMicro: number; createdAt: string; history: { at: string; status: string; filledMicro: number; note: string }[] }[]
  trade: ClosedTrade | null
  levels: { stopMicro: number; targetMicro: number } | null
}
export interface ReplayFrame {
  at: string
  label: string
  priceMicro: number | null
  priceAsOf: string | null
  qtyMicro: number
  stopMicro: number | null
  targetMicro: number | null
  unrealizedMicro: number | null
  realizedMicro: number
  note: string
}
export type StateView = AccountState & { dayChangeMicro: number | null }
export interface WindowStats {
  trades: PerfStats
  curve: CurveStats
  note: string
}
export interface PaperPerformance {
  accountId: number
  state: StateView
  windows: { d30: WindowStats; d90: WindowStats; d180: WindowStats; d365: WindowStats; all: WindowStats }
  bySector: { key: string; stats: PerfStats }[]
  byStrategy: { key: string; stats: PerfStats }[]
  byRegime: { key: string; stats: PerfStats }[]
  curve: EquityPoint[]
  benchmark: string
  strategies: (StrategyVersion & { trades: PerfStats; forwardTest: { accountId: number; state: StateView; closed: number; eligible: boolean } | null })[]
  cycles: { at: string; summary: string; notes: string[] }[]
}
export interface PaperOverview {
  account: { id: number; name: string; startingCashMicro: number; createdAt: string }
  state: StateView
  settings: PaperSettings
  session: Session
  tsx: Session
  orders: { id: number; decisionId: string; side: 'buy' | 'sell'; symbol: string; exchange: string; qtyMicro: number; filledMicro: number; status: string; createdAt: string }[]
  strategy: StrategyVersion
  candidates: StrategyVersion[]
  lastCycle: { at: string; summary: string } | null
  credits: { used: number; limit: number | null }
  dataConfigured: boolean
}
