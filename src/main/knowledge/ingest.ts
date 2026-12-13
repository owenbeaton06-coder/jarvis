// Knowledge Graph 2.0 — structural ingestion. Deterministic adapters turn JARVIS's own records into nodes
// and explicit relationships (a task's project, a memory's conversation, a goal's parent…). Each source
// row is hashed: unchanged rows are skipped, changed rows are re-applied (history keeps the old values),
// relationships a source no longer asserts are expired, and rows that disappear expire their node —
// nothing is deleted. Running it twice gives the same graph (idempotent).
import { createHash } from 'node:crypto'
import type Database from 'better-sqlite3'
import type { Access, Trust } from '@shared/knowledge'
import { ACCESS_RANK, normName, stricter } from '@shared/knowledge'
import type { KnowledgeStore, NodeInput } from './store'

const J = <T,>(s: unknown, fb: T): T => {
  try {
    return typeof s === 'string' && s ? (JSON.parse(s) as T) : fb
  } catch {
    return fb
  }
}
export const hashOf = (v: unknown): string => createHash('sha1').update(JSON.stringify(v)).digest('hex')
const short = (s: string, n = 90): string => {
  const t = s.replace(/\s+/g, ' ').trim()
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t
}
const TRUST_RANK: Record<Trust, number> = { unverified: 0, inferred: 1, verified: 2, user: 3 }
const ACTOR = 'ingest'

/** Writes everything one source row asserts, then expires what it no longer asserts. */
export class SourceWriter {
  private edges = new Set<number>()
  private nodes = new Set<number>()
  /** A referenced record was not in the graph yet (it may come later in the same pass). */
  missing = false
  constructor(
    readonly s: KnowledgeStore,
    readonly type: string,
    readonly id: string,
    readonly access: Access = 'normal'
  ) {}

  /** The record's own node (key "<type>:<id>"). */
  self(n: Omit<NodeInput, 'key' | 'sourceType' | 'sourceId'> & { key?: string }): number {
    const id = this.s.upsertNode({ ...n, key: n.key ?? `${this.type}:${this.id}`, sourceType: this.type, sourceId: this.id, access: n.access ?? this.access }, ACTOR).id
    this.nodes.add(id)
    return id
  }

  /**
   * A shared entity (a concept, organisation, person…) that many sources can mention. Found by key or
   * alias; when it already exists only its trust can rise and its access can widen (an entity is visible
   * wherever any source mentioning it is visible) — its name and description are not overwritten.
   */
  entity(type: string, name: string, o: { trust: Trust; confidence?: number; description?: string; access?: Access; importance?: number; matchTypes?: string[]; key?: string; meta?: Record<string, unknown> }): number | null {
    const norm = normName(name)
    if (norm.length < 2) return null
    const access = o.access ?? this.access
    const key = o.key ?? `${type}:${norm}`
    const found = this.s.byKey(key) ?? (o.key ? null : this.s.byAlias(name).find((n) => (o.matchTypes ?? [type]).includes(n.type))) ?? null
    if (!found) return this.s.upsertNode({ key, type, name: short(name, 120), description: o.description ?? '', meta: o.meta, sourceType: 'entity', sourceId: null, trust: o.trust, confidence: o.confidence ?? 1, importance: o.importance ?? 0.4, access }, ACTOR, `First seen in ${this.type} ${this.id}`).id
    const trust = TRUST_RANK[o.trust] > TRUST_RANK[found.trust] ? o.trust : found.trust
    const acc = ACCESS_RANK[access] < ACCESS_RANK[found.access] ? access : found.access
    if (trust !== found.trust || acc !== found.access || found.validTo) {
      this.s.upsertNode({ key: found.key, type: found.type, name: found.name, description: found.description, meta: found.meta, sourceType: found.sourceType, sourceId: found.sourceId, trust, confidence: Math.max(found.confidence, o.confidence ?? 1), importance: found.importance, access: acc, validFrom: found.validFrom, validTo: null }, ACTOR, `Also seen in ${this.type} ${this.id}`)
    }
    return found.id
  }

