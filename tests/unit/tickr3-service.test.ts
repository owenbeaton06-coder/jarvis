// TickR 3.0 services on a real database: the keyless fallback routing (CSE/OTC listings a basic plan
// can't price), provider health, the intelligence layer (profiles, portfolio risk, research caching,
// append-only calls and outcomes, custom watchlists, proactive alerts with explanations).
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createRepos } from '../../src/main/db'
import { FinanceService } from '../../src/main/finance/service'
import { MarketService } from '../../src/main/finance/market/service'
import { TickrIntelligence } from '../../src/main/finance/market/intelligence'

const NOW = new Date('2026-12-18T21:30:00Z')
const DAY = 86_400_000

/** A fake Yahoo: deterministic bars per symbol, statements, search and news. Twelve Data is not configured. */
function fakeYahoo() {
  const calls: string[] = []
  const priceOf = (s: string) => (s.startsWith('CACR') ? 0.005 : s.startsWith('BYDDY') ? 7 : s === 'SPY' ? 600 : s === 'XIU.TO' ? 40 : 100)
  const fetch = async (url: string) => {
    const u = new URL(url)
    calls.push(u.pathname + u.search)
    if (u.pathname.startsWith('/v8/finance/chart/')) {
      const ys = decodeURIComponent(u.pathname.split('/').pop()!)
      if (ys === 'IONQ.TO') return new Response(JSON.stringify({ chart: { result: null, error: { description: 'No data found, symbol may be delisted' } } }))
      const base = priceOf(ys)
      const n = 400
      const ts = Array.from({ length: n }, (_, i) => Math.floor((NOW.getTime() - (n - 1 - i) * DAY) / 1000))
      const drift = ys.startsWith('BYDDY') ? -0.001 : 0.0008
      const close = ts.map((_, i) => +(base * (1 + drift * (i - n)) * (1 + 0.01 * Math.sin(i / (ys.length + 2)))).toFixed(6))
      return new Response(JSON.stringify({ chart: { result: [{ meta: { regularMarketPrice: close[n - 1], currency: ys.endsWith('.CN') || ys.endsWith('.TO') ? 'CAD' : 'USD', regularMarketTime: ts[n - 1], longName: `${ys} Inc`, exchangeName: ys.endsWith('.CN') ? 'CNQ' : 'NYQ' }, timestamp: ts, indicators: { quote: [{ close, open: close, high: close.map((c) => c * 1.01), low: close.map((c) => c * 0.99), volume: close.map(() => 100000) }] } }] } }))
    }
    if (u.pathname.includes('fundamentals-timeseries')) {
      const v = (t: string, rows: [string, number][]) => ({ meta: { type: [t] }, [t]: rows.map(([d, raw]) => ({ asOfDate: d, currencyCode: 'USD', reportedValue: { raw } })) })
      return new Response(JSON.stringify({ timeseries: { result: [v('annualTotalRevenue', [['2024-12-31', 100], ['2025-12-31', 125]]), v('annualOperatingIncome', [['2024-12-31', 20], ['2025-12-31', 30]]), v('annualNetIncome', [['2024-12-31', 15], ['2025-12-31', 22]]), v('annualFreeCashFlow', [['2025-12-31', 20]]), v('annualStockholdersEquity', [['2024-12-31', 100], ['2025-12-31', 110]]), v('annualTotalDebt', [['2025-12-31', 10]]), v('annualCashAndCashEquivalents', [['2025-12-31', 40]]), v('trailingPeRatio', [['2026-12-01', 25]])] } }))
    }
    if (u.pathname === '/v1/finance/search') {
      const q = u.searchParams.get('q') ?? ''
      const hits = q.startsWith('CACR') ? [{ symbol: 'CACR.CN', exchange: 'CNQ', quoteType: 'EQUITY', longname: 'The Canadian Chrome Company Inc.', sectorDisp: 'Basic Materials' }] : q.startsWith('IONQ') ? [{ symbol: 'IONQ', exchange: 'NYQ', quoteType: 'EQUITY', longname: 'IonQ, Inc.', sectorDisp: 'Technology' }] : [{ symbol: q.replace(/\..*/, ''), exchange: 'NYQ', quoteType: 'EQUITY', longname: `${q} Inc`, sectorDisp: 'Technology' }]
      return new Response(JSON.stringify({ quotes: hits, news: [{ title: `${q} reports results`, link: `https://news.example/${q}`, publisher: 'Example Wire', providerPublishTime: NOW.getTime() / 1000 - 3600 }] }))
    }
    return new Response('{}', { status: 404 })
  }
  return { fetch, calls }
}

