// Every renderer -> main call goes through this typed RPC table. The preload bridge only
// forwards method names listed in RPC_METHODS, so the renderer cannot reach arbitrary IPC.
import type {
  ActivityEntry,
  CalendarEvent,
  ChatMessageView,
  ConversationSummary,
  IntegrationStatus,
  Location,
  MainEvent,
  Memory,
  PriorityMail,
  Episode,
  NewsItem,
  Note,
  OutgoingAttachment,
  Priority,
  Briefing,
  Report,
  ReportKind,
  ProviderStatus,
  ServiceStatus,
  GoogleStatus,
  GoogleService,
  MailDraft,
  MailHeader,
  MailMessage,
  MailOverview,
  MailThread,
  Reminder,
  SecretName,
  SecretStatus,
  Settings,
  SystemSnapshot,
  Task,
  VoiceStatus,
  Weather,
  TimelineItem,
  TimelineQuery,
  ProfileView,
  GraphNode,
  GraphEdge,
  ProjectOverview,
  MemoryCategory,
  Milestone,
  LibraryStatus,
  BrowserState,
  BrowserMode,
  VisionStatus,
  VisionFrame,
  VisionAnswer,
  CameraPermission,
  LibraryHit,
  LibraryFile,
  AccountStatus,
  AccountDetails,
  BillingStatus,
  Project,
  ProjectStatus,
  JarvisNotification,
  MacSystemOverview,
  PermissionInfo,
  PermissionId,
  SettingsPane,
  SystemControl,
  BluetoothStatus,
  CompanionState,
  CompanionSuggestion,
  ApprovalRequest
} from './types'

export interface DiagStepView {
  name: string
  ok: boolean
  info?: boolean
  status?: number
  ms?: number
  detail: string
}
export interface ProviderDiagView {
  provider: 'groq' | 'voice'
  ok: boolean
  summary: string
  config: Record<string, string | number | boolean | null>
  steps: DiagStepView[]
  ranAt: string
}
export interface DiagnosticsResult {
  groq: ProviderDiagView
  voice: ProviderDiagView
  /** Voice clip for the in-app playback check (only on the run that produced it). */
  voiceClip?: Uint8Array
  playback?: { ok: boolean; seconds: number | null; error: string | null; at: string }
  lastSuccess: { groq: string | null; voice: string | null }
}

export type VoiceProfileId = 'conversation' | 'briefing' | 'critical' | 'casual' | 'research'
export interface PronunciationView {
  term: string
  say: string | null
  ipa: string | null
  category: 'name' | 'company' | 'technical' | 'science' | 'ticker' | 'hockey' | 'acronym' | 'other'
}
export interface VoiceEngineView {
  identity: { name: string; direction: string; description: string[]; version: number }
  profiles: { id: VoiceProfileId; name: string; describe: string }[]
  installed: { standard: boolean; high: boolean }
  missingBytes: { standard: number; high: number }
  downloading: boolean
  progress: { done: number; total: number; file: string } | null
  stats: { loaded: boolean; quality: 'standard' | 'high'; syntheses: number; cacheHits: number; lastLatencyMs: number | null; lastAudioS: number | null; lastRtf: number | null; loadMs: number | null; rssMB: number; lastError: string | null }
  settings: { speed: number; pitch: number; volume: number; quality: 'standard' | 'high'; profile: VoiceProfileId; character: number }
  active: boolean
}

export interface ToolInfo {
  name: string
  description: string
  risk: 'safe' | 'confirm' | 'always-confirm'
  mode: 'auto' | 'ask' | 'deny'
  category: string
  modes: string[] | null
}

export interface Rpc {
  'settings.get': () => Settings
  'settings.update': (patch: Partial<Settings>) => Settings
  'secrets.status': () => SecretStatus[]
  'secrets.set': (name: SecretName, value: string) => SecretStatus
  'secrets.clear': (name: SecretName) => SecretStatus
  'provider.status': () => ProviderStatus
  'provider.test': () => ProviderStatus
  'provider.models': () => string[]

  'chat.send': (text: string, opts?: { voice?: boolean; conversationId?: number; attachments?: OutgoingAttachment[] }) => { conversationId: number; blocked?: string }
  'chat.regenerate': (conversationId: number) => { blocked?: string }
  'chat.cancel': () => void
  'chat.history': (conversationId?: number) => { conversationId: number | null; messages: ChatMessageView[] }
  'chat.new': () => { conversationId: number }
  'chat.conversations': () => ConversationSummary[]
  'chat.deleteConversation': (id: number) => void
  'chat.renameConversation': (id: number, title: string) => void
  'approval.respond': (id: string, approved: boolean) => void
  /** Approvals waiting right now (for a window that opens after they were requested). */
  'approval.pending': () => ApprovalRequest[]

  'memory.list': () => Memory[]
  'memory.search': (q: string) => Memory[]
  'memory.add': (content: string, category?: string, opts?: { importance?: number; expires?: string | null }) => { status: 'saved' | 'duplicate' | 'rejected'; memory?: Memory; reason?: string }
  'memory.update': (id: number, patch: { content?: string; category?: string; importance?: number; expires?: string | null; projectId?: number | null; reason?: string }) => Memory | null
  'memory.pending': () => Memory[]
  /** Approve a pending memory; for a conflicting one, "replace" retires the old memory, "keep" keeps both. */
  'memory.approve': (id: number, mode?: 'replace' | 'keep') => Memory | null
  /** What JARVIS learned, corrected and replaced, newest first (optionally for one project). */
  'memory.timeline': (o?: { projectId?: number }) => (import('./types').MemoryRevision & { category: string; projectId: number | null; status: string })[]
  'memory.universe': () => import('./memoryUniverse').UniverseData
  'memory.history': (id: number) => { memory: Memory | null; revisions: import('./types').MemoryRevision[] }
  'memory.episodes': () => Episode[]
  'memory.engine': () => { semantic: boolean; error: string | null; episodes: number; pending: number }
  'memory.delete': (id: number) => boolean
  'memory.stats': () => { memories: number; messages: number; conversations: number }

  'command.overview': (opts?: { refresh?: boolean }) => import('./command').CommandOverview
  'command.seen': () => void
  'command.recommendation': (id: string, action: 'dismiss' | 'snooze', hours?: number) => void
  'command.complete': (taskId: number) => Task | null
  'command.postpone': (taskId: number, days: number) => Task | null
  'command.setLevel': (taskId: number, level: import('./command').Level) => Task | null
  'command.addTask': (t: { title: string; level?: import('./command').Level; dueAt?: string | null; projectId?: number | null }) => Task
  'command.addProject': (name: string) => { id: number; name: string }
  'command.note': (what: string) => void
  'tasks.list': (filter?: 'open' | 'done' | 'all') => Task[]
  'tasks.add': (t: { title: string; priority?: Priority; dueAt?: string | null; notes?: string | null; list?: string; projectId?: number | null }) => Task
  'tasks.update': (id: number, patch: Partial<Pick<Task, 'title' | 'notes' | 'priority' | 'dueAt' | 'list' | 'projectId'>>) => Task | null
  'tasks.search': (q: string) => Task[]
  'tasks.lists': () => string[]
  'tasks.complete': (id: number, completed: boolean) => Task | null
  'tasks.delete': (id: number) => boolean

  'notes.list': () => Note[]
  'notes.search': (q: string) => Note[]
  'notes.add': (n: { title: string; body: string; tags?: string[]; category?: string; projectId?: number | null }) => Note
  'notes.update': (id: number, patch: { title?: string; body?: string; tags?: string[]; category?: string; projectId?: number | null }) => Note | null
  'notes.categories': () => string[]
  'notes.delete': (id: number) => boolean

  'activity.list': () => ActivityEntry[]
  'google.status': () => { gmail: GoogleStatus; calendar: GoogleStatus }
  'google.setClient': (clientId: string, clientSecret: string) => { gmail: GoogleStatus; calendar: GoogleStatus }
  'google.connect': (service: GoogleService) => GoogleStatus
  'google.cancel': (service: GoogleService) => GoogleStatus
  'google.disconnect': (service: GoogleService) => GoogleStatus
  'mail.overview': () => MailOverview
  'mail.priority': (days?: number) => PriorityMail[]
  'mail.search': (q: string, max?: number, pageToken?: string) => { messages: MailHeader[]; nextPageToken: string | null; estimate: number }
  'mail.message': (id: string) => MailMessage
  'mail.thread': (id: string) => MailThread
  'mail.drafts': () => MailDraft[]
  'mail.createDraft': (d: { to: string; cc?: string; subject: string; body: string; replyToId?: string }) => MailDraft
  'mail.updateDraft': (id: string, d: { to: string; cc?: string; subject: string; body: string }) => MailDraft
  'mail.deleteDraft': (id: string) => void
  'mail.sendDraft': (id: string) => { id: string; threadId: string }
  'diagnostics.run': () => DiagnosticsResult
  'diagnostics.last': () => DiagnosticsResult | null
  'diagnostics.recordPlayback': (r: { ok: boolean; seconds: number | null; error: string | null }) => DiagnosticsResult | null
  'briefing.get': () => Briefing
  'intel.run': (input: { kind: ReportKind; query: string; path?: string }) => Report
  'intel.list': () => Report[]
  'intel.delete': (id: number) => boolean
  'intel.cancel': () => void
  'intel.toNote': (id: number) => Note
  'tools.list': () => ToolInfo[]

  'account.status': () => AccountStatus
  'account.signIn': (email: string, password: string) => AccountStatus
  'account.signUp': (email: string, password: string, name: string) => { confirmEmail: boolean }
  'account.resetPassword': (email: string) => void
  'account.signOut': () => AccountStatus
  'account.resolveChoice': (mode: 'merge' | 'replace') => AccountStatus
  'account.syncNow': () => AccountStatus
  'account.details': () => AccountDetails
  'account.updateProfile': (name: string) => AccountStatus
  'account.changePassword': (current: string, next: string) => void
  'account.changeEmail': (email: string) => void
  'account.revokeSession': (id: string) => void
  'account.revokeDevice': (id: string) => void
  'account.signOutOthers': () => number
  'account.deleteAccount': (password: string) => AccountStatus
  'billing.status': () => BillingStatus
  /** Returns the Stripe page to open (Checkout for a new plan, the portal to change an existing one). */
  'billing.checkout': (plan: 'plus' | 'pro' | 'ultra') => { url: string }
  'billing.portal': () => { url: string }

  'timeline.list': (q?: TimelineQuery) => { items: TimelineItem[]; upcoming: TimelineItem[] }
  'chat.bookmark': (conversationId: number, on: boolean) => void
  'profile.get': () => ProfileView
  'profile.reset': (categories: MemoryCategory[]) => number
  'graph.get': () => { nodes: GraphNode[]; edges: GraphEdge[] }
  'projects.overview': (id: number) => ProjectOverview
  'vision.status': () => VisionStatus
  /** macOS's own camera permission prompt (only shown while macOS has not decided). */
  'vision.requestPermission': () => CameraPermission
  /** Ask about the given frames; the question and answer are added to the conversation (frames are not stored). */
  'vision.ask': (question: string, frames: VisionFrame[]) => VisionAnswer
  /** The Vision panel reports its camera session so JARVIS's camera tools know whether it may look. */
  'vision.session': (s: { active: boolean; paused: boolean; device: string | null }) => void
  /** Reply to a vision-capture request with the current (and previous) frame. */
  'vision.frame': (id: string, frames: VisionFrame[] | null, error?: string) => void
  /** Save a snapshot the user chose to keep (asks where). */
  'vision.saveSnapshot': (jpegBase64: string) => string | null
  'browser.state': () => BrowserState
  'browser.setMode': (mode: BrowserMode) => BrowserState
  'browser.pause': (paused: boolean) => BrowserState
  'library.status': () => LibraryStatus
  'library.reindex': () => LibraryStatus
  'library.search': (q: string) => LibraryHit[]
  'library.duplicates': () => LibraryFile[][]
  'library.open': (fileId: number) => void
  'library.reveal': (fileId: number) => void
  'projects.list': (includeArchived?: boolean) => Project[]
  'projects.add': (p: { name: string; description?: string; status?: ProjectStatus; color?: string; dueAt?: string | null; milestones?: Milestone[] }) => Project
  'projects.update': (id: number, patch: { name?: string; description?: string; status?: ProjectStatus; color?: string; dueAt?: string | null; milestones?: Milestone[] }) => Project | null
  'projects.delete': (id: number) => boolean
  'notifications.list': () => JarvisNotification[]
  'notifications.markRead': (id?: number | null) => void
  'notifications.delete': (id: number) => boolean

