import { createHmac } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Hub } from '../src/hub'
import { SecretBox } from '../src/crypto'
import { migrate } from '../src/schema'
import { pgliteSql, type Sql } from '../src/sql'
import { jwtVerifier, SupabaseAdmin } from '../src/auth'
import { buildServer } from '../src/http'
import { Bus } from '../src/bus'
import { Commerce } from '../src/commerce'
import { loadPlans } from '../src/plans'
import { verifyStripeSignature, type StripeClient } from '../src/stripe'
import { WorkspaceManager } from '../src/workspaces'

const ISS = 'https://b.supabase.co/auth/v1'
const U = '44444444-4444-4444-8444-444444444444'
const OWNER = '55555555-5555-4555-8555-555555555555'
const WHSEC = 'whsec_test_secret'
const plans = loadPlans({ STRIPE_PRICE_PLUS: 'price_plus', STRIPE_PRICE_PRO: 'price_pro', STRIPE_PRICE_ULTRA: 'price_ultra' } as NodeJS.ProcessEnv)

let sql: Sql
let hub: Hub
let commerce: Commerce
let app: Awaited<ReturnType<typeof buildServer>>['app']
let manager: WorkspaceManager
let sign: (sub: string, email: string) => Promise<string>
const stripeCalls: { fn: string; args: unknown }[] = []
const fakeStripe = {
  createCustomer: async (email: string | null, userId: string) => (stripeCalls.push({ fn: 'createCustomer', args: { email, userId } }), { id: 'cus_1' }),
  checkout: async (p: unknown) => (stripeCalls.push({ fn: 'checkout', args: p }), { id: 'cs_1', url: 'https://checkout.stripe.com/c/cs_1' }),
  portal: async (p: unknown) => (stripeCalls.push({ fn: 'portal', args: p }), { url: 'https://billing.stripe.com/p/session_1' }),
  invoices: async () => ({ data: [{ id: 'in_1', number: 'J-0001', status: 'paid', total: 1999, currency: 'cad', created: 1764460800, hosted_invoice_url: 'https://invoice.stripe.com/i/1', invoice_pdf: null }] }),
  subscription: async (id: string) => ({ id, customer: 'cus_1', status: 'active', cancel_at_period_end: false, metadata: { jarvis_user: U }, items: { data: [{ price: { id: 'price_pro' }, current_period_end: 1767139200 }] } })
} as unknown as StripeClient

