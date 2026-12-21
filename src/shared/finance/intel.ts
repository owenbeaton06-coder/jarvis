// TICKR INTELLIGENCE — the analytical engine. Pure functions over real data (price bars, annual
// statements, holdings, past assessments): technical analysis, fundamental analysis, a transparent
// multi-dimensional scorecard, portfolio risk (correlation, concentration, beta, VaR, scenarios) and
// calibration of past conclusions. Nothing here fetches, guesses or fills gaps: a missing input is
// reported as missing and lowers confidence; it never counts as good news.
import type { Candle } from './market'

// ---------------------------------------------------------------- types

export interface AnnualYear {
  fiscalDate: string
  revenue: number | null
  grossProfit: number | null
  operatingIncome: number | null
  netIncome: number | null
  epsDiluted: number | null
  freeCashFlow: number | null
  operatingCashFlow: number | null
  capex: number | null
  totalDebt: number | null
  cash: number | null
  equity: number | null
  investedCapital: number | null
  totalAssets: number | null
  currentAssets: number | null
  currentLiabilities: number | null
  shares: number | null
}

export interface AnnualFinancials {
  symbol: string
  /** Reporting currency of the statements (may differ from the trading currency, e.g. a US-listed ADR). */
  currency: string | null
  years: AnnualYear[]
  marketCap: number | null
  trailingPe: number | null
  forwardPe: number | null
  priceToSales: number | null
  priceToBook: number | null
  evToEbitda: number | null
  ratiosAsOf: string | null
  source: string
  fetchedAt: string
}

export type Tone = 'good' | 'bad' | 'neutral' | 'warn'

export interface Reading {
  key: string
  label: string
  value: number | null
  display: string
  /** What the number means, in plain language. */
  meaning: string
  tone: Tone
}

export interface TechnicalReport {
  asOf: string | null
  bars: number
  last: number | null
  sma20: number | null
  sma50: number | null
  sma200: number | null
  rsi14: number | null
  macd: { line: number; signal: number; hist: number } | null
  /** Annualised volatility of daily returns over the last 60 sessions. */
  volatility: number | null
  /** Average true range as a share of price (14 sessions). */
  atrPct: number | null
  returns: { m1: number | null; m3: number | null; m6: number | null; y1: number | null }
  relative: { benchmark: string; m3: number | null; m6: number | null } | null
  /** Average volume of the last 20 sessions ÷ the previous 60. */
  volumeTrend: number | null
  support: number[]
  resistance: number[]
  fromHigh: number | null
  maxDrawdown: number | null
  trend: 'up' | 'down' | 'sideways' | 'unknown'
  readings: Reading[]
  limitations: string[]
}

export interface FundamentalReport {
  currency: string | null
  latestYear: string | null
  readings: Reading[]
  /** Short plain-language observations derived from the readings. */
  notes: string[]
  missing: string[]
}

export interface ScoreInput {
  label: string
  value: string
  /** 0–100 contribution of this input before averaging. */
  points: number
}

export interface ScoreDimension {
  key: 'quality' | 'growth' | 'valuation' | 'risk' | 'momentum' | 'sentiment'
  label: string
  /** 0–100; null when no input was available. Higher is always more favourable (for risk: safer). */
  score: number | null
  /** Share of this dimension's inputs that were available (0–1). */
  coverage: number
  inputs: ScoreInput[]
  missing: string[]
  method: string
}

export interface ScoreCard {
  dimensions: ScoreDimension[]
  /** 0–100, shrunk toward 50 for every missing input; null when almost nothing was available. */
  overall: number | null
  assessment: 'Strong' | 'Favourable' | 'Mixed' | 'Weak' | 'Poor' | 'Insufficient data'
  confidence: 'low' | 'medium' | 'high'
  /** Weighted share of inputs available (0–1). */
  coverage: number
  method: string
  caveats: string[]
}

// ---------------------------------------------------------------- maths

export const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN)
export function stdev(xs: readonly number[]): number {
  if (xs.length < 2) return NaN
  const m = mean(xs)
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1))
}
export function sma(xs: readonly number[], n: number): number | null {
  return xs.length >= n ? mean(xs.slice(-n)) : null
}
export function emaSeries(xs: readonly number[], n: number): number[] {
  const k = 2 / (n + 1)
  const out: number[] = []
  xs.forEach((x, i) => out.push(i === 0 ? x : x * k + out[i - 1] * (1 - k)))
  return out
}
/** Wilder RSI over the last `n` periods (needs n+1 closes). */
export function rsi(closes: readonly number[], n = 14): number | null {
  if (closes.length < n + 1) return null
  let gain = 0
  let loss = 0
  for (let i = 1; i <= n; i++) {
    const d = closes[i] - closes[i - 1]
    if (d > 0) gain += d
    else loss -= d
  }
  gain /= n
  loss /= n
  for (let i = n + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1]
    gain = (gain * (n - 1) + Math.max(d, 0)) / n
    loss = (loss * (n - 1) + Math.max(-d, 0)) / n
  }
  if (loss === 0) return gain === 0 ? 50 : 100
  return 100 - 100 / (1 + gain / loss)
}
export function macd(closes: readonly number[]): { line: number; signal: number; hist: number } | null {
  if (closes.length < 35) return null
  const e12 = emaSeries(closes, 12)
  const e26 = emaSeries(closes, 26)
  const line = closes.map((_, i) => e12[i] - e26[i]).slice(25)
  const sig = emaSeries(line, 9)
  const l = line[line.length - 1]
  const s = sig[sig.length - 1]
  return { line: l, signal: s, hist: l - s }
}
export const dailyReturns = (closes: readonly number[]) => closes.slice(1).map((c, i) => c / closes[i] - 1)
export function annualVol(closes: readonly number[], window = 60): number | null {
  const r = dailyReturns(closes.slice(-(window + 1)))
  return r.length >= 20 ? stdev(r) * Math.sqrt(252) : null
}
export function maxDrawdown(closes: readonly number[]): number | null {
  if (closes.length < 2) return null
  let peak = closes[0]
  let worst = 0
  for (const c of closes) {
    peak = Math.max(peak, c)
    worst = Math.min(worst, c / peak - 1)
  }
  return worst
}
const ret = (closes: readonly number[], n: number) => (closes.length > n ? closes[closes.length - 1] / closes[closes.length - 1 - n] - 1 : null)
export function pearson(a: readonly number[], b: readonly number[]): number | null {
  const n = Math.min(a.length, b.length)
  if (n < 20) return null
  const x = a.slice(-n)
  const y = b.slice(-n)
  const mx = mean(x)
  const my = mean(y)
  let sxy = 0
  let sxx = 0
  let syy = 0
  for (let i = 0; i < n; i++) {
    sxy += (x[i] - mx) * (y[i] - my)
    sxx += (x[i] - mx) ** 2
    syy += (y[i] - my) ** 2
  }
  return sxx && syy ? sxy / Math.sqrt(sxx * syy) : null
}
export function percentile(xs: readonly number[], p: number): number | null {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  const i = (s.length - 1) * p
  const lo = Math.floor(i)
  const hi = Math.ceil(i)
  return s[lo] + (s[hi] - s[lo]) * (i - lo)
}
const clamp = (x: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, x))
/** Linear map of x from [a, b] onto [0, 100] (a may be greater than b for "lower is better"). */
const scale = (x: number, a: number, b: number) => clamp(((x - a) / (b - a)) * 100)
const pc = (x: number | null, d = 1) => (x === null ? '—' : `${x >= 0 ? '+' : ''}${(x * 100).toFixed(d)}%`)
const pcPlain = (x: number | null, d = 1) => (x === null ? '—' : `${(x * 100).toFixed(d)}%`)
export function compactNum(n: number | null): string {
  if (n === null) return '—'
  const a = Math.abs(n)
  return a >= 1e12 ? `${(n / 1e12).toFixed(2)}T` : a >= 1e9 ? `${(n / 1e9).toFixed(2)}B` : a >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : a >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : n.toFixed(2)
}

