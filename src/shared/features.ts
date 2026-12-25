// The Feature Hub's registry: every JARVIS feature, once, in one of twelve categories, with where it opens.
// Most features are the systems' modules (src/shared/systems.ts) — adding a module there only needs a
// category here (a test fails until it has one). Features that live outside the systems are listed in EXTRA.
import { SYSTEMS, type ModuleTarget, type SystemId } from './systems'

export const FEATURE_CATEGORIES = [
  { id: 'intelligence', name: 'Intelligence & Research' },
  { id: 'memory', name: 'Memory & Archive' },
  { id: 'finance', name: 'Finance & Investments' },
  { id: 'system', name: 'System & Performance' },
  { id: 'automation', name: 'Automation & Agents' },
  { id: 'web', name: 'Web & Browser' },
  { id: 'comms', name: 'Communications & Voice' },
  { id: 'creative', name: 'Creativity & Media' },
  { id: 'learning', name: 'Learning & Education' },
  { id: 'spatial', name: 'Spatial Intelligence & COSMOS' },
  { id: 'engineering', name: 'Software Engineering' },
  { id: 'productivity', name: 'Productivity & Organization' }
] as const
export type FeatureCategory = (typeof FEATURE_CATEGORIES)[number]['id']

/** Where a feature opens: a systems target, or one of the places that sit outside the systems. */
export type FeatureTarget =
  | ModuleTarget
  | { kind: 'mode'; mode: 'nexus' | 'voice' | 'command' }
  | { kind: 'briefing' }
  | { kind: 'mail' }

/** live: opens and works. planned: announced in JARVIS but not built — shown, never opened. */
export type FeatureStatus = 'live' | 'planned'

export interface Feature {
  id: string
  name: string
  description: string
  /** A lucide icon name the hub knows (see FeatureHub's ICONS). */
  icon: string
  category: FeatureCategory
  open: FeatureTarget
  status: FeatureStatus
  /** The system it belongs to, when it is one of a system's modules. */
  system?: SystemId
  keywords?: string
}

type Placement = { category: FeatureCategory; icon: string; name?: string; description?: string; keywords?: string } | null

