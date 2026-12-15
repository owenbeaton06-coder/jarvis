import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { OpenAICompatProvider } from '../../src/main/llm/openaiCompat'
import { diagnoseGroq, diagnoseVoice, keyShape } from '../../src/main/diagnostics'
import { DEFAULT_ENGINE_SETTINGS, JarvisVoiceEngine } from '../../src/main/voice/engine/engine'
import { ModelStore } from '../../src/main/voice/engine/models'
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

  it('checks the JARVIS voice on this Mac and says plainly when it is not installed', async () => {
    const h = harness()
    const none = await diagnoseVoice(null, h.repos.settings.get())
    expect(none.diag).toMatchObject({ provider: 'voice', ok: false })
    expect(none.diag.summary).toMatch(/Mac app/)
    const { mkdtempSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const engine = new JarvisVoiceEngine({ store: new ModelStore(mkdtempSync(join(tmpdir(), 'no-model-'))), settings: () => DEFAULT_ENGINE_SETTINGS, custom: () => [], cacheDir: mkdtempSync(join(tmpdir(), 'vc-')) })
    const r = await diagnoseVoice(engine, h.repos.settings.get())
    expect(r.diag.ok).toBe(false)
    expect(r.diag.steps[0]).toMatchObject({ ok: false, detail: expect.stringMatching(/Not installed/) })
    expect(r.diag.summary).toMatch(/not installed yet/)
    expect(r.clip).toBeUndefined()
  })

  it('reports missing keys (and the env var state) instead of pretending', async () => {
    const h = harness()
    const g = await diagnoseGroq(h.vault, h.repos.settings.get())
    expect(g.ok).toBe(false)
    expect(g.summary).toMatch(/No GroqCloud API key.*GROQ_API_KEY/)
  })

  it('falls back to the GROQ_API_KEY environment variable', async () => {
    const h = harness()
    process.env.GROQ_API_KEY = 'gsk_env_value_0000000000000000000000'
    try {
      expect(h.vault.source('groq')).toBe('environment')
      expect(h.vault.status().find((s) => s.name === 'groq')).toMatchObject({ configured: true, hint: 'env GROQ_API_KEY' })
    } finally {
      delete process.env.GROQ_API_KEY
    }
  })

})
