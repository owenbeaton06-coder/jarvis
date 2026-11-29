// Contract shared by the main process, preload bridge and renderer.

export type ProviderId = 'anthropic' | 'openai-compatible'
export type Effort = 'low' | 'medium' | 'high'
export type PermissionMode = 'auto' | 'ask' | 'deny'
export type RiskTier = 'safe' | 'confirm' | 'always-confirm'
export type SecretName = 'anthropic' | 'openai' | 'tavily' | 'elevenlabs'
export type TtsEngine = 'macsay' | 'openai' | 'elevenlabs'
export type SttEngine = 'local' | 'openai'
export type AssistantState = 'idle' | 'listening' | 'processing' | 'speaking'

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
  openaiBaseUrl: string
  openaiModel: string
  location: Location | null
  voice: {
    tts: TtsEngine
    macVoice: string
    openaiVoice: string
    elevenVoiceId: string
    rate: number // words per minute for macOS say; 175 is natural
    speakResponses: boolean
    wakeWordEnabled: boolean
    wakeThreshold: number // 0..1
    continuous: boolean // keep listening for follow-ups without the wake word
    stt: SttEngine
    whisperModel: 'base.en' | 'small.en'
  }
  permissions: Record<string, PermissionMode>
  newsFeeds: string[]
  devEnv: { app: string; path: string }
  allowedFolders: string[]
  appearance: { accent: 'cyan' | 'amber' | 'crimson'; reduceMotion: boolean }
  micOnLaunch: boolean
  launchAtLogin: boolean
  hotkey: string // global push-to-talk / summon shortcut (Electron accelerator)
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
  completedAt: string | null
  createdAt: string
}

export interface Note {
  id: number
  title: string
  body: string
  tags: string[]
  createdAt: string
  updatedAt: string
}

export interface Memory {
  id: number
  content: string
  category: string
  source: 'user' | 'extracted' | 'manual'
  conversationId: number | null
  createdAt: string
  updatedAt: string
}

export interface ActivityEntry {
  id: number
  tool: string
  args: string
  status: 'ok' | 'error' | 'denied' | 'pending'
  approvedBy: 'auto' | 'user' | null
  result: string | null
  createdAt: string
}

export interface ConversationSummary {
  id: number
  title: string
  createdAt: string
  updatedAt: string
}

export interface ToolCallView {
  id: string
  name: string
  input: unknown
  status: 'running' | 'ok' | 'error' | 'denied' | 'awaiting-approval'
  summary?: string
}

export interface ChatMessageView {
  id: number | string
  role: 'user' | 'assistant'
  text: string
  tools: ToolCallView[]
  citations?: { title: string; url: string }[]
  createdAt: string
}

export interface ApprovalRequest {
  id: string
  tool: string
  title: string
  detail: string // exact command / effect shown to the user
  danger: boolean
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
  memTotal: number
  battery: { hasBattery: boolean; percent: number; charging: boolean; timeRemaining: number | null } | null
  network: { online: boolean; iface: string | null; ssid: string | null; rxSec: number; txSec: number }
  uptime: number
  topProcesses: { name: string; cpu: number; mem: number }[]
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

export interface IntegrationStatus {
  calendar: 'granted' | 'denied' | 'unknown' | 'unavailable'
  reminders: 'granted' | 'denied' | 'unknown' | 'unavailable'
  wakeWord: 'ready' | 'missing-model' | 'error'
  stt: 'ready' | 'missing-model' | 'error'
}

// Events pushed from main to renderer.
export type MainEvent =
  | { type: 'assistant-state'; state: AssistantState }
  | { type: 'chat-user'; conversationId: number; message: ChatMessageView }
  | { type: 'chat-delta'; conversationId: number; messageId: string; text: string }
  | { type: 'chat-tool'; conversationId: number; messageId: string; tool: ToolCallView }
  | { type: 'chat-done'; conversationId: number; messageId: string; message: ChatMessageView }
  | { type: 'chat-error'; conversationId: number; messageId: string; error: string }
  | { type: 'approval-request'; request: ApprovalRequest }
  | { type: 'approval-resolved'; id: string }
  | { type: 'data-changed'; entity: 'tasks' | 'notes' | 'memories' | 'activity' | 'calendar' | 'reminders' | 'conversations' }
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