// ---------------------------------------------------------------- technical

/** Price levels where the stock repeatedly turned (swing highs/lows), clustered within 2.5%. */
export function levels(bars: readonly Candle[], last: number): { support: number[]; resistance: number[] } {
  const b = bars.slice(-250)
  const pts: number[] = []
  const w = 5
  for (let i = w; i < b.length - w; i++) {
    const lo = b[i].low ?? b[i].close
    const hi = b[i].high ?? b[i].close
    const win = b.slice(i - w, i + w + 1)
    if (win.every((x) => (x.low ?? x.close) >= lo)) pts.push(lo)
    if (win.every((x) => (x.high ?? x.close) <= hi)) pts.push(hi)
  }
  const clusters: { level: number; n: number }[] = []
  for (const p of pts.sort((a, z) => a - z)) {
    const c = clusters.find((x) => Math.abs(p / x.level - 1) <= 0.025)
    if (c) {
      c.level = (c.level * c.n + p) / (c.n + 1)
      c.n++
    } else clusters.push({ level: p, n: 1 })
  }
  const ranked = clusters.filter((c) => c.n >= 2).sort((a, z) => z.n - a.n)
  return {
    support: ranked.filter((c) => c.level < last * 0.995).sort((a, z) => z.level - a.level).slice(0, 2).map((c) => +c.level.toPrecision(5)),
    resistance: ranked.filter((c) => c.level > last * 1.005).sort((a, z) => a.level - z.level).slice(0, 2).map((c) => +c.level.toPrecision(5))
  }
}

