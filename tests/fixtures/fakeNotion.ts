// A stand-in for api.notion.com with a small made-up workspace, following the documented 2025-09-03 shapes.
// Tests only: JARVIS uses another address solely in isolated test profiles.
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

/* eslint-disable @typescript-eslint/no-explicit-any */
export const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
export const rt = (t: string, x: object = {}) => [{ type: 'text', plain_text: t, href: null, ...x }]
const B = (type: string, data: object, kids?: any[]) => ({ type, data, kids })
export const block = { p: (t: string, kids?: any[]) => B('paragraph', { rich_text: rt(t) }, kids), h: (n: number, t: string) => B(`heading_${n}`, { rich_text: rt(t) }), li: (t: string, kids?: any[]) => B('bulleted_list_item', { rich_text: rt(t) }, kids), todo: (t: string, checked = false) => B('to_do', { rich_text: rt(t), checked }), any: B }
export interface FakePage { id: string; title: string; parent: any; edited: string; props?: Record<string, any>; blocks?: any[]; shared?: boolean; trash?: boolean; unlisted?: boolean }

export class FakeNotion {
  token = 'ntn_test_token'
  pages: FakePage[] = []
  sources: { id: string; db: string; title: string; parent: any; edited: string; schema: Record<string, any>; shared?: boolean }[] = []
  log: { method: string; path: string; body: any; version: string }[] = []
  /** Next responses to force, e.g. a 429 with Retry-After. */
  force: { status: number; code: string; retryAfter?: number }[] = []
  pageSize = 100
  noRead = false
  private blocks = new Map<string, any[]>()
  private server: Server | null = null
  private n = 5000

  async listen(): Promise<string> {
    this.server = createServer((req, res) => {
      let s = ''
      req.on('data', (c) => (s += c)).on('end', () => {
        const r = this.handle(req.method!, req.url!, s ? JSON.parse(s) : null, req.headers as Record<string, string>)
        res.writeHead(r.status, { 'Content-Type': 'application/json', ...(r.retryAfter !== undefined ? { 'Retry-After': String(r.retryAfter) } : {}) }).end(JSON.stringify(r.body))
      })
    })
    await new Promise<void>((r) => this.server!.listen(0, '127.0.0.1', r))
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}/v1`
  }
  close(): void { this.server?.close() }
  /** The same server as a fetch function, without a network. */
  fetch = (async (u: any, init: any = {}) => {
    const url = new URL(String(u))
    const r = this.handle(init.method ?? 'GET', url.pathname + url.search, init.body ? JSON.parse(init.body) : null, Object.fromEntries(Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v])) as any)
    return new Response(JSON.stringify(r.body), { status: r.status, headers: r.retryAfter !== undefined ? { 'Retry-After': String(r.retryAfter) } : {} })
  }) as typeof fetch

  private url = (id: string, t: string) => `https://www.notion.so/${t.replace(/\W+/g, '-')}-${id.replace(/-/g, '')}`
  pageJson = (p: FakePage) => ({ object: 'page', id: p.id, created_time: '2026-01-05T09:00:00.000Z', last_edited_time: p.edited, in_trash: !!p.trash, archived: !!p.trash, url: this.url(p.id, p.title), parent: p.parent, properties: { [this.titleKey(p)]: { id: 'title', type: 'title', title: rt(p.title) }, ...p.props } })
  private titleKey = (p: FakePage) => (p.parent.data_source_id ? 'Name' : 'title')
  private sourceJson = (s: this['sources'][number]) => ({ object: 'data_source', id: s.id, created_time: '2026-01-01T09:00:00.000Z', last_edited_time: s.edited, in_trash: false, title: rt(s.title), url: this.url(s.db, s.title), parent: { type: 'database_id', database_id: s.db }, database_parent: s.parent, properties: { Name: { id: 'title', name: 'Name', type: 'title', title: {} }, ...s.schema } })
  private kids(owner: string, list: any[]): any[] {
    const have = this.blocks.get(owner)
    if (have) return have
    const made = list.map((b) => { const id = b.id ?? uid(++this.n); if (b.kids) this.kids(id, b.kids); return { object: 'block', id, type: b.type, has_children: !!b.kids, [b.type]: b.data } })
    this.blocks.set(owner, made)
    return made
  }
  edit(id: string, blocks: any[], edited: string): void { const p = this.pages.find((x) => x.id === id)!; p.blocks = blocks; p.edited = edited; this.blocks.delete(id) }

