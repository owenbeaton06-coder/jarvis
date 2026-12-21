// Wire contract for the shared JARVIS account: what syncs, in what shape, and how it is validated.
// Used by the Mac (SyncEngine), the server's per-user workspaces, and the hub that merges changes.
import { z } from 'zod'

export const SYNC_ENTITIES = ['project', 'conversation', 'message', 'memory', 'episode', 'task', 'note', 'report', 'notification', 'activity', 'setting', 'contact', 'interaction'] as const
export type SyncEntity = (typeof SYNC_ENTITIES)[number]

/** Fields whose value is another record's uid (local integer ids never leave a device). */
export const POINTERS: Partial<Record<SyncEntity, Record<string, SyncEntity>>> = {
  conversation: { summarizedThrough: 'message', extractedThrough: 'message' },
  message: { conversationId: 'conversation' },
  memory: { conversationId: 'conversation', projectId: 'project', supersededBy: 'memory', conflictWith: 'memory' },
  episode: { conversationId: 'conversation' },
  task: { projectId: 'project' },
  note: { projectId: 'project' },
  report: { conversationId: 'conversation' },
  interaction: { contactId: 'contact' }
}

/** Records that are written once: no field merge, a second write is a no-op. */
export const IMMUTABLE = new Set<SyncEntity>(['message'])

/** Parent-first order for applying a batch (pointers resolve against rows applied earlier). */
export const APPLY_ORDER: SyncEntity[] = ['setting', 'project', 'conversation', 'message', 'episode', 'memory', 'task', 'note', 'contact', 'interaction', 'report', 'notification', 'activity']

/**
 * The part of Settings that follows the account. Everything else is per device: microphone,
 * wake word, hotkey, launch at login, folders, scripts and tool permissions (a web session must
 * never be able to loosen what the Mac may run without asking), and local endpoints.
 */
export const SHARED_SETTINGS = ['userName', 'provider', 'anthropicModel', 'utilityModel', 'effort', 'groqModel', 'groqUtilityModel', 'openaiModel', 'location', 'newsFeeds', 'appearance', 'notifications', 'memory', 'profile', 'briefing'] as const
export const SHARED_VOICE = ['tts', 'macVoice', 'openaiVoice', 'elevenVoiceId', 'rate', 'autoSpeak', 'speakResponses', 'continuous', 'stt', 'groqSttModel', 'engine'] as const

/** Keys that follow the account. OAuth tokens and the Google client secret stay on the device that created them. */
export const SHARED_SECRETS = ['groq', 'anthropic', 'openai', 'custom', 'tavily', 'elevenlabs'] as const
export type SharedSecret = (typeof SHARED_SECRETS)[number]

const str = (max: number) => z.string().max(max)
const opt = (max: number) => str(max).nullable()
const ts = z.string().max(40)
const ptr = z.string().max(80).nullable()

/** Validation for every record coming off the wire (server on push, devices on pull). */
export const RECORD_SCHEMAS: Record<SyncEntity, z.ZodType<Record<string, unknown>>> = {
  // Fields added later are optional so records from older app versions still validate.
  project: z.object({ name: str(200), description: str(20_000), status: z.enum(['active', 'paused', 'done', 'archived']), color: str(20), createdAt: ts, updatedAt: ts, dueAt: z.string().max(40).nullable().optional(), milestones: str(20_000).optional() }),
  conversation: z.object({ title: str(300), summary: opt(60_000), summarizedThrough: ptr, extractedThrough: ptr, createdAt: ts, updatedAt: ts, bookmarked: z.boolean().optional() }),
  message: z.object({ conversationId: z.string().max(80), role: z.enum(['user', 'assistant']), text: str(400_000), content: str(1_500_000), meta: opt(200_000), createdAt: ts }),
  memory: z.object({ content: str(4000), category: str(40), source: z.enum(['user', 'extracted', 'manual']), conversationId: ptr, status: z.enum(['active', 'pending', 'superseded']), importance: z.number().int().min(1).max(3), sensitive: z.boolean(), expiresAt: z.string().max(40).nullable(), createdAt: ts, updatedAt: ts, confidence: z.number().min(0).max(1).default(0.8), verified: z.boolean().default(false), projectId: ptr.default(null), supersededBy: ptr.default(null), conflictWith: ptr.default(null) }),
  episode: z.object({ conversationId: z.string().max(80), title: str(300), summary: str(20_000), startedAt: ts, updatedAt: ts }),
  task: z.object({ title: str(500), notes: opt(20_000), priority: z.enum(['low', 'medium', 'high', 'critical']), dueAt: z.string().max(40).nullable(), list: str(100), completedAt: z.string().max(40).nullable(), createdAt: ts, projectId: ptr }),
  note: z.object({ title: str(500), body: str(400_000), tags: str(4000), category: str(100), createdAt: ts, updatedAt: ts, projectId: ptr }),
  report: z.object({ title: str(500), kind: z.enum(['web', 'news', 'company', 'compare', 'document']), query: str(4000), body: str(400_000), citations: str(200_000), status: z.enum(['running', 'done', 'error']), error: opt(4000), conversationId: ptr, createdAt: ts, updatedAt: ts }),
  notification: z.object({ kind: str(40), title: str(300), body: str(4000), level: z.enum(['info', 'warn', 'error']), readAt: z.string().max(40).nullable(), createdAt: ts }),
  activity: z.object({ tool: str(80), args: str(4100), status: z.enum(['ok', 'error', 'denied', 'pending']), approvedBy: z.enum(['auto', 'user']).nullable(), result: opt(4100), createdAt: ts }),
  contact: z.object({ name: str(200), nickname: str(200), photo: str(400_000), birthday: str(10), phones: str(4000), emails: str(4000), location: str(300), address: str(1000), category: str(60), company: str(200), title: str(200), socials: str(4000), notes: str(40_000), tags: str(4000), dates: str(4000), favorite: z.boolean(), remind: z.boolean(), summary: str(8000), summaryAt: z.string().max(40).nullable(), createdAt: ts, updatedAt: ts }),
  interaction: z.object({ contactId: z.string().max(80), kind: z.enum(['meeting', 'call', 'message', 'email', 'event', 'other']), occurredAt: ts, summary: str(8000), createdAt: ts }),
  // Settings travel flattened one level ("voice.tts") so the hub can merge them field by field.
  setting: z.record(z.string().max(80), z.unknown()).refine((v) => JSON.stringify(v).length < 200_000, 'settings too large')
}