export function technical(bars: readonly Candle[], benchmark?: { name: string; bars: readonly Candle[] } | null): TechnicalReport {
  const closes = bars.map((b) => b.close)
  const last = closes.length ? closes[closes.length - 1] : null
  const lim: string[] = ['Indicators describe past prices only; they do not predict future moves.']
  if (closes.length < 200) lim.push(`Only ${closes.length} sessions of history: the 200-day average${closes.length < 50 ? ', the 50-day average' : ''} and some readings are unavailable.`)
  const s20 = sma(closes, 20)
  const s50 = sma(closes, 50)
  const s200 = sma(closes, 200)
  const r = rsi(closes)
  const m = macd(closes)
  const vol = annualVol(closes)
  const trs: number[] = []
  for (let i = Math.max(1, bars.length - 14); i < bars.length; i++) {
    const h = bars[i].high
    const l = bars[i].low
    if (h === null || l === null) continue
    const pcl = bars[i - 1].close
    trs.push(Math.max(h - l, Math.abs(h - pcl), Math.abs(l - pcl)))
  }
  const atrPct = trs.length >= 10 && last ? mean(trs) / last : null
  const vols = bars.map((b) => b.volume ?? 0)
  const v20 = vols.length >= 80 ? mean(vols.slice(-20)) : null
  const v60 = vols.length >= 80 ? mean(vols.slice(-80, -20)) : null
  const volumeTrend = v20 !== null && v60 ? v20 / v60 : null
  const yr = closes.slice(-252)
  const hi = yr.length ? Math.max(...yr) : null
  const returns = { m1: ret(closes, 21), m3: ret(closes, 63), m6: ret(closes, 126), y1: ret(closes, 252) }
  let relative: TechnicalReport['relative'] = null
  if (benchmark && benchmark.bars.length > 63) {
    const bc = benchmark.bars.map((b) => b.close)
    const r3 = ret(bc, 63)
    const r6 = ret(bc, 126)
    relative = { benchmark: benchmark.name, m3: returns.m3 !== null && r3 !== null ? returns.m3 - r3 : null, m6: returns.m6 !== null && r6 !== null ? returns.m6 - r6 : null }
  }
  const trend: TechnicalReport['trend'] = last === null || s50 === null ? 'unknown' : s200 !== null ? (last > s50 && s50 > s200 ? 'up' : last < s50 && s50 < s200 ? 'down' : 'sideways') : last > s50 * 1.02 ? 'up' : last < s50 * 0.98 ? 'down' : 'sideways'
  const lv = last !== null && bars.length >= 30 ? levels(bars, last) : { support: [], resistance: [] }
  const readings: Reading[] = []
  if (last !== null && s50 !== null)
    readings.push({ key: 'sma50', label: 'Price vs 50-day average', value: last / s50 - 1, display: pc(last / s50 - 1), meaning: last > s50 ? 'Trading above its average of the last ~2.5 months: the medium-term trend is up.' : 'Trading below its average of the last ~2.5 months: the medium-term trend is down.', tone: last > s50 ? 'good' : 'bad' })
  if (last !== null && s200 !== null)
    readings.push({ key: 'sma200', label: 'Price vs 200-day average', value: last / s200 - 1, display: pc(last / s200 - 1), meaning: last > s200 ? 'Above its long-term (~10-month) average — the long-term trend is intact.' : 'Below its long-term (~10-month) average — often read as a long-term downtrend.', tone: last > s200 ? 'good' : 'bad' })
  if (s50 !== null && s200 !== null)
    readings.push({ key: 'cross', label: '50-day vs 200-day', value: s50 / s200 - 1, display: s50 > s200 ? 'Above (bullish alignment)' : 'Below (bearish alignment)', meaning: 'When the shorter average sits above the longer one, momentum has been positive for months; crossings lag turning points.', tone: s50 > s200 ? 'good' : 'bad' })
  if (r !== null)
    readings.push({ key: 'rsi', label: 'RSI (14)', value: r, display: r.toFixed(1), meaning: r >= 70 ? 'Above 70: the stock has risen fast and is “overbought” — gains are stretched, though strong trends can stay overbought.' : r <= 30 ? 'Below 30: the stock has fallen fast and is “oversold” — selling may be exhausted, or the decline may continue.' : 'Between 30 and 70: no extreme in recent buying or selling pressure.', tone: r >= 70 ? 'warn' : r <= 30 ? 'warn' : 'neutral' })
  if (m)
    readings.push({ key: 'macd', label: 'MACD histogram', value: m.hist, display: m.hist.toFixed(3), meaning: m.hist > 0 ? 'Short-term momentum is stronger than its recent average (positive).' : 'Short-term momentum is weaker than its recent average (negative).', tone: m.hist > 0 ? 'good' : 'bad' })
  if (vol !== null)
    readings.push({ key: 'vol', label: 'Volatility (annualised, 60d)', value: vol, display: pcPlain(vol, 0), meaning: vol > 0.6 ? 'Very volatile: daily swings are large; position size matters.' : vol > 0.35 ? 'More volatile than a typical large company.' : vol > 0.18 ? 'Typical volatility for a single stock.' : 'Low volatility.', tone: vol > 0.6 ? 'bad' : vol > 0.35 ? 'warn' : 'neutral' })
  if (relative?.m6 !== null && relative?.m6 !== undefined)
    readings.push({ key: 'rel', label: `6-month return vs ${relative.benchmark}`, value: relative.m6, display: pc(relative.m6), meaning: relative.m6 > 0 ? `Has outperformed ${relative.benchmark} over six months.` : `Has lagged ${relative.benchmark} over six months.`, tone: relative.m6 > 0 ? 'good' : 'bad' })
  if (volumeTrend !== null)
    readings.push({ key: 'volume', label: 'Volume trend (20d ÷ prior 60d)', value: volumeTrend, display: `${volumeTrend.toFixed(2)}×`, meaning: volumeTrend > 1.4 ? 'Trading activity has risen sharply — something is drawing attention.' : volumeTrend < 0.7 ? 'Trading activity has faded.' : 'Normal trading activity.', tone: volumeTrend > 1.4 ? 'warn' : 'neutral' })
  if (last !== null && hi !== null)
    readings.push({ key: 'high', label: 'From 52-week high', value: last / hi - 1, display: pc(last / hi - 1), meaning: last / hi - 1 > -0.05 ? 'Near its 52-week high.' : last / hi - 1 < -0.3 ? 'Far below its 52-week high — a deep decline.' : 'Below its 52-week high.', tone: last / hi - 1 < -0.3 ? 'bad' : 'neutral' })
  if (!bars.some((b) => b.volume)) lim.push('No volume data from the source, so volume readings are unavailable.')
  lim.push('Support and resistance are estimates from past turning points, not guaranteed price floors or ceilings.')
  return { asOf: bars.length ? bars[bars.length - 1].t : null, bars: bars.length, last, sma20: s20, sma50: s50, sma200: s200, rsi14: r, macd: m, volatility: vol, atrPct, returns, relative, volumeTrend, support: lv.support, resistance: lv.resistance, fromHigh: last !== null && hi ? last / hi - 1 : null, maxDrawdown: maxDrawdown(yr), trend, readings, limitations: lim }
}

/** Series for the chart overlays (null where the window is not yet full). */
export function overlays(closes: readonly number[]): { sma50: (number | null)[]; sma200: (number | null)[] } {
  const roll = (n: number) => closes.map((_, i) => (i + 1 >= n ? mean(closes.slice(i + 1 - n, i + 1)) : null))
  return { sma50: roll(50), sma200: roll(200) }
}

// ---------------------------------------------------------------- fundamental

const growth = (a: number | null | undefined, b: number | null | undefined) => (a != null && b != null && b !== 0 && b > 0 ? a / b - 1 : null)
function cagr(first: number | null, last: number | null, years: number): number | null {
  if (first === null || last === null || first <= 0 || last <= 0 || years <= 0) return null
  return (last / first) ** (1 / years) - 1
}

export interface FundamentalFigures {
  revenueGrowth: number | null
  revenueCagr3: number | null
  earningsGrowth: number | null
  grossMargin: number | null
  operatingMargin: number | null
  netMargin: number | null
  fcf: number | null
  fcfMargin: number | null
  fcfYield: number | null
  netDebt: number | null
  debtToEquity: number | null
  netDebtToFcf: number | null
  currentRatio: number | null
  roe: number | null
  roic: number | null
  profitableYears: number
  years: number
  pe: number | null
  ps: number | null
  pb: number | null
  evEbitda: number | null
  marketCap: number | null
}

