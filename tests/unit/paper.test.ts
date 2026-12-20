// TickR Paper Trading Lab: the market calendar, execution simulation, exact accounting, risk limits,
// strategy rules, statistics, and the autonomous service end to end on a controlled clock — including
// append-only records, no-lookahead prices, outages, strategy versioning and isolation from real finance data.
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createRepos } from '../../src/main/db'
import { PaperTradingService, type PaperMarket } from '../../src/main/finance/paper/service'
import { accountState, checkEntry, cleanSettings, curveStats, DEFAULT_COSTS, DEFAULT_RISK, earlyCloses, entrySignal, exitSignal, holidays, levels, MICRO, positionsOf, reliabilityNote, session, simulateFill, STRATEGY_V1, tradeStats, trailedStop, wilson, type Assessment, type LedgerRow, type PriceObs } from '@shared/finance/paper'

const M = MICRO
const at = (iso: string) => new Date(iso)
// Monday 14 Dec 2026, 10:00 New York (EST = UTC−5).
const MON_10 = '2026-12-14T15:00:00.000Z'

describe('paper — market calendar', () => {
  it('knows NYSE holidays and half days, including observed dates', () => {
    expect([...holidays(2026, 'US').keys()].sort()).toEqual(['2026-01-01', '2026-01-19', '2026-02-16', '2026-04-03', '2026-05-25', '2026-06-19', '2026-07-03', '2026-09-07', '2026-11-26', '2026-12-25'])
    expect([...earlyCloses(2026, 'US')].sort()).toEqual(['2026-11-27', '2026-12-24'])
    // Jan 1 2028 is a Saturday: NYSE does not close on Friday 31 Dec 2027.
    expect(holidays(2027, 'US').has('2027-12-31')).toBe(false)
    expect(holidays(2027, 'US').get('2027-12-24')).toBe('Christmas Day')
  })
  it('knows TSX holidays (Family Day, Victoria Day, Civic Holiday, observed Boxing Day…)', () => {
    expect([...holidays(2026, 'TSX').keys()].sort()).toEqual(['2026-01-01', '2026-02-16', '2026-04-03', '2026-05-18', '2026-07-01', '2026-08-03', '2026-09-07', '2026-10-12', '2026-12-25', '2026-12-28'])
  })
  it('opens 09:30–16:00 Eastern on trading days only', () => {
    expect(session(at('2026-12-13T16:00:00Z'), 'US')).toMatchObject({ open: false, reason: 'Weekend' })
    expect(session(at('2026-12-25T16:00:00Z'), 'US').reason).toMatch(/Christmas/)
    expect(session(at('2026-12-14T14:00:00Z'), 'US').reason).toMatch(/Before the open/)
    expect(session(at(MON_10), 'US').open).toBe(true)
    expect(session(at('2026-12-14T21:30:00Z'), 'US').reason).toMatch(/After the close/)
    expect(session(at('2026-11-27T18:30:00Z'), 'US').reason).toMatch(/13:00 ET, half day/) // 13:30 ET on the day after Thanksgiving
  })
})

