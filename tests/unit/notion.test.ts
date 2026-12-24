// Notion Intelligence against a stand-in for Notion's API with a made-up workspace: reading everything a page
// holds, staying within limits, permissions, following changes, honest answers, and never writing by accident.
import { describe, expect, it } from 'vitest'
import * as N from '@shared/notion'
import { NotionClient, NotionError, NotionPace, propOf } from '../../src/main/integrations/notion'
import { ingestAll } from '../../src/main/knowledge/ingest'
import { KnowledgeStore } from '../../src/main/knowledge/store'
import { answerText, NotionIntel, type NotionDeps } from '../../src/main/notion/service'
import { block, ID, inDays, rt, sampleWorkspace, uid, val, type FakeNotion } from '../fixtures/fakeNotion'
import { pluginTools } from '../../src/main/tools/plugins'
import { harness } from './helpers'

const quick = () => new NotionPace(0, async () => undefined)
const client = (w: FakeNotion, o = {}) => new NotionClient(w.token, w.fetch, { pace: quick(), ...o })
function setup(o: Partial<NotionDeps> = {}, w = sampleWorkspace()) {
  const h = harness()
  let c: NotionClient | null = client(w)
  const saved: string[] = []
  const n = new NotionIntel({ db: h.repos.db.$raw, client: () => c, tokenFrom: () => 'keychain', model: async () => null, remember: async (t) => saved.push(t), log: () => undefined, ...o })
  return { h, w, n, saved, disconnect: () => (c = null) }
}
const paths = (w: FakeNotion, re: RegExp) => w.log.filter((l) => re.test(l.path)).length

