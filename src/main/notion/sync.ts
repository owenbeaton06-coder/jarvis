// Keeping the Notion index current: list what is shared, read only what changed, notice what left.
//   quick — newest edits first, stopping at the first page of results with nothing new (usually one request);
//   full  — everything shared, every database's entries, and a check on each page that no longer shows up.
// Notion's search is not a guaranteed inventory, so a page is dropped only after Notion itself says it is
// gone, never because a listing left it out. It can stop at any point and carry on next time.
import { createHash } from 'node:crypto'
import type Database from 'better-sqlite3'
import { sensitiveKinds } from '@shared/fileintel'
import { databaseRole, pageRole, rowFacts, type NotionProgress, type NotionProp, type NotionRole, type NotionSchemaProp, type NotionSettings } from '@shared/notion'
import { chunkText } from '../files/indexer'
import { NotionError, type NotionClient, type NotionPageRef } from '../integrations/notion'

const TEXT_MAX = 40_000
const CHECK_MAX = 150
/** What is kept of a page that looks sensitive: never free text, numbers or contact details. */
const PLAIN = new Set(['title', 'status', 'select', 'date', 'checkbox', 'relation'])
export interface SyncDeps { db: () => Database.Database; client: () => NotionClient | null; settings: () => NotionSettings; changed: () => void; stopped: () => boolean }
export interface SyncResult { first: boolean; full: boolean; fresh: string[]; updated: string[]; removed: string[]; read: number; failed: number; notes: string[] }
interface Known { id: string; last_edited: string; read_at: string | null; state: string; object: string }