/** Category and icon for each systems module. null: the same place is already listed under another name. */
export const MODULE_PLACEMENT: Record<string, Placement> = {
  'brain-coordination': { category: 'intelligence', icon: 'BrainCircuit', name: 'Brain', keywords: 'reasoning coordination planning' },
  'brain-conversation': { category: 'comms', icon: 'MessagesSquare', keywords: 'chat activity' },
  'brain-models': { category: 'system', icon: 'Cpu', name: 'AI Models & Routing', keywords: 'providers claude groq openai keys' },
  'memory-universe': { category: 'memory', icon: 'Sparkles', name: 'Memory Universe', keywords: 'long-term memories 3d' },
  'memory-knowledge': { category: 'memory', icon: 'Network', keywords: 'knowledge universe graph' },
  'memory-library': { category: 'memory', icon: 'Library', keywords: 'second brain library' },
  'memory-timeline': { category: 'memory', icon: 'History', keywords: 'conversations history' },
  'memory-profile': { category: 'memory', icon: 'UserRound', keywords: 'about me preferences' },
  'memory-projects': { category: 'productivity', icon: 'FolderKanban' },
  'memory-documents': { category: 'productivity', icon: 'FileText', keywords: 'files pdf organise organization' },
  'memory-videos': { category: 'memory', icon: 'Film', keywords: 'youtube watched' },
  'voice-assistant': { category: 'comms', icon: 'AudioLines', name: 'Voice Engine', keywords: 'wake word hey jarvis speech voice settings' },
  'voice-mode': { category: 'comms', icon: 'Mic', keywords: 'talk hands-free' },
  'voice-imessage': { category: 'comms', icon: 'MessageCircle', keywords: 'texts sms' },
  'voice-calling': { category: 'comms', icon: 'Phone', keywords: 'phone calls bland' },
  'intel-research': { category: 'web', icon: 'Globe', keywords: 'research operator browse' },
  'intel-strategy': { category: 'intelligence', icon: 'Target', keywords: 'opportunities markets business' },
  'intel-finance': { category: 'finance', icon: 'Wallet', keywords: 'money budget accounts transactions' },
  'intel-hockey': { category: 'intelligence', icon: 'Trophy', keywords: 'nhl sports players' },
  'intel-sonic': { category: 'creative', icon: 'Music', keywords: 'music compose sound' },
  'intel-studio': { category: 'creative', icon: 'Clapperboard', keywords: 'video editing' },
  'intel-creative': { category: 'creative', icon: 'Palette', keywords: 'images tools' },
  'intel-archive': { category: 'memory', icon: 'Archive', keywords: 'archive centre center' },
  'intel-learn': { category: 'learning', icon: 'GraduationCap', keywords: 'study courses' },
  'intel-looks': { category: 'learning', icon: 'ScanFace', keywords: 'looksmaxxing appearance' },
  'spatial-vision': { category: 'spatial', icon: 'Camera', keywords: 'vision camera' },
  'spatial-design': { category: 'spatial', icon: 'Box', keywords: '3d house room design' },
  'spatial-memory': null,
  'auto-jobs': { category: 'automation', icon: 'Workflow', keywords: 'jobs workflows background' },
  'auto-tasks': { category: 'productivity', icon: 'ListChecks', keywords: 'todo routines' },
  'auto-automations': { category: 'automation', icon: 'Zap', keywords: 'rules triggers' },
  'auto-files': null,
  'improve-performance': { category: 'system', icon: 'Gauge', name: 'Performance Intelligence', keywords: 'habits goals personal performance' },
  'improve-human': { category: 'learning', icon: 'TrendingUp', keywords: 'growth evolution' },
  'improve-jarvis': { category: 'system', icon: 'RefreshCcw', keywords: 'evolution improve' },
  'improve-system': { category: 'system', icon: 'Activity', keywords: 'cpu memory battery health diagnostics' },
  'science-cosmos': { category: 'spatial', icon: 'Orbit', keywords: 'space planets solar system universe' },
  'science-centre': { category: 'intelligence', icon: 'FlaskConical', keywords: 'science research papers' },
  'tools-registry': { category: 'automation', icon: 'Wrench', keywords: 'tools integrations' },
  'tools-plugins': { category: 'automation', icon: 'Plug', keywords: 'plugins integrations connect' },
  'tools-providers': null,
  'tools-mac': { category: 'system', icon: 'Laptop', keywords: 'mac apps control' },
  'agent-workforce': { category: 'automation', icon: 'Users', keywords: 'agents missions departments' },
  'agent-engineering': { category: 'engineering', icon: 'Code2', name: 'Software Engineering Intelligence', keywords: 'code projects build' }
}

const view = (v: string, focus?: string): ModuleTarget => ({ kind: 'view', view: v, ...(focus ? { focus } : {}) })
const live = (id: string, name: string, category: FeatureCategory, icon: string, open: FeatureTarget, description: string, keywords?: string): Feature => ({ id, name, category, icon, open, description, status: 'live', ...(keywords ? { keywords } : {}) })

