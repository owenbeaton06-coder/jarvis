// CONTACTS INTELLIGENCE — shared types and deterministic helpers: upcoming dates (birthdays with
// leap-day handling), follow-up cadence, search, sorting, and vCard/CSV import and export.
// No AI here: ordinary operations stay predictable and free.

export const CATEGORIES = ['Family', 'Friends', 'Close Friends', 'Coworkers', 'Business Contacts', 'Clients', 'Investors', 'Entrepreneurs', 'School', 'Hockey', 'Coaches', 'Acquaintances', 'Other'] as const
export const PROFESSIONAL = new Set(['Coworkers', 'Business Contacts', 'Clients', 'Investors', 'Entrepreneurs'])
export const isProfessional = (category: string) => PROFESSIONAL.has(category)
export const INTERACTION_KINDS = ['meeting', 'call', 'message', 'email', 'event', 'other'] as const
export type InteractionKind = (typeof INTERACTION_KINDS)[number]
export const KIND_LABEL: Record<InteractionKind, string> = { meeting: 'Meeting', call: 'Phone call', message: 'Message', email: 'Email', event: 'Event', other: 'Other' }

export interface Labeled {
  label: string
  value: string
}
export interface ImportantDate {
  label: string
  /** YYYY-MM-DD, or --MM-DD when the year is unknown. */
  date: string
}

export interface ContactInput {
  name: string
  nickname?: string
  photo?: string
  birthday?: string
  phones?: Labeled[]
  emails?: Labeled[]
  location?: string
  address?: string
  category?: string
  company?: string
  title?: string
  socials?: Labeled[]
  notes?: string
  tags?: string[]
  dates?: ImportantDate[]
  favorite?: boolean
  remind?: boolean
}

export interface Contact extends Required<Omit<ContactInput, 'favorite' | 'remind'>> {
  id: number
  favorite: boolean
  remind: boolean
  summary: string
  summaryAt: string | null
  createdAt: string
  updatedAt: string
  lastInteraction: string | null
  interactionCount: number
}

export interface Interaction {
  id: number
  contactId: number
  kind: InteractionKind
  occurredAt: string
  summary: string
  createdAt: string
}

export interface UpcomingDate {
  contactId: number
  name: string
  photo: string
  label: string
  /** The next occurrence, YYYY-MM-DD. */
  date: string
  days: number
  /** Age or anniversary number on that day, when the year is known. */
  turning: number | null
}

export interface FollowUp {
  contactId: number
  name: string
  photo: string
  category: string
  reason: string
  lastInteraction: string | null
  daysSince: number | null
  /** Larger = more overdue relative to the usual cadence. */
  urgency: number
}

// ---------------------------------------------------------------- dates

const pad = (n: number) => String(n).padStart(2, '0')
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
export const DATE_RE = /^(\d{4}|--)-?(\d{2})-(\d{2})$/

/** Normalise a birthday/date input: YYYY-MM-DD, --MM-DD, or '' (invalid → null). */
export function normDate(s: string | undefined | null): string | null {
  const v = (s ?? '').trim()
  if (!v) return ''
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v) ?? /^--(\d{2})-(\d{2})$/.exec(v)
  if (!m) return null
  const [y, mo, d] = m.length === 4 ? [Number(m[1]), Number(m[2]), Number(m[3])] : [null, Number(m[1]), Number(m[2])]
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null
  const probe = new Date(y ?? 2000, mo - 1, d) // 2000 is a leap year, so 29 Feb is valid without a year
  if (probe.getMonth() !== mo - 1) return null
  return y ? `${y}-${pad(mo)}-${pad(d)}` : `--${pad(mo)}-${pad(d)}`
}

/** Next occurrence of a yearly date on or after today (29 Feb → 28 Feb in non-leap years). */
export function nextOccurrence(date: string, today: Date): { date: string; days: number; years: number | null } | null {
  const n = normDate(date)
  if (!n) return null
  const year = n.startsWith('--') ? null : Number(n.slice(0, 4))
  const mo = Number(n.slice(-5, -3))
  const d = Number(n.slice(-2))
  const t0 = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  const on = (y: number) => {
    const x = new Date(y, mo - 1, d)
    return x.getMonth() === mo - 1 ? x : new Date(y, mo - 1, d - 1) // 29 Feb in a common year
  }
  let next = on(t0.getFullYear())
  if (next < t0) next = on(t0.getFullYear() + 1)
  const days = Math.round((next.getTime() - t0.getTime()) / 86_400_000)
  return { date: ymd(next), days, years: year !== null ? next.getFullYear() - year : null }
}

