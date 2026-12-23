// Knowledge Graph 2.1 — curation, time travel, analytics and integrity, on the same store and append-only
// history as everything else (nothing here deletes: removing a node expires it; merges are reversible).
//  • Curation: create your own entities (any type, custom types allowed), edit names/descriptions/tags,
//    merge two nodes you know are the same, retire a node. All recorded in history with you as the actor.
//  • Time travel: what a node looked like and what it was connected to on a past date, and everything
//    that changed since a date — reconstructed from kg_history and validity periods.
//  • Analytics: distribution, most connected, growth by week, recent knowledge and connections.
//  • Integrity: finds and (with your approval) repairs inconsistencies such as current relationships that
//    point at expired or merged nodes.
import { randomUUID } from 'node:crypto'
import { CUSTOM_REL, CUSTOM_TYPE, NODE_TYPES, normName, relLabel, type KAnalytics, type KAsOf, type KChange, type KIntegrity, type KNode } from '@shared/knowledge'
import type { KnowledgeStore } from './store'

const J = <T,>(s: unknown, fb: T): T => {
  try {
    return typeof s === 'string' && s ? (JSON.parse(s) as T) : fb
  } catch {
    return fb
  }
}

export function validType(t: string): string {
  const x = t.trim().toLowerCase()
  if ((NODE_TYPES as readonly string[]).includes(x) || CUSTOM_TYPE.test(x)) return x
  throw new Error('Use a known type or a short lower-case name for your own type.')
}
export function validRelation(t: string): string {
  const x = t.trim().toLowerCase().replace(/[\s-]+/g, '_')
  if (!CUSTOM_REL.test(x)) throw new Error('Relationship types are short lower_snake_case names (e.g. works_at, mentors).')
  return x
}
const cleanTags = (tags: string[] | undefined): string[] => [...new Set((tags ?? []).map((t) => t.trim().toLowerCase().slice(0, 40)).filter(Boolean))].slice(0, 30)

export class Curator {
  constructor(private s: KnowledgeStore) {}

  // ---------------------------------------------------------------- curation (actor: user)
  create(o: { type: string; name: string; description?: string; tags?: string[]; meta?: Record<string, unknown> }): KNode {
    const name = o.name.trim()
    if (name.length < 2) throw new Error('Give it a name.')
    const type = validType(o.type)
    // Duplicate guard: an existing current node of the same type with the same name.
    const same = this.s.byAlias(name, type).find((n) => !n.validTo)
    if (same) throw new Error(`“${same.name}” already exists (#${same.id}). Open it instead, or merge later.`)
    const r = this.s.upsertNode({ key: `user:${randomUUID()}`, type, name, description: o.description ?? '', meta: { ...(o.meta ?? {}), tags: cleanTags(o.tags), createdBy: 'you' }, sourceType: 'user', sourceId: null, trust: 'user', confidence: 1, importance: 0.6, access: 'normal', validFrom: this.s.now() }, 'user', 'Created by you')
    return this.s.node(r.id)!
  }

  update(id: number, patch: { name?: string; description?: string; tags?: string[]; type?: string }): KNode {
    const n = this.s.node(id)
    if (!n) throw new Error('That node no longer exists.')
    if (n.meta.mergedInto) throw new Error('That node was merged into another; edit that one.')
    const meta = { ...n.meta, ...(patch.tags ? { tags: cleanTags(patch.tags) } : {}) }
    this.s.upsertNode({ key: n.key, type: patch.type ? validType(patch.type) : n.type, name: patch.name?.trim() || n.name, description: patch.description ?? n.description, meta, sourceType: n.sourceType, sourceId: n.sourceId, trust: n.sourceType === 'user' || n.sourceType === 'entity' ? 'user' : n.trust, confidence: n.confidence, importance: n.importance, access: n.access, validFrom: n.validFrom, validTo: n.validTo, aliases: patch.name ? [n.name] : [] }, 'user', 'Edited by you')
    return this.s.node(id)!
  }

  /** Retire (expire) a node: it stays in history and in “as of” views, but is no longer current. */
  retire(id: number, reason: string): void {
    const n = this.s.node(id)
    if (!n) throw new Error('That node no longer exists.')
    if (n.key === 'self' || n.key === 'jarvis') throw new Error('That anchor node cannot be retired.')
    const at = this.s.now()
    this.s.db.transaction(() => {
      this.s.expireNode(id, at, 'user', reason || 'Retired by you')
      for (const e of this.s.db.prepare('SELECT id FROM kg_edges WHERE (src = ? OR dst = ?) AND valid_to IS NULL').all(id, id) as { id: number }[]) this.s.expireEdge(e.id, at, 'user', 'Its node was retired')
    })()
  }

