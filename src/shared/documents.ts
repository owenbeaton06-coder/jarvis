// DOCUMENT CENTRE: shared types and the pure parts of the organization engine (classification,
// naming, version and clutter detection, delegation detection). File system work lives in the
// main process (src/main/documents).

export const DOC_CATEGORIES = ['finance', 'receipts', 'tax', 'school', 'work', 'legal', 'medical', 'identity', 'travel', 'projects', 'screenshots', 'images', 'video', 'audio', 'installers', 'archives', 'code', 'spreadsheets', 'presentations', 'documents', 'other'] as const
export type DocCategory = (typeof DOC_CATEGORIES)[number]
/** Default folder name for each category (the user's learned destinations take priority). */
export const CATEGORY_FOLDER: Record<DocCategory, string> = {
  finance: 'Finance',
  receipts: 'Finance/Receipts',
  tax: 'Finance/Tax',
  school: 'School',
  work: 'Work',
  legal: 'Legal',
  medical: 'Medical',
  identity: 'Personal/Identity',
  travel: 'Travel',
  projects: 'Projects',
  screenshots: 'Screenshots',
  images: 'Images',
  video: 'Videos',
  audio: 'Audio',
  installers: 'Installers',
  archives: 'Archives',
  code: 'Code',
  spreadsheets: 'Spreadsheets',
  presentations: 'Presentations',
  documents: 'Documents',
  other: 'Other'
}

export interface DocFile {
  /** Absolute path. */
  path: string
  /** Path relative to its authorized root. */
  rel: string
  root: string
  name: string
  ext: string
  size: number
  mtime: string
  birthtime: string
  /** First part of the text (documents only, when readable). */
  text?: string
}

export type OpKind = 'mkdir' | 'move' | 'rename' | 'trash' | 'rmdir'
export interface DocOp {
  id: string
  kind: OpKind
  /** Source path (move/rename/trash/rmdir) — absolute. */
  from: string | null
  /** Destination path (mkdir/move/rename) — absolute. */
  to: string | null
  reason: string
  /** 0..1: how sure JARVIS is. */
  confidence: number
  /** Needs the user's approval even under delegated judgment (destructive, high-impact or uncertain). */
  needsApproval: boolean
  approval?: string
  /** Category the planner assigned (used to learn destinations). */
  category?: DocCategory
  /** For a duplicate: the identical file that stays. Checked again before the copy is removed. */
  keep?: string
  status: 'proposed' | 'approved' | 'skipped' | 'done' | 'failed' | 'undone'
  error?: string | null
}

export interface OrgReport {
  analyzed: number
  organized: number
  foldersCreated: string[]
  renamed: { from: string; to: string }[]
  moved: { from: string; to: string }[]
  duplicates: { keep: string; copies: string[] }[]
  versions: { latest: string; older: string[] }[]
  attention: { path: string; reason: string }[]
  untouched: { path: string; reason: string }[]
  errors: { path: string; error: string }[]
  awaitingApproval: number
}

export type BatchMode = 'delegated' | 'explicit' | 'suggestion'
export type BatchStatus = 'planned' | 'running' | 'done' | 'partial' | 'failed' | 'undone' | 'discarded'
export interface DocBatch {
  id: number
  mode: BatchMode
  scope: string[]
  instruction: string
  status: BatchStatus
  ops: DocOp[]
  report: OrgReport | null
  createdAt: string
  finishedAt: string | null
  undoneAt: string | null
  /** Who made the plan: the AI planner or the built-in rules. */
  planner: 'ai' | 'rules' | 'instruction'
}

export type FindingKind = 'unfiled' | 'misplaced' | 'downloads' | 'desktop' | 'duplicates' | 'versions' | 'empty-folders' | 'poor-names'
export interface DocFinding {
  id: number
  kind: FindingKind
  root: string
  title: string
  detail: string
  paths: string[]
  status: 'open' | 'approved' | 'rejected' | 'resolved'
  createdAt: string
  updatedAt: string
}

export interface DocPreference {
  id: number
  /** destination: category → folder · naming: how to name files · keep: folders never to reorganize · classify: name pattern → category. */
  kind: 'destination' | 'naming' | 'keep' | 'classify'
  match: string
  value: string
  note: string
  source: 'learned' | 'user'
  createdAt: string
}

