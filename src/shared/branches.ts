// Branches: the logical intelligence systems JARVIS is made of. A branch is not a separate AI model:
// it is a set of tools (executed through the one tool registry, with its central permission rules),
// the services those tools depend on, and a health check against those real services. The Brain
// (the orchestrator) selects branches for each request and records which ones it actually used.
//
// This file is pure and shared (main process, renderer, server) so a future Owen Corp app can read
// the same registry without depending on JARVIS's UI.

export const BRANCH_IDS = ['brain', 'finance', 'voice', 'intelligence', 'memory', 'spatial', 'automation', 'integrations', 'learn', 'science', 'engineering', 'strategy', 'archive', 'studio', 'documents', 'performance', 'evolution', 'workforce', 'hockey', 'sonic'] as const
export type BranchId = (typeof BRANCH_IDS)[number]

/** ONLINE: verified working · IDLE: available but unverified/unused recently · PROCESSING: working now ·
 *  DEGRADED: partly working · OFFLINE: unavailable · NEEDS_ATTENTION: waiting for the user. */
export type BranchState = 'online' | 'idle' | 'processing' | 'degraded' | 'offline' | 'attention'

export type ConnectionState = 'connected' | 'available' | 'not-configured' | 'error' | 'off'
export interface BranchConnection {
  name: string
  state: ConnectionState
  detail: string
  /** Where to fix or configure it (a Settings section id), when there is one. */
  settings?: string
}

export interface BranchMeta {
  id: BranchId
  name: string
  description: string
  responsibilities: string[]
  /** Tool categories (registry `category`) this branch executes through. */
  groups: string[]
  /** Individual tools assigned to this branch regardless of category. */
  tools?: string[]
  dependencies: string[]
  /** Settings sections that configure this branch. */
  settings: { label: string; section: string }[]
}

