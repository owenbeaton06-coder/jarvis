// TICKR PAPER TRADING LAB as a module: the paper.* handlers, the "trading" job (every 15 minutes; trades
// only while US markets are open, snapshots after the close) and start-up setup. The market adapter is
// read-only: quotes and assessments. There is deliberately no path from here to the finance ledger or to
// any brokerage order endpoint.
import type Database from 'better-sqlite3'
import { z } from 'zod'
import type { Recommendation } from '@shared/finance/market'
import type { Assessment } from '@shared/finance/paper'
import type { JobEngine } from '../../jobs/engine'
import type { AppModule } from '../../modules/types'
import type { MarketService } from '../market/service'
import { PaperTradingService, type PaperMarket } from './service'

export interface PaperHost {
  db: Database.Database
  jobs: JobEngine
  market: () => MarketService
  marketConfigured: () => boolean
  locked: () => boolean
  complete?: (p: { system: string; prompt: string; maxTokens?: number }) => Promise<string>
  aiReady?: () => boolean
  propose?: (p: { title: string; description: string }) => void
  notify?: (title: string, body: string) => void
  changed: () => void
  log: (m: string, e?: unknown) => void
}

export function toAssessment(r: Recommendation): Assessment {
  return { symbol: r.symbol, exchange: r.exchange, name: r.name, classification: r.classification, score: r.score, confidence: r.confidence, reasons: r.reasons, bull: r.bull, bear: r.bear, risks: r.risks, factors: r.factors.map((f) => ({ label: f.label, value: f.value, points: f.points })), notConsidered: r.notConsidered, asOf: r.freshness.asOf ?? r.generatedAt }
}

/** The read-only market view the simulation is allowed to see. */
export function marketAdapter(h: Pick<PaperHost, 'market' | 'marketConfigured'>): PaperMarket {
  return {
    configured: h.marketConfigured,
    quote: async (symbol, exchange) => {
      const q = await h.market().quote(symbol, exchange)
      // A price without a timestamp cannot be proven to precede the decision: not used.
      if (!q.stamp.asOf) throw new Error(`${symbol}: the price has no timestamp`)
      return { price: q.price, bid: null, ask: null, asOf: q.stamp.asOf, source: q.stamp.source, freshness: q.stamp.freshness, avgVolume: q.avgVolume, name: q.name, currency: q.currency, previousClose: q.previousClose }
    },
    // The lab's research stays in the lab: not added to your Recommendations or alerts.
    assess: async (symbol, exchange) => toAssessment(await h.market().recommendation(symbol, exchange, { save: false })),
    latest: (symbol, exchange) => {
      const r = h.market().latestAssessment(symbol, exchange)
      return r ? toAssessment(r) : null
    },
    sector: (symbol, exchange) => h.market().sectorOf(symbol, exchange),
    news: async (symbol, exchange, name) => {
      const n = await h.market().news(symbol, exchange, name)
      return n.available ? n.items.slice(0, 5).map((x) => ({ title: x.title, url: x.url, source: x.source, publishedAt: x.publishedAt })) : null
    },
    credits: () => h.market().credits(),
    watchlist: () => h.market().watchlist().map((w) => ({ symbol: w.symbol, exchange: w.exchange }))
  }
}

const id = z.string().min(1).max(80)

export function createPaperModule(h: PaperHost) {
  const paper = new PaperTradingService({ db: h.db, market: marketAdapter(h), complete: h.complete, aiReady: h.aiReady, propose: h.propose, notify: h.notify, changed: h.changed, log: h.log })
  const handlers = () => ({
    'paper.overview': () => paper.overview(),
    'paper.performance': (accountId?: number) => paper.performance(accountId === undefined ? undefined : z.number().int().positive().parse(accountId)),
    'paper.journal': (o?: unknown) => paper.journal(z.object({ accountId: z.number().int().positive().optional(), symbol: z.string().max(15).optional(), from: z.string().max(40).optional(), to: z.string().max(40).optional(), outcome: z.enum(['win', 'loss', 'open', 'no-trade', 'all']).optional(), q: z.string().max(100).optional(), limit: z.number().int().min(1).max(1000).optional() }).parse(o ?? {})),
    'paper.detail': (d: string) => paper.detail(id.parse(d)),
    'paper.replay': (d: string) => paper.replay(id.parse(d)),
    'paper.strategies': () => paper.strategies(),
    'paper.promote': (s: string, v: number) => paper.promote(id.parse(s), z.number().int().positive().parse(v)),
    'paper.reject': (s: string, v: number) => paper.reject(id.parse(s), z.number().int().positive().parse(v)),
    'paper.settings': () => paper.settings(),
    'paper.setSettings': (p: unknown) => paper.setSettings((p ?? {}) as never),
    'paper.reset': (cash?: number) => paper.resetAccount(cash === undefined ? undefined : z.number().min(1000).max(100_000_000).parse(cash)),
    'paper.cycle': () => paper.cycle(),
    'paper.export': () => paper.export(),
    'paper.accounts': () => paper.accounts()
  })
  const module: AppModule & { handlers: typeof handlers; paper: PaperTradingService } = {
    id: 'paper',
    handlers,
    paper,
    runners: {
      trading: async () => {
        if (h.locked()) return { result: 'Signed out; the paper trading lab waits.', verified: true }
        return { result: await paper.cycle(), verified: null }
      }
    },
    afterStart: () => {
      try {
        paper.setup()
        h.jobs.ensure('paper:cycle', { kind: 'trading', title: 'TickR Paper Trading Lab (simulated)', objective: 'Monitor simulated positions, scan for opportunities within the credit budget, record decisions', recur: 'every:15m', priority: 4, target: 'mac' }, paper.settings().enabled)
      } catch (e) {
        h.log('paper trading start-up failed', e)
      }
    }
  }
  return module
}
export type PaperModule = ReturnType<typeof createPaperModule>
