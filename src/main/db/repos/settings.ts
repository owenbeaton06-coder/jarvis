import { eq } from 'drizzle-orm'
import type { Settings } from '@shared/types'
import { settings } from '../schema'
import type { Db } from '../client'

export const DEFAULT_SETTINGS: Settings = {
  userName: '',
  provider: 'anthropic',
  anthropicModel: 'claude-opus-5-5',
  utilityModel: 'claude-haiku-5-5',
  effort: 'low',
  openaiBaseUrl: 'https://api.openai.com/v1',
  openaiModel: 'gpt-5.1',
  location: null,
  voice: {
    tts: 'macsay',
    macVoice: 'Daniel',
    openaiVoice: 'onyx',
    elevenVoiceId: '',
    rate: 185,
    speakResponses: true,
    wakeWordEnabled: true,
    wakeThreshold: 0.5,
    continuous: true,
    stt: 'local',
    whisperModel: 'base.en'
  },
  permissions: {},
  newsFeeds: [
    'https://feeds.bbci.co.uk/news/world/rss.xml',
    'https://feeds.npr.org/1001/rss.xml',
    'https://www.cbc.ca/webfeed/rss/rss-topstories'
  ],
  devEnv: { app: 'Cursor', path: '' },
  allowedFolders: [],
  appearance: { accent: 'cyan', reduceMotion: false },
  micOnLaunch: true,
  launchAtLogin: false,
  hotkey: 'Alt+Space'
}

function deepMerge<T>(base: T, patch: unknown): T {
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
    return deepMerge(DEFAULT_SETTINGS, row ? JSON.parse(row.value) : {})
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
