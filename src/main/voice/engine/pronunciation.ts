// JARVIS Voice Engine — pronunciation. Text is rewritten into what a well-spoken British English speaker
// would say before it is phonemised: dates in British order, times, currencies, percentages, units with
// British spelling, ordinals, stock tickers, acronyms in their conventional spoken form (NASA as a word,
// CPU letter by letter), symbols and common abbreviations. Custom entries (names, companies, players)
// override everything and can be given as a respelling or as IPA.

export interface PronunciationEntry {
  term: string
  /** How to say it in plain letters ("MICK-off"), or null when IPA is given. */
  say: string | null
  /** IPA phonemes, used exactly (e.g. "mˈɪtʃkɒf"). */
  ipa: string | null
  category: 'name' | 'company' | 'technical' | 'science' | 'ticker' | 'hockey' | 'acronym' | 'other'
}

/** Acronyms said as words; everything else short and capitalised is spelt out. */
const AS_WORDS = new Set(['NASA', 'NATO', 'JARVIS', 'RAM', 'SIM', 'GIF', 'JPEG', 'PIN', 'ASAP', 'SCUBA', 'LASER', 'RADAR', 'UNESCO', 'OPEC', 'FIFA', 'UEFA', 'NAFTA', 'COVID', 'AIDS', 'WIFI', 'LIDAR', 'SONAR', 'ESA', 'CERN', 'LUFS', 'NIST', 'IKEA', 'GAAP', 'YAML', 'JSON', 'SWIFT', 'PDF'])
/** Conventional spoken forms. */
const SPOKEN: Record<string, string> = {
  SQL: 'sequel',
  macOS: 'mac O S',
  iOS: 'eye O S',
  iPadOS: 'eye pad O S',
  'Wi-Fi': 'wi-fi',
  WiFi: 'wi-fi',
  GUI: 'gooey',
  LUFS: 'loofs',
  JSON: 'jay-son',
  PDF: 'P D F',
  GIF: 'gif',
  YAML: 'yammel',
  SaaS: 'sass',
  xG: 'expected goals',
  xGF: 'expected goals for',
  xGA: 'expected goals against',
  GSAx: 'goals saved above expected',
  PDO: 'P D O',
  TOI: 'time on ice',
  PP: 'power play',
  PK: 'penalty kill',
  GAR: 'goals above replacement',
  WAR: 'wins above replacement',
  NHL: 'N H L',
  OHL: 'O H L',
  WHL: 'W H L',
  QMJHL: 'Q M J H L',
  AHL: 'A H L',
  KHL: 'K H L',
  SHL: 'S H L',
  ETF: 'E T F',
  'S&P': 'S and P',
  FTSE: 'footsie',
  'e.g.': 'for example',
  'i.e.': 'that is',
  'etc.': 'et cetera',
  'vs.': 'versus',
  vs: 'versus',
  approx: 'approximately',
  'Dr.': 'Doctor',
  'Mr.': 'Mister',
  'Mrs.': 'Missus',
  'St.': 'Saint',
  AI: 'A I',
  API: 'A P I',
  APIs: 'A P Is',
  URL: 'U R L',
  URLs: 'U R Ls',
  CEO: 'C E O',
  TTS: 'T T S',
  LLM: 'L L M',
  LLMs: 'L L Ms'
}
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']
const ORD: Record<string, string> = { one: 'first', two: 'second', three: 'third', five: 'fifth', eight: 'eighth', nine: 'ninth', twelve: 'twelfth' }

