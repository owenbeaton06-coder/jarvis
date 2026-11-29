import { describe, expect, it } from 'vitest'
import { ProviderManager, effortFor } from '../../src/main/llm/manager'
import { harness } from './helpers'
import type { MainEvent } from '../../src/shared/types'

describe('provider manager (single source of truth)', () => {
  it('is unconfigured without a key and refuses sends with a fix action', async () => {
    const h = harness()
    const events: MainEvent[] = []
    const pm = new ProviderManager(() => h.repos.settings.get(), h.vault, (e) => events.push(e))
    expect(pm.status().state).toBe('unconfigured')
    expect(pm.status().fix).toBe('settings')
    const gate = pm.canSend()
    expect(gate.ok).toBe(false)
    expect((await pm.refresh()).state).toBe('unconfigured')
  })

  it('never reports online until a real request succeeds; a bad key becomes an error (live Anthropic call)', async () => {
    const h = harness()
    h.repos.settings.update({ provider: 'anthropic' })
    const pm = new ProviderManager(() => h.repos.settings.get(), h.vault, () => undefined)
    h.vault.set('anthropic', 'sk-ant-api03-invalid-key-for-testing-000000')
    expect(pm.status().state).toBe('untested')
    expect(pm.canSend().ok).toBe(true) // untested: allowed to try
    const st = await pm.verify(false)
    expect(st.state).toBe('error')
    expect(st.message).toMatch(/rejected/)
    expect(pm.canSend().ok).toBe(false) // a rejected key blocks further sends
  })

  it('needs a model for OpenAI and a base URL for custom endpoints', () => {
    const h = harness()
    h.repos.settings.update({ provider: 'openai' })
    h.vault.set('openai', 'sk-test-0000000000000000000000')
    const pm = new ProviderManager(() => h.repos.settings.get(), h.vault, () => undefined)
    expect(pm.status().message).toMatch(/Choose a OpenAI model|Choose an? OpenAI model/)
    h.repos.settings.update({ provider: 'custom', customBaseUrl: '', customModel: 'llama3.1' })
    expect(pm.status().message).toMatch(/base URL/)
  })

  it('reports offline (not misconfigured) when the endpoint is unreachable', async () => {
    const h = harness()
    h.repos.settings.update({ provider: 'custom', customBaseUrl: 'http://127.0.0.1:9/v1', customModel: 'x' })
    const pm = new ProviderManager(() => h.repos.settings.get(), h.vault, () => undefined)
    const st = await pm.verify(false)
    expect(st.state).toBe('offline')
    expect(pm.canSend().ok).toBe(true)
  })

  it('migrates v0.1 openai-compatible settings', () => {
    const h = harness()
    h.repos.db.$raw.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('app', ?)").run(JSON.stringify({ provider: 'openai-compatible', openaiBaseUrl: 'http://localhost:11434/v1', openaiModel: 'qwen2.5' }))
    const s = h.repos.settings.get()
    expect(s.provider).toBe('custom')
    expect(s.customModel).toBe('qwen2.5')
  })

  it('raises effort in intelligence mode and lowers it in voice mode', () => {
    const h = harness()
    const s = h.repos.settings.get()
    expect(effortFor({ ...s, mode: 'intelligence' })).toBe('high')
    expect(effortFor({ ...s, mode: 'voice' })).toBe('low')
  })
})
