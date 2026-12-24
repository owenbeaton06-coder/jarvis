// The command desk: one search over everything, typed commands, and "what is relevant here". A command that
// changes something is only prepared; it happens when you confirm it.
import type { Repos } from '../db'
import type { MemoryService } from '../memory/service'
import type { KnowledgeStore } from '../knowledge/store'
import type { Memory } from '@shared/types'
import { relLabel, TRUST_LABEL, type Trust } from '@shared/knowledge'
import { parseIntent, type Context, type Here, type Hit, type Reply, type Intent, type Kind } from '@shared/ops/intent'
import { screen } from '../memory/service'
import type { FlowEngine } from './flows'
import type { Timeline } from './timeline'

type Row = Record<string, unknown>
export interface DeskDeps {
  repos: Repos
  memory: MemoryService
  graph: () => KnowledgeStore | null
  flows: FlowEngine
  timeline: Timeline
  priorities: () => Promise<string[]>
  performance: () => Promise<string[]>
  security: () => string[]
  agents: () => string[]
  changed: (entity: 'tasks' | 'notes' | 'memories') => void
  fault: (place: string, message: string) => void
}
const S = (v: unknown) => (v === null || v === undefined ? '' : String(v))
const cut = (t: string, n = 140) => t.replace(/\s+/g, ' ').trim().slice(0, n)
const like = (q: string) => `%${q.replace(/[\\%_]/g, '\\$&')}%`

export class Desk {
  private waiting = new Map<string, { at: number; run: () => Promise<string> | string }>()
  private seq = 0
  constructor(private d: DeskDeps) {}
  private get db() { return this.d.repos.db.$raw }

