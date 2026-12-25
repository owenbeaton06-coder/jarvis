// What the Intelligence Centre's screens receive.
import type { AgentStats, AgentView } from '../workforce'
import type { GoalView } from '../performance'
import type { BusMessage, Topic } from './bus'
import type { Analysis, DecisionInput, Work } from './decide'
import type { Conflict } from './findings'
import type { GNode } from './graph'
import type { Assessment, DoneWhen } from './objective'
import type { OpsReport } from './report'

export type Where = { page: 'workforce' | 'tasks' | 'objectives' | 'strategy' | 'improve' | 'research' | 'history' | 'diagnostics'; id?: string } | { view: string; focus?: string }
/** Something only you can settle. `act` says which buttons fit; anything else opens the place that has them. */
export interface Pending { id: string; kind: string; title: string; detail: string; why: string; at: string; act: 'mission' | 'action' | 'milestone' | 'job' | null; ref: string; open: Where }
export interface Activity { id: string; at: string; who: string; what: string; why: string; state: 'ok' | 'bad' | 'info' | 'wait'; open: Where | null }
export interface HealthPart { label: string; state: 'ok' | 'warn' | 'bad' | 'off'; detail: string }
export interface CentreOverview {
  at: string
  state: 'working' | 'waiting' | 'idle' | 'paused' | 'off'
  line: string
  health: { score: number | null; parts: HealthPart[] }
  load: { cpu: number; mem: number; resting: string | null }
  counts: { agents: number; working: number; running: number; queued: number; blocked: number; doneToday: number; failedWeek: number; objectives: number; behind: number }
  pending: Pending[]
  now: { id: string; who: string; what: string; why: string; since: string | null; open: Where }[]
  background: { id: string; title: string; status: string; at: string | null }[]
  done: { id: string; at: string; title: string; by: string; open: Where }[]
  failed: { id: string; at: string; title: string; why: string; open: Where; retry: string | null }[]
  alerts: { title: string; detail: string; state: 'warn' | 'bad'; open: Where }[]
  upcoming: { title: string; when: string; kind: string }[]
  activity: Activity[]
}
export interface CentreAgent { role: string | null; does: string; agent: AgentView; stats: AgentStats; reliability: { score: number | null; explain: string }; queue: { id: string; missionId: string; title: string; status: string; mission: string }[]; lastError: string | null; lastAt: string | null; can: { alone: number; ask: number; never: number } }
export interface CentreTeam { core: CentreAgent[]; links: { from: string; to: string; n: number; types: string[]; last: string }[]; names: Record<string, string>; others: { id: string; name: string; title: string }[] }
export interface QueueRow { id: string; missionId: string; mission: string; title: string; agent: string; status: string; stage: string; priority: number; attempts: number; maxAttempts: number; blocked: string | null; error: string | null; startedAt: string | null }
export interface CentreTasks { queue: QueueRow[]; graph: GNode[]; critical: string[]; parallel: number; limit: number }
export interface ObjectiveRow { id: number; name: string; category: string | null; status: string; progress: number; due: string | null; assessment: Assessment; managed: boolean; milestones: number; done: number; agents: number; helping: boolean; next: string | null }
export interface ObjectiveLink { id: number; kind: 'mission' | 'research' | 'decision'; ref: string; milestoneId: number | null; title: string; status: string; at: string }
export interface ObjectiveFull { goal: GoalView; assessment: Assessment; helping: boolean; doneWhen: DoneWhen[]; ready: boolean; agents: Record<number, { id: string; name: string }>; waiting: number[]; graph: GNode[]; critical: string[]; links: ObjectiveLink[]; log: { id: number; at: string; actor: string; text: string }[] }
export interface DecisionRow { id: number; question: string; status: 'open' | 'decided' | 'dropped'; at: string; options: number; pick: string | null; chosen: string | null; reviewAt: string | null; goalId: number | null; due: boolean }
export interface DecisionFull extends DecisionInput { id: number; status: DecisionRow['status']; source: 'ai' | 'you'; notes: string[]; goalId: number | null; analysis: Analysis; chosen: string | null; reason: string; outcome: string; reviewAt: string | null; at: string; decidedAt: string | null }
export interface CentreStrategy { decisions: DecisionRow[]; opportunities: { id: number; title: string; why: string; priority: number }[]; risks: { title: string; detail: string; open: Where }[]; work: Work[] }
export interface CentreImprovement { id: string; title: string; problem: string; evidence: string[]; solution: string; benefit: string; difficulty: string; risks: string; status: string; needsApproval: boolean; at: string }
export interface CentreImprove { measured: { days: number; missions: number; completion: number | null; avgMs: number | null; errors: number; tasks: number; tokens: number; retries: number }; byDay: { day: string; completed: number; failed: number }[]; proposals: CentreImprovement[]; mistakes: { where: string; error: string; n: number }[]; unused: { agents: string[]; tools: string[]; toolsTotal: number }; lastLook: string | null }
export type Stage = 'waiting' | 'gathering' | 'extracting' | 'review' | 'done' | 'failed' | 'stopped'
export const STAGES: [Stage, string][] = [['gathering', 'Gather'], ['extracting', 'Extract'], ['review', 'Your check'], ['done', 'Report']]
export interface PipelineRow { id: number; question: string; stage: Stage; asked: string; error: string | null; goalId: number | null; resId: number | null; reportId: number | null; sources: number; found: number; accepted: number; at: string; updatedAt: string; note: string }
export interface PipelineFull extends PipelineRow { findings: { id: number; text: string; accepted: boolean; source: { id: number; title: string; url: string | null; score: number; type: string } | null }[]; sourceList: { id: number; title: string; url: string | null; score: number; type: string; why: string[]; used: number }[]; conflicts: Conflict[]; conclusion: string; remembered: boolean }
export interface CentreReportRow { id: number; kind: 'daily' | 'weekly'; period: string; label: string; headline: string; at: string }
export interface CentreReport extends CentreReportRow { report: OpsReport }
export interface CentreDiagnostics { health: { score: number | null; parts: HealthPart[] }; bus: { messages: BusMessage[]; counts: { topic: Topic; label: string; from: string[]; to: string; delivered: number; refused: number; failed: number }[] }; limits: { label: string; value: string; why: string }[]; settings: CentreSettings }
export interface CentreSettings { daily: boolean; weekly: boolean; restWhenBusy: boolean; shareFindings: boolean }
export const DEFAULT_CENTRE: CentreSettings = { daily: true, weekly: true, restWhenBusy: true, shareFindings: true }
