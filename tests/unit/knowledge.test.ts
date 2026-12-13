// Knowledge Graph 2.0 on a real (temporary) database: ingestion with provenance, idempotency, temporal
// history and expiry, permission-aware retrieval, validated AI extraction, reversible merges, discovery,
// and the maintenance pass.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createRepos } from '../../src/main/db'
import { KnowledgeStore } from '../../src/main/knowledge/store'
import { ingestAll } from '../../src/main/knowledge/ingest'
import { extractPass, validateExtraction } from '../../src/main/knowledge/extract'
import { KnowledgeService, type EmbedderLike } from '../../src/main/knowledge/service'
import { mayAccess, normName, relevance, stricter } from '@shared/knowledge'

const NOW = '2026-12-12T12:00:00.000Z'
function setup() {
  const repos = createRepos(join(mkdtempSync(join(tmpdir(), 'jarvis-kg-')), 'db.sqlite'))
  const db = repos.db.$raw
  const store = new KnowledgeStore(db, () => new Date(NOW))
  return { repos, db, store }
}
const ins = (db: ReturnType<typeof setup>['db'], sql: string, ...args: unknown[]) => Number(db.prepare(sql).run(...args).lastInsertRowid)

/** A deterministic bag-of-words embedder: same words → similar vectors. */
const fakeEmbedder: EmbedderLike = {
  embed: async (texts) => texts.map(vec),
  embedQuery: async (texts) => texts.map(vec)
}
function vec(t: string): Float32Array {
  const v = new Float32Array(384)
  for (const w of normName(t).split(' ').filter((x) => x.length > 2)) {
    let h = 0
    for (const c of w) h = (h * 31 + c.charCodeAt(0)) >>> 0
    v[h % 384] += 1
  }
  const n = Math.hypot(...v) || 1
  return v.map((x) => x / n)
}

function seed(db: ReturnType<typeof setup>['db']) {
  const p1 = ins(db, "INSERT INTO projects (name, description, status, created_at, updated_at) VALUES ('TaxPilot', 'Tax filing assistant app', 'active', ?, ?)", NOW, NOW)
  const p2 = ins(db, "INSERT INTO projects (name, description, status, created_at, updated_at) VALUES ('Garden', 'Backyard vegetable garden', 'active', ?, ?)", NOW, NOW)
  const conv = ins(db, "INSERT INTO conversations (title, created_at, updated_at) VALUES ('Planning TaxPilot', ?, ?)", NOW, NOW)
  ins(db, "INSERT INTO episodes (conversation_id, title, summary, started_at, updated_at) VALUES (?, 'TaxPilot planning', 'User planned the TaxPilot launch with Stripe payments.', ?, ?)", conv, NOW, NOW)
  const task = ins(db, "INSERT INTO tasks (title, priority, created_at, project_id) VALUES ('Build TaxPilot onboarding', 'high', ?, ?)", NOW, p1)
  const m1 = ins(db, "INSERT INTO memories (content, category, source, conversation_id, project_id, created_at, updated_at, confidence) VALUES ('User decided TaxPilot will use Stripe for payments', 'decision', 'extracted', ?, ?, ?, ?, 0.8)", conv, p1, NOW, NOW)
  ins(db, "INSERT INTO memories (content, category, source, created_at, updated_at, sensitive) VALUES ('Secret medical detail', 'fact', 'user', ?, ?, 1)", NOW, NOW)
  const goal = ins(db, "INSERT INTO goals (kind, name, created_at, updated_at) VALUES ('long', 'Reach 1500 elo in chess', ?, ?)", NOW, NOW)
  const inst = ins(db, "INSERT INTO fin_institutions (name, created_at) VALUES ('Wealthsimple', ?)", NOW)
  const acct = ins(db, "INSERT INTO fin_accounts (name, kind, institution_id, created_at, updated_at) VALUES ('TFSA', 'investment', ?, ?, ?)", inst, NOW, NOW)
  ins(db, "INSERT INTO fin_holdings (account_id, symbol, name, quantity_micro, currency, as_of, created_at, updated_at) VALUES (?, 'BYDDY', 'BYD Co', 1000000, 'USD', ?, ?, ?)", acct, NOW, NOW, NOW)
  return { p1, p2, conv, task, m1, goal, acct }
}

