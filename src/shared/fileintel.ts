// UNIVERSAL FILE INTELLIGENCE: shared types and the pure parts (understanding a search, text statistics,
// sensitive-content detection, near-duplicate signatures, tables, comparisons). No file access here.

export const FILE_TYPES = ['pdf', 'word', 'spreadsheet', 'presentation', 'text', 'image', 'video', 'audio', 'code', 'archive', 'other'] as const
export type FileType = (typeof FILE_TYPES)[number]
export const TYPE_LABEL: Record<FileType, string> = { pdf: 'PDFs', word: 'Word documents', spreadsheet: 'Spreadsheets', presentation: 'Presentations', text: 'Text and notes', image: 'Images', video: 'Videos', audio: 'Audio', code: 'Code', archive: 'Archives', other: 'Other files' }

const EXT: Record<Exclude<FileType, 'other'>, string> = {
  pdf: 'pdf',
  word: 'doc docx docm rtf pages odt epub',
  spreadsheet: 'xls xlsx xlsm csv tsv numbers ods',
  presentation: 'ppt pptx pptm key odp',
  text: 'txt md markdown log html htm tex org rst',
  image: 'jpg jpeg png gif webp heic heif tif tiff bmp svg avif',
  video: 'mp4 mov m4v avi mkv webm',
  audio: 'mp3 m4a wav aif aiff flac aac ogg',
  code: 'ts tsx js jsx mjs cjs py swift go rs java kt c h cc cpp hpp m mm rb php sh zsh json yml yaml toml sql ipynb css scss vue xml cs lua r',
  archive: 'zip rar 7z tar gz tgz bz2 xz dmg iso pkg'
}
const BY_EXT = new Map(Object.entries(EXT).flatMap(([t, l]) => l.split(' ').map((e) => [e, t as FileType] as const)))
export const typeOf = (name: string): FileType => BY_EXT.get(extOf(name)) ?? 'other'
export const extOf = (name: string): string => (/\.([^./\\]+)$/.exec(name)?.[1] ?? '').toLowerCase()
export const isDoc = (t: string): boolean => t === 'pdf' || t === 'word' || t === 'spreadsheet' || t === 'presentation' || t === 'text'

/** Why a file's contents could or could not be read. */
export type ReadState = 'ok' | 'no-text' | 'locked' | 'corrupt' | 'unsupported' | 'cloud' | 'large' | 'denied' | 'withheld'
export const STATE_NOTE: Record<ReadState, string> = {
  ok: 'Read',
  'no-text': 'No text inside',
  locked: 'Password protected',
  corrupt: 'Damaged or not really this type',
  unsupported: 'This type cannot be read here',
  cloud: 'Only in the cloud, not downloaded',
  large: 'Too large to read',
  denied: 'The system did not allow access',
  withheld: 'Looks sensitive, so its text is not stored'
}

export interface FiFile {
  id: number
  path: string
  folder: string
  name: string
  type: FileType
  size: number
  created: string
  modified: string
  category: string
  state: ReadState
  error: string | null
  sensitive: string[]
  topics: string[]
  ocr: boolean
}
export interface FiHit { file: FiFile; score: number; reasons: string[]; passage: string | null }
export interface FiFilters { types?: FileType[]; folder?: string; category?: string; from?: string; to?: string; dateField?: 'created' | 'modified'; minSize?: number; sensitive?: boolean }
export type FiSort = 'relevance' | 'newest' | 'oldest' | 'largest' | 'name'
export interface FiSearch { hits: FiHit[]; total: number; understood: string[]; semantic: boolean; ms: number }
export interface FiEvent { id: number; at: string; kind: 'new' | 'modified' | 'moved' | 'deleted'; path: string; from: string | null; name: string }
export interface FiFolder { path: string; exists: boolean; indexed: boolean; organize: boolean; files: number; bytes: number; watching: boolean }
export interface FiSettings {
  watch: boolean
  /** Minutes between full checks; 0 = only when you ask. */
  schedule: number
  exclude: string[]
  ocr: boolean
  maxMb: number
  /** Take breaks between files so the computer stays quiet. */
  gentle: boolean
  /** Keep the text of files that look sensitive out of the index. */
  withholdSensitive: boolean
  /** JARVIS may look but never move, rename or remove anything. */
  readOnly: boolean
}
export const FI_DEFAULTS: FiSettings = { watch: true, schedule: 30, exclude: [], ocr: true, maxMb: 50, gentle: true, withholdSensitive: true, readOnly: false }
export interface FiProgress { running: boolean; paused: boolean; phase: 'idle' | 'finding' | 'reading' | 'images' | 'meaning' | 'linking'; done: number; total: number; current: string | null; perMinute: number | null; cpu: number | null; memMb: number; lastRun: string | null; lastError: string | null }
export interface FiDashboard {
  files: number
  bytes: number
  readable: number
  unread: { state: ReadState; n: number }[]
  types: { type: FileType; n: number; bytes: number }[]
  categories: { category: string; n: number; bytes: number }[]
  folders: { path: string; n: number; bytes: number }[]
  events: FiEvent[]
  modified: FiFile[]
  duplicates: { groups: number; copies: number; bytes: number }
  sensitive: number
  passages: number
  embedded: number
  indexBytes: number
  activity: FiAudit[]
  progress: FiProgress
  folderCount: number
}
export interface FiAudit { id: number; at: string; action: string; detail: string }
export type DupKind = 'exact' | 'near' | 'image' | 'version' | 'name'
export interface FiDup { key: string; kind: DupKind; files: FiFile[]; keep: number; wasted: number; similarity: number; note: string }
export interface FiLink { a: number; b: number; kind: LinkKind; why: string; strength: number }
export type LinkKind = 'version' | 'copy' | 'subject' | 'people' | 'data' | 'project' | 'mention'
export const LINK_LABEL: Record<LinkKind, string> = { version: 'Versions', copy: 'Nearly the same', subject: 'Same subject', people: 'Same people or organizations', data: 'Spreadsheet and report', project: 'Same project', mention: 'Mentions the other' }
export interface FiJarvisLink { area: string; label: string; why: string; view: string | null }
export interface DateFound { iso: string; text: string; deadline: boolean; context: string }
export interface TableInfo { name: string; rows: number; columns: ColumnInfo[]; notes: string[] }
export interface ColumnInfo { name: string; kind: 'number' | 'date' | 'text' | 'empty'; filled: number; sum?: number; min?: number; max?: number; mean?: number; distinct?: number; outliers?: { row: number; value: number }[] }
export interface FiInsight { file: FiFile; words: number; summary: string[]; keyPoints: string[]; topics: string[]; people: string[]; organizations: string[]; dates: DateFound[]; tables: TableInfo[]; related: { file: FiFile; link: FiLink }[]; jarvis: FiJarvisLink[]; note: string | null }
export interface FiAnswer { answer: string; by: string; sources: { n: number; file: FiFile; passage: string }[] }
export interface FiCompare { similarity: number; kind: string; added: string[]; removed: string[]; changedNumbers: { label: string; from: string; to: string }[]; sharedTopics: string[]; onlyA: string[]; onlyB: string[]; dates: { onlyA: string[]; onlyB: string[] } }

