// TickR tools for JARVIS's brain: live market data, company fundamentals (as far as the user's Twelve
// Data plan allows), explainable recommendations and portfolio intelligence — all from the same ledger
// the Financial Intelligence views use. Read-only, except recording a trade the user says they made
// (asks first). Nothing here buys, sells or moves money.
import { z } from 'zod'
import { CLASSIFICATION_LABEL, type DataStamp } from '@shared/finance/market'
import { defineTool, type Tool, type ToolContext } from './registry'

const market = (ctx: ToolContext) => {
  if (!ctx.market) throw new Error('TickR runs in the JARVIS Mac app.')
  return ctx.market
}
const symbolArg = z.string().trim().min(1).max(20).describe('ticker symbol, e.g. AAPL or RY')
const exchangeArg = z.string().trim().max(20).default('').describe('exchange, e.g. NASDAQ, NYSE, TSX (leave empty for US listings)')
const fresh = (s: DataStamp) => `${s.freshness === 'realtime' ? 'real-time' : s.freshness === 'eod' ? 'end-of-day/last close' : s.freshness}${s.asOf ? `, as of ${s.asOf.replace('T', ' ').slice(0, 16)} UTC` : ''} (${s.source})${s.note ? ` — ${s.note}` : ''}`
const n2 = (v: number | null | undefined, d = 2) => (v === null || v === undefined ? 'n/a' : v.toFixed(d))
const NOT_ADVICE = 'Informational only — not financial advice; JARVIS never trades.'

