// Financial Intelligence records as the app sees them. Money is integer minor units + currency.
export type AccountKind = 'chequing' | 'savings' | 'credit_card' | 'line_of_credit' | 'loan' | 'mortgage' | 'investment' | 'tfsa' | 'rrsp' | 'fhsa' | 'resp' | 'cash' | 'other'
export const LIABILITY_KINDS: AccountKind[] = ['credit_card', 'line_of_credit', 'loan', 'mortgage']
export const INVESTMENT_KINDS: AccountKind[] = ['investment', 'tfsa', 'rrsp', 'fhsa', 'resp']
export const CASH_KINDS: AccountKind[] = ['chequing', 'savings', 'cash']
/** manual = you entered it · csv = imported file · provider = bank connection · jarvis = drafted by JARVIS (unconfirmed) */
export type FinSource = 'manual' | 'csv' | 'provider' | 'jarvis' | 'document'

export interface FinAccount {
  id: number
  name: string
  kind: AccountKind
  currency: string
  institution: string | null
  liability: boolean
  /** Balance as stated (positive = owed for liabilities). null = unknown. */
  balance: number | null
  balanceAsOf: string | null
  balanceSource: 'manual' | 'reported' | 'computed'
  mask: string | null
  source: FinSource
  verified: boolean
  archived: boolean
  createdAt: string
  updatedAt: string
}

export interface FinCategory {
  id: number
  name: string
  kind: 'expense' | 'income' | 'transfer'
  parentId: number | null
  system: boolean
}

export interface FinTransaction {
  id: number
  accountId: number
  date: string
  amount: number
  currency: string
  description: string
  merchant: string | null
  categoryId: number | null
  status: 'pending' | 'posted'
  source: FinSource
  importId: number | null
  verified: boolean
  notes: string | null
  createdAt: string
  updatedAt: string
}

export interface FinGoal {
  id: number
  name: string
  target: number
  currency: string
  targetDate: string | null
  accountId: number | null
  saved: number
  status: 'active' | 'done' | 'archived'
  createdAt: string
  updatedAt: string
}

export interface FinHolding {
  id: number
  accountId: number
  symbol: string
  exchange: string
  name: string
  assetClass: 'stock' | 'etf' | 'fund' | 'bond' | 'cash' | 'crypto' | 'other'
  /** Quantity in millionths (fractional shares). */
  quantityMicro: number
  cost: number | null
  currency: string
  source: FinSource
  asOf: string
  verified: boolean
}

export interface FinQuote {
  symbol: string
  exchange: string
  /** Price per unit in minor units (cents), rounded. */
  price: number
  /** Exact price per unit in millionths of the currency (up to 6 decimals). */
  priceMicro?: number
  currency: string
  asOf: string
  source: string
  delayed: boolean
}

export interface ImportPreview {
  importId: number
  accountId: number
  fileName: string
  mapping: import('./analysis').CsvMapping
  header: string[] | null
  rows: { id: number; line: number; date: string | null; amount: number | null; description: string | null; duplicateOf: number | null; include: boolean; issue: string | null }[]
  totals: { total: number; new: number; duplicate: number; error: number }
}

/** One figure with where it came from, as the dashboard and JARVIS must show it. */
export interface Figure {
  amount: number
  currency: string
  /** confirmed = reported by a connected institution · manual = you entered it · estimated = computed from quotes/assumptions */
  basis: 'confirmed' | 'manual' | 'estimated' | 'mixed'
  asOf: string | null
}

export interface NetWorth {
  currency: string
  assets: Figure
  liabilities: Figure
  net: Figure
  cash: Figure
  investments: Figure
  accounts: { id: number; name: string; kind: AccountKind; liability: boolean; currency: string; balance: number | null; converted: number | null; basis: Figure['basis']; asOf: string | null; note: string | null }[]
  /** Accounts left out of the totals (no balance, or no exchange rate to the display currency). */
  excluded: { id: number; name: string; reason: string }[]
}

export interface MonthSummary {
  month: string
  currency: string
  income: number
  expenses: number
  net: number
  byCategory: { categoryId: number | null; name: string; spent: number }[]
  previous: { income: number; expenses: number } | null
  transactions: number
  excludedOtherCurrency: number
}

/** A holding valued at its latest recorded quote (estimates; never a live price unless the quote says so). */
export interface PortfolioHolding extends FinHolding {
  account: string
  quote: FinQuote | null
  /** quantity × quote, in the quote's currency (minor units); null without a quote. */
  value: number | null
  valueCurrency: string
  /** value in the display currency; null without a dated rate. */
  valueDisplay: number | null
  /** Average cost per unit (minor units). */
  avgCost: number | null
  /** Unrealised gain in the holding's currency; null without cost or quote. */
  gain: number | null
  gainPct: number | null
  allocation: number | null
  note: string | null
}

export interface Portfolio {
  currency: string
  holdings: PortfolioHolding[]
  total: number
  allocation: { assetClass: string; value: number; share: number }[]
  unvalued: number
  basis: 'estimated'
}

export interface FinReport {
  currency: string
  months: { month: string; income: number; expenses: number; net: number; transactions: number; budget: { limit: number; spent: number } | null; byCategory: MonthSummary['byCategory'] }[]
  netWorth: { date: string; currency: string; assets: number; liabilities: number; net: number }[]
  portfolio: Portfolio
}
