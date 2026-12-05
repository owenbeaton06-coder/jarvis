// Money: integer minor units (cents) with an ISO-4217 currency. Never floating-point sums, never
// mixing currencies: different currencies are only combined through a dated exchange rate.

/** Minor-unit digits per currency (ISO 4217); default 2. */
const DIGITS: Record<string, number> = { JPY: 0, KRW: 0, CLP: 0, ISK: 0, BHD: 3, KWD: 3, OMR: 3, TND: 3 }
export const digits = (ccy: string) => DIGITS[ccy.toUpperCase()] ?? 2

export interface Money {
  minor: number
  currency: string
}

export class MoneyError extends Error {}

export function assertMinor(n: number): number {
  if (!Number.isSafeInteger(n)) throw new MoneyError(`Amount out of range: ${n}`)
  return n
}

/** "1,234.56", "-$45.00", "(12.50)", "1 234,56" (with decimal=",") → minor units. */
export function parseAmount(text: string, currency = 'CAD', decimal: '.' | ',' = '.'): number {
  let s = text.trim()
  if (!s) throw new MoneyError('empty amount')
  let neg = false
  if (/^\(.*\)$/.test(s)) {
    neg = true
    s = s.slice(1, -1)
  }
  s = s.replace(/[A-Za-z$€£¥\s ']/g, '')
  if (s.startsWith('-')) {
    neg = !neg
    s = s.slice(1)
  } else if (s.endsWith('-')) {
    neg = !neg
    s = s.slice(0, -1)
  }
  if (s.startsWith('+')) s = s.slice(1)
  const thousands = decimal === '.' ? ',' : '.'
  s = s.split(thousands).join('')
  if (decimal === ',') s = s.replace(',', '.')
  if (!/^\d+(\.\d+)?$/.test(s)) throw new MoneyError(`not an amount: "${text}"`)
  const d = digits(currency)
  const [int, frac = ''] = s.split('.')
  if (frac.length > d && /[1-9]/.test(frac.slice(d))) throw new MoneyError(`"${text}" has more than ${d} decimals for ${currency}`)
  const minor = Number(int) * 10 ** d + Number((frac + '0'.repeat(d)).slice(0, d) || '0')
  return assertMinor(neg ? -minor : minor)
}

export function format(m: Money, opts: { sign?: boolean } = {}): string {
  const d = digits(m.currency)
  const abs = Math.abs(m.minor)
  const whole = Math.floor(abs / 10 ** d)
  const frac = d ? '.' + String(abs % 10 ** d).padStart(d, '0') : ''
  const sym = m.currency === 'CAD' ? '$' : m.currency === 'USD' ? 'US$' : m.currency === 'EUR' ? '€' : m.currency === 'GBP' ? '£' : ''
  const body = `${sym}${whole.toLocaleString('en-CA')}${frac}${sym ? '' : ` ${m.currency}`}`
  return m.minor < 0 ? `−${body}` : opts.sign && m.minor > 0 ? `+${body}` : body
}

/** Sum amounts that are all in `currency`; throws if any is not. */
export function sum(items: Money[], currency: string): Money {
  let t = 0
  for (const m of items) {
    if (m.currency !== currency) throw new MoneyError(`Cannot add ${m.currency} to ${currency} without a conversion`)
    t = assertMinor(t + m.minor)
  }
  return { minor: t, currency }
}

/** An exchange rate: 1 `base` = rateMicro / 1e6 `quote`, observed on `asOf`. */
export interface FxRate {
  base: string
  quote: string
  rateMicro: number
  asOf: string
  source: string
}

/** Convert with exact integer arithmetic (BigInt), rounding half away from zero. */
export function convert(m: Money, to: string, rate: FxRate): Money {
  if (m.currency === to) return m
  let num: bigint
  let den: bigint
  if (rate.base === m.currency && rate.quote === to) {
    num = BigInt(rate.rateMicro)
    den = 1_000_000n
  } else if (rate.base === to && rate.quote === m.currency) {
    num = 1_000_000n
    den = BigInt(rate.rateMicro)
  } else throw new MoneyError(`Rate ${rate.base}/${rate.quote} does not convert ${m.currency} to ${to}`)
  // Adjust for different minor-unit digits (e.g. JPY has none).
  const shift = digits(to) - digits(m.currency)
  if (shift > 0) num *= 10n ** BigInt(shift)
  if (shift < 0) den *= 10n ** BigInt(-shift)
  const x = BigInt(m.minor) * num
  const q = x / den
  const r = x % den
  const rounded = 2n * (r < 0n ? -r : r) >= den ? q + (x < 0n ? -1n : 1n) : q
  return { minor: assertMinor(Number(rounded)), currency: to }
}

/** Percentage of a / b as a plain number for display (not used in money arithmetic). */
export const pct = (a: number, b: number) => (b === 0 ? null : (a / b) * 100)

/** A decimal with up to 6 places (prices per share, share counts) → integer millionths, exactly. */
export function parseMicro(text: string): number {
  let t = text.trim().replace(/[$,\s]/g, '')
  if (/^\(.*\)$/.test(t)) t = `-${t.slice(1, -1)}`
  const m = /^(-?)(\d*)(?:\.(\d{0,6}))?$/.exec(t)
  if (!m || (!m[2] && !m[3])) throw new MoneyError(`“${text}” is not a number (up to 6 decimal places).`)
  const micro = Number(m[2] || '0') * 1_000_000 + Number((m[3] ?? '').padEnd(6, '0') || '0')
  if (!Number.isSafeInteger(micro)) throw new MoneyError('That number is too large.')
  return m[1] ? -micro : micro
}

/** Millionths → text with as many decimals as needed (2 to 6), e.g. 1234500 → "1.2345". */
export function formatMicro(micro: number, currency?: string): string {
  const n = Math.abs(micro) / 1_000_000
  const s = n.toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 6 })
  const sign = micro < 0 ? '−' : ''
  if (!currency) return `${sign}${s}`
  return currency === 'CAD' || currency === 'USD' ? `${sign}$${s}` : `${sign}${s} ${currency}`
}