  /** You say two nodes are the same thing: merge `drop` into `keep` (reversible from history). */
  merge(keepId: number, dropId: number): void {
    const a = this.s.node(keepId)
    const b = this.s.node(dropId)
    if (!a || !b) throw new Error('Node not found.')
    if (keepId === dropId) throw new Error('Pick two different nodes.')
    if (b.key === 'self' || b.key === 'jarvis') throw new Error('That anchor node cannot be merged away.')
    if (a.meta.mergedInto || b.meta.mergedInto) throw new Error('One of them was already merged.')
    this.s.merge(keepId, dropId, 'user', `You said “${b.name}” is the same as “${a.name}”`)
  }

  // ---------------------------------------------------------------- time travel
  /** What JARVIS knew about a node on `date` (state, connections) and what changed since. */
  asOf(id: number, date: string): KAsOf {
    const n = this.s.node(id)
    if (!n) throw new Error('Node not found.')
    const rows = this.s.db.prepare("SELECT * FROM kg_history WHERE entity = 'node' AND entity_id = ? ORDER BY id").all(id) as Record<string, unknown>[]
    const created = rows.find((r) => r.action === 'create')
    const createdAt = String(created?.at ?? n.createdAt)
    const existed = createdAt <= date
    // Replay the recorded snapshots up to the date.
    const state: Record<string, unknown> = { ...J<Record<string, unknown>>(created?.after, {}) }
    if (!created) Object.assign(state, { name: n.name, type: n.type, description: n.description, trust: n.trust, confidence: n.confidence, meta: JSON.stringify(n.meta), valid_to: n.validTo })
    for (const r of rows) {
      if (r === created || String(r.at) > date) continue
      const after = J<Record<string, unknown>>(r.after, {})
      if (r.action === 'merge') state.merged_into = after.mergedInto
      else if (r.action === 'unmerge') delete state.merged_into
      else Object.assign(state, after)
    }
    const rel = this.s.db.prepare(`SELECT e.*, s.name AS sname, d.name AS dname FROM kg_edges e JOIN kg_nodes s ON s.id = e.src JOIN kg_nodes d ON d.id = e.dst WHERE (e.src = ? OR e.dst = ?) AND e.created_at <= ? AND (e.valid_to IS NULL OR e.valid_to > ?) ORDER BY e.created_at LIMIT 300`).all(id, id, date, date) as Record<string, unknown>[]
    const since = this.s.db.prepare(`SELECT h.at, h.action, h.entity, h.after FROM kg_history h WHERE h.at > ? AND ((h.entity = 'node' AND h.entity_id = ?) OR (h.entity = 'edge' AND h.entity_id IN (SELECT id FROM kg_edges WHERE src = ? OR dst = ?))) ORDER BY h.id LIMIT 200`).all(date, id, id, id) as Record<string, unknown>[]
    return {
      date,
      existed,
      node: { id, name: String(state.name ?? n.name), type: String(state.type ?? n.type), description: String(state.description ?? ''), trust: (state.trust ?? n.trust) as KNode['trust'], confidence: Number(state.confidence ?? n.confidence), meta: typeof state.meta === 'string' ? J(state.meta, {}) : ((state.meta as Record<string, unknown>) ?? {}), validTo: (state.valid_to as string | null) ?? null },
      relationships: existed ? rel.map((e) => ({ other: String(e.src === id ? e.dname : e.sname), otherId: Number(e.src === id ? e.dst : e.src), type: String(e.type), direction: e.src === id ? ('out' as const) : ('in' as const), explicit: !!e.explicit, since: String(e.created_at) })) : [],
      changedSince: since.map((h) => {
        const a = J<Record<string, unknown>>(h.after, {})
        const what: string = h.entity === 'edge' ? `${h.action === 'create' ? 'New relationship' : h.action === 'expire' ? 'Relationship ended' : 'Relationship updated'}${a.type ? ` (${relLabel(String(a.type))})` : ''}` : h.action === 'update' ? `Changed: ${Object.keys(a).join(', ')}` : h.action === 'expire' ? 'No longer current' : String(h.action)
        return { at: String(h.at), action: String(h.action), what }
      })
    }
  }

