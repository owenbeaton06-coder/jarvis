// Web Push (iPhone Home Screen app, desktop browsers). Payloads are encrypted for the one browser that
// subscribed. The signing keys are made on first use and stored sealed with the master key.
import webpush from 'web-push'
import { z } from 'zod'
import { DEFAULT_PUSH, PUSH_CATEGORIES, type PushCategory } from '../../src/shared/mobile'
import type { SecretBox } from './crypto'
import type { Sql } from './sql'

/** Only the browser vendors' push services: the server never posts to an address a client made up. */
const HOSTS = /^(?:fcm\.googleapis\.com|android\.googleapis\.com|updates\.push\.services\.mozilla\.com|(?:[a-z0-9-]+\.)*push\.apple\.com|(?:[a-z0-9-]+\.)+notify\.windows\.com)$/
export const subscriptionSchema = z.object({
  endpoint: z.string().max(1000).refine((s) => {
    try {
      const u = new URL(s)
      return u.protocol === 'https:' && !u.port && !u.username && HOSTS.test(u.hostname)
    } catch {
      return false
    }
  }, 'not a known push service'),
  keys: z.object({ p256dh: z.string().regex(/^[\w-]{80,100}={0,2}$/), auth: z.string().regex(/^[\w-]{20,30}={0,2}$/) })
})
export type Subscription = z.infer<typeof subscriptionSchema>
export interface PushMessage { category: PushCategory; title: string; body: string; url?: string; tag?: string }
type Sender = (sub: Subscription, payload: string, vapid: { subject: string; publicKey: string; privateKey: string }) => Promise<unknown>
const MAX_PER_USER = 10

export class PushService {
  private keys: Promise<{ publicKey: string; privateKey: string }> | null = null
  constructor(
    private sql: Sql,
    private box: SecretBox,
    private subject: string,
    private log: (msg: string, err?: unknown) => void = () => undefined,
    private sender: Sender = (sub, payload, vapidDetails) => webpush.sendNotification(sub, payload, { vapidDetails, TTL: 12 * 3600, urgency: 'high', timeout: 15_000 })
  ) {}

  private vapid() {
    return (this.keys ??= (async () => {
      const read = async () => (await this.sql.query<{ value: string }>("SELECT value FROM jarvis.server_state WHERE key = 'vapid'"))[0]
      if (!(await read())) await this.sql.query("INSERT INTO jarvis.server_state (key, value) VALUES ('vapid', $1) ON CONFLICT (key) DO NOTHING", [this.box.seal(JSON.stringify(webpush.generateVAPIDKeys()), 'server/vapid')])
      return JSON.parse(this.box.open((await read())!.value, 'server/vapid')) as { publicKey: string; privateKey: string }
    })().catch((e) => {
      this.keys = null
      throw e
    }))
  }
  async publicKey(): Promise<string> {
    return (await this.vapid()).publicKey
  }

  /** One row per browser; signing in as someone else on the same browser moves it to them. */
  async subscribe(userId: string, sub: Subscription, categories: PushCategory[] = DEFAULT_PUSH): Promise<void> {
    await this.sql.query(
      `INSERT INTO jarvis.push_subscriptions (endpoint, user_id, p256dh, auth, categories) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, categories = excluded.categories`,
      [sub.endpoint, userId, sub.keys.p256dh, sub.keys.auth, JSON.stringify(categories)]
    )
    await this.sql.query('DELETE FROM jarvis.push_subscriptions WHERE user_id = $1 AND endpoint NOT IN (SELECT endpoint FROM jarvis.push_subscriptions WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2)', [userId, MAX_PER_USER])
  }
  async categories(userId: string, endpoint: string): Promise<PushCategory[] | null> {
    const [r] = await this.sql.query<{ categories: PushCategory[] }>('SELECT categories FROM jarvis.push_subscriptions WHERE user_id = $1 AND endpoint = $2', [userId, endpoint])
    return r ? r.categories.filter((c) => PUSH_CATEGORIES.includes(c)) : null
  }
  async unsubscribe(userId: string, endpoint: string): Promise<void> {
    await this.sql.query('DELETE FROM jarvis.push_subscriptions WHERE user_id = $1 AND endpoint = $2', [userId, endpoint])
  }

  /** Returns how many browsers accepted it. A subscription the push service says is gone is removed. */
  async send(userId: string, m: PushMessage, only?: string): Promise<number> {
    const rows = await this.sql.query<{ endpoint: string; p256dh: string; auth: string; categories: PushCategory[] }>('SELECT endpoint, p256dh, auth, categories FROM jarvis.push_subscriptions WHERE user_id = $1', [userId])
    const to = rows.filter((r) => (only ? r.endpoint === only : r.categories.includes(m.category)))
    if (!to.length) return 0
    const vapid = { subject: this.subject, ...(await this.vapid()) }
    const payload = JSON.stringify({ title: m.title.slice(0, 120), body: m.body.slice(0, 300), url: m.url ?? '/app', tag: m.tag ?? m.category })
    const sent = await Promise.all(
      to.map(async (r) => {
        try {
          await this.sender({ endpoint: r.endpoint, keys: { p256dh: r.p256dh, auth: r.auth } }, payload, vapid)
          return 1
        } catch (e) {
          const code = (e as { statusCode?: number }).statusCode
          if (code === 404 || code === 410) await this.unsubscribe(userId, r.endpoint)
          else this.log(`push failed (${code ?? 'network'})`, e)
          return 0
        }
      })
    )
    return sent.reduce<number>((a, b) => a + b, 0)
  }
}
