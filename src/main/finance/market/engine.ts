// TICKR 4.0 data engine: listing resolution, pricing a holding the moment it changes, listing fixes,
// per-listing data quality, the Data Health Centre, and the independent stages of a stock analysis
// (each fast on its own, sharing the market service's cache and in-flight requests).
import type { Candle, MarketQuote, NewsItem, Section } from '@shared/finance/market'
import { fundamental, maxDrawdown, percentile, type AnnualFinancials, type FundamentalReport } from '@shared/finance/intel'
import { trendReport } from '@shared/finance/trend'
import { canonicalId, isCanadianExchange, isUsExchange, listingRank, normaliseExchange, parseTicker, providerSymbols } from '@shared/finance/symbols'
import { dataQuality, priceStatus, FULL_HISTORY, type DataHealthView, type DataQuality, type ListingFix, type ListingHealth, type PriceStatus, type ResolvedListing, type StageState, type TrendStage } from '@shared/finance/tickr4'
import { PROVIDERS, type MarketService } from './service'
import { marketsOpen } from './hours'

const D = 86_400_000

export interface EngineDeps {
  market: MarketService
  now?: () => Date
  /** When the scheduled price refresh runs next (ISO), when known. */
  nextRefresh?: () => string | null
  log?: (msg: string, e?: unknown) => void
}

export interface RiskStage {
  volatility: number | null
  maxDrawdown1y: number | null
  /** 5th-percentile daily return over the last year (historical, not a forecast). */
  worstDay5pct: number | null
  /** Moves of one and two typical months (±1σ/±2σ of monthly returns implied by daily volatility). */
  scenarios: { label: string; move: number }[]
  weight: number | null
  notes: string[]
}

export class TickrEngine {
  constructor(private d: EngineDeps) {}
  private get m(): MarketService {
    return this.d.market
  }
  private now(): Date {
    return this.d.now?.() ?? new Date()
  }

  // ------------------------------------------------------------ identity

  /** Resolve what the user typed to one listing, confirmed by symbol search when a source is on. */
  async resolve(input: string, exchange?: string | null): Promise<ResolvedListing> {
    const p = parseTicker(input, exchange ?? null)
    if (!p) throw new Error(`“${input}” is not a valid ticker symbol.`)
    let hits: { symbol: string; exchange: string; name: string; currency: string | null; country: string | null; type: string | null }[] = []
    try {
      hits = (await this.m.search(p.symbol))
        .map((h) => ({ ...h, ...(parseTicker(h.symbol, h.exchange) ?? { symbol: h.symbol.toUpperCase(), exchange: normaliseExchange(h.exchange) }) }))
        .filter((h) => h.symbol === p.symbol)
    } catch (e) {
      this.d.log?.('tickr resolve search failed', e)
    }
    const sameUs = (a: string, b: string) => a === b || (isUsExchange(a) && isUsExchange(b) && (a === '' || b === ''))
    const ranked = [...hits].sort((a, b) => listingRank(a.exchange, a.type) - listingRank(b.exchange, b.type))
    const pick = p.exchange ? hits.find((h) => sameUs(h.exchange, p.exchange)) : ranked[0]
    const alternatives = ranked.filter((h) => h !== pick).slice(0, 6).map((h) => ({ symbol: h.symbol, exchange: h.exchange, name: h.name, currency: h.currency }))
    if (!pick) {
      const msg = hits.length ? `${p.symbol} isn't listed on ${p.exchange || 'a US exchange'}; it trades on ${[...new Set(hits.map((h) => h.exchange || 'US'))].slice(0, 4).join(', ')}.` : `No listing found for ${p.symbol}${p.exchange ? ` on ${p.exchange}` : ''} in the symbol search; it will be saved as typed.`
      return { ...p, canonicalId: canonicalId(p.symbol, p.exchange), name: null, currency: null, country: null, type: null, verified: false, alternatives, message: msg }
    }
    const ex = p.exchange && pick.exchange === '' ? p.exchange : pick.exchange
    this.remember(pick.symbol, ex, pick.name, pick.currency, pick.country, pick.type, 'symbol search')
    return { symbol: pick.symbol, exchange: ex, canonicalId: canonicalId(pick.symbol, ex), name: pick.name, currency: pick.currency, country: pick.country, type: pick.type, verified: true, alternatives, message: `${pick.name} — ${ex || 'US'}${pick.currency ? ` · ${pick.currency}` : ''}` }
  }

