// The one Notion API client (https://developers.notion.com, version 2025-09-03: a database holds one or
// more “data sources”, and those hold the entries). JARVIS sees only what was shared with it in Notion.
//   gentle    — one request at a time, about three a second, and it waits when Notion says to;
//   patient   — reads are retried after rate limits and hiccups; writes are never repeated blindly;
//   read-only — every write goes through one gate that is shut unless the user opens it;
//   honest    — content the API cannot give is counted and named, never skipped silently.
import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import type { NotionProp, NotionSchemaProp, NotionTodo } from '@shared/notion'
import type { SecretVault } from '../secrets'

export const NOTION_API = 'https://api.notion.com/v1'
const VERSION = '2025-09-03'
const GAP = 340
const TRIES = 4

export class NotionError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | null = null
  ) {
    super(message)
  }
}

export interface NotionPageRef {
  id: string
  object: 'page' | 'database'
  title: string
  url: string
  lastEdited: string
  created: string | null
  parent: string | null
  /** For a database: the id in its web link (its entries belong to `id`, the data source). */
  dbId: string | null
  trashed: boolean
}
type Raw = Record<string, unknown>
type Rich = { plain_text?: string; href?: string | null; type?: string; mention?: { type: string; page?: { id: string }; database?: { id: string }; user?: { name?: string | null } } }[]
export interface NotionRowRaw { ref: NotionPageRef; props: NotionProp[] }
export interface NotionDataSource { ref: NotionPageRef; schema: NotionSchemaProp[] }
export interface NotionContent { text: string; blocks: number; truncated: boolean; unsupported: Record<string, number>; unreadable: string[]; children: { id: string; title: string; object: 'page' | 'database' }[]; links: string[]; todos: NotionTodo[] }
interface List<T> { results: T[]; next_cursor: string | null; request_status?: { type: string; incomplete_reason?: string } }

const plain = (r: Rich | undefined) => (r ?? []).map((x) => x.plain_text ?? '').join('')
/** Text with web addresses kept where the words do not already show them. */
const linked = (r: Rich | undefined) => (r ?? []).map((x) => (x.href && /^https?:/.test(x.href) && x.type !== 'mention' && !x.plain_text?.includes(x.href) ? `${x.plain_text} (${x.href})` : (x.plain_text ?? ''))).join('')
export const dashed = (s: string): string => {
  const h = s.replace(/-/g, '').toLowerCase()
  return /^[0-9a-f]{32}$/.test(h) ? `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}` : s
}

const isDb = (o: Raw) => o.object === 'database' || o.object === 'data_source'
function titleOf(o: Raw): string {
  if (isDb(o)) return plain(o.title as Rich) || (o.name as string) || 'Untitled database'
  for (const p of Object.values((o.properties ?? {}) as Record<string, { type: string; title?: Rich }>)) if (p.type === 'title') return plain(p.title) || 'Untitled'
  return 'Untitled'
}
function refOf(o: Raw): NotionPageRef {
  const up = (isDb(o) ? (o.database_parent ?? o.parent) : o.parent) as { page_id?: string; database_id?: string; data_source_id?: string; block_id?: string } | undefined
  const own = o.parent as { database_id?: string } | undefined
  return { id: String(o.id), object: isDb(o) ? 'database' : 'page', title: titleOf(o), url: String(o.url ?? ''), lastEdited: String(o.last_edited_time ?? ''), created: (o.created_time as string) ?? null, parent: up?.page_id ?? up?.data_source_id ?? up?.database_id ?? up?.block_id ?? null, dbId: o.object === 'data_source' ? (own?.database_id ?? null) : null, trashed: o.in_trash === true || o.archived === true || o.is_archived === true }
}

