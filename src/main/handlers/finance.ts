// Money, TickR and paper trading. What the screens can ask for; the work happens in the services on `jarvis`.
import { z } from 'zod'
import type { JarvisApp } from '../app'

export function financeHandlers(jarvis: JarvisApp) {
  const f = jarvis.finance
  const L = f.ledger
  const changed = () => jarvis.emit({ type: 'data-changed', entity: 'finance' })
  const w = <T,>(fn: () => T): T => {
    const r = fn()
    changed()
    return r
  }
  const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
  const month = z.string().regex(/^\d{4}-\d{2}$/)
  const minor = z.number().int().refine(Number.isSafeInteger)
  const kind = z.enum(['chequing', 'savings', 'credit_card', 'line_of_credit', 'loan', 'mortgage', 'investment', 'tfsa', 'rrsp', 'fhsa', 'resp', 'cash', 'other'])
  const sym = z.string().trim().toUpperCase().pipe(z.string().regex(/^[A-Z0-9.\-/^=]{1,20}$/, 'Enter a valid ticker symbol'))
  const exch = z.string().trim().toUpperCase().pipe(z.string().regex(/^[A-Z0-9 .\-]{0,20}$/))
  return {
    'finance.overview': () => {
      const today = new Date().toISOString().slice(0, 10)
      return { netWorth: f.netWorth(), month: f.month(), budget: f.budget(), recurring: f.recurring(), goals: L.goals(), history: L.snapshots(), unusual: f.unusual(31).map((u) => ({ ...u.tx, reason: u.reason })), today }
    },
    'finance.portfolio': () => f.portfolio(),
    'finance.report': (months?: number) => f.report(z.number().int().min(1).max(36).default(12).parse(months)),
    'finance.accounts': () => L.accounts(true),
    'finance.createAccount': (a: unknown) => w(() => L.createAccount(z.object({ name: z.string().min(1).max(80), kind, currency: z.string().length(3).optional(), institution: z.string().max(80).nullable().optional(), balance: minor.nullable().optional(), mask: z.string().max(20).nullable().optional() }).parse(a))),
    'finance.updateAccount': (id: number, p: unknown) => w(() => L.updateAccount(id, z.object({ name: z.string().min(1).max(80).optional(), kind: kind.optional(), archived: z.boolean().optional(), verified: z.boolean().optional() }).parse(p))),
    'finance.setBalance': (id: number, balance: number) => w(() => L.setBalance(id, minor.parse(balance))),
    'finance.deleteAccount': (id: number) => w(() => L.deleteAccount(id)),
    'finance.categories': () => L.categories(),
    'finance.createCategory': (name: string, k?: 'expense' | 'income' | 'transfer') => w(() => L.createCategory(z.string().min(1).max(40).parse(name), k)),
    'finance.transactions': (o?: { accountId?: number; from?: string; to?: string; q?: string; categoryId?: number | null; limit?: number }) => L.transactions({ ...o, limit: Math.min(o?.limit ?? 500, 5000) }),
    'finance.addTransaction': (t: unknown) => w(() => f.addTransaction(z.object({ accountId: z.number().int(), date: day, amount: minor, description: z.string().min(1).max(300), merchant: z.string().max(120).nullable().optional(), categoryId: z.number().int().nullable().optional(), notes: z.string().max(500).nullable().optional() }).parse(t))),
    'finance.updateTransaction': (id: number, p: unknown) => w(() => L.updateTransaction(id, z.object({ categoryId: z.number().int().nullable().optional(), merchant: z.string().max(120).nullable().optional(), notes: z.string().max(500).nullable().optional(), verified: z.boolean().optional() }).parse(p))),
    'finance.deleteTransaction': (id: number) => w(() => L.deleteTransaction(id)),
    'finance.stageImport': (accountId: number, fileName: string, text: string) => f.stageImport(accountId, z.string().max(200).parse(fileName), z.string().max(5_000_000).parse(text)),
    'finance.importPreview': (id: number) => f.importPreview(id),
    'finance.setImportRow': (rowId: number, include: boolean) => f.setImportRow(rowId, include),
    'finance.commitImport': (id: number) => w(() => f.commitImport(id)),
    'finance.discardImport': (id: number) => f.discardImport(id),
    'finance.budget': (m?: string) => f.budget(m ? month.parse(m) : undefined),
    'finance.setBudgetLine': (m: string, categoryId: number, limit: number | null) => w(() => L.setBudgetLine(month.parse(m), categoryId, limit === null ? null : minor.parse(limit))),
    'finance.copyBudget': (from: string, to: string) => w(() => L.copyBudget(month.parse(from), month.parse(to))),
    'finance.saveGoal': (g: unknown) => w(() => L.saveGoal(z.object({ id: z.number().int().optional(), name: z.string().min(1).max(80), target: minor.positive(), currency: z.string().length(3).optional(), targetDate: day.nullable().optional(), accountId: z.number().int().nullable().optional(), saved: minor.min(0).optional(), status: z.enum(['active', 'done', 'archived']).optional() }).parse(g))),
    'finance.deleteGoal': (id: number) => w(() => L.deleteGoal(id)),
    'finance.setRecurring': (key: string, accountId: number, status: 'confirmed' | 'dismissed') => w(() => L.setRecurringStatus(key, accountId, z.enum(['confirmed', 'dismissed']).parse(status))),
    'finance.holdings': () => L.holdings(),
    'finance.saveHolding': (h: unknown) => {
      const saved = w(() => L.saveHolding(z.object({ id: z.number().int().optional(), accountId: z.number().int(), symbol: z.string().min(1).max(15), exchange: z.string().max(10).optional(), name: z.string().max(80).optional(), assetClass: z.enum(['stock', 'etf', 'fund', 'bond', 'cash', 'crypto', 'other']).optional(), quantityMicro: minor.min(0), cost: minor.nullable().optional(), currency: z.string().length(3).optional() }).parse(h)))
      // Priced straight away (not at the next 15-minute refresh); views refresh again when it lands.
      void jarvis.tickr4.priceListing(saved.symbol, saved.exchange).then((r) => r.priced && changed())
      return saved
    },
    'finance.deleteHolding': (id: number) => w(() => L.deleteHolding(id)),
    'finance.addQuote': (q: unknown) =>
      w(() => {
        const v = z
          .object({ symbol: z.string().min(1).max(15), exchange: z.string().max(10), price: minor.positive().optional(), priceMicro: z.number().int().positive().max(1e15).optional(), currency: z.string().length(3), asOf: day })
          .refine((x) => x.price !== undefined || x.priceMicro !== undefined, 'price required')
          .parse(q)
        const micro = v.priceMicro ?? v.price! * 10_000
        return L.addQuote({ symbol: v.symbol, exchange: v.exchange, price: Math.round(micro / 10_000), priceMicro: micro, currency: v.currency, asOf: v.asOf, source: 'entered by you', delayed: true })
      }),
    // ---- TickR (market data on the same ledger; read and record only — never trades) ----
    'tickr.status': () => jarvis.market.status(),
    'tickr.connect': () => jarvis.market.connect(),
    'tickr.connectAlphaVantage': () => jarvis.market.connectAlphaVantage(),
    'tickr.checkListings': () => jarvis.market.checkListings(),
    'tickr.listingIssues': () => jarvis.market.listingIssues(),
    'tickr.confirmListing': (symbol: string, exchange: string) => jarvis.market.confirmListing(symbol, exchange),
    'tickr.refresh': () => jarvis.market.refreshPortfolio(),
    'tickr.search': (q: string) => jarvis.market.search(z.string().max(60).parse(q)),
    'tickr.quote': (s: string, e: string) => jarvis.market.quote(sym.parse(s), exch.parse(e ?? '')),
    'tickr.history': (s: string, e: string, range: string) => jarvis.market.history(sym.parse(s), exch.parse(e ?? ''), z.enum(['1d', '5d', '1m', '3m', '6m', 'ytd', '1y', '5y', 'max']).parse(range)),
    'tickr.company': (s: string, e: string) => jarvis.market.company(sym.parse(s), exch.parse(e ?? '')),
    'tickr.recommendation': (s: string, e: string, narrative?: boolean) => jarvis.market.recommendation(sym.parse(s), exch.parse(e ?? ''), { narrative: !!narrative }),
    'tickr.recommendations': () => jarvis.market.recommendations(),
    'tickr.evaluateAll': () => jarvis.market.evaluateAll(),
    'tickr.intel': () => jarvis.market.portfolioIntel(),
    'tickr.trades': (o?: { symbol?: string; accountId?: number }) => jarvis.market.trades({ symbol: o?.symbol ? sym.parse(o.symbol) : undefined, accountId: o?.accountId ? z.number().int().positive().parse(o.accountId) : undefined }),
    'tickr.recordTrade': (t: unknown) => {
      const v = z.object({ accountId: z.number().int().positive(), symbol: sym, exchange: exch.optional(), side: z.enum(['buy', 'sell']), date: day, quantityMicro: z.number().int().positive(), priceMicro: z.number().int().positive(), feesMinor: z.number().int().min(0).optional(), currency: z.string().regex(/^[A-Z]{3}$/).optional(), name: z.string().max(120).optional() }).parse(t)
      const trade = jarvis.market.recordTrade(v).trade
      void jarvis.tickr4.priceListing(trade.symbol, trade.exchange).then((r) => r.priced && changed())
      return { trade }
    },
    'tickr.undoTrade': (id: number) => jarvis.market.undoTrade(z.number().int().positive().parse(id)),
    'tickr.previewHoldings': (text: string) => jarvis.market.previewHoldings(z.string().max(2_000_000).parse(text)),
    'tickr.commitHoldings': (accountId: number, text: string, mode: 'merge' | 'replace') => jarvis.market.commitHoldings(z.number().int().positive().parse(accountId), z.string().max(2_000_000).parse(text), z.enum(['merge', 'replace']).parse(mode)),
    'tickr.watchlist': () => jarvis.market.watchlist(),
    'tickr.watch': (s: string, e: string, name?: string, currency?: string | null) => jarvis.market.watch(sym.parse(s), exch.parse(e ?? ''), String(name ?? '').slice(0, 120), currency ? String(currency).slice(0, 3) : null),
    'tickr.unwatch': (s: string, e: string) => jarvis.market.unwatch(sym.parse(s), exch.parse(e ?? '')),
    'tickr.news': (s: string, e: string, name?: string) => jarvis.market.news(sym.parse(s), exch.parse(e ?? ''), name ? String(name).slice(0, 120) : undefined),
    'tickr.logos': (list: { symbol: string; exchange: string }[]) => jarvis.market.logos(z.array(z.object({ symbol: sym, exchange: exch })).max(60).parse(list ?? [])),
    'tickr.alerts': () => jarvis.market.alertSettings(),
    'tickr.alertLog': () => jarvis.market.alertLog(),
    'tickr.brief': (ai?: unknown) => jarvis.market.brief(ai === true),
    'tickr.moveListing': (id: unknown, exchange: unknown) => jarvis.market.moveListing(z.number().int().parse(id), z.enum(['NYSE', 'NASDAQ', 'OTC', 'TSX', 'TSXV', 'NEO', 'CSE']).parse(exchange)),
    'paper.manualEntry': (o: unknown) => jarvis.paper.paper.manualEntry(z.object({ symbol: z.string().regex(/^[A-Za-z0-9.\-]{1,15}$/), exchange: z.string().max(10), shares: z.number().int().positive(), target: z.number().positive(), stop: z.number().positive(), thesis: z.string().max(2000) }).parse(o)),
    'paper.manualExit': (id: unknown) => jarvis.paper.paper.manualExit(z.string().max(60).parse(id)),
    'tickr.setAlerts': (p: unknown) => jarvis.market.setAlertSettings((p ?? {}) as never),
    // ---- TickR 3.0 intelligence ----
    'tickr3.command': () => jarvis.tickr.command(),
    'tickr3.aiBrief': (fresh?: unknown) => jarvis.tickr.aiBrief(fresh === true),
    'tickr3.profile': (s: string, e: string) => jarvis.tickr.profile(sym.parse(s), exch.parse(e ?? '')),
    'tickr3.bars': (s: string, e: string) => jarvis.market.bars(sym.parse(s), exch.parse(e ?? '')),
    'tickr3.sentiment': (s: string, e: string) => jarvis.tickr.sentiment(sym.parse(s), exch.parse(e ?? '')),
    'tickr3.portfolio': () => jarvis.tickr.portfolio(),
    'tickr3.analyseAll': () => jarvis.tickr.analyseAll(),
    'tickr3.markets': () => jarvis.tickr.markets(),
    'tickr3.discover': (screen?: unknown) => jarvis.tickr.discover(z.string().max(60).optional().parse(screen) ?? undefined),
    'tickr3.research': (o: unknown) => jarvis.tickr.research(z.object({ question: z.string().max(600), symbols: z.array(z.object({ symbol: sym, exchange: exch })).min(1).max(4), fresh: z.boolean().optional(), parentId: z.number().int().positive().nullable().optional() }).parse(o)),
    'tickr3.researchHistory': (s?: unknown) => jarvis.tickr.researchHistory(s ? sym.parse(s) : undefined),
    'tickr3.researchGet': (id: unknown, compare?: unknown) => jarvis.tickr.researchGet(z.number().int().positive().parse(id), compare === true),
    'tickr3.performance': () => jarvis.tickr.performance(),
    'tickr3.resolveCalls': () => jarvis.tickr.resolveCalls(),
    'tickr3.lists': () => jarvis.tickr.lists(),
    'tickr3.createList': (name: unknown) => jarvis.tickr.createList(z.string().min(1).max(60).parse(name)),
    'tickr3.renameList': (id: unknown, name: unknown) => jarvis.tickr.renameList(z.number().int().min(0).parse(id), z.string().min(1).max(60).parse(name)),
    'tickr3.deleteList': (id: unknown) => jarvis.tickr.deleteList(z.number().int().min(0).parse(id)),
    'tickr3.setMember': (id: unknown, s: string, e: string, name: unknown, on: unknown) => jarvis.tickr.setMember(z.number().int().min(0).parse(id), sym.parse(s), exch.parse(e ?? ''), String(name ?? '').slice(0, 120), on === true),
    'tickr3.watchRows': (id: unknown) => jarvis.tickr.watchRows(z.number().int().min(0).parse(id ?? 0)),
    'tickr3.scan': () => jarvis.tickr.scan(),
    'tickr3.health': () => jarvis.market.health(),
    'tickr3.setFallback': (on: unknown) => jarvis.market.setFallback(on === true),
    'tickr3.fallback': () => jarvis.market.fallbackOn(),
    // TICKR 4.0 data engine
    'tickr4.resolve': (input: unknown, e?: unknown) => jarvis.tickr4.resolve(z.string().min(1).max(30).parse(input), e == null ? null : z.string().max(20).parse(e)),
    'tickr4.listingFixes': () => jarvis.tickr4.listingFixes(),
    'tickr4.applyListingFixes': async (fixes: unknown) => {
      const r = await jarvis.tickr4.applyListingFixes(z.array(z.object({ holdingId: z.number().int().positive(), exchange: z.string().max(10) })).max(50).parse(fixes))
      changed()
      return r
    },
    'tickr4.health': () => jarvis.tickr4.dataHealth(),
    'tickr4.refreshListing': async (s: unknown, e: unknown) => {
      const r = await jarvis.tickr4.refreshListing(sym.parse(s), exch.parse(e ?? ''))
      changed()
      return r
    },
    'tickr4.signals': () => jarvis.tickr4.holdingSignals(),
    'tickr4.holdingEvents': (id?: unknown) => L.holdingEvents({ holdingId: id == null ? undefined : z.number().int().positive().parse(id), limit: 300 }),
    'tickr4.stage': (s: unknown, e: unknown, stage: unknown) => {
      const a = [sym.parse(s), exch.parse(e ?? '')] as const
      const k = z.enum(['quote', 'trend', 'fundamentals', 'news', 'risk']).parse(stage)
      return k === 'quote' ? jarvis.tickr4.stageQuote(...a) : k === 'trend' ? jarvis.tickr4.stageTrend(...a) : k === 'fundamentals' ? jarvis.tickr4.stageFundamentals(...a) : k === 'news' ? jarvis.tickr4.stageNews(...a) : jarvis.tickr4.stageRisk(...a)
    },
    'finance.setRate': (base: string, quote: string, rateMicro: number, asOf: string) => w(() => L.setRate(base.toUpperCase(), quote.toUpperCase(), minor.positive().parse(rateMicro), day.parse(asOf), 'entered by you')),
    'finance.audit': () => L.auditLog(300),
    'finance.export': () => L.exportAll()
  }
}
