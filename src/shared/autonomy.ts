// Autonomy & Risk Management: every consequential action JARVIS takes on its own is classified before
// it runs. LOW runs independently; MEDIUM runs with safeguards (a rollback point, isolation, tests,
// a record); HIGH needs the user's approval for that one action; CRITICAL needs approval twice.
// Approval of one action never authorizes another.

export type RiskLevel = 'low' | 'medium' | 'high' | 'critical'
export const RISK_ORDER: RiskLevel[] = ['low', 'medium', 'high', 'critical']

export type ActionKind =
  | 'read' // reading files, repositories, public sources
  | 'analyze' // analysis, reports, research
  | 'write-isolated' // writing code in JARVIS's own isolated branch/worktree
  | 'run-tests' // running tests/builds in the sandbox
  | 'create-local' // creating a new local project, document or record
  | 'refactor' // substantial changes (isolated, but large)
  | 'dependencies' // adding/updating dependencies (isolated)
  | 'schema-dev' // database schema change in development
  | 'config' // internal configuration changes
  | 'merge' // bringing JARVIS's branch into the user's branch
  | 'push' // pushing to a remote
  | 'deploy' // production deployment
  | 'delete' // deleting files/records outside JARVIS's own scratch space
  | 'permissions' // changing security permissions
  | 'spend' // purchases, paid services
  | 'publish' // publishing anything externally
  | 'infrastructure' // infrastructure changes
  | 'destructive-db' // destructive database changes

const BASE: Record<ActionKind, RiskLevel> = {
  read: 'low',
  analyze: 'low',
  'write-isolated': 'low',
  'run-tests': 'low',
  'create-local': 'low',
  refactor: 'medium',
  dependencies: 'medium',
  'schema-dev': 'medium',
  config: 'medium',
  merge: 'high',
  push: 'high',
  deploy: 'high',
  delete: 'high',
  permissions: 'high',
  spend: 'high',
  publish: 'high',
  infrastructure: 'high',
  'destructive-db': 'critical'
}

export interface ActionDescriptor {
  kind: ActionKind
  /** What it acts on (a path, branch, project or URL) — used for escalation rules. */
  target?: string
  /** Files it touches, when known. */
  files?: string[]
  irreversible?: boolean
  /** Reaches outside this Mac (network writes, third parties). */
  external?: boolean
  /** Money involved. */
  costUsd?: number
}

export interface RiskAssessment {
  level: RiskLevel
  reasons: string[]
  /** What MEDIUM requires before running. */
  safeguards: string[]
  needsApproval: boolean
  confirmations: 0 | 1 | 2
}

const SENSITIVE_PATH = /(^|\/)(auth|security|permissions?|secrets?|credentials?|crypto|keychain|login|password|oauth|\.env|\.ssh|\.github\/workflows|Dockerfile|deploy|infra|terraform|migrations?)(\/|\.|$)/i

const up = (l: RiskLevel, n = 1): RiskLevel => RISK_ORDER[Math.min(RISK_ORDER.length - 1, RISK_ORDER.indexOf(l) + n)]

export function assessRisk(a: ActionDescriptor): RiskAssessment {
  let level = BASE[a.kind]
  const reasons = [`${a.kind.replace('-', ' ')} is ${level} risk by default`]
  const sensitive = (a.files ?? (a.target ? [a.target] : [])).filter((f) => SENSITIVE_PATH.test(f))
  if (sensitive.length && level !== 'critical' && a.kind !== 'read' && a.kind !== 'analyze' && a.kind !== 'run-tests') {
    level = up(level)
    reasons.push(`touches security-sensitive files (${sensitive.slice(0, 3).join(', ')})`)
  }
  if ((a.files?.length ?? 0) > 40 && RISK_ORDER.indexOf(level) < 1) {
    level = 'medium'
    reasons.push(`changes many files (${a.files!.length})`)
  }
  if (a.external && RISK_ORDER.indexOf(level) < 2) {
    level = 'high'
    reasons.push('reaches outside this Mac')
  }
  if (a.costUsd && a.costUsd > 0) {
    level = RISK_ORDER.indexOf(level) < 2 ? 'high' : level
    reasons.push(`costs money (about $${a.costUsd.toFixed(2)})`)
  }
  if (a.irreversible && level !== 'critical') {
    level = up(level, level === 'low' ? 2 : 1)
    reasons.push('cannot be undone')
  }
  const safeguards = level === 'medium' ? ['rollback point', 'isolated environment', 'tests', 'audit record'] : level === 'low' ? ['audit record'] : ['explicit approval', 'audit record']
  return { level, reasons, safeguards, needsApproval: level === 'high' || level === 'critical', confirmations: level === 'critical' ? 2 : level === 'high' ? 1 : 0 }
}

export interface AuditEntry {
  id: number
  at: string
  module: 'engineering' | 'strategy' | 'workflow'
  action: ActionKind
  level: RiskLevel
  what: string
  why: string
  target: string | null
  files: string[]
  tests: string | null
  /** declined = the user said no; expired = nobody answered in time; awaiting-approval = a background job is parked until the user approves it. */
  result: 'done' | 'failed' | 'declined' | 'blocked' | 'running' | 'expired' | 'cancelled' | 'awaiting-approval'
  detail: string
  rollback: string | null
}

/** Automation rules (the Workflow Builder role, on the job engine): trigger → action. */
export type WorkflowTrigger = 'opportunity.discovered' | 'repo.changed' | 'security.finding' | 'anomaly.detected' | 'security.alert' | 'notion.changed' | 'schedule'
export type WorkflowAction = 'investigate-opportunity' | 'run-relevant-tests' | 'review-changes' | 'notify' | 'weekly-summary' | 'discovery-scan'
export interface WorkflowRule {
  id: number
  name: string
  trigger: WorkflowTrigger
  /** For schedule triggers: a job recurrence rule (daily@08:00, weekly:mon@09:00, every:6h…). */
  schedule: string | null
  action: WorkflowAction
  /** e.g. { minPriority: 3 } or { severity: 'high' } or { projectId: 2 } */
  conditions: Record<string, unknown>
  enabled: boolean
  lastRunAt: string | null
  runs: number
  failures: number
}

/** Whether an event satisfies a rule's conditions. */
export function ruleMatches(rule: Pick<WorkflowRule, 'trigger' | 'conditions' | 'enabled'>, trigger: WorkflowTrigger, data: Record<string, unknown>): boolean {
  if (!rule.enabled || rule.trigger !== trigger) return false
  const c = rule.conditions
  if (typeof c.minPriority === 'number' && !(typeof data.priority === 'number' && data.priority >= c.minPriority)) return false
  if (typeof c.severity === 'string') {
    const order = ['info', 'low', 'medium', 'high', 'critical']
    if (!(typeof data.severity === 'string' && order.indexOf(data.severity) >= order.indexOf(c.severity))) return false
  }
  if (typeof c.projectId === 'number' && data.projectId !== c.projectId) return false
  if (typeof c.category === 'string' && data.category !== c.category) return false
  return true
}
