import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { ApprovalRequest, MainEvent, OperatingMode, PermissionMode, RiskTier, Settings } from '@shared/types'
import type { ToolInfo } from '@shared/api'
import type { Repos } from '../db'
import type { SecretVault } from '../secrets'
import type { NativeBridge } from '../integrations/native'
import type { CalendarSource } from '../integrations/calendarSource'
import type { ToolSpec } from '../llm/provider'
import { validateTools } from '../llm/validate'
import type { MemoryService } from '../memory/service'

export interface ToolServices {
  repos: Repos
  vault: SecretVault
  native: NativeBridge
  settings: () => Settings
  emit: (e: MainEvent) => void
  openExternal: (url: string) => Promise<void>
  pickFile: () => Promise<string | null>
  trashItem: (path: string) => Promise<void>
  /** Gmail client (throws a clear error when Google isn't connected). */
  gmail?: () => import('../integrations/google/gmail').MailApi
  /** Active schedule source (Google Calendar or macOS Calendar). */
  calendar?: () => CalendarSource
  /** Paths the user explicitly handed to JARVIS this session (picked or dropped). */
  grantedPaths: Set<string>
  homeDir: string
  /** Hybrid long-term memory. */
  memory: MemoryService
  /** Second Brain document index (Mac only). */
  library?: import('../library').LibraryService
  files?: import('../files/service').FileIntel
  notion?: import('../notion/service').NotionIntel
  /** Cybersecurity Centre. */
  security?: import('../security/service').SecurityCentre
  operations?: import('../ops/service').Operations
  /** Autonomous Intelligence Centre. */
  centre?: import('../centre/service').Centre
  /** Browser automation (Mac only). */
  browser?: import('../browser/service').BrowserService
  /** JARVIS Vision camera session (Mac only). */
  camera?: CameraControl
  /** macOS system control and the permission manager (Mac only). */
  mac?: import('../system/controller').MacSystemController
  permissions?: import('../system/permissions').PermissionManager
  /** ARCHIVE CENTRE: the shared media library (with its per-branch access rules). */
  archive?: import('../archive/service').ArchiveService
  /** VIDEO CREATION CENTRE (projects, generation, rendering). */
  studio?: import('../studio/service').StudioService
  /** DOCUMENT CENTRE (organizing authorized folders). */
  documents?: import('../documents/service').DocumentService
  /** PERFORMANCE INTELLIGENCE (goals, habits, time, coach, reports). */
  performance?: import('../performance/service').PerformanceService
  chess?: import('../chess/service').ChessService
  science?: import('../science/service').ScienceService
  toolsStudio?: import('../tools-studio/service').ToolsService
  /** Web Intelligence: JARVIS's own controlled browser, research and website monitoring (Mac only). */
  web?: import('../web/service').WebService
  /** Looksmaxxing Intelligence (personal presentation and care). */
  looks?: import('../looks/service').LooksService
  engineering?: import('../engineering/service').EngineeringService
  /** Development Centre (Mac only): projects, Claude Code agents and engineering tasks. */
  devcentre?: import('../devcentre/service').DevCentre
  /** System Intelligence investigations and approved system actions (Mac only). */
  sysintel?: import('../sysintel/service').SysIntel
  /** Anomaly Detection (Mac only). */
  anomaly?: import('../anomaly/service').AnomalyEngine
  /** Exoplanet Research Laboratory (Mac only). */
  planetLab?: import('../science/lab').PlanetLab
  /** World Simulator (Mac only). */
  worldSim?: import('../worldsim/service').WorldSim
  worldLab?: import('../worldsim/lab').WorldLab
  strategy?: import('../strategy/service').StrategyService
  /** Video watching (and its downloader). */
  video?: import('../video/service').VideoService
  ytdlp?: import('../video/ytdlp').YtDlp
  /** Self-Improvement Intelligence (JARVIS Evolution + Human Development). */
  sii?: import('../sii/module').SiiModule
  knowledge?: import('../knowledge/module').KnowledgeModule
  /** Agent Workforce (missions, agents, approvals). */
  workforce?: import('../workforce/module').WorkforceModule
  /** Hockey Intelligence Centre. */
  hockey?: import('../hockey/module').HockeyModule
  /** Sonic Intelligence. */
  sonic?: import('../sonic/module').SonicModule
  /** Communications: AI calls, iPhone calls, iMessage. */
  comms?: import('../comms/module').CommsModule
  devusage?: import('../devusage/service').DevUsageService
  arcIntel?: import('../archive/intel').ArchiveIntel
  autonomy?: import('../autonomy/service').AutonomyService
  /** Financial Intelligence (the ledger and its analysis). */
  finance?: import('../finance/service').FinanceService
  market?: import('../finance/market/service').MarketService
  /** Plugins & Integrations (Notion, Canva clients). */
  plugins?: import('../plugins/manager').PluginManager
  /** The durable job engine (background work and reminders). */
  jobs?: import('../jobs/engine').JobEngine
  /** Visual Intelligence Engine (the open lesson and saved lessons). */
  visual?: import('../visual/engine').VisualEngine
  /** Screen awareness (Mac only): one capture of the front window, then the vision model. */
  screen?: {
    capture(): Promise<{ frame: import('@shared/types').VisionFrame; app: string }>
    analyze(frames: import('@shared/types').VisionFrame[], question: string): Promise<import('@shared/types').VisionAnswer>
    destination(): string
    enabled(): boolean
  }
}

