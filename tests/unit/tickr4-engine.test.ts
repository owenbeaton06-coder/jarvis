// TICKR 4.0 on a real database with fake market sources (no network): portfolio CRUD with validation,
// duplicate prevention, history and persistence across a reopen; quotes, history, international symbol
// resolution, missing data, provider failure and rate limits; listing fixes; data health; and measured
// speed — parallel analysis stages, shared in-flight requests and caching.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createRepos } from '../../src/main/db'
import { FinanceService } from '../../src/main/finance/service'
import { MarketService, pool } from '../../src/main/finance/market/service'
import { TickrIntelligence } from '../../src/main/finance/market/intelligence'
import { TickrEngine } from '../../src/main/finance/market/engine'
import { priceStatus, dataQuality } from '../../src/shared/finance/tickr4'

const NOW = new Date('2026-12-18T21:30:00Z') // a Friday, after the close
const DAY = 86_400_000
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Fake Yahoo + Twelve Data. Every request is logged; latency and failures are controllable. */
function fakeMarket(o: { latency?: number; failYahoo?: number; status429?: boolean } = {}) {
  const calls: string[] = []
  let failsLeft = o.failYahoo ?? 0
  const search: Record<string, { symbol: string; exchange: string; longname: string }[]> = {
    IONQ: [{ symbol: 'IONQ', exchange: 'NYQ', longname: 'IonQ, Inc.' }],
    CACR: [{ symbol: 'CACR.CN', exchange: 'CNQ', longname: 'Cascadia Critical Metals Corp.' }],
    BYDDY: [{ symbol: 'BYDDY', exchange: 'PNK', longname: 'BYD Company Limited (ADR)' }],
    '1211': [{ symbol: '1211.HK', exchange: 'HKG', longname: 'BYD Company Limited' }],
    BMW: [{ symbol: 'BMW.DE', exchange: 'GER', longname: 'Bayerische Motoren Werke AG' }],
    AAPL: [{ symbol: 'AAPL', exchange: 'NMS', longname: 'Apple Inc.' }]
  }
  const fetch = async (url: string) => {
    const u = new URL(url)
    calls.push(`${u.hostname.split('.')[1]}:${u.pathname}${u.search.replace(/&?apikey=[^&]*/, '')}`)
    if (o.latency) await sleep(o.latency)
    if (u.hostname === 'api.twelvedata.com') {
      const ep = u.pathname.slice(1)
      const sym = u.searchParams.get('symbol') ?? ''
      const body = ep === 'api_usage' ? { current_usage: 1, plan_limit: 8, plan_category: 'basic' } : ep === 'quote' ? { symbol: sym, name: `${sym} Corp`, exchange: 'NASDAQ', currency: 'USD', close: '50.00', previous_close: '49.00', change: '1', percent_change: '2.04', is_market_open: false, last_quote_at: NOW.getTime() / 1000 - 60 } : { status: 'error', code: 404, message: 'not here' }
      return new Response(JSON.stringify(body))
    }
    if (failsLeft > 0) {
      failsLeft--
      throw new Error('socket hang up')
    }
    if (o.status429) return new Response('{}', { status: 429 })
    if (u.pathname.startsWith('/v8/finance/chart/')) {
      const ys = decodeURIComponent(u.pathname.split('/').pop()!)
      if (ys.startsWith('NODATA') || ys === 'SNOW.TO' || ys === 'IONQ.TO') return new Response(JSON.stringify({ chart: { result: null, error: { description: 'No data found, symbol may be delisted' } } }))
      const n = u.searchParams.get('range') === '5d' ? 5 : 400
      const ts = Array.from({ length: n }, (_, i) => Math.floor((NOW.getTime() - (n - 1 - i) * DAY) / 1000))
      const close = ys.endsWith('=X') ? ts.map(() => 1.4) : ts.map((_, i) => +(100 * Math.pow(1.001, i + (400 - n)) * (1 + 0.003 * Math.sin(i * 12.9898))).toFixed(4))
      const ccy = ys.endsWith('.CN') || ys.endsWith('.TO') ? 'CAD' : ys.endsWith('.HK') ? 'HKD' : ys.endsWith('.DE') ? 'EUR' : 'USD'
      return new Response(JSON.stringify({ chart: { result: [{ meta: { regularMarketPrice: close[n - 1], currency: ccy, regularMarketTime: ts[n - 1], longName: `${ys} Inc`, exchangeName: 'NYQ' }, timestamp: ts, indicators: { quote: [{ close, open: close, high: close.map((c) => c * 1.01), low: close.map((c) => c * 0.99), volume: close.map((_, i) => 100000 + (i % 5) * 1000) }] } }] } }))
    }
    if (u.pathname === '/v1/finance/search') {
      const q = (u.searchParams.get('q') ?? '').toUpperCase()
      return new Response(JSON.stringify({ quotes: (search[q] ?? []).map((h) => ({ ...h, quoteType: 'EQUITY' })), news: [{ title: `${q} news`, link: `https://news.example/${q}`, publisher: 'Wire', providerPublishTime: NOW.getTime() / 1000 - 3600 }] }))
    }
    if (u.pathname.includes('fundamentals-timeseries')) {
      const v = (t: string, rows: [string, number][]) => ({ meta: { type: [t] }, [t]: rows.map(([d, raw]) => ({ asOfDate: d, currencyCode: 'USD', reportedValue: { raw } })) })
      return new Response(JSON.stringify({ timeseries: { result: [v('annualTotalRevenue', [['2024-12-31', 100], ['2025-12-31', 125]]), v('annualNetIncome', [['2024-12-31', 15], ['2025-12-31', 22]])] } }))
    }
    return new Response('{}', { status: 404 })
  }
  return { fetch, calls }
}