  ref(key: string): number | null {
    const n = this.s.byKey(key)
    if (!n) this.missing = true
    return n && !n.meta.mergedInto ? n.id : (n?.meta.mergedInto as number | undefined) ?? null
  }

  edge(src: number | null, dst: number | null, type: string, evidence: string, o: { confidence?: number; explicit?: boolean; access?: Access; validTo?: string | null; strength?: number } = {}): void {
    if (!src || !dst) return
    const r = this.s.upsertEdge({ src, dst, type, confidence: o.confidence ?? 1, explicit: o.explicit ?? true, access: o.access ?? this.access, validTo: o.validTo ?? null, strength: o.strength, source: { type: this.type, id: this.id, evidence } }, ACTOR)
    if (r) this.edges.add(r.id)
  }

  /**
   * Relationships this source asserted before but no longer does lose this source (unsupported ones
   * expire), and nodes it created but no longer describes (e.g. a removed milestone) expire.
   */
  finish(): void {
    const own = this.s.db.prepare('SELECT id FROM kg_nodes WHERE source_type = ? AND source_id = ? AND valid_to IS NULL').all(this.type, this.id) as { id: number }[]
    for (const { id } of own) if (!this.nodes.has(id)) this.s.expireNode(id, this.s.now(), ACTOR, `No longer part of ${this.type} ${this.id}`)
    const prior = this.s.db.prepare('SELECT edge_id FROM kg_edge_sources WHERE source_type = ? AND source_id = ?').all(this.type, this.id) as { edge_id: number }[]
    for (const { edge_id } of prior) {
      if (this.edges.has(edge_id)) continue
      this.s.db.prepare('DELETE FROM kg_edge_sources WHERE edge_id = ? AND source_type = ? AND source_id = ?').run(edge_id, this.type, this.id)
      const left = (this.s.db.prepare('SELECT count(*) AS n FROM kg_edge_sources WHERE edge_id = ?').get(edge_id) as { n: number }).n
      if (!left) this.s.expireEdge(edge_id, this.s.now(), ACTOR, `No longer stated by ${this.type} ${this.id}`)
    }
  }
}

interface Adapter {
  type: string
  /** Rows of this source, in a stable shape (the hash is taken over it). */
  rows: (db: Database.Database) => { id: string; row: Record<string, unknown> }[]
  apply: (w: SourceWriter, row: Record<string, unknown>) => void
  access?: Access
}

const has = (db: Database.Database, table: string): boolean => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)
const all = (db: Database.Database, table: string, sql: string): Record<string, unknown>[] => (has(db, table) ? (db.prepare(sql).all() as Record<string, unknown>[]) : [])
const S = (v: unknown): string => (v === null || v === undefined ? '' : String(v))

// Fixed anchors: the user and JARVIS itself.
function anchors(s: KnowledgeStore): void {
  s.upsertNode({ key: 'self', type: 'person', name: 'You', description: 'The person JARVIS works for.', sourceType: 'system', sourceId: null, trust: 'user', importance: 1, access: 'normal' }, ACTOR)
  s.upsertNode({ key: 'jarvis', type: 'software', name: 'J.A.R.V.I.S.', description: 'This assistant: its branches, tools and self-improvement proposals.', sourceType: 'system', sourceId: null, trust: 'user', importance: 0.7, access: 'normal' }, ACTOR)
}

const MEMORY_IMPORTANCE = [0.3, 0.3, 0.5, 0.8, 0.9]