export function figures(f: AnnualFinancials | null, opts: { marketCapTradingCcy?: number | null } = {}): FundamentalFigures {
  const ys = f?.years ?? []
  const L = ys[ys.length - 1]
  const P = ys[ys.length - 2]
  const F3 = ys.length >= 4 ? ys[ys.length - 4] : ys[0]
  const rev = L?.revenue ?? null
  const fcf = L?.freeCashFlow ?? (L?.operatingCashFlow != null && L?.capex != null ? L.operatingCashFlow + L.capex : null)
  const netDebt = L?.totalDebt != null && L?.cash != null ? L.totalDebt - L.cash : null
  const marketCap = f?.marketCap ?? opts.marketCapTradingCcy ?? null
  // Market cap is in the trading currency; statements may be in another (e.g. CNY). Only compare when the
  // statement currency is unknown or the ratio came from the same source (Yahoo's trailing P/S implies one).
  const sameCcy = !f?.currency || ['USD', 'CAD'].includes(f.currency)
  return {
    revenueGrowth: growth(rev, P?.revenue),
    revenueCagr3: F3 && L && F3 !== L ? cagr(F3.revenue, rev, Math.max(1, ys.indexOf(L) - ys.indexOf(F3))) : null,
    earningsGrowth: L?.netIncome != null && P?.netIncome != null && P.netIncome > 0 ? L.netIncome / P.netIncome - 1 : null,
    grossMargin: rev && L?.grossProfit != null ? L.grossProfit / rev : null,
    operatingMargin: rev && L?.operatingIncome != null ? L.operatingIncome / rev : null,
    netMargin: rev && L?.netIncome != null ? L.netIncome / rev : null,
    fcf,
    fcfMargin: rev && fcf !== null ? fcf / rev : null,
    // FCF ÷ market value. With a price/sales ratio this needs no currency conversion: (FCF/revenue) ÷ (P/S).
    fcfYield: fcf !== null && rev && f?.priceToSales ? fcf / rev / f.priceToSales : fcf !== null && marketCap && sameCcy ? fcf / marketCap : null,
    netDebt,
    debtToEquity: L?.totalDebt != null && L?.equity ? L.totalDebt / L.equity : null,
    netDebtToFcf: netDebt !== null && fcf !== null && fcf > 0 ? netDebt / fcf : null,
    currentRatio: L?.currentAssets != null && L?.currentLiabilities ? L.currentAssets / L.currentLiabilities : null,
    roe: L?.netIncome != null && L?.equity && L.equity > 0 ? L.netIncome / ((L.equity + (P?.equity ?? L.equity)) / 2) : null,
    roic: L?.operatingIncome != null && L?.investedCapital && L.investedCapital > 0 ? (L.operatingIncome * 0.79) / L.investedCapital : null,
    profitableYears: ys.filter((y) => (y.netIncome ?? 0) > 0).length,
    years: ys.length,
    pe: f?.trailingPe ?? null,
    ps: f?.priceToSales ?? null,
    pb: f?.priceToBook ?? null,
    evEbitda: f?.evToEbitda ?? null,
    marketCap
  }
}

export function fundamental(f: AnnualFinancials | null): FundamentalReport {
  if (!f || !f.years.length) return { currency: f?.currency ?? null, latestYear: null, readings: [], notes: [], missing: ['financial statements'] }
  const x = figures(f)
  const R: Reading[] = []
  const add = (key: string, label: string, value: number | null, display: string, meaning: string, tone: Tone) => value !== null && R.push({ key, label, value, display, meaning, tone })
  add('revg', 'Revenue growth (latest year)', x.revenueGrowth, pc(x.revenueGrowth), x.revenueGrowth !== null && x.revenueGrowth > 0.15 ? 'Sales are growing quickly.' : x.revenueGrowth !== null && x.revenueGrowth < 0 ? 'Sales shrank last year.' : 'Sales grew modestly.', x.revenueGrowth === null ? 'neutral' : x.revenueGrowth > 0.08 ? 'good' : x.revenueGrowth < 0 ? 'bad' : 'neutral')
  add('rev3', 'Revenue growth (3-yr yearly avg)', x.revenueCagr3, pc(x.revenueCagr3), 'Smooths one-off years: the steady pace at which the business has been growing.', x.revenueCagr3 === null ? 'neutral' : x.revenueCagr3 > 0.08 ? 'good' : x.revenueCagr3 < 0 ? 'bad' : 'neutral')
  add('epsg', 'Earnings growth (latest year)', x.earningsGrowth, pc(x.earningsGrowth), 'Change in net profit. Profit can swing more than sales because of one-off items.', x.earningsGrowth === null ? 'neutral' : x.earningsGrowth > 0.1 ? 'good' : x.earningsGrowth < -0.1 ? 'bad' : 'neutral')
  add('gm', 'Gross margin', x.grossMargin, pcPlain(x.grossMargin), 'Of each dollar of sales, what is left after the direct cost of the product. High margins often signal pricing power.', x.grossMargin === null ? 'neutral' : x.grossMargin > 0.5 ? 'good' : x.grossMargin < 0.2 ? 'warn' : 'neutral')
  add('om', 'Operating margin', x.operatingMargin, pcPlain(x.operatingMargin), 'Profit from running the business per dollar of sales, before interest and tax.', x.operatingMargin === null ? 'neutral' : x.operatingMargin > 0.2 ? 'good' : x.operatingMargin < 0 ? 'bad' : 'neutral')
  add('nm', 'Net margin', x.netMargin, pcPlain(x.netMargin), 'Bottom-line profit per dollar of sales.', x.netMargin === null ? 'neutral' : x.netMargin > 0.15 ? 'good' : x.netMargin < 0 ? 'bad' : 'neutral')
  add('fcf', 'Free cash flow', x.fcf, `${compactNum(x.fcf)} ${f.currency ?? ''}`.trim(), x.fcf !== null && x.fcf > 0 ? 'Cash left after running and investing in the business — it funds dividends, buybacks and debt repayment.' : 'The business consumed more cash than it generated; it depends on cash reserves or financing.', x.fcf === null ? 'neutral' : x.fcf > 0 ? 'good' : 'bad')
  add('fcfm', 'Free-cash-flow margin', x.fcfMargin, pcPlain(x.fcfMargin), 'How much of each dollar of sales turns into spare cash.', x.fcfMargin === null ? 'neutral' : x.fcfMargin > 0.15 ? 'good' : x.fcfMargin < 0 ? 'bad' : 'neutral')
  add('roe', 'Return on equity', x.roe, pcPlain(x.roe), 'Profit earned on shareholders’ money. Above ~15% is strong; debt can inflate it.', x.roe === null ? 'neutral' : x.roe > 0.15 ? 'good' : x.roe < 0.05 ? 'bad' : 'neutral')
  add('roic', 'Return on invested capital', x.roic, pcPlain(x.roic), 'After-tax operating profit on all capital (debt and equity) — the best single gauge of business quality. Above ~12% suggests a competitive advantage.', x.roic === null ? 'neutral' : x.roic > 0.12 ? 'good' : x.roic < 0.05 ? 'bad' : 'neutral')
  add('nd', 'Net debt (debt − cash)', x.netDebt, `${compactNum(x.netDebt)} ${f.currency ?? ''}`.trim(), x.netDebt !== null && x.netDebt < 0 ? 'More cash than debt — a strong balance sheet.' : 'Debt exceeds cash.', x.netDebt === null ? 'neutral' : x.netDebt < 0 ? 'good' : 'neutral')
  add('ndfcf', 'Net debt ÷ free cash flow', x.netDebtToFcf, x.netDebtToFcf === null ? '—' : `${x.netDebtToFcf.toFixed(1)} yrs`, 'Years of current free cash flow needed to repay net debt. Under 3 is comfortable.', x.netDebtToFcf === null ? 'neutral' : x.netDebtToFcf > 5 ? 'bad' : x.netDebtToFcf < 3 ? 'good' : 'warn')
  add('de', 'Debt ÷ equity', x.debtToEquity, x.debtToEquity === null ? '—' : x.debtToEquity.toFixed(2), 'Borrowing relative to shareholders’ capital. Banks and utilities normally run higher.', x.debtToEquity === null ? 'neutral' : x.debtToEquity > 2 ? 'bad' : x.debtToEquity < 0.5 ? 'good' : 'neutral')
  add('cr', 'Current ratio', x.currentRatio, x.currentRatio === null ? '—' : x.currentRatio.toFixed(2), 'Short-term assets ÷ short-term bills. Below 1 can mean tight liquidity.', x.currentRatio === null ? 'neutral' : x.currentRatio < 1 ? 'warn' : 'neutral')
  add('pe', 'Price ÷ earnings (trailing)', x.pe, x.pe === null ? '—' : x.pe.toFixed(1), 'What investors pay per dollar of last year’s profit. Compare with the company’s own history and peers; growth companies carry higher multiples.', x.pe === null ? 'neutral' : x.pe > 40 ? 'warn' : x.pe < 15 && x.pe > 0 ? 'good' : 'neutral')
  add('ps', 'Price ÷ sales', x.ps, x.ps === null ? '—' : x.ps.toFixed(2), 'Useful when profits are small or negative.', x.ps === null ? 'neutral' : x.ps > 10 ? 'warn' : 'neutral')
  add('fcfy', 'Free-cash-flow yield', x.fcfYield, pcPlain(x.fcfYield), 'Free cash flow ÷ market value: the cash return the business generates at today’s price.', x.fcfYield === null ? 'neutral' : x.fcfYield > 0.05 ? 'good' : x.fcfYield < 0.01 ? 'warn' : 'neutral')
  const notes: string[] = []
  if (x.profitableYears === x.years && x.years >= 3) notes.push(`Profitable in each of the last ${x.years} reported years.`)
  else if (x.profitableYears === 0) notes.push('Not profitable in any reported year — valuation rests on future expectations.')
  if (x.roic !== null && x.roic > 0.15 && x.grossMargin !== null && x.grossMargin > 0.4) notes.push('High returns on capital with high gross margins — consistent with a durable competitive advantage (not proof of one).')
  if (x.revenueGrowth !== null && x.earningsGrowth !== null && x.revenueGrowth > 0 && x.earningsGrowth < 0) notes.push('Sales grew but profit fell: costs rose faster than revenue.')
  if (x.fcf !== null && x.fcf < 0 && x.netDebt !== null && x.netDebt > 0) notes.push('Burning cash while carrying net debt — watch financing needs.')
  if (f.currency && !['USD', 'CAD'].includes(f.currency)) notes.push(`Statements are reported in ${f.currency}; amounts are not converted.`)
  const missing = ['revenue', 'free cash flow', 'debt', 'equity', 'P/E'].filter((k) => (k === 'revenue' ? x.revenueGrowth === null : k === 'free cash flow' ? x.fcf === null : k === 'debt' ? x.netDebt === null : k === 'equity' ? x.roe === null : x.pe === null))
  return { currency: f.currency, latestYear: f.years[f.years.length - 1]?.fiscalDate ?? null, readings: R, notes, missing }
}

