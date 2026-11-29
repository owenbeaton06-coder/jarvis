// API keys are encrypted with an OS-backed cipher (Electron safeStorage -> macOS Keychain)
// before they touch disk. Plaintext never crosses IPC: the renderer can only set, clear,
// and read a "configured + last four characters" status.
import { eq } from 'drizzle-orm'
import type { SecretName, SecretStatus } from '@shared/types'
import { secrets } from './db/schema'
import { now, type Db } from './db/client'

export interface Cipher {
  isAvailable(): boolean
  encrypt(plain: string): Buffer
  decrypt(data: Buffer): string
}

export const SECRET_NAMES: SecretName[] = ['groq', 'anthropic', 'openai', 'custom', 'tavily', 'fishaudio', 'elevenlabs']

export class SecretVault {
  private cache = new Map<SecretName, string>()
  constructor(
    private db: Db,
    private cipher: Cipher
  ) {}

  set(name: SecretName, value: string): SecretStatus {
    const v = value.trim()
    if (!v) return this.clear(name)
    if (!this.cipher.isAvailable()) throw new Error('Secure storage is unavailable on this system; refusing to store the key in plaintext.')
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
    if (this.cache.has(name)) return this.cache.get(name)!
    const row = this.db.select().from(secrets).where(eq(secrets.name, name)).get()
    if (!row) return null
    const v = this.cipher.decrypt(Buffer.from(row.ciphertext, 'base64'))
    this.cache.set(name, v)
    return v
  }

  status(): SecretStatus[] {
    const rows = new Map(this.db.select().from(secrets).all().map((r) => [r.name, r]))
    return SECRET_NAMES.map((name) => ({ name, configured: rows.has(name), hint: rows.get(name)?.hint ?? null }))
  }
}
