// Understanding typed commands without the AI: fast, free, works offline, and always says what it understood.
// Whatever this does not recognise is offered to JARVIS's normal conversation instead of being guessed at.

export const KINDS = ['task', 'note', 'memory', 'project', 'contact', 'document', 'report', 'research', 'conversation', 'notion', 'graph', 'workflow', 'agent'] as const
export type Kind = (typeof KINDS)[number]
export const KIND_LABEL: Record<Kind, string> = { task: 'Task', note: 'Note', memory: 'Memory', project: 'Project', contact: 'Contact', document: 'File', report: 'Report', research: 'Research', conversation: 'Conversation', notion: 'Notion', graph: 'Knowledge Graph', workflow: 'Workflow', agent: 'Agent' }
export interface Hit { kind: Kind; id: string; title: string; sub: string; at: string | null; /** Where it opens. */ open: Target }
export type Target = { view: string; focus?: string } | { deck: string } | { universe: string } | { workspace: string; focus?: string } | { url: string }

export type Intent =
  | { do: 'find'; what: string; kinds: Kind[] | null; latest: boolean }
  | { do: 'related'; to: string }
  | { do: 'priorities' }
  | { do: 'failures' }
  | { do: 'performance' }
  | { do: 'security' }
  | { do: 'agents' }
  | { do: 'timeline'; day: 'today' | 'yesterday' | 'week' }
  | { do: 'task'; title: string; fromContext: boolean; due: string | null; priority: 'high' | null }
  | { do: 'note'; text: string }
  | { do: 'remember'; text: string }
  | { do: 'run'; workflow: string }
  | { do: 'open'; what: string }
  | { do: 'ask'; text: string }

const KIND_WORDS: [RegExp, Kind[]][] = [
  [/\b(research|stud(?:y|ies)|papers?)\b/, ['research', 'report']], [/\breports?\b/, ['report', 'research']], [/\b(documents?|files?|pdfs?|spreadsheets?|slides?)\b/, ['document', 'notion']],
  [/\b(tasks?|to-?dos?)\b/, ['task']], [/\bnotes?\b/, ['note']], [/\b(memor(?:y|ies))\b/, ['memory']], [/\bprojects?\b/, ['project']], [/\b(contacts?|people|person)\b/, ['contact']],
  [/\b(conversations?|chats?)\b/, ['conversation']], [/\bnotion( pages?)?\b/, ['notion']], [/\b(workflows?|automations?)\b/, ['workflow']], [/\bagents?\b/, ['agent']]
]
const FILLER = /\b(my|the|all|any|some|latest|newest|most recent|recent|last|about|for|on|of|related to|connected to|that mention|mentioning|named|called|please)\b/g
const clean = (s: string) => s.replace(/\s+/g, ' ').trim()

/** "tomorrow", "friday", "in 3 days" at the end of a sentence → a date at 9:00. */
export function dueIn(text: string, now = new Date()): { text: string; due: string | null } {
  const at = (days: number) => { const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, 9); return d.toISOString() }
  let m = /\s*\b(?:by|for|due|on)?\s*(today|tomorrow|tonight)$/i.exec(text)
  if (m) return { text: text.slice(0, m.index), due: /tomorrow/i.test(m[1]) ? at(1) : (() => { const d = new Date(now); d.setHours(20, 0, 0, 0); return d.toISOString() })() }
  m = /\s*\bin (\d{1,3}) (day|week)s?$/i.exec(text)
  if (m) return { text: text.slice(0, m.index), due: at(Number(m[1]) * (/week/i.test(m[2]) ? 7 : 1)) }
  const days = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
  m = new RegExp(`\\s*\\b(?:by|on|for|due|next)\\s+(?:next\\s+)?(${days.join('|')})$`, 'i').exec(text)
  if (m) { const d = (days.indexOf(m[1].toLowerCase()) - now.getDay() + 7) % 7 || 7; return { text: text.slice(0, m.index), due: at(d) } }
  return { text, due: null }
}

