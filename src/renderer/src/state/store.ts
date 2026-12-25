import type { PlaceWeather } from '@shared/weather'
import { create } from 'zustand'
import type {
  ActivityEntry,
  ApprovalRequest,
  AssistantState,
  Briefing,
  CalendarEvent,
  ChatMessageView,
  ConversationSummary,
  IntegrationStatus,
  MainEvent,
  Memory,
  NewsItem,
  Note,
  OperatingMode,
  ProviderStatus,
  Reminder,
  Report,
  SecretStatus,
  ServiceStatus,
  Settings,
  GoogleStatus,
  MailOverview,
  SystemSnapshot,
  Task,
  VoiceStatus,
  AccountStatus,
  Project,
  JarvisNotification
} from '@shared/types'
import type { ToolInfo } from '@shared/api'
import { call, errText } from '../lib/rpc'
import { enqueueClip, markFinal, stopPlayback } from '../audio/player'

export type WorkspaceId = 'timeline' | 'projects' | 'profile' | 'graph' | 'library' | 'browser' | 'system' | 'visual' | 'intelligence' | 'finance' | 'branches' | 'archive' | 'studio' | 'documents' | 'performance' | 'performance'
export type SettingsSection = 'account' | 'providers' | 'voice' | 'personality' | 'plugins' | 'archive' | 'system' | 'memory' | 'appearance' | 'companion' | 'diagnostics' | 'about'
export type DeckTab = 'performance' | 'financial' | 'automations' | 'tasks' | 'notes' | 'projects' | 'memory' | 'intel' | 'alerts' | 'activity'
export interface Toast {
  id: number
  level: 'info' | 'warn' | 'error'
  text: string
}
export interface MetricPoint {
  t: number
  cpu: number
  mem: number
  rx: number
  tx: number
  battery?: number | null
  thermal?: number | null
}

type Msg = ChatMessageView & { error?: string; streaming?: boolean }

