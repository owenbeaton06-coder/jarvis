// TickR listing identity: a ticker can mean a different company on another exchange (TSX:BYD is Boyd Group
// Services; BYD the carmaker is HKEX:1211 / OTC:BYDDF). A provider price wildly unlike the user's own
// price is kept but never used for values until the user confirms the listing or picks the right one.
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createRepos } from '../../src/main/db'
import { FinanceService } from '../../src/main/finance/service'
import { MarketService } from '../../src/main/finance/market/service'

const NOW = new Date('2026-12-11T21:30:00Z')
const fixture = (dir: string, name: string) => readFileSync(join(__dirname, '../fixtures', dir, `${name}.json`), 'utf8')

/** Alpha Vantage answers every TSX symbol with `avPrice`; Twelve Data serves the recorded symbol searches. */
function rig(avPrice: number) {
  const repos = createRepos(join(mkdtempSync(join(tmpdir(), 'jarvis-id-')), 'db.sqlite'))
  const finance = new FinanceService(repos.db)
  const fetch = async (url: string) => {
    const u = new URL(url)
    const sym = u.searchParams.get('symbol') ?? ''
    if (u.hostname.includes('alphavantage')) {
      const body = JSON.parse(fixture('alphavantage', 'quote_ibm')) as { 'Global Quote': Record<string, string> }
      body['Global Quote']['01. symbol'] = sym
      body['Global Quote']['05. price'] = avPrice.toFixed(4)
      return new Response(JSON.stringify(body))
    }
    const ep = u.pathname.slice(1)
    if (ep === 'symbol_search') return new Response(fixture('twelvedata', `search_${sym}`))
    if (ep === 'api_usage') return new Response(JSON.stringify({ plan_limit: 8, plan_category: 'basic' }))
    return new Response(JSON.stringify({ code: 404, message: 'not found', status: 'error' }))
  }
  const svc = new MarketService({ db: repos.db.$raw, finance, key: () => 'td-key', avKey: () => 'av-key', fetch, now: () => NOW, notify: () => undefined })
  const acct = finance.ledger.createAccount({ name: 'TFSA', kind: 'tfsa', currency: 'CAD' })
  return { finance, svc, acct }
}

const own = (r: ReturnType<typeof rig>, symbol: string, price: number) =>
  r.finance.ledger.addQuote({ symbol, exchange: 'TSX', price: Math.round(price * 100), priceMicro: Math.round(price * 1e6), currency: 'CAD', asOf: '2026-12-05', source: 'entered by you', delayed: false })

describe('TickR listing identity', () => {
  it('TSX:BYD (Boyd Group, 109.21) is not counted for a BYD holding priced at 9.88; the user’s price stays', async () => {
    const r = rig(109.21)
    await r.svc.connect()
    r.finance.ledger.saveHolding({ accountId: r.acct.id, symbol: 'BYD', exchange: 'TSX', name: 'BYD Company', quantityMicro: 17e6, cost: 27512, currency: 'CAD' })
    own(r, 'BYD', 9.88)
    const res = await r.svc.refreshPortfolio()
    expect(res.updated).toBe(1)
    // Valued at the user's own price, not Boyd Group's.
    const byd = r.finance.portfolio().holdings.find((h) => h.symbol === 'BYD')!
    expect(byd.value).toBe(16796) // 17 × 9.88
    expect(byd.quote).toMatchObject({ source: 'entered by you' })
    const [issue] = await r.svc.listingIssues()
    expect(issue).toMatchObject({ symbol: 'BYD', exchange: 'TSX', price: 109.21, reference: 9.88, company: 'Boyd Group Services Inc.', holdingName: 'BYD Company' })
    expect(issue.ratio).toBeCloseTo(11.05, 1)
    // Waiting on the user, not on another refresh; and the listing check leaves it to this card.
    expect(r.svc.needsPricing()).toBe(false)
    expect((await r.svc.checkListings()).map((l) => l.symbol)).not.toContain('BYD')
    // The company search the card offers finds BYD the carmaker's own listings.
    const hits = await r.svc.search('BYD')
    expect(hits.filter((h) => /^BYD Co/.test(h.name)).map((h) => `${h.symbol}:${h.exchange}`)).toEqual(expect.arrayContaining(['BYDDF:OTC', 'BYDDY:OTC']))
  })

  it('“It’s the right company” brings the provider price back; nearby prices (BMW 16.57 vs 17.19) are never flagged', async () => {
    const r = rig(109.21)
    await r.svc.connect()
    r.finance.ledger.saveHolding({ accountId: r.acct.id, symbol: 'BYD', exchange: 'TSX', quantityMicro: 17e6, cost: 27512, currency: 'CAD' })
    own(r, 'BYD', 9.88)
    await r.svc.refreshPortfolio()
    r.svc.confirmListing('BYD', 'TSX')
    expect(await r.svc.listingIssues()).toEqual([])
    expect(r.finance.portfolio().holdings.find((h) => h.symbol === 'BYD')!.value).toBe(185657) // 17 × 109.21
    await r.svc.refreshPortfolio() // confirmed listings stay confirmed
    expect(await r.svc.listingIssues()).toEqual([])

    const b = rig(16.57)
    await b.svc.connect()
    b.finance.ledger.saveHolding({ accountId: b.acct.id, symbol: 'BMW', exchange: 'TSX', quantityMicro: 2e6, cost: 4496, currency: 'CAD' })
    own(b, 'BMW', 17.19)
    await b.svc.refreshPortfolio()
    expect(await b.svc.listingIssues()).toEqual([])
    expect(b.finance.portfolio().holdings[0].quote).toMatchObject({ source: 'Alpha Vantage' })
  })

  it('prices stored before the check existed are set aside by the start-up audit (with an audit-log entry)', () => {
    const r = rig(1)
    r.finance.ledger.saveHolding({ accountId: r.acct.id, symbol: 'BYD', exchange: 'TSX', quantityMicro: 17e6, cost: 27512, currency: 'CAD' })
    own(r, 'BYD', 9.88)
    r.finance.ledger.addMarketQuote({ symbol: 'BYD', exchange: 'TSX', price: 10921, priceMicro: 109_210_000, currency: 'CAD', asOf: '2026-12-11T21:00:00.000Z', source: 'Alpha Vantage', delayed: true, previousCloseMicro: null, freshness: 'eod' })
    expect(r.finance.portfolio().holdings[0].value).toBe(185657) // before: Boyd Group's price
    expect(r.svc.auditListings()).toBe(1)
    expect(r.finance.portfolio().holdings[0].value).toBe(16796)
    expect(r.svc.auditListings()).toBe(0) // idempotent
    expect(r.finance.ledger.raw.prepare("SELECT count(*) AS n FROM fin_audit WHERE action = 'quote-reject'").get()).toEqual({ n: 1 })
    // Without any price of the user's own, the average cost (16.18) is the reference.
    const c = rig(1)
    c.finance.ledger.saveHolding({ accountId: c.acct.id, symbol: 'BYD', exchange: 'TSX', quantityMicro: 17e6, cost: 27512, currency: 'CAD' })
    c.finance.ledger.addMarketQuote({ symbol: 'BYD', exchange: 'TSX', price: 10921, priceMicro: 109_210_000, currency: 'CAD', asOf: '2026-12-11T21:00:00.000Z', source: 'Alpha Vantage', delayed: true, previousCloseMicro: null, freshness: 'eod' })
    expect(c.svc.auditListings()).toBe(1)
  })
})
