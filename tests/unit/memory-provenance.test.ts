// Memory provenance (phase 2b): confidence, verification, project links, conflict handling,
// corrections with history, the timeline and provenance in JARVIS's context. Uses the real
// on-device embedding model; the conflict judge is scripted.
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MemoryService, type Judge } from '../../src/main/memory/service'
import { LOCAL_DEFS } from '../../src/main/sync/entities'
import { RECORD_SCHEMAS } from '../../src/shared/sync'
import { harness } from './helpers'

function setup(judge?: Judge) {
  const h = harness()
  const calls: [string, string][] = []
  const memory = new MemoryService(h.repos, join(__dirname, '../../resources/models'), {
    askBeforeSensitive: () => true,
    judge: judge ? async (a, b) => (calls.push([a, b]), judge(a, b)) : undefined
  })
  return { h, memory, calls }
}

describe('provenance', () => {
  it('what you state is confirmed; what JARVIS infers is not, and says so in the context', async () => {
    const { h, memory } = setup()
    const stated = await memory.save('User prefers green tea in the morning.', { source: 'user', category: 'preference' })
    const inferred = await memory.save('User seems to be learning Japanese.', { source: 'extracted', category: 'fact' })
    expect(stated.status === 'saved' && stated.memory).toMatchObject({ verified: true, confidence: 0.95 })
    expect(inferred.status === 'saved' && inferred.memory).toMatchObject({ verified: false, confidence: 0.6 })
    const conv = h.repos.conversations.create('x').id
    const ctx = await memory.contextFor('What language am I learning?', conv)
    expect(ctx.find((l) => /Japanese/.test(l))).toMatch(/unconfirmed: inferred from an earlier conversation/)
    expect(h.repos.memories.revisions((inferred as { memory: { id: number } }).memory.id)[0]).toMatchObject({ kind: 'created', source: 'extracted' })
  })

  it('hearing it again from you confirms an inferred memory instead of duplicating it', async () => {
    const { h, memory } = setup()
    const a = await memory.save('User runs every Saturday morning.', { source: 'extracted' })
    const b = await memory.save('User runs every Saturday morning.', { source: 'user' })
    expect(b.status).toBe('duplicate')
    const m = h.repos.memories.get((a as { memory: { id: number } }).memory.id)!
    expect(m).toMatchObject({ verified: true, confidence: 0.95 })
    expect(h.repos.memories.revisions(m.id).map((r) => r.kind)).toEqual(['created', 'confirmed'])
  })

  it('links memories to a project named in the text, or given explicitly', async () => {
    const { h, memory } = setup()
    const p = h.repos.projects.add({ name: 'TaxPilot', description: '' })
    const r = await memory.save('TaxPilot should launch with Ontario support first.', { source: 'user', category: 'decision' })
    expect(r.status === 'saved' && r.memory.projectId).toBe(p.id)
    expect(h.repos.memories.timeline({ projectId: p.id })).toHaveLength(1)
  })
})

