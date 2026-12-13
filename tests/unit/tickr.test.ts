// TICKR: Twelve Data adapter (against real recorded responses), the analysis engine, and the market
// service on a real database — one source of truth with Investments, plan gating, caching, trades,
// CSV import and alerts. Network access is replaced by a local fake that serves the recorded fixtures.
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createRepos } from '../../src/main/db'
import { FinanceService } from '../../src/main/finance/service'
import { MarketService, coverage } from '../../src/main/finance/market/service'
import { MarketError, TwelveData, classify, parseIncome, parseQuote, parseSeries, parseStatistics, quoteFreshness } from '../../src/main/finance/market/twelvedata'
import { applyTrade, concentration, recommend, technicalFactors } from '../../src/main/finance/market/analysis'
import type { Candle } from '../../src/shared/finance/market'
import { routeGroups } from '../../src/main/llm/toolRouter'
import { ALL_TOOLS } from '../../src/main/tools'

const fx = (name: string) => JSON.parse(readFileSync(join(__dirname, '../fixtures/twelvedata', `${name}.json`), 'utf8')) as Record<string, unknown>
const NOW = new Date('2026-12-11T21:00:00Z')

/** A fake Twelve Data: serves recorded AAPL responses; other symbols get a synthetic quote; records every call. */
function fakeApi(o: { plan?: string; errors?: Record<string, { code: number; message: string }> } = {}) {
  const calls: string[] = []
  const fetch = async (url: string) => {
    const u = new URL(url)
    const ep = u.pathname.slice(1)
    const sym = u.searchParams.get('symbol') ?? ''
    calls.push(`${ep}:${sym}:${u.searchParams.get('exchange') ?? ''}`)
    const err = o.errors?.[ep] ?? o.errors?.[`${ep}:${sym}`]
    const body = err
      ? { code: err.code, message: err.message, status: 'error' }
      : ep === 'api_usage'
        ? { current_usage: 1, plan_limit: { basic: 8, grow: 377, pro: 610, ultra: 2584 }[o.plan ?? 'basic'] ?? 8, plan_category: o.plan ?? 'basic' }
        : ep === 'exchange_rate'
          ? { symbol: sym, rate: 1.4, timestamp: NOW.getTime() / 1000 }
          : ep === 'quote' && sym !== 'AAPL'
            ? { symbol: sym, name: `${sym} Corp`, exchange: u.searchParams.get('exchange') || 'NYSE', currency: u.searchParams.get('exchange') === 'TSX' ? 'CAD' : 'USD', close: '50.00', previous_close: '46.00', change: '4.00', percent_change: '8.69', is_market_open: true, last_quote_at: NOW.getTime() / 1000 - 60 }
            : fx(ep)
    return new Response(JSON.stringify(body), { status: err && err.code === 401 ? 401 : 200 })
  }
  return { fetch, calls }
}

function rig(o: { plan?: string; key?: string | null; news?: boolean; errors?: Record<string, { code: number; message: string }> } = {}) {
  const repos = createRepos(join(mkdtempSync(join(tmpdir(), 'jarvis-tickr-')), 'db.sqlite'))
  const finance = new FinanceService(repos.db)
  const api = fakeApi({ plan: o.plan, errors: o.errors })
  const notes: string[] = []
  let now = NOW
  const svc = new MarketService({ db: repos.db.$raw, finance, key: () => (o.key === undefined ? 'test-key' : o.key), fetch: api.fetch, notify: (t) => notes.push(t), now: () => now, news: o.news ? async (q) => [{ title: `News for ${q}`, url: 'https://example.com/a', source: 'example.com', publishedAt: '2026-12-10', summary: 's' }] : null })
  return { repos, finance, svc, api, notes, setNow: (d: Date) => (now = d) }
}

