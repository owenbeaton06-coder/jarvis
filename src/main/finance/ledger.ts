// The financial ledger (SQLite, this Mac). All writes go through here and are audited.
import type { Db } from '../db/client'
import type { AccountKind, FinAccount, FinCategory, FinGoal, FinHolding, FinQuote, FinSource, FinTransaction } from '@shared/finance/types'
import { LIABILITY_KINDS } from '@shared/finance/types'
import type { FxRate } from '@shared/finance/money'
import { normaliseExchange as ex, parseTicker } from '@shared/finance/symbols'

const now = () => new Date().toISOString()
type R = Record<string, unknown>

const account = (r: R): FinAccount => ({
  id: r.id as number,
  name: r.name as string,
  kind: r.kind as AccountKind,
  currency: r.currency as string,
  institution: (r.institution as string) ?? null,
  liability: !!r.liability,
  balance: (r.balance_minor as number) ?? null,
  balanceAsOf: (r.balance_as_of as string) ?? null,
  balanceSource: r.balance_source as FinAccount['balanceSource'],
  mask: (r.mask as string) ?? null,
  source: r.source as FinSource,
  verified: !!r.verified,
  archived: !!r.archived,
  createdAt: r.created_at as string,
  updatedAt: r.updated_at as string
})
const tx = (r: R): FinTransaction => ({
  id: r.id as number,
  accountId: r.account_id as number,
  date: r.posted_at as string,
  amount: r.amount_minor as number,
  currency: r.currency as string,
  description: r.description as string,
  merchant: (r.merchant as string) ?? null,
  categoryId: (r.category_id as number) ?? null,
  status: r.status as FinTransaction['status'],
  source: r.source as FinSource,
  importId: (r.import_id as number) ?? null,
  verified: !!r.verified,
  notes: (r.notes as string) ?? null,
  createdAt: r.created_at as string,
  updatedAt: r.updated_at as string
})
const goal = (r: R): FinGoal => ({ id: r.id as number, name: r.name as string, target: r.target_minor as number, currency: r.currency as string, targetDate: (r.target_date as string) ?? null, accountId: (r.account_id as number) ?? null, saved: r.saved_minor as number, status: r.status as FinGoal['status'], createdAt: r.created_at as string, updatedAt: r.updated_at as string })
const holding = (r: R): FinHolding => ({ id: r.id as number, accountId: r.account_id as number, symbol: r.symbol as string, exchange: r.exchange as string, name: r.name as string, assetClass: r.asset_class as FinHolding['assetClass'], quantityMicro: r.quantity_micro as number, cost: (r.cost_minor as number) ?? null, currency: r.currency as string, source: r.source as FinSource, asOf: r.as_of as string, verified: !!r.verified })

const CCY = /^[A-Z]{3}$/
export class LedgerError extends Error {}

export class Ledger {
  constructor(readonly db: Db) {}
  get raw(): Db['$raw'] {
    return this.db.$raw
  }

  audit(actor: string, action: string, entity: string, entityId: number | null, detail = ''): void {
    this.raw.prepare('INSERT INTO fin_audit (at, actor, action, entity, entity_id, detail) VALUES (?, ?, ?, ?, ?, ?)').run(now(), actor, action, entity, entityId, detail.slice(0, 500))
  }
  auditLog(limit = 200): { id: number; at: string; actor: string; action: string; entity: string; entityId: number | null; detail: string }[] {
    return this.raw.prepare('SELECT id, at, actor, action, entity, entity_id AS entityId, detail FROM fin_audit ORDER BY id DESC LIMIT ?').all(limit) as never
  }

