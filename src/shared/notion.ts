// NOTION INTELLIGENCE: shapes and pure rules (what kind of thing a page is, what a question asks for).
// Nothing here talks to Notion.

export const ROLES = ['project', 'task', 'goal', 'contact', 'book', 'idea', 'note', 'event', 'other'] as const
export type NotionRole = (typeof ROLES)[number]
export const ROLE_LABEL: Record<NotionRole, string> = { project: 'Projects', task: 'Tasks', goal: 'Goals', contact: 'Contacts', book: 'Books', idea: 'Ideas', note: 'Notes', event: 'Events', other: 'Other pages' }

/** One property value, readable, with the ids of the pages it points to. */
export interface NotionProp { name: string; type: string; text: string; ids?: string[]; people?: string[]; start?: string; end?: string | null; checked?: boolean; more?: boolean; unsupported?: boolean }
export interface NotionSchemaProp { name: string; type: string; options?: string[]; /** Status options Notion itself groups as complete / not started. */ complete?: string[]; todo?: string[]; relatesTo?: string }
export interface NotionTodo { text: string; done: boolean }

/** ok = read in full. partial = some content could not be read (say what). pending = listed, not read yet. */
export type NotionReadState = 'ok' | 'partial' | 'pending' | 'error'
export interface NotionItem {
  id: string
  object: 'page' | 'database'
  title: string
  url: string
  parent: string | null
  parentTitle: string | null
  created: string | null
  edited: string
  readAt: string | null
  role: NotionRole
  state: NotionReadState
  note: string | null
  sensitive: string[]
  status: string | null
  done: boolean | null
  due: string | null
  dueName: string | null
  priority: string | null
}
export interface NotionHit { item: NotionItem; score: number; reasons: string[]; passage: string | null }
export interface NotionFilters { object?: 'page' | 'database'; role?: NotionRole; database?: string; editedFrom?: string; open?: boolean }
export interface NotionSearchResult { hits: NotionHit[]; total: number; next: number | null; semantic: boolean; live: 'used' | 'offline' | 'not-connected'; note: string | null }

/** `n` numbers point into `sources`; a fact always has one. */
export interface NotionFact { text: string; detail: string | null; n: number }
export interface NotionConclusion { text: string; by: string; sources: number[] }
export interface NotionSource { n: number; item: NotionItem; passage: string | null }
export type NotionIntent = 'projects' | 'tasks' | 'goals' | 'ideas' | 'connections' | 'prioritise' | 'related' | 'books' | 'contacts' | 'question'
export interface NotionAnswer { question: string; intent: NotionIntent; facts: NotionFact[]; conclusions: NotionConclusion[]; sources: NotionSource[]; notes: string[]; more: number }

export type NotionLinkKind = 'relation' | 'child' | 'link' | 'mention' | 'person' | 'tag' | 'similar'
export const NOTION_LINK_LABEL: Record<NotionLinkKind, string> = { relation: 'Relation in Notion', child: 'Inside', link: 'Links to it', mention: 'Names it', person: 'Same person', tag: 'Same tags', similar: 'Similar text' }
/** Stated in Notion, or worked out by JARVIS? */
export const STATED: NotionLinkKind[] = ['relation', 'child', 'link']
export interface NotionLink { a: NotionItem; b: NotionItem; kind: NotionLinkKind; why: string; strength: number }

export interface NotionPageView { item: NotionItem; props: NotionProp[]; text: string; live: boolean; blocks: number; truncated: boolean; unsupported: { type: string; n: number }[]; unreadable: string[]; children: { id: string; title: string; object: 'page' | 'database' }[]; links: NotionLink[]; todos: NotionTodo[] }
export interface NotionDatabase { item: NotionItem; entries: number; schema: NotionSchemaProp[]; incomplete: string | null }
export interface NotionRow { item: NotionItem; props: NotionProp[] }
export interface NotionEvent { id: number; at: string; kind: 'new' | 'updated' | 'removed' | 'trashed'; page: string; title: string; url: string }