/** Pacing shared by every caller, however many clients exist for the same token. */
export class NotionPace {
  sent = 0
  waited = 0
  retried = 0
  private next = 0
  constructor(readonly gap = GAP, readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))) {}
  async turn(): Promise<void> {
    const now = Date.now()
    const at = Math.max(now, this.next)
    this.next = at + this.gap
    if (at > now) await this.sleep(at - now)
    this.sent++
  }
  async hold(ms: number): Promise<void> {
    this.waited += ms
    this.next = Math.max(this.next, Date.now() + ms)
    await this.sleep(ms)
  }
}

export interface NotionClientOptions {
  base?: string
  pace?: NotionPace
  /** Shut by default: nothing is written to Notion unless this says yes. */
  canWrite?: () => boolean
  /** The token was rejected: get a fresh one (signed in with Notion), or null. */
  renew?: () => Promise<string | null>
}
export const READ_ONLY = 'JARVIS is set to read-only for Notion, so nothing was changed. You can allow changes in Notion Intelligence → Connection.'

export class NotionClient {
  readonly pace: NotionPace
  constructor(
    private token: string,
    private fetchImpl: typeof fetch = fetch,
    private o: NotionClientOptions = {}
  ) {
    this.pace = o.pace ?? new NotionPace()
  }

  private async req<T>(method: string, path: string, body?: unknown, write = false): Promise<T> {
    if (write && !this.o.canWrite?.()) throw new NotionError(READ_ONLY, 0, 'read_only')
    let renewed = false
    for (let attempt = 1; ; attempt++) {
      await this.pace.turn()
      let res: Response
      try {
        res = await this.fetchImpl(`${this.o.base ?? NOTION_API}${path}`, {
          method,
          headers: { Authorization: `Bearer ${this.token}`, 'Notion-Version': VERSION, ...(body ? { 'Content-Type': 'application/json' } : {}) },
          body: body ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(30_000)
        })
      } catch (e) {
        if (!write && attempt < TRIES) {
          this.pace.retried++
          await this.pace.hold(500 * 2 ** attempt)
          continue
        }
        throw new NotionError(`Notion could not be reached (${(e as Error).name === 'TimeoutError' ? 'it took too long' : 'check the internet connection'}).`, 0, 'offline')
      }
      const j = (await res.json().catch(() => ({}))) as { message?: string; code?: string; additional_data?: { rate_limit_reason?: string } }
      if (res.ok) return j as T
      if (res.status === 401 && !renewed && this.o.renew) {
        renewed = true
        const t = await this.o.renew().catch(() => null)
        if (t) {
          this.token = t
          continue
        }
      }
      const limited = (res.status === 429 && j.additional_data?.rate_limit_reason !== 'public_api_request_blocked') || res.status === 529
      const hiccup = !write && [500, 502, 503, 504].includes(res.status)
      const after = Number(res.headers.get('retry-after')) || 0
      if ((limited || hiccup) && attempt < TRIES && after <= 90) {
        this.pace.retried++
        await this.pace.hold(after ? after * 1000 + Math.random() * 250 : 500 * 2 ** attempt * (1 + Math.random() / 4))
        continue
      }
      const msg =
        res.status === 401 ? 'Notion rejected the token (it may have been revoked). Paste a new integration token.'
        : res.status === 403 ? 'The JARVIS connection in Notion is not allowed to do this. Turn on “Read content” for it in Notion’s connection settings.'
        : res.status === 404 ? 'Not found in Notion, or not shared with the JARVIS integration (share the page with it from the page’s ••• menu → Connections).'
        : res.status === 429 ? `Notion asked JARVIS to slow down${after ? ` for ${after} seconds` : ''}. Try again shortly.`
        : `Notion: ${j.message ?? `error ${res.status}`}`
      throw new NotionError(msg, res.status, j.code ?? null)
    }
  }
  private get<T>(path: string): Promise<T> {
    return this.req<T>('GET', path)
  }