describe('conflicts', () => {
  it('you state newer information: it replaces the old memory, which stays in the history and is never recalled', async () => {
    const { h, memory, calls } = setup(async () => 'update')
    const old = await memory.save('User’s dentist appointment is on March 3.', { source: 'user' })
    const now = await memory.save('User’s dentist appointment moved to March 10.', { source: 'user' })
    expect(calls).toHaveLength(1)
    expect(now.status).toBe('saved')
    expect(now.status === 'saved' && now.superseded?.id).toBe((old as { memory: { id: number } }).memory.id)
    const o = h.repos.memories.get((old as { memory: { id: number } }).memory.id)!
    expect(o).toMatchObject({ status: 'superseded', supersededBy: (now as { memory: { id: number } }).memory.id })
    expect(h.repos.memories.retrievable().map((m) => m.content)).toEqual(['User’s dentist appointment moved to March 10.'])
    expect(h.repos.memories.revisions(o.id).at(-1)).toMatchObject({ kind: 'superseded', before: 'User’s dentist appointment is on March 3.', after: 'User’s dentist appointment moved to March 10.' })
  })

  it('JARVIS infers something contradictory: it waits for you; approving replaces, or you keep both', async () => {
    const { h, memory } = setup(async () => 'conflict')
    const known = await memory.save('User is vegetarian.', { source: 'user' })
    const guess = await memory.save('User enjoys eating steak.', { source: 'extracted' })
    expect(guess.status).toBe('pending')
    expect(guess.status === 'pending' && guess.conflictsWith?.id).toBe((known as { memory: { id: number } }).memory.id)
    const knownId = (known as { memory: { id: number } }).memory.id
    expect(h.repos.memories.get(knownId)!.status).toBe('active') // not replaced by a guess
    expect(h.repos.memories.revisions(knownId).at(-1)!.kind).toBe('conflict')
    memory.approve((guess as { memory: { id: number } }).memory.id, 'keep')
    expect(h.repos.memories.get(knownId)!.status).toBe('active')
    // A second contradicting guess, this time approved as a replacement:
    const guess2 = await memory.save('User stopped being vegetarian last year.', { source: 'extracted' })
    memory.approve((guess2 as { memory: { id: number } }).memory.id, 'replace')
    expect(h.repos.memories.get(knownId)!.status).toBe('superseded')
    expect(h.repos.memories.get((guess2 as { memory: { id: number } }).memory.id)).toMatchObject({ status: 'active', verified: true, conflictWith: null })
  })

  it('“same” by meaning is a duplicate; unrelated facts are both kept; no judge means no false conflicts', async () => {
    const same = setup(async () => 'same')
    await same.memory.save('User’s favourite colour is blue.', { source: 'user' })
    expect((await same.memory.save('Blue is the colour the user likes best.', { source: 'user' })).status).toBe('duplicate')
    const unrelated = setup(async () => 'unrelated')
    await unrelated.memory.save('User’s favourite colour is blue.', { source: 'user' })
    expect((await unrelated.memory.save('User’s car is blue.', { source: 'user' })).status).toBe('saved')
    const none = setup()
    await none.memory.save('User lives in Toronto.', { source: 'user' })
    expect((await none.memory.save('User lives in Ottawa.', { source: 'user' })).status).toBe('saved')
  })

  it('a failing judge never blocks saving', async () => {
    const { memory } = setup(async () => {
      throw new Error('provider down')
    })
    await memory.save('User works at Stark Industries.', { source: 'user' })
    expect((await memory.save('User works at Stark Industries in New York.', { source: 'user' })).status).not.toBe('rejected')
  })
})

describe('corrections and the timeline', () => {
  it('a correction is confirmed and recorded with before, after and reason', async () => {
    const { h, memory } = setup()
    const r = await memory.save('User’s sister is named Peper.', { source: 'extracted' })
    const id = (r as { memory: { id: number } }).memory.id
    memory.update(id, { content: 'User’s sister is named Pepper.', reason: 'spelling' })
    expect(h.repos.memories.get(id)).toMatchObject({ verified: true, confidence: 0.95 })
    expect(h.repos.memories.revisions(id).at(-1)).toMatchObject({ kind: 'corrected', before: 'User’s sister is named Peper.', after: 'User’s sister is named Pepper.', reason: 'spelling' })
    expect(h.repos.memories.timeline()[0]).toMatchObject({ kind: 'corrected', memoryId: id })
  })
  it('forgetting removes the memory and its history', async () => {
    const { h, memory } = setup()
    const r = await memory.save('User’s locker code is temporary info.', { source: 'user' })
    const id = (r as { memory: { id: number } }).memory.id
    h.repos.memories.delete(id)
    expect(h.repos.memories.revisions(id)).toEqual([])
  })
})

describe('sync', () => {
  it('the new fields travel with the memory, and links travel as uids (row ids differ per device)', () => {
    const def = LOCAL_DEFS.find((d) => d.entity === 'memory')!
    for (const f of ['confidence', 'verified', 'projectId', 'supersededBy', 'conflictWith']) expect(def.columns[f], f).toBeTruthy()
    const parsed = RECORD_SCHEMAS.memory.parse({ content: 'x', category: 'fact', source: 'user', conversationId: null, status: 'superseded', importance: 2, sensitive: false, expiresAt: null, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' })
    expect(parsed).toMatchObject({ confidence: 0.8, verified: false, projectId: null, supersededBy: null }) // older records still parse
  })
})