  /** Record a listing's canonical identity and provider spellings. */
  remember(symbol: string, exchange: string, name: string | null, currency: string | null, country: string | null, type: string | null, source: string): void {
    const ps = providerSymbols(symbol, exchange)
    const t = this.now().toISOString()
    this.m.db
      .prepare(
        `INSERT INTO fin_securities (canonical_id, symbol, exchange, name, currency, country, type, yahoo, td_symbol, td_exchange, verified_at, source, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(canonical_id) DO UPDATE SET name = coalesce(nullif(excluded.name, ''), name), currency = coalesce(excluded.currency, currency), country = coalesce(excluded.country, country), type = coalesce(excluded.type, type), yahoo = excluded.yahoo, td_symbol = excluded.td_symbol, td_exchange = excluded.td_exchange, verified_at = coalesce(excluded.verified_at, verified_at), source = excluded.source, updated_at = excluded.updated_at`
      )
      .run(canonicalId(symbol, exchange), symbol.toUpperCase(), normaliseExchange(exchange), name ?? '', currency, country, type, ps.yahoo, ps.twelveData.symbol, ps.twelveData.exchange, source === 'symbol search' ? t : null, source, t)
  }

  // ------------------------------------------------------------ pricing

  /**
   * Price one listing now (after a holding is added or edited), unless a market price under two minutes
   * old exists. Also warms its daily history so the trend appears without another wait. Never throws.
   */
  async priceListing(symbol: string, exchange: string): Promise<{ priced: boolean; reason: string | null }> {
    if (this.m.routeReason(exchange)) return { priced: false, reason: this.m.routeReason(exchange) }
    const led = this.m.finance.ledger
    const q = led.latestQuoteFrom(symbol, exchange, [...PROVIDERS], true)
    try {
      if (!q || this.now().getTime() - Date.parse(q.asOf) > 2 * 60_000) await this.m.quote(symbol, exchange)
      // A holding in another currency has no value until today's exchange rate is recorded (cached 6 h).
      await this.m.refreshFx().catch((e) => this.d.log?.('tickr fx refresh failed', e))
      void this.m.bars(symbol, exchange).catch(() => undefined)
      return { priced: true, reason: null }
    } catch (e) {
      return { priced: false, reason: e instanceof Error ? e.message : String(e) }
    }
  }

  /** Holdings filed under an exchange where their ticker doesn't trade, each with the listing it most likely is. */
  async listingFixes(): Promise<ListingFix[]> {
    const out: ListingFix[] = []
    for (const c of await this.m.checkListings()) {
      if (c.listed) continue
      const best = c.suggestions[0]
      if (!best) continue
      const to = normaliseExchange(best.exchange)
      if (to === normaliseExchange(c.exchange)) continue
      out.push({ holdingId: c.id, symbol: c.symbol, from: c.exchange, to, name: best.name || null, currency: best.currency, reason: c.message })
    }
    return out
  }

  /** Move holdings to the listings the user confirmed; their shares and cost stay as recorded. */
  async applyListingFixes(fixes: { holdingId: number; exchange: string }[]): Promise<{ moved: number; priced: number }> {
    let moved = 0
    let priced = 0
    for (const f of fixes) {
      this.m.moveListing(f.holdingId, normaliseExchange(f.exchange))
      moved++
      const h = this.m.finance.ledger.holding(f.holdingId)
      if (h && (await this.priceListing(h.symbol, h.exchange)).priced) priced++
    }
    return { moved, priced }
  }

  // ------------------------------------------------------------ quality

  /** Daily bars already stored for a listing (no request), with whichever source has the most. */
  cachedBars(symbol: string, exchange: string): Candle[] | null {
    let best: Candle[] | null = null
    for (const key of [`hist:${symbol}:${exchange}:1day:300`, `yhist:${symbol}:${exchange}:2y`]) {
      const r = this.m.db.prepare('SELECT value FROM fin_market_cache WHERE key = ?').get(key) as { value: string } | undefined
      const v = r ? (JSON.parse(r.value) as { ok?: Candle[] }).ok : undefined
      if (v && (!best || v.length > best.length)) best = v
    }
    return best
  }

  status(symbol: string, exchange: string): PriceStatus {
    const q = this.m.finance.ledger.latestQuoteDetail(symbol, exchange)
    return priceStatus(q, { now: this.now(), open: marketsOpen(this.now()), northAmerican: isUsExchange(exchange) || isCanadianExchange(exchange), providers: PROVIDERS })
  }

