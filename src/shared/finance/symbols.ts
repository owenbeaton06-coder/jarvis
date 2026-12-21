// TickR's central symbol identity. Every listing has one canonical id (SYMBOL:EXCHANGE, with a normalised
// exchange code), and each provider's own spelling of it is derived here and only here: Yahoo suffixes
// (.TO, .CN, .HK…), Twelve Data's symbol + exchange pair, Alpha Vantage's suffixes. A ticker is never
// assumed to mean the same company on every exchange (TSX:BYD is not the carmaker BYD).

/** Normalised exchange codes TickR records. '' means "a US exchange, not specified". */
export type ExchangeCode = '' | 'NYSE' | 'NASDAQ' | 'AMEX' | 'OTC' | 'TSX' | 'TSXV' | 'CSE' | 'NEO' | 'LSE' | 'ASX' | 'HKEX' | 'XETRA' | 'FRA' | 'EPA' | 'AMS' | 'SIX' | 'TSE' | 'MIL' | 'BME' | 'KRX' | 'SSE' | 'SZSE'

interface ExchangeInfo {
  name: string
  country: string
  currency: string
  /** Yahoo Finance suffix ('' for US listings). */
  yahoo: string
  /** Twelve Data's exchange name ('' lets it pick the US primary listing). */
  twelveData: string
}

export const EXCHANGES: Record<Exclude<ExchangeCode, ''>, ExchangeInfo> = {
  NYSE: { name: 'New York Stock Exchange', country: 'United States', currency: 'USD', yahoo: '', twelveData: 'NYSE' },
  NASDAQ: { name: 'Nasdaq', country: 'United States', currency: 'USD', yahoo: '', twelveData: 'NASDAQ' },
  AMEX: { name: 'NYSE American', country: 'United States', currency: 'USD', yahoo: '', twelveData: '' },
  OTC: { name: 'OTC Markets', country: 'United States', currency: 'USD', yahoo: '', twelveData: 'OTC' },
  TSX: { name: 'Toronto Stock Exchange', country: 'Canada', currency: 'CAD', yahoo: '.TO', twelveData: 'TSX' },
  TSXV: { name: 'TSX Venture Exchange', country: 'Canada', currency: 'CAD', yahoo: '.V', twelveData: 'TSXV' },
  CSE: { name: 'Canadian Securities Exchange', country: 'Canada', currency: 'CAD', yahoo: '.CN', twelveData: 'CSE' },
  NEO: { name: 'Cboe Canada', country: 'Canada', currency: 'CAD', yahoo: '.NE', twelveData: 'NEO' },
  LSE: { name: 'London Stock Exchange', country: 'United Kingdom', currency: 'GBP', yahoo: '.L', twelveData: 'LSE' },
  ASX: { name: 'Australian Securities Exchange', country: 'Australia', currency: 'AUD', yahoo: '.AX', twelveData: 'ASX' },
  HKEX: { name: 'Hong Kong Stock Exchange', country: 'Hong Kong', currency: 'HKD', yahoo: '.HK', twelveData: 'HKEX' },
  XETRA: { name: 'Xetra (Frankfurt)', country: 'Germany', currency: 'EUR', yahoo: '.DE', twelveData: 'XETR' },
  FRA: { name: 'Frankfurt Stock Exchange', country: 'Germany', currency: 'EUR', yahoo: '.F', twelveData: 'FSX' },
  EPA: { name: 'Euronext Paris', country: 'France', currency: 'EUR', yahoo: '.PA', twelveData: 'Euronext' },
  AMS: { name: 'Euronext Amsterdam', country: 'Netherlands', currency: 'EUR', yahoo: '.AS', twelveData: 'Euronext' },
  SIX: { name: 'SIX Swiss Exchange', country: 'Switzerland', currency: 'CHF', yahoo: '.SW', twelveData: 'SIX' },
  TSE: { name: 'Tokyo Stock Exchange', country: 'Japan', currency: 'JPY', yahoo: '.T', twelveData: 'JPX' },
  MIL: { name: 'Borsa Italiana', country: 'Italy', currency: 'EUR', yahoo: '.MI', twelveData: 'MTA' },
  BME: { name: 'Bolsa de Madrid', country: 'Spain', currency: 'EUR', yahoo: '.MC', twelveData: 'BME' },
  KRX: { name: 'Korea Exchange', country: 'South Korea', currency: 'KRW', yahoo: '.KS', twelveData: 'KRX' },
  SSE: { name: 'Shanghai Stock Exchange', country: 'China', currency: 'CNY', yahoo: '.SS', twelveData: 'SSE' },
  SZSE: { name: 'Shenzhen Stock Exchange', country: 'China', currency: 'CNY', yahoo: '.SZ', twelveData: 'SZSE' }
}