interface State {
  ready: boolean
  settings: Settings | null
  secrets: SecretStatus[]
  provider: ProviderStatus | null
  services: { tts: ServiceStatus; stt: ServiceStatus } | null
  ttsGenerating: boolean
  playback: { playing: boolean; paused: boolean }
  assistant: AssistantState
  voice: VoiceStatus
  wakeFlash: number
  transcript: string
  caption: string
  activity: string | null
  blocked: string | null // persistent "can't send" banner
  conversationId: number | null
  conversations: ConversationSummary[]
  messages: Msg[]
  approvals: ApprovalRequest[]
  toasts: Toast[]
  tasks: Task[]
  doneTasks: Task[]
  taskLists: string[]
  notes: Note[]
  noteCategories: string[]
  memories: Memory[]
  memoryQuery: string
  memStats: { memories: number; messages: number; conversations: number }
  /** Memories waiting for the user's approval (sensitive items). */
  memPending: number
  log: ActivityEntry[]
  tools: ToolInfo[]
  reports: Report[]
  intelProgress: { reportId: number; text: string } | null
  system: SystemSnapshot | null
  history: MetricPoint[]
  weather: PlaceWeather[]
  /** The city being viewed (its key); home when null. */
  weatherPlace: string | null
  weatherError: string | null
  news: NewsItem[]
  newsError: string | null
  calendar: CalendarEvent[]
  calendarError: string | null
  reminders: Reminder[]
  integrations: IntegrationStatus | null
  briefing: Briefing | null
  google: GoogleStatus | null
  googleCalendar: GoogleStatus | null
  mailOverview: MailOverview | null
  mailOpen: boolean
  mailFocus: { messageId?: string; threadId?: string } | null
  mailTick: number
  briefingOpen: boolean
  briefingLoading: boolean
  settingsOpen: boolean
  settingsSection: SettingsSection
  deckTab: DeckTab
  intelKindRequest: import('@shared/types').ReportKind | null
  inputFocusTick: number
  draft: string
  account: AccountStatus | null
  workspace: WorkspaceId | null
  workspaceProject: number | null
  /** Which branch the Branches workspace shows, and which Finance tab to open (deep links from the home screen). */
  workspaceBranch: import('@shared/branches').BranchId
  financeTab: string | null
  /** TickR: a company to open (from chat, Investments or elsewhere). */
  tickrFocus: { symbol: string; exchange: string } | null
  /** Full-view workspace replacing the central content (the chat stays), and the Finance quick overlay. */
  centerView: 'system' | 'centre' | 'research' | 'security' | 'notion' | 'finance' | 'learn' | 'archive' | 'studio' | 'documents' | 'performance' | 'science' | 'engineering' | 'strategy' | 'tools' | 'web' | 'looks' | 'evolution' | 'videos' | 'knowledge' | 'workforce' | 'hockey' | 'sonic' | 'hub' | 'comms' | 'cosmos' | 'command' | 'contacts' | 'dev' | 'world' | 'anomaly' | 'files' | null
  /** Video Library: open this video's page when the library opens (from Memory). */
  videoFocus: number | null
  /** Open the Knowledge Universe on a node (from chat or elsewhere). */
  knowledgeFocus: { id: number; at: number } | null
  /** Agent Workforce: open on a section or a mission (from a tool or a notification). */
  workforceFocus: { section?: string; missionId?: string; at: number } | null
  /** Hockey Intelligence Centre: a section, "player:<id>" or "tactics:<id>" to open. */
  hockeyFocus: { tab?: string; at: number } | null
  /** Sonic Intelligence: a section, "composition:<id>" or "sound:<id>" to open. */
  sonicFocus: { tab?: string; at: number } | null
  /** Command Centre: the tab to open, with what to show in it ("flows:run:12"). */
  commandFocus: { tab: string; at: number } | null
  /** Research Workspace: the project to open. */
  researchFocus: { id: number; at: number } | null
  /** Which section of the Intelligence Centre to open, and which item in it. */
  centreFocus: { page: import('../centre/parts').Page; id?: string; at: number } | null
  /** The command palette (⌘K), the “Relevant here” panel, and what the open screen is showing. */
  palette: boolean
  contextPanel: boolean
  subject: { title: string; kind?: string } | null
  /** The system whose dedicated screen is open (centerView 'hub'). */
  hubSystem: import('@shared/systems').SystemId | null
  /** Communications: the tab to open (messages, calls, setup). */
  commsFocus: { tab?: string; at: number } | null
  /** COSMOS: whether the JARVIS chat is shown beside the 3D view. */
  cosmosChat: boolean
  /** The object selected in COSMOS, sent along with typed messages while it is open. */
  cosmosContext: string | null
  /** Performance Intelligence: what to open (a tab, "goal:<id>" or "report:<id>"). */
  performanceFocus: string | null
  /** Learning Mode activity (horizontal subject bar) and a Chess Academy deep link (section[:arg]). */
  learnActivity: 'visual' | 'chess'
  chessFocus: string | null
  /** Scientific Intelligence deep link (section[:id]). */
  scienceFocus: string | null
  /** Tools deep link (tool[:projectId]). */
  toolsFocus: string | null
  /** Web Intelligence: the tab to open and the task shown in the Operator. */
  webFocus: string | null
  webTask: number | null
  webTick: number
  /** Looksmaxxing Intelligence: module to open, and a counter bumped when its data changes. */
  looksFocus: string | null
  looksTick: number
  /** Bumped when tasks, projects, notifications or activity change (the Command Centre refreshes). */
  commandTick: number
  contactsTick: number
  /** Software Engineering / Strategic Intelligence deep links (tab[:id]) and change counters. */
  engFocus: string | null
  engTick: number
  stratFocus: string | null
  stratTick: number
  autonomyTick: number
  /** Document Centre: a batch to open (from chat). */
  documentsFocus: number | null
  /** Video Creation Centre: which project and section to show (from chat or other views). */
  studioFocus: { projectId?: number; section?: string; at: number } | null
  /** Show the JARVIS chat beside the Video Creation Centre (otherwise it uses the full width). */
  studioChat: boolean
  /** Something to show in the Archive when it opens (from chat: an item, items or a search). */
  archiveFocus: { id?: number; ids?: number[]; query?: string; at: number } | null
  financeOverlay: boolean
  /** The 3D Memory Universe (full-screen). */
  memoryUniverse: boolean
  /** The Feature Hub (every feature in one launcher) is open. */
  featureHub: boolean
  /** Home: Intelligence Centre expanded over the globe; chat minimised / expanded. */
  deckExpanded: boolean
  chatView: 'normal' | 'min' | 'max'
  /** A search to run when the Memory Universe opens (e.g. "show me memories about…"). */
  universeQuery: string | null
  libraryProgress: { done: number; total: number } | null
  browserTick: number
  visionOpen: boolean
  visualSession: import('@shared/visual/doc').VisualSession | null
  visionActive: boolean
  projects: Project[]
  notifications: JarvisNotification[]
}