describe('Twelve Data adapter (recorded responses)', () => {
  it('parses quotes, history, search, statistics and statements exactly', () => {
    const q = parseQuote(fx('quote'), '', 'basic', NOW)
    expect(q).toMatchObject({ symbol: 'AAPL', exchange: 'NASDAQ', currency: 'USD', price: 338.64999, previousClose: 341.42999, changePct: -0.81422219, week52High: 360.82999, avgVolume: 38026050, marketOpen: false })
    expect(q.stamp.freshness).toBe('eod') // market closed: last close, never labelled live
    const bars = parseSeries(fx('time_series') as never)
    expect(bars.length).toBeGreaterThan(200)
    expect(bars[0].t < bars[bars.length - 1].t).toBe(true) // oldest first
    const st = parseStatistics(fx('statistics'))
    expect(st).toMatchObject({ trailingPe: 38.02116, revenueGrowthYoY: 0.117, currentRatio: 1.023, profitMargin: 0.27604 })
    expect(st.debtToEquity).toBeCloseTo(0.84286, 5) // documented as a percentage
    expect(st.dividendYield).toBeCloseTo(0.00319, 5)
    const inc = parseIncome(fx('income_statement'))
    expect(inc.length).toBeGreaterThan(1)
    expect(inc[0].year).toBeLessThan(inc[inc.length - 1].year)
  })

  it('classifies provider errors and labels freshness honestly', () => {
    expect(classify(401, 'Invalid API key').kind).toBe('auth')
    expect(classify(403, 'This endpoint is available exclusively with pro or enterprise plans').kind).toBe('plan')
    expect(classify(429, 'You have run out of API credits for the current minute').kind).toBe('rate-limited')
    expect(classify(400, 'symbol not found: ZZZZ').kind).toBe('not-found')
    expect(quoteFreshness('TSX', 'basic', true, NOW.toISOString(), NOW).freshness).toBe('eod')
    expect(quoteFreshness('NASDAQ', 'basic', true, NOW.toISOString(), NOW).freshness).toBe('realtime')
    expect(quoteFreshness('NASDAQ', 'basic', true, '2026-12-01T00:00:00Z', NOW).freshness).toBe('stale')
  })

  it('refuses without a key and enforces the daily credit budget', async () => {
    const api = fakeApi()
    const none = new TwelveData({ key: () => null, fetch: api.fetch })
    await expect(none.quote('AAPL', '')).rejects.toMatchObject({ kind: 'no-key' })
    expect(api.calls).toHaveLength(0)
    let used = 799
    const td = new TwelveData({ key: () => 'k', fetch: api.fetch, now: () => NOW, dailyLimit: () => 800, usage: { get: () => used, add: (_d, n) => void (used += n) } })
    await td.quote('AAPL', '')
    await expect(td.quote('AAPL', '')).rejects.toMatchObject({ kind: 'rate-limited' })
    expect(api.calls).toHaveLength(1)
  })
})

describe('TickR analysis', () => {
  const bars = parseSeries(fx('time_series') as never)
  it('scores only from available data and labels the result', () => {
    const t = technicalFactors(bars)
    expect(t.factors.map((f) => f.id)).toEqual(expect.arrayContaining(['trend200', 'rsi', 'macd']))
    const full = recommend({ symbol: 'AAPL', exchange: 'NASDAQ', name: 'Apple', bars, fundamentals: parseStatistics(fx('statistics')), sector: 'Technology', earnings: null, holding: null, freshness: { freshness: 'eod', asOf: NOW.toISOString(), source: 'Twelve Data' }, notConsidered: [], today: NOW })
    expect(['buy-watch', 'no-signal']).toContain(full.classification) // never SELL/HOLD for something not held
    expect(full.score).toBe(full.factors.reduce((a, f) => a + f.points, 0))
    expect(full.confidence).not.toBe('low')
    expect(full.metrics.find((m) => m.label === 'P/E (trailing)')?.value).toBe('38.0')
    expect(full.disclaimer).toMatch(/not personalised financial advice/)
    // Too little data → no recommendation, with the reason.
    const thin = recommend({ symbol: 'X', exchange: '', name: 'X', bars: bars.slice(-20), fundamentals: null, sector: null, earnings: null, holding: null, freshness: { freshness: 'eod', asOf: null, source: 'Twelve Data' }, notConsidered: ['fundamentals (not in your Twelve Data plan)'], today: NOW })
    expect(thin.classification).toBe('no-signal')
    expect(thin.confidence).toBe('low')
    expect(thin.notConsidered.join(' ')).toMatch(/only 20 days/)
    // Stale price → no recommendation.
    expect(recommend({ ...thin, bars, holding: null, freshness: { freshness: 'stale', asOf: null, source: 'x' }, fundamentals: null, sector: null, earnings: null, notConsidered: [], today: NOW, symbol: 'X', exchange: '', name: 'X' }).classification).toBe('no-signal')
  })

  it('held positions are HOLD / REVIEW or SELL REVIEW, never BUY WATCH; concentration counts', () => {
    const down: Candle[] = Array.from({ length: 260 }, (_, i) => ({ t: `2026-${String(1 + Math.floor(i / 22)).padStart(2, '0')}-${String(1 + (i % 22)).padStart(2, '0')}`, open: null, high: null, low: null, close: 200 - i * 0.5 + Math.sin(i) * 2, volume: 1000 }))
    const r = recommend({ symbol: 'D', exchange: '', name: 'D', bars: down, fundamentals: null, sector: null, earnings: null, holding: { weight: 0.3, unrealizedReturn: -0.2, taxable: true, lastBuy: null }, freshness: { freshness: 'realtime', asOf: NOW.toISOString(), source: 'Twelve Data' }, notConsidered: [], today: NOW })
    expect(r.classification).toBe('sell-review')
    expect(r.factors.some((f) => f.id === 'concentration' && f.points === -20)).toBe(true)
    expect(r.invalidation.length).toBeGreaterThan(0)
    expect(r.bear.length).toBeGreaterThan(0)
  })

  it('average-cost bookkeeping (Canadian ACB) is exact', () => {
    let p = { quantityMicro: 0, costMinor: 0 }
    const a = applyTrade(p, { side: 'buy', quantityMicro: 10e6, priceMicro: 100e6, feesMinor: 1000 })
    p = { quantityMicro: a.quantityMicro, costMinor: a.costMinor }
    const b = applyTrade(p, { side: 'buy', quantityMicro: 10e6, priceMicro: 120e6, feesMinor: 1000 })
    expect(b).toMatchObject({ quantityMicro: 20e6, costMinor: 222000 }) // $2,220 total cost
    const s = applyTrade({ quantityMicro: b.quantityMicro, costMinor: b.costMinor }, { side: 'sell', quantityMicro: 5e6, priceMicro: 130e6, feesMinor: 500 })
    expect(s).toMatchObject({ quantityMicro: 15e6, costMinor: 166500, realizedMinor: 9000 }) // 650 − 5 − 555 = $90
    expect(() => applyTrade({ quantityMicro: 1e6, costMinor: 100 }, { side: 'sell', quantityMicro: 2e6, priceMicro: 1e6, feesMinor: 0 })).toThrow(/cannot sell/)
    expect(concentration([1, 1, 1, 1]).effective).toBeCloseTo(4)
  })
})

