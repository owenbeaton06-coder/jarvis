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
  NewsItem,
  Note,
  Priority,
  Reminder,
  SecretName,
  SecretStatus,
  Settings,
  SystemSnapshot,
  Task,
  VoiceStatus,
  Weather
} from './types'

export interface ToolInfo {
  name: string
  description: string
  risk: 'safe' | 'confirm' | 'always-confirm'
  mode: 'auto' | 'ask' | 'deny'
}

export interface Rpc {
  'settings.get': () => Settings
  'settings.update': (patch: Partial<Settings>) => Settings
  'secrets.status': () => SecretStatus[]
  'secrets.set': (name: SecretName, value: string) => SecretStatus
  'secrets.clear': (name: SecretName) => SecretStatus
  'provider.test': () => { ok: boolean; model?: string; error?: string }

  'chat.send': (text: string, opts?: { voice?: boolean; conversationId?: number }) => { conversationId: number }
  'chat.cancel': () => void
  'chat.history': (conversationId?: number) => { conversationId: number | null; messages: ChatMessageView[] }
  'chat.new': () => { conversationId: number }
  'chat.conversations': () => ConversationSummary[]
  'chat.deleteConversation': (id: number) => void
  'approval.respond': (id: string, approved: boolean) => void

  'memory.list': () => Memory[]
  'memory.search': (q: string) => Memory[]
  'memory.add': (content: string, category?: string) => Memory
  'memory.update': (id: number, patch: { content?: string; category?: string }) => Memory | null
  'memory.delete': (id: number) => boolean
  'memory.stats': () => { memories: number; messages: number; conversations: number }

  'tasks.list': (filter?: 'open' | 'done' | 'all') => Task[]
  'tasks.add': (t: { title: string; priority?: Priority; dueAt?: string | null; notes?: string | null }) => Task
  'tasks.update': (id: number, patch: Partial<Pick<Task, 'title' | 'notes' | 'priority' | 'dueAt'>>) => Task | null
  'tasks.complete': (id: number, completed: boolean) => Task | null
  'tasks.delete': (id: number) => boolean

  'notes.list': () => Note[]
  'notes.search': (q: string) => Note[]
  'notes.add': (n: { title: string; body: string; tags?: string[] }) => Note
  'notes.update': (id: number, patch: { title?: string; body?: string; tags?: string[] }) => Note | null
  'notes.delete': (id: number) => boolean

  'activity.list': () => ActivityEntry[]
  'tools.list': () => ToolInfo[]

  'system.snapshot': () => SystemSnapshot
  'weather.current': () => Weather | null
  'weather.geocode': (q: string) => Location[]
  'news.headlines': () => NewsItem[]
  'calendar.upcoming': (days?: number) => CalendarEvent[]
  'reminders.list': () => Reminder[]
  'integrations.status': () => IntegrationStatus
  'integrations.requestCalendarAccess': () => IntegrationStatus

  'voice.start': () => void
  'voice.stop': () => void
  'voice.audio': (pcm: ArrayBuffer) => void
  'voice.pushToTalk': (active: boolean) => void
  'voice.stopSpeaking': () => void
  'voice.speak': (text: string) => void
  'voice.voices': () => { name: string; locale: string; quality: string }[]
  'voice.playback': (state: 'started' | 'finished', gen: number) => void
  'voice.status': () => VoiceStatus

  'app.pickFolder': () => string | null
  'app.pickFile': () => string | null
  'app.openExternal': (url: string) => void
  'app.info': () => { version: string; dataDir: string; platform: string }
  'app.grantPath': (path: string) => string
}

export type RpcMethod = keyof Rpc

export const RPC_METHODS: RpcMethod[] = [
  'settings.get', 'settings.update', 'secrets.status', 'secrets.set', 'secrets.clear', 'provider.test',
  'chat.send', 'chat.cancel', 'chat.history', 'chat.new', 'chat.conversations', 'chat.deleteConversation', 'approval.respond',
  'memory.list', 'memory.search', 'memory.add', 'memory.update', 'memory.delete', 'memory.stats',
  'tasks.list', 'tasks.add', 'tasks.update', 'tasks.complete', 'tasks.delete',
  'notes.list', 'notes.search', 'notes.add', 'notes.update', 'notes.delete',
  'activity.list', 'tools.list',
  'system.snapshot', 'weather.current', 'weather.geocode', 'news.headlines', 'calendar.upcoming', 'reminders.list',
  'integrations.status', 'integrations.requestCalendarAccess',
  'voice.start', 'voice.stop', 'voice.audio', 'voice.pushToTalk', 'voice.stopSpeaking', 'voice.speak', 'voice.voices', 'voice.playback', 'voice.status',
  'app.pickFolder', 'app.pickFile', 'app.openExternal', 'app.info', 'app.grantPath'
]

export interface JarvisBridge {
  call<M extends RpcMethod>(method: M, ...args: Parameters<Rpc[M]>): Promise<Awaited<ReturnType<Rpc[M]>>>
  on(listener: (e: MainEvent) => void): () => void
  /** Absolute path of a file the user dropped onto the window. */
  pathForFile(file: File): string
}