export const useStore = create<State>(() => ({
  ready: false,
  settings: null,
  secrets: [],
  provider: null,
  services: null,
  ttsGenerating: false,
  playback: { playing: false, paused: false },
  assistant: 'idle',
  voice: { micOn: false, mode: 'off', wakeWord: 'disabled', stt: 'loading', error: null },
  wakeFlash: 0,
  transcript: '',
  caption: '',
  activity: null,
  blocked: null,
  conversationId: null,
  conversations: [],
  messages: [],
  approvals: [],
  toasts: [],
  tasks: [],
  doneTasks: [],
  taskLists: [],
  notes: [],
  noteCategories: [],
  memories: [],
  memoryQuery: '',
  memStats: { memories: 0, messages: 0, conversations: 0 },
  memPending: 0,
  log: [],
  tools: [],
  reports: [],
  intelProgress: null,
  system: null,
  history: [],
  weather: [],
  weatherPlace: localStorage.getItem('weather.place'),
  weatherError: null,
  news: [],
  newsError: null,
  calendar: [],
  calendarError: null,
  reminders: [],
  integrations: null,
  briefing: null,
  google: null,
  googleCalendar: null,
  mailOverview: null,
  mailOpen: false,
  mailFocus: null,
  mailTick: 0,
  briefingOpen: false,
  briefingLoading: false,
  settingsOpen: false,
  settingsSection: 'providers',
  deckTab: 'financial',
  intelKindRequest: null,
  inputFocusTick: 0,
  draft: '',
  account: null,
  workspace: null,
  workspaceProject: null,
  workspaceBranch: 'brain',
  financeTab: null,
  tickrFocus: null,
  centerView: null,
  videoFocus: null,
  knowledgeFocus: null,
  workforceFocus: null,
  hockeyFocus: null,
  sonicFocus: null,
  commandFocus: null,
  researchFocus: null,
  centreFocus: null,
  palette: false,
  contextPanel: false,
  subject: null,
  hubSystem: null,
  commsFocus: null,
  cosmosChat: false,
  cosmosContext: null,
  archiveFocus: null,
  studioFocus: null,
  studioChat: false,
  documentsFocus: null,
  performanceFocus: null,
  learnActivity: 'visual',
  chessFocus: null,
  scienceFocus: null,
  toolsFocus: null,
  webFocus: null,
  webTask: null,
  webTick: 0,
  looksFocus: null,
  looksTick: 0,
  commandTick: 0,
  contactsTick: 0,
  engFocus: null,
  engTick: 0,
  stratFocus: null,
  stratTick: 0,
  autonomyTick: 0,
  financeOverlay: false,
  memoryUniverse: false,
  featureHub: false,
  deckExpanded: false,
  chatView: 'normal',
  universeQuery: null,
  libraryProgress: null,
  browserTick: 0,
  visionOpen: false,
  visualSession: null,
  visionActive: false,
  projects: [],
  notifications: []
}))

const set = useStore.setState
const get = useStore.getState
let toastId = 0

export function toast(text: string, level: Toast['level'] = 'info'): void {
  // The website runs the Mac app's screen: background loads of Mac-only parts fail quietly there.
  if (window.jarvis?.platform === 'web' && /(failed to load|unavailable): .*(Mac app|not on the website)/.test(text)) return
  const id = ++toastId
  set((s) => ({ toasts: [...s.toasts.filter((t) => t.text !== text), { id, level, text }] }))
  setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), level === 'error' ? 9000 : 5000)
}

