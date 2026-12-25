// AGENT WORKFORCE — shared model and pure rules. JARVIS is the central intelligence; departments (each
// with a director) and specialist agents work on missions as a durable task graph. An agent is not a
// separate model or subscription: it is a role, instructions, a tool permission list and a memory scope,
// executed by the one AI provider through the central tool registry. Everything here is pure (no I/O)
// so the permission, planning, routing and scoring rules are unit-tested and identical everywhere.

// ---------------------------------------------------------------- vocabulary
export const AGENT_STATES = ['idle', 'thinking', 'researching', 'executing', 'collaborating', 'reviewing', 'awaiting_approval', 'paused', 'failed', 'completed'] as const
export type AgentState = (typeof AGENT_STATES)[number]
export const AGENT_STATE_LABEL: Record<AgentState, string> = {
  idle: 'Idle',
  thinking: 'Thinking',
  researching: 'Researching',
  executing: 'Executing',
  collaborating: 'Collaborating',
  reviewing: 'Reviewing',
  awaiting_approval: 'Awaiting approval',
  paused: 'Paused',
  failed: 'Failed',
  completed: 'Completed'
}

/** How consequential an action is. Independent: runs. Supervised: prepared, then authorised by you. Restricted: only with your explicit approval. */
export type ActionLevel = 'independent' | 'supervised' | 'restricted'
export const LEVEL_RANK: Record<ActionLevel, number> = { independent: 0, supervised: 1, restricted: 2 }
export const LEVEL_LABEL: Record<ActionLevel, string> = { independent: 'Independent', supervised: 'Supervised', restricted: 'Restricted' }

export type ModelTier = 'light' | 'standard' | 'deep'
export const TIER_RANK: Record<ModelTier, number> = { light: 0, standard: 1, deep: 2 }
export type AgentKind = 'director' | 'specialist' | 'temporary'
export type TaskKind = 'research' | 'analysis' | 'engineering' | 'finance' | 'business' | 'operations' | 'document' | 'review' | 'synthesis'
export const TASK_KINDS: TaskKind[] = ['research', 'analysis', 'engineering', 'finance', 'business', 'operations', 'document', 'review', 'synthesis']

export const MISSION_STATUSES = ['planning', 'awaiting_approval', 'running', 'paused', 'verifying', 'completed', 'failed', 'cancelled'] as const
export type MissionStatus = (typeof MISSION_STATUSES)[number]
export const TASK_STATUSES = ['pending', 'queued', 'running', 'awaiting_approval', 'review', 'completed', 'failed', 'cancelled', 'skipped'] as const
export type TaskStatus = (typeof TASK_STATUSES)[number]
export const FINISHED_TASK: TaskStatus[] = ['completed', 'failed', 'cancelled', 'skipped']
export const MESSAGE_TYPES = ['finding', 'report', 'request', 'delegation', 'conflict', 'review', 'feedback', 'recommendation', 'decision', 'status'] as const
export type MessageType = (typeof MESSAGE_TYPES)[number]

/** The central intelligence's id in hierarchies, messages and assignments. */
export const JARVIS = 'jarvis'

// ---------------------------------------------------------------- records
export interface Department {
  id: string
  name: string
  objective: string
  directorId: string | null
  /** Knowledge-graph branch whose permissions this department's agents use. */
  kgBranch: string
  status: 'active' | 'archived'
  builtin: boolean
  createdBy: 'system' | 'jarvis' | 'user'
  createdAt: string
  updatedAt: string
}

export interface Agent {
  id: string
  name: string
  departmentId: string
  role: string
  specialization: string
  kind: AgentKind
  /** null = reports to JARVIS directly (directors). */
  supervisorId: string | null
  objective: string
  instructions: string
  capabilities: string[]
  /** Tool permission list: the most this agent may use (central rules still apply on top). */
  tools: string[]
  /** The highest action level this agent may request; it never executes above Independent on its own. */
  maxLevel: ActionLevel
  modelTier: ModelTier
  memory: { agent: boolean; department: boolean; global: boolean }
  lifecycle: 'active' | 'archived'
  isTemplate: boolean
  templateId: string | null
  state: AgentState
  stateDetail: string
  currentTaskId: string | null
  createdBy: 'system' | 'jarvis' | 'user'
  /** Temporary specialists: the mission they were created for. */
  createdFor: string | null
  version: number
  createdAt: string
  updatedAt: string
  archivedAt: string | null
}

export interface EvidenceItem {
  type: 'url' | 'tool' | 'record' | 'calculation' | 'file' | 'test' | 'note'
  ref: string
  note?: string
  /** For calculations: the claimed value of `ref` (an arithmetic expression). */
  value?: number
}

export interface Verification {
  /** true passed · false failed · null not machine-verifiable (said so, never assumed). */
  passed: boolean | null
  method: string
  checks: { name: string; passed: boolean | null; detail: string }[]
  at: string
}

export interface Review {
  reviewer: string
  verdict: 'accept' | 'revise'
  score: number
  issues: string[]
  at: string
}

export interface Mission {
  id: string
  title: string
  objective: string
  status: MissionStatus
  pausedReason: string | null
  origin: 'user' | 'jarvis' | 'schedule' | 'event'
  scheduleId: string | null
  priority: number
  deadline: string | null
  plan: { summary?: string; source?: 'ai' | 'rules' | 'you'; specialists?: string[]; notes?: string[]; items?: import('./parallel').GroupItem[]; breakdown?: boolean }
  budgetTokens: number
  budgetUsd: number | null
  usedInput: number
  usedOutput: number
  usedUsd: number
  /** False once any call used a model without a configured price (cost then shown as partial). */
  usdKnown: boolean
  result: string | null
  verification: Verification | null
  error: string | null
  createdAt: string
  updatedAt: string
  startedAt: string | null
  completedAt: string | null
  /** group: several objectives you gave at once. One failing does not stop the others or the report. */
  shape: 'mission' | 'group'
  /** Most tasks of this mission at the same time (null = no limit of its own). */
  maxParallel: number | null
  synthesis: import('./parallel').Synthesis | null
}

