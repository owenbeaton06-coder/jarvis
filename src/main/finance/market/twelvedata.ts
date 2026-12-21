import { AsyncLocalStorage } from 'node:async_hooks'
// Twelve Data (https://twelvedata.com) — the licensed market data provider behind TickR.
// The API key stays in the main process (Keychain vault). Only ticker symbols and search text are
// sent. Credits are budgeted per endpoint so JARVIS stays inside the plan's per-minute and daily
// limits; plan restrictions, unknown symbols and rate limits come back as typed errors that the UI
// shows honestly ("not on your plan") instead of guessing.
import { providerSymbols } from '@shared/finance/symbols'
import type { Candle, CompanyProfile, EarningsRow, Fundamentals, IncomeYear, MarketQuote, SearchHit } from '@shared/finance/market'

export type MarketErrorKind = 'no-key' | 'auth' | 'plan' | 'not-found' | 'rate-limited' | 'error'
export class MarketError extends Error {
  constructor(
    readonly kind: MarketErrorKind,
    message: string
  ) {
    super(message)
  }
}

/** Credits each endpoint costs (Twelve Data's documented weights; unknown ones counted conservatively). */
export const CREDITS: Record<string, number> = { quote: 1, time_series: 1, symbol_search: 1, exchange_rate: 1, api_usage: 1, profile: 10, earnings: 20, statistics: 50, income_statement: 100, logo: 1 }

const CANADIAN = new Set(['TSX', 'TSXV', 'NEO', 'CSE', 'XTSE', 'XTSX'])
export const isCanadian = (exchange: string) => CANADIAN.has(exchange.toUpperCase())

export interface Usage {
  plan: string | null
  perMinute: number | null
  usedToday: number
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : null
}
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)

export interface TwelveDataDeps {
  key: () => string | null
  fetch?: (url: string, init?: RequestInit) => Promise<Response>
  now?: () => Date
  /** Daily credit limit (800 on the free plan); null = no daily limit. */
  dailyLimit?: () => number | null
  /** Persisted daily usage (so restarts do not reset the budget). */
  usage?: { get: (day: string) => number; add: (day: string, n: number) => void }
  base?: string
  /** Longest an on-screen request waits for per-minute room before giving way to another source (default 1.5 s). */
  maxWaitMs?: number
}

/** Background work that may wait for per-minute room (e.g. the scheduled price refresh). */
export const patience = new AsyncLocalStorage<boolean>()
export const patiently = <T,>(fn: () => Promise<T>): Promise<T> => patience.run(true, fn)

/** Twelve Data's spelling of a listing (from the central symbol service). */
function tdArgs(symbol: string, exchange: string): { symbol: string; exchange: string | undefined } {
  const t = providerSymbols(symbol, exchange).twelveData
  return { symbol: t.symbol, exchange: t.exchange || undefined }
}

export class TwelveData {
  readonly name = 'Twelve Data'
  private perMinute = 8
  private window: { at: number; credits: number }[] = []
  private memUsage = new Map<string, number>()
  plan: string | null = null

  constructor(private d: TwelveDataDeps) {}

  private now(): Date {
    return this.d.now?.() ?? new Date()
  }
  private day(): string {
    return this.now().toISOString().slice(0, 10)
  }
  /** Credits used in the current one-minute window, and the plan's per-minute limit. */
  minuteUsage(): { used: number; limit: number } {
    const t = this.now().getTime()
    return { used: this.window.filter((w) => t - w.at < 60_000).reduce((a, w) => a + w.credits, 0), limit: this.perMinute }
  }
  usedToday(): number {
    return this.d.usage?.get(this.day()) ?? this.memUsage.get(this.day()) ?? 0
  }
  private spend(n: number): void {
    const day = this.day()
    if (this.d.usage) this.d.usage.add(day, n)
    else this.memUsage.set(day, (this.memUsage.get(day) ?? 0) + n)
  }

  /** Wait for per-minute room; refuse when the daily budget would be exceeded. */
  private async budget(credits: number, signal?: AbortSignal): Promise<void> {
    const limit = this.d.dailyLimit?.() ?? null
    if (limit !== null && this.usedToday() + credits > limit) throw new MarketError('rate-limited', `Today's Twelve Data budget (${limit} credits) is used up; prices refresh again tomorrow.`)
    let waited = 0
    for (;;) {
      const t = this.now().getTime()
      this.window = this.window.filter((w) => t - w.at < 60_000)
      const used = this.window.reduce((a, w) => a + w.credits, 0)
      if (used + credits <= this.perMinute || (!this.window.length && credits > this.perMinute)) break
      if (signal?.aborted) throw new MarketError('error', 'Stopped.')
      const wait = Math.max(250, 60_000 - (t - this.window[0].at))
      // Someone is waiting on screen: don't make them sit through the rest of the minute — fail fast so the
      // next source answers. Background refreshes (run "patiently") wait their turn instead.
      if (!patience.getStore() && waited + Math.min(wait, 5_000) > (this.d.maxWaitMs ?? 1_500)) throw Object.assign(new MarketError('rate-limited', `Twelve Data's per-minute limit (${this.perMinute} credits) is in use; another source answered instead.`), { local: true })
      waited += Math.min(wait, 5_000)
      await new Promise((r) => setTimeout(r, Math.min(wait, 5_000)))
    }
    this.window.push({ at: this.now().getTime(), credits })
    this.spend(credits)
  }