  /** The integration's bot user and workspace (used as the connection test). */
  async me(): Promise<{ name: string | null; workspace: string | null }> {
    const j = await this.get<{ name?: string; bot?: { workspace_name?: string } }>('/users/me')
    return { name: j.name ?? null, workspace: j.bot?.workspace_name ?? null }
  }

  /** Pages and databases shared with the integration whose TITLE matches (newest edits first). */
  async search(query = '', opts: { limit?: number; kind?: 'page' | 'database'; cursor?: string } = {}): Promise<{ items: NotionPageRef[]; next: string | null; schemas: Map<string, NotionSchemaProp[]>; props: Map<string, NotionProp[]> }> {
    const j = await this.req<List<Raw>>('POST', '/search', {
      query,
      page_size: Math.min(100, opts.limit ?? 20),
      sort: { direction: 'descending', timestamp: 'last_edited_time' },
      ...(opts.kind ? { filter: { property: 'object', value: opts.kind === 'database' ? 'data_source' : 'page' } } : {}),
      ...(opts.cursor ? { start_cursor: opts.cursor } : {})
    })
    return { items: j.results.map(refOf), next: j.next_cursor, schemas: new Map(j.results.filter(isDb).map((r) => [String(r.id), schemaOf(r)])), props: new Map(j.results.filter((r) => !isDb(r)).map((r) => [String(r.id), propsOf(r)])) }
  }

  async page(id: string): Promise<NotionRowRaw> {
    const p = await this.get<Raw>(`/pages/${id}`)
    const props = propsOf(p)
    // Notion cuts long relations and people at 25: fetch the rest.
    const raw = (p.properties ?? {}) as Record<string, { id?: string }>
    for (const x of props) if (x.more && raw[x.name]?.id) {
      const ids: string[] = []
      let cursor: string | null = null
      do {
        const j: List<{ relation?: { id: string } }> = await this.get(`/pages/${id}/properties/${raw[x.name].id}?page_size=100${cursor ? `&start_cursor=${cursor}` : ''}`)
        ids.push(...j.results.flatMap((r) => (r.relation ? [r.relation.id] : [])))
        cursor = j.next_cursor
      } while (cursor && ids.length < 1000)
      Object.assign(x, { ids, text: `${ids.length} linked pages`, more: !!cursor })
    }
    return { ref: refOf(p), props }
  }

  /** Everything readable on a page, including what is nested inside toggles, lists, columns and tables. */
  async content(id: string, maxBlocks = 3000): Promise<NotionContent> {
    const out: NotionContent = { text: '', blocks: 0, truncated: false, unsupported: {}, unreadable: [], children: [], links: [], todos: [] }
    const lines: string[] = []
    const walk = async (parent: string, depth: number, ctx: { table?: boolean } = {}): Promise<void> => {
      let cursor: string | null = null
      let n = 0
      do {
        const j: List<Raw & { id?: string; type: string; has_children?: boolean }> = await this.get(`/blocks/${parent}/children?page_size=100${cursor ? `&start_cursor=${cursor}` : ''}`)
        for (const b of j.results) {
          if (out.blocks >= maxBlocks) return void (out.truncated = true)
          out.blocks++
          n = b.type === 'numbered_list_item' ? n + 1 : 0
          const line = lineOf(b, n, out, !!ctx.table)
          if (line) lines.push(`${'  '.repeat(Math.min(depth, 6))}${line}`)
          // Child pages and databases are pages of their own: listed here, read separately.
          if (!b.has_children || !b.id || b.type === 'child_page' || b.type === 'child_database') continue
          if (depth >= 12) { out.truncated = true; continue }
          const flat = ['column_list', 'column', 'table', 'synced_block', 'tab'].includes(b.type)
          try {
            await walk(b.id, flat ? depth : depth + 1, { table: b.type === 'table' })
          } catch (e) {
            // One unreadable part does not lose the rest of the page.
            if (!(e instanceof NotionError) || ![403, 404].includes(e.status)) throw e
            out.unreadable.push(`${b.type.replace(/_/g, ' ')}: ${e.status === 404 ? 'its original is not shared with JARVIS' : 'not allowed'}`)
          }
          if (out.blocks >= maxBlocks) return
        }
        cursor = j.next_cursor
      } while (cursor)
    }
    await walk(id, 0)
    out.text = lines.join('\n')
    out.links = [...new Set(out.links)].filter((x) => x !== id)
    return out
  }