export const tickrTools: Tool[] = [
  defineTool({
    name: 'tickr_quote',
    description: 'Current stock/ETF price from TickR (Twelve Data): price, change, day range, 52-week range, volume — with how fresh it is (real-time, delayed, end-of-day). Use for “what is AAPL trading at”, “how is RY doing today”.',
    schema: z.object({ symbol: symbolArg, exchange: exchangeArg }),
    risk: 'safe',
    category: 'finance',
    describe: (i) => ({ title: 'Stock quote', detail: `${i.symbol}${i.exchange ? `:${i.exchange}` : ''}` }),
    run: async (i, ctx) => {
      const q = await market(ctx).quote(i.symbol.toUpperCase(), i.exchange.toUpperCase())
      return `${q.name} (${q.symbol}, ${q.exchange}) ${n2(q.price)} ${q.currency}; change ${n2(q.change)} (${n2(q.changePct)}%); day ${n2(q.low)}–${n2(q.high)}; 52-week ${n2(q.week52Low)}–${n2(q.week52High)}; volume ${q.volume ?? 'n/a'}. Data: ${fresh(q.stamp)}.`
    }
  }),
  defineTool({
    name: 'tickr_company',
    description: 'A company’s profile, fundamentals (market cap, P/E, margins, growth, dividend yield, debt), earnings history and annual financial statements, as far as the user’s Twelve Data plan includes them. Sections the plan lacks are reported as unavailable — say so, never estimate them.',
    schema: z.object({ symbol: symbolArg, exchange: exchangeArg }),
    risk: 'safe',
    category: 'finance',
    describe: (i) => ({ title: 'Company research', detail: i.symbol }),
    run: async (i, ctx) => {
      const c = await market(ctx).company(i.symbol.toUpperCase(), i.exchange.toUpperCase())
      const lines: string[] = [`${c.symbol} (${c.exchange || 'US'})${c.held ? ` — held: ${c.held.quantity} shares in ${c.held.accounts.join(', ')}` : ''}`]
      lines.push(c.quote.available ? `Price ${n2(c.quote.quote.price)} ${c.quote.quote.currency} (${fresh(c.quote.quote.stamp)})` : `Price: unavailable — ${c.quote.message}`)
      lines.push(c.profile.available ? `Profile: ${c.profile.profile.name}; ${c.profile.profile.sector ?? '?'} / ${c.profile.profile.industry ?? '?'}; ${c.profile.profile.country ?? ''}. ${(c.profile.profile.description ?? '').slice(0, 300)}` : `Profile: unavailable — ${c.profile.message}`)
      if (c.fundamentals.available) {
        const x = c.fundamentals.fundamentals
        lines.push(`Fundamentals: market cap ${x.marketCap ?? 'n/a'}; P/E ${n2(x.trailingPe, 1)} (forward ${n2(x.forwardPe, 1)}); profit margin ${x.profitMargin === null ? 'n/a' : `${(x.profitMargin * 100).toFixed(1)}%`}; revenue growth ${x.revenueGrowthYoY === null ? 'n/a' : `${(x.revenueGrowthYoY * 100).toFixed(1)}%`}; dividend yield ${x.dividendYield === null ? 'n/a' : `${(x.dividendYield * 100).toFixed(2)}%`}; debt/equity ${n2(x.debtToEquity)}; beta ${n2(x.beta)}.`)
      } else lines.push(`Fundamentals: unavailable — ${c.fundamentals.message}`)
      lines.push(c.earnings.available ? `Earnings (latest): ${c.earnings.rows.slice(0, 4).map((e) => `${e.date} EPS ${e.epsActual ?? '—'} vs est ${e.epsEstimate ?? '—'}`).join('; ')}` : `Earnings: unavailable — ${c.earnings.message}`)
      lines.push(c.income.available ? `Annual: ${c.income.years.slice(-3).map((y) => `${y.year} revenue ${y.revenue ?? 'n/a'}, net income ${y.netIncome ?? 'n/a'}`).join('; ')}` : `Statements: unavailable — ${c.income.message}`)
      lines.push(`Analyst ratings: unavailable — ${c.analysts.message}`)
      return lines.join('\n')
    }
  }),
  defineTool({
    name: 'tickr_recommendation',
    description: 'TickR’s explainable assessment of a stock: BUY WATCH (worth researching), HOLD / REVIEW (a holding to monitor) or SELL REVIEW (a holding with reasons to reconsider), with the scored factors, risks, bull and bear cases, confidence, data freshness, what would invalidate it and what was not considered. Always relay that it is informational, not advice.',
    schema: z.object({ symbol: symbolArg, exchange: exchangeArg }),
    risk: 'safe',
    category: 'finance',
    describe: (i) => ({ title: 'Stock assessment', detail: i.symbol }),
    run: async (i, ctx) => {
      const r = await market(ctx).recommendation(i.symbol.toUpperCase(), i.exchange.toUpperCase())
      return [
        `${r.name} (${r.symbol}): ${CLASSIFICATION_LABEL[r.classification]} — score ${r.score} (−100..100, a ranking aid), confidence ${r.confidence}. Data: ${fresh(r.freshness)}.`,
        `Reasons: ${r.reasons.join(' | ')}`,
        r.risks.length ? `Risks: ${r.risks.join(' | ')}` : '',
        r.bull.length ? `Bull case: ${r.bull.join(' ')}` : '',
        r.bear.length ? `Bear case: ${r.bear.join(' ')}` : '',
        r.invalidation.length ? `Would change if: ${r.invalidation.join(' ')}` : '',
        `Not considered: ${r.notConsidered.join(', ') || 'nothing'}.`,
        NOT_ADVICE
      ]
        .filter(Boolean)
        .join('\n')
    }
  }),
  defineTool({
    name: 'tickr_portfolio',
    description: 'Portfolio intelligence for the user’s investments: total, today’s change, unrealised and realised gains, each holding’s weight and performance, sector/country/currency exposure, concentration, volatility, biggest contributors and detractors, and imbalances worth reviewing. Values are in the reporting currency; prices carry their freshness.',
    schema: z.object({}),
    risk: 'safe',
    category: 'finance',
    describe: () => ({ title: 'Portfolio intelligence', detail: '' }),
    run: async (_i, ctx) => {
      const p = market(ctx).portfolioIntel()
      if (!p.holdings.length) return 'No holdings recorded yet. The user can add them in Financial Intelligence → Investments (manually, by recording trades, or by importing a broker CSV).'
      const m = (v: number | null) => (v === null ? 'n/a' : `${(v / 100).toFixed(2)} ${p.currency}`)
      const pc = (v: number | null) => (v === null ? 'n/a' : `${(v * 100).toFixed(1)}%`)
      return [
        `Investments ${m(p.total)}; today ${m(p.dayChange)} (${pc(p.dayChangePct)}); unrealised ${m(p.unrealized)} (${pc(p.unrealizedPct)}); realised ${m(p.realized)}.`,
        `Holdings: ${p.holdings.map((h) => `${h.symbol} ${pc(h.weight)} of portfolio, ${h.unrealizedPct === null ? 'gain n/a' : `${pc(h.unrealizedPct)} unrealised`}, today ${pc(h.dayChangePct)} [${h.stamp.freshness}]`).join('; ')}.`,
        `Sectors: ${p.bySector.map((s) => `${s.key} ${pc(s.share)}`).join(', ')}. Countries: ${p.byCountry.map((s) => `${s.key} ${pc(s.share)}`).join(', ')}. Currencies: ${p.byCurrency.map((s) => `${s.key} ${pc(s.share)}`).join(', ')}.`,
        `Concentration: effectively ${p.concentration.effective.toFixed(1)} positions${p.concentration.top ? `; largest ${p.concentration.top.symbol} ${pc(p.concentration.top.weight)}` : ''}. Volatility: ${p.volatility === null ? 'n/a (needs price history)' : `${pc(p.volatility)} a year`}.`,
        p.imbalances.length ? `To review: ${p.imbalances.map((x) => x.text).join(' ')}` : 'No imbalances flagged.',
        NOT_ADVICE
      ].join('\n')
    }
  }),
  defineTool({
    name: 'tickr_search',
    description: 'Find stocks and ETFs by company name or ticker across exchanges (US, Canada and others), e.g. “shopify”, “royal bank”, “XEQT”.',
    schema: z.object({ query: z.string().trim().min(1).max(60) }),
    risk: 'safe',
    category: 'finance',
    describe: (i) => ({ title: 'Stock search', detail: i.query }),
    run: async (i, ctx) => {
      const hits = await market(ctx).search(i.query)
      return hits.length ? hits.slice(0, 12).map((h) => `${h.symbol} — ${h.name} (${h.exchange}${h.country ? `, ${h.country}` : ''}${h.currency ? `, ${h.currency}` : ''}${h.type ? `, ${h.type}` : ''})`).join('\n') : 'No matches.'
    }
  }),
  defineTool({
    name: 'tickr_news',
    description: 'Recent news about a company (from the configured news source), each with its source, link and publication date. Present headlines as reported, not as confirmed facts.',
    schema: z.object({ symbol: symbolArg, exchange: exchangeArg, company: z.string().max(120).optional() }),
    risk: 'safe',
    category: 'finance',
    describe: (i) => ({ title: 'Company news', detail: i.symbol }),
    run: async (i, ctx) => {
      const n = await market(ctx).news(i.symbol.toUpperCase(), i.exchange.toUpperCase(), i.company)
      if (!n.available) return `News unavailable: ${n.message}`
      return n.items.length ? n.items.map((x) => `- ${x.title} — ${x.source}${x.publishedAt ? `, ${x.publishedAt.slice(0, 10)}` : ''} ${x.url}`).join('\n') : 'No recent news found.'
    }
  }),
  defineTool({
    name: 'tickr_record_trade',
    description: 'Record a buy or sell the USER says they already made at their broker (it updates their holding with average cost and realised gain). JARVIS never places trades — this only records one. Ask for anything missing (account, shares, price, date).',
    schema: z.object({
      accountId: z.number().int().positive().describe('the investment account (from finance tools)'),
      symbol: symbolArg,
      exchange: exchangeArg,
      side: z.enum(['buy', 'sell']),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      shares: z.number().positive(),
      price: z.number().positive().describe('price per share in the trade currency'),
      fees: z.number().min(0).default(0),
      currency: z.string().regex(/^[A-Z]{3}$/).optional()
    }),
    risk: 'confirm',
    defaultMode: 'ask',
    category: 'finance',
    describe: (i) => ({ title: `Record ${i.side}: ${i.shares} ${i.symbol} @ ${i.price}`, detail: `${i.date}${i.fees ? ` · fees ${i.fees}` : ''}`, setting: 'Your investment records', reversible: 'Yes: undo the most recent trade in Investments.', level: 2 }),
    run: async (i, ctx) => {
      const r = market(ctx).recordTrade({ accountId: i.accountId, symbol: i.symbol, exchange: i.exchange, side: i.side, date: i.date, quantityMicro: Math.round(i.shares * 1e6), priceMicro: Math.round(i.price * 1e6), feesMinor: Math.round(i.fees * 100), currency: i.currency }, 'jarvis')
      return `Recorded ${i.side} of ${i.shares} ${r.trade.symbol} at ${i.price} ${r.trade.currency}.${r.trade.realized !== null ? ` Realised ${(r.trade.realized / 100).toFixed(2)} ${r.trade.currency}.` : ''} Holding now ${(r.holding?.quantityMicro ?? 0) / 1e6} shares.`
    }
  })
]
