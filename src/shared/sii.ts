// SELF-IMPROVEMENT INTELLIGENCE (SII): shared model. Two domains on one improvement infrastructure:
//   • JARVIS Evolution — measure JARVIS, find weaknesses, propose, experiment in isolation, deploy only
//     with approval, verify, record.
//   • Human Development — the user's skills, assessments, plans, insights and reviews (goals are
//     Performance Intelligence goals; nothing is duplicated).
// Pure rules live here (lifecycle, permission levels, scoring, criteria) so they are unit-tested and the
// same everywhere. Every number shown is either a measurement (origin 'measured') or clearly labelled
// AI output (origin 'ai'); nothing is invented.

// ---------------------------------------------------------------- lifecycle

export const PROPOSAL_STATUSES = ['identified', 'under_analysis', 'proposed', 'awaiting_approval', 'approved', 'rejected', 'experimenting', 'testing', 'ready_for_deployment', 'deployed', 'verified', 'failed', 'rolled_back', 'archived'] as const
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number]

export const STATUS_LABEL: Record<ProposalStatus, string> = {
  identified: 'Identified',
  under_analysis: 'Under analysis',
  proposed: 'Proposed',
  awaiting_approval: 'Awaiting approval',
  approved: 'Approved',
  rejected: 'Rejected',
  experimenting: 'Experimenting',
  testing: 'Testing',
  ready_for_deployment: 'Ready for deployment',
  deployed: 'Deployed',
  verified: 'Verified',
  failed: 'Failed',
  rolled_back: 'Rolled back',
  archived: 'Archived'
}

/** MONITOR → IDENTIFY → PROPOSE → ASSESS → APPROVE → EXPERIMENT → TEST → EVALUATE → DEPLOY → VERIFY → RECORD. */
export const TRANSITIONS: Record<ProposalStatus, ProposalStatus[]> = {
  identified: ['under_analysis', 'proposed', 'rejected', 'archived'],
  under_analysis: ['proposed', 'rejected', 'archived'],
  proposed: ['awaiting_approval', 'rejected', 'archived'],
  awaiting_approval: ['approved', 'rejected'],
  approved: ['experimenting', 'ready_for_deployment', 'archived'],
  experimenting: ['testing', 'failed'],
  testing: ['ready_for_deployment', 'failed'],
  ready_for_deployment: ['deployed', 'archived'],
  deployed: ['verified', 'failed', 'rolled_back'],
  verified: ['rolled_back', 'archived'],
  failed: ['proposed', 'rolled_back', 'archived'],
  rolled_back: ['proposed', 'archived'],
  rejected: ['proposed', 'archived'],
  archived: []
}

/** Transitions only the user can make (approval and rejection are decisions, never JARVIS's own). */
export const USER_ONLY: Partial<Record<ProposalStatus, true>> = { approved: true, rejected: true }

export function canTransition(from: ProposalStatus, to: ProposalStatus): boolean {
  return TRANSITIONS[from].includes(to)
}

// ---------------------------------------------------------------- governance

/**
 * L0 observe (monitor, analyse, research, propose, report) · L1 low-risk (isolated experiments, tests,
 * reversible configuration within limits, diagnostics) · L2 significant (production code, dependencies,
 * schema, external service configuration: explicit approval) · L3 critical (security, permissions,
 * destructive, authentication, core architecture: explicit approval, confirmed twice).
 */
export type Level = 0 | 1 | 2 | 3
export const LEVEL_LABEL: Record<Level, string> = { 0: 'Observation', 1: 'Low-risk operation', 2: 'Significant change', 3: 'Critical operation' }

export type SiiAction =
  | 'monitor'
  | 'analyze'
  | 'research'
  | 'propose'
  | 'report'
  | 'experiment'
  | 'run-tests'
  | 'diagnostics'
  | 'config-reversible'
  | 'docs'
  | 'deploy-code'
  | 'dependencies'
  | 'schema'
  | 'external-config'
  | 'architecture'
  | 'security'
  | 'permissions'
  | 'destructive'
  | 'authentication'
  | 'critical-infrastructure'
  | 'rollback'

export const ACTION_LEVEL: Record<SiiAction, Level> = {
  monitor: 0,
  analyze: 0,
  research: 0,
  propose: 0,
  report: 0,
  experiment: 1,
  'run-tests': 1,
  diagnostics: 1,
  'config-reversible': 1,
  docs: 1,
  'deploy-code': 2,
  dependencies: 2,
  schema: 2,
  'external-config': 2,
  architecture: 2,
  // Undoing a deployment restores a known state, but it changes production: it needs the user too.
  rollback: 2,
  security: 3,
  permissions: 3,
  destructive: 3,
  authentication: 3,
  'critical-infrastructure': 3
}

