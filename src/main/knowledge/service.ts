// Knowledge Graph 2.0 — the engines on top of the store:
//   ingestion (structural, then AI extraction) · on-device embeddings and similarity relationships ·
//   contextual retrieval for any branch (permission-filtered) · discovery (hidden links, patterns,
//   contradictions, gaps, duplicates, stale work, reusable knowledge) · a retrieval-quality metric ·
//   a maintenance pass that runs them in order and is safe to repeat.
// The graph only ever creates and expires; deleting a source, changing a decision or exporting is done
// by the user (or with their approval), never by maintenance.
import type { Access, ContextFact, Discovery, KNode, KStatus, Trust } from '@shared/knowledge'
import { EDGE_LABEL, TRUST_LABEL, mayAccess, normName, relevance, stricter } from '@shared/knowledge'
import { extractPass } from './extract'
import { hashOf, ingestAll, SourceWriter, type IngestResult } from './ingest'
import { KnowledgeStore } from './store'

export interface EmbedderLike {
  embed: (texts: string[]) => Promise<Float32Array[]>
  embedQuery: (texts: string[]) => Promise<Float32Array[]>
}

export interface KnowledgeDeps {
  store: KnowledgeStore
  embedder: () => Promise<EmbedderLike | null>
  complete: (p: { system: string; prompt: string; maxTokens?: number }) => Promise<string>
  aiReady: () => boolean
  log: (m: string, e?: unknown) => void
  /** AI extraction calls allowed per maintenance run (cost control). */
  extractBudget?: () => number
}

export const SIMILAR_MIN = 0.62
const SIMILAR_PER_NODE = 3
const SIMILAR_TYPES = ['memory', 'decision', 'conversation', 'note', 'research', 'video', 'document', 'goal', 'project', 'task', 'software', 'concept']
const toBlob = (v: Float32Array): Buffer => Buffer.from(v.buffer, v.byteOffset, v.byteLength)
const fromBlob = (b: Buffer | null): Float32Array | null => (b && b.byteLength % 4 === 0 && b.byteLength > 0 ? new Float32Array(new Uint8Array(b).buffer) : null)
const dot = (a: Float32Array, b: Float32Array): number => {
  let s = 0
  for (let i = 0; i < a.length; i++) s += a[i] * b[i]
  return s
}
const DAY = 86400000

export interface MaintenanceReport {
  ingest: IngestResult
  extract: { items: number; entities: number; relations: number; calls: number; errors: string[] } | null
  embedded: number
  similar: number
  discoveries: number
  retrieval: { graph: number; baseline: number; queries: number } | null
  errors: string[]
  ms: number
}

export class KnowledgeService {
  readonly store: KnowledgeStore
  private vectors: { at: string; rows: { id: number; v: Float32Array; access: Access; type: string }[] } | null = null
  private running: Promise<MaintenanceReport> | null = null

  constructor(private d: KnowledgeDeps) {
    this.store = d.store
  }

  // ---------------------------------------------------------------- embeddings
  /** Embed nodes whose text changed (on this Mac; nothing leaves it). */
  async embedPending(max = 3000): Promise<number> {
    const m = await this.d.embedder()
    if (!m) return 0
    const rows = this.store.db.prepare("SELECT id, type, name, description, embedded_text_hash FROM kg_nodes WHERE valid_to IS NULL AND access != 'secret' AND json_extract(meta, '$.mergedInto') IS NULL").all() as { id: number; type: string; name: string; description: string; embedded_text_hash: string | null }[]
    const todo = rows.map((r) => ({ id: r.id, text: `${r.name}. ${r.description}`.slice(0, 1200), old: r.embedded_text_hash })).map((r) => ({ ...r, hash: hashOf(r.text) })).filter((r) => r.hash !== r.old).slice(0, max)
    for (let i = 0; i < todo.length; i += 64) {
      const b = todo.slice(i, i + 64)
      const v = await m.embed(b.map((x) => x.text))
      this.store.db.transaction(() => b.forEach((x, j) => this.store.setEmbedding(x.id, toBlob(v[j]), x.hash)))()
    }
    if (todo.length) this.vectors = null
    return todo.length
  }

