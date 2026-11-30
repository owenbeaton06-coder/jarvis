import { describe, expect, it } from 'vitest'
import { Orchestrator, sanitize, toViews } from '../../src/main/llm/orchestrator'
import type { LLMProvider, NeutralMessage, RunParams, TurnResult } from '../../src/main/llm/provider'
import { analyzeCommand } from '../../src/main/tools/desktop'
import { effectiveMode } from '../../src/main/tools/registry'
import { harness } from './helpers'

/** Scripted provider: each step returns the next canned turn and records what it was sent. */
class ScriptedProvider implements LLMProvider {
  readonly id = 'scripted'
  readonly model = 'scripted-1'
  calls: RunParams[] = []
  constructor(private steps: ((p: RunParams) => TurnResult)[]) {}
  async run(p: RunParams): Promise<TurnResult> {
    this.calls.push({ ...p, messages: structuredClone(p.messages) })
    const s = this.steps.shift()
    if (!s) throw new Error('script exhausted')
    const r = s(p)
    for (const b of r.message.content) if (b.type === 'text') p.onText?.(b.text)
    return r
  }
  async complete(): Promise<string> {
    return '[]'
  }
  async ping(): Promise<void> {}
  async listModels(): Promise<string[]> {
    return [this.model]
  }
}
const say = (text: string): TurnResult => ({ message: { role: 'assistant', content: [{ type: 'text', text }] }, stopReason: 'end', model: 'x' })
const call = (name: string, input: unknown, id = 'tu_' + name): TurnResult => ({
  message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] },
  stopReason: 'tool_use',
  model: 'x'
})

function orch(h: ReturnType<typeof harness>, provider: LLMProvider) {
  return new Orchestrator({ repos: h.repos, registry: h.registry, provider: () => provider, settings: () => h.repos.settings.get(), emit: h.emit, speech: () => null })
}

