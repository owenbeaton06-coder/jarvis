// TickR 2.0 through the real UI, in a throwaway profile: the redesigned navigation, the Market Overview,
// and the Paper Trading Lab, Trading Journal (search, filters, decision detail, replay), Reliability
// Centre and Strategy Performance. The paper engine's logic is unit-tested (tests/unit/paper.test.ts);
// here its records are seeded exactly as the engine writes them (a closed AAPL trade, an open MSFT
// position, a no-trade decision, daily snapshots) so the screens can be checked on any day of the week.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let app: ElectronApplication
let page: Page
const errors: string[] = []
const dataDir = mkdtempSync(join(tmpdir(), 'jarvis-tickr-lab-'))
const call = (method: string, ...args: unknown[]) => page.evaluate(([m, a]) => (window as any).jarvis.call(m, ...(a as unknown[])), [method, args] as const)
const M = 1_000_000

test.beforeAll(async () => {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') env[k] = v
  app = await electron.launch({ args: [join(import.meta.dirname, '../../out/main/index.js')], env: { ...env, JARVIS_USER_DATA: dataDir, JARVIS_NO_MIC: '1', JARVIS_TEST_NO_LOGIN: '1' } })
  for (let i = 0; i < 120 && !page; i++) {
    page = app.windows().find((p) => !/#(orb|command)\b/.test(p.url()) && p.url() !== 'about:blank') as Page
    if (!page) await new Promise((r) => setTimeout(r, 250))
  }
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(m.text()))
  await page.setViewportSize({ width: 1560, height: 960 })
  await page.waitForSelector('text=J.A.R.V.I.S.')
  if (await page.getByText('System config').isVisible()) await page.keyboard.press('Escape')
  // Switch the lab's own job off so nothing trades while the screens are checked.
  await call('paper.setSettings', { enabled: false })
  const ov = (await call('paper.overview')) as { account: { id: number } }
  const a = ov.account.id
  const db = join(dataDir, 'jarvis.db')
  const sq = (s: string) => `'${s.replace(/'/g, "''")}'`
  const j = (o: unknown) => sq(JSON.stringify(o))
  const sql: string[] = []
  // A closed winning AAPL trade: decision → order → fill → update → risk → exit → fill → close → review.
  sql.push(`INSERT INTO paper_decisions (id, account_id, kind, symbol, exchange, company, sector, at, market_price_micro, entry_micro, target_micro, stop_micro, qty_micro, thesis, evidence, news, bull, bear, risks, holding_days, confidence, strategy_id, strategy_version, sources, market, reasons) VALUES ('dec-aapl', ${a}, 'entry', 'AAPL', '', 'Apple Inc.', 'Technology', '2026-12-01T15:00:00.000Z', ${200 * M}, ${200 * M}, ${232 * M}, ${184 * M}, ${50 * M}, ${sq('Apple Inc. (AAPL) meets strategy Trend & quality v1: uptrend above the 200-day average; strong margins. Expected: +16.0% to the target within 60 days, with a stop at −8%.')}, ${j([{ label: 'Trend', value: 'above 200-day average', points: 12 }, { label: 'Operating margin', value: '30%', points: 8 }])}, '[]', ${j(['Services growth'])}, ${j(['Valuation stretched'])}, ${j(['Regulatory risk'])}, 60, 0.6, 'trend-quality', 1, ${j([{ what: 'price', source: 'Twelve Data', asOf: '2026-12-01T14:59:00.000Z' }])}, ${j({ classification: 'buy-watch', score: 40, confidence: 'medium', regime: 'rising' })}, ${j(['✓ TickR assessment is BUY WATCH', '✓ score 40 ≥ 25', '✓ Position size: room for 50 share(s)'])})`)
  sql.push(`INSERT INTO paper_orders (id, account_id, decision_id, side, symbol, exchange, qty_micro, created_at) VALUES (1, ${a}, 'dec-aapl', 'buy', 'AAPL', '', ${50 * M}, '2026-12-01T15:00:00.000Z'), (2, ${a}, 'dec-aapl', 'sell', 'AAPL', '', ${50 * M}, '2026-12-08T16:00:00.000Z')`)
  sql.push(`INSERT INTO paper_order_events (order_id, at, status, filled_micro, note) VALUES (1, '2026-12-01T15:00:00.000Z', 'pending', 0, 'Entry'), (1, '2026-12-01T15:00:00.000Z', 'filled', ${50 * M}, ''), (2, '2026-12-08T16:00:00.000Z', 'pending', 0, 'Target'), (2, '2026-12-08T16:00:00.000Z', 'filled', ${50 * M}, '')`)
  sql.push(`INSERT INTO paper_ledger (account_id, at, kind, symbol, exchange, qty_micro, price_micro, ref_price_micro, cash_micro, fees_micro, spread_micro, slippage_micro, realized_micro, order_id, decision_id, price_source, price_as_of, estimated, note) VALUES (${a}, '2026-12-01T15:00:00.000Z', 'buy', 'AAPL', '', ${50 * M}, ${200.15 * M}, ${200 * M}, ${-(10007.5 + 1) * M}, ${1 * M}, ${2.5 * M}, ${5 * M}, NULL, 1, 'dec-aapl', 'Twelve Data', '2026-12-01T14:59:00.000Z', ${j(['spread estimated (5 bps; no bid/ask in the price feed)'])}, 'Simulated fill'), (${a}, '2026-12-08T16:00:00.000Z', 'sell', 'AAPL', '', ${50 * M}, ${232.8 * M}, ${233 * M}, ${(11640 - 1) * M}, ${1 * M}, ${2.9 * M}, ${5.8 * M}, ${(11639 - 10008.5) * M}, 2, 'dec-aapl', 'Twelve Data', '2026-12-08T15:59:00.000Z', '[]', 'Simulated fill')`)
  const ev = (at: string, kind: string, price: number | null, payload: unknown) => `('dec-aapl', '${at}', '${kind}', ${price === null ? 'NULL' : price * M}, ${price === null ? 'NULL' : "'Twelve Data'"}, ${price === null ? 'NULL' : `'${at}'`}, ${j(payload)})`
  sql.push(`INSERT INTO paper_events (decision_id, at, kind, price_micro, price_source, price_as_of, payload) VALUES ${[ev('2026-12-01T15:00:00.000Z', 'order', null, { orderId: 1, side: 'buy', qtyMicro: 50 * M, note: 'Entry' }), ev('2026-12-01T15:00:01.000Z', 'fill', 200.15, { side: 'buy', qtyMicro: 50 * M, feesMicro: M, partial: false }), ev('2026-12-03T15:00:00.000Z', 'update', 209, { unrealizedMicro: 441 * M, thesisStatus: 'unchanged' }), ev('2026-12-04T15:00:00.000Z', 'risk', 216, { stopMicro: 200.15 * M, reason: 'Price reached 50% of the way to the target: stop raised to break-even' }), ev('2026-12-08T16:00:00.000Z', 'exit-signal', 233, { reason: 'Target reached: 233.00 ≥ 232.00' }), ev('2026-12-08T16:00:01.000Z', 'fill', 232.8, { side: 'sell', qtyMicro: 50 * M, feesMicro: M, realizedMicro: 1630.5 * M }), ev('2026-12-08T16:00:02.000Z', 'close', 232.8, { realizedMicro: 1630.5 * M }), ev('2026-12-08T16:00:03.000Z', 'review', null, { thesisSupported: true, outcome: 'win', returnPct: 0.163, expectedPct: 0.16, difference: 0.003, exitReason: 'Target reached', entryTiming: 'Worst point 0.0% below entry (stop allowed 8.0%).', exitTiming: 'Best point +16.4%; exited at 16.3%.', riskManagement: 'Planned risk $800.00; not used.', feesMicro: 2 * M, frictionMicro: 16.2 * M, errors: [], lessons: [], successful: ['The entry criteria identified a move in the expected direction.'], narrative: null, narrativeBy: null })].join(', ')}`)
  // An open MSFT position and a no-trade decision.
  sql.push(`INSERT INTO paper_decisions (id, account_id, kind, symbol, exchange, company, at, market_price_micro, entry_micro, target_micro, stop_micro, qty_micro, thesis, strategy_id, strategy_version, sources, market, reasons) VALUES ('dec-msft', ${a}, 'entry', 'MSFT', '', 'Microsoft Corporation', '2026-12-10T15:00:00.000Z', ${400 * M}, ${400 * M}, ${464 * M}, ${368 * M}, ${20 * M}, 'Microsoft meets the strategy criteria.', 'trend-quality', 1, '[]', '{}', '[]'), ('dec-ko', ${a}, 'no-trade', 'KO', '', 'Coca-Cola', '2026-12-10T15:05:00.000Z', ${70 * M}, NULL, NULL, NULL, NULL, 'No trade: TickR assessment is HOLD REVIEW (needs BUY WATCH).', 'trend-quality', 1, '[]', '{}', ${j(['✗ TickR assessment is HOLD REVIEW (needs BUY WATCH)'])})`)
  sql.push(`INSERT INTO paper_ledger (account_id, at, kind, symbol, exchange, qty_micro, price_micro, cash_micro, fees_micro, decision_id, price_source, price_as_of, note) VALUES (${a}, '2026-12-10T15:00:00.000Z', 'buy', 'MSFT', '', ${20 * M}, ${400.3 * M}, ${-(8006 + 1) * M}, ${M}, 'dec-msft', 'Twelve Data', '2026-12-10T14:59:00.000Z', 'Simulated fill')`)
  sql.push(`INSERT INTO paper_kv (key, value) VALUES ('mark:MSFT:', ${j({ priceMicro: 410 * M, asOf: '2026-12-11T21:00:00.000Z', source: 'Twelve Data' })})`)
  // Daily snapshots with the benchmark.
  const days = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11']
  sql.push(`INSERT INTO paper_snapshots (account_id, day, at, cash_micro, positions_micro, equity_micro, benchmark_symbol, benchmark_micro, stale) VALUES ${days.map((d, i) => `(${a}, '${d}', '${d}T21:30:00.000Z', 0, 0, ${(100000 + i * 230) * M}, 'SPY', ${(600 + i * 1.5) * M}, 0)`).join(', ')}`)
  execFileSync('sqlite3', [db, sql.join(';\n') + ';'])
})
test.afterAll(async () => {
  await app?.close()
})

