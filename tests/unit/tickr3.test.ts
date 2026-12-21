import { describe, expect, it } from 'vitest'
import type { Candle } from '../../src/shared/finance/market'
import { aligned, calibrate, directionOf, figures, fundamental, levels, macd, maxDrawdown, moveZ, pearson, portfolioRisk, resolveCall, rsi, scorecard, technical, type AnnualFinancials } from '../../src/shared/finance/intel'
import { Yahoo, yahooSymbol } from '../../src/main/finance/market/yahoo'

const day = (i: number) => new Date(Date.UTC(2025, 0, 1) + i * 86_400_000).toISOString().slice(0, 10)
const series = (f: (i: number) => number, n = 300): Candle[] => Array.from({ length: n }, (_, i) => ({ t: day(i), open: f(i), high: f(i) * 1.01, low: f(i) * 0.99, close: f(i), volume: 1000 + i }))

const fin = (o: Partial<AnnualFinancials> = {}): AnnualFinancials => ({
  symbol: 'X',
  currency: 'USD',
  years: [
    { fiscalDate: '2022-12-31', revenue: 100, grossProfit: 60, operatingIncome: 25, netIncome: 20, epsDiluted: 1, freeCashFlow: 18, operatingCashFlow: 25, capex: -7, totalDebt: 30, cash: 50, equity: 100, investedCapital: 130, totalAssets: 200, currentAssets: 80, currentLiabilities: 40, shares: 20 },
    { fiscalDate: '2023-12-31', revenue: 115, grossProfit: 70, operatingIncome: 30, netIncome: 24, epsDiluted: 1.2, freeCashFlow: 22, operatingCashFlow: 30, capex: -8, totalDebt: 30, cash: 60, equity: 115, investedCapital: 145, totalAssets: 220, currentAssets: 90, currentLiabilities: 42, shares: 20 },
    { fiscalDate: '2024-12-31', revenue: 132, grossProfit: 82, operatingIncome: 36, netIncome: 29, epsDiluted: 1.45, freeCashFlow: 27, operatingCashFlow: 36, capex: -9, totalDebt: 28, cash: 70, equity: 135, investedCapital: 163, totalAssets: 240, currentAssets: 100, currentLiabilities: 44, shares: 20 }
  ],
  marketCap: 600,
  trailingPe: 20,
  forwardPe: 18,
  priceToSales: 4.5,
  priceToBook: 4.4,
  evToEbitda: 14,
  ratiosAsOf: '2025-01-01',
  source: 'test',
  fetchedAt: '2025-01-02',
  ...o
})

describe('technical maths', () => {
  it('RSI is 100 for a steadily rising series and ~0 for a falling one', () => {
    expect(rsi(Array.from({ length: 30 }, (_, i) => 10 + i))).toBe(100)
    expect(rsi(Array.from({ length: 30 }, (_, i) => 100 - i))).toBeLessThan(1)
    expect(rsi([1, 2, 3])).toBeNull()
  })
  it('MACD is positive in an accelerating uptrend', () => {
    const m = macd(Array.from({ length: 60 }, (_, i) => 100 + i * i * 0.05))
    expect(m!.line).toBeGreaterThan(0)
  })
  it('max drawdown finds the worst peak-to-trough fall', () => {
    expect(maxDrawdown([100, 120, 60, 90, 130])).toBeCloseTo(-0.5)
  })
  it('pearson correlation is 1 for proportional series and needs 20 points', () => {
    const a = Array.from({ length: 30 }, (_, i) => Math.sin(i))
    expect(pearson(a, a.map((x) => x * 2))).toBeCloseTo(1)
    expect(pearson(a.slice(0, 10), a.slice(0, 10))).toBeNull()
  })
  it('technical report: uptrend above both averages, with readings and limitations', () => {
    const t = technical(series((i) => 50 + i * 0.2), { name: 'SPY', bars: series((i) => 400 + i * 0.1) })
    expect(t.trend).toBe('up')
    expect(t.sma200).not.toBeNull()
    expect(t.relative?.m6).toBeGreaterThan(0)
    expect(t.readings.find((r) => r.key === 'sma200')?.tone).toBe('good')
    expect(t.limitations.join(' ')).toMatch(/do not predict/)
  })
  it('short history disables the long averages and says so', () => {
    const t = technical(series((i) => 10 + i, 40))
    expect(t.sma200).toBeNull()
    expect(t.limitations.join(' ')).toMatch(/Only 40 sessions/)
  })
  it('support and resistance come from repeated turning points', () => {
    const bars = series((i) => 100 + 10 * Math.sin(i / 8), 250)
    const lv = levels(bars, 100)
    expect(lv.support.every((s) => s < 100)).toBe(true)
    expect(lv.resistance.every((s) => s > 100)).toBe(true)
  })
  it('moveZ flags an outsized last move', () => {
    const bars = series((i) => 100 + Math.sin(i) * 0.5, 100)
    bars.push({ ...bars[bars.length - 1], t: day(100), close: bars[bars.length - 1].close * 1.1 })
    expect(moveZ(bars)!).toBeGreaterThan(5)
  })
})

