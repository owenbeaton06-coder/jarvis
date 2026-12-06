// ARCHIVE CENTRE: shared types and the pure parts of the media library (smart categories, source
// detection, the natural-language search parser), used by the Mac app's ArchiveService, its tools and
// the renderer. Nothing here touches files.

export type MediaKind = 'photo' | 'video' | 'audio'
/** Where an item came from. */
export type MediaSource = 'upload' | 'folder' | 'screenshot' | 'recording' | 'camera' | 'browser' | 'generated'
export const MEDIA_SOURCES: { id: MediaSource; label: string }[] = [
  { id: 'upload', label: 'Uploaded' },
  { id: 'folder', label: 'Folder import' },
  { id: 'screenshot', label: 'Screenshot' },
  { id: 'recording', label: 'Screen recording' },
  { id: 'camera', label: 'JARVIS Vision camera' },
  { id: 'browser', label: 'JARVIS browser' },
  { id: 'generated', label: 'AI-generated' }
]

export const IMAGE_EXT = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'heif', 'tif', 'tiff', 'bmp', 'avif'] as const
export const VIDEO_EXT = ['mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi'] as const
export const AUDIO_EXT = ['mp3', 'm4a', 'wav', 'aiff', 'aif', 'aac', 'caf', 'flac'] as const
/** Formats Chromium can show directly; others are shown through a converted preview. */
export const WEB_IMAGE_EXT = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'avif'])
/** Video containers JARVIS's player can usually play (codec permitting); others open in their own app. */
export const PLAYABLE_VIDEO_EXT = new Set(['mp4', 'mov', 'm4v', 'webm'])

export const MIME: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif', tif: 'image/tiff', tiff: 'image/tiff', bmp: 'image/bmp', avif: 'image/avif',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', aiff: 'audio/aiff', aif: 'audio/aiff', aac: 'audio/aac', caf: 'audio/x-caf', flac: 'audio/flac',
  mp4: 'video/mp4', mov: 'video/quicktime', m4v: 'video/x-m4v', webm: 'video/webm', mkv: 'video/x-matroska', avi: 'video/x-msvideo'
}

export function kindOfExt(ext: string): MediaKind | null {
  const e = ext.toLowerCase().replace(/^\./, '')
  if ((IMAGE_EXT as readonly string[]).includes(e)) return 'photo'
  if ((VIDEO_EXT as readonly string[]).includes(e)) return 'video'
  if ((AUDIO_EXT as readonly string[]).includes(e)) return 'audio'
  return null
}

export const SMART_CATEGORIES = [
  { id: 'screenshots', label: 'Screenshots' },
  { id: 'financial', label: 'Financial screenshots' },
  { id: 'documents', label: 'Documents & charts' },
  { id: 'sports', label: 'Sports' },
  { id: 'technology', label: 'Technology' },
  { id: 'vehicles', label: 'Vehicles' },
  { id: 'nature', label: 'Nature' },
  { id: 'personal', label: 'Personal photos' },
  { id: 'ai-generated', label: 'AI-generated images' },
  { id: 'videos', label: 'Videos' },
  { id: 'audio', label: 'Audio' },
  { id: 'unknown', label: 'Unknown' }
] as const
export type SmartCategory = (typeof SMART_CATEGORIES)[number]['id']
export const categoryLabel = (id: string | null | undefined) => SMART_CATEGORIES.find((c) => c.id === id)?.label ?? 'Unsorted'

