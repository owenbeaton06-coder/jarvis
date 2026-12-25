// Contract shared by the main process, preload bridge and renderer.

export type ProviderId = 'groq' | 'anthropic' | 'openai' | 'custom'
export type Effort = 'low' | 'medium' | 'high'
export type PermissionMode = 'auto' | 'ask' | 'deny'
export type RiskTier = 'safe' | 'confirm' | 'always-confirm'
export type SecretName = 'groq' | 'anthropic' | 'openai' | 'custom' | 'tavily' | 'elevenlabs' | 'google_client_secret' | 'google_oauth' | 'google_oauth_calendar' | 'account_session' | 'account_device' | 'notion' | 'notion_client_secret' | 'notion_oauth' | 'canva_client_secret' | 'canva_oauth' | 'runway' | 'gemini' | 'nasa_ads' | 'twelvedata' | 'alphavantage' | 'hockeytech' | 'bland' | 'github' | 'hibp'
export type TtsEngine = 'jarvis' | 'macsay' | 'openai' | 'elevenlabs'
export type SttEngine = 'groq' | 'local' | 'openai'
export type WhisperModel = 'base.en' | 'small.en' | 'large-v3-turbo-q5_0'
export type AssistantState = 'idle' | 'listening' | 'processing' | 'speaking' | 'executing' | 'error'
export type OperatingMode = 'standby' | 'voice' | 'intelligence' | 'command' | 'nexus'
export type AnimationIntensity = 'low' | 'medium' | 'high'

export interface Location {
  name: string
  latitude: number
  longitude: number
  timezone: string
}

export interface Settings {
  userName: string
  provider: ProviderId
  anthropicModel: string
  utilityModel: string
  effort: Effort
  groqModel: string
  groqUtilityModel: string
  openaiModel: string
  customBaseUrl: string
  customModel: string
  mode: OperatingMode
  /** Home city: local time, calendar, briefing and the default weather. */
  location: Location | null
  /** Saved weather cities (see savedPlaces, which always includes home). */
  places: Location[]
  voice: {
    tts: TtsEngine
    macVoice: string
    openaiVoice: string
    elevenVoiceId: string
    rate: number // words per minute for macOS say; 175 is natural
    autoSpeak: boolean // master switch: speak replies automatically
    speakResponses: boolean
    wakeWordEnabled: boolean
    wakeThreshold: number // 0..1
    continuous: boolean // keep listening for follow-ups without the wake word
    stt: SttEngine
    whisperModel: WhisperModel
    groqSttModel: string
    micDeviceId: string // '' = system default
    /** JARVIS Voice Engine (the JARVIS Original Voice). */
    engine: { speed: number; pitch: number; volume: number; quality: 'standard' | 'high'; profile: 'conversation' | 'briefing' | 'critical' | 'casual' | 'research'; character: number }
  }
  permissions: Record<string, PermissionMode>
  newsFeeds: string[]
  devEnv: { app: string; path: string }
  allowedFolders: string[]
  appearance: { theme: 'arc' | 'mark' | 'stealth'; accent: 'azure' | 'cyan' | 'amber' | 'crimson' | 'custom'; reduceMotion: boolean; /** Lighter animations: capped frame rate, no glass blur, no looping effects (less CPU/GPU). */ lite?: boolean; intensity: AnimationIntensity; customAccent: string; /** Home-screen design generation (one-time accent move to Holo blue). */ look?: number }
  /** Transparent Mode: how much of the desktop shows through JARVIS. */
  transparency: TransparencySettings
  /** The floating desktop companion (orb + command center). */
  companion: CompanionSettings
  /** Desktop Awareness: what JARVIS may know about what you are doing on the Mac. */
  awareness: AwarenessSettings
  /** How much JARVIS may do on its own in the background. */
  autonomy: import('./jobs').AutonomySettings
  notifications: { taskDue: boolean; lowBattery: boolean; replyWhenHidden: boolean; failedActions: boolean }
  /** JARVIS's personality: humour, sarcasm, formality, initiative, teasing, context, professional mode. */
  personality: import('./personality').PersonalitySettings
  /** Plugins: non-secret configuration (secrets live in the vault). */
  /** ARCHIVE CENTRE: on-device/AI analysis and which branches may read the media library. */
  archive: import('./archive').ArchiveSettings
  /** VIDEO CREATION CENTRE: switched-off providers and spending limits. */
  studio: import('./studio').StudioSettings
  /** Performance Intelligence: notification choices, work window, stalled threshold. */
  performance: import('./performance').PerformanceSettings
  plugins: { canva: { clientId: string; redirect: string }; notion: { clientId: string; redirect: string }; gmailVia: 'mac' | null }
  /** System Intelligence: sampling interval, pause, alert thresholds. */
  monitor: import('./system').MonitorSettings
  memory: { autoExtract: boolean; retentionDays: number; askBeforeSensitive: boolean; /** Knowledge graph: AI extraction calls allowed per 30-minute update (0 = off). */ graphAiCalls: number } // retentionDays 0 = keep conversations forever
  profile: { honorific: string; units: 'metric' | 'imperial'; responseStyle: 'concise' | 'balanced' | 'detailed'; about: string }
  scripts: { name: string; command: string; cwd: string; description: string }[]
  google: { clientId: string }
  /** Where schedule data comes from: Google Calendar when connected (auto), or macOS Calendar. */
  calendarSource: 'auto' | 'google' | 'macos'
  micOnLaunch: boolean
  launchAtLogin: boolean
  hotkey: string // global push-to-talk / summon shortcut (Electron accelerator)
  /** Override for the JARVIS account server ('' = the built-in one). Per device, never synced. */
  account: { serverUrl: string }
  /** What this Mac lets your other signed-in devices do. Per device, set only here, never synced. */
  remote: { access: import('./mobile').MacAccess }
  /** JARVIS Vision (per device): which model sees, and live-narration cadence (0 = off). */
  vision: { model: string; liveSeconds: number }
  /** Browser automation on this Mac (per device; never synced from the website). */
  browser: { mode: BrowserMode; browser: 'safari' }
  /** The morning briefing: when it is prepared and how it reaches you. */
  briefing: { enabled: boolean; time: string; notify: boolean; voice: boolean }
}