/** Every spelling seen from users, brokers and providers → the code TickR records. */
const ALIASES: Record<string, ExchangeCode> = {
  '': '', US: '', USA: '',
  NYSE: 'NYSE', NYQ: 'NYSE', XNYS: 'NYSE', 'NYSE ARCA': 'NYSE', NYSEARCA: 'NYSE', ARCA: 'NYSE', PCX: 'NYSE', BTS: 'NYSE', BATS: 'NYSE', CBOE: 'NYSE',
  NASDAQ: 'NASDAQ', NMS: 'NASDAQ', NGM: 'NASDAQ', NCM: 'NASDAQ', NASDAQGS: 'NASDAQ', NASDAQGM: 'NASDAQ', NASDAQCM: 'NASDAQ', XNAS: 'NASDAQ', NAS: 'NASDAQ',
  AMEX: 'AMEX', ASE: 'AMEX', 'NYSE AMERICAN': 'AMEX', NYSEAMERICAN: 'AMEX', NYSEMKT: 'AMEX', XASE: 'AMEX',
  OTC: 'OTC', PNK: 'OTC', OTCMKTS: 'OTC', 'OTC MARKETS': 'OTC', OTCQX: 'OTC', OTCQB: 'OTC', OQX: 'OTC', OQB: 'OTC', OEM: 'OTC', OBB: 'OTC', PINK: 'OTC', 'OTC PINK': 'OTC',
  TSX: 'TSX', TOR: 'TSX', XTSE: 'TSX', TSE_CA: 'TSX', TO: 'TSX', TRT: 'TSX',
  TSXV: 'TSXV', 'TSX-V': 'TSXV', 'TSX VENTURE': 'TSXV', VAN: 'TSXV', XTSX: 'TSXV', V: 'TSXV', CVE: 'TSXV', TRV: 'TSXV',
  CSE: 'CSE', CNQ: 'CSE', CNSX: 'CSE', XCNQ: 'CSE', CN: 'CSE',
  NEO: 'NEO', NEOE: 'NEO', 'CBOE CANADA': 'NEO', NE: 'NEO',
  LSE: 'LSE', LON: 'LSE', XLON: 'LSE', L: 'LSE',
  ASX: 'ASX', XASX: 'ASX', AX: 'ASX',
  HKEX: 'HKEX', HKG: 'HKEX', HK: 'HKEX', SEHK: 'HKEX', XHKG: 'HKEX',
  XETRA: 'XETRA', XETR: 'XETRA', GER: 'XETRA', ETR: 'XETRA', DE: 'XETRA',
  FRA: 'FRA', FSX: 'FRA', XFRA: 'FRA', F: 'FRA',
  EPA: 'EPA', PAR: 'EPA', XPAR: 'EPA', PA: 'EPA',
  AMS: 'AMS', XAMS: 'AMS', AS: 'AMS',
  SIX: 'SIX', EBS: 'SIX', XSWX: 'SIX', SW: 'SIX',
  TSE: 'TSE', JPX: 'TSE', XTKS: 'TSE', T: 'TSE',
  MIL: 'MIL', MTA: 'MIL', XMIL: 'MIL', MI: 'MIL',
  BME: 'BME', MCE: 'BME', XMAD: 'BME', MC: 'BME',
  KRX: 'KRX', KSC: 'KRX', KS: 'KRX',
  SSE: 'SSE', SHH: 'SSE', SS: 'SSE',
  SZSE: 'SZSE', SHZ: 'SZSE', SZ: 'SZSE'
}

/** Yahoo-style suffixes accepted on a typed ticker ("1211.HK", "SHOP.TO", "BMW.DE"). */
const SUFFIXES: Record<string, ExchangeCode> = { TO: 'TSX', V: 'TSXV', CN: 'CSE', NE: 'NEO', L: 'LSE', AX: 'ASX', HK: 'HKEX', DE: 'XETRA', F: 'FRA', PA: 'EPA', AS: 'AMS', SW: 'SIX', T: 'TSE', MI: 'MIL', MC: 'BME', KS: 'KRX', SS: 'SSE', SZ: 'SZSE', TRT: 'TSX', TRV: 'TSXV' }