describe('knowledge graph — ingestion', () => {
  it('builds nodes and explicit relationships with provenance, trust and access', () => {
    const { db, store } = setup()
    const ids = seed(db)
    const r = ingestAll(store)
    expect(r.errors).toEqual([])
    const project = store.byKey(`project:${ids.p1}`)!
    expect(project).toMatchObject({ type: 'project', name: 'TaxPilot', trust: 'user', access: 'normal', sourceType: 'project', sourceId: String(ids.p1) })
    const mem = store.byKey(`memory:${ids.m1}`)!
    expect(mem).toMatchObject({ type: 'decision', trust: 'inferred', confidence: 0.8 }) // extracted by AI, not confirmed
    const conv = store.byKey(`conversation:${ids.conv}`)!
    expect(conv.trust).toBe('inferred') // the summary is AI-written
    const edges = store.edgesOf(mem.id)
    expect(edges.find((e) => e.type === 'derived_from' && e.dst === conv.id)?.sources[0].evidence).toMatch(/Learned in this conversation/)
    expect(edges.find((e) => e.type === 'part_of' && e.dst === project.id)?.explicit).toBe(true)
    // Sensitive memories never enter the graph.
    expect(db.prepare("SELECT count(*) AS n FROM kg_nodes WHERE description LIKE '%medical%'").get()).toEqual({ n: 0 })
    // Finance is tagged and stays out of other branches.
    const holding = store.search('BYDDY', { branch: 'finance' })[0]
    expect(holding.access).toBe('finance')
    expect(store.search('BYDDY', { branch: 'science' })).toEqual([])
    expect(store.search('Wealthsimple', { branch: 'brain' })[0].access).toBe('finance')
    expect(store.slice({ branch: 'engineering' }).nodes.some((n) => n.access === 'finance')).toBe(false)
    expect(store.history('node', project.id)[0]).toMatchObject({ action: 'create', actor: 'ingest' })
  })

  it('is idempotent: a second run changes nothing and writes no history', () => {
    const { db, store } = setup()
    seed(db)
    ingestAll(store)
    const h = (db.prepare('SELECT count(*) AS n FROM kg_history').get() as { n: number }).n
    const c = store.counts()
    const r2 = ingestAll(store)
    expect(r2.changed).toBe(0)
    expect(store.counts()).toEqual(c)
    expect((db.prepare('SELECT count(*) AS n FROM kg_history').get() as { n: number }).n).toBe(h)
  })

  it('keeps history: a moved task expires its old link; a deleted source expires (never deletes) its node', () => {
    const { db, store } = setup()
    const ids = seed(db)
    ingestAll(store)
    const t = store.byKey(`task:${ids.task}`)!
    db.prepare('UPDATE tasks SET project_id = ?, title = ? WHERE id = ?').run(ids.p2, 'Build TaxPilot onboarding v2', ids.task)
    ingestAll(store)
    const edges = store.edgesOf(t.id)
    const old = edges.find((e) => e.dst === store.byKey(`project:${ids.p1}`)!.id)!
    const now = edges.find((e) => e.dst === store.byKey(`project:${ids.p2}`)!.id)!
    expect(old.validTo).not.toBeNull()
    expect(now.validTo).toBeNull()
    const hist = store.history('node', t.id)
    expect(hist.at(-1)).toMatchObject({ action: 'update', before: { name: 'Build TaxPilot onboarding' }, after: { name: 'Build TaxPilot onboarding v2' } })
    db.prepare('DELETE FROM tasks WHERE id = ?').run(ids.task)
    expect(ingestAll(store).expired).toBe(1)
    const gone = store.node(t.id)!
    expect(gone.validTo).not.toBeNull()
    expect(store.history('node', t.id).at(-1)?.action).toBe('expire')
    expect(store.search('onboarding', { branch: 'brain' })).toEqual([])
    expect(store.search('onboarding', { branch: 'brain', includeExpired: true })).toHaveLength(1)
  })

  it('records replacement over time: a superseded memory expires and the new one replaces it', () => {
    const { db, store } = setup()
    const a = ins(db, "INSERT INTO memories (content, category, source, created_at, updated_at) VALUES ('User lives in Toronto', 'fact', 'user', ?, ?)", NOW, NOW)
    ingestAll(store)
    const b = ins(db, "INSERT INTO memories (content, category, source, created_at, updated_at) VALUES ('User lives in Vancouver', 'fact', 'user', ?, ?)", NOW, NOW)
    db.prepare("UPDATE memories SET status = 'superseded', superseded_by = ? WHERE id = ?").run(b, a)
    ingestAll(store)
    const old = store.byKey(`memory:${a}`)!
    expect(old.validTo).not.toBeNull()
    expect(store.edgesOf(old.id).find((e) => e.type === 'replaces')?.src).toBe(store.byKey(`memory:${b}`)!.id)
    expect(store.timeline({ branch: 'brain' }).some((h) => h.action === 'expire' && h.entityId === old.id)).toBe(true)
  })

  it('history is append-only', () => {
    const { db, store } = setup()
    seed(db)
    ingestAll(store)
    expect(() => db.prepare("UPDATE kg_history SET actor = 'x'").run()).toThrow(/append-only/)
    expect(() => db.prepare('DELETE FROM kg_history').run()).toThrow(/append-only/)
  })
})