  'system.detail': () => import('./system').SystemDetail
  'system.history': (sinceMs?: number) => import('./system').SystemSample[]
  'system.refresh': () => import('./system').SystemDetail
  'system.monitorFocus': (on: boolean) => void
  'system.snapshot': () => SystemSnapshot
  'companion.state': () => CompanionState
  'performance.overview': (f?: { from?: string; to?: string; category?: number | null; priority?: import('./performance').Priority | null; kind?: 'long' | 'short' | null; status?: import('./performance').GoalStatus | null }) => import('./performance').PerformanceOverview
  'performance.views': (o?: { includeArchived?: boolean }) => import('./performance').GoalView[]
  'performance.view': (id: number) => import('./performance').GoalView
  'performance.categories': () => import('./performance').Category[]
  'performance.addCategory': (name: string) => import('./performance').Category[]
  'performance.createGoal': (g: import('./performance').GoalInput) => import('./performance').Goal
  'performance.updateGoal': (id: number, p: import('./performance').GoalPatch) => import('./performance').Goal
  'performance.setStatus': (id: number, s: import('./performance').GoalStatus) => import('./performance').Goal
  'performance.duplicateGoal': (id: number) => import('./performance').Goal
  'performance.addMilestone': (goalId: number, m: { name: string; description?: string; deadline?: string | null; priority?: import('./performance').Priority; weight?: number; estimateMin?: number | null }) => import('./performance').Milestone
  'performance.updateMilestone': (id: number, p: Partial<{ estimateMin: number | null; name: string; description: string; deadline: string | null; priority: import('./performance').Priority; status: import('./performance').MilestoneStatus; weight: number; manualProgress: number; notes: string; sort: number }>) => import('./performance').Milestone
  'performance.deleteMilestone': (id: number) => void
  'performance.createTask': (t: { goalId: number; milestoneId?: number | null; parentTaskId?: number | null; title: string; notes?: string; dueAt?: string | null; priority?: import('./performance').Priority; weight?: number; estimateMin?: number | null; recurrence?: string | null }) => import('./performance').GoalTask
  'performance.linkTask': (taskId: number, goalId: number, o?: { milestoneId?: number | null; weight?: number; estimateMin?: number | null; parentTaskId?: number | null }) => import('./performance').GoalTask
  'performance.unlinkTask': (taskId: number) => void
  'performance.updateTask': (taskId: number, p: { title?: string; dueAt?: string | null; priority?: import('./performance').Priority; completed?: boolean; weight?: number; estimateMin?: number | null; milestoneId?: number | null }) => void
  'performance.dependencies': () => import('./performance').Dependency[]
  'performance.addDependency': (from: { type: import('./performance').NodeType; id: number }, to: { type: import('./performance').NodeType; id: number }) => import('./performance').Dependency[]
  'performance.removeDependency': (id: number) => void
  'performance.habits': () => { habit: import('./performance').Habit; week: { rate: number | null; streak: number; days: string[] }; month: { rate: number | null } }[]
  'performance.addHabit': (h: { name: string; description?: string; frequency?: import('./performance').Habit['frequency']; target?: number; days?: number[]; startDate?: string | null; endDate?: string | null; goalId?: number | null; reminder?: string | null; minutes?: number | null }) => import('./performance').Habit
  'performance.setHabitState': (id: number, s: 'pause' | 'resume' | 'archive') => void
  'performance.checkHabit': (id: number, date: string, done: boolean) => void
  'performance.timer': () => import('./performance').TimeEntry | null
  'performance.startTimer': (o: { goalId?: number | null; taskId?: number | null; note?: string }) => import('./performance').TimeEntry
  'performance.stopTimer': () => import('./performance').TimeEntry | null
  'performance.timeEntries': () => import('./performance').TimeEntry[]
  'performance.addTime': (e: { goalId?: number | null; taskId?: number | null; start: string; minutes: number; note?: string; allowOverlap?: boolean }) => import('./performance').TimeEntry
  'performance.editTime': (id: number, p: { start?: string; minutes?: number; note?: string; goalId?: number | null }) => void
  'performance.deleteTime': (id: number) => void
  'performance.coach': () => { recommendations: import('./performance').Recommendation[]; findings: import('./performance').Finding[]; source: 'ai' | 'rules'; note: string | null }
  'performance.recommendations': (s?: 'open' | 'all') => import('./performance').Recommendation[]
  'performance.decide': (id: number, d: 'approve' | 'reject') => import('./performance').Recommendation
  'performance.reports': () => import('./performance').PerformanceReport[]
  'performance.generateReport': (kind: 'weekly' | 'monthly') => import('./performance').PerformanceReport
  'performance.exportReport': (id: number, page: string) => string
  'performance.freeSlots': (days?: number) => { start: string; end: string; minutes: number }[]
  'performance.proposeBlock': (goalId: number, start: string, minutes: number) => import('./performance').Recommendation
  'performance.forecast': (o?: { refreshCalendar?: boolean }) => import('./forecasting').ServedForecast
  'performance.forecastInput': () => import('./forecasting').ForecastInput
  'performance.forecastLog': (goalId: number) => { at: string; predicted: string | null; probability: number | null; status: string; confidence: string | null; remainingMin: number | null }[]
  'performance.simulate': (changes: import('./forecasting').ScenarioChange[]) => import('./forecasting').Simulation
  'performance.accuracy': () => { tasks: { n: number; medianRatio: number | null; within25: number | null; recent: { id: number; title: string; originalMin: number; latestMin: number | null; actualMin: number; ratio: number }[] }; revisions: number; goals: { goalId: number; name: string; target: string | null; completed: string; firstPredicted: string | null; lastPredicted: string | null; errorDays: number | null }[]; note: string }
  'performance.estimateHistory': (entity: 'goal' | 'milestone' | 'task', id: number) => { minutes: number; kind: 'original' | 'revised'; at: string }[]
  'performance.explainForecast': (goalId: number) => { text: string; source: 'ai' | 'rules' }
  'performance.setAvailability': (weeklyHours: number[]) => number[]
  'eng.projects': () => import('./engineering/types').EngProject[]
  'eng.connect': (path: string) => import('./engineering/types').EngProject
  'eng.pickRepo': () => import('./engineering/types').EngProject | null
  'eng.disconnect': (id: number) => void
  'eng.setWatching': (id: number, on: boolean) => void
  'eng.tree': (id: number) => { path: string; lang: string; lines: number }[]
  'eng.file': (id: number, path: string) => import('./engineering/types').FileNode
  'eng.source': (id: number, path: string) => string
  'eng.impact': (id: number, paths: string[]) => { direct: string[]; transitive: string[]; tests: string[] }
  'eng.search': (id: number, q: string) => { file: string; line: number; text: string; kind: 'symbol' | 'file' | 'text' }[]
  'eng.answer': (id: number, q: string) => string
  'eng.tasks': (projectId?: number | null) => import('./engineering/types').EngTask[]
  'eng.task': (id: number) => import('./engineering/types').EngTask | null
  'eng.events': (id: number, after?: number) => import('./engineering/types').EngEvent[]
  'eng.createTask': (projectId: number, kind: string, objective: string, input?: Record<string, unknown>) => import('./engineering/types').EngTask
  'eng.cancel': (id: number) => void
  'eng.diff': (id: number) => { patch: string; files: { status: string; path: string }[] }
  'eng.bugs': (projectId?: number | null) => import('./engineering/types').Bug[]
  'eng.updateBug': (id: number, patch: { status?: 'open' | 'investigating' | 'fixed' | 'wont-fix' }) => void
  'eng.agents': () => { id: string; name: string; does: string }[]
  'strat.opportunities': (f?: { status?: string[]; category?: string; q?: string; includeClosed?: boolean; sort?: 'priority' | 'recent' | 'evidence' }) => import('./strategy/types').Opportunity[]
  'strat.opportunity': (id: number) => import('./strategy/types').Opportunity
  'strat.setStatus': (id: number, status: string, note?: string) => import('./strategy/types').Opportunity
  'strat.research': (id: number) => { taskId: number }
  'strat.aiReport': (id: number) => import('./strategy/types').Opportunity
  'strat.toProject': (id: number, prototype?: boolean) => { opportunity: import('./strategy/types').Opportunity; projectId: number | null; engProjectId: number }
  'strat.compare': (ids: number[]) => import('./strategy/types').Opportunity[]
  'strat.scans': () => import('./strategy/types').ScanRecord[]
  'strat.scan': (force?: boolean) => { jobId: string }
  'strat.config': () => import('./strategy/types').DiscoveryConfig
  'strat.setConfig': (patch: Partial<import('./strategy/types').DiscoveryConfig>) => import('./strategy/types').DiscoveryConfig
  'strat.sources': () => import('./strategy/types').SourceInfo[]
  'strat.setSource': (id: string, patch: { enabled?: boolean; minIntervalMin?: number }) => import('./strategy/types').SourceInfo[]
  'strat.agents': () => { id: string; name: string; does: string }[]
  'auto.audit': (module?: string | null) => import('./autonomy').AuditEntry[]
  'auto.rules': () => import('./autonomy').WorkflowRule[]
  'auto.saveRule': (r: Omit<import('./autonomy').WorkflowRule, 'id' | 'lastRunAt' | 'runs' | 'failures'> & { id?: number }) => import('./autonomy').WorkflowRule
  'auto.deleteRule': (id: number) => void
  'auto.runRule': (id: number) => string
  'auto.ruleRuns': (id?: number | null) => { id: number; ruleId: number; at: string; ok: boolean; detail: string }[]
  'auto.assess': (a: import('./autonomy').ActionDescriptor) => import('./autonomy').RiskAssessment
  'looks.dashboard': () => import('./looks/types').LooksDashboard
  'looks.setProfile': (patch: Partial<import('./looks/types').LooksProfile>) => import('./looks/types').LooksProfile
  'looks.addImage': (data: string, kind: import('./looks/types').ImageKind, o?: { note?: string; keep?: boolean }) => import('./looks/types').LooksImage
  'looks.images': (kind?: import('./looks/types').ImageKind) => import('./looks/types').LooksImage[]
  'looks.imageData': (id: number) => string
  'looks.keepImage': (id: number, confirmed: boolean) => import('./looks/types').LooksImage
  'looks.deleteImage': (id: number) => void
  'looks.deleteAllPhotos': () => number
  'looks.liveCheck': (frame: string) => { faces: { box: [number, number, number, number]; roll: number; yaw: number; pitch: number }[]; width: number; height: number; brightness: number }
  'looks.faceShape': (id: number) => import('./looks/types').FaceShapeResult
  'looks.keepFaceShape': (shape: string | null) => import('./looks/types').LooksProfile
  'looks.cloudAnalysis': (purpose: string, imageId: number, consentOnce?: boolean) => import('./looks/types').Analysis | { needsConsent: { purpose: string; provider: string; text: string } }
  'looks.preview': (imageId: number, style: string, mask?: string | null, consentOnce?: boolean) => { analysis: import('./looks/types').Analysis; image: import('./looks/types').LooksImage } | { needsConsent: { purpose: string; provider: string; text: string } }
  'looks.consents': () => import('./looks/types').Consent[]
  'looks.grantConsent': (purpose: string, scope: 'once' | 'always', provider: string) => import('./looks/types').Consent
  'looks.revokeConsent': (id: number) => void
  'looks.analyses': () => import('./looks/types').Analysis[]
  'looks.deleteAnalysis': (id: number) => void
  'looks.recommendations': () => { key: string; name: string; description: string; barber: string; styling: string; maintenance: string; length: string; reasons: string[] }[]
  'looks.saveHairstyle': (h: { name?: string; catalogKey?: string | null; imageId?: number | null; url?: string | null; notes?: string }) => import('./looks/types').SavedHairstyle
  'looks.deleteHairstyle': (id: number) => void
  'looks.routines': (all?: boolean) => import('./looks/types').Routine[]
  'looks.createRoutine': (o: { template?: string; area?: import('./looks/catalog').RoutineArea; name?: string; steps?: string[]; frequency?: 'daily' | 'weekly' | 'weekdays'; target?: number; days?: number[]; reminder?: string | null; minutes?: number }) => import('./looks/types').Routine
  'looks.completeRoutine': (id: number, done: boolean) => import('./looks/types').Routine
  'looks.archiveRoutine': (id: number) => void
  'looks.wardrobe': () => import('./looks/types').WardrobeView[]
  'looks.addWardrobeItem': (i: { name: string; category: import('./looks/wardrobe').Category; colors: string[]; formality?: import('./looks/wardrobe').Formality; season?: 'all' | 'warm' | 'cold'; pattern?: 'solid' | 'striped' | 'checked' | 'printed' | 'other'; imageId?: number | null; notes?: string }) => import('./looks/types').WardrobeView
  'looks.updateWardrobeItem': (id: number, patch: Partial<Pick<import('./looks/types').WardrobeView, 'name' | 'category' | 'formality' | 'season' | 'pattern' | 'notes' | 'colors'>>) => import('./looks/types').WardrobeView
  'looks.deleteWardrobeItem': (id: number) => void
  'looks.checkCombination': (ids: number[]) => { items: number[]; harmony: import('./looks/wardrobe').Harmony }
  'looks.outfitIdeas': (occasion: string, season?: string) => { itemIds: number[]; names: string[]; harmony: import('./looks/wardrobe').Harmony; why: string[] }[]
  'looks.outfits': () => import('./looks/types').OutfitView[]
  'looks.saveOutfit': (o: { name: string; itemIds: number[]; occasion?: string; notes?: string }) => import('./looks/types').OutfitView
  'looks.deleteOutfit': (id: number) => void
  'looks.products': () => import('./looks/types').ProductView[]
  'looks.saveProduct': (p: { id?: number; name: string; brand?: string; category?: string; ingredients?: string; notes?: string; url?: string | null; inUse?: boolean }) => import('./looks/types').ProductView
  'looks.deleteProduct': (id: number) => void
  'looks.analyzeText': (text: string) => import('./looks/ingredients').IngredientReport
  'looks.readLabel': (id: number) => { text: string; report: import('./looks/ingredients').IngredientReport }
  'looks.researchProduct': (q: string) => { taskId: number }
  'looks.preferences': () => { id: number; content: string }[]
  'looks.rememberPreference': (text: string) => string
  'looks.forgetPreference': (id: number) => void
  'looks.report': (period: 'week' | 'month') => { period: string; text: string; routines: { name: string; done: number; rate: number | null }[] }
  'web.state': () => import('./web/types').WebState
  'web.run': (objective: string, sessionId?: number | null) => { task: import('./web/types').WebTask; plan: string[] }
  'web.task': (id: number) => import('./web/types').WebTask | null
  'web.waitTask': (id: number, maxMs?: number) => import('./web/types').WebTask | null
  'web.events': (id: number, after?: number) => import('./web/types').WebTaskEvent[]
  'web.stop': (id: number) => void
  'web.stopAll': () => number
  'web.createSession': (name: string) => import('./web/types').WebSession
  'web.renameSession': (id: number, name: string) => void
  'web.restoreSession': (id: number) => import('./web/types').WebSession
  'web.closeSession': (id: number) => void
  'web.deleteSession': (id: number) => void
  'web.authorizeSession': (id: number, on: boolean) => void
  'web.focus': (id: number | null) => void
  'web.control': (id: number, who: 'jarvis' | 'user') => void
  'web.pause': (id: number, paused: boolean) => void
  'web.restart': (id: number) => import('./web/types').WebSession
  'web.popOut': (id: number) => void
  'web.display': (id: number | null, bounds: { x: number; y: number; width: number; height: number } | null) => void
  'web.navigate': (id: number, url: string) => void
  'web.tab': (id: number, op: 'new' | 'switch' | 'close' | 'back' | 'forward' | 'reload', tabId?: number) => void
  'web.shot': (name: string) => string | null
  'web.export': (taskId: number, target: 'memory' | 'second_brain' | 'research' | 'documents' | 'learning' | 'chess_academy') => string
  'web.audit': () => { at: string; sessionId: number | null; taskId: number | null; action: string; detail: string; url: string; decision: string }[]
  'web.monitors': () => import('./web/types').WebMonitor[]
  'web.addMonitor': (o: { url: string; label?: string; intervalMin?: number; notify?: 'all' | 'significant' | 'none'; selector?: string | null; briefing?: boolean }) => { monitor: import('./web/types').WebMonitor; baseline: string }
  'web.updateMonitor': (id: number, patch: { label?: string; intervalMin?: number; notify?: 'all' | 'significant' | 'none'; briefing?: boolean; active?: boolean }) => import('./web/types').WebMonitor
  'web.removeMonitor': (id: number) => void
  'web.checkMonitor': (id: number) => { changed: boolean; summary: string; change: import('./web/types').WebMonitorChange | null }
  'web.changes': (monitorId?: number | null) => import('./web/types').WebMonitorChange[]
  'web.markChangesRead': (ids?: number[]) => void
  'web.debugCrash': (id: number) => void
  'web.debugTool': (name: string, input: unknown) => number
  'web.debugToolResult': (key: number, waitMs?: number) => { status: string; content: string } | null
  'web.input': (id: number, e: import('./web/types').UserInput) => void
  'tools.dashboard': () => import('./tools/registry').ToolsDashboard
  'tools.setFavorite': (tool: import('./tools/registry').ToolId, on: boolean) => import('./tools/registry').ToolId[]
  'tools.projects': (o?: { tool?: import('./tools/registry').ToolId; includeArchived?: boolean; q?: string }) => import('./tools/registry').ToolProjectSummary[]
  'tools.project': (id: number) => import('./tools/registry').ToolProject
  'tools.createProject': (p: { tool: import('./tools/registry').ToolId; name: string; description?: string; data?: unknown }) => import('./tools/registry').ToolProject
  'tools.saveProject': (id: number, p: { data?: unknown; name?: string; description?: string; thumbnail?: string | null; manual?: boolean; label?: string; baseRevision?: number }) => { revision: number; updatedAt: string }
  'tools.versions': (id: number) => { id: number; revision: number; label: string; createdAt: string }[]
  'tools.restoreVersion': (id: number, versionId: number) => import('./tools/registry').ToolProject
  'tools.duplicateProject': (id: number) => import('./tools/registry').ToolProject
  'tools.archiveProject': (id: number, on: boolean) => void
  'tools.deleteProject': (id: number) => void
  'tools.event': (tool: import('./tools/registry').ToolId, kind: string, detail?: string, projectId?: number | null) => void
  'tools.setContext': (c: { tool: import('./tools/registry').ToolId; projectId: number | null; selection?: string[]; view?: string | null } | null) => void
  'tools.generate': (text: string, o?: { image?: { base64: string; mediaType: 'image/jpeg' | 'image/png' } | null; projectId?: number | null }) => { project: import('./tools/registry').ToolProject; spec: import('./design/model').DesignSpec; source: 'ai' | 'rules'; note: string | null }
  'tools.assist': (id: number, message: string, selection?: string[]) => { reply: string; source: 'ai' | 'rules'; ops: import('./design/model').Op[]; needsConfirmation: boolean; preview: string[]; variants: { name: string; ops: import('./design/model').Op[] }[]; suggestions: string[]; rejected: string[] }
  'tools.assets': (kind?: import('./tools/registry').ToolAsset['kind']) => import('./tools/registry').ToolAsset[]
  'tools.assetData': (id: number) => { asset: import('./tools/registry').ToolAsset; base64: string }
  'tools.deleteAsset': (id: number) => void
  'tools.importAsset': (projectId?: number | null) => import('./tools/registry').ToolAsset[]
  'tools.addAssetBytes': (name: string, base64: string, projectId?: number | null) => import('./tools/registry').ToolAsset
  'tools.saveExport': (name: string, format: 'glb' | 'gltf' | 'obj' | 'stl' | 'png' | 'jpg' | 'jarvis3d', base64: string) => string | null
  'tools.openProjectFile': () => import('./tools/registry').ToolProject | null
  'tools.sendToVideo': (videoProjectId: number, pngBase64: string, name: string) => void
  'science.overview': () => import('./science/types').ScienceOverview & { current: { kind: string; key: string; seconds: number } | null; calibration: { attempted: number; recovered: number } }
  'science.settings': () => import('./science/types').ScienceSettings
  'science.setSettings': (p: Partial<import('./science/types').ScienceSettings>) => import('./science/types').ScienceSettings
  'science.runNow': () => { ran: number }
  'science.candidates': (f?: { status?: import('./science/types').CandidateStatus | 'own' | 'all'; q?: string; sort?: 'priority' | 'recent' | 'snr' | 'period' }) => import('./science/types').CandidateView[]
  'science.candidate': (id: number) => import('./science/types').CandidateView & { events: { at: string; from: string | null; to: string; reason: string }[]; evidence: { at: string; kind: string; stance: string; summary: string; refType: string; refId: string }[]; runs: { id: number; summary: string; at: string; sectors: string }[] }
  'science.report': (id: number, ai?: boolean) => { markdown: string; aiSummary: string | null; svg: string | null }
  'science.run': (id: number) => import('./science/types').AnalysisRunView
  'science.runs': (limit?: number) => { id: number; tic: number; sector: number | null; status: string; summary: string; at: string; detected: number }[]
  'science.datasets': (tic: number) => { id: number; sector: number; obsId: string; url: string; status: string; sha256: string | null; bytes: number | null; retrievedAt: string | null }[]
  'science.search': (q?: { text?: string; entity?: string; source?: string; from?: string; to?: string; semantic?: boolean; limit?: number }) => import('./science/types').DocumentView[]
  'science.document': (id: number) => import('./science/types').DocumentView & { body: string; related: import('./science/types').DocumentView[]; doi: string | null }
  'science.tasks': (status?: 'queued' | 'running' | 'done' | 'failed' | 'skipped') => import('./science/types').TaskView[]
  'science.retryTask': (id: number) => void
  'science.events': (limit?: number) => import('./science/types').ScienceOverview['recent']
  'science.investigate': (tic: number) => { queued: number; text: string }
  'science.reset': () => void
  'chess.overview': () => import('./chess/types').ChessOverview
  'chess.summary': () => { active: boolean; week: import('./chess/types').ChessOverview['week']; streak: number; overall: number | null; nextItem: string | null; weakness: string | null; engine: string }
  'chess.profile': () => import('./chess/types').ChessProfile
  'chess.setPrefs': (p: { mode?: 'structured' | 'interactive'; availability?: number[]; explanation?: 'auto' | 'detailed' | 'standard' | 'concise' }) => import('./chess/types').ChessProfile
  'chess.weaknesses': (all?: boolean) => import('./chess/types').WeaknessView[]
  'chess.dismissWeakness': (concept: string) => import('./chess/types').WeaknessView[]
  'chess.memories': () => { key: string; id: number; content: string; managed: boolean }[]
  'chess.engineStatus': () => import('./chess/types').EngineStatus
  'chess.engineDetect': () => import('./chess/types').EngineCandidate[]
  'chess.engineInspect': (path: string) => import('./chess/types').EngineCandidate
  'chess.engineBrowse': () => import('./chess/types').EngineCandidate | null
  'chess.engineConnect': (path?: string | null) => import('./chess/types').EngineStatus
  'chess.engineDisconnect': (forget?: boolean) => import('./chess/types').EngineStatus
  'chess.engineTest': () => { ok: boolean; detail: string; status: import('./chess/types').EngineStatus }
  'chess.engineConfigure': (p: Partial<import('./chess/types').EngineSettings>) => import('./chess/types').EngineStatus
  'chess.engineStrengths': () => import('./chess/types').Strength[]
  'chess.engineAnalyse': (fen: string, o?: { depth?: number; multipv?: number; movetimeMs?: number }) => import('./chess/types').PositionAnalysis
  'chess.engineMove': (fen: string, strength: string, allowFallback?: boolean) => { uci: string; san: string; by: 'stockfish' | 'builtin'; strength: string }
  'chess.hint': (fen: string) => { from: string; to: string; san: string; level: 'engine' }
  'chess.assessmentStart': () => import('./chess/types').AssessmentItemView
  'chess.assessmentCurrent': () => import('./chess/types').AssessmentItemView | null
  'chess.assessmentAnswer': (id: number, a: { uci?: string; option?: number }) => import('./chess/types').AssessmentAnswer
  'chess.lessons': () => import('./chess/types').LessonListItem[]
  'chess.lesson': (id: string) => { lesson: import('./chess/curriculum').Lesson; progress: import('./chess/types').LessonProgressView; simpler: boolean; missingPrereqs: string[] }
  'chess.lessonStart': (id: string) => import('./chess/types').LessonProgressView
  'chess.lessonCheck': (id: string, step: number, uci: string) => { correct: boolean; explain: string; solution: string[]; continuation: string[]; reason: string }
  'chess.lessonQuiz': (id: string, step: number, option: number) => { correct: boolean; answer: number; explain: string }
  'chess.lessonPlay': (id: string, step: number, moves: string[]) => { success: boolean; reason: string }
  'chess.lessonAdvance': (id: string, step: number) => import('./chess/types').LessonProgressView
  'chess.puzzleSets': () => { id: string; label: string; count: number; attempts: number; solved: number }[]
  'chess.puzzleNext': (o?: { set?: string; concept?: string; themes?: string[]; source?: 'puzzles' | 'lesson' | 'practice' | 'review' | 'daily'; context?: string; mode?: 'solve' | 'threat'; rating?: number }) => import('./chess/types').PuzzleView
  'chess.puzzleMove': (id: number, uci: string) => import('./chess/types').PuzzleStepResult
  'chess.puzzleHint': (id: number) => { level: number; square: string; move?: string; text: string }
  'chess.puzzleGiveUp': (id: number) => import('./chess/types').PuzzleStepResult
  'chess.practiceKinds': () => import('./chess/types').PracticeKind[]
  'chess.practiceNext': (kind: import('./chess/types').PracticeKind['id']) => import('./chess/types').PracticeExercise
  'chess.practiceAnswer': (id: number, a: { uci?: string; option?: number; text?: string }) => import('./chess/types').PracticeResult
  'chess.saveGame': (g: { san: string[]; startFen?: string; source?: 'jarvis' | 'import' | 'practice'; white?: string; black?: string; userColor?: 'w' | 'b' | null; strength?: string | null; result?: string; undos?: number; hints?: number; headers?: Record<string, string>; date?: string }) => import('./chess/types').GameSummary
  'chess.importPgn': (text: string, o?: { userName?: string; userColor?: 'w' | 'b' | null }) => { imported: import('./chess/types').GameSummary[]; errors: string[] }
  'chess.games': () => import('./chess/types').GameSummary[]
  'chess.game': (id: number) => import('./chess/types').GameDetail
  'chess.deleteGame': (id: number) => void
  'chess.setGameColor': (id: number, color: 'w' | 'b' | null) => import('./chess/types').GameSummary
  'chess.analyseGame': (id: number, depth?: number) => import('./chess/types').GameAnalysis
  'chess.cancelAnalysis': (id: number) => void
  'chess.openingCourses': () => (import('./chess/openings').OpeningCourse & { study: import('./chess/types').LessonProgressView; inRepertoire: boolean })[]
  'chess.explorer': (fen: string) => import('./chess/types').ExplorerNode
  'chess.searchOpenings': (q: string) => { eco: string; name: string; moves: string[] }[]
  'chess.openingStudy': (id: string, part: 'moves' | 'plans' | 'traps') => import('./chess/types').LessonProgressView
  'chess.openingQuiz': (id: string) => { question: string; options: string[] }
  'chess.openingQuizAnswer': (id: string, option: number) => { correct: boolean; answer: number; explain: string }
  'chess.repertoire': () => import('./chess/types').RepertoireLine[]
  'chess.saveRepertoire': (x: { id?: number; color: 'w' | 'b'; name: string; moves: string[]; notes?: string; courseId?: string | null }) => import('./chess/types').RepertoireLine
  'chess.deleteRepertoire': (id: number) => void
  'chess.drillResult': (id: number, r: { correct: number; total: number }) => import('./chess/types').RepertoireLine
  'chess.librarySearch': (q?: { text?: string; kind?: import('./chess/types').LibraryKind | null; opening?: string; concept?: string; fen?: string; gameId?: number; lessonId?: string; from?: string; to?: string }) => import('./chess/types').LibraryItem[]
  'chess.librarySave': (x: Partial<import('./chess/types').LibraryItem> & { kind: import('./chess/types').LibraryKind; title: string }) => import('./chess/types').LibraryItem
  'chess.libraryDelete': (id: number) => void
  'chess.tutorAsk': (o: { question: string; fen?: string; history?: string[]; turns?: import('./chess/types').TutorTurn[]; context?: string }) => import('./chess/types').TutorReply
  'chess.dailyPlan': (refresh?: boolean) => import('./chess/types').DailyPlan
  'chess.stats': (days?: number) => import('./chess/types').ChessStats
  'chess.goals': () => { id: number; name: string; kind: string; status: string; targetDate: string | null; progress: number; tags: string[]; metric: { start: number; target: number; current: number; unit: string } | null }[]
  'chess.createGoal': (g: { name: string; kind?: 'long' | 'short'; targetDate?: string | null; metric?: { skill: import('./chess/skills').Skill | 'overall'; target: number } | null; track?: boolean }) => { id: number }
  'chess.setTracking': (on: boolean, goalId?: number | null) => import('./chess/types').ChessProfile
  'chess.targetedLesson': (concept: string) => import('./chess/curriculum').Lesson
  'chess.resetAll': () => void
  // Universal File Intelligence
  'nt.overview': () => import('./notion').NotionOverview
  'nt.search': (q: string, f?: import('./notion').NotionFilters, offset?: number) => import('./notion').NotionSearchResult
  'nt.page': (id: string) => import('./notion').NotionPageView
  'nt.databases': () => import('./notion').NotionDatabase[]
  'nt.entries': (id: string, o?: { offset?: number; open?: boolean; query?: string }) => { rows: import('./notion').NotionRow[]; total: number }
  'nt.ask': (q: string, o?: { ai?: boolean; confirmed?: boolean }) => import('./notion').NotionAnswer
  'nt.connections': () => import('./notion').NotionLink[]
  'nt.sync': () => import('./notion').NotionProgress
  'nt.diagnose': () => import('./notion').NotionDiagnostics
  'nt.setSettings': (p: Partial<import('./notion').NotionSettings>) => import('./notion').NotionSettings
  'nt.memoryIdeas': () => import('./notion').NotionMemoryIdea[]
  'nt.remember': (id: string) => string
  'fi.dashboard': () => import('./fileintel').FiDashboard
  'fi.search': (q: string, filters?: import('./fileintel').FiFilters, sort?: import('./fileintel').FiSort) => import('./fileintel').FiSearch
  'fi.insight': (id: number) => import('./fileintel').FiInsight
  'fi.ask': (q: string, ids: number[] | null, o?: { ai?: boolean; confirmed?: boolean }) => import('./fileintel').FiAnswer
  'fi.compare': (a: number, b: number) => import('./fileintel').FiCompare
  'fi.aiReport': (ids: number[], kind: 'summary' | 'compare', confirmed: boolean) => string
  'fi.aiInfo': () => { ready: boolean; label: string }
  'fi.duplicates': (kind?: import('./fileintel').DupKind) => import('./fileintel').FiDup[]
  'fi.dismissDup': (key: string) => void
  'fi.planTrash': (ids: number[], keep: number | null, why: string) => import('./documents').DocBatch
  'fi.planGroup': (ids: number[], name: string) => import('./documents').DocBatch
  'fi.planOrganize': (root: string) => import('./documents').DocBatch
  'fi.planFinding': (id: number) => import('./documents').DocBatch
  'fi.unneeded': () => { file: import('./fileintel').FiFile; why: string }[]
  'fi.clusters': () => { ids: number[]; files: import('./fileintel').FiFile[]; name: string; why: string; scattered: boolean }[]
  'fi.map': (focus?: number) => { files: import('./fileintel').FiFile[]; links: import('./fileintel').FiLink[] }
  'fi.problems': () => { state: import('./fileintel').ReadState; note: string; files: import('./fileintel').FiFile[] }[]
  'fi.folders': () => import('./fileintel').FiFolder[]
  'fi.addFolder': (path?: string) => import('./fileintel').FiFolder[] | null
  'fi.setFolder': (path: string, o: { indexed?: boolean; organize?: boolean }) => import('./fileintel').FiFolder[]
  'fi.settings': () => import('./fileintel').FiSettings
  'fi.setSettings': (p: Partial<import('./fileintel').FiSettings>) => import('./fileintel').FiSettings
  'fi.index': () => import('./fileintel').FiProgress
  'fi.pause': (paused: boolean) => import('./fileintel').FiProgress
  'fi.audit': () => import('./fileintel').FiAudit[]
  'fi.open': (id: number) => void
  'fi.reveal': (id: number) => void
  'fi.remember': (id: number) => string
  'fi.archive': (id: number) => string
  'fi.watch': (path: string) => void
  'documents.folders': () => import('./documents').DocFolder[]
  'documents.addFolder': () => import('./documents').DocFolder[] | null
  'documents.removeFolder': (path: string) => void
  'documents.setWatch': (path: string, watch: boolean) => void
  'documents.plan': (root: string, instruction?: string) => import('./documents').DocBatch
  'documents.organize': (root: string, words: string) => import('./documents').DocBatch
  'documents.execute': (id: number, o: { delegated: boolean; approve?: string[]; approveAll?: boolean }) => import('./documents').DocBatch
  'documents.editOp': (id: number, op: string, patch: { to?: string; skip?: boolean }) => import('./documents').DocBatch
  'documents.discard': (id: number) => void
  'documents.undo': (id: number) => { restored: number; problems: string[] }
  'documents.batches': () => import('./documents').DocBatch[]
  'documents.batch': (id: number) => import('./documents').DocBatch
  'documents.findings': () => import('./documents').DocFinding[]
  'documents.monitor': () => import('./documents').DocFinding[]
  'documents.resolve': (id: number, decision: 'approve' | 'reject' | 'delegate') => import('./documents').DocBatch | null
  'documents.prefs': () => import('./documents').DocPreference[]
  'documents.setPref': (p: { kind: import('./documents').DocPreference['kind']; match: string; value: string; note?: string }) => import('./documents').DocPreference[]
  'documents.deletePref': (id: number) => void
  'documents.resetPrefs': () => void
  'documents.reveal': (path: string) => void
  'studio.list': (o?: { archived?: boolean; trash?: boolean }) => import('./studio').ProjectSummary[]
  'studio.get': (id: number) => import('./studio').Project
  'studio.create': (p: { name: string; description?: string; category?: import('./studio').VideoCategory; aspect?: import('./studio').Aspect; resolution?: import('./studio').Resolution; fps?: number; idea?: string }) => import('./studio').Project
  'studio.save': (id: number, patch: Partial<Pick<import('./studio').Project, 'name' | 'description' | 'status' | 'category' | 'aspect' | 'resolution' | 'fps' | 'concept' | 'script' | 'storyboard' | 'continuity' | 'settings' | 'timeline'>>) => { revision: number; updatedAt: string }
  'studio.versions': (id: number) => import('./studio').ProjectVersion[]
  'studio.snapshot': (id: number, label: string) => import('./studio').ProjectVersion
  'studio.restoreVersion': (id: number, versionId: number) => import('./studio').Project
  'studio.duplicate': (id: number) => import('./studio').Project
  'studio.setArchived': (id: number, archived: boolean) => void
  'studio.trash': (id: number) => void
  'studio.restore': (id: number) => void
  'studio.purge': (id: number) => boolean
  'studio.approvals': (id: number) => { approvals: import('./studio').Approval[]; gates: Record<import('./studio').StageId, import('./studio').Decision | null> }
  'studio.decide': (id: number, stage: import('./studio').StageId, decision: import('./studio').Decision, note?: string) => import('./studio').Approval[]
  'studio.develop': (id: number, idea: string) => import('./studio').Project
  'studio.writeScript': (id: number) => import('./studio').Project
  'studio.buildStoryboard': (id: number) => import('./studio').Project
  'studio.enhance': (prompt: string, o: { projectId?: number; kind: 'video' | 'image'; shotId?: string }) => { prompt: string; negative: string; changes: string[]; missing: string[] }
  'studio.audioPlan': (id: number) => { type: 'voice' | 'music' | 'sfx'; sceneId: string; startSec: number; durationSec: number; text: string }[]
  'studio.rememberPreference': (text: string) => string
  'studio.assets': (id: number) => (import('./archive').MediaItem & { role: string; sceneId: string | null; shotId: string | null })[]
  'studio.link': (id: number, mediaIds: number[], role: string) => number
  'studio.unlink': (id: number, mediaIds: number[]) => void
  'studio.importFiles': (id: number, role: string) => { ids: number[]; skipped: { name: string; reason: string }[] } | null
  'studio.importPaths': (id: number, paths: string[], role: string) => { ids: number[]; skipped: { name: string; reason: string }[] }
  'studio.saveRecording': (id: number, wavBase64: string, name: string) => number
  'studio.providers': () => import('./studio').ProviderInfo[]
  'studio.voices': (providerId: string) => { id: string; name: string; detail?: string }[]
  'studio.spend': () => { month: number; limit: number }
  'studio.generate': (q: { projectId: number; kind: 'video' | 'image' | 'voice' | 'sfx' | 'music'; provider: string; model: string; prompt: string; negativePrompt?: string; seconds?: number; aspect?: import('./studio').Aspect; referenceIds?: number[]; sceneId?: string; shotId?: string; voice?: string; audio?: boolean; confirm?: boolean; consent?: boolean; originalPrompt?: string; placeAt?: number | null }) => import('./studio').StudioJob
  'studio.jobs': (projectId?: number) => import('./studio').StudioJob[]
  'studio.cancelJob': (id: number) => import('./studio').StudioJob
  'studio.check': (id: number) => { issues: import('./studio').TimelineIssue[]; durationMs: number }
  'studio.render': (id: number, quality: 'final' | 'preview') => import('./studio').StudioJob
  'studio.peaks': (mediaId: number) => number[] | null
  'studio.append': (id: number, mediaIds: number[], at?: number) => import('./studio').Timeline
  'studio.overview': () => { bytes: number; assets: number; generated: import('./archive').MediaItem[]; activity: { at: string; text: string; projectId: number }[] }
  'archive.query': (q: import('./archive').MediaQuery) => import('./archive').MediaPage
  'archive.get': (id: number) => (import('./archive').MediaItem & { suggestedCollections: import('./archive').MediaCollection[] }) | null
  'archive.stats': () => import('./archive').ArchiveStats
  'archive.recent': (limit?: number) => import('./archive').MediaItem[]
  'archive.pickFiles': () => import('./archive').ImportResult | null
  'archive.import': (paths: string[]) => import('./archive').ImportResult
  'archive.update': (id: number, patch: { name?: string; description?: string; tags?: string[]; category?: string | null; favourite?: boolean }) => import('./archive').MediaItem
  'archive.bulk': (ids: number[], op: { favourite?: boolean; addTags?: string[]; removeTags?: string[]; category?: string | null }) => number
  'archive.trash': (ids: number[]) => number
  'archive.restore': (ids: number[]) => number
  'archive.purge': (ids: number[]) => number
  'archive.emptyTrash': () => number
  'archive.collections': () => import('./archive').MediaCollection[]
  'archive.saveCollection': (c: { id?: number; name: string; description?: string; coverId?: number | null }) => import('./archive').MediaCollection
  'archive.deleteCollection': (id: number) => void
  'archive.addToCollection': (collectionId: number, ids: number[]) => number
  'archive.removeFromCollection': (collectionId: number, ids: number[]) => number
  'archive.folders': () => import('./archive').ArchiveFolder[]
  'archive.addFolder': (auto: boolean) => { folder: import('./archive').ArchiveFolder; result: import('./archive').ImportResult } | null
  'archive.setFolderAuto': (id: number, auto: boolean) => void
  'archive.removeFolder': (id: number) => void
  'archive.scanFolder': (id: number) => import('./archive').ImportResult
  'archive.reanalyse': (ids?: number[]) => number
  'archive.describe': (id: number) => import('./archive').MediaItem
  'archive.reveal': (id: number) => void
  'archive.openOriginal': (id: number) => void
  'archive.export': (ids: number[]) => { saved: number; dir: string } | null
  'archive.remember': (id: number, note?: string) => string
  'archive.saveSnapshot': (jpegBase64: string) => { id: number; duplicate: boolean }
  'finance.overview': () => { netWorth: import('./finance/types').NetWorth; month: import('./finance/types').MonthSummary; budget: { categoryId: number; name: string; limit: number; spent: number; remaining: number; used: number | null; projected: number; overPace: boolean }[]; recurring: (import('./finance/analysis').Recurring & { status: 'detected' | 'confirmed' })[]; goals: import('./finance/types').FinGoal[]; history: { date: string; currency: string; assets: number; liabilities: number; net: number }[]; unusual: (import('./finance/analysis').Tx & { reason: string })[]; today: string }
  'finance.portfolio': () => import('./finance/types').Portfolio
  'finance.report': (months?: number) => import('./finance/types').FinReport
  'finance.accounts': () => import('./finance/types').FinAccount[]
  'finance.createAccount': (a: { name: string; kind: import('./finance/types').AccountKind; currency?: string; institution?: string | null; balance?: number | null; mask?: string | null }) => import('./finance/types').FinAccount
  'finance.updateAccount': (id: number, p: { name?: string; kind?: import('./finance/types').AccountKind; archived?: boolean; verified?: boolean }) => import('./finance/types').FinAccount
  'finance.setBalance': (id: number, balanceMinor: number) => import('./finance/types').FinAccount
  'finance.deleteAccount': (id: number) => boolean
  'finance.categories': () => import('./finance/types').FinCategory[]
  'finance.createCategory': (name: string, kind?: 'expense' | 'income' | 'transfer') => import('./finance/types').FinCategory
  'finance.transactions': (o?: { accountId?: number; from?: string; to?: string; q?: string; categoryId?: number | null; limit?: number }) => import('./finance/types').FinTransaction[]
  'finance.addTransaction': (t: { accountId: number; date: string; amount: number; description: string; merchant?: string | null; categoryId?: number | null; notes?: string | null }) => import('./finance/types').FinTransaction
  'finance.updateTransaction': (id: number, p: { categoryId?: number | null; merchant?: string | null; notes?: string | null; verified?: boolean }) => import('./finance/types').FinTransaction
  'finance.deleteTransaction': (id: number) => boolean
  /** Parse a CSV into a staged import for review; nothing is added until it is committed. */
  'finance.stageImport': (accountId: number, fileName: string, text: string) => import('./finance/types').ImportPreview
  'finance.importPreview': (importId: number) => import('./finance/types').ImportPreview
  'finance.setImportRow': (rowId: number, include: boolean) => void
  'finance.commitImport': (importId: number) => { added: number; skipped: number }
  'finance.discardImport': (importId: number) => void
  'finance.budget': (month?: string) => { categoryId: number; name: string; limit: number; spent: number; remaining: number; used: number | null; projected: number; overPace: boolean }[]
  'finance.setBudgetLine': (month: string, categoryId: number, limitMinor: number | null) => void
  'finance.copyBudget': (from: string, to: string) => number
  'finance.saveGoal': (g: { id?: number; name: string; target: number; currency?: string; targetDate?: string | null; accountId?: number | null; saved?: number; status?: 'active' | 'done' | 'archived' }) => import('./finance/types').FinGoal
  'finance.deleteGoal': (id: number) => boolean
  'finance.setRecurring': (key: string, accountId: number, status: 'confirmed' | 'dismissed') => void
  'finance.holdings': () => import('./finance/types').FinHolding[]
  'finance.saveHolding': (h: { id?: number; accountId: number; symbol: string; exchange?: string; name?: string; assetClass?: import('./finance/types').FinHolding['assetClass']; quantityMicro: number; cost?: number | null; currency?: string }) => import('./finance/types').FinHolding
  'finance.deleteHolding': (id: number) => boolean
  'finance.addQuote': (q: { symbol: string; exchange: string; price?: number; priceMicro?: number; currency: string; asOf: string }) => void
  'tickr.status': () => import('./finance/market').MarketStatus
  'tickr.connect': () => import('./finance/market').MarketStatus
  'tickr.connectAlphaVantage': () => import('./finance/market').MarketStatus
  'tickr.checkListings': () => { id: number; symbol: string; exchange: string; listed: boolean; suggestions: import('./finance/market').SearchHit[]; message: string }[]
  'tickr.listingIssues': () => import('./finance/market').ListingIssue[]
  'tickr.confirmListing': (symbol: string, exchange: string) => void
  'tickr.refresh': () => { updated: number; failed: { symbol: string; reason: string }[] }
  'tickr.search': (q: string) => import('./finance/market').SearchHit[]
  'tickr.quote': (symbol: string, exchange: string) => import('./finance/market').MarketQuote
  'tickr.history': (symbol: string, exchange: string, range: import('./finance/market').HistoryRange) => import('./finance/market').Candle[]
  'tickr.company': (symbol: string, exchange: string) => import('./finance/market').CompanyView
  'tickr.recommendation': (symbol: string, exchange: string, narrative?: boolean) => import('./finance/market').Recommendation
  'tickr.recommendations': () => import('./finance/market').Recommendation[]
  'tickr.evaluateAll': () => { evaluated: number; stopped: string | null }
  'tickr.intel': () => import('./finance/market').PortfolioIntel
  'tickr.trades': (o?: { symbol?: string; accountId?: number }) => import('./finance/market').Trade[]
  'tickr.recordTrade': (t: { accountId: number; symbol: string; exchange?: string; side: 'buy' | 'sell'; date: string; quantityMicro: number; priceMicro: number; feesMinor?: number; currency?: string; name?: string }) => { trade: import('./finance/market').Trade }
  'tickr.undoTrade': (id: number) => void
  'tickr.previewHoldings': (text: string) => { rows: { symbol: string; exchange: string; name: string; quantityMicro: number; cost: number | null; currency: string | null; error: string | null }[]; columns: string[] }
  'tickr.commitHoldings': (accountId: number, text: string, mode: 'merge' | 'replace') => { added: number; updated: number; skipped: number }
  'tickr.watchlist': () => { symbol: string; exchange: string; name: string; currency: string | null; addedAt: string }[]
  'tickr.watch': (symbol: string, exchange: string, name?: string, currency?: string | null) => void
  'tickr.unwatch': (symbol: string, exchange: string) => void
  'tickr.news': (symbol: string, exchange: string, name?: string) => import('./finance/market').Section<{ items: import('./finance/market').NewsItem[] }>
  'tickr.alertLog': () => { title: string; at: string; body: string | null; severity: string | null; symbol: string | null; key: string }[]
  'contacts.list': (o?: { q?: string; category?: string; tag?: string; kind?: 'personal' | 'professional'; favorite?: boolean; sort?: import('./contacts').SortKey }) => import('./contacts').Contact[]
  'contacts.get': (id: number) => import('./contacts').ContactDetail
  'contacts.create': (c: import('./contacts').ContactInput) => import('./contacts').Contact
  'contacts.update': (id: number, patch: Partial<import('./contacts').ContactInput>) => import('./contacts').Contact
  'contacts.delete': (id: number) => boolean
  'contacts.addInteraction': (i: { contactId: number; kind: import('./contacts').InteractionKind; occurredAt: string; summary: string }) => import('./contacts').Interaction
  'contacts.updateInteraction': (id: number, p: { kind?: import('./contacts').InteractionKind; occurredAt?: string; summary?: string }) => void
  'contacts.deleteInteraction': (id: number) => boolean
  'contacts.dashboard': () => import('./contacts').ContactsDashboard
  'contacts.categories': () => { name: string; builtIn: boolean; count: number }[]
  'contacts.addCategory': (name: string) => void
  'contacts.tags': () => { tag: string; count: number }[]
  'contacts.export': (format: 'vcf' | 'csv' | 'json') => { filename: string; mime: string; text: string; count: number }
  'contacts.importPreview': (text: string) => import('./contacts').ImportPreviewRow[]
  'contacts.importCommit': (text: string, mode?: 'skip' | 'merge') => { added: number; merged: number; skipped: number }
  'contacts.summarize': (id: number, fresh?: boolean) => { summary: string; at: string; ai: boolean; cached: boolean }
  'contacts.extract': (id: number) => import('./contacts').Extraction
  'contacts.ask': (q: string) => { answer: string; contacts: { id: number; name: string }[]; ai: boolean; cached: boolean }
  'contacts.toCalendar': (id: number) => string
  'contacts.toReminders': (id: number) => string
  'tickr3.command': () => import('./finance/tickr3').TickrCommand
  'tickr3.aiBrief': (fresh?: boolean) => { text: string; at: string }
  'tickr3.profile': (symbol: string, exchange: string) => import('./finance/tickr3').StockProfile
  'tickr3.bars': (symbol: string, exchange: string) => import('./finance/market').Candle[]
  'tickr3.sentiment': (symbol: string, exchange: string) => import('./finance/tickr3').SentimentView
  'tickr3.portfolio': () => import('./finance/tickr3').PortfolioIntelligence
  'tickr3.analyseAll': () => { analysed: number; failed: { symbol: string; reason: string }[] }
  'tickr3.markets': () => import('./finance/tickr3').MarketsView
  'tickr3.discover': (screen?: string) => import('./finance/tickr3').DiscoverView
  'tickr3.research': (o: { question: string; symbols: { symbol: string; exchange: string }[]; fresh?: boolean; parentId?: number | null }) => import('./finance/tickr3').ResearchReport
  'tickr3.researchHistory': (symbol?: string) => { id: number; at: string; kind: string; question: string; symbols: string; summary: string; ai: boolean; parentId: number | null }[]
  'tickr3.researchGet': (id: number, compare?: boolean) => { report: import('./finance/tickr3').ResearchReport; diff: import('./finance/tickr3').ResearchDiff[] | null }
  'tickr3.performance': () => import('./finance/tickr3').PerformanceView
  'tickr3.resolveCalls': () => { resolved: number }
  'tickr3.lists': () => { id: number; name: string; count: number; createdAt: string }[]
  'tickr3.createList': (name: string) => number
  'tickr3.renameList': (id: number, name: string) => void
  'tickr3.deleteList': (id: number) => void
  'tickr3.setMember': (id: number, symbol: string, exchange: string, name: string, on: boolean) => void
  'tickr3.watchRows': (id: number) => import('./finance/tickr3').WatchRow[]
  'tickr3.scan': () => string[]
  'tickr3.health': () => import('./finance/tickr3').ProviderHealthView[]
  'tickr3.setFallback': (on: boolean) => void
  'tickr3.fallback': () => boolean
  'tickr4.resolve': (input: string, exchange?: string | null) => import('./finance/tickr4').ResolvedListing
  'tickr4.listingFixes': () => import('./finance/tickr4').ListingFix[]
  'tickr4.applyListingFixes': (fixes: { holdingId: number; exchange: string }[]) => { moved: number; priced: number }
  'tickr4.health': () => import('./finance/tickr4').DataHealthView
  'tickr4.refreshListing': (symbol: string, exchange: string) => import('./finance/tickr4').ListingHealth
  'tickr4.signals': () => Record<string, { trend: import('./finance/trend').TrendClass | null; quality: import('./finance/tickr4').DataQuality; status: import('./finance/tickr4').PriceStatus }>
  'tickr4.holdingEvents': (holdingId?: number) => { id: number; holdingId: number; accountId: number; action: string; symbol: string; exchange: string; before: Record<string, unknown> | null; after: Record<string, unknown> | null; actor: string; at: string }[]
  'tickr4.stage': (symbol: string, exchange: string, stage: 'quote' | 'trend' | 'fundamentals' | 'news' | 'risk') => import('./finance/tickr4').StageState<any> // eslint-disable-line @typescript-eslint/no-explicit-any
  'tickr.brief': (ai?: boolean) => import('./finance/market').Brief
  'tickr.moveListing': (holdingId: number, exchange: string) => void
  'paper.manualEntry': (o: { symbol: string; exchange: string; shares: number; target: number; stop: number; thesis: string }) => string
  'paper.manualExit': (decisionId: string) => string
  'tickr.alerts': () => import('./finance/market').AlertSettings
  'tickr.setAlerts': (p: Partial<import('./finance/market').AlertSettings>) => import('./finance/market').AlertSettings
  'finance.setRate': (base: string, quote: string, rateMicro: number, asOf: string) => void
  'finance.audit': () => { id: number; at: string; actor: string; action: string; entity: string; entityId: number | null; detail: string }[]
  'finance.export': () => Record<string, unknown[]>
  'jobs.list': (statuses?: import('./jobs').JobStatus[]) => import('./jobs').Job[]
  'jobs.get': (id: string) => { job: import('./jobs').Job; events: import('./jobs').JobEvent[] }
  'jobs.timeline': (limit?: number) => (import('./jobs').JobEvent & { title: string; kind: string })[]
  'plugins.list': () => import('./plugins').PluginInfo[]
  'plugins.get': (id: import('./plugins').PluginId) => import('./plugins').PluginInfo
  'plugins.configure': (id: import('./plugins').PluginId, values: Record<string, string>) => import('./plugins').PluginInfo
  'plugins.connect': (id: import('./plugins').PluginId, method?: 'mac' | 'api' | 'oauth') => import('./plugins').PluginInfo
  'plugins.cancel': (id: import('./plugins').PluginId) => void
  'plugins.disconnect': (id: import('./plugins').PluginId) => import('./plugins').PluginInfo
  'plugins.test': (id: import('./plugins').PluginId) => import('./plugins').PluginInfo
  'plugins.sync': (id: import('./plugins').PluginId) => import('./plugins').PluginInfo
  'branches.list': () => import('./branches').BranchSummary[]
  'branches.detail': (id: import('./branches').BranchId) => import('./branches').BranchDetail
  /** The ten primary systems with live states aggregated from their branches. */
  'systems.list': () => Promise<import('./systems').SystemSummary[]>
  /** BRAIN's coordination plan for a request: systems, tools, agent, automation, approval, evaluation. */
  'brain.plan': (text: string) => import('./systems').BrainPlan