export interface NotionSettings {
  /** Minutes between checks for changes; 0 = only when asked. */
  every: number
  /** Keep page text on this Mac so search works on contents, not only titles. */
  keepText: boolean
  /** Off = every write to Notion is refused, whatever asks. */
  allowWrites: boolean
}
export const NOTION_DEFAULTS: NotionSettings = { every: 10, keepText: true, allowWrites: false }

export interface NotionProgress { running: boolean; phase: 'idle' | 'listing' | 'databases' | 'reading' | 'removed' | 'linking'; done: number; total: number; current: string | null; lastError: string | null }
export interface NotionOverview {
  connected: boolean
  tokenFrom: 'keychain' | 'environment' | 'none'
  workspace: string | null
  bot: string | null
  pages: number
  databases: number
  entries: number
  lastSync: string | null
  lastFull: string | null
  progress: NotionProgress
  readable: { ok: number; partial: number; pending: number; error: number }
  roles: { role: NotionRole; n: number }[]
  recent: { item: NotionItem; at: string }[]
  edited: NotionItem[]
  events: NotionEvent[]
  settings: NotionSettings
  ai: { ready: boolean; label: string }
}
export interface NotionCheck { name: string; ok: boolean | null; detail: string }
export interface NotionDiagnostics { at: string; checks: NotionCheck[]; unsupported: { type: string; n: number; pages: number }[]; problems: NotionItem[]; requests: { sent: number; waited: number; retried: number } }
export interface NotionMemoryIdea { id: string; text: string; item: NotionItem }

// ---------------------------------------------------------------- what kind of thing is it?

const ROLE_WORDS: [NotionRole, RegExp][] = [
  ['task', /\b(tasks?|to-?dos?|action items?|backlog|sprints?|chores?|assignments?|homework)\b/i],
  ['project', /\bprojects?\b/i],
  ['goal', /\b(goals?|objectives?|okrs?|resolutions?|milestones?)\b/i],
  ['contact', /\b(contacts?|people|crm|clients?|customers?|address book)\b/i],
  ['book', /\b(books?|reading (?:list|log)|library|book log)\b/i],
  ['idea', /\b(ideas?|brainstorm(?:s|ing)?|inspiration)\b/i],
  ['note', /\b(notes?|journal|diary|wiki|docs?)\b/i],
  ['event', /\b(events?|calendar|meetings?|appointments?)\b/i]
]
const roleOfName = (s: string): NotionRole | null => ROLE_WORDS.find(([, re]) => re.test(s))?.[0] ?? null
/** A database's name decides; its columns decide only when the name says nothing. */
export function databaseRole(title: string, schema: NotionSchemaProp[]): NotionRole {
  const byName = roleOfName(title)
  if (byName) return byName
  const has = (re: RegExp, type?: string) => schema.some((p) => re.test(p.name) && (!type || p.type === type))
  if (has(/\b(author|isbn|pages read)\b/i)) return 'book'
  if (schema.some((p) => p.type === 'email' || p.type === 'phone_number')) return 'contact'
  if (schema.some((p) => p.type === 'status') && schema.some((p) => p.type === 'date')) return 'task'
  return 'other'
}
/** A page on its own: only a title that plainly says so counts. */
export const pageRole = (title: string): NotionRole => (title.length <= 60 ? roleOfName(title) : null) ?? 'other'