  private handle(method: string, path: string, body: any, h: Record<string, string>): { status: number; body: any; retryAfter?: number } {
    const u = new URL(path, 'http://x')
    const p = u.pathname.replace(/^\/v1/, '')
    this.log.push({ method, path: p + u.search, body, version: h['notion-version'] })
    const err = (status: number, code: string, message = code) => ({ status, body: { object: 'error', status, code, message } })
    if (h.authorization !== `Bearer ${this.token}`) return err(401, 'unauthorized', 'API token is invalid.')
    const f = this.force.shift()
    if (f) return { ...err(f.status, f.code), retryAfter: f.retryAfter }
    if (p === '/users/me') return { status: 200, body: { object: 'user', type: 'bot', name: 'JARVIS', bot: { workspace_name: 'Test Workspace' } } }
    if (this.noRead) return err(403, 'restricted_resource')
    const list = (all: any[]) => { const start = Number(body?.start_cursor ?? u.searchParams.get('start_cursor') ?? 0); const size = Math.min(this.pageSize, Number(body?.page_size ?? u.searchParams.get('page_size') ?? 100)); return { status: 200, body: { object: 'list', results: all.slice(start, start + size), has_more: start + size < all.length, next_cursor: start + size < all.length ? String(start + size) : null } } }
    const shared = this.pages.filter((x) => x.shared !== false)
    if (p === '/search') {
      const q = String(body.query ?? '').toLowerCase(), kind = body.filter?.value
      return list([...shared.filter((x) => !x.trash && !x.unlisted).map(this.pageJson), ...this.sources.filter((s) => s.shared !== false).map(this.sourceJson)].filter((x: any) => (!kind || x.object === kind) && (x.title ? x.title[0].plain_text : (Object.values(x.properties) as any[]).find((y) => y.type === 'title').title[0].plain_text).toLowerCase().includes(q)).sort((a, b) => b.last_edited_time.localeCompare(a.last_edited_time)))
    }
    const m = p.match(/^\/(pages|blocks|databases|data_sources)\/([^/]+)(?:\/(.+))?$/)
    if (!m) return method === 'POST' && p === '/pages' ? { status: 200, body: this.pageJson({ id: uid(++this.n), title: 'Created', parent: body.parent, edited: '2026-12-24T10:00:00.000Z' }) } : err(400, 'validation_error')
    const [, kind, id, rest] = m
    if (kind === 'data_sources' || kind === 'databases') {
      const s = this.sources.find((x) => (kind === 'databases' ? x.db : x.id) === id && x.shared !== false)
      if (!s) return err(404, 'object_not_found')
      if (rest === 'query') { const since = body.filter?.last_edited_time?.on_or_after; return list(shared.filter((x) => x.parent.data_source_id === s.id && !x.trash && (!since || x.edited >= since)).sort((a, b) => b.edited.localeCompare(a.edited)).map(this.pageJson)) }
      return { status: 200, body: kind === 'databases' ? { object: 'database', id: s.db, title: rt(s.title), data_sources: [{ id: s.id, name: s.title }] } : this.sourceJson(s) }
    }
    const page = this.pages.find((x) => x.id === id)
    if (kind === 'pages') {
      if (!page || page.shared === false) return err(404, 'object_not_found')
      if (rest?.startsWith('properties/')) { const v = Object.values(page.props ?? {}).find((x: any) => x.id === rest.split('/')[1]) as any; return list(v.all.map((r: string) => ({ object: 'property_item', type: 'relation', relation: { id: r } }))) }
      return { status: 200, body: this.pageJson(page) }
    }
    if (method === 'PATCH') return { status: 200, body: { results: [] } }
    if (page && page.shared === false) return err(404, 'object_not_found')
    const kids = this.blocks.get(id) ?? (page ? this.kids(id, page.blocks ?? []) : null)
    return kids && id !== uid(4040) ? list(kids) : err(404, 'object_not_found')
  }
}