export function openWorkspace(w: WorkspaceId, projectId?: number): void {
  set({ workspace: w, ...(projectId !== undefined ? { workspaceProject: projectId } : {}) })
}

export function openSettings(section: SettingsSection = 'providers'): void {
  set({ settingsOpen: true, settingsSection: section })
}

let errorTimer: ReturnType<typeof setTimeout> | null = null
/** Show the ERROR core state briefly, then settle back to standby. */
function flashError(): void {
  set({ assistant: 'error' })
  if (errorTimer) clearTimeout(errorTimer)
  errorTimer = setTimeout(() => get().assistant === 'error' && set({ assistant: 'idle' }), 3500)
}

// ---------- loaders ----------

const HISTORY_LEN = 120 // 6 minutes at 3 s

export const load = {
  async settings() {
    const [settings, secrets, tools, provider, services] = await Promise.all([call('settings.get'), call('secrets.status'), call('tools.list'), call('provider.status'), call('voice.services')])
    set({ settings, secrets, tools, provider, services })
  },
  async tasks() {
    const [tasks, doneTasks, taskLists] = await Promise.all([call('tasks.list', 'open'), call('tasks.list', 'done'), call('tasks.lists')])
    set({ tasks, doneTasks: doneTasks.slice(0, 50), taskLists })
  },
  async notes() {
    const [notes, noteCategories] = await Promise.all([call('notes.list'), call('notes.categories')])
    set({ notes, noteCategories })
  },
  async memories() {
    const q = get().memoryQuery
    const [memories, memStats, pending] = await Promise.all([call('memory.search', q), call('memory.stats'), call('memory.pending')])
    set({ memories: memories.filter((m) => m.status !== 'pending'), memStats, memPending: pending.length })
  },
  async activity() {
    set({ log: await call('activity.list') })
  },
  async projects() {
    set({ projects: await call('projects.list', true) })
  },
  async notifications() {
    set({ notifications: await call('notifications.list') })
  },
  async account() {
    set({ account: await call('account.status') })
  },
  async reports() {
    set({ reports: await call('intel.list') })
  },
  async conversations() {
    set({ conversations: (await call('chat.conversations')).filter((c) => !c.title.startsWith('Intel: ')) })
  },
  async chat(conversationId?: number) {
    const h = await call('chat.history', conversationId)
    set({ conversationId: h.conversationId, messages: h.messages })
  },
  async system() {
    try {
      const s = await call('system.snapshot')
      const point: MetricPoint = { t: Date.now(), cpu: s.cpuLoad, mem: (s.memUsed / s.memTotal) * 100, rx: s.network.rxSec, tx: s.network.txSec }
      set((st) => ({ system: s, history: [...st.history, point].slice(-HISTORY_LEN) }))
    } catch {
      /* transient */
    }
  },
  async weather() {
    try {
      set({ weather: await call('weather.places'), weatherError: null })
    } catch (e) {
      set({ weatherError: errText(e) })
    }
  },
  async news() {
    try {
      set({ news: await call('news.headlines'), newsError: null })
    } catch (e) {
      set({ newsError: errText(e) })
    }
  },
  async calendar() {
    const integrations = await call('integrations.status')
    set({ integrations })
    const src = get().settings?.calendarSource ?? 'auto'
    const googleOn = !!get().googleCalendar?.connected && src !== 'macos'
    if (googleOn || (src !== 'google' && integrations.calendar === 'granted')) {
      try {
        set({ calendar: await call('calendar.upcoming', 2), calendarError: null })
      } catch (e) {
        set({ calendarError: errText(e) })
      }
    } else set({ calendar: [] })
    if (integrations.reminders === 'granted') set({ reminders: await call('reminders.list').catch(() => []) })
    else set({ reminders: [] })
  },
  async google() {
    const st = await call('google.status')
    const google = st.gmail
    set({ google, googleCalendar: st.calendar })
    if (google.connected) {
      try {
        set({ mailOverview: await call('mail.overview') })
      } catch {
        /* surfaced in the mail panel */
      }
    } else set({ mailOverview: null })
  },
  async briefing() {
    set({ briefingLoading: true, briefingOpen: true })
    try {
      set({ briefing: await call('briefing.get') })
    } catch (e) {
      toast(`Briefing failed: ${errText(e)}`, 'error')
    } finally {
      set({ briefingLoading: false })
    }
  }
}

