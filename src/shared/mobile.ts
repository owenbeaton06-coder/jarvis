// Shared by the phone app, the server and the Mac: push notification categories and the Mac link.
import { z } from 'zod'

// ---------------- notifications ----------------
export const PUSH_CATEGORIES = ['alerts', 'automations', 'reminders', 'system', 'intelligence', 'replies'] as const
export type PushCategory = (typeof PUSH_CATEGORIES)[number]
export const PUSH_INFO: Record<PushCategory, { label: string; hint: string }> = {
  alerts: { label: 'Important alerts', hint: 'Anything JARVIS marks as needing you' },
  automations: { label: 'Automations', hint: 'Background jobs and missions that finish or fail' },
  reminders: { label: 'Reminders', hint: 'Tasks and deadlines that are due' },
  system: { label: 'System warnings', hint: 'Battery, storage, sync and connection problems' },
  intelligence: { label: 'Intelligence updates', hint: 'Markets, hockey, research and discoveries' },
  replies: { label: 'Replies while you’re away', hint: 'When an answer finishes after you leave the app' }
}
export const DEFAULT_PUSH: PushCategory[] = ['alerts', 'automations', 'reminders', 'system', 'replies']
/** The category of a JARVIS notification, from its kind. */
export function pushCategory(kind: string): PushCategory {
  if (/task|remind|deadline|goal|habit|performance|calendar|event/.test(kind)) return 'reminders'
  if (/job|automation|mission|workforce|workflow|agent|briefing|studio|render/.test(kind)) return 'automations'
  if (/battery|system|monitor|storage|sync|thermal|server|provider|voice/.test(kind)) return 'system'
  if (/market|tickr|trad|finance|hockey|research|science|discover|knowledge|strategy|news|web|engineering|improvement|chess|devusage/.test(kind)) return 'intelligence'
  return 'alerts'
}
export interface PushStatus { publicKey: string; subscribed: boolean; categories: PushCategory[] }

// ---------------- the Mac link ----------------
/** What this Mac lets your other signed-in devices do. Set on the Mac only; never synced. */
export const MAC_ACCESS = ['off', 'view', 'actions'] as const
export type MacAccess = (typeof MAC_ACCESS)[number]
export interface MacStatus { online: boolean; name: string | null; access: MacAccess }

interface RemoteTool { name: string; kind: 'view' | 'action'; category: string; title: string; description: string; schema: z.ZodType<Record<string, unknown>> }
const none = z.object({})
/**
 * Everything another device can ask a Mac to do. Deliberately short: no shell, no file changes, no
 * messages, calls, payments or settings. Actions are approved by the user each time, on the asking device.
 */