describe('fundamental analysis', () => {
  it('derives growth, margins, returns and leverage from statements', () => {
    const x = figures(fin())
    expect(x.revenueGrowth).toBeCloseTo(132 / 115 - 1)
    expect(x.operatingMargin).toBeCloseTo(36 / 132)
    expect(x.netDebt).toBe(-42)
    expect(x.fcfYield).toBeCloseTo(27 / 600)
    expect(x.profitableYears).toBe(3)
    const r = fundamental(fin())
    expect(r.readings.find((k) => k.key === 'nd')?.tone).toBe('good')
    expect(r.notes.join(' ')).toMatch(/Profitable in each/)
  })
  it('foreign-currency statements skip yield ratios that would mix currencies', () => {
    expect(figures(fin({ currency: 'CNY', priceToSales: null })).fcfYield).toBeNull()
    // With a price/sales ratio the yield needs no conversion: (FCF ÷ revenue) ÷ (P/S).
    expect(figures(fin({ currency: 'CNY' })).fcfYield).toBeCloseTo(27 / 132 / 4.5)
    expect(fundamental(fin({ currency: 'CNY' })).notes.join(' ')).toMatch(/CNY/)
  })
  it('no statements → nothing invented', () => {
    expect(fundamental(null)).toMatchObject({ readings: [], missing: ['financial statements'] })
  })
})

describe('scorecard', () => {
  it('scores six dimensions and explains each', () => {
    const s = scorecard({ tech: technical(series((i) => 50 + i * 0.2)), fin: fin() })
    expect(s.dimensions.map((d) => d.key)).toEqual(['quality', 'growth', 'valuation', 'risk', 'momentum', 'sentiment'])
    expect(s.dimensions.every((d) => d.method.length > 20)).toBe(true)
    expect(s.overall).toBeGreaterThan(55)
    expect(s.dimensions.find((d) => d.key === 'sentiment')?.score).toBeNull()
  })
  it('missing data lowers confidence and pulls toward neutral instead of counting as good', () => {
    const full = scorecard({ tech: technical(series((i) => 50 + i * 0.2)), fin: fin() })
    const partial = scorecard({ tech: technical(series((i) => 50 + i * 0.2)), fin: null })
    expect(partial.coverage).toBeLessThan(full.coverage)
    expect(Math.abs((partial.overall ?? 50) - 50)).toBeLessThanOrEqual(Math.abs((full.overall ?? 50) - 50) + 5)
    expect(partial.confidence).not.toBe('high')
    expect(partial.caveats.join(' ')).toMatch(/inputs were available/)
  })
  it('almost no data → insufficient, no score', () => {
    const s = scorecard({ tech: null, fin: null })
    expect(s.overall).toBeNull()
    expect(s.assessment).toBe('Insufficient data')
  })
})

describe('portfolio risk', () => {
  it('aligns dates, measures correlation, beta, VaR and back-tests', () => {
    const bench = series((i) => 100 * (1 + 0.01 * Math.sin(i / 3)) * (1 + i * 0.001))
    const a = series((i) => 50 * (1 + 0.02 * Math.sin(i / 3)) * (1 + i * 0.001))
    const b = series((i) => 20 * (1 + 0.015 * Math.cos(i / 5)))
    const r = portfolioRisk(
      [
        { symbol: 'A', weight: 0.7, sector: 'Tech', bars: a },
        { symbol: 'B', weight: 0.3, sector: 'Energy', bars: b }
      ],
      { name: 'SPY', bars: bench }
    )
    expect(r.symbols).toEqual(['A', 'B'])
    expect(r.correlation[0][0]).toBe(1)
    expect(r.beta).toBeGreaterThan(0.5)
    expect(r.var95).toBeGreaterThan(0)
    expect(r.sectors[0]).toEqual({ key: 'Tech', share: 0.7 })
    expect(r.backtest.length).toBeGreaterThan(0)
    expect(r.effective).toBeCloseTo(1 / (0.49 + 0.09))
    expect(r.notes.join(' ')).toMatch(/share counts unchanged/)
    // Buy-and-hold: equals the value-weighted result of holding today's shares.
    const bt = r.backtest.find((x) => x.window === '1 month')!
    const ra = a[a.length - 1].close / a[a.length - 22].close
    const rb = b[b.length - 1].close / b[b.length - 22].close
    expect(bt.portfolio).toBeCloseTo(1 / (0.7 / ra + 0.3 / rb) - 1, 6)
  })
  it('aligned() inner-joins on dates', () => {
    const al = aligned([
      { key: 'x', bars: series((i) => 1 + i, 10) },
      { key: 'y', bars: series((i) => 1 + i, 10).slice(3) }
    ])
    expect(al.dates).toHaveLength(7)
  })
})

