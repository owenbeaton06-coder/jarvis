import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { OpenAICompatProvider } from '../../src/main/llm/openaiCompat'
import { harness } from './helpers'

describe('utility model', () => {
  let api: Server
  let port = 0
  const seen: { model: string; reasoning?: string }[] = []
  beforeAll(async () => {
    // OpenAI-compatible stand-in that no longer serves the retired model.
    api = createServer((req, res) => {
      let body = ''
      req.on('data', (c) => (body += c))
      req.on('end', () => {
        const b = JSON.parse(body || '{}')
        seen.push({ model: b.model, reasoning: b.reasoning_effort })
        res.setHeader('content-type', 'application/json')
        if (b.model === 'llama-3.1-8b-instant') return res.writeHead(404).end(JSON.stringify({ error: { message: 'The model `llama-3.1-8b-instant` does not exist', code: 'model_not_found' } }))
        res.end(JSON.stringify({ id: 'x', object: 'chat.completion', created: 0, model: b.model, choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: `ok from ${b.model}` } }] }))
      })
    })
    port = await new Promise<number>((r) => api.listen(0, '127.0.0.1', () => r((api.address() as AddressInfo).port)))
  })
  afterAll(() => api.close())

  it('falls back to the main model when the utility model is gone, and stays on it', async () => {
    const p = new OpenAICompatProvider('k', `http://127.0.0.1:${port}/v1`, 'openai/gpt-oss-120b', 'groq', 'llama-3.1-8b-instant')
    expect(await p.complete({ system: 's', prompt: 'p' })).toBe('ok from openai/gpt-oss-120b')
    expect(await p.complete({ system: 's', prompt: 'p' })).toBe('ok from openai/gpt-oss-120b')
    expect(seen.map((x) => x.model)).toEqual(['llama-3.1-8b-instant', 'openai/gpt-oss-120b', 'openai/gpt-oss-120b'])
    expect(seen[1].reasoning).toBe('low')
  })

  it('stored settings with the retired model migrate to gpt-oss-20b', () => {
    const h = harness()
    h.repos.db.$raw.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('app', ?)").run(JSON.stringify({ groqUtilityModel: 'llama-3.1-8b-instant' }))
    expect(h.repos.settings.get().groqUtilityModel).toBe('openai/gpt-oss-20b')
  })
})
