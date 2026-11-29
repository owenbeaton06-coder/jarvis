// The website's public demo: a taste of JARVIS's conversation with no account. It has no tools, no
// memory and no access to anyone's data; it answers from the model alone. Limits per visitor (IP),
// per day, and a global daily cap keep the operator's AI costs bounded.
import type { FastifyInstance } from 'fastify'
import OpenAI from 'openai'
import { z } from 'zod'

const SYSTEM = `You are J.A.R.V.I.S., a personal AI assistant: articulate, composed, precise, quietly witty, British in manner. You are running as a PUBLIC DEMO on the JARVIS website.
In this demo you have no tools, no internet access, no memory of the visitor, and no access to any personal data, email, calendar or computer. Never pretend otherwise: if asked to do something that needs those, explain briefly what JARVIS does with them once the visitor creates an account or installs the Mac app (long-term memory, research with citations, Gmail and Calendar, Mac automation, voice with a wake word, sync between Mac and web).
Keep answers under 150 words. Do not ask for or accept personal information, passwords or keys. Today is ${'{date}'}.`

const body = z.object({ messages: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().min(1).max(1200) })).min(1).max(12) })

export interface DemoOptions {
  key: string | null
  model?: string
  perIpWindow?: number // messages per 10 minutes
  perIpDay?: number
  dailyCap?: number
  baseUrl?: string
}

export function demoRoutes(app: FastifyInstance, o: DemoOptions): void {
  const client = o.key ? new OpenAI({ apiKey: o.key, baseURL: o.baseUrl ?? 'https://api.groq.com/openai/v1', timeout: 30000, maxRetries: 1 }) : null
  const perWindow = o.perIpWindow ?? 8
  const perDay = o.perIpDay ?? 25
  const cap = o.dailyCap ?? 300
  let day = ''
  let total = 0
  const visitors = new Map<string, { day: number; recent: number[] }>()

  app.get('/api/demo', async () => ({ available: !!client && total < cap, perDay }))
  app.post('/api/demo/chat', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req, reply) => {
    if (!client) return reply.status(503).send({ error: 'The live demo is offline right now. Create a free account to try JARVIS with your own workspace.' })
    // Validate before counting, so a malformed request never uses up anyone's allowance.
    const parsed = body.safeParse(req.body)
    if (!parsed.success) return reply.status(400).send({ error: 'Messages must be under 1,200 characters.' })
    const { messages } = parsed.data
    const today = new Date().toISOString().slice(0, 10)
    if (today !== day) {
      day = today
      total = 0
      visitors.clear()
    }
    const ip = req.ip
    const v = visitors.get(ip) ?? { day: 0, recent: [] }
    const now = Date.now()
    v.recent = v.recent.filter((t) => now - t < 10 * 60_000)
    if (total >= cap) return reply.status(429).send({ error: 'The demo has reached its limit for today. Create a free account to keep talking to JARVIS.' })
    if (v.day >= perDay) return reply.status(429).send({ error: `That's the demo's ${perDay} messages for today. A free account gives you your own JARVIS with memory.` })
    if (v.recent.length >= perWindow) return reply.status(429).send({ error: 'A short pause, if you please: the demo allows a few messages every ten minutes.' })
    v.day += 1
    v.recent.push(now)
    visitors.set(ip, v)
    total += 1
    if (visitors.size > 50_000) visitors.clear()
    try {
      const res = await client.chat.completions.create({
        model: o.model ?? 'openai/gpt-oss-20b',
        max_tokens: 400,
        temperature: 0.6,
        messages: [{ role: 'system', content: SYSTEM.replace('{date}', new Date().toDateString()) }, ...messages.slice(-8)],
        ...({ reasoning_effort: 'low' } as object)
      })
      const reply_ = res.choices[0]?.message?.content?.trim()
      if (!reply_) throw new Error('empty')
      return { reply: reply_, remaining: Math.max(0, perDay - v.day) }
    } catch {
      return reply.status(502).send({ error: 'JARVIS could not answer just now. Please try again in a moment.' })
    }
  })
}