export function upcomingDates(contacts: Pick<Contact, 'id' | 'name' | 'photo' | 'birthday' | 'dates'>[], today: Date, within = 60): UpcomingDate[] {
  const out: UpcomingDate[] = []
  for (const c of contacts) {
    const all: ImportantDate[] = [...(c.birthday ? [{ label: 'Birthday', date: c.birthday }] : []), ...c.dates]
    for (const x of all) {
      const n = nextOccurrence(x.date, today)
      if (n && n.days <= within) out.push({ contactId: c.id, name: c.name, photo: c.photo, label: x.label, date: n.date, days: n.days, turning: n.years !== null && n.years > 0 ? n.years : null })
    }
  }
  return out.sort((a, b) => a.days - b.days || a.name.localeCompare(b.name))
}

/** How often each kind of relationship is usually kept up (days). */
export const CADENCE: Record<string, number> = { Family: 21, 'Close Friends': 21, Friends: 45, Clients: 30, Investors: 45, Coworkers: 60, 'Business Contacts': 60, Entrepreneurs: 60, Coaches: 45, Hockey: 60, School: 90 }

/** Follow-ups from the recorded history only: past the usual cadence, or a recent interaction to close the loop. */
export function followUps(contacts: Contact[], today: Date): FollowUp[] {
  const out: FollowUp[] = []
  for (const c of contacts) {
    const cadence = CADENCE[c.category]
    const last = c.lastInteraction ? Date.parse(c.lastInteraction) : null
    const since = last !== null ? Math.floor((today.getTime() - last) / 86_400_000) : null
    if (!cadence || c.interactionCount === 0) continue // nothing recorded: no basis for a suggestion
    if (since !== null && since > cadence) out.push({ contactId: c.id, name: c.name, photo: c.photo, category: c.category, lastInteraction: c.lastInteraction, daysSince: since, urgency: since / cadence, reason: `Last ${c.category === 'Clients' || c.category === 'Investors' ? 'touchpoint' : 'contact'} was ${since} days ago; for ${c.category.toLowerCase()} you usually keep in touch about every ${cadence} days.` })
  }
  return out.sort((a, b) => b.urgency - a.urgency)
}

// ---------------------------------------------------------------- search & sort

const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
/** Every word of the query must appear somewhere in the contact (name, company, tags, notes, details). */
export function matches(c: Contact, q: string): boolean {
  const words = fold(q).split(/\s+/).filter(Boolean)
  if (!words.length) return true
  const hay = fold([c.name, c.nickname, c.company, c.title, c.category, c.location, c.address, c.notes, c.tags.join(' '), c.emails.map((e) => e.value).join(' '), c.phones.map((p) => `${p.value} ${p.value.replace(/\D/g, '')}`).join(' '), c.socials.map((s) => s.value).join(' ')].join(' \u0001 '))
  return words.every((w) => hay.includes(w))
}

/** Rank for "who is this question about": name hits count most. */
export function relevance(c: Contact, q: string): number {
  const words = fold(q).split(/[^a-z0-9@.+]+/).filter((w) => w.length > 2)
  let s = 0
  for (const w of words) {
    if (fold(c.name).includes(w) || fold(c.nickname).includes(w)) s += 5
    if (fold(c.company).includes(w)) s += 3
    if (c.tags.some((t) => fold(t).includes(w)) || fold(c.category).includes(w)) s += 2
    if (fold(c.notes).includes(w) || fold(c.title).includes(w) || fold(c.location).includes(w)) s += 1
  }
  return s
}

export type SortKey = 'name' | 'recent' | 'added' | 'birthday' | 'company'
export function sortContacts(list: Contact[], key: SortKey, today = new Date()): Contact[] {
  const by: Record<SortKey, (a: Contact, b: Contact) => number> = {
    name: (a, b) => a.name.localeCompare(b.name),
    recent: (a, b) => (b.lastInteraction ?? '').localeCompare(a.lastInteraction ?? '') || a.name.localeCompare(b.name),
    added: (a, b) => b.createdAt.localeCompare(a.createdAt),
    birthday: (a, b) => (nextOccurrence(a.birthday, today)?.days ?? 9999) - (nextOccurrence(b.birthday, today)?.days ?? 9999) || a.name.localeCompare(b.name),
    company: (a, b) => (a.company || '\uffff').localeCompare(b.company || '\uffff') || a.name.localeCompare(b.name)
  }
  return [...list].sort(by[key])
}

// ---------------------------------------------------------------- import / export

const vEsc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([,;])/g, '\\$1')
const vUnesc = (s: string) => s.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1')