export interface DocFolder {
  path: string
  exists: boolean
  watch: boolean
  lastScan: string | null
  files: number | null
  openFindings: number
}

// ---------------------------------------------------------------- classification

const EXT: [RegExp, DocCategory][] = [
  [/^(dmg|pkg|mpkg|app|exe|msi|iso)$/, 'installers'],
  [/^(zip|rar|7z|tar|gz|tgz|bz2|xz)$/, 'archives'],
  [/^(mp4|mov|m4v|avi|mkv|webm)$/, 'video'],
  [/^(mp3|m4a|wav|aiff?|flac|aac|ogg)$/, 'audio'],
  [/^(ts|tsx|js|jsx|py|swift|go|rs|java|kt|c|cc|cpp|h|rb|php|sh|json|yml|yaml|toml|sql|ipynb)$/, 'code'],
  [/^(xlsx?|numbers|csv|tsv|ods)$/, 'spreadsheets'],
  [/^(pptx?|key|odp)$/, 'presentations']
]
const IMAGE = /^(jpe?g|png|gif|webp|heic|heif|tiff?|bmp|svg|avif)$/
const DOC = /^(pdf|docx?|pages|rtf|txt|md|odt|epub)$/

const TOPICS: [RegExp, DocCategory][] = [
  [/\b(t4|t5|t2202|notice of assessment|tax return|w-?2|1099|cra|irs|taxes?)\b/i, 'tax'],
  [/\b(receipt|order (?:confirmation|#)|invoice|paid|purchase|subtotal|amazon order)\b/i, 'receipts'],
  [/\b(bank|statement|account summary|tfsa|rrsp|fhsa|portfolio|brokerage|questrade|wealthsimple|credit card|loan|mortgage|budget|pay ?stub|payslip)\b/i, 'finance'],
  [/\b(lease|contract|agreement|terms|nda|will|power of attorney|court|legal|waiver)\b/i, 'legal'],
  [/\b(prescription|medical|clinic|doctor|lab results?|vaccin|health card|dental|insurance claim)\b/i, 'medical'],
  [/\b(passport|driver'?s licen[cs]e|birth certificate|sin card|social insurance|visa|(?:work|study) permit|id card)\b/i, 'identity'],
  [/\b(boarding pass|itinerary|flight|hotel|booking|reservation|e-?ticket)\b/i, 'travel'],
  [/\b(assignment|homework|syllabus|lecture|course|essay|exam|quiz|transcript|report card|semester|grade \d+|university|college|school)\b/i, 'school'],
  [/\b(resume|cv|cover letter|meeting notes|proposal|offer letter|onboarding|timesheet|quarterly|okr)\b/i, 'work']
]

/** Category for a file from its extension, name and (when available) the start of its text. */
export function classify(f: Pick<DocFile, 'name' | 'ext' | 'text'>, rules: DocPreference[] = []): { category: DocCategory; confidence: number; why: string } {
  for (const r of rules.filter((x) => x.kind === 'classify')) {
    try {
      if (new RegExp(r.match, 'i').test(f.name)) return { category: r.value as DocCategory, confidence: 0.95, why: `your rule “${r.match}”` }
    } catch {
      /* bad pattern: ignore */
    }
  }
  const ext = f.ext.toLowerCase()
  if (IMAGE.test(ext)) {
    if (/^(screen ?shot|screenshot|cleanshot|capture d)/i.test(f.name)) return { category: 'screenshots', confidence: 0.95, why: 'screenshot file name' }
    return { category: 'images', confidence: 0.8, why: 'image file' }
  }
  for (const [re, c] of EXT) if (re.test(ext)) return { category: c, confidence: 0.9, why: `.${ext} file` }
  const hay = `${f.name.replace(/[_.-]+/g, ' ')} ${f.text?.slice(0, 1500) ?? ''}`
  for (const [re, c] of TOPICS) {
    const inName = re.test(f.name.replace(/[_.-]+/g, ' '))
    if (inName || re.test(hay)) return { category: c, confidence: inName ? 0.85 : 0.7, why: inName ? 'file name' : 'contents' }
  }
  if (DOC.test(ext)) return { category: 'documents', confidence: 0.5, why: 'document with no clear topic' }
  return { category: 'other', confidence: 0.3, why: 'unrecognised type' }
}

// ---------------------------------------------------------------- names, versions, clutter

const POOR = /^(img|dsc|dscn|pxl|photo|image|scan|scanned|document|doc|untitled|new document|file|download|unnamed|screen ?shot|copy of|attachment|export|output|test|temp|tmp)[\s_-]*\(?\d*\)?$|^[a-f0-9]{16,}$|^\d{6,}$|^[a-z0-9]{1,3}$/i
/** A name that says nothing about the file (IMG_1234, Untitled, scan0001, a hash…). */
export function poorlyNamed(name: string): boolean {
  const stem = name.replace(/\.[^.]+$/, '').trim()
  return POOR.test(stem.replace(/[_-]?\d{2,}$/, '').trim() || stem) || POOR.test(stem)
}

/** The "same document" key: strips copy markers, version numbers, "final", dates and counters. */
export function versionStem(name: string): string {
  return name
    .replace(/\.[^.]+$/, '')
    .toLowerCase()
    .replace(/^copy of\s+/, '')
    .replace(/\s*\(\d+\)$/, '')
    .replace(/[\s_-]*(copy|final|draft|latest|new|old|edited|revised|rev\s*\d*)\b/g, '')
    .replace(/[\s_-]*v(?:er(?:sion)?)?[\s_.-]*\d+(?:\.\d+)*\b/g, '')
    .replace(/[\s_-]*\d{4}[-_.]?\d{2}[-_.]?\d{2}\b/g, '')
    .replace(/[\s_-]+/g, ' ')
    .trim()
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
/** A descriptive title from the text: the first meaningful line (not a number, URL or boilerplate). */
export function titleFromText(text: string | undefined): string | null {
  if (!text) return null
  for (const raw of text.split(/\r?\n/).slice(0, 25)) {
    const l = raw.replace(/\s+/g, ' ').trim()
    if (l.length < 6 || l.length > 80) continue
    if (/^(page \d|https?:|www\.|[\d\s.,$%/-]+$|confidential|draft$|--- page)/i.test(l)) continue
    if ((l.match(/[A-Za-z]/g) ?? []).length < 5) continue
    return l.replace(/[\\/:*?"<>|]+/g, '-').replace(/\.$/, '')
  }
  return null
}

export type NamingStyle = 'keep' | 'title' | 'date-title' | 'title-date'
/** A descriptive, consistent file name (extension kept, unsafe characters removed). */
export function proposeName(f: Pick<DocFile, 'name' | 'ext' | 'text' | 'mtime' | 'birthtime'>, style: NamingStyle, aiTitle?: string | null): string | null {
  if (style === 'keep') return null
  const title = (aiTitle?.trim() || titleFromText(f.text) || null)?.slice(0, 70)
  if (!title) return null
  const d = new Date(f.birthtime < f.mtime ? f.birthtime : f.mtime)
  const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const clean = title.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim()
  const base = style === 'date-title' ? `${date} ${clean}` : style === 'title-date' ? `${clean} ${date}` : clean
  const out = `${base}.${f.ext}`
  return out === f.name ? null : out
}

/** Did the user hand over judgment ("do what you think is best", "clean up my files")? */
export function isDelegation(words: string): boolean {
  return /\b(do (?:what(?:ever)?|as) you (?:think|see fit|want)|(?:what|whatever) you think is best|use your (?:own )?judg(?:e)?ment|up to you|your call|organi[sz]e (?:this|these|it|them|my|the)\b|clean (?:up|out) (?:my|the|this)|tidy (?:up )?(?:my|the|this)|sort (?:out|through) (?:my|the|this)|declutter)/i.test(words)
}

export const MONTH_NAME = (i: number) => MONTHS[i]

/** True when `p` is `root` or inside it (both absolute, normalised, no trailing slash). */
export function inside(root: string, p: string): boolean {
  const r = root.replace(/\/+$/, '')
  return p === r || p.startsWith(`${r}/`)
}

export function emptyReport(): OrgReport {
  return { analyzed: 0, organized: 0, foldersCreated: [], renamed: [], moved: [], duplicates: [], versions: [], attention: [], untouched: [], errors: [], awaitingApproval: 0 }
}
