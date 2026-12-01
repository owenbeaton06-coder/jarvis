// Application registry: every Owen Corp product is described by a manifest (who it is, what it may
// ask for, what it offers and what each feature requires). Manifests live in code (owen/apps/*) and
// are upserted on boot; an administrator can disable an app without a deploy.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import type { Sql } from '../sql'

export const SCOPES = {
  'profile:read': 'Read your Owen ID name and email',
  'app-data': "Store and sync this product's own data (its private namespace)",
  'memory.shared:read': 'Read memories you choose to share across Owen Corp products',
  'memory.shared:write': 'Offer memories for sharing across products (you approve what is shared)',
  'billing:read': 'See your Owen plan and this product’s entitlements and usage',
  'ai:use': 'Use Owen AI Core on your behalf, within your plan',
  'computer.browser': 'Operate your web browser on this computer (each product is permitted separately; sensitive actions always need your approval)'
} as const
export type Scope = keyof typeof SCOPES

export const manifestSchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]{1,30}$/),
  name: z.string().min(1).max(60),
  description: z.string().max(500),
  firstParty: z.boolean(),
  client: z.enum(['public', 'confidential']),
  /** Web origins allowed to call the platform as this app (desktop apps call without an origin). */
  origins: z.array(z.string().url()).max(20),
  scopes: z.array(z.enum(Object.keys(SCOPES) as [Scope, ...Scope[]])),
  /** Product features and the entitlement each one requires (resolved by Owen Billing). */
  features: z.array(z.object({ id: z.string().regex(/^[a-z][a-z0-9.-]*$/), name: z.string(), requires: z.string() })).max(100),
  data: z.object({
    /** The product's private namespace (its own database schema). */
    namespace: z.string().regex(/^[a-z][a-z0-9_]{1,30}$/),
    /** Shared categories this app may read when the user allows it (Owen Memory, Phase 5). */
    sharedReads: z.array(z.string()).default([])
  }),
  platforms: z.array(z.enum(['macos', 'web', 'windows', 'ios', 'android'])).default([])
})
export type AppManifest = z.infer<typeof manifestSchema>

export interface RegisteredApp {
  id: string
  name: string
  status: 'active' | 'disabled'
  manifest: AppManifest
  hasSecret: boolean
}

const hash = (s: string) => createHash('sha256').update(s).digest('hex')

export class AppRegistry {
  private cache = new Map<string, { app: RegisteredApp | null; at: number }>()
  constructor(private sql: Sql) {}

  /** Upsert manifests from code (boot). Status and secrets are left as administrators set them. */
  async sync(manifests: AppManifest[]): Promise<void> {
    for (const m of manifests) {
      const valid = manifestSchema.parse(m)
      await this.sql.query(
        'INSERT INTO owen.apps (id, name, manifest) VALUES ($1, $2, $3) ON CONFLICT (id) DO UPDATE SET name = excluded.name, manifest = excluded.manifest, updated_at = now()',
        [valid.id, valid.name, JSON.stringify(valid)]
      )
    }
    this.cache.clear()
  }

  async get(id: string): Promise<RegisteredApp | null> {
    const hit = this.cache.get(id)
    if (hit && Date.now() - hit.at < 30_000) return hit.app
    const [r] = await this.sql.query<{ id: string; name: string; status: string; manifest: AppManifest; secret_hash: string | null }>('SELECT id, name, status, manifest, secret_hash FROM owen.apps WHERE id = $1', [id])
    const app = r ? { id: r.id, name: r.name, status: r.status as RegisteredApp['status'], manifest: r.manifest, hasSecret: !!r.secret_hash } : null
    this.cache.set(id, { app, at: Date.now() })
    return app
  }

  async list(): Promise<RegisteredApp[]> {
    const rows = await this.sql.query<{ id: string; name: string; status: string; manifest: AppManifest; secret_hash: string | null }>('SELECT id, name, status, manifest, secret_hash FROM owen.apps ORDER BY created_at')
    return rows.map((r) => ({ id: r.id, name: r.name, status: r.status as RegisteredApp['status'], manifest: r.manifest, hasSecret: !!r.secret_hash }))
  }

  async setStatus(id: string, status: RegisteredApp['status']): Promise<void> {
    await this.sql.query('UPDATE owen.apps SET status = $2, updated_at = now() WHERE id = $1', [id, status])
    this.cache.delete(id)
  }

  /** A new client secret for a confidential app; shown once, stored only as a hash. */
  async rotateSecret(id: string): Promise<string> {
    const secret = `owsec_${randomBytes(32).toString('base64url')}`
    await this.sql.query('UPDATE owen.apps SET secret_hash = $2, updated_at = now() WHERE id = $1', [id, hash(secret)])
    this.cache.delete(id)
    return secret
  }

  async verifySecret(id: string, secret: string): Promise<boolean> {
    const [r] = await this.sql.query<{ secret_hash: string | null }>('SELECT secret_hash FROM owen.apps WHERE id = $1', [id])
    if (!r?.secret_hash) return false
    const a = Buffer.from(r.secret_hash)
    const b = Buffer.from(hash(secret))
    return a.length === b.length && timingSafeEqual(a, b)
  }
}