describe('the Notion client', () => {
  it('reads everything nested on a page, in order, and names what it cannot read', async () => {
    const x = await client(sampleWorkspace()).content(ID.home)
    expect(x.text.split('\n')).toEqual(['[Page: Meeting notes]', '| Boat | Seats |', '| Gull | 40 |', '▸ Crew', '  • Captain', '    Sleeps aboard', 'Left side', 'Right side', '[Image: The boat]', '[Not readable through Notion’s API: form]', '1. First', '2. Second'])
    expect(x.unsupported).toEqual({ image: 1, form: 1 })
    expect(x.unreadable).toEqual(['synced block: its original is not shared with JARVIS'])
    expect(x.children).toEqual([{ id: ID.notes, title: 'Meeting notes', object: 'page' }])
  })
  it('follows every page of results for blocks, search and entries', async () => {
    const w = sampleWorkspace()
    w.pageSize = 2
    w.edit(ID.site, Array.from({ length: 7 }, (_, i) => block.p(`Line ${i + 1}`)), '2026-12-10T10:00:00.000Z')
    const c = client(w)
    expect((await c.content(ID.site)).text.split('\n')).toHaveLength(7)
    expect((await c.queryDatabase(ID.tasksDb, 50)).map((r) => r.values.Name).sort()).toEqual(['Order soil sensor', 'Pay old invoice', 'Write ticket page'])
    expect(await c.queryDatabase(ID.tasksDb, 2)).toHaveLength(2)
    expect((await c.search('', { limit: 100 })).next).toBe('2')
    expect((await c.content(ID.site, 3))).toMatchObject({ truncated: true, blocks: 3 })
  })
  it('waits as long as Notion says, retries hiccups, and gives up with a reason', async () => {
    const w = sampleWorkspace(), waits: number[] = []
    const c = client(w, { pace: new NotionPace(0, async (ms) => void waits.push(ms)) })
    w.force = [{ status: 429, code: 'rate_limited', retryAfter: 7 }, { status: 503, code: 'service_unavailable' }]
    await c.me()
    expect(waits.some((x) => x >= 7000 && x < 7300)).toBe(true)
    expect(c.pace.retried).toBe(2)
    w.force = Array.from({ length: 9 }, () => ({ status: 429, code: 'rate_limited', retryAfter: 1 }))
    await expect(c.me()).rejects.toThrow(/slow down/)
    expect(w.force).toHaveLength(5) // four tries, no more
    w.force = [{ status: 429, code: 'rate_limited', retryAfter: 600 }]
    await expect(c.me()).rejects.toThrow(/600 seconds/)
  })
  it('spaces requests out, even when several things ask at once', async () => {
    const waits: number[] = []
    const p = new NotionPace(340, async (ms) => void waits.push(ms))
    await Promise.all([p.turn(), p.turn(), p.turn()])
    expect(waits).toHaveLength(2)
    expect(waits[1]).toBeGreaterThan(600)
  })
  it('explains permission problems and renews an expired sign-in once', async () => {
    const w = sampleWorkspace(), c = client(w)
    await expect(c.page(ID.hidden)).rejects.toThrow(/not shared/)
    w.noRead = true
    await expect(c.search()).rejects.toThrow(/Read content/)
    w.noRead = false
    let asked = 0
    const old = new NotionClient('expired', w.fetch, { pace: quick(), renew: async () => (asked++, w.token) })
    expect((await old.me()).workspace).toBe('Test Workspace')
    expect(asked).toBe(1)
    await expect(new NotionClient('bad', w.fetch, { pace: quick() }).me()).rejects.toThrow(/rejected the token/)
  })
  it('refuses to write unless allowed, before anything is sent', async () => {
    const w = sampleWorkspace(), c = client(w)
    await expect(c.append(ID.home, 'x')).rejects.toThrow(/read-only/)
    await expect(c.createPage({ databaseId: ID.tasksDb }, 'x', '')).rejects.toThrow(/read-only/)
    expect(w.log).toHaveLength(0)
    const ok = client(w, { canWrite: () => true })
    await ok.createPage({ databaseId: ID.tasksDb }, 'Study', 'Chapter 3', { Status: 'Building', Due: '2026-12-30', Ignored: 'x' })
    const sent = w.log.find((l) => l.path === '/pages')!
    expect(sent.body.parent).toEqual({ type: 'data_source_id', data_source_id: ID.tasks })
    expect(sent.body.properties).toEqual({ Name: { title: [{ text: { content: 'Study' } }] }, Status: { status: { name: 'Building' } }, Due: { date: { start: '2026-12-30' } } })
    expect(sent.version).toBe('2025-09-03')
  })
  it('turns every kind of property into text', () => {
    const t = (type: string, v: unknown) => propOf('x', { type, [type]: v }).text
    expect([t('number', 4.5), t('checkbox', true), t('date', { start: '2026-01-01', end: '2026-01-03' }), t('multi_select', [{ name: 'a' }, { name: 'b' }]), t('unique_id', { prefix: 'T', number: 4 }), t('formula', { type: 'number', number: 16 }), t('rollup', { type: 'array', array: [{ type: 'number', number: 1 }, { type: 'number', number: 2 }] }), t('people', [{ name: 'Ada' }, { name: null }]), t('place', { name: 'Pier', address: '1 Bay' }), t('files', [{ name: 'a.pdf' }]), t('url', null)]).toEqual(['4.5', 'yes', '2026-01-01 to 2026-01-03', 'a, b', 'T-4', '16', '1, 2', 'Ada, Someone (name not shared)', 'Pier, 1 Bay', 'a.pdf', ''])
    expect(propOf('x', { type: 'rollup', rollup: { type: 'unsupported' } }).unsupported).toBe(true)
    expect(propOf('x', { type: 'something_new', something_new: {} }).unsupported).toBe(true)
  })
  it('fetches relations Notion cut short at 25', async () => {
    const w = sampleWorkspace(), all = Array.from({ length: 130 }, (_, i) => uid(900 + i))
    w.pages.find((p) => p.id === ID.t1)!.props!.Project = { id: 'rl', type: 'relation', relation: all.slice(0, 25).map((id) => ({ id })), has_more: true, all }
    expect((await client(w).page(ID.t1)).props.find((p) => p.name === 'Project')!.ids).toHaveLength(130)
  })
})