  private inflight = new Map<string, Promise<unknown>>()
  private get<T>(endpoint: string, params: Record<string, string | number | undefined>, signal?: AbortSignal): Promise<T> {
    const id = `${endpoint}:${JSON.stringify(params)}`
    let p = this.inflight.get(id) as Promise<T> | undefined
    if (!p) this.inflight.set(id, (p = this.send<T>(endpoint, params, signal).finally(() => this.inflight.delete(id))))
    return p
  }

  private async send<T>(endpoint: string, params: Record<string, string | number | undefined>, signal?: AbortSignal): Promise<T> {
    const key = this.d.key()
    if (!key) throw new MarketError('no-key', 'Add a Twelve Data API key (free at twelvedata.com) in Financial Intelligence → TickR to get market data.')
    await this.budget(CREDITS[endpoint] ?? 5, signal)
    const q = new URLSearchParams()
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') q.set(k, String(v))
    q.set('apikey', key)
    const url = `${this.d.base ?? 'https://api.twelvedata.com'}/${endpoint}?${q}`
    let res: Response
    const once = () => (this.d.fetch ?? fetch)(url, { signal: signal ?? AbortSignal.timeout(20_000), headers: { 'User-Agent': 'JARVIS-TickR/1.0' } })
    const pause = () => new Promise((r) => setTimeout(r, 600))
    try {
      // One retry after a short pause for a dropped connection or a server error.
      res = await once().catch(async (e) => (signal?.aborted ? Promise.reject(e) : (await pause(), once())))
      if (res.status >= 500) (await pause(), (res = await once()))
    } catch (e) {
      throw new MarketError('error', `Twelve Data could not be reached (${e instanceof Error ? e.message : String(e)}).`)
    }
    const text = await res.text()
    let body: Record<string, unknown>
    try {
      body = JSON.parse(text) as Record<string, unknown>
    } catch {
      throw new MarketError('error', `Twelve Data returned an unreadable response (HTTP ${res.status}).`)
    }
    if (body.status === 'error' || !res.ok) throw classify(num(body.code) ?? res.status, String(body.message ?? `HTTP ${res.status}`))
    return body as T
  }

  /** The key's plan and per-minute limit. */
  async usage(signal?: AbortSignal): Promise<Usage> {
    const r = await this.get<{ plan_category?: string; plan_limit?: number; current_usage?: number }>('api_usage', {}, signal)
    this.plan = str(r.plan_category)
    const pm = num(r.plan_limit)
    if (pm) this.perMinute = pm
    return { plan: this.plan, perMinute: pm, usedToday: this.usedToday() }
  }

  async quote(symbol: string, exchange: string, signal?: AbortSignal): Promise<MarketQuote> {
    const r = await this.get<Record<string, unknown>>('quote', { ...tdArgs(symbol, exchange) }, signal)
    return parseQuote(r, exchange, this.plan, this.now())
  }

  async history(symbol: string, exchange: string, o: { outputsize?: number; startDate?: string; interval?: '1day' | '1week' } = {}, signal?: AbortSignal): Promise<Candle[]> {
    const r = await this.get<{ values?: Record<string, unknown>[] }>('time_series', { ...tdArgs(symbol, exchange), interval: o.interval ?? '1day', outputsize: o.outputsize ?? 260, start_date: o.startDate, order: 'ASC' }, signal)
    return parseSeries(r)
  }

  async search(query: string, signal?: AbortSignal): Promise<SearchHit[]> {
    const r = await this.get<{ data?: Record<string, unknown>[] }>('symbol_search', { symbol: query, outputsize: 20 }, signal)
    return parseSearch(r)
  }

  /** The company's logo URL (Twelve Data's logo endpoint), or null when it has none. */
  async logo(symbol: string, exchange: string, signal?: AbortSignal): Promise<string | null> {
    const r = await this.get<{ url?: string; logo_base?: string }>('logo', { ...tdArgs(symbol, exchange) }, signal)
    const u = str(r.url) ?? str(r.logo_base)
    return u && /^https:\/\//.test(u) ? u : null
  }