export const REMOTE_TOOLS: RemoteTool[] = [
  { name: 'system_status', kind: 'view', category: 'system', title: 'Check the Mac', description: 'live readings of the Mac: battery, CPU, memory, storage, network, open apps', schema: none },
  { name: 'calendar_list', kind: 'view', category: 'calendar', title: 'Read the Mac’s calendar', description: 'events from the Mac’s calendar; ISO start and end (default: the next days)', schema: z.object({ start: z.string().max(40).optional(), end: z.string().max(40).optional() }) },
  { name: 'reminders_list', kind: 'view', category: 'calendar', title: 'Read the Mac’s reminders', description: 'open reminders from Apple Reminders', schema: none },
  { name: 'library_search', kind: 'view', category: 'files', title: 'Search the Mac’s documents', description: 'search the documents on the Mac that the user indexed', schema: z.object({ query: z.string().min(1).max(300) }) },
  { name: 'open_app', kind: 'action', category: 'desktop', title: 'Open an app on the Mac', description: 'open an application by name', schema: z.object({ name: z.string().regex(/^[\p{L}\p{N} .+&'-]{1,80}$/u) }) },
  { name: 'open_url', kind: 'action', category: 'desktop', title: 'Open a website on the Mac', description: 'open an http(s) address in the Mac’s browser', schema: z.object({ url: z.string().url().max(2000).regex(/^https?:\/\//i) }) },
  { name: 'media_control', kind: 'action', category: 'desktop', title: 'Control music on the Mac', description: 'play, pause or skip in Spotify or Music', schema: z.object({ app: z.enum(['Spotify', 'Music']).default('Spotify'), action: z.enum(['play', 'pause', 'playpause', 'next', 'previous', 'status']) }) },
  { name: 'run_script', kind: 'action', category: 'desktop', title: 'Run one of your scripts on the Mac', description: 'run a script the user saved in Settings on the Mac, by its name', schema: z.object({ name: z.string().min(1).max(100) }) },
  { name: 'reminders_create', kind: 'action', category: 'calendar', title: 'Add a reminder on the Mac', description: 'create an Apple reminder, with an optional ISO date-time alert', schema: z.object({ title: z.string().min(1).max(300), dueAt: z.string().max(40).optional() }) }
] as RemoteTool[]
export const remoteTool = (name: string) => REMOTE_TOOLS.find((t) => t.name === name) ?? null

export const macRequestSchema = z.object({ type: z.literal('mac-request'), id: z.string().uuid(), tool: z.string().max(60), input: z.record(z.string(), z.unknown()), expiresAt: z.number() })
export type MacRequest = z.infer<typeof macRequestSchema>
export const macResultSchema = z.object({ type: z.literal('mac-result'), id: z.string().uuid(), ok: z.boolean(), text: z.string().max(60_000) })
export const macAccessSchema = z.object({ type: z.literal('mac-access'), access: z.enum(MAC_ACCESS) })

// ---------------- the Mac's home-screen panels, kept online ----------------
/** Read-only views a signed-in Mac uploads (when they change) so the website and phone show the same panels. */
export const MIRRORED: [string, unknown[]][] = [
  ['systems.list', []],
  ['finance.overview', []],
  ['finance.portfolio', []],
  ['finance.accounts', []],
  ['jobs.list', []],
  ['jobs.status', []],
  ['performance.overview', []],
  ['performance.recommendations', ['open']],
  ['chess.summary', []],
  ['system.snapshot', []]
]
export const mirrorKey = (method: string, args: unknown[]): string => `${method}:${JSON.stringify(args)}`
export const MIRRORED_KEYS = new Set(MIRRORED.map(([m, a]) => mirrorKey(m, a)))

// ---------------- reading any Mac screen's data from another device ----------------
/**
 * Exactly what another signed-in device may read from a Mac, by area. A method that is not listed is refused,
 * so a new one is private until someone adds it here on purpose. Never list anything that changes, sends,
 * starts or decides something, spends AI credit, or touches credentials, settings, the account or the voice.
 */
const READABLE: Record<string, string> = {
  performance: 'overview views view categories dependencies habits timer timeEntries coach recommendations reports freeSlots forecast forecastInput forecastLog simulate accuracy estimateHistory',
  eng: 'projects tree file source impact search tasks task events diff bugs agents',
  ic: 'overview team tasks agents objectives objective strategy decision improve pipelines pipeline exportResearch reports report liveReport diagnostics',
  strat: 'opportunities opportunity compare config sources agents',
  auto: 'audit rules ruleRuns',
  looks: 'dashboard images imageData consents recommendations routines wardrobe outfitIdeas outfits products preferences report',
  web: 'state task events shot audit changes',
  tools: 'dashboard projects project versions assets assetData list',
  science: 'overview candidates candidate datasets search document tasks events',
  chess: 'overview summary profile weaknesses memories engineStatus engineStrengths lessons puzzleSets practiceKinds games game explorer searchOpenings repertoire librarySearch stats goals',
  nt: 'overview search page databases entries',
  fi: 'dashboard search insight compare aiInfo unneeded clusters map problems folders audit',
  documents: 'folders batches batch findings prefs',
  studio: 'list get versions approvals audioPlan assets providers voices spend jobs peaks overview',
  archive: 'query get stats recent collections folders',
  provider: 'status',
  chat: 'history conversations',
  approval: 'pending',
  memory: 'list search stats pending timeline history universe episodes engine',
  command: 'overview',
  tasks: 'list search lists',
  notes: 'list search categories',
  activity: 'list',
  google: 'status',
  mail: 'overview priority search message thread drafts',
  briefing: 'get',
  intel: 'list',
  timeline: 'list',
  profile: 'get',
  graph: 'get',
  projects: 'overview list',
  vision: 'status',
  browser: 'state',
  library: 'status search',
  notifications: 'list',
  system: 'snapshot detail history mac permissions',
  finance: 'overview portfolio report accounts categories transactions budget holdings audit',
  tickr: 'status listingIssues search quote history company recommendation recommendations intel trades news alertLog brief alerts logos',
  tickr3: 'command profile bars sentiment portfolio discover performance lists health fallback',
  tickr4: 'listingFixes health signals holdingEvents stage',
  paper: 'overview performance journal detail replay strategies accounts',
  contacts: 'list get dashboard categories tags',
  jobs: 'list get timeline status',
  branches: 'list detail',
  systems: 'list',
  sii: 'overview capabilities capabilityHistory proposals trace approvals experiments models devTasks metrics metricKeys llm discoveries history audit repoProjects',
  kg: 'status slice node search timeline discoveries asOf changes analytics integrity relations sources',
  hockey: 'dashboard search team standings prospects draft draftClass compare trade analytics history tactics me staff availability xgar goalies goalie dna comparables translationTable translate regression lines chemistry shotMap agingCurve draftHistory draftClassReview leaders discoveries quality news injuries briefing teammates clubAlumni world country gamePrep coachingStaff recentGames debateQuestions debates debate franchise capSheet teamPredictions university lesson personalProgress teamCompare leagues league leagueTeam leaguePlayer directory nationalities profile searchAll games alerts predictions predictionPerformance videos video assetCredits',
  arc: 'overview search timeline health recovery',
  devusage: 'data',
  comms: 'status calls voices conversations messages sent',
  sonic: 'overview projects project asset composition compositions revisions compare jobs job models find theory',
  wf: 'overview department agents agent missions mission parallel taskLog approvals collaboration performance schedules memory history tools events models',
  hd: 'profile domains skills exercises goals plans insights reviews',
  video: 'list detail downloader',
  visual: 'session lessons history',
  weather: 'current geocode',
  news: 'headlines',
  calendar: 'upcoming',
  reminders: 'list',
  integrations: 'status',
  wsim: 'status map country countries presets list get compare implications',
  wlab: 'defaults trade flows power timeline historyYear worlds world projects',
  lab: 'overview feed detail compare habitability weights missions templates weekly weeklyArchive reports reportGet',
  sec: 'overview accounts credentials devices permissions network threats incidents case reports actions graph audit',
  anom: 'predictions process timeline workflows storage healthHistory overview live list incidents incident preview map analytics folders rules audit',
  sysi: 'status health processes process explain thermal battery miners security loginItems network recommendations caches history reports',
  ops: 'overview timeline events search flows flow runs questions flowTools health architecture',
  res: 'list get candidates'
}
const READABLE_METHODS: ReadonlySet<string> = new Set(Object.entries(READABLE).flatMap(([ns, v]) => v.split(' ').map((m) => `${ns}.${m}`)))
/** Methods that read when called with nothing and save when given something. Only the reading form is allowed. */
const READ_WITHOUT_ARGS = new Set(['hockey.briefingPrefs'])
/** Methods that also write a text with AI when their last value is true. That costs credit, so it stays on the Mac. */
const NO_AI = new Set(['tickr.brief', 'tickr.recommendation', 'hockey.trade'])
export const readableMethods = (): string[] => [...READABLE_METHODS, ...READ_WITHOUT_ARGS]
export function readableFromAnotherDevice(method: string, args: unknown[] = []): boolean {
  if (NO_AI.has(method) && args.includes(true)) return false
  return READABLE_METHODS.has(method) || (READ_WITHOUT_ARGS.has(method) && args.length === 0)
}
export const macRpcSchema = z.object({ type: z.literal('mac-rpc'), id: z.string().uuid(), method: z.string().max(80), args: z.array(z.unknown()).max(10) })
export const macRpcResultSchema = z.object({ type: z.literal('mac-rpc-result'), id: z.string().uuid(), ok: z.boolean(), data: z.unknown().optional(), error: z.string().max(4000).optional() })