  /** Everything that changed since a date (optionally for one node and its relationships). */
  changes(since: string, o: { nodeId?: number; limit?: number } = {}): KChange[] {
    const lim = Math.min(1000, o.limit ?? 300)
    const rows = (o.nodeId
      ? this.s.db.prepare(`SELECT * FROM kg_history WHERE at > ? AND ((entity = 'node' AND entity_id = ?) OR (entity = 'edge' AND entity_id IN (SELECT id FROM kg_edges WHERE src = ? OR dst = ?))) ORDER BY id DESC LIMIT ?`).all(since, o.nodeId, o.nodeId, o.nodeId, lim)
      : this.s.db.prepare('SELECT * FROM kg_history WHERE at > ? ORDER BY id DESC LIMIT ?').all(since, lim)) as Record<string, unknown>[]
    const name = (id: number) => (this.s.db.prepare('SELECT name FROM kg_nodes WHERE id = ?').get(id) as { name: string } | undefined)?.name ?? `#${id}`
    return rows.map((h) => {
      const a = J<Record<string, unknown>>(h.after, {})
      if (h.entity === 'edge') {
        const e = this.s.db.prepare('SELECT src, dst, type FROM kg_edges WHERE id = ?').get(h.entity_id) as { src: number; dst: number; type: string } | undefined
        const desc = e ? `${name(e.src)} → ${relLabel(e.type)} → ${name(e.dst)}` : `relationship #${h.entity_id}`
        return { at: String(h.at), entity: 'edge' as const, entityId: Number(h.entity_id), action: String(h.action), actor: String(h.actor), summary: `${h.action === 'create' ? 'New' : h.action === 'expire' ? 'Ended' : 'Updated'}: ${desc}`, nodeIds: e ? [e.src, e.dst] : [] }
      }
      const nm = name(Number(h.entity_id))
      const verb = h.action === 'create' ? 'Learned about' : h.action === 'expire' ? 'No longer current:' : h.action === 'merge' ? 'Merged duplicate:' : h.action === 'unmerge' ? 'Unmerged:' : 'Updated'
      return { at: String(h.at), entity: 'node' as const, entityId: Number(h.entity_id), action: String(h.action), actor: String(h.actor), summary: `${verb} ${nm}${h.action === 'update' ? ` (${Object.keys(a).join(', ')})` : ''}`, nodeIds: [Number(h.entity_id)] }
    })
  }

  // ---------------------------------------------------------------- analytics
  analytics(allowed: string): KAnalytics {
    const db = this.s.db
    const cur = `valid_to IS NULL AND json_extract(meta, '$.mergedInto') IS NULL AND access IN (${allowed})`
    const q = <T,>(sql: string, ...a: unknown[]) => db.prepare(sql).all(...a) as T[]
    const nodes = (db.prepare(`SELECT count(*) AS n FROM kg_nodes WHERE ${cur}`).get() as { n: number }).n
    const edges = (db.prepare(`SELECT count(*) AS n FROM kg_edges WHERE valid_to IS NULL AND access IN (${allowed})`).get() as { n: number }).n
    const inferred = (db.prepare(`SELECT count(*) AS n FROM kg_edges WHERE valid_to IS NULL AND explicit = 0 AND access IN (${allowed})`).get() as { n: number }).n
    // Weekly growth over the last 26 weeks (cumulative totals of everything ever added).
    const weeks: KAnalytics['growth'] = []
    const start = new Date()
    start.setUTCHours(0, 0, 0, 0)
    start.setUTCDate(start.getUTCDate() - 7 * 25 - start.getUTCDay())
    const nc = q<{ w: string; n: number }>(`SELECT strftime('%Y-%W', created_at) AS w, count(*) AS n FROM kg_nodes WHERE access IN (${allowed}) GROUP BY w`)
    const ec = q<{ w: string; n: number }>(`SELECT strftime('%Y-%W', created_at) AS w, count(*) AS n FROM kg_edges WHERE access IN (${allowed}) GROUP BY w`)
    const before = (rows: { w: string; n: number }[], w: string) => rows.filter((r) => r.w <= w).reduce((a, r) => a + r.n, 0)
    for (let i = 0; i < 26; i++) {
      const d = new Date(start.getTime() + i * 7 * 86400_000)
      const w = (db.prepare("SELECT strftime('%Y-%W', ?) AS w").get(d.toISOString()) as { w: string }).w
      weeks.push({ week: d.toISOString().slice(0, 10), nodes: before(nc, w), edges: before(ec, w) })
    }
    return {
      nodes,
      edges,
      byType: q(`SELECT type, count(*) AS n FROM kg_nodes WHERE ${cur} GROUP BY type ORDER BY n DESC`),
      byRelation: q(`SELECT type, count(*) AS n FROM kg_edges WHERE valid_to IS NULL AND access IN (${allowed}) GROUP BY type ORDER BY n DESC`),
      byTrust: q(`SELECT trust, count(*) AS n FROM kg_nodes WHERE ${cur} GROUP BY trust ORDER BY n DESC`),
      bySource: q(`SELECT source_type AS source, count(*) AS n FROM kg_nodes WHERE ${cur} GROUP BY source_type ORDER BY n DESC`),
      topConnected: q(`SELECT n.id, n.name, n.type, (SELECT count(*) FROM kg_edges e WHERE (e.src = n.id OR e.dst = n.id) AND e.valid_to IS NULL) AS degree FROM kg_nodes n WHERE n.${cur.replace(/ AND /g, ' AND n.').replace('n.json_extract(meta', 'json_extract(n.meta')} AND n.key NOT IN ('self','jarvis') ORDER BY degree DESC LIMIT 15`),
      growth: weeks,
      recentNodes: q(`SELECT id, name, type, created_at AS at, trust FROM kg_nodes WHERE ${cur} ORDER BY id DESC LIMIT 12`),
      recentEdges: q<Record<string, unknown>>(`SELECT e.id, e.src, e.dst, s.name AS srcName, d.name AS dstName, e.type, e.explicit, e.created_at AS at FROM kg_edges e JOIN kg_nodes s ON s.id = e.src JOIN kg_nodes d ON d.id = e.dst WHERE e.valid_to IS NULL AND e.access IN (${allowed}) ORDER BY e.id DESC LIMIT 12`).map((r) => ({ ...(r as object), explicit: !!r.explicit }) as KAnalytics['recentEdges'][number]),
      inferredShare: edges ? Math.round((inferred / edges) * 100) / 100 : 0
    }
  }