describe('paper — execution simulation', () => {
  const px = (o: Partial<PriceObs> = {}): PriceObs => ({ price: 100, asOf: '2026-12-14T14:59:00Z', source: 'Twelve Data', freshness: 'realtime', avgVolume: 5_000_000, ...o })
  const fill = (o: Partial<Parameters<typeof simulateFill>[0]> = {}) => simulateFill({ side: 'buy', qtyMicro: 100 * M, exchange: 'NASDAQ', at: at(MON_10), price: px(), costs: DEFAULT_COSTS, ...o })
  it('fills whole shares with spread, slippage and commission, and labels what was estimated', () => {
    const f = fill()
    expect(f.ok).toBe(true)
    expect(f.qtyMicro).toBe(100 * M)
    // 100 × (1 + 2.5 bps half-spread) × (1 + 5 bps slippage)
    expect(f.priceMicro).toBe(Math.round(100 * 1.00025 * 1.0005 * M))
    expect(f.feesMicro).toBe(1 * M) // 100 × $0.005 = $0.50 → $1 minimum
    expect(f.estimated.join(' ')).toMatch(/spread estimated/)
    const s = fill({ side: 'sell' })
    expect(s.priceMicro).toBeLessThan(100 * M)
    expect(fill({ qtyMicro: 0.5 * M }).reason).toMatch(/whole shares/)
  })
  it('refuses closed markets, future prices, stale or end-of-day prices, and unsupported exchanges', () => {
    expect(fill({ at: at('2026-12-13T16:00:00Z') }).reason).toMatch(/Market closed — Weekend/)
    expect(fill({ price: px({ asOf: '2026-12-14T15:05:00Z' }) }).reason).toMatch(/future information/)
    expect(fill({ price: px({ asOf: '2026-12-14T14:00:00Z' }) }).reason).toMatch(/min old/)
    expect(fill({ price: px({ freshness: 'eod' }) }).reason).toMatch(/No intraday price/)
    expect(fill({ exchange: 'LSE' }).reason).toMatch(/not supported/)
  })
  it('partially fills when the order is large against average volume', () => {
    const f = fill({ qtyMicro: 500 * M, price: px({ avgVolume: 20_000 }) }) // 1% of 20,000 = 200 shares
    expect(f).toMatchObject({ ok: true, partial: true, qtyMicro: 200 * M })
    expect(fill({ qtyMicro: 500 * M, price: px({ avgVolume: 20_000 }), alreadyFilledTodayMicro: 200 * M }).reason).toMatch(/Volume limit/)
    expect(fill({ price: px({ avgVolume: null }) }).estimated.join(' ')).toMatch(/full fill assumed/)
  })
})

describe('paper — accounting and risk', () => {
  const rows: LedgerRow[] = [
    { id: 1, at: 't0', kind: 'deposit', symbol: null, exchange: null, qtyMicro: 0, priceMicro: 0, cashMicro: 100_000 * M, feesMicro: 0, realizedMicro: null, decisionId: null },
    { id: 2, at: 't1', kind: 'buy', symbol: 'AAPL', exchange: '', qtyMicro: 10 * M, priceMicro: 100 * M, cashMicro: -(1000 + 1) * M, feesMicro: 1 * M, realizedMicro: null, decisionId: 'd1' },
    { id: 3, at: 't2', kind: 'sell', symbol: 'AAPL', exchange: '', qtyMicro: 4 * M, priceMicro: 110 * M, cashMicro: (440 - 1) * M, feesMicro: 1 * M, realizedMicro: Math.round((439 - 400.4) * M), decisionId: 'd1' }
  ]
  it('tracks cash, cost basis (with buy commissions), realised and unrealised P/L exactly', () => {
    const p = positionsOf(rows).get('AAPL:')!
    expect(p.qtyMicro).toBe(6 * M)
    expect(p.costMicro).toBe(Math.round(1001 * M * 0.6))
    const s = accountState(rows, () => ({ priceMicro: 120 * M, asOf: 'now', source: 'test', stale: false }))
    expect(s.cashMicro).toBe((100_000 - 1001 + 439) * M)
    expect(s.positionsMicro).toBe(720 * M)
    expect(s.equityMicro).toBe(s.cashMicro + 720 * M)
    expect(s.unrealizedMicro).toBe(720 * M - Math.round(1001 * M * 0.6))
    expect(s.realizedMicro).toBe(Math.round((439 - 400.4) * M))
    expect(s.feesMicro).toBe(2 * M)
    // No price: valued at cost and labelled.
    expect(accountState(rows, () => null).unpriced).toEqual(['AAPL'])
  })
  it('sizes by the tightest limit and refuses entries past drawdown or position limits', () => {
    const base = { equityMicro: 100_000 * M, cashMicro: 100_000 * M, positionsMicro: 0, sectorMicro: 0, peakEquityMicro: 100_000 * M, openPositions: 0, priceMicro: 100 * M, stopMicro: 92 * M, feeGuessMicro: 5 * M, limits: DEFAULT_RISK }
    expect(checkEntry(base)).toMatchObject({ ok: true, qtyMicro: 100 * M }) // 10% position cap binds (loss budget would allow 125)
    expect(checkEntry({ ...base, stopMicro: 98 * M }).qtyMicro).toBe(100 * M)
    expect(checkEntry({ ...base, stopMicro: 80 * M }).qtyMicro).toBe(50 * M) // $1,000 risk ÷ $20 stop distance
    expect(checkEntry({ ...base, sectorMicro: 24_500 * M }).qtyMicro).toBe(5 * M)
    expect(checkEntry({ ...base, cashMicro: 20_000 * M }).ok).toBe(false) // cash reserve
    const dd = checkEntry({ ...base, equityMicro: 84_000 * M })
    expect(dd.ok).toBe(false)
    expect(dd.checks.find((c) => c.rule === 'Portfolio drawdown')!.ok).toBe(false)
    expect(checkEntry({ ...base, openPositions: 8 }).ok).toBe(false)
    expect(checkEntry({ ...base, stopMicro: 100 * M }).ok).toBe(false)
  })
})

