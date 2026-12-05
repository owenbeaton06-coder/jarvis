// Financial Intelligence, milestone 1. All data here is a TEST FIXTURE (fictional accounts and merchants).
import { describe, expect, it } from 'vitest'
import { convert, format, parseAmount, sum, MoneyError } from '../../src/shared/finance/money'
import { contributionFor, detectRecurring, detectUnusual, guessMapping, loan, merchantKey, parseCsv, parseDate, project, yearly, type Tx } from '../../src/shared/finance/analysis'
import { FinanceService } from '../../src/main/finance/service'
import { routeGroups } from '../../src/main/llm/toolRouter'
import { harness } from './helpers'

describe('money', () => {
  it('parses amounts into exact cents in every common format', () => {
    expect(parseAmount('1,234.56')).toBe(123456)
    expect(parseAmount('-$45.00')).toBe(-4500)
    expect(parseAmount('(12.50)')).toBe(-1250)
    expect(parseAmount('12.5')).toBe(1250)
    expect(parseAmount('1 234,56', 'EUR', ',')).toBe(123456)
    expect(parseAmount('1000', 'JPY')).toBe(1000)
    expect(() => parseAmount('12.345')).toThrow(MoneyError)
    expect(() => parseAmount('abc')).toThrow(MoneyError)
  })
  it('never adds different currencies; converts exactly with a dated rate', () => {
    expect(() => sum([{ minor: 100, currency: 'CAD' }, { minor: 100, currency: 'USD' }], 'CAD')).toThrow(/without a conversion/)
    const rate = { base: 'USD', quote: 'CAD', rateMicro: 1_365_000, asOf: '2026-12-01', source: 'fixture' }
    expect(convert({ minor: 10000, currency: 'USD' }, 'CAD', rate)).toEqual({ minor: 13650, currency: 'CAD' })
    expect(convert({ minor: 13650, currency: 'CAD' }, 'USD', rate)).toEqual({ minor: 10000, currency: 'USD' }) // inverse
    expect(convert({ minor: 1, currency: 'USD' }, 'CAD', rate).minor).toBe(1) // 1.365¢ rounds to 1¢
    expect(convert({ minor: -333, currency: 'USD' }, 'CAD', rate).minor).toBe(-455) // half away from zero
    expect(format({ minor: -123456, currency: 'CAD' })).toBe('−$1,234.56')
    // 0.1 + 0.2 problem does not exist in cents
    expect(sum([{ minor: 10, currency: 'CAD' }, { minor: 20, currency: 'CAD' }], 'CAD').minor).toBe(30)
  })
})

describe('CSV', () => {
  it('handles quotes, embedded commas, BOM and CRLF', () => {
    expect(parseCsv('﻿Date,Description,Amount\r\n2026-11-03,"TIM HORTONS #123, TORONTO",-4.25\r\n')).toEqual([['Date', 'Description', 'Amount'], ['2026-11-03', 'TIM HORTONS #123, TORONTO', '-4.25']])
  })
  it('guesses columns for a debit/credit export and the date order', () => {
    const rows = parseCsv('Date,Transaction Details,Debit,Credit,Balance\n13/11/2026,GROCERY STORE,52.10,,1000.00\n14/11/2026,PAYROLL DEP,,2000.00,3000.00')
    const m = guessMapping(rows)
    expect(m).toMatchObject({ header: true, date: 0, description: 1, debit: 2, credit: 3, dateFormat: 'dmy' })
    expect(parseDate('13/11/2026', 'dmy')).toBe('2026-11-13')
    expect(parseDate('02/30/2026', 'mdy')).toBeNull()
  })
})

const fx = (date: string, amount: number, description: string, id: number, accountId = 1): Tx => ({ id, accountId, date, amount, currency: 'CAD', description, merchant: null, categoryId: null })