  /** A page's title and text, up to `maxChars`. */
  async pageText(id: string, maxChars = 20_000): Promise<{ ref: NotionPageRef; text: string; content: NotionContent; props: NotionProp[] }> {
    const { ref, props } = await this.page(id)
    const content = await this.content(id)
    return { ref, props, content, text: content.text.slice(0, maxChars) }
  }

  async dataSource(id: string): Promise<NotionDataSource> {
    const o = await this.get<Raw>(`/data_sources/${id}`)
    return { ref: refOf(o), schema: schemaOf(o) }
  }
  /** A database link holds the database's id: the tables inside it. Also accepts a data source id. */
  async sourcesOf(id: string): Promise<{ id: string; name: string }[]> {
    try {
      return (await this.get<{ data_sources?: { id: string; name: string }[] }>(`/databases/${id}`)).data_sources ?? []
    } catch (e) {
      if (!(e instanceof NotionError) || ![400, 404].includes(e.status)) throw e
      const d = await this.dataSource(id)
      return [{ id: d.ref.id, name: d.ref.title }]
    }
  }
  /** One page of entries, newest edits first. `incomplete` says when Notion itself stopped early. */
  async entries(sourceId: string, o: { cursor?: string; limit?: number; since?: string } = {}): Promise<{ rows: NotionRowRaw[]; next: string | null; incomplete: string | null }> {
    const j = await this.req<List<Raw>>('POST', `/data_sources/${sourceId}/query`, {
      page_size: Math.min(100, o.limit ?? 100),
      sorts: [{ timestamp: 'last_edited_time', direction: 'descending' }],
      ...(o.since ? { filter: { timestamp: 'last_edited_time', last_edited_time: { on_or_after: o.since } } } : {}),
      ...(o.cursor ? { start_cursor: o.cursor } : {})
    })
    return { rows: j.results.filter((r) => !isDb(r)).map((r) => ({ ref: refOf(r), props: propsOf(r) })), next: j.next_cursor, incomplete: j.request_status?.type === 'incomplete' ? 'Notion returns at most 10,000 entries of one database, so some are missing.' : null }
  }

  /** Rows of a database (title + readable property values). */
  async queryDatabase(id: string, limit = 25): Promise<{ id: string; url: string; values: Record<string, string> }[]> {
    const out: { id: string; url: string; values: Record<string, string> }[] = []
    for (const s of await this.sourcesOf(id)) {
      let cursor: string | undefined
      do {
        const r = await this.entries(s.id, { cursor, limit: limit - out.length })
        out.push(...r.rows.map((x) => ({ id: x.ref.id, url: x.ref.url, values: Object.fromEntries(x.props.map((p) => [p.name, p.text])) })))
        cursor = r.next ?? undefined
      } while (cursor && out.length < limit)
      if (out.length >= limit) break
    }
    return out.slice(0, limit)
  }

  // ---------------------------------------------------------------- writing (refused unless the user allows it)