export function toVCard(cs: Contact[]): string {
  return cs
    .map((c) => {
      const L = ['BEGIN:VCARD', 'VERSION:3.0', `FN:${vEsc(c.name)}`, `N:${vEsc(c.name.split(' ').slice(-1)[0] ?? '')};${vEsc(c.name.split(' ').slice(0, -1).join(' '))};;;`]
      if (c.nickname) L.push(`NICKNAME:${vEsc(c.nickname)}`)
      if (c.birthday) L.push(`BDAY:${c.birthday}`)
      for (const p of c.phones) L.push(`TEL;TYPE=${(p.label || 'voice').toUpperCase().replace(/[^A-Z]/g, '')}:${p.value}`)
      for (const e of c.emails) L.push(`EMAIL;TYPE=${(e.label || 'internet').toUpperCase().replace(/[^A-Z]/g, '')}:${e.value}`)
      if (c.company) L.push(`ORG:${vEsc(c.company)}`)
      if (c.title) L.push(`TITLE:${vEsc(c.title)}`)
      if (c.address) L.push(`ADR;TYPE=HOME:;;${vEsc(c.address)};;;;`)
      for (const s of c.socials) L.push(`URL:${s.value}`)
      if (c.notes) L.push(`NOTE:${vEsc(c.notes)}`)
      const cats = [c.category, ...c.tags].filter(Boolean)
      if (cats.length) L.push(`CATEGORIES:${cats.map(vEsc).join(',')}`)
      if (c.photo.startsWith('data:image/jpeg;base64,')) L.push(`PHOTO;ENCODING=b;TYPE=JPEG:${c.photo.slice(23)}`)
      L.push('END:VCARD')
      return L.join('\r\n')
    })
    .join('\r\n')
}

export function parseVCard(text: string): ContactInput[] {
  const lines = text.replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '').split(/\r?\n/)
  const out: ContactInput[] = []
  let cur: ContactInput | null = null
  for (const line of lines) {
    const i = line.indexOf(':')
    if (i < 0) continue
    const head = line.slice(0, i)
    const val = line.slice(i + 1)
    const [nameRaw, ...params] = head.split(';')
    const key = nameRaw.replace(/^item\d+\./i, '').toUpperCase()
    const type = (params.find((p) => /^TYPE=/i.test(p))?.slice(5) ?? params.find((p) => !p.includes('='))) ?? ''
    const label = type.split(',')[0].toLowerCase().replace(/^(pref|internet|voice)$/, '') || ''
    if (key === 'BEGIN') cur = { name: '', phones: [], emails: [], socials: [], tags: [] }
    else if (key === 'END' && cur) {
      if (cur.name.trim()) out.push(cur)
      cur = null
    } else if (cur) {
      if (key === 'FN') cur.name = vUnesc(val).trim()
      else if (key === 'N' && !cur.name) cur.name = val.split(';').slice(0, 2).reverse().map(vUnesc).join(' ').trim()
      else if (key === 'NICKNAME') cur.nickname = vUnesc(val)
      else if (key === 'BDAY') {
        const b = val.trim().replace(/^(\d{4})(\d{2})(\d{2})/, '$1-$2-$3').replace(/^--(\d{2})(\d{2})/, '--$1-$2')
        const d = normDate(b.startsWith('--') ? b.slice(0, 7) : b.slice(0, 10)) || ''
        // Apple writes 1604 when the year is unknown.
        cur.birthday = d.startsWith('1604-') ? `--${d.slice(5)}` : d
      }
      else if (key === 'TEL') cur.phones!.push({ label: label || 'phone', value: val.trim() })
      else if (key === 'EMAIL') cur.emails!.push({ label: label || 'email', value: val.trim() })
      else if (key === 'ORG') cur.company = vUnesc(val.split(';')[0])
      else if (key === 'TITLE') cur.title = vUnesc(val)
      else if (key === 'ADR') cur.address = val.split(';').map(vUnesc).filter(Boolean).join(', ')
      else if (key === 'URL') cur.socials!.push({ label: 'link', value: val.trim() })
      else if (key === 'NOTE') cur.notes = vUnesc(val)
      else if (key === 'CATEGORIES') cur.tags = val.split(/(?<!\\),/).map(vUnesc).map((t) => t.trim()).filter(Boolean)
      else if (key === 'PHOTO' && /ENCODING=b/i.test(head) && /jpe?g/i.test(head)) cur.photo = `data:image/jpeg;base64,${val.trim()}`
    }
  }
  // A category among the CATEGORIES tags becomes the relationship category.
  for (const c of out) {
    const cat = c.tags?.find((t) => (CATEGORIES as readonly string[]).includes(t))
    if (cat) {
      c.category = cat
      c.tags = c.tags!.filter((t) => t !== cat)
    }
  }
  return out
}

