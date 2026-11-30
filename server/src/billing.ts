// Plans, entitlements and billing routes. Checkout and plan changes happen on Stripe's own pages
// (which show the price and any proration before anything is charged); plans change only when a
// signed Stripe webhook says so.
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import type { Principal } from './auth'
import type { Bus } from './bus'
import { LimitError, type Commerce } from './commerce'
import type { Hub } from './hub'
import { PLAN_IDS, planForPrice, publicPlans, type PlanId } from './plans'
import { verifyStripeSignature, type StripeClient, type StripeSubscription } from './stripe'

export interface BillingDeps {
  commerce: Commerce
  hub: Hub
  bus: Bus
  stripe: StripeClient | null
  webhookSecret: string | null
  siteUrl: string
  /** The user's data changed on the hub (refresh their web workspace). */
  changed?: (userId: string) => void
  /** Owen Corp audit log (plan changes are security-relevant account events). */
  audit?: (userId: string, action: string, details: Record<string, unknown>) => Promise<void>
  log: (msg: string, err?: unknown) => void
}

declare module 'fastify' {
  interface FastifyRequest {
    user: Principal
  }
}

/** Public: plans for the pricing page. */
export function publicBillingRoutes(app: FastifyInstance, d: BillingDeps): void {
  app.get('/api/plans', async () => ({ plans: publicPlans(d.commerce.plans), billing: !!d.stripe }))

  // The webhook needs the raw body to verify Stripe's signature.
  app.register(async (raw) => {
    raw.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => done(null, body))
    raw.post('/api/billing/webhook', { config: { rateLimit: { max: 300, timeWindow: '1 minute' } } }, async (req, reply) => {
      if (!d.webhookSecret) return reply.status(503).send({ error: 'Billing is not configured.' })
      const payload = req.body as string
      if (!verifyStripeSignature(payload, req.headers['stripe-signature'] as string | undefined, d.webhookSecret)) return reply.status(400).send({ error: 'Invalid signature.' })
      const event = JSON.parse(payload) as { id: string; type: string; data: { object: Record<string, unknown> } }
      await handleEvent(d, event)
      return { received: true }
    })
  })
}

async function handleEvent(d: BillingDeps, event: { id: string; type: string; data: { object: Record<string, unknown> } }): Promise<void> {
  const o = event.data.object
  let userId: string | null = null
  if (event.type === 'checkout.session.completed') {
    userId = (o.client_reference_id as string) ?? null
    if (!userId || !(await d.commerce.firstTime(event.id, event.type, userId))) return
    await d.commerce.setSubscription(userId, { stripeCustomerId: o.customer as string, stripeSubscriptionId: (o.subscription as string) ?? null })
    if (o.subscription && d.stripe) await applySubscription(d, userId, await d.stripe.subscription(o.subscription as string))
    return
  }
  if (event.type.startsWith('customer.subscription.')) {
    const sub = o as unknown as StripeSubscription
    userId = sub.metadata?.jarvis_user ?? (await d.commerce.userForCustomer(sub.customer))
    if (!userId || !(await d.commerce.firstTime(event.id, event.type, userId))) return
    await applySubscription(d, userId, event.type === 'customer.subscription.deleted' ? { ...sub, status: 'canceled' } : sub)
    return
  }
  await d.commerce.firstTime(event.id, event.type, null)
}

async function applySubscription(d: BillingDeps, userId: string, sub: StripeSubscription): Promise<void> {
  const before = (await d.commerce.subscription(userId)).plan
  const item = sub.items?.data?.[0]
  const plan: PlanId = sub.status === 'canceled' ? 'free' : (planForPrice(d.commerce.plans, item?.price.id) ?? 'free')
  const end = item?.current_period_end ?? sub.current_period_end
  await d.commerce.setSubscription(userId, {
    plan,
    status: sub.status,
    stripeCustomerId: sub.customer,
    stripeSubscriptionId: sub.id,
    currentPeriodEnd: end ? new Date(end * 1000).toISOString() : null,
    cancelAtPeriodEnd: !!sub.cancel_at_period_end
  })
  const after = (await d.commerce.subscription(userId)).plan
  if (after !== before || sub.cancel_at_period_end) await d.audit?.(userId, 'billing.subscription-changed', { from: before, to: after, status: sub.status, cancelAtPeriodEnd: !!sub.cancel_at_period_end }).catch(() => undefined)
  const name = d.commerce.plans[after].name
  const title = after !== before ? `You're now on ${name}` : sub.cancel_at_period_end ? `${name} will end at the close of this billing period` : sub.status === 'past_due' ? 'Payment failed: please update your card' : null
  if (title) await d.hub.notify(userId, { kind: 'billing', title, body: after !== before ? `Your plan changed from ${d.commerce.plans[before].name} to ${name}. Limits update immediately on every device.` : 'Manage it any time in Settings → Account → Subscription.', level: sub.status === 'past_due' ? 'warn' : 'info' })
  d.changed?.(userId)
  d.bus.publish(userId, { type: 'entitlements' })
  d.bus.publish(userId, { type: 'sync', rev: await d.hub.revision(userId) })
}

