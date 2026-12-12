// Financial Intelligence core: the analysis JARVIS and the dashboard share. Figures always carry their
// basis (manual / confirmed / estimated) and date; currencies are only combined through dated rates.
import { createHash } from 'node:crypto'
import type { Db } from '../db/client'
import { Ledger, LedgerError } from './ledger'
import { CASH_KINDS, INVESTMENT_KINDS, type FinAccount, type Figure, type FinTransaction, type ImportPreview, type MonthSummary, type NetWorth, type Portfolio, type FinReport } from '@shared/finance/types'
import { convert, format, type Money } from '@shared/finance/money'
import { dedupeKey, detectRecurring, detectUnusual, guessMapping, merchantKey, parseCsv, parseDate, type CsvMapping, type Recurring, type Tx, type Unusual } from '@shared/finance/analysis'
import { parseAmount } from '@shared/finance/money'

const today = () => new Date().toISOString().slice(0, 10)
const monthOf = (d: string) => d.slice(0, 7)
const prevMonth = (m: string) => {
  const [y, mo] = m.split('-').map(Number)
  return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, '0')}`
}
const endOfMonth = (m: string) => {
  const [y, mo] = m.split('-').map(Number)
  return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10)
}

/** Keyword rules for a first categorisation; your own corrections take precedence (learned per merchant). */
const RULES: [RegExp, string][] = [
  [/loblaw|no ?frills|metro|sobeys|food ?basics|freshco|longo|farm ?boy|costco|walmart|real canadian|superstore|t ?& ?t|iga|provigo|maxi|safeway|save[- ]on|whole foods|fortinos|zehrs/i, 'Groceries'],
  [/tim ?hortons|starbucks|mcdonald|subway|a&w|wendy|burger|pizza|uber ?eats|doordash|skip ?the ?dishes|restaurant|cafe|coffee|sushi|chipotle|popeyes|kfc/i, 'Dining'],
  [/presto|ttc|go transit|uber(?! ?eats)|lyft|shell|petro[- ]?canada|esso|pioneer|ultramar|husky|parking|impark|greenp|via rail|407 etr/i, 'Transport'],
  [/hydro|enbridge|toronto water|fortis|epcor|atco|bc hydro|hydro[- ]qu/i, 'Utilities'],
  [/rogers|bell|telus|fido|koodo|virgin|freedom mobile|shaw|videotron|cogeco|teksavvy|public mobile/i, 'Phone & Internet'],
  [/netflix|spotify|disney|crave|prime video|apple\.com|icloud|youtube|google (one|storage)|adobe|dropbox|notion|chatgpt|openai|anthropic|github|patreon|audible|duolingo/i, 'Subscriptions'],
  [/amazon|best ?buy|canadian tire|home depot|ikea|winners|marshalls|indigo|shoppers|london drugs|sport ?chek/i, 'Shopping'],
  [/cineplex|ticketmaster|steam|playstation|xbox|nintendo/i, 'Entertainment'],
  [/pharmacy|rexall|dental|dentist|clinic|physio|optometr/i, 'Health'],
  [/rent|mortgage|condo fee|property tax/i, 'Housing'],
  [/interest charge|service charge|monthly fee|overdraft|nsf|annual fee/i, 'Fees & Interest'],
  [/air ?canada|westjet|porter|flair|expedia|airbnb|hotel|marriott|hilton/i, 'Travel'],
  [/payroll|salary|direct dep|pay ?dep/i, 'Salary'],
  [/dividend|interest paid|distribution/i, 'Investment income'],
  [/transfer|e-?transfer to own|to savings|from savings|payment - thank you|payment received/i, 'Transfer']
]

/** quantity × price in minor units, exact: price in millionths × quantity in millionths → cents (half up). */
export function valueMinor(q: { price: number; priceMicro?: number }, quantityMicro: number): number {
  const p = BigInt(q.priceMicro ?? q.price * 10_000)
  return Number((p * BigInt(quantityMicro) + 5_000_000_000n) / 10_000_000_000n)
}

export class FinanceService {
  readonly ledger: Ledger
  constructor(db: Db, private displayCurrency: () => string = () => 'CAD') {
    this.ledger = new Ledger(db)
  }

  // ---- categorisation ----
  /** Your own previous choice for this merchant wins; otherwise keyword rules; otherwise none. */
  suggestCategory(description: string, merchant: string | null, amount: number): number | null {
    const key = merchantKey({ description, merchant })
    const learned = this.ledger
      .transactions({ q: undefined, limit: 2000 })
      .find((t) => t.categoryId !== null && t.source !== 'jarvis' && merchantKey(t) === key)
    if (learned) return learned.categoryId
    const text = `${merchant ?? ''} ${description}`
    for (const [re, name] of RULES) {
      // Keywords must start a word: "nsf" must not match inside "transfer" ("loblaws" still matches "loblaw").
      if (!new RegExp(`\\b(?:${re.source})`, 'i').test(text)) continue
      const c = this.ledger.categoryByName(name)
      // Income rules only for money in, expense rules only for money out.
      if (c && (c.kind === 'transfer' || (c.kind === 'income') === amount > 0)) return c.id
    }
    return null
  }

  addTransaction(t: Parameters<Ledger['addTransaction']>[0], actor = 'user'): FinTransaction {
    const out = this.ledger.addTransaction({ ...t, categoryId: t.categoryId ?? this.suggestCategory(t.description, t.merchant ?? null, t.amount) }, actor)
    if (!out) throw new LedgerError('That transaction is already recorded.')
    return out
  }

  // ---- CSV import with review ----
  /** Parse a CSV into a staged import: nothing becomes a transaction until you commit the review. */
  stageImport(accountId: number, fileName: string, text: string, mapping?: Partial<CsvMapping>): ImportPreview {
    const account = this.ledger.account(accountId)
    if (!account) throw new LedgerError(`No account #${accountId}.`)
    if (text.length > 5_000_000) throw new LedgerError('That file is too large (5 MB limit).')
    const rows = parseCsv(text)
    if (rows.length < 1) throw new LedgerError('The file has no rows.')
    const m: CsvMapping = { ...guessMapping(rows), ...mapping }
    if (m.amount === null && m.debit === null) throw new LedgerError('Could not find an amount column. Choose the columns in the import review.')
    const fileHash = createHash('sha256').update(text).digest('hex')
    const db = this.ledger.raw
    const importId = Number(db.prepare('INSERT INTO fin_imports (account_id, file_name, file_hash, mapping, created_at) VALUES (?, ?, ?, ?, ?)').run(accountId, fileName.slice(0, 200), fileHash, JSON.stringify(m), new Date().toISOString()).lastInsertRowid)
    const seen = new Map<string, number>()
    const insert = db.prepare('INSERT INTO fin_import_rows (import_id, line, posted_at, amount_minor, description, dedupe_key, duplicate_of, include, issue, category_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    let n = 0
    const body = rows.slice(m.header ? 1 : 0)
    db.transaction(() => {
      body.forEach((r, i) => {
        const line = i + (m.header ? 2 : 1)
        const date = parseDate(r[m.date] ?? '', m.dateFormat)
        const description = (r[m.description] ?? '').trim()
        let amount: number | null = null
        let issue: string | null = null
        try {
          if (m.amount !== null) amount = parseAmount(r[m.amount] ?? '', account.currency)
          else {
            const d = (r[m.debit!] ?? '').trim()
            const c = m.credit !== null ? (r[m.credit] ?? '').trim() : ''
            amount = d ? -Math.abs(parseAmount(d, account.currency)) : c ? Math.abs(parseAmount(c, account.currency)) : null
          }
          if (amount !== null && m.invert) amount = -amount
        } catch (e) {
          issue = `amount: ${(e as Error).message}`
        }
        if (!date) issue = issue ?? `unreadable date “${r[m.date] ?? ''}”`
        if (amount === 0 || amount === null) issue = issue ?? 'no amount'
        if (!description) issue = issue ?? 'no description'
        let key: string | null = null
        let dupe: number | null = null
        if (!issue) {
          const base = `${date}|${amount}|${description.toLowerCase()}`
          const k = (seen.get(base) ?? 0) + 1
          seen.set(base, k)
          key = dedupeKey(accountId, date!, amount!, description, k)
          dupe = this.ledger.byDedupeKey(accountId, key)?.id ?? (k === 1 ? (this.ledger.lookalike(accountId, date!, amount!)?.id ?? null) : null)
        }
        insert.run(importId, line, date, amount, description || null, key, dupe, issue || dupe ? 0 : 1, issue, issue ? null : this.suggestCategory(description, null, amount!))
        n++
      })
    })()
    return this.importPreview(importId)
  }

  importPreview(importId: number): ImportPreview {
    const db = this.ledger.raw
    const imp = db.prepare('SELECT * FROM fin_imports WHERE id = ?').get(importId) as Record<string, unknown> | undefined
    if (!imp) throw new LedgerError(`No import #${importId}.`)
    const rows = (db.prepare('SELECT id, line, posted_at AS date, amount_minor AS amount, description, duplicate_of AS duplicateOf, include, issue FROM fin_import_rows WHERE import_id = ? ORDER BY line').all(importId) as (Omit<ImportPreview['rows'][number], 'include'> & { include: number })[]).map((r) => ({ ...r, include: !!r.include }))
    return {
      importId,
      accountId: imp.account_id as number,
      fileName: imp.file_name as string,
      mapping: JSON.parse(imp.mapping as string),
      header: null,
      rows,
      totals: { total: rows.length, new: rows.filter((r) => !r.issue && !r.duplicateOf).length, duplicate: rows.filter((r) => r.duplicateOf).length, error: rows.filter((r) => r.issue).length }
    }
  }

  setImportRow(rowId: number, include: boolean): void {
    const db = this.ledger.raw
    const r = db.prepare('SELECT issue FROM fin_import_rows WHERE id = ?').get(rowId) as { issue: string | null } | undefined
    if (!r) throw new LedgerError('No such import row.')
    if (r.issue && include) throw new LedgerError(`That row cannot be imported: ${r.issue}.`)
    db.prepare('UPDATE fin_import_rows SET include = ? WHERE id = ?').run(include ? 1 : 0, rowId)
  }

  /** Accept the reviewed rows. Re-committing or re-importing the same file adds nothing twice. */
  commitImport(importId: number, actor = 'user'): { added: number; skipped: number } {
    const db = this.ledger.raw
    const imp = db.prepare('SELECT * FROM fin_imports WHERE id = ?').get(importId) as Record<string, unknown> | undefined
    if (!imp) throw new LedgerError(`No import #${importId}.`)
    if (imp.status !== 'review') throw new LedgerError(`That import was already ${imp.status}.`)
    const rows = db.prepare('SELECT * FROM fin_import_rows WHERE import_id = ? AND include = 1').all(importId) as Record<string, unknown>[]
    let added = 0
    db.transaction(() => {
      for (const r of rows) {
        const t = this.ledger.addTransaction({ accountId: imp.account_id as number, date: r.posted_at as string, amount: r.amount_minor as number, description: r.description as string, categoryId: (r.category_id as number) ?? null, source: 'csv', dedupeKey: r.dedupe_key as string, importId }, 'import')
        if (t) added++
      }
      db.prepare("UPDATE fin_imports SET status = 'committed', committed_at = ?, rows_total = (SELECT count(*) FROM fin_import_rows WHERE import_id = ?), rows_new = ?, rows_duplicate = (SELECT count(*) FROM fin_import_rows WHERE import_id = ? AND duplicate_of IS NOT NULL), rows_error = (SELECT count(*) FROM fin_import_rows WHERE import_id = ? AND issue IS NOT NULL) WHERE id = ?").run(new Date().toISOString(), importId, added, importId, importId, importId)
    })()
    this.ledger.audit(actor, 'import', 'account', imp.account_id as number, `${imp.file_name}: ${added} added, ${rows.length - added} already present`)
    return { added, skipped: rows.length - added }
  }

  discardImport(importId: number): void {
    const db = this.ledger.raw
    db.prepare("UPDATE fin_imports SET status = 'discarded' WHERE id = ? AND status = 'review'").run(importId)
  }

  // ---- position ----
  /** Convert to the display currency with the latest rate on/before `date`; null = no rate (never guessed). */
  /** Convert into the display currency with a recorded rate (null when no rate is recorded). */
  toDisplay(m: Money, date?: string): { minor: number; rateNote: string | null } | null {
    const to = this.displayCurrency()
    if (m.currency === to) return { minor: m.minor, rateNote: null }
    const r = this.ledger.rate(m.currency, to, date)
    if (!r) return null
    return { minor: convert(m, to, r).minor, rateNote: `${r.base}/${r.quote} ${(r.rateMicro / 1e6).toFixed(4)} on ${r.asOf} (${r.source})` }
  }

  /** Investment account value: stated balance if any, else holdings × latest quote (estimated). */
  private accountValue(a: FinAccount): { amount: number; basis: Figure['basis']; asOf: string | null; note: string | null } | null {
    if (a.balance !== null) return { amount: a.balance, basis: a.balanceSource === 'reported' ? 'confirmed' : 'manual', asOf: a.balanceAsOf, note: null }
    if (!INVESTMENT_KINDS.includes(a.kind)) return null
    const hs = this.ledger.holdings(a.id)
    if (!hs.length) return null
    let total = 0
    let oldest = null as string | null
    const rates: string[] = []
    for (const h of hs) {
      const q = this.ledger.latestQuote(h.symbol, h.exchange)
      if (!q) return null // a holding without any price: the account value is unknown, not guessed
      let v = valueMinor(q, h.quantityMicro)
      if (q.currency !== a.currency) {
        // A holding priced in another currency counts only with a dated exchange rate you recorded.
        const r = this.ledger.rate(q.currency, a.currency)
        if (!r) return null
        v = convert({ minor: v, currency: q.currency }, a.currency, r).minor
        rates.push(`${r.base}/${r.quote} ${(r.rateMicro / 1e6).toFixed(4)} on ${r.asOf}`)
      }
      total += v
      oldest = !oldest || q.asOf < oldest ? q.asOf : oldest
    }
    return { amount: total, basis: 'estimated', asOf: oldest, note: `holdings × latest prices${rates.length ? `; converted at ${[...new Set(rates)].join(', ')}` : ''}` }
  }

  netWorth(): NetWorth {
    const ccy = this.displayCurrency()
    const rows: NetWorth['accounts'] = []
    const excluded: NetWorth['excluded'] = []
    let assets = 0
    let liabilities = 0
    let cash = 0
    let investments = 0
    const bases = new Set<Figure['basis']>()
    let oldest = null as string | null
    for (const a of this.ledger.accounts()) {
      const v = this.accountValue(a)
      if (!v) {
        excluded.push({ id: a.id, name: a.name, reason: INVESTMENT_KINDS.includes(a.kind) ? (this.ledger.holdings(a.id).length ? 'a holding has no price, or no exchange rate for its currency' : 'no balance or holdings entered') : 'no balance entered' })
        rows.push({ id: a.id, name: a.name, kind: a.kind, liability: a.liability, currency: a.currency, balance: null, converted: null, basis: 'manual', asOf: null, note: null })
        continue
      }
      const conv = this.toDisplay({ minor: v.amount, currency: a.currency })
      if (!conv) {
        excluded.push({ id: a.id, name: a.name, reason: `no ${a.currency}→${ccy} exchange rate recorded` })
        rows.push({ id: a.id, name: a.name, kind: a.kind, liability: a.liability, currency: a.currency, balance: v.amount, converted: null, basis: v.basis, asOf: v.asOf, note: v.note })
        continue
      }
      rows.push({ id: a.id, name: a.name, kind: a.kind, liability: a.liability, currency: a.currency, balance: v.amount, converted: conv.minor, basis: conv.rateNote ? 'estimated' : v.basis, asOf: v.asOf, note: [v.note, conv.rateNote && `converted at ${conv.rateNote}`].filter(Boolean).join('; ') || null })
      bases.add(conv.rateNote ? 'estimated' : v.basis)
      if (v.asOf && (!oldest || v.asOf < oldest)) oldest = v.asOf
      if (a.liability) liabilities += Math.abs(conv.minor)
      else {
        assets += conv.minor
        if (CASH_KINDS.includes(a.kind)) cash += conv.minor
        if (INVESTMENT_KINDS.includes(a.kind)) investments += conv.minor
      }
    }
    const basis: Figure['basis'] = bases.size === 1 ? [...bases][0] : bases.size ? 'mixed' : 'manual'
    const fig = (amount: number): Figure => ({ amount, currency: ccy, basis, asOf: oldest })
    return { currency: ccy, assets: fig(assets), liabilities: fig(liabilities), net: fig(assets - liabilities), cash: fig(cash), investments: fig(investments), accounts: rows, excluded }
  }

  private isTransfer(t: FinTransaction): boolean {
    const c = t.categoryId ? this.ledger.categories().find((x) => x.id === t.categoryId) : null
    return c?.kind === 'transfer'
  }

  /** Income and spending for a month (display currency; other currencies converted at the day's rate, else reported as excluded). */
  month(month = monthOf(today())): MonthSummary {
    const sum = (m: string) => {
      const txs = this.ledger.transactions({ from: `${m}-01`, to: endOfMonth(m) })
      let income = 0
      let expenses = 0
      let excluded = 0
      const cats = new Map<number | null, number>()
      for (const t of txs) {
        if (this.isTransfer(t)) continue
        const acct = this.ledger.account(t.accountId)
        // Credit card payments and refunds: money into a card is a refund unless categorised as income.
        const v = this.toDisplay({ minor: t.amount, currency: t.currency }, t.date)
        if (!v) {
          excluded++
          continue
        }
        if (v.minor > 0 && !acct?.liability) income += v.minor
        else if (v.minor < 0) {
          expenses += -v.minor
          cats.set(t.categoryId, (cats.get(t.categoryId) ?? 0) + -v.minor)
        } else if (v.minor > 0 && acct?.liability) {
          expenses -= v.minor // refund on a card reduces spending
          cats.set(t.categoryId, (cats.get(t.categoryId) ?? 0) - v.minor)
        }
      }
      return { income, expenses, cats, count: txs.length, excluded }
    }
    const cur = sum(month)
    const prev = sum(prevMonth(month))
    const names = new Map(this.ledger.categories().map((c) => [c.id, c.name]))
    return {
      month,
      currency: this.displayCurrency(),
      income: cur.income,
      expenses: cur.expenses,
      net: cur.income - cur.expenses,
      byCategory: [...cur.cats.entries()].map(([id, spent]) => ({ categoryId: id, name: id ? (names.get(id) ?? '?') : 'Uncategorised', spent })).sort((a, b) => b.spent - a.spent),
      previous: prev.count ? { income: prev.income, expenses: prev.expenses } : null,
      transactions: cur.count,
      excludedOtherCurrency: cur.excluded
    }
  }

  /** Budget lines with spending so far and a straight-line projection to month end. */
  budget(month = monthOf(today())) {
    const s = this.month(month)
    const names = new Map(this.ledger.categories().map((c) => [c.id, c.name]))
    const now = today()
    const last = endOfMonth(month)
    const dim = Number(last.slice(8))
    const elapsed = month === monthOf(now) ? Number(now.slice(8)) : now > last ? dim : 0
    return this.ledger.budget(month).map((l) => {
      const spent = s.byCategory.find((c) => c.categoryId === l.categoryId)?.spent ?? 0
      const projected = elapsed ? Math.round((spent / elapsed) * dim) : 0
      return { categoryId: l.categoryId, name: names.get(l.categoryId) ?? '?', limit: l.limit, spent, remaining: l.limit - spent, used: l.limit ? spent / l.limit : null, projected, overPace: projected > l.limit }
    })
  }

  private txs(from: string): Tx[] {
    return this.ledger.transactions({ from }).map((t) => ({ id: t.id, accountId: t.accountId, date: t.date, amount: t.amount, currency: t.currency, description: t.description, merchant: t.merchant, categoryId: t.categoryId }))
  }

  /** Recurring charges (excluding ones you dismissed), with subscriptions flagged. */
  recurring(): (Recurring & { status: 'detected' | 'confirmed' })[] {
    const from = new Date(Date.now() - 400 * 86400_000).toISOString().slice(0, 10)
    const decided = this.ledger.recurringStatus()
    return detectRecurring(this.txs(from))
      .map((r) => ({ ...r, status: (decided.get(`${r.accountId}|${r.key}`) ?? 'detected') as 'detected' | 'confirmed' | 'dismissed' }))
      .filter((r): r is Recurring & { status: 'detected' | 'confirmed' } => r.status !== 'dismissed')
  }

  unusual(days = 30): Unusual[] {
    const since = new Date(Date.now() - days * 86400_000).toISOString().slice(0, 10)
    return detectUnusual(this.txs(new Date(Date.now() - 400 * 86400_000).toISOString().slice(0, 10)), since)
  }

  /** Can I afford X? Cash on hand, what is still due this month, and budget room — with every assumption stated. */
  afford(amount: number, categoryName?: string) {
    const nw = this.netWorth()
    const ccy = nw.currency
    const end = endOfMonth(monthOf(today()))
    const due = this.recurring().filter((r) => r.nextDue <= end && r.currency === ccy)
    const dueTotal = due.reduce((s, r) => s + r.amount, 0)
    const cardDebt = nw.accounts.filter((a) => a.liability && (a.kind === 'credit_card' || a.kind === 'line_of_credit')).reduce((s, a) => s + Math.abs(a.converted ?? 0), 0)
    const cat = categoryName ? this.ledger.categoryByName(categoryName) : null
    const line = cat ? this.budget().find((b) => b.categoryId === cat.id) : null
    const afterPurchase = nw.cash.amount - dueTotal - amount
    const verdict = nw.cash.amount === 0 && !nw.accounts.some((a) => a.balance !== null) ? 'unknown' : afterPurchase < 0 ? 'no' : afterPurchase - cardDebt < 0 ? 'tight' : line && line.remaining < amount ? 'over-budget' : 'yes'
    return {
      verdict,
      amount,
      currency: ccy,
      cash: nw.cash,
      dueThisMonth: { total: dueTotal, items: due.map((r) => ({ merchant: r.merchant, amount: r.amount, due: r.nextDue })) },
      cardBalances: cardDebt,
      cashAfterPurchaseAndBills: afterPurchase,
      budget: line ? { category: line.name, limit: line.limit, remaining: line.remaining } : null,
      assumptions: [
        `Cash = ${CASH_KINDS.join(', ')} accounts as last entered/synced (${nw.cash.basis}${nw.cash.asOf ? `, as of ${nw.cash.asOf.slice(0, 10)}` : ''}).`,
        'Bills still due this month are the recurring charges JARVIS detected; one-off bills it has not seen are not included.',
        'Credit card and line-of-credit balances are treated as owed now.',
        nw.excluded.length ? `Not counted: ${nw.excluded.map((e) => `${e.name} (${e.reason})`).join('; ')}.` : ''
      ].filter(Boolean)
    }
  }

  /** Daily net-worth snapshot (the history chart). */
  /**
   * Portfolio: each holding valued at its latest recorded quote (labelled with date and whether the
   * quote is delayed/manual), average cost, unrealised gain, and allocation by value. Values are
   * estimates; holdings without a quote (or whose quote/rate is missing) are listed but not valued.
   */
  portfolio(): Portfolio {
    const ccy = this.displayCurrency()
    const accounts = new Map(this.ledger.accounts(true).map((a) => [a.id, a]))
    const rows = this.ledger.holdings().map((h) => {
      const q = this.ledger.latestQuote(h.symbol, h.exchange)
      const value = q ? valueMinor(q, h.quantityMicro) : null
      const valueCcy = q?.currency ?? h.currency
      const conv = value !== null ? this.toDisplay({ minor: value, currency: valueCcy }) : null
      const avgCost = h.cost !== null && h.quantityMicro > 0 ? Math.round((h.cost * 1e6) / h.quantityMicro) : null
      const gain = value !== null && h.cost !== null && valueCcy === h.currency ? value - h.cost : null
      return {
        ...h,
        account: accounts.get(h.accountId)?.name ?? '',
        quote: q,
        value,
        valueCurrency: valueCcy,
        valueDisplay: conv?.minor ?? null,
        avgCost,
        gain,
        gainPct: gain !== null && h.cost ? gain / h.cost : null,
        note: !q ? 'no price recorded' : conv ? conv.rateNote : `no ${valueCcy}→${ccy} rate recorded`
      }
    })
    const valued = rows.filter((r) => r.valueDisplay !== null)
    const total = valued.reduce((t, r) => t + r.valueDisplay!, 0)
    const byClass = new Map<string, number>()
    for (const r of valued) byClass.set(r.assetClass, (byClass.get(r.assetClass) ?? 0) + r.valueDisplay!)
    return {
      currency: ccy,
      holdings: rows.map((r) => ({ ...r, allocation: total && r.valueDisplay !== null ? r.valueDisplay / total : null })),
      total,
      allocation: [...byClass.entries()].map(([assetClass, value]) => ({ assetClass, value, share: total ? value / total : 0 })).sort((a, b) => b.value - a.value),
      unvalued: rows.length - valued.length,
      basis: 'estimated' as const
    }
  }

  /** Report data for the last `months` months (oldest first): cash flow, budget performance, net worth. */
  report(months = 12): FinReport {
    const out: { month: string; income: number; expenses: number; net: number; transactions: number; budget: { limit: number; spent: number } | null; byCategory: MonthSummary['byCategory'] }[] = []
    const now = new Date()
    for (let i = months - 1; i >= 0; i--) {
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1))
      const ym = d.toISOString().slice(0, 7)
      const ms = this.month(ym)
      const b = this.budget(ym)
      out.push({ month: ym, income: ms.income, expenses: ms.expenses, net: ms.net, transactions: ms.transactions, budget: b.length ? { limit: b.reduce((t, x) => t + x.limit, 0), spent: b.reduce((t, x) => t + x.spent, 0) } : null, byCategory: ms.byCategory })
    }
    const first = out[0].month + '-01'
    return { currency: this.displayCurrency(), months: out, netWorth: this.ledger.snapshots(first), portfolio: this.portfolio() }
  }

  snapshot(): void {
    const nw = this.netWorth()
    this.ledger.saveSnapshot(today(), nw.currency, nw.assets.amount, nw.liabilities.amount, nw.excluded.map((e) => e.name))
  }

  /** The reporting currency (CAD by default). */
  currency(): string {
    return this.displayCurrency()
  }

  fmt(minor: number, ccy = this.displayCurrency()): string {
    return format({ minor, currency: ccy })
  }
}
