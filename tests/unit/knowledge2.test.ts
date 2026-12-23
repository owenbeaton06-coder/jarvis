// Knowledge Graph 2.1: contacts / interactions / development tasks in the graph, curation (create, edit,
// merge, retire), time travel (as-of, changes since), analytics, integrity repair, permissions, live
// memory sync and performance on a large graph. Real database with all migrations.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createRepos } from '../../src/main/db'
import { KnowledgeStore } from '../../src/main/knowledge/store'
import { ingestAll } from '../../src/main/knowledge/ingest'
import { Curator, validRelation } from '../../src/main/knowledge/curate'

function setup() {
  const repos = createRepos(join(mkdtempSync(join(tmpdir(), 'jarvis-kg2-')), 'db.sqlite'))
  const db = repos.db.$raw
  let now = new Date('2026-09-01T10:00:00.000Z')
  const store = new KnowledgeStore(db, () => now)
  const at = (iso: string) => (now = new Date(iso))
  return { db, store, cur: new Curator(store), at }
}
const T = '2026-09-01T10:00:00.000Z'

describe('contacts and engineering tasks become part of the graph', () => {
  it('people, where they work and live, how you know them, and interactions — deduplicated, private', () => {
    const { db, store } = setup()
    const c = (name: string, company: string, extra = {}) => Number(db.prepare("INSERT INTO contacts (name, nickname, category, company, title, location, tags, created_at, updated_at) VALUES (?, ?, 'Friend', ?, 'Engineer', 'Toronto', '[\"hockey\"]', ?, ?)").run(name, (extra as { nick?: string }).nick ?? '', company, T, T).lastInsertRowid)
    const a = c('Sam Rivera', 'Acme Robotics', { nick: 'Sammy' })
    c('Jo Chen', 'Acme Robotics')
    db.prepare("INSERT INTO contact_interactions (contact_id, kind, occurred_at, summary, created_at) VALUES (?, 'Call', '2026-08-30T18:00:00Z', 'Talked about the robotics demo', ?)").run(a, T)
    ingestAll(store)
    const sam = store.byKey(`contact:${a}`)!
    expect(sam.type).toBe('person')
    expect(sam.access).toBe('personal')
    const edges = store.edgesOf(sam.id).filter((e) => !e.validTo)
    const other = (e: { src: number; dst: number }) => store.node(e.src === sam.id ? e.dst : e.src)!.name
    expect(edges.map((e) => `${e.type}:${other(e)}`)).toEqual(expect.arrayContaining(['works_at:Acme Robotics', 'located_in:Toronto', 'knows:You', 'about:hockey', 'involves:Call with Sam Rivera — 2026-08-30']))
    // One organisation node for both people.
    expect(store.search('Acme Robotics', { branch: 'memory', types: ['organization'] })).toHaveLength(1)
    // Found by nickname; invisible to branches that may only see "normal" knowledge.
    expect(store.search('Sammy', { branch: 'memory' }).map((n) => n.id)).toContain(sam.id)
    expect(store.search('Sam Rivera', { branch: 'engineering' })).toHaveLength(0)
  })
  it('development tasks belong to their repository', () => {
    const { db, store } = setup()
    const p = Number(db.prepare("INSERT INTO eng_projects (name, root, watching, origin, created_at) VALUES ('app', '/tmp/app', 0, 'connected', ?)").run(T).lastInsertRowid)
    db.prepare("INSERT INTO dev_tasks (root, objective, mode, stage, files, created_at, updated_at) VALUES ('/tmp/app', 'Add dark mode', 'approval', 'completed', '[\"src/theme.ts\"]', ?, ?)").run(T, T)
    ingestAll(store)
    const task = store.search('Add dark mode', { branch: 'memory', types: ['task'] })[0]
    expect(store.edgesOf(task.id).some((e) => e.type === 'belongs_to' && e.dst === store.byKey(`eng_project:${p}`)!.id)).toBe(true)
  })
})

