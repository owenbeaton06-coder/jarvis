// Notion API client (https://developers.notion.com, API version 2022-06-28). Authenticates with an
// internal integration token the user creates at notion.so/my-integrations and shares pages with;
// JARVIS sees only what was shared. Rate limit: ~3 requests/second — callers stay well below it.
const API = 'https://api.notion.com/v1'
const VERSION = '2022-06-28'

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
  parent: string | null
}

type Rich = { plain_text?: string }[]
const plain = (r: Rich | undefined) => (r ?? []).map((x) => x.plain_text ?? '').join('')

function titleOf(o: Record<string, unknown>): string {
  if (o.object === 'database') return plain(o.title as Rich) || 'Untitled database'
  const props = (o.properties ?? {}) as Record<string, { type: string; title?: Rich }>
  for (const p of Object.values(props)) if (p.type === 'title') return plain(p.title) || 'Untitled'
  return 'Untitled'
}

function refOf(o: Record<string, unknown>): NotionPageRef {
  const parent = o.parent as { type?: string; page_id?: string; database_id?: string } | undefined
  return { id: String(o.id), object: o.object === 'database' ? 'database' : 'page', title: titleOf(o), url: String(o.url ?? ''), lastEdited: String(o.last_edited_time ?? ''), parent: parent?.page_id ?? parent?.database_id ?? null }
}

export class NotionClient {
  constructor(
    private token: string,
    private fetchImpl: typeof fetch = fetch
  ) {}

  private async req<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.fetchImpl(`${API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${this.token}`, 'Notion-Version': VERSION, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20_000)
    })
    const j = (await res.json().catch(() => ({}))) as { message?: string; code?: string }
    if (!res.ok) {
      const msg =
        res.status === 401 ? 'Notion rejected the token (it may have been revoked). Paste a new integration token.' : res.status === 404 ? 'Not found in Notion, or not shared with the JARVIS integration (share the page with it from the page’s ••• menu → Connections).' : res.status === 429 ? 'Notion is rate-limiting requests; try again in a moment.' : (j.message ?? `Notion error ${res.status}`)
      throw new NotionError(msg, res.status, j.code ?? null)
    }
    return j as T
  }

  /** The integration's bot user and workspace (used as the connection test). */
  async me(): Promise<{ name: string | null; workspace: string | null }> {
    const j = await this.req<{ name?: string; bot?: { workspace_name?: string } }>('GET', '/users/me')
    return { name: j.name ?? null, workspace: j.bot?.workspace_name ?? null }
  }

  /** Pages and databases shared with the integration, matching a query (newest edits first). */
  async search(query = '', opts: { limit?: number; kind?: 'page' | 'database'; cursor?: string } = {}): Promise<{ items: NotionPageRef[]; next: string | null }> {
    const j = await this.req<{ results: Record<string, unknown>[]; next_cursor: string | null }>('POST', '/search', {
      query,
      page_size: Math.min(100, opts.limit ?? 20),
      sort: { direction: 'descending', timestamp: 'last_edited_time' },
      ...(opts.kind ? { filter: { property: 'object', value: opts.kind } } : {}),
      ...(opts.cursor ? { start_cursor: opts.cursor } : {})
    })
    return { items: j.results.map(refOf), next: j.next_cursor }
  }

  /** A page's text (paragraphs, headings, lists, to-dos, quotes, code), up to `maxChars`. */
  async pageText(id: string, maxChars = 20_000): Promise<{ ref: NotionPageRef; text: string }> {
    const page = await this.req<Record<string, unknown>>('GET', `/pages/${id}`)
    const out: string[] = []
    let cursor: string | undefined
    let total = 0
    do {
      const j = await this.req<{ results: { type: string; has_children?: boolean; [k: string]: unknown }[]; next_cursor: string | null }>('GET', `/blocks/${id}/children?page_size=100${cursor ? `&start_cursor=${cursor}` : ''}`)
      for (const b of j.results) {
        const data = b[b.type] as { rich_text?: Rich; checked?: boolean } | undefined
        const t = plain(data?.rich_text)
        if (!t) continue
        const line = b.type.startsWith('heading') ? `## ${t}` : b.type === 'to_do' ? `[${data?.checked ? 'x' : ' '}] ${t}` : b.type.includes('list_item') ? `• ${t}` : b.type === 'quote' ? `> ${t}` : t
        out.push(line)
        total += line.length
      }
      cursor = j.next_cursor ?? undefined
    } while (cursor && total < maxChars)
    return { ref: refOf(page), text: out.join('\n').slice(0, maxChars) }
  }

  /** Rows of a database (title + simple property values). */
  async queryDatabase(id: string, limit = 25): Promise<{ id: string; url: string; values: Record<string, string> }[]> {
    const j = await this.req<{ results: { id: string; url: string; properties: Record<string, Record<string, unknown>> }[] }>('POST', `/databases/${id}/query`, { page_size: Math.min(100, limit) })
    return j.results.map((r) => ({ id: r.id, url: r.url, values: Object.fromEntries(Object.entries(r.properties).map(([k, v]) => [k, propText(v)])) }))
  }

  /** Create a page under a page (or as a row in a database) with plain-text content. */
  async createPage(parent: { pageId?: string; databaseId?: string }, title: string, content: string, values: Record<string, string> = {}): Promise<NotionPageRef> {
    let properties: Record<string, unknown> = { title: { title: [{ text: { content: title } }] } }
    if (parent.databaseId) {
      const db = await this.req<{ properties: Record<string, { type: string }> }>('GET', `/databases/${parent.databaseId}`)
      properties = {}
      for (const [name, p] of Object.entries(db.properties)) {
        if (p.type === 'title') properties[name] = { title: [{ text: { content: title } }] }
        else if (name in values) properties[name] = toProp(p.type, values[name])
      }
    }
    const page = await this.req<Record<string, unknown>>('POST', '/pages', {
      parent: parent.databaseId ? { database_id: parent.databaseId } : { page_id: parent.pageId },
      properties,
      children: blocks(content)
    })
    return refOf(page)
  }

  /** Append paragraphs to the end of a page. */
  async append(pageId: string, content: string): Promise<void> {
    await this.req('PATCH', `/blocks/${pageId}/children`, { children: blocks(content) })
  }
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

function propText(v: Record<string, unknown>): string {
  const t = v.type as string
  const x = v[t] as unknown
  if (t === 'title' || t === 'rich_text') return plain(x as Rich)
  if (t === 'number') return x == null ? '' : String(x)
  if (t === 'select' || t === 'status') return (x as { name?: string } | null)?.name ?? ''
  if (t === 'multi_select') return ((x as { name: string }[]) ?? []).map((s) => s.name).join(', ')
  if (t === 'date') return (x as { start?: string } | null)?.start ?? ''
  if (t === 'checkbox') return x ? 'yes' : 'no'
  if (t === 'url' || t === 'email' || t === 'phone_number') return (x as string) ?? ''
  return ''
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
