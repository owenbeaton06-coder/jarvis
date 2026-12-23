import { eq } from 'drizzle-orm'
import type { Settings } from '@shared/types'
import { settings } from '../schema'
import type { Db } from '../client'

export const DEFAULT_SETTINGS: Settings = {
  userName: '',
  provider: 'groq',
  anthropicModel: 'claude-opus-5-5',
  utilityModel: 'claude-haiku-5-5',
  effort: 'low',
  groqModel: 'openai/gpt-oss-120b',
  groqUtilityModel: 'openai/gpt-oss-20b',
  openaiModel: '',
  customBaseUrl: 'http://localhost:11434/v1',
  customModel: '',
  mode: 'standby',
  location: null,
  places: [],
  voice: {
    tts: 'jarvis',
    macVoice: 'Daniel',
    openaiVoice: 'onyx',
    elevenVoiceId: '',
    rate: 185,
    autoSpeak: true,
    speakResponses: true,
    wakeWordEnabled: true,
    wakeThreshold: 0.5,
    continuous: true,
    stt: 'groq',
    whisperModel: 'small.en',
    groqSttModel: 'whisper-large-v3-turbo',
    micDeviceId: '',
    engine: { speed: 1, pitch: 0, volume: 1, quality: 'standard', profile: 'conversation', character: 0.35 }
  },
  permissions: {},
  newsFeeds: [
    'https://feeds.bbci.co.uk/news/world/rss.xml',
    'https://feeds.npr.org/1001/rss.xml',
    'https://www.cbc.ca/webfeed/rss/rss-topstories'
  ],
  devEnv: { app: 'Cursor', path: '' },
  allowedFolders: [],
  appearance: { theme: 'arc', accent: 'azure', reduceMotion: false, lite: false, intensity: 'medium', customAccent: '#3fe6ff', look: 2 },
  transparency: {
    mode: 'standard',
    level: 'glass',
    opacity: { orb: 0.7, command: 0.85, conversation: 0.85, settings: 0.95, notifications: 0.85, tools: 0.9 },
    nativeBlur: true,
    blur: 14,
    glow: 1,
    shadow: 1,
    radius: 4
  },
  companion: {
    enabled: true,
    style: 'orb',
    size: 72,
    alwaysOnTop: true,
    allSpaces: true,
    showOnLaunch: true,
    rememberPosition: true,
    snap: true,
    hotkey: 'Control+Alt+J',
    display: null,
    followCursor: false,
    positions: {},
    panel: { width: 440, height: 620 },
    smartHide: { games: 'hide', video: 'hide', presentations: 'hide', fullscreen: 'dim' },
    quickActions: ['schedule', 'open-calendar', 'gmail', 'tasks', 'open-app', 'system', 'finance', 'memory', 'new-chat']
  },
  awareness: { mode: 'off', suggestions: 'occasional', excluded: [] },
  autonomy: { level: 2, paused: false, dailyAgentRuns: 20, concurrency: 2 },
  notifications: { taskDue: true, lowBattery: true, replyWhenHidden: true, failedActions: false },
  personality: { humour: 55, sarcasm: 35, formality: 60, initiative: 40, teasing: 25, contextual: true, professional: false },
  studio: { disabled: [], confirmAboveUsd: 0, monthlyUsd: 25 },
  performance: { notify: { deadlines: true, overdue: true, stalled: true, atRisk: true, habits: true, reports: true, recommendations: false }, deadlineDays: 3, maxPerDay: 3, workHours: { start: 9, end: 21 }, stalledDays: 10, weeklyHours: [3, 2, 2, 2, 2, 2, 3] },
  archive: { analysis: { onDevice: true, ocr: true, cloud: 'off' }, access: { assistant: true, intelligence: true, finance: true, memory: true } },
  plugins: { canva: { clientId: '', redirect: 'http://127.0.0.1:3001/oauth/redirect' }, notion: { clientId: '', redirect: 'http://localhost:3002/notion/callback' }, gmailVia: null },
  monitor: { intervalSec: 3, paused: false, tempUnit: 'C', alerts: { enabled: true, cpu: 90, memory: 90, battery: 15, storageFreeGb: 10, sustainSec: 60, thermal: 'heavy' } },
  memory: { autoExtract: true, retentionDays: 0, askBeforeSensitive: true, graphAiCalls: 4 },
  profile: { honorific: '', units: 'metric', responseStyle: 'balanced', about: '' },
  scripts: [],
  google: { clientId: '' },
  calendarSource: 'auto',
  micOnLaunch: true,
  launchAtLogin: false,
  hotkey: 'Alt+Space',
  remote: { access: 'off' },
  account: { serverUrl: '' }, // '' = the server built into this copy of JARVIS
  briefing: { enabled: false, time: '07:30', notify: true, voice: false },
  browser: { mode: 'ask', browser: 'safari' },
  vision: { model: '', liveSeconds: 0 }
}

export function deepMerge<T>(base: T, patch: unknown): T {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return (patch as T) ?? base
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) }
  for (const [k, v] of Object.entries(patch as Record<string, unknown>)) {
    const b = (base as Record<string, unknown>)[k]
    out[k] = b && typeof b === 'object' && !Array.isArray(b) && v && typeof v === 'object' && !Array.isArray(v) ? deepMerge(b, v) : v
  }
  return out as T
}

export class SettingsRepo {
  constructor(private db: Db) {}

  get(): Settings {
    const row = this.db.select().from(settings).where(eq(settings.key, 'app')).get()
    return parseSettings(row?.value)
  }

  update(patch: Partial<Settings>): Settings {
    const next = deepMerge(this.get(), patch)
    // permissions is a flat map that should be replaced key-by-key, which deepMerge already does.
    this.db
      .insert(settings)
      .values({ key: 'app', value: JSON.stringify(next) })
      .onConflictDoUpdate({ target: settings.key, set: { value: JSON.stringify(next) } })
      .run()
    return next
  }
}

/** Stored settings JSON (or nothing) merged over the defaults. */
export function parseSettings(json: string | null | undefined): Settings {
  return deepMerge(DEFAULT_SETTINGS, json ? migrateLegacy(JSON.parse(json)) : {})
}

/** Settings saved by v0.1 used provider "openai-compatible" + openaiBaseUrl for every OpenAI-style endpoint. */
function migrateLegacy(raw: Record<string, unknown>): Record<string, unknown> {
  const out = { ...raw }
  if (out.provider === 'openai-compatible') {
    const base = String(out.openaiBaseUrl ?? '')
    out.provider = /api\.openai\.com/.test(base) ? 'openai' : 'custom'
    if (out.provider === 'custom') {
      out.customBaseUrl = base
      out.customModel = out.openaiModel
    }
  }
  delete out.openaiBaseUrl
  // Home-screen redesign (look 2): the old default accent (cyan) moves to Holo blue once; a choice
  // made after that is kept.
  const ap = out.appearance as Record<string, unknown> | undefined
  if (ap && !ap.look) out.appearance = { ...ap, accent: ap.accent === 'cyan' ? 'azure' : ap.accent, look: 2 }
  // Groq retired llama-3.1-8b-instant (model_not_found), which silently broke memory extraction.
  if (out.groqUtilityModel === 'llama-3.1-8b-instant') out.groqUtilityModel = 'openai/gpt-oss-20b'
  // calendar_update was renamed update_calendar_event; keep the user's choice for it.
  const perms = out.permissions as Record<string, unknown> | undefined
  if (perms && 'calendar_update' in perms) {
    out.permissions = { update_calendar_event: perms.calendar_update, ...perms }
    delete (out.permissions as Record<string, unknown>).calendar_update
  }
  return out
}
