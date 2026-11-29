// Subscriptions, entitlements and usage metering. The server decides what a user may do from this
// data alone; nothing a client sends can change a plan except a verified Stripe webhook.
import type { Sql } from './sql'
import { PLAN_IDS, type Entitlements, type Plan, type PlanId } from './plans'

export interface Subscription {
  plan: PlanId
  status: string // none | active | trialing | past_due | canceled | incomplete | comped
  stripeCustomerId: string | null
  stripeSubscriptionId: string | null
  currentPeriodEnd: string | null
  cancelAtPeriodEnd: boolean
}

export type Metric = 'messages' | 'research'

export class LimitError extends Error {
  readonly statusCode = 402
}

const ACTIVE = new Set(['active', 'trialing', 'past_due', 'comped'])

export class Commerce {
  constructor(
    private sql: Sql,
    readonly plans: Record<PlanId, Plan>,
    /** Accounts that always get Ultra (the operator), by email. */
    private comped: Set<string> = new Set()
  ) {}

  async subscription(userId: string, email?: string | null): Promise<Subscription> {
    const [r] = await this.sql.query<{ plan: string; status: string; stripe_customer_id: string | null; stripe_subscription_id: string | null; current_period_end: Date | null; cancel_at_period_end: boolean }>(
      'SELECT plan, status, stripe_customer_id, stripe_subscription_id, current_period_end, cancel_at_period_end FROM jarvis.subscriptions WHERE user_id = $1',
      [userId]
    )
    if (email && this.comped.has(email.toLowerCase())) return { plan: 'ultra', status: 'comped', stripeCustomerId: r?.stripe_customer_id ?? null, stripeSubscriptionId: null, currentPeriodEnd: null, cancelAtPeriodEnd: false }
    if (!r) return { plan: 'free', status: 'none', stripeCustomerId: null, stripeSubscriptionId: null, currentPeriodEnd: null, cancelAtPeriodEnd: false }
    const plan = (PLAN_IDS as readonly string[]).includes(r.plan) && ACTIVE.has(r.status) ? (r.plan as PlanId) : 'free'
    return { plan, status: r.status, stripeCustomerId: r.stripe_customer_id, stripeSubscriptionId: r.stripe_subscription_id, currentPeriodEnd: r.current_period_end ? new Date(r.current_period_end).toISOString() : null, cancelAtPeriodEnd: r.cancel_at_period_end }
  }

  async entitlements(userId: string, email?: string | null): Promise<{ plan: PlanId; entitlements: Entitlements }> {
    const s = await this.subscription(userId, email)
    return { plan: s.plan, entitlements: this.plans[s.plan].entitlements }
  }

  async setSubscription(userId: string, s: Partial<Omit<Subscription, 'currentPeriodEnd'>> & { currentPeriodEnd?: string | null }): Promise<void> {
    await this.sql.query(
      `INSERT INTO jarvis.subscriptions (user_id, plan, status, stripe_customer_id, stripe_subscription_id, current_period_end, cancel_at_period_end, updated_at)
       VALUES ($1, coalesce($2, 'free'), coalesce($3, 'none'), $4, $5, $6, coalesce($7, false), now())
       ON CONFLICT (user_id) DO UPDATE SET
         plan = coalesce($2, jarvis.subscriptions.plan), status = coalesce($3, jarvis.subscriptions.status),
         stripe_customer_id = coalesce($4, jarvis.subscriptions.stripe_customer_id), stripe_subscription_id = coalesce($5, jarvis.subscriptions.stripe_subscription_id),
         current_period_end = coalesce($6, jarvis.subscriptions.current_period_end), cancel_at_period_end = coalesce($7, jarvis.subscriptions.cancel_at_period_end), updated_at = now()`,
      [userId, s.plan ?? null, s.status ?? null, s.stripeCustomerId ?? null, s.stripeSubscriptionId ?? null, s.currentPeriodEnd ?? null, s.cancelAtPeriodEnd ?? null]
    )
  }

  async userForCustomer(customerId: string): Promise<string | null> {
    const [r] = await this.sql.query<{ user_id: string }>('SELECT user_id FROM jarvis.subscriptions WHERE stripe_customer_id = $1', [customerId])
    return r?.user_id ?? null
  }

  // ---------------- usage ----------------

  private today(): string {
    return new Date().toISOString().slice(0, 10)
  }

  async usage(userId: string): Promise<Record<Metric, number>> {
    const rows = await this.sql.query<{ metric: Metric; count: number }>('SELECT metric, count FROM jarvis.usage WHERE user_id = $1 AND day = $2', [userId, this.today()])
    return { messages: 0, research: 0, ...Object.fromEntries(rows.map((r) => [r.metric, Number(r.count)])) }
  }

  /**
   * Count one use against today's allowance, atomically. Throws LimitError (HTTP 402) when the
   * plan's daily limit is reached, without counting it.
   */
  async consume(userId: string, metric: Metric, limit: number): Promise<number> {
    if (limit === 0) throw new LimitError(metric === 'messages' ? 'Your plan does not include JARVIS-hosted AI. Add your own AI key in Settings, or upgrade.' : 'Research is not included in your plan.')
    const rows = await this.sql.query<{ count: number }>(
      `INSERT INTO jarvis.usage (user_id, day, metric, count) VALUES ($1, $2, $3, 1)
       ON CONFLICT (user_id, day, metric) DO UPDATE SET count = jarvis.usage.count + 1
       WHERE $4::int < 0 OR jarvis.usage.count < $4::int
       RETURNING count`,
      [userId, this.today(), metric, limit]
    )
    if (!rows.length) {
      const what = metric === 'messages' ? `${limit} AI messages` : `${limit} research reports`
      throw new LimitError(`You have used today's ${what} on your plan. The allowance resets at midnight UTC — or upgrade for more, or add your own AI key in Settings.`)
    }
    return Number(rows[0].count)
  }

  /** Idempotency for webhooks: true the first time an event id is seen. */
  async firstTime(eventId: string, type: string, userId: string | null): Promise<boolean> {
    const rows = await this.sql.query('INSERT INTO jarvis.billing_events (id, type, user_id) VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING RETURNING id', [eventId, type, userId])
    return rows.length > 0
  }
}