const nav = (name: string) => page.getByRole('navigation', { name: 'TickR' }).getByRole('button', { name })
const paperTab = (name: string) => page.getByRole('navigation', { name: 'Paper trading' }).getByRole('button', { name })

test('TickR 2.0: overview, Paper Trading Lab, journal with replay, reliability and strategies', async () => {
  const holdingsBefore = await call('finance.holdings')
  await page.getByRole('tab', { name: 'Financial' }).click()
  await page.getByRole('button', { name: /Full workspace/ }).click()
  await page.getByRole('tab', { name: 'TickR' }).click()
  await expect(page.getByTestId('tickr')).toBeVisible()
  // No data source in this profile: TickR says so and goes to the data source; the lab still works.
  await nav('Paper Trading').click()
  const lab = page.getByTestId('paper-lab')
  await expect(lab).toBeVisible()
  await expect(lab).toContainText('Simulated')
  await expect(page.getByTestId('paper-equity')).toContainText('$')
  await expect(page.getByTestId('paper-positions')).toContainText('MSFT')
  await expect(page.getByTestId('paper-decisions')).toContainText('AAPL')
  await page.screenshot({ path: 'test-results/tickr-lab.png' })

  // Journal: filters, then the closed AAPL trade with its review and replay.
  await paperTab('Decision journal').click()
  const journal = page.getByTestId('paper-journal')
  await journal.getByRole('button', { name: 'Winning' }).click()
  await expect(page.getByTestId('journal-AAPL')).toBeVisible()
  await expect(page.getByTestId('journal-MSFT')).toHaveCount(0)
  await journal.getByRole('button', { name: 'No trade' }).click()
  await expect(page.getByTestId('journal-KO')).toBeVisible()
  await journal.getByRole('button', { name: 'All' }).click()
  await journal.getByLabel('Search the journal').fill('apple')
  await page.getByTestId('journal-AAPL').click()
  const dec = page.getByTestId('paper-decision')
  await expect(dec).toContainText('Apple Inc.')
  await expect(dec).toContainText('Bullish scenario')
  await expect(dec).toContainText('post-trade review')
  await expect(dec).toContainText('Target reached')
  await expect(dec).toContainText('spread estimated')
  const replay = page.getByTestId('paper-replay')
  await expect(page.getByTestId('replay-frame')).toContainText('Decision: enter')
  await replay.getByLabel('Next step').click()
  await replay.getByLabel('Next step').click()
  await expect(page.getByTestId('replay-frame')).toContainText('Bought')
  await page.screenshot({ path: 'test-results/tickr-journal.png' })

  // Reliability: honest about one trade.
  await paperTab('Reliability').click()
  await expect(page.getByTestId('reliability-note')).toContainText(/dominated by chance/)
  await expect(page.getByTestId('rel-trades')).toContainText('1')
  await expect(page.getByTestId('paper-reliability')).toContainText('SPY buy & hold')
  await page.screenshot({ path: 'test-results/tickr-reliability.png' })

  await paperTab('Strategies').click()
  await expect(page.getByTestId('paper-strategies')).toContainText('Trend & quality — v1')
  await expect(page.getByTestId('paper-strategies')).toContainText('active')

  // The overview and the other sections render; the real portfolio is untouched by the lab.
  await nav('Command Centre').click()
  await expect(page.getByTestId('tickr-command')).toBeVisible({ timeout: 30000 })
  await page.screenshot({ path: 'test-results/tickr-overview.png' })
  expect(await call('finance.holdings')).toEqual(holdingsBefore)
  // Trading records are permanent.
  await expect(page.evaluate(() => (window as any).jarvis.call('paper.reset'))).resolves.toBeGreaterThan(0)
  const accts = (await call('paper.accounts')) as { kind: string; closedAt: string | null }[]
  expect(accts.filter((x) => x.kind === 'main').length).toBe(2)
  expect(accts.filter((x) => x.kind === 'main' && x.closedAt).length).toBe(1)
  expect(errors).toEqual([])
})