  private loadVectors(): { id: number; v: Float32Array; access: Access; type: string }[] {
    const stamp = (this.store.db.prepare('SELECT max(updated_at) AS u, count(embedding) AS n FROM kg_nodes').get() as { u: string; n: number })
    const at = `${stamp.u}|${stamp.n}`
    if (this.vectors?.at === at) return this.vectors.rows
    const rows = (this.store.db.prepare("SELECT id, embedding, access, type FROM kg_nodes WHERE embedding IS NOT NULL AND valid_to IS NULL AND json_extract(meta, '$.mergedInto') IS NULL").all() as { id: number; embedding: Buffer; access: Access; type: string }[]).map((r) => ({ id: r.id, v: fromBlob(r.embedding)!, access: r.access, type: r.type })).filter((r) => r.v)
    this.vectors = { at, rows }
    return rows
  }

  /**
   * "Similar meaning" relationships between records (top few per node above a threshold). Recomputed as
   * a whole; pairs that fall below the threshold expire. Access is the stricter of the two ends.
   */
  similarity(): number {
    const rows = this.loadVectors().filter((r) => SIMILAR_TYPES.includes(r.type)).slice(0, 4000)
    const w = new SourceWriter(this.store, 'similarity', 'all')
    let n = 0
    this.store.db.transaction(() => {
      for (let i = 0; i < rows.length; i++) {
        const best: { j: number; s: number }[] = []
        for (let j = 0; j < rows.length; j++) {
          if (i === j) continue
          const s = dot(rows[i].v, rows[j].v)
          if (s >= SIMILAR_MIN) best.push({ j, s })
        }
        best.sort((a, b) => b.s - a.s)
        for (const b of best.slice(0, SIMILAR_PER_NODE)) {
          const [a, c] = rows[i].id < rows[b.j].id ? [rows[i], rows[b.j]] : [rows[b.j], rows[i]]
          w.edge(a.id, c.id, 'related_to', `Similar meaning (on-device embedding similarity ${b.s.toFixed(2)})`, { confidence: Math.min(0.85, b.s), explicit: false, strength: b.s, access: stricter(a.access, c.access) })
          n++
        }
      }
      w.finish()
    })()
    return n
  }

