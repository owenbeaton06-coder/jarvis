// Plugin tools for the JARVIS brain: Notion (search, read, create, append) and Canva (browse, create).
// Reading is automatic; anything that creates or changes content asks the user first. If a plugin is
// not connected the tool says so (and where to connect) instead of pretending.
import { z } from 'zod'
import { CanvaError } from '../integrations/canva'
import { sensitiveKinds } from '@shared/fileintel'
import { ROLES } from '@shared/notion'
import { answerText } from '../notion/service'
import { defineTool, type Tool, type ToolContext } from './registry'

const NOT_NOTION = 'Notion is not connected. The user can connect it in Settings → Plugins & Integrations → Notion.'
const NOT_CANVA = 'Canva is not connected. The user can connect it in Settings → Plugins & Integrations → Canva.'

const plugins = (ctx: ToolContext) => {
  if (!ctx.plugins) throw new Error('Plugins run in the JARVIS Mac app.')
  return ctx.plugins
}
const notion = (ctx: ToolContext) => {
  const c = plugins(ctx).notion()
  if (!c) throw new Error(NOT_NOTION)
  return c
}
const intel = (ctx: ToolContext) => {
  if (!ctx.notion) throw new Error('Notion Intelligence runs in the JARVIS Mac app.')
  return ctx.notion
}
const rowsText = (rows: { id: string; url: string; values: Record<string, string> }[]) => rows.map((r) => { const t = Object.entries(r.values).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join(' · '); return `- ${sensitiveKinds('', t).length ? 'An entry that looks sensitive; not shared with an AI' : t} (${r.url})` }).join('\n') || 'The database has no rows.'
/** Accepts a Notion URL or id and returns the id (32 hex chars, dashed or not). */
export function notionId(s: string): string {
  const m = s.replace(/-/g, '').match(/([0-9a-f]{32})(?:\?|$|#)/i) ?? s.replace(/-/g, '').match(/([0-9a-f]{32})/i)
  if (!m) throw new Error('That is not a Notion page or database link/ID.')
  const h = m[1].toLowerCase()
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

export const pluginTools: Tool[] = [
  defineTool({
    name: 'notion_ask',
    description:
      'Answer from the user’s own Notion workspace: their projects, outstanding tasks, goals, ideas, contacts, book logs, what to prioritise, connections between pages, everything related to a topic, or a direct question. Returns facts with the page each came from, kept apart from conclusions. Use it for “what projects am I working on?”, “what are my outstanding tasks?”, “summarise my latest ideas”.',
    schema: z.object({ question: z.string().min(2).max(1000).describe('The user’s question in their own words') }),
    risk: 'safe',
    category: 'notion',
    describe: (i) => ({ title: 'Ask Notion', detail: i.question }),
    run: async (i, ctx) => {
      notion(ctx)
      return answerText(await intel(ctx).ask(i.question))
    }
  }),
  defineTool({
    name: 'notion_search',
    description: 'Search the user’s Notion (pages and databases shared with JARVIS) by title, words and meaning. Returns titles, links, ids, why each matches and the passage. Filter by kind, or open (not done) items. Use for “find my business plan in Notion”.',
    schema: z.object({ query: z.string().describe('Words to search for; empty for recently edited'), limit: z.number().int().min(1).max(25).default(10), kind: z.enum(ROLES).optional(), open: z.boolean().optional().describe('Only entries not marked done'), offset: z.number().int().min(0).default(0) }),
    risk: 'safe',
    category: 'notion',
    describe: (i) => ({ title: 'Search Notion', detail: i.query }),
    run: async (i, ctx) => {
      const c = notion(ctx)
      if (!ctx.notion) {
        const r = await c.search(i.query, { limit: i.limit })
        return r.items.map((p) => `- ${p.title} (${p.object}, edited ${p.lastEdited.slice(0, 10)}) id ${p.id} ${p.url}`).join('\n') || `No Notion page titles match “${i.query}”.`
      }
      const r = await ctx.notion.search(i.query, { ...(i.kind ? { role: i.kind } : {}), ...(i.open ? { open: true } : {}) }, i.offset, i.limit)
      if (!r.hits.length) return `${r.note ? `${r.note} ` : ''}No Notion pages match “${i.query}” among the pages shared with JARVIS.`
      return `${r.note ? `${r.note}\n` : ''}${r.total} result(s)${r.next !== null ? `, more from offset ${r.next}` : ''}\n${r.hits.map(({ item: p, reasons, passage }) => `- ${p.title} (${p.object}${p.status ? `, ${p.status}` : ''}${p.due ? `, ${p.dueName} ${p.due}` : ''}, edited ${p.edited.slice(0, 10)}) id ${p.id} ${p.url}${reasons.length ? `\n  Why: ${reasons.join('; ')}` : ''}${passage && !p.sensitive.length ? `\n  “${passage}”` : ''}`).join('\n')}`
    }
  }),
  defineTool({
    name: 'notion_read',
    description: 'Read a Notion page in full (properties, nested text, tables, sub-pages) or a database’s entries, by link or id from notion_search.',
    schema: z.object({ page: z.string().describe('Notion URL or id'), maxChars: z.number().int().min(500).max(30000).default(8000) }),
    risk: 'safe',
    category: 'notion',
    describe: (i) => ({ title: 'Read Notion page', detail: i.page }),
    run: async (i, ctx) => {
      const c = notion(ctx)
      const id = notionId(i.page)
      if (ctx.notion?.item(id)?.object === 'database') return rowsText(await c.queryDatabase(id, 25))
      try {
        if (!ctx.notion) { const { ref, text } = await c.pageText(id, i.maxChars); return `# ${ref.title}\n${ref.url}\n\n${text || '(this page has no text blocks)'}` }
        const v = await ctx.notion.page(id)
        if (v.item.sensitive.length) return `“${v.item.title}” looks sensitive (${v.item.sensitive.join(', ')}), so its contents are not shared with an AI. The user can read it in Notion Intelligence or at ${v.item.url}`
        const lost = [v.live ? '' : 'Notion could not be reached: this is the copy from the last sync.', v.truncated ? 'Very long page: only the first part was read.' : '', ...v.unreadable.map((u) => `A part could not be read (${u}).`), v.unsupported.length ? `Not readable through Notion’s API: ${v.unsupported.map((u) => `${u.n} ${u.type.replace(/_/g, ' ')}`).join(', ')}.` : ''].filter(Boolean)
        return `# ${v.item.title}\n${v.item.url}\n${v.props.filter((p) => p.text && p.type !== 'title').map((p) => `${p.name}: ${p.text}`).join('\n')}\n\n${v.text.slice(0, i.maxChars) || '(this page has no text)'}${v.text.length > i.maxChars ? `\n\n(${v.text.length - i.maxChars} more characters; ask with a larger maxChars)` : ''}${lost.length ? `\n\nLimits: ${lost.join(' ')}` : ''}`
      } catch (e) {
        // A database id: return its rows instead.
        const rows = await c.queryDatabase(id, 25).catch(() => null)
        if (!rows) throw e
        return rowsText(rows)
      }
    }
  }),
  defineTool({
    name: 'notion_query_database',
    description: 'List entries of a Notion database (link or id) with all their properties.',
    schema: z.object({ database: z.string(), limit: z.number().int().min(1).max(100).default(25) }),
    risk: 'safe',
    category: 'notion',
    describe: (i) => ({ title: 'Read Notion database', detail: i.database }),
    run: async (i, ctx) => rowsText(await notion(ctx).queryDatabase(notionId(i.database), i.limit))
  }),
  defineTool({
    name: 'notion_status',
    description: 'What JARVIS can see in Notion: workspace, pages, databases with their columns, last sync, recent changes, and what could not be read.',
    schema: z.object({}),
    risk: 'safe',
    category: 'notion',
    describe: () => ({ title: 'Notion status', detail: '' }),
    run: async (_i, ctx) => {
      notion(ctx)
      const n = intel(ctx)
      const o = n.overview()
      return [`Workspace: ${o.workspace ?? 'unknown'}. ${o.pages} pages (${o.entries} of them database entries), ${o.databases} databases. Last sync: ${o.lastSync?.slice(0, 16).replace('T', ' ') ?? 'never'}. Read: ${o.readable.ok} in full, ${o.readable.partial} partly, ${o.readable.pending} waiting, ${o.readable.error} failed.`, `Databases:\n${n.databases().slice(0, 40).map((d) => `- ${d.item.title} (${d.entries} entries) id ${d.item.id}: ${d.schema.map((p) => `${p.name} [${p.type}]`).join(', ')}`).join('\n') || '- none shared'}`, `Recent changes:\n${o.events.map((e) => `- ${e.at.slice(0, 10)} ${e.kind}: ${e.title}`).join('\n') || '- none noticed'}`].join('\n\n')
    }
  }),
  defineTool({
    name: 'notion_create_page',
    description: 'Create a Notion page under a parent page, or a new entry (row) in a database with property values by column name. Content is plain text (blank lines separate paragraphs; "- " bullets; "## " headings).',
    schema: z.object({ parent: z.string().describe('Parent page or database link/id'), title: z.string().min(1).max(200), content: z.string().max(20000).default(''), database: z.boolean().default(false).describe('true if parent is a database'), values: z.record(z.string(), z.string()).default({}).describe('Database columns → values') }),
    risk: 'confirm',
    defaultMode: 'ask',
    category: 'notion',
    describe: (i) => ({ title: `Create Notion ${i.database ? 'database entry' : 'page'}: ${i.title}`, detail: `${i.content.slice(0, 300)}${Object.keys(i.values).length ? `\nValues: ${Object.entries(i.values).map(([k, v]) => `${k}=${v}`).join(', ')}` : ''}`, why: 'Adds content to your Notion workspace', reversible: 'You can delete it in Notion' }),
    run: async (i, ctx) => {
      const id = notionId(i.parent)
      const p = await notion(ctx).createPage(i.database ? { databaseId: id } : { pageId: id }, i.title, i.content, i.values)
      return { text: `Created “${p.title}” in Notion: ${p.url}`, summary: `Created Notion page “${p.title}”` }
    }
  }),
  defineTool({
    name: 'notion_append',
    description: 'Append text to the end of an existing Notion page.',
    schema: z.object({ page: z.string(), content: z.string().min(1).max(20000) }),
    risk: 'confirm',
    defaultMode: 'ask',
    category: 'notion',
    describe: (i) => ({ title: 'Add to Notion page', detail: i.content.slice(0, 400), why: 'Changes a page in your Notion workspace', reversible: 'Remove the added text in Notion (page history keeps the previous version)' }),
    run: async (i, ctx) => {
      await notion(ctx).append(notionId(i.page), i.content)
      return { text: 'Added to the Notion page.', summary: 'Appended to a Notion page' }
    }
  }),
  defineTool({
    name: 'canva_designs',
    description: 'List or search the user’s Canva designs (title, type, pages, last edit, edit link).',
    schema: z.object({ query: z.string().default(''), limit: z.number().int().min(1).max(50).default(10) }),
    risk: 'safe',
    category: 'canva',
    describe: (i) => ({ title: 'Canva designs', detail: i.query }),
    run: async (i, ctx) => {
      const p = plugins(ctx)
      if (!p.canva.auth.tokens()) return NOT_CANVA
      const list = await p.canva.client.designs(i.query, i.limit)
      if (!list.length) return i.query ? `No Canva designs match “${i.query}”.` : 'No Canva designs yet.'
      return list.map((d) => `- ${d.title} (${d.types.join('/') || 'design'}${d.pageCount ? `, ${d.pageCount} page(s)` : ''}${d.updatedAt ? `, edited ${d.updatedAt.slice(0, 10)}` : ''}) ${d.editUrl ?? ''}`).join('\n')
    }
  }),
  defineTool({
    name: 'canva_create_design',
    description: 'Start a new Canva design (presentation, doc, whiteboard, email, or custom size in px) with a title, and open it in Canva to edit. Use for “create a presentation”.',
    schema: z.object({ kind: z.enum(['presentation', 'doc', 'whiteboard', 'email', 'custom']), title: z.string().min(1).max(255), width: z.number().int().min(40).max(8000).optional(), height: z.number().int().min(40).max(8000).optional(), open: z.boolean().default(true) }),
    risk: 'confirm',
    defaultMode: 'ask',
    category: 'canva',
    describe: (i) => ({ title: `Create Canva ${i.kind}: ${i.title}`, detail: i.kind === 'custom' ? `${i.width}×${i.height}px` : '', why: 'Creates a design in your Canva account and opens it in your browser', reversible: 'Delete it in Canva (blank designs are removed after 7 days)' }),
    run: async (i, ctx) => {
      const p = plugins(ctx)
      if (!p.canva.auth.tokens()) return NOT_CANVA
      if (i.kind === 'custom' && (!i.width || !i.height)) throw new Error('A custom design needs width and height in pixels.')
      try {
        const d = await p.canva.client.create(i.kind === 'custom' ? { width: i.width!, height: i.height! } : { preset: i.kind }, i.title)
        if (i.open && d.editUrl) await ctx.openExternal(d.editUrl)
        return { text: `Created “${d.title}” in Canva${i.open && d.editUrl ? ' and opened it in your browser' : ''}. Edit link (valid 30 days): ${d.editUrl}. Canva deletes blank designs not edited within 7 days.`, summary: `Created Canva design “${d.title}”` }
      } catch (e) {
        if (e instanceof CanvaError) throw new Error(e.message)
        throw e
      }
    }
  })
]