function rig(o: { ai?: (p: { system: string; prompt: string }) => Promise<string> } = {}) {
  const repos = createRepos(join(mkdtempSync(join(tmpdir(), 'jarvis-tickr3-')), 'db.sqlite'))
  const finance = new FinanceService(repos.db)
  const y = fakeYahoo()
  const notes: string[] = []
  const market = new MarketService({ db: repos.db.$raw, finance, key: () => null, avKey: () => null, fetch: y.fetch as never, notify: (t) => notes.push(t), now: () => NOW, fallback: () => true })
  let aiCalls = 0
  const intel = new TickrIntelligence({ market, now: () => NOW, complete: o.ai ? async (p) => (aiCalls++, o.ai!(p)) : undefined, aiReady: () => !!o.ai })
  return { repos, finance, market, intel, y, notes, aiCalls: () => aiCalls }
}

describe('fallback routing', () => {
  it('prices CSE and OTC listings with no keys, labelled delayed Yahoo data', async () => {
    const r = rig()
    const a = r.finance.ledger.createAccount({ name: 'Investments', kind: 'investment', currency: 'CAD' })
    r.finance.ledger.saveHolding({ accountId: a.id, symbol: 'CACR', exchange: 'CSE', quantityMicro: 10_000e6, cost: 10000, currency: 'CAD' })
    r.finance.ledger.saveHolding({ accountId: a.id, symbol: 'BYDDY', exchange: 'OTC', quantityMicro: 17e6, cost: 27512, currency: 'USD' })
    const res = await r.market.refreshPortfolio()
    expect(res.updated).toBe(2)
    const q = r.finance.ledger.latestQuoteDetail('CACR', 'CSE')!
    expect(q.source).toBe('Yahoo Finance')
    expect(q.freshness).toBe('delayed')
    expect(r.market.health().find((h) => h.provider === 'Yahoo Finance')).toMatchObject({ configured: true, state: 'ok' })
  })
  it('a wrong exchange is not priced and the listing check finds where it really trades', async () => {
    const r = rig()
    const a = r.finance.ledger.createAccount({ name: 'Investments', kind: 'investment', currency: 'CAD' })
    r.finance.ledger.saveHolding({ accountId: a.id, symbol: 'IONQ', exchange: 'TSX', quantityMicro: 7e6, cost: 42575, currency: 'CAD' })
    const res = await r.market.refreshPortfolio()
    expect(res.failed[0].reason).toMatch(/no data/i)
    const chk = await r.market.checkListings()
    expect(chk[0]).toMatchObject({ symbol: 'IONQ', listed: false })
    expect(chk[0].suggestions[0]).toMatchObject({ symbol: 'IONQ', exchange: 'NYSE' })
  })
  it('turning the fallback off stops it', async () => {
    const r = rig()
    r.market.setFallback(false)
    await expect(r.market.quote('MSFT', '')).rejects.toMatchObject({ kind: 'no-key' })
  })
})