  // ---------- Self-Improvement Intelligence (JARVIS Evolution + Human Development) ----------
  'sii.overview': () => import('./sii').Overview
  'sii.updateSettings': (patch: Partial<import('./sii').SiiSettings>) => import('./sii').SiiSettings
  'sii.capabilities': () => import('./sii').Capability[]
  'sii.capabilityHistory': (id: import('./branches').BranchId) => { at: string; score: number | null }[]
  'sii.assess': () => number
  'sii.analyze': () => { created: number; refreshed: number }
  'sii.monitor': () => string
  'sii.proposals': (status?: import('./sii').ProposalStatus[]) => import('./sii').Proposal[]
  'sii.trace': (id: string) => { proposal: import('./sii').Proposal; approvals: import('./sii').ApprovalRequest[]; experiments: (import('./sii').Experiment & { results: { arm: string; metric: string; value: number | null; n: number; detail: Record<string, unknown> | null; at: string }[] })[]; devTasks: import('./sii').DevTask[]; history: import('./sii').HistoryRow[] }
  'sii.propose': (input: { title: string; description: string; kind: import('./sii').ProposalKind; level: import('./sii').Level; capabilityId?: import('./branches').BranchId | null; successCriteria?: import('./sii').Criterion[] }) => import('./sii').Proposal
  'sii.submit': (id: string) => import('./sii').Proposal
  'sii.reject': (id: string, note?: string) => import('./sii').Proposal
  'sii.archive': (id: string) => import('./sii').Proposal
  'sii.reopen': (id: string) => import('./sii').Proposal
  'sii.approvals': (status?: 'pending' | 'decided') => import('./sii').ApprovalRequest[]
  'sii.decide': (approvalId: number, decision: 'approve' | 'reject', note?: string | null) => import('./sii').Proposal
  'sii.experiments': () => (import('./sii').Experiment & { results: { arm: string; metric: string; value: number | null; n: number; detail: Record<string, unknown> | null; at: string }[] })[]
  'sii.startExperiment': (id: string, o?: { candidateModel?: string }) => import('./sii').Experiment
  'sii.models': () => { current: { provider: string; model: string }; models: string[] }
  'sii.deploy': (id: string) => import('./sii').Proposal
  'sii.verify': (id: string) => import('./sii').Proposal
  'sii.requestRollback': (id: string) => import('./sii').ApprovalRequest | import('./sii').Proposal
  'sii.devTasks': () => import('./sii').DevTask[]
  'sii.metrics': (keys: string[], days: number) => { key: string; unit: string; points: { at: string; value: number }[] }[]
  'sii.metricKeys': () => string[]
  'sii.llm': (days: number) => { calls: number; errors: number; p50: number | null; p95: number | null; inputTokens: number; outputTokens: number; withUsage: number; byModel: { model: string; calls: number; p50: number | null; errors: number; input: number; output: number }[]; topErrors: { error: string; count: number }[]; costUsd: number | null }
  'sii.research': (topics?: string[]) => number
  'sii.discoveries': () => import('./sii').Discovery[]
  'sii.discoveryStatus': (id: number, status: 'new' | 'dismissed') => void
  'sii.proposeFromDiscovery': (id: number) => import('./sii').Proposal
  'sii.history': (domain?: 'evolution' | 'human') => import('./sii').HistoryRow[]
  'sii.audit': () => import('./sii').AuditRow[]
  'sii.repoProjects': () => { id: number; name: string; root: string; analyzedAt: string | null }[]
  'sii.export': () => Record<string, unknown>
  'kg.status': () => import('./knowledge').KFullStatus
  'kg.slice': (q?: import('./knowledge').KSliceQuery) => import('./knowledge').GraphSlice
  'kg.node': (id: number) => import('./knowledge').KNodeDetail | null
  'kg.expand': (id: number, depth?: number) => import('./knowledge').GraphSlice
  'kg.search': (q: string) => import('./knowledge').KNode[]
  'kg.ask': (q: string) => import('./knowledge').ContextFact[]
  'kg.timeline': (o?: { limit?: number; before?: string; types?: string[] }) => import('./knowledge').KTimelineRow[]
  'kg.discoveries': (status?: 'new' | 'accepted' | 'dismissed' | 'all') => import('./knowledge').Discovery[]
  'kg.resolve': (id: number, accept: boolean) => { ok: boolean; message: string }
  'kg.confirm': (id: number) => boolean
  'kg.reject': (id: number) => { ok: boolean; message: string }
  'kg.rejectEdge': (id: number) => { ok: boolean; message: string }
  'kg.unmerge': (id: number) => boolean
  'kg.link': (src: number, dst: number, type: string, note?: string) => { ok: boolean; message: string }
  'kg.maintain': () => import('./knowledge').KMaintenanceSummary
  'kg.setNotion': (o: { enabled: boolean; parentPageId?: string | null }) => import('./knowledge').KFullStatus['notion']
  'kg.syncNotion': () => { created: number; updated: number; skipped: number; error: string | null }
  // TICKR PAPER TRADING LAB (simulated)
  'paper.overview': () => import('./finance/paper').PaperOverview
  'paper.performance': (accountId?: number) => import('./finance/paper').PaperPerformance
  'paper.journal': (o?: { accountId?: number; symbol?: string; from?: string; to?: string; outcome?: 'win' | 'loss' | 'open' | 'no-trade' | 'all'; q?: string; limit?: number }) => import('./finance/paper').JournalRow[]
  'paper.detail': (id: string) => import('./finance/paper').DecisionDetail
  'paper.replay': (id: string) => import('./finance/paper').ReplayFrame[]
  'paper.strategies': () => import('./finance/paper').StrategyVersion[]
  'paper.promote': (id: string, version: number) => import('./finance/paper').StrategyVersion
  'paper.reject': (id: string, version: number) => void
  'paper.settings': () => import('./finance/paper').PaperSettings
  'paper.setSettings': (p: Partial<import('./finance/paper').PaperSettings>) => import('./finance/paper').PaperSettings
  'paper.reset': (startingCash?: number) => number
  'paper.cycle': () => string
  'paper.export': () => unknown
  'paper.accounts': () => { id: number; name: string; kind: string; strategyKey: string; startingCashMicro: number; createdAt: string; closedAt: string | null }[]
  'tickr.logos': (list: { symbol: string; exchange: string }[]) => Record<string, string | null>
  // HOCKEY INTELLIGENCE CENTRE (views are typed in the renderer)
  'hockey.dashboard': (...args: any[]) => any
  'hockey.search': (...args: any[]) => any
  'hockey.player': (...args: any[]) => any
  'hockey.team': (...args: any[]) => any
  'hockey.standings': (...args: any[]) => any
  'hockey.prospects': (...args: any[]) => any
  'hockey.draft': (...args: any[]) => any
  'hockey.draftClass': (...args: any[]) => any
  'hockey.compare': (...args: any[]) => any
  'hockey.trade': (...args: any[]) => any
  'hockey.analytics': (...args: any[]) => any
  'hockey.history': (...args: any[]) => any
  'hockey.tactics': (...args: any[]) => any
  'hockey.research': (...args: any[]) => any
  'hockey.cycle': (...args: any[]) => any
  'hockey.follow': (...args: any[]) => any
  'hockey.addNote': (...args: any[]) => any
  'hockey.addContract': (...args: any[]) => any
  'hockey.scoutingSummary': (...args: any[]) => any
  'hockey.me': (...args: any[]) => any
  'hockey.saveMe': (...args: any[]) => any
  'hockey.addGame': (...args: any[]) => any
  'hockey.deleteGame': (...args: any[]) => any
  'hockey.addGoal': (...args: any[]) => any
  'hockey.setGoal': (...args: any[]) => any
  'hockey.addLog': (...args: any[]) => any
  'hockey.analyzeFootage': (...args: any[]) => any
  'hockey.staff': (...args: any[]) => any
  'hockey.availability': (...args: any[]) => any
  'hockey.xgar': (...args: any[]) => any
  'comms.status': (...args: any[]) => any
  'arc.overview': () => import('./archiveIntel').ArcOverview
  'arc.search': (q: string, f?: import('./archiveIntel').ArcFilter) => import('./archiveIntel').ArcRecord[]
  'arc.ask': (q: string, f?: import('./archiveIntel').ArcFilter) => import('./archiveIntel').ArcAnswer
  'arc.timeline': (f: import('./archiveIntel').ArcFilter) => { total: number; items: import('./archiveIntel').ArcRecord[] }
  'arc.record': (id: number) => import('./archiveIntel').ArcRecord & { body: string; related: import('./archiveIntel').ArcRecord[]; versions: { id: number; reason: string; at: string; text: string }[] }
  'arc.health': () => import('./archiveIntel').ArcFinding[]
  'arc.recovery': () => import('./archiveIntel').ArcRecovery
  'arc.restore': (id: number) => void
  'arc.purge': (id: number) => void
  'arc.retention': (days: number) => void
  'arc.backup': () => void
  'arc.verify': (name: string) => void
  'devusage.data': () => import('./devusage').DevUsage
  'devusage.enter': (o: { window: import('./devusage').LimitWindow; pct: number; resetsAt?: string | null }) => void
  'devusage.installStatusline': () => void
  'comms.setSettings': (...args: any[]) => any
  'comms.calls': (...args: any[]) => any
  'comms.call': (...args: any[]) => any
  'comms.refreshCall': (...args: any[]) => any
  'comms.placeCall': (...args: any[]) => any
  'comms.stopCall': (...args: any[]) => any
  'comms.iphoneCall': (...args: any[]) => any
  'comms.voices': (...args: any[]) => any
  'comms.conversations': (...args: any[]) => any
  'comms.enableMessages': (...args: any[]) => any
  'comms.checkMessages': (...args: any[]) => any
  'comms.messages': (...args: any[]) => any
  'comms.sendMessage': (...args: any[]) => any
  'comms.sent': (...args: any[]) => any
  'comms.openPrivacy': (...args: any[]) => any
  'sonic.overview': (...args: any[]) => any
  'sonic.projects': (...args: any[]) => any
  'sonic.project': (...args: any[]) => any
  'sonic.createProject': (...args: any[]) => any
  'sonic.updateProject': (...args: any[]) => any
  'sonic.deleteProject': (...args: any[]) => any
  'sonic.import': (...args: any[]) => any
  'sonic.importFile': (...args: any[]) => any
  'sonic.asset': (...args: any[]) => any
  'sonic.analyze': (...args: any[]) => any
  'sonic.setLicence': (...args: any[]) => any
  'sonic.deleteAsset': (...args: any[]) => any
  'sonic.compose': (...args: any[]) => any
  'sonic.composition': (...args: any[]) => any
  'sonic.compositions': (...args: any[]) => any
  'sonic.edit': (...args: any[]) => any
  'sonic.undo': (...args: any[]) => any
  'sonic.redo': (...args: any[]) => any
  'sonic.revisions': (...args: any[]) => any
  'sonic.restore': (...args: any[]) => any
  'sonic.saveVersion': (...args: any[]) => any
  'sonic.render': (...args: any[]) => any
  'sonic.compare': (...args: any[]) => any
  'sonic.saveMidi': (...args: any[]) => any
  'sonic.export': (...args: any[]) => any
  'sonic.reveal': (...args: any[]) => any
  'sonic.jobs': (...args: any[]) => any
  'sonic.job': (...args: any[]) => any
  'sonic.cancel': (...args: any[]) => any
  'sonic.experiment': (...args: any[]) => any
  'sonic.models': (...args: any[]) => any
  'sonic.testModel': (...args: any[]) => any
  'sonic.setModelEnabled': (...args: any[]) => any
  'sonic.generate': (...args: any[]) => any
  'sonic.find': (...args: any[]) => any
  'sonic.theory': (...args: any[]) => any
  'hockey.goalies': (...args: any[]) => any
  'hockey.goalie': (...args: any[]) => any
  'hockey.dna': (...args: any[]) => any
  'hockey.comparables': (...args: any[]) => any
  'hockey.translationTable': (...args: any[]) => any
  'hockey.translate': (...args: any[]) => any
  'hockey.regression': (...args: any[]) => any
  'hockey.lines': (...args: any[]) => any
  'hockey.chemistry': (...args: any[]) => any
  'hockey.shotMap': (...args: any[]) => any
  'hockey.agingCurve': (...args: any[]) => any
  'hockey.draftHistory': (...args: any[]) => any
  'hockey.draftClassReview': (...args: any[]) => any
  'hockey.leaders': (...args: any[]) => any
  'hockey.discoveries': (...args: any[]) => any
  'hockey.discoveryStatus': (...args: any[]) => any
  'hockey.investigate': (...args: any[]) => any
  'hockey.runDiscovery': (...args: any[]) => any
  'hockey.quality': (...args: any[]) => any
  'hockey.scanQuality': (...args: any[]) => any
  'hockey.news': (...args: any[]) => any
  'hockey.syncNews': (...args: any[]) => any
  'hockey.injuries': (...args: any[]) => any
  'hockey.briefing': (...args: any[]) => any
  'hockey.briefingPrefs': (...args: any[]) => any
  'hockey.teammates': (...args: any[]) => any
  'hockey.connection': (...args: any[]) => any
  'hockey.clubAlumni': (...args: any[]) => any
  'hockey.world': (...args: any[]) => any
  'hockey.country': (...args: any[]) => any
  'hockey.gamePrep': (...args: any[]) => any
  'hockey.coachingStaff': (...args: any[]) => any
  'hockey.postGame': (...args: any[]) => any
  'hockey.recentGames': (...args: any[]) => any
  'hockey.debateQuestions': (...args: any[]) => any
  'hockey.startDebate': (...args: any[]) => any
  'hockey.debates': (...args: any[]) => any
  'hockey.debate': (...args: any[]) => any
  'hockey.franchise': (...args: any[]) => any
  'hockey.capSheet': (...args: any[]) => any
  'hockey.setCap': (...args: any[]) => any
  'hockey.teamPredictions': (...args: any[]) => any
  'hockey.university': (...args: any[]) => any
  'hockey.lesson': (...args: any[]) => any
  'hockey.submitQuiz': (...args: any[]) => any
  'hockey.personalProgress': (...args: any[]) => any
  'hockey.teamCompare': (...args: any[]) => any
  'hockey.leagues': (...args: any[]) => any
  'hockey.league': (...args: any[]) => any
  'hockey.leagueTeam': (...args: any[]) => any
  'hockey.leaguePlayer': (...args: any[]) => any
  'hockey.addLeague': (...args: any[]) => any
  'hockey.updateLeague': (...args: any[]) => any
  'hockey.setLeagueKey': (...args: any[]) => any
  'hockey.syncLeague': (...args: any[]) => any
  'hockey.directory': (...args: any[]) => any
  'hockey.nationalities': (...args: any[]) => any
  'hockey.profile': (...args: any[]) => any
  'hockey.searchAll': (...args: any[]) => any
  'hockey.games': (...args: any[]) => any
  'hockey.watchlists': (...args: any[]) => any
  'hockey.createWatchlist': (...args: any[]) => any
  'hockey.renameWatchlist': (...args: any[]) => any
  'hockey.deleteWatchlist': (...args: any[]) => any
  'hockey.watch': (...args: any[]) => any
  'hockey.updateWatch': (...args: any[]) => any
  'hockey.unwatch': (...args: any[]) => any
  'hockey.watchHistory': (...args: any[]) => any
  'hockey.alerts': (...args: any[]) => any
  'hockey.monitor': (...args: any[]) => any
  'hockey.scout': (...args: any[]) => any
  'hockey.scoutRuns': (...args: any[]) => any
  'hockey.scoutRun': (...args: any[]) => any
  'hockey.predictions': (...args: any[]) => any
  'hockey.predictionPerformance': (...args: any[]) => any
  'hockey.resolvePredictions': (...args: any[]) => any
  'hockey.videos': (...args: any[]) => any
  'hockey.video': (...args: any[]) => any
  'hockey.uploadVideo': (...args: any[]) => any
  'hockey.updateVideo': (...args: any[]) => any
  'hockey.reprocessVideo': (...args: any[]) => any
  'hockey.deleteVideo': (...args: any[]) => any
  'hockey.claimTrack': (...args: any[]) => any
  'hockey.assetCredits': (...args: any[]) => any
  // AGENT WORKFORCE
  'wf.overview': () => import('./workforce').WfOverview
  'wf.department': (id: string) => import('./workforce').DepartmentView
  'wf.agents': (o?: { departmentId?: string; includeArchived?: boolean; templates?: boolean }) => import('./workforce').AgentView[]
  'wf.agent': (id: string) => import('./workforce').AgentProfileView
  'wf.updateAgent': (id: string, patch: Partial<Pick<import('./workforce').Agent, 'name' | 'role' | 'specialization' | 'objective' | 'instructions' | 'capabilities' | 'tools' | 'maxLevel' | 'modelTier' | 'memory' | 'supervisorId' | 'departmentId'>>) => import('./workforce').Agent
  'wf.createAgent': (o: { name: string; departmentId: string; role: string; specialization: string; capabilities: string[]; tools: string[]; maxLevel: import('./workforce').ActionLevel; modelTier: import('./workforce').ModelTier }) => import('./workforce').Agent
  'wf.agentLifecycle': (id: string, action: 'archive' | 'restore' | 'promote' | 'template') => import('./workforce').Agent
  'wf.saveDepartment': (o: { id?: string; name: string; objective: string; kgBranch?: string; directorId?: string | null; status?: 'active' | 'archived' }) => import('./workforce').Department
  'wf.missions': (o?: { status?: string[] }) => import('./workforce').MissionListItem[]
  'wf.mission': (id: string) => import('./workforce').MissionView
  'wf.createMission': (o: { objective: string; title?: string; priority?: number; budgetTokens?: number; budgetUsd?: number | null; deadline?: string | null }) => import('./workforce').Mission
  'wf.createGroup': (o: { items: import('./parallel').GroupItem[]; title?: string; breakdown?: boolean; priority?: number; deadline?: string | null; maxParallel?: number | null }) => import('./workforce').Mission
  'wf.parallel': () => import('./parallel').ParallelView
  'wf.taskLog': (id: string) => import('./parallel').TaskLog
  'wf.missionControl': (id: string, action: 'pause' | 'resume' | 'cancel' | 'retry' | 'approve') => import('./workforce').Mission
  'wf.updateMission': (id: string, patch: { priority?: number; budgetTokens?: number; budgetUsd?: number | null; deadline?: string | null; title?: string }) => import('./workforce').Mission
  'wf.updateTask': (id: string, patch: { agentId?: string; priority?: number; objective?: string; title?: string; deadline?: string | null; action?: 'retry' | 'skip' | 'pause' | 'resume' | 'cancel' }) => import('./workforce').WfTask
  'wf.addTask': (missionId: string, o: { title: string; objective: string; agentId: string; dependsOn?: string[] }) => import('./workforce').WfTask
  'wf.approvals': (o?: { status?: string[] }) => import('./workforce').ApprovalView[]
  'wf.decide': (id: string, approve: boolean) => import('./workforce').WfApproval
  'wf.cancelApproval': (id: string) => import('./workforce').WfApproval
  'wf.collaboration': (o?: { types?: string[]; missionId?: string; limit?: number }) => import('./workforce').MessageView[]
  'wf.performance': () => import('./workforce').PerformanceView
  'wf.analyze': () => { summary: string; findings: import('./workforce').WfAnalysis['findings'] }
  'wf.settings': () => import('./workforce').WorkforceSettings
  'wf.updateSettings': (patch: Partial<import('./workforce').WorkforceSettings>) => import('./workforce').WorkforceSettings
  'wf.schedules': () => import('./workforce').WfSchedule[]
  'wf.saveSchedule': (o: { id?: string; title: string; objective: string; recur: string | null; event: string | null; enabled: boolean; budgetTokens?: number }) => import('./workforce').WfSchedule
  'wf.deleteSchedule': (id: string) => void
  'wf.memory': (o: { scope: 'agent' | 'department' | 'global'; scopeId: string; query?: string }) => import('./workforce').WfMemory[]
  'wf.correctMemory': (id: number, content: string, why: string) => import('./workforce').WfMemory
  'wf.history': (o?: { entity?: string; entityId?: string }) => import('./workforce').WfHistoryRow[]
  'wf.rollback': (historyId: number) => string
  'wf.tools': () => import('./workforce').WfToolInfo[]
  'wf.events': () => Record<string, string>
  'wf.models': () => { tiers: Record<import('./workforce').ModelTier, string | null>; provider: import('./workforce').ProviderModels }
  'hd.profile': () => import('./sii').HdProfile
  'hd.saveProfile': (p: Partial<Omit<import('./sii').HdProfile, 'updatedAt'>>) => import('./sii').HdProfile
  'hd.domains': () => import('./sii').HdDomain[]
  'hd.addDomain': (name: string) => import('./sii').HdDomain
  'hd.setDomainActive': (id: number, active: boolean) => void
  'hd.deleteDomain': (id: number) => void
  'hd.skills': () => import('./sii').Skill[]
  'hd.addSkill': (i: { domainId: number; name: string; description?: string; targetLevel?: number }) => import('./sii').Skill
  'hd.updateSkill': (id: number, p: Partial<{ name: string; description: string; targetLevel: number; status: import('./sii').Skill['status']; domainId: number }>) => import('./sii').Skill
  'hd.deleteSkill': (id: number) => void
  'hd.assessments': (skillId?: number) => import('./sii').Assessment[]
  'hd.assess': (skillId: number, a: { kind: import('./sii').Assessment['kind']; level: number; evidence?: string }) => import('./sii').Assessment
  'hd.exercises': (skillId?: number) => import('./sii').Exercise[]
  'hd.addExercise': (skillId: number, prompt: string) => import('./sii').Exercise
  'hd.suggestExercise': (skillId: number) => import('./sii').Exercise
  'hd.submitExercise': (id: number, submission: string) => import('./sii').Exercise
  'hd.evaluateExercise': (id: number) => { exercise: import('./sii').Exercise; assessment: import('./sii').Assessment }
  'hd.goals': () => (import('./performance').GoalView & { skills: number[]; domainId: number | null; planId: number | null })[]
  'hd.createGoal': (i: { name: string; description?: string; category?: string | null; targetDate?: string | null; startDate?: string | null; priority?: import('./performance').Priority; skillIds?: number[]; domainId?: number | null }) => import('./performance').GoalView
  'hd.linkGoal': (goalId: number, skillIds: number[], domainId: number | null) => void
  'hd.suggestMilestones': (goalId: number) => { name: string; deadline: string | null; why: string }[]
  'hd.plans': () => import('./sii').DevPlan[]
  'hd.createPlan': (i: { objective: string; domainId?: number | null; skillId?: number | null; targetDate?: string | null; ai?: boolean; steps?: { title: string; kind: import('./sii').PlanStep['kind']; resource: string | null; due: string | null }[] }) => import('./sii').DevPlan
  'hd.setStep': (planId: number, index: number, done: boolean) => import('./sii').DevPlan
  'hd.adaptPlan': (planId: number) => import('./sii').DevPlan
  'hd.archivePlan': (planId: number) => void
  'hd.insights': (status?: import('./sii').Insight['status'] | 'all') => import('./sii').Insight[]
  'hd.generateInsights': () => number
  'hd.setInsight': (id: number, status: import('./sii').Insight['status'], note?: string) => import('./sii').Insight
  'hd.reviews': () => import('./sii').Review[]
  'hd.weeklyReview': () => import('./sii').Review
  'hd.export': () => Record<string, unknown>
  'hd.deleteAll': () => void