export interface WfTask {
  id: string
  missionId: string
  parentId: string | null
  key: string
  title: string
  objective: string
  deliverable: string
  kind: TaskKind
  departmentId: string | null
  agentId: string | null
  dependsOn: string[]
  /** Delegated tasks: the delegator's tools (the delegate never gets more than this). */
  toolCeiling: string[] | null
  important: boolean
  status: TaskStatus
  priority: number
  depth: number
  attempts: number
  maxAttempts: number
  revisions: number
  feedback: string | null
  result: string | null
  summary: string | null
  /** The agent's short reasoning summary (not a chain of thought). */
  reasoning: string | null
  evidence: EvidenceItem[]
  confidence: number | null
  verification: Verification | null
  review: Review | null
  model: string | null
  usedInput: number
  usedOutput: number
  stage: string
  error: string | null
  jobId: string | null
  createdAt: string
  updatedAt: string
  startedAt: string | null
  completedAt: string | null
  deadline: string | null
  /** Tasks that share a label never run at the same time. */
  locks: string[]
  /** Paused by you, or blocked and waiting for you. */
  held: boolean
  /** Agents that could not do it (the task went to another one). */
  tried: string[]
}

export interface WfMessage {
  id: number
  missionId: string | null
  taskId: string | null
  sender: string
  recipient: string
  type: MessageType
  subject: string
  body: string
  evidence: EvidenceItem[]
  createdAt: string
}

export interface WfApproval {
  id: string
  missionId: string | null
  taskId: string | null
  agentId: string
  level: Exclude<ActionLevel, 'independent'>
  tool: string
  input: unknown
  /** What is proposed, in words. */
  action: string
  why: string
  systems: string
  reversible: string
  status: 'pending' | 'approved' | 'rejected' | 'cancelled' | 'executed' | 'failed'
  outcome: string | null
  createdAt: string
  decidedAt: string | null
}

export interface WfMemory {
  id: number
  scope: 'agent' | 'department' | 'global'
  scopeId: string
  kind: 'experience' | 'procedure' | 'finding' | 'correction' | 'mission' | 'workflow' | 'feedback'
  content: string
  sourceMission: string | null
  sourceTask: string | null
  sourceAgent: string | null
  verified: boolean
  access: 'normal' | 'personal' | 'finance' | 'mail'
  supersededBy: number | null
  correction: string | null
  nexusMemoryId: number | null
  createdAt: string
  updatedAt: string
}

export interface WfSchedule {
  id: string
  title: string
  objective: string
  /** Job-engine rule (daily@07:00, every:6h …) or null when event-driven. */
  recur: string | null
  /** Event that starts it (see WORKFORCE_EVENTS) or null when scheduled. */
  event: string | null
  enabled: boolean
  budgetTokens: number
  lastMissionId: string | null
  lastRunAt: string | null
  createdAt: string
  updatedAt: string
}

/** Events a background mission can start on (each from a real JARVIS module). */
export const WORKFORCE_EVENTS: Record<string, string> = {
  'opportunity.discovered': 'Strategic Intelligence found a high-priority opportunity',
  'security.finding': 'Engineering found a high or critical security issue',
  'repo.changed': 'A watched repository changed',
  'knowledge.discovery': 'The knowledge graph found new discoveries',
  'security.alert': 'The Cybersecurity Centre found a breach, sign-in alert, exposed key, new permission or known flaw',
  'notion.changed': 'Pages were added, edited or removed in Notion'
}

export interface WorkforceSettings {
  enabled: boolean
  /** Agents working at the same time. */
  maxConcurrentAgents: number
  /** AI requests at the same time, over all agents. */
  maxModelRequests: number
  /** Do less while this Mac or the AI provider is overloaded. */
  adaptive: boolean
  maxTasksPerMission: number
  maxDelegationDepth: number
  maxTemporaryAgents: number
  maxStepsPerTask: number
  /** Per request (input + reply). Groq's free tier allows 8,000 tokens per minute, so the default stays below it. */
  maxRequestTokens: number
  defaultMissionTokens: number
  dailyTokens: number
  /** USD per 1M tokens, per model, entered by you (no prices are assumed). */
  prices: Record<string, { input: number; output: number }>
  missionUsd: number | null
  /** Model per tier; null = the provider's default for that tier. */
  models: Record<ModelTier, string | null>
  peerReview: 'important' | 'always' | 'off'
  /** Missions JARVIS starts on its own wait for your approval. */
  approveJarvisMissions: boolean
  /** Apply reversible, low-risk workflow optimisations without asking (logged and undoable). */
  autoOptimize: boolean
}

export const DEFAULT_WORKFORCE_SETTINGS: WorkforceSettings = {
  enabled: true,
  maxConcurrentAgents: 5,
  maxModelRequests: 5,
  adaptive: true,
  maxTasksPerMission: 10,
  maxDelegationDepth: 2,
  maxTemporaryAgents: 8,
  maxStepsPerTask: 8,
  maxRequestTokens: 6000,
  defaultMissionTokens: 150_000,
  dailyTokens: 1_500_000,
  prices: {},
  missionUsd: null,
  models: { light: null, standard: null, deep: null },
  peerReview: 'important',
  approveJarvisMissions: true,
  autoOptimize: false
}

export function clampSettings(s: WorkforceSettings): WorkforceSettings {
  const int = (v: unknown, lo: number, hi: number, d: number) => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Math.round(Number(v)))) : d)
  const D = DEFAULT_WORKFORCE_SETTINGS
  const prices: WorkforceSettings['prices'] = {}
  for (const [m, p] of Object.entries(s.prices ?? {}).slice(0, 40)) if (m.trim() && Number(p?.input) >= 0 && Number(p?.output) >= 0) prices[m.trim().slice(0, 120)] = { input: Number(p.input), output: Number(p.output) }
  const model = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 120) : null)
  return {
    enabled: s.enabled !== false,
    maxConcurrentAgents: int(s.maxConcurrentAgents, 1, 10, D.maxConcurrentAgents),
    maxModelRequests: int(s.maxModelRequests, 1, 10, D.maxModelRequests),
    adaptive: s.adaptive !== false,
    maxTasksPerMission: int(s.maxTasksPerMission, 2, 20, D.maxTasksPerMission),
    maxDelegationDepth: int(s.maxDelegationDepth, 0, 3, D.maxDelegationDepth),
    maxTemporaryAgents: int(s.maxTemporaryAgents, 0, 20, D.maxTemporaryAgents),
    maxStepsPerTask: int(s.maxStepsPerTask, 2, 16, D.maxStepsPerTask),
    maxRequestTokens: int(s.maxRequestTokens, 2500, 200_000, D.maxRequestTokens),
    defaultMissionTokens: int(s.defaultMissionTokens, 10_000, 2_000_000, D.defaultMissionTokens),
    dailyTokens: int(s.dailyTokens, 20_000, 20_000_000, D.dailyTokens),
    prices,
    missionUsd: s.missionUsd === null || s.missionUsd === undefined || !(Number(s.missionUsd) > 0) ? null : Math.min(1000, Number(s.missionUsd)),
    models: { light: model(s.models?.light), standard: model(s.models?.standard), deep: model(s.models?.deep) },
    peerReview: s.peerReview === 'always' || s.peerReview === 'off' ? s.peerReview : 'important',
    approveJarvisMissions: s.approveJarvisMissions !== false,
    autoOptimize: !!s.autoOptimize
  }
}