describe('knowledge graph — merges, permissions, scoring', () => {
  it('merges duplicates reversibly', () => {
    const { store } = setup()
    const a = store.upsertNode({ key: 'concept:a', type: 'concept', name: 'Machine learning', sourceType: 'entity', trust: 'inferred' }, 't').id
    const b = store.upsertNode({ key: 'concept:b', type: 'concept', name: 'ML', sourceType: 'entity', trust: 'inferred' }, 't').id
    const x = store.upsertNode({ key: 'note:1', type: 'note', name: 'Course notes', sourceType: 'note', sourceId: '1', trust: 'user' }, 't').id
    store.upsertEdge({ src: x, dst: b, type: 'about', confidence: 0.8, explicit: false, source: { type: 't', id: '1', evidence: 'e' } }, 't')
    store.merge(a, b, 'user', 'same thing')
    expect(store.edgesOf(x)[0].dst).toBe(a)
    expect(store.byAlias('ML').map((n) => n.id)).toEqual([a])
    expect(store.unmerge(b, 'user')).toBe(true)
    expect(store.edgesOf(x)[0].dst).toBe(b)
    expect(store.node(b)!.validTo).toBeNull()
    expect(store.history('node', b).map((h) => h.action)).toEqual(['create', 'merge', 'unmerge'])
  })

  it('access rules: inferences inherit the strictest source; secret is never retrieved', () => {
    expect(stricter('normal', 'finance')).toBe('finance')
    expect(stricter('personal', 'normal')).toBe('personal')
    expect(mayAccess('finance', 'finance')).toBe(true)
    expect(mayAccess('science', 'finance')).toBe(false)
    expect(mayAccess('brain', 'secret')).toBe(false)
    expect(mayAccess('unknown-branch', 'personal')).toBe(false)
  })

  it('relevance prefers trusted, current, similar knowledge', () => {
    const base = { similarity: 0.8, edgeWeight: 1, ageDays: 1, importance: 0.5, expired: false }
    expect(relevance({ ...base, trust: 'user' })).toBeGreaterThan(relevance({ ...base, trust: 'inferred' }))
    expect(relevance({ ...base, trust: 'user' })).toBeGreaterThan(relevance({ ...base, trust: 'user', expired: true }))
    expect(relevance({ ...base, trust: 'user' })).toBeGreaterThan(relevance({ ...base, trust: 'user', similarity: 0.3 }))
  })
})