export interface MediaItem {
  id: number
  kind: MediaKind
  name: string
  originalName: string
  ext: string
  mime: string
  size: number
  hash: string
  width: number | null
  height: number | null
  durationMs: number | null
  hasAudio: boolean | null
  codec: string | null
  /** When the photo/video was taken (from its metadata), else the file's creation time. */
  createdAt: string
  /** Whether createdAt came from the media's own metadata. */
  createdFromMetadata: boolean
  addedAt: string
  modifiedAt: string
  source: MediaSource
  sourcePath: string | null
  camera: string | null
  /** The effective category: the user's choice if set, else the automatic one. */
  category: SmartCategory | null
  categoryManual: boolean
  labels: string[]
  /** Text read from the image (on-device), first part only. */
  text: string
  description: string
  descriptionSource: 'user' | 'ai' | null
  /** Tags JARVIS suggests (from on-device labels or an AI description); the user decides. */
  suggested: string[]
  tags: string[]
  favourite: boolean
  trashedAt: string | null
  /** Metadata + thumbnail. */
  status: 'pending' | 'ready' | 'error'
  /** On-device content analysis (labels, text, faces). */
  analysis: 'off' | 'queued' | 'done' | 'error'
  error: string | null
  faces: number | null
  hasThumb: boolean
  /** Shown through a converted preview (HEIC, TIFF). */
  hasPreview: boolean
  collections: number[]
  /** Who or what made it: user-provided, or generated (provider, model, prompt) and for which project. */
  provenance: Provenance | null
}

export interface Provenance {
  generated: boolean
  provider?: string
  model?: string
  prompt?: string
  project?: { id: number; name: string }
  role?: string
  license?: string
  at?: string
}

export type SortKey = 'newest' | 'oldest' | 'modified' | 'name' | 'largest' | 'smallest' | 'longest' | 'shortest'
export const SORTS: { id: SortKey; label: string }[] = [
  { id: 'newest', label: 'Newest first' },
  { id: 'oldest', label: 'Oldest first' },
  { id: 'modified', label: 'Recently modified' },
  { id: 'name', label: 'Alphabetical' },
  { id: 'largest', label: 'Largest file' },
  { id: 'smallest', label: 'Smallest file' },
  { id: 'longest', label: 'Longest video' },
  { id: 'shortest', label: 'Shortest video' }
]

export type ArchiveView = 'all' | 'photos' | 'videos' | 'screenshots' | 'recordings' | 'collections' | 'favourites' | 'recent' | 'trash'

export interface MediaQuery {
  view?: ArchiveView
  collectionId?: number | null
  /** Free text or a natural-language request ("screenshots I saved yesterday"). */
  text?: string
  sort?: SortKey
  kinds?: MediaKind[]
  /** YYYY-MM-DD, inclusive. */
  createdFrom?: string | null
  createdTo?: string | null
  addedFrom?: string | null
  addedTo?: string | null
  exts?: string[]
  minSize?: number | null
  maxSize?: number | null
  /** Minimum long edge in pixels (720, 1080, 2160 …). */
  minLongEdge?: number | null
  minDurationMs?: number | null
  maxDurationMs?: number | null
  sources?: MediaSource[]
  tags?: string[]
  categories?: string[]
  favourite?: boolean
  limit?: number
  offset?: number
}

export interface MediaPage {
  items: MediaItem[]
  total: number
  /** What the natural-language parser understood, shown as chips. */
  understood: string[]
}

export interface MediaCollection {
  id: number
  name: string
  description: string
  coverId: number | null
  /** Cover to show: the chosen one, else the newest item. */
  coverShown: number | null
  count: number
  createdAt: string
  updatedAt: string
}

export interface ArchiveStats {
  total: number
  photos: number
  videos: number
  audio: number
  screenshots: number
  recordings: number
  favourites: number
  trash: number
  bytes: number
  /** Items added in the last 7 days. */
  recent: number
  pending: number
  analysing: number
  categories: { id: string; count: number }[]
  tags: { tag: string; count: number }[]
  exts: string[]
  storageDir: string
  lastImport: string | null
}

export interface ArchiveSettings {
  analysis: {
    /** On-device labels/faces/text with macOS Vision. Free and private; runs in the background. */
    onDevice: boolean
    ocr: boolean
    /** Descriptions from the configured AI vision model: sends the image off this Mac. */
    cloud: 'off' | 'manual' | 'auto'
  }
  /** What other JARVIS branches may read from the archive. */
  access: { assistant: boolean; intelligence: boolean; finance: boolean; memory: boolean }
}
export const DEFAULT_ARCHIVE_SETTINGS: ArchiveSettings = {
  analysis: { onDevice: true, ocr: true, cloud: 'off' },
  access: { assistant: true, intelligence: true, finance: true, memory: true }
}

export interface ArchiveFolder {
  id: number
  path: string
  /** Import new media automatically when it appears here. */
  auto: boolean
  addedAt: string
  lastScan: string | null
  imported: number
  exists: boolean
}