describe('calibration', () => {
  const bars = series((i) => 100 + i, 200)
  const flat = series(() => 100, 200)
  it('a positive call on an outperformer is right; outcomes wait for the horizon', () => {
    const c = { id: '1', symbol: 'A', exchange: '', at: day(10), direction: 'positive' as const, confidence: 'high' as const, kind: 'research' }
    expect(resolveCall(c, bars, flat, 30, new Date(day(20)))).toBeNull()
    const o = resolveCall(c, bars, flat, 30, new Date(day(100)))!
    expect(o.verdict).toBe('right')
    expect(o.excess).toBeGreaterThan(0.2)
    expect(resolveCall({ ...c, direction: 'negative' }, bars, flat, 30, new Date(day(100)))!.verdict).toBe('wrong')
  })
  it('finds weak groups only with enough evidence', () => {
    const mk = (n: number, verdict: 'right' | 'wrong', confidence: string) => Array.from({ length: n }, (_, i) => ({ id: `${confidence}${i}`, symbol: 'A', at: day(i), direction: 'positive' as const, confidence, kind: 'scorecard', horizonDays: 30, stockReturn: 0, benchmarkReturn: 0, excess: verdict === 'right' ? 0.05 : -0.05, verdict }))
    const c = calibrate([...mk(6, 'wrong', 'high'), ...mk(6, 'right', 'low')])
    expect(c.resolved).toBe(12)
    expect(c.weaknesses.join(' ')).toMatch(/Confidence: high/)
    expect(c.weaknesses.join(' ')).toMatch(/not yet well calibrated/)
    expect(calibrate(mk(3, 'wrong', 'high')).weaknesses).toEqual([])
  })
  it('directionOf maps labels', () => {
    expect(directionOf('Favourable')).toBe('positive')
    expect(directionOf('Weak')).toBe('negative')
    expect(directionOf('Mixed')).toBe('neutral')
  })
})

describe('Yahoo fallback provider', () => {
  it('maps exchanges to Yahoo symbols', () => {
    expect(yahooSymbol('BMW', 'TSX')).toBe('BMW.TO')
    expect(yahooSymbol('CACR', 'CSE')).toBe('CACR.CN')
    expect(yahooSymbol('BRK.B', '')).toBe('BRK-B')
    expect(yahooSymbol('^GSPC', '')).toBe('^GSPC')
    expect(yahooSymbol('BYDDY', 'OTC')).toBe('BYDDY')
  })
  const fetchOf = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch
  it('parses a quote as delayed, never real-time', async () => {
    const t = Date.UTC(2026, 11, 18, 21) / 1000
    const y = new Yahoo({ now: () => new Date(Date.UTC(2026, 11, 19)), fetch: fetchOf({ chart: { result: [{ meta: { regularMarketPrice: 17.4, currency: 'CAD', regularMarketTime: t, longName: 'BMW', exchangeName: 'TOR', fiftyTwoWeekHigh: 20 }, timestamp: [t - 86400, t], indicators: { quote: [{ close: [17.0, 17.4] }] } }] } }) })
    const q = await y.quote('BMW', 'TSX')
    expect(q.price).toBe(17.4)
    expect(q.previousClose).toBe(17.0)
    expect(q.stamp.freshness).toBe('delayed')
    expect(q.stamp.source).toBe('Yahoo Finance')
  })
  it('unknown symbol → not-found error, not a made-up price', async () => {
    const y = new Yahoo({ fetch: fetchOf({ chart: { result: null, error: { description: 'No data found' } } }) })
    await expect(y.quote('ZZZZ', 'TSX')).rejects.toMatchObject({ kind: 'not-found' })
  })
  it('HTTP 429 → rate-limited', async () => {
    const y = new Yahoo({ fetch: fetchOf({}, 429) })
    await expect(y.quote('A', '')).rejects.toMatchObject({ kind: 'rate-limited' })
  })
  it('parses annual statements and trailing ratios', async () => {
    const body = { timeseries: { result: [{ meta: { type: ['annualTotalRevenue'] }, annualTotalRevenue: [{ asOfDate: '2024-12-31', currencyCode: 'USD', reportedValue: { raw: 100 } }, { asOfDate: '2025-12-31', currencyCode: 'USD', reportedValue: { raw: 120 } }] }, { meta: { type: ['trailingPeRatio'] }, trailingPeRatio: [{ asOfDate: '2026-12-01', reportedValue: { raw: 22 } }] }] } }
    const f = await new Yahoo({ fetch: fetchOf(body) }).financials('X', '')
    expect(f.years.map((y) => y.revenue)).toEqual([100, 120])
    expect(f.trailingPe).toBe(22)
    expect(f.currency).toBe('USD')
  })
  it('search maps exchange codes and keeps sector', async () => {
    const r = await new Yahoo({ fetch: fetchOf({ quotes: [{ symbol: 'CACR.CN', exchange: 'CNQ', quoteType: 'EQUITY', longname: 'The Canadian Chrome Company Inc.', sectorDisp: 'Basic Materials' }], news: [{ title: 'Hello', link: 'https://x', publisher: 'P', providerPublishTime: 1797874177 }] }) }).search('CACR')
    expect(r.hits[0]).toMatchObject({ symbol: 'CACR', exchange: 'CSE', country: 'Canada', sector: 'Basic Materials' })
    expect(r.news[0]).toMatchObject({ title: 'Hello', source: 'P' })
  })
})