export const BRANCHES: Record<BranchId, BranchMeta> = {
  brain: {
    id: 'brain',
    name: 'Brain',
    description: 'The central orchestrator: interprets each request, selects branches and tools, checks permissions and combines the results into one answer.',
    responsibilities: ['Request interpretation', 'Task planning', 'Branch selection', 'Tool selection', 'Multi-branch coordination', 'Context management', 'Execution oversight', 'Permission management', 'Result synthesis'],
    groups: [],
    tools: [],
    dependencies: ['AI provider (reasoning model)', 'Tool registry and approvals', 'Memory (context)'],
    settings: [
      { label: 'AI provider and models', section: 'providers' },
      { label: 'Tool permissions', section: 'system' }
    ]
  },
  finance: {
    id: 'finance',
    name: 'Financial Intelligence',
    description: 'Your accounts, transactions, budgets, goals, subscriptions, investments and forecasts. Recommendation-only: it never moves money.',
    responsibilities: ['Account aggregation', 'Transaction categorisation', 'Budgeting', 'Investment tracking', 'Savings goals', 'Financial reporting', 'Financial insights'],
    groups: ['finance'],
    dependencies: ['Local finance ledger', 'Daily net-worth snapshot job', 'Bank / market-data providers (not connected)'],
    settings: [{ label: 'Tool permissions', section: 'system' }]
  },
  voice: {
    id: 'voice',
    name: 'Voice Intelligence',
    description: 'Wake word, speech recognition and spoken replies.',
    responsibilities: ['Speech recognition', 'Voice input', 'Spoken responses', 'Audio processing', 'Voice interaction settings'],
    groups: ['comms'],
    dependencies: ['Microphone permission', 'On-device wake word and Whisper models', 'JARVIS Voice Engine (Kokoro-82M on this Mac; macOS voice as fallback)'],
    settings: [{ label: 'Voice', section: 'voice' }]
  },
  intelligence: {
    id: 'intelligence',
    name: 'Intelligence',
    description: 'Web research, news, weather and reading pages, with sources.',
    responsibilities: ['Web research', 'Information gathering', 'Source evaluation', 'Research summaries', 'External information processing'],
    groups: ['information', 'web', 'video'],
    dependencies: ['Tavily web search key', 'AI provider', 'Open-Meteo weather', 'RSS news feeds'],
    settings: [{ label: 'Integrations (search key)', section: 'system' }]
  },
  memory: {
    id: 'memory',
    name: 'Memory',
    description: 'What JARVIS knows about you and your work, with provenance, conflict review and history.',
    responsibilities: ['Conversation history', 'Long-term context', 'Memory retrieval', 'Memory organisation', 'Contextual personalisation'],
    groups: ['memory', 'knowledge', 'contacts'],
    dependencies: ['Local database', 'On-device embeddings', 'AI utility model (conflict checks, extraction)', 'Knowledge Graph 2.0'],
    settings: [{ label: 'Memory', section: 'memory' }]
  },
  spatial: {
    id: 'spatial',
    name: 'Spatial Intelligence',
    description: 'Camera vision and screen understanding: what JARVIS can see, with your permission.',
    responsibilities: ['Image analysis', 'Camera input (with permission)', 'Screen understanding', 'Spatial reasoning', 'Visual data interpretation'],
    groups: ['vision'],
    dependencies: ['Camera permission', 'Vision-capable model'],
    settings: [{ label: 'Camera and screen awareness', section: 'companion' }]
  },
  automation: {
    id: 'automation',
    name: 'Automation',
    description: 'Scheduled and background work on the durable job engine, plus your tasks, notes and projects.',
    responsibilities: ['Scheduled tasks', 'Recurring workflows', 'Conditional automation', 'Multi-step execution', 'Background processing', 'Task monitoring'],
    groups: ['productivity'],
    tools: ['schedule_job', 'list_jobs', 'cancel_job'],
    dependencies: ['Job engine (persistent state, retries, recovery)', 'AI utility model for background agents', 'Autonomy level'],
    settings: [{ label: 'Tool permissions', section: 'system' }]
  },
  learn: {
    id: 'learn',
    name: 'Learning Mode',
    description: 'Interactive lessons on the Visual Intelligence Engine, and Chess Academy: adaptive chess training with your own Stockfish.',
    responsibilities: ['Visual explanations', 'Interactive 3D models and simulations', 'Graphs, timelines and diagrams', 'Guided lessons by level', 'Saved lessons and session history', 'Chess Academy: assessment, lessons, puzzles, tutor, game analysis, openings, endgames'],
    groups: ['visual', 'chess'],
    dependencies: ['Visual Intelligence Engine (renders on this Mac)', 'AI provider (builds lessons from your questions; chess tutor)', 'Local lesson library', 'Stockfish chess engine (your own copy, optional)'],
    settings: [{ label: 'AI provider and models', section: 'providers' }]
  },
  science: {
    id: 'science',
    name: 'Scientific Intelligence',
    description: 'Autonomous astronomical research: transit searches of public NASA TESS light curves, candidate vetting against the NASA Exoplanet Archive, and the exoplanet research literature. JARVIS’s own findings are never presented as confirmed discoveries.',
    responsibilities: ['Planet Discovery (first module)', 'NASA Exoplanet Archive catalogue snapshots', 'TESS light-curve analysis (BLS transit search and vetting)', 'Candidate assessment with evidence and status history', 'Seven-year literature investigation (arXiv, NASA reports, ADS)', 'Continuous research scheduling within resource limits', 'Candidate reports, notifications and briefing items'],
    groups: ['science'],
    dependencies: ['NASA Exoplanet Archive (public)', 'MAST / TESS (public)', 'arXiv and NASA NTRS (public)', 'NASA ADS (optional, your token)', 'Memory (candidate notes)', 'On-device embedding model (semantic library search)', 'AI provider (optional plain-language report summaries)'],
    settings: [{ label: 'AI provider', section: 'providers' }]
  },
  engineering: {
    id: 'engineering',
    name: 'Software Engineering Intelligence',
    description: 'Understands, develops, tests, reviews and debugs software in connected repositories — always in JARVIS’s own isolated branch, with repository code run in a sandbox, and merging only with your approval.',
    responsibilities: ['Repository knowledge graph (files, imports, symbols, tables, endpoints, integrations)', 'Architecture, dependency and impact analysis', 'Autonomous development in isolated branches', 'Sandboxed tests, typechecks and builds', 'Code review and dependency audit', 'Debugging with bug history', 'Development timeline, diffs and reports', 'Rollback and approved merges'],
    groups: ['engineering'],
    dependencies: ['git', 'macOS sandbox (sandbox-exec)', 'AI provider (development, AI review and root-cause analysis)', 'Job engine (durable tasks)', 'Memory (decisions and fixes)'],
    settings: [{ label: 'AI provider', section: 'providers' }]
  },
  strategy: {
    id: 'strategy',
    name: 'Strategic Intelligence',
    description: 'Autonomous Opportunity Discovery: continuously collects public evidence (Hacker News, GitHub, arXiv, your JARVIS usage), finds needs and gaps, evaluates opportunities on separate dimensions with sources, and turns approved ones into projects.',
    responsibilities: ['Continuous discovery scans within source limits', 'Need and open-question detection', 'Theme clustering and de-duplication', 'Multi-dimensional evaluation with confidence', 'Evidence-based reports with sources', 'Deeper research with Web Intelligence', 'Opportunity → project pipeline'],
    groups: ['strategy'],
    dependencies: ['Public APIs: Hacker News (Algolia), GitHub search, arXiv', 'Web Intelligence (research)', 'AI provider (optional write-ups and planning documents)', 'Job engine (scheduled scans)'],
    settings: [{ label: 'AI provider', section: 'providers' }]
  },
  archive: {
    id: 'archive',
    name: 'Archive Centre',
    description: 'Your media library: photos, videos, screenshots and recordings, stored on this Mac, indexed on-device and searchable in plain language.',
    responsibilities: ['Media storage', 'Metadata and thumbnails', 'On-device labels and text', 'Smart categories and collections', 'Natural-language media search', 'Media for other branches (with your permission)'],
    groups: ['archive'],
    tools: ['finance_documents'],
    dependencies: ['Local media storage', 'macOS media reader and Vision (jarvis-native)', 'Archive indexing job', 'AI vision model (only for optional AI descriptions)'],
    settings: [{ label: 'Archive settings and branch access', section: 'archive' }]
  },
  studio: {
    id: 'studio',
    name: 'Creative Studio',
    description: 'JARVIS’s creation environment: the 3D Design Studio (rooms, homes, buildings and gardens as editable 3D scenes) and the Video Creation Studio (concept, script and storyboard with the Creative Director, AI footage from your providers, a multitrack editor and native rendering), and Looksmaxxing Intelligence (personal presentation and care: camera analysis, hairstyles, skincare, grooming routines and wardrobe — never scoring appearance).',
    responsibilities: ['3D design from descriptions, templates and floor plans', 'Interactive 3D editing, walkthroughs and exports', 'Design assistant and estimates', 'Creative direction', 'Scriptwriting', 'Storyboards and continuity', 'AI video, image and audio generation', 'Multitrack editing', 'Rendering and export', 'Production approvals', 'Personal care: camera analysis, hairstyles, skincare, grooming, wardrobe'],
    groups: ['studio', 'design', 'looks'],
    dependencies: ['AI provider (Creative Director)', 'Generation providers (Runway, Gemini, OpenAI Images, ElevenLabs; macOS voices are free)', 'Native renderer (AVFoundation via jarvis-native)', 'Archive Centre (asset storage)', 'Job engine', 'Camera and on-device Apple Vision (Looksmaxxing)', 'Performance habits (personal-care routines)'],
    settings: [{ label: 'Provider keys', section: 'plugins' }]
  },
  performance: {
    id: 'performance',
    name: 'Performance Intelligence',
    description: 'Your goals, milestones, habits and time, measured from your records, with an AI coach that finds bottlenecks and proposes changes you approve.',
    responsibilities: ['Goal and milestone tracking', 'Weighted progress and forecasts', 'Habit consistency', 'Time tracking', 'Bottleneck detection and coaching', 'Weekly and monthly reports', 'Deadline alerts'],
    groups: ['performance'],
    dependencies: ['JARVIS Tasks', 'Calendar (optional: conflicts, free time, work blocks)', 'AI provider (coach interpretation)', 'Memory (achievements and preferences)', 'Job engine (daily checks, reports)', 'Notion (optional report copies)'],
    settings: [{ label: 'AI provider', section: 'providers' }]
  },
  documents: {
    id: 'documents',
    name: 'Document Centre',
    description: 'Organizes the folders you authorize: judgment when you delegate, exact obedience when you instruct, suggestions when it notices clutter. Verified, logged and undoable; nothing is deleted without you.',
    responsibilities: ['Delegated organization', 'Explicit file instructions', 'Duplicate and version detection', 'Clutter monitoring and suggestions', 'Descriptive renaming', 'Learned organization preferences', 'Undo and activity log'],
    groups: ['documents'],
    dependencies: ['Folders you authorized for organizing', 'Document readers (PDF, Word, Pages, text)', 'AI provider (judgment for unclear files)', 'Monitoring job and folder watchers', 'macOS Trash'],
    settings: [{ label: 'AI provider', section: 'providers' }]
  },
  integrations: {
    id: 'integrations',
    name: 'Integrations',
    description: 'Gmail, calendars, Safari, Mac apps and system controls, files, and future services such as Notion.',
    responsibilities: ['Gmail', 'Calendar', 'Notion', 'Safari / browser workflows', 'Mac apps and settings', 'External APIs'],
    groups: ['email', 'calendar', 'browser', 'desktop', 'system', 'accessibility', 'files', 'notion', 'canva'],
    dependencies: ['Google account (OAuth)', 'Calendar and Reminders permission', 'Automation / Accessibility permissions', 'Notion token (not connected)'],
    settings: [
      { label: 'Google, calendars, permissions', section: 'system' }
    ]
  },
  evolution: {
    id: 'evolution',
    name: 'Self-Improvement',
    description: 'Measures JARVIS, finds weaknesses, proposes and tests improvements under your approval — and helps you develop your own skills and goals.',
    responsibilities: ['System monitoring and capability assessment', 'Improvement proposals with evidence', 'Isolated experiments and verified deployments', 'Technology discovery', 'Human development: skills, assessments, plans, insights'],
    groups: ['evolution'],
    tools: ['self_improvement_status', 'propose_improvement', 'development_status', 'record_skill_self_rating'],
    dependencies: ['Software Engineering Intelligence (code changes)', 'Performance Intelligence (goals)', 'Tavily (technology discovery)', 'AI provider (evaluations and suggestions)'],
    settings: [{ label: 'Evolution Centre settings', section: 'system' }]
  },
  hockey: {
    id: 'hockey',
    name: 'Hockey Intelligence',
    description: 'A hockey scouting department, analytics team, historian and development coach: NHL teams and players, prospects and the draft, advanced stats, trades, tactics, history and your own hockey — from official and credited sources, kept current by a research job.',
    responsibilities: ['NHL standings, rosters, players and teams', 'Prospect database and JARVIS projections', 'Draft rankings (NHL Central Scouting) and mock drafts', 'Advanced analytics (MoneyPuck)', 'Comparisons across seasons and eras', 'Trade and roster evaluation', 'Tactical library with rink diagrams', 'Hockey history (stored records + cited research)', 'Personal hockey development and footage reviews', 'Autonomous hockey research and findings'],
    groups: ['hockey'],
    dependencies: ['NHL public data endpoints (no key)', 'MoneyPuck data files (credited)', 'Tavily web research (history, news)', 'Elite Prospects API (optional, your key)', 'Contract data (PuckPedia licence, or entered by you)', 'AI provider (summaries, footage reviews)', 'Video service (footage)'],
    settings: [{ label: 'AI Providers (web research key)', section: 'providers' }]
  },
  sonic: {
    id: 'sonic',
    name: 'Sonic Intelligence',
    description: 'An audio scientist, music theorist, composer and mix engineer: analyses any sound mathematically, explains it, and turns a single sound, a melody, a MIDI idea or a description into an original multi-instrument composition you can edit, mix, master and export.',
    responsibilities: ['Audio analysis (pitch, spectrum, envelope, onsets, tempo, key, loudness)', 'Signal processing laboratory (FFT, STFT, filters, convolution, resampling, time-stretch, pitch-shift, synthesis)', 'Music theory and composition in 11 genres', 'Single sound → full composition', 'Multitrack studio: piano roll, mixing, automation, mastering', 'Export (WAV, AAC, MIDI, stems)', 'Cloud sound and music generation (ElevenLabs, your key)', 'Licensing and provenance of every sound'],
    groups: ['sonic'],
    dependencies: ['On-device DSP, composition and synthesis engines (no key)', 'macOS Core Audio (decoding, AAC export)', 'ElevenLabs sound effects and music (optional, your key)', 'AI provider (optional producer’s notes)'],
    settings: [{ label: 'ElevenLabs key (Plugins & Integrations)', section: 'plugins' }]
  },
  workforce: {
    id: 'workforce',
    name: 'Agent Workforce',
    description: 'JARVIS coordinating a workforce of departments and specialist agents: missions planned into task graphs, run in parallel when independent, verified, peer-reviewed and synthesised — on demand and on authorised schedules.',
    responsibilities: ['Mission planning and task decomposition', 'Departments, directors and specialist agents', 'Dynamic specialist creation', 'Parallel, dependency-aware execution on the job engine', 'Structured agent collaboration', 'Central permissions and the approval queue', 'Verification and peer review', 'Model routing, budgets and cost tracking', 'Background missions (schedules and events)'],
    groups: ['workforce'],
    dependencies: ['AI provider (planning, agents, reviews)', 'Job engine (durable missions, recovery)', 'Tool registry and central permissions', 'Knowledge Graph 2.0 (context)', 'Nexus memory (verified outcomes)', 'Self-Improvement (workforce proposals)'],
    settings: [{ label: 'Autonomy level (limits what agents may run)', section: 'system' }]
  }
}