// ---------------------------------------------------------------- scorecard

const WEIGHTS: Record<ScoreDimension['key'], number> = { quality: 0.24, growth: 0.18, valuation: 0.18, risk: 0.16, momentum: 0.16, sentiment: 0.08 }

function dimension(key: ScoreDimension['key'], label: string, method: string, parts: [string, number | null, (v: number) => number, (v: number) => string][]): ScoreDimension {
  const inputs: ScoreInput[] = []
  const missing: string[] = []
  for (const [l, v, f, fmt] of parts) {
    if (v === null || !Number.isFinite(v)) missing.push(l)
    else inputs.push({ label: l, value: fmt(v), points: Math.round(f(v)) })
  }
  return { key, label, score: inputs.length ? Math.round(mean(inputs.map((i) => i.points))) : null, coverage: parts.length ? inputs.length / parts.length : 0, inputs, missing, method }
}

export interface Sentiment {
  /** −1 (negative) … +1 (positive). */
  score: number
  headlines: number
  method: string
}

export function scorecard(o: { tech: TechnicalReport | null; fin: AnnualFinancials | null; sentiment?: Sentiment | null; dataAgeDays?: number | null }): ScoreCard {
  const x = figures(o.fin)
  const t = o.tech
  const f1 = (v: number) => pc(v)
  const p1 = (v: number) => pcPlain(v)
  const n2 = (v: number) => v.toFixed(2)
  const dims: ScoreDimension[] = [
    dimension('quality', 'Fundamental quality', 'Average of: operating margin (0%→0, 30%→100), net margin (0→0, 25%→100), ROE (0→0, 25%→100), ROIC (0→0, 20%→100), free-cash-flow margin (−10%→0, 25%→100), and share of reported years that were profitable.', [
      ['Operating margin', x.operatingMargin, (v) => scale(v, 0, 0.3), p1],
      ['Net margin', x.netMargin, (v) => scale(v, 0, 0.25), p1],
      ['Return on equity', x.roe, (v) => scale(v, 0, 0.25), p1],
      ['Return on invested capital', x.roic, (v) => scale(v, 0, 0.2), p1],
      ['Free-cash-flow margin', x.fcfMargin, (v) => scale(v, -0.1, 0.25), p1],
      ['Profitable years', x.years ? x.profitableYears / x.years : null, (v) => v * 100, (v) => `${Math.round(v * x.years)} of ${x.years}`]
    ]),
    dimension('growth', 'Growth', 'Average of: latest revenue growth (−10%→0, 30%→100), 3-year revenue growth rate (−5%→0, 25%→100), latest earnings growth (−30%→0, 40%→100).', [
      ['Revenue growth (1 yr)', x.revenueGrowth, (v) => scale(v, -0.1, 0.3), f1],
      ['Revenue growth (3-yr rate)', x.revenueCagr3, (v) => scale(v, -0.05, 0.25), f1],
      ['Earnings growth (1 yr)', x.earningsGrowth, (v) => scale(v, -0.3, 0.4), f1]
    ]),
    dimension('valuation', 'Valuation (higher = cheaper)', 'Average of: trailing P/E (≤10→100, ≥50→0; losses→15), price/sales (≤1→100, ≥15→0), free-cash-flow yield (0%→0, 8%→100), EV/EBITDA (≤6→100, ≥30→0). Absolute thresholds — no peer or historical comparison is available, so read with the company’s growth in mind.', [
      ['P/E', x.pe, (v) => (v <= 0 ? 15 : scale(v, 50, 10)), (v) => v.toFixed(1)],
      ['Price/sales', x.ps, (v) => scale(v, 15, 1), n2],
      ['FCF yield', x.fcfYield, (v) => scale(v, 0, 0.08), p1],
      ['EV/EBITDA', x.evEbitda, (v) => (v <= 0 ? 15 : scale(v, 30, 6)), (v) => v.toFixed(1)]
    ]),
    dimension('risk', 'Financial risk (higher = safer)', 'Average of: debt/equity (≤0.3→100, ≥3→0), net debt ÷ FCF (net cash→100, ≥6 yrs→0), current ratio (0.6→0, 2→100), price volatility (15%→100, 80%→0), worst 1-year drawdown (−5%→100, −60%→0).', [
      ['Debt ÷ equity', x.debtToEquity, (v) => scale(v, 3, 0.3), n2],
      ['Net debt ÷ FCF', x.netDebt !== null && x.netDebt <= 0 ? -1 : x.netDebtToFcf, (v) => (v < 0 ? 100 : scale(v, 6, 0)), (v) => (v < 0 ? 'net cash' : `${v.toFixed(1)} yrs`)],
      ['Current ratio', x.currentRatio, (v) => scale(v, 0.6, 2), n2],
      ['Volatility', t?.volatility ?? null, (v) => scale(v, 0.8, 0.15), p1],
      ['Max drawdown (1 yr)', t?.maxDrawdown ?? null, (v) => scale(v, -0.6, -0.05), f1]
    ]),
    dimension('momentum', 'Technical momentum', 'Average of: price vs 50-day average (−15%→0, +15%→100), price vs 200-day average (−25%→0, +25%→100), 6-month return (−30%→0, +40%→100), 6-month return vs benchmark (−25%→0, +25%→100), RSI (penalised above 75 and below 25), MACD histogram sign (75 / 25).', [
      ['vs 50-day average', t?.last && t.sma50 ? t.last / t.sma50 - 1 : null, (v) => scale(v, -0.15, 0.15), f1],
      ['vs 200-day average', t?.last && t.sma200 ? t.last / t.sma200 - 1 : null, (v) => scale(v, -0.25, 0.25), f1],
      ['6-month return', t?.returns.m6 ?? null, (v) => scale(v, -0.3, 0.4), f1],
      ['6-month relative return', t?.relative?.m6 ?? null, (v) => scale(v, -0.25, 0.25), f1],
      ['RSI', t?.rsi14 ?? null, (v) => (v > 75 ? 45 : v < 25 ? 35 : scale(v, 25, 70)), (v) => v.toFixed(0)],
      ['MACD', t?.macd?.hist ?? null, (v) => (v > 0 ? 75 : 25), (v) => (v > 0 ? 'positive' : 'negative')]
    ]),
    dimension('sentiment', 'Sentiment', o.sentiment ? o.sentiment.method : 'From recent headlines, classified by the AI when it is connected. No sentiment is assumed when there is no classification.', [['Headline tone', o.sentiment ? o.sentiment.score : null, (v) => (v + 1) * 50, (v) => `${v >= 0 ? '+' : ''}${v.toFixed(2)} (${o.sentiment?.headlines ?? 0} headlines)`]])
  ]
  let sw = 0
  let acc = 0
  let cov = 0
  for (const d of dims) {
    const w = WEIGHTS[d.key]
    sw += w
    cov += w * d.coverage
    // Each missing input pulls the dimension toward neutral (50) instead of being ignored.
    if (d.score !== null) acc += w * (d.score * d.coverage + 50 * (1 - d.coverage))
    else acc += w * 50
  }
  const coverage = cov / sw
  const overall = coverage < 0.25 ? null : Math.round(acc / sw)
  const age = o.dataAgeDays ?? 0
  const confidence: ScoreCard['confidence'] = coverage >= 0.75 && age <= 5 ? 'high' : coverage >= 0.45 ? 'medium' : 'low'
  const assessment: ScoreCard['assessment'] = overall === null ? 'Insufficient data' : overall >= 68 ? 'Strong' : overall >= 57 ? 'Favourable' : overall >= 44 ? 'Mixed' : overall >= 33 ? 'Weak' : 'Poor'
  const caveats = ['Scores rank evidence; they are not forecasts or price targets, and two decimal places of certainty would be false precision.']
  if (coverage < 0.75) caveats.push(`Only ${Math.round(coverage * 100)}% of inputs were available; missing inputs pull the overall score toward a neutral 50 and lower confidence.`)
  if (o.fin?.currency && !['USD', 'CAD'].includes(o.fin.currency)) caveats.push(`Financial statements are in ${o.fin.currency}; yield ratios that mix currencies were skipped.`)
  if (age > 5) caveats.push(`Price data is ${Math.round(age)} days old.`)
  return { dimensions: dims, overall, assessment, confidence, coverage, method: `Weighted average of six dimensions (quality ${WEIGHTS.quality * 100}%, growth ${WEIGHTS.growth * 100}%, valuation ${WEIGHTS.valuation * 100}%, financial risk ${WEIGHTS.risk * 100}%, momentum ${WEIGHTS.momentum * 100}%, sentiment ${WEIGHTS.sentiment * 100}%). Within each dimension, missing inputs count as neutral (50).`, caveats }
}

