// SOFTWARE ENGINEERING INTELLIGENCE: shared view types.
import type { Finding, TestSummary } from './review'

export interface EngProject {
  id: number
  name: string
  root: string
  /** Analysed state of the repository (from the knowledge graph). */
  summary: RepoSummary | null
  analyzedAt: string | null
  branch: string | null
  watching: boolean
  origin: 'connected' | 'created'
  jarvisProjectId: number | null
  createdAt: string
}

export interface RepoSummary {
  files: number
  lines: number
  languages: { lang: string; files: number; lines: number }[]
  frameworks: string[]
  entryPoints: string[]
  packageManager: string | null
  scripts: Record<string, string>
  testRunner: string | null
  checks: CheckCommand[]
  modules: { dir: string; files: number; dependsOn: string[]; dependedOnBy: string[] }[]
  tables: { name: string; file: string }[]
  endpoints: { kind: 'http' | 'rpc'; name: string; file: string; line: number }[]
  integrations: { host: string; files: string[] }[]
  markers: { kind: string; file: string; line: number; text: string }[]
  duplicates: { files: { file: string; line: number }[]; lines: number }[]
  weaknesses: string[]
  edges: number
  symbols: number
}

/** A command JARVIS may run in the sandbox: only these, never arbitrary shell. */
export interface CheckCommand {
  id: string
  label: string
  kind: 'test' | 'typecheck' | 'lint' | 'build'
  argv: string[]
  /** Runs with network access (e.g. installing dependencies) — riskier. */
  network?: boolean
}

export interface FileNode {
  path: string
  lang: string
  lines: number
  imports: string[]
  importedBy: string[]
  symbols: { name: string; kind: string; line: number; exported: boolean }[]
  external: string[]
}

export type EngTaskKind = 'analyze' | 'develop' | 'test' | 'review' | 'debug' | 'rollback' | 'merge' | 'scaffold'
export type EngStage = 'queued' | 'inspecting' | 'planning' | 'branching' | 'implementing' | 'testing' | 'reviewing' | 'fixing' | 'reporting' | 'awaiting-approval' | 'completed' | 'failed' | 'cancelled'

export interface EngTask {
  id: number
  projectId: number
  kind: EngTaskKind
  objective: string
  stage: EngStage
  branch: string | null
  worktree: string | null
  baseCommit: string | null
  agent: string | null
  plan: string | null
  report: string | null
  error: string | null
  tests: TestSummary | null
  findings: Finding[]
  filesChanged: string[]
  rollbackAvailable: boolean
  jobId: string | null
  createdAt: string
  updatedAt: string
  finishedAt: string | null
}

export interface EngEvent {
  id: number
  taskId: number
  at: string
  kind: 'stage' | 'read' | 'write' | 'terminal' | 'test' | 'review' | 'note' | 'error' | 'approval'
  agent: string | null
  text: string
  file: string | null
}

export interface Bug {
  id: number
  projectId: number
  title: string
  error: string
  rootCause: string | null
  components: string[]
  fix: string | null
  tests: string | null
  status: 'open' | 'investigating' | 'fixed' | 'wont-fix'
  taskId: number | null
  createdAt: string
  updatedAt: string
}

/** The engineering agents and what each is responsible for. */
export const ENG_AGENTS: { id: string; name: string; does: string }[] = [
  { id: 'repo-analyst', name: 'Repository Analyst', does: 'Reads the repository and maintains its knowledge graph (files, imports, symbols, tables, endpoints, integrations).' },
  { id: 'architecture', name: 'Architecture Analyst', does: 'Maps modules and dependencies, entry points, duplication and architectural weaknesses.' },
  { id: 'planner', name: 'Development Planner', does: 'Turns an objective into a plan with the files to touch and the risks.' },
  { id: 'developer', name: 'Software Developer', does: 'Implements the plan in JARVIS’s isolated branch, never in your working copy.' },
  { id: 'debugger', name: 'Debugging Agent', does: 'Traces errors to their root cause from stack traces, code and recent changes.' },
  { id: 'tester', name: 'Testing Agent', does: 'Chooses the tests affected by a change and runs them in the sandbox.' },
  { id: 'reviewer', name: 'Code Review Agent', does: 'Reviews each change for security, correctness and maintainability.' },
  { id: 'docs', name: 'Documentation Agent', does: 'Writes the implementation report and project documents.' },
  { id: 'deploy-prep', name: 'Deployment Preparation Agent', does: 'Prepares a change for merging; merging and deployment always need your approval.' }
]
