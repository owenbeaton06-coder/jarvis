// THE TEN SYSTEMS — JARVIS's primary architecture. Each system is a coordinated set of existing branches
// (the units that own tools, services and health checks) and modules (the screens and capabilities the
// user opens). Nothing here duplicates a branch: a system aggregates its branches' real state.
//
// Identifiers are preserved: six systems keep their original branch id (brain, memory, voice,
// intelligence, spatial, automation) and four reuse the branch that already held their role
// (evolution → SELF IMPROVEMENT, science → SCIENTIFIC, integrations → TOOLS, workforce → AGENT). Every
// other branch is a submodule of exactly one system. Pure and shared (main, renderer, server).
import type { BranchId, BranchState } from './branches'

export const SYSTEM_IDS = ['brain', 'memory', 'voice', 'intelligence', 'spatial', 'automation', 'evolution', 'science', 'integrations', 'workforce'] as const
export type SystemId = (typeof SYSTEM_IDS)[number]

/** Where a module opens in the window (interpreted by the renderer; no behaviour lives here). */
export type ModuleTarget =
  | { kind: 'view'; view: string; focus?: string }
  | { kind: 'workspace'; workspace: string }
  | { kind: 'settings'; section: string }
  | { kind: 'memory-universe' }
  | { kind: 'deck'; tab: string }
  | { kind: 'hub' }
  | { kind: 'vision' }

export interface SystemModule {
  id: string
  name: string
  description: string
  /** The branch whose health and activity this module reports (status comes from real checks). */
  branch: BranchId
  open: ModuleTarget
  /** Sub-grouping inside a system (e.g. INTELLIGENCE → Financial, Sports, Creative…). */
  group?: string
  /** Not built: shown with the reason, never as a working control. */
  unavailable?: string
}

export interface SystemDef {
  id: SystemId
  /** Display name (upper-case in the navigation). */
  name: string
  tagline: string
  description: string
  responsibilities: string[]
  /** Every branch that belongs to this system (the first is the system's own branch). */
  branches: BranchId[]
  modules: SystemModule[]
}

const m = (id: string, name: string, branch: BranchId, open: ModuleTarget, description: string, group?: string, unavailable?: string): SystemModule => ({ id, name, branch, open, description, ...(group ? { group } : {}), ...(unavailable ? { unavailable } : {}) })
const view = (v: string, focus?: string): ModuleTarget => ({ kind: 'view', view: v, ...(focus ? { focus } : {}) })
const ws = (w: string): ModuleTarget => ({ kind: 'workspace', workspace: w })
const settings = (section: string): ModuleTarget => ({ kind: 'settings', section })

