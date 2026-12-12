// TickR analysis: a transparent, factor-based engine (ported from TaxPilot's TickR signal engine and
// extended with fundamentals, earnings and risk). Every point comes from a named factor with its value
// and an explanation, so each recommendation can always say why. Factors are only scored from data
// that is actually available; what is missing is listed as "not considered", never assumed.
import type { Candle, Classification, DataStamp, EarningsRow, Factor, Fundamentals, Recommendation } from '@shared/finance/market'
import { REC_DISCLAIMER } from '@shared/finance/market'

// ---------- indicators (from TickR) ----------

export function smaSeries(values: readonly number[], n: number): (number | null)[] {
  const out: (number | null)[] = []
  let acc = 0
  for (let i = 0; i < values.length; i++) {
    acc += values[i] ?? 0
    if (i >= n) acc -= values[i - n] ?? 0
    out.push(i >= n - 1 ? acc / n : null)
  }
  return out
}

export function emaSeries(values: readonly number[], n: number): (number | null)[] {
  const k = 2 / (n + 1)
  const out: (number | null)[] = []
  let prev: number | null = null
  for (let i = 0; i < values.length; i++) {
    const v = values[i] ?? 0
    if (i < n - 1) out.push(null)
    else if (i === n - 1) {
      prev = values.slice(0, n).reduce((a, b) => a + b, 0) / n
      out.push(prev)
    } else {
      prev = v * k + (prev ?? v) * (1 - k)
      out.push(prev)
    }
  }
  return out
}

/** Wilder's RSI. */
export function rsiSeries(values: readonly number[], n = 14): (number | null)[] {
  const out: (number | null)[] = [null]
  let gain = 0
  let loss = 0
  for (let i = 1; i < values.length; i++) {
    const change = (values[i] ?? 0) - (values[i - 1] ?? 0)
    const g = Math.max(change, 0)
    const l = Math.max(-change, 0)
    if (i <= n) {
      gain += g / n
      loss += l / n
      out.push(i === n ? (loss === 0 ? 100 : 100 - 100 / (1 + gain / loss)) : null)
    } else {
      gain = (gain * (n - 1) + g) / n
      loss = (loss * (n - 1) + l) / n
      out.push(loss === 0 ? 100 : 100 - 100 / (1 + gain / loss))
    }
  }
  return out
}

export function macdHistSeries(values: readonly number[]): (number | null)[] {
  const e12 = emaSeries(values, 12)
  const e26 = emaSeries(values, 26)
  const macd = values.map((_, i) => (e12[i] != null && e26[i] != null ? (e12[i] as number) - (e26[i] as number) : null))
  const first = macd.findIndex((m) => m !== null)
  if (first < 0) return values.map(() => null)
  const signal = emaSeries(macd.slice(first) as number[], 9)
  return macd.map((m, i) => {
    const s = i >= first ? signal[i - first] : null
    return m !== null && s != null ? m - s : null
  })
}

/** Annualised volatility of daily log returns (needs ≥ 20 closes). */
export function annualVolatility(closes: readonly number[]): number | null {
  if (closes.length < 21) return null
  const r: number[] = []
  for (let i = 1; i < closes.length; i++) if (closes[i - 1] > 0 && closes[i] > 0) r.push(Math.log(closes[i] / closes[i - 1]))
  if (r.length < 20) return null
  const mean = r.reduce((a, b) => a + b, 0) / r.length
  const varr = r.reduce((a, b) => a + (b - mean) ** 2, 0) / (r.length - 1)
  return Math.sqrt(varr) * Math.sqrt(252)
}

export function maxDrawdown(values: readonly number[]): number {
  let peak = -Infinity
  let mdd = 0
  for (const v of values) {
    peak = Math.max(peak, v)
    if (peak > 0) mdd = Math.min(mdd, v / peak - 1)
  }
  return mdd
}

export interface Indicators {
  close: number | null
  sma50: number | null
  sma200: number | null
  rsi14: number | null
  macdHist: number | null
  range52: number | null
  volumeRatio: number | null
  volatility: number | null
  return1y: number | null
  drawdown1y: number | null
}

const f2 = (n: number) => n.toFixed(2)
const pct = (n: number, d = 1) => `${(n * 100).toFixed(d)}%`