export interface ImportResult {
  added: number[]
  duplicates: { name: string; existingId: number; trashed: boolean }[]
  skipped: { name: string; reason: string }[]
}

// ---------------------------------------------------------------- detection and categories

const SCREENSHOT_NAME = /^(screenshot|screen ?shot|cleanshot|capture d.écran|bildschirmfoto|schermata|captura de pantalla)\b/i
const RECORDING_NAME = /^(screen recording|bildschirmaufnahme|enregistrement de l.écran|cleanshot video)\b/i
const GENERATED = /\b(dall[·\-. ]?e|midjourney|stable ?diffusion|sdxl|firefly|imagen|chatgpt image|gemini_generated|generated by ai|ai[- ]generated|comfyui|automatic1111|flux\.?1|ideogram|leonardo\.ai)\b/i

/** The source implied by a file's name and embedded metadata (macOS marks screenshots "Screenshot"). */
export function detectSource(name: string, embedded: string | null | undefined, kind: MediaKind, fallback: MediaSource): MediaSource {
  if (fallback === 'camera' || fallback === 'browser' || fallback === 'generated') return fallback
  if (kind === 'video' && RECORDING_NAME.test(name)) return 'recording'
  if (kind === 'photo' && (SCREENSHOT_NAME.test(name) || /\bscreenshot\b/i.test(embedded ?? ''))) return 'screenshot'
  return fallback
}

export interface CategorySignals {
  kind: MediaKind
  name: string
  source: MediaSource
  labels: string[]
  text: string
  embedded?: string | null
  software?: string | null
  camera?: string | null
  faces?: number | null
}

const L = (labels: string[], re: RegExp) => labels.some((l) => re.test(l))
const MONEY = /(?:[$€£¥]\s?\d[\d,]*(?:\.\d{2})?|\d[\d,]*\.\d{2}\s?(?:usd|cad|eur|gbp)\b)/gi
const FIN_WORDS = /\b(balance|portfolio|account|transaction|invoice|statement|receipt|deposit|withdrawal|payment|subtotal|total|tax|net worth|dividend|shares?|stock|crypto|bitcoin|tfsa|rrsp|fhsa|interest|credit|debit|budget|expenses?|income|banking|e-?transfer|market value|gain|loss|p\/l|holdings)\b/gi

/**
 * The automatic category, from metadata and (when available) on-device labels and text. It is a
 * suggestion: the user can always choose another, and "unknown" is a fine answer.
 */
export function categorize(s: CategorySignals): SmartCategory {
  const meta = `${s.name} ${s.embedded ?? ''} ${s.software ?? ''}`
  if (s.kind === 'audio') return 'audio'
  if (s.source === 'generated' || GENERATED.test(meta)) return 'ai-generated'
  const text = s.text ?? ''
  const money = (text.match(MONEY) ?? []).length
  const finWords = new Set((text.match(FIN_WORDS) ?? []).map((w) => w.toLowerCase())).size
  const screenish = s.source === 'screenshot' || L(s.labels, /^(document|screenshot|text|receipt|chart|diagram)$/)
  if (s.kind === 'photo' && ((money >= 2 && finWords >= 1) || (money >= 1 && finWords >= 3)) && (screenish || text.length > 80)) return 'financial'
  if (s.source === 'screenshot') return 'screenshots'
  if (s.kind === 'video') {
    if (L(s.labels, /^(sport|hockey|ice_hockey|soccer|football|basketball|baseball|tennis|golf|skiing|skating|ice_skating|stadium|athlete)$/)) return 'sports'
    return 'videos'
  }
  if (L(s.labels, /^(document|receipt|chart|diagram|handwriting|paper|printed_page|whiteboard|blackboard|map)$/) || text.length > 250) return 'documents'
  if (L(s.labels, /^(sport|sports_equipment|hockey|ice_hockey|soccer|football|american_football|basketball|baseball|tennis|golf|skiing|snowboarding|skating|ice_skating|skateboarding|surfing|stadium|athlete|racket|puck|ball|rink|swimming|cycling|boxing|martial_arts)$/)) return 'sports'
  if (L(s.labels, /^(car|automobile|vehicle|truck|bus|motorcycle|bicycle|boat|airplane|aircraft|train|sports_car|suv|van|wheel|tire|race_car|jeep|tractor)$/)) return 'vehicles'
  if (L(s.labels, /^(computer|laptop|electronics|screen|monitor|smartphone|phone|keyboard|computer_keyboard|television|circuit_board|robot|tablet|camera|headphones|technology|display|consumer_electronics|computer_mouse|server)$/)) return 'technology'
  if ((s.faces ?? 0) > 0 || L(s.labels, /^(people|person|adult|child|baby|portrait|selfie|crowd|wedding|party|celebration)$/)) return 'personal'
  if (L(s.labels, /^(outdoor|sky|blue_sky|mountain|tree|forest|beach|ocean|sea|lake|water_body|river|plant|flower|animal|bird|dog|cat|sunset|sunrise|snow|landscape|grass|field|desert|cloudy|clouds|waterfall|garden|wildlife|leaf|rocks|hill|land)$/)) return 'nature'
  if (s.camera) return 'personal'
  return 'unknown'
}