export const val = {
  status: (n: string | null) => ({ id: 'st', type: 'status', status: n ? { id: n, name: n } : null }),
  date: (start: string, end: string | null = null) => ({ id: 'dt', type: 'date', date: { start, end } }),
  select: (n: string) => ({ id: 'sl', type: 'select', select: { name: n } }),
  tags: (...n: string[]) => ({ id: 'tg', type: 'multi_select', multi_select: n.map((name) => ({ name })) }),
  rel: (...ids: string[]) => ({ id: 'rl', type: 'relation', relation: ids.map((id) => ({ id })), has_more: false }),
  people: (...n: string[]) => ({ id: 'pp', type: 'people', people: n.map((name) => ({ object: 'user', id: name, name })) }),
  text: (t: string) => ({ id: 'tx', type: 'rich_text', rich_text: rt(t) })
}
const statusSchema = { id: 'st', name: 'Status', type: 'status', status: { options: [{ id: 'a', name: 'Backlog' }, { id: 'b', name: 'Building' }, { id: 'c', name: 'Wrapped up' }], groups: [{ name: 'To-do', option_ids: ['a'] }, { name: 'In progress', option_ids: ['b'] }, { name: 'Complete', option_ids: ['c'] }] } }
/** Days from now as YYYY-MM-DD, so deadlines stay true whenever the tests run. */
export const inDays = (n: number, now = new Date()) => { const d = new Date(now); d.setHours(12); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

export const ID = { projects: uid(1), projectsDb: uid(2), tasks: uid(3), tasksDb: uid(4), goals: uid(5), goalsDb: uid(6), site: uid(11), robot: uid(12), old: uid(13), later: uid(14), t1: uid(21), t2: uid(22), t3: uid(23), g1: uid(31), home: uid(41), ideas: uid(42), notes: uid(43), child: uid(44), secret: uid(45), hidden: uid(46), greenhouse: uid(47) }
export function sampleWorkspace(now = new Date()): FakeNotion {
  const w = new FakeNotion()
  const ws = { type: 'workspace', workspace: true }, inDb = (id: string) => ({ type: 'data_source_id', data_source_id: id })
  const e = (d: number, m = 0) => `2026-12-${String(d).padStart(2, '0')}T10:${String(m).padStart(2, '0')}:00.000Z`
  const src = (id: string, db: string, title: string, schema: object) => ({ id, db, title, parent: { type: 'page_id', page_id: ID.home }, edited: e(1), schema: schema as any })
  w.sources = [
    src(ID.projects, ID.projectsDb, 'Projects', { Status: statusSchema, Lead: { id: 'pp', name: 'Lead', type: 'people', people: {} }, Goal: { id: 'rl', name: 'Goal', type: 'relation', relation: { data_source_id: ID.goals } }, Tags: { id: 'tg', name: 'Tags', type: 'multi_select', multi_select: { options: [] } } }),
    src(ID.tasks, ID.tasksDb, 'Tasks', { Status: statusSchema, Due: { id: 'dt', name: 'Due', type: 'date', date: {} }, Priority: { id: 'sl', name: 'Priority', type: 'select', select: { options: [] } }, Project: { id: 'rl', name: 'Project', type: 'relation', relation: { data_source_id: ID.projects } } }),
    src(ID.goals, ID.goalsDb, 'Goals', { 'Target date': { id: 'dt', name: 'Target date', type: 'date', date: {} } })
  ]
  w.pages = [
    { id: ID.site, title: 'Harbour Website', parent: inDb(ID.projects), edited: e(10), props: { Status: val.status('Building'), Lead: val.people('Robin Vale'), Goal: val.rel(ID.g1), Tags: val.tags('web') }, blocks: [block.h(2, 'Plan'), block.p('The website shows ferry times and sells tickets.'), block.todo('Choose the ticket font'), block.todo('Buy the domain', true)] },
    { id: ID.robot, title: 'Garden Robot', parent: inDb(ID.projects), edited: e(9), props: { Status: val.status('Building'), Lead: val.people('Robin Vale'), Goal: val.rel(ID.g1), Tags: val.tags('hardware') }, blocks: [block.p('A small robot that waters tomatoes when the soil is dry.')] },
    { id: ID.old, title: 'Paper Lantern Shop', parent: inDb(ID.projects), edited: e(2), props: { Status: val.status('Wrapped up'), Lead: val.people(), Goal: val.rel(), Tags: val.tags() }, blocks: [] },
    { id: ID.later, title: 'Kite Museum', parent: inDb(ID.projects), edited: e(3), props: { Status: val.status('Backlog'), Lead: val.people(), Goal: val.rel(), Tags: val.tags() }, blocks: [] },
    { id: ID.t1, title: 'Write ticket page', parent: inDb(ID.tasks), edited: e(8), props: { Status: val.status('Building'), Due: val.date(inDays(-3, now)), Priority: val.select('High'), Project: val.rel(ID.site) }, blocks: [] },
    { id: ID.t2, title: 'Order soil sensor', parent: inDb(ID.tasks), edited: e(7), props: { Status: val.status('Backlog'), Due: val.date(inDays(5, now)), Priority: val.select('Low'), Project: val.rel(ID.robot) }, blocks: [] },
    { id: ID.t3, title: 'Pay old invoice', parent: inDb(ID.tasks), edited: e(6), props: { Status: val.status('Wrapped up'), Due: val.date(inDays(-20, now)), Priority: val.select('High'), Project: val.rel() }, blocks: [] },
    { id: ID.g1, title: 'Launch two products', parent: inDb(ID.goals), edited: e(5), props: { 'Target date': val.date(inDays(20, now)) }, blocks: [block.p('Both must be in customers’ hands.')] },
    { id: ID.home, title: 'Home', parent: ws, edited: e(4), blocks: [
      block.any('child_page', { title: 'Meeting notes' }), block.any('table', { table_width: 2 }, [block.any('table_row', { cells: [rt('Boat'), rt('Seats')] }), block.any('table_row', { cells: [rt('Gull'), rt('40')] })]),
      block.any('toggle', { rich_text: rt('Crew') }, [block.li('Captain', [block.p('Sleeps aboard')])]), block.any('column_list', {}, [block.any('column', {}, [block.p('Left side')]), block.any('column', {}, [block.p('Right side')])]),
      block.any('image', { type: 'external', external: { url: 'https://example.com/boat.png' }, caption: rt('The boat') }), block.any('unsupported', { block_type: 'form' }), { ...block.any('synced_block', { synced_from: { block_id: 'x' } }, []), id: uid(4040) }, block.any('numbered_list_item', { rich_text: rt('First') }), block.any('numbered_list_item', { rich_text: rt('Second') }), block.p('') ] },
    { id: ID.ideas, title: 'Ideas', parent: ws, edited: e(12), blocks: [block.li('A lighthouse podcast'), block.li('Solar powered bird feeder')] },
    { id: ID.greenhouse, title: 'Greenhouse idea', parent: ws, edited: e(11), blocks: [block.p('Grow tomatoes all winter. The Garden Robot could water the plants when the soil gets dry.')] },
    { id: ID.notes, title: 'Meeting notes', parent: { type: 'page_id', page_id: ID.home }, edited: e(4), unlisted: true, blocks: [block.p('We agreed that the harbour closes at nine in the evening.'), block.any('paragraph', { rich_text: [{ type: 'mention', plain_text: 'Harbour Website', href: null, mention: { type: 'page', page: { id: ID.site } } }] })] },
    { id: ID.secret, title: 'Logins', parent: ws, edited: e(3), blocks: [block.p('password: correct-horse-battery')] },
    { id: ID.hidden, title: 'Private diary', parent: ws, edited: e(13), shared: false, blocks: [block.p('Nobody may read this.')] }
  ]
  w.pages.find((p) => p.id === ID.home)!.blocks![0].id = ID.notes
  return w
}