const CSV_HEAD = ['Name', 'Nickname', 'Category', 'Company', 'Title', 'Birthday', 'Phones', 'Emails', 'Location', 'Address', 'Socials', 'Tags', 'Notes', 'Added']
const csvCell = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)
export function toCsv(cs: Contact[]): string {
  return [CSV_HEAD.join(','), ...cs.map((c) => [c.name, c.nickname, c.category, c.company, c.title, c.birthday, c.phones.map((p) => `${p.label}: ${p.value}`).join('; '), c.emails.map((p) => `${p.label}: ${p.value}`).join('; '), c.location, c.address, c.socials.map((s) => s.value).join('; '), c.tags.join('; '), c.notes, c.createdAt.slice(0, 10)].map(csvCell).join(','))].join('\n')
}

/** CSV rows (header row first) → contacts. Recognises common column names from Google/Outlook/iCloud exports. */
export function fromCsvRows(rows: string[][]): ContactInput[] {
  if (rows.length < 2) return []
  const head = rows[0].map((h) => h.trim().toLowerCase())
  const col = (...names: RegExp[]) => head.findIndex((h) => names.some((n) => n.test(h)))
  const iName = col(/^name$/, /^full name$/, /^display name$/)
  const iFirst = col(/^first name$/, /^given name$/)
  const iLast = col(/^last name$/, /^family name$/)
  const at = (r: string[], i: number) => (i >= 0 ? (r[i] ?? '').trim() : '')
  const all = (r: string[], re: RegExp) => head.map((h, i) => (re.test(h) ? at(r, i) : '')).filter(Boolean)
  const split = (s: string) => s.split(/;|:::/).map((x) => x.replace(/^[^:]{1,20}:\s*/, '').trim()).filter(Boolean)
  return rows.slice(1).flatMap((r) => {
    const name = at(r, iName) || [at(r, iFirst), at(r, iLast)].filter(Boolean).join(' ')
    if (!name) return []
    const category = at(r, col(/^category$/, /^relationship$/))
    return [
      {
        name,
        nickname: at(r, col(/^nickname$/)),
        category: category || undefined,
        company: at(r, col(/^company$/, /^organization( 1 -)? name$/, /^organi[sz]ation$/)),
        title: at(r, col(/^title$/, /^job title$/, /^organization( 1 -)? title$/)),
        birthday: normDate(at(r, col(/^birthday$/))) || '',
        phones: all(r, /phone.*(value)?$|^phones?$|mobile/).flatMap(split).map((v) => ({ label: 'phone', value: v })),
        emails: all(r, /e-?mail.*(value|address)?$|^emails?$/).flatMap(split).filter((v) => v.includes('@')).map((v) => ({ label: 'email', value: v })),
        location: at(r, col(/^location$/, /^city$/)),
        address: at(r, col(/^address$/, /address.*formatted/, /^home address$/)),
        socials: split(at(r, col(/^socials?$/, /^website/))).map((v) => ({ label: 'link', value: v })),
        tags: split(at(r, col(/^tags$/, /^labels$/, /^group membership$/))).filter((t) => !/^\*/.test(t)),
        notes: at(r, col(/^notes?$/))
      }
    ]
  })
}

// ---------------------------------------------------------------- views

export interface ContactDetail {
  contact: Contact
  interactions: Interaction[]
  upcoming: UpcomingDate[]
  connections: { id: number; name: string; photo: string; reason: string }[]
  memories: string[]
  followUp: FollowUp | null
}

export interface ContactsDashboard {
  total: number
  personal: number
  professional: number
  favorites: number
  byCategory: { category: string; count: number }[]
  upcoming: UpcomingDate[]
  recentlyAdded: Contact[]
  recentInteractions: (Interaction & { name: string; photo: string })[]
  followUps: FollowUp[]
  reminders: { text: string; contactId: number; when: string }[]
  companies: { company: string; count: number; people: { id: number; name: string }[] }[]
}

export interface ImportPreviewRow {
  contact: ContactInput
  duplicateOf: { id: number; name: string } | null
  error: string | null
}

export interface Extraction {
  suggestions: { field: 'birthday' | 'company' | 'title' | 'location' | 'phone' | 'email' | 'tag' | 'date'; value: string; label?: string; evidence: string }[]
  facts: { text: string; evidence: string }[]
  ai: boolean
}