export const SYSTEMS: SystemDef[] = [
  {
    id: 'brain',
    name: 'Brain',
    tagline: 'Central reasoning and coordination',
    description: 'Understands each request, decides which systems, tools and agents it needs, whether it can be automated and whether it needs your approval, then synthesises and evaluates the result.',
    responsibilities: ['Interpret requests and context', 'Plan tasks and choose systems', 'Model routing', 'Risk and approval decisions', 'Cross-system orchestration', 'Evaluate results'],
    branches: ['brain'],
    modules: [
      m('brain-coordination', 'Reasoning and coordination', 'brain', { kind: 'hub' }, 'How BRAIN would handle a request: systems, tools, agents, automation, approvals and evaluation.'),
      m('brain-conversation', 'Conversation', 'brain', { kind: 'deck', tab: 'activity' }, 'Chat with JARVIS; every turn is routed through BRAIN.'),
      m('brain-models', 'Model routing', 'brain', settings('providers'), 'AI providers and models: which model handles which work.')
    ]
  },
  {
    id: 'memory',
    name: 'Memory',
    tagline: 'One unified memory',
    description: 'Stores, organises, retrieves and connects everything JARVIS knows: long-term memories, the knowledge graph, conversations, your profile, documents, projects and history — one memory with access controls, shared by every system.',
    responsibilities: ['Long-term memory', 'Knowledge graph and relationship discovery', 'Semantic search', 'Conversation history', 'Personal profile and preferences', 'Document indexing', 'Consolidation and correction'],
    branches: ['memory', 'documents'],
    modules: [
      m('memory-universe', 'Long-term memory', 'memory', { kind: 'memory-universe' }, 'Every memory in 3D: search, correct, delete.'),
      m('memory-knowledge', 'Knowledge Graph', 'memory', view('knowledge'), 'The NEXUS knowledge universe: entities, relationships, discoveries.'),
      m('memory-library', 'Second Brain', 'memory', ws('library'), 'Your notes, saved research and library.'),
      m('memory-timeline', 'Conversation Timeline', 'memory', ws('timeline'), 'Past conversations and what happened when.'),
      m('memory-profile', 'Personal Profile', 'memory', ws('profile'), 'What JARVIS has learned about you and your preferences.'),
      m('memory-projects', 'Project Memory', 'memory', ws('projects'), 'Projects, their decisions and history.'),
      m('memory-documents', 'Document Centre', 'documents', view('documents'), 'Indexed documents in folders you authorised.'),
      m('memory-videos', 'Video Library', 'memory', view('videos'), 'Videos JARVIS has watched and remembers.')
    ]
  },
  {
    id: 'voice',
    name: 'Voice',
    tagline: 'Speech and communication',
    description: 'Spoken interaction: wake word, speech recognition, speech synthesis, spoken responses and notifications, and communication channels.',
    responsibilities: ['Speech-to-text', 'Text-to-speech and voice personalisation', 'Wake word and voice commands', 'Spoken notifications', 'Communication management'],
    branches: ['voice'],
    modules: [
      m('voice-assistant', 'Voice assistant', 'voice', settings('voice'), 'Wake word, microphone, recognition and speaking voice.'),
      m('voice-mode', 'Voice conversation', 'voice', { kind: 'deck', tab: 'activity' }, 'Hands-free conversation (Voice mode).'),
      m('voice-imessage', 'iMessage', 'voice', view('comms', 'messages'), 'Read your Messages conversations and send iMessages (each send asks you first).'),
      m('voice-calling', 'Calling', 'voice', view('comms', 'calls'), 'AI phone calls with Bland (it says it is an AI; each call asks first) and calls from your iPhone.')
    ]
  },
  {
    id: 'intelligence',
    name: 'Intelligence',
    tagline: 'Specialised knowledge and analysis',
    description: 'The specialised capabilities: research, finance, sports, creative work (including Sonic), learning and personal development — each a module of one Intelligence system.',
    responsibilities: ['Research and source verification', 'Financial intelligence (TickR, paper trading)', 'Sports intelligence (hockey)', 'Creative intelligence (Sonic, video, images, archive)', 'Learning (chess, adaptive learning)', 'Personal development'],
    branches: ['intelligence', 'finance', 'strategy', 'hockey', 'sonic', 'studio', 'archive', 'learn'],
    modules: [
      m('intel-research', 'Web Intelligence', 'intelligence', view('web', 'operator'), 'Live browser research with citations, monitoring and reports.', 'Research'),
      m('intel-strategy', 'Strategic Intelligence', 'strategy', view('strategy'), 'Opportunities, markets and business strategy.', 'Research'),
      m('intel-finance', 'Financial Intelligence', 'finance', view('finance'), 'Accounts, budgets, TickR markets, portfolio, paper trading and its journal.', 'Financial'),
      m('intel-hockey', 'Hockey Intelligence', 'hockey', view('hockey'), 'Every league, players, prospects, scouting, analytics, video.', 'Sports'),
      m('intel-sonic', 'Sonic Intelligence', 'sonic', view('sonic'), 'Audio analysis, composition from a single sound, multitrack studio, sound lab.', 'Creative'),
      m('intel-studio', 'Video Creation Centre', 'studio', view('studio'), 'Concept, script, storyboard, generation, editing and render.', 'Creative'),
      m('intel-creative', 'Creative Studio', 'studio', view('tools'), 'Creation tools: images, documents, presentations, 3D and more.', 'Creative'),
      m('intel-archive', 'Archive Centre', 'archive', view('archive'), 'Your photos and media, organised and searchable.', 'Creative'),
      m('intel-learn', 'Learning', 'learn', view('learn'), 'Chess Academy with Stockfish, visual lessons and adaptive learning.', 'Learning'),
      m('intel-looks', 'Looksmaxxing Intelligence', 'studio', view('looks'), 'Personal presentation, routines and progress.', 'Personal development')
    ]
  },
  {
    id: 'spatial',
    name: 'Spatial',
    tagline: 'Physical and virtual environments',
    description: 'Camera-based perception (only with your permission), object recognition, spatial understanding and 3D environments for room and house planning.',
    responsibilities: ['Camera perception (permission-gated)', 'Object and scene recognition', '3D environment visualisation', 'Room and house planning', 'Spatial memory'],
    branches: ['spatial'],
    modules: [
      m('spatial-vision', 'Camera Intelligence', 'spatial', { kind: 'vision' }, 'Look through the camera you choose and describe or identify what is there.'),
      m('spatial-design', '3D Room and House Planning', 'studio', view('tools', 'design3d'), 'Editable 3D rooms, homes, gardens and pools with measurements.'),
      m('spatial-memory', '3D Memory', 'memory', { kind: 'memory-universe' }, 'Memories arranged in space around the core.')
    ]
  },
  {
    id: 'automation',
    name: 'Automation',
    tagline: 'Predefined processes, on schedule',
    description: 'Runs repeatable work: scheduled and recurring jobs, background processes, workflows, reminders, calendar automation and file organisation — with monitoring, recovery and history.',
    responsibilities: ['Scheduled and recurring jobs', 'Event-driven workflows', 'Background execution', 'Notifications', 'File organisation', 'Execution history and failure recovery'],
    branches: ['automation'],
    modules: [
      m('auto-jobs', 'Jobs and workflows', 'automation', ws('intelligence'), 'Every scheduled, running and finished job with its timeline; autonomy level.'),
      m('auto-tasks', 'Tasks and routines', 'automation', { kind: 'deck', tab: 'tasks' }, 'Tasks, deadlines and routines.'),
      m('auto-automations', 'Automations', 'automation', { kind: 'deck', tab: 'automations' }, 'Recurring automations and their last runs.'),
      m('auto-files', 'File organisation', 'documents', view('documents'), 'Suggestions and moves in folders you authorised.')
    ]
  },
  {
    id: 'evolution',
    name: 'Self Improvement',
    tagline: 'Your performance and JARVIS’s own',
    description: 'Two jobs: improving your productivity (goals, habits, time, reports) and improving JARVIS itself (quality, reliability, latency, failures, proposals and approved experiments — never uncontrolled self-modification).',
    responsibilities: ['Goals, habits and time tracking', 'Progress reports and productivity patterns', 'Response and task quality evaluation', 'Tool and agent reliability', 'Latency and resource monitoring', 'Improvement proposals with approval'],
    branches: ['evolution', 'performance'],
    modules: [
      m('improve-performance', 'Personal Performance', 'performance', view('performance'), 'Goals, habits, time, weekly and monthly analytics, completion estimates.', 'You'),
      m('improve-human', 'Personal Development', 'evolution', view('evolution'), 'Skills, assessments, plans and insights for you.', 'You'),
      m('improve-jarvis', 'JARVIS Self-Improvement', 'evolution', view('evolution'), 'Capability monitoring, diagnostics, proposals, experiments and approvals.', 'JARVIS'),
      m('improve-system', 'System Intelligence', 'evolution', view('system'), 'Health, processes, why the Mac is hot, security investigation, crypto-miner detection, history and optimisation for this Mac.', 'JARVIS')
    ]
  },
  {
    id: 'science',
    name: 'Scientific',
    tagline: 'Science and discovery',
    description: 'A research environment for astronomy, exoplanets, physics and mathematics: NASA data and documents, scientific literature, discovery tracking and monitoring.',
    responsibilities: ['NASA research and documents', 'Exoplanet and planet discovery', 'Scientific paper analysis', 'Physics and mathematics', 'Scientific visualisation', 'Discovery tracking'],
    branches: ['science'],
    modules: [m('science-cosmos', 'COSMOS', 'science', view('cosmos'), 'Explore the universe in 3D, learn, and investigate theories against evidence.'), m('science-centre', 'Scientific Intelligence', 'science', view('science'), 'Candidates, literature library, NASA data, experiments and monitoring.')]
  },
  {
    id: 'integrations',
    name: 'Tools',
    tagline: 'Every integration, one registry',
    description: 'The single registry of external capabilities: AI providers, Gmail, Calendar, Notion, Canva, browser and file tools, market data, Stockfish and Mac integrations — configuration, permissions, health and usage. Keys stay in the Keychain.',
    responsibilities: ['Tool registry and discovery', 'Configuration and authentication', 'Permissions per tool', 'Connection monitoring and health checks', 'Usage and errors'],
    branches: ['integrations'],
    modules: [
      m('tools-registry', 'Tool registry', 'integrations', { kind: 'hub' }, 'Every tool JARVIS can run, its risk tier and permission.'),
      m('tools-plugins', 'Plugins and integrations', 'integrations', settings('plugins'), 'Gmail, Calendar, Notion, Canva, ElevenLabs and more: connect, test, disconnect.'),
      m('tools-providers', 'AI model providers', 'integrations', settings('providers'), 'Anthropic, OpenAI-compatible, Groq, Gemini — keys and models.'),
      m('tools-mac', 'Mac integrations', 'integrations', ws('system'), 'System controls, permissions, apps and devices.')
    ]
  },
  {
    id: 'workforce',
    name: 'Agent',
    tagline: 'Coordinated autonomous workers',
    description: 'Specialised agents in departments that take goals, plan, delegate, collaborate, verify and recover — all using the shared BRAIN, MEMORY and TOOLS, never separate brains.',
    responsibilities: ['Create specialised agents', 'Assign goals and delegate tasks', 'Multi-agent collaboration and hand-offs', 'Status and performance monitoring', 'Agent memory access', 'Verification and failure recovery', 'Agent scheduling'],
    branches: ['workforce', 'engineering'],
    modules: [
      m('agent-workforce', 'Agent Workforce', 'workforce', view('workforce'), 'Departments, agents, missions, Mission Control, approvals and performance.'),
      m('agent-engineering', 'Software Engineering', 'engineering', view('engineering'), 'Repositories, analysis, bugs and development tasks for the engineering agents.')
    ]
  }
]

