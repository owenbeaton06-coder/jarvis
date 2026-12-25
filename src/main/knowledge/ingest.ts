// Knowledge Graph 2.0 — structural ingestion. Deterministic adapters turn JARVIS's own records into nodes
// and explicit relationships (a task's project, a memory's conversation, a goal's parent…). Each source
// row is hashed: unchanged rows are skipped, changed rows are re-applied (history keeps the old values),
// relationships a source no longer asserts are expired, and rows that disappear expire their node —
// nothing is deleted. Running it twice gives the same graph (idempotent).
import { createHash } from 'node:crypto'
import type Database from 'better-sqlite3'
import type { Access, Trust } from '@shared/knowledge'
import { ACCESS_RANK, normName, stricter } from '@shared/knowledge'
import { PROVIDERS, STANDING_LABEL, standing } from '@shared/security'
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
    rows: (db) => all(db, 'doc_files', 'SELECT id, path, folder, name, kind, mtime FROM doc_files WHERE error IS NULL AND state <> \'no-text\' AND type NOT IN (\'code\', \'archive\')').map((r) => ({ id: S(r.id), row: r })),
    apply: (w, r) => {
      w.self({ type: 'document', name: S(r.name), description: `${S(r.kind)} file in ${S(r.folder)}`, meta: { path: r.path }, trust: 'user', importance: 0.3, validFrom: S(r.mtime) })
    }
  },
  {
    // How your documents relate, each with the reason File Intelligence found.
    type: 'doclink',
    rows: (db) => all(db, 'fi_links', 'SELECT a, b, kind, why, strength FROM fi_links ORDER BY strength DESC LIMIT 4000').map((r) => ({ id: `${S(r.a)}-${S(r.b)}-${S(r.kind)}`, row: r })),
    apply: (w, r) => w.edge(w.ref(`doc:${S(r.a)}`), w.ref(`doc:${S(r.b)}`), r.kind === 'version' || r.kind === 'copy' ? 'connected_to' : 'related_to', S(r.why), { confidence: Math.min(1, Number(r.strength)), explicit: false })
  },
  {
    type: 'notion',
    // Titles, kinds, dates and a short line, with the link: the page itself stays in Notion.
    rows: (db) => all(db, 'notion_pages', "SELECT p.id, p.object, p.title, p.url, p.parent, p.last_edited, p.role, p.status, p.done, p.due, p.due_name, p.props, substr(p.text, 1, 280) AS text, u.object AS up FROM notion_pages p LEFT JOIN notion_pages u ON u.id = p.parent ORDER BY p.object, p.created").map((r) => ({ id: S(r.id), row: r })),
    apply: (w, r) => {
      // Pages JARVIS itself wrote to Notion are not read back in (no loops).
      if (w.s.kv(`notion:own:${S(r.id)}`)) return
      const role = S(r.role)
      const type = r.object === 'database' ? 'document' : (({ project: 'project', task: 'task', goal: 'goal', idea: 'concept', event: 'event' }) as Record<string, string>)[role] ?? 'document'
      const name = S(r.title) || 'Untitled'
      const id = w.self({ type, name, description: short(S(r.text), 280), meta: { url: r.url, notion: true, kind: r.object === 'database' ? 'notion database' : role, ...(r.status ? { status: r.status } : {}) }, trust: 'user', importance: type === 'project' || type === 'goal' ? 0.6 : 0.4, validFrom: S(r.last_edited) })
      if (r.parent) w.edge(id, w.ref(`notion:${r.parent}`), r.up === 'database' ? 'belongs_to' : 'part_of', r.up === 'database' ? 'Entry in this Notion database' : 'Notion sub-page')
      // Goal → deadline
      if (r.due && (role === 'goal' || role === 'project') && !r.done) w.edge(id, w.self({ key: `notiondue:${S(r.id)}`, type: 'event', name: `${S(r.due_name) || 'Due'} ${S(r.due).slice(0, 10)}: ${short(name, 60)}`, description: `The “${S(r.due_name)}” date of “${name}” in Notion.`, meta: { url: r.url, notion: true, kind: 'deadline', date: r.due }, trust: 'user', importance: 0.4, validFrom: S(r.last_edited) }), 'occurred_before', `“${S(r.due_name)}” in Notion`)
      // Person → project, task or goal
      for (const p of JSON.parse(S(r.props) || '[]') as { name: string; people?: string[] }[]) for (const n of (p.people ?? []).slice(0, 8)) w.edge(id, w.entity('person', n, { trust: 'user', importance: 0.4 }), 'involves', `“${p.name}” in Notion`)
      if (role === 'contact' && r.object === 'page') w.edge(id, w.entity('person', name, { trust: 'user', importance: 0.5 }), 'about', 'Contact entry in Notion')
    }
  },
  {
    // How Notion pages connect: relations and links they state, and what JARVIS worked out (marked as inferred).
    type: 'notionlink',
    rows: (db) => all(db, 'notion_links', "SELECT l.a, l.b, l.kind, l.why, l.strength, a.role AS ra, b.role AS rb FROM notion_links l JOIN notion_pages a ON a.id = l.a JOIN notion_pages b ON b.id = l.b WHERE l.kind <> 'child' ORDER BY l.strength DESC LIMIT 6000").map((r) => ({ id: `${S(r.a)}-${S(r.b)}-${S(r.kind)}`, row: r })),
    apply: (w, r) => {
      const stated = r.kind === 'relation' || r.kind === 'link'
      const [a, b] = [w.ref(`notion:${S(r.a)}`), w.ref(`notion:${S(r.b)}`)]
      // Project → tasks, whichever side the relation was made on.
      if (r.kind === 'relation' && r.ra === 'task' && r.rb === 'project') return w.edge(a, b, 'part_of', S(r.why))
      if (r.kind === 'relation' && r.ra === 'project' && r.rb === 'task') return w.edge(b, a, 'part_of', S(r.why))
      w.edge(a, b, r.kind === 'mention' ? 'mentions' : r.kind === 'link' ? 'references' : 'related_to', S(r.why), { confidence: stated ? 1 : Math.min(0.9, Number(r.strength)), explicit: stated })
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
    // Decisions made in the Intelligence Centre, with the objective they belong to and what came of them.
    type: 'ic_decision',
    rows: (db) => all(db, 'ic_decisions', "SELECT id, question, options, chosen, reason, outcome, goal_id, decided_at FROM ic_decisions WHERE status = 'decided'").map((r) => ({ id: S(r.id), row: r })),
    apply: (w, r) => {
      const chosen = J<{ id: string; name: string }[]>(r.options, []).find((o) => o.id === r.chosen)?.name ?? ''
      const id = w.self({ type: 'decision', name: S(r.question), description: `Chose “${chosen}”. ${S(r.reason)}${r.outcome ? ` Outcome: ${S(r.outcome)}` : ''}`, meta: { kind: 'choice', chosen }, access: 'personal', trust: 'user', confidence: 1, importance: 0.6, validFrom: S(r.decided_at) })
      if (r.goal_id) w.edge(id, w.ref(`goal:${S(r.goal_id)}`), 'about', 'You linked this decision to the goal')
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
  },
  {
    // Hockey Intelligence: only the players the user cares about (watched, followed or scouted) enter the
    // graph, with the user's watchlist notes; the full hockey database stays in Hockey Intelligence.
    type: 'hockey_player',
    rows: (db) =>
      has(db, 'hk_watch_items')
        ? all(
            db,
            'hk_players',
            `SELECT p.id, p.full_name, p.position, p.team, p.is_prospect_of, p.birth_country, p.birth_date, p.draft_year, p.draft_overall, p.draft_team, t.name AS team_name,
              (SELECT group_concat(w.notes, ' | ') FROM hk_watch_items w WHERE w.player_id = p.id AND w.notes != '') AS notes,
              (SELECT group_concat(l.name, ', ') FROM hk_watch_items w JOIN hk_watchlists l ON l.id = w.list_id WHERE w.player_id = p.id) AS lists,
              EXISTS (SELECT 1 FROM hk_follows f WHERE f.kind = 'player' AND f.ref = CAST(p.id AS TEXT)) AS followed
             FROM hk_players p LEFT JOIN hk_teams t ON t.abbrev = coalesce(p.team, p.is_prospect_of)
             WHERE p.id IN (SELECT player_id FROM hk_watch_items WHERE player_id IS NOT NULL UNION SELECT CAST(ref AS INTEGER) FROM hk_follows WHERE kind = 'player' UNION SELECT player_id FROM hk_scout_runs)`
          ).map((r) => ({ id: S(r.id), row: r }))
        : [],
    apply: (w, r) => {
      const role = r.team ? `${S(r.position)} for the ${S(r.team_name || r.team)}` : r.is_prospect_of ? `${S(r.position)}, ${S(r.team_name || r.is_prospect_of)} prospect` : `${S(r.position)}`
      const id = w.self({
        type: 'person',
        name: S(r.full_name),
        description: `Hockey player — ${role}${r.birth_date ? `, born ${S(r.birth_date)}` : ''}${r.birth_country ? ` (${S(r.birth_country)})` : ''}${r.draft_year ? `; drafted ${S(r.draft_year)} #${S(r.draft_overall)} by ${S(r.draft_team)}` : ''}.${r.notes ? ` Your notes: ${S(r.notes)}` : ''}`,
        meta: { kind: 'hockey-player', hockeyId: Number(r.id), team: r.team ?? null },
        trust: 'verified',
        importance: r.lists ? 0.6 : 0.45
      })
      if (r.team_name)
        w.edge(id, w.entity('organization', S(r.team_name), { trust: 'verified', description: 'NHL team' }), r.team ? 'belongs_to' : 'related_to', r.team ? 'On the NHL roster' : 'Organisation holding his rights')
      if (r.lists) w.edge(w.ref('self'), id, 'related_to', `On your hockey watchlist (${S(r.lists)})`)
      else if (r.followed) w.edge(w.ref('self'), id, 'related_to', 'You follow him in Hockey Intelligence')
    }
  },
  {
    // AI scouting evaluations (the lead scout's synthesis), labelled as AI inferences.
    type: 'hockey_scouting',
    rows: (db) =>
      all(
        db,
        'hk_scout_runs',
        "SELECT r.id, r.player_id, r.at, r.summary, p.full_name, l.strengths, l.weaknesses, l.confidence FROM hk_scout_runs r JOIN hk_players p ON p.id = r.player_id LEFT JOIN hk_scout_reports l ON l.run_id = r.id AND l.scout = 'lead' WHERE r.status = 'done' AND r.summary IS NOT NULL"
      ).map((r) => ({ id: S(r.id), row: r })),
    apply: (w, r) => {
      const strip = (x: string) => x.replace(/\s*\[E\d+\]/g, '')
      const id = w.self({
        type: 'research',
        name: `Scouting report: ${S(r.full_name)} (${S(r.at).slice(0, 10)})`,
        description: `${S(r.summary)}\nStrengths: ${J<string[]>(r.strengths, []).map(strip).join('; ') || '—'}\nWeaknesses: ${J<string[]>(r.weaknesses, []).map(strip).join('; ') || '—'}`,
        meta: { kind: 'hockey-scouting', runId: Number(r.id) },
        trust: 'inferred',
        confidence: Math.min(0.9, Number(r.confidence ?? 0.5)),
        importance: 0.45,
        validFrom: S(r.at)
      })
      w.edge(id, w.ref(`hockey_player:${r.player_id}`), 'about', 'AI scouting evaluation (from database evidence)')
      w.edge(id, w.ref('jarvis'), 'created_by', 'JARVIS scouting department')
    }
  },
  {
    // The permanent prediction record, with its outcome once known.
    type: 'hockey_prediction',
    rows: (db) =>
      all(
        db,
        'hk_predictions',
        "SELECT p.id, p.player_id, p.made_at, p.by, p.statement, p.confidence, o.hit, o.actual FROM hk_predictions p LEFT JOIN hk_prediction_outcomes o ON o.prediction_id = p.id WHERE p.by = 'lead'"
      ).map((r) => ({ id: S(r.id), row: r })),
    apply: (w, r) => {
      const outcome = r.hit === null || r.hit === undefined ? 'open' : Number(r.hit) === 1 ? 'came true' : Number(r.hit) === 0 ? 'missed' : 'unverifiable'
      const id = w.self({
        type: 'research',
        name: `Prediction: ${S(r.statement).slice(0, 110)}`,
        description: `${S(r.statement)} (stated confidence ${Math.round(Number(r.confidence) * 100)}%; ${outcome}${r.actual ? `: ${J<{ text?: string }>(r.actual, {}).text ?? ''}` : ''})`,
        meta: { kind: 'hockey-prediction', outcome },
        trust: 'inferred',
        confidence: 0.7,
        importance: 0.35,
        validFrom: S(r.made_at)
      })
      w.edge(id, w.ref(`hockey_player:${r.player_id}`), 'about', 'JARVIS hockey prediction')
    }
  },
  {
    // Sonic Intelligence: compositions (with genre, key, tempo, instruments and their seed) and the sounds the
    // user brought in. The audio files themselves stay in Sonic Intelligence's asset folder.
    type: 'sonic_sound',
    rows: (db) =>
      all(db, 'sonic_assets', "SELECT a.id, a.name, a.kind, a.origin, a.model, a.duration, a.licence, a.created_at, (SELECT summary FROM sonic_analyses x WHERE x.asset_id = a.id ORDER BY x.id DESC LIMIT 1) AS summary FROM sonic_assets a WHERE a.kind IN ('upload', 'recording', 'generated')").map((r) => ({ id: S(r.id), row: r })),
    apply: (w, r) => {
      const lic = J<{ status?: string; terms?: string }>(r.licence, {})
      w.self({
        type: 'document',
        name: `Sound: ${S(r.name)}`,
        description: `${S(r.kind) === 'recording' ? 'Your recording' : S(r.kind) === 'generated' ? `Generated by ${S(r.model)} (ElevenLabs)` : 'A sound you added'} in Sonic Intelligence${r.duration ? `, ${Number(r.duration).toFixed(2)} s` : ''}.${r.summary ? ` Measured: ${S(r.summary)}.` : ''} Rights: ${lic.status ?? 'unknown'}${lic.terms ? ` — ${lic.terms}` : ''}.`,
        meta: { kind: 'sonic-sound', assetId: Number(r.id) },
        trust: S(r.kind) === 'generated' ? 'inferred' : 'user',
        importance: 0.3,
        validFrom: S(r.created_at)
      })
    }
  },
  {
    type: 'sonic_composition',
    rows: (db) =>
      all(db, 'sonic_compositions', 'SELECT c.id, c.title, c.genre, c.seed_kind, c.seed_asset_id, c.doc, c.created_at, c.updated_at, p.title AS project FROM sonic_compositions c JOIN sonic_projects p ON p.id = c.project_id').map((r) => ({ id: S(r.id), row: r })),
    apply: (w, r) => {
      const d = J<{ bpm?: number; key?: { tonic: number; mode: string }; meter?: number[]; tracks?: { name: string }[]; sections?: { name: string }[]; params?: { direction?: string } }>(r.doc, {})
      const NOTES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']
      const key = d.key ? `${NOTES[d.key.tonic]} ${d.key.mode}` : 'unknown key'
      const id = w.self({
        type: 'project',
        name: `Composition: ${S(r.title)}`,
        description: `Original ${S(r.genre)} composition JARVIS made in Sonic Intelligence (project “${S(r.project)}”): ${key}, ${d.bpm ?? '?'} BPM, ${d.meter?.join('/') ?? '4/4'}; form ${(d.sections ?? []).map((s) => s.name).join(' → ')}; tracks ${(d.tracks ?? []).map((t) => t.name).join(', ')}.${d.params?.direction ? ` Brief: “${S(d.params.direction).slice(0, 200)}”.` : ''} Built from ${S(r.seed_kind) === 'text' ? 'a description' : S(r.seed_kind) === 'midi' ? 'a MIDI idea' : 'a sound'}.`,
        meta: { kind: 'sonic-composition', compositionId: Number(r.id), genre: r.genre },
        trust: 'verified',
        importance: 0.45,
        validFrom: S(r.created_at)
      })
      w.edge(id, w.ref('jarvis'), 'created_by', 'Composed by Sonic Intelligence')
      w.edge(id, w.ref('self'), 'belongs_to', 'Your music project')
      if (r.seed_asset_id) w.edge(id, w.ref(`sonic_sound:${r.seed_asset_id}`), 'derived_from', 'Built from this sound')
    }
  },
  {
    // The user's own hockey (team, league, position, style): their preferences and context.
    type: 'hockey_me',
    rows: (db) => all(db, 'hk_me', 'SELECT id, data, updated_at FROM hk_me').map((r) => ({ id: S(r.id), row: r })),
    apply: (w, r) => {
      const d = J<Record<string, string>>(r.data, {})
      const bits = [d.position && `plays ${d.position}`, d.shoots && `shoots ${d.shoots}`, d.team && `for ${d.team}`, d.league && `(${d.league})`, d.style && `— style: ${d.style}`].filter(Boolean).join(' ')
      if (!bits) return
      const id = w.self({ type: 'custom', name: 'Your hockey', description: `You ${bits}.${d.about ? ` ${d.about}` : ''}`, meta: { kind: 'hockey-me' }, trust: 'user', importance: 0.5, validFrom: S(r.updated_at) })
      w.edge(id, w.ref('self'), 'belongs_to', 'Your own hockey profile')
    }
  },
  {
    // Contacts Intelligence: the people you keep in your CRM (personal: never visible to branches that may only see "normal").
    type: 'contact',
    access: 'personal',
    rows: (db) => all(db, 'contacts', 'SELECT id, name, nickname, category, company, title, location, tags, birthday, notes, summary, favorite, created_at FROM contacts').map((r) => ({ id: S(r.id), row: r })),
    apply: (w, r) => {
      const desc = [S(r.title) && S(r.company) ? `${S(r.title)} at ${S(r.company)}` : S(r.title) || S(r.company), S(r.location), S(r.summary) || S(r.notes).slice(0, 600)].filter(Boolean).join(' · ')
      const id = w.self({ type: 'person', name: S(r.name), aliases: [S(r.nickname)].filter(Boolean), description: desc, meta: { category: r.category, birthday: r.birthday || null, favorite: !!r.favorite, contactId: Number(r.id), tags: J<string[]>(r.tags, []) }, trust: 'user', importance: r.favorite ? 0.75 : 0.55, validFrom: S(r.created_at) })
      if (S(r.company)) w.edge(id, w.entity('organization', S(r.company), { trust: 'user' }), 'works_at', S(r.title) ? `${S(r.title)} at ${S(r.company)} (from Contacts)` : `Works at ${S(r.company)} (from Contacts)`)
      if (S(r.location)) w.edge(id, w.entity('location', S(r.location), { trust: 'user' }), 'located_in', `Lives in / based in ${S(r.location)} (from Contacts)`)
      if (S(r.category) && S(r.category) !== 'Other') w.edge(w.ref('self'), id, 'knows', `${S(r.category)} (from Contacts)`)
      for (const t of J<string[]>(r.tags, [])) w.edge(id, w.entity('concept', t, { trust: 'user' }), 'about', `Tagged “${t}” in Contacts`)
    }
  },
  {
    type: 'contact_interaction',
    access: 'personal',
    rows: (db) => all(db, 'contact_interactions', 'SELECT i.id, i.contact_id, i.kind, i.occurred_at, i.summary, c.name FROM contact_interactions i JOIN contacts c ON c.id = i.contact_id').map((r) => ({ id: S(r.id), row: r })),
    apply: (w, r) => {
      const id = w.self({ type: 'event', name: `${S(r.kind)} with ${S(r.name)} — ${S(r.occurred_at).slice(0, 10)}`, description: S(r.summary), meta: { kind: r.kind, contactId: Number(r.contact_id) }, trust: 'user', importance: 0.35, validFrom: S(r.occurred_at) })
      w.edge(id, w.ref(`contact:${r.contact_id}`), 'involves', `${S(r.kind)} logged in Contacts`)
      w.edge(id, w.ref('self'), 'involves', 'You were part of it')
    }
  },
  {
    // Development Centre tasks (Architect → Claude Code → checks → review) in your code projects.
    type: 'dev_task',
    rows: (db) => all(db, 'dev_tasks', 'SELECT t.id, t.objective, t.stage, t.files, t.created_at, p.id AS eng_id FROM dev_tasks t LEFT JOIN eng_projects p ON p.root = t.root').map((r) => ({ id: S(r.id), row: r })),
    apply: (w, r) => {
      const files = J<string[]>(r.files, [])
      const id = w.self({ type: 'task', name: short(S(r.objective)), description: `${S(r.objective)}${files.length ? `\nFiles changed: ${files.slice(0, 20).join(', ')}` : ''}`, meta: { kind: 'engineering task', stage: r.stage, files: files.length }, trust: 'user', importance: r.stage === 'completed' ? 0.35 : 0.55, validFrom: S(r.created_at), validTo: r.stage === 'cancelled' ? S(r.created_at) : null })
      if (r.eng_id) w.edge(id, w.ref(`eng_project:${r.eng_id}`), 'belongs_to', 'Development Centre task in this repository')
    }
  },
  {
    // Exoplanet Research Laboratory: your research reports and missions, linked to the objects they study.
    type: 'lab_report',
    rows: (db) => all(db, 'lab_reports', 'SELECT id, key, title, ai, created_at FROM lab_reports').map((r) => ({ id: S(r.id), row: r })),
    apply: (w, r) => {
      const id = w.self({ type: 'research', name: S(r.title), description: `Exoplanet research report${r.ai ? ' (AI-drafted from cited evidence)' : ''}.`, meta: { kind: 'exoplanet-report', target: r.key }, trust: r.ai ? 'inferred' : 'verified', confidence: r.ai ? 0.8 : 0.95, importance: 0.45, validFrom: S(r.created_at) })
      const obj = S(r.key).split(':').slice(1).join(':')
      if (obj) w.edge(id, w.entity('concept', obj, { trust: 'verified', description: 'Exoplanet or candidate (NASA Exoplanet Archive)' }), 'about', 'Report about this object')
      w.edge(id, w.ref('self'), 'belongs_to', 'Your exoplanet research')
    }
  },
  {
    type: 'lab_mission',
    rows: (db) => all(db, 'lab_missions', "SELECT id, title, objective, findings, finished_at, created_at FROM lab_missions WHERE status = 'done'").map((r) => ({ id: S(r.id), row: r })),
    apply: (w, r) => {
      const findings = J<{ name: string }[]>(r.findings, [])
      const id = w.self({ type: 'research', name: `Mission: ${S(r.title)}`, description: `${S(r.objective)} Top findings: ${findings.slice(0, 8).map((f) => f.name).join(', ')}.`, meta: { kind: 'exoplanet-mission', findings: findings.length }, trust: 'verified', importance: 0.4, validFrom: S(r.created_at) })
      for (const f of findings.slice(0, 5)) w.edge(id, w.entity('concept', f.name, { trust: 'verified', description: 'Exoplanet or candidate (NASA Exoplanet Archive)' }), 'mentions', 'Finding of the mission')
    }
  },
  {
    // Anomaly Detection: investigations worth remembering (medium and above).
    type: 'anomaly_incident',
    rows: (db) => all(db, 'anom_incidents', "SELECT id, uid, title, severity, status, report, opened_at FROM anom_incidents WHERE severity IN ('medium','high','critical') AND status NOT IN ('merged','false_positive')").map((r) => ({ id: S(r.id), row: r })),
    apply: (w, r) => {
      const rep = J<{ what?: string; when?: string }>(r.report, {})
      const id = w.self({ type: 'event', name: S(r.title), description: `Unusual activity (${S(r.severity)}, ${S(r.status)}). ${rep.what ?? ''} ${rep.when ?? ''}`.trim(), meta: { kind: 'anomaly', uid: S(r.uid) }, trust: 'inferred', confidence: 0.7, importance: r.severity === 'medium' ? 0.35 : 0.6, access: 'personal', validFrom: new Date(Number(r.opened_at)).toISOString() })
      w.edge(id, w.ref('self'), 'belongs_to', 'Found by Anomaly Detection on your Mac')
    }
  },
  // Research Workspace. Only what you wrote or accepted: an AI suggestion you have not accepted never gets here.
  {
    type: 'research',
    access: 'normal',
    rows: (db) => all(db, 'res_projects', "SELECT p.*, (SELECT json_group_array(json_object('id', id, 'text', text, 'decided', decided)) FROM res_hypotheses WHERE res_id = p.id) AS hyps, (SELECT json_group_array(json_object('id', id, 'title', title, 'url', url, 'type', type, 'score', score)) FROM (SELECT * FROM res_sources WHERE res_id = p.id ORDER BY score DESC LIMIT 40)) AS sources, (SELECT json_group_array(json_object('h', l.hypothesis_id, 's', f.source_id, 'stance', l.stance, 'text', substr(f.text, 1, 200))) FROM res_links l JOIN res_findings f ON f.id = l.finding_id JOIN res_sources s ON s.id = f.source_id WHERE f.res_id = p.id AND f.accepted = 1 AND l.stance <> 'neutral') AS links FROM res_projects p").map((r) => ({ id: S(r.id), row: r })),
    apply: (w, r) => {
      const id = w.self({ type: 'research', name: S(r.title), description: [S(r.goal), S(r.conclusion) && `Your conclusion: ${S(r.conclusion)}`].filter(Boolean).join(' '), meta: { kind: 'workspace', status: r.status, topic: r.topic, researchId: Number(r.id) }, trust: 'user', importance: r.status === 'active' ? 0.7 : 0.5, validFrom: S(r.created_at) })
      w.edge(id, w.ref('self'), 'belongs_to', 'Your research')
      if (r.project_id) w.edge(id, w.ref(`project:${S(r.project_id)}`), 'part_of', 'You linked this research to the project')
      if (S(r.topic) && S(r.topic) !== 'General') w.edge(id, w.entity('concept', S(r.topic), { trust: 'inferred', confidence: 0.6 }), 'about', 'Topic recognised from the words of the title and goal')
      const h = new Map(J<{ id: number; text: string; decided: string }[]>(r.hyps, []).map((x) => [x.id, w.self({ key: `research:${S(r.id)}:h${x.id}`, type: 'concept', name: x.text.slice(0, 160), description: `Hypothesis in your research “${S(r.title)}”.${x.decided ? ` You marked it ${x.decided}.` : ' Not decided.'}`, meta: { kind: 'hypothesis' }, trust: 'user', importance: 0.5 })] as const))
      for (const n of h.values()) w.edge(n, id, 'part_of', 'A hypothesis in this research')
      const s = new Map(J<{ id: number; title: string; url: string | null; type: string; score: number }[]>(r.sources, []).map((x) => [x.id, w.self({ key: x.url ? `source:${x.url}` : `research:${S(r.id)}:s${x.id}`, type: 'document', name: x.title.slice(0, 200), description: `Source, ${x.type}. Credibility ${x.score} of 100.`, meta: { kind: 'source', url: x.url }, trust: 'user', importance: 0.4 })] as const))
      for (const n of s.values()) w.edge(id, n, 'mentions', 'A source in this research')
      for (const l of J<{ h: number; s: number; stance: string; text: string }[]>(r.links, [])) if (h.has(l.h) && s.has(l.s)) w.edge(s.get(l.s)!, h.get(l.h)!, l.stance, l.text)
    }
  },
  // Cybersecurity Centre. Names, masked hints and links only: no address, password, key or IP of yours.
  {
    type: 'sec_account',
    access: 'personal',
    rows: (db) => all(db, 'sec_accounts', "SELECT provider, MAX(label) AS label, MAX(ident_hint) AS hint, (SELECT group_concat(chk || '=' || ok) FROM sec_checks c JOIN sec_accounts b ON b.id = c.account_id WHERE b.provider = a.provider) AS checks FROM sec_accounts a GROUP BY provider").map((r) => ({ id: S(r.provider), row: r })),
    apply: (w, r) => {
      const id = w.self({ key: `account:svc:${S(r.provider)}`, type: 'custom', name: `${S(r.label)} (account)`.replace('account (account)', 'account'), description: `An online account you asked JARVIS to watch.${/mfa=0/.test(S(r.checks)) ? ' Two-step verification is off.' : ''}`, meta: { kind: 'account', hint: r.hint }, trust: 'user', importance: 0.5 })
      w.edge(id, w.ref('self'), 'belongs_to', 'Your account')
    }
  },
  {
    type: 'sec_device',
    access: 'personal',
    rows: (db) => all(db, 'sec_devices', "SELECT key, kind, name, trust FROM sec_devices WHERE gone_at IS NULL").map((r) => ({ id: S(r.key), row: r })),
    apply: (w, r) => {
      const mac = r.kind === 'computer'
      const id = w.self({ key: mac ? 'device:mac' : `device:${S(r.key)}`, type: 'custom', name: S(r.name), description: mac ? 'This Mac.' : `A ${r.kind === 'session' ? 'browser or app' : 'device'} signed in to your JARVIS account.`, meta: { kind: 'device', trust: r.trust }, trust: 'verified', importance: 0.4 })
      w.edge(id, w.ref('self'), 'belongs_to', mac ? 'Your Mac' : 'Signed in with your account')
      if (!mac) w.edge(id, w.ref('account:svc:jarvis'), 'connected_to', 'Signed in to this account')
    }
  },
  {
    type: 'sec_exposure',
    access: 'personal',
    rows: (db) => all(db, 'sec_exposures', "SELECT id, kind, title, severity, status, json_extract(detail, '$.domain') AS domain, first_seen FROM sec_exposures WHERE status = 'open' AND severity <> 'info'").map((r) => ({ id: S(r.id), row: r })),
    apply: (w, r) => {
      const id = w.self({ type: 'custom', name: S(r.title), description: `An exposed credential (${S(r.severity)}). Still to be dealt with.`, meta: { kind: 'credential' }, trust: 'verified', importance: 0.6, validFrom: new Date(Number(r.first_seen)).toISOString() })
      const p = PROVIDERS.find((x) => x.domains.includes(S(r.domain)))
      if (p && w.s.byKey(`account:svc:${p.id}`)) w.edge(id, w.ref(`account:svc:${p.id}`), 'about', 'The leak came from this company')
      if ((r.kind === 'github' || r.kind === 'flaw') && w.s.byKey('account:svc:github')) w.edge(id, w.ref('account:svc:github'), 'about', 'Reported by GitHub')
      if (r.kind === 'secret') w.edge(id, w.ref('device:mac'), 'connected_to', 'The file is on this Mac')
    }
  },
  {
    type: 'sec_threat',
    access: 'personal',
    rows: (db) => all(db, 'anom_anomalies', "SELECT id, title, severity, status, detector, observed, entities, incident_id, began_at FROM anom_anomalies WHERE category IN ('security','network','file','account') AND severity IN ('medium','high','critical') AND status IN ('open','investigating','confirmed')").map((r) => ({ id: S(r.id), row: r })),
    apply: (w, r) => {
      const st = standing({ detector: S(r.detector), status: S(r.status) })
      const id = w.self({ type: 'event', name: S(r.title), description: `Security finding (${S(r.severity)}). ${STANDING_LABEL[st]}. ${S(r.observed)}`, meta: { kind: 'threat', standing: st }, trust: st === 'suspected' ? 'unverified' : 'verified', confidence: st === 'suspected' ? 0.5 : 0.9, importance: 0.6, validFrom: new Date(Number(r.began_at)).toISOString() })
      const inc = r.incident_id ? `anomaly_incident:${S(r.incident_id)}` : null
      if (inc && w.s.byKey(inc)) w.edge(id, w.ref(inc), 'part_of', 'Part of this investigation')
      for (const e of J<{ type: string; id: string; label: string }[]>(r.entities, [])) {
        const k = e.type === 'account' ? (e.id === 'mac' ? 'device:mac' : `account:${e.id}`) : null
        if (k && w.s.byKey(k)) w.edge(id, w.ref(k), 'about', `The finding is about ${e.label}`)
        else if (e.type === 'app') w.edge(id, w.entity('software', e.label, { trust: 'verified' }), 'about', 'The finding is about this app')
        else if (e.type === 'connection') w.edge(id, w.entity('custom', e.label, { trust: 'verified', key: `ip:${e.id}`, meta: { kind: 'ip address' } }), 'about', 'The finding is about this address')
      }
    }
  },
  {
    // World Simulator: saved what-if scenarios (hypothetical model projections, labelled as such).
    type: 'wsim_scenario',
    rows: (db) => all(db, 'wsim_scenarios', 'SELECT id, name, spec, summary, created_at FROM wsim_scenarios').map((r) => ({ id: S(r.id), row: r })),
    apply: (w, r) => {
      const spec = J<{ focus?: string[] }>(r.spec, {})
      const id = w.self({ type: 'research', name: `Scenario: ${S(r.name)}`, description: `Hypothetical simulation (model projection, not a forecast). ${S(r.summary)}`, meta: { kind: 'world-scenario', countries: spec.focus ?? [] }, trust: 'inferred', confidence: 0.6, importance: 0.4, validFrom: S(r.created_at) })
      w.edge(id, w.ref('self'), 'belongs_to', 'Your World Simulator scenario')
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