export function parseIntent(raw: string): Intent {
  const text = clean(raw.replace(/^(hey |ok )?jarvis[,:]?\s*/i, '').replace(/[?.!]+$/, ''))
  const t = text.toLowerCase()
  let m: RegExpExecArray | null
  if (/\b(automations?|workflows?|jobs?)\b.*\b(fail(ed|ing|ures?)?|broken|errors?|wrong)\b|\b(fail(ed|ing)|broken)\b.*\b(automations?|workflows?|jobs?)\b/.test(t)) return { do: 'failures' }
  if (/^(create|add|make|new) (a )?(high[- ]priority |urgent |important )?(task|to-?do)\b/.test(t)) {
    const rest = clean(text.replace(/^(create|add|make|new) (a )?(high[- ]priority |urgent |important )?(task|to-?do)\s*:?\s*(to |for |called |named )?/i, ''))
    const fromContext = !rest || /^(from |about )?(this|that|it)( \w+)?$/i.test(rest)
    const d = dueIn(rest)
    return { do: 'task', title: fromContext ? '' : clean(d.text), fromContext, due: fromContext ? null : d.due, priority: /high[- ]priority|urgent|important/.test(t.slice(0, 40)) ? 'high' : null }
  }
  if ((m = /^remind me to (.+)$/i.exec(text))) { const d = dueIn(m[1]); return { do: 'task', title: clean(d.text), fromContext: false, due: d.due, priority: null } }
  if ((m = /^(?:write|add|make|take|create|new) (?:a )?note\s*:?\s*(?:that |about )?(.+)$/i.exec(text))) return { do: 'note', text: clean(m[1]) }
  if ((m = /^remember (?:that )?(.+)$/i.exec(text))) return { do: 'remember', text: clean(m[1]) }
  if ((m = /^(?:run|start|trigger) (?:the |my )?(?:workflow |automation )?(.+?)(?: workflow| automation)?$/i.exec(text)) && /\b(workflow|automation)\b/i.test(text)) return { do: 'run', workflow: clean(m[1]) }
  if (/\b(everything|anything|what|things?|who)\b.*\b(connected|related|linked)\b.*\bto\b/.test(t) && (m = /\b(?:connected|related|linked) to (?:this |the |my )?(.+)$/i.exec(text))) return { do: 'related', to: clean(m[1].replace(/^(contact|project|document|person)$/i, '')) }
  if (/\b(priorit|what should i (do|work on)|upcoming (tasks|deadlines)|what('| i)?s (due|next)|my day)\b|priorities/.test(t) && !/^(create|add)/.test(t)) return { do: 'priorities' }
  if (/\b(system|mac|computer|cpu|memory usage|ram|battery|disk)\b.*\b(performance|status|usage|health|slow|doing)\b|^(system )?performance$|\bwhy is (my|the) (mac|computer) (slow|hot)\b/.test(t)) return { do: 'performance' }
  if (/\b(how secure|security (score|status|check)|am i (safe|hacked))\b/.test(t)) return { do: 'security' }
  if (/\b(what are|which|show).*\bagents?\b.*\b(doing|working|active|busy|running)?\b|\bactive agents\b/.test(t)) return { do: 'agents' }
  if ((m = /\bwhat (?:happened|changed|did (?:i|you|jarvis) do)\b.*?(today|yesterday|this week|last week)?$/i.exec(t)) || (m = /^(?:show )?(?:my )?(?:activity|timeline)(?: (?:for|from))? ?(today|yesterday|this week)?$/i.exec(t))) return { do: 'timeline', day: /yesterday/.test(m[1] ?? '') ? 'yesterday' : /week/.test(m[1] ?? '') ? 'week' : 'today' }
  if ((m = /^(?:open|go to|launch|take me to) (?:the |my )?(.+)$/i.exec(text))) return { do: 'open', what: clean(m[1]) }
  if ((m = /^(?:find|search(?: for)?|look for|show(?: me)?|where (?:is|are)|list|get)\s+(.+)$/i.exec(text))) {
    const q = m[1].toLowerCase()
    const latest = /\b(latest|newest|most recent|recent|last)\b/.test(q)
    const k = KIND_WORDS.find(([re]) => re.test(q))
    let what = k ? q.replace(k[0], ' ') : q
    what = clean(what.replace(FILLER, ' '))
    return { do: 'find', what, kinds: k?.[1] ?? null, latest }
  }
  return { do: 'ask', text: raw.trim() }
}

export const SUGGESTIONS: { text: string; views?: string[] }[] = [
  { text: 'Summarize my upcoming priorities' }, { text: 'Check whether any automations have failed' }, { text: 'What happened today' }, { text: 'Show my system performance', views: ['system', 'anomaly'] },
  { text: 'Find my latest research', views: ['research', 'science'] }, { text: 'How secure am I', views: ['security', 'anomaly'] }, { text: 'Show active agents', views: ['workforce'] },
  { text: 'Create a task from this' , views: ['research', 'knowledge', 'science', 'files', 'notion', 'contacts'] }, { text: 'Find my recent documents', views: ['files', 'documents'] }
]
/** Suggestions for where you are first, then the general ones. */
export const suggestFor = (view: string | null, hasSubject: boolean): string[] => [...SUGGESTIONS.filter((s) => view && s.views?.includes(view) && (hasSubject || !/from this/.test(s.text))), ...SUGGESTIONS.filter((s) => !s.views)].map((s) => s.text).slice(0, 5)

// ---------------- what a command answers with ----------------

export interface Here { view: string | null; subject?: { title: string; kind?: string } | null }
export type Reply =
  | { kind: 'hits'; title: string; hits: Hit[]; note?: string }
  | { kind: 'text'; title: string; lines: string[]; open?: Target }
  | { kind: 'timeline'; title: string; entries: import('./timeline').Entry[] }
  | { kind: 'confirm'; id: string; title: string; detail: string; button: string }
  | { kind: 'open'; what: string }
  | { kind: 'ask'; text: string; why: string }
/** What is relevant where you are, and why each item was chosen. */
export interface Context { query: string; memories: { id: number; text: string; source: string; created: string; verified: boolean; confidence: number; why: string }[]; facts: { id: number; name: string; type: string; trust: string; why: string }[]; tasks: { id: number; title: string; due: string | null }[]; recent: import('./timeline').Entry[] }