  /** Words must all appear, in any order. Private memories never show up here. */
  async search(q: string, kinds: Kind[] | null = null, limit = 6): Promise<Hit[]> {
    const words = q.toLowerCase().split(/\s+/).filter((w) => w.length > 1).slice(0, 6)
    const out: Hit[] = []
    const want = (k: Kind) => !kinds || kinds.includes(k)
    const table = (k: Kind, name: string, sql: string, cols: string, map: (r: Row) => Omit<Hit, 'kind'>, order: string) => {
      if (!want(k) || !this.db.prepare("SELECT 1 FROM sqlite_master WHERE name = ?").get(name)) return
      const w = words.map(() => `${cols} LIKE ? ESCAPE '\\'`).join(' AND ')
      try { for (const r of this.db.prepare(`SELECT * FROM (${sql}) ${w ? `WHERE ${w}` : ''} ORDER BY ${order} LIMIT ?`).all(...words.map(like), limit) as Row[]) out.push({ kind: k, ...map(r) }) } catch (e) { this.d.fault(`search: ${name}`, (e as Error).message) } // one source failing must not hide the others
    }
    table('project', 'projects', 'SELECT id, name, description, status, updated_at FROM projects', "name || ' ' || description", (r) => ({ id: S(r.id), title: S(r.name), sub: cut(S(r.description)) || S(r.status), at: S(r.updated_at), open: { workspace: 'projects' } }), 'updated_at DESC')
    table('task', 'tasks', 'SELECT id, title, notes, due_at, completed_at, created_at FROM tasks', "title || ' ' || coalesce(notes, '')", (r) => ({ id: S(r.id), title: S(r.title), sub: r.completed_at ? 'Done' : r.due_at ? `Due ${S(r.due_at).slice(0, 10)}` : 'Open', at: S(r.created_at), open: { deck: 'tasks' } }), 'completed_at IS NOT NULL, created_at DESC')
    table('note', 'notes', 'SELECT id, title, body, updated_at FROM notes', "title || ' ' || body", (r) => ({ id: S(r.id), title: S(r.title) || 'Note', sub: cut(S(r.body)), at: S(r.updated_at), open: { deck: 'notes' } }), 'updated_at DESC')
    table('contact', 'contacts', 'SELECT id, name, nickname, company, title, updated_at FROM contacts', "name || ' ' || nickname || ' ' || company", (r) => ({ id: S(r.id), title: S(r.name), sub: [r.title, r.company].filter(Boolean).join(', ') || 'Contact', at: S(r.updated_at), open: { view: 'contacts' } }), 'updated_at DESC')
    table('research', 'res_projects', 'SELECT id, title, goal, topic, conclusion, updated_at FROM res_projects', "title || ' ' || goal || ' ' || conclusion || ' ' || topic", (r) => ({ id: S(r.id), title: S(r.title), sub: `${S(r.topic)}. ${cut(S(r.goal))}`, at: S(r.updated_at), open: { view: 'research', focus: S(r.id) } }), 'updated_at DESC')
    table('report', 'reports', "SELECT id, title, query, body, updated_at FROM reports WHERE status = 'done'", "title || ' ' || query || ' ' || body", (r) => ({ id: S(r.id), title: S(r.title), sub: cut(S(r.query)), at: S(r.updated_at), open: { deck: 'intel' } }), 'updated_at DESC')
    table('document', 'doc_files', "SELECT id, name, path, category, mtime FROM doc_files WHERE state <> 'withheld'", "name || ' ' || path", (r) => ({ id: S(r.id), title: S(r.name), sub: S(r.category) || S(r.path), at: S(r.mtime), open: { view: 'files' } }), 'mtime DESC')
    table('notion', 'notion_pages', 'SELECT id, title, last_edited FROM notion_pages', 'title', (r) => ({ id: S(r.id), title: S(r.title), sub: 'Notion page', at: S(r.last_edited), open: { view: 'notion' } }), 'last_edited DESC')
    table('conversation', 'conversations', "SELECT c.id, c.title, c.created_at, coalesce(e.summary, '') AS summary FROM conversations c LEFT JOIN episodes e ON e.conversation_id = c.id", "title || ' ' || summary", (r) => ({ id: S(r.id), title: S(r.title), sub: cut(S(r.summary)) || 'Conversation', at: S(r.created_at), open: { workspace: 'timeline' } }), 'id DESC')
    table('workflow', 'ops_flows', 'SELECT id, name, description, enabled, updated_at FROM ops_flows', "name || ' ' || description", (r) => ({ id: S(r.id), title: S(r.name), sub: r.enabled ? 'Workflow, on' : 'Workflow, off', at: S(r.updated_at), open: { view: 'command', focus: `flows:${S(r.id)}` } }), 'updated_at DESC')
    table('agent', 'wf_agents', "SELECT id, name, role, specialization FROM wf_agents WHERE lifecycle = 'active'", "name || ' ' || role || ' ' || specialization", (r) => ({ id: S(r.id), title: S(r.name), sub: S(r.role), at: null, open: { view: 'workforce' } }), 'name')
    if (want('memory')) {
      const ms = words.length ? (await this.d.memory.recall(q, { limit, episodes: 0, touch: false })).memories : (this.db.prepare("SELECT id, content, category, created_at AS createdAt, sensitive FROM memories WHERE status = 'active' ORDER BY id DESC LIMIT ?").all(limit) as unknown as Memory[])
      for (const m of ms) if (!m.sensitive) out.push({ kind: 'memory', id: String(m.id), title: cut(m.content), sub: `Memory, ${m.category}`, at: m.createdAt, open: { deck: 'memory' } })
    }
    const g = want('graph') && words.length ? this.d.graph() : null
    if (g) for (const n of g.search(q, { branch: 'brain', limit })) if (!out.some((h) => h.title === n.name)) out.push({ kind: 'graph', id: String(n.id), title: n.name, sub: `${n.type}. ${TRUST_LABEL[n.trust]}`, at: n.updatedAt, open: { view: 'knowledge', focus: String(n.id) } })
    const score = (h: Hit) => { const t = h.title.toLowerCase(); return (t === q.toLowerCase() ? 4 : 0) + (t.startsWith(words[0] ?? '\0') ? 2 : 0) + words.filter((w) => t.includes(w)).length }
    return words.length ? out.sort((a, b) => score(b) - score(a)) : out.sort((a, b) => S(b.at).localeCompare(S(a.at)))
  }

  private confirm(title: string, detail: string, button: string, run: () => Promise<string> | string): Reply {
    const id = `c${++this.seq}`
    for (const [k, v] of this.waiting) if (Date.now() - v.at > 10 * 60_000) this.waiting.delete(k)
    this.waiting.set(id, { at: Date.now(), run })
    return { kind: 'confirm', id, title, detail, button }
  }
  async accept(id: string): Promise<string> { const w = this.waiting.get(id); if (!w || Date.now() - w.at > 10 * 60_000) throw new Error('That is no longer waiting. Type the command again.'); this.waiting.delete(id); return w.run() }