/** Cardinal number in British English words ("one hundred and twenty-three"). */
export function words(n: number): string {
  if (!Number.isFinite(n)) return String(n)
  if (n < 0) return `minus ${words(-n)}`
  if (!Number.isInteger(n)) {
    const [i, f] = String(n).split('.')
    return `${words(Number(i))} point ${[...f].map((d) => ONES[Number(d)]).join(' ')}`
  }
  if (n < 20) return ONES[n]
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? `-${ONES[n % 10]}` : '')
  if (n < 1000) return `${ONES[Math.floor(n / 100)]} hundred${n % 100 ? ` and ${words(n % 100)}` : ''}`
  for (const [v, w] of [
    [1e12, 'trillion'],
    [1e9, 'billion'],
    [1e6, 'million'],
    [1e3, 'thousand']
  ] as const)
    if (n >= v) {
      const r = n % v
      return `${words(Math.floor(n / v))} ${w}${r ? (r < 100 ? ` and ${words(r)}` : ` ${words(r)}`) : ''}`
    }
  return String(n)
}
export function ordinal(n: number): string {
  const w = words(n)
  const last = w.split(/[\s-]/).pop()!
  const ord = ORD[last] ?? (last.endsWith('y') ? `${last.slice(0, -1)}ieth` : `${last}th`)
  return w.slice(0, w.length - last.length) + ord
}
/** Years the British way: 1999 "nineteen ninety-nine", 2026 "twenty twenty-six", 2005 "two thousand and five". */
export function year(y: number): string {
  if (y >= 2000 && y < 2010) return `two thousand${y % 10 ? ` and ${ONES[y % 10]}` : ''}`
  if (y >= 1100 && y < 2100 && y % 100 !== 0) return `${words(Math.floor(y / 100))} ${y % 100 < 10 ? `oh ${ONES[y % 100]}` : words(y % 100)}`
  if (y % 100 === 0 && y >= 1100 && y < 2100) return `${words(y / 100)} hundred`
  return words(y)
}
function time(h: number, m: number, suffix?: string): string {
  const ampm = suffix ? suffix.toLowerCase().replace(/\./g, '') : null
  const hour = ampm ? h : h % 12 || 12
  const tail = ampm ? (ampm === 'am' ? ' A M' : ' P M') : h === 12 && m === 0 ? ' noon' : h === 0 && m === 0 ? ' midnight' : h < 12 ? ' in the morning' : h < 17 ? ' in the afternoon' : ' in the evening'
  if (tail === ' noon' || tail === ' midnight') return tail.trim()
  return `${words(hour)}${m === 0 ? (ampm ? '' : " o'clock") : m < 10 ? ` oh ${ONES[m]}` : ` ${words(m)}`}${tail}`
}
const money = (amount: string, unit: [string, string], sub: [string, string], scale?: string) => {
  const [i, f] = amount.replace(/,/g, '').split('.')
  const n = Number(i)
  if (scale) return `${words(Number(amount.replace(/,/g, '')))} ${scale} ${unit[1]}`
  const main = `${words(n)} ${n === 1 ? unit[0] : unit[1]}`
  const c = f ? Number(f.padEnd(2, '0').slice(0, 2)) : 0
  return c ? `${main} and ${words(c)} ${c === 1 ? sub[0] : sub[1]}` : main
}
const UNITS: [RegExp, string][] = [
  [/(\d)\s?km\/h\b/g, '$1 kilometres per hour'],
  [/(\d)\s?mph\b/g, '$1 miles per hour'],
  [/(\d)\s?km\b/g, '$1 kilometres'],
  [/(\d)\s?cm\b/g, '$1 centimetres'],
  [/(\d)\s?mm\b/g, '$1 millimetres'],
  [/(\d)\s?m\b(?!\w)/g, '$1 metres'],
  [/(\d)\s?kg\b/g, '$1 kilograms'],
  [/(\d)\s?g\b(?!\w)/g, '$1 grams'],
  [/(\d)\s?lbs?\b/g, '$1 pounds'],
  [/(\d)\s?GB\b/g, '$1 gigabytes'],
  [/(\d)\s?MB\b/g, '$1 megabytes'],
  [/(\d)\s?TB\b/g, '$1 terabytes'],
  [/(\d)\s?GHz\b/g, '$1 gigahertz'],
  [/(\d)\s?kHz\b/g, '$1 kilohertz'],
  [/(\d)\s?Hz\b/g, '$1 hertz'],
  [/(\d)\s?ms\b/g, '$1 milliseconds'],
  [/(-?\d)\s?°C\b/g, '$1 degrees Celsius'],
  [/(-?\d)\s?°F\b/g, '$1 degrees Fahrenheit'],
  [/(-?\d)\s?°/g, '$1 degrees']
]