// ---------- event handling ----------

function upsertAssistant(messageId: string, f: (m: Msg) => Msg): void {
  set((s) => {
    const i = s.messages.findIndex((m) => m.id === messageId)
    if (i === -1) {
      const m: Msg = { id: messageId, role: 'assistant', text: '', tools: [], citations: [], createdAt: new Date().toISOString(), streaming: true }
      return { messages: [...s.messages, f(m)] }
    }
    const next = s.messages.slice()
    next[i] = f(next[i])
    return { messages: next }
  })
}

export function handleEvent(e: MainEvent): void {
  switch (e.type) {
    case 'assistant-state':
      if (e.state === 'error') flashError()
      else set({ assistant: e.state, ...(e.state === 'listening' ? { transcript: '' } : {}) })
      break
    case 'provider-status':
      set({ provider: e.status, ...(e.status.state === 'online' ? { blocked: null } : {}) })
      break
    case 'service-status':
      set({ services: { tts: e.tts, stt: e.stt } })
      break
    case 'tts-generating':
      set({ ttsGenerating: e.active })
      break
    case 'chat-blocked':
      set({ blocked: e.reason })
      flashError()
      break
    case 'activity-line':
      set({ activity: e.text })
      break
    case 'system-sample': {
      // Live samples from the main-process monitor (one sampler for every window).
      const s = e.snapshot
      const point: MetricPoint = { t: e.sample.t, cpu: e.sample.cpu, mem: e.sample.mem, rx: e.sample.rx, tx: e.sample.tx, battery: e.sample.battery, thermal: e.sample.thermal }
      set((st) => ({ system: s, history: [...st.history, point].slice(-HISTORY_LEN) }))
      break
    }
    case 'voice-status':
      set({ voice: e.status })
      break
    case 'wake':
      set({ wakeFlash: Date.now() })
      break
    case 'voice-transcript':
      set({ transcript: e.text })
      break
    case 'voice-error':
      toast(e.error, 'error')
      break
    case 'chat-user':
      if (get().conversationId !== e.conversationId) set({ conversationId: e.conversationId, messages: [] })
      set((s) => ({ messages: [...s.messages, e.message], blocked: null }))
      break
    case 'chat-delta':
      if (get().conversationId !== e.conversationId) return
      upsertAssistant(e.messageId, (m) => ({ ...m, text: m.text + e.text, streaming: true }))
      break
    case 'chat-tool':
      if (get().conversationId !== e.conversationId) return
      upsertAssistant(e.messageId, (m) => {
        const tools = m.tools.slice()
        const i = tools.findIndex((t) => t.id === e.tool.id)
        if (i === -1) tools.push(e.tool)
        else tools[i] = e.tool
        return { ...m, tools, streaming: true }
      })
      break
    case 'chat-done':
      if (get().conversationId !== e.conversationId) return
      upsertAssistant(e.messageId, () => ({ ...e.message, streaming: false }))
      void load.conversations()
      break
    case 'chat-error':
      if (get().conversationId !== e.conversationId) return
      upsertAssistant(e.messageId, (m) => ({ ...m, error: e.error, streaming: false }))
      break
    case 'approval-request':
      set((s) => ({ approvals: [...s.approvals, e.request] }))
      break
    case 'approval-resolved':
      set((s) => ({ approvals: s.approvals.filter((a) => a.id !== e.id) }))
      break
    case 'visual-session':
      set({ visualSession: e.session, ...(e.session ? { workspace: null } : {}) })
      break
    case 'vision-open':
      set({ visionOpen: true })
      break
    case 'web-changed':
      set((st) => ({ webTick: st.webTick + 1 }))
      break
    case 'browser-changed':
      set((st) => ({ browserTick: st.browserTick + 1 }))
      break
    case 'library-progress':
      set({ libraryProgress: e.done >= e.total ? null : { done: e.done, total: e.total } })
      break
    case 'account-status':
      set({ account: e.status })
      break
    case 'memory-pending':
      set({ memPending: e.count })
      break
    case 'data-changed':
      if (e.entity === 'looks') set((st) => ({ looksTick: st.looksTick + 1 }))
      if (e.entity === 'tasks' || e.entity === 'projects' || e.entity === 'notifications' || e.entity === 'activity') set((st) => ({ commandTick: st.commandTick + 1 }))
      if (e.entity === 'contacts') set((st) => ({ contactsTick: st.contactsTick + 1 }))
      if (e.entity === 'engineering') set((st) => ({ engTick: st.engTick + 1 }))
      if (e.entity === 'strategy') set((st) => ({ stratTick: st.stratTick + 1 }))
      if (e.entity === 'autonomy') set((st) => ({ autonomyTick: st.autonomyTick + 1 }))
      if (e.entity === 'tasks') void load.tasks()
      else if (e.entity === 'notes') void load.notes()
      else if (e.entity === 'memories') void load.memories()
      else if (e.entity === 'activity') void load.activity()
      else if (e.entity === 'reports') void load.reports()
      else if (e.entity === 'conversations') {
        void load.conversations()
        // A conversation continued on another device: show its new messages if it is open here.
        if (get().assistant === 'idle' && get().conversationId) void load.chat(get().conversationId!)
      } else if (e.entity === 'projects') void load.projects()
      else if (e.entity === 'notifications') void load.notifications()
      else if (e.entity === 'settings') void load.settings()
      else if (e.entity === 'mail') {
        set((st) => ({ mailTick: st.mailTick + 1 }))
        void call('mail.overview').then((mailOverview) => set({ mailOverview })).catch(() => undefined)
      }
      else if (e.entity === 'calendar' || e.entity === 'reminders') void load.calendar()
      break
    case 'intel-progress':
      set({ intelProgress: e.text ? { reportId: e.reportId, text: e.text } : null })
      break
    case 'google-calendar-status':
      set({ googleCalendar: e.status })
      if (e.status.connected || e.status.state === 'disconnected') void load.calendar()
      break
    case 'google-status':
      set({ google: e.status })
      if (e.status.connected) void call('mail.overview').then((mailOverview) => set({ mailOverview })).catch(() => undefined)
      else set({ mailOverview: null })
      break
    case 'show-mail':
      set({ mailOpen: true, mailFocus: { messageId: e.messageId, threadId: e.threadId } })
      break
    case 'show-briefing':
      void load.briefing()
      break
    case 'toast':
      toast(e.text, e.level)
      break
    case 'tts-audio':
      void enqueueClip(e.gen, e.seq, e.audio, e.mime, e.text)
      break
    case 'tts-final':
      markFinal(e.gen, e.count)
      break
    case 'tts-stop':
      stopPlayback()
      set({ ttsGenerating: false })
      break
    case 'focus-input':
      set((s) => ({ inputFocusTick: s.inputFocusTick + 1 }))
      break
    case 'voice-level':
      break // renderer measures mic level locally
  }
}

export async function updateSettings(patch: Partial<Settings>): Promise<void> {
  try {
    const settings = await call('settings.update', patch)
    set({ settings, tools: await call('tools.list') })
  } catch (e) {
    toast(errText(e), 'error')
  }
}

export async function setMode(mode: OperatingMode): Promise<void> {
  // The website keeps its own mode (the account's setting belongs to the Mac).
  const s = get().settings
  if (window.jarvis.platform === 'web' && s) set({ settings: { ...s, mode } })
  else await updateSettings({ mode })
  if (mode === 'intelligence') set({ deckTab: 'intel' })
}

export async function send(text: string, opts: { voice?: boolean; attachments?: import('@shared/types').OutgoingAttachment[] } = {}): Promise<boolean> {
  try {
    const { cosmosContext, centerView } = get()
    if (cosmosContext && centerView === 'cosmos') text = `(Looking at ${cosmosContext} in COSMOS) ${text}`
    const r = await call('chat.send', text, { conversationId: get().conversationId ?? undefined, ...opts })
    if (r.blocked) {
      set({ blocked: r.blocked })
      return false
    }
    return true
  } catch (e) {
    toast(errText(e), 'error')
    return false
  }
}