  // ---------- Video Library (videos JARVIS watched) ----------
  'video.list': () => import('./video').VideoCard[]
  'video.detail': (id: number) => (import('./video').VideoRecord & { thumb: string | null; frameThumbs: { t: number; src: string | null; description: string | null; ocr: string }[]; applications: import('./video').VideoApplications | null }) | null
  'video.apply': (id: number, refresh?: boolean) => import('./video').VideoApplications
  'video.ask': (id: number, question: string) => string
  'video.watch': (source: string, question?: string) => { id: number; title: string; answer: string | null; reused: boolean }
  'video.delete': (id: number) => void
  'video.downloader': () => { installed: boolean }
  'jobs.status': () => { running: number; paused: boolean; agentRunsToday: number; breakers: { kind: import('./jobs').JobKind; openUntil: string }[] }
  'jobs.approve': (id: string) => import('./jobs').Job
  'jobs.cancel': (id: string) => import('./jobs').Job
  'jobs.runNow': (id: string) => import('./jobs').Job
  'visual.session': () => import('./visual/doc').VisualSession | null
  /** Open a built-in or generic visualization (validated; throws with the problems). */
  'visual.create': (spec: unknown) => import('./visual/doc').VisualSession
  'visual.command': (cmd: import('./visual/doc').VisualCommand, target?: 'main' | 'compare') => import('./visual/doc').VisualSession
  'visual.closeCompare': () => void
  'visual.close': () => void
  'visual.save': (title?: string) => import('./visual/doc').VisualLesson
  'visual.history': () => { id: number; at: string; kind: 'lesson' | 'compare'; title: string; level: string | null; spec: Record<string, unknown> | null }[]
  'visual.lessons': () => import('./visual/doc').VisualLessonSummary[]
  'visual.open': (id: number) => import('./visual/doc').VisualSession
  'visual.duplicate': (id: number) => import('./visual/doc').VisualLessonSummary
  'visual.delete': (id: number) => boolean
  /** Dragging is done by the main process following the cursor; the renderer only signals start/end. */
  'companion.drag': (phase: 'start' | 'end') => { moved: boolean }
  /** undefined toggles. */
  'companion.expand': (open?: boolean) => void
  'companion.visible': (show: boolean) => void
  'companion.moveToDisplay': (id: number) => void
  'companion.suggestion': () => CompanionSuggestion | null
  'companion.dismissSuggestion': () => void
  /** The main window relays the speech output level so the orb can move with JARVIS's voice. */
  'companion.level': (level: number) => void
  'companion.action': (id: 'open-calendar' | 'system' | 'finance' | 'memory' | 'tasks' | 'appearance' | 'main') => void
  /** The orb's native right-click menu. */
  'companion.menu': () => void
  'appearance.env': () => { reduceTransparency: boolean; vibrancy: boolean }
  'system.mac': () => MacSystemOverview
  'system.permissions': () => PermissionInfo[]
  /** Shows macOS's prompt when it can, otherwise opens System Settings; never grants anything. */
  'system.requestPermission': (id: PermissionId) => PermissionInfo
  'system.openSettings': (pane: SettingsPane, app?: string) => void
  'system.control': (c: SystemControl) => { message: string; bluetooth?: BluetoothStatus }
  'system.focusShortcuts': () => string[]
  'weather.current': () => Weather | null
  /** Website only: the user's Mac, reached through the server. */
  'mac.status': () => import('./mobile').MacStatus
  /** Website only: when the Mac last published its panels. */
  'mirror.at': () => string | null
  'mac.view': (tool: string) => string
  'weather.places': () => import('./weather').PlaceWeather[]
  'weather.suggest': (q: string) => Location[]
  'weather.geocode': (q: string) => Location[]
  'news.headlines': () => NewsItem[]
  'calendar.upcoming': (days?: number) => CalendarEvent[]
  'reminders.list': () => Reminder[]
  'integrations.status': () => IntegrationStatus
  /** Shows macOS's own Calendar/Reminders permission prompt when macOS has not decided yet. */
  'integrations.requestCalendarAccess': (which?: 'calendar' | 'reminders') => IntegrationStatus