/** The adapters, in dependency order (referenced records are ingested before what refers to them). */
export const ADAPTERS: Adapter[] = [
  {
    type: 'project',
    rows: (db) => all(db, 'projects', 'SELECT id, name, description, status, due_at, milestones, created_at FROM projects').map((r) => ({ id: S(r.id), row: r })),
    apply: (w, r) => {
      const id = w.self({ type: 'project', name: S(r.name), description: S(r.description), meta: { status: r.status, due: r.due_at }, trust: 'user', importance: r.status === 'active' ? 0.8 : 0.5, validFrom: S(r.created_at), validTo: r.status === 'archived' ? S(r.created_at) : null })
      w.edge(id, w.ref('self'), 'belongs_to', 'Your project')
      for (const [i, m] of J<{ title?: string; name?: string; done?: boolean }[]>(r.milestones, []).entries()) {
        const title = m.title ?? m.name
        if (!title) continue
        const mid = w.self({ key: `project:${r.id}:milestone:${i}`, type: 'goal', name: title, meta: { kind: 'milestone', done: !!m.done }, trust: 'user', importance: 0.5 })
        w.edge(mid, id, 'part_of', `Milestone of project “${S(r.name)}”`)
      }
    }
  },
  {
    type: 'goal',
    rows: (db) => all(db, 'goals', 'SELECT g.id, g.kind, g.name, g.description, g.status, g.priority, g.target_date, g.parent_id, g.tags, g.created_at, g.archived_at, c.name AS category FROM goals g LEFT JOIN perf_categories c ON c.id = g.category_id').map((r) => ({ id: S(r.id), row: r })),
    apply: (w, r) => {
      const id = w.self({ type: 'goal', name: S(r.name), description: S(r.description), meta: { kind: r.kind, status: r.status, priority: r.priority, target: r.target_date }, trust: 'user', importance: r.priority === 'critical' ? 1 : r.priority === 'high' ? 0.85 : 0.7, validFrom: S(r.created_at), validTo: r.status === 'archived' ? S(r.archived_at ?? r.created_at) : null })
      w.edge(id, w.ref('self'), 'belongs_to', 'Your goal')
      if (r.parent_id) w.edge(id, w.ref(`goal:${r.parent_id}`), 'part_of', 'Sub-goal')
      if (r.category) w.edge(id, w.entity('concept', S(r.category), { trust: 'user' }), 'belongs_to', `Goal category “${S(r.category)}”`)
      for (const t of J<string[]>(r.tags, [])) w.edge(id, w.entity('concept', t, { trust: 'user' }), 'about', `Tagged “${t}”`)
    }
  },
  {
    type: 'milestone',
    rows: (db) => all(db, 'goal_milestones', 'SELECT id, goal_id, name, description, deadline, status, created_at, completed_at FROM goal_milestones').map((r) => ({ id: S(r.id), row: r })),
    apply: (w, r) => {
      const id = w.self({ type: 'goal', name: S(r.name), description: S(r.description), meta: { kind: 'milestone', status: r.status, deadline: r.deadline }, trust: 'user', importance: 0.55, validFrom: S(r.created_at) })
      w.edge(id, w.ref(`goal:${r.goal_id}`), 'part_of', 'Milestone of the goal')
    }
  },
  {
    type: 'habit',
    rows: (db) => all(db, 'habits', 'SELECT id, name, description, frequency, goal_id, start_date, archived_at FROM habits').map((r) => ({ id: S(r.id), row: r })),
    apply: (w, r) => {
      const id = w.self({ type: 'custom', name: S(r.name), description: S(r.description), meta: { kind: 'habit', frequency: r.frequency }, trust: 'user', importance: 0.5, validFrom: S(r.start_date), validTo: r.archived_at ? S(r.archived_at) : null })
      if (r.goal_id) w.edge(id, w.ref(`goal:${r.goal_id}`), 'supports', 'Habit linked to the goal')
    }
  },
  {
    type: 'task',
    rows: (db) => all(db, 'tasks', `SELECT t.id, t.title, t.notes, t.priority, t.due_at, t.completed_at, t.created_at, t.list_name, t.project_id${has(db, 'perf_task_links') ? ', l.goal_id, l.milestone_id, l.parent_task_id' : ''} FROM tasks t${has(db, 'perf_task_links') ? ' LEFT JOIN perf_task_links l ON l.task_id = t.id' : ''}`).map((r) => ({ id: S(r.id), row: r })),
    apply: (w, r) => {
      const id = w.self({ type: 'task', name: S(r.title), description: S(r.notes), meta: { priority: r.priority, due: r.due_at, done: !!r.completed_at, completedAt: r.completed_at, list: r.list_name }, trust: 'user', importance: r.completed_at ? 0.3 : r.priority === 'critical' || r.priority === 'high' ? 0.65 : 0.45, validFrom: S(r.created_at) })
      if (r.project_id) w.edge(id, w.ref(`project:${r.project_id}`), 'part_of', 'Task in the project')
      if (r.goal_id) w.edge(id, w.ref(`goal:${r.goal_id}`), 'supports', 'Task linked to the goal')
      if (r.milestone_id) w.edge(id, w.ref(`milestone:${r.milestone_id}`), 'part_of', 'Task of the milestone')
      if (r.parent_task_id) w.edge(id, w.ref(`task:${r.parent_task_id}`), 'part_of', 'Sub-task')
    }
  },
  {
    type: 'conversation',
    rows: (db) => all(db, 'conversations', "SELECT c.id, c.title, c.created_at, e.title AS ep_title, e.summary, e.started_at FROM conversations c LEFT JOIN episodes e ON e.conversation_id = c.id WHERE c.origin = 'user'").map((r) => ({ id: S(r.id), row: r })),
    apply: (w, r) => {
      // The summary is written by the AI from the conversation, so the node is an inference about it.
      w.self({ type: 'conversation', name: S(r.ep_title || r.title), description: S(r.summary), meta: { summaryBy: r.summary ? 'ai' : null }, trust: r.summary ? 'inferred' : 'user', confidence: r.summary ? 0.85 : 1, importance: 0.4, validFrom: S(r.started_at || r.created_at) })
    }
  },
  {
    type: 'memory',
    // Sensitive memories stay out of the graph entirely (they keep their own protections in Memory).
    rows: (db) => all(db, 'memories', 'SELECT id, content, category, source, status, importance, confidence, verified, conversation_id, project_id, superseded_by, conflict_with, expires_at, created_at, updated_at FROM memories WHERE sensitive = 0').map((r) => ({ id: S(r.id), row: r })),
    apply: (w, r) => {
      const confirmed = r.source !== 'extracted' || !!r.verified
      const gone = r.status !== 'active' ? S(r.updated_at) : r.expires_at && S(r.expires_at) < w.s.now() ? S(r.expires_at) : null
      const id = w.self({ type: r.category === 'decision' ? 'decision' : 'memory', name: short(S(r.content)), description: S(r.content), meta: { category: r.category, status: r.status, origin: r.source }, trust: confirmed ? 'user' : 'inferred', confidence: confirmed ? 1 : Number(r.confidence ?? 0.8), importance: MEMORY_IMPORTANCE[Number(r.importance ?? 2)] ?? 0.5, validFrom: S(r.created_at), validTo: gone })
      if (r.conversation_id) w.edge(id, w.ref(`conversation:${r.conversation_id}`), 'derived_from', 'Learned in this conversation')
      if (r.project_id) w.edge(id, w.ref(`project:${r.project_id}`), 'part_of', 'Memory assigned to the project')
      if (r.superseded_by) w.edge(w.ref(`memory:${r.superseded_by}`), id, 'replaces', 'A newer memory replaced this one')
      if (r.conflict_with) w.edge(id, w.ref(`memory:${r.conflict_with}`), 'contradicts', 'Memory flagged as conflicting', { confidence: 0.8, explicit: false })
      if (r.category === 'preference' || r.category === 'instruction' || r.category === 'habit') w.edge(id, w.ref('self'), 'about', `Your ${S(r.category)}`)
    }
  },
  {
    type: 'note',
    rows: (db) => all(db, 'notes', 'SELECT id, title, body, tags, category, project_id, created_at, updated_at FROM notes').map((r) => ({ id: S(r.id), row: r })),
    apply: (w, r) => {
      const id = w.self({ type: 'note', name: S(r.title), description: S(r.body).slice(0, 4000), meta: { category: r.category }, trust: 'user', importance: 0.5, validFrom: S(r.created_at) })
      if (r.project_id) w.edge(id, w.ref(`project:${r.project_id}`), 'part_of', 'Note in the project')
      for (const t of J<string[]>(r.tags, [])) w.edge(id, w.entity('concept', t, { trust: 'user' }), 'about', `Tagged “${t}”`)
    }
  },
  {
    type: 'report',
    rows: (db) => all(db, 'reports', "SELECT id, title, kind, query, body, citations, conversation_id, created_at FROM reports WHERE status = 'done'").map((r) => ({ id: S(r.id), row: r })),
    apply: (w, r) => {
      const cites = J<{ title: string; url: string }[]>(r.citations, [])
      const id = w.self({ type: 'research', name: S(r.title), description: short(S(r.body), 1500), meta: { kind: r.kind, query: r.query, citations: cites.length }, trust: cites.length ? 'verified' : 'inferred', confidence: cites.length ? 0.9 : 0.7, importance: 0.55, validFrom: S(r.created_at) })
      if (r.conversation_id) w.edge(id, w.ref(`conversation:${r.conversation_id}`), 'derived_from', 'Researched in this conversation')
      for (const c of cites.slice(0, 20)) {
        if (!c.url) continue
        const d = w.entity('document', c.title || c.url, { key: `url:${c.url}`, meta: { url: c.url }, trust: 'verified', importance: 0.3 })
        w.edge(id, d, 'derived_from', `Cited source: ${c.url}`)
      }
    }
  },
  {
    type: 'video',
    rows: (db) => all(db, 'videos', "SELECT id, title, url, channel, subject, summary, topics, note_id, published_at, created_at FROM videos WHERE status = 'ready'").map((r) => ({ id: S(r.id), row: r })),
    apply: (w, r) => {
      const id = w.self({ type: 'video', name: S(r.title), description: S(r.summary), meta: { url: r.url, subject: r.subject, channel: r.channel, videoId: Number(r.id) }, trust: 'inferred', confidence: 0.85, importance: 0.55, validFrom: S(r.created_at) })
      if (r.channel) w.edge(id, w.entity('organization', S(r.channel), { trust: 'verified', description: 'Video channel', matchTypes: ['organization', 'person'] }), 'created_by', `Published by ${S(r.channel)}`)
      for (const t of J<string[]>(r.topics, []).slice(0, 12)) w.edge(id, w.entity('concept', t, { trust: 'inferred', confidence: 0.8 }), 'about', `Topic of the video (AI summary)`, { confidence: 0.8, explicit: false })
      if (r.note_id) w.edge(w.ref(`note:${r.note_id}`), id, 'derived_from', 'Notes from watching the video')
    }
  },
  {
    type: 'fin_account',
    access: 'finance',
    rows: (db) => all(db, 'fin_accounts', 'SELECT a.id, a.name, a.kind, a.currency, a.source, a.liability, a.archived, a.created_at, i.name AS institution, (SELECT count(*) FROM fin_accounts b WHERE b.name = a.name) AS same FROM fin_accounts a LEFT JOIN fin_institutions i ON i.id = a.institution_id').map((r) => ({ id: S(r.id), row: r })),
    apply: (w, r) => {
      // Balances stay in Finance; the graph only knows the account exists and where it is held.
      // Several accounts can share a name; the institution (or the account number in Finance) tells them apart.
      const label = Number(r.same) > 1 ? `${S(r.name)} (${r.institution ? S(r.institution) : `account #${S(r.id)}`})` : S(r.name)
      const id = w.self({ type: 'financial', name: label, aliases: [S(r.name)], description: `${S(r.kind)} account (${S(r.currency)})${r.liability ? ' — liability' : ''}`, meta: { kind: r.kind }, trust: r.source === 'manual' ? 'user' : 'verified', importance: 0.5, validFrom: S(r.created_at), validTo: r.archived ? S(r.created_at) : null })
      if (r.institution) w.edge(id, w.entity('organization', S(r.institution), { trust: 'user', access: 'finance' }), 'belongs_to', `Held at ${S(r.institution)}`)
    }
  },
  {
    type: 'fin_holding',
    access: 'finance',
    rows: (db) => all(db, 'fin_holdings', 'SELECT id, account_id, symbol, exchange, name, asset_class, source, created_at FROM fin_holdings').map((r) => ({ id: S(r.id), row: r })),
    apply: (w, r) => {
      const id = w.self({ type: 'financial', name: `${S(r.symbol)}${r.name ? ` — ${S(r.name)}` : ''}`, description: `${S(r.asset_class)} holding${r.exchange ? ` on ${S(r.exchange)}` : ''}`, meta: { symbol: r.symbol, exchange: r.exchange }, trust: r.source === 'manual' ? 'user' : 'verified', importance: 0.45, validFrom: S(r.created_at) })
      w.edge(id, w.ref(`fin_account:${r.account_id}`), 'belongs_to', 'Holding in the account')
    }
  },
  {
    type: 'science',
    rows: (db) => all(db, 'sci_candidates', "SELECT id, code, tic, status, period, created_at FROM sci_candidates WHERE status != 'rejected'").map((r) => ({ id: S(r.id), row: r })),
    apply: (w, r) => {
      const strong = r.status === 'confirmed_planet' || r.status === 'externally_reported'
      const id = w.self({ type: 'research', name: `Planet candidate ${S(r.code)}`, description: `Transit signal around TIC ${S(r.tic)} — period ${Number(r.period).toFixed(3)} days; status “${S(r.status).replace(/_/g, ' ')}”.`, meta: { status: r.status, tic: r.tic }, trust: strong ? 'verified' : 'unverified', confidence: strong ? 0.9 : 0.5, importance: strong ? 0.35 : 0.2, validFrom: S(r.created_at) })
      w.edge(id, w.entity('concept', 'Exoplanet search', { trust: 'user', description: 'Scientific Intelligence: transit searches in TESS light curves.', importance: 0.6 }), 'part_of', 'Found by Scientific Intelligence')
    }
  },
  {
    type: 'eng_project',
    rows: (db) => all(db, 'eng_projects', 'SELECT id, name, root, summary, jarvis_project_id, created_at FROM eng_projects').map((r) => ({ id: S(r.id), row: r })),
    apply: (w, r) => {
      const sum = J<{ overview?: string; summary?: string; stack?: string[]; technologies?: string[]; languages?: string[] } | string>(r.summary, S(r.summary))
      const text = typeof sum === 'string' ? sum : (sum.overview ?? sum.summary ?? '')
      const id = w.self({ type: 'software', name: S(r.name), description: short(text, 1500), meta: { root: r.root }, trust: 'user', importance: 0.7, validFrom: S(r.created_at) })
      if (r.jarvis_project_id) w.edge(id, w.ref(`project:${r.jarvis_project_id}`), 'part_of', 'Code for the project')
      const tech = typeof sum === 'string' ? [] : [...(sum.stack ?? []), ...(sum.technologies ?? []), ...(sum.languages ?? [])]
      for (const t of [...new Set(tech)].slice(0, 20)) if (typeof t === 'string') w.edge(id, w.entity('technology', t, { trust: 'verified' }), 'depends_on', `Uses ${t} (from the code analysis)`)
    }
  },
  {
    type: 'eng_bug',
    rows: (db) => all(db, 'eng_bugs', 'SELECT id, project_id, title, error, root_cause, status, created_at FROM eng_bugs').map((r) => ({ id: S(r.id), row: r })),
    apply: (w, r) => {
      const id = w.self({ type: 'task', name: S(r.title), description: [S(r.error), r.root_cause ? `Root cause: ${S(r.root_cause)}` : ''].filter(Boolean).join('\n'), meta: { kind: 'bug', status: r.status }, trust: 'verified', importance: r.status === 'fixed' ? 0.3 : 0.55, validFrom: S(r.created_at) })
      w.edge(id, w.ref(`eng_project:${r.project_id}`), 'part_of', 'Bug in the codebase')
    }
  },
  {
    type: 'opportunity',
    rows: (db) => all(db, 'strat_opps', 'SELECT id, title, category, summary, status, priority, project_id, first_seen FROM strat_opps').map((r) => ({ id: S(r.id), row: r })),
    apply: (w, r) => {
      const id = w.self({ type: 'concept', name: S(r.title), description: S(r.summary), meta: { kind: 'opportunity', category: r.category, status: r.status }, trust: 'inferred', confidence: 0.7, importance: Math.min(0.8, 0.3 + Number(r.priority ?? 0) / 200), validFrom: S(r.first_seen), validTo: r.status === 'dismissed' ? S(r.first_seen) : null })
      if (r.project_id) w.edge(id, w.ref(`project:${r.project_id}`), 'related_to', 'Opportunity linked to the project')
    }
  },
  {
    type: 'doc',
    rows: (db) => all(db, 'doc_files', 'SELECT id, path, folder, name, kind, mtime FROM doc_files WHERE error IS NULL').map((r) => ({ id: S(r.id), row: r })),
    apply: (w, r) => {
      w.self({ type: 'document', name: S(r.name), description: `${S(r.kind)} file in ${S(r.folder)}`, meta: { path: r.path }, trust: 'user', importance: 0.3, validFrom: S(r.mtime) })
    }
  },
  {
    type: 'notion',
    rows: (db) => all(db, 'notion_pages', 'SELECT id, object, title, url, parent, last_edited, substr(text, 1, 3000) AS text FROM notion_pages').map((r) => ({ id: S(r.id), row: r })),
    apply: (w, r) => {
      // Pages JARVIS itself wrote to Notion are not read back in (no loops).
      if (w.s.kv(`notion:own:${S(r.id)}`)) return
      const id = w.self({ type: 'document', name: S(r.title) || 'Untitled', description: S(r.text), meta: { url: r.url, notion: true }, trust: 'user', importance: 0.45, validFrom: S(r.last_edited) })
      if (r.parent) w.edge(id, w.ref(`notion:${r.parent}`), 'part_of', 'Notion sub-page')
    }
  },
  {
    type: 'proposal',
    rows: (db) => all(db, 'sii_proposals', 'SELECT id, title, description, kind, origin, status, created_at, updated_at FROM sii_proposals').map((r) => ({ id: S(r.id), row: r })),
    apply: (w, r) => {
      const id = w.self({ type: 'decision', name: S(r.title), description: S(r.description), meta: { kind: 'proposal', status: r.status, area: r.kind }, trust: r.origin === 'user' ? 'user' : r.origin === 'measured' ? 'verified' : 'inferred', confidence: r.origin === 'ai' ? 0.7 : 0.9, importance: 0.35, validFrom: S(r.created_at), validTo: r.status === 'rejected' ? S(r.updated_at) : null })
      w.edge(id, w.ref('jarvis'), 'about', 'Improvement proposal for JARVIS')
    }
  },
  {
    // Agent Workforce: completed missions are knowledge (an AI-produced deliverable, labelled as such).
    type: 'wf_mission',
    rows: (db) => all(db, 'wf_missions', "SELECT m.id, m.title, m.objective, m.result, m.verification, m.created_at, m.completed_at, EXISTS (SELECT 1 FROM wf_tasks t JOIN wf_departments d ON d.id = t.department_id WHERE t.mission_id = m.id AND d.kg_branch = 'finance') AS finance FROM wf_missions m WHERE m.status = 'completed'").map((r) => ({ id: S(r.id), row: r })),
    apply: (w, r) => {
      const v = J<{ passed?: boolean | null }>(r.verification, {})
      const id = w.self({ type: 'document', name: `Mission: ${S(r.title)}`, description: `${S(r.objective).slice(0, 300)}\n\n${S(r.result).slice(0, 900)}`, meta: { kind: 'workforce-mission', verified: v.passed ?? null }, access: r.finance ? 'finance' : 'normal', trust: v.passed === true ? 'verified' : 'inferred', confidence: v.passed === true ? 0.85 : 0.65, importance: 0.45, validFrom: S(r.completed_at ?? r.created_at) })
      w.edge(id, w.ref('jarvis'), 'created_by', 'Produced by JARVIS’s Agent Workforce')
    }
  }
]

