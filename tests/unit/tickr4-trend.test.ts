// TickR 4 trend engine and symbol identity: indicator maths against published reference values,
// classification on known synthetic histories, insufficient-history handling, and ticker resolution.
import { describe, expect, it } from 'vitest'
import type { Candle } from '../../src/shared/finance/market'
import { atr, classify, ema, macdStd, smaLast, trendReport } from '../../src/shared/finance/trend'
import { rsi } from '../../src/shared/finance/intel'
import { canonicalId, exchangeCurrency, listingRank, normaliseExchange, parseTicker, providerSymbols } from '../../src/shared/finance/symbols'
import { yahooSymbol } from '../../src/main/finance/market/yahoo'

const day = (i: number) => new Date(Date.UTC(2024, 0, 1) + i * 86_400_000).toISOString().slice(0, 10)
// Deterministic "noise" so tests never flake.
const noise = (i: number) => Math.sin(i * 12.9898) * 0.004
const series = (f: (i: number) => number, n = 300, vol = (i: number) => 1_000_000 + (i % 7) * 10_000): Candle[] =>
  Array.from({ length: n }, (_, i) => {
    const close = f(i) * (1 + noise(i))
    return { t: day(i), open: close, high: close * 1.01, low: close * 0.99, close, volume: vol(i) }
  })

describe('indicators match reference values', () => {
  it('SMA of 1…20 is 10.5; offsets look back', () => {
    const xs = Array.from({ length: 20 }, (_, i) => i + 1)
    expect(smaLast(xs, 20)).toBe(10.5)
    expect(smaLast(xs, 10)).toBe(15.5)
    expect(smaLast(xs, 10, 10)).toBe(5.5)
    expect(smaLast(xs, 21)).toBeNull()
  })

  it('EMA(10) reproduces the StockCharts worked example', () => {
    const c = [22.27, 22.19, 22.08, 22.17, 22.18, 22.13, 22.23, 22.43, 22.24, 22.29, 22.15, 22.39, 22.38, 22.61, 23.36, 24.05, 23.75, 23.83, 23.95, 23.63]
    const e = ema(c, 10)
    expect(e.slice(0, 9).every((x) => x === null)).toBe(true)
    const want = [22.22, 22.21, 22.24, 22.27, 22.33, 22.52, 22.8, 22.97, 23.13, 23.28, 23.34]
    want.forEach((w, i) => expect(e[9 + i]!).toBeCloseTo(w, 1))
  })

  it('RSI(14) reproduces Wilder’s worked example (StockCharts)', () => {
    const c = [44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.1, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28, 46.28]
    expect(rsi(c)!).toBeCloseTo(70.53, 0)
    expect(Math.abs(rsi([...c, 46.0])! - 66.32)).toBeLessThan(0.2)
    expect(rsi(c.slice(0, 10))).toBeNull()
  })

  it('MACD line equals EMA12 − EMA26 and needs 34 closes', () => {
    const c = Array.from({ length: 60 }, (_, i) => 100 + i)
    const m = macdStd(c)!
    expect(m.line).toBeCloseTo(ema(c, 12)[59]! - ema(c, 26)[59]!, 10)
    expect(m.hist).toBeCloseTo(m.line - m.signal, 10)
    expect(macdStd(c.slice(0, 33))).toBeNull()
  })

  it('ATR uses true range (gaps count) with Wilder smoothing', () => {
    // Constant 2-point daily range and no gaps: ATR is exactly 2.
    const flat: Candle[] = Array.from({ length: 30 }, (_, i) => ({ t: day(i), open: 100, high: 101, low: 99, close: 100, volume: 1 }))
    expect(atr(flat)).toBeCloseTo(2, 10)
    // A gap up from 100 to a 110–112 bar: that bar's true range is 12 (high − previous close).
    const gap = [...flat.slice(0, 14), { t: day(14), open: 111, high: 112, low: 110, close: 111, volume: 1 }]
    expect(atr(gap)).toBeCloseTo((13 * 2 + 12) / 14, 10)
    expect(atr(flat.slice(0, 10))).toBeNull()
    expect(atr(flat.map((b) => ({ ...b, high: null, low: null })))).toBeNull()
  })
})