// ---------------------------------------------------------------- portfolio risk

export interface PortfolioRiskInput {
  symbol: string
  weight: number
  sector: string | null
  bars: readonly Candle[]
  /** Average daily traded value (in the holding currency), if known. */
  avgDollarVolume?: number | null
  positionValue?: number | null
}

export interface PortfolioRisk {
  symbols: string[]
  correlation: (number | null)[][]
  avgCorrelation: number | null
  volatility: number | null
  beta: number | null
  /** One-day historical value-at-risk at 95% (a loss, as a positive fraction). */
  var95: number | null
  worstMonth: number | null
  scenarios: { label: string; impact: number; basis: string }[]
  riskContribution: { symbol: string; weight: number; share: number }[]
  hhi: number
  effective: number
  sectors: { key: string; share: number }[]
  liquidity: { symbol: string; daysToExit: number }[]
  backtest: { window: string; portfolio: number | null; benchmark: number | null }[]
  sessions: number
  notes: string[]
}

/** Align daily closes on common dates (inner join), returning per-symbol return series. */
export function aligned(series: { key: string; bars: readonly Candle[] }[], max = 252): { dates: string[]; returns: Record<string, number[]>; closes: Record<string, number[]> } {
  if (!series.length) return { dates: [], returns: {}, closes: {} }
  const maps = series.map((s) => new Map(s.bars.map((b) => [b.t.slice(0, 10), b.close])))
  let dates = [...maps[0].keys()].filter((d) => maps.every((m) => m.has(d))).sort()
  dates = dates.slice(-(max + 1))
  const closes: Record<string, number[]> = {}
  const returns: Record<string, number[]> = {}
  series.forEach((s, i) => {
    closes[s.key] = dates.map((d) => maps[i].get(d)!)
    returns[s.key] = dailyReturns(closes[s.key])
  })
  return { dates, returns, closes }
}