  /** Create a page under a page (or as a row in a database) with plain-text content. */
  async createPage(parent: { pageId?: string; databaseId?: string }, title: string, content: string, values: Record<string, string> = {}): Promise<NotionPageRef> {
    if (!this.o.canWrite?.()) throw new NotionError(READ_ONLY, 0, 'read_only')
    let properties: Record<string, unknown> = { title: { title: [{ text: { content: title } }] } }
    let source: string | undefined
    if (parent.databaseId) {
      source = (await this.sourcesOf(parent.databaseId))[0]?.id
      if (!source) throw new NotionError('That Notion database has no table JARVIS can add to.', 0)
      const { schema } = await this.dataSource(source)
      properties = {}
      for (const p of schema) {
        if (p.type === 'title') properties[p.name] = { title: [{ text: { content: title } }] }
        else if (p.name in values) properties[p.name] = toProp(p.type, values[p.name])
      }
    }
    const page = await this.req<Raw>('POST', '/pages', { parent: source ? { type: 'data_source_id', data_source_id: source } : { page_id: parent.pageId }, properties, children: blocks(content) }, true)
    return refOf(page)
  }

  /** Append paragraphs to the end of a page. */
  async append(pageId: string, content: string): Promise<void> {
    await this.req('PATCH', `/blocks/${pageId}/children`, { children: blocks(content) }, true)
  }
}