const DONE = /^(done|complete[d]?|finished|shipped|closed|archived|cancel+ed|read|achieved|won't do|launched)$/i
const DUE = /\b(due|deadline|target|finish|end|by when|when)\b/i
const PRIORITY = /\b(priority|importance|urgency)\b/i

/** The few facts JARVIS needs from an entry, taken only from its own properties. */
export function rowFacts(props: NotionProp[], schema: NotionSchemaProp[]): Pick<NotionItem, 'status' | 'done' | 'due' | 'dueName' | 'priority'> {
  const st = props.find((p) => p.type === 'status') ?? props.find((p) => p.type === 'select' && /\b(status|stage|state|progress)\b/i.test(p.name))
  const status = st?.text || null
  const box = props.find((p) => p.type === 'checkbox' && /\b(done|completed?|finished|checked)\b/i.test(p.name))
  const groups = schema.find((s) => s.name === st?.name)
  let done: boolean | null = null
  if (status) done = groups?.complete?.length ? groups.complete.includes(status) : DONE.test(status)
  if (box) done = done === true || !!box.checked
  const dates = props.filter((p) => p.type === 'date')
  const due = dates.find((p) => DUE.test(p.name)) ?? (dates.length === 1 && !/\b(created|start|added|logged|born|birthday)\b/i.test(dates[0].name) ? dates[0] : undefined)
  const pr = props.find((p) => PRIORITY.test(p.name) && p.text)
  return { status, done, due: due ? (due.end ?? due.start ?? null) : null, dueName: due?.start ? due.name : null, priority: pr?.text ?? null }
}
export const priorityRank = (p: string | null): number => (!p ? 0 : /\b(urgent|critical|highest|p0|asap)\b|🔥/i.test(p) ? 3 : /\b(high|p1|important|1)\b/i.test(p) ? 2 : /\b(medium|normal|p2|2)\b/i.test(p) ? 1 : 0)

// ---------------------------------------------------------------- what is being asked?

const topicAfter = (q: string): string => (q.match(/\b(?:related to|about|regarding|on|for|connected (?:to|with))\s+(.+?)[?.!]*$/i)?.[1] ?? '').replace(/\bin (?:my )?notion\b/i, '').trim()
export function understand(question: string): { intent: NotionIntent; topic: string } {
  const q = question.trim()
  const topic = topicAfter(q)
  if (/\b(prioriti[sz]e|priorit(?:y|ies)|focus on|most important|what should i (?:do|work on))\b/i.test(q)) return { intent: 'prioritise', topic: '' }
  if (/\b(connections?|links?|relationships?|overlaps?|in common|how (?:do|are) .*(?:connect|relate))\b/i.test(q)) return { intent: 'connections', topic: '' }
  if (/\b(everything|anything|all (?:the )?(?:pages|notes|information))\b.*\b(about|related|regarding|on|for)\b/i.test(q) && topic) return { intent: 'related', topic }
  // “What tasks are left for the website?” keeps its topic; “tasks” alone lists them all.
  const about = /\b(?:about|for|related to|regarding)\s/i.test(q) && !/\b(?:for|about) (?:me|today|now|this week|you)\b/i.test(q) ? topic : ''
  if (/\b(tasks?|to-?dos?|outstanding|overdue)\b/i.test(q)) return { intent: 'tasks', topic: about }
  if (/\bgoals?|objectives?\b/i.test(q)) return { intent: 'goals', topic: about }
  if (/\bideas?\b/i.test(q)) return { intent: 'ideas', topic: about }
  if (/\b(?:books?|reading list)\b/i.test(q)) return { intent: 'books', topic: about }
  if (/\bcontacts?\b/i.test(q)) return { intent: 'contacts', topic: about }
  if (/\bprojects\b|\bprojects? .*(?:working on|active|current)/i.test(q)) return { intent: 'projects', topic: about }
  return { intent: 'question', topic: q }
}

/** AI text keeps only the numbers that point at a real source; a paragraph citing none is marked. */
export function checkCitations(text: string, max: number): NotionConclusion[] {
  return text
    .split(/\n+/)
    .map((l) => l.replace(/^\s*(?:[-•*]|#{1,4})\s*/, '').replace(/\*\*/g, '').trim())
    .filter((l) => l.length > 3)
    .map((l) => {
      const sources: number[] = []
      const t = l.replace(/\[(\d+(?:\s*,\s*\d+)*)\]/g, (_, g: string) => {
        const ok = g.split(',').map(Number).filter((n) => n >= 1 && n <= max)
        sources.push(...ok)
        return ok.length ? `[${ok.join(', ')}]` : ''
      })
      return { text: t.replace(/\s+([.,;])/g, '$1').trim(), by: '', sources: [...new Set(sources)] }
    })
}
