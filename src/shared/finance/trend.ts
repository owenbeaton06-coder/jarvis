// TickR's trend engine: indicators and trend classification computed from real daily OHLCV history,
// with fixed, documented rules (never an LLM's guess). Thresholds scale with the stock's own volatility
// so a 3% drift means something for a utility and nothing for a small-cap. Every horizon states how
// much history it needs; with less, it says "insufficient data" instead of guessing.
import type { Candle } from './market'
import { rsi as wilderRsi, stdev, mean } from './intel'

export type TrendClass = 'strong-up' | 'up' | 'sideways' | 'down' | 'strong-down' | 'insufficient'
export const TREND_LABEL: Record<TrendClass, string> = { 'strong-up': 'Strong upward trend', up: 'Upward trend', sideways: 'Sideways / consolidating', down: 'Downward trend', 'strong-down': 'Strong downward trend', insufficient: 'Insufficient data' }

export interface TrendSignal {
  name: string
  /** The measured value (a ratio or return; null when it can't be measured). */
  value: number | null
  vote: -1 | 0 | 1
  rule: string
}
export interface HorizonTrend {
  horizon: 'short' | 'medium' | 'long'
  label: string
  trend: TrendClass
  score: number | null
  signals: TrendSignal[]
  need: number
  have: number
}
export interface TrendIndicators {
  sma20: number | null
  sma50: number | null
  sma100: number | null
  sma200: number | null
  ema12: number | null
  ema26: number | null
  rsi14: number | null
  macd: { line: number; signal: number; hist: number } | null
  atr14: number | null
  atrPct: number | null
  /** Annualised volatility of daily returns over 20 and 60 sessions. */
  vol20: number | null
  vol60: number | null
  /** Average volume of the last 20 sessions ÷ the 60 before. */
  volumeRatio: number | null
  /** Average volume on up days ÷ on down days (last 50 sessions). */
  upDownVolume: number | null
  relative: { benchmark: string; m3: number | null; m6: number | null } | null
  returns: { d5: number | null; m1: number | null; m3: number | null; m6: number | null; y1: number | null }
}
export interface TrendReport {
  asOf: string | null
  bars: number
  last: number | null
  indicators: TrendIndicators
  horizons: HorizonTrend[]
  overall: TrendClass
  momentum: 'positive' | 'negative' | 'neutral' | 'unknown'
  volatility: 'low' | 'moderate' | 'high' | 'very high' | 'unknown'
  volume: 'confirms' | 'diverges' | 'neutral' | 'unknown'
  /** Share of the measured horizons that agree with the overall direction (0–1). */
  consistency: number | null
  confidence: 'high' | 'medium' | 'low'
  criteria: string[]
  missing: string[]
}

// ------------------------------------------------------------------ indicators

export function smaLast(xs: readonly number[], n: number, offset = 0): number | null {
  const end = xs.length - offset
  return end >= n && n > 0 ? mean(xs.slice(end - n, end)) : null
}

/** Standard EMA: seeded with the simple average of the first n values, then smoothed by 2/(n+1). null before the seed. */
export function ema(xs: readonly number[], n: number): (number | null)[] {
  const out: (number | null)[] = xs.map(() => null)
  if (xs.length < n) return out
  const k = 2 / (n + 1)
  let e = mean(xs.slice(0, n))
  out[n - 1] = e
  for (let i = n; i < xs.length; i++) out[i] = e = xs[i] * k + e * (1 - k)
  return out
}

/** MACD (12, 26, 9) with standard EMAs; needs 34 closes. */
export function macdStd(closes: readonly number[]): { line: number; signal: number; hist: number } | null {
  if (closes.length < 34) return null
  const e12 = ema(closes, 12)
  const e26 = ema(closes, 26)
  const line = closes.map((_, i) => (e12[i] !== null && e26[i] !== null ? (e12[i] as number) - (e26[i] as number) : null)).filter((x): x is number => x !== null)
  const sig = ema(line, 9)
  const l = line[line.length - 1]
  const s = sig[sig.length - 1]
  return s === null ? null : { line: l, signal: s, hist: l - s }
}

/** Wilder's average true range over n sessions (needs high/low; n+1 bars). */
export function atr(bars: readonly Candle[], n = 14): number | null {
  const tr: number[] = []
  for (let i = 1; i < bars.length; i++) {
    const { high: h, low: l } = bars[i]
    if (h === null || l === null) return null
    const pc = bars[i - 1].close
    tr.push(Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc)))
  }
  if (tr.length < n) return null
  let a = mean(tr.slice(0, n))
  for (let i = n; i < tr.length; i++) a = (a * (n - 1) + tr[i]) / n
  return a
}

const ret = (c: readonly number[], n: number) => (c.length > n && c[c.length - 1 - n] > 0 ? c[c.length - 1] / c[c.length - 1 - n] - 1 : null)
const dailyRets = (c: readonly number[]) => c.slice(1).map((x, i) => x / c[i] - 1)
function annualised(c: readonly number[], n: number): number | null {
  const r = dailyRets(c.slice(-(n + 1)))
  return r.length >= Math.min(n, 15) ? stdev(r) * Math.sqrt(252) : null
}

