import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { dateWindows, MAX_LOOKBACK_DAYS, WINDOW_DAYS } from '../../src/main/tools/info'
import { toSpec } from '../../src/main/tools/registry'
import { OpenAICompatProvider, recoverFailedGeneration } from '../../src/main/llm/openaiCompat'
import { harness } from './helpers'

const dayMs = 86400000
const span = (w: { start: string; end: string }) => Math.round((Date.parse(w.end) - Date.parse(w.start)) / dayMs) + 1

describe('date windows', () => {
  it('7 and 30 days are one window; 365 days is 13 contiguous windows of ≤30 days', () => {
    const today = new Date(2026, 10, 29)
    expect(dateWindows(7, today)).toEqual([{ start: '2026-11-23', end: '2026-11-29' }])
    expect(dateWindows(30, today)).toEqual([{ start: '2026-10-31', end: '2026-11-29' }])
    const w = dateWindows(365, today)
    expect(w).toHaveLength(13)
    expect(w.every((x) => span(x) <= WINDOW_DAYS)).toBe(true)
    expect(w.reduce((n, x) => n + span(x), 0)).toBe(365)
    for (let i = 1; i < w.length; i++) expect(Date.parse(w[i - 1].start) - Date.parse(w[i].end)).toBe(dayMs) // no gaps or overlaps
    expect(w.at(-1)!.start).toBe('2025-11-30')
  })
})

describe('web_search tool', () => {
  let server: Server
  let bodies: Record<string, unknown>[] = []
  beforeAll(async () => {
    // Stand-in for api.tavily.com/search that records exactly what JARVIS sends.
    server = createServer((req, res) => {
      let data = ''
      req.on('data', (c) => (data += c))
      req.on('end', () => {
        const b = JSON.parse(data)
        bodies.push(b)
        const n = bodies.length
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ results: [{ title: `Result ${n}`, url: `https://example.org/${b.start_date ?? 'any'}`, content: `About ${b.query}`, score: 0.5, published_date: b.end_date ?? null }, { title: 'Shared', url: 'https://example.org/shared', content: 'dup', score: 0.1 }] }))
      })
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    process.env.JARVIS_TAVILY_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })
  afterAll(() => {
    delete process.env.JARVIS_TAVILY_URL
    server.close()
  })
  beforeEach(() => (bodies = []))

  const run = async (input: Record<string, unknown>) => {
    const h = harness()
    h.vault.set('tavily', 'tvly-test-key-000000000000')
    return h.registry.execute('web_search', input, { conversationId: 1 })
  }

  it('the schema sent to the model (and validated by Groq) allows 1–365 days', () => {
    const h = harness()
    const spec = toSpec(h.registry.get('web_search')!)
    const days = (spec.inputSchema.properties as Record<string, { maximum: number; minimum: number }>).days
    expect(days).toMatchObject({ minimum: 1, maximum: MAX_LOOKBACK_DAYS })
  })

  it('days=7: one request with a 7-day start_date/end_date window, never the old `days` field', async () => {
    const r = await run({ query: 'AI regulation', topic: 'news', days: 7 })
    expect(r.status).toBe('ok')
    expect(bodies).toHaveLength(1)
    expect(bodies[0]).not.toHaveProperty('days')
    expect(span({ start: bodies[0].start_date as string, end: bodies[0].end_date as string })).toBe(7)
    expect(r.content).toMatch(/Coverage: .* \(7 days\)/)
  })

  it('days=30: one request covering 30 days', async () => {
    await run({ query: 'solid-state batteries', days: 30 })
    expect(bodies).toHaveLength(1)
    expect(span({ start: bodies[0].start_date as string, end: bodies[0].end_date as string })).toBe(30)
  })

  it('days=365: split into 13 supported ≤30-day searches, merged and de-duplicated, results reach the model', async () => {
    const r = await run({ query: 'Anthropic funding', topic: 'news', days: 365 })
    expect(r.status).toBe('ok')
    expect(bodies).toHaveLength(13)
    expect(bodies.every((b) => !('days' in b) && span({ start: b.start_date as string, end: b.end_date as string }) <= 30)).toBe(true)
    expect(bodies.every((b) => b.search_depth === 'basic')).toBe(true)
    expect(r.content).toMatch(/13 searches of ≤30 days/)
    expect((r.content.match(/example\.org\/shared/g) ?? []).length).toBeLessThanOrEqual(1) // duplicate URL merged
    expect(r.output?.citations?.length).toBeGreaterThan(5)
  })

  it('news without days defaults to the last 7 days; general research without days has no date filter', async () => {
    await run({ query: 'markets', topic: 'news' })
    expect(span({ start: bodies[0].start_date as string, end: bodies[0].end_date as string })).toBe(7)
    bodies = []
    await run({ query: 'history of the transistor' })
    expect(bodies[0]).not.toHaveProperty('start_date')
  })

  it('out-of-range days are rejected before any request, with an understandable message', async () => {
    const r = await run({ query: 'x', days: 500 })
    expect(r.isError).toBe(true)
    expect(r.content).toMatch(/days must be at most 365 \(got 500\)/)
    expect(r.content).toMatch(/call web_search again/)
    expect(bodies).toHaveLength(0)
  })
})

describe('Groq tool_use_failed recovery', () => {
  const groqError = (gen: unknown) => ({
    message: '400 Tool call validation failed: parameters for tool web_search did not match schema',
    error: { message: 'Tool call validation failed', type: 'invalid_request_error', code: 'tool_use_failed', failed_generation: JSON.stringify(gen) }
  })

  it('recovers the attempted call from failed_generation', () => {
    const b = recoverFailedGeneration(groqError([{ name: 'web_search', arguments: { query: 'q', days: 400 } }]), ['web_search'])
    expect(b).toEqual([{ type: 'tool_use', id: expect.any(String), name: 'web_search', input: { query: 'q', days: 400 } }])
    expect(recoverFailedGeneration(groqError([{ name: 'rm_rf', arguments: {} }]), ['web_search'])).toBeNull() // unknown tools are dropped
    expect(recoverFailedGeneration({ message: 'x', error: {} }, ['web_search'])).toBeNull()
  })

  let server: Server
  let hits = 0
  beforeAll(async () => {
    // Behaves like Groq when the model keeps generating an out-of-schema argument.
    server = createServer((req, res) => {
      hits++
      res.writeHead(400, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { message: 'tool call validation failed: parameters for tool web_search did not match schema: errors: [`/days`: maximum: got 500, want 365]', type: 'invalid_request_error', code: 'tool_use_failed', failed_generation: JSON.stringify([{ name: 'web_search', arguments: { query: 'AI news', topic: 'news', days: 500 } }]) } }))
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  })
  afterAll(() => server.close())

  it('after one retry, hands the call to JARVIS’s validator instead of failing the turn', async () => {
    const p = new OpenAICompatProvider('k', `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, 'm', 'groq')
    const r = await p.run({ system: 's', messages: [{ role: 'user', content: [{ type: 'text', text: 'news' }] }], tools: [{ name: 'web_search', description: 'd', inputSchema: z.toJSONSchema(z.object({ query: z.string() })) as Record<string, unknown> }] })
    expect(hits).toBe(2)
    expect(r.stopReason).toBe('tool_use')
    expect(r.message.content[0]).toMatchObject({ type: 'tool_use', name: 'web_search', input: { days: 500 } })
    const h = harness()
    const exec = await h.registry.execute('web_search', (r.message.content[0] as { input: unknown }).input, { conversationId: 1 })
    expect(exec.content).toMatch(/days must be at most 365 \(got 500\)/)
  })
})
