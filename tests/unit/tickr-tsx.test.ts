// TickR Canadian prices: Alpha Vantage (free, licensed) as the source for TSX/TSXV holdings when the
// Twelve Data plan has no Canadian data. Recorded Alpha Vantage responses are served by a local fake.
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createRepos } from '../../src/main/db'
import { FinanceService } from '../../src/main/finance/service'
import { MarketService } from '../../src/main/finance/market/service'
import { avError, avSymbol, parseAvQuote, parseAvSeries } from '../../src/main/finance/market/alphavantage'

const fixture = (dir: string, name: string) => JSON.parse(readFileSync(join(__dirname, '../fixtures', dir, `${name}.json`), 'utf8')) as Record<string, unknown>
const NOW = new Date('2026-12-11T21:30:00Z')

function rig(o: { plan?: string; td?: boolean; av?: boolean; avRefuses?: boolean } = {}) {
  const repos = createRepos(join(mkdtempSync(join(tmpdir(), 'jarvis-tsx-')), 'db.sqlite'))
  const finance = new FinanceService(repos.db)
  const calls: string[] = []
  const fetch = async (url: string) => {
    const u = new URL(url)
    if (u.hostname.includes('alphavantage')) {
      const fn = u.searchParams.get('function')
      const sym = u.searchParams.get('symbol') ?? ''
      calls.push(`av:${fn}:${sym}`)
      if (o.avRefuses) return new Response(JSON.stringify({ 'Error Message': 'Invalid API call. Please retry or visit the documentation (https://www.alphavantage.co/documentation/) for GLOBAL_QUOTE.' }))
      // The recorded IBM responses, relabelled as the requested TSX symbol.
      const body = fn === 'GLOBAL_QUOTE' ? fixture('alphavantage', 'quote_ibm') : fixture('alphavantage', 'ts_ibm')
      return new Response(JSON.stringify(body).replace(/"IBM"/g, JSON.stringify(sym)))
    }
    const ep = u.pathname.slice(1)
    const sym = u.searchParams.get('symbol') ?? ''
    calls.push(`td:${ep}:${sym}`)
    if (ep === 'symbol_search') return new Response(readFileSync(join(__dirname, '../fixtures/twelvedata', `search_${sym}.json`), 'utf8'))
    const body = ep === 'api_usage' ? { plan_limit: 8, plan_category: o.plan ?? 'basic' } : ep === 'quote' ? { symbol: sym, name: `${sym} Inc`, exchange: u.searchParams.get('exchange') || 'NASDAQ', currency: 'USD', close: '100.00', previous_close: '99.00', change: '1', percent_change: '1.01', is_market_open: false, last_quote_at: NOW.getTime() / 1000 } : ep === 'exchange_rate' ? { rate: 1.4, timestamp: NOW.getTime() / 1000 } : ep === 'time_series' ? fixture('twelvedata', 'time_series') : { code: 404, message: 'not found', status: 'error' }
    return new Response(JSON.stringify(body))
  }
  const svc = new MarketService({ db: repos.db.$raw, finance, key: () => (o.td === false ? null : 'td-key'), avKey: () => (o.av === false ? null : 'av-key'), fetch, now: () => NOW, notify: () => undefined })
  const acct = finance.ledger.createAccount({ name: 'TFSA', kind: 'tfsa', currency: 'CAD' })
  finance.ledger.saveHolding({ accountId: acct.id, symbol: 'RY', exchange: 'TSX', quantityMicro: 10e6, cost: 150000, currency: 'CAD' })
  finance.ledger.saveHolding({ accountId: acct.id, symbol: 'AAPL', exchange: 'NASDAQ', quantityMicro: 1e6, cost: 20000, currency: 'USD' })
  return { repos, finance, svc, calls }
}