export interface GovernanceState {
  /** SII on/off (monitoring and everything else). */
  enabled: boolean
  /** Emergency pause: nothing autonomous runs, nothing deploys, until the user resumes. */
  paused: boolean
  /** Global switch for anything JARVIS starts on its own (schedules); user-started actions still work. */
  autonomous: boolean
  /** Whether JARVIS may run Level 1 operations on its own (otherwise they wait for the user to start them). */
  level1Autonomous: boolean
}

export const DEFAULT_GOVERNANCE: GovernanceState = { enabled: true, paused: false, autonomous: true, level1Autonomous: true }

export type Actor = 'user' | 'jarvis' | 'system'

export interface Decision {
  allowed: boolean
  level: Level
  /** True when a recorded user approval is required (and must be checked by the caller's approval id). */
  needsApproval: boolean
  /** Confirmations needed (L3: two). */
  confirmations: number
  reason: string
}

/**
 * The permission rule, enforced in the main process. Settings can only make JARVIS stricter: Level 2 and
 * Level 3 always need an approval, whatever the settings say, and no actor can change that.
 */
export function decide(action: SiiAction, actor: Actor, g: GovernanceState): Decision {
  const level = ACTION_LEVEL[action]
  const base = { level, needsApproval: level >= 2, confirmations: level === 3 ? 2 : level === 2 ? 1 : 0 }
  if (!g.enabled) return { ...base, allowed: false, reason: 'Self-Improvement Intelligence is turned off.' }
  if (g.paused && actor !== 'user') return { ...base, allowed: false, reason: 'Emergency pause is on: nothing runs on its own until you resume.' }
  if (g.paused && level >= 1) return { ...base, allowed: false, reason: 'Emergency pause is on: resume before running experiments or changes.' }
  // With autonomous operations off, only passive measurement continues on its own.
  if (actor !== 'user' && !g.autonomous) return { ...base, allowed: action === 'monitor', reason: action === 'monitor' ? 'Passive monitoring continues.' : 'Autonomous operations are switched off.' }
  if (actor !== 'user' && level === 1 && !g.level1Autonomous) return { ...base, allowed: false, reason: 'Level 1 operations wait for you to start them (Settings).' }
  if (level >= 2) return { ...base, allowed: true, reason: level === 3 ? 'Critical: needs your explicit approval, confirmed twice.' : 'Significant change: needs your explicit approval.' }
  return { ...base, allowed: true, reason: level === 0 ? 'Observation: allowed.' : 'Low-risk, isolated or reversible: allowed.' }
}

// ---------------------------------------------------------------- proposals

export type Origin = 'measured' | 'ai' | 'user'
export type ProposalKind = 'investigate' | 'code' | 'model' | 'config' | 'research'

export interface Evidence {
  kind: 'metric' | 'capability' | 'error' | 'record' | 'source' | 'experiment' | 'note'
  /** What it points at (metric key, capability id, table:id, URL). */
  ref: string
  summary: string
  /** A measurement JARVIS took (true) or a claim (AI or user) (false). */
  measured: boolean
  at?: string
}

export type Op = '<=' | '>=' | '<' | '>'
export interface Criterion {
  /** Metric measured in the experiment (or after deployment). */
  metric: string
  op: Op
  /** Absolute target, or relative to the baseline when `relative` is set (e.g. 0.85 → ≤ 85 % of baseline). */
  target: number
  relative?: boolean
  describe: string
}

export interface Proposal {
  id: string
  title: string
  description: string
  problem: string
  evidence: Evidence[]
  origin: Origin
  kind: ProposalKind
  benefit: string
  complexity: 'low' | 'medium' | 'high'
  level: Level
  cost: string
  successCriteria: Criterion[]
  permissions: string[]
  dependencies: string[]
  status: ProposalStatus
  capabilityId: string | null
  /** Kind-specific plan (e.g. { candidateModel } or { objective }). */
  plan: Record<string, unknown>
  /** Deployment record: what changed and how to undo it. */
  deployment: { at: string; what: string; undo: Record<string, unknown> } | null
  priority: number
  createdAt: string
  updatedAt: string
}