// ---------------------------------------------------------------- the central permission rules
/**
 * Tool categories agents never use: they operate the computer, other apps, the visible browser, the
 * camera or the screen, or drive the user's interface. (Background work never does that.)
 */
export const AGENT_UNAVAILABLE_CATEGORIES = new Set(['desktop', 'accessibility', 'browser', 'vision', 'system', 'files', 'visual', 'design', 'chess', 'looks', 'studio', 'canva', 'web'])
const UI_TOOL = /^open_|_open$/
/** Sending, deleting, money, exporting or publishing: always Restricted. */
const RESTRICTED_TOOL = /(^|_)(send|delete|trash|forget|remove|export|publish|purchase|buy|pay|payment)(_|$)|record_trade|finance_record/
/** Writes that only create JARVIS's own reversible drafts. */
const DRAFT_TOOLS = new Set(['notes_create', 'tasks_add', 'memory_save'])

export interface ToolFacts {
  name: string
  risk: 'safe' | 'confirm' | 'always-confirm'
  category: string
}

/** The action level of a tool for agents, or 'unavailable'. One rule for every agent and department. */
export function actionLevel(t: ToolFacts): ActionLevel | 'unavailable' {
  if (AGENT_UNAVAILABLE_CATEGORIES.has(t.category) || UI_TOOL.test(t.name)) return 'unavailable'
  if (t.risk === 'always-confirm' || RESTRICTED_TOOL.test(t.name)) return 'restricted'
  if (t.risk === 'safe' || DRAFT_TOOLS.has(t.name)) return 'independent'
  return 'supervised'
}

export interface ToolDecision {
  name: string
  level: ActionLevel | 'unavailable'
  /** Run directly by the agent. */
  direct: boolean
  /** May be requested through the approval queue. */
  requestable: boolean
  why: string
}

/**
 * What an agent may do with each tool on its list. Direct execution needs an Independent action that the
 * central background rules (autonomy level, your per-tool settings) also allow. Anything more can only
 * be requested, and only up to the agent's own maximum level. A delegation ceiling can only remove tools.
 */
export function decideTools(o: { tools: string[]; ceiling: string[] | null; maxLevel: ActionLevel; facts: (name: string) => ToolFacts | undefined; central: (name: string) => string | null }): ToolDecision[] {
  const out: ToolDecision[] = []
  for (const name of [...new Set(o.tools)]) {
    const f = o.facts(name)
    if (!f) {
      out.push({ name, level: 'unavailable', direct: false, requestable: false, why: 'no such tool' })
      continue
    }
    if (o.ceiling && !o.ceiling.includes(name)) {
      out.push({ name, level: actionLevel(f), direct: false, requestable: false, why: 'outside the delegating agent’s permissions' })
      continue
    }
    const level = actionLevel(f)
    if (level === 'unavailable') {
      out.push({ name, level, direct: false, requestable: false, why: 'agents do not operate the computer, apps, browser, camera, screen or interface' })
      continue
    }
    const central = o.central(name)
    if (level === 'independent' && !central) {
      out.push({ name, level, direct: true, requestable: false, why: 'independent' })
      continue
    }
    // An independent tool the central rules hold back (autonomy level, your per-tool setting) needs authorisation like a supervised one.
    const needs: ActionLevel = level === 'independent' ? 'supervised' : level
    if (LEVEL_RANK[needs] <= LEVEL_RANK[o.maxLevel]) out.push({ name, level, direct: false, requestable: true, why: central ? `needs your authorisation (${central})` : `${LEVEL_LABEL[level].toLowerCase()} — needs your authorisation` })
    else out.push({ name, level, direct: false, requestable: false, why: `above this agent’s maximum level (${LEVEL_LABEL[o.maxLevel]})` })
  }
  return out
}

// ---------------------------------------------------------------- planning
export interface PlanTask {
  key: string
  title: string
  objective: string
  deliverable: string
  kind: TaskKind
  department: string
  agent: string | null
  dependsOn: string[]
  important: boolean
}
export interface PlanSpecialist {
  key: string
  name: string
  department: string
  role: string
  specialization: string
  capabilities: string[]
  why: string
}
export interface Plan {
  summary: string
  tasks: PlanTask[]
  specialists: PlanSpecialist[]
}

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')

/** True when the dependency graph has a cycle (or a dependency on an unknown key). */
export function hasCycle(tasks: { key: string; dependsOn: string[] }[]): boolean {
  const keys = new Set(tasks.map((t) => t.key))
  const deps = new Map(tasks.map((t) => [t.key, t.dependsOn]))
  const state = new Map<string, 1 | 2>()
  const visit = (k: string): boolean => {
    if (!keys.has(k)) return true
    if (state.get(k) === 2) return false
    if (state.get(k) === 1) return true
    state.set(k, 1)
    for (const d of deps.get(k) ?? []) if (visit(d)) return true
    state.set(k, 2)
    return false
  }
  return tasks.some((t) => visit(t.key))
}

/**
 * Validate an AI-written plan against the real organisation and the limits. Unknown agents fall back to
 * their department (its director assigns); unknown departments, self- or unknown dependencies and cycles
 * are errors. Never trusts the model's output shape.
 */