  // ---------------------------------------------------------------- integrity
  integrity(fix: boolean): KIntegrity {
    const db = this.s.db
    const issues: KIntegrity['issues'] = []
    let fixed = 0
    const dangling = db.prepare("SELECT e.id, s.name AS a, d.name AS b FROM kg_edges e JOIN kg_nodes s ON s.id = e.src JOIN kg_nodes d ON d.id = e.dst WHERE e.valid_to IS NULL AND (s.valid_to IS NOT NULL OR d.valid_to IS NOT NULL)").all() as { id: number; a: string; b: string }[]
    if (dangling.length) {
      issues.push({ kind: 'dangling-relationships', count: dangling.length, detail: 'Current relationships that point at a node which is no longer current (expired or merged).', sample: dangling.slice(0, 5).map((d) => `${d.a} — ${d.b}`) })
      if (fix) for (const d of dangling) (this.s.expireEdge(d.id, this.s.now(), 'integrity', 'One end is no longer current'), fixed++)
    }
    const brokenMerge = db.prepare("SELECT n.id, n.name FROM kg_nodes n WHERE json_extract(n.meta, '$.mergedInto') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM kg_nodes k WHERE k.id = json_extract(n.meta, '$.mergedInto'))").all() as { id: number; name: string }[]
    if (brokenMerge.length) issues.push({ kind: 'broken-merges', count: brokenMerge.length, detail: 'Nodes merged into a node that no longer exists. Undo the merge from the node’s history.', sample: brokenMerge.slice(0, 5).map((x) => x.name) })
    const noHistory = db.prepare("SELECT n.id, n.name FROM kg_nodes n WHERE NOT EXISTS (SELECT 1 FROM kg_history h WHERE h.entity = 'node' AND h.entity_id = n.id AND h.action = 'create')").all() as { id: number; name: string }[]
    if (noHistory.length) issues.push({ kind: 'missing-provenance', count: noHistory.length, detail: 'Nodes without a recorded creation (from before history was kept). They stay usable; their earliest state is the current one.', sample: noHistory.slice(0, 5).map((x) => x.name) })
    const unsourced = db.prepare('SELECT e.id FROM kg_edges e WHERE e.valid_to IS NULL AND NOT EXISTS (SELECT 1 FROM kg_edge_sources s WHERE s.edge_id = e.id)').all() as { id: number }[]
    if (unsourced.length) {
      issues.push({ kind: 'relationships-without-evidence', count: unsourced.length, detail: 'Current relationships with no recorded source or evidence.', sample: [] })
      if (fix) for (const u of unsourced) (this.s.expireEdge(u.id, this.s.now(), 'integrity', 'No source supports it'), fixed++)
    }
    const errs = db.prepare("SELECT source_type, count(*) AS n FROM kg_ingest WHERE error IS NOT NULL GROUP BY source_type").all() as { source_type: string; n: number }[]
    if (errs.length) issues.push({ kind: 'ingest-errors', count: errs.reduce((a, e) => a + e.n, 0), detail: 'Records that failed to load into the graph (retried on every maintenance run).', sample: errs.map((e) => `${e.source_type}: ${e.n}`) })
    const fk = db.prepare('PRAGMA foreign_key_check').all() as unknown[]
    if (fk.length) issues.push({ kind: 'foreign-keys', count: fk.length, detail: 'Database references that point nowhere.', sample: [] })
    this.s.setKv('lastIntegrity', this.s.now())
    return { checkedAt: this.s.now(), issues, fixed }
  }
}