/** Technical factors from daily candles (oldest first). */
export function technicalFactors(bars: readonly Candle[]): { factors: Factor[]; ind: Indicators } {
  const closes = bars.map((b) => b.close)
  const vols = bars.map((b) => b.volume ?? 0)
  const i = bars.length - 1
  const sma50 = smaSeries(closes, 50)[i] ?? null
  const sma200 = smaSeries(closes, 200)[i] ?? null
  const rsi = rsiSeries(closes, 14)[i] ?? null
  const macd = macdHistSeries(closes)[i] ?? null
  const close = closes[i] ?? null
  const window = closes.slice(Math.max(0, i - 251), i + 1)
  const hi = Math.max(...window)
  const lo = Math.min(...window)
  const range52 = window.length >= 120 && hi > lo && close !== null ? (close - lo) / (hi - lo) : null
  const hasVol = vols.some((v) => v > 0)
  const v20 = hasVol ? (smaSeries(vols, 20)[i] ?? null) : null
  const v50 = hasVol ? (smaSeries(vols, 50)[i] ?? null) : null
  const volumeRatio = v20 !== null && v50 !== null && v50 > 0 ? v20 / v50 : null
  const volatility = annualVolatility(window)
  const return1y = window.length >= 200 && window[0] > 0 && close !== null ? close / window[0] - 1 : null
  const drawdown1y = window.length >= 60 ? maxDrawdown(window) : null
  const f: Factor[] = []
  if (close !== null && sma200 !== null) {
    const above = close > sma200
    f.push({ id: 'trend200', group: 'Technical', label: 'Long-term trend', value: `Price ${f2(close)} vs 200-day avg ${f2(sma200)}`, points: above ? 15 : -15, explanation: above ? 'Trading above its 200-day average: the long-term trend is up.' : 'Trading below its 200-day average: the long-term trend is down.' })
  }
  if (sma50 !== null && sma200 !== null) {
    const golden = sma50 > sma200
    f.push({ id: 'cross', group: 'Technical', label: '50/200-day averages', value: `${f2(sma50)} vs ${f2(sma200)}`, points: golden ? 10 : -10, explanation: golden ? 'The 50-day average is above the 200-day (a "golden cross" setup).' : 'The 50-day average is below the 200-day (a "death cross" setup).' })
  }
  const uptrend = close !== null && sma200 !== null ? close > sma200 : null
  if (rsi !== null) {
    const pts = rsi < 30 ? (uptrend === false ? 5 : 15) : rsi > 70 ? (uptrend === true ? -5 : -15) : 0
    const note = uptrend === false && rsi < 30 ? ' The long-term trend is down, so this counts for less.' : uptrend === true && rsi > 70 ? ' The long-term trend is up, so this counts for less.' : ''
    f.push({ id: 'rsi', group: 'Technical', label: 'RSI (14-day)', value: rsi.toFixed(1), points: pts, explanation: (rsi < 30 ? 'Below 30: recently sold off hard (oversold), which often precedes a bounce.' : rsi > 70 ? 'Above 70: recently run up hard (overbought), which often precedes a pullback.' : 'Between 30 and 70: no extreme.') + note })
  }
  if (macd !== null) f.push({ id: 'macd', group: 'Technical', label: 'MACD momentum', value: `Histogram ${macd.toFixed(3)}`, points: macd > 0 ? 10 : -10, explanation: macd > 0 ? 'Short-term momentum is stronger than its recent average.' : 'Short-term momentum is weaker than its recent average.' })
  if (range52 !== null) {
    const pts = range52 < 0.2 ? (uptrend === false ? 0 : 5) : range52 > 0.95 ? -5 : 0
    f.push({ id: 'range52', group: 'Technical', label: '52-week range', value: `${Math.round(range52 * 100)}% of the way from low to high`, points: pts, explanation: range52 < 0.2 ? (uptrend === false ? 'Near its 52-week low while still in a downtrend: not scored as a bargain.' : 'Near its 52-week low.') : range52 > 0.95 ? 'At or near its 52-week high.' : 'Mid-range over the past year.' })
  }
  if (volumeRatio !== null && close !== null && sma50 !== null) {
    const confirming = volumeRatio > 1.3
    f.push({ id: 'volume', group: 'Technical', label: 'Volume trend', value: `${volumeRatio.toFixed(2)}× normal`, points: confirming ? (close > sma50 ? 5 : -5) : 0, explanation: confirming ? `Volume is rising, confirming the ${close > sma50 ? 'up' : 'down'} move.` : 'Volume is near normal: no confirmation either way.' })
  }
  return { factors: f, ind: { close, sma50, sma200, rsi14: rsi, macdHist: macd, range52, volumeRatio, volatility, return1y, drawdown1y } }
}