  // ---------------------------------------------------------------- retrieval
  /**
   * The knowledge most relevant to a question, for one branch. Direct matches (meaning, or an entity
   * named in the question) plus what they are connected to, scored by similarity, connection strength,
   * recency, importance and trust. Only knowledge this branch may see is ever returned — including
   * anything reached through a relationship.
   */
  async context(query: string, branch: string, o: { limit?: number; excludeSourceTypes?: string[]; expand?: boolean; excludeIds?: number[]; access?: Access[] } = {}): Promise<ContextFact[]> {
    const limit = o.limit ?? 8
    const seeds = new Map<number, { score: number; via: string }>()
    const m = query.trim() ? await this.d.embedder() : null
    if (m) {
      const q = (await m.embedQuery([query.slice(0, 1000)]))[0]
      const scored = this.loadVectors()
        .filter((r) => mayAccess(branch, r.access) && !o.excludeIds?.includes(r.id))
        .map((r) => ({ id: r.id, s: dot(q, r.v) }))
        .filter((r) => r.s >= 0.3)
        .sort((a, b) => b.s - a.s)
        .slice(0, 12)
      for (const r of scored) seeds.set(r.id, { score: r.s, via: 'similar meaning' })
    }
    // Entities named in the question (exact alias match) are strong seeds even without embeddings.
    const nq = ` ${normName(query)} `
    const named = this.store.db.prepare("SELECT DISTINCT node_id FROM kg_aliases WHERE length(alias) >= 4 AND instr(?, ' ' || alias || ' ') > 0 LIMIT 20").all(nq) as { node_id: number }[]
    for (const r of named) if (!o.excludeIds?.includes(r.node_id)) seeds.set(r.node_id, { score: Math.max(seeds.get(r.node_id)?.score ?? 0, 0.75), via: 'named in your question' })

    const now = Date.now()
    const out = new Map<number, ContextFact>()
    const add = (n: KNode | null, sim: number, edgeWeight: number, via: string): void => {
      if (!n || !mayAccess(branch, n.access) || n.meta.mergedInto || o.excludeSourceTypes?.includes(n.sourceType) || o.excludeIds?.includes(n.id) || (o.access && !o.access.includes(n.access))) return
      const score = relevance({ similarity: sim, edgeWeight, ageDays: (now - Date.parse(n.updatedAt)) / DAY, importance: n.importance, trust: n.trust, expired: !!n.validTo })
      const prev = out.get(n.id)
      if (!prev || prev.score < score) out.set(n.id, { node: { id: n.id, type: n.type, name: n.name, description: n.description.slice(0, 400), trust: n.trust, confidence: n.confidence, sourceType: n.sourceType, sourceId: n.sourceId, validTo: n.validTo, access: n.access }, score, via })
    }
    for (const [id, s] of seeds) {
      const n = this.store.node(id)
      add(n, s.score, 1, s.via)
      if (o.expand === false || !n) continue
      for (const e of this.store.edgesOf(id, branch)) {
        if (e.validTo) continue
        const other = this.store.node(e.src === id ? e.dst : e.src)
        if (!other || other.type === 'person' && other.key === 'self') continue
        add(other, s.score * 0.8, e.confidence * e.strength, `${EDGE_LABEL[e.type] ?? e.type} “${n.name.slice(0, 60)}”`)
      }
    }
    return [...out.values()].sort((a, b) => b.score - a.score).slice(0, limit)
  }