export function portfolioRisk(items: PortfolioRiskInput[], benchmark: { name: string; bars: readonly Candle[] } | null): PortfolioRisk {
  const notes: string[] = []
  const live = items.filter((i) => i.bars.length >= 30 && i.weight > 0)
  const totalW = live.reduce((a, i) => a + i.weight, 0) || 1
  const w = live.map((i) => i.weight / totalW)
  const series = live.map((i) => ({ key: i.symbol, bars: i.bars }))
  if (benchmark) series.push({ key: '__bench', bars: benchmark.bars })
  const al = aligned(series)
  const sessions = al.dates.length ? al.dates.length - 1 : 0
  if (items.length !== live.length) notes.push(`${items.length - live.length} holding(s) had too little price history and are left out of the risk maths.`)
  if (sessions < 60 && live.length) notes.push(`Only ${sessions} common trading sessions — correlation and risk estimates are rough.`)
  const R = live.map((i) => al.returns[i.symbol] ?? [])
  const corr = live.map((_, a) => live.map((__, b) => (a === b ? 1 : pearson(R[a], R[b]))))
  let cs = 0
  let cw = 0
  for (let a = 0; a < live.length; a++)
    for (let b = a + 1; b < live.length; b++) {
      const c = corr[a][b]
      if (c === null) continue
      cs += c * w[a] * w[b]
      cw += w[a] * w[b]
    }
  const port = sessions ? Array.from({ length: sessions }, (_, t) => R.reduce((s, r, k) => s + (r[t] ?? 0) * w[k], 0)) : []
  const pv = port.length >= 20 ? stdev(port) : null
  const bench = al.returns.__bench ?? []
  let beta: number | null = null
  if (bench.length >= 20 && port.length === bench.length) {
    const mb = mean(bench)
    const mp = mean(port)
    let cov = 0
    let vb = 0
    for (let t = 0; t < bench.length; t++) {
      cov += (port[t] - mp) * (bench[t] - mb)
      vb += (bench[t] - mb) ** 2
    }
    beta = vb ? cov / vb : null
  }
  const varP = pv !== null ? pv * pv : null
  const riskContribution = live.map((i, k) => {
    if (varP === null || varP === 0) return { symbol: i.symbol, weight: w[k], share: w[k] }
    const mk = mean(R[k])
    const mp = mean(port)
    let cov = 0
    for (let t = 0; t < port.length; t++) cov += (R[k][t] - mk) * (port[t] - mp)
    cov /= port.length - 1
    return { symbol: i.symbol, weight: w[k], share: (w[k] * cov) / varP }
  })
  // Worst rolling 21-session return.
  let worstMonth: number | null = null
  if (port.length >= 21) {
    const idx = [1]
    for (const r of port) idx.push(idx[idx.length - 1] * (1 + r))
    for (let t = 21; t < idx.length; t++) worstMonth = Math.min(worstMonth ?? 0, idx[t] / idx[t - 21] - 1)
  }
  const scenarios: PortfolioRisk['scenarios'] = []
  if (beta !== null && benchmark) {
    scenarios.push({ label: `${benchmark.name} falls 10%`, impact: beta * -0.1, basis: `beta ${beta.toFixed(2)} against ${benchmark.name} over ${sessions} sessions` })
    scenarios.push({ label: `${benchmark.name} falls 20%`, impact: beta * -0.2, basis: `beta ${beta.toFixed(2)}; real crashes raise correlations, so losses can be larger` })
  }
  if (worstMonth !== null) scenarios.push({ label: 'Repeat of the worst month in the sample', impact: worstMonth, basis: `worst 21-session stretch for today’s weights over ${sessions} sessions` })
  const hhi = items.reduce((a, i) => a + (i.weight / (items.reduce((s, x) => s + x.weight, 0) || 1)) ** 2, 0)
  const sec = new Map<string, number>()
  const tw = items.reduce((a, i) => a + i.weight, 0) || 1
  for (const i of items) sec.set(i.sector ?? 'Unknown', (sec.get(i.sector ?? 'Unknown') ?? 0) + i.weight / tw)
  const liquidity = items.filter((i) => i.avgDollarVolume && i.positionValue).map((i) => ({ symbol: i.symbol, daysToExit: (i.positionValue as number) / ((i.avgDollarVolume as number) * 0.1) })).filter((l) => l.daysToExit > 0.5)
  if (liquidity.length) notes.push('Days to exit assume selling no more than 10% of a typical day’s trading.')
  const backtest: PortfolioRisk['backtest'] = []
  if (port.length) {
    // Buy and hold today's share counts over the window (no rebalancing, so a tiny volatile position
    // can't inflate the result): return = 1 / Σ(wᵢ / (1 + rᵢ)) − 1, with wᵢ today's weights.
    const C = live.map((i) => al.closes[i.symbol])
    const B = al.closes.__bench
    for (const [label, n] of [['1 month', 21], ['3 months', 63], ['6 months', 126], ['1 year', 252]] as const) {
      if (sessions < n) continue
      const end = C[0].length - 1
      const denom = C.reduce((a, c, k) => a + w[k] / (c[end] / c[end - n]), 0)
      backtest.push({ window: label, portfolio: denom ? 1 / denom - 1 : null, benchmark: B ? B[end] / B[end - n] - 1 : null })
    }
    notes.push('Back-tests hold today’s share counts unchanged over each window; your actual returns depended on when you bought and sold.')
  }
  return {
    symbols: live.map((i) => i.symbol),
    correlation: corr,
    avgCorrelation: cw ? cs / cw : null,
    volatility: pv !== null ? pv * Math.sqrt(252) : null,
    beta,
    var95: port.length >= 60 ? -(percentile(port, 0.05) as number) : null,
    worstMonth,
    scenarios,
    riskContribution: riskContribution.sort((a, b) => b.share - a.share),
    hhi,
    effective: hhi ? 1 / hhi : 0,
    sectors: [...sec.entries()].map(([key, share]) => ({ key, share })).sort((a, b) => b.share - a.share),
    liquidity: liquidity.sort((a, b) => b.daysToExit - a.daysToExit),
    backtest,
    sessions,
    notes
  }
}