  // ---- accounts ----
  accounts(includeArchived = false): FinAccount[] {
    return (this.raw.prepare(`SELECT a.*, i.name AS institution FROM fin_accounts a LEFT JOIN fin_institutions i ON i.id = a.institution_id ${includeArchived ? '' : 'WHERE a.archived = 0'} ORDER BY a.liability, a.name`).all() as R[]).map(account)
  }
  account(id: number): FinAccount | null {
    const r = this.raw.prepare('SELECT a.*, i.name AS institution FROM fin_accounts a LEFT JOIN fin_institutions i ON i.id = a.institution_id WHERE a.id = ?').get(id) as R | undefined
    return r ? account(r) : null
  }
  private institution(name: string | null | undefined): number | null {
    if (!name?.trim()) return null
    this.raw.prepare('INSERT OR IGNORE INTO fin_institutions (name, created_at) VALUES (?, ?)').run(name.trim(), now())
    return (this.raw.prepare('SELECT id FROM fin_institutions WHERE name = ?').get(name.trim()) as { id: number }).id
  }
  createAccount(a: { name: string; kind: AccountKind; currency?: string; institution?: string | null; balance?: number | null; mask?: string | null; source?: FinSource }, actor = 'user'): FinAccount {
    const ccy = (a.currency ?? 'CAD').toUpperCase()
    if (!CCY.test(ccy)) throw new LedgerError(`Currency must be a 3-letter code (got ${a.currency}).`)
    if (!a.name.trim()) throw new LedgerError('An account needs a name.')
    // Only the last four digits of an account number are ever kept.
    const mask = a.mask ? a.mask.replace(/\D/g, '').slice(-4) || null : null
    const t = now()
    const id = Number(
      this.raw
        .prepare('INSERT INTO fin_accounts (name, kind, currency, institution_id, liability, balance_minor, balance_as_of, balance_source, mask, source, verified, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(a.name.trim(), a.kind, ccy, this.institution(a.institution), LIABILITY_KINDS.includes(a.kind) ? 1 : 0, a.balance ?? null, a.balance != null ? t : null, 'manual', mask, a.source ?? 'manual', (a.source ?? 'manual') === 'jarvis' ? 0 : 1, t, t).lastInsertRowid
    )
    this.audit(actor, 'create', 'account', id, `${a.name} (${a.kind}, ${ccy})`)
    return this.account(id)!
  }
  setBalance(id: number, balance: number, actor = 'user', source: FinAccount['balanceSource'] = 'manual'): FinAccount {
    if (!this.account(id)) throw new LedgerError(`No account #${id}.`)
    this.raw.prepare('UPDATE fin_accounts SET balance_minor = ?, balance_as_of = ?, balance_source = ?, updated_at = ? WHERE id = ?').run(balance, now(), source, now(), id)
    this.audit(actor, 'balance', 'account', id, String(balance))
    return this.account(id)!
  }
  updateAccount(id: number, p: { name?: string; kind?: AccountKind; archived?: boolean; verified?: boolean }, actor = 'user'): FinAccount {
    const a = this.account(id)
    if (!a) throw new LedgerError(`No account #${id}.`)
    const kind = p.kind ?? a.kind
    this.raw.prepare('UPDATE fin_accounts SET name = ?, kind = ?, liability = ?, archived = ?, verified = ?, updated_at = ? WHERE id = ?').run(p.name ?? a.name, kind, LIABILITY_KINDS.includes(kind) ? 1 : 0, (p.archived ?? a.archived) ? 1 : 0, (p.verified ?? a.verified) ? 1 : 0, now(), id)
    this.audit(actor, 'update', 'account', id, JSON.stringify(p))
    return this.account(id)!
  }
  deleteAccount(id: number, actor = 'user'): boolean {
    const ok = this.raw.prepare('DELETE FROM fin_accounts WHERE id = ?').run(id).changes > 0
    if (ok) this.audit(actor, 'delete', 'account', id)
    return ok
  }

  // ---- categories ----
  categories(): FinCategory[] {
    return (this.raw.prepare('SELECT * FROM fin_categories ORDER BY kind, name').all() as R[]).map((r) => ({ id: r.id as number, name: r.name as string, kind: r.kind as FinCategory['kind'], parentId: (r.parent_id as number) ?? null, system: !!r.system }))
  }
  createCategory(name: string, kind: FinCategory['kind'] = 'expense', actor = 'user'): FinCategory {
    if (!name.trim()) throw new LedgerError('A category needs a name.')
    this.raw.prepare('INSERT OR IGNORE INTO fin_categories (name, kind) VALUES (?, ?)').run(name.trim(), kind)
    const c = this.categories().find((x) => x.name === name.trim() && x.kind === kind)!
    this.audit(actor, 'create', 'category', c.id, name)
    return c
  }
  categoryByName(name: string): FinCategory | null {
    return this.categories().find((c) => c.name.toLowerCase() === name.toLowerCase()) ?? null
  }

  // ---- transactions ----
  transactions(o: { accountId?: number; from?: string; to?: string; q?: string; categoryId?: number | null; limit?: number } = {}): FinTransaction[] {
    const where: string[] = []
    const args: unknown[] = []
    if (o.accountId) (where.push('account_id = ?'), args.push(o.accountId))
    if (o.from) (where.push('posted_at >= ?'), args.push(o.from))
    if (o.to) (where.push('posted_at <= ?'), args.push(o.to))
    if (o.categoryId !== undefined) (where.push(o.categoryId === null ? 'category_id IS NULL' : 'category_id = ?'), o.categoryId !== null && args.push(o.categoryId))
    if (o.q) (where.push('(description LIKE ? OR merchant LIKE ?)'), args.push(`%${o.q}%`, `%${o.q}%`))
    return (this.raw.prepare(`SELECT * FROM fin_transactions ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY posted_at DESC, id DESC LIMIT ?`).all(...args, o.limit ?? 5000) as R[]).map(tx)
  }
  addTransaction(t: { accountId: number; date: string; amount: number; description: string; merchant?: string | null; categoryId?: number | null; notes?: string | null; source?: FinSource; dedupeKey?: string | null; importId?: number | null }, actor = 'user'): FinTransaction | null {
    const a = this.account(t.accountId)
    if (!a) throw new LedgerError(`No account #${t.accountId}.`)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(t.date)) throw new LedgerError('Dates are YYYY-MM-DD.')
    if (!Number.isSafeInteger(t.amount) || t.amount === 0) throw new LedgerError('The amount must be a non-zero whole number of cents.')
    const ts = now()
    const source = t.source ?? 'manual'
    const r = this.raw
      .prepare('INSERT OR IGNORE INTO fin_transactions (account_id, posted_at, amount_minor, currency, description, merchant, category_id, status, source, import_id, dedupe_key, verified, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(t.accountId, t.date, t.amount, a.currency, t.description.trim().slice(0, 300), t.merchant ?? null, t.categoryId ?? null, 'posted', source, t.importId ?? null, t.dedupeKey ?? null, source === 'jarvis' ? 0 : 1, t.notes ?? null, ts, ts)
    if (!r.changes) return null // idempotent: already imported
    const id = Number(r.lastInsertRowid)
    if (actor !== 'import') this.audit(actor, 'create', 'transaction', id, `${t.date} ${t.amount} ${t.description}`)
    return this.transaction(id)
  }
  transaction(id: number): FinTransaction | null {
    const r = this.raw.prepare('SELECT * FROM fin_transactions WHERE id = ?').get(id) as R | undefined
    return r ? tx(r) : null
  }
  updateTransaction(id: number, p: { categoryId?: number | null; merchant?: string | null; notes?: string | null; verified?: boolean }, actor = 'user'): FinTransaction {
    const t = this.transaction(id)
    if (!t) throw new LedgerError(`No transaction #${id}.`)
    this.raw.prepare('UPDATE fin_transactions SET category_id = ?, merchant = ?, notes = ?, verified = ?, updated_at = ? WHERE id = ?').run(p.categoryId !== undefined ? p.categoryId : t.categoryId, p.merchant !== undefined ? p.merchant : t.merchant, p.notes !== undefined ? p.notes : t.notes, (p.verified ?? t.verified) ? 1 : 0, now(), id)
    this.audit(actor, 'update', 'transaction', id, JSON.stringify(p))
    return this.transaction(id)!
  }
  deleteTransaction(id: number, actor = 'user'): boolean {
    const ok = this.raw.prepare('DELETE FROM fin_transactions WHERE id = ?').run(id).changes > 0
    if (ok) this.audit(actor, 'delete', 'transaction', id)
    return ok
  }
  byDedupeKey(accountId: number, key: string): FinTransaction | null {
    const r = this.raw.prepare('SELECT * FROM fin_transactions WHERE account_id = ? AND dedupe_key = ?').get(accountId, key) as R | undefined
    return r ? tx(r) : null
  }
  /** A transaction already in the account with the same date and amount (e.g. entered by hand before importing). */
  lookalike(accountId: number, date: string, amount: number): FinTransaction | null {
    const r = this.raw.prepare('SELECT * FROM fin_transactions WHERE account_id = ? AND posted_at = ? AND amount_minor = ? LIMIT 1').get(accountId, date, amount) as R | undefined
    return r ? tx(r) : null
  }

  // ---- FX ----
  setRate(base: string, quote: string, rateMicro: number, asOf: string, source: string, actor = 'user'): void {
    if (!CCY.test(base) || !CCY.test(quote) || base === quote) throw new LedgerError('Rates need two different 3-letter currency codes.')
    if (!Number.isSafeInteger(rateMicro) || rateMicro <= 0) throw new LedgerError('The rate must be positive.')
    this.raw.prepare('INSERT INTO fin_fx_rates (base, quote, rate_micro, as_of, source) VALUES (?, ?, ?, ?, ?) ON CONFLICT(base, quote, as_of) DO UPDATE SET rate_micro = excluded.rate_micro, source = excluded.source').run(base, quote, rateMicro, asOf, source)
    this.audit(actor, 'rate', 'fx', null, `${base}/${quote} ${rateMicro / 1e6} on ${asOf}`)
  }
  /** The most recent rate on or before `date` in either direction. */
  rate(from: string, to: string, date = '9999-12-31'): FxRate | null {
    const r = this.raw.prepare('SELECT base, quote, rate_micro AS rateMicro, as_of AS asOf, source FROM fin_fx_rates WHERE ((base = ? AND quote = ?) OR (base = ? AND quote = ?)) AND as_of <= ? ORDER BY as_of DESC LIMIT 1').get(from, to, to, from, date) as FxRate | undefined
    return r ?? null
  }

  // ---- goals ----
  goals(): FinGoal[] {
    return (this.raw.prepare("SELECT * FROM fin_goals WHERE status != 'archived' ORDER BY target_date IS NULL, target_date").all() as R[]).map(goal)
  }
  saveGoal(g: { id?: number; name: string; target: number; currency?: string; targetDate?: string | null; accountId?: number | null; saved?: number; status?: FinGoal['status'] }, actor = 'user'): FinGoal {
    if (g.target <= 0) throw new LedgerError('A goal needs a positive target.')
    const t = now()
    if (g.id) {
      this.raw.prepare('UPDATE fin_goals SET name = ?, target_minor = ?, target_date = ?, account_id = ?, saved_minor = ?, status = ?, updated_at = ? WHERE id = ?').run(g.name, g.target, g.targetDate ?? null, g.accountId ?? null, g.saved ?? 0, g.status ?? 'active', t, g.id)
      this.audit(actor, 'update', 'goal', g.id, g.name)
      return goal(this.raw.prepare('SELECT * FROM fin_goals WHERE id = ?').get(g.id) as R)
    }
    const id = Number(this.raw.prepare('INSERT INTO fin_goals (name, target_minor, currency, target_date, account_id, saved_minor, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(g.name, g.target, g.currency ?? 'CAD', g.targetDate ?? null, g.accountId ?? null, g.saved ?? 0, t, t).lastInsertRowid)
    this.audit(actor, 'create', 'goal', id, g.name)
    return goal(this.raw.prepare('SELECT * FROM fin_goals WHERE id = ?').get(id) as R)
  }
  deleteGoal(id: number, actor = 'user'): boolean {
    const ok = this.raw.prepare('DELETE FROM fin_goals WHERE id = ?').run(id).changes > 0
    if (ok) this.audit(actor, 'delete', 'goal', id)
    return ok
  }

  // ---- budgets ----
  budget(month: string): { categoryId: number; limit: number; currency: string }[] {
    return this.raw.prepare('SELECT category_id AS categoryId, limit_minor AS "limit", currency FROM fin_budget_lines WHERE month = ?').all(month) as never
  }
  setBudgetLine(month: string, categoryId: number, limit: number | null, actor = 'user'): void {
    if (!/^\d{4}-\d{2}$/.test(month)) throw new LedgerError('Months are YYYY-MM.')
    if (limit === null) this.raw.prepare('DELETE FROM fin_budget_lines WHERE month = ? AND category_id = ?').run(month, categoryId)
    else {
      if (!Number.isSafeInteger(limit) || limit < 0) throw new LedgerError('A budget limit must be zero or more.')
      this.raw.prepare('INSERT INTO fin_budget_lines (month, category_id, limit_minor) VALUES (?, ?, ?) ON CONFLICT(month, category_id) DO UPDATE SET limit_minor = excluded.limit_minor').run(month, categoryId, limit)
    }
    this.audit(actor, 'budget', 'budget_line', categoryId, `${month}: ${limit}`)
  }
  /** Copy a month's budget to another (e.g. to start a new month). */
  copyBudget(from: string, to: string, actor = 'user'): number {
    const lines = this.budget(from)
    for (const l of lines) this.setBudgetLine(to, l.categoryId, l.limit, actor)
    return lines.length
  }

  // ---- recurring decisions ----
  recurringStatus(): Map<string, string> {
    return new Map((this.raw.prepare('SELECT key, account_id AS accountId, status FROM fin_recurring').all() as { key: string; accountId: number; status: string }[]).map((r) => [`${r.accountId}|${r.key}`, r.status]))
  }
  setRecurringStatus(key: string, accountId: number, status: 'confirmed' | 'dismissed', actor = 'user'): void {
    this.raw.prepare('INSERT INTO fin_recurring (key, account_id, status, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(key, account_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at').run(key, accountId, status, now())
    this.audit(actor, status, 'recurring', accountId, key)
  }

  // ---- investments ----
  holdings(accountId?: number): FinHolding[] {
    return (this.raw.prepare(`SELECT * FROM fin_holdings ${accountId ? 'WHERE account_id = ?' : ''} ORDER BY symbol`).all(...(accountId ? [accountId] : [])) as R[]).map(holding)
  }
  holding(id: number): FinHolding | null {
    const r = this.raw.prepare('SELECT * FROM fin_holdings WHERE id = ?').get(id) as R | undefined
    return r ? holding(r) : null
  }
  /**
   * Add or edit a holding. Validated (ticker, exchange, quantity, cost, currency), refused when it would
   * duplicate a position already in the account, and written in one transaction together with a permanent
   * history entry (values before and after). Returns the row as saved.
   */
  saveHolding(h: { id?: number; accountId: number; symbol: string; exchange?: string; name?: string; assetClass?: FinHolding['assetClass']; quantityMicro: number; cost?: number | null; currency?: string; source?: FinSource }, actor = 'user'): FinHolding {
    const a = this.account(h.accountId)
    if (!a) throw new LedgerError(`No account #${h.accountId}.`)
    if (!Number.isSafeInteger(h.quantityMicro) || h.quantityMicro < 0) throw new LedgerError('Quantity must be zero or more.')
    if (h.cost != null && (!Number.isSafeInteger(h.cost) || h.cost < 0)) throw new LedgerError('Cost must be zero or more (a whole number of cents).')
    const listing = parseTicker(h.symbol, h.exchange ?? null)
    if (!listing) throw new LedgerError(`“${h.symbol}” is not a valid ticker symbol.`)
    const { symbol: sym, exchange } = listing
    const before = h.id ? this.holding(h.id) : null
    if (h.id && !before) throw new LedgerError(`No holding #${h.id} (it may have been removed).`)
    const ccy = (h.currency ?? before?.currency ?? a.currency).toUpperCase()
    if (!CCY.test(ccy)) throw new LedgerError(`Currency must be a 3-letter code (got ${h.currency}).`)
    const clash = this.raw.prepare('SELECT id FROM fin_holdings WHERE account_id = ? AND symbol = ? AND exchange = ? AND id != ?').get(h.accountId, sym, exchange, h.id ?? -1) as { id: number } | undefined
    if (clash) throw new LedgerError(`${sym}${exchange ? ` on ${exchange}` : ''} is already in ${a.name}. Edit that holding or record a trade instead of adding it twice.`)
    const t = now()
    const id = this.raw.transaction(() => {
      let id = h.id
      if (id) {
        this.raw.prepare('UPDATE fin_holdings SET account_id = ?, symbol = ?, exchange = ?, name = ?, asset_class = ?, quantity_micro = ?, cost_minor = ?, currency = ?, as_of = ?, updated_at = ? WHERE id = ?').run(h.accountId, sym, exchange, h.name ?? before!.name ?? '', h.assetClass ?? before!.assetClass ?? 'stock', h.quantityMicro, h.cost ?? null, ccy, t, t, id)
        this.audit(actor, 'update', 'holding', id, sym)
      } else {
        id = Number(
          this.raw
            .prepare('INSERT INTO fin_holdings (account_id, symbol, exchange, name, asset_class, quantity_micro, cost_minor, currency, source, as_of, verified, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
            .run(h.accountId, sym, exchange, h.name ?? '', h.assetClass ?? 'stock', h.quantityMicro, h.cost ?? null, ccy, h.source ?? 'manual', t, (h.source ?? 'manual') === 'jarvis' ? 0 : 1, t, t).lastInsertRowid
        )
        this.audit(actor, 'create', 'holding', id, sym)
      }
      this.holdingEvent(id, before ? 'edit' : 'add', before, this.holding(id), actor)
      return id
    })()
    return this.holding(id)!
  }
  deleteHolding(id: number, actor = 'user'): boolean {
    const before = this.holding(id)
    if (!before) return false
    this.raw.transaction(() => {
      this.raw.prepare('DELETE FROM fin_holdings WHERE id = ?').run(id)
      this.audit(actor, 'delete', 'holding', id)
      this.holdingEvent(id, 'remove', before, null, actor)
    })()
    return true
  }
  private holdingEvent(id: number, action: 'add' | 'edit' | 'remove', before: FinHolding | null, after: FinHolding | null, actor: string): void {
    const pick = (x: FinHolding | null) => (x ? JSON.stringify({ accountId: x.accountId, symbol: x.symbol, exchange: x.exchange, quantityMicro: x.quantityMicro, cost: x.cost, currency: x.currency, assetClass: x.assetClass }) : null)
    const ref = (after ?? before)!
    this.raw.prepare('INSERT INTO fin_holding_events (holding_id, account_id, action, symbol, exchange, before, after, actor, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(id, ref.accountId, action, ref.symbol, ref.exchange, pick(before), pick(after), actor, now())
  }
  /** The permanent history of holding changes (newest first). */
  holdingEvents(o: { holdingId?: number; limit?: number } = {}): { id: number; holdingId: number; accountId: number; action: string; symbol: string; exchange: string; before: Record<string, unknown> | null; after: Record<string, unknown> | null; actor: string; at: string }[] {
    const rows = this.raw.prepare(`SELECT * FROM fin_holding_events ${o.holdingId ? 'WHERE holding_id = ?' : ''} ORDER BY id DESC LIMIT ?`).all(...(o.holdingId ? [o.holdingId] : []), o.limit ?? 200) as R[]
    return rows.map((r) => ({ id: r.id as number, holdingId: r.holding_id as number, accountId: r.account_id as number, action: r.action as string, symbol: r.symbol as string, exchange: r.exchange as string, before: r.before ? JSON.parse(r.before as string) : null, after: r.after ? JSON.parse(r.after as string) : null, actor: r.actor as string, at: r.at as string }))
  }
  addQuote(q: FinQuote, actor = 'user'): void {
    const micro = q.priceMicro ?? q.price * 10_000
    this.raw.prepare('INSERT INTO fin_quotes (symbol, exchange, price_minor, price_micro, currency, as_of, source, delayed) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(q.symbol.toUpperCase(), ex(q.exchange), Math.round(micro / 10_000), micro, q.currency, q.asOf, q.source, q.delayed ? 1 : 0)
    this.audit(actor, 'quote', 'quote', null, `${q.symbol} ${q.price} ${q.currency} (${q.source})`)
  }
  /**
   * A quote from the market data provider: one row per symbol per day (the latest replaces earlier ones
   * that day), not audited individually — refreshes would otherwise flood the audit log.
   */
  addMarketQuote(q: FinQuote & { previousCloseMicro: number | null; freshness: string; rejected?: string | null }): void {
    const micro = q.priceMicro ?? q.price * 10_000
    const day = q.asOf.slice(0, 10)
    this.raw.transaction(() => {
      this.raw.prepare("DELETE FROM fin_quotes WHERE symbol = ? AND exchange = ? AND source = ? AND substr(as_of, 1, 10) = ?").run(q.symbol.toUpperCase(), ex(q.exchange), q.source, day)
      this.raw.prepare('INSERT INTO fin_quotes (symbol, exchange, price_minor, price_micro, currency, as_of, source, delayed, previous_close_micro, freshness, rejected) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(q.symbol.toUpperCase(), ex(q.exchange), Math.round(micro / 10_000), micro, q.currency, q.asOf, q.source, q.delayed ? 1 : 0, q.previousCloseMicro, q.freshness, q.rejected ?? null)
    })()
  }
  /** Latest usable quote from (or not from) the given sources: the user's own price vs a provider's. */
  latestQuoteFrom(symbol: string, exchange: string, sources: string[], from: boolean): FinQuote | null {
    const marks = sources.map(() => '?').join(', ')
    const r = this.raw.prepare(`SELECT symbol, exchange, price_minor AS price, coalesce(price_micro, price_minor * 10000) AS priceMicro, currency, as_of AS asOf, source, delayed FROM fin_quotes WHERE symbol = ? AND exchange = ? AND rejected IS NULL AND source ${from ? '' : 'NOT '}IN (${marks}) ORDER BY as_of DESC, id DESC LIMIT 1`).get(symbol.toUpperCase(), ex(exchange), ...sources) as (Omit<FinQuote, 'delayed'> & { delayed: number }) | undefined
    return r ? { ...r, delayed: !!r.delayed } : null
  }
  /** Mark (or clear, with null) the provider quotes of a listing as belonging to a different company. */
  setQuotesRejected(symbol: string, exchange: string, sources: string[], reason: string | null, actor = 'user'): number {
    const marks = sources.map(() => '?').join(', ')
    const n = this.raw.prepare(`UPDATE fin_quotes SET rejected = ? WHERE symbol = ? AND exchange = ? AND source IN (${marks}) AND (rejected IS NULL) = ?`).run(reason, symbol.toUpperCase(), ex(exchange), ...sources, reason === null ? 0 : 1).changes
    if (n) this.audit(actor, reason === null ? 'quote-accept' : 'quote-reject', 'quote', null, `${symbol.toUpperCase()} ${exchange}: ${reason ?? 'confirmed as the right company'}`)
    return n
  }
  /** The latest quote with the provider's previous close and freshness (when it came from the provider). */
  latestQuoteDetail(symbol: string, exchange: string): (FinQuote & { previousCloseMicro: number | null; freshness: string | null }) | null {
    const r = this.raw.prepare('SELECT symbol, exchange, price_minor AS price, coalesce(price_micro, price_minor * 10000) AS priceMicro, currency, as_of AS asOf, source, delayed, previous_close_micro AS previousCloseMicro, freshness FROM fin_quotes WHERE symbol = ? AND exchange = ? AND rejected IS NULL ORDER BY as_of DESC, id DESC LIMIT 1').get(symbol.toUpperCase(), ex(exchange)) as (Omit<FinQuote, 'delayed'> & { delayed: number; previousCloseMicro: number | null; freshness: string | null }) | undefined
    return r ? { ...r, delayed: !!r.delayed } : null
  }
  latestQuote(symbol: string, exchange: string): FinQuote | null {
    const r = this.raw.prepare('SELECT symbol, exchange, price_minor AS price, coalesce(price_micro, price_minor * 10000) AS priceMicro, currency, as_of AS asOf, source, delayed FROM fin_quotes WHERE symbol = ? AND exchange = ? AND rejected IS NULL ORDER BY as_of DESC, id DESC LIMIT 1').get(symbol.toUpperCase(), ex(exchange)) as (Omit<FinQuote, 'delayed'> & { delayed: number }) | undefined
    return r ? { ...r, delayed: !!r.delayed } : null
  }

  // ---- snapshots ----
  saveSnapshot(date: string, currency: string, assets: number, liabilities: number, unconverted: string[]): void {
    this.raw.prepare('INSERT INTO fin_snapshots (date, currency, assets_minor, liabilities_minor, net_minor, unconverted, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(date) DO UPDATE SET assets_minor = excluded.assets_minor, liabilities_minor = excluded.liabilities_minor, net_minor = excluded.net_minor, unconverted = excluded.unconverted').run(date, currency, assets, liabilities, assets - liabilities, JSON.stringify(unconverted), now())
  }
  snapshots(from = '0000-00-00'): { date: string; currency: string; assets: number; liabilities: number; net: number }[] {
    return this.raw.prepare('SELECT date, currency, assets_minor AS assets, liabilities_minor AS liabilities, net_minor AS net FROM fin_snapshots WHERE date >= ? ORDER BY date').all(from) as never
  }

  /** Everything, for export (no secrets are stored here). */
  exportAll(): Record<string, unknown[]> {
    const t = (name: string) => this.raw.prepare(`SELECT * FROM ${name}`).all()
    return { accounts: t('fin_accounts'), institutions: t('fin_institutions'), categories: t('fin_categories'), transactions: t('fin_transactions'), goals: t('fin_goals'), budgets: t('fin_budget_lines'), holdings: t('fin_holdings'), quotes: t('fin_quotes'), fxRates: t('fin_fx_rates'), snapshots: t('fin_snapshots'), recurringDecisions: t('fin_recurring'), audit: t('fin_audit') }
  }
}
