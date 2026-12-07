// Web Intelligence: JARVIS's own controlled browser (sessions, tabs, tasks with live timelines),
// research, and website monitoring. Shared between the main process and the workspace UI.

export type WebTaskStatus = 'initializing' | 'navigating' | 'observing' | 'analyzing' | 'executing' | 'waiting' | 'requires_approval' | 'completed' | 'failed' | 'paused' | 'cancelled'
export const ACTIVE_TASK: WebTaskStatus[] = ['initializing', 'navigating', 'observing', 'analyzing', 'executing', 'waiting', 'requires_approval', 'paused']

export type WebSessionStatus = 'active' | 'paused' | 'closed'
/** Who is driving the browser right now. */
export type WebController = 'jarvis' | 'user'

export interface WebTab {
  id: number
  url: string
  title: string
  loading: boolean
  active: boolean
  crashed?: boolean
  error?: string | null
}

export interface WebSession {
  id: number
  name: string
  status: WebSessionStatus
  /** Live only while open in this run of JARVIS. */
  open: boolean
  controller: WebController
  paused: boolean
  /** The user signed in here and explicitly authorized JARVIS to act in this signed-in session. */
  authorized: boolean
  tabs: WebTab[]
  createdAt: string
  updatedAt: string
  /** The latest task in this session (any state). */
  taskId: number | null
  poppedOut: boolean
}

export interface WebTaskEvent {
  id: number
  taskId: number
  at: string
  status: WebTaskStatus
  action: string
  detail: string
  url: string | null
  /** Saved screenshot (file name in the web shots folder), when useful. */
  shot: string | null
  error: string | null
}

export type WebTaskKind = 'operate' | 'research' | 'find' | 'chess' | 'monitor' | 'manual'

export interface ResearchSource {
  n: number
  url: string
  title: string
  domain: string
  credibility: 'high' | 'medium' | 'low' | 'unknown'
  credibilityWhy: string
  status: 'queued' | 'reading' | 'read' | 'failed' | 'skipped'
  error?: string
  passages: string[]
  published?: string | null
}

export interface ResearchFinding {
  text: string
  sources: number[]
  kind: 'confirmed' | 'single-source' | 'estimate' | 'opinion' | 'uncertain'
}

export interface ResearchConflict {
  topic: string
  claims: { source: number; text: string }[]
}

export interface WebTaskData {
  plan?: { step: string; done: boolean }[]
  sources?: ResearchSource[]
  findings?: ResearchFinding[]
  conflicts?: ResearchConflict[]
  extracted?: { label: string; value: string; url?: string }[]
  /** Chess practice game state. */
  chess?: { color: 'white' | 'black'; moves: string[]; fen: string; engine: string; result: string | null; site: string }
  reportId?: number | null
  /** How the task was planned: by the AI or by JARVIS's built-in skills (no AI involved). */
  planner?: 'ai' | 'skill'
  approvalsAsked?: number
}

export interface WebTask {
  id: number
  sessionId: number | null
  kind: WebTaskKind
  objective: string
  status: WebTaskStatus
  /** One-line current activity ("Reading source 2 of 5"). */
  current: string
  progress: number | null
  result: string | null
  error: string | null
  data: WebTaskData
  createdAt: string
  updatedAt: string
  finishedAt: string | null
}

export type MonitorNotify = 'all' | 'significant' | 'none'
export interface WebMonitor {
  id: number
  url: string
  label: string
  /** Optional CSS selector to watch only part of a page (rendered in the browser). */
  selector: string | null
  intervalMin: number
  notify: MonitorNotify
  briefing: boolean
  render: boolean
  active: boolean
  lastCheckedAt: string | null
  lastChangedAt: string | null
  lastError: string | null
  changes: number
  createdAt: string
}

export interface WebMonitorChange {
  id: number
  monitorId: number
  at: string
  summary: string
  added: string[]
  removed: string[]
  significant: boolean
  read: boolean
}

export interface WebPageInfo {
  url: string
  title: string
  regions: { role: string; label: string }[]
  headings: { level: number; text: string; id: string | null }[]
  forms: number
  tables: number
  images: number
  links: number
}

export interface WebState {
  sessions: WebSession[]
  /** Session shown in the Live Browser. */
  focus: number | null
  tasks: WebTask[]
  monitors: WebMonitor[]
  unreadChanges: number
  /** The Live Browser's cursor and target (for the workspace overlay, in page CSS pixels). */
  mode: 'observe' | 'ask' | 'routine' | 'autonomous'
  available: boolean
  why: string | null
}

/** The user's own input on the Live Browser stream (forwarded to the page while they have control). */
export type UserInput =
  | { kind: 'mouse'; type: 'down' | 'up' | 'move'; x: number; y: number; button?: 'left' | 'right' | 'middle'; clickCount?: number }
  | { kind: 'wheel'; x: number; y: number; deltaX: number; deltaY: number }
  | { kind: 'key'; type: 'down' | 'up'; key: string; code: string; keyCode: string; text?: string; modifiers?: ('shift' | 'control' | 'alt' | 'meta')[] }