describe('paper — strategy rules and statistics', () => {
  const a = (o: Partial<Assessment> = {}): Assessment => ({ symbol: 'AAPL', exchange: '', name: 'Apple', classification: 'buy-watch', score: 40, confidence: 'medium', reasons: ['Uptrend'], bull: [], bear: [], risks: [], factors: [], notConsidered: [], asOf: null, ...o })
  it('enters only on BUY WATCH with enough score and confidence; exits on stop, target, time or SELL REVIEW', () => {
    expect(entrySignal(a(), STRATEGY_V1).enter).toBe(true)
    expect(entrySignal(a({ score: 10 }), STRATEGY_V1).reasons.join(' ')).toMatch(/✗ score 10 < 25/)
    expect(entrySignal(a({ confidence: 'low' }), STRATEGY_V1).enter).toBe(false)
    expect(entrySignal(a({ classification: 'hold-review' }), STRATEGY_V1).enter).toBe(false)
    const lv = levels(100 * M, STRATEGY_V1)
    expect(lv).toEqual({ stopMicro: 92 * M, targetMicro: 116 * M })
    const x = (markMicro: number, o: Partial<Parameters<typeof exitSignal>[0]> = {}) => exitSignal({ markMicro, ...lv, openedAt: '2026-12-01T15:00:00Z', at: at(MON_10), assessment: null, p: STRATEGY_V1, ...o })
    expect(x(91 * M).reason).toMatch(/^Stop-loss/)
    expect(x(117 * M).reason).toMatch(/^Target/)
    expect(x(105 * M).exit).toBe(false)
    expect(x(105 * M, { openedAt: '2026-09-01T15:00:00Z' }).reason).toMatch(/Holding period/)
    expect(x(105 * M, { assessment: a({ classification: 'sell-review' }) }).reason).toMatch(/SELL REVIEW/)
    expect(trailedStop({ entryMicro: 100 * M, ...lv, markMicro: 109 * M, p: STRATEGY_V1 })).toBe(100 * M) // halfway to 116 → break-even
    expect(trailedStop({ entryMicro: 100 * M, ...lv, markMicro: 104 * M, p: STRATEGY_V1 })).toBe(92 * M)
  })
  it('computes win rate with its uncertainty, profit factor, drawdown; no annualising short periods', () => {
    const t = (pnl: number, ret: number) => ({ decisionId: 'x', symbol: 'A', sector: null, strategy: 's@1', openedAt: '2026-01-01', closedAt: '2026-01-11', costMicro: 1000 * M, pnlMicro: pnl * M, ret, expectedRet: 0.16, exitReason: pnl > 0 ? 'Target' : 'Stop-loss', directionCorrect: pnl > 0, hitTarget: pnl > 0, hitStop: pnl <= 0, regime: 'unknown' as const })
    const s = tradeStats([t(100, 0.1), t(-50, -0.05), t(200, 0.2)])
    expect(s).toMatchObject({ trades: 3, wins: 2, profitFactor: 6, avgHoldingDays: 10 })
    expect(s.winRateCI![0]).toBeLessThan(0.3) // 2 of 3 says very little
    expect(wilson(0, 0)).toBeNull()
    const c = curveStats([{ day: '2026-01-01', equityMicro: 100 * M, benchmarkMicro: 50 * M }, { day: '2026-01-05', equityMicro: 110 * M, benchmarkMicro: 51 * M }, { day: '2026-01-09', equityMicro: 99 * M, benchmarkMicro: 52 * M }])
    expect(c.ret).toBeCloseTo(-0.01)
    expect(c.benchmarkRet).toBeCloseTo(0.04)
    expect(c.maxDrawdown).toBeCloseTo(0.1)
    expect(c.annualized).toBeNull()
    expect(c.sharpe).toBeNull()
    expect(reliabilityNote(3, 8)).toMatch(/dominated by chance/)
    expect(cleanSettings({ startingCash: 5, risk: { ...DEFAULT_RISK, maxPositionPct: 7 } })).toMatchObject({ startingCash: 1000, risk: { maxPositionPct: 1 } })
  })
})

