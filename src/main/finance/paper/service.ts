// TICKR PAPER TRADING LAB — the service. JARVIS runs a simulated account on its own: it monitors open
// positions (stops, targets, holding period, the assessment turning SELL REVIEW), scans a few companies
// per cycle within the market-data credit budget, records every decision (including the decision NOT to
// trade) with its thesis and evidence, fills orders with realistic costs, and reviews every closed trade.
// Strategy changes are new versions, forward-tested in a separate shadow account before promotion.
//
// Isolation: this service is given read-only market data (quotes, assessments) and has no access to the
// finance ledger, the user's holdings or any brokerage. Every table it writes is paper_*.
import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import type { Assessment, AccountState, ClosedTrade, CurveStats, Decision, DecisionDetail, EquityPoint, JournalEvent, JournalRow, LedgerRow, PaperOverview, PaperPerformance, PaperSettings, PerfStats, PriceObs, ReplayFrame, StrategyParams, StrategyVersion } from '@shared/finance/paper'
import { accountState, checkEntry, cleanSettings, curveStats, DEFAULT_SETTINGS, entrySignal, exitSignal, levels, marketOf, MICRO, positionsOf, realizedOf, reliabilityNote, session, simulateFill, STRATEGY_V1, tradeStats, trailedStop } from '@shared/finance/paper'

export interface PaperMarket {
  configured(): boolean
  /** Current quote (throws when unavailable). */
  quote(symbol: string, exchange: string): Promise<PriceObs & { name: string; currency: string; previousClose: number | null }>
  /** TickR's explainable assessment (uses market-data credits). */
  assess(symbol: string, exchange: string): Promise<Assessment>
  /** Latest stored assessment without any provider call (the lab's own first, then TickR's). */
  latest(symbol: string, exchange: string): Assessment | null
  sector(symbol: string, exchange: string): Promise<string | null>
  news?(symbol: string, exchange: string, name: string): Promise<{ title: string; url: string; source: string; publishedAt: string | null }[] | null>
  credits(): { used: number; limit: number | null }
  watchlist(): { symbol: string; exchange: string }[]
}

export interface PaperDeps {
  db: Database.Database
  market: PaperMarket
  /** Optional AI write-up of a post-trade review (from the recorded facts only). */
  complete?: (p: { system: string; prompt: string; maxTokens?: number }) => Promise<string>
  aiReady?: () => boolean
  /** Self-Improvement: file a proposal (deduplicated). */
  propose?: (p: { title: string; description: string }) => void
  notify?: (title: string, body: string) => void
  changed?: () => void
  log?: (m: string, e?: unknown) => void
  now?: () => Date
}

type Row = Record<string, unknown>
const J = <T>(v: unknown, d: T): T => {
  if (typeof v !== 'string') return d
  try {
    return JSON.parse(v) as T
  } catch {
    return d
  }
}
const dollars = (m: number | null | undefined) => (m === null || m === undefined ? '—' : `$${(m / MICRO).toFixed(2)}`)
const DAY = 86400_000

const decisionOf = (r: Row): Decision => ({
  id: r.id as string,
  accountId: r.account_id as number,
  kind: r.kind as Decision['kind'],
  symbol: r.symbol as string,
  exchange: r.exchange as string,
  company: r.company as string,
  sector: (r.sector as string | null) ?? null,
  at: r.at as string,
  marketPriceMicro: r.market_price_micro as number | null,
  entryMicro: r.entry_micro as number | null,
  targetMicro: r.target_micro as number | null,
  stopMicro: r.stop_micro as number | null,
  qtyMicro: r.qty_micro as number | null,
  thesis: r.thesis as string,
  evidence: J(r.evidence, []),
  news: J(r.news, []),
  bull: J(r.bull, []),
  bear: J(r.bear, []),
  risks: J(r.risks, []),
  holdingDays: r.holding_days as number | null,
  confidence: r.confidence as number | null,
  strategyId: r.strategy_id as string,
  strategyVersion: r.strategy_version as number,
  sources: J(r.sources, []),
  market: J(r.market, {}),
  reasons: J(r.reasons, [])
})
const eventOf = (r: Row): JournalEvent => ({ id: r.id as number, decisionId: r.decision_id as string, at: r.at as string, kind: r.kind as JournalEvent['kind'], priceMicro: r.price_micro as number | null, priceSource: r.price_source as string | null, priceAsOf: r.price_as_of as string | null, payload: J(r.payload, {}) })
const ledgerOf = (r: Row): LedgerRow & { refPriceMicro: number | null; spreadMicro: number; slippageMicro: number; priceSource: string | null; priceAsOf: string | null; estimated: string[]; orderId: number | null; note: string } => ({
  id: r.id as number,
  at: r.at as string,
  kind: r.kind as LedgerRow['kind'],
  symbol: r.symbol as string | null,
  exchange: r.exchange as string | null,
  qtyMicro: r.qty_micro as number,
  priceMicro: r.price_micro as number,
  cashMicro: r.cash_micro as number,
  feesMicro: r.fees_micro as number,
  realizedMicro: r.realized_micro as number | null,
  decisionId: r.decision_id as string | null,
  refPriceMicro: r.ref_price_micro as number | null,
  spreadMicro: r.spread_micro as number,
  slippageMicro: r.slippage_micro as number,
  priceSource: r.price_source as string | null,
  priceAsOf: r.price_as_of as string | null,
  estimated: J(r.estimated, []),
  orderId: r.order_id as number | null,
  note: r.note as string
})

export class PaperTradingService {
  private quotes = new Map<string, PriceObs & { name: string; currency: string; previousClose: number | null }>()
  private running: Promise<string> | null = null

  constructor(private d: PaperDeps) {}

