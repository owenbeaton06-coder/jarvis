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
/** Never read from another device: credentials, account, settings, device controls, voice, the app shell. */
const PRIVATE_NS = new Set(['secrets', 'account', 'settings', 'voice', 'app', 'companion', 'appearance', 'plugins', 'diagnostics', 'billing', 'mac', 'mirror'])
/** Anything that changes something. Only reading goes through this path. */
const WRITE_VERB = /^(add|create|update|delete|remove|save|set|run|start|stop|send|place|cancel|approve|reject|decide|promote|import|upload|move|rename|record|undo|redo|commit|enter|install|connect|disconnect|reset|refresh|sync|configure|generate|compose|edit|render|export|restore|purge|backup|verify|retention|watch|unwatch|follow|claim|toggle|apply|ask|analy[sz]e|research|investigate|cycle|evaluate|play|speak|open|close|focus|control|request|launch|kill|trash|write|post|submit|link|unlink|confirm|resolve|retry|pause|resume|duplicate|mark|clear|archive|reopen|deploy|rollback|propose|assess|scout|monitor|adapt|suggest|test|reveal|drag|expand|dismiss|choose|pick|grant|revoke|forget|pin|unpin|learn|teach|train|scan|check|fix|undoTrade|recordTrade|commitHoldings|previewHoldings)/i
export function readableFromAnotherDevice(method: string): boolean {
  const dot = method.indexOf('.')
  if (dot < 1) return false
  const ns = method.slice(0, dot), verb = method.slice(method.lastIndexOf('.') + 1)
  return !PRIVATE_NS.has(ns) && !method.startsWith('system.control') && !WRITE_VERB.test(verb)
}
export const macRpcSchema = z.object({ type: z.literal('mac-rpc'), id: z.string().uuid(), method: z.string().max(80), args: z.array(z.unknown()).max(10) })
export const macRpcResultSchema = z.object({ type: z.literal('mac-rpc-result'), id: z.string().uuid(), ok: z.boolean(), data: z.unknown().optional(), error: z.string().max(4000).optional() })