/** Features that live outside the systems' modules. */
export const EXTRA: Feature[] = [
  live('security', 'Cybersecurity Centre', 'system', 'ShieldCheck', { kind: 'view', view: 'security' }, 'Your security in one place: a score with reasons, account protection, data breaches, keys left in code, this Mac’s defences, app permissions, network, threats and guided incident response. Changes need your approval.', 'cyber security password breach hacked mfa passkey 2fa login leak virus malware firewall phishing privacy permissions incident'),
  live('notion', 'Notion Intelligence', 'productivity', 'NotebookText', { kind: 'view', view: 'notion' }, 'Your Notion as a knowledge source: search by title, words and meaning, read pages and databases, and ask about your projects, tasks, goals and ideas. Every answer names its pages. Read-only.', 'notion workspace pages databases wiki notes projects tasks goals ideas search ask sync knowledge'),
  live('files', 'File Intelligence', 'productivity', 'FileSearch', { kind: 'view', view: 'files' }, 'Finds, understands and connects the files in the folders you choose: search by meaning, answers from your documents, duplicates, related files and tidy-up plans you approve. Everything stays on this computer.', 'files search find documents pdf word excel powerpoint duplicates storage folders organize downloads ocr semantic index disk space finder'),
  live('anomaly', 'Anomaly Detection', 'system', 'Radar', { kind: 'view', view: 'anomaly' }, 'Learns what is normal for your Mac, apps, network, watched folders and saved finances, reports what is unusual with evidence, and links related signals into investigations. Changes need your approval.', 'security threat monitoring unusual suspicious malware network files integrity crash battery investigation alert incident intrusion'),
  live('world-sim', 'World Simulator', 'intelligence', 'Globe2', { kind: 'view', view: 'world' }, 'What-if scenarios on real World Bank, IMF and UN trade data: globe and maps, domino effects, country development, supply chains, technology, disasters, futures to 2100, alternative history, fictional worlds and a scenario lab, all with uncertainty ranges.', 'geopolitics economy simulation globe map countries gdp inflation trade sanctions oil birth rate what if domino supply chain power index future history timeline world builder fictional country disaster technology policy'),
  live('dev-centre', 'Development Centre', 'engineering', 'Code2', { kind: 'view', view: 'dev' }, 'A full development environment: Monaco editor, real terminals, Git, Claude Code agents, language servers, debugging, tests and project intelligence.', 'ide vscode code editor terminal git claude code monaco debug programming cursor'),
  live('contacts', 'Contacts Intelligence', 'productivity', 'Users', { kind: 'view', view: 'contacts' }, 'Your personal CRM: people, birthdays, interaction history, follow-ups and AI summaries from what you’ve stored.', 'crm people friends family clients birthdays address book relationships'),
  live('command-centre', 'Command Centre', 'productivity', 'Radar', { kind: 'view', view: 'command' }, 'Your day at a glance: priorities with reasons, projects, messages, what changed and what JARVIS recommends next.', 'dashboard overview priorities today executive'),
  live('operations', 'Operations', 'automation', 'Activity', view('command', 'ops'), 'Everything JARVIS is doing on one screen: agents, automations, memory, discoveries, connections, this Mac and what needs you.', 'dashboard status command centre live agents automations health overview'),
  live('global-timeline', 'Timeline', 'automation', 'History', view('command', 'timeline'), 'Everything that happened, from every part of JARVIS, in one line of time. Filter by kind, day, project and words.', 'history activity log events what happened yesterday'),
  live('workflows', 'Workflows', 'automation', 'Workflow', view('command', 'flows'), 'Build automations by drawing them: a start, conditions, waits, questions and actions. Test one without doing anything for real, and see every run.', 'automation automate rules builder trigger schedule when then node zapier n8n'),
  live('app-health', 'App Health', 'system', 'HeartPulse', view('command', 'health'), 'Checks JARVIS itself: database, background work, connections, slow or failing requests, known flaws in its packages, and a map of how it is built.', 'diagnostics status errors broken architecture packages vulnerabilities performance'),
  live('intelligence-centre', 'Intelligence Centre', 'intelligence', 'BrainCircuit', { kind: 'view', view: 'centre' }, 'One place for the agents, their tasks, your long-term objectives, decisions, research, improvements and daily reports. Shows what JARVIS is doing and why, and what needs you.', 'autonomous command centre agents objectives goals strategy decisions orchestration diagnostics reports improvement bus'),
  live('research-workspace', 'Research Workspace', 'intelligence', 'FlaskConical', { kind: 'view', view: 'research' }, 'Your own research: questions, hypotheses, sources with a credibility score, findings linked as evidence, contradictions and conclusions, with citations to export.', 'research study thesis hypothesis evidence sources citations doi paper bibliography science notes'),
  live('nexus', 'Nexus', 'system', 'Share2', { kind: 'mode', mode: 'nexus' }, 'Live map of every system and the work flowing between them.', 'map systems'),
  live('command', 'Command Mode', 'automation', 'Terminal', { kind: 'mode', mode: 'command' }, 'Run approved operations on this Mac.', 'shell commands'),
  live('tickr', 'TickR', 'finance', 'CandlestickChart', view('finance', 'tickr'), 'Market research, watchlists, paper trading and company news, every figure sourced.', 'stocks markets trading watchlist'),
  live('investments', 'Investments', 'finance', 'PieChart', view('finance', 'investments'), 'Your holdings and portfolio as JARVIS knows them.', 'portfolio holdings'),
  live('chess', 'Chess Academy', 'learning', 'Crown', view('learn', 'chess'), 'Lessons, puzzles, games and your progress in chess.', 'chess puzzles'),
  live('dev-usage', 'Claude Code Usage', 'engineering', 'BarChart3', view('engineering', 'analytics'), 'Tokens, sessions and spend across your Claude Code work.', 'tokens credits analytics developer'),
  live('branches', 'Branches', 'system', 'GitBranch', { kind: 'workspace', workspace: 'branches' }, 'Every branch of JARVIS with its health and activity.', 'status health'),
  live('browser', 'Browser', 'web', 'Compass', { kind: 'workspace', workspace: 'browser' }, 'The pages and sources JARVIS has open for you.', 'web pages'),
  live('briefing', 'Daily Briefing', 'productivity', 'Newspaper', { kind: 'briefing' }, 'Weather, calendar, tasks, reminders and news in one read.', 'morning news weather'),
  live('mail', 'Mail', 'comms', 'Mail', { kind: 'mail' }, 'Important email, summarised (needs Google connected).', 'email gmail inbox'),
  live('notes', 'Notes', 'productivity', 'StickyNote', { kind: 'deck', tab: 'notes' }, 'Your notes, searchable by JARVIS.', 'notes'),
  live('alerts', 'Alerts', 'system', 'Bell', { kind: 'deck', tab: 'alerts' }, 'Everything that needs your attention.', 'notifications'),
  live('personality', 'Personality', 'comms', 'Smile', { kind: 'settings', section: 'personality' }, 'How JARVIS speaks and behaves.', 'persona tone'),
  live('appearance', 'Appearance', 'system', 'Paintbrush', { kind: 'settings', section: 'appearance' }, 'Colours, theme and layout.', 'theme colours'),
  live('account', 'Account & Devices', 'system', 'Smartphone', { kind: 'settings', section: 'account' }, 'Your JARVIS account, sync and your other devices.', 'sync phone website'),
  live('diagnostics', 'Diagnostics', 'system', 'Stethoscope', { kind: 'settings', section: 'diagnostics' }, 'Checks and logs for when something is wrong.', 'logs debug'),
  {
    id: 'bank-connections',
    name: 'Bank Connections',
    category: 'finance',
    icon: 'Landmark',
    open: view('finance'),
    status: 'planned',
    description: 'Linking bank accounts directly. Planned: today you enter or import transactions.'
  },
  {
    id: 'tax-documents',
    name: 'Tax & Financial Documents',
    category: 'finance',
    icon: 'Receipt',
    open: view('finance'),
    status: 'planned',
    description: 'Tax help and financial document handling. Planned, not built yet.'
  }
]