// ------------------------------------------------------------------ the service, end to end
function harness() {
  const repos = createRepos(join(mkdtempSync(join(tmpdir(), 'jarvis-paper-')), 'db.sqlite'))
  const db = repos.db.$raw
  let now = at(MON_10)
  const prices: Record<string, number> = { AAPL: 100, MSFT: 300, SPY: 600 }
  const assess: Record<string, Partial<Assessment>> = { AAPL: { classification: 'buy-watch', score: 40, confidence: 'medium' }, MSFT: { classification: 'hold-review', score: 5, confidence: 'medium' } }
  const down = new Set<string>()
  let future = false
  const calls = { quote: 0, assess: 0 }
  const market: PaperMarket = {
    configured: () => true,
    quote: async (s) => {
      calls.quote++
      if (down.has(s)) throw new Error('provider outage')
      return { price: prices[s] ?? 50, asOf: new Date(now.getTime() + (future ? 3600_000 : -60_000)).toISOString(), source: 'Twelve Data', freshness: 'realtime', avgVolume: 10_000_000, name: s, currency: 'USD', previousClose: null }
    },
    assess: async (s, e) => (calls.assess++, { symbol: s, exchange: e, name: `${s} Inc.`, classification: 'no-signal', score: 0, confidence: 'low', reasons: [`${s} reason`], bull: ['b'], bear: ['r'], risks: ['risk'], factors: [{ label: 'Trend', value: 'up', points: 10 }], notConsidered: ['analyst ratings'], asOf: now.toISOString(), ...assess[s] }),
    latest: (s, e) => (assess[s] ? { symbol: s, exchange: e, name: s, classification: 'buy-watch', score: 40, confidence: 'medium', reasons: [], bull: [], bear: [], risks: [], factors: [], notConsidered: [], asOf: now.toISOString(), ...assess[s] } : null),
    sector: async () => 'Technology',
    credits: () => ({ used: 0, limit: 800 }),
    watchlist: () => []
  }
  const svc = new PaperTradingService({ db, market, now: () => now })
  svc.setup()
  svc.setSettings({ universe: ['AAPL', 'MSFT'], scanPerCycle: 2, aiReviews: false })
  return { db, svc, prices, assess, down, calls, setFuture: (v: boolean) => (future = v), setNow: (iso: string) => (now = at(iso)) }
}