/** Fundamental factors — only from values the provider actually returned. */
export function fundamentalFactors(x: Fundamentals, sector: string | null): Factor[] {
  const f: Factor[] = []
  const financialSector = /financ|bank|insur/i.test(sector ?? '')
  if (x.trailingPe !== null) {
    if (x.trailingPe <= 0) f.push({ id: 'pe', group: 'Fundamental', label: 'Valuation (P/E)', value: 'negative earnings', points: -5, explanation: 'The company is not profitable over the last year, so P/E is not meaningful.' })
    else if (x.trailingPe > 40) f.push({ id: 'pe', group: 'Fundamental', label: 'Valuation (P/E)', value: x.trailingPe.toFixed(1), points: -10, explanation: 'Priced at over 40× earnings: expectations are high and leave little room for disappointment.' })
    else if (x.trailingPe < 15) f.push({ id: 'pe', group: 'Fundamental', label: 'Valuation (P/E)', value: x.trailingPe.toFixed(1), points: 5, explanation: 'Under 15× earnings: modestly valued (check why — low valuations can reflect real problems).' })
    else f.push({ id: 'pe', group: 'Fundamental', label: 'Valuation (P/E)', value: x.trailingPe.toFixed(1), points: 0, explanation: 'A middle-of-the-range valuation.' })
  }
  if (x.forwardPe !== null && x.trailingPe !== null && x.trailingPe > 0 && x.forwardPe > 0) {
    const growing = x.forwardPe < x.trailingPe * 0.95
    f.push({ id: 'forward', group: 'Fundamental', label: 'Expected earnings', value: `forward P/E ${x.forwardPe.toFixed(1)} vs ${x.trailingPe.toFixed(1)}`, points: growing ? 5 : 0, explanation: growing ? 'The forward P/E is lower than the trailing P/E: earnings are expected to grow (an expectation, not a fact).' : 'Earnings are not expected to grow meaningfully.' })
  }
  if (x.profitMargin !== null) f.push({ id: 'margin', group: 'Fundamental', label: 'Profit margin', value: pct(x.profitMargin), points: x.profitMargin > 0.2 ? 10 : x.profitMargin < 0 ? -10 : 0, explanation: x.profitMargin > 0.2 ? 'Keeps more than 20% of revenue as profit: a strong business.' : x.profitMargin < 0 ? 'Loses money on its revenue.' : 'Ordinary profitability.' })
  if (x.revenueGrowthYoY !== null) f.push({ id: 'growth', group: 'Fundamental', label: 'Revenue growth (YoY, latest quarter)', value: pct(x.revenueGrowthYoY), points: x.revenueGrowthYoY > 0.1 ? 10 : x.revenueGrowthYoY < 0 ? -10 : 0, explanation: x.revenueGrowthYoY > 0.1 ? 'Revenue is growing more than 10% a year.' : x.revenueGrowthYoY < 0 ? 'Revenue is shrinking.' : 'Revenue growth is modest.' })
  if (x.earningsGrowthYoY !== null) f.push({ id: 'egrowth', group: 'Fundamental', label: 'Earnings growth (YoY, latest quarter)', value: pct(x.earningsGrowthYoY), points: x.earningsGrowthYoY > 0.15 ? 5 : x.earningsGrowthYoY < -0.1 ? -5 : 0, explanation: x.earningsGrowthYoY > 0.15 ? 'Earnings are growing quickly.' : x.earningsGrowthYoY < -0.1 ? 'Earnings are falling.' : 'Earnings growth is modest.' })
  if (x.debtToEquity !== null && !financialSector) f.push({ id: 'debt', group: 'Fundamental', label: 'Debt / equity', value: x.debtToEquity.toFixed(2), points: x.debtToEquity > 2 ? -10 : x.debtToEquity < 0.5 ? 5 : 0, explanation: x.debtToEquity > 2 ? 'Carries more than twice as much debt as equity: more fragile if conditions worsen.' : x.debtToEquity < 0.5 ? 'Little debt relative to equity.' : 'Moderate debt.' })
  if (x.currentRatio !== null && !financialSector && x.currentRatio < 1) f.push({ id: 'liquidity', group: 'Fundamental', label: 'Current ratio', value: x.currentRatio.toFixed(2), points: -5, explanation: 'Short-term liabilities exceed short-term assets.' })
  if (x.dividendYield !== null && x.dividendYield > 0 && x.payoutRatio !== null && x.payoutRatio > 1) f.push({ id: 'dividend', group: 'Fundamental', label: 'Dividend coverage', value: `payout ${pct(x.payoutRatio, 0)}`, points: -5, explanation: 'Pays out more than it earns: the dividend may not be sustainable.' })
  return f
}

