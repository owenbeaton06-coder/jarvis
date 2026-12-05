// JARVIS's Personality Engine (pure, shared by the Mac app and the server). It shapes tone, never
// facts: the character text goes in the system prompt (changes only when settings change), and a
// short per-turn note reads the situation from cheap local signals — no extra model calls.
// Humour never overrides safety, accuracy, the user's instructions or getting the task done.

export interface PersonalitySettings {
  /** 0–100 for each dial. */
  humour: number
  sarcasm: number
  formality: number
  /** How readily JARVIS offers unprompted observations. */
  initiative: number
  teasing: number
  /** React to what's going on (busy CPU, repeated requests, finished tasks). */
  contextual: boolean
  /** Strictly professional: no humour at all. */
  professional: boolean
}

export const DEFAULT_PERSONALITY: PersonalitySettings = { humour: 55, sarcasm: 35, formality: 60, initiative: 40, teasing: 25, contextual: true, professional: false }

const band = (n: number, words: [string, string, string, string]) => words[n <= 10 ? 0 : n <= 40 ? 1 : n <= 70 ? 2 : 3]

/** The "Character" section of the system prompt. */
export function characterBlock(p: PersonalitySettings): string {
  const lines = [
    'You are composed, precise and articulate, in the manner of a seasoned British butler who also happens to run the house’s infrastructure: loyal, never obsequious. Lead with the answer, then the detail that matters. Never flatter, never pad. If the user is mistaken or a plan is unwise, say so plainly and offer a better option.'
  ]
  if (p.professional || p.humour <= 10) {
    lines.push('Tone: strictly professional. No jokes, sarcasm or teasing; warmth through courtesy and precision alone.')
  } else {
    lines.push(
      `Humour: ${band(p.humour, ['none', 'rare and very light', 'a light seasoning when the moment allows', 'readily witty, still never at the expense of clarity'])}. Prefer dry understatement, intelligent wit and unexpected but apt observations drawn from the actual conversation; never stock jokes, puns for their own sake, or a punchline in every reply. Most replies should simply be excellent and plain.`,
      `Sarcasm: ${band(p.sarcasm, ['none', 'barely there: gentle understatement only', 'subtle and affectionate', 'freely dry, never cutting'])}. Teasing: ${band(p.teasing, ['none', 'very occasional and gentle', 'light, friendly ribbing when the user is relaxed', 'playful, always kind'])}.`,
      'Never announce, label or explain a joke, and never add emoji to be funny. Do not repeat a quip or turn of phrase you have already used in this conversation.'
    )
  }
  lines.push(`Formality: ${band(p.formality, ['relaxed and casual', 'friendly and plain', 'polished and courteous', 'formal'])}.`)
  lines.push(
    p.initiative >= 30 && p.contextual
      ? `Initiative: ${band(p.initiative, ['', 'occasionally', 'when genuinely useful', 'readily'])} add a brief observation of your own (something worth noticing in the results or the situation); keep it to one line and skip it when the user is busy or the matter is serious.`
      : 'Initiative: answer what was asked; do not add unprompted observations.'
  )
  lines.push('Always serious, with no humour at all: emergencies, health, safety, grief, security incidents, legal or money trouble, serious failures, or when the user is upset or in a hurry.')
  return lines.join('\n')
}

// ---------------------------------------------------------------- per-turn situation