/** BRAIN's coordination plan for a request (built by src/main/brain/coordinator.ts). */
export interface BrainPlan {
  request: string
  intent: string
  groups: string[]
  branches: BranchId[]
  systems: { id: SystemId; name: string; role: string }[]
  tools: { total: number; safe: number; confirm: number; approval: string[] }
  agent: { recommended: boolean; why: string }
  automation: { possible: boolean; why: string; recur: string | null }
  approval: { required: boolean; why: string }
  evaluation: string[]
  steps: string[]
}

export interface SystemSummary {
  id: SystemId
  name: string
  tagline: string
  description: string
  state: BranchState
  activity: string
  lastActivity: string | null
  modules: (SystemModule & { state: BranchState | null; activity: string | null })[]
}

/** Summaries for the ten systems from the branch summaries (real health checks; nothing invented). */
export function summarizeSystems(branches: { id: BranchId; state: BranchState; activity: string; lastActivity: string | null }[]): SystemSummary[] {
  const by = new Map(branches.map((b) => [b.id, b]))
  return SYSTEMS.map((s) => {
    const own = by.get(s.branches[0])
    const others = s.branches.slice(1).map((b) => by.get(b))
    const latest = s.branches.map((b) => by.get(b)).filter((b) => b?.lastActivity).sort((a, b) => b!.lastActivity!.localeCompare(a!.lastActivity!))[0]
    const busy = s.branches.map((b) => by.get(b)).find((b) => b?.state === 'processing')
    return {
      id: s.id,
      name: s.name,
      tagline: s.tagline,
      description: s.description,
      state: systemState(own?.state, others.map((o) => o?.state)),
      activity: busy?.activity ?? own?.activity ?? latest?.activity ?? '',
      lastActivity: latest?.lastActivity ?? null,
      modules: s.modules.map((x) => ({ ...x, state: x.unavailable ? null : (by.get(x.branch)?.state ?? null), activity: x.unavailable ? null : (by.get(x.branch)?.activity ?? null) }))
    }
  })
}

export const SYSTEM: Record<SystemId, SystemDef> = Object.fromEntries(SYSTEMS.map((s) => [s.id, s])) as Record<SystemId, SystemDef>

/** The system a branch belongs to (every branch belongs to exactly one). */
export function systemOf(branch: BranchId): SystemId {
  const s = SYSTEMS.find((x) => x.branches.includes(branch))
  if (!s) throw new Error(`Branch ${branch} has no system`)
  return s.id
}

/** A system's state from its branches: processing if any branch is working; the system's own branch if it
 *  is offline or needs attention; degraded if any of its branches is degraded, offline or needs attention;
 *  otherwise the system's own branch state. */
export function systemState(own: BranchState | undefined, others: (BranchState | undefined)[]): BranchState {
  const all = [own, ...others].filter((x): x is BranchState => !!x)
  if (!all.length) return 'idle'
  if (all.includes('processing')) return 'processing'
  if (own === 'attention' || own === 'offline') return own
  if (all.some((x) => x === 'attention' || x === 'offline' || x === 'degraded')) return 'degraded'
  return own ?? (all.includes('online') ? 'online' : 'idle')
}