describe('patterns', () => {
  it('finds monthly subscriptions, their next date, yearly cost and a price increase', () => {
    const txs = [fx('2026-08-05', -1699, 'NETFLIX.COM 866-579', 1), fx('2026-09-05', -1699, 'NETFLIX.COM 866-579', 2), fx('2026-10-05', -1699, 'NETFLIX.COM 866-579', 3), fx('2026-11-05', -1899, 'NETFLIX.COM 866-579', 4), fx('2026-11-07', -6243, 'GROCERY MART #4', 5)]
    const r = detectRecurring(txs, '2026-11-20')
    expect(r).toHaveLength(1)
    expect(r[0]).toMatchObject({ cadence: 'monthly', nextDue: '2026-12-05', subscription: true, priceIncrease: true, lastAmount: 1899 })
    expect(yearly(r[0])).toBe(r[0].amount * 12)
    expect(merchantKey({ description: 'NETFLIX.COM 866-579', merchant: null })).toBe('netflix')
  })
  it('flags unusual charges and likely duplicates', () => {
    const hist = [1, 2, 3, 4].map((i) => fx(`2026-0${i + 4}-10`, -1500, 'CORNER CAFE', i))
    const txs = [...hist, fx('2026-11-10', -9900, 'CORNER CAFE', 10), fx('2026-11-12', -2500, 'BOOKSHOP', 11), fx('2026-11-13', -2500, 'BOOKSHOP', 12), fx('2026-11-14', -120000, 'NEW ELECTRONICS', 13)]
    const u = detectUnusual(txs, '2026-11-01')
    expect(u.map((x) => x.tx.id).sort()).toEqual([10, 12, 13])
    expect(u.find((x) => x.tx.id === 12)!.reason).toMatch(/possible duplicate/)
  })
  it('forecasting maths (hypothetical)', () => {
    expect(project({ start: 0, contribution: 10000, periodsPerYear: 12, periods: 12, annualRate: 0 }).final).toBe(120000)
    const p = project({ start: 100000, contribution: 0, periodsPerYear: 12, periods: 12, annualRate: 0.12 })
    expect(p.final).toBe(112683) // 1000 × 1.01^12
    expect(contributionFor({ target: 120000, start: 0, periods: 12, periodsPerYear: 12, annualRate: 0 })).toBe(10000)
    const l = loan({ principal: 2000000, annualRate: 0.06, years: 5, paymentsPerYear: 12 })
    expect(l.payment).toBe(38666) // $386.66/month on $20,000 at 6% for 5 years
  })
})

function setup() {
  const h = harness()
  const f = new FinanceService(h.repos.db)
  ;(h.registry as unknown as { services: Record<string, unknown> }).services.finance = f
  return { h, f }
}

