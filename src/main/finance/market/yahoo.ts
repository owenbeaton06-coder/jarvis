// Yahoo Finance public chart/search/fundamentals endpoints — a keyless, delayed fallback for TickR.
// Used when the configured licensed providers (Twelve Data, Alpha Vantage) cannot price a listing
// (e.g. CSE, Cboe Canada, OTC, or TSX on a basic plan), when their daily budget is spent, and for the
// annual financial statements the basic plans do not include. Everything is labelled "Yahoo Finance"
// and "Delayed"; nothing here is ever presented as real-time. Only ticker symbols and search text are
// sent. Requests are throttled and every answer is cached by the caller (MarketService).
import type { Candle, MarketQuote, NewsItem, SearchHit } from '@shared/finance/market'
import type { AnnualFinancials } from '@shared/finance/intel'
import { MarketError } from './twelvedata'
import { parseTicker, providerSymbols } from '@shared/finance/symbols'

export const YAHOO = 'Yahoo Finance'


const FROM_YAHOO: Record<string, string> = { TOR: 'TSX', VAN: 'TSXV', CNQ: 'CSE', NEO: 'NEO', NYQ: 'NYSE', NMS: 'NASDAQ', NGM: 'NASDAQ', NCM: 'NASDAQ', ASE: 'NYSE', PCX: 'NYSE', BTS: 'NYSE', PNK: 'OTC', OQB: 'OTC', OQX: 'OTC', OEM: 'OTC', OBB: 'OTC', LSE: 'LSE', ASX: 'ASX', HKG: 'HKEX', GER: 'XETRA', FRA: 'FRA', PAR: 'EPA', AMS: 'AMS', EBS: 'SIX', JPX: 'TSE' }
const COUNTRY: Record<string, string> = { TSX: 'Canada', TSXV: 'Canada', CSE: 'Canada', NEO: 'Canada', NYSE: 'United States', NASDAQ: 'United States', OTC: 'United States', LSE: 'United Kingdom', ASX: 'Australia', HKEX: 'Hong Kong', XETRA: 'Germany', FRA: 'Germany', EPA: 'France', AMS: 'Netherlands', SIX: 'Switzerland', TSE: 'Japan' }