  async profile(symbol: string, exchange: string, signal?: AbortSignal): Promise<CompanyProfile> {
    return parseProfile(await this.get<Record<string, unknown>>('profile', { ...tdArgs(symbol, exchange) }, signal))
  }

  async statistics(symbol: string, exchange: string, signal?: AbortSignal): Promise<Fundamentals> {
    return parseStatistics(await this.get<Record<string, unknown>>('statistics', { ...tdArgs(symbol, exchange) }, signal))
  }

  async earnings(symbol: string, exchange: string, signal?: AbortSignal): Promise<EarningsRow[]> {
    return parseEarnings(await this.get<Record<string, unknown>>('earnings', { ...tdArgs(symbol, exchange) }, signal))
  }

  async incomeStatement(symbol: string, exchange: string, signal?: AbortSignal): Promise<IncomeYear[]> {
    return parseIncome(await this.get<Record<string, unknown>>('income_statement', { ...tdArgs(symbol, exchange), period: 'annual' }, signal))
  }

  /** e.g. USD→CAD. */
  async exchangeRate(base: string, quote: string, signal?: AbortSignal): Promise<{ rate: number; asOf: string }> {
    const r = await this.get<{ rate?: unknown; timestamp?: unknown }>('exchange_rate', { symbol: `${base}/${quote}` }, signal)
    const rate = num(r.rate)
    if (!rate || rate <= 0) throw new MarketError('error', `No ${base}/${quote} rate was returned.`)
    const ts = num(r.timestamp)
    return { rate, asOf: ts ? new Date(ts * 1000).toISOString() : this.now().toISOString() }
  }
}

export function classify(code: number, message: string): MarketError {
  const m = message.replace(/\s+/g, ' ').trim().slice(0, 300)
  if (code === 429 || /run out of api credits|rate limit|too many requests/i.test(m)) return new MarketError('rate-limited', `Twelve Data's request limit was reached: ${m}`)
  if (code === 401 || /api ?key/i.test(m)) return new MarketError('auth', `Twelve Data rejected the API key: ${m}`)
  if (code === 403 || /plan|upgrade|exclusively|not available (?:on|for) your/i.test(m)) return new MarketError('plan', `Not included in your Twelve Data plan: ${m}`)
  if (code === 404 || code === 400 || /not found|invalid symbol|symbol.*(?:missing|not exist)/i.test(m)) return new MarketError('not-found', `Twelve Data has no data for that: ${m}`)
  return new MarketError('error', `Twelve Data error ${code}: ${m}`)
}

/** How fresh a quote is, given the exchange, the plan and whether the market is open. */
export function quoteFreshness(exchange: string, plan: string | null, marketOpen: boolean | null, asOf: string | null, now: Date): { freshness: MarketQuote['stamp']['freshness']; note?: string } {
  if (asOf && now.getTime() - Date.parse(asOf) > 4 * 86_400_000) return { freshness: 'stale', note: `Last price is from ${asOf.slice(0, 10)}.` }
  if (isCanadian(exchange) && !/ultra|enterprise/i.test(plan ?? '')) return { freshness: 'eod', note: 'Canadian (TSX) prices are end-of-day on this Twelve Data plan.' }
  if (marketOpen === false) return { freshness: 'eod', note: 'Market closed — last closing price.' }
  if (marketOpen === true) return { freshness: 'realtime' }
  return { freshness: 'delayed', note: 'The provider did not say whether the market is open.' }
}

export function parseQuote(r: Record<string, unknown>, exchangeHint: string, plan: string | null, now: Date): MarketQuote {
  const price = num(r.close)
  if (price === null) throw new MarketError('not-found', `No price was returned for ${String(r.symbol ?? 'that symbol')}.`)
  const ts = num(r.last_quote_at) ?? num(r.timestamp)
  const asOf = ts ? new Date(ts * 1000).toISOString() : str(r.datetime)
  const exchange = str(r.exchange) ?? exchangeHint
  const open = typeof r.is_market_open === 'boolean' ? r.is_market_open : null
  const fw = (r.fifty_two_week ?? {}) as Record<string, unknown>
  const f = quoteFreshness(exchange, plan, open, asOf, now)
  return {
    symbol: String(r.symbol ?? ''),
    exchange,
    mic: str(r.mic_code),
    name: str(r.name) ?? String(r.symbol ?? ''),
    currency: str(r.currency) ?? (isCanadian(exchange) ? 'CAD' : 'USD'),
    price,
    previousClose: num(r.previous_close),
    change: num(r.change),
    changePct: num(r.percent_change),
    open: num(r.open),
    high: num(r.high),
    low: num(r.low),
    volume: num(r.volume),
    avgVolume: num(r.average_volume),
    week52High: num(fw.high),
    week52Low: num(fw.low),
    marketOpen: open,
    stamp: { freshness: f.freshness, asOf, source: 'Twelve Data', ...(f.note ? { note: f.note } : {}) }
  }
}