export const changeSchema = z.object({
  entity: z.enum(SYNC_ENTITIES),
  uid: z.string().min(1).max(80).regex(/^[A-Za-z0-9._:-]+$/),
  data: z.record(z.string(), z.unknown()).nullable(),
  deleted: z.boolean(),
  baseRev: z.number().int().min(0),
  base: z.record(z.string(), z.unknown()).nullable(),
  changedAt: ts
})
export type SyncChange = z.infer<typeof changeSchema>

export const pushSchema = z.object({ deviceId: z.string().min(8).max(80), changes: z.array(changeSchema).max(500) })
export type PushRequest = z.infer<typeof pushSchema>

export interface SyncRecord {
  entity: SyncEntity
  uid: string
  data: Record<string, unknown> | null
  deleted: boolean
  rev: number
  updatedAt: string
}

export interface PushResponse {
  /** One merged record per pushed change, in order (or why the hub refused that change). */
  results: (SyncRecord | { rejected: string })[]
  /** Records the hub created while merging (conflict copies, conflict notifications). */
  extra: SyncRecord[]
  rev: number
}

export interface PullResponse {
  records: SyncRecord[]
  rev: number
  more: boolean
}

export interface SyncTransport {
  push(req: PushRequest): Promise<PushResponse>
  pull(since: number, limit: number): Promise<PullResponse>
}

/** Order-insensitive deep equality for JSON values (merge decisions). */
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (a == null || b == null) return (a ?? null) === (b ?? null)
  if (typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const ka = Object.keys(a as object)
  const kb = Object.keys(b as object)
  if (ka.length !== kb.length) return false
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]))
}

/** Flatten settings one level ("voice.tts") so each preference merges independently. */
export function flattenSettings(s: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const k of SHARED_SETTINGS) {
    const v = s[k]
    if (v === undefined) continue
    if (v && typeof v === 'object' && !Array.isArray(v) && k !== 'location') for (const [sk, sv] of Object.entries(v)) out[`${k}.${sk}`] = sv
    else out[k] = v
  }
  const voice = (s.voice ?? {}) as Record<string, unknown>
  for (const k of SHARED_VOICE) if (voice[k] !== undefined) out[`voice.${k}`] = voice[k]
  return out
}

/** Whether a flattened settings key ("voice.tts") belongs to the shared part. */
export function isSharedSettingKey(key: string): boolean {
  const [top, sub] = key.split('.', 2)
  if (top === 'voice') return sub !== undefined && (SHARED_VOICE as readonly string[]).includes(sub)
  return (SHARED_SETTINGS as readonly string[]).includes(top)
}

export function unflattenSettings(flat: Record<string, unknown>): Record<string, unknown> {
  const allowed = new Set<string>([...SHARED_SETTINGS, 'voice'])
  const voice = new Set<string>(SHARED_VOICE)
  const out: Record<string, Record<string, unknown> | unknown> = {}
  for (const [key, v] of Object.entries(flat)) {
    const [top, sub] = key.split('.', 2)
    if (!allowed.has(top)) continue
    if (sub === undefined) {
      if (top !== 'voice') out[top] = v
      continue
    }
    if (top === 'voice' && !voice.has(sub)) continue
    const obj = (out[top] ??= {}) as Record<string, unknown>
    obj[sub] = v
  }
  return out
}