describe('memory sync', () => {
  it('new, edited and deleted memories flow into the graph without losing history', () => {
    const { db, store, at } = setup()
    const id = Number(db.prepare("INSERT INTO memories (content, category, source, status, importance, confidence, created_at, updated_at) VALUES ('Owen plays defence for the Raiders', 'fact', 'user', 'active', 3, 1, ?, ?)").run(T, T).lastInsertRowid)
    ingestAll(store, ['memory'])
    const n = store.byKey(`memory:${id}`)!
    expect(n.description).toMatch(/defence/)
    at('2026-10-01T10:00:00.000Z')
    db.prepare("UPDATE memories SET content = 'Owen plays forward for the Raiders', updated_at = ? WHERE id = ?").run('2026-10-01T10:00:00.000Z', id)
    ingestAll(store, ['memory'])
    expect(store.node(n.id)!.description).toMatch(/forward/)
    expect(store.history('node', n.id).some((h) => JSON.stringify(h.before).includes('defence'))).toBe(true)
    db.prepare('DELETE FROM memories WHERE id = ?').run(id)
    ingestAll(store, ['memory'])
    expect(store.node(n.id)!.validTo).not.toBeNull() // expired, not deleted
  })
})

describe('curation', () => {
  it('create (with duplicate guard), edit with history, tags, custom types', () => {
    const { cur, store } = setup()
    const n = cur.create({ type: 'organization', name: 'Northwind Labs', tags: ['Client', 'client', ' AI '] })
    expect(n.trust).toBe('user')
    expect(n.meta.tags).toEqual(['client', 'ai'])
    expect(() => cur.create({ type: 'organization', name: 'northwind  labs' })).toThrow(/already exists/)
    const r = cur.create({ type: 'recipe', name: 'Butter chicken' })
    expect(r.type).toBe('recipe')
    expect(() => cur.create({ type: 'Bad Type!!', name: 'x y' })).toThrow()
    cur.update(n.id, { description: 'Analytics consultancy', name: 'Northwind Labs Inc.' })
    expect(store.node(n.id)!.name).toBe('Northwind Labs Inc.')
    expect(store.search('Northwind Labs', { branch: 'memory' }).map((x) => x.id)).toContain(n.id) // old name kept as alias
    expect(store.history('node', n.id).filter((h) => h.actor === 'user').length).toBeGreaterThanOrEqual(2)
    expect(store.slice({ branch: 'memory', tag: 'client' }).nodes.map((x) => x.id)).toEqual([n.id])
  })
  it('merge is reversible; retire expires the node and its relationships', () => {
    const { cur, store } = setup()
    const a = cur.create({ type: 'person', name: 'Alex Morgan' })
    const b = cur.create({ type: 'person', name: 'A. Morgan' })
    const c = cur.create({ type: 'project', name: 'Garage gym' })
    store.upsertEdge({ src: b.id, dst: c.id, type: 'involves', confidence: 1, explicit: true, source: { type: 'user', id: null, evidence: 'test' } }, 'user')
    cur.merge(a.id, b.id)
    expect(store.edgesOf(a.id).some((e) => e.dst === c.id)).toBe(true)
    expect(store.node(b.id)!.meta.mergedInto).toBe(a.id)
    expect(store.unmerge(b.id, 'user')).toBe(true)
    expect(store.edgesOf(b.id).some((e) => e.dst === c.id)).toBe(true)
    cur.retire(c.id, 'Finished')
    expect(store.node(c.id)!.validTo).not.toBeNull()
    expect(store.edgesOf(c.id).every((e) => e.validTo)).toBe(true)
    expect(() => cur.retire(store.byKey('self')?.id ?? -1, '')).toThrow()
  })
  it('custom relationship names are validated', () => {
    expect(validRelation('Invested In')).toBe('invested_in')
    expect(() => validRelation('x')).toThrow()
    expect(() => validRelation('drop table;')).toThrow()
  })
})