export function yahooSymbol(symbol: string, exchange: string): string {
  const s = symbol.toUpperCase()
  if (s.startsWith('^') || s.includes('=')) return s
  const p = parseTicker(s, exchange || null) ?? { symbol: s.replace(/\.(TO|V|CN|NE|TRT|TRV)$/, ''), exchange }
  return providerSymbols(p.symbol, p.exchange).yahoo
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

export interface YahooDeps {
  fetch?: (url: string, init?: RequestInit) => Promise<Response>
  now?: () => Date
  base?: string
  /** Pause before the single retry (default 500 ms). */
  retryMs?: number
  /** Called after each request (provider health). */
  observe?: (ok: boolean, ms: number, error?: string) => void
}

export class Yahoo {
  readonly name = YAHOO
  private recent: number[] = []
  constructor(private d: YahooDeps = {}) {}

  /** Requests in the last minute (Yahoo is throttled to 90). */
  minuteUsage(): { used: number; limit: number } {
    const t = Date.now()
    return { used: this.recent.filter((x) => t - x < 60_000).length, limit: 90 }
  }
  private now(): Date {
    return this.d.now?.() ?? new Date()
  }

  private async get(path: string, host = 'query1'): Promise<Record<string, unknown>> {
    // Gentle: at most 90 requests a minute from this app. A burst waits its turn (up to 30 s) instead of failing.
    for (let waited = 0; ; ) {
      const t = Date.now()
      this.recent = this.recent.filter((x) => t - x < 60_000)
      if (this.recent.length < 90) break
      const pause = 60_000 - (t - this.recent[0]) + 50
      if (waited + pause > 30_000) throw new MarketError('rate-limited', 'Yahoo Finance: too many requests this minute; try again shortly.')
      await new Promise((r) => setTimeout(r, pause))
      waited += pause
    }
    this.recent.push(Date.now())
    const started = Date.now()
    let res: Response
    const once = () => (this.d.fetch ?? fetch)(`${this.d.base ?? `https://${host}.finance.yahoo.com`}${path}`, { signal: AbortSignal.timeout(15_000), headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh) JARVIS-TickR/4.0', Accept: 'application/json' } })
    const pause = () => new Promise((r) => setTimeout(r, this.d.retryMs ?? 500))
    try {
      // One retry after a short pause for a dropped connection or a server error.
      res = await once().catch(async () => (await pause(), once()))
      if (res.status >= 500) (await pause(), (res = await once()))
    } catch (e) {
      const m = `Yahoo Finance could not be reached (${e instanceof Error ? e.message : String(e)}).`
      this.d.observe?.(false, Date.now() - started, m)
      throw new MarketError('error', m)
    }
    if (res.status === 429) {
      this.d.observe?.(false, Date.now() - started, 'rate limited (HTTP 429)')
      throw new MarketError('rate-limited', 'Yahoo Finance is rate-limiting requests; cached data is shown until it allows more.')
    }
    let body: Record<string, unknown>
    try {
      body = (await res.json()) as Record<string, unknown>
    } catch {
      const m = `Yahoo Finance returned an unreadable response (HTTP ${res.status}).`
      this.d.observe?.(false, Date.now() - started, m)
      throw new MarketError('error', m)
    }
    this.d.observe?.(res.ok || res.status === 404, Date.now() - started, res.ok ? undefined : `HTTP ${res.status}`)
    return body
  }

  private async chart(symbol: string, exchange: string, range: string, interval: string): Promise<{ meta: Record<string, unknown>; ts: number[]; q: Record<string, (number | null)[]>; adj: (number | null)[] | null }> {
    const ys = yahooSymbol(symbol, exchange)
    const body = await this.get(`/v8/finance/chart/${encodeURIComponent(ys)}?range=${range}&interval=${interval}&includePrePost=false&events=div%2Csplit`)
    const chart = body.chart as { result?: Record<string, unknown>[] | null; error?: { description?: string } | null } | undefined
    const r = chart?.result?.[0]
    if (!r) throw new MarketError('not-found', `Yahoo Finance has no data for ${ys}${chart?.error?.description ? ` (${chart.error.description})` : ''}.`)
    const ind = (r.indicators ?? {}) as { quote?: Record<string, (number | null)[]>[]; adjclose?: { adjclose?: (number | null)[] }[] }
    return { meta: (r.meta ?? {}) as Record<string, unknown>, ts: (r.timestamp as number[] | undefined) ?? [], q: ind.quote?.[0] ?? {}, adj: ind.adjclose?.[0]?.adjclose ?? null }
  }

  async quote(symbol: string, exchange: string): Promise<MarketQuote> {
    const { meta, ts, q } = await this.chart(symbol, exchange, '5d', '1d')
    const price = num(meta.regularMarketPrice)
    if (price === null) throw new MarketError('not-found', `Yahoo Finance returned no price for ${yahooSymbol(symbol, exchange)}.`)
    const closes = (q.close ?? []).map((c, i) => ({ c, t: ts[i] })).filter((x) => x.c !== null)
    const t = num(meta.regularMarketTime)
    const asOf = t ? new Date(t * 1000).toISOString() : null
    // Previous session's close: the second-to-last daily close (chartPreviousClose is the close before the range).
    const lastDay = t ? new Date(t * 1000).toISOString().slice(0, 10) : null
    const prior = [...closes].reverse().find((x) => new Date(x.t * 1000).toISOString().slice(0, 10) !== lastDay)
    const previousClose = prior ? (prior.c as number) : num(meta.chartPreviousClose)
    const stale = !!asOf && this.now().getTime() - Date.parse(asOf) > 4 * 86_400_000
    const exch = FROM_YAHOO[String(meta.exchangeName ?? '')] ?? exchange
    return {
      symbol: symbol.toUpperCase(),
      exchange,
      mic: null,
      name: String(meta.longName ?? meta.shortName ?? symbol.toUpperCase()),
      currency: String(meta.currency ?? 'USD').toUpperCase(),
      price,
      previousClose,
      change: previousClose !== null ? price - previousClose : null,
      changePct: previousClose ? ((price - previousClose) / previousClose) * 100 : null,
      open: null,
      high: num(meta.regularMarketDayHigh),
      low: num(meta.regularMarketDayLow),
      volume: num(meta.regularMarketVolume),
      avgVolume: null,
      week52High: num(meta.fiftyTwoWeekHigh),
      week52Low: num(meta.fiftyTwoWeekLow),
      marketOpen: null,
      stamp: { freshness: stale ? 'stale' : 'delayed', asOf, source: YAHOO, note: `Delayed price from Yahoo Finance (${String(meta.fullExchangeName ?? exch)}); free fallback source, not real-time.` }
    }
  }

  /** Bars, oldest first: intraday (5m/30m, timestamped), daily, weekly or monthly. */
  async history(symbol: string, exchange: string, range: '1d' | '5d' | '1mo' | '3mo' | '6mo' | 'ytd' | '1y' | '2y' | '5y' | 'max', interval: '5m' | '30m' | '1d' | '1wk' | '1mo' = '1d'): Promise<Candle[]> {
    const { ts, q } = await this.chart(symbol, exchange, range, interval)
    const intraday = interval.endsWith('m') && interval !== '1mo'
    const out: Candle[] = []
    ts.forEach((t, i) => {
      const close = q.close?.[i]
      if (close === null || close === undefined || !Number.isFinite(close)) return
      const at = new Date(t * 1000).toISOString()
      out.push({ t: intraday ? at.slice(0, 16) + 'Z' : at.slice(0, 10), open: q.open?.[i] ?? null, high: q.high?.[i] ?? null, low: q.low?.[i] ?? null, close, volume: q.volume?.[i] ?? null })
    })
    // One bar per period (Yahoo can repeat the current partial bar).
    return out.filter((c, i) => i === out.length - 1 || out[i + 1].t !== c.t)
  }

  async search(query: string): Promise<{ hits: (SearchHit & { sector: string | null; industry: string | null })[]; news: NewsItem[] }> {
    const body = await this.get(`/v1/finance/search?q=${encodeURIComponent(query)}&quotesCount=12&newsCount=10&enableFuzzyQuery=false`)
    const quotes = (body.quotes as Record<string, unknown>[] | undefined) ?? []
    const hits = quotes
      .filter((x) => typeof x.symbol === 'string' && ['EQUITY', 'ETF', 'MUTUALFUND', 'INDEX'].includes(String(x.quoteType)))
      .map((x) => {
        const ys = String(x.symbol)
        const exchange = FROM_YAHOO[String(x.exchange ?? '')] ?? ''
        const symbol = ys.replace(/\.(TO|V|CN|NE|L|AX|HK|DE|F|PA|AS|SW|T)$/, '').replace(/-/g, '.')
        return { symbol, name: String(x.longname ?? x.shortname ?? symbol), exchange, mic: null, country: COUNTRY[exchange] ?? null, currency: null, type: String(x.typeDisp ?? x.quoteType ?? ''), sector: (x.sectorDisp as string) ?? (x.sector as string) ?? null, industry: (x.industryDisp as string) ?? (x.industry as string) ?? null }
      })
    return { hits, news: this.parseNews(body) }
  }

  private parseNews(body: Record<string, unknown>): NewsItem[] {
    return ((body.news as Record<string, unknown>[] | undefined) ?? [])
      .filter((n) => typeof n.title === 'string' && typeof n.link === 'string')
      .map((n) => ({ title: String(n.title), url: String(n.link), source: String(n.publisher ?? 'Yahoo Finance'), publishedAt: typeof n.providerPublishTime === 'number' ? new Date(n.providerPublishTime * 1000).toISOString() : null, summary: '' }))
  }

  /** Recent headlines that mention the company (publisher and time from Yahoo's search). */
  async news(symbol: string, exchange: string): Promise<NewsItem[]> {
    const body = await this.get(`/v1/finance/search?q=${encodeURIComponent(yahooSymbol(symbol, exchange))}&quotesCount=0&newsCount=12`)
    return this.parseNews(body)
  }

  /** A predefined Yahoo screen (candidates only; TickR scores each one itself). */
  async screen(id: string, count = 25): Promise<{ symbol: string; name: string; exchange: string }[]> {
    const r = await this.get(`/v1/finance/screener/predefined/saved?scrIds=${encodeURIComponent(id)}&count=${count}`)
    const quotes = ((r.finance as { result?: { quotes?: Record<string, unknown>[] }[] } | undefined)?.result?.[0]?.quotes ?? [])
    return quotes.filter((x) => typeof x.symbol === 'string').map((x) => ({ symbol: String(x.symbol), name: String(x.longName ?? x.shortName ?? x.symbol), exchange: FROM_YAHOO[String(x.exchange ?? '')] ?? '' }))
  }

  /** Annual statements (revenue, profit, cash flow, balance sheet) and trailing valuation ratios. */
  async financials(symbol: string, exchange: string): Promise<AnnualFinancials> {
    const ys = yahooSymbol(symbol, exchange)
    const annual = ['TotalRevenue', 'OperatingRevenue', 'GrossProfit', 'OperatingIncome', 'NetIncome', 'DilutedEPS', 'FreeCashFlow', 'OperatingCashFlow', 'CapitalExpenditure', 'TotalDebt', 'CashAndCashEquivalents', 'StockholdersEquity', 'InvestedCapital', 'TotalAssets', 'CurrentAssets', 'CurrentLiabilities', 'DilutedAverageShares', 'OrdinarySharesNumber']
    // Valuation measures are published per quarter end ("quarterly…Ratio"); the latest one is used.
    const ratiosList = ['PeRatio', 'ForwardPeRatio', 'PsRatio', 'PbRatio', 'EnterprisesValueEBITDARatio', 'MarketCap']
    const types = [...annual.map((a) => `annual${a}`), ...ratiosList.map((t) => `quarterly${t}`), ...ratiosList.map((t) => `trailing${t}`)].join(',')
    const p2 = Math.floor(this.now().getTime() / 1000)
    const body = await this.get(`/ws/fundamentals-timeseries/v1/finance/timeseries/${encodeURIComponent(ys)}?type=${types}&period1=${p2 - 6 * 366 * 86400}&period2=${p2}`)
    const ts = body.timeseries as { result?: Record<string, unknown>[] } | undefined
    const years = new Map<string, Record<string, number | null>>()
    const ratios: Record<string, { value: number; asOf: string }> = {}
    let currency: string | null = null
    for (const r of ts?.result ?? []) {
      const type = ((r.meta as { type?: string[] })?.type ?? [])[0]
      if (!type) continue
      const rows = (r[type] as ({ asOfDate: string; currencyCode?: string; reportedValue?: { raw?: number } } | null)[] | undefined) ?? []
      for (const row of rows) {
        const v = row?.reportedValue?.raw
        if (!row || typeof v !== 'number') continue
        if (type.startsWith('trailing') || type.startsWith('quarterly')) {
          const k = type.replace(/^(trailing|quarterly)/, '')
          if (!ratios[k] || row.asOfDate > ratios[k].asOf) ratios[k] = { value: v, asOf: row.asOfDate }
          continue
        }
        if (row.currencyCode && !currency) currency = row.currencyCode
        const y = years.get(row.asOfDate) ?? {}
        y[type.slice(6)] = v
        years.set(row.asOfDate, y)
      }
    }
    if (!years.size && !Object.keys(ratios).length) throw new MarketError('not-found', `Yahoo Finance has no financial statements for ${ys}.`)
    const g = (y: Record<string, number | null>, k: string) => (typeof y[k] === 'number' ? (y[k] as number) : null)
    return {
      symbol: symbol.toUpperCase(),
      currency,
      years: [...years.entries()]
        .sort((a, b) => (a[0] < b[0] ? -1 : 1))
        .map(([date, y]) => ({
          fiscalDate: date,
          revenue: g(y, 'TotalRevenue') ?? g(y, 'OperatingRevenue'),
          grossProfit: g(y, 'GrossProfit'),
          operatingIncome: g(y, 'OperatingIncome'),
          netIncome: g(y, 'NetIncome'),
          epsDiluted: g(y, 'DilutedEPS'),
          freeCashFlow: g(y, 'FreeCashFlow'),
          operatingCashFlow: g(y, 'OperatingCashFlow'),
          capex: g(y, 'CapitalExpenditure'),
          totalDebt: g(y, 'TotalDebt'),
          cash: g(y, 'CashAndCashEquivalents'),
          equity: g(y, 'StockholdersEquity'),
          investedCapital: g(y, 'InvestedCapital'),
          totalAssets: g(y, 'TotalAssets'),
          currentAssets: g(y, 'CurrentAssets'),
          currentLiabilities: g(y, 'CurrentLiabilities'),
          shares: g(y, 'DilutedAverageShares') ?? g(y, 'OrdinarySharesNumber')
        })),
      marketCap: ratios.MarketCap?.value ?? null,
      trailingPe: ratios.PeRatio?.value ?? null,
      forwardPe: ratios.ForwardPeRatio?.value ?? null,
      priceToSales: ratios.PsRatio?.value ?? null,
      priceToBook: ratios.PbRatio?.value ?? null,
      evToEbitda: ratios.EnterprisesValueEBITDARatio?.value ?? null,
      ratiosAsOf: Object.values(ratios).map((r) => r.asOf).sort().pop() ?? null,
      source: YAHOO,
      fetchedAt: this.now().toISOString()
    }
  }
}
