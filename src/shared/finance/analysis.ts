// Pure financial analysis over transactions (integer cents). No I/O; unit-tested.

export interface Tx {
  id: number
  accountId: number
  date: string // YYYY-MM-DD
  amount: number // minor units; negative = money out
  currency: string
  description: string
  merchant: string | null
  categoryId: number | null
}

/** "SPOTIFY P1A2B3 TORONTO ON" → "spotify": a stable key for grouping one merchant's charges. */
export function merchantKey(t: Pick<Tx, 'merchant' | 'description'>): string {
  const raw = (t.merchant || t.description).toLowerCase()
  return (
    raw
      .replace(/\b(pos|purchase|preauth(orized)?|debit|credit|payment|visa|mc|interac|e-?transfer|recurring|online|www\.|\.com|\.ca)\b/g, ' ')
      .replace(/[#*][\w-]+/g, ' ')
      .replace(/\b[a-z]*\d[\w-]*\b/g, ' ') // reference numbers
      .replace(/\b(on|qc|bc|ab|mb|sk|ns|nb|nl|pe|yt|nt|nu|ca|us|usa)\b/g, ' ')
      .replace(/[^a-z& ]+/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 1)
      .slice(0, 3)
      .join(' ') || raw.slice(0, 24)
  )
}

const DAY = 86400_000
const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY)
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : 0
}

export type Cadence = 'weekly' | 'biweekly' | 'monthly' | 'quarterly' | 'yearly'
const CADENCES: [Cadence, number, number][] = [
  ['weekly', 7, 2],
  ['biweekly', 14, 3],
  ['monthly', 30.4, 4],
  ['quarterly', 91, 8],
  ['yearly', 365, 15]
]
const KNOWN_SUBSCRIPTIONS = /netflix|spotify|disney|crave|prime|amazon prime|apple|icloud|youtube|google one|google storage|microsoft|xbox|playstation|nintendo|adobe|dropbox|notion|chatgpt|openai|anthropic|claude|github|patreon|audible|hulu|paramount|duolingo|canva|figma|1password|nordvpn|expressvpn|gym|goodlife|fitness|rogers|bell|telus|fido|koodo|freedom mobile|virgin|shaw|videotron/

export interface Recurring {
  key: string
  merchant: string
  accountId: number
  currency: string
  cadence: Cadence
  /** Typical amount (median, minor units, positive = charge). */
  amount: number
  lastAmount: number
  occurrences: number
  lastDate: string
  nextDue: string
  subscription: boolean
  /** The latest charge is higher than the typical one (possible price increase). */
  priceIncrease: boolean
}

/** Charges from the same merchant at a regular interval (≥ 3 occurrences, intervals within tolerance). */
export function detectRecurring(txs: Tx[], today = new Date().toISOString().slice(0, 10)): Recurring[] {
  const groups = new Map<string, Tx[]>()
  for (const t of txs) {
    if (t.amount >= 0) continue // charges only
    const k = `${t.accountId}|${t.currency}|${merchantKey(t)}`
    groups.set(k, [...(groups.get(k) ?? []), t])
  }
  const out: Recurring[] = []
  for (const [k, list] of groups) {
    if (list.length < 3) continue
    const sorted = [...list].sort((a, b) => a.date.localeCompare(b.date))
    const gaps = sorted.slice(1).map((t, i) => days(sorted[i].date, t.date)).filter((g) => g > 0)
    if (gaps.length < 2) continue
    const g = median(gaps)
    const c = CADENCES.find(([, d, tol]) => Math.abs(g - d) <= tol)
    if (!c) continue
    // Most gaps must fit the cadence (one skipped or late charge is tolerated).
    if (gaps.filter((x) => Math.abs(x - c[1]) <= c[2] * 1.5).length < gaps.length - 1) continue
    const amounts = sorted.map((t) => -t.amount)
    const typical = Math.round(median(amounts))
    // Amounts must be broadly stable (utilities vary; groceries do not recur this way).
    if (amounts.filter((a) => Math.abs(a - typical) <= typical * 0.25).length < amounts.length * 0.7) continue
    const last = sorted[sorted.length - 1]
    let next = new Date(`${last.date}T12:00:00Z`)
    const step = c[0] === 'monthly' ? 0 : c[1] * DAY
    const advance = () => (c[0] === 'monthly' ? next.setUTCMonth(next.getUTCMonth() + 1) : (next = new Date(next.getTime() + step)))
    advance()
    while (next.toISOString().slice(0, 10) < today) advance()
    const key = k.split('|')[2]
    out.push({
      key,
      merchant: last.merchant || key,
      accountId: last.accountId,
      currency: last.currency,
      cadence: c[0],
      amount: typical,
      lastAmount: -last.amount,
      occurrences: sorted.length,
      lastDate: last.date,
      nextDue: next.toISOString().slice(0, 10),
      subscription: KNOWN_SUBSCRIPTIONS.test(key) || ((c[0] === 'monthly' || c[0] === 'yearly') && amounts.every((a) => a === amounts[0])),
      priceIncrease: -last.amount > typical * 1.03 && sorted.length >= 3 && -last.amount > Math.max(...amounts.slice(0, -1))
    })
  }
  return out.sort((a, b) => a.nextDue.localeCompare(b.nextDue))
}