describe('Alpha Vantage adapter (recorded responses)', () => {
  it('maps Canadian listings to Alpha Vantage symbols and parses quotes and daily series', () => {
    expect(avSymbol('RY', 'TSX')).toBe('RY.TRT')
    expect(avSymbol('XEQT.TO', 'TSX')).toBe('XEQT.TRT')
    expect(avSymbol('GPV', 'TSXV')).toBe('GPV.TRV')
    expect(avSymbol('AAPL', 'NASDAQ')).toBeNull()
    const q = parseAvQuote(fixture('alphavantage', 'quote_ibm'), 'IBM', 'TSX', NOW)
    expect(q).toMatchObject({ price: 275.3, previousClose: 278.38, change: -3.08, changePct: -1.1064, currency: 'CAD', stamp: { source: 'Alpha Vantage', freshness: 'eod', asOf: '2026-12-11T21:00:00.000Z' } })
    const s = parseAvSeries(fixture('alphavantage', 'ts_ibm'))
    expect(s).toHaveLength(100)
    expect(s[0].t < s[99].t).toBe(true)
  })

  it('classifies Alpha Vantage errors (which arrive with HTTP 200)', () => {
    expect(avError(fixture('alphavantage', 'information_demo'))!.kind).toBe('auth')
    expect(avError({ Information: 'We have detected your API key as XYZ and our standard API rate limit is 25 requests per day.' })!.kind).toBe('rate-limited')
    expect(avError({ 'Error Message': 'Invalid API call.' })!.kind).toBe('not-found')
    expect(avError({ Information: 'This is a premium endpoint.' })!.kind).toBe('plan')
    expect(avError({ 'Global Quote': {} })).toBeNull()
  })
})

