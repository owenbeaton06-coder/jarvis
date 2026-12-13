// Knowledge Graph tools: ask what JARVIS knows and how it connects (with trust and sources), explain one
// thing, review discoveries, link or correct knowledge (with approval), open the Knowledge Universe, and
// the Notion export (always asks first).
import { z } from 'zod'
import { EDGE_LABEL, EDGE_TYPES, TRUST_LABEL } from '@shared/knowledge'
import { defineTool, type Tool, type ToolContext } from './registry'

const svc = (ctx: ToolContext) => {
  if (!ctx.knowledge) throw new Error('The knowledge graph runs in the JARVIS Mac app.')
  return ctx.knowledge
}
/** Branch the request is acting for: the main assistant may see personal/finance/mail knowledge, nothing sees secret. */
const BRANCH = 'brain'

function find(ctx: ToolContext, name: string) {
  const k = svc(ctx)
  const id = /^#?\d+$/.test(name.trim()) ? Number(name.replace('#', '')) : null
  if (id) return k.store.node(id)
  return k.store.search(name, { branch: BRANCH, limit: 5 }).sort((a, b) => (b.name.toLowerCase() === name.toLowerCase() ? 1 : 0) - (a.name.toLowerCase() === name.toLowerCase() ? 1 : 0))[0] ?? null
}