/** Rewrite text into its spoken British form. Custom entries win; IPA entries become [term](/ipa/). */
export function pronounce(text: string, custom: PronunciationEntry[] = []): string {
  let t = ` ${text} `
  // Custom entries first (longest first), so names are never mangled by the rules below.
  for (const e of [...custom].sort((a, b) => b.term.length - a.term.length)) {
    const re = new RegExp(`(?<![\\w])${e.term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w])`, 'g')
    t = t.replace(re, e.ipa ? `[${e.term}](/${e.ipa}/)` : (e.say ?? e.term))
  }
  // Dates: ISO and day-month-year (British order), with optional weekday.
  t = t.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (_, y, mo, d) => `the ${ordinal(Number(d))} of ${MONTHS[Number(mo) - 1] ?? mo} ${year(Number(y))}`)
  t = t.replace(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTHS.join('|')})(?:\\s+(\\d{4}))?\\b`, 'g'), (_, d, m, y) => `the ${ordinal(Number(d))} of ${m}${y ? ` ${year(Number(y))}` : ''}`)
  t = t.replace(new RegExp(`\\b(${MONTHS.join('|')})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?\\b`, 'g'), (_, m, d, y) => `the ${ordinal(Number(d))} of ${m}${y ? ` ${year(Number(y))}` : ''}`)
  // Times.
  t = t.replace(/\b([01]?\d|2[0-3]):([0-5]\d)\s*(a\.m\.|p\.m\.|am|pm)?(?=\W)/gi, (_, h, m, s) => time(Number(h), Number(m), s))
  t = t.replace(/\b(1[0-2]|[1-9])\s*(a\.m\.|p\.m\.|am|pm)(?=\W)/gi, (_, h, s) => time(Number(h), 0, s))
  // Money, with scales ($2.5 billion), then plain amounts.
  t = t.replace(/([$£€])\s?(\d[\d,]*(?:\.\d+)?)\s?(thousand|million|billion|trillion|[kKmMbB]n?)\b/g, (_, c, a, s) => {
    const scale = /^k/i.test(s) ? 'thousand' : /^m/i.test(s) ? 'million' : /^b/i.test(s) ? 'billion' : s
    return money(a, c === '£' ? ['pound', 'pounds'] : c === '€' ? ['euro', 'euros'] : ['dollar', 'dollars'], ['', ''], scale)
  })
  t = t.replace(/([$£€])\s?(\d[\d,]*(?:\.\d{1,2})?)\b/g, (_, c, a) => money(a, c === '£' ? ['pound', 'pounds'] : c === '€' ? ['euro', 'euros'] : ['dollar', 'dollars'], c === '£' ? ['penny', 'pence'] : ['cent', 'cents']))
  // Tickers: $AAPL or (NASDAQ: AAPL) → letters.
  t = t.replace(/\$([A-Z]{1,5})\b/g, (_, s) => `ticker ${[...s].join(' ')}`)
  t = t.replace(/\((NASDAQ|NYSE|TSX|LSE):\s?([A-Z.]{1,6})\)/g, (_, ex, s) => `(${SPOKEN[ex] ?? ex} ${[...s.replace('.', '')].join(' ')})`)
  // Percentages, ordinals, ranges, years.
  t = t.replace(/(\d+(?:\.\d+)?)\s?%/g, (_, n) => `${words(Number(n))} per cent`)
  t = t.replace(/\b(\d+)(st|nd|rd|th)\b/g, (_, n) => ordinal(Number(n)))
  t = t.replace(/\b(\d+)\s?[–-]\s?(\d+)\b(?![-–])/g, '$1 to $2')
  t = t.replace(/\b(1[1-9]\d\d|20\d\d)s\b/g, (_, y) => `${year(Number(y)).replace(/(\w+)$/, (w) => (w.endsWith('y') ? `${w.slice(0, -1)}ies` : `${w}s`))}`)
  t = t.replace(/(?<![\d.,$£€])\b(1[2-9]\d\d|20\d\d)\b(?![\d.,])/g, (_, y) => year(Number(y)))
  for (const [re, s] of UNITS) t = t.replace(re, s)
  // Conventional spoken forms, then capitalised acronyms (said as words or spelt out).
  for (const [k, v] of Object.entries(SPOKEN)) t = t.replace(new RegExp(`(?<![\\w])${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w])`, 'g'), v)
  t = t.replace(/\b([A-Z]{2,6})(s?)\b/g, (m, a, pl) => (AS_WORDS.has(a) ? a.charAt(0) + a.slice(1).toLowerCase() + pl : /^[A-Z]+$/.test(a) && !/[AEIOU]/.test(a.slice(1, -1)) || a.length <= 3 ? [...a].join(' ') + pl : m))
  // Symbols.
  t = t
    .replace(/\s&\s/g, ' and ')
    .replace(/\s\+\s/g, ' plus ')
    .replace(/(\d)\s?x\s?(\d)/g, '$1 by $2')
    .replace(/\s~\s?(\d)/g, ' about $1')
    .replace(/\s?→\s?/g, ' to ')
    .replace(/\s=\s/g, ' equals ')
    .replace(/#(\d+)/g, 'number $1')
    .replace(/\s@\s/g, ' at ')
  return t.replace(/\s+/g, ' ').trim()
}