// ---------------------------------------------------------------- natural-language search

const pad = (n: number) => String(n).padStart(2, '0')
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
const NUM: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, fifteen: 15, twenty: 20, thirty: 30, sixty: 60 }
const num = (s: string) => NUM[s.toLowerCase()] ?? Number(s)
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']

const CATEGORY_WORDS: [RegExp, SmartCategory][] = [
  [/\bfinanc\w*|\bmoney\b|\bbank(?:ing)?\b|\binvest\w*|\bportfolio\b|\breceipts?\b|\binvoices?\b/i, 'financial'],
  [/\bdocuments?\b|\bcharts?\b|\bgraphs?\b|\bdiagrams?\b|\bscans?\b/i, 'documents'],
  [/\bsports?\b/i, 'sports'],
  [/\btech(?:nology)?\b|\bgadgets?\b|\belectronics?\b/i, 'technology'],
  [/\bvehicles?\b/i, 'vehicles'],
  [/\bnature\b|\blandscapes?\b|\boutdoors?\b/i, 'nature'],
  [/\bpersonal\b|\bselfies?\b|\bfamily\b|\bfriends\b|\bpeople\b/i, 'personal'],
  [/\bai[- ]generated\b|\bgenerated\b/i, 'ai-generated'],
  [/\bunknown\b|\bunsorted\b|\buncategori[sz]ed\b/i, 'unknown']
]
/** Words that name things the on-device labels use ("cars" → car/automobile/vehicle). */
const SYNONYMS: Record<string, string[]> = {
  car: ['car', 'automobile', 'vehicle', 'sports_car'],
  cars: ['car', 'automobile', 'vehicle', 'sports_car'],
  hockey: ['hockey', 'ice_hockey', 'puck', 'rink'],
  dog: ['dog', 'puppy'],
  dogs: ['dog', 'puppy'],
  cat: ['cat', 'kitten'],
  cats: ['cat', 'kitten'],
  beach: ['beach', 'shore', 'ocean'],
  mountains: ['mountain', 'hill'],
  food: ['food', 'meal', 'dish']
}

const FILLER = /\b(find|show|me|my|all|any|the|a|an|of|with|containing|contains|that|which|i|we|you|please|jarvis|hey|get|open|display|pull up|look for|search|for|from|in|on|at|images?|pictures?|pics?|photos?|photographs?|videos?|clips?|movies?|footage|media|files?|items?|audio|sounds?|music|songs?|voiceovers?|tracks?|stuff|things|everything|ones?|have|has|had|took|taken|saved|added|uploaded|imported|made|recorded|captured|shot|longer|shorter|than|over|under|more|less|minutes?|mins?|seconds?|secs?|hours?|hrs?|earlier|recently|recent|latest|newest|oldest|just|ago|last|this|past|today|yesterday|week|month|year|favou?rites?|favou?rited|starred|liked|screenshots?|screen ?shots?|screen recordings?|recordings?|and|or|to|is|are|was|were|it|its|some|can|could|you|show)\b/gi