/** Priority from impact, complexity, cost and risk (higher first). Deterministic, so it can be explained. */
export function priorityOf(p: { impact: 1 | 2 | 3; complexity: 'low' | 'medium' | 'high'; level: Level; measured: boolean }): number {
  const c = { low: 3, medium: 2, high: 1 }[p.complexity]
  return p.impact * 10 + c * 3 + (3 - p.level) * 2 + (p.measured ? 4 : 0)
}

/** Did a measured value meet the criterion (against the baseline when relative)? null when unmeasured. */
export function meets(c: Criterion, value: number | null, baseline: number | null): boolean | null {
  if (value === null || Number.isNaN(value)) return null
  const target = c.relative ? (baseline === null ? null : baseline * c.target) : c.target
  if (target === null) return null
  return c.op === '<=' ? value <= target : c.op === '>=' ? value >= target : c.op === '<' ? value < target : value > target
}

/** An improvement succeeds only when every predefined criterion was measured and met. */
export function evaluateCriteria(criteria: Criterion[], measured: Record<string, number | null>, baseline: Record<string, number | null>): { ok: boolean; results: { criterion: Criterion; value: number | null; baseline: number | null; met: boolean | null }[] } {
  const results = criteria.map((c) => ({ criterion: c, value: measured[c.metric] ?? null, baseline: baseline[c.metric] ?? null, met: meets(c, measured[c.metric] ?? null, baseline[c.metric] ?? null) }))
  return { ok: results.length > 0 && results.every((r) => r.met === true), results }
}

// ---------------------------------------------------------------- capabilities

export interface CriterionScore {
  id: string
  label: string
  weight: number
  /** 0–1, or null when there is not enough evidence to score it. */
  score: number | null
  evidence: string
  samples: number
}

export interface CapabilityAssessment {
  at: string
  /** 0–100, or null when fewer than `minCriteria` criteria have evidence. */
  score: number | null
  criteria: CriterionScore[]
  note: string
}

export interface Capability {
  id: string
  name: string
  description: string
  functionality: string[]
  dependencies: string[]
  limitations: string[]
  status: 'online' | 'idle' | 'processing' | 'degraded' | 'offline' | 'attention' | 'unknown'
  lastAssessedAt: string | null
  assessment: CapabilityAssessment | null
  proposals: { id: string; title: string; status: ProposalStatus }[]
  benchmarks: { key: string; label: string; value: number; unit: string; at: string }[]
}

export interface ScoringConfig {
  weights: { availability: number; reliability: number; latency: number; benchmark: number }
  /** A criterion needs at least this many observations to be scored. */
  minSamples: number
  /** A capability needs at least this many scored criteria to get a score at all. */
  minCriteria: number
  /** Latency (ms) considered 100 % / 0 %. */
  latencyGoodMs: number
  latencyBadMs: number
}

export const DEFAULT_SCORING: ScoringConfig = { weights: { availability: 0.3, reliability: 0.35, latency: 0.15, benchmark: 0.2 }, minSamples: 5, minCriteria: 2, latencyGoodMs: 3000, latencyBadMs: 30000 }

/** Weighted score from criteria that have evidence; null (never a guess) when the evidence is thin. */
export function scoreCapability(criteria: CriterionScore[], cfg: ScoringConfig): { score: number | null; note: string } {
  const scored = criteria.filter((c) => c.score !== null && c.weight > 0)
  if (scored.length < cfg.minCriteria) return { score: null, note: `Not enough evidence: ${scored.length} of ${cfg.minCriteria} required criteria have measurements.` }
  const w = scored.reduce((a, c) => a + c.weight, 0)
  const s = scored.reduce((a, c) => a + c.weight * (c.score as number), 0) / w
  return { score: Math.round(s * 1000) / 10, note: `Weighted from ${scored.map((c) => c.label.toLowerCase()).join(', ')}.` }
}

/** Linear latency score between the configured good and bad thresholds. */
export function latencyScore(ms: number, cfg: Pick<ScoringConfig, 'latencyGoodMs' | 'latencyBadMs'>): number {
  if (ms <= cfg.latencyGoodMs) return 1
  if (ms >= cfg.latencyBadMs) return 0
  return 1 - (ms - cfg.latencyGoodMs) / (cfg.latencyBadMs - cfg.latencyGoodMs)
}

export function percentile(values: number[], p: number): number | null {
  if (!values.length) return null
  const s = [...values].sort((a, b) => a - b)
  const i = Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))
  return s[i]
}