describe('time travel', () => {
  it('what JARVIS knew on a past date, and what changed since', () => {
    const { cur, store, at } = setup()
    const p = cur.create({ type: 'project', name: 'Chess coach', description: 'Idea: an AI chess coach' })
    at('2026-10-15T10:00:00.000Z')
    cur.update(p.id, { description: 'Building an AI chess coach with Stockfish' })
    const g = cur.create({ type: 'goal', name: 'Reach 1300 rapid' })
    at('2026-11-20T10:00:00.000Z')
    store.upsertEdge({ src: p.id, dst: g.id, type: 'belongs_to', confidence: 1, explicit: true, source: { type: 'user', id: null, evidence: 'test' } }, 'user')
    const early = cur.asOf(p.id, '2026-10-01T00:00:00.000Z')
    expect(early.existed).toBe(true)
    expect(early.node.description).toBe('Idea: an AI chess coach')
    expect(early.relationships).toHaveLength(0)
    expect(early.changedSince.map((c) => c.what)).toEqual(expect.arrayContaining(['Changed: description', 'New relationship (belongs to)']))
    const later = cur.asOf(p.id, '2026-12-01T00:00:00.000Z')
    expect(later.node.description).toMatch(/Stockfish/)
    expect(later.relationships.map((r) => r.other)).toEqual(['Reach 1300 rapid'])
    expect(cur.asOf(g.id, '2026-10-01T00:00:00.000Z').existed).toBe(false)
    const ch = cur.changes('2026-10-10T00:00:00.000Z')
    expect(ch.map((c) => c.summary)).toEqual(expect.arrayContaining(['Learned about Reach 1300 rapid', 'Updated Chess coach (description)', 'New: Chess coach → belongs to → Reach 1300 rapid']))
  })
})

describe('analytics and integrity', () => {
  it('counts, most connected, growth; finds and repairs dangling relationships', () => {
    const { cur, store } = setup()
    const hub = cur.create({ type: 'concept', name: 'Hockey' })
    for (let i = 0; i < 5; i++) {
      const n = cur.create({ type: 'event', name: `Game ${i}` })
      store.upsertEdge({ src: n.id, dst: hub.id, type: 'about', confidence: 1, explicit: true, source: { type: 'user', id: null, evidence: 't' } }, 'user')
    }
    const a = cur.analytics(store.allowedSql('memory'))
    expect(a.nodes).toBeGreaterThanOrEqual(6)
    expect(a.topConnected[0].name).toBe('Hockey')
    expect(a.growth).toHaveLength(26)
    expect(a.growth.at(-1)!.nodes).toBeGreaterThanOrEqual(6)
    // Expire a node behind the graph's back: its relationship is now dangling.
    const g0 = store.search('Game 0', { branch: 'memory' })[0]
    store.expireNode(g0.id, store.now(), 'test', 'test')
    const r = cur.integrity(false)
    expect(r.issues.find((i) => i.kind === 'dangling-relationships')?.count).toBe(1)
    expect(cur.integrity(true).fixed).toBe(1)
    expect(cur.integrity(false).issues.find((i) => i.kind === 'dangling-relationships')).toBeUndefined()
  })
})

describe('scale', () => {
  it('a 6,000-node, 15,000-relationship graph stays fast to slice, search and analyse', () => {
    const { db, store, cur } = setup()
    const insN = db.prepare("INSERT INTO kg_nodes (key, type, name, description, meta, source_type, trust, confidence, importance, access, created_at, updated_at) VALUES (?, ?, ?, '', '{}', 'bench', 'user', 1, ?, 'normal', ?, ?)")
    const insE = db.prepare("INSERT OR IGNORE INTO kg_edges (src, dst, type, confidence, strength, explicit, access, created_at, updated_at) VALUES (?, ?, 'related_to', 1, 1, 1, 'normal', ?, ?)")
    const types = ['person', 'project', 'concept', 'organization', 'memory', 'task']
    db.transaction(() => {
      for (let i = 0; i < 6000; i++) insN.run(`b:${i}`, types[i % 6], `Bench node ${i}`, (i % 10) / 10, T, T)
      const base = (db.prepare("SELECT min(id) AS m FROM kg_nodes WHERE key LIKE 'b:%'").get() as { m: number }).m
      for (let i = 0; i < 15000; i++) insE.run(base + ((i * 7) % 6000), base + ((i * 13 + 1) % 6000), T, T)
    })()
    let t = performance.now()
    const s = store.slice({ branch: 'memory', limit: 1500 })
    const sliceMs = performance.now() - t
    expect(s.nodes.length).toBe(1500)
    t = performance.now()
    store.search('Bench node 4321', { branch: 'memory' })
    const searchMs = performance.now() - t
    t = performance.now()
    cur.analytics(store.allowedSql('memory'))
    const analyticsMs = performance.now() - t
    expect(sliceMs).toBeLessThan(3000)
    expect(searchMs).toBeLessThan(500)
    expect(analyticsMs).toBeLessThan(3000)
  })
})