function rig(o: { latency?: number; failYahoo?: number; status429?: boolean; tdKey?: boolean; dir?: string } = {}) {
  const dir = o.dir ?? mkdtempSync(join(tmpdir(), 'jarvis-tickr4-'))
  const repos = createRepos(join(dir, 'db.sqlite'))
  const finance = new FinanceService(repos.db)
  const f = fakeMarket(o)
  const market = new MarketService({ db: repos.db.$raw, finance, key: () => (o.tdKey ? 'k' : null), avKey: () => null, fetch: f.fetch as never, now: () => NOW, fallback: () => true })
  const intel = new TickrIntelligence({ market, now: () => NOW })
  const engine = new TickrEngine({ market, now: () => NOW })
  return { dir, repos, finance, led: finance.ledger, market, intel, engine, calls: f.calls }
}

describe('portfolio synchronisation', () => {
  it('add, edit and remove persist, recalculate everything and keep a permanent history', async () => {
    const r = rig()
    const acct = r.led.createAccount({ name: 'TFSA', kind: 'tfsa', currency: 'USD' })
    const a = r.led.saveHolding({ accountId: acct.id, symbol: 'aapl', exchange: 'NMS', quantityMicro: 10e6, cost: 100_000, currency: 'USD' })
    expect(a).toMatchObject({ symbol: 'AAPL', exchange: 'NASDAQ', quantityMicro: 10e6, cost: 100_000 })
    expect(await r.engine.priceListing('AAPL', 'NASDAQ')).toEqual({ priced: true, reason: null })
    let p = r.market.portfolioIntel()
    const fx = r.led.rate('USD', 'CAD')!.rateMicro / 1e6
    expect(fx).toBe(1.4) // recorded when the holding was priced (display currency is CAD)
    const val = (qty: number) => Math.round(price * qty * 100 * fx)
    const price = p.holdings[0].price!
    expect(price).toBeGreaterThan(0)
    expect(Math.abs(p.total - val(10))).toBeLessThanOrEqual(2)
    expect(p.unrealized).toBe(p.total - Math.round(100_000 * fx))
    expect(p.holdings[0].weight).toBe(1)

    // Edit quantity and average cost: totals follow the saved values.
    r.led.saveHolding({ id: a.id, accountId: acct.id, symbol: 'AAPL', exchange: 'NASDAQ', quantityMicro: 20e6, cost: 150_000 })
    p = r.market.portfolioIntel()
    expect(Math.abs(p.total - val(20))).toBeLessThanOrEqual(2)
    expect(p.cost).toBe(Math.round(150_000 * fx))

    // A second holding changes the allocation; removing it takes it out of current analytics.
    const b = r.led.saveHolding({ accountId: acct.id, symbol: 'IONQ', exchange: 'NYSE', quantityMicro: 5e6, cost: 20_000 })
    await r.engine.priceListing('IONQ', 'NYSE')
    p = r.market.portfolioIntel()
    expect(p.holdings.map((h) => h.symbol).sort()).toEqual(['AAPL', 'IONQ'])
    expect(p.holdings.reduce((s, h) => s + (h.weight ?? 0), 0)).toBeCloseTo(1, 10)
    expect(r.led.deleteHolding(b.id)).toBe(true)
    p = r.market.portfolioIntel()
    expect(p.holdings.map((h) => h.symbol)).toEqual(['AAPL'])

    // The history survives the removal.
    const ev = r.led.holdingEvents()
    expect(ev.map((e) => `${e.action}:${e.symbol}`)).toEqual(['remove:IONQ', 'add:IONQ', 'edit:AAPL', 'add:AAPL'])
    expect(ev[2].before).toMatchObject({ quantityMicro: 10e6, cost: 100_000 })
    expect(ev[2].after).toMatchObject({ quantityMicro: 20e6, cost: 150_000 })

    // Reopen the database (an app restart): the saved values and the history are all still there.
    r.repos.db.$raw.close()
    const again = rig({ dir: r.dir })
    expect(again.led.holdings()).toMatchObject([{ symbol: 'AAPL', quantityMicro: 20e6, cost: 150_000 }])
    expect(again.led.holdingEvents()).toHaveLength(4)
    expect(Math.abs(again.market.portfolioIntel().total - val(20))).toBeLessThanOrEqual(2)
  })

  it('validates every write and refuses duplicates without changing anything', () => {
    const r = rig()
    const acct = r.led.createAccount({ name: 'Cash account', kind: 'investment', currency: 'CAD' })
    r.led.saveHolding({ accountId: acct.id, symbol: 'SHOP', exchange: 'TSX', quantityMicro: 1e6, cost: 10_000 })
    expect(() => r.led.saveHolding({ accountId: acct.id, symbol: 'SHOP.TO', quantityMicro: 2e6 })).toThrow(/already in Cash account/)
    expect(() => r.led.saveHolding({ accountId: acct.id, symbol: 'SHOP', exchange: 'TSX', quantityMicro: -1 })).toThrow(/zero or more/)
    expect(() => r.led.saveHolding({ accountId: acct.id, symbol: 'X', exchange: 'TSX', quantityMicro: 1, cost: -5 })).toThrow(/Cost must be/)
    expect(() => r.led.saveHolding({ accountId: acct.id, symbol: 'no way!', quantityMicro: 1 })).toThrow(/not a valid ticker/)
    expect(() => r.led.saveHolding({ id: 9999, accountId: acct.id, symbol: 'SHOP', quantityMicro: 1 })).toThrow(/No holding #9999/)
    expect(() => r.led.saveHolding({ accountId: 9999, symbol: 'SHOP', quantityMicro: 1 })).toThrow(/No account/)
    expect(r.led.holdings()).toHaveLength(1)
    expect(r.led.holdingEvents()).toHaveLength(1)
    // The same ticker in a different account is a different position (allowed).
    const other = r.led.createAccount({ name: 'RRSP', kind: 'rrsp', currency: 'CAD' })
    r.led.saveHolding({ accountId: other.id, symbol: 'SHOP', exchange: 'TSX', quantityMicro: 1e6 })
    expect(r.led.holdings()).toHaveLength(2)
  })

  it('a saved currency is kept on later edits (it was silently ignored before)', () => {
    const r = rig()
    const acct = r.led.createAccount({ name: 'Brokerage', kind: 'investment', currency: 'CAD' })
    const h = r.led.saveHolding({ accountId: acct.id, symbol: 'IONQ', exchange: 'NYSE', quantityMicro: 1e6, cost: 5000, currency: 'USD' })
    const e = r.led.saveHolding({ id: h.id, accountId: acct.id, symbol: 'IONQ', exchange: 'NYSE', quantityMicro: 2e6, cost: 9000 })
    expect(e.currency).toBe('USD')
    expect(r.led.saveHolding({ id: h.id, accountId: acct.id, symbol: 'IONQ', exchange: 'NYSE', quantityMicro: 2e6, currency: 'CAD' }).currency).toBe('CAD')
  })
})

describe('stock tracking', () => {
  it('quotes and history for US, Canadian and international listings, each with its provider spelling', async () => {
    const r = rig()
    const q = await r.market.quote('1211', 'HKEX')
    expect(q.currency).toBe('HKD')
    expect(r.calls.some((c) => c.includes('/v8/finance/chart/1211.HK'))).toBe(true)
    await r.market.quote('CACR', 'CSE')
    expect(r.calls.some((c) => c.includes('/chart/CACR.CN'))).toBe(true)
    const bars = await r.market.history('BMW', 'XETRA', '1y')
    expect(bars.length).toBeGreaterThan(200)
    expect(r.calls.some((c) => c.includes('/chart/BMW.DE'))).toBe(true)
    const intraday = await r.market.history('AAPL', 'NASDAQ', '1d')
    expect(intraday.length).toBeGreaterThan(0)
    expect(r.calls.some((c) => c.includes('/chart/AAPL?range=1d&interval=5m'))).toBe(true)
  })

  it('resolves typed tickers to one verified listing', async () => {
    const r = rig()
    expect(await r.engine.resolve('1211.HK')).toMatchObject({ symbol: '1211', exchange: 'HKEX', canonicalId: '1211:HKEX', verified: true, name: 'BYD Company Limited' })
    expect(await r.engine.resolve('IONQ')).toMatchObject({ symbol: 'IONQ', exchange: 'NYSE', verified: true })
    expect(await r.engine.resolve('BYDDY')).toMatchObject({ exchange: 'OTC', verified: true })
    expect(await r.engine.resolve('CACR')).toMatchObject({ exchange: 'CSE', verified: true })
    const wrong = await r.engine.resolve('IONQ', 'TSX')
    expect(wrong).toMatchObject({ verified: false, exchange: 'TSX' })
    expect(wrong.message).toMatch(/isn't listed on TSX; it trades on NYSE/)
    const row = r.repos.db.$raw.prepare("SELECT yahoo, td_symbol, td_exchange FROM fin_securities WHERE canonical_id = '1211:HKEX'").get()
    expect(row).toEqual({ yahoo: '1211.HK', td_symbol: '1211', td_exchange: 'HKEX' })
  })

  it('missing data and provider failures give partial results, never invented ones', async () => {
    const r = rig()
    const [quote, trend, fin] = await Promise.all([r.engine.stageQuote('NODATA', 'NYSE'), r.engine.stageTrend('AAPL', 'NASDAQ'), r.engine.stageFundamentals('AAPL', 'NASDAQ')])
    expect(quote).toMatchObject({ state: 'unavailable' })
    expect((quote as { reason: string }).reason).toMatch(/no data|no price/i)
    expect(trend.state).toBe('done')
    expect(fin.state).toBe('done')
    expect(r.led.latestQuote('NODATA', 'NYSE')).toBeNull() // nothing recorded for a failed listing
  })

  it('a dropped connection is retried once; a lasting outage is reported, not hidden', async () => {
    const once = rig({ failYahoo: 1 })
    once.market.yahoo['d'].retryMs = 1
    await expect(once.market.quote('AAPL', 'NASDAQ')).resolves.toMatchObject({ symbol: 'AAPL' })
    const down = rig({ failYahoo: 99 })
    down.market.yahoo['d'].retryMs = 1
    await expect(down.market.quote('AAPL', 'NASDAQ')).rejects.toThrow(/could not be reached/)
    expect(down.market.health().find((h) => h.provider === 'Yahoo Finance')!.failToday).toBeGreaterThan(0)
  })

  it('rate limits: a 429 is reported as rate-limited, and a full Twelve Data minute fails over to Yahoo at once', async () => {
    const limited = rig({ status429: true })
    await expect(limited.market.quote('AAPL', 'NASDAQ')).rejects.toThrow(/rate-limiting/)
    const r = rig({ tdKey: true })
    for (let i = 0; i < 8; i++) await r.market.provider.quote(`T${i}`, '') // use up this minute's 8 credits
    const t = Date.now()
    const q = await r.market.quote('MSFT', 'NASDAQ')
    expect(Date.now() - t).toBeLessThan(1000) // no waiting for the minute to pass
    expect(q.stamp.source).toBe('Yahoo Finance')
    expect(r.market.sourcesFor('NASDAQ')[0]).toBe('Twelve Data') // a full minute is not an outage
  })
})

describe('listing fixes and data health', () => {
  it('finds holdings filed under the wrong exchange, moves them on confirmation and prices them', async () => {
    const r = rig()
    const acct = r.led.createAccount({ name: 'TFSA', kind: 'tfsa', currency: 'CAD' })
    const h = r.led.saveHolding({ accountId: acct.id, symbol: 'IONQ', exchange: 'TSX', quantityMicro: 3e6, cost: 12_345, currency: 'CAD' })
    expect((await r.engine.priceListing('IONQ', 'TSX')).priced).toBe(false)
    const fixes = await r.engine.listingFixes()
    expect(fixes).toEqual([expect.objectContaining({ holdingId: h.id, symbol: 'IONQ', from: 'TSX', to: 'NYSE' })])
    const res = await r.engine.applyListingFixes(fixes.map((f) => ({ holdingId: f.holdingId, exchange: f.to })))
    expect(res).toEqual({ moved: 1, priced: 1 })
    expect(r.led.holding(h.id)).toMatchObject({ exchange: 'NYSE', quantityMicro: 3e6, cost: 12_345, currency: 'CAD' })
    expect(r.led.latestQuoteDetail('IONQ', 'NYSE')!.source).toBe('Yahoo Finance')
  })

  it('labels every tracked listing and reports coverage, caching and rate use', async () => {
    const r = rig()
    const acct = r.led.createAccount({ name: 'TFSA', kind: 'tfsa', currency: 'USD' })
    r.led.saveHolding({ accountId: acct.id, symbol: 'AAPL', exchange: 'NASDAQ', quantityMicro: 1e6 })
    r.led.saveHolding({ accountId: acct.id, symbol: 'NODATA', exchange: 'NYSE', quantityMicro: 1e6 })
    r.led.addQuote({ symbol: 'NODATA', exchange: 'NYSE', price: 500, currency: 'USD', asOf: '2026-11-01', source: 'entered by you', delayed: true })
    await r.engine.refreshListing('AAPL', 'NASDAQ')
    const h = r.engine.dataHealth()
    expect(h.tracked).toBe(2)
    const aapl = h.listings.find((l) => l.symbol === 'AAPL')!
    expect(aapl).toMatchObject({ quality: 'healthy', trend: 'strong-up', historyBars: 400 })
    expect(aapl.status.kind).toBe('delayed')
    expect(h.listings.find((l) => l.symbol === 'NODATA')).toMatchObject({ quality: 'stale' })
    expect(h.counts).toMatchObject({ healthy: 1, stale: 1 })
    expect(h.coverage).toMatchObject({ full: 1, none: 1 })
    expect(h.cache.entries).toBeGreaterThan(0)
    expect(h.rate.yahoo.minute).toBeGreaterThan(0)
  })

  it('price-status and quality rules', () => {
    const P = new Set(['Yahoo Finance'])
    const at = (min: number) => new Date(NOW.getTime() - min * 60_000).toISOString()
    const open = { now: NOW, open: true, northAmerican: true, providers: P }
    expect(priceStatus({ asOf: at(2), source: 'Yahoo Finance', freshness: 'realtime' }, open).kind).toBe('live')
    expect(priceStatus({ asOf: at(15), source: 'Yahoo Finance', freshness: 'delayed' }, open).kind).toBe('delayed')
    expect(priceStatus({ asOf: at(120), source: 'Yahoo Finance', freshness: 'delayed' }, open).kind).toBe('cached')
    expect(priceStatus({ asOf: at(3 * 1440), source: 'Yahoo Finance' }, open).kind).toBe('stale')
    expect(priceStatus({ asOf: at(3 * 1440), source: 'Yahoo Finance' }, { ...open, open: false }).kind).toBe('delayed')
    expect(priceStatus({ asOf: at(10), source: 'entered by you' }, open).kind).toBe('manual')
    expect(priceStatus(null, open).kind).toBe('unavailable')
    expect([dataQuality('live', 300), dataQuality('delayed', 100), dataQuality('cached', 300), dataQuality('manual', 300), dataQuality('unavailable', null)]).toEqual(['healthy', 'partial', 'delayed', 'stale', 'unavailable'])
  })
})

describe('performance (measured)', () => {
  it('analysis stages run in parallel: total ≈ the slowest stage, not the sum', async () => {
    const r = rig({ latency: 150 })
    const t = Date.now()
    const p = await r.intel.profile('AAPL', 'NASDAQ')
    const ms = Date.now() - t
    const reqs = r.calls.length
    // Sequential would be ≥ requests × 150 ms. Parallel finishes in roughly two round trips.
    expect(reqs).toBeGreaterThanOrEqual(5)
    expect(ms).toBeLessThan(reqs * 150 * 0.6)
    expect(p.trend?.overall).toBe('strong-up')
    expect(Object.keys(p.timings).sort()).toEqual(['benchmark', 'fundamentals', 'history', 'identity', 'news', 'quote'])
    console.log(`[perf] full profile: ${ms} ms for ${reqs} requests at 150 ms each (sequential would be ≥ ${reqs * 150} ms)`)
  })

  it('identical concurrent requests are sent once; repeats are served from the cache', async () => {
    const r = rig({ latency: 50 })
    await Promise.all([r.market.quote('AAPL', 'NASDAQ'), r.market.quote('AAPL', 'NASDAQ'), r.market.quote('AAPL', 'NASDAQ')])
    expect(r.calls.filter((c) => c.includes('/chart/AAPL')).length).toBe(1)
    const t = Date.now()
    await r.market.quote('AAPL', 'NASDAQ')
    expect(Date.now() - t).toBeLessThan(40)
    expect(r.calls.filter((c) => c.includes('/chart/AAPL')).length).toBe(1)
    // The stages share history: trend + risk ask for the same bars once.
    const before = r.calls.length
    await Promise.all([r.engine.stageTrend('IONQ', 'NYSE'), r.engine.stageRisk('IONQ', 'NYSE')])
    expect(r.calls.slice(before).filter((c) => c.includes('/chart/IONQ?range=2y')).length).toBe(1)
  })

  it('the portfolio refresh prices listings concurrently', async () => {
    const r = rig({ latency: 120 })
    const acct = r.led.createAccount({ name: 'TFSA', kind: 'tfsa', currency: 'USD' })
    for (const s of ['AAPL', 'IONQ', 'MSFT', 'NVDA', 'AMD', 'META', 'GOOGL', 'AMZN']) r.led.saveHolding({ accountId: acct.id, symbol: s, exchange: 'NASDAQ', quantityMicro: 1e6 })
    const t = Date.now()
    const res = await r.market.refreshPortfolio()
    const ms = Date.now() - t
    expect(res.updated).toBe(8)
    expect(ms).toBeLessThan(8 * 120 * 0.7)
    console.log(`[perf] refresh of 8 holdings: ${ms} ms (one at a time would be ≥ ${8 * 120} ms)`)
  })

  it('pool never runs more than n at once', async () => {
    let live = 0
    let peak = 0
    await pool([1, 2, 3, 4, 5, 6, 7], 3, async () => {
      peak = Math.max(peak, ++live)
      await sleep(10)
      live--
    })
    expect(peak).toBe(3)
  })
})