export function validatePlan(raw: unknown, org: { departments: string[]; agents: { id: string; departmentId: string }[] }, limits: { maxTasks: number; maxSpecialists: number }): { plan: Plan | null; errors: string[] } {
  const errors: string[] = []
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const rawTasks = Array.isArray(r.tasks) ? r.tasks : []
  if (!rawTasks.length) errors.push('The plan has no tasks.')
  if (rawTasks.length > limits.maxTasks) errors.push(`The plan has ${rawTasks.length} tasks; the limit is ${limits.maxTasks}.`)
  const specialists: PlanSpecialist[] = []
  for (const s of (Array.isArray(r.specialists) ? r.specialists : []).slice(0, limits.maxSpecialists) as Record<string, unknown>[]) {
    const key = str(s.key, 40)
    const department = str(s.department, 40)
    if (!key || !str(s.name, 80) || !org.departments.includes(department)) {
      errors.push(`Specialist “${str(s.name, 80) || key || '?'}” is incomplete or in an unknown department.`)
      continue
    }
    specialists.push({ key, name: str(s.name, 80), department, role: str(s.role, 120) || str(s.name, 80), specialization: str(s.specialization, 200), capabilities: (Array.isArray(s.capabilities) ? s.capabilities : []).map((c) => str(c, 60)).filter(Boolean).slice(0, 8), why: str(s.why, 300) })
  }
  const agentDept = new Map(org.agents.map((a) => [a.id, a.departmentId]))
  const specialistDept = new Map(specialists.map((s) => [s.key, s.department]))
  const tasks: PlanTask[] = []
  const seen = new Set<string>()
  for (const t of rawTasks.slice(0, limits.maxTasks) as Record<string, unknown>[]) {
    const key = str(t.key, 40)
    const title = str(t.title, 160)
    const objective = typeof t.objective === 'string' ? t.objective.trim().slice(0, 2000) : ''
    if (!key || !title || !objective) {
      errors.push(`A task is missing its key, title or objective (${key || title || '?'}).`)
      continue
    }
    if (seen.has(key)) {
      errors.push(`Duplicate task key “${key}”.`)
      continue
    }
    seen.add(key)
    let agent = str(t.agent, 80) || null
    let department = str(t.department, 40)
    if (agent && agentDept.has(agent)) department = agentDept.get(agent)!
    else if (agent && specialistDept.has(agent)) department = specialistDept.get(agent)!
    else agent = null
    if (!org.departments.includes(department)) {
      errors.push(`Task “${title}” is assigned to an unknown department “${department || '—'}”.`)
      continue
    }
    const kind = (TASK_KINDS as string[]).includes(String(t.kind)) && t.kind !== 'synthesis' ? (t.kind as TaskKind) : 'analysis'
    const dependsOn = [...new Set((Array.isArray(t.dependsOn) ? t.dependsOn : []).map((d) => str(d, 40)).filter(Boolean))]
    if (dependsOn.includes(key)) errors.push(`Task “${title}” depends on itself.`)
    tasks.push({ key, title, objective, deliverable: str(t.deliverable, 300), kind, department, agent, dependsOn: dependsOn.filter((d) => d !== key), important: !!t.important })
  }
  const keys = new Set(tasks.map((t) => t.key))
  for (const t of tasks) for (const d of t.dependsOn) if (!keys.has(d)) errors.push(`Task “${t.title}” depends on an unknown task “${d}”.`)
  if (!errors.length && hasCycle(tasks)) errors.push('The task dependencies form a cycle.')
  if (errors.length) return { plan: null, errors }
  return { plan: { summary: str(r.summary, 600), tasks, specialists }, errors: [] }
}

/** Tasks whose dependencies are all complete (and that are waiting to start). Failed dependencies block. */
export function readyTasks<T extends { key: string; status: TaskStatus; dependsOn: string[]; held?: boolean }>(tasks: T[]): T[] {
  const status = new Map(tasks.map((t) => [t.key, t.status]))
  return tasks.filter((t) => t.status === 'pending' && !t.held && t.dependsOn.every((d) => status.get(d) === 'completed' || status.get(d) === 'skipped'))
}

/** Pending tasks that can never start because something they depend on failed or was cancelled. */
export function blockedTasks<T extends { key: string; status: TaskStatus; dependsOn: string[] }>(tasks: T[]): T[] {
  const status = new Map(tasks.map((t) => [t.key, t.status]))
  const dead = new Set<string>()
  let changed = true
  while (changed) {
    changed = false
    for (const t of tasks)
      if (t.status === 'pending' && !dead.has(t.key) && t.dependsOn.some((d) => status.get(d) === 'failed' || status.get(d) === 'cancelled' || dead.has(d))) {
        dead.add(t.key)
        changed = true
      }
  }
  return tasks.filter((t) => dead.has(t.key))
}

/** Completion as a fraction of tasks finished (completed or skipped), not of time. */
export function progressOf(tasks: { status: TaskStatus }[]): number {
  if (!tasks.length) return 0
  return tasks.filter((t) => t.status === 'completed' || t.status === 'skipped').length / tasks.length
}

// ---------------------------------------------------------------- dynamic specialists
/** Words that say what an agent does (for "does an existing agent already fit?"). */
export function profileWords(a: { name: string; role: string; specialization: string; capabilities: string[] }): Set<string> {
  return new Set(`${a.name} ${a.role} ${a.specialization} ${a.capabilities.join(' ')}`.toLowerCase().match(/[a-z][a-z0-9]{3,}/g)?.filter((w) => !GENERIC.has(w)) ?? [])
}
const GENERIC = new Set(['agent', 'specialist', 'analyst', 'research', 'researcher', 'analysis', 'director', 'department', 'expert', 'temporary', 'with', 'from', 'that', 'this', 'their', 'into', 'about'])

/**
 * Whether creating a specialist is worth it: never for a trivial mission (fewer than 2 tasks), never past
 * the cap, and never when an active agent already covers most of what the specialist would do.
 */
export function specialistWorthIt(s: Pick<PlanSpecialist, 'name' | 'role' | 'specialization' | 'capabilities'>, o: { missionTasks: number; assignedTasks: number; activeTemporary: number; maxTemporary: number; existing: { name: string; role: string; specialization: string; capabilities: string[] }[] }): { ok: boolean; why: string } {
  if (o.assignedTasks < 1) return { ok: false, why: 'no task is assigned to it' }
  if (o.missionTasks < 2) return { ok: false, why: 'the mission is too small to justify a new agent' }
  if (o.activeTemporary >= o.maxTemporary) return { ok: false, why: `the limit of ${o.maxTemporary} temporary agents is reached` }
  const want = profileWords({ ...s, capabilities: s.capabilities })
  if (!want.size) return { ok: false, why: 'it does not say what it specialises in' }
  for (const e of o.existing) {
    const have = profileWords(e)
    const overlap = [...want].filter((w) => have.has(w)).length / want.size
    if (overlap >= 0.6) return { ok: false, why: `${e.name} already covers it` }
  }
  return { ok: true, why: 'no existing agent covers this specialisation' }
}