export interface CameraControl {
  active(): boolean
  paused(): boolean
  open(): Promise<string>
  close(): void
  capture(pair: boolean): Promise<import('@shared/types').VisionFrame[]>
  analyze(frames: import('@shared/types').VisionFrame[], question: string): Promise<import('@shared/types').VisionAnswer>
}

export interface ToolContext extends ToolServices {
  conversationId: number
  signal?: AbortSignal
}

export interface ToolOutput {
  text: string
  citations?: { title: string; url: string }[]
  summary?: string // short human-readable result for the UI
}

export interface ApprovalNeed {
  title: string
  detail: string
  danger?: boolean
  why?: string
  setting?: string
  reversible?: string
  level?: 1 | 2 | 3
}

export interface Tool<S extends z.ZodTypeAny = z.ZodTypeAny> {
  name: string
  description: string
  schema: S
  risk: RiskTier
  /** Operating modes in which the model is offered this tool (default: all). */
  modes?: OperatingMode[]
  /** Grouping for the permission manager. */
  category?: 'memory' | 'productivity' | 'information' | 'calendar' | 'desktop' | 'files' | 'system' | 'email' | 'browser' | 'vision' | 'accessibility' | 'visual' | 'finance' | 'notion' | 'canva' | 'archive' | 'studio' | 'documents' | 'performance' | 'chess' | 'science' | 'design' | 'web' | 'looks' | 'engineering' | 'strategy' | 'evolution' | 'video' | 'knowledge' | 'workforce' | 'hockey' | 'sonic' | 'comms' | 'contacts'
  /** What to record in the activity log for this call (default: the input). Use to keep content out of logs. */
  logArgs?: (input: z.infer<S>) => unknown
  /** Default for 'confirm' tools when the user has not chosen; 'safe' defaults to auto, 'always-confirm' to ask. */
  defaultMode?: PermissionMode
  /** Describe the exact effect for the approval card (may load data, e.g. the draft to be sent). */
  describe: (input: z.infer<S>, ctx: ToolContext) => ApprovalNeed | Promise<ApprovalNeed>
  /** Input-dependent escalation: return true to force an approval prompt even when the mode is auto
   *  (may inspect state, e.g. whether a browser button is a purchase). */
  escalate?: (input: z.infer<S>, ctx: ToolContext) => boolean | Promise<boolean>
  run: (input: z.infer<S>, ctx: ToolContext) => Promise<ToolOutput | string>
}

export const defineTool = <S extends z.ZodTypeAny>(t: Tool<S>): Tool<S> => t

/** Human-readable validation problem, e.g. "days must be at most 365 (got 500)". */
function describeIssue(i: z.core.$ZodIssue & { input?: unknown }): string {
  const field = i.path.join('.') || 'input'
  const got = i.input !== undefined ? ` (got ${JSON.stringify(i.input)})` : ''
  if (i.code === 'too_big') return `${field} must be at most ${String((i as { maximum: unknown }).maximum)}${got}`
  if (i.code === 'too_small') return `${field} must be at least ${String((i as { minimum: unknown }).minimum)}${got}`
  if (i.code === 'invalid_type') return `${field} must be a ${(i as { expected: string }).expected}${got}`
  if (i.code === 'invalid_value') return `${field} must be one of ${JSON.stringify((i as { values: unknown[] }).values)}${got}`
  return `${field}: ${i.message}${got}`
}

export function effectiveMode(tool: Tool, settings: Settings): PermissionMode {
  const chosen = settings.permissions[tool.name]
  const base: PermissionMode = chosen ?? (tool.risk === 'safe' ? 'auto' : tool.risk === 'confirm' ? (tool.defaultMode ?? 'auto') : 'ask')
  // always-confirm tools can be denied but never silently auto-run.
  if (tool.risk === 'always-confirm' && base === 'auto') return 'ask'
  return base
}

export function toSpec(tool: Tool): ToolSpec {
  const schema = z.toJSONSchema(tool.schema, { io: 'input', unrepresentable: 'any' }) as Record<string, unknown>
  delete schema.$schema
  return { name: tool.name, description: tool.description, inputSchema: schema }
}