export type ProviderState = 'unconfigured' | 'untested' | 'testing' | 'online' | 'error' | 'offline'
export interface ProviderStatus {
  provider: ProviderId
  model: string
  state: ProviderState
  message: string | null // human-readable reason for error/unconfigured
  fix: 'settings' | 'retry' | null
  checkedAt: string | null
  latencyMs: number | null
}

/** Independent status for the voice (TTS) and transcription (STT) services. */
export interface ServiceStatus {
  engine: string // the configured engine id
  label: string // human-readable engine name
  state: ProviderState
  message: string | null
  /** When the configured engine can't be used, the engine actually in use (e.g. on-device). */
  fallback: string | null
  checkedAt: string | null
  latencyMs: number | null
  detail?: string // e.g. remaining API credit
}


export type GoogleService = 'gmail' | 'calendar'
export interface GoogleStatus {
  service: GoogleService
  clientConfigured: boolean
  connected: boolean
  email: string | null
  scopes: string[]
  /** Scopes JARVIS asks for that this grant lacks (the user unticked them on Google's consent screen). */
  missingScopes: string[]
  /** Access token expiry (it is refreshed automatically). */
  accessExpiresAt: string | null
  state: 'unconfigured' | 'disconnected' | 'connecting' | 'connected' | 'error'
  message: string | null
}

export interface MailAttachment {
  filename: string
  mimeType: string
  size: number
}

export interface MailHeader {
  id: string
  threadId: string
  from: string
  fromEmail: string
  to: string
  subject: string
  date: string // ISO
  snippet: string
  unread: boolean
  important: boolean
  starred: boolean
  hasAttachments: boolean
  labels: string[]
}

/** An inbox message with a locally computed priority and the reasons for it. */
export interface PriorityMail extends MailHeader {
  score: number
  level: 'high' | 'medium' | 'low'
  reasons: string[]
}

export interface MailMessage extends MailHeader {
  cc: string
  body: string // plain text (HTML converted)
  attachments: MailAttachment[]
  messageIdHeader: string | null
  references: string | null
}

export interface MailThread {
  id: string
  subject: string
  messages: MailMessage[]
}

export interface MailDraft {
  id: string
  messageId: string
  threadId: string | null
  to: string
  cc: string
  subject: string
  body: string
  updatedAt: string | null
}

export interface MailOverview {
  email: string
  unreadInbox: number
  totalInbox: number
  importantUnread: number
  drafts: number
}

export interface SecretStatus {
  name: SecretName
  configured: boolean
  hint: string | null // last 4 characters only
}

export type Priority = 'low' | 'medium' | 'high' | 'critical'

export interface Task {
  id: number
  title: string
  notes: string | null
  priority: Priority
  dueAt: string | null
  list: string
  completedAt: string | null
  createdAt: string
  projectId: number | null
}

export interface Note {
  id: number
  title: string
  body: string
  tags: string[]
  category: string
  createdAt: string
  updatedAt: string
  projectId: number | null
}