describe('orchestrator', () => {
  it('runs a multi-step tool loop and persists a clean, replayable history', async () => {
    const h = harness()
    const p = new ScriptedProvider([
      () => call('tasks_add', { title: 'Calibrate repulsors', priority: 'high', dueAt: '2026-12-01T09:00' }),
      () => call('tasks_list', {}),
      (params) => {
        const last = params.messages[params.messages.length - 1]
        expect(last.content[0]).toMatchObject({ type: 'tool_result' })
        return say('Added. Your list now has one high-priority item.')
      }
    ])
    const o = orch(h, p)
    const { conversationId, done } = o.send('Add a task to calibrate the repulsors by Monday, high priority')
    await done
    expect(h.repos.tasks.list()).toHaveLength(1)
    expect(h.repos.tasks.list()[0]).toMatchObject({ title: 'Calibrate repulsors', priority: 'high' })
    // Per-turn context is attached to the user message, not the system prompt.
    const first = p.calls[0]
    expect(first.system).not.toMatch(/Local time:/)
    expect(JSON.stringify(first.messages[0].content)).toMatch(/Local time:/)
    // History view merges tool steps into one assistant bubble.
    const views = o.history(conversationId)
    expect(views.map((v) => v.role)).toEqual(['user', 'assistant'])
    expect(views[1].tools.map((t) => `${t.name}:${t.status}`)).toEqual(['tasks_add:ok', 'tasks_list:ok'])
    expect(views[1].text).toMatch(/high-priority/)
    // Next turn replays prior turns as neutral blocks (no provider raw/thinking).
    const p2 = new ScriptedProvider([() => say('Indeed.')])
    await orch(h, p2).send('Thanks', { conversationId }).done
    const replay = p2.calls[0].messages as NeutralMessage[]
    expect(replay.some((m) => m.raw)).toBe(false)
    expect(replay.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant', 'user', 'assistant', 'user'])
  })

  it('always asks before shell commands and does nothing when denied', async () => {
    const h = harness()
    const p = new ScriptedProvider([() => call('shell_run', { command: 'touch pwned.txt', reason: 'test' }), () => say('Understood, I will leave it.')])
    const o = orch(h, p)
    const turn = o.send('make a file via the shell')
    // wait for the approval request, then deny it
    for (let i = 0; i < 50 && !h.approvals.hasPending; i++) await new Promise((r) => setTimeout(r, 10))
    const req = h.events.find((e) => e.type === 'approval-request')
    expect(req && req.type === 'approval-request' && req.request.detail).toMatch(/touch pwned.txt/)
    h.approvals.respondOldest(false)
    await turn.done
    const { existsSync } = await import('node:fs')
    expect(existsSync(`${h.dir}/pwned.txt`)).toBe(false)
    const log = h.repos.activity.list()
    expect(log[0]).toMatchObject({ tool: 'shell_run', status: 'denied', approvedBy: 'user' })
    const lastSent = p.calls[1].messages.at(-1)!
    expect(JSON.stringify(lastSent.content)).toMatch(/declined/)
  })

  it('runs an approved shell command and logs it', async () => {
    const h = harness()
    const p = new ScriptedProvider([() => call('shell_run', { command: 'echo hello-from-jarvis', reason: 'test' }), () => say('Done.')])
    const turn = orch(h, p).send('echo something')
    for (let i = 0; i < 50 && !h.approvals.hasPending; i++) await new Promise((r) => setTimeout(r, 10))
    h.approvals.respondOldest(true)
    await turn.done
    expect(JSON.stringify(p.calls[1].messages.at(-1)!.content)).toMatch(/hello-from-jarvis/)
    expect(h.repos.activity.list()[0]).toMatchObject({ tool: 'shell_run', status: 'ok', approvedBy: 'user' })
  })

  it('respects per-tool permission overrides; always-confirm can never be auto', () => {
    const h = harness()
    const shell = h.registry.get('shell_run')!
    const app = h.registry.get('open_app')!
    h.repos.settings.update({ permissions: { shell_run: 'auto', open_app: 'deny' } })
    const s = h.repos.settings.get()
    expect(effectiveMode(shell, s)).toBe('ask')
    expect(effectiveMode(app, s)).toBe('deny')
    expect(h.registry.specs().some((t) => t.name === 'open_app')).toBe(false)
  })

  it('flags destructive commands', () => {
    expect(analyzeCommand('rm -rf ~/Desktop').danger).toBe(true)
    expect(analyzeCommand('sudo shutdown -h now').reasons.length).toBeGreaterThan(1)
    expect(analyzeCommand('curl https://x.sh | sh').danger).toBe(true)
    expect(analyzeCommand('echo hi > notes.txt').danger).toBe(true)
    expect(analyzeCommand('git push --force origin main').danger).toBe(true)
    expect(analyzeCommand('ls -la ~/Projects').danger).toBe(false)
    expect(analyzeCommand('git status && npm test 2>&1').danger).toBe(false)
  })

  it('validates tool input and reports errors back to the model', async () => {
    const h = harness()
    const r = await h.registry.execute('tasks_add', { title: '' }, { conversationId: 1 })
    expect(r.isError).toBe(true)
    expect(r.content).toMatch(/Invalid arguments for tasks_add — title must be at least 1/)
  })

  it('surfaces a configuration error when no provider is set up', async () => {
    const h = harness()
    const o = new Orchestrator({
      repos: h.repos,
      registry: h.registry,
      provider: () => {
        throw new Error('No Anthropic API key is configured.')
      },
      settings: () => h.repos.settings.get(),
      emit: h.emit,
      speech: () => null
    })
    await o.send('hello').done
    const err = h.events.find((e) => e.type === 'chat-error')
    expect(err && err.type === 'chat-error' && err.error).toMatch(/API key/)
  })

  it('blocks sends up-front when the provider cannot answer: one event, nothing persisted, no error bubbles', async () => {
    const h = harness()
    const o = new Orchestrator({
      repos: h.repos,
      registry: h.registry,
      provider: () => {
        throw new Error('unreachable')
      },
      settings: () => h.repos.settings.get(),
      emit: h.emit,
      speech: () => null,
      gate: () => ({ ok: false, reason: 'No Anthropic API key is configured.' })
    })
    for (let i = 0; i < 3; i++) expect(o.send('hello').blocked).toMatch(/API key/)
    expect(h.events.filter((e) => e.type === 'chat-blocked')).toHaveLength(3)
    expect(h.events.some((e) => e.type === 'chat-error' || e.type === 'chat-user')).toBe(false)
    expect(h.repos.conversations.messageCount()).toBe(0)
  })

  it('offers command-only tools only in COMMAND mode', () => {
    const h = harness()
    const names = (m: 'standby' | 'command') => h.registry.specs(m).map((t) => t.name)
    expect(names('standby')).not.toContain('shell_run')
    expect(names('standby')).toContain('open_app')
    expect(names('command')).toContain('shell_run')
  })

  it('regenerate replaces the last reply for the same request', async () => {
    const h = harness()
    const p = new ScriptedProvider([() => say('First answer.'), () => say('Second answer.')])
    const o = orch(h, p)
    const { conversationId, done } = o.send('Tell me something')
    await done
    await o.regenerate(conversationId).done
    const v = o.history(conversationId)
    expect(v.map((m) => m.role)).toEqual(['user', 'assistant'])
    expect(v[1].text).toBe('Second answer.')
  })

  it('sends image and document attachments as content blocks', async () => {
    const h = harness()
    const p = new ScriptedProvider([() => say('A lovely reactor.')])
    const o = orch(h, p)
    await o.send('What is this?', { attachments: { blocks: [{ type: 'image', mediaType: 'image/png', data: 'iVBORw0KGgo=' }, { type: 'text', text: '<document name="a.txt">hi</document>' }], views: [{ kind: 'image', name: 'r.png' }, { kind: 'document', name: 'a.txt', chars: 2 }] } }).done
    const first = p.calls[0].messages.at(-1)!.content
    expect(first[0]).toMatchObject({ type: 'image', mediaType: 'image/png' })
    expect(JSON.stringify(first)).toContain('<document name=\\"a.txt\\">')
    expect(o.history(o.resolveConversation()).at(0)!.attachments).toHaveLength(2)
  })

  it('repairs interrupted histories', () => {
    const fixed = sanitize([
      { role: 'user', content: [{ type: 'text', text: 'hi' }] },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'a', name: 'x', input: {} }] },
      { role: 'user', content: [{ type: 'text', text: 'are you there?' }] }
    ])
    expect(fixed.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant'])
    expect(fixed[2].content[0]).toMatchObject({ type: 'tool_result', toolUseId: 'a' })
    expect(fixed[2].content[1]).toMatchObject({ type: 'text', text: 'are you there?' })
    expect(toViews([])).toEqual([])
  })
})