/** Every feature, each once. */
export function allFeatures(): Feature[] {
  const out: Feature[] = []
  for (const s of SYSTEMS) {
    for (const mod of s.modules) {
      const p = MODULE_PLACEMENT[mod.id]
      if (!p) continue
      out.push({
        id: mod.id,
        name: p.name ?? mod.name,
        description: p.description ?? mod.description,
        icon: p.icon,
        category: p.category,
        open: mod.open,
        status: mod.unavailable ? 'planned' : 'live',
        system: s.id,
        ...(p.keywords ? { keywords: p.keywords } : {})
      })
    }
  }
  return [...out, ...EXTRA]
}

/** Case-insensitive match on name, description, category and keywords; every word must match. */
export function searchFeatures(list: Feature[], query: string): Feature[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return list
  const cat = Object.fromEntries(FEATURE_CATEGORIES.map((c) => [c.id, c.name]))
  const scored = list
    .map((f) => {
      const name = f.name.toLowerCase()
      const hay = `${name} ${f.description} ${cat[f.category]} ${f.keywords ?? ''}`.toLowerCase()
      if (!words.every((w) => hay.includes(w))) return null
      return { f, score: words.every((w) => name.includes(w)) ? (name.startsWith(words[0]) ? 0 : 1) : 2 }
    })
    .filter((x): x is { f: Feature; score: number } => !!x)
  return scored.sort((a, b) => a.score - b.score).map((x) => x.f)
}