// ---------------------------------------------------------------- calibration (learning from the record)

export type Direction = 'positive' | 'negative' | 'neutral'

export interface PastCall {
  id: string
  symbol: string
  exchange: string
  at: string
  direction: Direction
  confidence: 'low' | 'medium' | 'high'
  kind: string
  /** Volatility when the call was made (for bucketing), if known. */
  volatility?: number | null
}

export interface CallOutcome {
  id: string
  symbol: string
  at: string
  direction: Direction
  confidence: string
  kind: string
  horizonDays: number
  stockReturn: number
  benchmarkReturn: number | null
  excess: number
  /** right / wrong / flat (neutral calls are right when |excess| < band). */
  verdict: 'right' | 'wrong'
}

/** Close on or after a date (first trading day on/after), or null when the date is beyond the data. */
export function closeOnOrAfter(bars: readonly Candle[], date: string): { t: string; close: number } | null {
  const d = date.slice(0, 10)
  const b = bars.find((x) => x.t.slice(0, 10) >= d)
  return b ? { t: b.t.slice(0, 10), close: b.close } : null
}

/**
 * Score a past call once its horizon has passed: positive calls are right when the stock beat the
 * benchmark by more than `band`, negative when it lagged by more than `band`, neutral when within it.
 * Returns null while the horizon is still open or prices are missing. Original calls are never edited.
 */
export function resolveCall(c: PastCall, bars: readonly Candle[], bench: readonly Candle[] | null, horizonDays: number, today: Date, band = 0.02): CallOutcome | null {
  const end = new Date(Date.parse(c.at) + horizonDays * 86_400_000)
  if (end > today) return null
  const a = closeOnOrAfter(bars, c.at)
  const z = closeOnOrAfter(bars, end.toISOString())
  if (!a || !z || a.t === z.t) return null
  const sr = z.close / a.close - 1
  let br: number | null = null
  if (bench) {
    const ba = closeOnOrAfter(bench, c.at)
    const bz = closeOnOrAfter(bench, end.toISOString())
    if (ba && bz) br = bz.close / ba.close - 1
  }
  const excess = sr - (br ?? 0)
  const verdict = c.direction === 'positive' ? (excess > band ? 'right' : 'wrong') : c.direction === 'negative' ? (excess < -band ? 'right' : 'wrong') : Math.abs(excess) <= band * 2.5 ? 'right' : 'wrong'
  return { id: c.id, symbol: c.symbol, at: c.at, direction: c.direction, confidence: c.confidence, kind: c.kind, horizonDays, stockReturn: sr, benchmarkReturn: br, excess, verdict }
}

export interface Calibration {
  resolved: number
  right: number
  hitRate: number | null
  byGroup: { group: string; n: number; hitRate: number; avgExcess: number }[]
  weaknesses: string[]
  strengths: string[]
}

export function calibrate(outcomes: CallOutcome[]): Calibration {
  const right = outcomes.filter((o) => o.verdict === 'right').length
  const groups = new Map<string, CallOutcome[]>()
  const put = (k: string, o: CallOutcome) => groups.set(k, [...(groups.get(k) ?? []), o])
  for (const o of outcomes) {
    put(`Direction: ${o.direction}`, o)
    put(`Confidence: ${o.confidence}`, o)
    put(`Source: ${o.kind}`, o)
    put(`Horizon: ${o.horizonDays} days`, o)
  }
  const byGroup = [...groups.entries()].map(([group, os]) => ({ group, n: os.length, hitRate: os.filter((o) => o.verdict === 'right').length / os.length, avgExcess: mean(os.map((o) => o.excess)) })).sort((a, b) => a.group.localeCompare(b.group))
  const weaknesses: string[] = []
  const strengths: string[] = []
  for (const g of byGroup) {
    if (g.n < 5) continue
    if (g.hitRate < 0.45) weaknesses.push(`${g.group}: right ${Math.round(g.hitRate * 100)}% of ${g.n} times (average excess return ${pc(g.avgExcess)}) — treat these conclusions with extra caution.`)
    if (g.hitRate > 0.6) strengths.push(`${g.group}: right ${Math.round(g.hitRate * 100)}% of ${g.n} times.`)
  }
  const hi = byGroup.find((g) => g.group === 'Confidence: high')
  const lo = byGroup.find((g) => g.group === 'Confidence: low')
  if (hi && lo && hi.n >= 5 && lo.n >= 5 && hi.hitRate <= lo.hitRate) weaknesses.push(`High-confidence calls (${Math.round(hi.hitRate * 100)}%) have not beaten low-confidence ones (${Math.round(lo.hitRate * 100)}%): confidence is not yet well calibrated.`)
  return { resolved: outcomes.length, right, hitRate: outcomes.length ? right / outcomes.length : null, byGroup, weaknesses, strengths }
}

/** Map an assessment label to the direction it implies. */
export function directionOf(label: string): Direction {
  const l = label.toLowerCase()
  if (/(buy|strong|favourable|positive|bull)/.test(l)) return 'positive'
  if (/(sell|weak|poor|negative|bear)/.test(l)) return 'negative'
  return 'neutral'
}

// ---------------------------------------------------------------- significance (proactive intelligence)

/** How unusual today's move is relative to the stock's own recent volatility (z-score). */
export function moveZ(bars: readonly Candle[]): number | null {
  const closes = bars.map((b) => b.close)
  const r = dailyReturns(closes)
  if (r.length < 30) return null
  const hist = r.slice(-61, -1)
  const s = stdev(hist)
  return s ? (r[r.length - 1] - mean(hist)) / s : null
}
