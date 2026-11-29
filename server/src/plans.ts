// Subscription tiers: names, prices, marketing features and the limits the server enforces.
// Everything here can be overridden without code changes by setting JARVIS_PLANS_JSON to a JSON
// object keyed by plan id (deep-merged over these defaults), e.g. to change a price or a limit.
import { z } from 'zod'

export const PLAN_IDS = ['free', 'plus', 'pro', 'ultra'] as const
export type PlanId = (typeof PLAN_IDS)[number]

export interface Entitlements {
  /** JARVIS's own AI key is used when the user has not added theirs. */
  hostedAi: boolean
  /** Hosted AI messages per day (0 = none; -1 = unlimited). Own keys are never metered. */
  dailyMessages: number
  /** Research reports per day on hosted AI (-1 = unlimited). */
  dailyResearch: number
  /** Long-term memories kept (-1 = unlimited). */
  memoryLimit: number
  /** Sync between the Mac app and the website. */
  sync: boolean
  gmail: boolean
  vision: boolean
  screen: boolean
  agents: boolean
  automation: boolean
  workflows: boolean
  finance: boolean
  multiAgent: boolean
  priority: boolean
  experimental: boolean
}

export interface Plan {
  id: PlanId
  name: string
  tagline: string
  price: { amount: number; currency: string; interval: 'month' }
  /** Stripe Price id (set per deployment; free has none). */
  stripePriceId: string | null
  highlights: string[]
  entitlements: Entitlements
}

const base: Entitlements = { hostedAi: true, dailyMessages: 20, dailyResearch: 2, memoryLimit: 200, sync: false, gmail: false, vision: false, screen: false, agents: false, automation: false, workflows: false, finance: false, multiAgent: false, priority: false, experimental: false }

export const DEFAULT_PLANS: Record<PlanId, Plan> = {
  free: {
    id: 'free',
    name: 'JARVIS Free',
    tagline: 'Experience JARVIS.',
    price: { amount: 0, currency: 'CAD', interval: 'month' },
    stripePriceId: null,
    highlights: ['20 AI messages a day', 'Basic long-term memory (200 memories)', 'Website access', 'Mac app with your own AI keys', '2 research reports a day'],
    entitlements: base
  },
  plus: {
    id: 'plus',
    name: 'JARVIS Plus',
    tagline: 'Everyday personal AI.',
    price: { amount: 9.99, currency: 'CAD', interval: 'month' },
    stripePriceId: null,
    highlights: ['200 AI messages a day', 'Expanded memory (2,000 memories)', 'Sync between Mac and web', 'Gmail and Google Calendar', 'Voice conversations', '10 research reports a day'],
    entitlements: { ...base, dailyMessages: 200, dailyResearch: 10, memoryLimit: 2000, sync: true, gmail: true }
  },
  pro: {
    id: 'pro',
    name: 'JARVIS Pro',
    tagline: 'Advanced personal intelligence.',
    price: { amount: 19.99, currency: 'CAD', interval: 'month' },
    stripePriceId: null,
    highlights: ['Everything in Plus', '600 AI messages a day', 'Agent mode and workflows', 'JARVIS Vision and screen awareness', 'Computer automation', 'Financial intelligence', 'Advanced research (40 a day)'],
    entitlements: { ...base, dailyMessages: 600, dailyResearch: 40, memoryLimit: 10000, sync: true, gmail: true, vision: true, screen: true, agents: true, automation: true, workflows: true, finance: true }
  },
  ultra: {
    id: 'ultra',
    name: 'JARVIS Ultra',
    tagline: 'Maximum JARVIS.',
    price: { amount: 34.99, currency: 'CAD', interval: 'month' },
    stripePriceId: null,
    highlights: ['Everything in Pro', '2,000 AI messages a day', 'Unlimited memory', 'Multi-agent coordination', 'Priority processing where available', 'Experimental features first'],
    entitlements: { ...base, dailyMessages: 2000, dailyResearch: 150, memoryLimit: -1, sync: true, gmail: true, vision: true, screen: true, agents: true, automation: true, workflows: true, finance: true, multiAgent: true, priority: true, experimental: true }
  }
}

const override = z.partialRecord(z.enum(PLAN_IDS), z.record(z.string(), z.unknown()))

/** Plans with deployment overrides applied (JARVIS_PLANS_JSON, plus STRIPE_PRICE_PLUS / _PRO / _ULTRA). */
export function loadPlans(env: NodeJS.ProcessEnv = process.env): Record<PlanId, Plan> {
  const plans = structuredClone(DEFAULT_PLANS)
  if (env.JARVIS_PLANS_JSON) {
    const o = override.parse(JSON.parse(env.JARVIS_PLANS_JSON))
    for (const [id, patch] of Object.entries(o) as [PlanId, Record<string, unknown>][]) {
      const p = plans[id] as unknown as Record<string, unknown>
      for (const [k, v] of Object.entries(patch)) p[k] = v && typeof v === 'object' && !Array.isArray(v) && typeof p[k] === 'object' ? { ...(p[k] as object), ...v } : v
    }
  }
  for (const id of ['plus', 'pro', 'ultra'] as const) {
    const price = env[`STRIPE_PRICE_${id.toUpperCase()}`]?.trim()
    if (price) plans[id].stripePriceId = price
  }
  return plans
}

export function planForPrice(plans: Record<PlanId, Plan>, priceId: string | null | undefined): PlanId | null {
  return (Object.values(plans).find((p) => p.stripePriceId && p.stripePriceId === priceId)?.id ?? null) as PlanId | null
}

/** What a client may see about plans (no internal ids beyond what checkout needs). */
export function publicPlans(plans: Record<PlanId, Plan>) {
  return PLAN_IDS.map((id) => {
    const p = plans[id]
    return { id: p.id, name: p.name, tagline: p.tagline, price: p.price, highlights: p.highlights, entitlements: p.entitlements, purchasable: id === 'free' || !!p.stripePriceId }
  })
}
