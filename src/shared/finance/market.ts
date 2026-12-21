// TICKR — market data and stock intelligence inside Financial Intelligence: shared types.
// Every value carries where it came from and how fresh it is; anything a provider or plan does not
// supply is "unavailable" with a reason — never estimated, never shown as live when it is not.

/** How current a price is. */
export type Freshness = 'realtime' | 'delayed' | 'eod' | 'stale' | 'unavailable'

export interface DataStamp {
  freshness: Freshness
  /** When the provider says the value was current (ISO), if known. */
  asOf: string | null
  /** e.g. "Twelve Data", "manual". */
  source: string
  /** Human explanation (e.g. "TSX data is end-of-day on your plan"). */
  note?: string
}

/** Why a section has no data. */
export type Unavailable = { available: false; reason: 'no-key' | 'plan' | 'not-found' | 'rate-limited' | 'error' | 'insufficient'; message: string }
export type Section<T> = ({ available: true } & T) | Unavailable

export interface MarketQuote {
  symbol: string
  exchange: string
  mic: string | null
  name: string
  currency: string
  price: number
  previousClose: number | null
  change: number | null
  changePct: number | null
  open: number | null
  high: number | null
  low: number | null
  volume: number | null
  avgVolume: number | null
  week52High: number | null
  week52Low: number | null
  marketOpen: boolean | null
  stamp: DataStamp
}

export interface Candle {
  /** YYYY-MM-DD (daily) or ISO time (intraday). */
  t: string
  open: number | null
  high: number | null
  low: number | null
  close: number
  volume: number | null
}

export type HistoryRange = '1d' | '5d' | '1m' | '3m' | '6m' | 'ytd' | '1y' | '5y' | 'max'

/**
 * A provider price that is too far from the user's own price for the holding to be the same company
 * (the ticker can belong to someone else on that exchange). Not used for values until resolved.
 */
export interface ListingIssue {
  symbol: string
  exchange: string
  /** The provider's price for this listing. */
  price: number
  currency: string
  /** The user's own reference: the price they entered, or their average cost. */
  reference: number
  referenceCurrency: string
  referenceLabel: string
  /** price ÷ reference. */
  ratio: number
  /** Who this listing actually is, per the provider's symbol search (null when unknown). */
  company: string | null
  holdingName: string
  at: string
  message: string
}

export interface SearchHit {
  symbol: string
  name: string
  exchange: string
  mic: string | null
  country: string | null
  currency: string | null
  type: string | null
}

export interface CompanyProfile {
  name: string
  sector: string | null
  industry: string | null
  country: string | null
  employees: number | null
  website: string | null
  description: string | null
}

export interface Fundamentals {
  marketCap: number | null
  trailingPe: number | null
  forwardPe: number | null
  priceToBook: number | null
  profitMargin: number | null
  operatingMargin: number | null
  returnOnEquity: number | null
  revenueTtm: number | null
  revenueGrowthYoY: number | null
  earningsGrowthYoY: number | null
  dividendYield: number | null
  payoutRatio: number | null
  debtToEquity: number | null
  currentRatio: number | null
  beta: number | null
  avgVolume: number | null
  week52High: number | null
  week52Low: number | null
  sharesOutstanding: number | null
  currency: string | null
  fiscalYearEnd: string | null
}

export interface EarningsRow {
  date: string
  time: string | null
  epsEstimate: number | null
  epsActual: number | null
  surprisePct: number | null
}

export interface IncomeYear {
  year: number
  fiscalDate: string
  revenue: number | null
  grossProfit: number | null
  operatingIncome: number | null
  netIncome: number | null
  epsDiluted: number | null
}

export interface NewsItem {
  title: string
  url: string
  source: string
  publishedAt: string | null
  summary: string
}

export interface CompanyView {
  symbol: string
  exchange: string
  quote: Section<{ quote: MarketQuote }>
  profile: Section<{ profile: CompanyProfile; stamp: DataStamp }>
  fundamentals: Section<{ fundamentals: Fundamentals; stamp: DataStamp }>
  earnings: Section<{ rows: EarningsRow[]; stamp: DataStamp }>
  income: Section<{ years: IncomeYear[]; stamp: DataStamp }>
  /** Twelve Data's analyst recommendations need its top plan; shown honestly as unavailable otherwise. */
  analysts: Unavailable
  held: { quantity: number; accounts: string[] } | null
  watching: boolean
}

// ---------- analysis ----------

export interface Factor {
  id: string
  group: 'Technical' | 'Fundamental' | 'Earnings' | 'Portfolio fit' | 'Tax' | 'Risk'
  label: string
  /** Human-readable value, e.g. "RSI 28.4". */
  value: string
  points: number
  explanation: string
}