/** How an approval request ended. Only `approved` authorizes anything. */
export type ApprovalOutcome = 'approved' | 'declined' | 'expired' | 'cancelled'
/** How long a live approval prompt waits for an answer. */
export const APPROVAL_TIMEOUT_MS = 5 * 60 * 1000

type ApprovalDb = import('better-sqlite3').Database

/**
 * Pending approval prompts, resolved from the UI (click) or by voice ("yes"/"no"). With a database,
 * every request and how it ended is recorded, so "expired unanswered" is never reported as "declined",
 * and prompts that were open when JARVIS quit are marked interrupted (never approved) on the next start.
 */
export class ApprovalBroker {
  private pending = new Map<string, { resolve: (o: ApprovalOutcome) => void; request: ApprovalRequest; timer: NodeJS.Timeout }>()
  constructor(
    private emit: (e: MainEvent) => void,
    private db?: ApprovalDb,
    private timeoutMs = APPROVAL_TIMEOUT_MS
  ) {
    db?.prepare("UPDATE approvals SET status = 'interrupted', resolved_at = ? WHERE status = 'pending'").run(new Date().toISOString())
  }

  request(tool: string, need: ApprovalNeed, signal?: AbortSignal): Promise<boolean> {
    return this.decide(tool, need, signal).then((o) => o === 'approved')
  }

  /** Ask the user; resolves with how it ended. */
  decide(tool: string, need: ApprovalNeed, signal?: AbortSignal): Promise<ApprovalOutcome> {
    const id = randomUUID()
    const request: ApprovalRequest = { id, tool, title: need.title, detail: need.detail, danger: !!need.danger, why: need.why, setting: need.setting, reversible: need.reversible, level: need.level }
    this.db?.prepare("INSERT INTO approvals (id, tool, request, status, created_at) VALUES (?, ?, ?, 'pending', ?)").run(id, tool, JSON.stringify(request), new Date().toISOString())
    return new Promise((resolve) => {
      const done = (o: ApprovalOutcome) => {
        const p = this.pending.get(id)
        if (!p) return
        clearTimeout(p.timer)
        this.pending.delete(id)
        this.db?.prepare('UPDATE approvals SET status = ?, resolved_at = ? WHERE id = ?').run(o, new Date().toISOString(), id)
        this.emit({ type: 'approval-resolved', id })
        resolve(o)
      }
      const timer = setTimeout(() => done('expired'), this.timeoutMs)
      this.pending.set(id, { resolve: done, request, timer })
      signal?.addEventListener('abort', () => done('cancelled'), { once: true })
      this.emit({ type: 'approval-request', request })
    })
  }

  respond(id: string, approved: boolean): void {
    this.pending.get(id)?.resolve(approved ? 'approved' : 'declined')
  }

  /** Resolve the oldest pending approval (used for spoken yes/no). Returns false if none pending. */
  respondOldest(approved: boolean): boolean {
    const first = this.pending.keys().next()
    if (first.done) return false
    this.respond(first.value, approved)
    return true
  }

  get hasPending(): boolean {
    return this.pending.size > 0
  }

  list(): ApprovalRequest[] {
    return [...this.pending.values()].map((p) => p.request)
  }
}

export interface ExecResult {
  content: string
  isError: boolean
  status: 'ok' | 'error' | 'denied'
  output?: ToolOutput
}

export class ToolRegistry {
  private tools = new Map<string, Tool>()
  constructor(
    private services: ToolServices,
    readonly approvals: ApprovalBroker
  ) {}

  /** Rejects malformed or duplicate tool definitions up front, so none can reach a provider. */
  register(...tools: Tool[]): this {
    for (const t of tools) {
      if (this.tools.has(t?.name)) throw new Error(`Tool ${t.name} is registered twice.`)
      const problems = validateTools([t ? toSpec(t) : t])
      if (problems.length) throw new Error(`Invalid tool definition: ${problems.join('; ')}`)
      this.tools.set(t.name, t)
    }
    return this
  }

  get(name: string): Tool | undefined {
    return this.tools.get(name)
  }

  /** Specs for the model: denied tools are omitted entirely. Sorted for a stable cache prefix. With
   *  `groups`, only tools in those categories (tool routing; see llm/toolRouter). */
  specs(mode?: OperatingMode, groups?: Set<string>): ToolSpec[] {
    return this.offered(mode)
      .filter((t) => !groups || groups.has(t.category ?? 'system'))
      .map(toSpec)
  }

  /** Categories that have at least one tool available in this mode. */
  groups(mode?: OperatingMode): string[] {
    return [...new Set(this.offered(mode).map((t) => t.category ?? 'system'))]
  }