describe('TickR intelligence', () => {
  it('builds a stock profile with technicals, statements, a scorecard and a recorded call', async () => {
    const r = rig()
    const p = await r.intel.profile('MSFT', '')
    expect(p.quote.available).toBe(true)
    expect(p.tech.available && p.tech.report.sma200).toBeTruthy()
    expect(p.fin.available && p.fin.report.readings.length).toBeGreaterThan(3)
    expect(p.score.overall).not.toBeNull()
    expect(p.identity.sector).toBe('Technology')
    expect(p.news.available && p.news.items[0].source).toBe('Example Wire')
    expect(p.eventsNote).toMatch(/not guess|Grow plan/)
    const calls = r.repos.db.$raw.prepare("SELECT * FROM tickr_calls WHERE kind = 'scorecard'").all()
    expect(calls).toHaveLength(1)
    await r.intel.profile('MSFT', '')
    expect(r.repos.db.$raw.prepare("SELECT * FROM tickr_calls WHERE kind = 'scorecard'").all()).toHaveLength(1) // at most weekly
  })
  it('portfolio intelligence answers the key questions with evidence', async () => {
    const r = rig()
    const a = r.finance.ledger.createAccount({ name: 'Investments', kind: 'investment', currency: 'USD' })
    r.finance.ledger.saveHolding({ accountId: a.id, symbol: 'MSFT', exchange: '', quantityMicro: 10e6, cost: 80000, currency: 'USD' })
    r.finance.ledger.saveHolding({ accountId: a.id, symbol: 'BYDDY', exchange: 'OTC', quantityMicro: 100e6, cost: 90000, currency: 'USD' })
    await r.market.refreshPortfolio()
    const pi = await r.intel.portfolio()
    expect(pi.holdings).toHaveLength(2)
    expect(pi.risk?.symbols.sort()).toEqual(['BYDDY', 'MSFT'])
    expect(pi.risk?.beta).not.toBeNull()
    const qs = pi.answers.map((x) => x.question)
    expect(qs).toContain('How diversified am I?')
    expect(qs).toContain('How correlated are my holdings?')
    expect(pi.answers.every((x) => x.evidence.length > 5)).toBe(true)
  })
  it('research without AI is a labelled data-only report; identical questions are served from storage', async () => {
    const r = rig()
    const rep = await r.intel.research({ question: 'Is this company fundamentally strong?', symbols: [{ symbol: 'MSFT', exchange: '' }] })
    expect(rep.ai).toBe(false)
    expect(rep.dataNotes[0]).toMatch(/No AI provider/)
    expect(rep.sources[0].publisher).toBe('Example Wire')
    expect(rep.conclusion?.changeMind.length).toBeGreaterThan(0)
    const again = await r.intel.research({ question: 'is this company   fundamentally strong?', symbols: [{ symbol: 'MSFT', exchange: '' }] })
    expect(again.cached).toBe(true)
    expect(again.id).toBe(rep.id)
    const hist = r.intel.researchHistory()
    expect(hist).toHaveLength(1)
    const { diff } = await r.intel.researchGet(rep.id, true)
    expect(diff?.[0].changes.find((c) => c.label === 'Price')).toBeTruthy()
  })
  it('AI research is validated, stored once, recorded as a call, and not repeated for the same question', async () => {
    const answer = JSON.stringify({ summary: 'Strong margins, fair valuation.', sections: [{ title: 'Margins', body: 'Operating margin 24% [N1].', nature: 'fact' }], bull: ['High ROIC'], bear: ['P/E 25'], risks: ['Competition'], catalysts: [], conclusion: { assessment: 'Favourable', direction: 'positive', horizon: '6–12 months', confidence: 'medium', thesis: 'Quality at a fair price.', changeMind: ['Margins fall below 20%'] } })
    const r = rig({ ai: async () => `Here you go:\n${answer}` })
    const rep = await r.intel.research({ question: 'Is it strong?', symbols: [{ symbol: 'MSFT', exchange: '' }] })
    expect(rep.ai).toBe(true)
    expect(rep.conclusion?.direction).toBe('positive')
    await r.intel.research({ question: 'Is it strong?', symbols: [{ symbol: 'MSFT', exchange: '' }] })
    expect(r.aiCalls()).toBe(1)
    expect(r.repos.db.$raw.prepare("SELECT direction FROM tickr_calls WHERE kind = 'research'").get()).toEqual({ direction: 'positive' })
  })
  it('comparisons line up metrics side by side', async () => {
    const r = rig()
    const rep = await r.intel.research({ question: 'Compare these two companies', symbols: [{ symbol: 'MSFT', exchange: '' }, { symbol: 'AAPL', exchange: '' }] })
    expect(rep.kind).toBe('compare')
    expect(rep.comparison.find((c) => c.metric === 'Revenue growth')?.values).toHaveLength(2)
  })
  it('calls are resolved into outcomes once the horizon passes, without editing the call', async () => {
    const r = rig()
    const db = r.repos.db.$raw
    db.prepare("INSERT INTO tickr_calls (kind, ref, symbol, exchange, direction, confidence, summary, made_at) VALUES ('research', 'x1', 'MSFT', '', 'positive', 'high', 'test', ?)").run(new Date(NOW.getTime() - 120 * DAY).toISOString())
    const before = db.prepare('SELECT * FROM tickr_calls').get()
    const res = await r.intel.resolveCalls()
    expect(res.resolved).toBe(2) // 30- and 90-day horizons
    expect(db.prepare('SELECT * FROM tickr_calls').get()).toEqual(before)
    expect((await r.intel.resolveCalls()).resolved).toBe(0)
    const perf = await r.intel.performance()
    expect(perf.calibration.resolved).toBe(2)
  })
  it('custom watchlists: create, add, list rows, remove; the main list cannot be deleted', async () => {
    const r = rig()
    const id = r.intel.createList('Quantum')
    r.intel.setMember(id, 'MSFT', '', 'Microsoft', true)
    r.intel.setMember(0, 'AAPL', '', 'Apple', true)
    expect(r.intel.lists().map((l) => [l.name, l.count])).toEqual([['Watchlist', 1], ['Quantum', 1]])
    const rows = await r.intel.watchRows(id)
    expect(rows[0]).toMatchObject({ symbol: 'MSFT', error: null })
    expect(rows[0].price).not.toBeNull()
    expect(() => r.intel.deleteList(0)).toThrow()
    r.intel.deleteList(id)
    expect(r.intel.lists()).toHaveLength(1)
  })
  it('the command centre ranks cards and reports provider health honestly', async () => {
    const r = rig()
    const c = await r.intel.command()
    expect(c.cards[0].id).toBe('portfolio')
    expect(c.health.map((h) => h.provider)).toEqual(['Twelve Data', 'Alpha Vantage', 'Yahoo Finance'])
    expect(c.health[0].state).toBe('unused')
    expect(c.eventsNote).toMatch(/does not guess/)
    expect(c.markets.length).toBeGreaterThan(0)
  })
  it('alerts carry an explanation', async () => {
    const r = rig()
    r.market.fire('test:1', 'Title', 'Because of X.', 'warn', 'MSFT')
    expect(r.market.alertLog()[0]).toMatchObject({ title: 'Title', body: 'Because of X.', severity: 'warn', symbol: 'MSFT' })
  })
})