  related(name: string): Reply {
    const g = this.d.graph()
    if (!g) return { kind: 'text', title: 'Connections', lines: ['The Knowledge Graph is not ready yet.'] }
    const n = g.byAlias(name)[0] ?? g.search(name, { branch: 'brain', limit: 1 })[0]
    if (!n) return { kind: 'text', title: `Connected to “${name}”`, lines: ['The Knowledge Graph knows nothing by that name.'], open: { view: 'knowledge' } }
    const s = g.neighbors(n.id, { branch: 'brain', depth: 1, limit: 40 })
    const by = new Map(s.nodes.map((x) => [x.id, x]))
    const lines = s.edges.filter((e) => e.src === n.id || e.dst === n.id).slice(0, 25).map((e) => { const o = by.get(e.src === n.id ? e.dst : e.src); return o ? `${o.name} (${o.type}): ${e.src === n.id ? relLabel(e.type) : `${relLabel(e.type)} this`}${e.explicit ? '' : `. Inferred, ${Math.round(e.confidence * 100)}% sure`}` : '' }).filter(Boolean)
    return { kind: 'text', title: `Connected to ${n.name}`, lines: lines.length ? lines : ['Nothing is linked to it yet.'], open: { view: 'knowledge', focus: String(n.id) } }
  }

  async run(raw: string, here: Here): Promise<{ intent: Intent['do']; reply: Reply }> {
    const text = raw.trim().slice(0, 1000)
    if (!text) throw new Error('Type a command.')
    const i = parseIntent(text)
    const reply = await this.reply(i, text, here)
    // Something that looks like a password or key is never kept in the history.
    if (!screen(text).secret && !screen(text).sensitive) { this.db.prepare('INSERT INTO ops_commands (text, intent, at) VALUES (?, ?, ?) ON CONFLICT(text) DO UPDATE SET at = excluded.at, uses = uses + 1').run(text.slice(0, 300), i.do, new Date().toISOString()); this.db.prepare('DELETE FROM ops_commands WHERE id NOT IN (SELECT id FROM ops_commands ORDER BY at DESC LIMIT 100)').run() }
    return { intent: i.do, reply }
  }
  history(): { text: string; at: string }[] { return this.db.prepare('SELECT text, at FROM ops_commands ORDER BY at DESC LIMIT 20').all() as { text: string; at: string }[] }
  clear(): void { this.db.prepare('DELETE FROM ops_commands').run() }

