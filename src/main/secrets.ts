// API keys are encrypted with an OS-backed cipher (Electron safeStorage -> macOS Keychain)
// before they touch disk. Plaintext never crosses IPC: the renderer can only set, clear,
// and read a "configured + last four characters" status.
import { eq } from 'drizzle-orm'
import type { SecretName, SecretStatus } from '@shared/types'
import { secrets } from './db/schema'
import { now, type Db } from './db/client'

/** What to do when macOS blocks the Keychain (usual after an update): the saved keys are still there. */
export const UNLOCK_HELP = 'Quit JARVIS from the menu bar, open it again, and click “Always Allow” when macOS asks about “JARVIS Safe Storage”.'

export interface Cipher {
  isAvailable(): boolean
  encrypt(plain: string): Buffer
  decrypt(data: Buffer): string
}

/** Environment variables accepted as a fallback when no key is stored in the vault. */
export const SECRET_ENV: Record<SecretName, string> = {
  groq: 'GROQ_API_KEY',
  anthropic: 'ANTHROPIC_API_KEY',
  openai: 'OPENAI_API_KEY',
  custom: 'JARVIS_CUSTOM_API_KEY',
  tavily: 'TAVILY_API_KEY',
  elevenlabs: 'ELEVENLABS_API_KEY',
  google_client_secret: 'GOOGLE_CLIENT_SECRET',
  google_oauth: 'JARVIS_GOOGLE_OAUTH', // tokens: never expected in the environment
  google_oauth_calendar: 'JARVIS_GOOGLE_OAUTH_CALENDAR',
  account_session: 'JARVIS_ACCOUNT_SESSION', // account tokens: never expected in the environment
  account_device: 'JARVIS_ACCOUNT_DEVICE',
  notion: 'NOTION_TOKEN',
  notion_client_secret: 'NOTION_CLIENT_SECRET',
  notion_oauth: 'JARVIS_NOTION_OAUTH',
  canva_client_secret: 'CANVA_CLIENT_SECRET',
  canva_oauth: 'JARVIS_CANVA_OAUTH', // tokens: never expected in the environment
  runway: 'RUNWAYML_API_SECRET',
  gemini: 'GEMINI_API_KEY',
  nasa_ads: 'ADS_API_TOKEN',
  twelvedata: 'TWELVE_DATA_API_KEY',
  alphavantage: 'ALPHAVANTAGE_API_KEY',
  hockeytech: 'JARVIS_HOCKEYTECH_KEYS', // JSON {league: key}, issued by each league; never bundled
  bland: 'BLAND_API_KEY',
  github: 'JARVIS_GITHUB_TOKEN', // its own name on purpose: a developer's GITHUB_TOKEN is not picked up
  hibp: 'HIBP_API_KEY'
}

export const SECRET_NAMES: SecretName[] = ['groq', 'anthropic', 'openai', 'custom', 'tavily', 'elevenlabs', 'google_client_secret', 'google_oauth', 'google_oauth_calendar', 'notion', 'notion_client_secret', 'notion_oauth', 'canva_client_secret', 'canva_oauth', 'runway', 'gemini', 'nasa_ads', 'twelvedata', 'alphavantage', 'github', 'hibp']

export class SecretVault {
  private cache = new Map<SecretName, string>()
  constructor(
    private db: Db,
    private cipher: Cipher,
    /** The server turns off environment fallback and supplies keys per plan instead. */
    private opts: { env?: boolean; fallback?: (name: SecretName) => string | null } = {}
  ) {}

  set(name: SecretName, value: string): SecretStatus {
    const v = value.trim()
    if (!v) return this.clear(name)
    if (!this.cipher.isAvailable()) throw new Error(`macOS is blocking JARVIS from its secure storage, so nothing was saved. ${UNLOCK_HELP}`)
    const ciphertext = this.cipher.encrypt(v).toString('base64')
    const hint = v.length > 8 ? v.slice(-4) : null
    this.db
      .insert(secrets)
      .values({ name, ciphertext, hint, updatedAt: now() })
      .onConflictDoUpdate({ target: secrets.name, set: { ciphertext, hint, updatedAt: now() } })
      .run()
    this.cache.set(name, v)
    return { name, configured: true, hint }
  }

  clear(name: SecretName): SecretStatus {
    this.db.delete(secrets).where(eq(secrets.name, name)).run()
    this.cache.delete(name)
    return { name, configured: false, hint: null }
  }

  /** Main-process only. Never send the return value over IPC or into a prompt. */
  get(name: SecretName): string | null {
    return this.stored(name) ?? this.opts.fallback?.(name) ?? this.fromEnv(name)
  }

  private stored(name: SecretName): string | null {
    if (this.cache.has(name)) return this.cache.get(name)!
    const row = this.db.select().from(secrets).where(eq(secrets.name, name)).get()
    if (!row) return null
    try {
      const v = this.cipher.decrypt(Buffer.from(row.ciphertext, 'base64'))
      this.cache.set(name, v)
      return v
    } catch {
      // Undecryptable (e.g. Keychain item changed): treat as missing rather than crash.
      return null
    }
  }

  private fromEnv(name: SecretName): string | null {
    if (this.opts.env === false) return null
    const v = process.env[SECRET_ENV[name]]?.trim()
    return v ? v : null
  }

  /** The stored value only (no environment fallback): what this Mac would share with the account. */
  local(name: SecretName): string | null {
    return this.stored(name)
  }

  /** Where a key comes from (for diagnostics); never the key itself. */
  source(name: SecretName): 'keychain' | 'environment' | 'none' {
    return this.stored(name) ? 'keychain' : this.fromEnv(name) ? 'environment' : 'none'
  }

  status(): SecretStatus[] {
    const rows = new Map(this.db.select().from(secrets).all().map((r) => [r.name, r]))
    return SECRET_NAMES.map((name) => {
      if (rows.has(name)) return { name, configured: true, hint: rows.get(name)?.hint ?? null }
      const env = this.fromEnv(name)
      return { name, configured: !!env, hint: env ? `env ${SECRET_ENV[name]}` : null }
    })
  }
}
