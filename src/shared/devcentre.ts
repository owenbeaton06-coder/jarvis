// JARVIS DEVELOPMENT CENTRE: shared types (main ⇄ renderer).

/** A project the Development Centre may touch. Access is explicit: only folders you opened. */
export interface DevProject {
  root: string
  name: string
  git: boolean
  /** The Software Engineering project with the same root (its knowledge graph), if connected. */
  engId: number | null
  openedAt: string
}

export interface DevEntry {
  name: string
  path: string
  dir: boolean
  size: number
  mtime: number
  /** Credentials/keys: opened only on request, never indexed or given to an agent. */
  sensitive: boolean
  /** Build output, dependencies and caches (shown dimmed, never searched). */
  ignored: boolean
}

export type DevFile =
  | { kind: 'text'; path: string; text: string; mtime: number; size: number; sensitive: boolean }
  | { kind: 'image'; path: string; dataUrl: string; mtime: number; size: number }
  | { kind: 'binary' | 'too-large'; path: string; mtime: number; size: number }

export interface DevSearchHit {
  path: string
  line: number
  text: string
}

// ---------------------------------------------------------------- terminal
export interface DevTerminal {
  id: number
  root: string
  title: string
  cwd: string
  process: string
  pid: number
  alive: boolean
  exitCode: number | null
  startedAt: string
}

// ---------------------------------------------------------------- git
export interface GitFile {
  path: string
  /** Index (staged) status letter, ' ' when unchanged; '?' untracked. */
  x: string
  /** Working-tree status letter. */
  y: string
  from?: string
  conflict: boolean
}
export interface GitStatus {
  repo: boolean
  branch: string | null
  upstream: string | null
  ahead: number
  behind: number
  files: GitFile[]
  merging: boolean
  detached: boolean
}
export interface GitBranch {
  name: string
  current: boolean
  remote: boolean
  upstream: string
  when: string
}
export interface GitCommit {
  hash: string
  short: string
  author: string
  when: string
  subject: string
}
export interface GitReview {
  files: { path: string; added: number; removed: number }[]
  added: number
  removed: number
  summary: string
  findings: { severity: 'info' | 'low' | 'medium' | 'high' | 'critical'; file: string; line: number | null; message: string; recommendation: string }[]
  suggestedMessage: string
}

// ---------------------------------------------------------------- Claude Code agent
/** read-only: reads and searches only. approval: every change and command waits for you. autonomous: edits
 *  and safe commands run; destructive or sensitive actions still wait for you. */
export type AgentMode = 'read-only' | 'approval' | 'autonomous'

export const AGENT_ROLES = [
  { id: 'engineer', name: 'Claude Code', does: 'General engineering: reads, edits, runs and explains code.' },
  { id: 'architect', name: 'Architect Agent', does: 'Understands the architecture and plans implementations before code is written.' },
  { id: 'frontend', name: 'Frontend Agent', does: 'Interfaces, components, styling, accessibility and user experience.' },
  { id: 'backend', name: 'Backend Agent', does: 'Server logic, APIs, background work and integrations.' },
  { id: 'database', name: 'Database Agent', does: 'Schemas, migrations, queries and data integrity.' },
  { id: 'debugger', name: 'Debugging Agent', does: 'Reproduces errors and traces them to their root cause.' },
  { id: 'tester', name: 'Testing Agent', does: 'Writes and runs tests, and diagnoses failures.' },
  { id: 'security', name: 'Security Agent', does: 'Finds security weaknesses: injection, secrets, auth and unsafe input.' },
  { id: 'reviewer', name: 'Code Review Agent', does: 'Reviews changes for correctness, quality and accidental edits.' }
] as const
export type AgentRole = (typeof AGENT_ROLES)[number]['id']

export type AgentStatus = 'idle' | 'starting' | 'thinking' | 'running-tool' | 'waiting-approval' | 'done' | 'error' | 'interrupted'