  private async reply(i: Intent, text: string, here: Here): Promise<Reply> {
    const r = this.d.repos
    switch (i.do) {
      case 'find': { const hits = (await this.search(i.what, i.kinds, 12)).slice(0, 20); if (i.latest) hits.sort((a, b) => S(b.at).localeCompare(S(a.at))); return { kind: 'hits', title: i.what ? `Results for “${i.what}”` : 'Latest', hits, ...(hits.length ? {} : { note: 'Nothing saved in JARVIS matches. You can ask JARVIS to look on the web.' }) } }
      case 'related': return this.related(i.to || here.subject?.title || '')
      case 'priorities': return { kind: 'text', title: 'Your priorities', lines: await this.d.priorities(), open: { view: 'command' } }
      case 'performance': return { kind: 'text', title: 'This Mac now', lines: await this.d.performance(), open: { view: 'system' } }
      case 'security': return { kind: 'text', title: 'Security', lines: this.d.security(), open: { view: 'security' } }
      case 'agents': return { kind: 'text', title: 'Agents', lines: this.d.agents(), open: { view: 'workforce' } }
      case 'failures': { const e = this.d.timeline.query({ categories: ['automation', 'agent'], from: new Date(Date.now() - 7 * 86400_000).toISOString(), limit: 200 }).entries.filter((x) => x.ok === false).slice(0, 15); return e.length ? { kind: 'timeline', title: `${e.length} failure${e.length === 1 ? '' : 's'} in the last 7 days`, entries: e } : { kind: 'text', title: 'Automations', lines: ['Nothing has failed in the last 7 days.'], open: { view: 'command', focus: 'health' } } }
      case 'timeline': { const d = new Date(); d.setHours(0, 0, 0, 0); if (i.day === 'yesterday') d.setDate(d.getDate() - 1); if (i.day === 'week') d.setDate(d.getDate() - 6); const to = i.day === 'yesterday' ? new Date(+d + 86400_000).toISOString() : undefined; const e = this.d.timeline.query({ from: d.toISOString(), to, limit: 25 }).entries; return e.length ? { kind: 'timeline', title: i.day === 'today' ? 'Today' : i.day === 'yesterday' ? 'Yesterday' : 'The last 7 days', entries: e } : { kind: 'text', title: 'Timeline', lines: ['Nothing is recorded for that time.'] } }
      case 'task': {
        const title = i.title || (here.subject ? cut(here.subject.title, 180) : '')
        if (!title) return { kind: 'text', title: 'Add a task', lines: ['Open or select something first, or write it out: “create task call the bank tomorrow”.'] }
        return this.confirm('Add this task?', `${title}${i.due ? `\nDue ${new Date(i.due).toLocaleString('en-CA', { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : ''}`, 'Add task', () => { r.tasks.add({ title, dueAt: i.due, priority: i.priority ?? 'medium', notes: i.fromContext && here.view ? `From ${here.subject?.kind ?? here.view}` : null }); this.d.changed('tasks'); return 'Task added.' })
      }
      case 'note': return this.confirm('Save this note?', i.text, 'Save note', () => { r.notes.add({ title: cut(i.text, 60), body: i.text }); this.d.changed('notes'); return 'Note saved.' })
      case 'remember': return this.confirm('Remember this?', i.text, 'Remember', async () => { const x = await this.d.memory.save(i.text, { source: 'user', approved: true }); this.d.changed('memories'); if (x.status === 'rejected') throw new Error(x.reason); return x.status === 'duplicate' ? 'JARVIS already knew that.' : 'Remembered.' })
      case 'run': {
        const q = i.workflow.toLowerCase()
        const f = this.d.flows.list().find((x) => x.name.toLowerCase() === q) ?? this.d.flows.list().find((x) => x.name.toLowerCase().includes(q))
        if (!f) return { kind: 'text', title: 'Workflows', lines: [`There is no workflow called “${i.workflow}”.`], open: { view: 'command', focus: 'flows' } }
        return this.confirm(`Run “${f.name}” now?`, f.description || `${f.graph.nodes.length} steps.`, 'Run it', () => `Started (run ${this.d.flows.run(f.id)}).`)
      }
      case 'open': return { kind: 'open', what: i.what }
      case 'ask': return { kind: 'ask', text, why: 'This needs a conversation, so JARVIS’s AI answers it.' }
    }
  }

  /**
   * What is relevant to where you are. Only a handful of items, each with where it came from and why it was
   * chosen; nothing here is sent anywhere.
   */
  async context(o: { view: string | null; text: string; projectId?: number | null }): Promise<Context> {
    const q = cut(o.text, 400)
    const ms = q ? (await this.d.memory.recall(q, { limit: 6, episodes: 0, touch: false })).memories : []
    const g = this.d.graph()
    const facts = g && q ? g.search(q, { branch: 'brain', limit: 6 }) : []
    const src: Record<string, string> = { user: 'You said it', manual: 'You typed it in', extracted: 'JARVIS inferred it from a conversation' }
    const words = q.toLowerCase().split(/\W+/).filter((w) => w.length > 3)
    return {
      query: q,
      memories: ms.map((m) => ({ id: m.id, text: m.sensitive ? 'A personal memory (open Memory to read it)' : m.content, source: src[m.source] ?? m.source, created: m.createdAt, verified: m.verified, confidence: m.confidence, why: [m.why && m.why.meaning >= 0.2 ? `${Math.round(m.why.meaning * 100)}% similar in meaning` : '', m.why?.words ? 'shares words' : '', m.importance >= 3 ? 'marked important' : ''].filter(Boolean).join(', ') || 'related' })),
      facts: facts.map((n) => ({ id: n.id, name: n.name, type: n.type, trust: TRUST_LABEL[n.trust as Trust], why: cut(n.description, 160) || 'Matches the name' })),
      tasks: this.d.repos.tasks.list('open', 200).filter((t) => (o.projectId && t.projectId === o.projectId) || words.some((w) => t.title.toLowerCase().includes(w))).slice(0, 6).map((t) => ({ id: t.id, title: t.title, due: t.dueAt })),
      recent: q ? words.slice(0, 1).flatMap((w) => this.d.timeline.query({ text: w, limit: 6 }).entries) : []
    }
  }
}