// ---------------------------------------------------------------- model routing and cost
export interface ProviderModels {
  provider: string
  main: string
  utility: string | null
}

/** The model for each tier: your override, else the provider's utility model for light work and its main model otherwise. */
export function tierModels(p: ProviderModels, overrides: Record<ModelTier, string | null>): Record<ModelTier, string> {
  return { light: overrides.light ?? p.utility ?? p.main, standard: overrides.standard ?? p.main, deep: overrides.deep ?? p.main }
}

/** The tier a task needs: planning, synthesis and reviews need the most reasoning; routine operations the least. */
export function tierFor(kind: TaskKind | 'plan' | 'verify', agentTier: ModelTier): ModelTier {
  const need: ModelTier = kind === 'plan' || kind === 'synthesis' || kind === 'verify' || kind === 'review' ? 'deep' : kind === 'operations' ? 'light' : 'standard'
  return TIER_RANK[agentTier] > TIER_RANK[need] ? agentTier : need
}

/** Cost of one call from your configured prices (USD per 1M tokens), or null when no price is set. */
export function costOf(model: string, input: number, output: number, prices: WorkforceSettings['prices']): number | null {
  const p = prices[model]
  if (!p) return null
  return (input * p.input + output * p.output) / 1_000_000
}

// ---------------------------------------------------------------- performance
export interface AgentStats {
  finished: number
  completed: number
  failed: number
  verifiedPassed: number
  verifiedFailed: number
  unverifiable: number
  reviews: number
  reviewScoreSum: number
  retries: number
  revisions: number
  corrections: number
  avgMs: number | null
  tokens: number
}

/**
 * Reliability, and how it is calculated (shown with it): the share of finished tasks that completed,
 * multiplied by the share of machine-checked results that passed verification. Below 3 finished tasks
 * there is not enough data and no score is given.
 */
export function reliability(s: Pick<AgentStats, 'finished' | 'completed' | 'verifiedPassed' | 'verifiedFailed'>): { score: number | null; explain: string } {
  if (s.finished < 3) return { score: null, explain: `Not enough data (${s.finished} finished task${s.finished === 1 ? '' : 's'}; needs 3).` }
  const completion = s.completed / s.finished
  const checked = s.verifiedPassed + s.verifiedFailed
  const verification = checked ? s.verifiedPassed / checked : 1
  return { score: completion * verification, explain: `${s.completed}/${s.finished} finished tasks completed × ${checked ? `${s.verifiedPassed}/${checked} checked results passed verification` : 'no machine-checkable results yet (counted as 1)'}.` }
}

// ---------------------------------------------------------------- avatars
/** A stable avatar from the agent's own name and department (initials and a department hue). */
export function avatarOf(a: { name: string; departmentId: string }): { initials: string; hue: number } {
  const words = a.name.replace(/\b(agent|of|the|and|director)\b/gi, ' ').trim().split(/\s+/).filter(Boolean)
  const initials = (words.length >= 2 ? words[0][0] + words[1][0] : (words[0] ?? a.name).slice(0, 2)).toUpperCase()
  const hue = DEPARTMENT_HUE[a.departmentId] ?? [...a.departmentId].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7)
  return { initials, hue }
}
export const DEPARTMENT_HUE: Record<string, number> = { research: 192, engineering: 265, finance: 145, business: 38, operations: 330 }

// ---------------------------------------------------------------- the initial organisation
export interface SeedAgent {
  id: string
  name: string
  role: string
  specialization: string
  capabilities: string[]
  tools: string[]
  maxLevel: ActionLevel
  modelTier: ModelTier
}
export interface SeedDepartment {
  id: string
  name: string
  objective: string
  kgBranch: string
  director: SeedAgent
  agents: SeedAgent[]
}

const A = (id: string, name: string, role: string, specialization: string, capabilities: string[], tools: string[], maxLevel: ActionLevel = 'independent', modelTier: ModelTier = 'standard'): SeedAgent => ({ id, name, role, specialization, capabilities, tools, maxLevel, modelTier })
const KG = ['knowledge_search', 'knowledge_explain']
const WEB = ['web_search', 'web_read']
const SONIC = ['sonic_find', 'sonic_analyze', 'sonic_compose', 'sonic_explain', 'sonic_edit', 'sonic_render', 'sonic_experiment', 'sonic_export']

