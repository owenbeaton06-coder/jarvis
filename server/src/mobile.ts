// Endpoints for the installable web app: push subscriptions, the Mac's status and error reports.
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { PUSH_CATEGORIES } from '../../src/shared/mobile'
import type { ErrorLog } from './errors'
import type { MacLinks } from './mac'
import { subscriptionSchema, type PushService } from './push'

export interface MobileDeps { push?: PushService; mac?: MacLinks; errors?: ErrorLog; isOwner?: (userId: string) => Promise<boolean> }
const categories = z.array(z.enum(PUSH_CATEGORIES)).max(PUSH_CATEGORIES.length)
const endpoint = z.object({ endpoint: z.string().max(1000) })

export function publicMobileRoutes(app: FastifyInstance, d: MobileDeps): void {
  // Open to signed-out pages too (sign-in can break as well), so it is small, capped and rate limited.
  app.post('/api/client-error', { bodyLimit: 16_384, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const b = z.object({ message: z.string().max(2000), stack: z.string().max(6000).nullish(), where: z.string().max(200).nullish() }).parse(req.body)
    await d.errors?.record('web', b)
    return { ok: true }
  })
}

export function mobileRoutes(api: FastifyInstance, d: MobileDeps): void {
  const uid = (req: FastifyRequest) => req.user.userId
  if (d.mac) api.get('/api/mac', async (req) => d.mac!.status(uid(req)))
  if (d.errors && d.isOwner)
    api.get('/api/errors', async (req, reply) => ((await d.isOwner!(uid(req))) ? d.errors!.list() : reply.status(403).send({ error: 'Only the owner can see this.' })))
  const push = d.push
  if (!push) return
  api.post('/api/push/status', async (req) => {
    const e = z.object({ endpoint: z.string().max(1000).nullable() }).parse(req.body).endpoint
    const c = e ? await push.categories(uid(req), e) : null
    return { publicKey: await push.publicKey(), subscribed: !!c, categories: c ?? [] }
  })
  api.put('/api/push', async (req) => {
    const b = z.object({ subscription: subscriptionSchema, categories: categories.optional() }).parse(req.body)
    await push.subscribe(uid(req), b.subscription, b.categories)
    return { ok: true }
  })
  api.post('/api/push/unsubscribe', async (req) => {
    await push.unsubscribe(uid(req), endpoint.parse(req.body).endpoint)
    return { ok: true }
  })
  api.post('/api/push/test', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (req) => ({ sent: await push.send(uid(req), { category: 'alerts', title: 'JARVIS', body: 'Notifications are working on this device.' }, endpoint.parse(req.body).endpoint) }))
}