describe('TickR market service (real database)', () => {
  it('prices flow into the same holdings Investments and net worth use (one source of truth), with FX', async () => {
    const r = rig()
    const acct = r.finance.ledger.createAccount({ name: 'TFSA', kind: 'tfsa', currency: 'CAD' })
    r.finance.ledger.saveHolding({ accountId: acct.id, symbol: 'AAPL', exchange: 'NASDAQ', quantityMicro: 10e6, cost: 300000, currency: 'USD' })
    expect(r.finance.portfolio().holdings[0].value).toBeNull() // no price yet: unvalued, not guessed
    const res = await r.svc.refreshPortfolio()
    expect(res).toMatchObject({ updated: 1, failed: [] })
    const pf = r.finance.portfolio()
    expect(pf.holdings[0].value).toBe(338650) // 10 × 338.65 USD, from the provider, in the ledger
    expect(pf.holdings[0].valueDisplay).toBe(474110) // × 1.4 USD→CAD recorded from Twelve Data
    expect(r.finance.netWorth().investments.amount).toBe(474110)
    const intel = r.svc.portfolioIntel()
    expect(intel.holdings[0]).toMatchObject({ symbol: 'AAPL', price: 338.64999, stamp: { source: 'Twelve Data', freshness: 'eod' } }) // the provider's exact price
    expect(intel.holdings[0].dayChangePct).toBeCloseTo(338.65 / 341.43 - 1, 4)
    // A second refresh within a minute is served from the cache (no extra credits).
    const before = r.api.calls.length
    await r.svc.quote('AAPL', 'NASDAQ')
    expect(r.api.calls.length).toBe(before)
  })

  it('features outside the plan are reported as unavailable without spending credits', async () => {
    const r = rig({ plan: 'basic' })
    await r.svc.connect()
    expect(r.svc.status()).toMatchObject({ plan: 'basic', dailyLimit: 800, coverage: { fundamentals: false, canadianStocks: 'no' } })
    const before = r.api.calls.length
    const c = await r.svc.company('AAPL', 'NASDAQ')
    expect(c.quote.available).toBe(true)
    expect(c.profile).toMatchObject({ available: false, reason: 'plan' })
    expect(c.fundamentals).toMatchObject({ available: false, reason: 'plan' })
    expect(c.analysts.message).toMatch(/Ultra/)
    expect(r.api.calls.slice(before)).toEqual(['quote:AAPL:NASDAQ']) // only the quote was requested
    expect(coverage('pro')).toMatchObject({ fundamentals: true, canadianStocks: 'eod', analysts: false })
    const news = await r.svc.news('AAPL', 'NASDAQ', 'Apple Inc.')
    expect(news).toMatchObject({ available: false, reason: 'no-key' })
  })

  it('on a Pro plan, company view returns fundamentals and statements; a recommendation uses them', async () => {
    const r = rig({ plan: 'pro', news: true })
    await r.svc.connect()
    const c = await r.svc.company('AAPL', 'NASDAQ')
    expect(c.fundamentals.available && c.fundamentals.fundamentals.trailingPe).toBe(38.02116)
    expect(c.profile.available && c.profile.profile.sector).toBe('Technology')
    expect(c.income.available && c.income.years.length).toBeGreaterThan(1)
    // The Paper Trading Lab assesses without saving: nothing appears in your Recommendations.
    const lab = await r.svc.recommendation('AAPL', 'NASDAQ', { save: false })
    expect(lab.symbol).toBe('AAPL')
    expect(r.svc.recommendations()).toEqual([])
    const rec = await r.svc.recommendation('AAPL', 'NASDAQ')
    expect(rec.factors.some((f) => f.group === 'Fundamental')).toBe(true)
    expect(r.svc.recommendations().map((x) => x.symbol)).toEqual(['AAPL'])
    const news = await r.svc.news('AAPL', 'NASDAQ', 'Apple Inc.')
    expect(news.available && news.items[0].url).toBe('https://example.com/a')
  })

  it('trades update the holding (average cost), realise gains, and can be undone', async () => {
    const r = rig()
    const acct = r.finance.ledger.createAccount({ name: 'Margin', kind: 'investment', currency: 'USD' })
    r.svc.recordTrade({ accountId: acct.id, symbol: 'msft', exchange: 'NASDAQ', side: 'buy', date: '2026-11-01', quantityMicro: 10e6, priceMicro: 100e6, feesMinor: 1000 })
    r.svc.recordTrade({ accountId: acct.id, symbol: 'MSFT', exchange: 'NASDAQ', side: 'buy', date: '2026-11-02', quantityMicro: 10e6, priceMicro: 120e6, feesMinor: 1000 })
    const sell = r.svc.recordTrade({ accountId: acct.id, symbol: 'MSFT', exchange: 'NASDAQ', side: 'sell', date: '2026-11-03', quantityMicro: 5e6, priceMicro: 130e6, feesMinor: 500 })
    expect(sell.trade.realized).toBe(9000)
    expect(r.finance.ledger.holdings()[0]).toMatchObject({ symbol: 'MSFT', quantityMicro: 15e6, cost: 166500 })
    expect(() => r.svc.recordTrade({ accountId: acct.id, symbol: 'MSFT', exchange: 'NASDAQ', side: 'sell', date: '2026-11-04', quantityMicro: 99e6, priceMicro: 1e6 })).toThrow(/cannot sell/)
    expect(() => r.svc.recordTrade({ accountId: acct.id, symbol: 'MSFT', exchange: 'NASDAQ', side: 'buy', date: '2099-01-01', quantityMicro: 1e6, priceMicro: 1e6 })).toThrow(/today or earlier/)
    await r.svc.refreshPortfolio()
    expect(r.svc.portfolioIntel().realized).toBe(12600) // US$90 realised, reported in CAD at the recorded 1.4 rate
    expect(() => r.svc.undoTrade(r.svc.trades()[2].id)).toThrow(/most recent/)
    r.svc.undoTrade(sell.trade.id)
    expect(r.finance.ledger.holdings()[0]).toMatchObject({ quantityMicro: 20e6, cost: 222000 })
    expect(r.svc.portfolioIntel().realized).toBe(0)
  })

  it('imports a broker CSV into the same holdings (preview first; nothing saved until commit)', () => {
    const r = rig()
    const acct = r.finance.ledger.createAccount({ name: 'RRSP', kind: 'rrsp', currency: 'CAD' })
    const csv = 'Symbol,Name,Quantity,Average Cost,Currency\nXEQT.TO,iShares Core Equity,100,25.50,CAD\nAAPL,Apple,5,150,USD\n,blank,1,1,CAD\n'
    const p = r.svc.previewHoldings(csv)
    expect(p.rows.slice(0, 2)).toMatchObject([{ symbol: 'XEQT', exchange: 'TSX', quantityMicro: 100e6, cost: 255000, currency: 'CAD', error: null }, { symbol: 'AAPL', quantityMicro: 5e6, cost: 75000 }])
    expect(r.finance.ledger.holdings()).toHaveLength(0)
    expect(r.svc.commitHoldings(acct.id, csv, 'merge')).toEqual({ added: 2, updated: 0, skipped: 1 })
    expect(r.svc.commitHoldings(acct.id, csv, 'merge')).toEqual({ added: 0, updated: 2, skipped: 1 })
  })

  it('alerts fire once per event through the notification system and respect settings', async () => {
    const r = rig()
    const acct = r.finance.ledger.createAccount({ name: 'Brokerage', kind: 'investment', currency: 'USD' })
    r.finance.ledger.saveHolding({ accountId: acct.id, symbol: 'ZZ', exchange: 'NYSE', quantityMicro: 10e6, cost: 40000, currency: 'USD' })
    await r.svc.refreshPortfolio() // ZZ +8.7% today, and 100% of the portfolio
    expect(r.notes).toEqual(expect.arrayContaining([expect.stringMatching(/ZZ up 8\.7% today/), expect.stringMatching(/ZZ is 100% of your investments/)]))
    const n = r.notes.length
    await r.svc.checkAlerts()
    expect(r.notes.length).toBe(n) // not repeated
    r.svc.setAlertSettings({ priceMovePct: 20 })
    r.setNow(new Date(NOW.getTime() + 86_400_000))
    await r.svc.checkAlerts()
    expect(r.notes.slice(n).some((x) => /ZZ up/.test(x))).toBe(false)
    expect(r.svc.alertSettings().priceMovePct).toBe(20)
    r.svc.setAlertSettings({ enabled: false })
    expect(await r.svc.checkAlerts()).toEqual([])
  })

  it('without a key nothing is fetched and every section says why', async () => {
    const r = rig({ key: null })
    expect(await r.svc.refreshPortfolio()).toEqual({ updated: 0, failed: [] })
    const c = await r.svc.company('AAPL', 'NASDAQ')
    expect(c.quote).toMatchObject({ available: false, reason: 'no-key' })
    expect(r.api.calls).toHaveLength(0)
    await expect(r.svc.search('apple')).rejects.toBeInstanceOf(MarketError)
  })

  it('says exactly what is missing (an exchange rate, not a price) and labels a manual price by its age', async () => {
    const r = rig({ errors: { exchange_rate: { code: 403, message: 'This endpoint is available exclusively with pro plans' }, 'quote:VFV': { code: 403, message: 'TSX data is available with Grow plans and above' } } })
    const acct = r.finance.ledger.createAccount({ name: 'TFSA', kind: 'tfsa', currency: 'CAD' })
    r.finance.ledger.saveHolding({ accountId: acct.id, symbol: 'AAPL', exchange: 'NASDAQ', quantityMicro: 1e6, cost: 30000, currency: 'USD' })
    r.finance.ledger.saveHolding({ accountId: acct.id, symbol: 'VFV', exchange: 'TSX', quantityMicro: 1e6, cost: 10000, currency: 'CAD' })
    r.finance.ledger.addQuote({ symbol: 'VFV', exchange: 'TSX', price: 15000, currency: 'CAD', asOf: NOW.toISOString().slice(0, 10), source: 'manual', delayed: true })
    await r.svc.refreshPortfolio()
    const intel = r.svc.portfolioIntel()
    expect(intel.imbalances.map((x) => x.text)).toEqual(expect.arrayContaining([expect.stringMatching(/No USD→CAD exchange rate for AAPL/)]))
    expect(intel.imbalances.some((x) => /No price for AAPL/.test(x.text))).toBe(false)
    expect(intel.holdings.find((h) => h.symbol === 'VFV')!.stamp).toMatchObject({ freshness: 'delayed', note: expect.stringMatching(/entered manually/) })
    r.setNow(new Date(NOW.getTime() + 10 * 86_400_000))
    expect(r.svc.portfolioIntel().holdings.find((h) => h.symbol === 'VFV')!.stamp.freshness).toBe('stale')
  })

  it('JARVIS can reach TickR from chat: routing and tools (read-only, except recording a trade with approval)', () => {
    for (const q of ['what is shopify trading at', 'how are my stocks doing today', 'I bought 10 shares of apple yesterday', 'is RY a buy watch'])
      expect([...routeGroups(q, 'standby')], q).toContain('finance')
    const tools = ALL_TOOLS.filter((t) => t.name.startsWith('tickr_'))
    expect(tools.map((t) => t.name).sort()).toEqual(['tickr_company', 'tickr_news', 'tickr_portfolio', 'tickr_quote', 'tickr_recommendation', 'tickr_record_trade', 'tickr_search'])
    expect(tools.filter((t) => t.risk !== 'safe').map((t) => t.name)).toEqual(['tickr_record_trade'])
    expect(tools.find((t) => t.name === 'tickr_record_trade')!.defaultMode).toBe('ask')
  })
})