export const SEED_ORG: SeedDepartment[] = [
  {
    id: 'research',
    name: 'Research Intelligence',
    objective: 'Research, collect information, evaluate sources, identify patterns and produce evidence-based reports.',
    kgBranch: 'intelligence',
    director: A('research-director', 'Director of Research Intelligence', 'Department director', 'Plans research, assigns researchers, reviews evidence quality and reports to JARVIS', ['research planning', 'source evaluation', 'evidence review', 'report synthesis'], [...WEB, ...KG, 'memory_search', 'library_search', 'notes_search', 'notes_get', 'notes_create', 'news_headlines'], 'supervised', 'deep'),
    agents: [
      A('web-research', 'Web Research Agent', 'Web researcher', 'Finds and reads current web sources and extracts what they say, with citations', ['web search', 'source reading', 'citation', 'news'], [...WEB, 'news_headlines', ...KG, 'notes_create']),
      A('scientific-research', 'Scientific Research Agent', 'Scientific researcher', 'Astronomy and science research using JARVIS’s indexed literature and exoplanet data', ['scientific literature', 'astronomy', 'exoplanets', 'methodology'], ['science_status', 'science_candidates', 'science_library', ...WEB, ...KG]),
      A('competitor-intel', 'Competitor Intelligence Agent', 'Competitor analyst', 'Maps competitors, products, pricing and positioning from public sources', ['competitors', 'market positioning', 'product comparison'], [...WEB, 'opp_list', 'opp_get', ...KG]),
      A('fact-verification', 'Fact Verification Agent', 'Fact checker', 'Checks claims against independent sources and flags what cannot be confirmed', ['fact checking', 'source cross-checking', 'claim verification'], ['research_workspace', ...WEB, ...KG, 'memory_search']),
      A('data-collection', 'Data Collection Agent', 'Data collector', 'Gathers structured data from authorised sources: the web, your documents and Notion', ['data gathering', 'structured extraction', 'documents', 'notion'], [...WEB, 'library_search', 'notion_search', 'notion_read', 'notion_query_database'], 'independent', 'light'),
      A('academic-research', 'Academic Research Agent', 'Academic researcher', 'Finds and summarises academic papers and their methods and findings', ['academic papers', 'literature review', 'methods'], ['research_workspace', 'science_library', ...WEB, ...KG])
    ]
  },
  {
    id: 'engineering',
    name: 'Software Engineering Intelligence',
    objective: 'Develop software, investigate errors, implement features, test changes and review code — through the Software Engineering module (isolated branches, sandboxed checks, merges only with your approval).',
    kgBranch: 'engineering',
    director: A('engineering-director', 'Director of Software Engineering', 'Department director', 'Turns objectives into engineering work, assigns engineers and reviews their results', ['technical planning', 'architecture review', 'delivery'], ['eng_status', 'eng_ask', 'eng_task', 'autonomy_log', ...KG], 'supervised', 'deep'),
    agents: [
      A('software-architect', 'Software Architect Agent', 'Software architect', 'Designs architectures and evaluates the structure and dependencies of connected repositories', ['architecture', 'system design', 'dependencies', 'technical risk'], ['eng_ask', 'eng_status', ...KG, ...WEB], 'independent', 'deep'),
      A('development', 'Development Agent', 'Software developer', 'Implements features by starting development tasks in isolated branches (with your authorisation)', ['implementation', 'features', 'refactoring'], ['eng_ask', 'eng_status', 'eng_task'], 'supervised'),
      A('debugging', 'Debugging Agent', 'Debugger', 'Investigates errors and traces them to a root cause', ['debugging', 'root cause analysis', 'stack traces'], ['eng_ask', 'eng_status', 'eng_task'], 'supervised'),
      A('testing', 'Testing Agent', 'Test engineer', 'Runs the affected tests in the sandbox and reports results', ['testing', 'test selection', 'regressions'], ['eng_status', 'eng_task', 'eng_ask'], 'supervised', 'light'),
      A('code-review', 'Code Review Agent', 'Code reviewer', 'Reviews changes for correctness, security and maintainability', ['code review', 'correctness', 'maintainability'], ['eng_status', 'eng_ask', 'eng_task'], 'supervised'),
      A('documentation', 'Documentation Agent', 'Technical writer', 'Writes technical documentation and implementation reports', ['documentation', 'technical writing', 'reports'], ['eng_ask', 'notes_create', 'notes_search', 'notion_create_page'], 'supervised', 'light'),
      A('security-review', 'Security Review Agent', 'Security reviewer', 'Reviews code and dependencies for security issues', ['security', 'vulnerabilities', 'dependency audit'], ['eng_ask', 'eng_status', 'autonomy_log', ...WEB]),
      A('cybersecurity', 'Cybersecurity Agent', 'Security analyst', 'Watches your accounts, exposed credentials, devices and permissions, investigates alerts and writes incident reports. It advises; changes need your approval', ['security', 'incident response', 'breach monitoring', 'threat analysis'], ['security_centre', 'anomaly_detection', ...WEB])
    ]
  },
  {
    id: 'finance',
    name: 'Financial Intelligence',
    objective: 'Analyse financial information, perform calculations and produce research. Informational only: never executes transactions; investment conclusions are for your review.',
    kgBranch: 'finance',
    director: A('finance-director', 'Director of Financial Intelligence', 'Department director', 'Coordinates financial analysis and checks calculations before results reach you', ['financial planning', 'calculation review', 'risk oversight'], ['finance_overview', 'tickr_portfolio', 'tickr_quote', 'tickr_recommendation', ...KG], 'independent', 'deep'),
    agents: [
      A('market-research', 'Market Research Agent', 'Market researcher', 'Researches securities, sectors and market news through TickR and the web', ['markets', 'securities', 'sector research', 'news'], ['tickr_quote', 'tickr_company', 'tickr_news', 'tickr_search', ...WEB]),
      A('portfolio-analysis', 'Portfolio Analysis Agent', 'Portfolio analyst', 'Analyses your portfolio’s composition, performance and concentration', ['portfolio', 'allocation', 'performance'], ['tickr_portfolio', 'finance_overview', 'tickr_quote', 'tickr_recommendation']),
      A('financial-modelling', 'Financial Modelling Agent', 'Financial modeller', 'Builds projections and affordability models from your ledger', ['forecasting', 'modelling', 'affordability', 'cash flow'], ['finance_forecast', 'finance_afford', 'finance_overview', 'finance_spending']),
      A('risk-analysis', 'Risk Analysis Agent', 'Risk analyst', 'Assesses concentration, volatility and downside risks', ['risk', 'volatility', 'concentration', 'scenarios'], ['tickr_portfolio', 'tickr_recommendation', 'tickr_company', 'finance_overview']),
      A('business-valuation', 'Business Valuation Agent', 'Valuation analyst', 'Values businesses from fundamentals and comparable companies', ['valuation', 'fundamentals', 'comparables'], ['tickr_company', ...WEB])
    ]
  },
  {
    id: 'business',
    name: 'Business Intelligence',
    objective: 'Analyse business opportunities, develop strategies, research markets and create business plans.',
    kgBranch: 'strategy',
    director: A('business-director', 'Director of Business Intelligence', 'Department director', 'Sets business strategy work, assigns strategists and reviews plans', ['strategy', 'business planning', 'prioritisation'], ['opp_list', 'opp_get', ...WEB, ...KG, 'notes_create'], 'supervised', 'deep'),
    agents: [
      A('business-development', 'Business Development Agent', 'Business developer', 'Finds partnerships, channels and growth paths', ['partnerships', 'growth', 'channels'], ['opp_list', 'opp_get', ...WEB]),
      A('market-opportunity', 'Market Opportunity Agent', 'Opportunity analyst', 'Sizes and evaluates market opportunities from evidence', ['market sizing', 'demand evidence', 'opportunity scoring'], ['opp_list', 'opp_get', 'opp_scan', ...WEB]),
      A('marketing', 'Marketing Agent', 'Marketer', 'Positioning, messaging and go-to-market plans', ['positioning', 'messaging', 'go-to-market'], [...WEB, 'notes_create']),
      A('sales-strategy', 'Sales Strategy Agent', 'Sales strategist', 'Pricing, sales motion and customer acquisition plans', ['pricing', 'sales process', 'acquisition'], [...WEB, 'notes_create']),
      A('product-development', 'Product Development Agent', 'Product manager', 'Turns opportunities into product requirements and roadmaps', ['product requirements', 'roadmaps', 'user needs'], ['opp_get', 'eng_ask', ...WEB, 'notes_create']),
      A('competitive-strategy', 'Competitive Strategy Agent', 'Competitive strategist', 'Differentiation and competitive response', ['differentiation', 'competitive response', 'moats'], [...WEB, 'opp_list', ...KG])
    ]
  },
  {
    id: 'operations',
    name: 'Operations Intelligence',
    objective: 'Coordinate projects, maintain workflows, organise approved files and monitor deadlines.',
    kgBranch: 'performance',
    director: A('operations-director', 'Director of Operations', 'Department director', 'Coordinates projects and deadlines across JARVIS and assigns operations work', ['coordination', 'deadlines', 'workflow oversight'], ['tasks_list', 'project_overview', 'performance_status', 'calendar_list', 'list_jobs', 'notes_search'], 'supervised', 'standard'),
    agents: [
      A('task-management', 'Task Management Agent', 'Task manager', 'Keeps JARVIS Tasks organised: finds incomplete and overdue work, drafts tasks', ['tasks', 'prioritisation', 'overdue work'], ['tasks_list', 'project_overview', 'tasks_add', 'tasks_update', 'tasks_complete'], 'supervised', 'light'),
      A('scheduling', 'Scheduling Agent', 'Scheduler', 'Reads your calendar and reminders, finds conflicts and free time, proposes events', ['calendar', 'conflicts', 'free time', 'reminders'], ['calendar_list', 'calendar_conflicts', 'search_calendar_events', 'reminders_list', 'calendar_create', 'reminders_create'], 'supervised', 'light'),
      A('workflow-automation', 'Workflow Automation Agent', 'Automation engineer', 'Designs recurring jobs and automations on the job engine', ['automation', 'recurring jobs', 'workflows'], ['workflows', 'operations_status', 'list_jobs', 'schedule_job', 'autonomy_log'], 'supervised', 'light'),
      A('file-organization', 'File Organization Agent', 'File organiser', 'Organises folders you authorised in the Document Centre', ['file organisation', 'duplicates', 'clutter'], ['documents_status', 'documents_find', 'documents_suggestions', 'documents_organize'], 'supervised', 'light'),
      A('quality-assurance', 'Quality Assurance Agent', 'QA analyst', 'Checks deliverables and work quality across departments', ['quality checks', 'acceptance criteria', 'consistency'], ['operations_status', 'tasks_list', 'eng_status', ...KG, 'memory_search']),
      A('project-coordination', 'Project Coordination Agent', 'Project coordinator', 'Tracks project progress, goals and deadline risk', ['project tracking', 'goals', 'deadline risk', 'forecasts'], ['project_overview', 'tasks_list', 'performance_status', 'performance_forecast', 'notes_create'], 'independent', 'light')
    ]
  },
  {
    id: 'sonic',
    name: 'Sonic Intelligence',
    objective: 'Analyse sound mathematically, explain it, and turn sounds, melodies, MIDI and briefs into original, well-mixed compositions — with provenance and licensing tracked.',
    kgBranch: 'sonic',
    director: A('sonic-engineer', 'Sonic Engineer', 'Department director', 'Leads the audio team: plans analysis, composition, sound design, mixing and quality checks, and reports to JARVIS', ['audio analysis', 'composition', 'arrangement', 'mixing and mastering', 'quality review'], [...SONIC, 'sonic_generate', 'sonic_import', ...KG], 'supervised', 'deep'),
    agents: [
      A('audio-analyst', 'Audio Analyst', 'Audio analyst', 'Measures sounds: level and loudness, pitch, spectrum and partials, envelope, onsets, tempo and key; labels the sound type from measured features', ['signal analysis', 'pitch tracking', 'spectral analysis', 'loudness'], ['sonic_find', 'sonic_analyze', 'sonic_experiment']),
      A('music-theorist', 'Music Theorist', 'Music theorist', 'Interprets measurements musically and explains keys, scales, progressions, voice leading, rhythm, meter and form', ['harmony', 'counterpoint', 'form', 'rhythm and meter'], ['sonic_find', 'sonic_analyze', 'sonic_explain', ...KG]),
      A('composer', 'Composer', 'Composer', 'Writes original music from a sound, a melody, a MIDI idea or a brief, and develops motifs into themes', ['motif development', 'melody', 'harmony', 'genre writing'], ['sonic_compose', 'sonic_explain', 'sonic_edit', 'sonic_find']),
      A('arranger', 'Arranger', 'Arranger', 'Chooses instruments and parts for each section and regenerates tracks or sections that do not work', ['orchestration', 'arrangement', 'instrumentation'], ['sonic_explain', 'sonic_edit', 'sonic_render']),
      A('sound-designer', 'Sound Designer', 'Sound designer', 'Designs timbres with additive, subtractive, FM, wavetable and granular synthesis and runs laboratory experiments on sounds', ['synthesis', 'sound design', 'signal processing'], ['sonic_experiment', 'sonic_edit', 'sonic_analyze', 'sonic_find']),
      A('audio-engineer', 'Audio Engineer', 'Mix and mastering engineer', 'Balances, pans, EQs, compresses, adds space, automates and masters to a loudness target; renders and exports', ['mixing', 'mastering', 'loudness', 'export'], ['sonic_edit', 'sonic_render', 'sonic_explain', 'sonic_export']),
      A('quality-evaluator', 'Quality Evaluator', 'Quality evaluator', 'Checks notes in key and range, voice-leading errors, clipping, loudness and true peak, and reports what to fix', ['quality review', 'technical checks', 'musical coherence'], ['sonic_explain', 'sonic_analyze', 'sonic_render'], 'independent', 'light')
    ]
  },
  {
    id: 'core',
    name: 'Core Intelligence',
    objective: 'Plan long-term objectives, prepare the user’s day, keep memory in order, and turn JARVIS’s own records and files into useful answers.',
    kgBranch: 'brain',
    director: A('strategic-planning', 'Strategic Planning Agent', 'Strategic planner', 'Plans long-term objectives, compares options, finds risks and recommends what to do first', ['strategic planning', 'scenario analysis', 'risk assessment', 'prioritisation', 'objectives'], ['centre_status', 'performance_status', 'opp_list', 'opp_get', 'tasks_list', ...KG, 'memory_search'], 'supervised', 'deep'),
    agents: [
      A('personal-assistant', 'Personal Assistant Agent', 'Personal assistant', 'Prepares the day from tasks, calendar and objectives, and drafts notes and tasks', ['daily planning', 'reminders', 'organisation', 'preparation'], ['tasks_list', 'tasks_add', 'calendar_list', 'calendar_conflicts', 'notes_search', 'notes_create', 'centre_status', 'memory_search'], 'supervised'),
      A('memory-management', 'Memory Management Agent', 'Memory curator', 'Finds duplicate, outdated and conflicting memories and proposes what to keep. Changes need your approval', ['memory review', 'duplicates', 'contradictions', 'knowledge upkeep'], ['memory_search', ...KG], 'supervised'),
      A('data-analysis', 'Data Analysis Agent', 'Data analyst', 'Turns JARVIS’s records into checked figures, trends and clear summaries', ['data analysis', 'statistics', 'trends', 'reporting'], ['centre_status', 'performance_status', 'library_search', ...KG]),
      A('file-intelligence', 'File Intelligence Agent', 'File analyst', 'Finds, summarises and connects your indexed documents. It never moves or deletes files', ['documents', 'file search', 'summaries', 'connections'], ['library_search', 'documents_find', 'documents_status', ...KG, 'notes_create'])
    ]
  }
]