  /**
   * Lines for the assistant's turn context. Memories are recalled separately, so they are skipped here;
   * finance and mail knowledge is never added automatically (it is retrieved through their own tools).
   */
  async promptLines(query: string, branch = 'brain', max = 5): Promise<string[]> {
    if (!this.store.counts().nodes) return []
    // Only what both the automatic-context rule (normal, personal) and the asking branch allow.
    const access = (['normal', 'personal'] as Access[]).filter((a) => mayAccess(branch, a))
    const facts = (await this.context(query, branch, { limit: max * 3, excludeSourceTypes: ['memory', 'system'], access })).filter((f) => f.score >= 0.32)
    const plain = (t: string): string => t.replace(/[*_`#>]+/g, '').replace(/\s+/g, ' ').trim()
    const lines = facts.map((f) => {
      const d = plain(f.node.description)
      const desc = d && d !== f.node.name ? ` — ${d.slice(0, 160)}${d.length > 160 ? '…' : ''}` : ''
      return `[${f.node.type} · ${TRUST_LABEL[f.node.trust]}${f.node.validTo ? ' · no longer current' : ''}] ${plain(f.node.name)}${desc} (${f.via})`
    })
    return [...new Set(lines)].slice(0, max)
  }

  // ---------------------------------------------------------------- discovery
  /** Run every discovery rule. Each finding has a stable key, so repeats are not re-reported. */
  discover(): number {
    const s = this.store
    const db = s.db
    let n = 0
    const add = (d: Omit<Discovery, 'id' | 'at' | 'status'>, key: string): void => {
      const acc = d.nodeIds.map((id) => s.node(id)?.access ?? 'normal').reduce<Access>((a, b) => stricter(a, b), 'normal')
      if (s.addDiscovery(d, key, acc)) n++
    }
    const name = (id: number): string => s.node(id)?.name ?? `#${id}`
    const cur = "valid_to IS NULL AND json_extract(meta, '$.mergedInto') IS NULL"

    // Contradictions: records flagged as conflicting that are both still current.
    for (const e of db.prepare(`SELECT e.id, e.src, e.dst FROM kg_edges e JOIN kg_nodes a ON a.id = e.src JOIN kg_nodes b ON b.id = e.dst WHERE e.type = 'contradicts' AND e.valid_to IS NULL AND a.valid_to IS NULL AND b.valid_to IS NULL`).all() as { id: number; src: number; dst: number }[])
      add({ kind: 'contradiction', title: `Conflicting: “${name(e.src).slice(0, 60)}” vs “${name(e.dst).slice(0, 60)}”`, why: 'Both are still marked current but were flagged as conflicting. Confirm which one is true; the other can be replaced (its history is kept).', evidence: [name(e.src), name(e.dst)], nodeIds: [e.src, e.dst], confidence: 0.8 }, `contradiction:${Math.min(e.src, e.dst)}:${Math.max(e.src, e.dst)}`)

    // Gaps: active goals with nothing linked that moves them forward; active projects with no tasks or notes.
    for (const g of db.prepare(`SELECT id, name FROM kg_nodes WHERE type = 'goal' AND ${cur} AND json_extract(meta, '$.kind') IS NOT 'milestone' AND json_extract(meta, '$.status') IN ('active','at_risk','not_started')`).all() as { id: number; name: string }[]) {
      const linked = (db.prepare("SELECT count(*) AS n FROM kg_edges e JOIN kg_nodes x ON x.id = e.src WHERE e.dst = ? AND e.valid_to IS NULL AND e.type IN ('supports','part_of') AND x.type IN ('task','goal','custom')").get(g.id) as { n: number }).n
      if (!linked) add({ kind: 'gap', title: `No plan yet for the goal “${g.name}”`, why: 'This active goal has no tasks, milestones, habits or sub-goals linked to it, so nothing tracks progress toward it.', evidence: [g.name], nodeIds: [g.id], confidence: 0.9 }, `gap:goal:${g.id}`)
    }
    for (const p of db.prepare(`SELECT id, name FROM kg_nodes WHERE type = 'project' AND ${cur} AND json_extract(meta, '$.status') = 'active'`).all() as { id: number; name: string }[]) {
      const linked = (db.prepare("SELECT count(*) AS n FROM kg_edges e JOIN kg_nodes x ON x.id = e.src WHERE e.dst = ? AND e.valid_to IS NULL AND x.type IN ('task','note')").get(p.id) as { n: number }).n
      if (!linked) add({ kind: 'gap', title: `Project “${p.name}” has no tasks or notes`, why: 'An active project with nothing attached to it: add the next action, or archive it.', evidence: [p.name], nodeIds: [p.id], confidence: 0.85 }, `gap:project:${p.id}`)
    }

    // Stale work: active goals/projects where nothing connected has changed for 30 days.
    const cutoff = new Date(Date.now() - 30 * DAY).toISOString()
    for (const g of db.prepare(`SELECT id, name, type, updated_at FROM kg_nodes WHERE type IN ('goal','project') AND ${cur} AND json_extract(meta, '$.status') IN ('active','at_risk') AND updated_at < ?`).all(cutoff) as { id: number; name: string; type: string; updated_at: string }[]) {
      const recent = (db.prepare('SELECT max(x.updated_at) AS u FROM kg_edges e JOIN kg_nodes x ON x.id = CASE WHEN e.src = ? THEN e.dst ELSE e.src END WHERE (e.src = ? OR e.dst = ?) AND e.valid_to IS NULL').get(g.id, g.id, g.id) as { u: string | null }).u
      if (!recent || recent < cutoff) add({ kind: 'stale', title: `No activity on the ${g.type} “${g.name}” for 30+ days`, why: `Neither it nor anything linked to it has changed since ${g.updated_at.slice(0, 10)}.`, evidence: [g.name], nodeIds: [g.id], confidence: 0.75 }, `stale:${g.id}:${g.updated_at.slice(0, 7)}`)
    }

    // Hidden relationships: strong similarity across different areas (e.g. a video ↔ a goal).
    for (const e of db.prepare(`SELECT e.src, e.dst, e.strength, a.type AS at, b.type AS bt FROM kg_edges e JOIN kg_nodes a ON a.id = e.src JOIN kg_nodes b ON b.id = e.dst WHERE e.type = 'related_to' AND e.explicit = 0 AND e.valid_to IS NULL AND e.strength >= 0.68 AND a.source_type != b.source_type AND a.type != b.type AND a.type IN ('video','research','note','memory','conversation','document') AND b.type IN ('goal','project','task','decision','software')`).all() as { src: number; dst: number; strength: number; at: string; bt: string }[])
      add({ kind: 'relationship', title: `“${name(e.src).slice(0, 60)}” may help with “${name(e.dst).slice(0, 60)}”`, why: `This ${e.at} and this ${e.bt} are about closely related things (on-device similarity ${e.strength.toFixed(2)}) but nothing links them yet. Accept to link them.`, evidence: [name(e.src), name(e.dst)], nodeIds: [e.src, e.dst], confidence: Math.min(0.85, e.strength) }, `rel:${e.src}:${e.dst}`)

    // Patterns: a topic that keeps coming back across several records and areas.
    for (const c of db.prepare(`SELECT x.id, x.name, count(DISTINCT e.src) AS n, count(DISTINCT s.type) AS kinds, min(s.created_at) AS first, max(s.created_at) AS last FROM kg_nodes x JOIN kg_edges e ON e.dst = x.id AND e.valid_to IS NULL AND e.type IN ('mentions','about') JOIN kg_nodes s ON s.id = e.src AND s.valid_to IS NULL WHERE x.type IN ('concept','technology','person','organization') AND x.valid_to IS NULL GROUP BY x.id HAVING n >= 3`).all() as { id: number; name: string; n: number; kinds: number; first: string; last: string }[]) {
      const spanDays = (Date.parse(c.last) - Date.parse(c.first)) / DAY
      if (c.kinds < 2 && spanDays < 7) continue
      add({ kind: 'pattern', title: `Recurring theme: ${c.name}`, why: `Comes up in ${c.n} records${c.kinds > 1 ? ` of ${c.kinds} different kinds` : ''} between ${c.first.slice(0, 10)} and ${c.last.slice(0, 10)}.`, evidence: (db.prepare("SELECT s.name FROM kg_edges e JOIN kg_nodes s ON s.id = e.src WHERE e.dst = ? AND e.valid_to IS NULL AND e.type IN ('mentions','about') LIMIT 6").all(c.id) as { name: string }[]).map((r) => r.name), nodeIds: [c.id], confidence: Math.min(0.9, 0.5 + c.n * 0.05) }, `pattern:${c.id}:${Math.floor(c.n / 3)}`)
    }

    // Reusable knowledge: a technology or concept used by two or more projects/codebases.
    for (const t of db.prepare(`SELECT x.id, x.name, group_concat(DISTINCT p.name) AS users, count(DISTINCT p.id) AS n FROM kg_nodes x JOIN kg_edges e ON e.dst = x.id AND e.valid_to IS NULL JOIN kg_nodes p ON p.id = e.src AND p.type IN ('project','software') AND p.valid_to IS NULL WHERE x.type IN ('technology','concept') GROUP BY x.id HAVING n >= 2`).all() as { id: number; name: string; users: string; n: number }[])
      add({ kind: 'reusable', title: `${t.name} is shared by ${t.n} projects`, why: `Used by: ${t.users}. Lessons, code or decisions about it in one can likely be reused in the others.`, evidence: t.users.split(','), nodeIds: [t.id], confidence: 0.7 }, `reuse:${t.id}:${t.n}`)

    // Duplicates: two current entities of the same type with the same normalised name, or near-identical meaning.
    for (const d of db.prepare(`SELECT a.node_id AS a, b.node_id AS b, a.alias FROM kg_aliases a JOIN kg_aliases b ON a.alias = b.alias AND a.node_id < b.node_id JOIN kg_nodes x ON x.id = a.node_id JOIN kg_nodes y ON y.id = b.node_id WHERE x.type = y.type AND x.type IN ('concept','technology','person','organization','location') AND x.valid_to IS NULL AND y.valid_to IS NULL LIMIT 200`).all() as { a: number; b: number; alias: string }[])
      add({ kind: 'duplicate', title: `Possible duplicate: “${name(d.a)}” and “${name(d.b)}”`, why: `Both are known as “${d.alias}”. Accept to merge them (reversible: the merge can be undone from the node's history).`, evidence: [name(d.a), name(d.b)], nodeIds: [d.a, d.b], confidence: 0.8 }, `dup:${d.a}:${d.b}`)
    const vec = this.loadVectors().filter((r) => ['concept', 'technology', 'person', 'organization'].includes(r.type))
    for (let i = 0; i < vec.length && i < 2000; i++)
      for (let j = i + 1; j < vec.length && j < 2000; j++) {
        if (vec[i].type !== vec[j].type) continue
        const sim = dot(vec[i].v, vec[j].v)
        if (sim >= 0.93) add({ kind: 'duplicate', title: `Possible duplicate: “${name(vec[i].id)}” and “${name(vec[j].id)}”`, why: `Near-identical meaning (similarity ${sim.toFixed(2)}). Accept to merge them (reversible).`, evidence: [name(vec[i].id), name(vec[j].id)], nodeIds: [vec[i].id, vec[j].id], confidence: Math.min(0.85, sim - 0.1) }, `dup:${Math.min(vec[i].id, vec[j].id)}:${Math.max(vec[i].id, vec[j].id)}`)
      }
    return n
  }

  /** Accept or dismiss a discovery. Accepting a link creates it as confirmed by you; a duplicate is merged (reversibly). */
  resolveDiscovery(id: number, accept: boolean): { ok: boolean; message: string } {
    const d = this.store.discoveries({ branch: 'memory', status: 'all', limit: 100000 }).find((x) => x.id === id)
    if (!d) return { ok: false, message: 'Discovery not found.' }
    if (!accept) {
      this.store.setDiscovery(id, 'dismissed')
      return { ok: true, message: 'Dismissed.' }
    }
    if (d.kind === 'relationship' && d.nodeIds.length === 2) {
      const [a, b] = d.nodeIds.map((x) => this.store.node(x))
      this.store.upsertEdge({ src: d.nodeIds[0], dst: d.nodeIds[1], type: 'related_to', confidence: 1, explicit: true, access: stricter(a?.access ?? 'normal', b?.access ?? 'normal'), source: { type: 'user', id: `discovery:${id}`, evidence: 'You confirmed this connection' } }, 'user')
    } else if (d.kind === 'duplicate' && d.nodeIds.length === 2) {
      const [a, b] = d.nodeIds.map((x) => this.store.node(x)!)
      if (a && b) {
        // Keep the better-connected one (ties: the older one).
        const deg = (x: KNode): number => this.store.edgesOf(x.id).length
        const [keep, drop] = deg(a) > deg(b) || (deg(a) === deg(b) && a.id < b.id) ? [a, b] : [b, a]
        this.store.merge(keep.id, drop.id, 'user', `Merged from discovery #${id}`)
      }
    }
    this.store.setDiscovery(id, 'accepted')
    return { ok: true, message: d.kind === 'duplicate' ? 'Merged (undo from the node’s history).' : d.kind === 'relationship' ? 'Linked.' : 'Marked as handled.' }
  }

  // ---------------------------------------------------------------- trust (the user confirms or rejects)
  confirmNode(id: number): boolean {
    const n = this.store.node(id)
    if (!n) return false
    this.store.upsertNode({ ...n, meta: n.meta, trust: 'user', confidence: 1, aliases: [] }, 'user', 'You confirmed this')
    return true
  }
  /** Reject an AI inference: it expires (kept in history), it is not deleted. Your own records can't be rejected here. */
  rejectNode(id: number): { ok: boolean; message: string } {
    const n = this.store.node(id)
    if (!n) return { ok: false, message: 'Not found.' }
    if (n.trust === 'user') return { ok: false, message: 'This comes from your own records — change or delete it where it lives (e.g. Memory, Tasks).' }
    this.store.expireNode(id, this.store.now(), 'user', 'You marked this as wrong')
    return { ok: true, message: 'Marked as wrong (kept in history).' }
  }
  rejectEdge(id: number): { ok: boolean; message: string } {
    const e = this.store.db.prepare('SELECT explicit FROM kg_edges WHERE id = ?').get(id) as { explicit: number } | undefined
    if (!e) return { ok: false, message: 'Not found.' }
    if (e.explicit) return { ok: false, message: 'This link comes from your own records — change it where it lives.' }
    this.store.expireEdge(id, this.store.now(), 'user', 'You marked this connection as wrong')
    return { ok: true, message: 'Connection marked as wrong (kept in history).' }
  }
  link(src: number, dst: number, type: string, note: string): { ok: boolean; message: string } {
    const a = this.store.node(src)
    const b = this.store.node(dst)
    if (!a || !b) return { ok: false, message: 'Node not found.' }
    this.store.upsertEdge({ src, dst, type, confidence: 1, explicit: true, access: stricter(a.access, b.access), source: { type: 'user', id: null, evidence: note || 'Linked by you' } }, 'user')
    return { ok: true, message: `Linked “${a.name}” ${EDGE_LABEL[type] ?? type} “${b.name}”.` }
  }

  // ---------------------------------------------------------------- evaluation
  /**
   * Retrieval quality on your own graph: for records with explicit links, ask with the record's own text
   * and check whether one of its linked records comes back in the top 5. Measured with the graph
   * (similarity + relationships) and without it (similarity only), so the graph's contribution is visible.
   */
  async evaluate(sample = 40): Promise<{ graph: number; baseline: number; queries: number } | null> {
    if (!(await this.d.embedder())) return null
    const qs = this.store.db.prepare("SELECT n.id, n.description FROM kg_nodes n WHERE n.type IN ('memory','decision','note','task') AND n.valid_to IS NULL AND length(n.description) > 20 AND EXISTS (SELECT 1 FROM kg_edges e WHERE (e.src = n.id OR e.dst = n.id) AND e.explicit = 1 AND e.valid_to IS NULL AND e.type != 'belongs_to' AND e.type != 'about') ORDER BY n.id DESC LIMIT ?").all(sample) as { id: number; description: string }[]
    if (!qs.length) return null
    let g = 0
    let b = 0
    for (const q of qs) {
      const truth = new Set(this.store.edgesOf(q.id, 'memory').filter((e) => e.explicit && !e.validTo && e.type !== 'belongs_to' && e.type !== 'about').map((e) => (e.src === q.id ? e.dst : e.src)))
      // The record itself is hidden, so its links can only be found through other records.
      const top = async (expand: boolean): Promise<number[]> => (await this.context(q.description, 'memory', { limit: 5, expand, excludeIds: [q.id] })).map((f) => f.node.id)
      if ((await top(true)).some((id) => truth.has(id))) g++
      if ((await top(false)).some((id) => truth.has(id))) b++
    }
    const r = { graph: g / qs.length, baseline: b / qs.length, queries: qs.length }
    this.store.setKv('retrievalAt5', String(r.graph))
    this.store.setKv('retrievalEval', JSON.stringify({ ...r, at: this.store.now() }))
    return r
  }

  // ---------------------------------------------------------------- maintenance
  /** The whole pass, in order. Safe to repeat; concurrent calls share one run. */
  maintain(o: { extract?: boolean; signal?: AbortSignal } = {}): Promise<MaintenanceReport> {
    this.running ??= this.runMaintenance(o).finally(() => (this.running = null))
    return this.running
  }
  private async runMaintenance(o: { extract?: boolean; signal?: AbortSignal }): Promise<MaintenanceReport> {
    const t0 = Date.now()
    const errors: string[] = []
    const ingest = ingestAll(this.store)
    errors.push(...ingest.errors)
    let extract: MaintenanceReport['extract'] = null
    const budget = this.d.extractBudget?.() ?? 4
    if (o.extract !== false && budget > 0 && this.d.aiReady() && !o.signal?.aborted) {
      try {
        extract = await extractPass(this.store, this.d.complete, budget)
        errors.push(...extract.errors.map((e) => `extract: ${e}`))
      } catch (e) {
        errors.push(`extract: ${(e as Error).message}`)
      }
    }
    let embedded = 0
    let similar = 0
    try {
      embedded = await this.embedPending()
      if (embedded || !this.store.kv('similarityAt')) {
        similar = this.similarity()
        this.store.setKv('similarityAt', this.store.now())
      }
    } catch (e) {
      errors.push(`embeddings: ${(e as Error).message}`)
    }
    let discoveries = 0
    try {
      discoveries = this.discover()
    } catch (e) {
      errors.push(`discovery: ${(e as Error).message}`)
    }
    let retrieval: MaintenanceReport['retrieval'] = null
    try {
      const last = this.store.kv('retrievalEvalAt')
      // Daily, after big changes, or until there is enough linked data to measure at all.
      if (!last || Date.now() - Date.parse(last) > DAY || embedded > 20 || this.store.kv('retrievalAt5') === null) {
        retrieval = await this.evaluate()
        if (retrieval) this.store.setKv('retrievalEvalAt', this.store.now())
      }
    } catch (e) {
      errors.push(`evaluation: ${(e as Error).message}`)
    }
    this.store.setKv('lastMaintenance', this.store.now())
    this.store.setKv('lastMaintenanceErrors', JSON.stringify(errors.slice(0, 20)))
    if (errors.length) this.d.log(`knowledge maintenance: ${errors.length} issue(s): ${errors.slice(0, 3).join(' · ')}`)
    return { ingest, extract, embedded, similar, discoveries, retrieval, errors, ms: Date.now() - t0 }
  }

  async status(): Promise<KStatus & { errors: string[]; pendingExtraction: number; retrievalBaseline: number | null }> {
    const base = this.store.status()
    const ev = JSON.parse(this.store.kv('retrievalEval') ?? 'null') as { baseline: number } | null
    const pendingExtraction = (this.store.db.prepare("SELECT count(*) AS n FROM kg_nodes n WHERE n.valid_to IS NULL AND n.type IN ('memory','decision','conversation','note','research','video','document') AND n.access IN ('normal','personal') AND n.source_type NOT IN ('entity', 'science') AND NOT EXISTS (SELECT 1 FROM kg_ingest i WHERE i.source_type = 'node' AND i.source_id = CAST(n.id AS TEXT) AND i.stage = 'extract')").get() as { n: number }).n
    return { ...base, pendingSources: pendingExtraction, semantic: !!(await this.d.embedder()), errors: JSON.parse(this.store.kv('lastMaintenanceErrors') ?? '[]') as string[], pendingExtraction, retrievalBaseline: ev?.baseline ?? null }
  }

  trustOf(t: Trust): string {
    return TRUST_LABEL[t]
  }
}