// ---------------------------------------------------------------- views

export interface MetricPoint {
  at: string
  value: number
}
export interface MetricSeries {
  key: string
  label: string
  unit: string
  points: MetricPoint[]
}

export interface Experiment {
  id: number
  proposalId: string
  kind: 'model-benchmark' | 'memory-benchmark' | 'code'
  status: 'queued' | 'running' | 'passed' | 'failed' | 'cancelled'
  config: Record<string, unknown>
  baseline: Record<string, number | null>
  candidate: Record<string, number | null>
  evaluation: { ok: boolean; results: { criterion: Criterion; value: number | null; baseline: number | null; met: boolean | null }[] } | null
  engTaskId: number | null
  error: string | null
  startedAt: string | null
  finishedAt: string | null
  createdAt: string
}

export interface ApprovalRequest {
  id: number
  proposalId: string
  action: SiiAction
  level: Level
  title: string
  risk: string
  status: 'pending' | 'approved' | 'rejected'
  requestedAt: string
  decidedAt: string | null
  note: string | null
}

export interface AuditRow {
  id: number
  at: string
  actor: Actor
  action: string
  level: Level
  allowed: boolean
  target: string | null
  detail: string
}

export interface HistoryRow {
  id: number
  at: string
  domain: 'evolution' | 'human'
  kind: string
  ref: string | null
  title: string
  detail: string
}

export interface Discovery {
  id: number
  at: string
  topic: string
  title: string
  summary: string
  sources: { url: string; title: string; published: string | null }[]
  evaluation: { what: string; comparison: string; advantages: string; limitations: string; cost: string; security: string; complexity: 'low' | 'medium' | 'high'; value: string }
  recommendation: 'trial' | 'watch' | 'ignore'
  origin: 'ai'
  status: 'new' | 'proposed' | 'dismissed'
}

export interface DevTask {
  id: number
  proposalId: string
  engTaskId: number | null
  kind: 'develop' | 'test' | 'merge' | 'rollback' | 'config'
  status: string
  detail: string
  createdAt: string
  updatedAt: string
}

export type OrbState = 'off' | 'paused' | 'monitoring' | 'researching' | 'analyzing' | 'approval' | 'success' | 'error'

export interface Activity {
  state: OrbState
  operation: string
  objective: string
  why: string
  stage: string
  evidence: string[]
  next: string
  approvalRequired: boolean
  since: string
}

export interface SiiSettings {
  governance: GovernanceState
  monitorEveryMin: number
  researchEveryDays: number
  /** Topics the discovery engine researches. */
  researchTopics: string[]
  notify: { approvals: boolean; reports: boolean; insights: boolean }
  budgets: { maxAiCallsPerDay: number; maxResearchQueriesPerRun: number; maxBenchmarkCalls: number }
  scoring: ScoringConfig
  /** LLM latency target (ms, median) used by gap detection. */
  latencyTargetMs: number
  /** Optional prices (USD per million tokens) to turn measured tokens into a cost; null = not set. */
  prices: Record<string, { input: number; output: number } | null>
  /** The JARVIS repository connected in Software Engineering Intelligence (for code proposals). */
  repoProjectId: number | null
  human: { enabled: boolean; weeklyReview: boolean; aiSuggestions: boolean }
}

export const DEFAULT_SII_SETTINGS: SiiSettings = {
  governance: DEFAULT_GOVERNANCE,
  monitorEveryMin: 30,
  researchEveryDays: 7,
  researchTopics: ['new LLM models for agents', 'AI agent memory architectures', 'Electron app performance', 'SQLite performance and vector search'],
  notify: { approvals: true, reports: true, insights: true },
  budgets: { maxAiCallsPerDay: 20, maxResearchQueriesPerRun: 3, maxBenchmarkCalls: 24 },
  scoring: DEFAULT_SCORING,
  latencyTargetMs: 6000,
  prices: {},
  repoProjectId: null,
  human: { enabled: true, weeklyReview: true, aiSuggestions: true }
}

export interface Overview {
  activity: Activity
  settings: SiiSettings
  counts: { proposalsActive: number; approvalsPending: number; experimentsRunning: number; verified: number; discoveries: number; capabilities: number; assessed: number }
  llm: { calls: number; errors: number; p50: number | null; p95: number | null; inputTokens: number; outputTokens: number; costUsd: number | null; since: string } | null
  system: { cpu: number | null; mem: number | null; appCpu: number | null; appMemMb: number | null; at: string | null }
  recentImprovements: { id: string; title: string; at: string }[]
  topProposals: Proposal[]
  human: { goals: number; activeGoals: number; skills: number; openInsights: number; lastReview: string | null }
  lastMonitor: string | null
  lastAnalysis: string | null
}