export const kvGet = (db: Database.Database, k: string): string | null => (db.prepare('SELECT value FROM notion_kv WHERE key = ?').get(k) as { value: string } | undefined)?.value ?? null
export const kvSet = (db: Database.Database, k: string, v: string): void => void db.prepare('INSERT INTO notion_kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, v)
/** Properties as lines, so a search finds “High” or a person's name. */
export const propLines = (props: NotionProp[]): string => props.filter((p) => p.text && p.type !== 'title' && !['created_time', 'last_edited_time', 'relation', 'button'].includes(p.type)).map((p) => `${p.name}: ${p.text}`).join('\n')

export class NotionSync {
  progress: NotionProgress = { running: false, phase: 'idle', done: 0, total: 0, current: null, lastError: null }
  private lastTick = 0
  constructor(private d: SyncDeps) {}
  private get db() {
    return this.d.db()
  }
  private tick(p: Partial<NotionProgress>, force = false): void {
    Object.assign(this.progress, p)
    if (force || Date.now() - this.lastTick > 1200) {
      this.lastTick = Date.now()
      this.d.changed()
    }
  }

  async run(full: boolean): Promise<SyncResult> {
    const c = this.d.client()
    if (!c) throw new Error('Notion is not connected.')
    const first = !kvGet(this.db, 'lastFull')
    const out: SyncResult = { first, full, fresh: [], updated: [], removed: [], read: 0, failed: 0, notes: [] }
    const start = new Date().toISOString()
    full ||= first
    out.full = full
    this.tick({ running: true, phase: 'listing', done: 0, total: 0, current: null, lastError: null }, true)
    try {
      const me = await c.me()
      const was = kvGet(this.db, 'workspace')
      if (was && me.workspace && was !== me.workspace) this.clear() // another workspace: never mix two
      if (me.workspace) kvSet(this.db, 'workspace', me.workspace)
      if (me.name) kvSet(this.db, 'bot', me.name)

      await this.list(c, full, out, start)
      if (full && !this.d.stopped()) {
        await this.databases(c, out, start)
        await this.departed(c, out, start)
      }
      await this.read(c, out)
      if (this.d.stopped()) return out
      kvSet(this.db, 'lastSync', new Date().toISOString())
      if (full) kvSet(this.db, 'lastFull', new Date().toISOString())
      if (!first) this.log(out)
      return out
    } catch (e) {
      this.progress.lastError = e instanceof Error ? e.message : String(e)
      throw e
    } finally {
      this.tick({ running: false, phase: 'idle', current: null }, true)
    }
  }

  private known(): Map<string, Known> {
    return new Map((this.db.prepare('SELECT id, last_edited, read_at, state, object FROM notion_pages').all() as Known[]).map((r) => [r.id, r]))
  }
  /** Notion's edit times are whole minutes, so a page read within that same minute is read once more. */
  private fresh(k: Known | undefined, edited: string): boolean {
    return !!k && k.last_edited === edited && !!k.read_at && Date.parse(k.read_at) >= Date.parse(edited) + 60_000 && k.state !== 'pending' && k.state !== 'error'
  }

  private async list(c: NotionClient, full: boolean, out: SyncResult, at: string): Promise<void> {
    const known = this.known()
    let cursor: string | undefined
    let n = 0
    do {
      const r = await c.search('', { limit: 100, cursor })
      let news = 0
      this.db.transaction(() => {
        for (const p of r.items) {
          if (p.trashed) continue
          if (!this.fresh(known.get(p.id), p.lastEdited) || p.object === 'database') news += this.save(p, r.props.get(p.id) ?? [], r.schemas.get(p.id), known.get(p.id), out, at) ? 1 : 0
          else this.db.prepare('UPDATE notion_pages SET seen_at = ? WHERE id = ?').run(at, p.id)
        }
      })()
      n += r.items.length
      this.tick({ done: n, total: 0 })
      if (!full && !news) break
      cursor = r.next ?? undefined
    } while (cursor && !this.d.stopped())
    this.roles()
  }

  /** Entries of every database; Notion's search can lag behind or leave some out. */
  private async databases(c: NotionClient, out: SyncResult, at: string): Promise<void> {
    const dbs = this.db.prepare("SELECT id, title FROM notion_pages WHERE object = 'database'").all() as { id: string; title: string }[]
    this.tick({ phase: 'databases', done: 0, total: dbs.length })
    for (const [i, d] of dbs.entries()) {
      if (this.d.stopped()) return
      this.tick({ done: i, current: d.title })
      const known = this.known()
      let cursor: string | undefined
      try {
        do {
          const r = await c.entries(d.id, { cursor })
          this.db.transaction(() => {
            for (const x of r.rows) {
              if (x.ref.trashed) continue
              if (!this.fresh(known.get(x.ref.id), x.ref.lastEdited)) this.save(x.ref, x.props, undefined, known.get(x.ref.id), out, at)
              else this.db.prepare('UPDATE notion_pages SET seen_at = ? WHERE id = ?').run(at, x.ref.id)
            }
          })()
          if (r.incomplete) {
            out.notes.push(`“${d.title}”: ${r.incomplete}`)
            this.db.prepare("UPDATE notion_pages SET state = 'partial', note = ? WHERE id = ?").run(r.incomplete, d.id)
          }
          cursor = r.next ?? undefined
        } while (cursor && !this.d.stopped())
      } catch (e) {
        if (!(e instanceof NotionError) || ![400, 403, 404].includes(e.status)) throw e
        out.failed++
        this.db.prepare("UPDATE notion_pages SET state = 'error', note = ? WHERE id = ?").run(e.message, d.id)
      }
    }
    this.roles()
  }

  /** Pages that did not show up: ask Notion about each one before letting it go. */
  private async departed(c: NotionClient, out: SyncResult, at: string): Promise<void> {
    const gone = this.db.prepare('SELECT id, object, title, url FROM notion_pages WHERE seen_at IS NULL OR seen_at < ? ORDER BY seen_at LIMIT ?').all(at, CHECK_MAX + 1) as { id: string; object: string; title: string; url: string }[]
    if (gone.length > CHECK_MAX) out.notes.push('More pages than usual were missing from the list; the rest are checked next time.')
    this.tick({ phase: 'removed', done: 0, total: Math.min(CHECK_MAX, gone.length) })
    for (const [i, g] of gone.slice(0, CHECK_MAX).entries()) {
      if (this.d.stopped()) return
      this.tick({ done: i, current: g.title })
      let kind: 'removed' | 'trashed' | null = null
      try {
        const ref = g.object === 'database' ? (await c.dataSource(g.id)).ref : (await c.page(g.id)).ref
        if (ref.trashed) kind = 'trashed'
      } catch (e) {
        if (!(e instanceof NotionError) || e.status !== 404) throw e
        kind = 'removed'
      }
      if (kind) this.drop(g, kind, out)
      else this.db.prepare('UPDATE notion_pages SET seen_at = ? WHERE id = ?').run(at, g.id)
    }
  }
  private drop(g: { id: string; title: string; url: string }, kind: 'removed' | 'trashed', out: SyncResult): void {
    this.db.prepare('DELETE FROM notion_pages WHERE id = ?').run(g.id)
    this.event(kind, g)
    out.removed.push(g.title)
  }
  private event(kind: string, p: { id: string; title: string; url: string }): void {
    this.db.prepare('INSERT INTO notion_events (at, kind, page, title, url) VALUES (?, ?, ?, ?, ?)').run(new Date().toISOString(), kind, p.id, p.title, p.url)
    this.db.prepare('DELETE FROM notion_events WHERE id <= (SELECT max(id) FROM notion_events) - 500').run()
  }
  private log(out: SyncResult): void {
    const get = this.db.prepare('SELECT id, title, url FROM notion_pages WHERE id = ?')
    for (const [kind, ids] of [['new', out.fresh], ['updated', out.updated]] as const) for (const id of new Set(ids)) { const p = get.get(id) as { id: string; title: string; url: string } | undefined; if (p) this.event(kind, p) }
  }

  /** Record what a listing says. The text is read afterwards; the old text stays searchable until then. */
  private save(p: NotionPageRef, props: NotionProp[], schema: NotionSchemaProp[] | undefined, k: Known | undefined, out: SyncResult, at: string): boolean {
    const isDb = p.object === 'database'
    const changed = !k || k.last_edited !== p.lastEdited
    this.db
      .prepare(`INSERT INTO notion_pages (id, object, title, url, parent, last_edited, synced_at, created, db_id, props, schema, state, seen_at, read_at) VALUES (@id, @object, @title, @url, @parent, @edited, @at, @created, @db, @props, @schema, @state, @at, @read)
        ON CONFLICT(id) DO UPDATE SET object = excluded.object, title = excluded.title, url = excluded.url, parent = excluded.parent, last_edited = excluded.last_edited, synced_at = excluded.synced_at, created = excluded.created, db_id = excluded.db_id, props = excluded.props, schema = excluded.schema, state = excluded.state, seen_at = excluded.seen_at, read_at = coalesce(excluded.read_at, read_at)`)
      .run({ id: p.id, object: p.object, title: p.title, url: p.url, parent: p.parent, edited: p.lastEdited, at, created: p.created, db: p.dbId, props: JSON.stringify(props), schema: JSON.stringify(schema ?? []), state: isDb ? 'ok' : 'pending', read: isDb ? new Date().toISOString() : null })
    if (changed) (k ? out.updated : out.fresh).push(p.id)
    return changed || !isDb
  }

  /** What each page is, from its database, its title, or the page it sits in; and an entry's own status and dates. */
  roles(): void {
    const all = this.db.prepare('SELECT id, object, title, parent, db_id, props, schema, role, status, done, due, due_name, priority FROM notion_pages').all() as { id: string; object: string; title: string; parent: string | null; db_id: string | null; props: string; schema: string; role: string; status: string | null; done: number | null; due: string | null; due_name: string | null; priority: string | null }[]
    const by = new Map(all.map((r) => [r.id, r]))
    for (const r of all) if (r.db_id) by.set(r.db_id, r)
    const memo = new Map<string, NotionRole>()
    const role = (id: string, depth = 0): NotionRole => {
      const m = memo.get(id)
      if (m) return m
      const r = by.get(id)
      if (!r || depth > 8) return 'other'
      const own = r.object === 'database' ? databaseRole(r.title, JSON.parse(r.schema)) : null
      const up = r.parent ? by.get(r.parent) : undefined
      const x = own ?? (up?.object === 'database' ? role(up.id, depth + 1) : pageRole(r.title) !== 'other' ? pageRole(r.title) : up && pageRole(up.title) !== 'other' ? role(up.id, depth + 1) : 'other')
      memo.set(id, x)
      return x
    }
    const set = this.db.prepare('UPDATE notion_pages SET role = ?, status = ?, done = ?, due = ?, due_name = ?, priority = ? WHERE id = ?')
    this.db.transaction(() => {
      for (const r of all) {
        const up = r.parent ? by.get(r.parent) : undefined
        const f = r.object === 'page' ? rowFacts(JSON.parse(r.props), up?.object === 'database' ? JSON.parse(up.schema) : []) : { status: null, done: null, due: null, dueName: null, priority: null }
        const done = f.done === null ? null : f.done ? 1 : 0
        const x = role(r.id)
        if (x !== r.role || f.status !== r.status || done !== r.done || f.due !== r.due || f.dueName !== r.due_name || f.priority !== r.priority) set.run(x, f.status, done, f.due, f.dueName, f.priority, r.id)
      }
    })()
  }

  /** Read the pages that changed, newest first. */
  private async read(c: NotionClient, out: SyncResult): Promise<void> {
    const next = this.db.prepare("SELECT id, title, props FROM notion_pages WHERE object = 'page' AND state = 'pending' ORDER BY last_edited DESC LIMIT 1")
    const left = () => (this.db.prepare("SELECT count(*) AS n FROM notion_pages WHERE object = 'page' AND state = 'pending'").get() as { n: number }).n
    this.tick({ phase: 'reading', done: 0, total: left() })
    const tried = new Set<string>()
    while (!this.d.stopped()) {
      const p = next.get() as { id: string; title: string; props: string } | undefined
      if (!p || tried.has(p.id)) break
      tried.add(p.id)
      this.tick({ done: out.read, total: out.read + left(), current: p.title })
      await this.readOne(c, p, out)
    }
    this.roles()
  }

  private async readOne(c: NotionClient, p: { id: string; title: string; props: string }, out: SyncResult): Promise<void> {
    try {
      let props = JSON.parse(p.props) as NotionProp[]
      if (!props.length || props.some((x) => x.more)) props = (await c.page(p.id)).props
      const x = await c.content(p.id)
      const head = propLines(props)
      const kinds = sensitiveKinds(p.title, `${head}\n${x.text}`)
      const keep = this.d.settings().keepText && !kinds.length
      const body = keep ? x.text.slice(0, TEXT_MAX) : ''
      const text = kinds.length ? '' : [head, body].filter(Boolean).join('\n\n')
      const lost = Object.entries(x.unsupported)
      const note = [
        kinds.length ? `Looks sensitive (${kinds.join(', ')}), so its text is not kept or shared with an AI.` : '',
        x.truncated ? 'Very long page: only the first part was read.' : '',
        ...x.unreadable.map((u) => `A part could not be read (${u}).`),
        lost.length ? `Not readable through Notion’s API: ${lost.map(([t, n]) => `${n} ${t.replace(/_/g, ' ')}`).join(', ')}.` : ''
      ].filter(Boolean).join(' ')
      const hash = createHash('sha256').update(`${p.title}\n${text}`).digest('hex').slice(0, 16)
      const same = (this.db.prepare('SELECT hash FROM notion_pages WHERE id = ?').get(p.id) as { hash: string } | undefined)?.hash === hash
      this.db.transaction(() => {
        this.db
          .prepare('UPDATE notion_pages SET props = ?, text = ?, head = ?, hash = ?, state = ?, note = ?, sensitive = ?, todos = ?, links = ?, unsupported = ?, read_at = ? WHERE id = ?')
          .run(JSON.stringify(kinds.length ? props.filter((q) => PLAIN.has(q.type)) : props), text, head && body ? head.length + 2 : head.length, hash, x.truncated || x.unreadable.length || lost.length ? 'partial' : 'ok', note || null, JSON.stringify(kinds), JSON.stringify(keep ? x.todos.slice(0, 300) : []), JSON.stringify(x.links.slice(0, 200)), JSON.stringify(x.unsupported), new Date().toISOString(), p.id)
        if (same) return // identical words: the meaning index is still right
        this.db.prepare('DELETE FROM notion_chunks WHERE page = ?').run(p.id)
        const add = this.db.prepare('INSERT INTO notion_chunks (page, ord, text) VALUES (?, ?, ?)')
        chunkText(kinds.length ? '' : `${p.title}\n\n${text}`).forEach((t, i) => add.run(p.id, i, t))
      })()
      // Child pages the search has not listed yet.
      for (const k of x.children) if (k.object === 'page' && !this.db.prepare('SELECT 1 FROM notion_pages WHERE id = ?').get(k.id)) {
        const r = await c.page(k.id).catch((e) => { if (e instanceof NotionError && [403, 404].includes(e.status)) return null; throw e })
        if (r && !r.ref.trashed) this.save(r.ref, r.props, undefined, undefined, out, new Date().toISOString())
      }
      out.read++
    } catch (e) {
      if (!(e instanceof NotionError) || ![400, 403, 404].includes(e.status)) throw e // offline or signed out: carry on next time
      out.failed++
      this.db.prepare("UPDATE notion_pages SET state = 'error', note = ? WHERE id = ?").run(e.message, p.id)
    }
  }

  clear(): void {
    this.db.transaction(() => {
      for (const t of ['notion_links', 'notion_chunks', 'notion_recent', 'notion_events', 'notion_pages']) this.db.prepare(`DELETE FROM ${t}`).run()
      this.db.prepare("DELETE FROM notion_kv WHERE key <> 'settings'").run()
    })()
  }
}