export type ProjectStatus = 'active' | 'paused' | 'done' | 'archived'
export interface Project {
  id: number
  name: string
  description: string
  status: ProjectStatus
  color: string
  createdAt: string
  updatedAt: string
  openTasks: number
  doneTasks: number
  overdueTasks: number
  notes: number
  dueAt: string | null
  milestones: Milestone[]
}

export interface Milestone {
  title: string
  dueAt: string | null
  done: boolean
}

/** A stored notification (shown in the notification list on every signed-in device). */
export interface JarvisNotification {
  id: number
  kind: string
  title: string
  body: string
  level: 'info' | 'warn' | 'error'
  readAt: string | null
  createdAt: string
}

export interface AccountDetails {
  userId: string
  email: string | null
  sessionId: string | null
  counts: Record<string, number>
  devices: { id: string; name: string; platform: string; createdAt: string; lastSeenAt: string | null }[]
  sessions: { id: string; createdAt: string; refreshedAt: string | null; userAgent: string | null; ip: string | null }[]
}

export interface PlanInfo {
  id: 'free' | 'plus' | 'pro' | 'ultra'
  name: string
  tagline: string
  price: { amount: number; currency: string; interval: 'month' }
  highlights: string[]
  entitlements: Record<string, number | boolean>
  purchasable: boolean
}

export interface BillingStatus {
  plan: PlanInfo['id']
  planName: string
  status: string
  renewsAt: string | null
  cancelAtPeriodEnd: boolean
  entitlements: { dailyMessages: number; dailyResearch: number; memoryLimit: number; sync: boolean } & Record<string, number | boolean>
  usage: { messages: number; research: number }
  billing: boolean
  managedByStripe: boolean
  invoices: { id: string; number: string | null; status: string; total: number; currency: string; date: string; url: string | null; pdf: string | null }[]
  plans: PlanInfo[]
}

export type SyncState = 'signed-out' | 'idle' | 'syncing' | 'offline' | 'error'
export interface AccountStatus {
  /** False when this build has no server configured (sync unavailable, not "failed"). */
  configured: boolean
  serverUrl: string | null
  signedIn: boolean
  email: string | null
  name: string | null
  userId: string | null
  deviceName: string | null
  sync: { state: SyncState; lastSyncAt: string | null; pending: number; error: string | null; keys: 'synced' | 'pending' | 'error' | null }
  /** Set when this Mac holds data from a different account than the one signing in. */
  accountChoice: { previousEmail: string | null } | null
  /** True while JARVIS refuses to work until you sign in (the Mac requires an account). */
  locked: boolean
}

export type MemoryCategory = 'preference' | 'habit' | 'person' | 'project' | 'decision' | 'objective' | 'workflow' | 'instruction' | 'fact' | 'general'

export interface Memory {
  id: number
  content: string
  category: string
  source: 'user' | 'extracted' | 'manual'
  conversationId: number | null
  /** 'pending' = suggested by JARVIS (sensitive, or conflicting) and awaiting the user's approval;
   *  'superseded' = replaced by newer information (kept for history, never recalled). */
  status: 'active' | 'pending' | 'superseded'
  importance: 1 | 2 | 3
  sensitive: boolean
  /** Temporary memories expire; permanent ones have null. */
  expiresAt: string | null
  lastUsedAt: string | null
  useCount: number
  /** 0–1: how sure JARVIS is (you stated it ≈ 0.95; inferred from a conversation ≈ 0.6). */
  confidence: number
  /** You stated, added, approved or corrected it yourself. */
  verified: boolean
  projectId: number | null
  supersededBy: number | null
  /** A pending memory that contradicts this active one (review: replace or keep both). */
  conflictWith: number | null
  createdAt: string
  updatedAt: string
}

export interface MemoryRevision {
  id: number
  memoryId: number
  at: string
  kind: 'created' | 'corrected' | 'confirmed' | 'superseded' | 'conflict' | 'approved' | 'linked'
  before: string | null
  after: string | null
  reason: string
  source: string
}

/** A remembered past conversation (what was discussed and decided). */
export interface Episode {
  id: number
  conversationId: number
  title: string
  summary: string
  startedAt: string
  updatedAt: string
}

export type ReportKind = 'web' | 'news' | 'company' | 'compare' | 'document'
export interface Report {
  id: number
  title: string
  kind: ReportKind
  query: string
  body: string
  citations: { title: string; url: string }[]
  status: 'running' | 'done' | 'error'
  error: string | null
  conversationId: number | null
  createdAt: string
  updatedAt: string
}