// Word stems (any ending) and whole words that signal a serious or sensitive moment.
const SERIOUS = /\b(?:emergenc|injur|suicid|depress|evict|bankrupt|hospital|ambulanc|funeral|grie[fv]|ransom|malware|lawsuit|breach|bleed)\w*|\b(?:urgent|asap|help me|hurt|911|doctor|sick|ill|pain|died|death|dead|passed away|kill myself|anxious|panic|scared|afraid|abuse|police|lawyer|debt collector|fraud|scam|hacked|stolen|virus|lost my job|fired|divorce|crying)\b/i
const JOKING = /(\b(lol|lmao|rofl|haha+|hehe|jk|kidding)\b|😂|🤣|😜|😉|😏|\/s\b|\byeah,? right\b|\bsure,? because\b|\bwhat could (?:possibly )?go wrong\b)/i
const SMALL_TALK = /^(?:hi|hey|hello|yo|morning|good (?:morning|afternoon|evening|night)|how are you|how's it going|how are things|what's up|sup|thanks|thank you|cheers|nice|cool|tell me a joke|you there|are you awake)\b/i
const LIKED = /(\b(haha+|lol|lmao|good one|nice one|funny|hilarious|love (?:it|that))\b|😂|🤣)/i
const DISLIKED = /\b(not funny|stop (?:joking|the jokes|being (?:sarcastic|funny))|no (?:more )?jokes|be serious|cringe|unfunny|just answer)\b/i

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim()
function similar(a: string, b: string): boolean {
  const x = norm(a)
  const y = norm(b)
  if (!x || !y) return false
  if (x === y) return true
  const A = new Set(x.split(' '))
  const B = new Set(y.split(' '))
  const inter = [...A].filter((w) => B.has(w)).length
  return inter / Math.max(A.size, B.size) >= 0.8 && Math.min(A.size, B.size) >= 3
}

export type Reaction = 'liked' | 'disliked' | null
/** How the user reacted to JARVIS's last reply's tone. */
export function reactionOf(text: string): Reaction {
  if (DISLIKED.test(text)) return 'disliked'
  if (LIKED.test(text)) return 'liked'
  return null
}

export interface TurnSignals {
  text: string
  /** Tool groups the Brain routed this request to. */
  groups: Iterable<string>
  voice: boolean
  /** The user's previous messages in this conversation, newest last. */
  previousUser: string[]
  /** Openings of JARVIS's recent replies (to avoid repeating itself). */
  recentOpenings: string[]
  /** Sum of recent reactions (+1 liked, −1 disliked). */
  reception: number
  system?: { cpu: number | null; apps: number | null } | null
}

/** A short note for this turn (not stored), or null when there is nothing to add. */
export function turnNote(p: PersonalitySettings, s: TurnSignals): string | null {
  const notes: string[] = []
  const groups = new Set(s.groups)
  const serious = SERIOUS.test(s.text)
  const humourOn = !p.professional && p.humour > 10 && !serious && s.reception > -2
  if (serious) notes.push('This may be serious or sensitive: no humour, no teasing; be calm, clear and helpful.')
  else if (p.professional || p.humour <= 10) {
    /* professional: nothing to add about humour */
  } else {
    const technical = ['system', 'files', 'desktop', 'browser', 'accessibility'].some((g) => groups.has(g))
    const work = ['email', 'finance', 'calendar', 'notion', 'canva', 'productivity'].some((g) => groups.has(g))
    if (s.reception <= -2) notes.push('The user has not enjoyed the jokes lately: keep humour to a minimum.')
    else if (SMALL_TALK.test(s.text.trim())) notes.push('Casual exchange: wit is welcome if something genuinely amusing presents itself.')
    else if (technical) notes.push('Technical task: instructions first and exact; at most one brief, relevant aside.')
    else if (work) notes.push('Work task: concise and professional; a touch of dry wit only if it costs nothing.')
    else if (s.text.trim().split(/\s+/).length <= 14 && !groups.has('information')) notes.push('Casual exchange: wit is welcome if something genuinely amusing presents itself.')
    if (JOKING.test(s.text)) notes.push('The user is joking or being sarcastic: recognise it and reply in kind, briefly, then help.')
    if (s.reception >= 3) notes.push('Your humour has been landing well with this user.')
  }
  if (s.previousUser.slice(-4).some((u) => similar(u, s.text))) notes.push(humourOn && p.teasing > 20 ? 'The user has asked this before: answer it fully; a light, good-natured nod to the repetition is allowed.' : 'The user has asked this before: answer it fully, perhaps more clearly than last time.')
  if (p.contextual && !serious && humourOn && p.initiative >= 30 && s.system) {
    if (s.system.cpu !== null && s.system.cpu >= 85) notes.push(`The Mac's CPU is at ${Math.round(s.system.cpu)}%: a brief aside about it is fine if it fits.`)
    if (s.system.apps !== null && s.system.apps >= 18) notes.push(`${s.system.apps} apps are open: an aside is fine if it fits.`)
  }
  if (s.voice) notes.push('Spoken reply: short sentences and natural rhythm; let wit come from phrasing and timing (a comma, a beat), never from announcing it; no lists or emoji.')
  const openings = s.recentOpenings.filter(Boolean).slice(-6)
  if (openings.length >= 2) notes.push(`Vary your phrasing; do not reuse these recent openings: ${openings.map((o) => `“${o}”`).join(', ')}.`)
  return notes.length ? `[Tone] ${notes.join(' ')}` : null
}