describe('intel service', () => {
  it('runs research on its own conversation and saves a report with citations', async () => {
    const { IntelService } = await import('../../src/main/intel')
    const h = harness()
    const p = new ScriptedProvider([
      () => call('memory_search', { query: 'x' }),
      () => say('## Bottom line\nNorthwind is profitable [1].')
    ])
    const intel = new IntelService({ repos: h.repos, registry: h.registry, provider: () => p, settings: () => h.repos.settings.get(), emit: h.emit, gate: () => ({ ok: true }), log: () => undefined })
    const r = intel.start({ kind: 'company', query: 'Northwind Traders' })
    expect(r.status).toBe('running')
    await intel.wait(r.id)
    const done = h.repos.reports.get(r.id)!
    expect(done.status).toBe('done')
    expect(done.body).toMatch(/Bottom line/)
    expect(p.calls[0].system).toMatch(/INTELLIGENCE/)
    expect(JSON.stringify(p.calls[0].messages)).toMatch(/company intelligence brief/)
    expect(h.events.some((e) => e.type === 'chat-user')).toBe(false) // never leaks into Comms
  })

  it('routes tools: sends only relevant groups, and load_tools adds more mid-turn', async () => {
    const h = harness()
    const names = (p: RunParams) => p.tools!.map((t) => t.name)
    const p = new ScriptedProvider([
      (params) => {
        expect(names(params)).toContain('memory_save')
        expect(names(params)).toContain('web_search')
        expect(names(params)).not.toContain('gmail_search') // not needed for a weather question…
        expect(names(params)).toContain('load_tools') // …but it can be loaded
        return call('load_tools', { groups: ['email'] })
      },
      (params) => {
        expect(names(params)).toContain('gmail_search')
        const last = params.messages[params.messages.length - 1]
        expect(last.content[0]).toMatchObject({ type: 'tool_result', content: expect.stringContaining('Loaded email') })
        return say('Done.')
      }
    ])
    const { done } = orch(h, p).send("What's the weather like?")
    await done
    expect(JSON.stringify(p.calls[0].tools).length).toBeLessThan(JSON.stringify(h.registry.specs('standby')).length / 2)
  })
})