describe('Canadian prices in TickR', () => {
  it('free Twelve Data plan: TSX holdings priced from Alpha Vantage, US from Twelve Data — into the same ledger', async () => {
    const r = rig({ plan: 'basic' })
    await r.svc.connect()
    const res = await r.svc.refreshPortfolio()
    expect(res.failed).toEqual([])
    expect(res.updated).toBe(2)
    expect(r.calls.filter((c) => c.startsWith('av:'))).toEqual(['av:GLOBAL_QUOTE:RY.TRT'])
    expect(r.calls).not.toContain('td:quote:RY')
    const ry = r.finance.portfolio().holdings.find((h) => h.symbol === 'RY')!
    expect(ry.value).toBe(275300) // 10 × 275.30 CAD
    expect(ry.quote).toMatchObject({ source: 'Alpha Vantage', currency: 'CAD' })
    expect(r.svc.portfolioIntel().holdings.find((h) => h.symbol === 'RY')!.stamp).toMatchObject({ source: 'Alpha Vantage', freshness: 'eod' })
    expect(r.svc.status()).toMatchObject({ canadianSource: 'Alpha Vantage', coverage: { canadianStocks: 'eod' }, alphaVantage: { usedToday: 1, dailyLimit: 25 } })
    // The 15-minute refresh doesn't spend the daily allowance again (end-of-day quote cached for 12 h).
    await r.svc.refreshPortfolio()
    expect(r.calls.filter((c) => c.startsWith('av:'))).toHaveLength(1)
  })

  it('company view and price history for a TSX stock come from Alpha Vantage; fundamentals still follow the plan', async () => {
    const r = rig({ plan: 'basic' })
    await r.svc.connect()
    const c = await r.svc.company('RY', 'TSX')
    expect(c.quote.available && c.quote.quote.stamp.source).toBe('Alpha Vantage')
    expect(c.fundamentals).toMatchObject({ available: false, reason: 'plan' })
    expect((await r.svc.history('RY', 'TSX', '1m')).length).toBe(23)
    expect((await r.svc.history('RY', 'TSX', '1y')).length).toBe(100) // all the free series has
    const rec = await r.svc.recommendation('RY', 'TSX')
    expect(rec.notConsidered.join(' ')).toMatch(/200-day trend/)
    expect(r.calls.filter((c) => c === 'av:TIME_SERIES_DAILY:RY.TRT')).toHaveLength(1) // shared cache
  })

  it('a Twelve Data plan with Canadian data is used instead (no Alpha Vantage requests)', async () => {
    const r = rig({ plan: 'grow' })
    await r.svc.connect()
    await r.svc.refreshPortfolio()
    expect(r.calls.some((c) => c.startsWith('av:'))).toBe(false)
    expect(r.calls).toContain('td:quote:RY')
    expect(r.svc.status().canadianSource).toBe('Twelve Data')
  })

  it('the 25-a-day allowance is enforced; one source failing does not stop the other', async () => {
    const r = rig({ plan: 'basic' })
    r.repos.db.$raw.prepare("INSERT INTO fin_market_kv (key, value) VALUES (?, '25')").run(`av:usage:${NOW.toISOString().slice(0, 10)}`)
    const res = await r.svc.refreshPortfolio()
    expect(res.updated).toBe(1) // AAPL from Twelve Data still updated
    expect(res.failed).toEqual([{ symbol: 'RY', reason: expect.stringMatching(/allowance \(25 requests\) is used up/) }])
    expect(r.calls.some((c) => c.startsWith('av:'))).toBe(false)
  })

  it('with only an Alpha Vantage key, Canadian holdings are priced and US ones say why they are not', async () => {
    const r = rig({ td: false })
    const res = await r.svc.refreshPortfolio()
    expect(res.updated).toBe(1)
    expect(res.failed).toEqual([{ symbol: 'AAPL', reason: 'No Twelve Data key.' }])
    expect(r.svc.status()).toMatchObject({ configured: true, twelveData: false, canadianSource: 'Alpha Vantage' })
  })

  it('verifying the key records what Alpha Vantage actually did with a TSX symbol', async () => {
    const ok = rig({ plan: 'basic' })
    expect((await ok.svc.connectAlphaVantage()).alphaVantage).toMatchObject({ tsx: 'verified', message: expect.stringMatching(/Verified with RY\.TRT: 275\.3 CAD/) })
    const no = rig({ plan: 'basic', avRefuses: true })
    const st = await no.svc.connectAlphaVantage()
    expect(st.alphaVantage).toMatchObject({ tsx: 'refused', message: expect.stringMatching(/no data for that symbol/) })
    expect(st.coverage.canadianStocks).toBe('no') // not claimed when the key can't actually get TSX data
  })

  it('your case: holdings saved on the wrong exchange are found, explained and fixable; NEO/CSE say why they cannot be priced free', async () => {
    const r = rig({ plan: 'basic' })
    await r.svc.connect()
    const acct = r.finance.ledger.accounts().find((a) => a.name === 'TFSA')!
    for (const h of r.finance.ledger.holdings()) r.finance.ledger.deleteHolding(h.id)
    for (const sym of ['BYD', 'IONQ', 'BMW', 'CACR']) r.finance.ledger.saveHolding({ accountId: acct.id, symbol: sym, exchange: 'TSX', quantityMicro: 1e6, cost: 27_000, currency: 'CAD' }) // cost near the fake's 275.30, so no identity flag
    expect(r.svc.needsPricing()).toBe(true)
    const res = await r.svc.refreshPortfolio() // all TSX → Alpha Vantage: BYD is real there; the fake answers every symbol
    expect(res.updated).toBe(4)
    // Real searches: which of these actually trade on TSX?
    for (const h of r.finance.ledger.holdings()) r.repos.db.$raw.prepare('DELETE FROM fin_quotes WHERE symbol = ?').run(h.symbol)
    const checks = await r.svc.checkListings()
    const by = Object.fromEntries(checks.map((c) => [c.symbol, c]))
    expect(by.BYD).toMatchObject({ listed: true }) // Boyd Group Services, TSX
    expect(by.IONQ).toMatchObject({ listed: false, message: expect.stringMatching(/IONQ is not listed on TSX; it trades on NYSE/) })
    expect(by.IONQ.suggestions[0]).toMatchObject({ exchange: 'NYSE', currency: 'USD' })
    expect(by.BMW.suggestions[0]).toMatchObject({ exchange: 'NEO', country: 'Canada' }) // the CAD depositary receipt first
    expect(by.CACR.suggestions.map((x) => x.exchange)).toContain('CSE')
    // NEO/CSE listings: no free route — an honest reason, no request spent.
    const bmw = r.finance.ledger.holdings().find((h) => h.symbol === 'BMW')!
    r.finance.ledger.saveHolding({ ...bmw, exchange: 'NEO' })
    const before = r.calls.length
    const again = await r.svc.refreshPortfolio()
    expect(again.failed.find((f) => f.symbol === 'BMW')!.reason).toMatch(/Cboe Canada \(NEO\) listings aren’t covered/)
    expect(r.calls.slice(before).some((c) => c.includes('BMW'))).toBe(false)
    expect(r.svc.needsPricing()).toBe(false) // the remaining gap has no route, so no pointless refreshes
  })
})