export const bytes = (n: number): string => {
  const u = ['bytes', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  while (n >= 1000 && i < 4) ((n /= 1000), i++)
  return `${i ? n.toFixed(n < 10 ? 1 : 0) : n} ${u[i]}`
}

// ---------------------------------------------------------------- understanding a search

export interface ParsedQuery { text: string; exactName: string | null; filters: FiFilters; sort: FiSort; understood: string[] }
const TYPE_WORDS: [RegExp, FileType[], string][] = [
  [/\bpdfs?\b/i, ['pdf'], 'PDFs'],
  [/\b(?:spreadsheets?|excel(?: files?)?|workbooks?|csvs?)\b/i, ['spreadsheet'], 'spreadsheets'],
  [/\b(?:presentations?|power ?points?|slide ?decks?|slides|keynotes?)\b/i, ['presentation'], 'presentations'],
  [/\b(?:word (?:documents?|docs?|files?))\b/i, ['word'], 'Word documents'],
  [/\b(?:photos?|pictures?|images?|screenshots?)\b/i, ['image'], 'images'],
  [/\b(?:videos?|movies?|clips?)\b/i, ['video'], 'videos'],
  [/\b(?:audio(?: files?)?|recordings?|songs?)\b/i, ['audio'], 'audio'],
  [/\b(?:source code|code files?|scripts?)\b/i, ['code'], 'code'],
  [/\b(?:archives?|zips?|zip files?|installers?)\b/i, ['archive'], 'archives'],
  [/\b(?:documents?|docs?|papers?)\b/i, ['pdf', 'word', 'presentation', 'spreadsheet', 'text'], 'documents']
]
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']
const UNIT = { day: 1, week: 7, month: 30, year: 365 } as const

function dates(s: string, now: Date): { from?: Date; to?: Date; match: string; label: string } | null {
  const y = now.getFullYear(), m = now.getMonth(), d = now.getDate()
  const day = (n: number) => new Date(y, m, d + n)
  const monday = day(-((now.getDay() + 6) % 7))
  let x: RegExpExecArray | null
  if ((x = /\btoday\b/i.exec(s))) return { from: day(0), match: x[0], label: 'today' }
  if ((x = /\byesterday\b/i.exec(s))) return { from: day(-1), to: day(0), match: x[0], label: 'yesterday' }
  if ((x = /\bthis week\b/i.exec(s))) return { from: monday, match: x[0], label: 'this week' }
  if ((x = /\blast week\b/i.exec(s))) return { from: new Date(monday.getTime() - 7 * 864e5), to: monday, match: x[0], label: 'last week' }
  if ((x = /\bthis month\b/i.exec(s))) return { from: new Date(y, m, 1), match: x[0], label: 'this month' }
  if ((x = /\blast month\b/i.exec(s))) return { from: new Date(y, m - 1, 1), to: new Date(y, m, 1), match: x[0], label: 'last month' }
  if ((x = /\bthis year\b/i.exec(s))) return { from: new Date(y, 0, 1), match: x[0], label: 'this year' }
  if ((x = /\blast year\b/i.exec(s))) return { from: new Date(y - 1, 0, 1), to: new Date(y, 0, 1), match: x[0], label: 'last year' }
  if ((x = /\b(?:in |from |over |during )?(?:the )?(?:last|past) (\d+) (day|week|month|year)s?\b/i.exec(s))) return { from: day(-Number(x[1]) * UNIT[x[2].toLowerCase() as keyof typeof UNIT]), match: x[0], label: `the past ${x[1]} ${x[2]}s` }
  const iso = '(\\d{4})-(\\d{2})-(\\d{2})'
  if ((x = new RegExp(`\\b(before|after|since) ${iso}\\b`, 'i').exec(s))) {
    const at = new Date(Number(x[2]), Number(x[3]) - 1, Number(x[4]))
    return x[1].toLowerCase() === 'before' ? { to: at, match: x[0], label: x[0] } : { from: at, match: x[0], label: x[0] }
  }
  if ((x = /\b(before|after|since) (\d{4})\b/i.exec(s))) {
    const yr = Number(x[2]), w = x[1].toLowerCase()
    return w === 'before' ? { to: new Date(yr, 0, 1), match: x[0], label: x[0] } : { from: new Date(w === 'after' ? yr + 1 : yr, 0, 1), match: x[0], label: x[0] }
  }
  if ((x = new RegExp(`\\b(?:in|from|during) (${MONTHS.join('|')})(?: (\\d{4}))?\\b`, 'i').exec(s))) {
    const mo = MONTHS.indexOf(x[1].toLowerCase())
    const yr = x[2] ? Number(x[2]) : mo > m ? y - 1 : y
    return { from: new Date(yr, mo, 1), to: new Date(yr, mo + 1, 1), match: x[0], label: `${x[1]} ${yr}` }
  }
  if ((x = /\b(?:in|from|during) ((?:19|20)\d{2})\b/i.exec(s))) return { from: new Date(Number(x[1]), 0, 1), to: new Date(Number(x[1]) + 1, 0, 1), match: x[0], label: x[1] }
  return null
}

/** Turn plain words into filters, an order and the words that are left to search for. */
export function parseQuery(input: string, now = new Date(), folders: string[] = []): ParsedQuery {
  let s = ` ${input.replace(/\s+/g, ' ').trim()} `
  const filters: FiFilters = {}
  const understood: string[] = []
  let sort: FiSort = 'relevance'
  let exactName: string | null = null
  const cut = (m: string) => (s = s.replace(m, ' '))

  const quoted = /["“]([^"”]+)["”]/.exec(s)
  const fileName = /(?:^|\s)([^\s"“”]+\.[a-z][a-z0-9]{1,5})(?=\s)/i.exec(s)
  if (quoted && extOf(quoted[1])) exactName = quoted[1]
  else if (fileName && (typeOf(fileName[1]) !== 'other')) exactName = fileName[1]
  if (exactName) return { text: exactName, exactName, filters, sort, understood: [`file name “${exactName}”`] }

  const when = dates(s, now)
  if (when) {
    if (when.from) filters.from = when.from.toISOString()
    if (when.to) filters.to = when.to.toISOString()
    filters.dateField = /\b(?:created|made|added|taken|new)\b/i.test(s) ? 'created' : 'modified'
    cut(when.match)
    understood.push(`${filters.dateField} ${when.label}`)
    s = s.replace(/\b(?:i )?(?:have )?(?:modified|changed|edited|updated|created|made|added|worked on|taken|saved)\b(?: (?:in|on|by me|during))?/gi, ' ')
  }
  const loc = folders.map((f) => ({ f, n: f.split(/[\\/]/).pop() ?? '' })).filter((x) => x.n.length > 2).find((x) => new RegExp(`\\b(?:in|inside|from|under) (?:my |the )?${x.n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?: folder)?\\b`, 'i').test(s))
  if (loc) {
    filters.folder = loc.f
    s = s.replace(new RegExp(`\\b(?:in|inside|from|under) (?:my |the )?${loc.n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?: folder)?\\b`, 'i'), ' ')
    understood.push(`in ${loc.n}`)
  }
  for (const [re, types, label] of TYPE_WORDS) {
    const m = re.exec(s)
    if (!m) continue
    filters.types = types
    cut(m[0])
    understood.push(label)
    break
  }
  const latest = /\b(?:latest|newest|most recent|recent)\b/i.exec(s)
  if (latest) ((sort = 'newest'), cut(latest[0]), understood.push('newest first'))
  const oldest = /\boldest\b/i.exec(s)
  if (oldest) ((sort = 'oldest'), cut(oldest[0]), understood.push('oldest first'))
  const big = /\b(?:largest|biggest)\b/i.exec(s)
  if (big) ((sort = 'largest'), cut(big[0]), understood.push('largest first'))
  const over = /\b(?:over|larger than|bigger than|more than) (\d+(?:\.\d+)?) ?(kb|mb|gb)\b/i.exec(s)
  if (over) {
    filters.minSize = Number(over[1]) * { kb: 1e3, mb: 1e6, gb: 1e9 }[over[2].toLowerCase() as 'kb']
    cut(over[0])
    understood.push(`larger than ${over[1]} ${over[2].toUpperCase()}`)
  }
  const text = s
    .replace(/^\s*(?:please |jarvis,? )*(?:find|show|search|list|get|give|open|where (?:is|are)|look for|what are)(?: me)?(?: for)?\b/i, ' ')
    .replace(/\b(?:every|all|any|my|the|a|an|some|files?|related to|relating to|containing|contains?|information|info|regarding|concerning|about|that|which|with|of|from|to|on|in|i|me|mention(?:s|ing)?|talk(?:s|ing)? about)\b/gi, ' ')
    .replace(/[?!.,;:"“”]+(?=\s|$)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return { text, exactName, filters, sort, understood }
}

// ---------------------------------------------------------------- text statistics

const STOP = new Set('a about above after again against all also am an and any are as at be because been before being below between both but by can could did do does doing down during each few for from further had has have having he her here hers him his how i if in into is it its itself just let may me might more most must my no nor not now of off on once only or other our out over own per page same shall she should so some such than that the their them then there these they this those through to too under until up upon us use used using very was we were what when where which while who whom why will with would you your yours one two new get got like make made many much well even still within without however therefore www http https com html file files document'.split(' '))
export const words = (s: string): string[] => s.toLowerCase().match(/[\p{L}][\p{L}\p{N}'’-]{2,}/gu) ?? []
const stem = (w: string) => w.replace(/['’]s$/, '').replace(/(?:ies)$/, 'y').replace(/(?<=[^s])s$/, '')

export function topicsOf(text: string, max = 8): string[] {
  const n = new Map<string, { n: number; form: string }>()
  const toks = words(text.slice(0, 200_000))
  const add = (k: string, form: string, w: number) => { const e = n.get(k); if (e) e.n += w; else n.set(k, { n: w, form }) }
  toks.forEach((w, i) => {
    if (STOP.has(w)) return
    if (w.length > 3) add(stem(w), w, 1)
    const b = toks[i + 1]
    if (b && !STOP.has(b) && b.length > 3 && w.length > 3) add(`${stem(w)} ${stem(b)}`, `${w} ${b}`, 1.6)
  })
  const min = toks.length > 150 ? 2 : 1
  const out: string[] = []
  for (const [k, e] of [...n].sort((a, b) => b[1].n - a[1].n)) {
    if (e.n < min || out.length >= max) break
    if (k.includes(' ') && e.n < 3) continue
    // A phrase replaces its single words and the other way round.
    if (out.some((o) => o.includes(e.form) || e.form.split(' ').every((p) => o.includes(p)))) continue
    out.push(e.form)
  }
  return out
}

export const sentences = (text: string): string[] =>
  text
    .replace(/--- Page \d+ ---/g, '\n')
    .split(/\n{2,}|(?<=[.!?])\s+(?=[A-Z0-9“"])|\n(?=\s*(?:[-•*]|\d+[.)])\s)/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s.length >= 25 && s.length <= 420 && (s.match(/\p{L}/gu)?.length ?? 0) > s.length * 0.5)

/** The sentences that say most of what the text is about, in their original order (nothing is written by an AI). */
export function keySentences(text: string, max = 4): string[] {
  const ss = [...new Set(sentences(text.slice(0, 200_000)))].slice(0, 1500)
  if (ss.length <= max) return ss
  const f = new Map<string, number>()
  const bag = ss.map((s) => new Set(words(s).filter((w) => !STOP.has(w)).map(stem)))
  for (const b of bag) for (const w of b) f.set(w, (f.get(w) ?? 0) + 1)
  const score = bag.map((b, i) => (b.size < 4 ? 0 : [...b].reduce((t, w) => t + Math.log(1 + f.get(w)!), 0) / Math.pow(b.size, 0.6)) * (i < 3 ? 1.35 : 1) * (/\b(?:in conclusion|overall|we (?:found|conclude|decided|agreed)|the goal|important|must|in summary|result)/i.test(ss[i]) ? 1.25 : 1))
  const picked: number[] = []
  while (picked.length < max) {
    let best = -1, bv = 0
    score.forEach((v, i) => {
      if (picked.includes(i)) return
      const overlap = Math.max(0, ...picked.map((p) => [...bag[i]].filter((w) => bag[p].has(w)).length / Math.max(1, Math.min(bag[i].size, bag[p].size))))
      const x = v * (1 - overlap)
      if (x > bv) ((bv = x), (best = i))
    })
    if (best < 0) break
    picked.push(best)
  }
  return picked.sort((a, b) => a - b).map((i) => ss[i])
}

/** Lines the writer marked as points themselves (bullets, numbered items), else the next-best sentences. */
export function keyPoints(text: string, skip: string[] = [], max = 6): string[] {
  const bullets = text.split('\n').map((l) => /^\s*(?:[-•*–]|\d+[.)])\s+(.{12,240})$/.exec(l)?.[1]?.trim()).filter((x): x is string => !!x)
  if (bullets.length >= 3) return bullets.slice(0, max)
  return keySentences(text, max + skip.length).filter((s) => !skip.includes(s)).slice(0, max)
}

const ORG = /\b((?:[A-Z][\p{L}&.'-]*\s+){0,4}(?:Inc|Ltd|LLC|Corp|Corporation|Company|University|College|Institute|Bank|Agency|Association|Foundation|Ministry|Department|Hospital|School|Group|Council|Society)\b\.?(?:\s+of\s+[A-Z]\p{L}+)?)/gu
const PERSON = /\b(?:Mr|Mrs|Ms|Mx|Dr|Prof(?:essor)?)\.?\s+([A-Z]\p{L}+(?:\s+[A-Z]\p{L}+)?)|(?:^|\n)\s*(?:From|To|By|Author|Prepared by|Signed|Attn|Contact|Name)\s*:\s*([A-Z]\p{L}+\s+[A-Z]\p{L}+)|\b([A-Z]\p{Ll}+\s+[A-Z]\p{Ll}+)\s+(?:said|wrote|will|has|is|was|agreed|et al)\b/gu
export function entitiesOf(text: string): { people: string[]; organizations: string[] } {
  const t = text.slice(0, 200_000)
  const top = (xs: string[]) => {
    const n = new Map<string, number>()
    for (const x of xs) n.set(x, (n.get(x) ?? 0) + 1)
    return [...n].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([k]) => k)
  }
  const organizations = top([...t.matchAll(ORG)].map((m) => m[1].replace(/\s+/g, ' ').replace(/^(?:The|A|An|At|In|From|With|And|Our|Your|This|By|For|To)\s+/, '').trim()).filter((x) => x.includes(' ')))
  const people = top([...t.matchAll(PERSON)].map((m) => (m[1] ?? m[2] ?? m[3]).replace(/\s+/g, ' ').trim()).filter((p) => !/^(?:The|This|That|It|There|What|Which|Each|Every|Our|Your|All|Page|Table|Figure|Section|Chapter|New|No|If|When|While|How)\s/.test(p) && !organizations.some((o) => o.includes(p))))
  return { people, organizations }
}

const MON = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?'
const DATE = new RegExp(`\\b(\\d{4})-(\\d{2})-(\\d{2})\\b|\\b(${MON})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b|\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MON})\\.?,?\\s+(\\d{4})\\b`, 'gi')
const DUE = /\b(?:due|deadline|expires?|expiry|expiration|no later than|submit(?:ted)? by|must be (?:paid|received|returned)|renew(?:al|s)?|pay(?:ment)? by|respond by|closes?)\b/i
/** Dates that are written out unambiguously; 03/04/2026 is left out because its order cannot be known. */
export function datesOf(text: string, max = 40): DateFound[] {
  const out = new Map<string, DateFound>()
  for (const m of text.slice(0, 200_000).matchAll(DATE)) {
    const mon = m[4] ?? m[8]
    const [y, mo, d] = m[1] ? [+m[1], +m[2], +m[3]] : [+(m[6] ?? m[9]), MONTHS.findIndex((x) => x.startsWith(mon.slice(0, 3).toLowerCase())) + 1, +(m[5] ?? m[7])]
    const dt = new Date(Date.UTC(y, mo - 1, d))
    if (y < 1900 || y > 2200 || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) continue
    const iso = dt.toISOString().slice(0, 10)
    const from = Math.max(text.lastIndexOf('\n', m.index), text.lastIndexOf('. ', m.index) + 1, m.index - 90)
    const nl = text.indexOf('\n', m.index)
    const context = text.slice(from + (from > 0 ? 1 : 0), Math.min(nl < 0 ? text.length : nl, m.index + m[0].length + 60)).replace(/\s+/g, ' ').trim()
    const deadline = DUE.test(context)
    const prev = out.get(iso)
    if (!prev || (deadline && !prev.deadline)) out.set(iso, { iso, text: m[0], deadline, context })
  }
  return [...out.values()].sort((a, b) => Number(b.deadline) - Number(a.deadline) || a.iso.localeCompare(b.iso)).slice(0, max)
}

// ---------------------------------------------------------------- sensitive content (kinds only, never the value)

const luhn = (s: string) => {
  let t = 0
  for (let i = 0; i < s.length; i++) {
    let d = Number(s[s.length - 1 - i])
    if (i % 2 && (d *= 2) > 9) d -= 9
    t += d
  }
  return t % 10 === 0
}
export function sensitiveKinds(name: string, text = ''): string[] {
  const out = new Set<string>()
  const t = text.slice(0, 400_000)
  const n = name.toLowerCase().replace(/[_.-]+/g, ' ')
  if (/\.(?:pem|p12|pfx|keystore|jks|ppk|kdbx|1pif|ovpn)$/i.test(name) || /^id_(?:rsa|ed25519|ecdsa|dsa)$/.test(name) || /^\.?env(?:\.|$)/i.test(name) || /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(t)) out.add('key or certificate')
  if (/\b(?:passwords?|recovery codes?|seed phrase|credentials?|logins)\b/.test(n) || /\b(?:password|passwd|pwd|passcode)\s*[:=]\s*\S{4,}/i.test(t)) out.add('password')
  if (/\b(?:sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|AKIA[0-9A-Z]{16}|xox[abpr]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{35})\b/.test(t)) out.add('access key')
  for (const m of t.matchAll(/(?<![\d.-])(?:\d[ -]?){13,19}(?![\d.])/g)) {
    const d = m[0].replace(/\D/g, '')
    if (/^(?:4|5[1-5]|2[2-7]|3[47]|6011|65)/.test(d) && d.length >= 13 && d.length <= 19 && !/^(\d)\1+$/.test(d) && luhn(d)) { out.add('payment card'); break }
  }
  if (/\b(?:ssn|social security)\b[^\n]{0,30}\d{3}-?\d{2}-?\d{4}/i.test(t) || /\b(?:sin|social insurance)\b[^\n]{0,30}\d{3}[ -]?\d{3}[ -]?\d{3}/i.test(t) || /\b(?:passport|birth certificate|driver'?s? licen[cs]e|social insurance|sin card|health card)\b/.test(n)) out.add('identity document')
  if (/\b(?:medical record|diagnosis|prescription|patient (?:name|id)|lab results?)\b/i.test(`${n}\n${t.slice(0, 20_000)}`)) out.add('health')
  if (/\b(?:account (?:number|no\.?)|iban|routing number|transit number)\b[^\n]{0,20}\d{5,}/i.test(t) || /\b(?:tax return|notice of assessment|t4|w-?2|bank statement|pay ?stub)\b/.test(n)) out.add('banking or tax')
  return [...out]
}

// ---------------------------------------------------------------- near duplicates

const SIG = 64
const mul = Array.from({ length: SIG }, (_, i) => (Math.imul(i * 2 + 1, 0x9e3779b1) | 1) >>> 0)
const add = Array.from({ length: SIG }, (_, i) => Math.imul(i + 7, 0x85ebca6b) >>> 0)
function fnv(s: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193)
  h ^= h >>> 15
  h = Math.imul(h, 0x2c1b3c6d)
  return (h ^ (h >>> 13)) >>> 0
}
/** MinHash over runs of four words: two texts' matching share estimates how much of them is the same. */
export function signature(text: string): Uint32Array | null {
  const w = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
  if (w.length < 20) return null
  const sig = new Uint32Array(SIG).fill(0xffffffff)
  const seen = new Set<number>()
  for (let i = 0; i + 4 <= w.length && i < 60_000; i++) {
    const h = fnv(`${w[i]} ${w[i + 1]} ${w[i + 2]} ${w[i + 3]}`)
    if (seen.has(h)) continue
    seen.add(h)
    for (let k = 0; k < SIG; k++) {
      let v = (Math.imul(h, mul[k]) + add[k]) >>> 0
      v = (v ^ (v >>> 16)) >>> 0
      if (v < sig[k]) sig[k] = v
    }
  }
  return sig
}
export const sameShare = (a: Uint32Array, b: Uint32Array): number => {
  let n = 0
  for (let i = 0; i < SIG; i++) if (a[i] === b[i]) n++
  return n / SIG
}
/** Groups of items at least `min` alike. Every member is compared with the group's first item, so chains cannot drift. */
export function nearGroups(items: { id: number; sig: Uint32Array }[], min = 0.7): { ids: number[]; similarity: number }[] {
  const buckets = new Map<string, number[]>()
  const pairs = new Map<number, Set<number>>()
  items.forEach((it, i) => {
    for (let b = 0; b < SIG; b += 4) {
      const k = `${b}:${it.sig[b]}:${it.sig[b + 1]}:${it.sig[b + 2]}:${it.sig[b + 3]}`
      const l = buckets.get(k)
      if (!l) buckets.set(k, [i])
      else {
        for (const j of l.slice(0, 50)) (pairs.get(j) ?? pairs.set(j, new Set()).get(j)!).add(i)
        l.push(i)
      }
    }
  })
  return group(items, pairs, (a, b) => sameShare(a.sig, b.sig), min)
}
function group<T extends { id: number }>(items: T[], pairs: Map<number, Set<number>>, sim: (a: T, b: T) => number, min: number): { ids: number[]; similarity: number }[] {
  const used = new Set<number>()
  const out: { ids: number[]; similarity: number }[] = []
  for (const [i, js] of [...pairs].sort((a, b) => a[0] - b[0])) {
    if (used.has(i)) continue
    const g = [items[i].id]
    let low = 1
    for (const j of js) {
      if (used.has(j)) continue
      const s = sim(items[i], items[j])
      if (s >= min) (g.push(items[j].id), used.add(j), (low = Math.min(low, s)))
    }
    if (g.length > 1) (used.add(i), out.push({ ids: g, similarity: low }))
  }
  return out
}
const bits = (n: number) => { let c = 0; while (n) ((n &= n - 1), c++); return c }
/** Bits that differ between two 64-bit picture fingerprints (16 hex digits). */
export const hamming = (a: string, b: string): number => {
  let n = 0
  for (let i = 0; i < 16; i += 4) n += bits(parseInt(a.slice(i, i + 4), 16) ^ parseInt(b.slice(i, i + 4), 16))
  return n
}
export function imageGroups(items: { id: number; phash: string }[], maxBits = 6): { ids: number[]; similarity: number }[] {
  // Plain pictures (one colour) all look alike to a fingerprint, so they are left out.
  const ok = items.filter((x) => { const n = hamming(x.phash, '0000000000000000'); return n >= 6 && n <= 58 })
  const buckets = new Map<string, number[]>()
  const pairs = new Map<number, Set<number>>()
  // Two fingerprints at most 7 bits apart must share at least one of 8 bytes.
  ok.forEach((it, i) => {
    for (let b = 0; b < 16; b += 2) {
      const k = `${b}:${it.phash.slice(b, b + 2)}`
      const l = buckets.get(k)
      if (!l) buckets.set(k, [i])
      else {
        for (const j of l) if (hamming(ok[j].phash, it.phash) <= maxBits) (pairs.get(j) ?? pairs.set(j, new Set()).get(j)!).add(i)
        l.push(i)
      }
    }
  })
  return group(ok, pairs, (a, b) => 1 - hamming(a.phash, b.phash) / 64, 1 - maxBits / 64)
}

// ---------------------------------------------------------------- tables

const num = (s: string): number | null => {
  const t = s.trim().replace(/^\((.*)\)$/, '-$1').replace(/[$€£¥,\s]|(?:CAD|USD|EUR|GBP)$/g, '')
  const pct = t.endsWith('%')
  const v = Number(pct ? t.slice(0, -1) : t)
  return t && t !== '-' && Number.isFinite(v) ? v : null
}
export function analyzeTable(name: string, rows: string[][]): TableInfo {
  const body = rows.filter((r) => r.some((c) => c.trim()))
  // The header is the first row that is mostly filled with words.
  const width = body.reduce((m, r) => Math.max(m, r.length), 0)
  let h = body.slice(0, 10).findIndex((r) => r.filter((c) => c.trim() && num(c) === null).length >= Math.max(1, width * 0.6))
  if (h < 0) h = -1
  const head = h >= 0 ? body[h] : []
  const data = body.slice(h + 1)
  const notes: string[] = []
  const columns: ColumnInfo[] = Array.from({ length: Math.min(width, 60) }, (_, c) => {
    const vals = data.map((r) => (r[c] ?? '').trim())
    const filled = vals.filter(Boolean)
    const label = head[c]?.trim() || `Column ${c + 1}`
    if (!filled.length) return { name: label, kind: 'empty', filled: 0 }
    const nums = vals.map((v, i) => ({ v: num(v), i })).filter((x): x is { v: number; i: number } => x.v !== null)
    if (nums.length >= filled.length * 0.8) {
      // A closing "Total" row would be counted twice, so it is left out.
      const xs = nums.filter((x) => !/^(?:grand )?(?:sub)?totals?\b/i.test((data[x.i].find((y) => y.trim() && num(y) === null) ?? '').trim()))
      if (!xs.length) return { name: label, kind: 'number', filled: filled.length }
      const sum = xs.reduce((t, x) => t + x.v, 0)
      const s = xs.map((x) => x.v).sort((a, b) => a - b)
      const q = (p: number) => s[Math.floor((s.length - 1) * p)]
      const iqr = q(0.75) - q(0.25)
      const outliers = s.length >= 8 && iqr > 0 ? xs.filter((x) => x.v > q(0.75) + 3 * iqr || x.v < q(0.25) - 3 * iqr).slice(0, 5).map((x) => ({ row: x.i + h + 2, value: x.v })) : []
      return { name: label, kind: 'number', filled: filled.length, sum, min: s[0], max: s[s.length - 1], mean: sum / s.length, outliers }
    }
    const isDate = filled.filter((v) => /^\d{4}-\d{2}-\d{2}/.test(v) || /^\d{1,2}[/-]\d{1,2}[/-]\d{2,4}$/.test(v)).length >= filled.length * 0.8
    return { name: label, kind: isDate ? 'date' : 'text', filled: filled.length, distinct: new Set(filled).size }
  })
  for (const c of columns) {
    if (c.kind !== 'empty' && c.filled < data.length * 0.8 && data.length >= 5) notes.push(`“${c.name}” is blank in ${data.length - c.filled} of ${data.length} rows.`)
    if (c.outliers?.length) notes.push(`“${c.name}” has unusual values: ${c.outliers.map((o) => `${o.value.toLocaleString('en-US')} (row ${o.row})`).join(', ')}.`)
  }
  const keys = data.map((r) => r.join('\u0001'))
  const rep = keys.length - new Set(keys).size
  if (rep) notes.push(`${rep} row${rep === 1 ? ' is' : 's are'} repeated exactly.`)
  return { name, rows: data.length, columns, notes }
}

/** Comma or tab separated text, with quotes. */
export function parseCsv(text: string, maxRows = 20_000): string[][] {
  const first = text.slice(0, 2000).split('\n')[0]
  const sep = [',', ';', '\t'].map((s) => [s, first.split(s).length] as const).sort((a, b) => b[1] - a[1])[0][0]
  const rows: string[][] = []
  let row: string[] = [], cell = '', q = false
  for (let i = 0; i < text.length && rows.length < maxRows; i++) {
    const c = text[i]
    if (q) {
      if (c === '"' && text[i + 1] === '"') ((cell += '"'), i++)
      else if (c === '"') q = false
      else cell += c
    } else if (c === '"' && !cell) q = true
    else if (c === sep) (row.push(cell), (cell = ''))
    else if (c === '\n') (row.push(cell.replace(/\r$/, '')), rows.push(row), (row = []), (cell = ''))
    else cell += c
  }
  if (cell || row.length) (row.push(cell), rows.push(row))
  return rows
}

// ---------------------------------------------------------------- comparing two documents

export function compareTexts(a: string, b: string): FiCompare {
  const split = (t: string) => t.replace(/--- Page \d+ ---/g, '').split(/\n+|(?<=[.!?])\s+(?=[A-Z0-9“"])/).map((s) => s.replace(/\s+/g, ' ').trim()).filter((s) => s.length > 1)
  const A = split(a), B = split(b)
  const key = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  const count = (l: string[]) => { const m = new Map<string, number>(); for (const s of l) m.set(key(s), (m.get(key(s)) ?? 0) + 1); return m }
  const inA = count(A), inB = count(B)
  const minus = (l: string[], o: Map<string, number>) => { const left = new Map(o); return l.filter((s) => { const n = left.get(key(s)) ?? 0; if (n > 0) left.set(key(s), n - 1); return n <= 0 }) }
  const removed = minus(A, inB), added = minus(B, inA)
  // The same line with different figures is a changed figure, not a line removed and another added.
  const shape = (s: string) => key(s.replace(/[$€£]?\d[\d,.]*%?/g, ' # '))
  const changedNumbers: FiCompare['changedNumbers'] = []
  for (const r of [...removed]) {
    if (!/\d/.test(r) || !/\p{L}{3}/u.test(r)) continue
    const j = added.findIndex((x) => /\d/.test(x) && shape(x) === shape(r))
    if (j < 0) continue
    const f = r.match(/[$€£]?\d[\d,.]*%?/g) ?? [], t = added[j].match(/[$€£]?\d[\d,.]*%?/g) ?? []
    f.forEach((x, i) => { if (t[i] !== undefined && t[i] !== x) changedNumbers.push({ label: r.slice(0, 120), from: x.replace(/[.,]$/, ''), to: t[i].replace(/[.,]$/, '') }) })
    added.splice(j, 1)
    removed.splice(removed.indexOf(r), 1)
  }
  const len = (l: string[]) => l.reduce((t, s) => t + s.length, 0)
  const total = len(A) + len(B)
  // Rounded down below 100% whenever anything differs: “100% the same” must mean exactly that.
  const raw = total ? Math.max(0, 1 - (len(removed) + len(added)) / total) : 0
  const similarity = removed.length || added.length || changedNumbers.length ? Math.min(0.99, raw) : raw
  const ta = topicsOf(a, 14), tb = topicsOf(b, 14)
  const da = datesOf(a).map((d) => d.iso), db = datesOf(b).map((d) => d.iso)
  return {
    similarity,
    kind: !removed.length && !added.length && !changedNumbers.length ? 'The words are the same' : similarity > 0.6 ? 'Two versions of the same document' : similarity > 0.2 ? 'Different documents that share some passages' : 'Different documents',
    added: added.slice(0, 60),
    removed: removed.slice(0, 60),
    changedNumbers: changedNumbers.slice(0, 40),
    sharedTopics: ta.filter((t) => tb.includes(t)),
    onlyA: ta.filter((t) => !tb.includes(t)).slice(0, 8),
    onlyB: tb.filter((t) => !ta.includes(t)).slice(0, 8),
    dates: { onlyA: da.filter((d) => !db.includes(d)), onlyB: db.filter((d) => !da.includes(d)) }
  }
}

/** Does this path match one of the user's exclusions? A pattern is a folder path, a name, or a name with * in it. */
export function excluded(path: string, patterns: string[], ci = false): boolean {
  const norm = (s: string) => (ci ? s.toLowerCase().replace(/\\/g, '/') : s)
  const p = norm(path)
  const segs = p.split('/')
  return patterns.some((raw) => {
    const x = norm(raw.trim()).replace(/\/+$/, '')
    if (!x) return false
    if (x.includes('/')) return p === x || p.startsWith(`${x}/`)
    if (!x.includes('*')) return segs.includes(x)
    const re = new RegExp(`^${x.replace(/[.+^${}()|[\]\\?]/g, '\\$&').replace(/\*/g, '.*')}$`, ci ? 'i' : '')
    return segs.some((s) => re.test(s))
  })
}