  private offered(mode?: OperatingMode): Tool[] {
    const s = this.services.settings()
    return [...this.tools.values()]
      .filter((t) => effectiveMode(t, s) !== 'deny')
      .filter((t) => !mode || !t.modes || t.modes.includes(mode))
      .sort((a, b) => a.name.localeCompare(b.name))
  }

  info(): ToolInfo[] {
    const s = this.services.settings()
    return [...this.tools.values()]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((t) => ({ name: t.name, description: t.description.split('.')[0], risk: t.risk, mode: effectiveMode(t, s), category: t.category ?? 'system', modes: t.modes ?? null }))
  }

  /** What the approval card for this exact input would say. */
  async describe(name: string, input: unknown): Promise<ApprovalNeed> {
    const t = this.tools.get(name)
    if (!t) throw new Error(`Unknown tool "${name}".`)
    return t.describe(input, { ...this.services, conversationId: 0 })
  }

  async execute(name: string, rawInput: unknown, ctxExtra: { conversationId: number; signal?: AbortSignal; onStart?: (tool: Tool) => void; /** The user already approved this exact action on another of their devices (account/remote.ts), or in a workflow's own question showing this exact input (ops/flows.ts). */ remoteApproved?: boolean }): Promise<ExecResult> {
    const { repos } = this.services
    const tool = this.tools.get(name)
    if (!tool) return { content: `Unknown tool "${name}".`, isError: true, status: 'error' }
    const ctx: ToolContext = { ...this.services, ...ctxExtra }

    const parsed = tool.schema.safeParse(rawInput, { reportInput: true })
    if (!parsed.success) {
      const msg = `Invalid arguments for ${name} — ${parsed.error.issues.map(describeIssue).join('; ')}. Correct the arguments and call ${name} again.`
      repos.activity.log({ tool: name, args: tool.logArgs ? { invalid: true } : rawInput, status: 'error', result: msg })
      return { content: msg, isError: true, status: 'error' }
    }
    const input = parsed.data

    const logged = tool.logArgs ? tool.logArgs(input) : input
    const mode = effectiveMode(tool, this.services.settings())
    if (mode === 'deny') {
      repos.activity.log({ tool: name, args: logged, status: 'denied', result: 'Disabled in Settings > Permissions' })
      return { content: `The ${name} tool is disabled in JARVIS's permission settings.`, isError: false, status: 'denied' }
    }

    const entry = repos.activity.log({ tool: name, args: logged, status: 'pending' })
    this.services.emit({ type: 'data-changed', entity: 'activity' })
    let approvedBy: 'auto' | 'user' = 'auto'
    if (ctxExtra.remoteApproved) approvedBy = 'user'
    else if (mode === 'ask' || (await tool.escalate?.(input, ctx))) {
      let need: ApprovalNeed
      try {
        need = await tool.describe(input, ctx)
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        repos.activity.finish(entry.id, 'error', msg)
        return { content: `Error: ${msg}`, isError: true, status: 'error' }
      }
      const outcome = await this.approvals.decide(name, need, ctxExtra.signal)
      if (outcome !== 'approved') {
        const why = outcome === 'declined' ? 'Declined by user' : outcome === 'expired' ? 'Not answered within 5 minutes (not done)' : 'Cancelled before an answer (not done)'
        repos.activity.finish(entry.id, 'denied', why, outcome === 'declined' ? 'user' : null)
        this.services.emit({ type: 'data-changed', entity: 'activity' })
        return {
          content: outcome === 'declined' ? 'The user declined this action. Do not retry it unless they ask again.' : outcome === 'expired' ? 'Nobody answered the approval request within 5 minutes, so nothing was done. Tell the user it is waiting for them; do not retry on your own.' : 'The approval request was cancelled before an answer, so nothing was done.',
          isError: false,
          status: 'denied'
        }
      }
      approvedBy = 'user'
    }

    let runStart = 0
    try {
      ctxExtra.onStart?.(tool)
      runStart = Date.now()
      const out = await tool.run(input, ctx)
      const output: ToolOutput = typeof out === 'string' ? { text: out } : out
      // Tools with private output (e.g. email) must provide a content-free summary; never log their text.
      repos.activity.finish(entry.id, 'ok', output.summary ?? (tool.logArgs ? 'completed' : output.text.slice(0, 500)), approvedBy, Date.now() - runStart)
      this.services.emit({ type: 'data-changed', entity: 'activity' })
      return { content: output.text, isError: false, status: 'ok', output }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      repos.activity.finish(entry.id, 'error', msg, approvedBy, runStart ? Date.now() - runStart : undefined)
      this.services.emit({ type: 'data-changed', entity: 'activity' })
      return { content: `Error: ${msg}`, isError: true, status: 'error' }
    }
  }
}
