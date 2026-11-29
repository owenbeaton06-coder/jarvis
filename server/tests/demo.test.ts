import { createServer, type Server } from 'node:http'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import Fastify from 'fastify'
import { demoRoutes } from '../src/demo'

// A stand-in for the model API, recording what JARVIS sends.
let upstream: Server
const requests: { tools?: unknown; messages: { role: string }[]; max_tokens: number }[] = []
beforeAll(async () => {
  upstream = createServer((req, res) => {
    let b = ''
    req.on('data', (c) => (b += c))
    req.on('end', () => {
      requests.push(JSON.parse(b))
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ id: 'x', object: 'chat.completion', created: 1, model: 'm', choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: 'At your service.' } }] }))
    })
  })
  await new Promise<void>((r) => upstream.listen(0, r))
})
afterAll(() => upstream.close())

async function app(opts: Partial<Parameters<typeof demoRoutes>[1]> = {}) {
  const a = Fastify()
  const port = (upstream.address() as { port: number }).port
  demoRoutes(a, { key: 'demo-key', baseUrl: `http://127.0.0.1:${port}/v1`, perIpWindow: 3, perIpDay: 5, dailyCap: 7, ...opts })
  return a
}
const ask = (a: Awaited<ReturnType<typeof app>>, ip = '1.1.1.1', content = 'Hello') => a.inject({ method: 'POST', url: '/api/demo/chat', remoteAddress: ip, payload: { messages: [{ role: 'user', content }] } })

describe('website demo', () => {
  it('answers with the persona, no tools, and a short answer budget', async () => {
    const a = await app()
    const r = await ask(a)
    expect(r.json()).toEqual({ reply: 'At your service.', remaining: 4 })
    const sent = requests.at(-1)!
    expect(sent.tools).toBeUndefined()
    expect(sent.messages[0].role).toBe('system')
    expect(sent.max_tokens).toBeLessThanOrEqual(400)
  })
  it('limits each visitor per ten minutes, and the whole demo per day', async () => {
    const a = await app()
    for (let i = 0; i < 3; i++) expect((await ask(a, '2.2.2.2')).statusCode).toBe(200)
    const slow = await ask(a, '2.2.2.2')
    expect(slow.statusCode).toBe(429)
    expect(slow.json().error).toMatch(/few messages every ten minutes/)
    for (let i = 0; i < 4; i++) await ask(a, `3.3.3.${i}`)
    const capped = await ask(a, '9.9.9.9')
    expect(capped.statusCode).toBe(429)
    expect(capped.json().error).toMatch(/limit for today/)
  })
  it('rejects oversized input and is honest when it has no key', async () => {
    const a = await app()
    expect((await ask(a, '4.4.4.4', 'x'.repeat(5000))).statusCode).toBe(400)
    const off = await app({ key: null })
    const r = await ask(off)
    expect(r.statusCode).toBe(503)
    expect(r.json().error).toMatch(/offline/)
    expect((await off.inject({ url: '/api/demo' })).json().available).toBe(false)
  })
})