// ------------------------------------------------------------------ classification

const vote = (x: number | null, band: number): -1 | 0 | 1 => (x === null ? 0 : x > band ? 1 : x < -band ? -1 : 0)
export function classify(score: number): Exclude<TrendClass, 'insufficient'> {
  return score >= 3 ? 'strong-up' : score >= 2 ? 'up' : score <= -3 ? 'strong-down' : score <= -2 ? 'down' : 'sideways'
}

/**
 * The full trend report. `benchmark` (e.g. the S&P 500 or TSX index bars) is optional and only used for
 * relative strength.
 */
export function trendReport(bars: readonly Candle[], benchmark?: { name: string; bars: readonly Candle[] } | null): TrendReport {
  const c = bars.map((b) => b.close).filter((x) => Number.isFinite(x) && x > 0)
  const last = c.length ? c[c.length - 1] : null
  const n = c.length
  // The stock's own daily volatility (last 60 sessions) scales every "is this move meaningful?" band.
  const rets = dailyRets(c.slice(-61))
  const sd = rets.length >= 15 ? stdev(rets) : null
  const band = (days: number, k: number) => (sd === null ? Infinity : k * sd * Math.sqrt(days))
  const s = (m: number, off = 0) => smaLast(c, m, off)
  const rel = (a: number | null, b: number | null) => (a !== null && b !== null && b > 0 ? a / b - 1 : null)

  const horizon = (h: HorizonTrend['horizon'], label: string, need: number, sigs: () => TrendSignal[]): HorizonTrend => {
    if (n < need || sd === null) return { horizon: h, label, trend: 'insufficient', score: null, signals: [], need, have: n }
    const signals = sigs()
    const score = signals.reduce((a, x) => a + x.vote, 0)
    return { horizon: h, label, trend: classify(score), score, signals, need, have: n }
  }
  const sig = (name: string, value: number | null, b: number, rule: string): TrendSignal => ({ name, value, vote: vote(value, b), rule })

  const short = horizon('short', 'Short term (~1 month)', 31, () => [
    sig('Price vs 20-day average', rel(last, s(20)), band(1, 0.5), 'Above/below the 20-day average by more than half a day’s typical move.'),
    sig('20-day average slope (10 sessions)', rel(s(20), s(20, 10)), band(10, 0.25), 'The 20-day average rose/fell over 10 sessions by more than a quarter of a typical 10-day move.'),
    sig('20-session return', ret(c, 20), band(20, 0.5), 'Gained/lost more than half a typical 20-day move.')
  ])
  const medium = horizon('medium', 'Medium term (~3–6 months)', 71, () => [
    sig('Price vs 50-day average', rel(last, s(50)), band(1, 0.5), 'Above/below the 50-day average by more than half a day’s typical move.'),
    sig('50-day average slope (20 sessions)', rel(s(50), s(50, 20)), band(20, 0.25), 'The 50-day average rose/fell over 20 sessions by more than a quarter of a typical 20-day move.'),
    sig('63-session return', ret(c, 63), band(63, 0.5), 'Gained/lost more than half a typical 3-month move.')
  ])
  const long = horizon('long', 'Long term (~1 year)', 241, () => [
    sig('Price vs 200-day average', rel(last, s(200)), band(1, 0.5), 'Above/below the 200-day average by more than half a day’s typical move.'),
    sig('200-day average slope (40 sessions)', rel(s(200), s(200, 40)), band(40, 0.25), 'The 200-day average rose/fell over 40 sessions by more than a quarter of a typical 40-day move.'),
    sig('50-day vs 200-day average', rel(s(50), s(200)), band(1, 0.5), 'The 50-day average sits above/below the 200-day average (golden/death alignment).')
  ])
  const horizons = [short, medium, long]
  const measured = horizons.filter((x) => x.score !== null)
  const W = { short: 1, medium: 2, long: 2 }
  const wsum = measured.reduce((a, x) => a + W[x.horizon], 0)
  const avg = wsum ? measured.reduce((a, x) => a + W[x.horizon] * (x.score as number), 0) / wsum : null
  const overall: TrendClass = avg === null ? 'insufficient' : avg >= 2.5 ? 'strong-up' : avg >= 1.5 ? 'up' : avg <= -2.5 ? 'strong-down' : avg <= -1.5 ? 'down' : 'sideways'
  const dir = (t: TrendClass) => (t === 'up' || t === 'strong-up' ? 1 : t === 'down' || t === 'strong-down' ? -1 : 0)
  const consistency = measured.length && overall !== 'insufficient' ? measured.filter((x) => dir(x.trend) === dir(overall)).length / measured.length : null

  // Indicators.
  const e12 = ema(c, 12)
  const e26 = ema(c, 26)
  const r14 = wilderRsi(c, 14)
  const m = macdStd(c)
  const a14 = atr(bars.slice(-120), 14)
  const vols = bars.map((b) => b.volume)
  const hasVol = vols.filter((v) => v !== null && v > 0).length >= 30
  const v = vols.map((x) => x ?? 0)
  const volumeRatio = hasVol && v.length >= 80 ? mean(v.slice(-20)) / (mean(v.slice(-80, -20)) || NaN) : null
  let upDownVolume: number | null = null
  if (hasVol && bars.length >= 51) {
    const up: number[] = []
    const down: number[] = []
    for (let i = bars.length - 50; i < bars.length; i++) (bars[i].close >= bars[i - 1].close ? up : down).push(v[i])
    upDownVolume = up.length >= 5 && down.length >= 5 && mean(down) > 0 ? mean(up) / mean(down) : null
  }
  let relative: TrendIndicators['relative'] = null
  if (benchmark && benchmark.bars.length > 63) {
    const bc = benchmark.bars.map((b) => b.close)
    const d = (a: number | null, b: number | null) => (a !== null && b !== null ? a - b : null)
    relative = { benchmark: benchmark.name, m3: d(ret(c, 63), ret(bc, 63)), m6: d(ret(c, 126), ret(bc, 126)) }
  }
  const vol60 = annualised(c, 60)
  const vol20 = annualised(c, 20)
  const indicators: TrendIndicators = {
    sma20: s(20),
    sma50: s(50),
    sma100: s(100),
    sma200: s(200),
    ema12: e12[e12.length - 1] ?? null,
    ema26: e26[e26.length - 1] ?? null,
    rsi14: r14,
    macd: m,
    atr14: a14,
    atrPct: a14 !== null && last ? a14 / last : null,
    vol20,
    vol60,
    volumeRatio: volumeRatio !== null && Number.isFinite(volumeRatio) ? volumeRatio : null,
    upDownVolume,
    relative,
    returns: { d5: ret(c, 5), m1: ret(c, 21), m3: ret(c, 63), m6: ret(c, 126), y1: ret(c, 252) }
  }

  // Momentum: RSI above 55 / below 45, MACD line above/below zero, and the 20-session rate of change
  // beyond half a typical 20-day move. (The MACD histogram measures acceleration, so it is reported, not voted.)
  const roc = ret(c, 20)
  const mv = [r14 === null ? null : r14 > 55 ? 1 : r14 < 45 ? -1 : 0, m ? Math.sign(m.line) : null, roc === null || sd === null ? null : vote(roc, band(20, 0.5))].filter((x): x is number => x !== null)
  const msum = mv.reduce((a, x) => a + x, 0)
  const momentum: TrendReport['momentum'] = !mv.length ? 'unknown' : msum >= 2 ? 'positive' : msum <= -2 ? 'negative' : 'neutral'
  const vref = vol60 ?? vol20
  const volatility: TrendReport['volatility'] = vref === null ? 'unknown' : vref < 0.2 ? 'low' : vref < 0.35 ? 'moderate' : vref < 0.6 ? 'high' : 'very high'
  const d = dir(overall)
  const volume: TrendReport['volume'] = upDownVolume === null ? 'unknown' : d === 0 ? 'neutral' : (d > 0 ? upDownVolume > 1.15 : upDownVolume < 0.87) ? 'confirms' : (d > 0 ? upDownVolume < 0.87 : upDownVolume > 1.15) ? 'diverges' : 'neutral'
  const confidence: TrendReport['confidence'] =
    measured.length === 3 && consistency === 1 && volume !== 'diverges' ? 'high' : measured.length >= 2 && (consistency ?? 0) >= 0.66 ? 'medium' : 'low'

  const missing: string[] = []
  for (const h of horizons) if (h.trend === 'insufficient') missing.push(`${h.label}: needs ${h.need} sessions of history, have ${h.have}.`)
  if (!hasVol) missing.push('No reliable volume data from the source: volume confirmation is unavailable.')
  if (a14 === null) missing.push('No intraday high/low in the history: average true range is unavailable.')
  if (!benchmark) missing.push('No benchmark history: relative strength is unavailable.')

  return {
    asOf: bars.length ? bars[bars.length - 1].t : null,
    bars: n,
    last,
    indicators,
    horizons,
    overall,
    momentum,
    volatility,
    volume,
    consistency,
    confidence,
    criteria: [
      'Each horizon scores three signals +1 (up), 0 (flat) or −1 (down); the bands scale with the stock’s own 60-day volatility.',
      'Score 3 = strong upward, 2 = upward, −1…1 = sideways, −2 = downward, −3 = strong downward.',
      'Overall = weighted average of the measured horizons (short ×1, medium ×2, long ×2): ≥2.5 strong up, ≥1.5 up, ≤−1.5 down, ≤−2.5 strong down.',
      'Momentum: RSI above 55 / below 45, MACD line above/below zero, and the 20-session rate of change; two or more agreeing votes set the direction.',
      'Volatility (annualised, 60 sessions): under 20% low, under 35% moderate, under 60% high, otherwise very high.',
      'Volume confirms an up-trend when up-day volume averages over 1.15× down-day volume (last 50 sessions), and vice versa.',
      'Confidence is high only when all three horizons are measured and agree and volume does not diverge.'
    ],
    missing
  }
}
