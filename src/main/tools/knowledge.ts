// Knowledge Graph tools: ask what JARVIS knows and how it connects (with trust and sources), explain one
// thing, review discoveries, link or correct knowledge (with approval), open the Knowledge Universe, and
// the Notion export (always asks first).
import { z } from 'zod'
import { EDGE_TYPES, relLabel, TRUST_LABEL } from '@shared/knowledge'
import { validRelation } from '../knowledge/curate'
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
      const edges = d.edges.filter((e) => !e.validTo).slice(0, 25).map((e) => `- ${e.src === n.id ? `${relLabel(e.type)} ${e.other.name}` : `${e.other.name} ${relLabel(e.type)} this`} (${e.explicit ? 'from your records' : `inferred, ${Math.round(e.confidence * 100)}%`}; evidence: ${e.sources[0]?.evidence.slice(0, 120) ?? '—'})`)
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
    description: `Record a relationship between two things in the knowledge graph (by name or #id), as confirmed by the user. Common types: ${EDGE_TYPES.join(', ')}; your own lower_snake_case type is allowed too (e.g. mentors, invested_in).`,
    schema: z.object({ from: z.string().min(1).max(300), type: z.string().min(2).max(40), to: z.string().min(1).max(300), note: z.string().max(300).optional() }),
    risk: 'confirm',
    defaultMode: 'auto',
    category: 'knowledge',
    describe: (i) => ({ title: 'Link knowledge', detail: `${i.from} → ${relLabel(i.type)} → ${i.to}` }),
    run: async (i, ctx) => {
      const a = find(ctx, i.from)
      const b = find(ctx, i.to)
      if (!a || !b) return `Couldn't find ${!a ? `“${i.from}”` : `“${i.to}”`} in the knowledge graph.`
      const r = svc(ctx).kg.link(a.id, b.id, validRelation(i.type), i.note ?? '')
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
    name: 'knowledge_history',
    description: 'Time travel in the knowledge graph. op "as_of": what JARVIS knew about something (by name or #id) on a past date — its description then and what it was connected to (e.g. “what did I know about this project three months ago?”). op "changes": what changed since a date, for one thing or everything (“what changed since my last update?”). Dates are ISO (YYYY-MM-DD); work out relative dates from today.',
    schema: z.object({ op: z.enum(['as_of', 'changes']), date: z.string().min(10).max(40), target: z.string().max(300).optional() }),
    risk: 'safe',
    category: 'knowledge',
    describe: (i) => ({ title: i.op === 'as_of' ? 'Knowledge as of a date' : 'Knowledge changes', detail: `${i.target ?? 'everything'} · ${i.date}` }),
    run: async (i, ctx) => {
      const k = svc(ctx)
      const n = i.target ? find(ctx, i.target) : null
      if (i.target && !n) return `Nothing called “${i.target}” is in the knowledge graph.`
      if (i.op === 'as_of') {
        if (!n) return 'Say which thing (name or #id).'
        const a = k.curator.asOf(n.id, i.date)
        if (!a.existed) return `On ${i.date} JARVIS did not know about “${n.name}” yet.`
        return `As of ${i.date}: ${a.node.name} (${a.node.type}, ${TRUST_LABEL[a.node.trust]})${a.node.description ? ` — ${a.node.description.slice(0, 600)}` : ''}\nConnected to (${a.relationships.length}): ${a.relationships.slice(0, 25).map((r) => `${r.direction === 'out' ? '→' : '←'} ${relLabel(r.type)} ${r.other}`).join('; ') || 'nothing'}\nChanged since then (${a.changedSince.length}): ${a.changedSince.slice(0, 15).map((c) => `${c.at.slice(0, 10)} ${c.what}`).join('; ') || 'nothing'}`
      }
      const ch = k.curator.changes(i.date, { nodeId: n?.id, limit: 200 })
      if (!ch.length) return `Nothing changed${n ? ` for “${n.name}”` : ''} since ${i.date}.`
      const by = (a: string) => ch.filter((c) => c.action === a).length
      return `Since ${i.date}${n ? ` for “${n.name}”` : ''}: ${by('create')} added, ${by('update')} updated, ${by('expire')} no longer current, ${by('merge')} merged.\n${ch.slice(0, 40).map((c) => `• ${c.at.slice(0, 10)} ${c.summary}${c.actor === 'user' ? ' (by you)' : ''}`).join('\n')}`
    }
  }),
  defineTool({
    name: 'knowledge_edit',
    description: 'Edit the knowledge graph for the user: "create" an entity (type: person, organization, project, concept, location, event, goal, document… or the user’s own type; optional tags), "update" one (name, description, tags), "merge" two the user says are the same (target is kept, other is merged in; reversible), or "retire" one that is no longer true (kept in history, never deleted).',
    schema: z.object({ action: z.enum(['create', 'update', 'merge', 'retire']), target: z.string().max(300).optional(), type: z.string().max(30).optional(), name: z.string().max(200).optional(), description: z.string().max(4000).optional(), tags: z.array(z.string().max(40)).max(20).optional(), other: z.string().max(300).optional(), reason: z.string().max(300).optional() }),
    risk: 'confirm',
    defaultMode: 'ask',
    category: 'knowledge',
    describe: (i) => ({ title: `Knowledge: ${i.action}`, detail: [i.name ?? i.target, i.other].filter(Boolean).join(' ← ') }),
    run: async (i, ctx) => {
      const c = svc(ctx).curator
      ctx.emit({ type: 'data-changed', entity: 'knowledge' })
      if (i.action === 'create') {
        const n = c.create({ type: i.type ?? 'concept', name: i.name ?? i.target ?? '', description: i.description, tags: i.tags })
        return `Added “${n.name}” (${n.type}, #${n.id}).`
      }
      const n = i.target ? find(ctx, i.target) : null
      if (!n) return `Nothing called “${i.target ?? ''}” is in the knowledge graph.`
      if (i.action === 'update') return (c.update(n.id, { name: i.name, description: i.description, tags: i.tags, type: i.type }), `Updated “${n.name}” (the old version is kept in its history).`)
      if (i.action === 'retire') return (c.retire(n.id, i.reason ?? ''), `“${n.name}” is no longer current; it stays in the history.`)
      const o = i.other ? find(ctx, i.other) : null
      if (!o) return `Nothing called “${i.other ?? ''}” to merge.`
      c.merge(n.id, o.id)
      return `Merged “${o.name}” into “${n.name}” (reversible from its history).`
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
