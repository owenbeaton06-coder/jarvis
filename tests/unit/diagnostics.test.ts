import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { OpenAICompatProvider } from '../../src/main/llm/openaiCompat'
import { diagnoseFish, diagnoseGroq, keyShape, looksLikeMp3 } from '../../src/main/diagnostics'
import { harness } from './helpers'

describe('connection check with slash-containing model IDs (the Groq "model not found" bug)', () => {
  let server: Server
  const seen: string[] = []
  beforeAll(async () => {
    // Behaves like the provider: the model list works, but /models/openai%2Fgpt-oss-120b is a 404.
    server = createServer((req, res) => {
      seen.push(req.url!)
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'content-type': 'application/json' })
        return res.end(JSON.stringify({ object: 'list', data: [{ id: 'openai/gpt-oss-120b', object: 'model' }, { id: 'llama-3.3-70b-versatile', object: 'model' }] }))
      }
      res.writeHead(404, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { message: 'Unknown request URL', type: 'invalid_request_error' } }))
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  })
  afterAll(() => server.close())

  it('verifies via the model list, never the encoded /models/{id} path', async () => {
    const port = (server.address() as AddressInfo).port
    await new OpenAICompatProvider('k', `http://127.0.0.1:${port}/v1`, 'openai/gpt-oss-120b', 'groq').ping()
    expect(seen).toEqual(['/v1/models'])
  })

  it('reports an unavailable model clearly', async () => {
    const port = (server.address() as AddressInfo).port
    await expect(new OpenAICompatProvider('k', `http://127.0.0.1:${port}/v1`, 'nonexistent-model', 'groq').ping()).rejects.toThrow(/isn't available.*openai\/gpt-oss-120b/)
  })
})

describe('provider diagnostics (real HTTP, keys never exposed)', () => {
  it('describes key shape without revealing the key', () => {
    const shape = keyShape(' gsk_abc123 \n', 'gsk_')
    expect(shape).toMatchObject({ keyPresent: true, keyHasWhitespace: true, keyExpectedPrefix: false })
    expect(JSON.stringify(shape)).not.toContain('abc123')
  })

  it('captures Groq’s real HTTP 401 and message for a bad key', async () => {
    const h = harness()
    const key = 'gsk_SECRETVALUE_should_never_appear_0000000000'
    h.vault.set('groq', key)
    const d = await diagnoseGroq(h.vault, h.repos.settings.get())
    expect(d.ok).toBe(false)
    expect(d.steps[0]).toMatchObject({ name: 'GET /models (authentication)', ok: false, status: 401 })
    expect(d.steps[0].detail).toMatch(/Invalid API Key/i)
    expect(d.summary).toMatch(/rejected/)
    expect(JSON.stringify(d)).not.toContain('SECRETVALUE')
    expect(d.config).toMatchObject({ baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-120b', keySource: 'keychain', keyExpectedPrefix: true })
  })

  it('captures Fish Audio’s real HTTP 401 for a bad key', async () => {
    const h = harness()
    h.vault.set('fishaudio', 'FISHSECRET_should_never_appear_0000')
    const { diag } = await diagnoseFish(h.vault, h.repos.settings.get())
    expect(diag.steps[0]).toMatchObject({ ok: false, status: 401 })
    expect(diag.steps[0].detail).toMatch(/Invalid token/i)
    expect(JSON.stringify(diag)).not.toContain('FISHSECRET')
    expect(diag.config).toMatchObject({ endpoint: 'https://api.fish.audio/v1/tts', testModel: 's2.1-pro-free' })
  })

  it('reports missing keys (and the env var state) instead of pretending', async () => {
    const h = harness()
    const g = await diagnoseGroq(h.vault, h.repos.settings.get())
    const f = await diagnoseFish(h.vault, h.repos.settings.get())
    expect(g.ok).toBe(false)
    expect(g.summary).toMatch(/No GroqCloud API key.*GROQ_API_KEY/)
    expect(f.diag.summary).toMatch(/No Fish Audio API key.*FISH_API_KEY/)
  })

  it('falls back to GROQ_API_KEY / FISH_API_KEY environment variables', async () => {
    const h = harness()
    process.env.GROQ_API_KEY = 'gsk_env_value_0000000000000000000000'
    try {
      expect(h.vault.source('groq')).toBe('environment')
      expect(h.vault.status().find((s) => s.name === 'groq')).toMatchObject({ configured: true, hint: 'env GROQ_API_KEY' })
    } finally {
      delete process.env.GROQ_API_KEY
    }
  })

  it('recognises MP3 audio', () => {
    expect(looksLikeMp3(new Uint8Array([0x49, 0x44, 0x33, 4, 0]))).toBe(true)
    expect(looksLikeMp3(new Uint8Array([0xff, 0xfb, 0x90, 0, 0]))).toBe(true)
    expect(looksLikeMp3(new TextEncoder().encode('{"status":401}'))).toBe(false)
  })
})