export interface ParsedSearch {
  query: Partial<MediaQuery>
  /** Words left for text search (filenames, tags, descriptions, labels, text in images). */
  terms: string[]
  understood: string[]
}

/**
 * Turns a request like "find the screenshot I saved yesterday" or "videos longer than five minutes"
 * into filters plus search words. Purely local and deterministic; it only ever narrows a real query.
 */
export function parseSearch(text: string, now = new Date()): ParsedSearch {
  const t = ` ${text.toLowerCase().replace(/[’']/g, "'")} `
  const q: Partial<MediaQuery> = {}
  const understood: string[] = []
  // Type
  if (/\b(screen recordings?|recordings?)\b/.test(t)) {
    q.sources = ['recording']
    understood.push('Screen recordings')
  } else if (/\bscreen ?shots?\b/.test(t)) {
    q.sources = ['screenshot']
    understood.push('Screenshots')
  }
  if (/\b(audio|sounds?|music|songs?|voiceovers?|voice ?overs?|narrations?|sound effects?|sfx|tracks?)\b/.test(t) && !/\b(videos?|photos?|images?)\b/.test(t)) {
    q.kinds = ['audio']
    understood.push('Audio')
  } else if (/\b(videos?|clips?|movies?|footage)\b/.test(t) || /\b(longer|shorter) than\b/.test(t)) {
    q.kinds = ['video']
    understood.push('Videos')
  } else if (/\b(photos?|pictures?|pics?|images?|photographs?|selfies?)\b/.test(t) || q.sources?.[0] === 'screenshot') {
    q.kinds = ['photo']
    if (!q.sources) understood.push('Photos')
  }
  if (/\b(favou?rites?|favou?rited|starred)\b/.test(t)) {
    q.favourite = true
    understood.push('Favourites')
  }
  // Duration
  const dur = t.match(/\b(longer|more|over|shorter|less|under)(?: than)? (\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten|fifteen|twenty|thirty|sixty) (seconds?|secs?|minutes?|mins?|hours?|hrs?)\b/)
  if (dur) {
    const ms = num(dur[2]) * (/^h/.test(dur[3]) ? 3_600_000 : /^m/.test(dur[3]) ? 60_000 : 1000)
    // "Longer than a minute" excludes a clip of exactly 1:00 (and "shorter than" likewise).
    if (/longer|more|over/.test(dur[1])) q.minDurationMs = ms + 1
    else q.maxDurationMs = ms - 1
    if (q.kinds?.[0] !== 'audio') q.kinds = ['video']
    understood.push(`${/longer|more|over/.test(dur[1]) ? 'Longer' : 'Shorter'} than ${dur[2]} ${dur[3]}`)
  }
  // Dates: "saved/added/uploaded/imported" filters by when it entered the archive, otherwise by when it was taken.
  const added = /\b(saved|added|uploaded|imported|put|dropped|stored)\b/.test(t)
  const setRange = (from: Date, to: Date, label: string) => {
    if (added) {
      q.addedFrom = ymd(from)
      q.addedTo = ymd(to)
    } else {
      q.createdFrom = ymd(from)
      q.createdTo = ymd(to)
    }
    understood.push(`${added ? 'Added' : 'Taken'} ${label}`)
  }
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  let m: RegExpMatchArray | null
  if (/\btoday\b/.test(t)) setRange(today, today, 'today')
  else if (/\byesterday\b/.test(t)) setRange(addDays(today, -1), addDays(today, -1), 'yesterday')
  else if (/\b(this|past) week\b/.test(t)) setRange(addDays(today, -((today.getDay() + 6) % 7)), today, 'this week')
  else if (/\blast week\b/.test(t)) {
    const mon = addDays(today, -((today.getDay() + 6) % 7) - 7)
    setRange(mon, addDays(mon, 6), 'last week')
  } else if (/\bthis month\b/.test(t)) setRange(new Date(today.getFullYear(), today.getMonth(), 1), today, 'this month')
  else if (/\blast month\b/.test(t)) setRange(new Date(today.getFullYear(), today.getMonth() - 1, 1), new Date(today.getFullYear(), today.getMonth(), 0), 'last month')
  else if (/\bthis year\b/.test(t)) setRange(new Date(today.getFullYear(), 0, 1), today, 'this year')
  else if (/\blast year\b/.test(t)) setRange(new Date(today.getFullYear() - 1, 0, 1), new Date(today.getFullYear() - 1, 11, 31), 'last year')
  else if ((m = t.match(/\b(?:last|past) (\d+|two|three|four|five|six|seven|ten|thirty) days\b/))) setRange(addDays(today, -num(m[1]) + 1), today, `in the last ${m[1]} days`)
  else if ((m = t.match(/\b(\d+|a|one|two|three|four|five|six|seven|ten) (days?|weeks?|months?) ago\b/))) {
    const n = num(m[1])
    const d = /^d/.test(m[2]) ? addDays(today, -n) : /^w/.test(m[2]) ? addDays(today, -7 * n) : new Date(today.getFullYear(), today.getMonth() - n, today.getDate())
    const span = /^d/.test(m[2]) ? 0 : /^w/.test(m[2]) ? 3 : 15
    setRange(addDays(d, -span), addDays(d, span), `about ${m[1]} ${m[2]} ago`)
  } else if (/\b(earlier|recently|recent|latest|newest|just)\b/.test(t) && !q.createdFrom) {
    if (added || /\b(earlier|just)\b/.test(t)) setRange(addDays(today, -2), today, 'recently')
    q.sort = 'newest'
  } else if ((m = t.match(new RegExp(`\\b(?:in )?(${MONTHS.join('|')})(?: (\\d{4}))?\\b`)))) {
    const mi = MONTHS.indexOf(m[1])
    const y = m[2] ? Number(m[2]) : mi > today.getMonth() ? today.getFullYear() - 1 : today.getFullYear()
    setRange(new Date(y, mi, 1), new Date(y, mi + 1, 0), `in ${m[1][0].toUpperCase()}${m[1].slice(1)} ${y}`)
  } else if ((m = t.match(/\b(?:in |from )(20\d\d|19\d\d)\b/))) setRange(new Date(Number(m[1]), 0, 1), new Date(Number(m[1]), 11, 31), `in ${m[1]}`)
  // Categories
  let rest = t
  for (const [re, cat] of CATEGORY_WORDS) {
    if (re.test(rest)) {
      q.categories = [...(q.categories ?? []), cat]
      understood.push(categoryLabel(cat))
      rest = rest.replace(new RegExp(re.source, 'gi'), ' ')
    }
  }
  if (q.categories?.includes('financial') && q.sources?.[0] === 'screenshot') {
    delete q.sources
    understood.splice(understood.indexOf('Screenshots'), 1)
  }
  const terms = rest
    .replace(dur?.[0] ?? '\u0000', ' ')
    .replace(/\b(?:in )?(january|february|march|april|may|june|july|august|september|october|november|december)(?: \d{4})?\b/g, ' ')
    .replace(/\b(20\d\d|19\d\d|\d+)\b/g, ' ')
    .replace(FILLER, ' ')
    .replace(/[^\p{L}\p{N}_\s-]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1)
  const expanded = [...new Set(terms.flatMap((w) => SYNONYMS[w] ?? [w]))]
  if (terms.length) understood.push(`Matching “${terms.join(' ')}”`)
  return { query: q, terms: expanded, understood }
}

/** Label identifiers as searchable words ("ice_hockey" → "ice hockey ice_hockey"). */
export const labelWords = (labels: string[]) => labels.map((l) => (l.includes('_') ? `${l} ${l.replace(/_/g, ' ')}` : l)).join(' ')

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  const u = ['KB', 'MB', 'GB', 'TB']
  let v = n / 1024
  let i = 0
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024
    i++
  }
  return `${v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2)} ${u[i]}`
}

export function formatDuration(ms: number | null | undefined): string {
  if (!ms && ms !== 0) return ''
  const s = Math.round(ms / 1000)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  return h ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`
}

/** URL of an item's bytes through JARVIS's media protocol (the protocol serves only archive items). */
export const mediaUrl = (id: number, part: 'thumb' | 'display' | 'original', v?: string) => `jarvis-media://item/${id}/${part}${v ? `?v=${v}` : ''}`