  /** Price status, history coverage, trend and quality for one listing, from stored data only. */
  listingHealth(symbol: string, exchange: string, o: { name?: string; held?: boolean; watched?: boolean } = {}): ListingHealth {
    const q = this.m.finance.ledger.latestQuoteDetail(symbol, exchange)
    const status = this.status(symbol, exchange)
    const bars = this.cachedBars(symbol, exchange)
    const trend = bars && bars.length >= 31 ? trendReport(bars).overall : bars ? 'insufficient' : null
    const issueRaw = this.m.kv(`listing:issue:${symbol.toUpperCase()}:${exchange}`)
    const issue = issueRaw ? (JSON.parse(issueRaw) as { message: string }).message : this.m.routeReason(exchange)
    const ps = providerSymbols(symbol, exchange)
    return {
      canonicalId: canonicalId(symbol, exchange),
      symbol: symbol.toUpperCase(),
      exchange,
      name: o.name ?? '',
      held: !!o.held,
      watched: !!o.watched,
      price: q ? (q.priceMicro ?? q.price * 10_000) / 1e6 : null,
      currency: q?.currency ?? null,
      status,
      historyBars: bars?.length ?? null,
      historyAsOf: bars?.length ? bars[bars.length - 1].t : null,
      trend,
      quality: issueRaw ? 'unavailable' : dataQuality(status.kind, bars?.length ?? null),
      issue,
      sources: this.m.sourcesFor(exchange),
      providerSymbols: { yahoo: ps.yahoo, twelveData: ps.twelveData.exchange ? `${ps.twelveData.symbol} (${ps.twelveData.exchange})` : ps.twelveData.symbol }
    }
  }

  /** Everything the Data Health Centre shows. Reads stored data; makes no market requests. */
  dataHealth(): DataHealthView {
    const led = this.m.finance.ledger
    const seen = new Map<string, { symbol: string; exchange: string; name: string; held: boolean; watched: boolean }>()
    for (const h of led.holdings()) {
      if (h.quantityMicro <= 0 || h.assetClass === 'cash') continue
      const k = canonicalId(h.symbol, h.exchange)
      seen.set(k, { symbol: h.symbol, exchange: h.exchange, name: h.name || seen.get(k)?.name || '', held: true, watched: !!seen.get(k)?.watched })
    }
    const watched = this.m.db.prepare('SELECT symbol, exchange, name FROM fin_watchlist UNION SELECT symbol, exchange, name FROM tickr_list_items').all() as { symbol: string; exchange: string; name: string }[]
    for (const w of watched) {
      const k = canonicalId(w.symbol, w.exchange)
      const cur = seen.get(k)
      seen.set(k, { symbol: w.symbol, exchange: w.exchange, name: cur?.name || w.name || '', held: !!cur?.held, watched: true })
    }
    const listings = [...seen.values()].map((x) => this.listingHealth(x.symbol, x.exchange, x)).sort((a, b) => Number(b.held) - Number(a.held) || a.symbol.localeCompare(b.symbol))
    const counts: Record<DataQuality, number> = { healthy: 0, delayed: 0, stale: 0, partial: 0, unavailable: 0 }
    for (const l of listings) counts[l.quality]++
    const cache = this.m.db.prepare('SELECT count(*) AS n, sum(expires_at > ?) AS fresh FROM fin_market_cache').get(this.now().toISOString()) as { n: number; fresh: number | null }
    const st = this.m.status()
    const td = this.m.provider.minuteUsage()
    return {
      generatedAt: this.now().toISOString(),
      marketOpen: marketsOpen(this.now()),
      providers: this.m.health() as DataHealthView['providers'],
      rate: { twelveData: st.twelveData ? { minute: td.used, perMinute: td.limit, today: this.m.provider.usedToday(), dailyLimit: st.dailyLimit } : null, yahoo: (({ used, limit }) => ({ minute: used, perMinute: limit }))(this.m.yahoo.minuteUsage()) },
      lastRefresh: st.lastRefresh,
      lastError: st.lastError || null,
      nextRefresh: this.d.nextRefresh?.() ?? null,
      tracked: listings.length,
      coverage: { full: listings.filter((l) => (l.historyBars ?? 0) >= FULL_HISTORY).length, partial: listings.filter((l) => l.historyBars !== null && l.historyBars < FULL_HISTORY).length, none: listings.filter((l) => l.historyBars === null).length },
      counts,
      cache: { entries: cache.n, fresh: cache.fresh ?? 0, expired: cache.n - (cache.fresh ?? 0), sharedNow: this.m.inflightCount() },
      listings
    }
  }

  /** Refresh one listing on request: its price and its daily history (bypassing nothing but the 2-minute rule). */
  async refreshListing(symbol: string, exchange: string): Promise<ListingHealth> {
    const r = await this.priceListing(symbol, exchange)
    if (!r.priced && r.reason) throw new Error(r.reason)
    await this.m.bars(symbol, exchange).catch(() => undefined)
    return this.listingHealth(symbol, exchange)
  }

  // ------------------------------------------------------------ analysis stages

  private async stage<T>(fn: () => Promise<T>): Promise<StageState<T>> {
    const t = Date.now()
    try {
      const data = await fn()
      return { state: 'done', at: this.now().toISOString(), ms: Date.now() - t, data }
    } catch (e) {
      return { state: 'unavailable', at: this.now().toISOString(), ms: Date.now() - t, reason: e instanceof Error ? e.message : String(e) }
    }
  }