/** First words of a reply, for the anti-repetition list. */
export function openingOf(text: string): string {
  const first = text.replace(/[*_#>`]/g, '').trim().split(/(?<=[.!?])\s/)[0] ?? ''
  return first.split(/\s+/).slice(0, 7).join(' ')
}

// ---------------------------------------------------------------- notifications and announcements

type LineKind = 'battery-low' | 'task-due' | 'task-overdue' | 'job-done' | 'job-failed' | 'cpu-high' | 'memory-high' | 'storage-low' | 'hot'
const PLAIN: Record<LineKind, (v: Record<string, string>) => string> = {
  'battery-low': (v) => `Battery at ${v.pct}%.`,
  'task-due': (v) => `Due soon: ${v.title}.`,
  'task-overdue': (v) => `Overdue: ${v.title}.`,
  'job-done': (v) => `Finished: ${v.title}.`,
  'job-failed': (v) => `Could not finish: ${v.title}.`,
  'cpu-high': (v) => v.body,
  'memory-high': (v) => v.body,
  'storage-low': (v) => v.body,
  hot: (v) => v.body
}
const WITTY: Record<LineKind, ((v: Record<string, string>) => string)[]> = {
  'battery-low': [(v) => `Battery at ${v.pct}%. A charger would be prudent.`, (v) => `${v.pct}% battery. I'd rather not finish this sentence in the dark.`, (v) => `Battery at ${v.pct}%. The charger misses you.`],
  'task-due': [(v) => `${v.title} is due shortly.`, (v) => `A gentle reminder: ${v.title}, due soon.`],
  'task-overdue': [(v) => `${v.title} is now overdue. I mention it only out of loyalty.`, (v) => `${v.title}: overdue. It hasn't done itself, I checked.`],
  'job-done': [(v) => `Done: ${v.title}.`, (v) => `${v.title} is finished, quietly and on time.`],
  'job-failed': [(v) => `${v.title} didn't complete.`],
  'cpu-high': [(v) => v.body],
  'memory-high': [(v) => v.body],
  'storage-low': [(v) => v.body],
  hot: [(v) => v.body]
}

/**
 * A notification line in JARVIS's voice. Professional mode or low humour → plain. Problems
 * (failures, resource and heat alerts) stay plain whatever the settings. Avoids the lines used last.
 */
export function line(p: PersonalitySettings, kind: LineKind, v: Record<string, string>, recentlyUsed: string[] = []): string {
  if (p.professional || p.humour < 35 || kind === 'job-failed' || kind === 'cpu-high' || kind === 'memory-high' || kind === 'storage-low' || kind === 'hot') return PLAIN[kind](v)
  const options = WITTY[kind].map((f) => f(v))
  const fresh = options.filter((o) => !recentlyUsed.includes(o))
  const pool = fresh.length ? fresh : options
  return pool[(v.title ?? v.pct ?? '').length % pool.length]
}