/** Signed-in: the account's plan, usage, invoices, and the doors to Stripe. */
export function billingRoutes(api: FastifyInstance, d: BillingDeps): void {
  const summary = async (u: Principal) => {
    const s = await d.commerce.subscription(u.userId, u.email)
    return { plan: s.plan, planName: d.commerce.plans[s.plan].name, status: s.status, renewsAt: s.currentPeriodEnd, cancelAtPeriodEnd: s.cancelAtPeriodEnd, entitlements: d.commerce.plans[s.plan].entitlements, usage: await d.commerce.usage(u.userId), billing: !!d.stripe, managedByStripe: !!s.stripeSubscriptionId }
  }
  api.get('/api/entitlements', async (req) => summary(req.user))
  api.get('/api/billing', async (req) => {
    const base = await summary(req.user)
    const s = await d.commerce.subscription(req.user.userId)
    const invoices = d.stripe && s.stripeCustomerId ? (await d.stripe.invoices(s.stripeCustomerId).catch(() => ({ data: [] }))).data.map((i) => ({ id: i.id, number: i.number, status: i.status, total: i.total / 100, currency: i.currency.toUpperCase(), date: new Date(i.created * 1000).toISOString(), url: i.hosted_invoice_url, pdf: i.invoice_pdf })) : []
    return { ...base, invoices }
  })
  api.post('/api/billing/checkout', { config: { rateLimit: { max: 20, timeWindow: '10 minutes' } } }, async (req, reply) => {
    if (!d.stripe) return reply.status(503).send({ error: 'Subscriptions are not available on this server yet.' })
    const { plan } = z.object({ plan: z.enum(PLAN_IDS).exclude(['free']) }).parse(req.body)
    const price = d.commerce.plans[plan].stripePriceId
    if (!price) return reply.status(400).send({ error: `${d.commerce.plans[plan].name} is not available for purchase yet.` })
    const s = await d.commerce.subscription(req.user.userId, req.user.email)
    if (s.status === 'comped') return reply.status(400).send({ error: 'Your account has complimentary JARVIS Ultra; there is nothing to buy.' })
    let customer = s.stripeCustomerId
    if (!customer) {
      customer = (await d.stripe.createCustomer(req.user.email, req.user.userId)).id
      await d.commerce.setSubscription(req.user.userId, { stripeCustomerId: customer })
    }
    // Already subscribed: change plans in the portal, where Stripe shows the prorated amount first.
    if (s.stripeSubscriptionId && s.plan !== 'free') return { url: (await d.stripe.portal({ customer, returnUrl: `${d.siteUrl}/account`, changePlanOf: s.stripeSubscriptionId })).url }
    return { url: (await d.stripe.checkout({ customer, price, userId: req.user.userId, successUrl: `${d.siteUrl}/account?checkout=success`, cancelUrl: `${d.siteUrl}/pricing?checkout=cancelled` })).url }
  })
  api.post('/api/billing/portal', async (req, reply) => {
    if (!d.stripe) return reply.status(503).send({ error: 'Subscriptions are not available on this server yet.' })
    const s = await d.commerce.subscription(req.user.userId)
    if (!s.stripeCustomerId) return reply.status(400).send({ error: 'There is no billing history on this account yet.' })
    return { url: (await d.stripe.portal({ customer: s.stripeCustomerId, returnUrl: `${d.siteUrl}/account` })).url }
  })
}

export { LimitError }
export const notificationUid = () => randomUUID().replace(/-/g, '')