function signed(event: object, secret = WHSEC, t = Math.floor(Date.now() / 1000)) {
  const payload = JSON.stringify(event)
  return { payload, header: `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${payload}`).digest('hex')}` }
}

beforeAll(async () => {
  sql = await pgliteSql()
  await migrate(sql)
  const box = new SecretBox(Buffer.alloc(32, 5).toString('base64'))
  hub = new Hub(sql, box)
  commerce = new Commerce(sql, plans, new Set(['owner@example.com']))
  const bus = new Bus()
  const { publicKey, privateKey } = await generateKeyPair('ES256')
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k', alg: 'ES256' }
  sign = (sub, email) => new SignJWT({ role: 'authenticated', email }).setProtectedHeader({ alg: 'ES256', kid: 'k' }).setSubject(sub).setIssuer(ISS).setAudience('authenticated').setIssuedAt().setExpirationTime('10m').sign(privateKey)
  manager = new WorkspaceManager({ hub, bus, box, dataDir: mkdtempSync(join(tmpdir(), 'jarvis-bill-')), modelsDir: '/none', log: () => undefined, commerce, operator: { groq: 'gsk_operator_key_for_tests' } })
  app = (
    await buildServer({
      hub,
      bus,
      commerce,
      workspaces: manager,
      billing: { stripe: fakeStripe, webhookSecret: WHSEC, siteUrl: 'https://jarvis.test', log: () => undefined },
      verifier: jwtVerifier({ issuer: ISS, key: createLocalJWKSet({ keys: [jwk] }) }),
      admin: new SupabaseAdmin('https://b.supabase.co', 'anon', null, null),
      config: { supabaseUrl: 'https://b.supabase.co', supabaseAnonKey: 'anon', siteUrl: 'https://jarvis.test', version: 't' }
    })
  ).app
})
afterAll(async () => {
  await app.close()
  await manager.closeAll()
  await sql.close()
})
beforeEach(async () => {
  stripeCalls.length = 0
  await sql.query('DELETE FROM jarvis.subscriptions')
  await sql.query('DELETE FROM jarvis.usage')
  await sql.query('DELETE FROM jarvis.billing_events')
})

const headers = async (sub = U, email = 'user@example.com') => ({ authorization: `Bearer ${await sign(sub, email)}` })

describe('plans', () => {
  it('are configurable without code changes', () => {
    const p = loadPlans({ JARVIS_PLANS_JSON: JSON.stringify({ plus: { price: { amount: 12.99 }, entitlements: { dailyMessages: 300 } } }) } as NodeJS.ProcessEnv)
    expect(p.plus.price).toEqual({ amount: 12.99, currency: 'CAD', interval: 'month' })
    expect(p.plus.entitlements.dailyMessages).toBe(300)
    expect(p.plus.entitlements.sync).toBe(true)
    expect(p.pro.price.amount).toBe(19.99)
  })
  it('are public, with purchasability reflecting configured Stripe prices', async () => {
    const res = (await app.inject({ method: 'GET', url: '/api/plans' })).json()
    expect(res.plans.map((p: { id: string; price: { amount: number } }) => [p.id, p.price.amount])).toEqual([['free', 0], ['plus', 9.99], ['pro', 19.99], ['ultra', 34.99]])
    expect(res.plans.every((p: { purchasable: boolean }) => p.purchasable)).toBe(true)
  })
})

describe('usage limits', () => {
  it('count atomically and stop at the limit without counting the refused use', async () => {
    for (let i = 0; i < 3; i++) await commerce.consume(U, 'research', 3)
    await expect(commerce.consume(U, 'research', 3)).rejects.toThrow(/today's 3 research/)
    expect((await commerce.usage(U)).research).toBe(3)
    // Concurrent requests cannot overshoot.
    const results = await Promise.allSettled(Array.from({ length: 10 }, () => commerce.consume(OWNER, 'messages', 5)))
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(5)
    expect((await commerce.usage(OWNER)).messages).toBe(5)
  })

  it('meter hosted AI on the server: the 21st free message is refused with 402', async () => {
    const h = await headers()
    // Isolate the metering decision from the network: the provider is reachable, sending is a no-op.
    const ws = await manager.get(U)
    const sent: string[] = []
    ;(ws as any).providers.canSend = () => ({ ok: true })
    ;(ws as any).orchestrator.send = (text: string) => (sent.push(text), { conversationId: 1, done: Promise.resolve() })
    for (let i = 0; i < 20; i++) expect((await app.inject({ method: 'POST', url: '/api/rpc', headers: h, payload: { method: 'chat.send', args: [`hello ${i}`] } })).statusCode).toBe(200)
    const over = await app.inject({ method: 'POST', url: '/api/rpc', headers: h, payload: { method: 'chat.send', args: ['one more'] } })
    expect(over.statusCode).toBe(402)
    expect(over.json().error).toMatch(/20 AI messages/)
    expect(sent).toHaveLength(20) // the refused message never reached the AI
    const ent = (await app.inject({ method: 'GET', url: '/api/entitlements', headers: h })).json()
    expect(ent).toMatchObject({ plan: 'free', usage: { messages: 20 } })
    // A paid plan raises the limit immediately (entitlements are re-read on every request).
    await commerce.setSubscription(U, { plan: 'plus', status: 'active' })
    expect((await app.inject({ method: 'POST', url: '/api/rpc', headers: h, payload: { method: 'chat.send', args: ['now on plus'] } })).statusCode).toBe(200)
    await commerce.setSubscription(U, { plan: 'free', status: 'canceled' })
  })

  it('never meters a user who brings their own key', async () => {
    const h = await headers()
    await app.inject({ method: 'POST', url: '/api/rpc', headers: h, payload: { method: 'secrets.set', args: ['groq', 'gsk_users_own_key_123456'] } })
    for (let i = 0; i < 3; i++) expect((await app.inject({ method: 'POST', url: '/api/rpc', headers: h, payload: { method: 'chat.send', args: ['own key'] } })).statusCode).toBe(200)
    expect((await commerce.usage(U)).messages).toBe(0)
    await app.inject({ method: 'POST', url: '/api/rpc', headers: h, payload: { method: 'secrets.clear', args: ['groq'] } })
  })
})

describe('Mac sync is a plan feature', () => {
  it('is refused on Free and allowed on Plus', async () => {
    const h = await headers()
    expect((await app.inject({ method: 'GET', url: '/api/sync/pull?since=0', headers: h })).statusCode).toBe(402)
    await commerce.setSubscription(U, { plan: 'plus', status: 'active' })
    expect((await app.inject({ method: 'GET', url: '/api/sync/pull?since=0', headers: h })).statusCode).toBe(200)
  })
  it('is always on for comped operator accounts', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/sync/pull?since=0', headers: await headers(OWNER, 'Owner@Example.com') })).statusCode).toBe(200)
  })
})

describe('Stripe', () => {
  it('verifies webhook signatures and their freshness', () => {
    const { payload, header } = signed({ id: 'evt' })
    expect(verifyStripeSignature(payload, header, WHSEC)).toBe(true)
    expect(verifyStripeSignature(payload, header, 'whsec_other')).toBe(false)
    expect(verifyStripeSignature(payload + ' ', header, WHSEC)).toBe(false)
    const old = signed({ id: 'evt' }, WHSEC, Math.floor(Date.now() / 1000) - 3600)
    expect(verifyStripeSignature(old.payload, old.header, WHSEC)).toBe(false)
  })

  it('rejects unsigned webhooks: a plan can only change through Stripe', async () => {
    const { payload } = signed({ id: 'evt_forged', type: 'customer.subscription.updated', data: { object: {} } })
    const r = await app.inject({ method: 'POST', url: '/api/billing/webhook', headers: { 'content-type': 'application/json', 'stripe-signature': 't=1,v1=00' }, payload })
    expect(r.statusCode).toBe(400)
  })

  it('starts Checkout for a new subscriber and the portal for an existing one', async () => {
    const h = await headers()
    const r = await app.inject({ method: 'POST', url: '/api/billing/checkout', headers: h, payload: { plan: 'pro' } })
    expect(r.json().url).toContain('checkout.stripe.com')
    expect(stripeCalls.find((c) => c.fn === 'checkout')?.args).toMatchObject({ customer: 'cus_1', price: 'price_pro', userId: U })
    await commerce.setSubscription(U, { plan: 'pro', status: 'active', stripeSubscriptionId: 'sub_1' })
    const again = await app.inject({ method: 'POST', url: '/api/billing/checkout', headers: h, payload: { plan: 'ultra' } })
    expect(again.json().url).toContain('billing.stripe.com')
    expect(stripeCalls.at(-1)).toMatchObject({ fn: 'portal', args: { changePlanOf: 'sub_1' } })
    expect((await app.inject({ method: 'POST', url: '/api/billing/checkout', headers: h, payload: { plan: 'free' } })).statusCode).toBe(400)
  })

  it('applies a completed checkout, tells the user, and later handles cancellation', async () => {
    const done = signed({ id: 'evt_1', type: 'checkout.session.completed', data: { object: { client_reference_id: U, customer: 'cus_1', subscription: 'sub_1' } } })
    const r = await app.inject({ method: 'POST', url: '/api/billing/webhook', headers: { 'content-type': 'application/json', 'stripe-signature': done.header }, payload: done.payload })
    expect(r.statusCode).toBe(200)
    expect(await commerce.subscription(U)).toMatchObject({ plan: 'pro', status: 'active', stripeCustomerId: 'cus_1' })
    const notes = (await hub.pull(U, 0, 1000)).records.filter((x) => x.entity === 'notification').map((x) => x.data!.title)
    expect(notes).toContain("You're now on JARVIS Pro")
    // Replaying the same event changes nothing.
    await app.inject({ method: 'POST', url: '/api/billing/webhook', headers: { 'content-type': 'application/json', 'stripe-signature': done.header }, payload: done.payload })
    const del = signed({ id: 'evt_2', type: 'customer.subscription.deleted', data: { object: { id: 'sub_1', customer: 'cus_1', status: 'canceled', cancel_at_period_end: false, items: { data: [{ price: { id: 'price_pro' } }] } } } })
    await app.inject({ method: 'POST', url: '/api/billing/webhook', headers: { 'content-type': 'application/json', 'stripe-signature': del.header }, payload: del.payload })
    expect((await commerce.subscription(U)).plan).toBe('free')
    const bill = (await app.inject({ method: 'GET', url: '/api/billing', headers: await headers() })).json()
    expect(bill.invoices[0]).toMatchObject({ number: 'J-0001', total: 19.99, currency: 'CAD' })
  })
})
