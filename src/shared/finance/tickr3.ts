// TICKR 3.0 — view models shared by the intelligence service and the interface.
import type { MarketQuote, NewsItem, Section, DataStamp } from './market'
import type { AnnualFinancials, Calibration, CallOutcome, Direction, FundamentalReport, PortfolioRisk, ScoreCard, TechnicalReport } from './intel'

export interface ProviderHealthView {
  provider: string
  configured: boolean
  role: string
  state: 'ok' | 'degraded' | 'down' | 'unused' | 'off'
  lastOk: string | null
  lastError: string | null
  lastErrorAt: string | null
  okToday: number
  failToday: number
  avgMs: number | null
  usage: string | null
}

export interface HeadlineTone {
  title: string
  url: string
  source: string
  publishedAt: string | null
  tone: 'positive' | 'negative' | 'neutral'
  kind: 'fact' | 'opinion'
}

export interface SentimentView {
  score: number
  headlines: HeadlineTone[]
  at: string
  method: string
}

export interface StockProfile {
  symbol: string
  exchange: string
  name: string
  currency: string | null
  quote: Section<{ quote: MarketQuote }>
  identity: { sector: string | null; industry: string | null; country: string | null }
  tech: Section<{ report: TechnicalReport }>
  fin: Section<{ data: AnnualFinancials; report: FundamentalReport }>
  score: ScoreCard
  sentiment: SentimentView | null
  news: Section<{ items: NewsItem[] }>
  held: { quantity: number; accounts: string[]; avgCost: number | null; currency: string; value: number | null; unrealizedPct: number | null } | null
  watching: boolean
  lists: { id: number; name: string; member: boolean }[]
  research: { id: number; at: string; question: string; summary: string }[]
  calls: { at: string; kind: string; direction: Direction; confidence: string; summary: string; outcomes: { horizon: number; verdict: string; excess: number }[] }[]
  events: { label: string; date: string; source: string }[]
  eventsNote: string | null
  benchmark: string
  /** TICKR 4 trend engine (rule-based, from the same daily history); null when there is no history. */
  trend: import('./trend').TrendReport | null
  /** How long each part took to load (ms), for the speed panel. */
  timings: Record<string, number>
  generatedAt: string
}

export interface ResearchSource {
  title: string
  url: string
  publisher: string
  date: string | null
}

export interface ResearchReport {
  id: number
  kind: 'question' | 'compare' | 'profile'
  question: string
  symbols: { symbol: string; exchange: string }[]
  createdAt: string
  ai: boolean
  cached: boolean
  summary: string
  sections: { title: string; body: string; nature: 'fact' | 'interpretation' | 'assumption' | 'forecast' }[]
  bull: string[]
  bear: string[]
  risks: string[]
  catalysts: string[]
  conclusion: { assessment: string; direction: Direction; horizon: string; confidence: 'low' | 'medium' | 'high'; thesis: string; changeMind: string[] } | null
  comparison: { metric: string; values: { symbol: string; display: string }[] }[]
  sources: ResearchSource[]
  dataNotes: string[]
  snapshot: Record<string, SnapshotRow>
  parentId: number | null
}

export interface SnapshotRow {
  price: number | null
  currency: string | null
  overall: number | null
  assessment: string
  confidence: string
  dims: Record<string, number | null>
  pe: number | null
  revenueGrowth: number | null
  operatingMargin: number | null
  asOf: string | null
}

export interface ResearchDiff {
  symbol: string
  changes: { label: string; then: string; now: string; material: boolean }[]
}

export interface HoldingIntel {
  symbol: string
  exchange: string
  name: string
  weight: number | null
  value: number | null
  dayChangePct: number | null
  unrealizedPct: number | null
  contribution: number | null
  sector: string | null
  trend: TechnicalReport['trend']
  overall: number | null
  assessment: string
  confidence: string
  flags: string[]
  stamp: DataStamp
}

export interface PortfolioIntelligence {
  currency: string
  total: number
  cost: number | null
  unrealized: number | null
  unrealizedPct: number | null
  dayChange: number | null
  dayChangePct: number | null
  holdings: HoldingIntel[]
  risk: PortfolioRisk | null
  benchmark: string
  answers: { question: string; answer: string; evidence: string }[]
  investigate: { symbol: string; exchange: string; reason: string }[]
  changes: string[]
  history: { date: string; value: number }[]
  unvalued: string[]
  generatedAt: string
}

export interface MarketTile {
  symbol: string
  exchange: string
  label: string
  group: 'index' | 'sector' | 'rates' | 'macro'
  price: number | null
  currency: string | null
  d1: number | null
  m1: number | null
  m3: number | null
  y1: number | null
  aboveSma200: boolean | null
  stamp: DataStamp | null
  error: string | null
}

export interface MarketsView {
  tiles: MarketTile[]
  regime: { label: string; evidence: string[] }
  breadth: { up: number; down: number } | null
  news: NewsItem[]
  unavailable: string[]
  generatedAt: string
}

export interface Opportunity {
  symbol: string
  exchange: string
  name: string
  screen: string
  overall: number
  assessment: string
  confidence: string
  coverage: number
  strengths: string[]
  concerns: string[]
  price: number | null
  currency: string | null
}

export interface DiscoverView {
  screens: { id: string; title: string; description: string }[]
  screen: string
  candidates: number
  evaluated: number
  opportunities: Opportunity[]
  rejected: { symbol: string; reason: string }[]
  criteria: string
  generatedAt: string
}

export interface CommandCard {
  id: 'portfolio' | 'movers' | 'developments' | 'watch' | 'markets' | 'brief' | 'events' | 'health' | 'allocation'
  priority: number
  why: string
}

export interface TickrCommand {
  currency: string
  total: number
  dayChange: number | null
  dayChangePct: number | null
  unrealized: number | null
  unrealizedPct: number | null
  cash: number | null
  cashNote: string
  allocation: { key: string; share: number }[]
  sectors: { key: string; share: number }[]
  movers: { symbol: string; exchange: string; name: string; dayChangePct: number; z: number | null; stamp: DataStamp }[]
  developments: { title: string; body: string | null; at: string; severity: string | null; symbol: string | null }[]
  watch: { symbol: string; exchange: string; name: string; price: number | null; currency: string | null; dayChangePct: number | null; assessment: string | null }[]
  markets: MarketTile[]
  brief: { title: string; lines: { text: string; evidence: string; asOf: string | null }[] }[]
  aiBrief: { text: string; at: string } | null
  events: { label: string; date: string; source: string }[]
  eventsNote: string
  health: ProviderHealthView[]
  lastRefresh: string | null
  lastError: string | null
  cards: CommandCard[]
  generatedAt: string
}

export interface PerformanceView {
  calibration: Calibration
  outcomes: CallOutcome[]
  pending: number
  calls: number
  portfolio: { date: string; value: number }[]
  benchmark: { name: string; series: { date: string; close: number }[] } | null
  note: string
}

export interface WatchRow {
  symbol: string
  exchange: string
  name: string
  addedAt: string
  price: number | null
  currency: string | null
  dayChangePct: number | null
  m1: number | null
  y1: number | null
  overall: number | null
  assessment: string | null
  confidence: string | null
  scoredAt: string | null
  research: { id: number; at: string; summary: string } | null
  alerts: { op: 'above' | 'below'; price: number }[]
  development: string | null
  stamp: DataStamp | null
  error: string | null
}