describe('ledger and analysis (fixtures)', () => {
  it('imports a CSV through review: duplicates, errors, idempotent re-import, learned categories', () => {
    const { f } = setup()
    const acct = f.ledger.createAccount({ name: 'Fixture Chequing', kind: 'chequing', balance: 250000 })
    const csv = 'Date,Description,Amount\n2026-11-01,LOBLAWS 1234,-82.15\n2026-11-02,CORNER CAFE,-4.50\n2026-11-02,CORNER CAFE,-4.50\n2026-11-03,PAYROLL DEP ACME,2500.00\nnot a date,MYSTERY,-1.00\n'
    const p = f.stageImport(acct.id, 'nov.csv', csv)
    expect(p.totals).toMatchObject({ total: 5, new: 4, duplicate: 0, error: 1 })
    expect(f.ledger.transactions()).toHaveLength(0) // nothing before review
    expect(f.commitImport(p.importId)).toEqual({ added: 4, skipped: 0 })
    // Two identical coffees on the same day are kept as two; the same file again adds nothing.
    expect(f.ledger.transactions({ q: 'CORNER' })).toHaveLength(2)
    const again = f.stageImport(acct.id, 'nov-again.csv', csv)
    expect(again.totals.duplicate).toBe(4)
    expect(f.commitImport(again.importId).added).toBe(0)
    // Categorisation: rules first, then your own corrections are learned per merchant.
    const groceries = f.ledger.categoryByName('Groceries')!.id
    expect(f.ledger.transactions({ q: 'LOBLAWS' })[0].categoryId).toBe(groceries)
    const cafe = f.ledger.transactions({ q: 'CORNER' })[0]
    f.ledger.updateTransaction(cafe.id, { categoryId: f.ledger.categoryByName('Dining')!.id })
    expect(f.suggestCategory('CORNER CAFE', null, -450)).toBe(f.ledger.categoryByName('Dining')!.id)
    expect(f.ledger.auditLog().some((a) => a.action === 'import')).toBe(true)
  })

  it('a hand-entered transaction is recognised as a duplicate when the statement arrives', () => {
    const { f } = setup()
    const a = f.ledger.createAccount({ name: 'Fixture Card', kind: 'credit_card' })
    f.addTransaction({ accountId: a.id, date: '2026-11-04', amount: -2999, description: 'Concert tickets' })
    const p = f.stageImport(a.id, 'card.csv', 'Date,Description,Amount\n2026-11-04,TICKETMASTER CA,-29.99\n')
    expect(p.rows[0].duplicateOf).not.toBeNull()
    expect(p.rows[0].include).toBe(false)
  })

  it('net worth: liabilities, missing balances and missing exchange rates are explicit, never guessed', () => {
    const { f } = setup()
    f.ledger.createAccount({ name: 'Fixture Savings', kind: 'savings', balance: 1000000 })
    f.ledger.createAccount({ name: 'Fixture Visa', kind: 'credit_card', balance: 150000 })
    f.ledger.createAccount({ name: 'Fixture TFSA', kind: 'tfsa' })
    const usd = f.ledger.createAccount({ name: 'Fixture USD', kind: 'savings', currency: 'USD', balance: 10000 })
    let nw = f.netWorth()
    expect(nw.net.amount).toBe(850000)
    expect(nw.excluded.map((e) => e.name).sort()).toEqual(['Fixture TFSA', 'Fixture USD'])
    expect(nw.excluded.find((e) => e.name === 'Fixture USD')!.reason).toMatch(/no USD→CAD exchange rate/)
    f.ledger.setRate('USD', 'CAD', 1_400_000, '2026-12-01', 'fixture')
    nw = f.netWorth()
    expect(nw.net.amount).toBe(850000 + 14000)
    expect(nw.accounts.find((x) => x.id === usd.id)!.basis).toBe('estimated')
    expect(nw.net.basis).toBe('mixed')
  })

  it('investments without a balance are valued from quotes and labelled estimated', () => {
    const { f } = setup()
    const a = f.ledger.createAccount({ name: 'Fixture RRSP', kind: 'rrsp' })
    f.ledger.saveHolding({ accountId: a.id, symbol: 'XEQT', exchange: 'TSX', quantityMicro: 10_000_000, cost: 30000 })
    expect(f.netWorth().excluded[0].reason).toMatch(/has no price/)
    f.ledger.addQuote({ symbol: 'XEQT', exchange: 'TSX', price: 3500, currency: 'CAD', asOf: '2026-12-04', source: 'fixture', delayed: true })
    const row = f.netWorth().accounts[0]
    expect(row).toMatchObject({ converted: 35000, basis: 'estimated' })
  })

  it('monthly spending: refunds on cards reduce spending, transfers are not spending, budgets project', () => {
    const { f } = setup()
    const chq = f.ledger.createAccount({ name: 'Fixture Chequing', kind: 'chequing', balance: 100000 })
    const card = f.ledger.createAccount({ name: 'Fixture Card', kind: 'credit_card', balance: 0 })
    const m = new Date().toISOString().slice(0, 7)
    const d = (day: number) => `${m}-${String(day).padStart(2, '0')}`
    const dining = f.ledger.categoryByName('Dining')!.id
    f.addTransaction({ accountId: card.id, date: d(1), amount: -5000, description: 'Restaurant', categoryId: dining })
    f.addTransaction({ accountId: card.id, date: d(1), amount: 2000, description: 'Restaurant refund', categoryId: dining })
    f.addTransaction({ accountId: chq.id, date: d(1), amount: -30000, description: 'Transfer to savings' })
    f.addTransaction({ accountId: chq.id, date: d(1), amount: 300000, description: 'PAYROLL DEP' })
    const s = f.month(m)
    expect(s).toMatchObject({ income: 300000, expenses: 3000 })
    f.ledger.setBudgetLine(m, dining, 2500)
    const b = f.budget(m)[0]
    expect(b).toMatchObject({ spent: 3000, remaining: -500 })
  })

  it('affordability states its verdict and assumptions', () => {
    const { f } = setup()
    f.ledger.createAccount({ name: 'Fixture Chequing', kind: 'chequing', balance: 200000 })
    f.ledger.createAccount({ name: 'Fixture Card', kind: 'credit_card', balance: 80000 })
    expect(f.afford(150000).verdict).toBe('tight')
    expect(f.afford(50000).verdict).toBe('yes')
    expect(f.afford(250000).verdict).toBe('no')
    expect(f.afford(50000).assumptions.join(' ')).toMatch(/Cash = chequing, savings, cash accounts/)
  })
})

