// Alpha Vantage (https://www.alphavantage.co) — a licensed, free second source used by TickR only for
// Canadian listings (TSX ".TRT", TSX Venture ".TRV") when the Twelve Data plan has no Canadian data.
// Free keys: 25 requests a day, end-of-day prices. The budget is enforced and persisted; quotes are
// cached for hours (they only change once a day), so scheduled refreshes don't exhaust it.
import type { Candle, MarketQuote } from '@shared/finance/market'
import { MarketError } from './twelvedata'

export const AV_DAILY_LIMIT = 25
const SUFFIX: Record<string, string> = { TSX: 'TRT', XTSE: 'TRT', TSXV: 'TRV', XTSX: 'TRV' }

/** The Alpha Vantage symbol for a Canadian listing (null when Alpha Vantage is not used for that exchange). */
export function avSymbol(symbol: string, exchange: string): string | null {
  const sfx = SUFFIX[exchange.toUpperCase()]
  return sfx ? `${symbol.toUpperCase().replace(/\.(TO|V|TRT|TRV)$/, '')}.${sfx}` : null
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null
  const n = Number(String(v).replace('%', ''))
  return Number.isFinite(n) ? n : null
}

/** Alpha Vantage answers errors with HTTP 200 and an "Information", "Note" or "Error Message" field. */
export function avError(body: Record<string, unknown>): MarketError | null {
  const msg = String(body['Error Message'] ?? body.Information ?? body.Note ?? '')
  if (!msg) return null
  const m = msg.replace(/\s+/g, ' ').trim().slice(0, 300)
  if (/demo/i.test(m)) return new MarketError('auth', `Alpha Vantage needs your own free API key: ${m}`)
  if (/rate limit|requests per day|per day|frequency|25 requests/i.test(m)) return new MarketError('rate-limited', `Alpha Vantage's free limit was reached: ${m}`)
  if (/premium/i.test(m)) return new MarketError('plan', `Not included in Alpha Vantage's free plan: ${m}`)
  if (body['Error Message']) return new MarketError('not-found', `Alpha Vantage has no data for that symbol: ${m}`)
  return new MarketError('error', `Alpha Vantage: ${m}`)
}

export function parseAvQuote(body: Record<string, unknown>, symbol: string, exchange: string, now: Date): MarketQuote {
  const q = (body['Global Quote'] ?? {}) as Record<string, unknown>
  const price = num(q['05. price'])
  if (price === null) throw new MarketError('not-found', `Alpha Vantage returned no price for ${symbol} (${exchange}).`)
  const day = String(q['07. latest trading day'] ?? '')
  const stale = /^\d{4}-\d{2}-\d{2}$/.test(day) && now.getTime() - Date.parse(`${day}T21:00:00Z`) > 4 * 86_400_000
  return {
    symbol: symbol.toUpperCase(),
    exchange,
    mic: null,
    name: symbol.toUpperCase(),
    currency: 'CAD',
    price,
    previousClose: num(q['08. previous close']),
    change: num(q['09. change']),
    changePct: num(q['10. change percent']),
    open: num(q['02. open']),
    high: num(q['03. high']),
    low: num(q['04. low']),
    volume: num(q['06. volume']),
    avgVolume: null,
    week52High: null,
    week52Low: null,
    marketOpen: null,
    stamp: { freshness: stale ? 'stale' : 'eod', asOf: /^\d{4}-\d{2}-\d{2}$/.test(day) ? `${day}T21:00:00.000Z` : null, source: 'Alpha Vantage', note: `End-of-day price from Alpha Vantage (trading day ${day || 'unknown'}).` }
  }
}

export function parseAvSeries(body: Record<string, unknown>): Candle[] {
  const ts = (body['Time Series (Daily)'] ?? {}) as Record<string, Record<string, unknown>>
  return Object.entries(ts)
    .map(([t, v]) => ({ t, open: num(v['1. open']), high: num(v['2. high']), low: num(v['3. low']), close: num(v['4. close']) as number, volume: num(v['5. volume']) }))
    .filter((c) => c.close !== null && /^\d{4}-\d{2}-\d{2}$/.test(c.t))
    .sort((a, b) => (a.t < b.t ? -1 : 1))
}

export interface AlphaVantageDeps {
  key: () => string | null
  fetch?: (url: string, init?: RequestInit) => Promise<Response>
  now?: () => Date
  usage: { get: (day: string) => number; add: (day: string, n: number) => void }
  base?: string
}

export class AlphaVantage {
  readonly name = 'Alpha Vantage'
  private recent: number[] = []
  constructor(private d: AlphaVantageDeps) {}

  private now(): Date {
    return this.d.now?.() ?? new Date()
  }
  usedToday(): number {
    return this.d.usage.get(this.now().toISOString().slice(0, 10))
  }

  private async get(params: Record<string, string>): Promise<Record<string, unknown>> {
    const key = this.d.key()
    if (!key) throw new MarketError('no-key', 'Add a free Alpha Vantage key (Finance → TickR → Data source) for Canadian prices.')
    const day = this.now().toISOString().slice(0, 10)
    if (this.d.usage.get(day) >= AV_DAILY_LIMIT) throw new MarketError('rate-limited', `Today's Alpha Vantage allowance (${AV_DAILY_LIMIT} requests) is used up; Canadian prices refresh again tomorrow.`)
    // Be gentle: at most 5 requests a minute.
    const t = this.now().getTime()
    this.recent = this.recent.filter((x) => t - x < 60_000)
    if (this.recent.length >= 5) throw new MarketError('rate-limited', 'Alpha Vantage: too many requests this minute; try again shortly.')
    this.recent.push(t)
    this.d.usage.add(day, 1)
    const q = new URLSearchParams({ ...params, apikey: key })
    let res: Response
    try {
      res = await (this.d.fetch ?? fetch)(`${this.d.base ?? 'https://www.alphavantage.co'}/query?${q}`, { signal: AbortSignal.timeout(20_000), headers: { 'User-Agent': 'JARVIS-TickR/1.0' } })
    } catch (e) {
      throw new MarketError('error', `Alpha Vantage could not be reached (${e instanceof Error ? e.message : String(e)}).`)
    }
    let body: Record<string, unknown>
    try {
      body = (await res.json()) as Record<string, unknown>
    } catch {
      throw new MarketError('error', `Alpha Vantage returned an unreadable response (HTTP ${res.status}).`)
    }
    const err = avError(body)
    if (err) throw err
    return body
  }

  async quote(symbol: string, exchange: string): Promise<MarketQuote> {
    const s = avSymbol(symbol, exchange)
    if (!s) throw new MarketError('not-found', `Alpha Vantage is only used for TSX/TSXV listings in JARVIS.`)
    return parseAvQuote(await this.get({ function: 'GLOBAL_QUOTE', symbol: s }), symbol, exchange, this.now())
  }

  /** About the last 100 trading days (the free "compact" size). */
  async history(symbol: string, exchange: string): Promise<Candle[]> {
    const s = avSymbol(symbol, exchange)
    if (!s) throw new MarketError('not-found', `Alpha Vantage is only used for TSX/TSXV listings in JARVIS.`)
    return parseAvSeries(await this.get({ function: 'TIME_SERIES_DAILY', symbol: s, outputsize: 'compact' }))
  }
}