const MEDIA = new Set(['image', 'video', 'audio', 'file', 'pdf'])
const QUIET = new Set(['divider', 'table_of_contents', 'breadcrumb', 'column_list', 'column', 'table', 'synced_block', 'tab', 'template'])
/** One block as a line of text. What cannot be read is counted in `out.unsupported`. */
function lineOf(b: Raw & { type: string; id?: string }, n: number, out: NotionContent, inTable: boolean): string {
  const d = (b[b.type] ?? {}) as { rich_text?: Rich; checked?: boolean; caption?: Rich; title?: string; url?: string; expression?: string; cells?: Rich[]; language?: string; name?: string; type?: string; page_id?: string; database_id?: string; external?: { url: string }; block_type?: string }
  for (const r of [...(d.rich_text ?? []), ...(d.cells ?? []).flat()]) {
    const to = r.mention?.page?.id ?? r.mention?.database?.id ?? r.href?.match(/^(?:\/|https:\/\/(?:www\.|app\.)?notion\.(?:so|com)\/).*?([0-9a-f]{32})(?:[?#]|$)/i)?.[1]
    if (to) out.links.push(dashed(to))
  }
  const t = linked(d.rich_text)
  switch (b.type) {
    case 'heading_1': return t && `# ${t}`
    case 'heading_2': return t && `## ${t}`
    case 'heading_3': return t && `### ${t}`
    case 'heading_4': return t && `#### ${t}`
    case 'to_do':
      if (t) out.todos.push({ text: plain(d.rich_text), done: !!d.checked })
      return t && `[${d.checked ? 'x' : ' '}] ${t}`
    case 'bulleted_list_item': return t && `• ${t}`
    case 'numbered_list_item': return t && `${n}. ${t}`
    case 'toggle': return t && `▸ ${t}`
    case 'quote': return t && `> ${t}`
    case 'code': return t && `\`\`\`${d.language && d.language !== 'plain text' ? d.language : ''}\n${t}\n\`\`\``
    case 'equation': return d.expression ? `$${d.expression}$` : ''
    case 'table_row': return `| ${(d.cells ?? []).map((c) => linked(c).replace(/\|/g, '/').replace(/\n/g, ' ')).join(' | ')} |`
    case 'child_page':
    case 'child_database': {
      const object = b.type === 'child_page' ? 'page' : 'database'
      if (b.id) out.children.push({ id: b.id, title: d.title || 'Untitled', object })
      return `[${object === 'page' ? 'Page' : 'Database'}: ${d.title || 'Untitled'}]`
    }
    case 'link_to_page': {
      const to = d.page_id ?? d.database_id
      if (to) out.links.push(to)
      return ''
    }
    case 'bookmark':
    case 'embed':
    case 'link_preview': return d.url ? `[Link: ${plain(d.caption) || d.url}${d.caption?.length ? ` (${d.url})` : ''}]` : ''
    case 'meeting_notes':
    case 'transcription': return `[Meeting notes${t ? `: ${t}` : ''}]`
  }
  if (MEDIA.has(b.type)) {
    // The words in pictures and files are not in Notion's API; links to uploaded files expire within the hour.
    out.unsupported[b.type] = (out.unsupported[b.type] ?? 0) + 1
    const what = plain(d.caption) || d.name || d.external?.url || ''
    return `[${b.type === 'pdf' ? 'PDF' : b.type[0].toUpperCase() + b.type.slice(1)}${what ? `: ${what}` : ''}]`
  }
  if (t) return t
  if (!QUIET.has(b.type) && !inTable && !(b.type in { paragraph: 1, callout: 1 })) {
    const k = b.type === 'unsupported' ? (d.block_type ?? 'unknown') : b.type
    out.unsupported[k] = (out.unsupported[k] ?? 0) + 1
    return `[Not readable through Notion’s API: ${k.replace(/_/g, ' ')}]`
  }
  return ''
}

function blocks(content: string) {
  return content
    .split(/\n{2,}|\n(?=[-•*] )/)
    .map((p) => p.trim())
    .filter(Boolean)
    .slice(0, 100)
    .map((p) => {
      const bullet = /^[-•*] /.test(p)
      const heading = /^#{1,3} /.test(p)
      const text = p.replace(/^([-•*]|#{1,3}) /, '').slice(0, 2000)
      const type = heading ? 'heading_2' : bullet ? 'bulleted_list_item' : 'paragraph'
      return { object: 'block', type, [type]: { rich_text: [{ type: 'text', text: { content: text } }] } }
    })
}

function schemaOf(o: Raw): NotionSchemaProp[] {
  return Object.entries((o.properties ?? {}) as Record<string, Raw & { type: string }>).map(([key, p]) => {
    const d = (p[p.type] ?? {}) as { options?: { id: string; name: string }[]; groups?: { name: string; option_ids: string[] }[]; data_source_id?: string; database_id?: string }
    const group = (re: RegExp) => { const ids = new Set(d.groups?.filter((g) => re.test(g.name)).flatMap((g) => g.option_ids)); return (d.options ?? []).filter((x) => ids.has(x.id)).map((x) => x.name) }
    return { name: (p.name as string) ?? key, type: p.type, ...(d.options ? { options: d.options.map((x) => x.name) } : {}), ...(p.type === 'status' && d.groups ? { complete: group(/^(complete|done)/i), todo: group(/^to-?do|not started/i) } : {}), ...(p.type === 'relation' && (d.data_source_id ?? d.database_id) ? { relatesTo: d.data_source_id ?? d.database_id } : {}) }
  })
}
const propsOf = (o: Raw): NotionProp[] => Object.entries((o.properties ?? {}) as Record<string, Raw>).map(([k, v]) => propOf(k, v))

/** Any property as readable text, plus the ids, dates and names other parts of JARVIS use. */
export function propOf(name: string, v: Raw): NotionProp {
  const type = String(v.type)
  const x = v[type]
  const is = (text: string, more: Partial<NotionProp> = {}): NotionProp => ({ name, type, text, ...more })
  const date = (d: { start?: string; end?: string | null } | null) => (d?.start ? `${d.start}${d.end ? ` to ${d.end}` : ''}` : '')
  const who = (u: { name?: string | null; id?: string } | null) => u?.name || (u ? 'Someone (name not shared)' : '')
  if (x === null || x === undefined) return is('')
  switch (type) {
    case 'title':
    case 'rich_text': return is(linked(x as Rich))
    case 'number': return is(String(x))
    case 'select':
    case 'status': return is((x as { name?: string }).name ?? '')
    case 'multi_select': return is((x as { name: string }[]).map((s) => s.name).join(', '))
    case 'date': { const d = x as { start: string; end?: string | null }; return is(date(d), { start: d.start, end: d.end ?? null }) }
    case 'checkbox': return is(x ? 'yes' : 'no', { checked: !!x })
    case 'url':
    case 'email':
    case 'phone_number':
    case 'created_time':
    case 'last_edited_time': return is(String(x))
    case 'created_by':
    case 'last_edited_by': return is(who(x as { name?: string }))
    case 'people': { const people = (x as { name?: string | null }[]).map((u) => u.name).filter((n): n is string => !!n); return is((x as { name?: string }[]).map(who).join(', '), { people }) }
    case 'files': return is((x as { name?: string }[]).map((f) => f.name ?? 'file').join(', '))
    case 'relation': { const ids = (x as { id: string }[]).map((r) => r.id); return is(ids.length ? `${ids.length} linked page${ids.length === 1 ? '' : 's'}` : '', { ids, more: v.has_more === true }) }
    case 'unique_id': { const u = x as { prefix?: string | null; number: number }; return is(`${u.prefix ? `${u.prefix}-` : ''}${u.number}`) }
    case 'verification': return is((x as { state?: string }).state ?? '')
    case 'place': { const p = x as { name?: string; address?: string }; return is([p.name, p.address].filter(Boolean).join(', ')) }
    case 'formula':
    case 'rollup': {
      const f = x as Raw & { type: string }
      if (f.type === 'unsupported' || f.type === 'incomplete') return is('', { unsupported: true })
      if (f.type === 'array') return is((f.array as Raw[]).map((i) => propOf('', i).text).filter(Boolean).join(', '))
      const val = f[f.type]
      return is(val === null || val === undefined ? '' : f.type === 'date' ? date(val as { start: string }) : typeof val === 'boolean' ? (val ? 'yes' : 'no') : String(val))
    }
    case 'button': return is('')
  }
  return is('', { unsupported: true })
}

function toProp(type: string, value: string): unknown {
  if (type === 'rich_text') return { rich_text: [{ text: { content: value } }] }
  if (type === 'number') return { number: Number(value) }
  if (type === 'select') return { select: { name: value } }
  if (type === 'status') return { status: { name: value } }
  if (type === 'multi_select') return { multi_select: value.split(',').map((v) => ({ name: v.trim() })).filter((v) => v.name) }
  if (type === 'date') return { date: { start: value } }
  if (type === 'checkbox') return { checkbox: /^(yes|true|1|done|x)$/i.test(value) }
  if (type === 'url') return { url: value }
  if (type === 'email') return { email: value }
  return { rich_text: [{ text: { content: value } }] }
}

// ---------------------------------------------------------------- OAuth (public integration)
// "Sign in with Notion": the user picks which pages JARVIS may use on Notion's own page. Needs a
// public integration registered once (client ID + secret + redirect URL). The access token is
// stored as the 'notion' secret (so the client above works unchanged); the refresh token and
// workspace details as 'notion_oauth'. Refresh tokens rotate on every refresh.

export const NOTION_DEFAULT_REDIRECT = 'http://localhost:3002/notion/callback'

export class NotionAuth {
  private pending: { abort: () => void } | null = null
  constructor(
    private vault: SecretVault,
    private cfg: () => { clientId: string; redirect: string },
    private openBrowser: (url: string) => Promise<void>,
    private fetchImpl: typeof fetch = fetch
  ) {}

  configured(): boolean {
    return !!this.cfg().clientId && !!this.vault.get('notion_client_secret')
  }

  info(): { workspace: string | null; owner: string | null } | null {
    const raw = this.vault.local('notion_oauth')
    if (!raw) return null
    try {
      const j = JSON.parse(raw) as { workspace_name?: string; owner_email?: string }
      return { workspace: j.workspace_name ?? null, owner: j.owner_email ?? null }
    } catch {
      return null
    }
  }

  private basic(): string {
    const { clientId } = this.cfg()
    const secret = this.vault.get('notion_client_secret')
    if (!clientId || !secret) throw new NotionError('Register JARVIS with Notion once (client ID and secret) first.', 0)
    return `Basic ${Buffer.from(`${clientId}:${secret}`).toString('base64')}`
  }

  private async token(body: Record<string, string>): Promise<void> {
    const res = await this.fetchImpl('https://api.notion.com/v1/oauth/token', { method: 'POST', headers: { Authorization: this.basic(), 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) })
    const j = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string | null; workspace_name?: string; workspace_id?: string; owner?: { user?: { person?: { email?: string } } }; error?: string; message?: string }
    if (!res.ok || !j.access_token) throw new NotionError(j.message ?? j.error ?? `Notion sign-in failed (${res.status})`, res.status)
    this.vault.set('notion', j.access_token)
    const prev = this.info()
    this.vault.set('notion_oauth', JSON.stringify({ refresh_token: j.refresh_token ?? null, workspace_name: j.workspace_name ?? prev?.workspace ?? null, workspace_id: j.workspace_id ?? null, owner_email: j.owner?.user?.person?.email ?? prev?.owner ?? null }))
  }

  async connect(): Promise<void> {
    const redirect = new URL(this.cfg().redirect)
    if (!['localhost', '127.0.0.1'].includes(redirect.hostname) || redirect.protocol !== 'http:' || !redirect.port) throw new NotionError('The redirect URL must be like http://localhost:3002/notion/callback (and registered in your Notion integration).', 0)
    const state = randomBytes(24).toString('hex')
    this.pending?.abort()
    const code = await new Promise<string>((resolve, reject) => {
      const server = createServer((req, res) => {
        const u = new URL(req.url ?? '/', redirect.origin)
        if (u.pathname !== redirect.pathname) return void res.writeHead(404).end()
        const err = u.searchParams.get('error')
        const ok = !err && u.searchParams.get('state') === state && u.searchParams.get('code')
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(`<html><body style="font-family:-apple-system;background:#05101a;color:#dff6ff;display:flex;align-items:center;justify-content:center;height:100vh"><h2>${ok ? 'Notion is connected to JARVIS. You can close this tab.' : 'Notion sign-in did not complete. You can close this tab.'}</h2></body></html>`)
        server.close()
        clearTimeout(timer)
        this.pending = null
        if (err) reject(new NotionError(err === 'access_denied' ? 'Notion access was declined.' : `Notion returned an error: ${err}`, 0))
        else if (!ok) reject(new NotionError('The Notion sign-in response did not match this request; try again.', 0))
        else resolve(u.searchParams.get('code')!)
      })
      const timer = setTimeout(() => (server.close(), reject(new NotionError('Timed out waiting for Notion sign-in (5 minutes).', 0))), 5 * 60_000)
      this.pending = { abort: () => (server.close(), clearTimeout(timer), reject(new NotionError('Sign-in cancelled.', 0))) }
      server.on('error', (e) => reject(new NotionError(`Could not listen on ${redirect.host} (${(e as NodeJS.ErrnoException).code ?? e.message}).`, 0)))
      server.listen(Number(redirect.port), redirect.hostname, () => {
        const url = new URL('https://api.notion.com/v1/oauth/authorize')
        url.search = new URLSearchParams({ client_id: this.cfg().clientId, response_type: 'code', owner: 'user', redirect_uri: redirect.toString(), state }).toString()
        void this.openBrowser(url.toString())
      })
    })
    await this.token({ grant_type: 'authorization_code', code, redirect_uri: redirect.toString() })
  }

  cancel(): void {
    this.pending?.abort()
  }

  /** Use the stored refresh token (rotates) when Notion rejects the access token. */
  async refresh(): Promise<boolean> {
    const raw = this.vault.local('notion_oauth')
    const rt = raw ? (JSON.parse(raw) as { refresh_token?: string | null }).refresh_token : null
    if (!rt) return false
    await this.token({ grant_type: 'refresh_token', refresh_token: rt })
    return true
  }

  disconnect(): void {
    this.vault.clear('notion')
    this.vault.clear('notion_oauth')
  }
}