describe('paper — the autonomous lab, end to end (controlled clock, simulated market)', () => {
  it('opens a $100,000 simulated account, trades only when open, records no-trades, exits at the target and reviews it', async () => {
    const h = harness()
    const fin = () => (h.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'fin_%'").all() as { name: string }[]).map((t) => `${t.name}:${(h.db.prepare(`SELECT count(*) AS n FROM ${t.name}`).get() as { n: number }).n}`).join(',')
    const finBefore = fin()
    const ov = h.svc.overview()
    expect(ov.state).toMatchObject({ cashMicro: 100_000 * M, equityMicro: 100_000 * M, positions: [] })
    expect(ov.strategy).toMatchObject({ id: 'trend-quality', version: 1, status: 'active' })
    // Sunday: no trading at all.
    h.setNow('2026-12-13T16:00:00Z')
    expect(await h.svc.cycle()).toMatch(/No trading: Weekend/)
    expect(h.calls.assess).toBe(0)
    // Monday 10:00: AAPL meets the criteria, MSFT does not.
    h.setNow(MON_10)
    await h.svc.cycle()
    const j = h.svc.journal({ outcome: 'all' })
    const entry = j.find((d) => d.symbol === 'AAPL')!
    const none = j.find((d) => d.symbol === 'MSFT')!
    expect(entry).toMatchObject({ kind: 'entry', status: 'open', company: 'AAPL Inc.', sector: 'Technology', strategyVersion: 1, entryMicro: 100 * M, stopMicro: 92 * M, targetMicro: 116 * M, qtyMicro: 100 * M })
    expect(entry.thesis).toMatch(/Expected: \+16\.0% to the target/)
    expect(entry.sources.find((s) => s.what === 'price')).toMatchObject({ source: 'Twelve Data', asOf: '2026-12-14T14:59:00.000Z' })
    expect(entry.risks.join(' ')).toMatch(/Not considered: analyst ratings/)
    expect(none).toMatchObject({ kind: 'no-trade', status: 'no-trade' })
    expect(none.thesis).toMatch(/No trade: TickR assessment is HOLD REVIEW/)
    let st = h.svc.state(ov.account.id)
    expect(st.positions[0]).toMatchObject({ symbol: 'AAPL', qtyMicro: 100 * M })
    const buy = h.svc.ledger(ov.account.id).find((r) => r.kind === 'buy')!
    expect(st.cashMicro).toBe(100_000 * M + buy.cashMicro)
    expect(buy.estimated.join(' ')).toMatch(/spread estimated/)
    // The same company is not re-decided the same day.
    await h.svc.cycle()
    expect(h.svc.journal({ outcome: 'all', symbol: 'AAPL' }).length).toBe(1)
    // Tuesday: price through the target → simulated exit, close and review.
    h.prices.AAPL = 117
    h.setNow('2026-12-15T15:00:00Z')
    await h.svc.cycle()
    const d = h.svc.detail(entry.id)
    expect(d.events.map((e) => e.kind)).toEqual(expect.arrayContaining(['order', 'fill', 'exit-signal', 'close', 'review']))
    expect(d.trade).toMatchObject({ exitReason: expect.stringMatching(/^Target reached/), hitTarget: true, directionCorrect: true })
    const sell = d.fills.find((r) => r.kind === 'sell')!
    expect(d.trade!.pnlMicro).toBe(sell.realizedMicro)
    expect(d.trade!.pnlMicro).toBe(sell.cashMicro + buy.cashMicro) // all bought, all sold: P/L = net cash
    const review = d.events.find((e) => e.kind === 'review')!.payload
    expect(review).toMatchObject({ thesisSupported: true, outcome: 'win' })
    expect(review.difference).toBeCloseTo(d.trade!.ret - 0.16)
    // No re-entry right after closing (cool-down), recorded as a decision with the reason.
    expect(h.svc.journal({ outcome: 'no-trade', symbol: 'AAPL' })[0].reasons.join(' ')).toMatch(/waiting 5 days before re-entering/)
    st = h.svc.state(ov.account.id)
    expect(st.positions).toEqual([])
    expect(st.equityMicro).toBe(st.cashMicro)
    expect(st.realizedMicro).toBe(d.trade!.pnlMicro)
    // Performance says how little one trade shows.
    const perf = h.svc.performance()
    expect(perf.windows.all.trades).toMatchObject({ trades: 1, wins: 1 })
    expect(perf.windows.all.note).toMatch(/dominated by chance/)
    // Replay: each frame only knows what had been recorded by then.
    const frames = h.svc.replay(entry.id)
    expect(frames[0]).toMatchObject({ label: 'Decision: enter', priceMicro: 100 * M, qtyMicro: 0 })
    const bought = frames.findIndex((f) => f.label === 'Bought')
    expect(frames[bought].qtyMicro).toBe(100 * M)
    expect(frames.slice(0, bought + 1).every((f) => (f.priceMicro ?? 0) < 110 * M)).toBe(true)
    expect(frames.at(-1)!.realizedMicro).toBe(d.trade!.pnlMicro)
    // Isolation: no real finance table was touched.
    expect(fin()).toBe(finBefore)
  })

  it('history cannot be rewritten: decisions, the ledger, journal events, orders and strategy versions are append-only', async () => {
    const h = harness()
    h.setNow('2026-12-13T16:00:00Z')
    await h.svc.cycle() // first snapshot (non-trading day)
    h.setNow(MON_10)
    await h.svc.cycle()
    for (const sql of ["UPDATE paper_decisions SET thesis = 'better'", 'DELETE FROM paper_decisions', 'UPDATE paper_ledger SET cash_micro = 0', 'DELETE FROM paper_ledger', 'UPDATE paper_events SET payload = \'{}\'', 'DELETE FROM paper_orders', "UPDATE paper_strategies SET params = '{}'", 'DELETE FROM paper_snapshots']) expect(() => h.db.prepare(sql).run(), sql).toThrow(/append-only|permanent/)
  })

  it('never uses a price stamped after the decision, and handles a market-data outage without trading on stale data', async () => {
    const h = harness()
    h.setFuture(true)
    await h.svc.cycle()
    expect(h.svc.journal({ outcome: 'all', symbol: 'AAPL' })[0]).toMatchObject({ kind: 'no-trade' })
    expect(h.svc.journal({ outcome: 'all', symbol: 'AAPL' })[0].reasons.join(' ')).toMatch(/no current price/)
    // A real entry, then the feed goes down while the price would have hit the stop.
    h.setFuture(false)
    h.setNow('2026-12-15T15:00:00Z')
    await h.svc.cycle()
    const e = h.svc.journal({ outcome: 'open', symbol: 'AAPL' })[0]
    h.down.add('AAPL')
    h.prices.AAPL = 50
    h.setNow('2026-12-16T15:00:00Z')
    await h.svc.cycle()
    const d = h.svc.detail(e.id)
    expect(d.events.some((x) => x.kind === 'outage')).toBe(true)
    expect(d.trade).toBeNull() // no exit on a price it could not see
    expect(h.svc.state(d.decision.accountId).positions[0].stale).toBe(true)
    // Data back: the stop exits at the observed price.
    h.down.delete('AAPL')
    h.setNow('2026-12-16T15:30:00Z')
    await h.svc.cycle()
    const after = h.svc.detail(e.id)
    expect(after.trade).toMatchObject({ hitStop: true, directionCorrect: false })
    expect(after.events.find((x) => x.kind === 'review')!.payload.errors).toEqual(expect.arrayContaining([expect.stringMatching(/exceeded the planned risk/)]))
  })

  it('a drawdown beyond the limit stops new entries', async () => {
    const h = harness()
    // A large position (50% of equity) so a 7% fall is a 3.5% drawdown, above the 2% limit, while the stop (8%) holds.
    h.svc.setSettings({ risk: { ...DEFAULT_RISK, maxDrawdownPct: 0.02, maxPositionPct: 0.5, maxLossPerPositionPct: 0.05, maxSectorPct: 0.6, maxExposurePct: 0.9 } })
    await h.svc.cycle()
    const e = h.svc.journal({ outcome: 'open', symbol: 'AAPL' })[0]
    expect(e.qtyMicro).toBe(500 * M)
    h.setNow('2026-12-14T21:30:00Z')
    await h.svc.cycle() // the day's snapshot: the equity peak
    h.prices.AAPL = 93
    h.assess.MSFT = { classification: 'buy-watch', score: 60, confidence: 'high' }
    h.setNow('2026-12-15T15:00:00Z')
    await h.svc.cycle()
    const m = h.svc.journal({ outcome: 'all', symbol: 'MSFT' })[0]
    expect(m.kind).toBe('no-trade')
    expect(m.reasons.join(' ')).toMatch(/✗ Portfolio drawdown/)
  })

  it('strategy changes are new versions, forward-tested separately, promoted only with evidence; the original is kept', () => {
    const h = harness()
    const db = h.db
    const acct = h.svc.mainAccount()!.id
    // Eight completed losing trades for v1 (stopped out), written as the engine would.
    for (let i = 0; i < 8; i++) {
      const id = `d${i}`
      db.prepare("INSERT INTO paper_decisions (id, account_id, kind, symbol, exchange, company, at, market_price_micro, entry_micro, target_micro, stop_micro, qty_micro, thesis, strategy_id, strategy_version) VALUES (?, ?, 'entry', ?, '', 'X', ?, ?, ?, ?, ?, ?, 'thesis', 'trend-quality', 1)").run(id, acct, `S${i}`, `2026-11-0${i + 1}T15:00:00Z`, 100 * M, 100 * M, 116 * M, 92 * M, 10 * M)
      db.prepare("INSERT INTO paper_ledger (account_id, at, kind, symbol, exchange, qty_micro, price_micro, cash_micro, fees_micro, decision_id) VALUES (?, ?, 'buy', ?, '', ?, ?, ?, ?, ?)").run(acct, `2026-11-0${i + 1}T15:00:00Z`, `S${i}`, 10 * M, 100 * M, -1001 * M, M, id)
      db.prepare("INSERT INTO paper_ledger (account_id, at, kind, symbol, exchange, qty_micro, price_micro, cash_micro, fees_micro, realized_micro, decision_id) VALUES (?, ?, 'sell', ?, '', ?, ?, ?, ?, ?, ?)").run(acct, `2026-11-0${i + 1}T19:00:00Z`, `S${i}`, 10 * M, 91 * M, 909 * M, M, -92 * M, id)
      db.prepare("INSERT INTO paper_events (decision_id, at, kind, payload) VALUES (?, ?, 'exit-signal', ?)").run(id, `2026-11-0${i + 1}T19:00:00Z`, JSON.stringify({ reason: 'Stop-loss: 91.00 ≤ stop 92.00' }))
    }
    const before = JSON.stringify(h.svc.strategies().find((s) => s.version === 1))
    const v2 = h.svc.improve()!
    expect(v2).toMatchObject({ id: 'trend-quality', version: 2, status: 'candidate', parentVersion: 1 })
    expect(v2.params.stopPct).toBeCloseTo(0.1)
    expect(v2.params.minScore).toBe(30)
    expect(v2.rationale).toMatch(/100% of 8 trades hit the stop/)
    expect(v2.accountId).not.toBe(acct) // its own forward-test account
    expect(h.svc.accounts().find((a) => a.id === v2.accountId)).toMatchObject({ kind: 'shadow', startingCashMicro: 100_000 * M })
    expect(() => h.svc.promote('trend-quality', 2)).toThrow(/at least 10/)
    expect(h.svc.active().version).toBe(1)
    expect(JSON.stringify(h.svc.strategies().find((s) => s.version === 1))).toBe(before)
    expect(h.svc.improve()).toBeNull() // one candidate at a time
    h.svc.reject('trend-quality', 2)
    expect(h.svc.strategies().find((s) => s.version === 2)!.status).toBe('rejected')
  })

  it('cannot place real trades: the simulation has no path to the finance ledger or a brokerage', () => {
    const dir = join(import.meta.dirname, '../../src/main/finance/paper')
    for (const f of readdirSync(dir)) {
      const src = readFileSync(join(dir, f), 'utf8')
      expect(src, f).not.toMatch(/recordTrade|fin_trades|fin_holdings|finance\.ledger|ledger\.(add|record)|\/orders\b|placeOrder\(.*broker/i)
    }
    const shared = readFileSync(join(import.meta.dirname, '../../src/shared/finance/paper.ts'), 'utf8')
    expect(shared).not.toMatch(/fetch\(|https?:\/\//)
  })
})

describe('paper — your own simulated trades', () => {
  it('buys with a thesis, refuses bad input, holds through the strategy cycle, and sells on request', async () => {
    const h = harness()
    const trade = { symbol: 'msft', exchange: '', shares: 3, target: 400, stop: 250, thesis: 'Testing my own idea properly.' }
    await expect(h.svc.manualEntry({ ...trade, shares: 1.5 })).rejects.toThrow('whole shares')
    await expect(h.svc.manualEntry({ ...trade, stop: 350 })).rejects.toThrow('stop must be below')
    expect(await h.svc.manualEntry(trade)).toContain('Bought 3 MSFT')
    await expect(h.svc.manualEntry(trade)).rejects.toThrow('already hold')
    const id = h.svc.journal({ outcome: 'open' }).find((r) => r.symbol === 'MSFT')!.id
    // Weeks later, still between stop and target: the strategy's holding-period rule does not apply.
    h.setNow('2027-02-08T15:00:00.000Z')
    await h.svc.cycle()
    expect(h.svc.journal({ outcome: 'open' }).some((r) => r.id === id)).toBe(true)
    h.prices.MSFT = 320
    h.setNow('2027-02-09T15:00:00.000Z')
    expect(await h.svc.manualExit(id)).toContain('Sold MSFT')
    expect(h.svc.closedTrade(id)).toMatchObject({ exitReason: 'Closed by you' })
    await expect(h.svc.manualExit(id)).rejects.toThrow('already closed')
  })
})