  'voice.start': () => void
  'voice.stop': () => void
  'voice.audio': (pcm: ArrayBuffer) => void
  'voice.pushToTalk': (active: boolean) => void
  'voice.stopSpeaking': () => void
  'voice.speak': (text: string) => void
  'voice.voices': () => { name: string; locale: string; quality: string }[]
  'voice.playback': (state: 'started' | 'finished', gen: number) => void
  'voice.status': () => VoiceStatus
  'voice.services': () => { tts: ServiceStatus; stt: ServiceStatus }
  'voice.testTts': () => ServiceStatus
  'voice.testStt': () => ServiceStatus
  /** JARVIS Voice Engine: identity, profiles, install state, measurements and settings. */
  'voice.engine': () => VoiceEngineView
  'voice.installEngine': (quality?: 'standard' | 'high') => ServiceStatus
  /** Synthesize with the production engine and play it (TEST VOICE). */
  'voice.testEngine': (profile?: VoiceProfileId, text?: string) => { ms: number; stats: VoiceEngineView['stats'] }
  'voice.pronunciations': () => PronunciationView[]
  'voice.addPronunciation': (o: { term: string; say?: string | null; ipa?: string | null; category?: PronunciationView['category'] }) => PronunciationView[]
  'voice.removePronunciation': (term: string) => PronunciationView[]
  'voice.previewPronunciation': (text: string) => { spoken: string; phonemes: string }
  /** Website: transcribe a short browser recording (base64) with the account's Groq key. */
  'voice.transcribe': (audioBase64: string, mime: string) => { text: string }
  'voice.micPermission': () => 'granted' | 'denied' | 'not-determined' | 'restricted' | 'unknown'

