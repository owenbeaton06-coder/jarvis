import { describe, expect, it } from 'vitest'
import { harness } from './helpers'
import { parseExtraction } from '../../src/main/memory/extractor'
import { resolveExpiry, screen } from '../../src/main/memory/service'

describe('memory screening', () => {
  it('rejects secrets outright', () => {
    expect(screen('User password for the bank is hunter2').secret).toBe(true)
    expect(screen('Card 4111 1111 1111 1111').secret).toBe(true)
    expect(screen('User API key is sk-abcdefgh12345').secret).toBe(true)
  })
  it('flags sensitive personal details for review', () => {
    expect(screen('User takes medication for ADHD').sensitive).toBe('health')
    expect(screen("User's salary is 120k").sensitive).toBe('financial')
    expect(screen('User phone is 416-555-1234').sensitive).toBe('phone number')
  })
  it('does not flag ordinary facts or dates', () => {
    expect(screen('User prefers dark roast coffee')).toEqual({ secret: false, sensitive: null })
    expect(screen('Project launch moved to 2026-12-15').sensitive).toBeNull()
  })
  it('resolves expiry', () => {
    const now = new Date('2026-11-29T10:00:00')
    expect(new Date(resolveExpiry('today', now)!).getDate()).toBe(29)
    expect(resolveExpiry('never', now)).toBeNull()
    expect(Date.parse(resolveExpiry('week', now)!) - now.getTime()).toBe(7 * 86400_000)
  })
})

describe('MemoryService', () => {
  it('saves, dedupes semantically, queues sensitive items and rejects secrets', async () => {
    const h = harness()
    const a = await h.memory.save('User prefers flat whites in the morning', { source: 'user', category: 'preference' })
    expect(a.status).toBe('saved')
    expect((await h.memory.save('User prefers flat whites in the morning.', { source: 'user' })).status).toBe('duplicate')
    const p = await h.memory.save('User was diagnosed with asthma', { source: 'extracted' })
    expect(p.status).toBe('pending')
    expect(h.repos.memories.pending()).toHaveLength(1)
    expect((await h.memory.save('My password is swordfish', { source: 'user' })).status).toBe('rejected')
    // Pending memories are not recalled until approved.
    expect((await h.memory.recall('breathing condition asthma')).memories.map((m) => m.id)).not.toContain((p as { memory: { id: number } }).memory.id)
    h.repos.memories.approve((p as { memory: { id: number } }).memory.id)
    expect((await h.memory.recall('asthma')).memories).toHaveLength(1)
  })

  it('recalls by meaning, not only keywords', async () => {
    const h = harness()
    await h.memory.save("User's sister Pepper lives in Vancouver", { source: 'user', category: 'person' })
    await h.memory.save('User is building a home lab with a Raspberry Pi cluster', { source: 'user', category: 'project' })
    await h.memory.save('User decided to use PostgreSQL for the Atlas project', { source: 'user', category: 'decision', importance: 3 })
    expect(await h.memory.semanticAvailable()).toBe(true)
    const r = await h.memory.recall('which database did we choose?')
    expect(r.memories[0]?.content).toMatch(/PostgreSQL/)
    const fam = await h.memory.recall('tell me about my family')
    expect(fam.memories[0]?.content).toMatch(/Pepper/)
    // Unrelated requests pull in nothing.
    expect((await h.memory.recall('what is the weather like')).memories).toHaveLength(0)
    expect((await h.memory.recall('open safari')).memories).toHaveLength(0)
    // Usage is tracked.
    expect(h.repos.memories.get(r.memories[0].id)!.useCount).toBeGreaterThan(0)
  })

  it('expires temporary memories', async () => {
    const h = harness()
    const t = await h.memory.save('User is working from the café today', { source: 'user', expires: new Date(Date.now() - 1000).toISOString() })
    expect(t.status).toBe('saved')
    expect((await h.memory.recall('where am I working')).memories).toHaveLength(0)
    expect(h.repos.memories.get((t as { memory: { id: number } }).memory.id)).toBeNull()
  })

  it('recalls past conversations as episodes', async () => {
    const h = harness()
    const c1 = h.repos.conversations.create('old').id
    const c2 = h.repos.conversations.create('now').id
    h.memory.recordEpisode(c1, 'Choosing a laptop', 'User compared the MacBook Air and Pro and decided on the 14-inch Pro with 32 GB RAM for video editing.', '2026-11-20T10:00:00Z')
    const r = await h.memory.recall('what computer did I pick?', { excludeConversation: c2 })
    expect(r.episodes[0]?.title).toBe('Choosing a laptop')
    expect((await h.memory.recall('what computer did I pick?', { excludeConversation: c1 })).episodes).toHaveLength(0)
  })
})

describe('memory tools', () => {
  it('memory_save reports pending and memory_search finds episodes', async () => {
    const h = harness()
    const conv = h.repos.conversations.create().id
    const r = await h.registry.execute('memory_save', { content: "User's home address is 12 Elm Street", category: 'fact' }, { conversationId: conv })
    expect(r.content).toMatch(/approval/)
    h.memory.recordEpisode(h.repos.conversations.create().id, 'Trip planning', 'User planned a trip to Lisbon in March and booked flights.', '2026-11-01T00:00:00Z')
    const s = await h.registry.execute('memory_search', { query: 'Portugal holiday' }, { conversationId: conv })
    expect(s.content).toMatch(/Lisbon/)
  })
})

describe('parseExtraction', () => {
  it('parses the object form with an episode', () => {
    const x = parseExtraction('```json\n{"memories":[{"content":"User decided to ship on Friday","category":"decision","importance":3,"temporary":false}],"episode":{"title":"Release","summary":"Agreed release date."}}\n```')
    expect(x.memories[0]).toMatchObject({ category: 'decision', importance: 3, temporary: false })
    expect(x.episode?.title).toBe('Release')
  })
  it('still accepts a bare array', () => {
    expect(parseExtraction('[{"content":"User likes jazz music","category":"preference"}]').memories).toHaveLength(1)
  })
})