/** Which branch executes a tool (by explicit assignment, then by its registry category). */
export function branchOfTool(name: string, category: string | undefined): BranchId {
  for (const b of BRANCH_IDS) if (BRANCHES[b].tools?.includes(name)) return b
  const cat = category ?? 'system'
  for (const b of BRANCH_IDS) if (BRANCHES[b].groups.includes(cat)) return b
  return 'brain'
}

/** Branches behind a set of tool groups (the Brain's plan for a request). */
export function branchesForGroups(groups: Iterable<string>): BranchId[] {
  const out = new Set<BranchId>()
  for (const g of groups) for (const b of BRANCH_IDS) if (BRANCHES[b].groups.includes(g)) out.add(b)
  return BRANCH_IDS.filter((b) => out.has(b))
}

export interface BranchSummary {
  id: BranchId
  name: string
  description: string
  state: BranchState
  /** One line: what it is doing or why it is in this state. */
  activity: string
  lastActivity: string | null
  connections: { ok: number; total: number }
}

export interface BranchPerformance {
  /** Window the figures cover. */
  since: string
  requests: number
  /** Only runs with a recorded duration count towards the average. */
  avgMs: number | null
  successRate: number | null
  errorRate: number | null
  /** Brain only: turns that used two or more branches. */
  multiBranch?: number
}