export interface BriefingSection<T> {
  status: 'ok' | 'unavailable'
  reason?: string // why unavailable, and how to fix
  data?: T
}
export interface Briefing {
  generatedAt: string
  dateLine: string
  weather: BriefingSection<Weather>
  events: BriefingSection<CalendarEvent[]>
  tasksDue: BriefingSection<Task[]>
  reminders: BriefingSection<Reminder[]>
  news: BriefingSection<NewsItem[]>
  notifications: BriefingSection<{ level: 'info' | 'warn' | 'critical'; text: string }[]>
  /** Active projects that need attention: overdue work or a deadline in the next 14 days. */
  projects?: BriefingSection<{ id: number; name: string; open: number; overdue: number; next: { title: string; dueAt: string } | null }[]>
}

export interface ActivityEntry {
  id: number
  tool: string
  args: string
  status: 'ok' | 'error' | 'denied' | 'pending'
  approvedBy: 'auto' | 'user' | null
  result: string | null
  /** How long the tool itself ran (excludes waiting for approval); null for older entries. */
  durationMs: number | null
  createdAt: string
}

export interface ConversationSummary {
  id: number
  title: string
  createdAt: string
  updatedAt: string
  bookmarked?: boolean
}

export interface ToolCallView {
  id: string
  name: string
  input: unknown
  status: 'running' | 'ok' | 'error' | 'denied' | 'awaiting-approval'
  summary?: string
}

export interface AttachmentView {
  kind: 'image' | 'document'
  name: string
  thumb?: string // small data: URL for images
  chars?: number // extracted text length for documents
}

export interface ChatMessageView {
  id: number | string
  role: 'user' | 'assistant'
  text: string
  tools: ToolCallView[]
  citations?: { title: string; url: string }[]
  attachments?: AttachmentView[]
  createdAt: string
}