export function parseSeries(r: { values?: Record<string, unknown>[] }): Candle[] {
  const out: Candle[] = []
  for (const v of r.values ?? []) {
    const close = num(v.close)
    const t = str(v.datetime)
    if (close === null || !t) continue
    out.push({ t, open: num(v.open), high: num(v.high), low: num(v.low), close, volume: num(v.volume) })
  }
  // Oldest first, whatever order the provider used.
  return out.sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0))
}

export function parseSearch(r: { data?: Record<string, unknown>[] }): SearchHit[] {
  return (r.data ?? [])
    .map((x) => ({ symbol: String(x.symbol ?? ''), name: String(x.instrument_name ?? x.symbol ?? ''), exchange: String(x.exchange ?? ''), mic: str(x.mic_code), country: str(x.country), currency: str(x.currency), type: str(x.instrument_type) }))
    .filter((x) => x.symbol)
}

export function parseProfile(r: Record<string, unknown>): CompanyProfile {
  return { name: str(r.name) ?? String(r.symbol ?? ''), sector: str(r.sector), industry: str(r.industry), country: str(r.country), employees: num(r.employees), website: str(r.website), description: str(r.description) }
}

export function parseStatistics(r: Record<string, unknown>): Fundamentals {
  const s = (r.statistics ?? {}) as Record<string, Record<string, unknown>>
  const meta = (r.meta ?? {}) as Record<string, unknown>
  const v = s.valuations_metrics ?? {}
  const fin = s.financials ?? {}
  const inc = (fin.income_statement ?? {}) as Record<string, unknown>
  const bal = (fin.balance_sheet ?? {}) as Record<string, unknown>
  const st = s.stock_statistics ?? {}
  const ps = s.stock_price_summary ?? {}
  const dv = s.dividends_and_splits ?? {}
  // Some ratios arrive as percentages (e.g. 145.7 for 1.457×): Twelve Data documents debt/equity in %.
  const de = num(bal.total_debt_to_equity_mrq)
  return {
    marketCap: num(v.market_capitalization),
    trailingPe: num(v.trailing_pe),
    forwardPe: num(v.forward_pe),
    priceToBook: num(v.price_to_book_mrq),
    profitMargin: num(fin.profit_margin),
    operatingMargin: num(fin.operating_margin),
    returnOnEquity: num(fin.return_on_equity_ttm),
    revenueTtm: num(inc.revenue_ttm),
    revenueGrowthYoY: num(inc.quarterly_revenue_growth),
    earningsGrowthYoY: num(inc.quarterly_earnings_growth_yoy),
    dividendYield: num(dv.forward_annual_dividend_yield) ?? num(dv.trailing_annual_dividend_yield),
    payoutRatio: num(dv.payout_ratio),
    debtToEquity: de === null ? null : de / 100,
    currentRatio: num(bal.current_ratio_mrq),
    beta: num(ps.beta),
    avgVolume: num(st.avg_90_volume) ?? num(st.avg_10_volume),
    week52High: num(ps.fifty_two_week_high),
    week52Low: num(ps.fifty_two_week_low),
    sharesOutstanding: num(st.shares_outstanding),
    currency: str(meta.currency),
    fiscalYearEnd: str(fin.fiscal_year_ends)
  }
}

export function parseEarnings(r: Record<string, unknown>): EarningsRow[] {
  return ((r.earnings ?? []) as Record<string, unknown>[])
    .map((e) => ({ date: String(e.date ?? ''), time: str(e.time), epsEstimate: num(e.eps_estimate), epsActual: num(e.eps_actual), surprisePct: num(e.surprise_prc) }))
    .filter((e) => /^\d{4}-\d{2}-\d{2}$/.test(e.date))
}

export function parseIncome(r: Record<string, unknown>): IncomeYear[] {
  return ((r.income_statement ?? []) as Record<string, unknown>[])
    // Labelled by the fiscal period's end date: the provider's own `year` field can run a year ahead.
    .map((y) => ({ year: Number(String(y.fiscal_date ?? '').slice(0, 4)) || (num(y.year) ?? 0), fiscalDate: String(y.fiscal_date ?? ''), revenue: num(y.sales), grossProfit: num(y.gross_profit), operatingIncome: num(y.operating_income), netIncome: num(y.net_income), epsDiluted: num(y.eps_diluted) }))
    .filter((y) => y.fiscalDate)
    .sort((a, b) => a.year - b.year)
}