export interface BranchEvent {
  at: string
  title: string
  status: 'ok' | 'error' | 'denied' | 'pending' | 'running' | 'cancelled' | 'info'
  detail: string | null
  ms: number | null
}

export interface BranchCapability {
  name: string
  label: string
  description: string
  risk: 'safe' | 'confirm' | 'always-confirm'
  mode: 'auto' | 'ask' | 'deny'
}

export interface BranchDetail extends BranchSummary {
  responsibilities: string[]
  dependencies: string[]
  settings: { label: string; section: string }[]
  capabilities: BranchCapability[]
  connectionList: BranchConnection[]
  activityLog: BranchEvent[]
  logs: BranchEvent[]
  /** null when this branch's work is not measured (e.g. voice runs in the renderer). */
  performance: BranchPerformance | null
  /** Facts specific to the branch (e.g. autonomy level, account count), label → value. */
  facts: { label: string; value: string }[]
}

/** Derive the displayed state from health and current work; health always wins over "processing". */
export function deriveState(health: { ok: boolean; degraded?: boolean; attention?: boolean; verified?: boolean }, busy: boolean): BranchState {
  if (!health.ok) return 'offline'
  if (health.attention) return 'attention'
  if (health.degraded) return 'degraded'
  if (busy) return 'processing'
  return health.verified ? 'online' : 'idle'
}