export interface AgentItem {
  id: string
  at: string
  kind: 'user' | 'text' | 'tool' | 'tool-result' | 'approval' | 'result' | 'error' | 'system'
  text: string
  tool?: string
  /** File the tool reads or changes, or the command it runs. */
  target?: string
  ok?: boolean
  /** Approval: pending until you answer. */
  decision?: 'pending' | 'allowed' | 'denied'
  reason?: string
}

export interface AgentSession {
  key: string
  root: string
  role: AgentRole
  mode: AgentMode
  status: AgentStatus
  sessionId: string | null
  /** What it is doing right now ("Editing src/app.ts", "Running npm test"). */
  activity: string
  items: AgentItem[]
  filesChanged: string[]
  commands: string[]
  costUsd: number
  turns: number
  error: string | null
  startedAt: string
}

export interface ClaudeInstall {
  found: boolean
  path: string | null
  version: string | null
  /** Where it came from ("PATH", "VS Code extension" …). */
  source: string | null
}

// ---------------------------------------------------------------- workflow (orchestrated task)
export type DevTaskStage = 'planning' | 'awaiting-plan-approval' | 'implementing' | 'checking' | 'testing' | 'reviewing' | 'completed' | 'failed' | 'cancelled' | 'paused'
export interface DevTask {
  id: number
  root: string
  objective: string
  mode: AgentMode
  stage: DevTaskStage
  plan: string | null
  report: string | null
  review: string | null
  files: string[]
  diagnostics: { errors: number; warnings: number } | null
  tests: { passed: number; failed: number; skipped: number; ok: boolean } | null
  error: string | null
  costUsd: number
  createdAt: string
  updatedAt: string
}

// ---------------------------------------------------------------- diagnostics, LSP, tests, debug
export interface DevProblem {
  path: string
  line: number
  col: number
  endLine?: number
  endCol?: number
  severity: 'error' | 'warning' | 'info'
  message: string
  source: string
  code?: string
}

export interface LspServerInfo {
  id: string
  name: string
  languages: string[]
  available: boolean
  running: boolean
  how: string
}

export interface TestTarget {
  runner: string
  files: string[]
  command: string[]
}
export interface TestRun {
  id: number
  root: string
  target: string
  runner: string
  passed: number
  failed: number
  skipped: number
  ok: boolean
  failures: { name: string; message: string }[]
  ms: number
  output: string
  createdAt: string
}

export interface DebugFrame {
  id: string
  name: string
  path: string | null
  line: number
  col: number
}
export interface DebugVar {
  name: string
  value: string
  type: string
  ref: string | null
}
export interface DebugState {
  id: number
  status: 'starting' | 'running' | 'paused' | 'exited'
  program: string
  frames: DebugFrame[]
  scopes: { name: string; ref: string }[]
  reason: string | null
  exitCode: number | null
}

export interface DevPerf {
  memoryMb: number
  cpuPercent: number
  processes: { pid: number; kind: string; name: string; cpu: number; memoryMb: number }[]
  terminals: number
  agents: number
  languageServers: number
  debugSessions: number
  indexing: { root: string; state: 'idle' | 'indexing' | 'ready'; files: number; at: string | null }[]
}

/** Main → renderer events. */
export type DevEvent =
  | { kind: 'term-data'; id: number; data: string }
  | { kind: 'term-exit'; id: number; code: number | null }
  | { kind: 'agent'; session: AgentSession }
  | { kind: 'task'; task: DevTask }
  | { kind: 'lsp-diagnostics'; root: string; path: string; problems: DevProblem[] }
  | { kind: 'debug'; state: DebugState }
  | { kind: 'debug-output'; id: number; text: string; stream: 'stdout' | 'stderr' | 'console' }
  | { kind: 'test-output'; root: string; line: string }
  | { kind: 'fs-changed'; root: string; paths: string[] }
  | { kind: 'output'; root: string; channel: string; line: string }
