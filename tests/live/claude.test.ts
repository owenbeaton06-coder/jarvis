// Live end-to-end test against the real Anthropic API. Skipped unless ANTHROPIC_API_KEY is set:
//   ANTHROPIC_API_KEY=sk-ant-... npm run test:live
import { describe, expect, it } from 'vitest'
import { AnthropicProvider } from '../../src/main/llm/anthropic'
import { Orchestrator } from '../../src/main/llm/orchestrator'
import { harness } from '../unit/helpers'

const key = process.env.ANTHROPIC_API_KEY
const d = key ? describe : describe.skip

d('live Claude', () => {
  const make = () => {
    const h = harness()
    const s = h.repos.settings.get()
    const provider = new AnthropicProvider(key!, s.anthropicModel, s.utilityModel, 'low')
    const o = new Orchestrator({ repos: h.repos, registry: h.registry, provider: () => provider, settings: () => h.repos.settings.get(), emit: h.emit, speech: () => null })
    return { h, o, provider }
  }
  const reply = (h: ReturnType<typeof harness>) => {
    const done = h.events.filter((e) => e.type === 'chat-done').at(-1)
    const err = h.events.find((e) => e.type === 'chat-error')
    if (err && err.type === 'chat-error') throw new Error(err.error)
    return done && done.type === 'chat-done' ? done.message : null
  }

  it('answers in character and uses tools to add and complete a task', async () => {
    const { h, o } = make()
    const c = o.send('Add a high priority task to recalibrate the repulsors, due tomorrow at 9am.')
    await c.done
    expect(h.repos.tasks.list()[0]).toMatchObject({ priority: 'high' })
    expect(h.repos.tasks.list()[0].title.toLowerCase()).toMatch(/repulsor/)
    await o.send('Actually, mark it done.', { conversationId: c.conversationId }).done
    expect(h.repos.tasks.list('open')).toHaveLength(0)
    console.log('JARVIS:', reply(h)?.text)
  }, 180000)

  it('remembers across sessions', async () => {
    const { h, o } = make()
    await o.send('Remember that my favourite coffee is a cortado.').done
    expect(h.repos.memories.search('coffee')[0]?.content.toLowerCase()).toMatch(/cortado/)
    const c2 = o.newConversation()
    await o.send('What coffee should you order for me?', { conversationId: c2 }).done
    expect(reply(h)?.text.toLowerCase()).toMatch(/cortado/)
  }, 180000)

  it('utility model works for summaries', async () => {
    const { provider } = make()
    expect((await provider.complete({ system: 'Reply with exactly: OK', prompt: 'ping' })).trim()).toMatch(/OK/)
  }, 60000)
})