  'app.pickFolder': () => string | null
  'app.pickFile': () => string | null
  /** Print the given standalone HTML to a PDF and save it where the user chooses; returns the path (null if cancelled). */
  'app.exportPdf': (html: string, suggestedName: string) => string | null
  'app.openExternal': (url: string) => void
  'app.info': () => { version: string; dataDir: string; platform: string }
  'app.update': (check?: boolean) => import('./update').UpdateState
  'kg.create': (o: { type: string; name: string; description?: string; tags?: string[] }) => import('./knowledge').KNode
  'kg.update': (id: number, p: { name?: string; description?: string; tags?: string[]; type?: string }) => import('./knowledge').KNode
  'kg.retire': (id: number, reason?: string) => void
  'kg.merge': (keepId: number, dropId: number) => void
  'kg.asOf': (id: number, date: string) => import('./knowledge').KAsOf
  'kg.changes': (since: string, nodeId?: number) => import('./knowledge').KChange[]
  'kg.analytics': () => import('./knowledge').KAnalytics
  'kg.integrity': (fix?: boolean) => import('./knowledge').KIntegrity
  'kg.relations': () => { type: string; n: number }[]
  'kg.sources': () => { source: string; n: number }[]
  'kg.syncNow': () => { sources: number; changed: number; expired: number; errors: string[]; ms: number; lastSync: { at: string; changed: number; ms: number } | null }
  // ---- World Simulator
  'wsim.status': () => SysAny
  'wsim.refresh': () => { ok: string[]; failed: string[] }
  'wsim.map': (key: string, year?: number) => { iso3: string; v: number; year: number }[]
  'wsim.country': (iso3: string) => SysAny
  'wsim.countries': () => import('./wsim/core').CountryMeta[]
  'wsim.presets': () => { id: string; title: string; spec: import('./wsim/core').ScenarioSpec }[]
  'wsim.run': (spec: import('./wsim/core').ScenarioSpec, save?: boolean) => { id: number | null; result: import('./wsim/core').SimResult; summary: string }
  'wsim.plan': (text: string) => import('./wsim/core').ScenarioSpec
  'wsim.list': () => { id: number; name: string; summary: string; notes: string; createdAt: string; kind: string; projectId: number | null; description: string; modelVersion: string }[]
  'wsim.get': (id: number) => { id: number; name: string; spec: import('./wsim/core').ScenarioSpec; result: import('./wsim/core').SimResult | null; summary: string; notes: string; createdAt: string; kind: string; description: string; projectId: number | null; modelVersion: string }
  'wsim.delete': (id: number) => void
  'wsim.notes': (id: number, notes: string) => void
  'wsim.compare': (ids: number[]) => SysAny
  'wsim.implications': (id: number) => string[]
  'wsim.explain': (id: number, q?: string) => { text: string; ai: boolean }
  'wlab.defaults': () => { prices: Record<string, number>; market: string[]; products: Record<string, string> }
  'wlab.trade': (iso3: string) => SysAny
  'wlab.flows': (product: string, iso3?: string) => { from: string; to: string; usd: number; year: number }[]
  'wlab.supply': (supplier: string, product: string, loss: number, years: number) => { id: number | null; result: import('./wsim/core').SimResult; summary: string }
  'wlab.power': (weights: Record<string, number>) => { categories: typeof import('./wsim/power').POWER_CATEGORIES; rows: import('./wsim/power').PowerRow[]; excluded: number }
  'wlab.futures': (inputs: import('./wsim/futures').FutureInput[]) => { id: number | null; results: import('./wsim/futures').FutureResult[]; summary: string }
  'wlab.history': (input: import('./wsim/history').HistoryInput) => { id: number | null; result: import('./wsim/history').HistoryResult; summary: string }
  'wlab.historyYear': (year: number) => { iso3: string; name: string; year: number; gdppc: number; pop: number | null }[]
  'wlab.timeline': () => import('./wsim/events').WorldEvent[]
  'wlab.worlds': () => { id: number; name: string; updatedAt: string; countries: string[] }[]
  'wlab.world': (id: number) => { id: number; world: import('./wsim/worlds').World }
  'wlab.saveWorld': (world: import('./wsim/worlds').World, id?: number | null) => number
  'wlab.deleteWorld': (id: number) => void
  'wlab.runWorld': (id: number, spec: import('./wsim/core').ScenarioSpec) => { id: number | null; result: import('./wsim/core').SimResult; summary: string }
  'wlab.projects': () => { id: number; name: string; description: string; createdAt: string; n: number }[]
  'wlab.saveProject': (name: string, description?: string, id?: number) => number
  'wlab.deleteProject': (id: number) => void
  'wlab.update': (id: number, p: { name?: string; description?: string; notes?: string; projectId?: number | null }) => void
  'wlab.duplicate': (id: number) => number
  'wlab.runs': () => { id: number; scenarioId: number | null; kind: string; name: string; spec: string; seed: number; modelVersion: string; summary: string; ranAt: string }[]
  'wlab.analyse': (id: number) => { variables: string[]; unexpected: string[]; missing: string[]; challenges: string[]; alternatives: { title: string; why: string; spec?: import('./wsim/core').ScenarioSpec }[] }
  'wlab.suggest': () => { title: string; why: string; spec?: import('./wsim/core').ScenarioSpec }[]
  'wlab.command': (text: string) => { kind: 'scenario' | 'compare' | 'future' | 'history' | 'world'; ids: number[]; summary: string }
  'wlab.report': (id: number) => string
  'wlab.export': (id: number, format: 'md' | 'csv' | 'json') => string | null
  // ---- Exoplanet Research Laboratory (results described in src/main/science/lab.ts)
  'lab.overview': () => SysAny
  'lab.feed': (q?: { q?: string; kinds?: import('./science/lab').TargetKind[]; stages?: import('./science/lab').Stage[]; distMax?: number; radiusMin?: number; radiusMax?: number; periodMin?: number; periodMax?: number; sort?: 'significance' | 'habitability' | 'distance' | 'recent' | 'radius' | 'period'; collection?: boolean; offset?: number; limit?: number }) => { rows: SysAny[]; total: number }
  'lab.detail': (key: string) => SysAny
  'lab.setStage': (key: string, stage: import('./science/lab').Stage, reason: string) => import('./science/lab').Target
  'lab.acceptRecommendation': (key: string) => import('./science/lab').Target
  'lab.save': (key: string, on: boolean, note?: string) => void
  'lab.compare': (keys: string[]) => SysAny[]
  'lab.habitability': (o?: { includeFalse?: boolean; minConfidence?: number; limit?: number; kinds?: import('./science/lab').TargetKind[] }) => SysAny
  'lab.weights': () => import('./science/lab').Weights
  'lab.setWeights': (w: Partial<import('./science/lab').Weights>) => import('./science/lab').Weights
  'lab.missions': () => SysAny[]
  'lab.templates': () => SysAny[]
  'lab.suggest': () => { title: string; why: string; template?: string; text?: string }[]
  'lab.createMission': (o: { template?: string; text?: string }) => SysAny
  'lab.rerunMission': (id: number) => void
  'lab.deleteMission': (id: number) => void
  'lab.weekly': () => SysAny
  'lab.weeklyArchive': () => SysAny[]
  'lab.report': (key: string, ai: boolean) => { id: number; title: string; body: string; ai: boolean }
  'lab.reports': () => SysAny[]
  'lab.reportGet': (id: number) => SysAny
  'lab.refresh': () => { results: string[]; errors: string[] }
  // ---- System Intelligence investigations (Mac only). Results are structured objects described in src/main/sysintel/service.ts.
  // ---- Anomaly Detection
  'anom.overview': () => SysAny
  'anom.scan': () => { ran: number; found: number }
  'anom.live': () => SysAny
  'anom.list': (f?: { category?: string; status?: string; days?: number }) => import('./anomaly').Anomaly[]
  'anom.incidents': (open?: boolean) => SysAny[]
  'anom.incident': (id: number) => SysAny
  'anom.ai': (id: number) => string
  'anom.decide': (id: number, status: import('./anomaly').Status, note?: string) => void
  'anom.decideIncident': (id: number, status: import('./anomaly').Status, note?: string) => void
  'anom.preview': (id: number, action: string) => { label: string; effect: string; undo: string; permission: 'approval' }
  'anom.act': (id: number, action: string, confirmed: boolean) => string
  'anom.map': () => { nodes: { id: string; type: string; label: string; severity: import('./anomaly').Severity | null; ref: number | null }[]; edges: { a: string; b: string; why: string }[] }
  'anom.analytics': (days?: number) => SysAny
  'anom.setSettings': (p: Record<string, unknown>) => SysAny
  'anom.folders': () => { id: number; path: string; addedAt: number; scannedAt: number | null; files: number; note: string }[]
  'anom.addFolder': (path?: string) => boolean
  'anom.removeFolder': (id: number) => void
  'anom.rules': () => import('./anomaly').CustomRule[]
  'anom.saveRule': (r: Omit<import('./anomaly').CustomRule, 'id'> & { id?: number }) => void
  'anom.deleteRule': (id: number) => void
  'anom.learned': () => { key: string; title: string; verdict: string; severity: string; at: number }[]
  'anom.forget': (key: string) => void
  'anom.resetBaselines': (confirmed: boolean) => void
  'anom.audit': () => { rows: SysAny[]; intact: boolean; total: number }
  'anom.predictions': () => SysAny
  'anom.process': (pid: number) => SysAny
  'anom.investigate': (id: number) => void
  'anom.timeline': (f?: { category?: string; severity?: string; days?: number; resource?: string }) => SysAny[]
  'anom.workflows': () => { workflows: import('./anomaly2').Workflow[]; runs: SysAny[]; approvals: SysAny[] }
  'anom.saveWorkflow': (w: Omit<import('./anomaly2').Workflow, 'id'> & { id?: number }) => void
  'anom.deleteWorkflow': (id: number) => void
  'anom.decline': (anomalyId: number, action: string) => void
  'anom.learning': () => SysAny
  'anom.resetBaseline': (key: string) => void
  'anom.report': (kind: 'daily' | 'weekly' | 'security' | 'recurring' | 'predictions' | 'investigations' | 'optimization') => { title: string; body: string }
  'anom.storage': () => { lines: string[]; rows: { path: string; kb: number; grew: number | null }[] }
  'anom.healthHistory': (days?: number) => { metric: string; t: number; v: number }[]
  // Operations and the Research Workspace
  // Autonomous Intelligence Centre
  'ic.overview': () => import('./centre/views').CentreOverview
  'ic.answer': (id: string, yes: boolean) => string
  'ic.retry': (missionId: string) => void
  'ic.team': () => import('./centre/views').CentreTeam
  'ic.tasks': () => import('./centre/views').CentreTasks
  'ic.agents': () => { id: string; name: string; does: string }[]
  'ic.objectives': () => import('./centre/views').ObjectiveRow[]
  'ic.objective': (goalId: number) => import('./centre/views').ObjectiveFull
  'ic.planObjective': (text: string, days?: number | null) => import('./centre/objective').ObjectivePlan
  'ic.createObjective': (plan: import('./centre/objective').ObjectivePlan, decisionId?: number | null) => number
  'ic.startMilestone': (milestoneId: number) => { missionId: string; waits: boolean }
  'ic.completeMilestone': (milestoneId: number, done?: boolean) => void
  'ic.assign': (milestoneId: number, agentId: string | null) => void
  'ic.check': (goalId: number, criterion: string, done: boolean) => void
  'ic.doneWhen': (goalId: number, list: { id: string; text: string; kind: import('./centre/objective').CriterionKind }[]) => void
  'ic.finish': (goalId: number) => void
  'ic.helping': (goalId: number, on: boolean) => void
  'ic.adjust': (goalId: number, proposal: string) => string
  'ic.strategy': () => import('./centre/views').CentreStrategy
  'ic.decision': (id: number) => import('./centre/views').DecisionFull
  'ic.think': (o: { question: string; context?: string; goalId?: number | null }) => number
  'ic.addDecision': (o: { question: string; context?: string; goalId?: number | null; options: string[] }) => number
  'ic.editDecision': (id: number, o: { criteria: import('./centre/decide').Criterion[]; options: import('./centre/decide').Option[] }) => import('./centre/views').DecisionFull
  'ic.decide': (id: number, option: string, reason: string, reviewAt?: string | null) => import('./centre/views').DecisionFull
  'ic.dropDecision': (id: number) => void
  'ic.outcome': (id: number, text: string) => void
  'ic.decisionPlan': (id: number) => import('./centre/objective').ObjectivePlan
  'ic.improve': () => import('./centre/views').CentreImprove
  'ic.look': () => { created: number; updated: number }
  'ic.submitImprovement': (id: string) => void
  'ic.rejectImprovement': (id: string) => void
  'ic.pipelines': () => import('./centre/views').PipelineRow[]
  'ic.pipeline': (id: number) => import('./centre/views').PipelineFull
  'ic.ask': (question: string, goalId?: number | null) => number
  'ic.begin': (id: number) => void
  'ic.stopResearch': (id: number) => void
  'ic.accept': (id: number, findingId: number, yes: boolean) => void
  'ic.draft': (id: number) => string
  'ic.conclude': (id: number, text: string) => void
  'ic.remember': (id: number) => string
  'ic.exportResearch': (id: number) => string
  'ic.reports': () => import('./centre/views').CentreReportRow[]
  'ic.report': (id: number) => import('./centre/views').CentreReport
  'ic.liveReport': (kind: 'daily' | 'weekly') => import('./centre/report').OpsReport
  'ic.makeReport': (kind: 'daily' | 'weekly') => number
  'ic.diagnostics': () => import('./centre/views').CentreDiagnostics
  'ic.saveSettings': (p: Partial<import('./centre/views').CentreSettings>) => import('./centre/views').CentreSettings
  'ops.overview': () => import('./ops/overview').OpsOverview
  'ops.timeline': (q?: import('./ops/timeline').TimelineQuery) => { entries: import('./ops/timeline').Entry[]; more: boolean; missing: string[]; sources: string[] }
  'ops.events': (limit?: number) => import('./ops/events').OpsEvent[]
  'ops.search': (q: string) => import('./ops/intent').Hit[]
  'ops.command': (text: string, here?: import('./ops/intent').Here) => { intent: string; reply: import('./ops/intent').Reply }
  'ops.confirm': (id: string) => string
  'ops.commands': () => { text: string; at: string }[]
  'ops.clearCommands': () => void
  'ops.context': (o: { view: string | null; text: string; projectId?: number | null }) => import('./ops/intent').Context
  'ops.flows': () => (import('./ops/flow').Flow & { problems: import('./ops/flow').Problem[] })[]
  'ops.flow': (id: number) => import('./ops/flow').Flow & { problems: import('./ops/flow').Problem[]; versions: { version: number; at: string; steps: number }[] }
  'ops.checkFlow': (g: import('./ops/flow').FlowGraph) => import('./ops/flow').Problem[]
  'ops.saveFlow': (o: { id?: number; name: string; description?: string; graph: import('./ops/flow').FlowGraph }) => import('./ops/flow').Flow
  'ops.useTemplate': (id: string) => import('./ops/flow').Flow
  'ops.enableFlow': (id: number, on: boolean) => import('./ops/flow').Flow
  'ops.removeFlow': (id: number) => void
  'ops.restoreFlow': (id: number, version: number) => import('./ops/flow').Flow
  'ops.runFlow': (id: number, test: boolean) => number
  'ops.runs': (flowId?: number) => (Omit<import('./ops/flow').FlowRun, 'graph' | 'vars'> & { ask: string | null })[]
  'ops.run': (id: number) => import('./ops/flow').FlowRun & { steps: import('./ops/flow').StepState[] }
  'ops.cancelRun': (id: number) => void
  'ops.retryRun': (id: number) => void
  'ops.answer': (runId: number, node: string, yes: boolean) => void
  'ops.questions': () => { runId: number; node: string; flow: string; title: string; detail: string; at: string }[]
  'ops.flowTools': () => { name: string; what: string; asks: boolean }[]
  'ops.health': () => { checks: import('./ops/arch').Check[]; methods: import('./ops/arch').MethodStat[]; vulnerable: { id: string; package: string; version: string; severity: string; summary: string; fixed: string | null; direct: boolean }[]; packagesAt: string | null; recommendations: import('./ops/arch').Recommendation[] }
  'ops.checkPackages': () => { checked: number; found: number }
  'ops.checkProject': (path?: string) => { name: string; checked: number; skipped: number; files: string[]; notes: string[]; flaws: { id: string; package: string; version: string; severity: string; summary: string; fixed: string | null; direct: boolean }[] } | null
  'ops.architecture': () => Omit<import('./ops/arch').ArchMap, 'packages' | 'modules'> & { packages: { total: number; shipped: number; direct: number }; cycles: string[][]; modules: (import('./ops/arch').ArchModule & { usedBy: string[] })[] }
  'ops.recommend': (id: string) => string
  'ops.fault': (place: string, message: string) => void
  'res.list': () => (import('./ops/research').ResProject & { sources: number; findings: number; hypotheses: number; open: number })[]
  'res.get': (id: number) => import('./ops/research').ResFull
  'res.create': (o: { title: string; goal?: string; projectId?: number | null }) => number
  'res.update': (id: number, p: Partial<Pick<import('./ops/research').ResProject, 'title' | 'goal' | 'topic' | 'status' | 'conclusion' | 'projectId'>>) => void
  'res.remove': (id: number) => void
  'res.addQuestion': (id: number, text: string) => number
  'res.answerQuestion': (id: number, answer: string) => void
  'res.questionToTask': (id: number) => number
  'res.addHypothesis': (id: number, text: string) => number
  'res.decide': (id: number, v: '' | 'accepted' | 'rejected' | 'parked', note?: string) => void
  'res.addNote': (id: number, text: string) => void
  'res.del': (kind: 'question' | 'hypothesis' | 'source' | 'finding' | 'note', id: number) => void
  'res.addSource': (id: number, o: { ref: string; title?: string; authors?: string; publisher?: string; year?: number | null; type?: import('./ops/research').SourceType }) => { id: number; note: string }
  'res.rateSource': (id: number, o: { type?: import('./ops/research').SourceType; score?: number; year?: number | null; authors?: string; title?: string; note?: string }) => void
  'res.addFinding': (id: number, o: { text: string; sourceId?: number | null; basis?: 'quoted' | 'yours'; links?: { hypothesisId: number; stance: import('./ops/research').Stance }[] }) => number
  'res.link': (finding: number, hypothesis: number, stance: import('./ops/research').Stance | null) => void
  'res.accept': (finding: number, yes: boolean) => void
  'res.suggest': (id: number, o: { text: string; sourceId?: number | null }) => { added: number; dropped: number }
  'res.fromReport': (reportId: number) => { id: number; title: string; sources: number }
  'res.candidates': () => { id: number; label: string; detail: string }[]
  'res.addCandidate': (id: number, candidate: number) => number
  'res.remember': (id: number) => string
  'res.export': (id: number, as: 'markdown' | 'bibtex' | 'references') => string
  'sec.overview': () => SysAny
  'sec.check': (only?: string[]) => { ran: number; failed: number }
  'sec.accounts': () => SysAny[]
  'sec.addAccount': (o: { provider: string; name?: string; ident?: string }) => number
  'sec.removeAccount': (id: number) => void
  'sec.answer': (id: number, c: import('./security').CheckId, ok: boolean | null) => void
  'sec.credentials': () => SysAny
  'sec.addEmail': (email: string) => number
  'sec.removeEmail': (id: number) => void
  'sec.checkPassword': (p: string) => { leaks: number | null; advice: import('./security').PasswordAdvice; error: string | null }
  'sec.decide': (id: number, status: 'open' | 'fixed' | 'ignored') => void
  'sec.removeFolder': (id: number) => void
  'sec.saveRotation': (o: { label: string; changedAt?: number; everyDays: number }) => void
  'sec.removeRotation': (id: number) => void
  'sec.devices': () => SysAny
  'sec.trust': (key: string, ok: boolean) => void
  'sec.permissions': () => SysAny
  'sec.review': (kind: string, key: string, ok: boolean) => void
  'sec.network': () => SysAny
  'sec.threats': () => SysAny
  'sec.incidents': () => SysAny[]
  'sec.case': (id: number) => SysAny
  'sec.investigate': (id: number) => SysAny
  'sec.stepDone': (id: number, step: string, done: boolean) => void
  'sec.incidentReport': (id: number) => { title: string; body: string }
  'sec.report': (kind: 'daily' | 'weekly') => { title: string; body: string }
  'sec.reports': () => SysAny[]
  'sec.actions': () => SysAny[]
  'sec.propose': (kind: 'reset-permission' | 'disable-startup' | 'revoke-session' | 'revoke-device' | 'signout-others' | 'gitignore', target: string, incidentId?: number | null) => number
  'sec.approve': (id: number, confirmed: boolean) => string
  'sec.decline': (id: number) => void
  'sec.graph': () => { nodes: import('./security').GNode[]; edges: import('./security').GEdge[] }
  'sec.explain': (a: string, b: string) => string[] | null
  'sec.settings': () => import('./security').SecSettings
  'sec.setSettings': (p: Partial<import('./security').SecSettings>) => import('./security').SecSettings
  'sec.audit': () => SysAny
  'sec.open': (url: string) => void
  /** Opens the folder picker; the path argument works only in isolated test profiles. */
  'sec.addFolder': (path?: string) => number | null
  'sysi.status': () => SysAny
  'sysi.setSettings': (p: { background?: boolean; checkEveryMin?: number; notify?: boolean }) => SysAny
  'sysi.health': () => SysAny
  'sysi.processes': () => SysAny[]
  'sysi.process': (pid: number) => SysAny
  'sysi.explain': (pid: number) => string
  'sysi.thermal': () => SysAny
  'sysi.battery': () => SysAny
  'sysi.miners': () => { assessments: import('./sysintel').Assessment[]; scanned: number; note: string }
  'sysi.security': (deep?: boolean) => SysAny
  'sysi.startup': () => SysAny
  'sysi.loginItems': () => { names: string[]; restricted: boolean }
  'sysi.network': () => SysAny
  'sysi.recommendations': () => SysAny
  'sysi.caches': () => { path: string; bytes: number }[]
  'sysi.updates': () => { updates: string[]; raw: string }
  'sysi.history': (sinceMs: number) => SysAny[]
  'sysi.reports': () => SysAny[]
  'sysi.findings': (status?: string) => SysAny[]
  'sysi.setFinding': (id: number, status: 'open' | 'dismissed' | 'resolved') => void
  'sysi.audit': () => SysAny[]
  'sysi.terminate': (pid: number, confirmed: boolean, force?: boolean) => string
  'sysi.quit': (name: string, confirmed: boolean) => string
  'sysi.disableStartup': (plist: string, confirmed: boolean) => string
  'sysi.quarantineFile': (path: string, confirmed: boolean) => string
  'sysi.quarantine': () => SysAny[]
  'sysi.restore': (id: number, confirmed: boolean) => string
  'sysi.trashCaches': (paths: string[], confirmed: boolean) => string
  'sysi.check': () => { checked: number; flagged: number }
  // ---- Development Centre (Mac only)
  'dev.projects': () => import('./devcentre').DevProject[]
  'dev.open': (path?: string | null) => import('./devcentre').DevProject | null
  'dev.createProject': (name: string) => import('./devcentre').DevProject | null
  'dev.clone': (url: string) => import('./devcentre').DevProject | null
  'dev.forget': (root: string) => void
  'dev.ls': (root: string, path?: string) => import('./devcentre').DevEntry[]
  'dev.read': (root: string, path: string) => import('./devcentre').DevFile
  'dev.write': (root: string, path: string, text: string, mtime: number | null, force?: boolean) => { ok: true; mtime: number } | { ok: false; conflict: string }
  'dev.newEntry': (root: string, path: string, kind: 'file' | 'folder') => string
  'dev.move': (root: string, from: string, to: string) => string
  'dev.trash': (root: string, path: string) => void
  'dev.reveal': (root: string, path: string) => void
  'dev.search': (root: string, query: string, o?: { regex?: boolean; caseSensitive?: boolean; wholeWord?: boolean }) => import('./devcentre').DevSearchHit[]
  'dev.files': (root: string) => string[]
  'dev.term.create': (root: string, cols?: number, rows?: number, cwd?: string) => import('./devcentre').DevTerminal
  'dev.term.write': (id: number, data: string) => void
  'dev.term.resize': (id: number, cols: number, rows: number) => void
  'dev.term.interrupt': (id: number) => void
  'dev.term.close': (id: number) => void
  'dev.term.list': (root?: string) => import('./devcentre').DevTerminal[]
  'dev.term.snapshot': (id: number) => string
  'dev.git.status': (root: string) => import('./devcentre').GitStatus
  'dev.git.stage': (root: string, paths: string[]) => void
  'dev.git.unstage': (root: string, paths: string[]) => void
  'dev.git.discard': (root: string, paths: string[], confirmed: boolean) => void
  'dev.git.commit': (root: string, message: string, o?: { amend?: boolean; all?: boolean }) => string
  'dev.git.branches': (root: string) => import('./devcentre').GitBranch[]
  'dev.git.checkout': (root: string, name: string, create?: boolean) => void
  'dev.git.merge': (root: string, name: string) => { ok: boolean; conflicts: string[]; message: string }
  'dev.git.abortMerge': (root: string) => void
  'dev.git.log': (root: string, path?: string) => import('./devcentre').GitCommit[]
  'dev.git.show': (root: string, hash: string) => string
  'dev.git.versions': (root: string, path: string, staged: boolean) => { original: string; modified: string }
  'dev.git.pull': (root: string) => string
  'dev.git.fetch': (root: string) => string
  'dev.git.push': (root: string, confirmed: boolean) => string
  'dev.git.review': (root: string) => import('./devcentre').GitReview
  'dev.agent.install': (refresh?: boolean) => import('./devcentre').ClaudeInstall
  'dev.agent.list': (root?: string) => import('./devcentre').AgentSession[]
  'dev.agent.get': (key: string) => import('./devcentre').AgentSession | null
  'dev.agent.send': (key: string, root: string, role: import('./devcentre').AgentRole, mode: import('./devcentre').AgentMode, prompt: string) => void
  'dev.agent.answer': (key: string, itemId: string, allow: boolean) => void
  'dev.agent.interrupt': (key: string) => void
  'dev.agent.stop': (key: string) => void
  'dev.agent.reset': (key: string) => void
  'dev.agent.setMode': (key: string, mode: import('./devcentre').AgentMode) => void
  'dev.task.list': (root: string) => import('./devcentre').DevTask[]
  'dev.task.create': (root: string, objective: string, mode: import('./devcentre').AgentMode) => import('./devcentre').DevTask
  'dev.task.approve': (id: number, plan?: string) => void
  'dev.task.pause': (id: number) => void
  'dev.task.resume': (id: number) => void
  'dev.task.cancel': (id: number) => void
  'dev.task.session': (id: number, stage: 'plan' | 'impl' | 'review') => import('./devcentre').AgentSession | null
  'dev.lsp.servers': (root?: string) => import('./devcentre').LspServerInfo[]
  'dev.lsp.open': (root: string, path: string, lang: string, text: string) => { server: string; triggers: string[] } | null
  'dev.lsp.change': (root: string, path: string, lang: string, text: string) => void
  'dev.lsp.saved': (root: string, path: string, lang: string) => void
  'dev.lsp.close': (root: string, path: string, lang: string) => void
  'dev.lsp.request': (root: string, path: string, lang: string, method: string, params: Record<string, unknown>) => unknown
  'dev.diag.tools': (root: string) => { id: string; label: string }[]
  'dev.diag.run': (root: string, toolId: string) => { problems: import('./devcentre').DevProblem[]; ms: number; code: number | null }
  'dev.test.target': (root: string) => import('./devcentre').TestTarget | null
  'dev.test.run': (root: string, file?: string, name?: string) => import('./devcentre').TestRun
  'dev.test.cancel': (root: string) => void
  'dev.test.history': (root: string) => Omit<import('./devcentre').TestRun, 'output'>[]
  'dev.test.output': (id: number) => string
  'dev.debug.start': (root: string, program: string, args: string[], breakpoints: Record<string, number[]>) => import('./devcentre').DebugState
  'dev.debug.control': (id: number, action: 'continue' | 'pause' | 'stepOver' | 'stepInto' | 'stepOut') => void
  'dev.debug.breakpoints': (id: number, path: string, lines: number[]) => void
  'dev.debug.variables': (id: number, ref: string) => import('./devcentre').DebugVar[]
  'dev.debug.scopes': (id: number, frameId: string) => { name: string; ref: string }[]
  'dev.debug.evaluate': (id: number, expr: string, frameId?: string) => import('./devcentre').DebugVar
  'dev.debug.stop': (id: number) => void
  'dev.intel': (root: string) => { engId: number | null; name: string; summary: import('./engineering/types').RepoSummary | null; analyzedAt: string | null; indexing: boolean; git: boolean }
  'dev.intel.index': (root: string) => void
  'dev.intel.ask': (root: string, question: string) => string
  'dev.intel.impact': (root: string, paths: string[]) => { direct: string[]; transitive: string[]; tests: string[] }
  'dev.remember': (root: string, text: string) => void
  'dev.perf': () => import('./devcentre').DevPerf
  'dev.running': () => { tools: string[] }
  'app.openPrivacy': (pane: 'microphone' | 'calendars' | 'reminders' | 'automation' | 'screen' | 'camera') => void
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type SysAny = any

export type RpcMethod = keyof Rpc

/** Test-profile-only methods (isolated checks); refused by a normal JARVIS. */
export const TEST_ONLY_RPC: RpcMethod[] = ['web.debugTool', 'web.debugToolResult', 'web.debugCrash']

export const RPC_METHODS: RpcMethod[] = [
  'performance.overview', 'performance.views', 'performance.view', 'performance.categories', 'performance.addCategory', 'performance.createGoal', 'performance.updateGoal', 'performance.setStatus', 'performance.duplicateGoal',
  'performance.addMilestone', 'performance.updateMilestone', 'performance.deleteMilestone', 'performance.createTask', 'performance.linkTask', 'performance.unlinkTask', 'performance.updateTask', 'performance.dependencies', 'performance.addDependency', 'performance.removeDependency',
  'performance.habits', 'performance.addHabit', 'performance.setHabitState', 'performance.checkHabit', 'performance.timer', 'performance.startTimer', 'performance.stopTimer', 'performance.timeEntries', 'performance.addTime', 'performance.editTime', 'performance.deleteTime',
  'performance.coach', 'performance.recommendations', 'performance.decide', 'performance.reports', 'performance.generateReport', 'performance.exportReport', 'performance.freeSlots', 'performance.proposeBlock', 'performance.forecast', 'performance.forecastInput', 'performance.forecastLog', 'performance.simulate', 'performance.accuracy', 'performance.estimateHistory', 'performance.explainForecast', 'performance.setAvailability',
  'eng.projects', 'eng.connect', 'eng.pickRepo', 'eng.disconnect', 'eng.setWatching', 'eng.tree', 'eng.file', 'eng.source', 'eng.impact', 'eng.search', 'eng.answer', 'eng.tasks', 'eng.task', 'eng.events', 'eng.createTask', 'eng.cancel', 'eng.diff', 'eng.bugs', 'eng.updateBug', 'eng.agents', 'strat.opportunities', 'strat.opportunity', 'strat.setStatus', 'strat.research', 'strat.aiReport', 'strat.toProject', 'strat.compare', 'strat.scans', 'strat.scan', 'strat.config', 'strat.setConfig', 'strat.sources', 'strat.setSource', 'strat.agents', 'auto.audit', 'auto.rules', 'auto.saveRule', 'auto.deleteRule', 'auto.runRule', 'auto.ruleRuns', 'auto.assess',
  'looks.dashboard', 'looks.setProfile', 'looks.addImage', 'looks.images', 'looks.imageData', 'looks.keepImage', 'looks.deleteImage', 'looks.deleteAllPhotos', 'looks.liveCheck', 'looks.faceShape', 'looks.keepFaceShape', 'looks.cloudAnalysis', 'looks.preview', 'looks.consents', 'looks.grantConsent', 'looks.revokeConsent', 'looks.analyses', 'looks.deleteAnalysis', 'looks.recommendations', 'looks.saveHairstyle', 'looks.deleteHairstyle', 'looks.routines', 'looks.createRoutine', 'looks.completeRoutine', 'looks.archiveRoutine', 'looks.wardrobe', 'looks.addWardrobeItem', 'looks.updateWardrobeItem', 'looks.deleteWardrobeItem', 'looks.checkCombination', 'looks.outfitIdeas', 'looks.outfits', 'looks.saveOutfit', 'looks.deleteOutfit', 'looks.products', 'looks.saveProduct', 'looks.deleteProduct', 'looks.analyzeText', 'looks.readLabel', 'looks.researchProduct', 'looks.preferences', 'looks.rememberPreference', 'looks.forgetPreference', 'looks.report',
  'web.state', 'web.run', 'web.task', 'web.waitTask', 'web.events', 'web.stop', 'web.stopAll', 'web.createSession', 'web.renameSession', 'web.restoreSession', 'web.closeSession', 'web.deleteSession', 'web.authorizeSession', 'web.focus', 'web.control', 'web.pause', 'web.restart', 'web.popOut', 'web.display', 'web.navigate', 'web.tab', 'web.shot', 'web.export', 'web.audit', 'web.monitors', 'web.addMonitor', 'web.updateMonitor', 'web.removeMonitor', 'web.checkMonitor', 'web.changes', 'web.markChangesRead', 'web.debugCrash', 'web.input', 'web.debugTool', 'web.debugToolResult',
  'tools.dashboard', 'tools.setFavorite', 'tools.projects', 'tools.project', 'tools.createProject', 'tools.saveProject', 'tools.versions', 'tools.restoreVersion', 'tools.duplicateProject', 'tools.archiveProject', 'tools.deleteProject', 'tools.event', 'tools.setContext', 'tools.generate', 'tools.assist', 'tools.assets', 'tools.assetData', 'tools.deleteAsset', 'tools.importAsset', 'tools.addAssetBytes', 'tools.saveExport', 'tools.openProjectFile', 'tools.sendToVideo',
  'science.overview', 'science.settings', 'science.setSettings', 'science.runNow', 'science.candidates', 'science.candidate', 'science.report', 'science.run', 'science.runs', 'science.datasets', 'science.search', 'science.document', 'science.tasks', 'science.retryTask', 'science.events', 'science.investigate', 'science.reset',
  'chess.overview', 'chess.summary', 'chess.profile', 'chess.setPrefs', 'chess.weaknesses', 'chess.dismissWeakness', 'chess.memories', 'chess.engineStatus', 'chess.engineDetect', 'chess.engineInspect', 'chess.engineBrowse', 'chess.engineConnect', 'chess.engineDisconnect', 'chess.engineTest', 'chess.engineConfigure', 'chess.engineStrengths', 'chess.engineAnalyse', 'chess.engineMove', 'chess.hint', 'chess.assessmentStart', 'chess.assessmentCurrent', 'chess.assessmentAnswer', 'chess.lessons', 'chess.lesson', 'chess.lessonStart', 'chess.lessonCheck', 'chess.lessonQuiz', 'chess.lessonPlay', 'chess.lessonAdvance', 'chess.puzzleSets', 'chess.puzzleNext', 'chess.puzzleMove', 'chess.puzzleHint', 'chess.puzzleGiveUp', 'chess.practiceKinds', 'chess.practiceNext', 'chess.practiceAnswer', 'chess.saveGame', 'chess.importPgn', 'chess.games', 'chess.game', 'chess.deleteGame', 'chess.setGameColor', 'chess.analyseGame', 'chess.cancelAnalysis', 'chess.openingCourses', 'chess.explorer', 'chess.searchOpenings', 'chess.openingStudy', 'chess.openingQuiz', 'chess.openingQuizAnswer', 'chess.repertoire', 'chess.saveRepertoire', 'chess.deleteRepertoire', 'chess.drillResult', 'chess.librarySearch', 'chess.librarySave', 'chess.libraryDelete', 'chess.tutorAsk', 'chess.dailyPlan', 'chess.stats', 'chess.goals', 'chess.createGoal', 'chess.setTracking', 'chess.targetedLesson', 'chess.resetAll',
  'nt.overview', 'nt.search', 'nt.page', 'nt.databases', 'nt.entries', 'nt.ask', 'nt.connections', 'nt.sync', 'nt.diagnose', 'nt.setSettings', 'nt.memoryIdeas', 'nt.remember',
  'fi.dashboard', 'fi.search', 'fi.insight', 'fi.ask', 'fi.compare', 'fi.aiReport', 'fi.aiInfo', 'fi.duplicates', 'fi.dismissDup', 'fi.planTrash', 'fi.planGroup', 'fi.planOrganize', 'fi.planFinding', 'fi.unneeded', 'fi.clusters', 'fi.map', 'fi.problems', 'fi.folders', 'fi.addFolder', 'fi.setFolder', 'fi.settings', 'fi.setSettings', 'fi.index', 'fi.pause', 'fi.audit', 'fi.open', 'fi.reveal', 'fi.remember', 'fi.archive', 'fi.watch',
  'documents.folders', 'documents.addFolder', 'documents.removeFolder', 'documents.setWatch', 'documents.plan', 'documents.organize', 'documents.execute', 'documents.editOp', 'documents.discard', 'documents.undo',
  'documents.batches', 'documents.batch', 'documents.findings', 'documents.monitor', 'documents.resolve', 'documents.prefs', 'documents.setPref', 'documents.deletePref', 'documents.resetPrefs', 'documents.reveal',
  'studio.list', 'studio.get', 'studio.create', 'studio.save', 'studio.versions', 'studio.snapshot', 'studio.restoreVersion', 'studio.duplicate', 'studio.setArchived', 'studio.trash', 'studio.restore', 'studio.purge',
  'studio.approvals', 'studio.decide', 'studio.develop', 'studio.writeScript', 'studio.buildStoryboard', 'studio.enhance', 'studio.audioPlan', 'studio.rememberPreference',
  'studio.assets', 'studio.link', 'studio.unlink', 'studio.importFiles', 'studio.importPaths', 'studio.saveRecording', 'studio.providers', 'studio.voices', 'studio.spend',
  'studio.generate', 'studio.jobs', 'studio.cancelJob', 'studio.check', 'studio.render', 'studio.peaks', 'studio.append', 'studio.overview',
  'archive.query', 'archive.get', 'archive.stats', 'archive.recent', 'archive.pickFiles', 'archive.import', 'archive.update', 'archive.bulk', 'archive.trash', 'archive.restore', 'archive.purge', 'archive.emptyTrash',
  'archive.collections', 'archive.saveCollection', 'archive.deleteCollection', 'archive.addToCollection', 'archive.removeFromCollection', 'archive.folders', 'archive.addFolder', 'archive.setFolderAuto', 'archive.removeFolder', 'archive.scanFolder',
  'archive.reanalyse', 'archive.describe', 'archive.reveal', 'archive.openOriginal', 'archive.export', 'archive.remember', 'archive.saveSnapshot',
  'settings.get', 'settings.update', 'secrets.status', 'secrets.set', 'secrets.clear', 'provider.status', 'provider.test', 'provider.models',
  'chat.send', 'chat.regenerate', 'chat.cancel', 'chat.history', 'chat.new', 'chat.conversations', 'chat.deleteConversation', 'chat.renameConversation', 'approval.respond', 'approval.pending',
  'memory.list', 'memory.search', 'memory.add', 'memory.update', 'memory.delete', 'memory.stats', 'memory.pending', 'memory.approve', 'memory.timeline', 'memory.history', 'memory.universe', 'memory.episodes', 'memory.engine',
  'command.overview', 'command.seen', 'command.recommendation', 'command.complete', 'command.postpone', 'command.setLevel', 'command.addTask', 'command.addProject', 'command.note',
  'tasks.list', 'tasks.add', 'tasks.update', 'tasks.complete', 'tasks.delete', 'tasks.search', 'tasks.lists',
  'notes.list', 'notes.search', 'notes.add', 'notes.update', 'notes.delete', 'notes.categories',
  'activity.list', 'tools.list', 'google.status', 'google.setClient', 'google.connect', 'google.cancel', 'google.disconnect', 'mail.overview', 'mail.priority', 'mail.search', 'mail.message', 'mail.thread', 'mail.drafts', 'mail.createDraft', 'mail.updateDraft', 'mail.deleteDraft', 'mail.sendDraft', 'diagnostics.run', 'diagnostics.last', 'diagnostics.recordPlayback', 'briefing.get', 'intel.run', 'intel.list', 'intel.delete', 'intel.cancel', 'intel.toNote',
  'account.status', 'account.signIn', 'account.signUp', 'account.resetPassword', 'account.signOut', 'account.resolveChoice', 'account.syncNow', 'account.details', 'account.updateProfile', 'account.changePassword', 'account.changeEmail', 'account.revokeSession', 'account.revokeDevice', 'account.signOutOthers', 'account.deleteAccount', 'billing.status', 'billing.checkout', 'billing.portal',
  'timeline.list', 'chat.bookmark', 'profile.get', 'profile.reset', 'graph.get', 'projects.overview',
  'vision.status', 'vision.requestPermission', 'vision.ask', 'vision.session', 'vision.frame', 'vision.saveSnapshot',
  'browser.state', 'browser.setMode', 'browser.pause',
  'library.status', 'library.reindex', 'library.search', 'library.duplicates', 'library.open', 'library.reveal',
  'projects.list', 'projects.add', 'projects.update', 'projects.delete', 'notifications.list', 'notifications.markRead', 'notifications.delete',
  'system.snapshot', 'system.detail', 'system.history', 'system.refresh', 'system.monitorFocus', 'finance.overview', 'finance.portfolio', 'finance.report', 'finance.accounts', 'finance.createAccount', 'finance.updateAccount', 'finance.setBalance', 'finance.deleteAccount', 'finance.categories', 'finance.createCategory', 'finance.transactions', 'finance.addTransaction', 'finance.updateTransaction', 'finance.deleteTransaction', 'finance.stageImport', 'finance.importPreview', 'finance.setImportRow', 'finance.commitImport', 'finance.discardImport', 'finance.budget', 'finance.setBudgetLine', 'finance.copyBudget', 'finance.saveGoal', 'finance.deleteGoal', 'finance.setRecurring', 'finance.holdings', 'finance.saveHolding', 'finance.deleteHolding', 'finance.addQuote', 'finance.setRate', 'tickr.status', 'tickr.connect', 'tickr.connectAlphaVantage', 'tickr.checkListings', 'tickr.listingIssues', 'tickr.confirmListing', 'tickr.refresh', 'tickr.search', 'tickr.quote', 'tickr.history', 'tickr.company', 'tickr.recommendation', 'tickr.recommendations', 'tickr.evaluateAll', 'tickr.intel', 'tickr.trades', 'tickr.recordTrade', 'tickr.undoTrade', 'tickr.previewHoldings', 'tickr.commitHoldings', 'tickr.watchlist', 'tickr.watch', 'tickr.unwatch', 'tickr.news', 'tickr.alertLog', 'tickr.brief', 'tickr.moveListing', 'paper.manualEntry', 'paper.manualExit', 'tickr.alerts', 'tickr.setAlerts', 'contacts.list', 'contacts.get', 'contacts.create', 'contacts.update', 'contacts.delete', 'contacts.addInteraction', 'contacts.updateInteraction', 'contacts.deleteInteraction', 'contacts.dashboard', 'contacts.categories', 'contacts.addCategory', 'contacts.tags', 'contacts.export', 'contacts.importPreview', 'contacts.importCommit', 'contacts.summarize', 'contacts.extract', 'contacts.ask', 'contacts.toCalendar', 'contacts.toReminders', 'tickr3.command', 'tickr3.aiBrief', 'tickr3.profile', 'tickr3.bars', 'tickr3.sentiment', 'tickr3.portfolio', 'tickr3.analyseAll', 'tickr3.markets', 'tickr3.discover', 'tickr3.research', 'tickr3.researchHistory', 'tickr3.researchGet', 'tickr3.performance', 'tickr3.resolveCalls', 'tickr3.lists', 'tickr3.createList', 'tickr3.renameList', 'tickr3.deleteList', 'tickr3.setMember', 'tickr3.watchRows', 'tickr3.scan', 'tickr3.health', 'tickr3.setFallback', 'tickr3.fallback', 'tickr4.resolve', 'tickr4.listingFixes', 'tickr4.applyListingFixes', 'tickr4.health', 'tickr4.refreshListing', 'tickr4.signals', 'tickr4.holdingEvents', 'tickr4.stage', 'finance.audit', 'finance.export', 'jobs.list', 'jobs.get', 'jobs.timeline', 'jobs.status', 'branches.list', 'branches.detail', 'systems.list', 'brain.plan', 'sii.overview', 'sii.updateSettings', 'sii.capabilities', 'sii.capabilityHistory', 'sii.assess', 'sii.analyze', 'sii.monitor', 'sii.proposals', 'sii.trace', 'sii.propose', 'sii.submit', 'sii.reject', 'sii.archive', 'sii.reopen', 'sii.approvals', 'sii.decide', 'sii.experiments', 'sii.startExperiment', 'sii.models', 'sii.deploy', 'sii.verify', 'sii.requestRollback', 'sii.devTasks', 'sii.metrics', 'sii.metricKeys', 'sii.llm', 'sii.research', 'sii.discoveries', 'sii.discoveryStatus', 'sii.proposeFromDiscovery', 'sii.history', 'sii.audit', 'sii.repoProjects', 'sii.export', 'kg.status', 'kg.slice', 'kg.node', 'kg.expand', 'kg.search', 'kg.ask', 'kg.timeline', 'kg.discoveries', 'kg.resolve', 'kg.confirm', 'kg.reject', 'kg.rejectEdge', 'kg.unmerge', 'kg.link', 'kg.maintain', 'kg.setNotion', 'kg.syncNotion', 'hockey.dashboard', 'hockey.search', 'hockey.player', 'hockey.team', 'hockey.standings', 'hockey.prospects', 'hockey.draft', 'hockey.draftClass', 'hockey.compare', 'hockey.trade', 'hockey.analytics', 'hockey.history', 'hockey.tactics', 'hockey.research', 'hockey.cycle', 'hockey.follow', 'hockey.addNote', 'hockey.addContract', 'hockey.scoutingSummary', 'hockey.me', 'hockey.saveMe', 'hockey.addGame', 'hockey.deleteGame', 'hockey.addGoal', 'hockey.setGoal', 'hockey.addLog', 'hockey.analyzeFootage', 'hockey.staff', 'hockey.availability', 'hockey.xgar', 'arc.overview', 'arc.search', 'arc.ask', 'arc.timeline', 'arc.record', 'arc.health', 'arc.recovery', 'arc.restore', 'arc.purge', 'arc.retention', 'arc.backup', 'arc.verify', 'devusage.data', 'devusage.enter', 'devusage.installStatusline', 'comms.status', 'comms.setSettings', 'comms.calls', 'comms.call', 'comms.refreshCall', 'comms.placeCall', 'comms.stopCall', 'comms.iphoneCall', 'comms.voices', 'comms.conversations', 'comms.enableMessages', 'comms.checkMessages', 'comms.messages', 'comms.sendMessage', 'comms.sent', 'comms.openPrivacy', 'sonic.overview', 'sonic.projects', 'sonic.project', 'sonic.createProject', 'sonic.updateProject', 'sonic.deleteProject', 'sonic.import', 'sonic.importFile', 'sonic.asset', 'sonic.analyze', 'sonic.setLicence', 'sonic.deleteAsset', 'sonic.compose', 'sonic.composition', 'sonic.compositions', 'sonic.edit', 'sonic.undo', 'sonic.redo', 'sonic.revisions', 'sonic.restore', 'sonic.saveVersion', 'sonic.render', 'sonic.compare', 'sonic.saveMidi', 'sonic.export', 'sonic.reveal', 'sonic.jobs', 'sonic.job', 'sonic.cancel', 'sonic.experiment', 'sonic.models', 'sonic.testModel', 'sonic.setModelEnabled', 'sonic.generate', 'sonic.find', 'sonic.theory', 'hockey.goalies', 'hockey.goalie', 'hockey.dna', 'hockey.comparables', 'hockey.translationTable', 'hockey.translate', 'hockey.regression', 'hockey.lines', 'hockey.chemistry', 'hockey.shotMap', 'hockey.agingCurve', 'hockey.draftHistory', 'hockey.draftClassReview', 'hockey.leaders', 'hockey.discoveries', 'hockey.discoveryStatus', 'hockey.investigate', 'hockey.runDiscovery', 'hockey.quality', 'hockey.scanQuality', 'hockey.news', 'hockey.syncNews', 'hockey.injuries', 'hockey.briefing', 'hockey.briefingPrefs', 'hockey.teammates', 'hockey.connection', 'hockey.clubAlumni', 'hockey.world', 'hockey.country', 'hockey.gamePrep', 'hockey.coachingStaff', 'hockey.postGame', 'hockey.recentGames', 'hockey.debateQuestions', 'hockey.startDebate', 'hockey.debates', 'hockey.debate', 'hockey.franchise', 'hockey.capSheet', 'hockey.setCap', 'hockey.teamPredictions', 'hockey.university', 'hockey.lesson', 'hockey.submitQuiz', 'hockey.personalProgress', 'hockey.teamCompare', 'hockey.leagues', 'hockey.league', 'hockey.leagueTeam', 'hockey.leaguePlayer', 'hockey.addLeague', 'hockey.updateLeague', 'hockey.setLeagueKey', 'hockey.syncLeague', 'hockey.directory', 'hockey.nationalities', 'hockey.profile', 'hockey.searchAll', 'hockey.games', 'hockey.watchlists', 'hockey.createWatchlist', 'hockey.renameWatchlist', 'hockey.deleteWatchlist', 'hockey.watch', 'hockey.updateWatch', 'hockey.unwatch', 'hockey.watchHistory', 'hockey.alerts', 'hockey.monitor', 'hockey.scout', 'hockey.scoutRuns', 'hockey.scoutRun', 'hockey.predictions', 'hockey.predictionPerformance', 'hockey.resolvePredictions', 'hockey.videos', 'hockey.video', 'hockey.uploadVideo', 'hockey.updateVideo', 'hockey.reprocessVideo', 'hockey.deleteVideo', 'hockey.claimTrack', 'hockey.assetCredits', 'paper.overview', 'paper.performance', 'paper.journal', 'paper.detail', 'paper.replay', 'paper.strategies', 'paper.promote', 'paper.reject', 'paper.settings', 'paper.setSettings', 'paper.reset', 'paper.cycle', 'paper.export', 'paper.accounts', 'tickr.logos', 'wf.overview', 'wf.department', 'wf.agents', 'wf.agent', 'wf.updateAgent', 'wf.createAgent', 'wf.agentLifecycle', 'wf.saveDepartment', 'wf.missions', 'wf.mission', 'wf.createMission', 'wf.createGroup', 'wf.parallel', 'wf.taskLog', 'wf.missionControl', 'wf.updateMission', 'wf.updateTask', 'wf.addTask', 'wf.approvals', 'wf.decide', 'wf.cancelApproval', 'wf.collaboration', 'wf.performance', 'wf.analyze', 'wf.settings', 'wf.updateSettings', 'wf.schedules', 'wf.saveSchedule', 'wf.deleteSchedule', 'wf.memory', 'wf.correctMemory', 'wf.history', 'wf.rollback', 'wf.tools', 'wf.events', 'wf.models', 'hd.profile', 'hd.saveProfile', 'hd.domains', 'hd.addDomain', 'hd.setDomainActive', 'hd.deleteDomain', 'hd.skills', 'hd.addSkill', 'hd.updateSkill', 'hd.deleteSkill', 'hd.assessments', 'hd.assess', 'hd.exercises', 'hd.addExercise', 'hd.suggestExercise', 'hd.submitExercise', 'hd.evaluateExercise', 'hd.goals', 'hd.createGoal', 'hd.linkGoal', 'hd.suggestMilestones', 'hd.plans', 'hd.createPlan', 'hd.setStep', 'hd.adaptPlan', 'hd.archivePlan', 'hd.insights', 'hd.generateInsights', 'hd.setInsight', 'hd.reviews', 'hd.weeklyReview', 'hd.export', 'hd.deleteAll', 'video.list', 'video.detail', 'video.apply', 'video.ask', 'video.watch', 'video.delete', 'video.downloader', 'plugins.list', 'plugins.get', 'plugins.configure', 'plugins.connect', 'plugins.cancel', 'plugins.disconnect', 'plugins.test', 'plugins.sync', 'jobs.approve', 'jobs.cancel', 'jobs.runNow', 'visual.session', 'visual.create', 'visual.command', 'visual.closeCompare', 'visual.close', 'visual.save', 'visual.lessons', 'visual.history', 'visual.open', 'visual.duplicate', 'visual.delete', 'companion.state', 'companion.drag', 'companion.expand', 'companion.visible', 'companion.moveToDisplay', 'companion.suggestion', 'companion.dismissSuggestion', 'companion.level', 'companion.action', 'companion.menu', 'appearance.env', 'system.mac', 'system.permissions', 'system.requestPermission', 'system.openSettings', 'system.control', 'system.focusShortcuts', 'weather.current', 'weather.places', 'mac.status', 'mac.view', 'mirror.at', 'weather.suggest', 'weather.geocode', 'news.headlines', 'calendar.upcoming', 'reminders.list',
  'integrations.status', 'integrations.requestCalendarAccess',
  'voice.start', 'voice.stop', 'voice.audio', 'voice.pushToTalk', 'voice.stopSpeaking', 'voice.speak', 'voice.voices', 'voice.engine', 'voice.installEngine', 'voice.testEngine', 'voice.pronunciations', 'voice.addPronunciation', 'voice.removePronunciation', 'voice.previewPronunciation', 'voice.playback', 'voice.status', 'voice.micPermission', 'voice.transcribe', 'voice.services', 'voice.testTts', 'voice.testStt', 'app.pickFolder', 'app.pickFile', 'app.exportPdf', 'app.openExternal', 'app.info', 'app.update', 'app.openPrivacy',
  'wsim.status', 'wsim.refresh', 'wsim.map', 'wsim.country', 'wsim.countries', 'wsim.presets', 'wsim.run', 'wsim.plan', 'wsim.list', 'wsim.get', 'wsim.delete', 'wsim.notes', 'wsim.compare', 'wsim.implications', 'wsim.explain',
  'wlab.defaults', 'wlab.trade', 'wlab.flows', 'wlab.supply', 'wlab.power', 'wlab.futures', 'wlab.history', 'wlab.historyYear', 'wlab.timeline', 'wlab.worlds', 'wlab.world', 'wlab.saveWorld', 'wlab.deleteWorld', 'wlab.runWorld', 'wlab.projects', 'wlab.saveProject', 'wlab.deleteProject', 'wlab.update', 'wlab.duplicate', 'wlab.runs', 'wlab.analyse', 'wlab.suggest', 'wlab.command', 'wlab.report', 'wlab.export',
  'lab.overview', 'lab.feed', 'lab.detail', 'lab.setStage', 'lab.acceptRecommendation', 'lab.save', 'lab.compare', 'lab.habitability', 'lab.weights', 'lab.setWeights', 'lab.missions', 'lab.templates', 'lab.suggest', 'lab.createMission', 'lab.rerunMission', 'lab.deleteMission', 'lab.weekly', 'lab.weeklyArchive', 'lab.report', 'lab.reports', 'lab.reportGet', 'lab.refresh',
  'kg.create', 'kg.update', 'kg.retire', 'kg.merge', 'kg.asOf', 'kg.changes', 'kg.analytics', 'kg.integrity', 'kg.relations', 'kg.sources', 'kg.syncNow',
  // Autonomous Intelligence Centre
  'ic.overview', 'ic.answer', 'ic.retry', 'ic.team', 'ic.tasks', 'ic.agents', 'ic.objectives', 'ic.objective', 'ic.planObjective', 'ic.createObjective', 'ic.startMilestone', 'ic.completeMilestone', 'ic.assign', 'ic.check', 'ic.doneWhen', 'ic.finish', 'ic.helping', 'ic.adjust', 'ic.strategy', 'ic.decision', 'ic.think', 'ic.addDecision', 'ic.editDecision', 'ic.decide', 'ic.dropDecision', 'ic.outcome', 'ic.decisionPlan', 'ic.improve', 'ic.look', 'ic.submitImprovement', 'ic.rejectImprovement', 'ic.pipelines', 'ic.pipeline', 'ic.ask', 'ic.begin', 'ic.stopResearch', 'ic.accept', 'ic.draft', 'ic.conclude', 'ic.remember', 'ic.exportResearch', 'ic.reports', 'ic.report', 'ic.liveReport', 'ic.makeReport', 'ic.diagnostics', 'ic.saveSettings',
  // Operations and the Research Workspace
  'ops.overview', 'ops.timeline', 'ops.events', 'ops.search', 'ops.command', 'ops.confirm', 'ops.commands', 'ops.clearCommands', 'ops.context', 'ops.flows', 'ops.flow', 'ops.checkFlow', 'ops.saveFlow', 'ops.useTemplate', 'ops.enableFlow', 'ops.removeFlow', 'ops.restoreFlow', 'ops.runFlow', 'ops.runs', 'ops.run', 'ops.cancelRun', 'ops.retryRun', 'ops.answer', 'ops.questions', 'ops.flowTools', 'ops.health', 'ops.checkPackages', 'ops.checkProject', 'ops.architecture', 'ops.recommend', 'ops.fault', 'res.list', 'res.get', 'res.create', 'res.update', 'res.remove', 'res.addQuestion', 'res.answerQuestion', 'res.questionToTask', 'res.addHypothesis', 'res.decide', 'res.addNote', 'res.del', 'res.addSource', 'res.rateSource', 'res.addFinding', 'res.link', 'res.accept', 'res.suggest', 'res.fromReport', 'res.candidates', 'res.addCandidate', 'res.remember', 'res.export',
  'sec.overview', 'sec.check', 'sec.accounts', 'sec.addAccount', 'sec.removeAccount', 'sec.answer', 'sec.credentials', 'sec.addEmail', 'sec.removeEmail', 'sec.checkPassword', 'sec.decide', 'sec.removeFolder', 'sec.saveRotation', 'sec.removeRotation', 'sec.devices', 'sec.trust', 'sec.permissions', 'sec.review', 'sec.network', 'sec.threats', 'sec.incidents', 'sec.case', 'sec.investigate', 'sec.stepDone', 'sec.incidentReport', 'sec.report', 'sec.reports', 'sec.actions', 'sec.propose', 'sec.approve', 'sec.decline', 'sec.graph', 'sec.explain', 'sec.settings', 'sec.setSettings', 'sec.audit', 'sec.open', 'sec.addFolder',
  'anom.predictions', 'anom.process', 'anom.investigate', 'anom.timeline', 'anom.workflows', 'anom.saveWorkflow', 'anom.deleteWorkflow', 'anom.decline', 'anom.learning', 'anom.resetBaseline', 'anom.report', 'anom.storage', 'anom.healthHistory', 'anom.overview', 'anom.scan', 'anom.live', 'anom.list', 'anom.incidents', 'anom.incident', 'anom.ai', 'anom.decide', 'anom.decideIncident', 'anom.preview', 'anom.act', 'anom.map', 'anom.analytics', 'anom.setSettings', 'anom.folders', 'anom.addFolder', 'anom.removeFolder', 'anom.rules', 'anom.saveRule', 'anom.deleteRule', 'anom.learned', 'anom.forget', 'anom.resetBaselines', 'anom.audit',
  'sysi.status', 'sysi.setSettings', 'sysi.health', 'sysi.processes', 'sysi.process', 'sysi.explain', 'sysi.thermal', 'sysi.battery', 'sysi.miners', 'sysi.security', 'sysi.startup', 'sysi.loginItems', 'sysi.network', 'sysi.recommendations', 'sysi.caches', 'sysi.updates', 'sysi.history', 'sysi.reports', 'sysi.findings', 'sysi.setFinding', 'sysi.audit', 'sysi.terminate', 'sysi.quit', 'sysi.disableStartup', 'sysi.quarantineFile', 'sysi.quarantine', 'sysi.restore', 'sysi.trashCaches', 'sysi.check',
  'dev.projects', 'dev.open', 'dev.createProject', 'dev.clone', 'dev.forget', 'dev.ls', 'dev.read', 'dev.write', 'dev.newEntry', 'dev.move', 'dev.trash', 'dev.reveal', 'dev.search', 'dev.files', 'dev.term.create', 'dev.term.write', 'dev.term.resize', 'dev.term.interrupt', 'dev.term.close', 'dev.term.list', 'dev.term.snapshot', 'dev.git.status', 'dev.git.stage', 'dev.git.unstage', 'dev.git.discard', 'dev.git.commit', 'dev.git.branches', 'dev.git.checkout', 'dev.git.merge', 'dev.git.abortMerge', 'dev.git.log', 'dev.git.show', 'dev.git.versions', 'dev.git.pull', 'dev.git.fetch', 'dev.git.push', 'dev.git.review', 'dev.agent.install', 'dev.agent.list', 'dev.agent.get', 'dev.agent.send', 'dev.agent.answer', 'dev.agent.interrupt', 'dev.agent.stop', 'dev.agent.reset', 'dev.agent.setMode', 'dev.task.list', 'dev.task.create', 'dev.task.approve', 'dev.task.pause', 'dev.task.resume', 'dev.task.cancel', 'dev.task.session', 'dev.lsp.servers', 'dev.lsp.open', 'dev.lsp.change', 'dev.lsp.saved', 'dev.lsp.close', 'dev.lsp.request', 'dev.diag.tools', 'dev.diag.run', 'dev.test.target', 'dev.test.run', 'dev.test.cancel', 'dev.test.history', 'dev.test.output', 'dev.debug.start', 'dev.debug.control', 'dev.debug.breakpoints', 'dev.debug.variables', 'dev.debug.scopes', 'dev.debug.evaluate', 'dev.debug.stop', 'dev.intel', 'dev.intel.index', 'dev.intel.ask', 'dev.intel.impact', 'dev.remember', 'dev.perf', 'dev.running'
]

export interface JarvisBridge {
  call<M extends RpcMethod>(method: M, ...args: Parameters<Rpc[M]>): Promise<Awaited<ReturnType<Rpc[M]>>>
  on(listener: (e: MainEvent) => void): () => void
  /** 'web' in the browser build; absent in the Mac app. */
  platform?: 'web'
  /** Absolute path of a file the user dropped onto the window. */
  pathForFile(file: File): string
}