export const knowledgeTools: Tool[] = [
  defineTool({
    name: 'knowledge_search',
    description: 'Search the knowledge graph (everything JARVIS knows across memories, conversations, projects, goals, tasks, notes, research, videos, engineering, science…) for what relates to a question, including things connected through relationships. Each result shows its type, how reliable it is (confirmed by you / externally verified / AI inference / unverified) and how it was reached.',
    schema: z.object({ question: z.string().min(2).max(1000), limit: z.number().int().min(1).max(20).optional() }),
    risk: 'safe',
    category: 'knowledge',
    describe: (i) => ({ title: 'Search knowledge', detail: i.question }),
    run: async (i, ctx) => {
      const facts = await svc(ctx).kg.context(i.question, BRANCH, { limit: i.limit ?? 10 })
      if (!facts.length) return 'Nothing in the knowledge graph relates to that yet.'
      return facts.map((f) => `#${f.node.id} [${f.node.type} · ${TRUST_LABEL[f.node.trust]}${f.node.validTo ? ` · no longer current since ${f.node.validTo.slice(0, 10)}` : ''}] ${f.node.name}${f.node.description && f.node.description !== f.node.name ? ` — ${f.node.description.replace(/\s+/g, ' ').slice(0, 200)}` : ''} (via ${f.via})`).join('\n')
    }
  }),
  defineTool({
    name: 'knowledge_explain',
    description: 'Explain one thing in the knowledge graph (by name or #id): what it is, where it came from, how reliable it is, every current connection with its evidence, and how it changed over time.',
    schema: z.object({ name: z.string().min(1).max(300) }),
    risk: 'safe',
    category: 'knowledge',
    describe: (i) => ({ title: 'Explain knowledge', detail: i.name }),
    run: async (i, ctx) => {
      const n = find(ctx, i.name)
      if (!n) return `Nothing called “${i.name}” is in the knowledge graph.`
      const d = svc(ctx).detail(n.id)!
      const edges = d.edges.filter((e) => !e.validTo).slice(0, 25).map((e) => `- ${e.src === n.id ? `${EDGE_LABEL[e.type] ?? e.type} ${e.other.name}` : `${e.other.name} ${EDGE_LABEL[e.type] ?? e.type} this`} (${e.explicit ? 'from your records' : `inferred, ${Math.round(e.confidence * 100)}%`}; evidence: ${e.sources[0]?.evidence.slice(0, 120) ?? '—'})`)
      const hist = d.history.slice(-6).map((h) => `- ${h.at.slice(0, 10)} ${h.action}${h.reason ? `: ${h.reason}` : ''}`)
      return [`#${n.id} ${n.name} [${n.type} · ${TRUST_LABEL[n.trust]} · ${Math.round(n.confidence * 100)}% confidence${n.validTo ? ` · no longer current since ${n.validTo.slice(0, 10)}` : ''}]`, n.description, `Source: ${d.source.label}${d.source.url ? ` (${d.source.url})` : ''}`, edges.length ? `Connections:\n${edges.join('\n')}` : 'No connections yet.', `History:\n${hist.join('\n')}`].filter(Boolean).join('\n\n')
    }
  }),
  defineTool({
    name: 'knowledge_discoveries',
    description: 'What the knowledge graph has discovered and not yet reviewed: hidden connections, recurring themes, contradictions, gaps (goals without a plan, empty projects), stale work, reusable knowledge and possible duplicates — each with why.',
    schema: z.object({}),
    risk: 'safe',
    category: 'knowledge',
    describe: () => ({ title: 'Knowledge discoveries', detail: '' }),
    run: async (_i, ctx) => {
      const ds = svc(ctx).store.discoveries({ branch: BRANCH, limit: 20 })
      return ds.length ? ds.map((d) => `D${d.id} [${d.kind}] ${d.title} — ${d.why}`).join('\n') : 'No new discoveries.'
    }
  }),
  defineTool({
    name: 'knowledge_link',
    description: `Record a relationship between two things in the knowledge graph (by name or #id), as confirmed by the user. Types: ${EDGE_TYPES.join(', ')}.`,
    schema: z.object({ from: z.string().min(1).max(300), type: z.enum(EDGE_TYPES), to: z.string().min(1).max(300), note: z.string().max(300).optional() }),
    risk: 'confirm',
    defaultMode: 'auto',
    category: 'knowledge',
    describe: (i) => ({ title: 'Link knowledge', detail: `${i.from} → ${EDGE_LABEL[i.type]} → ${i.to}` }),
    run: async (i, ctx) => {
      const a = find(ctx, i.from)
      const b = find(ctx, i.to)
      if (!a || !b) return `Couldn't find ${!a ? `“${i.from}”` : `“${i.to}”`} in the knowledge graph.`
      const r = svc(ctx).kg.link(a.id, b.id, i.type, i.note ?? '')
      ctx.emit({ type: 'data-changed', entity: 'knowledge' })
      return r.message
    }
  }),
  defineTool({
    name: 'knowledge_correct',
    description: 'Correct the knowledge graph: confirm something JARVIS inferred (it becomes "confirmed by you"), mark an AI inference as wrong (it is expired and kept in history, never deleted), or accept/dismiss a discovery (D<id>). The user’s own records (memories, tasks…) are changed where they live, not here.',
    schema: z.object({ action: z.enum(['confirm', 'wrong', 'accept_discovery', 'dismiss_discovery']), target: z.string().min(1).max(300) }),
    risk: 'confirm',
    defaultMode: 'ask',
    category: 'knowledge',
    describe: (i) => ({ title: 'Correct knowledge', detail: `${i.action}: ${i.target}` }),
    run: async (i, ctx) => {
      const k = svc(ctx)
      ctx.emit({ type: 'data-changed', entity: 'knowledge' })
      if (i.action.endsWith('_discovery')) {
        const id = Number(i.target.replace(/^D/i, ''))
        return k.kg.resolveDiscovery(id, i.action === 'accept_discovery').message
      }
      const n = find(ctx, i.target)
      if (!n) return `Nothing called “${i.target}” is in the knowledge graph.`
      return i.action === 'confirm' ? (k.kg.confirmNode(n.id), `Confirmed “${n.name}”.`) : k.kg.rejectNode(n.id).message
    }
  }),
  defineTool({
    name: 'open_knowledge_universe',
    description: 'Open the NEXUS Knowledge Universe: the interactive 3D/2D map of everything JARVIS knows and how it connects, with explorers, the discovery feed, the timeline and the source inspector.',
    schema: z.object({ focus: z.string().max(300).optional() }),
    risk: 'safe',
    category: 'knowledge',
    describe: (i) => ({ title: 'Open the Knowledge Universe', detail: i.focus ?? '' }),
    run: async (i, ctx) => {
      const n = i.focus ? find(ctx, i.focus) : null
      ctx.emit({ type: 'navigate', target: 'view:knowledge', ...(n ? { tab: String(n.id) } : {}) })
      return n ? `Opened the Knowledge Universe on “${n.name}”.` : 'Opened the Knowledge Universe.'
    }
  }),
  defineTool({
    name: 'knowledge_export_notion',
    description: 'Export (mirror) projects, goals and decisions from the knowledge graph to Notion under a page the user chooses, and keep them updated (appending changes; never overwriting the user’s edits; only non-private knowledge). Needs Notion connected. Only when the user asks.',
    schema: z.object({ parentPage: z.string().min(8).max(400).describe('Link or id of the Notion page to write under'), enabled: z.boolean().default(true) }),
    risk: 'always-confirm',
    category: 'knowledge',
    describe: (i) => ({ title: i.enabled ? 'Export knowledge to Notion' : 'Stop the Notion export', detail: i.parentPage }),
    run: async (i, ctx) => {
      const k = svc(ctx)
      const st = k.setNotion({ enabled: i.enabled, parentPageId: i.parentPage })
      if (!i.enabled) return 'The Notion export is off. Pages already written stay in Notion.'
      if (!st.connected) return 'Saved, but Notion is not connected — connect it in Settings → Integrations, then it will sync.'
      const r = await k.syncNotion()
      return r.error ? `Notion export failed: ${r.error}` : `Notion export on: ${r.created} page(s) created, ${r.updated} updated.`
    }
  })
]