export interface IngestResult {
  sources: number
  changed: number
  expired: number
  errors: string[]
}

/** Apply every adapter. Unchanged sources cost one hash comparison. */
export function ingestAll(s: KnowledgeStore, only?: string[]): IngestResult {
  const out: IngestResult = { sources: 0, changed: 0, expired: 0, errors: [] }
  s.db.transaction(() => anchors(s))()
  for (const a of ADAPTERS) {
    if (only && !only.includes(a.type)) continue
    let rows: { id: string; row: Record<string, unknown> }[]
    try {
      rows = a.rows(s.db)
    } catch (e) {
      out.errors.push(`${a.type}: ${(e as Error).message}`)
      continue
    }
    const present = new Set<string>()
    const retry: { id: string; row: Record<string, unknown> }[] = []
    const run = (id: string, row: Record<string, unknown>, last: boolean): void => {
      const h = hashOf(row)
      try {
        s.db.transaction(() => {
          const w = new SourceWriter(s, a.type, id, a.access ?? 'normal')
          a.apply(w, row)
          w.finish()
          s.markIngested(a.type, id, 'structure', h)
          if (w.missing && !last) retry.push({ id, row })
        })()
      } catch (e) {
        out.errors.push(`${a.type} ${id}: ${(e as Error).message}`)
        s.markIngested(a.type, id, 'structure', 'error', (e as Error).message.slice(0, 300))
      }
    }
    for (const { id, row } of rows) {
      present.add(id)
      out.sources++
      if (s.ingested(a.type, id, 'structure') === hashOf(row)) continue
      run(id, row, false)
      out.changed++
    }
    // Rows that referenced a record of the same kind not yet ingested (e.g. a newer memory) get a second go.
    for (const { id, row } of retry) run(id, row, true)
    // Sources that no longer exist (deleted, or no longer active): their nodes expire, nothing is deleted.
    const known = s.db.prepare("SELECT source_id FROM kg_ingest WHERE source_type = ? AND stage = 'structure' AND hash != 'gone'").all(a.type) as { source_id: string }[]
    for (const { source_id } of known) {
      if (present.has(source_id)) continue
      s.db.transaction(() => {
        const nodes = s.db.prepare('SELECT id FROM kg_nodes WHERE source_type = ? AND source_id = ? AND valid_to IS NULL').all(a.type, source_id) as { id: number }[]
        for (const n of nodes) s.expireNode(n.id, s.now(), ACTOR, 'The source record was removed or is no longer active')
        new SourceWriter(s, a.type, source_id).finish() // its relationships lose this source
        s.markIngested(a.type, source_id, 'structure', 'gone')
      })()
      out.expired++
    }
  }
  s.setKv('lastIngest', s.now())
  return out
}

/** The access tag for something derived from several nodes: the strictest of them. */
export function derivedAccess(tags: Access[]): Access {
  return tags.reduce<Access>((a, b) => stricter(a, b), 'normal')
}