describe('trend classification', () => {
  it('classify maps scores by the documented rule', () => {
    expect([3, 2, 1, 0, -1, -2, -3].map(classify)).toEqual(['strong-up', 'up', 'sideways', 'sideways', 'sideways', 'down', 'strong-down'])
  })

  it('a steady rise is a strong upward trend on every horizon, with positive momentum', () => {
    const r = trendReport(series((i) => 50 * Math.pow(1.0015, i)))
    expect(r.horizons.map((h) => h.trend)).toEqual(['strong-up', 'strong-up', 'strong-up'])
    expect(r.overall).toBe('strong-up')
    expect(r.momentum).toBe('positive')
    expect(r.consistency).toBe(1)
    expect(r.confidence).toBe('high')
    expect(r.indicators.sma200).not.toBeNull()
    expect(r.indicators.sma100).not.toBeNull()
  })

  it('a steady fall is a strong downward trend', () => {
    const r = trendReport(series((i) => 200 * Math.pow(0.9985, i)))
    expect(r.overall).toBe('strong-down')
    expect(r.momentum).toBe('negative')
  })

  it('a range-bound stock is sideways overall', () => {
    const r = trendReport(series((i) => 100 + 4 * Math.sin((i / 9) * Math.PI)))
    expect(r.overall).toBe('sideways')
    expect(r.horizons[2].trend).toBe('sideways')
  })

  it('a long rise that has just rolled over shows the horizons disagreeing (lower confidence)', () => {
    const r = trendReport(series((i) => (i < 260 ? 50 * Math.pow(1.002, i) : 50 * Math.pow(1.002, 260) * Math.pow(0.99, i - 260))))
    expect(r.horizons[0].trend === 'down' || r.horizons[0].trend === 'strong-down').toBe(true)
    expect(['up', 'strong-up', 'sideways']).toContain(r.horizons[2].trend)
    expect(r.confidence).not.toBe('high')
  })

  it('volume confirms a rise when up days trade more shares', () => {
    const up = series((i) => 50 * Math.pow(1.0015, i), 300, (i) => (Math.sin(i * 12.9898) >= Math.sin((i - 1) * 12.9898) ? 2_000_000 : 1_000_000))
    expect(trendReport(up).volume).toBe('confirms')
  })

  it('short history says insufficient instead of guessing', () => {
    const r = trendReport(series((i) => 100 + i, 20))
    expect(r.overall).toBe('insufficient')
    expect(r.horizons.every((h) => h.trend === 'insufficient')).toBe(true)
    expect(r.missing.join(' ')).toMatch(/needs 31 sessions of history, have 20/)
    const mid = trendReport(series((i) => 100 + i, 100))
    expect(mid.horizons.map((h) => h.trend === 'insufficient')).toEqual([false, false, true])
    expect(mid.overall).not.toBe('insufficient')
    expect(mid.confidence).not.toBe('high')
    expect(trendReport([]).overall).toBe('insufficient')
  })

  it('relative strength compares 3- and 6-month returns with the benchmark', () => {
    const stock = series((i) => 100 * Math.pow(1.002, i))
    const bench = series(() => 100)
    const r = trendReport(stock, { name: 'S&P 500', bars: bench })
    expect(r.indicators.relative!.m3!).toBeGreaterThan(0.1)
    expect(r.indicators.relative!.benchmark).toBe('S&P 500')
  })
})

describe('central symbol identity', () => {
  it('parses suffixes, prefixes and share classes', () => {
    expect(parseTicker('1211.HK')).toEqual({ symbol: '1211', exchange: 'HKEX' })
    expect(parseTicker('0700.hk')).toEqual({ symbol: '700', exchange: 'HKEX' })
    expect(parseTicker('SHOP.TO')).toEqual({ symbol: 'SHOP', exchange: 'TSX' })
    expect(parseTicker('BMW.DE')).toEqual({ symbol: 'BMW', exchange: 'XETRA' })
    expect(parseTicker('TSX:SHOP')).toEqual({ symbol: 'SHOP', exchange: 'TSX' })
    expect(parseTicker('CACR:CSE')).toEqual({ symbol: 'CACR', exchange: 'CSE' })
    expect(parseTicker('BRK.B')).toEqual({ symbol: 'BRK.B', exchange: '' })
    expect(parseTicker('IONQ', 'NYSE')).toEqual({ symbol: 'IONQ', exchange: 'NYSE' })
    expect(parseTicker('BYDDY', 'PNK')).toEqual({ symbol: 'BYDDY', exchange: 'OTC' })
    expect(parseTicker('bad ticker!')).toBeNull()
  })

  it('normalises exchange spellings and keeps unknown ones as typed', () => {
    expect(['NYQ', 'NasdaqGS', 'PNK', 'TOR', 'CNQ', 'HKG', 'GER', 'XTSE'].map(normaliseExchange)).toEqual(['NYSE', 'NASDAQ', 'OTC', 'TSX', 'CSE', 'HKEX', 'XETRA', 'TSX'])
    expect(normaliseExchange('wse')).toBe('WSE')
    expect(canonicalId('ionq', 'NYQ')).toBe('IONQ:NYSE')
    expect(canonicalId('AAPL', '')).toBe('AAPL:US')
  })

  it('derives each provider’s spelling from the one identity', () => {
    expect(providerSymbols('1211', 'HKEX').yahoo).toBe('1211.HK')
    expect(providerSymbols('700', 'HKEX').yahoo).toBe('0700.HK')
    expect(providerSymbols('CACR', 'CSE').yahoo).toBe('CACR.CN')
    expect(providerSymbols('BRK.B', 'NYSE').yahoo).toBe('BRK-B')
    expect(providerSymbols('BMW', 'XETRA').twelveData).toEqual({ symbol: 'BMW', exchange: 'XETR' })
    expect(providerSymbols('IONQ', 'NYSE').twelveData).toEqual({ symbol: 'IONQ', exchange: 'NYSE' })
    expect(providerSymbols('AAPL', '').twelveData).toEqual({ symbol: 'AAPL', exchange: '' })
    expect(providerSymbols('BYDDY', 'OTC').twelveData).toEqual({ symbol: 'BYDDY', exchange: 'OTC' })
    expect(providerSymbols('SHOP', 'TSX').alphaVantage).toBe('SHOP.TRT')
    expect(yahooSymbol('1211.HK', '')).toBe('1211.HK')
    expect(yahooSymbol('SHOP', 'TSX')).toBe('SHOP.TO')
    expect(yahooSymbol('^GSPC', '')).toBe('^GSPC')
  })

  it('knows trading currencies and ranks home listings', () => {
    expect(exchangeCurrency('TSX')).toBe('CAD')
    expect(exchangeCurrency('OTC')).toBe('USD')
    expect(exchangeCurrency('HKEX')).toBe('HKD')
    expect(listingRank('NYSE')).toBeLessThan(listingRank('TSX'))
    expect(listingRank('TSX')).toBeLessThan(listingRank('OTC'))
    expect(listingRank('OTC')).toBeLessThan(listingRank('XETRA'))
  })
})