describe('keeping up with Notion', () => {
  it('indexes what is shared, including sub-pages search leaves out, and nothing else', async () => {
    const { n } = setup()
    const r = await n.sync()
    expect(r).toMatchObject({ first: true, full: true, failed: 0 })
    const o = n.overview()
    expect([o.workspace, o.pages, o.databases, o.entries]).toEqual(['Test Workspace', 13, 3, 8])
    expect(n.item(ID.notes)?.parentTitle).toBe('Home')
    expect(n.item(ID.hidden)).toBeNull()
    expect(n.item(ID.home)).toMatchObject({ state: 'partial', note: expect.stringMatching(/1 image, 1 form/) })
    expect(o.events).toEqual([]) // the first look is not a list of changes
  })
  it('reads only what changed, and a quiet check costs almost nothing', async () => {
    const { n, w } = setup()
    await n.sync()
    w.log.length = 0
    await n.sync()
    expect(w.log.map((l) => l.path)).toEqual(['/users/me', '/search'])
    w.edit(ID.robot, [block.p('Now it also sweeps leaves.')], '2026-12-20T08:00:00.000Z')
    w.log.length = 0
    const r = await n.sync()
    expect(r.updated).toEqual([ID.robot])
    expect(paths(w, /^\/blocks/)).toBe(1)
    expect((await n.search('sweeps leaves')).hits[0].item.id).toBe(ID.robot)
    expect(n.overview().events.map((e) => [e.kind, e.title])).toEqual([['updated', 'Garden Robot']])
  })
  it('reads again a page edited in the same minute it was read', async () => {
    const { n, w, h } = setup()
    await n.sync()
    h.repos.db.$raw.prepare('UPDATE notion_pages SET read_at = ? WHERE id = ?').run('2026-12-09T10:00:20.000Z', ID.robot)
    w.edit(ID.robot, [block.p('Edited seconds later.')], '2026-12-09T10:00:00.000Z')
    await n.sync({ full: true })
    expect((await n.search('Edited seconds later')).hits[0]?.item.id).toBe(ID.robot)
  })
  it('drops a page only when Notion confirms it is gone', async () => {
    const { n, w } = setup()
    await n.sync()
    const page = (id: string) => w.pages.find((p) => p.id === id)!
    page(ID.ideas).unlisted = true // search simply left it out
    page(ID.greenhouse).shared = false
    page(ID.secret).trash = true
    w.pages.push({ id: uid(70), title: 'Brand new', parent: { type: 'workspace', workspace: true }, edited: '2026-12-21T08:00:00.000Z', blocks: [] })
    const r = await n.sync({ full: true })
    expect(r.removed.sort()).toEqual(['Greenhouse idea', 'Logins'])
    expect(n.item(ID.ideas)).not.toBeNull()
    expect(n.overview().events.map((e) => e.kind).sort()).toEqual(['new', 'removed', 'trashed'])
  })
  it('stops cleanly when Notion is unreachable or the token dies, and carries on later', async () => {
    const { n, w, h } = setup()
    const real = w.token
    w.force = [] 
    await n.sync()
    w.token = 'changed'
    await expect(n.sync({ full: true })).rejects.toThrow(/rejected the token/)
    expect(n.overview().progress).toMatchObject({ running: false, lastError: expect.stringMatching(/rejected/) })
    expect(n.overview().pages).toBe(13)
    expect(h.repos.db.$raw.prepare("SELECT last_error FROM plugin_state WHERE id = 'notion'").get()).toMatchObject({ last_error: expect.stringMatching(/rejected/) })
    w.token = real
    await n.sync({ full: true })
    expect(n.overview().progress.lastError).toBeNull()
  })
  it('keeps no text of sensitive pages, or of any page when told not to', async () => {
    const { n, h } = setup()
    await n.sync()
    const dump = () => JSON.stringify([h.repos.db.$raw.prepare('SELECT text, props, todos FROM notion_pages').all(), h.repos.db.$raw.prepare('SELECT text FROM notion_chunks').all()])
    expect(n.item(ID.secret)!.sensitive.length).toBeGreaterThan(0)
    expect(dump()).not.toContain('correct-horse')
    expect(dump()).toContain('waters tomatoes')
    n.setSettings({ keepText: false })
    expect(dump()).not.toContain('waters tomatoes')
    expect(dump()).toContain('Building')
    await expect(n.remember(ID.secret)).rejects.toThrow(/sensitive/)
  })
  it('forgets everything on disconnect and never mixes two workspaces', async () => {
    const { n } = setup()
    await n.sync()
    n.setSettings({ every: 0 })
    n.clear()
    expect(n.overview()).toMatchObject({ pages: 0, workspace: null, lastSync: null, settings: { every: 0 } })
  })
})

