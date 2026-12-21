// TICKR 4.0 shared types and the rules that label every price and every listing's data quality.
// The rules are pure functions so the same answer appears in the portfolio, the stock page, Data Health
// and the AI's input — and so they can be tested.
import type { TrendClass, TrendReport } from './trend'
import type { ProviderHealthView } from './tickr3'

export type PriceKind = 'live' | 'delayed' | 'cached' | 'manual' | 'stale' | 'unavailable'
export type DataQuality = 'healthy' | 'delayed' | 'stale' | 'partial' | 'unavailable'
export const PRICE_LABEL: Record<PriceKind, string> = { live: 'Live', delayed: 'Delayed', cached: 'Cached', manual: 'Entered by you', stale: 'Stale', unavailable: 'Unavailable' }
export const QUALITY_LABEL: Record<DataQuality, string> = { healthy: 'Healthy', delayed: 'Delayed', stale: 'Stale', partial: 'Partial data', unavailable: 'Unavailable' }
/** History needed for every trend horizon (the long-term one needs the 200-day average and its slope). */
export const FULL_HISTORY = 241

const MIN = 60_000
const DAY = 86_400_000

export interface PriceStatus {
  kind: PriceKind
  asOf: string | null
  source: string | null
  ageMinutes: number | null
  note: string
}

/**
 * How current a price is. During the North American session a provider price is live when it is real-time
 * and under 5 minutes old, delayed up to 30 minutes, cached up to a day, then stale. Outside the session
 * (and for other markets) the last price is current for up to 4 days (weekends, holidays), then stale.
 * A price the user typed in is always labelled as theirs.
 */
export function priceStatus(q: { asOf: string; source: string; freshness?: string | null } | null, o: { now: Date; open: boolean; northAmerican: boolean; providers: ReadonlySet<string> }): PriceStatus {
  if (!q) return { kind: 'unavailable', asOf: null, source: null, ageMinutes: null, note: 'No price recorded.' }
  const age = Math.max(0, o.now.getTime() - Date.parse(q.asOf))
  const base = { asOf: q.asOf, source: q.source, ageMinutes: Math.round(age / MIN) }
  if (!o.providers.has(q.source)) return { ...base, kind: age > 4 * DAY ? 'stale' : 'manual', note: `Price you entered on ${q.asOf.slice(0, 10)}; not tracked from a market source.` }
  if (q.freshness === 'stale') return { ...base, kind: 'stale', note: `${q.source} marked this price stale.` }
  if (o.open && o.northAmerican) {
    if (q.freshness === 'realtime' && age <= 5 * MIN) return { ...base, kind: 'live', note: `Real-time from ${q.source}.` }
    if (age <= 30 * MIN) return { ...base, kind: 'delayed', note: `Delayed price from ${q.source}.` }
    if (age <= DAY) return { ...base, kind: 'cached', note: `Saved ${Math.round(age / MIN)} min ago from ${q.source}; the market is open, so it is behind.` }
    return { ...base, kind: 'stale', note: `Last updated ${q.asOf.slice(0, 10)} while the market is open.` }
  }
  if (age <= 4 * DAY) return { ...base, kind: 'delayed', note: o.northAmerican ? `Market closed: last available price from ${q.source}.` : `Last available price from ${q.source}.` }
  return { ...base, kind: 'stale', note: `Last updated ${q.asOf.slice(0, 10)}: older than 4 days.` }
}

/** One label for a listing: its price status plus whether there is enough history for a full trend analysis. */
export function dataQuality(price: PriceKind, historyBars: number | null): DataQuality {
  if (price === 'unavailable') return 'unavailable'
  if (price === 'stale' || price === 'manual') return 'stale'
  if (price === 'cached') return 'delayed'
  if (historyBars === null || historyBars < FULL_HISTORY) return 'partial'
  return 'healthy'
}

export interface ListingHealth {
  canonicalId: string
  symbol: string
  exchange: string
  name: string
  held: boolean
  watched: boolean
  price: number | null
  currency: string | null
  status: PriceStatus
  historyBars: number | null
  historyAsOf: string | null
  trend: TrendClass | null
  quality: DataQuality
  /** Why it can't be priced / a listing problem, when there is one. */
  issue: string | null
  sources: string[]
  providerSymbols: { yahoo: string; twelveData: string }
}

export interface DataHealthView {
  generatedAt: string
  marketOpen: boolean
  providers: ProviderHealthView[]
  rate: { twelveData: { minute: number; perMinute: number; today: number; dailyLimit: number | null } | null; yahoo: { minute: number; perMinute: number } }
  lastRefresh: string | null
  lastError: string | null
  nextRefresh: string | null
  tracked: number
  coverage: { full: number; partial: number; none: number }
  counts: Record<DataQuality, number>
  cache: { entries: number; fresh: number; expired: number; sharedNow: number }
  listings: ListingHealth[]
}

export interface ListingFix {
  holdingId: number
  symbol: string
  from: string
  to: string
  name: string | null
  currency: string | null
  reason: string
}

export interface ResolvedListing {
  symbol: string
  exchange: string
  canonicalId: string
  name: string | null
  currency: string | null
  country: string | null
  type: string | null
  /** Confirmed by a provider's symbol search (false = parsed only; it may still be priced). */
  verified: boolean
  alternatives: { symbol: string; exchange: string; name: string; currency: string | null }[]
  message: string
}

/** One stage of a stock analysis, as the page shows it while the rest loads. */
export type StageState<T> = { state: 'done'; at: string; ms: number; data: T } | { state: 'unavailable'; at: string; ms: number; reason: string }

export interface TrendStage {
  report: TrendReport
  benchmark: string
  source: string | null
}
