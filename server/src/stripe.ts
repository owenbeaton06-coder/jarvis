// Stripe over its REST API (no card data ever touches JARVIS): Checkout for new subscriptions,
// the Customer Portal for plan changes, cancellation, payment methods and invoices, and signed
// webhooks as the only way a plan changes.
import { createHmac, timingSafeEqual } from 'node:crypto'

export class StripeClient {
  constructor(private secretKey: string) {}

  private async call<T>(method: 'GET' | 'POST', path: string, params?: Record<string, string | number | boolean | undefined>): Promise<T> {
    const body = params ? new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined).map(([k, v]): [string, string] => [k, String(v)])) : undefined
    const url = method === 'GET' && body ? `https://api.stripe.com/v1${path}?${body}` : `https://api.stripe.com/v1${path}`
    const res = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${this.secretKey}`, 'Stripe-Version': '2025-08-27.basil', ...(method === 'POST' ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) },
      body: method === 'POST' ? body : undefined,
      signal: AbortSignal.timeout(20000)
    })
    const json = (await res.json().catch(() => ({}))) as T & { error?: { message?: string } }
    if (!res.ok) throw new Error(`Stripe: ${json.error?.message ?? res.status}`)
    return json
  }

  createCustomer(email: string | null, userId: string) {
    return this.call<{ id: string }>('POST', '/customers', { email: email ?? undefined, 'metadata[jarvis_user]': userId })
  }

  checkout(p: { customer: string; price: string; userId: string; successUrl: string; cancelUrl: string }) {
    return this.call<{ id: string; url: string }>('POST', '/checkout/sessions', {
      mode: 'subscription',
      customer: p.customer,
      client_reference_id: p.userId,
      'line_items[0][price]': p.price,
      'line_items[0][quantity]': 1,
      'subscription_data[metadata][jarvis_user]': p.userId,
      'metadata[jarvis_user]': p.userId,
      allow_promotion_codes: true,
      billing_address_collection: 'auto',
      success_url: p.successUrl,
      cancel_url: p.cancelUrl
    })
  }

  /** The Customer Portal; with a subscription id it opens straight on "change plan" (Stripe shows the proration first). */
  portal(p: { customer: string; returnUrl: string; changePlanOf?: string }) {
    return this.call<{ url: string }>('POST', '/billing_portal/sessions', {
      customer: p.customer,
      return_url: p.returnUrl,
      ...(p.changePlanOf ? { 'flow_data[type]': 'subscription_update', 'flow_data[subscription_update][subscription]': p.changePlanOf } : {})
    })
  }

  invoices(customer: string) {
    return this.call<{ data: { id: string; number: string | null; status: string; total: number; currency: string; created: number; hosted_invoice_url: string | null; invoice_pdf: string | null }[] }>('GET', '/invoices', { customer, limit: 24 })
  }

  subscription(id: string) {
    return this.call<StripeSubscription>('GET', `/subscriptions/${id}`)
  }
}

export interface StripeSubscription {
  id: string
  customer: string
  status: string
  cancel_at_period_end: boolean
  metadata?: Record<string, string>
  items: { data: { price: { id: string }; current_period_end?: number }[] }
  current_period_end?: number
}

/** Verify a Stripe-Signature header (HMAC-SHA256 of "timestamp.payload") and the timestamp's freshness. */
export function verifyStripeSignature(payload: string, header: string | undefined, secret: string, toleranceSec = 300, now = Date.now()): boolean {
  if (!header) return false
  const parts = Object.fromEntries(header.split(',').map((kv) => kv.split('=', 2) as [string, string]).filter((kv) => kv.length === 2)) as Record<string, string>
  const t = Number(parts.t)
  const sigs = header.split(',').filter((kv) => kv.startsWith('v1=')).map((kv) => kv.slice(3))
  if (!t || !sigs.length || Math.abs(now / 1000 - t) > toleranceSec) return false
  const expected = Buffer.from(createHmac('sha256', secret).update(`${t}.${payload}`).digest('hex'))
  return sigs.some((s) => {
    const b = Buffer.from(s)
    return b.length === expected.length && timingSafeEqual(b, expected)
  })
}