/** The recorded code for any spelling of an exchange; unknown names are kept (upper-cased) rather than guessed. */
export function normaliseExchange(exchange: string | null | undefined): string {
  const e = (exchange ?? '').trim().toUpperCase()
  return e in ALIASES ? ALIASES[e] : e
}

export function exchangeInfo(exchange: string): ExchangeInfo | null {
  const e = normaliseExchange(exchange)
  return e ? (EXCHANGES[e as Exclude<ExchangeCode, ''>] ?? null) : { name: 'US exchange', country: 'United States', currency: 'USD', yahoo: '', twelveData: '' }
}

export const isUsExchange = (exchange: string) => ['', 'NYSE', 'NASDAQ', 'AMEX', 'OTC'].includes(normaliseExchange(exchange))
export const isCanadianExchange = (exchange: string) => ['TSX', 'TSXV', 'CSE', 'NEO'].includes(normaliseExchange(exchange))

const SYMBOL = /^[A-Z0-9^][A-Z0-9.\-=^]{0,14}$/

/**
 * A typed ticker → symbol + exchange. Accepts "AAPL", "1211.HK", "SHOP.TO", "TSX:SHOP", "SHOP:TSX" and
 * "BRK.B" (a share class, not a suffix). An explicit exchange argument wins over a suffix only when given.
 */
export function parseTicker(input: string, exchange?: string | null): { symbol: string; exchange: string } | null {
  let s = input.trim().toUpperCase().replace(/\s+/g, '')
  let e = exchange != null && exchange.trim() !== '' ? normaliseExchange(exchange) : null
  const colon = s.match(/^([A-Z0-9.\-]+):([A-Z0-9.\-]+)$/)
  if (colon) {
    const [a, b] = [colon[1], colon[2]]
    if (a in ALIASES && !(b in ALIASES)) (s = b), (e = e ?? ALIASES[a])
    else if (b in ALIASES) (s = a), (e = e ?? ALIASES[b])
    else return null
  }
  const dot = s.match(/^(.+)\.([A-Z]{1,3})$/)
  if (dot && dot[2] in SUFFIXES && !/^[A-Z]{1,4}\.[AB]$/.test(s)) {
    s = dot[1]
    e = e ?? SUFFIXES[dot[2]]
  }
  if (e === 'HKEX') s = s.replace(/^0+(?=\d)/, '') // HKEX codes are numbers: 0700 and 700 are the same listing
  if (!SYMBOL.test(s)) return null
  return { symbol: s, exchange: e ?? '' }
}

/** The one internal identity for a listing. */
export const canonicalId = (symbol: string, exchange: string) => `${symbol.trim().toUpperCase()}:${normaliseExchange(exchange) || 'US'}`

/** How each provider spells a listing. */
export function providerSymbols(symbol: string, exchange: string): { yahoo: string; twelveData: { symbol: string; exchange: string }; alphaVantage: string | null } {
  const e = normaliseExchange(exchange)
  const s = symbol.trim().toUpperCase()
  const info = exchangeInfo(e)
  const yahooBase = e === 'HKEX' ? s.padStart(4, '0') : s.replace(/\./g, '-')
  const av: Record<string, string> = { TSX: '.TRT', TSXV: '.TRV', LSE: '.LON', XETRA: '.DEX', FRA: '.FRK', HKEX: '.HKG' }
  return {
    yahoo: s.startsWith('^') || s.includes('=') ? s : `${yahooBase}${info?.yahoo ?? ''}`,
    twelveData: { symbol: s, exchange: info?.twelveData ?? e },
    alphaVantage: isUsExchange(e) ? s : av[e] ? `${s}${av[e]}` : null
  }
}

/** The trading currency of an exchange (null when TickR doesn't know the exchange). */
export const exchangeCurrency = (exchange: string): string | null => exchangeInfo(exchange)?.currency ?? null

/** Rank a search hit as a likely "home" listing for a bare ticker: US primary, then Canada, then OTC, then the rest. */
export function listingRank(exchange: string, type?: string | null): number {
  const e = normaliseExchange(exchange)
  const base = ['NYSE', 'NASDAQ', 'AMEX'].includes(e) ? 0 : isCanadianExchange(e) ? 1 : e === 'OTC' ? 2 : e in EXCHANGES ? 3 : 4
  return base + (type && !/stock|equity|etf|fund|depositary|adr/i.test(type) ? 5 : 0)
}