// ---------------------------------------------------------------- human development

export const HD_DOMAINS: { key: string; name: string }[] = [
  { key: 'learning', name: 'Knowledge and learning' },
  { key: 'academic', name: 'Academic development' },
  { key: 'technical', name: 'Programming and technical skills' },
  { key: 'productivity', name: 'Productivity' },
  { key: 'goals', name: 'Goal execution' },
  { key: 'decisions', name: 'Decision-making' },
  { key: 'problems', name: 'Problem-solving' },
  { key: 'time', name: 'Time management' },
  { key: 'routines', name: 'Consistency and routines' },
  { key: 'projects', name: 'Personal projects' },
  { key: 'athletic', name: 'Athletic skill development' },
  { key: 'creative', name: 'Creative development' }
]

/** Skill levels 1–5 (named so they mean the same thing every time). */
export const LEVELS = ['Unassessed', 'Beginner', 'Developing', 'Competent', 'Proficient', 'Expert'] as const

export interface HdProfile {
  objectives: string[]
  interests: string[]
  learningPreferences: string
  weeklyHours: number | null
  priorities: string[]
  updatedAt: string | null
}

export interface HdDomain {
  id: number
  key: string
  name: string
  custom: boolean
  active: boolean
}

export interface Skill {
  id: number
  domainId: number
  domain: string
  name: string
  description: string
  targetLevel: number
  /** Latest self-reported level (confidence), separate from demonstrated ability. */
  selfLevel: number | null
  /** Latest demonstrated level (only from evaluated work or a recorded result). */
  demonstratedLevel: number | null
  baselineLevel: number | null
  status: 'active' | 'paused' | 'achieved' | 'archived'
  createdAt: string
  updatedAt: string
}

export interface Assessment {
  id: number
  skillId: number
  at: string
  kind: 'baseline' | 'self' | 'demonstrated'
  level: number
  /** What it rests on: the work, a test result, a source. Required for demonstrated levels. */
  evidence: string
  source: 'user' | 'ai-evaluated'
  exerciseId: number | null
}

export interface Exercise {
  id: number
  skillId: number
  prompt: string
  origin: 'user' | 'ai'
  status: 'open' | 'submitted' | 'evaluated'
  submission: string | null
  evaluation: { level: number; strengths: string; gaps: string; next: string } | null
  createdAt: string
}

export interface PlanStep {
  title: string
  kind: 'learn' | 'practice' | 'assess' | 'milestone'
  resource: string | null
  due: string | null
  done: boolean
  milestoneId: number | null
}

export interface DevPlan {
  id: number
  objective: string
  domainId: number | null
  skillId: number | null
  goalId: number | null
  status: 'active' | 'completed' | 'archived'
  steps: PlanStep[]
  origin: Origin
  adjustments: { at: string; reason: string; change: string }[]
  createdAt: string
  updatedAt: string
}

export interface Insight {
  id: number
  at: string
  kind: string
  title: string
  body: string
  evidence: Evidence[]
  /** 0–1, from how much data the observation rests on. */
  confidence: number
  relevance: 'high' | 'medium' | 'low'
  action: string | null
  status: 'open' | 'dismissed' | 'challenged'
  challenge: string | null
  origin: Origin
}

export interface Review {
  id: number
  periodStart: string
  periodEnd: string
  data: Record<string, unknown>
  summary: string
  createdAt: string
}

/** Demonstrated progress only: a skill "improved" when a later demonstrated level beats an earlier one. */
export function demonstratedChange(list: Pick<Assessment, 'kind' | 'level' | 'at'>[]): { from: number; to: number; fromAt: string; toAt: string } | null {
  const d = list.filter((a) => a.kind === 'demonstrated' || a.kind === 'baseline').sort((a, b) => a.at.localeCompare(b.at))
  if (d.length < 2) return null
  const first = d[0]
  const last = d[d.length - 1]
  return last.level === first.level ? null : { from: first.level, to: last.level, fromAt: first.at, toAt: last.at }
}

/** Confidence of an observation from its sample size (saturating). */
export function confidenceFrom(n: number, full = 10): number {
  return Math.round(Math.min(1, n / full) * 100) / 100
}