/** BUY WATCH: a potential opportunity to research. HOLD / REVIEW: a position to monitor. SELL REVIEW: a holding with reasons to reconsider. */
export type Classification = 'buy-watch' | 'hold-review' | 'sell-review' | 'no-signal'
export const CLASSIFICATION_LABEL: Record<Classification, string> = { 'buy-watch': 'BUY WATCH', 'hold-review': 'HOLD / REVIEW', 'sell-review': 'SELL REVIEW', 'no-signal': 'NO SIGNAL' }

export interface Recommendation {
  symbol: string
  exchange: string
  name: string
  held: boolean
  classification: Classification
  /** −100..+100, the sum of the factors' points (a ranking aid, not a prediction). */
  score: number
  confidence: 'low' | 'medium' | 'high'
  factors: Factor[]
  /** The strongest reasons, in plain language. */
  reasons: string[]
  metrics: { label: string; value: string }[]
  risks: string[]
  bull: string[]
  bear: string[]
  invalidation: string[]
  /** What was not available and therefore not considered. */
  notConsidered: string[]
  freshness: DataStamp
  generatedAt: string
  /** Optional AI write-up of the above (never adds facts); null without an AI provider. */
  narrative: string | null
  disclaimer: string
}

export const REC_DISCLAIMER = 'Informational and educational only — not personalised financial advice. Not a prediction; JARVIS never buys or sells for you.'

export interface Brief {
  generatedAt: string
  sections: { title: string; lines: { text: string; evidence: string; asOf: string | null }[] }[]
  /** AI narrative, only when asked for. */
  ai: string | null
  note: string | null
}

export interface PortfolioIntel {
  currency: string
  total: number
  cost: number | null
  unrealized: number | null
  unrealizedPct: number | null
  realized: number
  dayChange: number | null
  dayChangePct: number | null
  holdings: {
    id: number
    accountId: number
    assetClass: string
    symbol: string
    exchange: string
    name: string
    account: string
    quantity: number
    avgCost: number | null
    currency: string
    price: number | null
    value: number | null
    weight: number | null
    unrealized: number | null
    unrealizedPct: number | null
    realized: number
    dayChange: number | null
    dayChangePct: number | null
    sector: string | null
    country: string | null
    stamp: DataStamp
  }[]
  bySector: { key: string; value: number; share: number }[]
  byCountry: { key: string; value: number; share: number }[]
  byCurrency: { key: string; value: number; share: number }[]
  byAssetClass: { key: string; value: number; share: number }[]
  /** Herfindahl index of weights (1 = a single position) and the "effective number" of positions. */
  concentration: { hhi: number; effective: number; top: { symbol: string; weight: number } | null }
  /** Annualised volatility from daily history of the current holdings (null when history is unavailable). */
  volatility: number | null
  contributors: { symbol: string; amount: number }[]
  detractors: { symbol: string; amount: number }[]
  imbalances: { severity: 'info' | 'warn'; text: string }[]
  history: { date: string; value: number }[]
  unvalued: string[]
  generatedAt: string
}

export interface Trade {
  id: number
  accountId: number
  symbol: string
  exchange: string
  side: 'buy' | 'sell'
  date: string
  quantityMicro: number
  /** Price per share in millionths of the currency. */
  priceMicro: number
  fees: number
  currency: string
  /** Realised gain (sells only), minor units in the trade currency, after fees, against the average cost. */
  realized: number | null
  source: string
  createdAt: string
}

export interface AlertSettings {
  enabled: boolean
  /** A holding moves this much in a day (percent). */
  priceMovePct: number
  /** The whole portfolio moves this much in a day (percent). */
  portfolioMovePct: number
  /** One position exceeds this share of the portfolio (percent). */
  concentrationPct: number
  earnings: boolean
  classificationChanges: boolean
  news: boolean
  /** Price levels the user wants to hear about (each fires once). */
  levels: { symbol: string; exchange: string; op: 'above' | 'below'; price: number }[]
  /** Symbols whose alerts are switched off. */
  muted: string[]
}
export const DEFAULT_ALERTS: AlertSettings = { enabled: true, priceMovePct: 5, portfolioMovePct: 2, concentrationPct: 20, earnings: true, classificationChanges: true, news: false, levels: [], muted: [] }

export interface MarketStatus {
  /** Any market data source is configured. */
  configured: boolean
  twelveData: boolean
  /** Alpha Vantage (free): Canadian end-of-day prices when the Twelve Data plan has none. */
  alphaVantage: { configured: boolean; usedToday: number; dailyLimit: number; tsx: 'verified' | 'refused' | null; message: string | null }
  canadianSource: 'Twelve Data' | 'Alpha Vantage' | null
  plan: string | null
  /** Credits per minute on the plan. */
  perMinute: number | null
  usedToday: number
  dailyLimit: number | null
  lastRefresh: string | null
  lastError: string | null
  /** What this plan provides (from Twelve Data's published plan matrix and observed responses). */
  coverage: { usStocks: boolean; canadianStocks: 'realtime' | 'eod' | 'no'; profile: boolean; fundamentals: boolean; earnings: boolean; income: boolean; analysts: boolean }
  news: 'tavily' | 'unavailable'
}