export function earningsFactors(rows: readonly EarningsRow[], today: Date): Factor[] {
  const past = rows.filter((r) => r.epsActual !== null && r.epsEstimate !== null && Date.parse(r.date) <= today.getTime()).slice(0, 4)
  if (past.length < 2) return []
  const beats = past.filter((r) => (r.epsActual as number) > (r.epsEstimate as number)).length
  const misses = past.filter((r) => (r.epsActual as number) < (r.epsEstimate as number)).length
  return [{ id: 'surprises', group: 'Earnings', label: 'Recent earnings vs estimates', value: `${beats} beat, ${misses} missed (last ${past.length})`, points: beats >= 3 ? 5 : misses >= 3 ? -5 : 0, explanation: beats >= 3 ? 'Has beaten analysts’ estimates in most recent quarters.' : misses >= 3 ? 'Has missed analysts’ estimates in most recent quarters.' : 'A mixed record against estimates.' }]
}

export interface HoldingContext {
  weight: number
  unrealizedReturn: number | null
  taxable: boolean
  lastBuy: Date | null
}

export function portfolioFactors(h: HoldingContext, today: Date): { factors: Factor[]; warnings: string[] } {
  const factors: Factor[] = []
  const warnings: string[] = []
  if (h.weight > 0.15) factors.push({ id: 'concentration', group: 'Portfolio fit', label: 'Concentration', value: `${pct(h.weight)} of portfolio`, points: -20, explanation: 'More than 15% of your portfolio is in this one position: single-stock risk is high.' })
  else if (h.weight > 0.1) factors.push({ id: 'concentration', group: 'Portfolio fit', label: 'Concentration', value: `${pct(h.weight)} of portfolio`, points: -10, explanation: 'Over 10% of your portfolio — a large position.' })
  if (h.unrealizedReturn !== null) {
    if (h.taxable && today.getMonth() >= 9 && h.unrealizedReturn < -0.05) factors.push({ id: 'tax-loss', group: 'Tax', label: 'Tax-loss harvesting', value: `${pct(h.unrealizedReturn)} unrealised`, points: -10, explanation: 'Near year-end with this taxable position at a loss: selling could offset capital gains (mind the 30-day superficial-loss rule).' })
    if (h.taxable && h.unrealizedReturn > 0.5) factors.push({ id: 'tax-gain', group: 'Tax', label: 'Large unrealised gain', value: `+${pct(h.unrealizedReturn, 0)}`, points: 5, explanation: 'Selling in a taxable account would realise a large capital gain.' })
    if (h.lastBuy && (today.getTime() - h.lastBuy.getTime()) / 86_400_000 <= 30 && h.unrealizedReturn < 0) warnings.push('Bought within the last 30 days: selling at a loss now could be a superficial loss (Canada) or wash sale (US).')
  }
  return { factors, warnings }
}

const INVALIDATION: Record<string, (ind: Indicators, x: Fundamentals | null) => string | null> = {
  trend200: (i) => (i.sma200 !== null ? `A sustained close ${i.close !== null && i.close > i.sma200 ? 'below' : 'above'} the 200-day average (${f2(i.sma200)}) would reverse the trend reading.` : null),
  cross: () => 'The 50-day average crossing the 200-day the other way.',
  rsi: () => 'RSI moving back into the 30–70 range removes the oversold/overbought reading.',
  macd: () => 'The MACD histogram changing sign (momentum turning).',
  pe: (_i, x) => (x?.trailingPe ? `A big change in earnings or price moving P/E away from ${x.trailingPe.toFixed(1)}.` : null),
  growth: () => 'The next quarterly report showing a different revenue trend.',
  margin: () => 'Margins changing materially in the next report.',
  debt: () => 'New borrowing or debt repayment changing leverage.',
  surprises: () => 'The next earnings report against estimates.',
  concentration: () => 'Your position size changing (buying more, trimming, or other holdings growing).'
}

