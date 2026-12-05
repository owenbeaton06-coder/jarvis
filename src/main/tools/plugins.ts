// Plugin tools for the JARVIS brain: Notion (search, read, create, append) and Canva (browse, create).
// Reading is automatic; anything that creates or changes content asks the user first. If a plugin is
// not connected the tool says so (and where to connect) instead of pretending.
import { z } from 'zod'
import { CanvaError } from '../integrations/canva'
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
/** Accepts a Notion URL or id and returns the id (32 hex chars, dashed or not). */
export function notionId(s: string): string {
  const m = s.replace(/-/g, '').match(/([0-9a-f]{32})(?:\?|$|#)/i) ?? s.replace(/-/g, '').match(/([0-9a-f]{32})/i)
  if (!m) throw new Error('That is not a Notion page or database link/ID.')
  const h = m[1].toLowerCase()
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

export const pluginTools: Tool[] = [
  defineTool({
    name: 'notion_search',
    description: 'Search the user’s Notion (pages and databases shared with the JARVIS integration) by title/content. Returns titles, links, ids and last edit time. Use for “find my business plan in Notion”.',
    schema: z.object({ query: z.string().describe('Words to search for; empty for recently edited'), limit: z.number().int().min(1).max(25).default(10) }),
    risk: 'safe',
    category: 'notion',
    describe: (i) => ({ title: 'Search Notion', detail: i.query }),
    run: async (i, ctx) => {
      try {
        const r = await notion(ctx).search(i.query, { limit: i.limit })
        if (!r.items.length) return `No Notion pages match “${i.query}” among the pages shared with the integration.`
        return r.items.map((p) => `- ${p.title} (${p.object}, edited ${p.lastEdited.slice(0, 10)}) id ${p.id} ${p.url}`).join('\n')
      } catch (e) {
        if (e instanceof Error && e.message === NOT_NOTION) throw e
        // Offline or Notion unavailable: fall back to the local mirror, saying so.
        const rows = ctx.repos.db.$raw.prepare('SELECT p.id, p.title, p.url, p.last_edited AS edited, p.synced_at AS synced FROM notion_pages_fts f JOIN notion_pages p ON p.rowid = f.rowid WHERE notion_pages_fts MATCH ? LIMIT ?').all(i.query.replace(/["*]/g, ' ').trim().split(/\s+/).filter(Boolean).map((w) => `"${w}"`).join(' OR ') || '""', i.limit) as { id: string; title: string; url: string; edited: string; synced: string }[]
        if (!rows.length) throw e
        return `Notion could not be reached (${e instanceof Error ? e.message : e}); from JARVIS's local mirror (last synced ${rows[0].synced.slice(0, 16).replace('T', ' ')}):\n${rows.map((p) => `- ${p.title} (edited ${p.edited.slice(0, 10)}) id ${p.id} ${p.url}`).join('\n')}`
      }
    }
  }),
  defineTool({
    name: 'notion_read',
    description: 'Read a Notion page’s text (or a database’s rows) by link or id from notion_search.',
    schema: z.object({ page: z.string().describe('Notion URL or id'), maxChars: z.number().int().min(500).max(30000).default(8000) }),
    risk: 'safe',
    category: 'notion',
    describe: (i) => ({ title: 'Read Notion page', detail: i.page }),
    run: async (i, ctx) => {
      const c = notion(ctx)
      const id = notionId(i.page)
      try {
        const { ref, text } = await c.pageText(id, i.maxChars)
        return `# ${ref.title}\n${ref.url}\n\n${text || '(this page has no text blocks)'}`
      } catch (e) {
        // A database id: return its rows instead.
        const rows = await c.queryDatabase(id, 25).catch(() => null)
        if (!rows) throw e
        return rows.length ? rows.map((r) => `- ${Object.entries(r.values).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join(' · ')}`).join('\n') : 'The database has no rows.'
      }
    }
  }),
  defineTool({
    name: 'notion_query_database',
    description: 'List rows of a Notion database (link or id) with their property values.',
    schema: z.object({ database: z.string(), limit: z.number().int().min(1).max(100).default(25) }),
    risk: 'safe',
    category: 'notion',
    describe: (i) => ({ title: 'Read Notion database', detail: i.database }),
    run: async (i, ctx) => {
      const rows = await notion(ctx).queryDatabase(notionId(i.database), i.limit)
      return rows.length ? rows.map((r) => `- ${Object.entries(r.values).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join(' · ')} (${r.url})`).join('\n') : 'The database has no rows.'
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