/** Yearly cost of a recurring charge (minor units). */
export const yearly = (r: Pick<Recurring, 'amount' | 'cadence'>) => Math.round(r.amount * { weekly: 52, biweekly: 26, monthly: 12, quarterly: 4, yearly: 1 }[r.cadence])

export interface Unusual {
  tx: Tx
  reason: string
}

/** Charges far above what is normal for that merchant, and likely duplicate charges. */
export function detectUnusual(txs: Tx[], since: string): Unusual[] {
  const out: Unusual[] = []
  const byKey = new Map<string, Tx[]>()
  for (const t of txs) if (t.amount < 0) byKey.set(`${t.currency}|${merchantKey(t)}`, [...(byKey.get(`${t.currency}|${merchantKey(t)}`) ?? []), t])
  for (const list of byKey.values()) {
    const history = list.filter((t) => t.date < since).map((t) => -t.amount)
    for (const t of list.filter((x) => x.date >= since)) {
      if (history.length >= 3) {
        const m = median(history)
        if (-t.amount > m * 2.5 && -t.amount - m > 2000) out.push({ tx: t, reason: `about ${(-t.amount / m).toFixed(1)}× the usual charge here` })
      }
      // Same merchant and amount within two days: possible duplicate charge.
      const twin = list.find((o) => o.id !== t.id && o.amount === t.amount && Math.abs(days(o.date, t.date)) <= 2 && o.id < t.id)
      if (twin) out.push({ tx: t, reason: `same amount at the same merchant as a charge on ${twin.date} (possible duplicate)` })
    }
  }
  // A large charge from a merchant never seen before.
  const seen = new Set(txs.filter((t) => t.date < since).map((t) => merchantKey(t)))
  for (const t of txs) if (t.date >= since && t.amount <= -50000 && !seen.has(merchantKey(t)) && !out.some((u) => u.tx.id === t.id)) out.push({ tx: t, reason: 'a large charge from a merchant not seen before' })
  return out
}

// ---- CSV import ----

/** RFC 4180-style CSV (quoted fields, escaped quotes, CRLF), with delimiter detection. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, '')
  const first = src.split(/\r?\n/, 1)[0] ?? ''
  const delim = [',', ';', '\t'].sort((a, b) => first.split(b).length - first.split(a).length)[0]
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let q = false
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (q) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"'
        i++
      } else if (ch === '"') q = false
      else cell += ch
    } else if (ch === '"') q = true
    else if (ch === delim) {
      row.push(cell)
      cell = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++
      row.push(cell)
      if (row.some((c) => c.trim())) rows.push(row)
      row = []
      cell = ''
    } else cell += ch
  }
  row.push(cell)
  if (row.some((c) => c.trim())) rows.push(row)
  return rows
}

export interface CsvMapping {
  header: boolean
  date: number
  description: number
  /** One signed amount column, or separate debit/credit columns. */
  amount: number | null
  debit: number | null
  credit: number | null
  dateFormat: 'ymd' | 'mdy' | 'dmy'
  /** Positive amounts in the file mean money out (some credit-card exports). */
  invert: boolean
}

const isDate = (s: string) => /^\s*\d{4}[-/.]\d{1,2}[-/.]\d{1,2}\s*$|^\s*\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}\s*$/.test(s)
const isNum = (s: string) => /^\s*[-+(]?\$?\s*[\d,]+(\.\d+)?\)?\s*-?\s*$/.test(s) && /\d/.test(s)