/** Build a recommendation from whatever data is available. Missing data lowers confidence; never filled in. */
export function recommend(o: {
  symbol: string
  exchange: string
  name: string
  bars: readonly Candle[] | null
  fundamentals: Fundamentals | null
  sector: string | null
  earnings: readonly EarningsRow[] | null
  holding: HoldingContext | null
  freshness: DataStamp
  notConsidered: string[]
  today: Date
}): Recommendation {
  const notConsidered = [...o.notConsidered]
  const enoughBars = !!o.bars && o.bars.length >= 60
  const tech = enoughBars ? technicalFactors(o.bars!) : null
  if (!o.bars) notConsidered.push('price history')
  else if (!enoughBars) notConsidered.push(`technical trend (only ${o.bars.length} days of history; 60 needed)`)
  else if (o.bars.length < 200) notConsidered.push('200-day trend (less than 200 days of history)')
  const fund = o.fundamentals ? fundamentalFactors(o.fundamentals, o.sector) : []
  const earn = o.earnings ? earningsFactors(o.earnings, o.today) : []
  const port = o.holding ? portfolioFactors(o.holding, o.today) : { factors: [], warnings: [] }
  const factors = [...(tech?.factors ?? []), ...fund, ...earn, ...port.factors]
  const score = Math.max(-100, Math.min(100, factors.reduce((a, f) => a + f.points, 0)))
  const stale = o.freshness.freshness === 'stale' || o.freshness.freshness === 'unavailable'
  // Not enough reliable data: no recommendation is generated from it.
  const insufficient = stale || (!enoughBars && fund.length < 3)
  const coverage = (enoughBars ? (o.bars!.length >= 200 ? 2 : 1) : 0) + (fund.length >= 3 ? 2 : fund.length ? 1 : 0) + (earn.length ? 1 : 0)
  const confidence: Recommendation['confidence'] = insufficient ? 'low' : coverage >= 4 ? 'high' : coverage >= 2 ? 'medium' : 'low'
  let classification: Classification
  if (insufficient) classification = 'no-signal'
  else if (o.holding) classification = score <= -25 || (port.factors.some((f) => f.id === 'concentration' && f.points <= -20) && score < 0) ? 'sell-review' : 'hold-review'
  else classification = score >= 20 ? 'buy-watch' : 'no-signal'
  const pos = factors.filter((f) => f.points > 0).sort((a, b) => b.points - a.points)
  const neg = factors.filter((f) => f.points < 0).sort((a, b) => a.points - b.points)
  const ind = tech?.ind
  const risks: string[] = [...port.warnings]
  if (ind?.volatility !== null && ind?.volatility !== undefined && ind.volatility > 0.45) risks.push(`High volatility: about ${pct(ind.volatility, 0)} a year — large swings are normal for this stock.`)
  if (ind?.drawdown1y !== null && ind?.drawdown1y !== undefined && ind.drawdown1y < -0.3) risks.push(`Fell ${pct(-ind.drawdown1y, 0)} from a peak within the past year.`)
  if (o.fundamentals?.beta !== null && o.fundamentals?.beta !== undefined && o.fundamentals.beta > 1.5) risks.push(`Beta ${o.fundamentals.beta.toFixed(2)}: tends to move more than the market.`)
  for (const f of neg.slice(0, 3)) risks.push(`${f.label}: ${f.explanation}`)
  const metrics: Recommendation['metrics'] = []
  if (ind?.close !== null && ind?.close !== undefined) metrics.push({ label: 'Last close', value: f2(ind.close) })
  if (ind?.sma200) metrics.push({ label: '200-day avg', value: f2(ind.sma200) })
  if (ind?.rsi14 !== null && ind?.rsi14 !== undefined) metrics.push({ label: 'RSI 14', value: ind.rsi14.toFixed(1) })
  if (ind?.return1y !== null && ind?.return1y !== undefined) metrics.push({ label: '1-year return', value: pct(ind.return1y) })
  if (ind?.volatility !== null && ind?.volatility !== undefined) metrics.push({ label: 'Volatility (annual)', value: pct(ind.volatility, 0) })
  const x = o.fundamentals
  if (x?.trailingPe) metrics.push({ label: 'P/E (trailing)', value: x.trailingPe.toFixed(1) })
  if (x?.marketCap) metrics.push({ label: 'Market cap', value: compact(x.marketCap) })
  if (x?.dividendYield) metrics.push({ label: 'Dividend yield', value: pct(x.dividendYield, 2) })
  if (x?.profitMargin !== null && x?.profitMargin !== undefined) metrics.push({ label: 'Profit margin', value: pct(x.profitMargin) })
  if (x?.revenueGrowthYoY !== null && x?.revenueGrowthYoY !== undefined) metrics.push({ label: 'Revenue growth', value: pct(x.revenueGrowthYoY) })
  const invalidation = [...new Set(factors.filter((f) => f.points !== 0).map((f) => INVALIDATION[f.id]?.(ind ?? emptyInd(), x ?? null)).filter((s): s is string => !!s))].slice(0, 5)
  const reasons = insufficient
    ? [stale ? 'The latest price is stale or unavailable, so no recommendation is made.' : 'Not enough reliable data (price history or fundamentals) to form a view.']
    : [...pos.slice(0, 3), ...neg.slice(0, 3)].map((f) => `${f.points > 0 ? '+' : ''}${f.points} ${f.label} (${f.value}): ${f.explanation}`)
  return {
    symbol: o.symbol,
    exchange: o.exchange,
    name: o.name,
    held: !!o.holding,
    classification,
    score,
    confidence,
    factors,
    reasons,
    metrics,
    risks: risks.slice(0, 6),
    bull: pos.slice(0, 4).map((f) => f.explanation),
    bear: neg.slice(0, 4).map((f) => f.explanation),
    invalidation,
    notConsidered,
    freshness: o.freshness,
    generatedAt: o.today.toISOString(),
    narrative: null,
    disclaimer: REC_DISCLAIMER
  }
}