/** System instructions written from an agent's own profile (also used for dynamically created agents). */
export function instructionsFor(a: { name: string; role: string; specialization: string; capabilities: string[] }, departmentName: string): string {
  return `You are ${a.name}, the ${a.role.toLowerCase()} in JARVIS's ${departmentName} department. Focus: ${a.specialization || a.role}. Strengths: ${a.capabilities.join(', ') || 'general'}. Work only on your assigned task, back every claim with evidence from your tools, mark estimates and assumptions, and say plainly what you could not verify.`
}

// ---------------------------------------------------------------- views (what the interface receives)
export type AgentView = Agent & { avatar: { initials: string; hue: number }; departmentName: string; supervisorName: string }
export type MissionListItem = Mission & { progress: number }
export type MessageView = WfMessage & { senderName: string; recipientName: string; missionTitle: string }
export interface WfOverview {
  settings: WorkforceSettings
  jarvis: { state: 'idle' | 'planning' | 'synthesizing' | 'reviewing'; detail: string }
  paused: boolean
  counts: { agents: number; active: number; idle: number; awaitingApproval: number; temporary: number; missionsActive: number; missionsCompleted: number; missionsFailed: number; approvalsPending: number; tasksRunning: number; tasksQueued: number }
  resources: { tokensToday: number; dailyTokens: number; usdToday: number | null; unpricedCalls: number; callsToday: number; errorsToday: number; concurrency: { active: number; max: number } }
  workload: { id: string; name: string; running: number; queued: number; waiting: number; agents: number }[]
  departments: Department[]
  agents: AgentView[]
  assignments: { taskId: string; missionId: string; agentId: string | null; title: string; status: TaskStatus; mission: string }[]
  missions: MissionListItem[]
}
export interface ToolDecisionView extends ToolDecision {
  description: string
}
export interface WfHistoryRow {
  id: number
  at: string
  entity: string
  entityId: string
  action: string
  before: unknown
  after: unknown
  actor: string
  reason: string
}
export interface AgentProfileView {
  agent: AgentView
  stats: AgentStats
  reliability: { score: number | null; explain: string }
  tools: ToolDecisionView[]
  current: (WfTask & { missionTitle: string }) | null
  tasks: (WfTask & { missionTitle: string })[]
  messages: MessageView[]
  memory: WfMemory[]
  history: WfHistoryRow[]
  reports: { id: string; name: string }[]
}
export interface DepartmentView {
  department: Department
  director: AgentView | null
  agents: (AgentView & { stats: AgentStats })[]
  current: Mission[]
  completed: Mission[]
  totals: { finished: number; completed: number; failed: number; verifiedPassed: number; verifiedFailed: number; tokens: number }
  reliability: { score: number | null; explain: string }
  memory: WfMemory[]
  archived: AgentView[]
}
export type TaskView = WfTask & { agentName: string; departmentName: string; blocked: boolean; agentState: AgentState | null }
export interface MissionUsageRow {
  model: string
  tier: string
  purpose: string
  calls: number
  input: number
  output: number
  usd: number | null
  errors: number
}
export interface MissionView {
  mission: Mission
  progress: number
  stage: string
  tasks: TaskView[]
  departments: { id: string; name: string }[]
  agents: { id: string; name: string }[]
  messages: MessageView[]
  approvals: WfApproval[]
  usage: MissionUsageRow[]
}
export type ApprovalView = WfApproval & { agentName: string; missionTitle: string; toolDescription: string }
export interface UsageSummary {
  calls: number
  errors: number
  input: number
  output: number
  usd: number
  unpriced: number
  unreported: number
  byModel: { model: string; tier: string; calls: number; input: number; output: number; usd: number | null; errors: number; avgMs: number }[]
  byDay: { day: string; tokens: number; usd: number; calls: number }[]
}
export interface WfAnalysis {
  at: string
  findings: { kind: string; title: string; detail: string; applied: boolean }[]
}
export interface PerformanceView {
  since: string
  agents: { id: string; name: string; departmentId: string; kind: AgentKind; lifecycle: 'active' | 'archived'; stats: AgentStats; reliability: { score: number | null; explain: string } }[]
  departments: { id: string; name: string; finished: number; completed: number; failed: number; avgMs: number | null; tokens: number }[]
  history: { day: string; completed: number; failed: number; cancelled: number; avgMs: number | null }[]
  verification: { passed: number; failed: number; unverifiable: number }
  usage: UsageSummary
  analysis: WfAnalysis | null
}
export interface WfToolInfo {
  name: string
  description: string
  category: string
  risk: 'safe' | 'confirm' | 'always-confirm'
  level: ActionLevel | 'unavailable'
  central: string | null
}