  private now(): Date {
    return this.d.now?.() ?? new Date()
  }
  private iso(): string {
    return this.now().toISOString()
  }
  private kv(key: string): string | null {
    return (this.d.db.prepare('SELECT value FROM paper_kv WHERE key = ?').get(key) as { value: string } | undefined)?.value ?? null
  }
  private setKv(key: string, value: string): void {
    this.d.db.prepare('INSERT INTO paper_kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)
  }
  private changed(): void {
    this.d.changed?.()
  }

  // ---------------------------------------------------------------- settings, strategies, accounts
  settings(): PaperSettings {
    return cleanSettings({ ...DEFAULT_SETTINGS, ...J<Partial<PaperSettings>>(this.kv('settings'), {}) })
  }
  setSettings(patch: Partial<PaperSettings>): PaperSettings {
    const cur = this.settings()
    const next = cleanSettings({ ...cur, ...patch, costs: { ...cur.costs, ...(patch.costs ?? {}) }, risk: { ...cur.risk, ...(patch.risk ?? {}) } })
    this.setKv('settings', JSON.stringify(next))
    // Risk-limit changes are part of the audit trail.
    if (patch.risk || patch.costs) this.d.db.prepare('INSERT INTO paper_cycles (account_id, at, summary, detail) VALUES (0, ?, ?, ?)').run(this.iso(), 'Settings changed by you', JSON.stringify({ before: { risk: cur.risk, costs: cur.costs }, after: { risk: next.risk, costs: next.costs } }))
    this.changed()
    return next
  }

  strategies(): StrategyVersion[] {
    const rows = this.d.db.prepare('SELECT * FROM paper_strategies ORDER BY id, version').all() as Row[]
    return rows.map((r) => {
      const st = this.d.db.prepare('SELECT status FROM paper_strategy_events WHERE strategy_id = ? AND version = ? ORDER BY id DESC LIMIT 1').get(r.id, r.version) as { status: StrategyVersion['status'] } | undefined
      const acct = this.d.db.prepare("SELECT id FROM paper_accounts WHERE strategy_id = ? AND closed_at IS NULL ORDER BY id LIMIT 1").get(`${r.id}@${r.version}`) as { id: number } | undefined
      return { id: r.id as string, version: r.version as number, name: r.name as string, description: r.description as string, params: J(r.params, STRATEGY_V1), parentVersion: r.parent_version as number | null, rationale: r.rationale as string, createdBy: r.created_by as string, createdAt: r.created_at as string, status: st?.status ?? 'retired', accountId: acct?.id ?? null }
    })
  }
  active(): StrategyVersion {
    const a = this.strategies().find((s) => s.status === 'active')
    if (!a) throw new Error('No active strategy.')
    return a
  }
  private addStrategy(s: { id: string; version: number; name: string; description: string; params: StrategyParams; parent: number | null; rationale: string; by: string; status: 'active' | 'candidate' }): void {
    this.d.db.prepare('INSERT INTO paper_strategies (id, version, name, description, params, parent_version, rationale, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(s.id, s.version, s.name, s.description, JSON.stringify(s.params), s.parent, s.rationale, s.by, this.iso())
    this.d.db.prepare('INSERT INTO paper_strategy_events (strategy_id, version, at, status, actor, note) VALUES (?, ?, ?, ?, ?, ?)').run(s.id, s.version, this.iso(), s.status, s.by, s.rationale)
  }

  /** The main account and the first strategy version, created once. */
  setup(): void {
    if (!(this.d.db.prepare('SELECT count(*) AS n FROM paper_strategies').get() as { n: number }).n) this.addStrategy({ id: 'trend-quality', version: 1, name: 'Trend & quality', description: 'Long only. Enters when TickR’s explainable assessment is BUY WATCH with a strong score and at least medium confidence; stop 8% below entry, target at 2× the risk; exits on stop, target, 60 days, or the assessment turning SELL REVIEW. Stop moves to break-even halfway to the target.', params: STRATEGY_V1, parent: null, rationale: 'Initial strategy', by: 'system', status: 'active' })
    if (!this.mainAccount()) this.openAccount('JARVIS Paper Account', 'main', `trend-quality@1`, this.settings().startingCash)
  }
  mainAccount(): { id: number; name: string; startingCashMicro: number; createdAt: string } | null {
    const r = this.d.db.prepare("SELECT * FROM paper_accounts WHERE kind = 'main' AND closed_at IS NULL ORDER BY id DESC LIMIT 1").get() as Row | undefined
    return r ? { id: r.id as number, name: r.name as string, startingCashMicro: r.starting_cash_micro as number, createdAt: r.created_at as string } : null
  }
  private openAccount(name: string, kind: 'main' | 'shadow', strategyKey: string, cash: number): number {
    const id = Number(this.d.db.prepare('INSERT INTO paper_accounts (name, kind, strategy_id, currency, starting_cash_micro, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(name, kind, strategyKey, 'USD', Math.round(cash * MICRO), this.iso()).lastInsertRowid)
    this.d.db.prepare("INSERT INTO paper_ledger (account_id, at, kind, cash_micro, note) VALUES (?, ?, 'deposit', ?, ?)").run(id, this.iso(), Math.round(cash * MICRO), `${kind === 'main' ? 'Starting' : 'Forward-test'} virtual capital (simulated)`)
    return id
  }
  /** Start over with a new main account (the old one and its history are kept, closed). */
  resetAccount(startingCash?: number): number {
    const cur = this.mainAccount()
    if (cur) this.d.db.prepare('UPDATE paper_accounts SET closed_at = ? WHERE id = ?').run(this.iso(), cur.id)
    const cash = startingCash ?? this.settings().startingCash
    if (startingCash) this.setSettings({ startingCash })
    const id = this.openAccount('JARVIS Paper Account', 'main', `${this.active().id}@${this.active().version}`, cash)
    this.changed()
    return id
  }
  accounts(): { id: number; name: string; kind: string; strategyKey: string; startingCashMicro: number; createdAt: string; closedAt: string | null }[] {
    return (this.d.db.prepare('SELECT * FROM paper_accounts ORDER BY id').all() as Row[]).map((r) => ({ id: r.id as number, name: r.name as string, kind: r.kind as string, strategyKey: r.strategy_id as string, startingCashMicro: r.starting_cash_micro as number, createdAt: r.created_at as string, closedAt: r.closed_at as string | null }))
  }

  // ---------------------------------------------------------------- ledger and state
  ledger(accountId: number): ReturnType<typeof ledgerOf>[] {
    return (this.d.db.prepare('SELECT * FROM paper_ledger WHERE account_id = ? ORDER BY id').all(accountId) as Row[]).map(ledgerOf)
  }
  private mark(symbol: string, exchange: string): { priceMicro: number; asOf: string; source: string; stale: boolean } | null {
    const q = this.quotes.get(`${symbol}:${exchange}`)
    if (q) return { priceMicro: Math.round(q.price * MICRO), asOf: q.asOf, source: q.source, stale: this.now().getTime() - Date.parse(q.asOf) > 30 * 60_000 }
    const k = J<{ priceMicro: number; asOf: string; source: string } | null>(this.kv(`mark:${symbol}:${exchange}`), null)
    return k ? { ...k, stale: true } : null
  }
  state(accountId: number): AccountState & { dayChangeMicro: number | null } {
    const s = accountState(this.ledger(accountId), (sym, ex) => this.mark(sym, ex))
    const prev = this.d.db.prepare('SELECT equity_micro FROM paper_snapshots WHERE account_id = ? AND day < ? ORDER BY day DESC LIMIT 1').get(accountId, this.iso().slice(0, 10)) as { equity_micro: number } | undefined
    return { ...s, dayChangeMicro: prev ? s.equityMicro - prev.equity_micro : null }
  }

  // ---------------------------------------------------------------- quotes (shared by all accounts in a cycle)
  private async price(symbol: string, exchange: string): Promise<(PriceObs & { name: string; currency: string; previousClose: number | null }) | null> {
    const k = `${symbol}:${exchange}`
    const q0 = this.quotes.get(k)
    if (q0 && this.now().getTime() - Date.parse(q0.asOf) < 60_000) return q0
    try {
      const q = await this.d.market.quote(symbol, exchange)
      // A price stamped after "now" is never used (it would be future information).
      if (Date.parse(q.asOf) > this.now().getTime() + 1000) return null
      this.quotes.set(k, q)
      this.setKv(`mark:${k}`, JSON.stringify({ priceMicro: Math.round(q.price * MICRO), asOf: q.asOf, source: q.source }))
      return q
    } catch {
      return null
    }
  }

  /** Assess through TickR and keep the result in the lab's own records. */
  private async assess(symbol: string, exchange: string): Promise<Assessment> {
    const a = await this.d.market.assess(symbol, exchange)
    this.setKv(`assessment:${symbol}:${exchange}`, JSON.stringify({ ...a, assessedAt: this.iso() }))
    return a
  }
  private latestAssessment(symbol: string, exchange: string): (Assessment & { assessedAt?: string }) | null {
    return J<(Assessment & { assessedAt?: string }) | null>(this.kv(`assessment:${symbol}:${exchange}`), null) ?? this.d.market.latest(symbol, exchange)
  }
  /** A held position's assessment, refreshed at most once a day (within the credit budget). */
  private async heldAssessment(symbol: string, exchange: string): Promise<Assessment | null> {
    const cur = this.latestAssessment(symbol, exchange)
    const age = cur && 'assessedAt' in cur && cur.assessedAt ? this.now().getTime() - Date.parse(cur.assessedAt) : Infinity
    const c = this.d.market.credits()
    const room = c.limit === null || c.used < c.limit * (1 - this.settings().creditReservePct)
    if (age < DAY || !room) return cur
    return this.assess(symbol, exchange).catch(() => cur)
  }

  // ---------------------------------------------------------------- the journal
  private event(decisionId: string, kind: JournalEvent['kind'], payload: Record<string, unknown>, price?: { priceMicro: number; source: string; asOf: string } | null): void {
    this.d.db.prepare('INSERT INTO paper_events (decision_id, at, kind, price_micro, price_source, price_as_of, payload) VALUES (?, ?, ?, ?, ?, ?, ?)').run(decisionId, this.iso(), kind, price?.priceMicro ?? null, price?.source ?? null, price?.asOf ?? null, JSON.stringify(payload))
  }
  decision(id: string): Decision | null {
    const r = this.d.db.prepare('SELECT * FROM paper_decisions WHERE id = ?').get(id) as Row | undefined
    return r ? decisionOf(r) : null
  }
  events(decisionId: string): JournalEvent[] {
    return (this.d.db.prepare('SELECT * FROM paper_events WHERE decision_id = ? ORDER BY id').all(decisionId) as Row[]).map(eventOf)
  }
  /** The current stop/target of a position: the original, as changed by later risk events (never edited in place). */
  private currentLevels(d: Decision): { stopMicro: number; targetMicro: number } {
    let stop = d.stopMicro ?? 0
    let target = d.targetMicro ?? 0
    for (const e of this.events(d.id).filter((x) => x.kind === 'risk')) {
      if (typeof e.payload.stopMicro === 'number') stop = e.payload.stopMicro
      if (typeof e.payload.targetMicro === 'number') target = e.payload.targetMicro
    }
    return { stopMicro: stop, targetMicro: target }
  }

  private orderStatus(orderId: number): { status: string; filledMicro: number } {
    const r = this.d.db.prepare('SELECT status, filled_micro FROM paper_order_events WHERE order_id = ? ORDER BY id DESC LIMIT 1').get(orderId) as { status: string; filled_micro: number } | undefined
    return { status: r?.status ?? 'pending', filledMicro: r?.filled_micro ?? 0 }
  }
  openOrders(accountId: number): { id: number; decisionId: string; side: 'buy' | 'sell'; symbol: string; exchange: string; qtyMicro: number; filledMicro: number; status: string; createdAt: string }[] {
    return (this.d.db.prepare('SELECT * FROM paper_orders WHERE account_id = ? ORDER BY id').all(accountId) as Row[])
      .map((r) => ({ id: r.id as number, decisionId: r.decision_id as string, side: r.side as 'buy' | 'sell', symbol: r.symbol as string, exchange: r.exchange as string, qtyMicro: r.qty_micro as number, createdAt: r.created_at as string, ...this.orderStatus(r.id as number) }))
      .filter((o) => o.status === 'pending' || o.status === 'partial')
  }
  private placeOrder(accountId: number, decisionId: string, side: 'buy' | 'sell', symbol: string, exchange: string, qtyMicro: number, note: string): number {
    const id = Number(this.d.db.prepare('INSERT INTO paper_orders (account_id, decision_id, side, symbol, exchange, qty_micro, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(accountId, decisionId, side, symbol, exchange, qtyMicro, this.iso()).lastInsertRowid)
    this.d.db.prepare("INSERT INTO paper_order_events (order_id, at, status, filled_micro, note) VALUES (?, ?, 'pending', 0, ?)").run(id, this.iso(), note)
    this.event(decisionId, 'order', { orderId: id, side, qtyMicro, note })
    return id
  }

  /** Try to fill an open order now (realistic costs; partial when volume-limited). */
  private async tryFill(accountId: number, o: ReturnType<PaperTradingService['openOrders']>[number]): Promise<string | null> {
    const q = await this.price(o.symbol, o.exchange)
    const now = this.now()
    if (!q) {
      this.event(o.decisionId, 'outage', { what: `No price for ${o.symbol}: the order stays open.` })
      return `${o.symbol}: no price`
    }
    const today = now.toISOString().slice(0, 10)
    const filledToday = (this.d.db.prepare("SELECT coalesce(sum(qty_micro), 0) AS n FROM paper_ledger WHERE order_id = ? AND substr(at, 1, 10) = ?").get(o.id, today) as { n: number }).n
    const remaining = o.qtyMicro - o.filledMicro
    const f = simulateFill({ side: o.side, qtyMicro: remaining, exchange: o.exchange, at: now, price: q, costs: this.settings().costs, alreadyFilledTodayMicro: filledToday })
    if (!f.ok) return f.reason
    const gross = Math.round((f.priceMicro * f.qtyMicro) / MICRO)
    let cash: number
    let realized: number | null = null
    if (o.side === 'buy') cash = -(gross + f.feesMicro)
    else {
      const pos = positionsOf(this.ledger(accountId)).get(`${o.symbol}:${o.exchange}`)
      if (!pos || pos.qtyMicro < f.qtyMicro) {
        this.d.db.prepare("INSERT INTO paper_order_events (order_id, at, status, filled_micro, note) VALUES (?, ?, 'rejected', ?, ?)").run(o.id, this.iso(), o.filledMicro, 'Not enough shares held')
        return 'not enough shares'
      }
      cash = gross - f.feesMicro
      realized = realizedOf(pos, f.qtyMicro, cash)
    }
    this.d.db.prepare('INSERT INTO paper_ledger (account_id, at, kind, symbol, exchange, qty_micro, price_micro, ref_price_micro, cash_micro, fees_micro, spread_micro, slippage_micro, realized_micro, order_id, decision_id, price_source, price_as_of, estimated, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(accountId, this.iso(), o.side, o.symbol, o.exchange, f.qtyMicro, f.priceMicro, f.refPriceMicro, cash, f.feesMicro, f.spreadMicro, f.slippageMicro, realized, o.id, o.decisionId, q.source, q.asOf, JSON.stringify(f.estimated), 'Simulated fill')
    const filled = o.filledMicro + f.qtyMicro
    const done = filled >= o.qtyMicro
    this.d.db.prepare('INSERT INTO paper_order_events (order_id, at, status, filled_micro, note) VALUES (?, ?, ?, ?, ?)').run(o.id, this.iso(), done ? 'filled' : 'partial', filled, f.partial ? 'Volume-limited partial fill' : '')
    this.event(o.decisionId, 'fill', { orderId: o.id, side: o.side, qtyMicro: f.qtyMicro, filledMicro: filled, orderQtyMicro: o.qtyMicro, partial: !done, feesMicro: f.feesMicro, spreadMicro: f.spreadMicro, slippageMicro: f.slippageMicro, realizedMicro: realized, estimated: f.estimated }, { priceMicro: f.priceMicro, source: q.source, asOf: q.asOf })
    if (o.side === 'sell' && done) await this.closeReview(accountId, o.decisionId)
    return null
  }

  // ---------------------------------------------------------------- the autonomous cycle
  /** One cycle for every live account: fills, monitoring, exits, scanning, snapshots. Concurrent calls share one run. */
  cycle(o: { force?: boolean } = {}): Promise<string> {
    this.running ??= this.runCycle(o).finally(() => (this.running = null))
    return this.running
  }

  private async runCycle(o: { force?: boolean }): Promise<string> {
    const s = this.settings()
    if (!s.enabled) return 'Paper trading is switched off.'
    if (!this.d.market.configured()) return 'No market data source: connect Twelve Data in TickR.'
    this.setup()
    const now = this.now()
    const sess = session(now, 'US')
    const notes: string[] = []
    const main = this.mainAccount()!
    const candidates = this.strategies().filter((x) => x.status === 'candidate' && x.accountId)
    const books = [{ accountId: main.id, strategy: this.active() }, ...candidates.map((c) => ({ accountId: c.accountId!, strategy: c }))]
    if (!sess.open && !o.force) {
      for (const b of books) await this.snapshot(b.accountId)
      return `No trading: ${sess.reason}.`
    }
    // 1. Pending orders, 2. open positions.
    for (const b of books) {
      for (const ord of this.openOrders(b.accountId)) {
        const why = await this.tryFill(b.accountId, ord)
        if (why) notes.push(`order #${ord.id} ${ord.symbol}: ${why}`)
      }
      notes.push(...(await this.monitor(b.accountId, b.strategy)))
    }
    // 3. Scan within the credit budget (every account sees the same assessments — no extra credits).
    const c = this.d.market.credits()
    const budgetLeft = c.limit === null ? Infinity : c.limit * (1 - s.creditReservePct) - c.used
    const n = Math.min(s.scanPerCycle, budgetLeft === Infinity ? s.scanPerCycle : Math.floor(budgetLeft / 4))
    if (n <= 0) notes.push(`scan skipped: market-data credits reserved (${c.used}/${c.limit} used today)`)
    else {
      const held = new Set(books.flatMap((b) => [...positionsOf(this.ledger(b.accountId)).values()].filter((p) => p.qtyMicro > 0).map((p) => `${p.symbol}:${p.exchange}`)))
      const pool = [...new Map([...this.d.market.watchlist(), ...s.universe.map((u) => ({ symbol: u.split(':')[0], exchange: u.split(':')[1] ?? '' }))].filter((x) => marketOf(x.exchange) === 'US').map((x) => [`${x.symbol}:${x.exchange}`, x])).values()]
      let ptr = Number(this.kv('scanPointer') ?? 0)
      const picked: { symbol: string; exchange: string }[] = []
      for (let i = 0; i < pool.length && picked.length < n; i++) {
        const x = pool[(ptr + i) % pool.length]
        if (!held.has(`${x.symbol}:${x.exchange}`)) picked.push(x)
      }
      ptr = (ptr + Math.max(1, picked.length)) % Math.max(1, pool.length)
      this.setKv('scanPointer', String(ptr))
      for (const x of picked) {
        let a: Assessment
        try {
          a = await this.assess(x.symbol, x.exchange)
        } catch (e) {
          notes.push(`${x.symbol}: assessment unavailable (${e instanceof Error ? e.message : String(e)})`)
          continue
        }
        for (const b of books) notes.push(await this.consider(b.accountId, b.strategy, a))
      }
    }
    const summary = `${sess.open ? 'Market open' : 'Forced cycle'} · ${notes.filter(Boolean).length} note(s)`
    this.d.db.prepare('INSERT INTO paper_cycles (account_id, at, summary, detail) VALUES (?, ?, ?, ?)').run(main.id, this.iso(), summary, JSON.stringify({ notes: notes.filter(Boolean).slice(0, 60) }))
    this.changed()
    return `${summary}: ${notes.filter(Boolean).slice(0, 6).join('; ')}`
  }

  /** Watch every open position: mark, trail the stop, record daily updates, exit when the rules say so. */
  /** A simulated trade the user places themselves. Recorded once with its thesis and never rewritten. */
  async manualEntry(o: { symbol: string; exchange: string; shares: number; target: number; stop: number; thesis: string }): Promise<string> {
    this.setup()
    const account = this.mainAccount()
    if (!account) throw new Error('No paper account yet.')
    const symbol = o.symbol.trim().toUpperCase()
    const exchange = o.exchange.trim().toUpperCase()
    if (!Number.isInteger(o.shares) || o.shares <= 0) throw new Error('Enter whole shares.')
    if (o.thesis.trim().length < 10) throw new Error('Write down why (at least a sentence).')
    if (positionsOf(this.ledger(account.id)).get(`${symbol}:${exchange}`)?.qtyMicro) throw new Error(`You already hold ${symbol} in the lab. Close it first.`)
    if (this.openOrders(account.id).some((x) => x.symbol === symbol && x.exchange === exchange)) throw new Error(`There is already an open order for ${symbol}.`)
    const q = await this.price(symbol, exchange)
    if (!q) throw new Error(`No current price for ${symbol}, so nothing was traded.`)
    const entry = Math.round(q.price * MICRO)
    const stop = Math.round(o.stop * MICRO), target = Math.round(o.target * MICRO)
    if (!(stop > 0 && stop < entry && target > entry)) throw new Error(`The stop must be below and the target above the current price (${q.price.toFixed(2)}).`)
    if (entry * o.shares > this.state(account.id).cashMicro) throw new Error('Not enough virtual cash.')
    const a = this.latestAssessment(symbol, exchange)
    const id = randomUUID()
    this.d.db
      .prepare("INSERT INTO paper_decisions (id, account_id, kind, symbol, exchange, company, at, market_price_micro, entry_micro, target_micro, stop_micro, qty_micro, thesis, evidence, bull, bear, risks, strategy_id, strategy_version, sources, market, reasons) VALUES (?, ?, 'entry', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual', 0, ?, ?, ?)")
      .run(id, account.id, symbol, exchange, q.name, this.iso(), entry, entry, target, stop, o.shares * MICRO, o.thesis.trim().slice(0, 2000), JSON.stringify(a?.factors.slice(0, 12) ?? []), JSON.stringify(a?.bull.slice(0, 4) ?? []), JSON.stringify(a?.bear.slice(0, 4) ?? []), JSON.stringify(a?.risks.slice(0, 4) ?? []), JSON.stringify([{ what: 'price', source: q.source, asOf: q.asOf }]), JSON.stringify({ manual: true, classification: a?.classification ?? null }), JSON.stringify(['Placed by you']))
    this.placeOrder(account.id, id, 'buy', symbol, exchange, o.shares * MICRO, 'Your entry')
    const order = this.openOrders(account.id).find((x) => x.decisionId === id)
    const why = order ? await this.tryFill(account.id, order) : null
    this.changed()
    return why ? `Order placed, not filled yet: ${why}` : `Bought ${o.shares} ${symbol} (simulated).`
  }

  async manualExit(decisionId: string): Promise<string> {
    const d = this.decision(decisionId)
    if (!d) throw new Error('No such position.')
    const pos = positionsOf(this.ledger(d.accountId)).get(`${d.symbol}:${d.exchange}`)
    if (!pos?.qtyMicro || pos.decisionId !== decisionId) throw new Error('That position is already closed.')
    if (this.openOrders(d.accountId).some((o) => o.decisionId === decisionId && o.side === 'sell')) throw new Error('A sell order is already open.')
    this.event(decisionId, 'exit-signal', { reason: 'Closed by you' })
    this.placeOrder(d.accountId, decisionId, 'sell', d.symbol, d.exchange, pos.qtyMicro, 'Closed by you')
    const order = this.openOrders(d.accountId).find((o) => o.decisionId === decisionId && o.side === 'sell')
    const why = order ? await this.tryFill(d.accountId, order) : null
    this.changed()
    return why ? `Sell order placed, not filled yet: ${why}` : `Sold ${d.symbol} (simulated).`
  }

  private async monitor(accountId: number, strategy: StrategyVersion): Promise<string[]> {
    const notes: string[] = []
    const pending = new Set(this.openOrders(accountId).filter((o) => o.side === 'sell').map((o) => o.decisionId))
    for (const p of positionsOf(this.ledger(accountId)).values()) {
      if (p.qtyMicro <= 0 || !p.decisionId || pending.has(p.decisionId)) continue
      const d = this.decision(p.decisionId)
      if (!d) continue
      const q = await this.price(p.symbol, p.exchange)
      if (!q) {
        const today = this.iso().slice(0, 10)
        if (!this.events(d.id).some((e) => e.kind === 'outage' && e.at.startsWith(today))) this.event(d.id, 'outage', { what: `No price for ${p.symbol}: the position is valued at its last known price (stale) and no exit can be executed until data returns.` })
        notes.push(`${p.symbol}: no price (outage)`)
        continue
      }
      const mark = Math.round(q.price * MICRO)
      const px = { priceMicro: mark, source: q.source, asOf: q.asOf }
      const lv = this.currentLevels(d)
      const params = J<StrategyParams>(JSON.stringify(this.strategies().find((x) => x.id === d.strategyId && x.version === d.strategyVersion)?.params ?? strategy.params), STRATEGY_V1)
      const newStop = trailedStop({ entryMicro: p.avgMicro, stopMicro: lv.stopMicro, targetMicro: lv.targetMicro, markMicro: mark, p: params })
      if (newStop > lv.stopMicro) {
        this.event(d.id, 'risk', { stopMicro: newStop, previousStopMicro: lv.stopMicro, reason: `Price reached ${Math.round(params.breakEvenAt * 100)}% of the way to the target: stop raised to break-even (rule of strategy v${d.strategyVersion})` }, px)
        lv.stopMicro = newStop
      }
      // One "during the trade" update per day: price, P/L, what changed.
      const today = this.iso().slice(0, 10)
      const evs = this.events(d.id)
      const marks = evs.filter((e) => e.priceMicro).map((e) => e.priceMicro!)
      const latest = await this.heldAssessment(p.symbol, p.exchange)
      if (!evs.some((e) => e.kind === 'update' && e.at.startsWith(today))) {
        const changed = latest && latest.asOf && latest.asOf > d.at && latest.classification !== (d.market.classification as string | undefined) ? `TickR assessment now ${latest.classification.replace('-', ' ').toUpperCase()} (score ${latest.score}), was ${String(d.market.classification ?? '?')}` : null
        this.event(d.id, 'update', { markMicro: mark, unrealizedMicro: Math.round((mark * p.qtyMicro) / MICRO) - p.costMicro, maxMicro: Math.max(mark, ...marks), minMicro: Math.min(mark, ...marks), stopMicro: lv.stopMicro, targetMicro: lv.targetMicro, assessmentChange: changed, thesisStatus: changed ? 'changed — see assessment' : 'unchanged' }, px)
      }
      // Your own trades close only at your stop or target, never on the strategy's other rules.
      const manual = d.strategyId === 'manual'
      const x = exitSignal({ markMicro: mark, stopMicro: lv.stopMicro, targetMicro: lv.targetMicro, openedAt: manual ? this.iso() : p.openedAt, at: this.now(), assessment: manual ? null : latest, p: params })
      if (x.exit) {
        this.event(d.id, 'exit-signal', { reason: x.reason }, px)
        this.placeOrder(accountId, d.id, 'sell', p.symbol, p.exchange, p.qtyMicro, x.reason)
        const o = this.openOrders(accountId).find((oo) => oo.decisionId === d.id && oo.side === 'sell')
        if (o) {
          const why = await this.tryFill(accountId, o)
          if (why) notes.push(`${p.symbol} exit pending: ${why}`)
        }
        notes.push(`${p.symbol}: exit — ${x.reason}`)
      }
    }
    return notes
  }

  /** Decide on one assessed company for one account: an entry (with thesis, evidence and a simulated order) or a recorded no-trade. */
  private async consider(accountId: number, strategy: StrategyVersion, a: Assessment): Promise<string> {
    const sig = entrySignal(a, strategy.params)
    const q = await this.price(a.symbol, a.exchange)
    const today = this.iso().slice(0, 10)
    const already = this.d.db.prepare("SELECT 1 FROM paper_decisions WHERE account_id = ? AND symbol = ? AND exchange = ? AND substr(at, 1, 10) = ?").get(accountId, a.symbol, a.exchange, today)
    if (already) return ''
    const st = this.state(accountId)
    const base = { accountId, a, strategy, q }
    const cooldown = strategy.params.cooldownDays ?? 5
    const recent = this.closedTrades(accountId).filter((t) => t.symbol === a.symbol && this.now().getTime() - Date.parse(t.closedAt) < cooldown * DAY)
    if (recent.length) sig.reasons.push(`✗ closed a position in ${a.symbol} on ${recent[recent.length - 1].closedAt.slice(0, 10)}; waiting ${cooldown} days before re-entering`)
    if (!sig.enter || !q || recent.length) return this.noTrade({ ...base, reasons: q ? sig.reasons : [...sig.reasons, '✗ no current price'] })
    const sector = (await this.d.market.sector(a.symbol, a.exchange).catch(() => null)) ?? null
    const entry = Math.round(q.price * MICRO)
    const { stopMicro, targetMicro } = levels(entry, strategy.params)
    const sectorMicro = st.positions.filter((p) => (this.decision(p.decisionId ?? '')?.sector ?? null) === sector).reduce((n, p) => n + p.valueMicro, 0)
    const peak = Math.max(st.equityMicro, ...(this.d.db.prepare('SELECT equity_micro FROM paper_snapshots WHERE account_id = ?').all(accountId) as { equity_micro: number }[]).map((r) => r.equity_micro))
    const risk = checkEntry({ equityMicro: st.equityMicro, cashMicro: st.cashMicro, positionsMicro: st.positionsMicro, sectorMicro, peakEquityMicro: peak, openPositions: st.positions.length, priceMicro: entry, stopMicro, feeGuessMicro: 5 * MICRO, limits: this.settings().risk })
    const reasons = [...sig.reasons, ...risk.checks.map((c) => `${c.ok ? '✓' : '✗'} ${c.rule}: ${c.detail}`)]
    if (!risk.ok) return this.noTrade({ ...base, reasons })
    const news = this.d.market.news ? ((await this.d.market.news(a.symbol, a.exchange, a.name).catch(() => null)) ?? []) : []
    const id = randomUUID()
    const expected = (targetMicro - entry) / entry
    this.d.db
      .prepare('INSERT INTO paper_decisions (id, account_id, kind, symbol, exchange, company, sector, at, market_price_micro, entry_micro, target_micro, stop_micro, qty_micro, thesis, evidence, news, bull, bear, risks, holding_days, confidence, strategy_id, strategy_version, sources, market, reasons) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(
        id,
        accountId,
        'entry',
        a.symbol,
        a.exchange,
        a.name,
        sector,
        this.iso(),
        entry,
        entry,
        targetMicro,
        stopMicro,
        risk.qtyMicro,
        `${a.name} (${a.symbol}) meets strategy ${strategy.name} v${strategy.version}: ${a.reasons.slice(0, 3).join('; ') || 'assessment criteria met'}. Expected: +${(expected * 100).toFixed(1)}% to the target within ${strategy.params.maxHoldingDays} days, with a stop at −${(strategy.params.stopPct * 100).toFixed(0)}%.`,
        JSON.stringify(a.factors.slice(0, 16)),
        JSON.stringify(news.slice(0, 5)),
        JSON.stringify(a.bull.slice(0, 6)),
        JSON.stringify(a.bear.slice(0, 6)),
        JSON.stringify([...a.risks.slice(0, 6), ...(a.notConsidered.length ? [`Not considered: ${a.notConsidered.slice(0, 4).join('; ')}`] : [])]),
        strategy.params.maxHoldingDays,
        { low: 0.4, medium: 0.6, high: 0.75 }[a.confidence],
        strategy.id,
        strategy.version,
        JSON.stringify([
          { what: 'price', source: q.source, asOf: q.asOf },
          { what: 'assessment', source: 'TickR (Twelve Data inputs)', asOf: a.asOf },
          ...(news.length ? [{ what: 'news', source: 'Tavily news search', asOf: this.iso() }] : [{ what: 'news', source: this.d.market.news ? 'none found' : 'no news source configured', asOf: null }])
        ]),
        JSON.stringify({ classification: a.classification, score: a.score, confidence: a.confidence, session: session(this.now(), 'US').reason, regime: await this.regime() }),
        JSON.stringify(reasons)
      )
    this.placeOrder(accountId, id, 'buy', a.symbol, a.exchange, risk.qtyMicro, 'Entry')
    const o = this.openOrders(accountId).find((x) => x.decisionId === id)
    if (o) {
      const why = await this.tryFill(accountId, o)
      if (why) return `${a.symbol}: entry decided, order open (${why})`
    }
    if (accountId === this.mainAccount()?.id) this.d.notify?.('Paper trade (simulated)', `JARVIS opened a simulated position in ${a.symbol} — ${strategy.name} v${strategy.version}.`)
    return `${a.symbol}: simulated entry (${risk.qtyMicro / MICRO} shares)`
  }

  private noTrade(o: { accountId: number; a: Assessment; strategy: StrategyVersion; q: PriceObs | null; reasons: string[] }): string {
    const id = randomUUID()
    this.d.db
      .prepare("INSERT INTO paper_decisions (id, account_id, kind, symbol, exchange, company, at, market_price_micro, thesis, evidence, bull, bear, risks, strategy_id, strategy_version, sources, market, reasons) VALUES (?, ?, 'no-trade', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(id, o.accountId, o.a.symbol, o.a.exchange, o.a.name, this.iso(), o.q ? Math.round(o.q.price * MICRO) : null, `No trade: ${o.reasons.filter((r) => r.startsWith('✗')).map((r) => r.slice(2)).join('; ') || 'criteria not met'}.`, JSON.stringify(o.a.factors.slice(0, 12)), JSON.stringify(o.a.bull.slice(0, 4)), JSON.stringify(o.a.bear.slice(0, 4)), JSON.stringify(o.a.risks.slice(0, 4)), o.strategy.id, o.strategy.version, JSON.stringify([{ what: 'price', source: o.q?.source ?? 'unavailable', asOf: o.q?.asOf ?? null }, { what: 'assessment', source: 'TickR', asOf: o.a.asOf }]), JSON.stringify({ classification: o.a.classification, score: o.a.score, confidence: o.a.confidence }), JSON.stringify(o.reasons))
    return `${o.a.symbol}: no trade`
  }

  /** Benchmark trend (price vs its 50-day level isn't available cheaply; uses the last two snapshots' benchmark). */
  private async regime(): Promise<'rising' | 'falling' | 'unknown'> {
    const rows = this.d.db.prepare('SELECT benchmark_micro FROM paper_snapshots WHERE benchmark_micro IS NOT NULL ORDER BY day DESC LIMIT 20').all() as { benchmark_micro: number }[]
    if (rows.length < 5) return 'unknown'
    return rows[0].benchmark_micro >= rows[rows.length - 1].benchmark_micro ? 'rising' : 'falling'
  }

  /** One end-of-day snapshot per account (equity and the benchmark), after the close. */
  async snapshot(accountId: number): Promise<void> {
    const now = this.now()
    const day = now.toISOString().slice(0, 10)
    const sess = session(now, 'US')
    if (this.d.db.prepare('SELECT 1 FROM paper_snapshots WHERE account_id = ? AND day = ?').get(accountId, day)) return
    // Only after the session closed (or on a non-trading day for the very first snapshot).
    const first = !this.d.db.prepare('SELECT 1 FROM paper_snapshots WHERE account_id = ?').get(accountId)
    if (sess.open || (!first && sess.reason.startsWith('Before'))) return
    if (!first && (sess.reason === 'Weekend' || sess.reason.includes('closed:'))) return
    const st = this.state(accountId)
    const b = await this.price(this.settings().benchmark, '')
    this.d.db.prepare('INSERT INTO paper_snapshots (account_id, day, at, cash_micro, positions_micro, equity_micro, benchmark_symbol, benchmark_micro, stale) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(accountId, day, this.iso(), st.cashMicro, st.positionsMicro, st.equityMicro, this.settings().benchmark, b ? Math.round(b.price * MICRO) : null, st.positions.some((p) => p.stale) ? 1 : 0)
  }

  // ---------------------------------------------------------------- after the trade
  /** The closed trade's facts (from the ledger and journal only). */
  closedTrade(decisionId: string): ClosedTrade | null {
    const d = this.decision(decisionId)
    if (!d || d.kind !== 'entry') return null
    const rows = this.ledger(d.accountId).filter((r) => r.decisionId === decisionId)
    const buys = rows.filter((r) => r.kind === 'buy')
    const sells = rows.filter((r) => r.kind === 'sell')
    const bq = buys.reduce((a, r) => a + r.qtyMicro, 0)
    const sq = sells.reduce((a, r) => a + r.qtyMicro, 0)
    if (!bq || sq < bq) return null
    const cost = -buys.reduce((a, r) => a + r.cashMicro, 0)
    const pnl = sells.reduce((a, r) => a + (r.realizedMicro ?? 0), 0)
    const evs = this.events(decisionId)
    const exit = [...evs].reverse().find((e) => e.kind === 'exit-signal')
    const reason = String(exit?.payload.reason ?? 'closed')
    return { decisionId, symbol: d.symbol, sector: d.sector, strategy: `${d.strategyId}@${d.strategyVersion}`, openedAt: buys[0].at, closedAt: sells[sells.length - 1].at, costMicro: cost, pnlMicro: pnl, ret: cost ? pnl / cost : 0, expectedRet: d.entryMicro && d.targetMicro ? (d.targetMicro - d.entryMicro) / d.entryMicro : null, exitReason: reason, directionCorrect: pnl > 0, hitTarget: reason.startsWith('Target'), hitStop: reason.startsWith('Stop'), regime: (d.market.regime as ClosedTrade['regime']) ?? 'unknown' }
  }

  /** The post-trade review: measured facts first, then (optionally) an AI write-up of those facts, labelled. */
  private async closeReview(accountId: number, decisionId: string): Promise<void> {
    const t = this.closedTrade(decisionId)
    const d = this.decision(decisionId)
    if (!t || !d) return
    const evs = this.events(decisionId)
    const marks = evs.filter((e) => e.priceMicro).map((e) => e.priceMicro!)
    const buys = this.ledger(accountId).filter((r) => r.decisionId === decisionId && r.kind === 'buy')
    const sells = this.ledger(accountId).filter((r) => r.decisionId === decisionId && r.kind === 'sell')
    const entry = Math.round(buys.reduce((a, r) => a + r.priceMicro * (r.qtyMicro / MICRO), 0) / (buys.reduce((a, r) => a + r.qtyMicro, 0) / MICRO))
    const exitPx = Math.round(sells.reduce((a, r) => a + r.priceMicro * (r.qtyMicro / MICRO), 0) / (sells.reduce((a, r) => a + r.qtyMicro, 0) / MICRO))
    const hi = Math.max(entry, exitPx, ...marks)
    const lo = Math.min(entry, exitPx, ...marks)
    const fees = [...buys, ...sells].reduce((a, r) => a + r.feesMicro, 0)
    const friction = [...buys, ...sells].reduce((a, r) => a + r.spreadMicro + r.slippageMicro, 0)
    const plannedLoss = d.stopMicro && d.qtyMicro ? ((entry - d.stopMicro) * d.qtyMicro) / MICRO : null
    const lessons: string[] = []
    const errors: string[] = []
    const mae = (entry - lo) / entry
    const mfe = (hi - entry) / entry
    const giveBack = hi > entry ? (hi - exitPx) / (hi - entry) : 0
    if (t.hitStop && mfe < 0.01) errors.push('The price never moved meaningfully in the thesis’s favour: the entry signal may have been late or wrong.')
    if (t.hitStop && mfe > 0.04) lessons.push(`It was up ${(mfe * 100).toFixed(1)}% before stopping out: a profit-protecting rule might have kept some of it.`)
    if (giveBack > 0.5 && t.pnlMicro > 0) lessons.push(`It gave back ${(giveBack * 100).toFixed(0)}% of its best gain before exiting.`)
    if (plannedLoss !== null && t.pnlMicro < 0 && -t.pnlMicro > plannedLoss * 1.25) errors.push(`The loss (${dollars(-t.pnlMicro)}) exceeded the planned risk (${dollars(plannedLoss)}) by more than 25% — gaps or slippage beyond the stop.`)
    if (t.exitReason.includes('Holding period')) lessons.push('Neither stop nor target was reached within the holding period: the expected move was too ambitious for the timeframe.')
    if (t.exitReason.includes('SELL REVIEW')) lessons.push('The assessment reversed during the trade; the original evidence did not hold.')
    const review = {
      thesisSupported: t.pnlMicro > 0 && !t.hitStop,
      outcome: t.pnlMicro > 0 ? 'win' : 'loss',
      returnPct: t.ret,
      expectedPct: t.expectedRet,
      difference: t.expectedRet === null ? null : t.ret - t.expectedRet,
      exitReason: t.exitReason,
      entryTiming: `Worst point ${(mae * 100).toFixed(1)}% below entry${d.stopMicro ? ` (stop allowed ${(((entry - d.stopMicro) / entry) * 100).toFixed(1)}%)` : ''}.`,
      exitTiming: hi > entry ? `Best point +${(mfe * 100).toFixed(1)}%; exited at ${(((exitPx - entry) / entry) * 100).toFixed(1)}%.` : 'It never traded above the entry.',
      riskManagement: plannedLoss === null ? 'No planned risk recorded.' : t.pnlMicro >= 0 ? `Planned risk ${dollars(plannedLoss)}; not used.` : `Lost ${dollars(-t.pnlMicro)} of a planned ${dollars(plannedLoss)}.`,
      feesMicro: fees,
      frictionMicro: friction,
      errors,
      lessons,
      successful: t.pnlMicro > 0 ? ['The entry criteria identified a move in the expected direction.'] : [],
      narrative: null as string | null,
      narrativeBy: null as string | null
    }
    if (this.settings().aiReviews && this.d.complete && this.d.aiReady?.()) {
      try {
        review.narrative = (await this.d.complete({ system: 'You review a SIMULATED trade from the recorded facts only. In 4–6 sentences: was the thesis supported, what went right, what assumption was wrong, and one concrete improvement. Never invent prices or news. Never give investment advice.', prompt: JSON.stringify({ thesis: d.thesis, bull: d.bull, bear: d.bear, risks: d.risks, review, trade: t }), maxTokens: 400 })).trim().slice(0, 2000)
        review.narrativeBy = 'AI-written from the recorded facts'
      } catch {
        /* the measured review stands on its own */
      }
    }
    this.event(decisionId, 'close', { realizedMicro: t.pnlMicro, returnPct: t.ret, exitReason: t.exitReason, feesMicro: fees, frictionMicro: friction }, { priceMicro: exitPx, source: sells[sells.length - 1].priceSource ?? 'simulated fill', asOf: sells[sells.length - 1].priceAsOf ?? this.iso() })
    this.event(decisionId, 'review', review)
    this.d.notify?.(`Paper trade closed (simulated): ${t.symbol}`, `${t.pnlMicro >= 0 ? '+' : '−'}${dollars(Math.abs(t.pnlMicro))} (${(t.ret * 100).toFixed(1)}%) — ${t.exitReason}`)
    this.improve()
  }

  // ---------------------------------------------------------------- self-improvement (versioned, forward-tested)
  /** After closes: if a measured weakness is clear, propose a new strategy version and forward-test it in a shadow account. */
  improve(): StrategyVersion | null {
    const active = this.active()
    if (this.strategies().some((s) => s.status === 'candidate' && s.id === active.id)) return null
    const trades = this.closedTrades().filter((t) => t.strategy === `${active.id}@${active.version}`)
    if (trades.length < 8) return null
    const stops = trades.filter((t) => t.hitStop).length / trades.length
    const timeouts = trades.filter((t) => t.exitReason.includes('Holding period')).length / trades.length
    const p = { ...active.params }
    const why: string[] = []
    if (stops > 0.5) {
      p.stopPct = Math.min(0.15, +(p.stopPct * 1.25).toFixed(3))
      p.minScore = Math.min(80, p.minScore + 5)
      why.push(`${Math.round(stops * 100)}% of ${trades.length} trades hit the stop: widen the stop to ${(p.stopPct * 100).toFixed(1)}% and require a score of ${p.minScore}.`)
    }
    if (timeouts > 0.4) {
      p.rewardRisk = Math.max(1.2, +(p.rewardRisk - 0.5).toFixed(2))
      why.push(`${Math.round(timeouts * 100)}% ran out of time: lower the target to ${p.rewardRisk}× the risk.`)
    }
    if (!why.length) return null
    const version = Math.max(...this.strategies().filter((s) => s.id === active.id).map((s) => s.version)) + 1
    this.addStrategy({ id: active.id, version, name: active.name, description: active.description, params: p, parent: active.version, rationale: why.join(' '), by: 'jarvis', status: 'candidate' })
    this.openAccount(`Forward test: ${active.name} v${version}`, 'shadow', `${active.id}@${version}`, this.settings().startingCash)
    this.d.propose?.({ title: `Paper trading: forward-test ${active.name} v${version}`, description: `${why.join(' ')} The new version trades in a separate simulated account on the same opportunities; it can be promoted after at least 10 completed forward-test trades if it does better. The original version and its history are kept unchanged.` })
    this.changed()
    return this.strategies().find((s) => s.id === active.id && s.version === version) ?? null
  }

  /** Promote a forward-tested version (needs ≥10 closed trades in its own account). The old version is retired, never altered. */
  promote(id: string, version: number, actor = 'user'): StrategyVersion {
    const s = this.strategies().find((x) => x.id === id && x.version === version)
    if (!s || s.status !== 'candidate') throw new Error('Only a strategy version being forward-tested can be promoted.')
    const n = this.closedTrades().filter((t) => t.strategy === `${id}@${version}`).length
    if (n < 10) throw new Error(`Not enough evidence: ${n} completed forward-test trade(s); at least 10 are needed before promotion.`)
    const cur = this.active()
    this.d.db.prepare('INSERT INTO paper_strategy_events (strategy_id, version, at, status, actor, note) VALUES (?, ?, ?, ?, ?, ?)').run(cur.id, cur.version, this.iso(), 'retired', actor, `Replaced by v${version}`)
    this.d.db.prepare('INSERT INTO paper_strategy_events (strategy_id, version, at, status, actor, note) VALUES (?, ?, ?, ?, ?, ?)').run(id, version, this.iso(), 'active', actor, `Promoted after ${n} forward-test trades`)
    this.changed()
    return this.active()
  }
  reject(id: string, version: number, actor = 'user'): void {
    const s = this.strategies().find((x) => x.id === id && x.version === version)
    if (!s || s.status !== 'candidate') throw new Error('Only a candidate can be rejected.')
    this.d.db.prepare('INSERT INTO paper_strategy_events (strategy_id, version, at, status, actor, note) VALUES (?, ?, ?, ?, ?, ?)').run(id, version, this.iso(), 'rejected', actor, 'Rejected')
    if (s.accountId) this.d.db.prepare('UPDATE paper_accounts SET closed_at = ? WHERE id = ?').run(this.iso(), s.accountId)
    this.changed()
  }

  // ---------------------------------------------------------------- history, replay, performance
  closedTrades(accountId?: number): ClosedTrade[] {
    const rows = (accountId ? this.d.db.prepare("SELECT id FROM paper_decisions WHERE kind = 'entry' AND account_id = ? ORDER BY at").all(accountId) : this.d.db.prepare("SELECT id FROM paper_decisions WHERE kind = 'entry' ORDER BY at").all()) as { id: string }[]
    return rows.map((r) => this.closedTrade(r.id)).filter((x): x is ClosedTrade => !!x)
  }

  journal(o: { accountId?: number; symbol?: string; from?: string; to?: string; outcome?: 'win' | 'loss' | 'open' | 'no-trade' | 'all'; q?: string; limit?: number } = {}): JournalRow[] {
    const acct = o.accountId ?? this.mainAccount()?.id ?? 0
    const where = ['account_id = ?']
    const args: unknown[] = [acct]
    if (o.symbol) (where.push('symbol = ?'), args.push(o.symbol.toUpperCase()))
    if (o.from) (where.push('at >= ?'), args.push(o.from))
    if (o.to) (where.push('at <= ?'), args.push(o.to))
    if (o.outcome === 'no-trade') where.push("kind = 'no-trade'")
    else if (o.outcome && o.outcome !== 'all') where.push("kind = 'entry'")
    if (o.q) (where.push('(symbol LIKE ? OR company LIKE ? OR thesis LIKE ?)'), args.push(`%${o.q}%`, `%${o.q}%`, `%${o.q}%`))
    const rows = (this.d.db.prepare(`SELECT * FROM paper_decisions WHERE ${where.join(' AND ')} ORDER BY at DESC LIMIT ?`).all(...args, o.limit ?? 300) as Row[]).map(decisionOf)
    return rows
      .map((d) => {
        const t = d.kind === 'entry' ? this.closedTrade(d.id) : null
        const status = d.kind === 'no-trade' ? 'no-trade' : t ? (t.pnlMicro > 0 ? 'win' : 'loss') : positionsOf(this.ledger(d.accountId)).get(`${d.symbol}:${d.exchange}`)?.decisionId === d.id ? 'open' : this.openOrders(d.accountId).some((x) => x.decisionId === d.id) ? 'pending' : 'open'
        return { ...d, status: status as JournalRow['status'], trade: t }
      })
      .filter((x) => !o.outcome || o.outcome === 'all' || o.outcome === 'no-trade' || x.status === o.outcome)
  }

  detail(decisionId: string): DecisionDetail {
    const d = this.decision(decisionId)
    if (!d) throw new Error('No such decision.')
    const orders = (this.d.db.prepare('SELECT * FROM paper_orders WHERE decision_id = ? ORDER BY id').all(decisionId) as Row[]).map((r) => ({ id: r.id as number, side: r.side as string, qtyMicro: r.qty_micro as number, createdAt: r.created_at as string, history: (this.d.db.prepare('SELECT at, status, filled_micro, note FROM paper_order_events WHERE order_id = ? ORDER BY id').all(r.id) as Row[]).map((e) => ({ at: e.at as string, status: e.status as string, filledMicro: e.filled_micro as number, note: e.note as string })) }))
    return { decision: d, events: this.events(decisionId), fills: this.ledger(d.accountId).filter((r) => r.decisionId === decisionId), orders, trade: this.closedTrade(decisionId), levels: d.kind === 'entry' ? this.currentLevels(d) : null }
  }

  /**
   * Replay: the decision's state at each recorded moment, built only from what had been recorded by then
   * (no later information leaks into an earlier frame).
   */
  replay(decisionId: string): ReplayFrame[] {
    const d = this.decision(decisionId)
    if (!d) throw new Error('No such decision.')
    const frames: ReplayFrame[] = [{ at: d.at, label: d.kind === 'entry' ? 'Decision: enter' : 'Decision: no trade', priceMicro: d.marketPriceMicro, priceAsOf: (d.sources.find((s) => s.what === 'price')?.asOf as string | null) ?? null, qtyMicro: 0, stopMicro: d.stopMicro, targetMicro: d.targetMicro, unrealizedMicro: null, realizedMicro: 0, note: d.thesis }]
    let qty = 0
    let cost = 0
    let realized = 0
    let stop = d.stopMicro
    let target = d.targetMicro
    let last: number | null = d.marketPriceMicro
    for (const e of this.events(decisionId)) {
      if (e.priceMicro) last = e.priceMicro
      if (e.kind === 'fill') {
        const q = Number(e.payload.qtyMicro ?? 0)
        if (e.payload.side === 'buy') (qty += q), (cost += Math.round((e.priceMicro! * q) / MICRO) + Number(e.payload.feesMicro ?? 0))
        else {
          const share = qty ? q / qty : 0
          cost -= Math.round(cost * share)
          qty -= q
          realized += Number(e.payload.realizedMicro ?? 0)
        }
      }
      if (e.kind === 'risk') {
        if (typeof e.payload.stopMicro === 'number') stop = e.payload.stopMicro
        if (typeof e.payload.targetMicro === 'number') target = e.payload.targetMicro
      }
      const label = { order: 'Order placed', fill: e.payload.side === 'buy' ? (e.payload.partial ? 'Partial buy fill' : 'Bought') : e.payload.partial ? 'Partial sell fill' : 'Sold', update: 'Daily update', risk: 'Risk adjusted', 'exit-signal': 'Exit signal', close: 'Closed', review: 'Post-trade review', note: 'Note', outage: 'Data outage' }[e.kind]
      const note = e.kind === 'update' ? String(e.payload.assessmentChange ?? e.payload.thesisStatus ?? '') : e.kind === 'risk' || e.kind === 'exit-signal' ? String(e.payload.reason ?? '') : e.kind === 'outage' ? String(e.payload.what ?? '') : e.kind === 'review' ? String((e.payload.lessons as string[] | undefined)?.[0] ?? (e.payload.thesisSupported ? 'Thesis supported' : 'Thesis not supported')) : e.kind === 'order' ? String(e.payload.note ?? '') : ''
      frames.push({ at: e.at, label, priceMicro: last, priceAsOf: e.priceAsOf, qtyMicro: qty, stopMicro: stop, targetMicro: target, unrealizedMicro: qty && last ? Math.round((last * qty) / MICRO) - cost : null, realizedMicro: realized, note })
    }
    return frames
  }

  performance(accountId?: number): PaperPerformance {
    const acct = accountId ?? this.mainAccount()?.id
    if (!acct) throw new Error('No paper account yet.')
    const all = this.closedTrades(acct)
    const snaps = (this.d.db.prepare('SELECT day, equity_micro, benchmark_micro FROM paper_snapshots WHERE account_id = ? ORDER BY day').all(acct) as Row[]).map((r) => ({ day: r.day as string, equityMicro: r.equity_micro as number, benchmarkMicro: r.benchmark_micro as number | null }) as EquityPoint)
    const st = this.state(acct)
    const today = this.iso().slice(0, 10)
    // The live equity is the last point of the curve (marked from the latest known prices).
    const curve = snaps.some((s) => s.day === today) ? snaps : [...snaps, { day: today, equityMicro: st.equityMicro, benchmarkMicro: this.mark(this.settings().benchmark, '')?.priceMicro ?? null }]
    const window = (days: number | null) => {
      const from = days === null ? '' : new Date(this.now().getTime() - days * DAY).toISOString()
      const t = all.filter((x) => x.closedAt >= from)
      const c: CurveStats = curveStats(curve.filter((p) => p.day >= from.slice(0, 10)))
      return { trades: tradeStats(t), curve: c, note: reliabilityNote(t.length, c.days) }
    }
    const group = (key: (t: ClosedTrade) => string) => {
      const m = new Map<string, ClosedTrade[]>()
      for (const t of all) m.set(key(t), [...(m.get(key(t)) ?? []), t])
      return [...m.entries()].map(([k, ts]) => ({ key: k, stats: tradeStats(ts) as PerfStats }))
    }
    const accounts = this.accounts()
    return {
      accountId: acct,
      state: st,
      windows: { d30: window(30), d90: window(90), d180: window(180), d365: window(365), all: window(null) },
      bySector: group((t) => t.sector ?? 'Unknown (sector not in your data plan)'),
      byStrategy: group((t) => t.strategy),
      byRegime: group((t) => (t.regime === 'unknown' ? 'Unknown (needs 5+ daily snapshots)' : t.regime === 'rising' ? 'Benchmark rising' : 'Benchmark falling')),
      curve,
      benchmark: this.settings().benchmark,
      strategies: this.strategies().map((s) => {
        const acc = s.accountId ? accounts.find((a) => a.id === s.accountId) : null
        const ts = this.closedTrades(acc?.id ?? acct).filter((t) => t.strategy === `${s.id}@${s.version}`)
        return { ...s, trades: tradeStats(ts), forwardTest: acc?.kind === 'shadow' ? { accountId: acc.id, state: this.state(acc.id), closed: ts.length, eligible: ts.length >= 10 } : null }
      }),
      cycles: (this.d.db.prepare('SELECT at, summary, detail FROM paper_cycles ORDER BY id DESC LIMIT 20').all() as Row[]).map((r) => ({ at: r.at as string, summary: r.summary as string, notes: J<{ notes?: string[] }>(r.detail, {}).notes ?? [] }))
    }
  }

  overview(): PaperOverview {
    this.setup()
    const main = this.mainAccount()!
    const st = this.state(main.id)
    return { account: main, state: st, settings: this.settings(), session: session(this.now(), 'US'), tsx: session(this.now(), 'TSX'), orders: this.openOrders(main.id), strategy: this.active(), candidates: this.strategies().filter((s) => s.status === 'candidate'), lastCycle: (this.d.db.prepare('SELECT at, summary FROM paper_cycles WHERE account_id = ? ORDER BY id DESC LIMIT 1').get(main.id) as { at: string; summary: string } | undefined) ?? null, credits: this.d.market.credits(), dataConfigured: this.d.market.configured() }
  }

  /** Everything, for export (CSV/JSON in the interface). */
  export(accountId?: number) {
    const acct = accountId ?? this.mainAccount()!.id
    const decisions = (this.d.db.prepare('SELECT * FROM paper_decisions WHERE account_id = ? ORDER BY at').all(acct) as Row[]).map(decisionOf)
    return { label: 'SIMULATED paper trading records — no real money', exportedAt: this.iso(), account: this.accounts().find((a) => a.id === acct), ledger: this.ledger(acct), decisions, events: decisions.flatMap((d) => this.events(d.id)), strategies: this.strategies() }
  }
}