  private benchmark(exchange: string): { symbol: string; exchange: string; name: string } {
    return isCanadianExchange(exchange) ? { symbol: 'XIU', exchange: 'TSX', name: 'S&P/TSX 60 (XIU)' } : { symbol: 'SPY', exchange: '', name: 'S&P 500 (SPY)' }
  }

  stageQuote(symbol: string, exchange: string): Promise<StageState<{ quote: MarketQuote; status: PriceStatus }>> {
    return this.stage(async () => {
      const quote = await this.m.quote(symbol, exchange)
      return { quote, status: this.status(symbol, exchange) }
    })
  }

  stageTrend(symbol: string, exchange: string): Promise<StageState<TrendStage>> {
    return this.stage(async () => {
      const b = this.benchmark(exchange)
      const [bars, bench] = await Promise.all([this.m.bars(symbol, exchange), b.symbol === symbol.toUpperCase() ? Promise.resolve(null) : this.m.bars(b.symbol, b.exchange).catch(() => null)])
      if (!bars.length) throw new Error('The source returned no price history for this listing.')
      return { report: trendReport(bars, bench ? { name: b.name, bars: bench } : null), benchmark: b.name, source: this.m.sourcesFor(exchange)[0] ?? null }
    })
  }

  stageFundamentals(symbol: string, exchange: string): Promise<StageState<{ data: AnnualFinancials; report: FundamentalReport }>> {
    return this.stage(async () => {
      const data = await this.m.financials(symbol, exchange)
      return { data, report: fundamental(data) }
    })
  }

  stageNews(symbol: string, exchange: string): Promise<StageState<{ items: NewsItem[] }>> {
    return this.stage(async () => {
      const n: Section<{ items: NewsItem[] }> = await this.m.news(symbol, exchange)
      if (!n.available) throw new Error(n.message)
      return { items: n.items }
    })
  }

  stageRisk(symbol: string, exchange: string): Promise<StageState<RiskStage>> {
    return this.stage(async () => {
      const bars = await this.m.bars(symbol, exchange)
      const c = bars.map((b) => b.close)
      if (c.length < 21) throw new Error('Not enough price history to measure risk (needs at least a month).')
      const r = c.slice(-253).slice(1).map((x, i) => x / c.slice(-253)[i] - 1)
      const mu = r.reduce((a, x) => a + x, 0) / r.length
      const sd = Math.sqrt(r.reduce((a, x) => a + (x - mu) ** 2, 0) / Math.max(1, r.length - 1))
      const month = sd * Math.sqrt(21)
      const intel = this.m.portfolioIntel()
      const held = intel.holdings.filter((h) => h.symbol === symbol.toUpperCase() && h.exchange === exchange)
      const weight = held.length ? held.reduce((a, h) => a + (h.weight ?? 0), 0) : null
      return {
        volatility: sd * Math.sqrt(252),
        maxDrawdown1y: maxDrawdown(c.slice(-252)),
        worstDay5pct: percentile(r, 0.05),
        scenarios: [
          { label: 'A typical bad month (−1σ)', move: -month },
          { label: 'A severe month (−2σ)', move: -2 * month },
          { label: 'A typical good month (+1σ)', move: month }
        ],
        weight,
        notes: [`Measured from ${r.length} daily returns; history describes the past, not a forecast.`, ...(r.length < 200 ? ['Less than a year of history: these risk figures are less reliable.'] : [])]
      }
    })
  }

  /** Each held listing's trend and data quality from stored data (for the portfolio table; no requests). */
  holdingSignals(): Record<string, { trend: ListingHealth['trend']; quality: DataQuality; status: PriceStatus }> {
    const out: Record<string, { trend: ListingHealth['trend']; quality: DataQuality; status: PriceStatus }> = {}
    for (const h of this.m.finance.ledger.holdings()) {
      const k = `${h.symbol}:${h.exchange}`
      if (out[k] || h.quantityMicro <= 0) continue
      const l = this.listingHealth(h.symbol, h.exchange)
      out[k] = { trend: l.trend, quality: l.quality, status: l.status }
    }
    return out
  }

  /** Stale-price check: listings whose market price should have refreshed by now. */
  stale(): string[] {
    return this.dataHealth()
      .listings.filter((l) => l.held && (l.quality === 'stale' || l.quality === 'unavailable'))
      .map((l) => `${l.symbol}${l.exchange ? `:${l.exchange}` : ''}`)
  }

  /** Days since a timestamp (for messages). */
  static ageDays(asOf: string | null, now = new Date()): number | null {
    return asOf ? (now.getTime() - Date.parse(asOf)) / D : null
  }
}
