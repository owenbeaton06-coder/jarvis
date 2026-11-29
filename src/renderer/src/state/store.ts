import { create } from 'zustand'
import type {
  ActivityEntry,
  ApprovalRequest,
  AssistantState,
  CalendarEvent,
  ChatMessageView,
  IntegrationStatus,
  MainEvent,
  Memory,
  NewsItem,
  Note,
  Reminder,
  SecretStatus,
  Settings,
  SystemSnapshot,
  Task,
  VoiceStatus,
  Weather
} from '@shared/types'
import type { ToolInfo } from '@shared/api'
import { call, errText } from '../lib/rpc'
import { enqueueClip, markFinal, stopPlayback } from '../audio/player'

export type SettingsSection = 'general' | 'ai' | 'voice' | 'integrations' | 'desktop' | 'permissions' | 'about'
export interface Toast {
  id: number
  level: 'info' | 'warn' | 'error'
  text: string
}

interface State {
  ready: boolean
  settings: Settings | null
  secrets: SecretStatus[]
  assistant: AssistantState
  voice: VoiceStatus
  wakeFlash: number
  transcript: string
  caption: string
  conversationId: number | null
  messages: (ChatMessageView & { error?: string; streaming?: boolean })[]
  approvals: ApprovalRequest[]
  toasts: Toast[]
  tasks: Task[]
  doneTasks: Task[]
  notes: Note[]
  memories: Memory[]
  memoryQuery: string
  memStats: { memories: number; messages: number; conversations: number }
  activity: ActivityEntry[]
  tools: ToolInfo[]
  system: SystemSnapshot | null
  weather: Weather | null
  weatherError: string | null
  news: NewsItem[]
  newsError: string | null
  calendar: CalendarEvent[]
  calendarError: string | null
  reminders: Reminder[]
  integrations: IntegrationStatus | null
  settingsOpen: boolean
  settingsSection: SettingsSection
  inputFocusTick: number
  draft: string
}

export const useStore = create<State>(() => ({
  ready: false,
  settings: null,
  secrets: [],
  assistant: 'idle',
  voice: { micOn: false, mode: 'off', wakeWord: 'disabled', stt: 'loading', error: null },
  wakeFlash: 0,
  transcript: '',
  caption: '',
  conversationId: null,
  messages: [],
  approvals: [],
  toasts: [],
  tasks: [],
  doneTasks: [],
  notes: [],
  memories: [],
  memoryQuery: '',
  memStats: { memories: 0, messages: 0, conversations: 0 },
  activity: [],
  tools: [],
  system: null,
  weather: null,
  weatherError: null,
  news: [],
  newsError: null,
  calendar: [],
  calendarError: null,
  reminders: [],
  integrations: null,
  settingsOpen: false,
  settingsSection: 'general',
  inputFocusTick: 0,
  draft: ''
}))

const set = useStore.setState
const get = useStore.getState
let toastId = 0

export function toast(text: string, level: Toast['level'] = 'info'): void {
  const id = ++toastId
  set((s) => ({ toasts: [...s.toasts, { id, level, text }] }))
  setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), level === 'error' ? 9000 : 5000)
}

export function openSettings(section: SettingsSection = 'general'): void {
  set({ settingsOpen: true, settingsSection: section })
}

// ---------- loaders ----------

export const load = {
  async settings() {
    const [settings, secrets, tools] = await Promise.all([call('settings.get'), call('secrets.status'), call('tools.list')])
    set({ settings, secrets, tools })
  },
  async tasks() {
    const [tasks, doneTasks] = await Promise.all([call('tasks.list', 'open'), call('tasks.list', 'done')])
    set({ tasks, doneTasks: doneTasks.slice(0, 20) })
  },
  async notes() {
    set({ notes: await call('notes.list') })
  },
  async memories() {
    const q = get().memoryQuery
    const [memories, memStats] = await Promise.all([call('memory.search', q), call('memory.stats')])
    set({ memories, memStats })
  },
  async activity() {
    set({ activity: await call('activity.list') })
  },
  async chat(conversationId?: number) {
    const h = await call('chat.history', conversationId)
    set({ conversationId: h.conversationId, messages: h.messages })
  },
  async system() {
    try {
      set({ system: await call('system.snapshot') })
    } catch {
      /* transient */
    }
  },
  async weather() {
    try {
      set({ weather: await call('weather.current'), weatherError: null })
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
    if (integrations.calendar === 'granted') {
      try {
        set({ calendar: await call('calendar.upcoming', 2), calendarError: null })
      } catch (e) {
        set({ calendarError: errText(e) })
      }
    } else set({ calendar: [] })
    if (integrations.reminders === 'granted') {
      try {
        set({ reminders: await call('reminders.list') })
      } catch {
        /* shown via calendarError path */
      }
    } else set({ reminders: [] })
  }
}

// ---------- event handling ----------

type Msg = State['messages'][number]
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
      set({ assistant: e.state, ...(e.state === 'listening' ? { transcript: '' } : {}) })
      break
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
      set((s) => ({ messages: [...s.messages, e.message] }))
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
    case 'data-changed':
      if (e.entity === 'tasks') void load.tasks()
      else if (e.entity === 'notes') void load.notes()
      else if (e.entity === 'memories') void load.memories()
      else if (e.entity === 'activity') void load.activity()
      else if (e.entity === 'calendar' || e.entity === 'reminders') void load.calendar()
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