describe('finance tools', () => {
  it('say there is no data instead of inventing any', async () => {
    const { h } = setup()
    expect((await h.registry.execute('finance_overview', {}, { conversationId: 1 })).content).toMatch(/No financial accounts yet.*Do not invent figures/)
  })
  it('overview, afford and forecast work from the ledger; recording asks first and is marked a draft', async () => {
    const { h, f } = setup()
    f.ledger.createAccount({ name: 'Fixture Chequing', kind: 'chequing', balance: 500000 })
    const ov = await h.registry.execute('finance_overview', {}, { conversationId: 1 })
    expect(ov.content).toMatch(/Net worth \$5,000\.00 \(entered by you/)
    const af = await h.registry.execute('finance_afford', { amount: 1500 }, { conversationId: 1 })
    expect(af.content).toMatch(/Verdict: affordable/)
    const fc = await h.registry.execute('finance_forecast', { kind: 'goal', target: 3000, years: 1, per: 'week' }, { conversationId: 1 })
    expect(fc.content).toMatch(/\$57\.70 per week at 0\.0%/)
    const rec = h.registry.execute('finance_record', { kind: 'transaction', account: 'Fixture Chequing', amount: -42.5, description: 'Lunch', date: '2026-12-01' }, { conversationId: 1 })
    for (let i = 0; i < 100 && !h.approvals.hasPending; i++) await new Promise((r) => setTimeout(r, 5))
    expect(h.approvals.list()[0].setting).toMatch(/no bank is contacted/)
    h.approvals.respondOldest(true)
    expect((await rec).content).toMatch(/draft transaction/)
    expect(f.ledger.transactions()[0]).toMatchObject({ amount: -4250, source: 'jarvis', verified: false })
  })
  it('financial questions reach the finance tools', () => {
    for (const q of ['how much money do I have?', 'Can I afford a $1,500 purchase?', 'how much did I spend this month', 'find unusual transactions', 'what are my subscriptions']) expect(routeGroups(q, 'standby').has('finance'), q).toBe(true)
  })
})

describe('portfolio and reports (fixture data)', () => {
  it('values holdings at recorded quotes, with average cost, unrealised gain and allocation; never guesses', () => {
    const { finance: f } = harness()
    const tfsa = f.ledger.createAccount({ name: 'Fixture TFSA', kind: 'tfsa', currency: 'CAD' })
    const usd = f.ledger.createAccount({ name: 'Fixture US account', kind: 'investment', currency: 'USD' })
    f.ledger.saveHolding({ accountId: tfsa.id, symbol: 'XEQT', exchange: 'TSX', assetClass: 'etf', quantityMicro: 10_000_000, cost: 30_000 }) // 10 units, $300 cost
    f.ledger.saveHolding({ accountId: usd.id, symbol: 'FIXT', exchange: 'NASDAQ', assetClass: 'stock', quantityMicro: 2_500_000, cost: 25_000, currency: 'USD' }) // 2.5 units, US$250
    f.ledger.saveHolding({ accountId: tfsa.id, symbol: 'NOQT', exchange: 'TSX', assetClass: 'stock', quantityMicro: 1_000_000, cost: 1_000 })
    f.ledger.addQuote({ symbol: 'XEQT', exchange: 'TSX', price: 3_250, currency: 'CAD', asOf: '2026-12-01', source: 'manual', delayed: false })
    f.ledger.addQuote({ symbol: 'FIXT', exchange: 'NASDAQ', price: 12_000, currency: 'USD', asOf: '2026-12-01', source: 'manual', delayed: false })
    let p = f.portfolio()
    const x = p.holdings.find((h) => h.symbol === 'XEQT')!
    expect(x).toMatchObject({ value: 32_500, avgCost: 3_000, gain: 2_500, valueDisplay: 32_500 })
    expect(x.gainPct).toBeCloseTo(2500 / 30000)
    const us = p.holdings.find((h) => h.symbol === 'FIXT')!
    expect(us.value).toBe(30_000) // US$300 in USD
    expect(us.valueDisplay).toBeNull() // no USD→CAD rate recorded: not converted, not totalled
    expect(us.note).toMatch(/no USD→CAD rate/)
    expect(p.holdings.find((h) => h.symbol === 'NOQT')!.note).toBe('no price recorded')
    expect(p.total).toBe(32_500)
    expect(p.unvalued).toBe(2)
    f.ledger.setRate('USD', 'CAD', 1_400_000, '2026-12-01', 'fixture')
    p = f.portfolio()
    expect(p.total).toBe(32_500 + 42_000)
    expect(p.allocation.map((a) => a.assetClass)).toEqual(['stock', 'etf'])
    expect(p.holdings.find((h) => h.symbol === 'FIXT')!.allocation).toBeCloseTo(42_000 / 74_500)
  })

  it('reports monthly cash flow and budget performance from stored transactions only', () => {
    const { finance: f } = harness()
    const a = f.ledger.createAccount({ name: 'Fixture Chequing', kind: 'chequing', balance: 500_000 })
    const ym = new Date().toISOString().slice(0, 7)
    f.addTransaction({ accountId: a.id, date: `${ym}-02`, amount: 300_000, description: 'FIXTURE PAYROLL' })
    f.addTransaction({ accountId: a.id, date: `${ym}-03`, amount: -12_345, description: 'FIXTURE GROCER' })
    const groceries = f.ledger.categories().find((c) => c.name === 'Groceries')!
    f.ledger.setBudgetLine(ym, groceries.id, 10_000)
    const r = f.report(3)
    expect(r.months.map((x) => x.month).at(-1)).toBe(ym)
    expect(r.months).toHaveLength(3)
    const cur = r.months.at(-1)!
    expect(cur).toMatchObject({ income: 300_000, expenses: 12_345, net: 287_655, transactions: 2 })
    expect(r.months[0]).toMatchObject({ income: 0, expenses: 0, transactions: 0, budget: null })
    expect(cur.budget?.limit).toBe(10_000)
    expect(f.ledger.categories().some((c) => c.name === 'Savings' && c.kind === 'transfer')).toBe(true)
  })
})

describe('typed-in finances (no connection)', () => {
  it('balances and investments entered by hand make up net worth; US holdings count only with a rate', () => {
    const { finance: f } = harness()
    f.ledger.createAccount({ name: 'Fixture Chequing', kind: 'chequing', balance: 120_000 })
    f.ledger.createAccount({ name: 'Fixture Card', kind: 'credit_card', balance: 30_000 })
    const tfsa = f.ledger.createAccount({ name: 'TFSA', kind: 'tfsa', currency: 'CAD' })
    f.ledger.saveHolding({ accountId: tfsa.id, symbol: 'XEQT', exchange: 'TSX', quantityMicro: 10_000_000, cost: 30_000, currency: 'CAD' })
    f.ledger.addQuote({ symbol: 'XEQT', exchange: 'TSX', price: 3_500, currency: 'CAD', asOf: '2026-12-05', source: 'entered by you', delayed: true })
    let nw = f.netWorth()
    expect(nw.investments.amount).toBe(35_000)
    expect(nw.cash.amount).toBe(120_000)
    expect(nw.net.amount).toBe(120_000 + 35_000 - 30_000)
    // A US stock in the same CAD account: excluded (whole account, with a reason) until a rate exists.
    f.ledger.saveHolding({ accountId: tfsa.id, symbol: 'FIXT', exchange: 'US', quantityMicro: 2_000_000, cost: null, currency: 'USD' })
    f.ledger.addQuote({ symbol: 'FIXT', exchange: 'US', price: 10_000, currency: 'USD', asOf: '2026-12-05', source: 'entered by you', delayed: true })
    nw = f.netWorth()
    expect(nw.excluded.find((e) => e.name === 'TFSA')?.reason).toMatch(/exchange rate/)
    f.ledger.setRate('USD', 'CAD', 1_400_000, '2026-12-05', 'entered by you')
    nw = f.netWorth()
    expect(nw.excluded).toHaveLength(0)
    expect(nw.investments.amount).toBe(35_000 + 28_000) // 2 × US$100 × 1.40
    expect(nw.accounts.find((a) => a.name === 'TFSA')?.note).toMatch(/converted at USD\/CAD 1\.4000/)
  })
})

describe('prices and shares with more decimals', () => {
  it('parses up to 6 decimals exactly and values holdings without float error', async () => {
    const { parseMicro, formatMicro } = await import('../../src/shared/finance/money')
    const { valueMinor } = await import('../../src/main/finance/service')
    expect(parseMicro('0.1234')).toBe(123_400)
    expect(parseMicro('1,234.567891')).toBe(1_234_567_891)
    expect(parseMicro('$12.5')).toBe(12_500_000)
    expect(() => parseMicro('1.2345678')).toThrow(/6 decimal/)
    expect(formatMicro(123_400, 'CAD')).toBe('$0.1234')
    expect(formatMicro(9_880_000, 'USD')).toBe('$9.88')
    // 17.5 shares × $9.8765 = $172.84 (172.83875 rounds half up)
    expect(valueMinor({ price: 988, priceMicro: 9_876_500 }, 17_500_000)).toBe(17284)
    // Old quotes (cents only) still work
    expect(valueMinor({ price: 988 }, 17_000_000)).toBe(16796)
  })

  it('stores and reads back a sub-cent quote', () => {
    const { finance: f } = harness()
    const a = f.ledger.createAccount({ name: 'TFSA', kind: 'tfsa', currency: 'CAD' })
    f.ledger.saveHolding({ accountId: a.id, symbol: 'PENNY', exchange: 'TSXV', quantityMicro: 10_000_000_000, cost: null, currency: 'CAD' }) // 10,000 shares
    f.ledger.addQuote({ symbol: 'PENNY', exchange: 'TSXV', price: 1, priceMicro: 12_340, currency: 'CAD', asOf: '2026-12-05', source: 'entered by you', delayed: true }) // $0.01234
    expect(f.ledger.latestQuote('PENNY', 'TSXV')).toMatchObject({ priceMicro: 12_340, price: 1 })
    expect(f.netWorth().investments.amount).toBe(12_340) // $123.40, not $100.00 from the rounded cent
  })
})