/** Guess which columns hold the date, description and amount(s). The user confirms in the review. */
export function guessMapping(rows: string[][]): CsvMapping {
  const header = rows.length > 1 && !rows[0].some(isDate) && !rows[0].some((c) => isNum(c) && c.trim().length > 0)
  const body = rows.slice(header ? 1 : 0, 40)
  const cols = Math.max(...body.map((r) => r.length))
  const share = (f: (s: string) => boolean, c: number) => body.filter((r) => r[c] !== undefined && f(r[c])).length / Math.max(1, body.length)
  const names = header ? rows[0].map((h) => h.toLowerCase()) : []
  const byName = (re: RegExp) => names.findIndex((n) => re.test(n))
  let date = byName(/date|posted/)
  if (date < 0) date = [...Array(cols).keys()].find((c) => share(isDate, c) > 0.8) ?? 0
  let debit = byName(/debit|withdraw|money out|paid out/)
  let credit = byName(/credit|deposit|money in|paid in/)
  let amount = byName(/^amount|amount$|cad\$|amount \(/)
  if (amount < 0 && debit < 0) amount = [...Array(cols).keys()].filter((c) => c !== date).find((c) => share(isNum, c) > 0.8) ?? -1
  if (debit >= 0 && credit < 0) credit = -1
  let description = byName(/desc|merchant|payee|details|memo|transaction|name/)
  if (description < 0 || description === date) description = [...Array(cols).keys()].filter((c) => c !== date && c !== amount && c !== debit && c !== credit).sort((a, b) => avgLen(body, b) - avgLen(body, a))[0] ?? 1
  // Date order: a first part above 12 means day-first; a second part above 12 means month-first.
  const parts = body.map((r) => r[date]?.trim().split(/[-/.]/).map(Number) ?? [])
  const dateFormat = parts.some((p) => p[0] > 31) ? 'ymd' : parts.some((p) => p[0] > 12) ? 'dmy' : 'mdy'
  return { header, date, description, amount: amount >= 0 ? amount : null, debit: debit >= 0 ? debit : null, credit: credit >= 0 ? credit : null, dateFormat, invert: false }
}
const avgLen = (rows: string[][], c: number) => rows.reduce((s, r) => s + (r[c]?.length ?? 0), 0) / Math.max(1, rows.length)

export function parseDate(s: string, fmt: CsvMapping['dateFormat']): string | null {
  const p = s.trim().split(/[-/.]/).map(Number)
  if (p.length !== 3 || p.some((x) => !Number.isFinite(x))) return null
  let [y, m, d] = fmt === 'ymd' ? p : fmt === 'mdy' ? [p[2], p[0], p[1]] : [p[2], p[1], p[0]]
  if (y < 100) y += 2000
  const dt = new Date(Date.UTC(y, m - 1, d))
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null
  return dt.toISOString().slice(0, 10)
}

/** Stable identity of an imported row: same file imported twice → same hashes → no duplicates.
 *  `n` distinguishes genuinely identical transactions on the same day (two identical coffees). */
export function dedupeKey(accountId: number, date: string, amount: number, description: string, n: number): string {
  return `${accountId}|${date}|${amount}|${description.trim().toLowerCase().replace(/\s+/g, ' ')}|${n}`
}

// ---- Forecasting (hypothetical; floating point is fine here, results are rounded to cents) ----

export interface Projection {
  label: string
  rate: number
  points: { period: number; balance: number; contributed: number }[]
  final: number
  contributed: number
  growth: number
}

/** Balance after each period with a contribution per period and an annual rate compounded per period. */
export function project(o: { start: number; contribution: number; periodsPerYear: number; periods: number; annualRate: number; label?: string }): Projection {
  const r = o.annualRate / o.periodsPerYear
  let bal = o.start
  let contributed = o.start
  const points = [{ period: 0, balance: Math.round(bal), contributed: Math.round(contributed) }]
  for (let i = 1; i <= o.periods; i++) {
    bal = bal * (1 + r) + o.contribution
    contributed += o.contribution
    points.push({ period: i, balance: Math.round(bal), contributed: Math.round(contributed) })
  }
  return { label: o.label ?? '', rate: o.annualRate, points, final: Math.round(bal), contributed: Math.round(contributed), growth: Math.round(bal - contributed) }
}

/** Conservative / baseline / optimistic projections for the given return assumptions. */
export function scenarios(base: Omit<Parameters<typeof project>[0], 'annualRate' | 'label'>, rates: Record<string, number> = { conservative: 0.02, baseline: 0.05, optimistic: 0.07 }): Projection[] {
  return (Object.entries(rates) as [string, number][]).map(([label, annualRate]) => project({ ...base, annualRate, label }))
}

/** Contribution per period needed to reach `target` in `periods`, given a start balance and rate. */
export function contributionFor(o: { target: number; start: number; periods: number; periodsPerYear: number; annualRate: number }): number {
  const r = o.annualRate / o.periodsPerYear
  const grownStart = o.start * (1 + r) ** o.periods
  const need = o.target - grownStart
  if (need <= 0) return 0
  const factor = r === 0 ? o.periods : ((1 + r) ** o.periods - 1) / r
  return Math.ceil(need / factor)
}

/** Fixed payment for a loan (annuity), and the total interest. */
export function loan(o: { principal: number; annualRate: number; years: number; paymentsPerYear: number }) {
  const n = Math.round(o.years * o.paymentsPerYear)
  const r = o.annualRate / o.paymentsPerYear
  const payment = r === 0 ? o.principal / n : (o.principal * r) / (1 - (1 + r) ** -n)
  return { payment: Math.round(payment), payments: n, totalPaid: Math.round(payment * n), interest: Math.round(payment * n - o.principal) }
}