/** What the renderer sends with a message. Images are pre-scaled JPEG/PNG base64; documents are paths. */
export type OutgoingAttachment =
  | { kind: 'image'; name: string; mediaType: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif'; data: string; thumb: string }
  | { kind: 'document'; name: string; path: string }

export interface ApprovalRequest {
  id: string
  tool: string
  title: string
  detail: string // exact command / effect shown to the user
  danger: boolean
  /** Why JARVIS wants to do it (its stated reason). */
  why?: string
  /** The setting or thing that will change. */
  setting?: string
  /** Whether and how it can be undone. */
  reversible?: string
  /** 1 read-only, 2 ordinary control, 3 sensitive. */
  level?: 1 | 2 | 3
}

export interface CalendarEvent {
  id: string
  title: string
  start: string
  end: string
  allDay: boolean
  location: string | null
  calendar: string
  notes: string | null
  /** Part of a repeating series (macOS: has recurrence rules or is a changed occurrence; Google: has recurringEventId). */
  recurring?: boolean
  /** False when the calendar is read-only (subscribed, birthdays, shared read-only). */
  writable?: boolean
  calendarType?: string
}

export type DeleteSpan = 'occurrence' | 'future' | 'series'
export interface DeleteResult {
  deleted: boolean
  /** Re-read after deleting: the event is no longer there. */
  verified: boolean
  title: string
  span: DeleteSpan
  recurring: boolean
}
export interface CalendarInfo {
  /** macOS calendar identifier (absent for Google API calendars). */
  id?: string
  title: string
  source: string
  type: string
  writable: boolean
}

export interface Reminder {
  id: string
  title: string
  dueAt: string | null
  completed: boolean
  list: string
  notes: string | null
}

export interface SystemSnapshot {
  cpuLoad: number
  cpuCores: number[]
  memUsed: number
  memAvailable: number
  memTotal: number
  /** Battery as macOS reports it (pmset — same source as the menu bar). null = no battery or unavailable. */
  battery: { percent: number; charging: boolean; charged: boolean; timeRemaining: number | null } | null
  power: { source: 'ac' | 'battery' | 'ups' | null }
  /** available = what the file system reports as free for new data (on APFS this is not total − used). */
  storage: { mount: string; used: number; total: number; available: number } | null
  network: { online: boolean; iface: string | null; ssid: string | null; rxSec: number; txSec: number }
  uptime: number
  topProcesses: { name: string; cpu: number; mem: number }[]
  apps: { name: string; active: boolean; bundleId: string }[] | null // null = unavailable
  timestamp: string
}

export interface Weather {
  location: string
  temperature: number
  apparent: number
  humidity: number
  windSpeed: number
  code: number
  description: string
  isDay: boolean
  high: number
  low: number
  precipProbability: number
  hourly: { time: string; temperature: number; code: number }[]
  fetchedAt: string
}

export interface NewsItem {
  title: string
  link: string
  source: string
  publishedAt: string | null
}

export interface VoiceStatus {
  micOn: boolean
  mode: 'off' | 'standby' | 'capturing' | 'transcribing' | 'responding'
  wakeWord: 'ready' | 'disabled' | 'missing-model' | 'error'
  stt: 'ready' | 'missing-model' | 'error' | 'loading'
  error: string | null
}

/** macOS privacy state as EventKit reports it ('unknown' = never asked; 'unavailable' = no helper / not macOS). */
export type MacAccess = 'granted' | 'write-only' | 'denied' | 'restricted' | 'unknown' | 'unavailable'

export interface IntegrationStatus {
  calendar: MacAccess
  reminders: MacAccess
  /** Present when Calendar access is granted: the result of actually reading calendars and events. */
  calendarCheck?: { ok: boolean; calendars: number; writable: number; events7d: number; defaultCalendar: string | null; error: string | null } | null
  /** Why the last permission request did not produce an answer (rare: macOS refused to ask). */
  requestError?: string | null
  wakeWord: 'ready' | 'missing-model' | 'error'
  stt: 'ready' | 'missing-model' | 'error'
}

// Events pushed from main to renderer.
export type MainEvent =
  | { type: 'assistant-state'; state: AssistantState }
  | { type: 'companion-state'; state: CompanionState }
  | { type: 'jobs-changed' }
  | { type: 'visual-session'; session: import('./visual/doc').VisualSession | null }
  | { type: 'companion-suggestion'; suggestion: CompanionSuggestion | null }
  | { type: 'screen-capture'; app: string; destination: string }
  | { type: 'system-sample'; snapshot: SystemSnapshot; sample: import('./system').SystemSample }
  | { type: 'navigate'; target: 'home' | 'view:security' | 'view:centre' | 'view:research' | 'view:command' | 'settings:plugins' | 'memory-universe' | 'view:learn' | 'view:archive' | 'view:documents' | 'view:performance' | 'view:science' | 'view:tools' | 'view:web' | 'view:looks' | 'view:videos' | 'view:knowledge' | 'view:workforce' | 'view:hockey' | 'view:sonic' | 'view:engineering' | 'view:dev' | 'view:world' | 'view:anomaly' | 'view:files' | 'view:notion' | 'view:strategy' | 'workspace:system' | 'view:system' | 'view:finance' | 'overlay:finance' | 'workspace:finance' | 'workspace:branches' | 'deck:memory' | 'deck:tasks' | 'settings:appearance' | 'calendar'; tab?: string }
  | { type: 'chat-user'; conversationId: number; message: ChatMessageView }
  | { type: 'chat-delta'; conversationId: number; messageId: string; text: string }
  | { type: 'chat-tool'; conversationId: number; messageId: string; tool: ToolCallView }
  | { type: 'chat-done'; conversationId: number; messageId: string; message: ChatMessageView }
  | { type: 'chat-error'; conversationId: number; messageId: string; error: string }
  | { type: 'approval-request'; request: ApprovalRequest }
  | { type: 'approval-resolved'; id: string }
  | { type: 'memory-pending'; count: number }
  | { type: 'data-changed'; entity: 'centre' | 'notion' | 'security' | 'tasks' | 'notes' | 'memories' | 'activity' | 'calendar' | 'reminders' | 'conversations' | 'reports' | 'mail' | 'projects' | 'notifications' | 'settings' | 'finance' | 'branches' | 'documents' | 'performance' | 'chess' | 'science' | 'tools' | 'looks' | 'engineering' | 'strategy' | 'autonomy' | 'evolution' | 'knowledge' | 'workforce' | 'hockey' | 'sonic' | 'comms' | 'devusage' | 'contacts' | 'sysintel' | 'worldsim' | 'anomaly' | 'files' | 'ops' | 'research' }
  | { type: 'files-progress'; progress: import('./fileintel').FiProgress }
  | { type: 'tools-design-ops'; projectId: number; ops: unknown[] }
  | { type: 'account-status'; status: AccountStatus }
  | { type: 'mac-status'; status: import('./mobile').MacStatus }
  | { type: 'google-status'; status: GoogleStatus }
  | { type: 'google-calendar-status'; status: GoogleStatus }
  | { type: 'show-mail'; messageId?: string; threadId?: string }
  | { type: 'voice-level'; level: number }
  | { type: 'tts-level'; level: number }
  | { type: 'voice-transcript'; text: string; final: boolean }
  | { type: 'wake'; score: number }
  | { type: 'voice-error'; error: string }
  | { type: 'toast'; level: 'info' | 'warn' | 'error'; text: string }
  | { type: 'tts-audio'; gen: number; seq: number; audio: Uint8Array; mime: string; text: string }
  | { type: 'tts-final'; gen: number; count: number }
  | { type: 'tts-stop' }
  | { type: 'voice-status'; status: VoiceStatus }
  | { type: 'focus-input' }
  | { type: 'provider-status'; status: ProviderStatus }
  | { type: 'chat-blocked'; reason: string }
  | { type: 'activity-line'; text: string | null }
  | { type: 'show-briefing' }
  | { type: 'library-progress'; done: number; total: number }
  | { type: 'archive-changed'; ids: number[] }
  | { type: 'archive-progress'; pending: number; analysing: number }
  | { type: 'archive-open'; id?: number; ids?: number[]; query?: string }
  | { type: 'studio-changed'; projectId: number; what: string }
  | { type: 'studio-job'; job: import('./studio').StudioJob }
  | { type: 'studio-open'; projectId?: number; section?: string }
  | { type: 'browser-changed' }
  | { type: 'web-changed' }
  | { type: 'eng-event'; event: import('./engineering/types').EngEvent }
  | { type: 'eng-terminal'; taskId: number; line: string }
  | { type: 'dev-event'; event: import('./devcentre').DevEvent }
  | { type: 'web-frame'; frame: { sessionId: number; tabId: number; data: string; width: number; height: number } }
  | { type: 'web-event'; event: import('./web/types').WebTaskEvent }
  | { type: 'vision-open' }
  | { type: 'vision-close'; reason: string | null }
  | { type: 'vision-capture'; id: string; pair: boolean }
  | { type: 'intel-progress'; reportId: number; text: string | null }
  | { type: 'service-status'; tts: ServiceStatus; stt: ServiceStatus }
  | { type: 'tts-generating'; active: boolean }

// ---------------- core intelligence (timeline, profile, knowledge graph, projects) ----------------

export type TimelineKind = 'conversation' | 'decision' | 'saved' | 'task-done' | 'deadline' | 'project' | 'research' | 'note'
export interface TimelineItem {
  key: string
  kind: TimelineKind
  title: string
  detail: string | null
  at: string
  /** What opening the item does. */
  ref: { type: 'conversation' | 'memory' | 'task' | 'project' | 'report' | 'note'; id: number }
  projectId: number | null
  bookmarked?: boolean
  /** Where a search matched inside a conversation's messages. */
  snippet?: string
}
export interface TimelineQuery {
  q?: string
  from?: string | null
  to?: string | null
  kinds?: TimelineKind[]
  projectId?: number | null
  bookmarkedOnly?: boolean
}

export interface ProfileView {
  name: string
  profile: Settings['profile']
  /** Learned and saved memories by category, with their evidence (source and when). */
  learned: { category: MemoryCategory; label: string; items: Memory[] }[]
  /** Measured from the activity log (last 90 days), not guessed. */
  toolsUsed: { tool: string; count: number }[]
  /** Recent conversation topics (from conversation summaries). */
  recentTopics: { title: string; at: string; conversationId: number }[]
}

export type GraphNodeType = 'project' | 'task' | 'note' | 'conversation' | 'memory' | 'person' | 'research'
export interface GraphNode {
  id: string
  type: GraphNodeType
  label: string
  detail: string | null
  ref: { type: 'conversation' | 'memory' | 'task' | 'project' | 'report' | 'note'; id: number }
}
export interface GraphEdge {
  source: string
  target: string
  /** belongs: assigned to the project · learned-in: saved during that conversation · from: produced in that conversation · mentions: names the project explicitly */
  kind: 'belongs' | 'learned-in' | 'from' | 'mentions'
}

export interface ProjectOverview {
  project: Project
  progress: { done: number; open: number; percent: number | null }
  open: Task[]
  recentlyDone: Task[]
  overdue: Task[]
  upcoming: { title: string; dueAt: string; kind: 'task' | 'milestone' | 'project' }[]
  blockers: { title: string; reason: string }[]
  missing: string[]
  notes: { id: number; title: string }[]
  decisions: { id: number; content: string; createdAt: string }[]
  conversations: { id: number; title: string; at: string }[]
  research: { id: number; title: string }[]
}

// ---------------- Second Brain (document index; Mac only) ----------------
export interface LibraryStatus {
  folders: string[]
  files: number
  unreadable: number
  passages: number
  embedded: number
  duplicates: number
  indexing: boolean
  lastRun: string | null
  lastError: string | null
}
export interface LibraryFile {
  id: number
  path: string
  name: string
  kind: string
  size: number
  mtime: string
  folder: string
}
export interface LibraryHit {
  fileId: number
  path: string
  name: string
  kind: string
  folder: string
  score: number
  passage: string
}

// ---------------- browser automation ----------------
/** observe: read only · ask: approve every action · routine: everyday actions run, submissions/downloads ask · autonomous: runs everything except the always-ask actions. */
export type BrowserMode = 'observe' | 'ask' | 'routine' | 'autonomous'
export interface BrowserActivity {
  at: string
  action: string
  detail: string
  ok: boolean
  url: string | null
}
export interface BrowserState {
  browser: string
  installed: boolean
  mode: BrowserMode
  paused: boolean
  task: string | null
  active: { window: number; index: number; title: string; url: string; active: boolean } | null
  tabs: { window: number; index: number; title: string; url: string; active: boolean }[]
  log: BrowserActivity[]
  visited: { url: string; title: string; at: string }[]
  error: string | null
  setup: { kind: string; message: string } | null
}

// ---------------- JARVIS Vision ----------------
export type CameraPermission = 'granted' | 'denied' | 'restricted' | 'not-determined' | 'unknown'
export interface VisionFrame {
  /** base64 JPEG */
  data: string
  mediaType: 'image/jpeg' | 'image/png'
  /** e.g. "current frame (now)" or "earlier frame (14:02:10)" */
  label: string
}
export interface VisionStatus {
  permission: CameraPermission
  /** The model that analyses frames, or null with the reason none can. */
  model: string | null
  provider: string
  reason: string | null
  framesSent: number
  calls: number
  approxTokens: number
}
export interface VisionAnswer {
  answer: string
  model: string
  ms: number
  frames: number
}

// ---- macOS system control ----
export interface AudioDevice {
  uid: string
  name: string
  transport: string
  volume: number | null
  muted: boolean | null
  volumeSettable: boolean
}
export interface AudioStatus {
  output: AudioDevice | null
  input: AudioDevice | null
  outputs: AudioDevice[]
  inputs: AudioDevice[]
}
export interface DisplayInfo {
  id: number
  name: string
  builtIn: boolean
  main: boolean
  points: { width: number; height: number }
  pixels: { width: number; height: number }
  scale: number
  refreshHz: number
  mirrored: boolean
  hdr: boolean
}
export interface AppearanceState {
  mode: 'light' | 'dark'
  automatic: boolean
}
export interface WifiStatus {
  present: boolean
  interface?: string
  power?: boolean
  connected?: boolean
  ssid?: string | null
  /** Connected but macOS hides the network name (JARVIS lacks Location permission). */
  ssidHidden?: boolean
  rssi?: number
  noise?: number
  txRateMbps?: number
  channel?: number
  band?: string
  location?: string
}
export interface BluetoothDevice {
  name: string
  address: string
  connected: boolean
  paired: boolean
  kind: 'audio' | 'input' | 'phone' | 'computer' | 'wearable' | 'other'
}
export interface BluetoothStatus {
  authorization: string
  power: boolean | null
  controller?: string
  devices: BluetoothDevice[]
  nearby?: BluetoothDevice[]
}
export interface AxElement {
  path: string
  depth: number
  role: string
  subrole?: string
  title?: string
  label?: string
  help?: string
  identifier?: string
  value?: string
  enabled?: boolean
  focused?: boolean
  actions?: string[]
  editable?: boolean
}
export interface AxTree {
  app: string
  bundleId: string
  windows: string[]
  elements: AxElement[]
  truncated: boolean
}

export type PermissionId = 'accessibility' | 'automation' | 'camera' | 'microphone' | 'screen' | 'calendars' | 'reminders' | 'bluetooth' | 'location' | 'files'
export type PermissionState = 'authorized' | 'not-authorized' | 'needs-attention' | 'not-supported'
export interface PermissionInfo {
  id: PermissionId
  label: string
  /** What JARVIS uses it for. */
  description: string
  /** macOS's raw answer, e.g. granted / denied / not-determined / restricted. */
  status: string
  state: PermissionState
  /** How access is obtained: the macOS prompt, or a switch the user turns on in System Settings. */
  mechanism: string
  /** True when macOS can still show its own prompt (status not determined). */
  canRequest: boolean
  checkedAt: string
  error: string | null
}

export interface MacSystemOverview {
  wifi: WifiStatus | null
  bluetooth: BluetoothStatus | null
  audio: AudioStatus | null
  displays: DisplayInfo[] | null
  appearance: AppearanceState | null
  battery: SystemSnapshot['battery']
  power: SystemSnapshot['power']
  storage: SystemSnapshot['storage']
  apps: { name: string; bundleId: string; active: boolean; hidden: boolean }[] | null
  errors: Record<string, string>
  at: string
}

export type SettingsPane = 'wifi' | 'bluetooth' | 'network' | 'sound' | 'displays' | 'appearance' | 'focus' | 'notifications' | 'battery' | 'storage' | 'general' | 'privacy' | PermissionId

/** A change the user makes from the System dashboard (their own click, so no approval card). */
export type SystemControl =
  | { kind: 'volume'; direction: 'output' | 'input'; level?: number; mute?: boolean }
  | { kind: 'audio-device'; direction: 'output' | 'input'; device: string }
  | { kind: 'appearance'; mode: 'light' | 'dark' }
  | { kind: 'wifi-power'; on: boolean }
  | { kind: 'bluetooth'; device: string; connect: boolean }
  | { kind: 'bluetooth-scan' }
  | { kind: 'activate'; app: string }
  | { kind: 'quit'; app: string }
  | { kind: 'focus'; name: string }

// ---- Ambient desktop: Transparent Mode, companion, Desktop Awareness ----
/** Transparent Mode levels: standard = off; veil = Subtle, glass = Balanced, crystal = High. */
export type InterfaceMode = 'standard' | 'veil' | 'glass' | 'crystal'
export type Surface = 'orb' | 'command' | 'conversation' | 'settings' | 'notifications' | 'tools'
export interface TransparencySettings {
  mode: InterfaceMode
  /** The level Transparent Mode returns to when switched on from the top bar. */
  level: Exclude<InterfaceMode, 'standard'>
  /** Background opacity per surface, 0.1–1, applied on top of the mode. */
  opacity: Record<Surface, number>
  /** Native macOS blur behind the windows (vibrancy) on/off, and in-window blur radius in px (0–40). */
  nativeBlur: boolean
  blur: number
  /** 0–1 multipliers. */
  glow: number
  shadow: number
  /** Panel corner radius in px (0–24). */
  radius: number
}
export type CompanionStyle = 'orb' | 'minimal' | 'pill' | 'icon'
export type SmartHideAction = 'none' | 'dim' | 'hide'
export interface CompanionSettings {
  enabled: boolean
  style: CompanionStyle
  /** Orb diameter in px (40–160). */
  size: number
  alwaysOnTop: boolean
  /** Also show on every Space (never over other apps' fullscreen Spaces). */
  allSpaces: boolean
  showOnLaunch: boolean
  rememberPosition: boolean
  snap: boolean
  /** Global shortcut that shows/hides the companion. */
  hotkey: string
  /** Preferred display id (null = the main display). */
  display: number | null
  followCursor: boolean
  /** Last position per display id, relative to that display's work area. */
  positions: Record<string, { x: number; y: number }>
  /** Command center size. */
  panel: { width: number; height: number }
  smartHide: { games: SmartHideAction; video: SmartHideAction; presentations: SmartHideAction; fullscreen: SmartHideAction }
  quickActions: QuickActionId[]
}
export type QuickActionId = 'open-calendar' | 'schedule' | 'gmail' | 'open-app' | 'system' | 'new-chat' | 'memory' | 'tasks' | 'look' | 'finance'
export type AwarenessMode = 'off' | 'app' | 'screen'
export interface AwarenessSettings {
  mode: AwarenessMode
  suggestions: 'off' | 'occasional' | 'frequent'
  /** Bundle ids JARVIS never observes or captures. */
  excluded: string[]
}
/** What is in front of the user (outside JARVIS), as macOS reports it. */
export interface FrontmostInfo {
  name: string
  bundleId: string
  pid: number
  windowTitle: string | null
  windowId: number | null
  /** The front window covers its whole display (native fullscreen, borderless game, presentation). */
  fullscreen: boolean
  displayId: number | null
  category: string | null
  /** A password field has keyboard focus somewhere (macOS Secure Input). */
  secureInput: boolean
}
export type CompanionVisual = 'idle' | 'listening' | 'thinking' | 'speaking' | 'working' | 'success' | 'error' | 'attention'
export interface CompanionSuggestion {
  id: string
  app: string
  bundleId: string
  text: string
  prompt: string
  at: string
}
export interface CompanionState {
  visible: boolean
  expanded: boolean
  displayId: number | null
  displays: { id: number; label: string; primary: boolean }[]
  hiddenBy: string | null
  dimmed: boolean
}

/** A macOS calendar and whether JARVIS may remove it (subscribed or shared read-only only). */
export interface CalendarDetails {
  id: string
  title: string
  source: string
  sourceType: string
  type: string
  writable: boolean
  upcomingEvents: number
  removable: boolean
  reason: string | null
}