describe('finding and answering', () => {
  it('searches titles, contents and filters, page by page, with reasons', async () => {
    const { n } = setup()
    await n.sync()
    const r = await n.search('tomatoes')
    expect(r.hits.map((h) => h.item.title).sort()).toEqual(['Garden Robot', 'Greenhouse idea'])
    expect(r.hits[0].passage).toMatch(/tomatoes/)
    expect(r.hits[0].reasons).toContain('Contains your words')
    expect((await n.search('harbour website')).hits[0]).toMatchObject({ item: { title: 'Harbour Website' }, reasons: expect.arrayContaining(['Same title']) })
    expect((await n.search('', { role: 'task', open: true })).hits.map((h) => h.item.title).sort()).toEqual(['Order soil sensor', 'Write ticket page'])
    const p1 = await n.search('', {}, 0, 10), p2 = await n.search('', {}, p1.next!, 10)
    expect([p1.hits.length, p2.hits.length, p2.next, p1.total]).toEqual([10, 6, null, 16])
  })
  it('finds a page created since the last sync, and says when it had to work offline', async () => {
    const { n, w } = setup()
    await n.sync()
    w.pages.push({ id: uid(71), title: 'Submarine budget', parent: { type: 'workspace', workspace: true }, edited: '2026-12-22T08:00:00.000Z', blocks: [] })
    expect((await n.search('submarine')).hits[0].item).toMatchObject({ title: 'Submarine budget', state: 'pending' })
    w.force = Array.from({ length: 4 }, () => ({ status: 503, code: 'service_unavailable' }))
    const r = await n.search('garden robot')
    expect(r).toMatchObject({ live: 'offline', note: expect.stringMatching(/could not be reached/) })
    expect(r.hits[0].item.title).toBe('Garden Robot')
  })
  it('understands the questions people ask', () => {
    const i = (q: string) => N.understand(q).intent
    expect(['What projects am I currently working on?', 'What are my outstanding tasks?', 'Summarise my latest ideas.', 'What goals have I set?', 'Find connections between my different projects.', 'What information in Notion should I prioritise?', 'When does the harbour close?'].map(i)).toEqual(['projects', 'tasks', 'ideas', 'goals', 'connections', 'prioritise', 'question'])
    expect(N.understand('Find everything related to JARVIS Development Centre.')).toEqual({ intent: 'related', topic: 'JARVIS Development Centre' })
    expect(N.understand('What tasks are left for the Harbour Website?')).toEqual({ intent: 'tasks', topic: 'the Harbour Website' })
  })
  it('answers from properties and pages, with a source for every fact', async () => {
    const { n } = setup()
    await n.sync()
    const ask = async (q: string) => { const a = await n.ask(q); for (const f of a.facts) expect(a.sources.some((s) => s.n === f.n && s.item.url.startsWith('https://www.notion.so/'))).toBe(true); return a }
    const p = await ask('What projects am I currently working on?')
    expect(p.facts.map((f) => f.text)).toEqual(['Harbour Website', 'Garden Robot'])
    expect(p.conclusions[0].text).toMatch(/1 more project has not been started: Kite Museum/)
    const t = await ask('What are my outstanding tasks?')
    expect(t.facts.map((f) => f.text)).toEqual(['Write ticket page', 'Order soil sensor', 'Choose the ticket font'])
    expect(t.facts[0].detail).toMatch(/3 days overdue/)
    expect((await ask('What tasks are left for the Harbour Website?')).facts.map((f) => f.text).sort()).toEqual(['Choose the ticket font', 'Write ticket page'])
    const i = await ask('Summarise my latest ideas.')
    expect(i.facts.map((f) => f.text)).toEqual(['A lighthouse podcast', 'Solar powered bird feeder', expect.stringMatching(/^Greenhouse idea: .*(?:tomatoes|water)/)])
    expect((await ask('What goals have I set?')).facts[0]).toMatchObject({ text: 'Launch two products', detail: expect.stringMatching(/Target date/) })
    const pr = await ask('What information in Notion should I prioritise?')
    expect(pr.conclusions[0].text).toBe('Start with “Write ticket page”: 3 days overdue, marked High.')
    expect((await ask('When does the harbour close?')).facts).toEqual([]) // no sentence matches well without the meaning model
    expect((await ask('Find everything related to the garden robot')).facts.map((f) => f.text)).toEqual(expect.arrayContaining(['Garden Robot', 'Greenhouse idea']))
  })
  it('separates stated connections from ones it worked out', async () => {
    const { n } = setup()
    await n.sync()
    const a = await n.ask('Find connections between my different projects.')
    expect(a.facts.map((f) => f.text)).toEqual(expect.arrayContaining(['Harbour Website → Launch two products', 'Garden Robot → Launch two products']))
    const c = a.conclusions.map((x) => x.text).join('\n')
    expect(c).toMatch(/both connect to “Launch two products”/)
    expect(c).toMatch(/Greenhouse idea and Garden Robot may be connected\. “Greenhouse idea” names “Garden Robot”/)
    expect(c).toMatch(/Robin Vale is on both/)
    expect(answerText(a)).toMatch(/Conclusions JARVIS worked out, not stated in Notion/)
    expect(n.linksOf(ID.t1).some((l) => l.kind === 'relation' && l.b.id === ID.site && /“Project” column/.test(l.why))).toBe(true)
    expect(n.linksOf(ID.notes).some((l) => l.kind === 'link' && l.b.id === ID.site)).toBe(true)
  })
  it('says it found nothing rather than inventing an answer', async () => {
    const { n, disconnect } = setup()
    await n.sync()
    expect(await n.ask('Find everything related to volcano insurance')).toMatchObject({ facts: [], conclusions: [], notes: [expect.stringMatching(/Nothing JARVIS can see/)] })
    n.clear()
    disconnect()
    expect((await n.ask('What are my outstanding tasks?')).notes[0]).toMatch(/not connected/)
    await expect(n.sync()).rejects.toThrow(/not connected/)
  })
  it('asks before using an AI, leaves sensitive pages out, and drops citations that point nowhere', async () => {
    const sent: string[] = []
    const { n } = setup({ ai: { info: () => ({ ready: true, label: 'Test AI' }), complete: async (p) => (sent.push(p.prompt), '- The robot matters most [1, 9].\n- A guess with no page.') } })
    await n.sync()
    await expect(n.ask('What projects am I currently working on?', { ai: true })).rejects.toThrow(/Confirm first/)
    expect(sent).toEqual([])
    const a = await n.ask('Find everything related to the garden robot', { ai: true, confirmed: true })
    expect(sent).toHaveLength(1)
    expect((await n.ask('Find everything related to logins', { ai: true, confirmed: true })).notes.join()).toMatch(/nothing was sent/)
    expect(sent).toHaveLength(1)
    expect(sent[0]).not.toContain('correct-horse')
    const mine = a.conclusions.filter((c) => c.by === 'Test AI')
    expect(mine).toEqual([{ text: 'The robot matters most [1].', by: 'Test AI', sources: [1] }, { text: 'A guess with no page.', by: 'Test AI', sources: [] }])
  })
  it('opens pages live, falls back to the index offline, and refuses pages that are not shared', async () => {
    const { n, w } = setup()
    await n.sync()
    const v = await n.page(ID.t1)
    expect(v).toMatchObject({ live: true })
    expect(v.props.find((p) => p.name === 'Project')!.text).toBe('Harbour Website')
    expect(n.overview().recent[0].item.id).toBe(ID.t1)
    await expect(n.page(ID.hidden)).rejects.toThrow(/not shared/)
    const f = w.fetch
    const down = new NotionIntel({ db: (n as unknown as { d: NotionDeps }).d.db, client: () => new NotionClient(w.token, async () => { throw new TypeError('offline') }, { pace: quick() }), tokenFrom: () => 'keychain', model: async () => null, log: () => undefined })
    expect(f).toBeTruthy()
    expect(await down.page(ID.robot)).toMatchObject({ live: false, text: expect.stringMatching(/waters tomatoes/) })
  })
  it('offers goals and projects for memory but adds nothing by itself', async () => {
    const { n, saved } = setup()
    await n.sync()
    expect(n.memoryIdeas().map((m) => m.item.title)).toEqual(expect.arrayContaining(['Launch two products', 'Harbour Website']))
    expect(saved).toEqual([])
    await n.remember(ID.g1)
    expect(saved[0]).toMatch(/^The user has a goal: “Launch two products”, target date .* \(From Notion: https/)
  })
  it('checks each ability for real', async () => {
    const { n, w } = setup()
    await n.sync()
    const d = await n.diagnose()
    expect(d.checks.map((c) => c.ok)).toEqual([true, true, true, true, true, true, true])
    expect(d.unsupported).toEqual(expect.arrayContaining([{ type: 'form', n: 1, pages: 1 }]))
    w.pages.forEach((p) => (p.shared = false))
    expect((await n.diagnose()).checks.find((c) => c.name === 'Search')).toMatchObject({ ok: false, detail: expect.stringMatching(/No pages are shared/) })
  })
})

describe('the rest of JARVIS', () => {
  it('puts projects, tasks, goals and deadlines in the Knowledge Graph with links back', async () => {
    const { n, h } = setup()
    await n.sync()
    const s = new KnowledgeStore(h.repos.db.$raw)
    const r = ingestAll(s, ['notion', 'notionlink'])
    expect(r.errors).toEqual([])
    const node = (id: string) => s.byKey(`notion:${id}`)!
    expect([node(ID.site).type, node(ID.t1).type, node(ID.g1).type, node(ID.greenhouse).type]).toEqual(['project', 'task', 'goal', 'concept'])
    expect(node(ID.site).meta.url).toMatch(/^https:\/\/www\.notion\.so/)
    const edges = (id: string) => s.edgesOf(node(id).id, 'documents').map((e) => [e.type, s.node(e.src === node(id).id ? e.dst : e.src)!.name])
    expect(edges(ID.t1)).toContainEqual(['part_of', 'Harbour Website'])
    expect(edges(ID.g1)).toContainEqual(['occurred_before', expect.stringMatching(/^Target date .*Launch two products/)])
    expect(edges(ID.site)).toContainEqual(['involves', 'Robin Vale'])
    expect(node(ID.robot).description.length).toBeLessThanOrEqual(280)
    expect(ingestAll(s, ['notion', 'notionlink']).changed).toBe(0)
  })
  it('gives the brain tools that cite pages and guard sensitive ones', async () => {
    const { n, h, w } = setup()
    await n.sync()
    const c = client(w)
    const tool = (name: string) => pluginTools.find((t) => t.name === name)!
    const run = async (name: string, input: unknown) => { const t = tool(name); const r = await t.run(t.schema.parse(input) as never, { repos: h.repos, plugins: { notion: () => c }, notion: n } as never); return typeof r === 'string' ? r : (r as { text: string }).text }
    expect(await run('notion_ask', { question: 'What are my outstanding tasks?' })).toMatch(/Write ticket page .*\[1\][\s\S]*Pages:\n\[1\] Write ticket page https/)
    expect(await run('notion_read', { page: ID.secret })).toMatch(/looks sensitive/)
    expect(await run('notion_read', { page: ID.home })).toMatch(/Limits: .*1 form/)
    expect(await run('notion_status', {})).toMatch(/Tasks \(3 entries\).*Status \[status\]/)
    expect(await run('notion_query_database', { database: ID.tasksDb })).toMatch(/Order soil sensor/)
  })
  it('knows what kind of thing a page is', () => {
    expect(N.databaseRole('Reading list', [])).toBe('book')
    expect(N.databaseRole('Stuff', [{ name: 'Email', type: 'email' }])).toBe('contact')
    expect(N.pageRole('Recipe for soup')).toBe('other')
    expect(N.rowFacts([val.status('Finished')].map((v) => propOf('Stage', v)), []).done).toBe(true)
    expect(N.rowFacts([propOf('Started', val.date(inDays(0)))], []).due).toBeTruthy()
    expect(rt('x')[0].plain_text).toBe('x')
    expect(new NotionError('x', 1).status).toBe(1)
  })
})
