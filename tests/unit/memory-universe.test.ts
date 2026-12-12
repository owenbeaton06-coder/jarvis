// 3D Memory Universe data: nodes are real records, links are real metadata or measured similarity
// (with evidence), sensitive text never leaves the main process, and search finds the same records.
// Uses the real on-device embedding model. All memories here are TEST FIXTURES.
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MemoryService } from '../../src/main/memory/service'
import { SIMILAR_THRESHOLD, buildUniverse } from '../../src/main/memory/universe'
import { groupOf } from '../../src/shared/memoryUniverse'
import { harness } from './helpers'

describe('Memory Universe graph', () => {
  it('videos JARVIS watched are their own cluster, linked to the memory saved about each', () => {
    const h = harness()
    const raw = h.repos.db.$raw
    const at = '2026-12-12T10:00:00.000Z'
    raw.prepare("INSERT INTO videos (key, source, url, title, channel, duration, transcript_source, summary, key_points, topics, subject, status, created_at, updated_at) VALUES ('youtube:x', 'u', 'u', 'The 5 AM Morning Routine', 'Habit Lab', 754, 'captions', 'Waking early, a cold shower, planning.', ?, '[]', 'Productivity', 'ready', ?, ?)").run(JSON.stringify([{ t: 240, text: 'Take a two-minute cold shower' }]), at, at)
    raw.prepare("INSERT INTO videos (key, source, title, duration, transcript_source, status, created_at, updated_at) VALUES ('file:y', '/x.mp4', 'Broken clip', 0, 'none', 'failed', ?, ?)").run(at, at)
    const m = h.repos.memories.add('Watched the video “The 5 AM Morning Routine” by Habit Lab: waking early helps. Full notes and transcript: Notes → “Video: The 5 AM Morning Routine”.', { source: 'manual', category: 'fact' })
    const u = buildUniverse(h.repos)
    const v = u.nodes.filter((n) => n.kind === 'video')
    expect(v).toHaveLength(1) // failed watches are not knowledge
    expect(v[0]).toMatchObject({ group: 'videos', label: 'The 5 AM Morning Routine', category: 'Productivity', source: 'Video JARVIS watched · Habit Lab', videoId: 1 })
    expect(v[0].content).toMatch(/• \[4:00\] Take a two-minute cold shower/)
    expect(u.edges).toContainEqual({ source: `memory:${m.id}`, target: 'video:1', kind: 'about', evidence: 'JARVIS saved this memory when it watched the video' })
  })

  it('maps categories to clusters, with time-bound memories as events', () => {
    expect(groupOf('preference', null)).toBe('preferences')
    expect(groupOf('person', null)).toBe('personal')
    expect(groupOf('decision', null)).toBe('projects')
    expect(groupOf('fact', null)).toBe('knowledge')
    expect(groupOf('fact', '2027-01-01')).toBe('events')
  })

  it('builds nodes from records and links only from real metadata and measured similarity', async () => {
    const h = harness()
    const memory = new MemoryService(h.repos, join(__dirname, '../../resources/models'), { askBeforeSensitive: () => false })
    const conv = h.repos.conversations.create('Planning the robotics club')
    const proj = h.repos.projects.add({ name: 'Robotics Club' })
    const a = h.repos.memories.add('User leads the Robotics Club at school.', { source: 'user', category: 'project', conversationId: conv.id, projectId: proj.id })
    const b = h.repos.memories.add('User prefers green tea in the morning.', { source: 'user', category: 'preference' })
    const c = h.repos.memories.add('User likes drinking green tea early in the day.', { source: 'extracted', category: 'preference' })
    const d = h.repos.memories.add('Robotics Club meets on Thursdays.', { source: 'extracted', category: 'fact' })
    const secret = h.repos.memories.add('User bank PIN hint: favourite number', { source: 'user', category: 'fact', sensitive: true })
    const old = h.repos.memories.add('User is vegetarian.', { source: 'user', category: 'preference' })
    const pend = h.repos.memories.add('User enjoys steak.', { source: 'extracted', category: 'preference', status: 'pending', conflictWith: old.id })
    await memory.index()

    const u = buildUniverse(h.repos)
    const ids = new Set(u.nodes.map((n) => n.id))
    // Every node is a record that exists.
    for (const m of [a, b, c, d, secret, old, pend]) expect(ids.has(`memory:${m.id}`)).toBe(true)
    expect(ids.has(`project:${proj.id}`)).toBe(true)
    expect(ids.has(`conversation:${conv.id}`)).toBe(true)
    expect(u.nodes.filter((n) => n.kind === 'memory')).toHaveLength(7)
    // Every link points at real nodes and carries evidence.
    for (const e of u.edges) {
      expect(ids.has(e.source) && ids.has(e.target)).toBe(true)
      expect(e.evidence.length).toBeGreaterThan(5)
    }
    const has = (kind: string, x: string, y: string) => u.edges.some((e) => e.kind === kind && ((e.source === x && e.target === y) || (e.source === y && e.target === x)))
    expect(has('project', `memory:${a.id}`, `project:${proj.id}`)).toBe(true)
    expect(has('learned-in', `memory:${a.id}`, `conversation:${conv.id}`)).toBe(true)
    expect(has('mentions', `memory:${d.id}`, `project:${proj.id}`)).toBe(true) // names the project
    expect(has('conflict', `memory:${pend.id}`, `memory:${old.id}`)).toBe(true)
    // Similar meaning: the two green-tea memories are linked with a measured score; unrelated ones are not.
    const sim = u.edges.find((e) => e.kind === 'similar' && [e.source, e.target].includes(`memory:${b.id}`) && [e.source, e.target].includes(`memory:${c.id}`))
    expect(sim?.score).toBeGreaterThanOrEqual(SIMILAR_THRESHOLD)
    expect(has('similar', `memory:${b.id}`, `memory:${d.id}`)).toBe(false)
    // Sensitive text never leaves the main process.
    const s = u.nodes.find((n) => n.id === `memory:${secret.id}`)!
    expect(s.content).toBeNull()
    expect(JSON.stringify(u)).not.toMatch(/PIN hint/)
    expect(u.stats.sensitiveHidden).toBe(1)
    // Superseded memories leave the graph.
    h.repos.memories.supersede(old.id, pend.id, 'test', 'user')
    expect(buildUniverse(h.repos).nodes.some((n) => n.id === `memory:${old.id}`)).toBe(false)

    // Search goes through the real memory backend and returns records that are nodes in the graph.
    const found = await memory.recall('what tea do I like', { limit: 5, episodes: 0, touch: false })
    const top = found.memories.map((m) => `memory:${m.id}`)
    expect(top.slice(0, 2).sort()).toEqual([`memory:${b.id}`, `memory:${c.id}`].sort())
    expect(top.every((id) => ids.has(id))).toBe(true)
  }, 60_000)

  it('stays fast with a large collection', () => {
    const h = harness()
    for (let i = 0; i < 1500; i++) h.repos.memories.add(`Fixture memory number ${i} about topic ${i % 37}`, { source: 'extracted', category: ['fact', 'preference', 'person', 'project'][i % 4] })
    const t0 = performance.now()
    const u = buildUniverse(h.repos)
    expect(u.nodes.filter((n) => n.kind === 'memory')).toHaveLength(1500)
    expect(performance.now() - t0).toBeLessThan(3000)
  })
})