const emptyInd = (): Indicators => ({ close: null, sma50: null, sma200: null, rsi14: null, macdHist: null, range52: null, volumeRatio: null, volatility: null, return1y: null, drawdown1y: null })

export function compact(n: number): string {
  const a = Math.abs(n)
  return a >= 1e12 ? `${(n / 1e12).toFixed(2)}T` : a >= 1e9 ? `${(n / 1e9).toFixed(2)}B` : a >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : a >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : n.toFixed(0)
}

// ---------- portfolio math ----------

/** Herfindahl index of weights (Σw²) and the effective number of positions (1/HHI). */
export function concentration(weights: readonly number[]): { hhi: number; effective: number } {
  const total = weights.reduce((a, b) => a + b, 0)
  if (total <= 0) return { hhi: 0, effective: 0 }
  const hhi = weights.reduce((a, w) => a + (w / total) ** 2, 0)
  return { hhi, effective: hhi > 0 ? 1 / hhi : 0 }
}

/**
 * Annualised volatility of today's portfolio, from each holding's daily closes weighted by current
 * value (dates aligned; days missing for any holding are skipped).
 */
export function portfolioVolatility(series: readonly { weight: number; bars: readonly Candle[] }[]): number | null {
  const usable = series.filter((s) => s.weight > 0 && s.bars.length >= 21)
  if (!usable.length) return null
  const maps = usable.map((s) => new Map(s.bars.map((b) => [b.t.slice(0, 10), b.close])))
  const dates = [...maps[0].keys()].filter((d) => maps.every((m) => m.has(d))).sort()
  if (dates.length < 21) return null
  const wsum = usable.reduce((a, s) => a + s.weight, 0)
  const values = dates.map((d) => maps.reduce((a, m, k) => a + (usable[k].weight / wsum) * ((m.get(d) as number) / (maps[k].get(dates[0]) as number)), 0))
  return annualVolatility(values)
}

/** Average-cost (Canadian ACB) bookkeeping for one position: buys add cost; sells realise against the average. */
export function applyTrade(pos: { quantityMicro: number; costMinor: number }, t: { side: 'buy' | 'sell'; quantityMicro: number; priceMicro: number; feesMinor: number }): { quantityMicro: number; costMinor: number; realizedMinor: number | null } {
  const grossMinor = Math.round((t.priceMicro / 10_000) * (t.quantityMicro / 1e6))
  if (t.side === 'buy') return { quantityMicro: pos.quantityMicro + t.quantityMicro, costMinor: pos.costMinor + grossMinor + t.feesMinor, realizedMinor: null }
  if (t.quantityMicro > pos.quantityMicro) throw new Error(`You hold ${pos.quantityMicro / 1e6} shares; you cannot sell ${t.quantityMicro / 1e6}.`)
  const acbSold = pos.quantityMicro ? Math.round((pos.costMinor * t.quantityMicro) / pos.quantityMicro) : 0
  return { quantityMicro: pos.quantityMicro - t.quantityMicro, costMinor: pos.costMinor - acbSold, realizedMinor: grossMinor - t.feesMinor - acbSold }
}