describe('knowledge graph — AI extraction', () => {
  it('discards entities that do not appear in the source text and relations to unknown entities', () => {
    const texts = new Map([[1, 'User decided TaxPilot will use Stripe for payments']])
    const raw = JSON.stringify({ items: [{ i: 1, entities: [{ name: 'Stripe', type: 'organization', evidence: 'use Stripe' }, { name: 'PayPal', type: 'organization', evidence: 'invented' }, { name: 'user', type: 'person' }, { name: 'TaxPilot', type: 'bogus' }], relations: [{ from: 'THIS', to: 'Stripe', type: 'depends_on', evidence: 'use Stripe', confidence: 0.99 }, { from: 'THIS', to: 'PayPal', type: 'depends_on', confidence: 0.9 }, { from: 'THIS', to: 'Stripe', type: 'not_a_type' }] }, { i: 7, entities: [{ name: 'x', type: 'concept' }] }] })
    const out = validateExtraction(`Here you go: ${raw}`, texts)
    expect(out).toHaveLength(1)
    expect(out[0].entities.map((e) => e.name)).toEqual(['Stripe'])
    expect(out[0].relations).toEqual([{ from: 'THIS', to: 'Stripe', type: 'depends_on', evidence: 'use Stripe', confidence: 0.85 }]) // capped
    expect(validateExtraction('not json', texts)).toEqual([])
  })

  it('stores validated extractions as AI inferences, reuses existing projects, and does not repeat work', async () => {
    const { db, store } = setup()
    const ids = seed(db)
    ingestAll(store)
    let calls = 0
    const complete = async ({ prompt }: { prompt: string }) => {
      calls++
      const items = [...prompt.matchAll(/### Item (\d+)\n([^#]*)/g)].map(([, i, text]) => ({ i: Number(i), entities: [...(text.includes('Stripe') ? [{ name: 'Stripe', type: 'organization', evidence: 'Stripe' }] : []), ...(text.includes('TaxPilot') ? [{ name: 'TaxPilot', type: 'project', evidence: 'TaxPilot' }] : [])], relations: text.includes('Stripe') && text.includes('TaxPilot') ? [{ from: 'TaxPilot', to: 'Stripe', type: 'depends_on', evidence: 'use Stripe', confidence: 0.8 }] : [] }))
      return JSON.stringify({ items })
    }
    const r = await extractPass(store, complete, 5)
    expect(r.errors).toEqual([])
    expect(r.items).toBeGreaterThan(0)
    const stripe = store.byKey('organization:stripe')!
    expect(stripe).toMatchObject({ trust: 'inferred', sourceType: 'entity' })
    // "TaxPilot" resolved to the existing project instead of a new entity.
    expect(store.byKey('project:taxpilot')).toBeNull()
    const project = store.byKey(`project:${ids.p1}`)!
    const dep = store.edgesOf(project.id).find((e) => e.type === 'depends_on' && e.dst === stripe.id)!
    expect(dep).toMatchObject({ explicit: false, confidence: 0.8 })
    expect(dep.sources[0].sourceType).toBe('extract')
    // Finance records are never sent to the model.
    const before = calls
    const again = await extractPass(store, complete, 5)
    expect(again.items).toBe(0)
    expect(calls).toBe(before)
  })
})

describe('knowledge graph — retrieval, discovery, maintenance', () => {
  function service(store: KnowledgeStore, complete = async () => '{"items":[]}') {
    return new KnowledgeService({ store, embedder: async () => fakeEmbedder, complete, aiReady: () => true, log: () => undefined })
  }

  it('retrieves connected knowledge for a question, filtered by branch permissions', async () => {
    const { db, store } = setup()
    const ids = seed(db)
    const kg = service(store)
    await kg.maintain()
    const facts = await kg.context('What payments provider will TaxPilot use?', 'brain')
    const names = facts.map((f) => f.node.name)
    expect(names).toContain('TaxPilot')
    expect(names.some((n) => /Stripe/.test(n))).toBe(true)
    expect(facts.find((f) => f.node.name === 'TaxPilot')?.via).toBe('named in your question')
    // A finance holding is reachable for Finance but never for Science, even via a relationship.
    const fin = await kg.context('BYDDY holding', 'finance')
    expect(fin.some((f) => f.node.name.startsWith('BYDDY'))).toBe(true)
    const sci = await kg.context('BYDDY holding Wealthsimple TFSA', 'science')
    expect(sci.some((f) => /BYDDY|Wealthsimple|TFSA/.test(f.node.name))).toBe(false)
    // Prompt lines skip memories (recalled separately) and carry the trust label.
    const lines = await kg.promptLines('TaxPilot onboarding', 'brain')
    expect(lines.some((l) => /^\[project · Confirmed by you\] TaxPilot/.test(l))).toBe(true)
    expect(lines.some((l) => /Stripe for payments/.test(l))).toBe(false)
    expect(ids.p1).toBeGreaterThan(0)
  })

  it('finds gaps and contradictions once, and accepting a discovery acts on it', async () => {
    const { db, store } = setup()
    const ids = seed(db)
    const a = ins(db, "INSERT INTO memories (content, category, source, created_at, updated_at) VALUES ('User prefers morning workouts', 'preference', 'user', ?, ?)", NOW, NOW)
    ins(db, "INSERT INTO memories (content, category, source, created_at, updated_at, conflict_with) VALUES ('User prefers evening workouts', 'preference', 'user', ?, ?, ?)", NOW, NOW, a)
    const kg = service(store)
    await kg.maintain()
    const all = store.discoveries({ branch: 'brain' })
    expect(all.find((d) => d.kind === 'gap' && d.nodeIds[0] === store.byKey(`goal:${ids.goal}`)!.id)?.title).toMatch(/No plan yet for the goal “Reach 1500 elo in chess”/)
    expect(all.find((d) => d.kind === 'gap' && /Garden/.test(d.title))).toBeTruthy()
    expect(all.find((d) => d.kind === 'gap' && /TaxPilot/.test(d.title))).toBeUndefined() // it has a task
    expect(all.find((d) => d.kind === 'contradiction')?.title).toMatch(/morning workouts.*evening workouts|evening workouts.*morning workouts/)
    expect(kg.discover()).toBe(0) // not re-reported
    const gap = all.find((d) => d.kind === 'gap')!
    expect(kg.resolveDiscovery(gap.id, false).ok).toBe(true)
    expect(store.discoveries({ branch: 'brain' }).some((d) => d.id === gap.id)).toBe(false)
  })

  it('accepting a duplicate merges; accepting a relationship links as confirmed by you', () => {
    const { store } = setup()
    const kg = service(store)
    const a = store.upsertNode({ key: 'concept:x1', type: 'concept', name: 'Options trading', sourceType: 'entity', trust: 'inferred' }, 't').id
    const b = store.upsertNode({ key: 'concept:x2', type: 'concept', name: 'options-trading', sourceType: 'entity', trust: 'inferred' }, 't').id
    kg.discover()
    const dup = store.discoveries({ branch: 'brain' }).find((d) => d.kind === 'duplicate')!
    expect(dup.nodeIds.sort()).toEqual([a, b].sort())
    expect(kg.resolveDiscovery(dup.id, true).message).toMatch(/Merged/)
    expect(store.counts().nodes).toBe(1)
    const v = store.upsertNode({ key: 'video:1', type: 'video', name: 'Chess openings', sourceType: 'video', sourceId: '1', trust: 'inferred' }, 't').id
    const g = store.upsertNode({ key: 'goal:1', type: 'goal', name: 'Chess', sourceType: 'goal', sourceId: '1', trust: 'user' }, 't').id
    store.addDiscovery({ kind: 'relationship', title: 't', why: 'w', evidence: [], nodeIds: [v, g], confidence: 0.7 }, 'rel:test', 'normal')
    const rel = store.discoveries({ branch: 'brain' }).find((d) => d.kind === 'relationship')!
    kg.resolveDiscovery(rel.id, true)
    expect(store.edgesOf(v).find((e) => e.dst === g)).toMatchObject({ explicit: true, confidence: 1 })
  })

  it('the user can confirm or reject AI inferences, but not reject their own records here', () => {
    const { db, store } = setup()
    const ids = seed(db)
    ingestAll(store)
    const kg = service(store)
    const mem = store.byKey(`memory:${ids.m1}`)!
    expect(kg.confirmNode(mem.id)).toBe(true)
    expect(store.node(mem.id)).toMatchObject({ trust: 'user', confidence: 1 })
    expect(kg.rejectNode(store.byKey(`project:${ids.p1}`)!.id).ok).toBe(false)
    const conv = store.byKey(`conversation:${ids.conv}`)!
    expect(kg.rejectNode(conv.id).ok).toBe(true)
    expect(store.node(conv.id)!.validTo).not.toBeNull()
  })

  it('maintenance runs every stage, reports retrieval quality, and repeats safely', async () => {
    const { db, store } = setup()
    seed(db)
    const kg = service(store)
    const r1 = await kg.maintain()
    expect(r1.errors).toEqual([])
    expect(r1.embedded).toBeGreaterThan(5)
    expect(r1.retrieval?.queries).toBeGreaterThan(0)
    expect(r1.retrieval!.graph).toBeGreaterThanOrEqual(r1.retrieval!.baseline)
    const st = await kg.status()
    expect(st.retrievalAt5).toBe(r1.retrieval!.graph)
    expect(st.semantic).toBe(true)
    const r2 = await kg.maintain()
    expect(r2.ingest.changed).toBe(0)
    expect(r2.embedded).toBe(0)
    expect(r2.discoveries).toBe(0)
  })

  it('without an AI provider or embeddings it still builds the structural graph', async () => {
    const { db, store } = setup()
    seed(db)
    const kg = new KnowledgeService({ store, embedder: async () => null, complete: async () => { throw new Error('no') }, aiReady: () => false, log: () => undefined })
    const r = await kg.maintain()
    expect(r.errors).toEqual([])
    expect(r.extract).toBeNull()
    expect(store.counts().nodes).toBeGreaterThan(8)
    expect((await kg.context('TaxPilot', 'brain'))[0].node.name).toBe('TaxPilot')
  })
})

describe('knowledge graph — Notion mirror (stub client; not verified against live Notion)', () => {
  it('is off by default, exports only normal knowledge, appends instead of overwriting, and never reads its own pages back', async () => {
    const { mirrorState, setMirror, syncMirror } = await import('../../src/main/knowledge/notion')
    const { db, store } = setup()
    const ids = seed(db)
    ingestAll(store)
    expect(mirrorState(store).enabled).toBe(false)
    const calls: string[] = []
    const client = {
      createPage: async (_p: { pageId: string }, title: string, content: string) => (calls.push(`create:${title}:${content.length}`), { id: `page-${calls.length}`, url: 'https://notion.so/x' }),
      append: async (id: string, content: string) => void calls.push(`append:${id}:${content.slice(0, 12)}`)
    }
    expect((await syncMirror(store, client)).error).toMatch(/off/)
    expect(() => setMirror(store, { enabled: true })).toThrow(/Choose the Notion page/)
    setMirror(store, { enabled: true, parentPageId: 'https://www.notion.so/Workspace-0123456789abcdef0123456789abcdef' })
    expect(mirrorState(store).parentPageId).toBe('0123456789abcdef0123456789abcdef')
    const r1 = await syncMirror(store, client)
    expect(r1.error).toBeNull()
    expect(calls.some((c) => c.startsWith('create:TaxPilot'))).toBe(true)
    expect(calls.some((c) => /TFSA|BYDDY|Wealthsimple/.test(c))).toBe(false) // finance never exported
    const r2 = await syncMirror(store, client)
    expect(r2.created + r2.updated).toBe(0) // unchanged → untouched
    db.prepare('UPDATE projects SET description = ? WHERE id = ?').run('Tax filing assistant app for Canada', ids.p1)
    ingestAll(store)
    const r3 = await syncMirror(store, client)
    expect(r3.updated).toBe(1)
    expect(calls.at(-1)).toMatch(/^append:page-\d+:Update 2026-/)
    // A JARVIS-written page that comes back through the Notion inbound mirror is not ingested again.
    const own = calls.findIndex((c) => c.startsWith('create:TaxPilot')) + 1
    db.prepare("INSERT INTO notion_pages (id, object, title, url, last_edited, text, synced_at) VALUES (?, 'page', 'TaxPilot', 'u', ?, 'x', ?)").run(`page-${own}`, NOW, NOW)
    ingestAll(store)
    expect(store.byKey(`notion:page-${own}`)).toBeNull()
  })

  it('routes knowledge questions to the knowledge tools', async () => {
    const { routeGroups } = await import('../../src/main/llm/toolRouter')
    expect(routeGroups('what do you know about TaxPilot?', 'standby').has('knowledge')).toBe(true)
    expect(routeGroups('how is my chess goal connected to the videos I watched', 'standby').has('knowledge')).toBe(true)
    expect(routeGroups('open the knowledge universe', 'standby').has('knowledge')).toBe(true)
    expect(routeGroups('what time is it', 'standby').has('knowledge')).toBe(false)
  })
})

describe('knowledge graph — evaluation scheduling', () => {
  it('an empty first run does not postpone the retrieval measurement', async () => {
    const { db, store } = setup()
    const kg = new KnowledgeService({ store, embedder: async () => fakeEmbedder, complete: async () => '{"items":[]}', aiReady: () => false, log: () => undefined })
    expect((await kg.maintain()).retrieval).toBeNull() // nothing to measure yet
    seed(db)
    expect((await kg.maintain()).retrieval?.queries).toBeGreaterThan(0)
  })
})

describe('knowledge graph — improvements', () => {
  it('groups science candidates into one cluster node with their combined links, and shows them on request', () => {
    const { db, store } = setup()
    seed(db)
    ingestAll(store)
    const concept = store.upsertNode({ key: 'concept:exo', type: 'concept', name: 'Exoplanet search', sourceType: 'entity', trust: 'user', importance: 0.6 }, 'test').id
    for (let i = 0; i < 30; i++) {
      const id = store.upsertNode({ key: `science:${i}`, type: 'research', name: `Planet candidate C${i}`, sourceType: 'science', sourceId: String(i), trust: 'unverified', importance: 0.9 }, 'test').id
      store.upsertEdge({ src: id, dst: concept, type: 'part_of', confidence: 1, explicit: true, source: { type: 'science', id: String(i), evidence: 'test' } }, 'test')
    }
    const all = store.slice({ branch: 'memory', limit: 10 })
    // Ungrouped, the high-importance candidates crowd everything else out of a small view.
    expect(all.nodes.filter((n) => n.sourceType === 'science').length).toBeGreaterThan(5)
    const g = store.slice({ branch: 'memory', limit: 10, group: ['science'] })
    expect(g.nodes.some((n) => n.sourceType === 'science')).toBe(false)
    const cluster = g.nodes.find((n) => n.sourceType === 'cluster')!
    expect(cluster).toMatchObject({ id: -1, name: 'Science candidates (30)', meta: { cluster: 'science', count: 30 } })
    expect(g.clusters).toEqual([{ sourceType: 'science', label: 'Science candidates', count: 30, nodeId: -1 }])
    // The 30 part_of links become one combined link to the concept (when the concept is shown).
    const toConcept = g.edges.filter((e) => e.src === -1 && e.dst === concept)
    expect(toConcept).toHaveLength(1)
    expect(toConcept[0].sources[0].evidence).toMatch(/30 link/)
    expect(new Set(g.edges.map((e) => e.id)).size).toBe(g.edges.length)
    // Unknown source types are never grouped; nothing to group → no cluster.
    expect(store.slice({ branch: 'memory', group: ['memory'] }).clusters).toBeUndefined()
    // The branch in the query cannot be overridden from outside the store's caller.
    expect(store.slice({ branch: 'science', group: ['science'] }).nodes.some((n) => n.access === 'finance')).toBe(false)
  })

  it('the AI budget controls extraction: 0 turns it off; n allows at most n calls', async () => {
    const { db, store } = setup()
    seed(db)
    for (let i = 0; i < 20; i++) ins(db, "INSERT INTO notes (title, body, created_at, updated_at) VALUES (?, 'Notes about Kubernetes and Stripe', ?, ?)", `Note ${i}`, NOW, NOW)
    let calls = 0
    const complete = async () => (calls++, '{"items":[]}')
    const off = new KnowledgeService({ store, embedder: async () => null, complete, aiReady: () => true, log: () => undefined, extractBudget: () => 0 })
    expect((await off.maintain()).extract).toBeNull()
    expect(calls).toBe(0)
    const two = new KnowledgeService({ store, embedder: async () => null, complete, aiReady: () => true, log: () => undefined, extractBudget: () => 2 })
    expect((await two.maintain()).extract?.calls).toBe(2)
    expect(calls).toBe(2)
  })

  it('other branches get only what they may see, as a labelled, bounded prompt section', async () => {
    const { relatedSection, RELATED_HEADER } = await import('../../src/main/knowledge/related')
    const { db, store } = setup()
    seed(db)
    const kg = new KnowledgeService({ store, embedder: async () => fakeEmbedder, complete: async () => '{"items":[]}', aiReady: () => false, log: () => undefined })
    await kg.maintain()
    const eng = await relatedSection((q, m) => kg.promptLines(q, 'engineering', m), 'TaxPilot onboarding project')
    expect(eng.startsWith(RELATED_HEADER)).toBe(true)
    expect(eng).toMatch(/TaxPilot/)
    // Personal knowledge reaches Performance but not Engineering; finance reaches neither.
    store.upsertNode({ key: 'note:personal', type: 'note', name: 'TaxPilot burnout worries', description: 'TaxPilot personal note', sourceType: 'test', trust: 'user', access: 'personal' }, 'test')
    await kg.maintain()
    expect(await kg.promptLines('TaxPilot burnout worries', 'engineering', 8)).not.toEqual(expect.arrayContaining([expect.stringMatching(/burnout/)]))
    expect((await kg.promptLines('TaxPilot burnout worries', 'performance', 8)).some((l) => /burnout/.test(l))).toBe(true)
    expect((await kg.promptLines('BYDDY Wealthsimple TFSA holding', 'performance', 8)).some((l) => /BYDDY|TFSA/.test(l))).toBe(false)
    // Failures and slow lookups never block the caller.
    expect(await relatedSection(async () => { throw new Error('x') }, 'q')).toBe('')
    expect(await relatedSection(() => new Promise(() => undefined), 'q', { ms: 20 })).toBe('')
    expect(await relatedSection(undefined, 'q')).toBe('')
  })
})
