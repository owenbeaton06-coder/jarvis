// Knowledge Graph 2.0 — storage. Every create, change, expiry and merge is written to kg_history (append-
// only) with the before/after state, which is the temporal record, the audit log, and what makes merges
// reversible. Nothing is silently overwritten: changed facts keep their earlier version in history, and
// facts that stop being true get a valid_to date instead of being deleted.
import type Database from 'better-sqlite3'
import type { Access, Discovery, GraphSlice, KEdge, KHistory, KNode, KStatus, Trust } from '@shared/knowledge'
import { CLUSTERABLE, mayAccess, normName } from '@shared/knowledge'

const J = <T,>(s: unknown, fb: T): T => {
  try {
    return typeof s === 'string' && s ? (JSON.parse(s) as T) : fb
  } catch {
    return fb
  }
}

export interface NodeInput {
  key: string
  type: string
  name: string
  description?: string
  meta?: Record<string, unknown>
  sourceType: string
  sourceId?: string | null
  trust: Trust
  confidence?: number
  importance?: number
  access?: Access
  validFrom?: string | null
  validTo?: string | null
  aliases?: string[]
}

export interface EdgeInput {
  src: number
  dst: number
  type: string
  confidence: number
  strength?: number
  explicit: boolean
  access?: Access
  validFrom?: string | null
  validTo?: string | null
  source: { type: string; id: string | null; evidence: string }
}

const NODE_FIELDS = ['type', 'name', 'description', 'meta', 'trust', 'confidence', 'importance', 'access', 'valid_from', 'valid_to'] as const

export class KnowledgeStore {
  constructor(
    readonly db: Database.Database,
    private clock: () => Date = () => new Date()
  ) {}

  now(): string {
    return this.clock().toISOString()
  }

  // ---------------------------------------------------------------- kv
  kv(key: string): string | null {
    return (this.db.prepare('SELECT value FROM kg_kv WHERE key = ?').get(key) as { value: string } | undefined)?.value ?? null
  }
  setKv(key: string, value: string): void {
    this.db.prepare('INSERT INTO kg_kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)
  }

  // ---------------------------------------------------------------- history
  private log(entity: 'node' | 'edge', id: number, action: string, before: unknown, after: unknown, actor: string, reason = ''): void {
    this.db.prepare('INSERT INTO kg_history (at, entity, entity_id, action, before, after, actor, reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(this.now(), entity, id, action, before === null || before === undefined ? null : JSON.stringify(before), after === null || after === undefined ? null : JSON.stringify(after), actor, reason.slice(0, 500))
  }
  history(entity: 'node' | 'edge', id: number): KHistory[] {
    return (this.db.prepare('SELECT * FROM kg_history WHERE entity = ? AND entity_id = ? ORDER BY id').all(entity, id) as Record<string, unknown>[]).map((r) => this.toHistory(r))
  }
  private toHistory(r: Record<string, unknown>): KHistory {
    return { id: r.id as number, at: r.at as string, entity: r.entity as 'node' | 'edge', entityId: r.entity_id as number, action: r.action as string, before: J(r.before, null), after: J(r.after, null), actor: r.actor as string, reason: r.reason as string }
  }
  /** Changes over time (newest first), optionally only for some node types. */
  timeline(o: { limit?: number; before?: string; types?: string[]; branch?: string } = {}): (KHistory & { name: string; type: string })[] {
    const rows = this.db
      .prepare(
        `SELECT h.*, coalesce(n.name, sn.name || ' → ' || dn.name) AS name, coalesce(n.type, 'relationship') AS ntype, coalesce(n.access, e.access) AS access
         FROM kg_history h
         LEFT JOIN kg_nodes n ON h.entity = 'node' AND n.id = h.entity_id
         LEFT JOIN kg_edges e ON h.entity = 'edge' AND e.id = h.entity_id
         LEFT JOIN kg_nodes sn ON sn.id = e.src
         LEFT JOIN kg_nodes dn ON dn.id = e.dst
         WHERE h.at < ? ORDER BY h.id DESC LIMIT ?`
      )
      .all(o.before ?? '9999', Math.min(500, o.limit ?? 100) * 3) as Record<string, unknown>[]
    return rows
      .filter((r) => !o.branch || mayAccess(o.branch, (r.access as Access) ?? 'normal'))
      .filter((r) => !o.types?.length || o.types.includes(r.ntype as string))
      .slice(0, o.limit ?? 100)
      .map((r) => ({ ...this.toHistory(r), name: (r.name as string) ?? '(removed)', type: r.ntype as string }))
  }

  // ---------------------------------------------------------------- nodes
  private toNode(r: Record<string, unknown>): KNode {
    return { id: r.id as number, key: r.key as string, type: r.type as string, name: r.name as string, description: r.description as string, meta: J(r.meta, {}), sourceType: r.source_type as string, sourceId: (r.source_id as string) ?? null, trust: r.trust as Trust, confidence: r.confidence as number, importance: r.importance as number, access: r.access as Access, validFrom: (r.valid_from as string) ?? null, validTo: (r.valid_to as string) ?? null, createdAt: r.created_at as string, updatedAt: r.updated_at as string, ...(r.degree !== undefined ? { degree: r.degree as number } : {}) }
  }
  node(id: number): KNode | null {
    const r = this.db.prepare('SELECT * FROM kg_nodes WHERE id = ?').get(id) as Record<string, unknown> | undefined
    return r ? this.toNode(r) : null
  }
  byKey(key: string): KNode | null {
    const r = this.db.prepare('SELECT * FROM kg_nodes WHERE key = ?').get(key) as Record<string, unknown> | undefined
    return r ? this.toNode(r) : null
  }
  /** Nodes that share a normalised name or alias (duplicate candidates), excluding merged ones. */
  byAlias(name: string, type?: string): KNode[] {
    const a = normName(name)
    if (!a) return []
    return (this.db.prepare(`SELECT n.* FROM kg_aliases x JOIN kg_nodes n ON n.id = x.node_id WHERE x.alias = ? ${type ? 'AND n.type = ?' : ''} AND json_extract(n.meta, '$.mergedInto') IS NULL`).all(...(type ? [a, type] : [a])) as Record<string, unknown>[]).map((r) => this.toNode(r))
  }

  /**
   * Create or update a node by key. Unchanged input writes nothing; a change keeps the previous values
   * in history. Returns whether anything changed.
   */
  upsertNode(n: NodeInput, actor: string, reason = ''): { id: number; created: boolean; changed: boolean } {
    const at = this.now()
    const row = {
      type: n.type,
      name: n.name.slice(0, 300),
      description: (n.description ?? '').slice(0, 8000),
      meta: JSON.stringify(n.meta ?? {}),
      trust: n.trust,
      confidence: Math.max(0, Math.min(1, n.confidence ?? 1)),
      importance: Math.max(0, Math.min(1, n.importance ?? 0.5)),
      access: n.access ?? 'normal',
      valid_from: n.validFrom ?? null,
      valid_to: n.validTo ?? null
    }
    const cur = this.db.prepare('SELECT * FROM kg_nodes WHERE key = ?').get(n.key) as Record<string, unknown> | undefined
    if (!cur) {
      const id = Number(this.db.prepare('INSERT INTO kg_nodes (key, type, name, description, meta, source_type, source_id, trust, confidence, importance, access, valid_from, valid_to, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(n.key, row.type, row.name, row.description, row.meta, n.sourceType, n.sourceId ?? null, row.trust, row.confidence, row.importance, row.access, row.valid_from, row.valid_to, at, at).lastInsertRowid)
      this.addAliases(id, [n.name, ...(n.aliases ?? [])])
      this.log('node', id, 'create', null, { ...row, key: n.key }, actor, reason)
      return { id, created: true, changed: true }
    }
    const id = cur.id as number
    const before: Record<string, unknown> = {}
    const after: Record<string, unknown> = {}
    for (const f of NODE_FIELDS) {
      const v = row[f]
      if (String(cur[f] ?? '') !== String(v ?? '')) {
        before[f] = cur[f]
        after[f] = v
      }
    }
    this.addAliases(id, [n.name, ...(n.aliases ?? [])])
    if (!Object.keys(after).length) return { id, created: false, changed: false }
    this.db.prepare(`UPDATE kg_nodes SET ${Object.keys(after).map((f) => `${f} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...Object.values(after), at, id)
    // An expiry is its own event in the timeline ("superseded" / "no longer true").
    this.log('node', id, after.valid_to && !before.valid_to ? 'expire' : 'update', before, after, actor, reason)
    return { id, created: false, changed: true }
  }
  addAliases(id: number, names: string[]): void {
    for (const a of new Set(names.map(normName).filter((x) => x.length >= 2))) this.db.prepare('INSERT OR IGNORE INTO kg_aliases (alias, node_id) VALUES (?, ?)').run(a, id)
  }
  expireNode(id: number, at: string, actor: string, reason: string): void {
    const n = this.node(id)
    if (!n || n.validTo) return
    this.db.prepare('UPDATE kg_nodes SET valid_to = ?, updated_at = ? WHERE id = ?').run(at, this.now(), id)
    this.log('node', id, 'expire', { valid_to: null }, { valid_to: at }, actor, reason)
  }
  setEmbedding(id: number, blob: Buffer, hash: string): void {
    this.db.prepare('UPDATE kg_nodes SET embedding = ?, embedded_text_hash = ? WHERE id = ?').run(blob, hash, id)
  }

  // ---------------------------------------------------------------- edges
  private toEdge(r: Record<string, unknown>): KEdge {
    return { id: r.id as number, src: r.src as number, dst: r.dst as number, type: r.type as string, confidence: r.confidence as number, strength: r.strength as number, explicit: !!r.explicit, access: r.access as Access, validFrom: (r.valid_from as string) ?? null, validTo: (r.valid_to as string) ?? null, createdAt: r.created_at as string, updatedAt: r.updated_at as string, sources: [] }
  }
  private withSources(edges: KEdge[]): KEdge[] {
    if (!edges.length) return edges
    const rows = this.db.prepare(`SELECT * FROM kg_edge_sources WHERE edge_id IN (${edges.map(() => '?').join(',')}) ORDER BY at DESC`).all(...edges.map((e) => e.id)) as Record<string, unknown>[]
    const by = new Map<number, KEdge['sources']>()
    for (const r of rows) by.set(r.edge_id as number, [...(by.get(r.edge_id as number) ?? []), { sourceType: r.source_type as string, sourceId: (r.source_id as string) ?? null, evidence: r.evidence as string, confidence: r.confidence as number, at: r.at as string }])
    return edges.map((e) => ({ ...e, sources: by.get(e.id) ?? [] }))
  }
  /**
   * One edge per (src, dst, type). More evidence for the same relationship adds a source and keeps the
   * highest confidence; an explicit source upgrades an inferred edge. Returns the edge id.
   */
  upsertEdge(e: EdgeInput, actor: string): { id: number; created: boolean } | null {
    if (e.src === e.dst) return null
    const at = this.now()
    const cur = this.db.prepare('SELECT * FROM kg_edges WHERE src = ? AND dst = ? AND type = ?').get(e.src, e.dst, e.type) as Record<string, unknown> | undefined
    let id: number
    let created = false
    if (!cur) {
      id = Number(this.db.prepare('INSERT INTO kg_edges (src, dst, type, confidence, strength, explicit, access, valid_from, valid_to, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(e.src, e.dst, e.type, e.confidence, e.strength ?? 1, e.explicit ? 1 : 0, e.access ?? 'normal', e.validFrom ?? null, e.validTo ?? null, at, at).lastInsertRowid)
      created = true
      this.log('edge', id, 'create', null, { src: e.src, dst: e.dst, type: e.type, confidence: e.confidence, explicit: e.explicit, evidence: e.source.evidence.slice(0, 300) }, actor)
    } else {
      id = cur.id as number
      const conf = Math.max(cur.confidence as number, e.confidence)
      const explicit = (cur.explicit as number) || (e.explicit ? 1 : 0)
      const validTo = e.validTo ?? null
      if (conf !== cur.confidence || explicit !== cur.explicit || String(cur.valid_to ?? '') !== String(validTo ?? '') || Math.abs((cur.strength as number) - (e.strength ?? (cur.strength as number))) > 0.05) {
        this.db.prepare('UPDATE kg_edges SET confidence = ?, explicit = ?, strength = ?, valid_to = ?, updated_at = ? WHERE id = ?').run(conf, explicit, e.strength ?? cur.strength, validTo, at, id)
        this.log('edge', id, validTo && !cur.valid_to ? 'expire' : 'update', { confidence: cur.confidence, explicit: !!cur.explicit, valid_to: cur.valid_to }, { confidence: conf, explicit: !!explicit, valid_to: validTo }, actor)
      }
    }
    this.db.prepare('INSERT INTO kg_edge_sources (edge_id, source_type, source_id, evidence, confidence, at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(edge_id, source_type, source_id) DO UPDATE SET evidence = excluded.evidence, confidence = excluded.confidence').run(id, e.source.type, e.source.id ?? '', e.source.evidence.slice(0, 600), e.confidence, at)
    return { id, created }
  }
  expireEdge(id: number, at: string, actor: string, reason: string): void {
    const r = this.db.prepare('SELECT valid_to FROM kg_edges WHERE id = ?').get(id) as { valid_to: string | null } | undefined
    if (!r || r.valid_to) return
    this.db.prepare('UPDATE kg_edges SET valid_to = ?, updated_at = ? WHERE id = ?').run(at, this.now(), id)
    this.log('edge', id, 'expire', { valid_to: null }, { valid_to: at }, actor, reason)
  }
  edgesOf(nodeId: number, branch?: string): KEdge[] {
    const rows = (this.db.prepare('SELECT * FROM kg_edges WHERE src = ? OR dst = ? ORDER BY confidence DESC LIMIT 400').all(nodeId, nodeId) as Record<string, unknown>[]).map((r) => this.toEdge(r))
    return this.withSources(branch ? rows.filter((e) => mayAccess(branch, e.access)) : rows)
  }

  // ---------------------------------------------------------------- merge (reversible)
  /** Merge a duplicate into the kept node: its edges and aliases move; the duplicate stays, marked. */
  merge(keepId: number, dropId: number, actor: string, reason: string): void {
    const keep = this.node(keepId)
    const drop = this.node(dropId)
    if (!keep || !drop || keepId === dropId) return
    this.db.transaction(() => {
      const edges = this.db.prepare('SELECT * FROM kg_edges WHERE src = ? OR dst = ?').all(dropId, dropId) as Record<string, unknown>[]
      const moved: { id: number; src: number; dst: number }[] = []
      for (const e of edges) {
        const src = e.src === dropId ? keepId : (e.src as number)
        const dst = e.dst === dropId ? keepId : (e.dst as number)
        if (src === dst) continue
        const clash = this.db.prepare('SELECT id FROM kg_edges WHERE src = ? AND dst = ? AND type = ?').get(src, dst, e.type) as { id: number } | undefined
        if (clash) {
          this.db.prepare('INSERT OR IGNORE INTO kg_edge_sources (edge_id, source_type, source_id, evidence, confidence, at) SELECT ?, source_type, source_id, evidence, confidence, at FROM kg_edge_sources WHERE edge_id = ?').run(clash.id, e.id)
          continue
        }
        this.db.prepare('UPDATE kg_edges SET src = ?, dst = ? WHERE id = ?').run(src, dst, e.id)
        moved.push({ id: e.id as number, src: e.src as number, dst: e.dst as number })
      }
      this.db.prepare('INSERT OR IGNORE INTO kg_aliases (alias, node_id) SELECT alias, ? FROM kg_aliases WHERE node_id = ?').run(keepId, dropId)
      this.db.prepare('UPDATE kg_nodes SET meta = json_set(meta, \'$.mergedInto\', ?), valid_to = coalesce(valid_to, ?), updated_at = ? WHERE id = ?').run(keepId, this.now(), this.now(), dropId)
      this.log('node', dropId, 'merge', { mergedInto: null }, { mergedInto: keepId, moved }, actor, reason)
    })()
  }
  /** Undo a merge: edges return to the duplicate, which becomes current again. */
  unmerge(dropId: number, actor: string): boolean {
    const h = (this.db.prepare("SELECT * FROM kg_history WHERE entity = 'node' AND entity_id = ? AND action = 'merge' ORDER BY id DESC LIMIT 1").get(dropId) as Record<string, unknown> | undefined) ?? null
    if (!h) return false
    const after = J<{ mergedInto: number; moved: { id: number; src: number; dst: number }[] }>(h.after, { mergedInto: 0, moved: [] })
    this.db.transaction(() => {
      for (const m of after.moved) this.db.prepare('UPDATE kg_edges SET src = ?, dst = ? WHERE id = ?').run(m.src, m.dst, m.id)
      this.db.prepare("UPDATE kg_nodes SET meta = json_remove(meta, '$.mergedInto'), valid_to = NULL, updated_at = ? WHERE id = ?").run(this.now(), dropId)
      this.log('node', dropId, 'unmerge', { mergedInto: after.mergedInto }, { mergedInto: null }, actor, 'Merge undone')
    })()
    return true
  }

  // ---------------------------------------------------------------- queries
  /** SQL list of the access tags a branch may see (for callers outside the store). */
  allowedSql(branch: string): string {
    return this.allowed(branch)
  }
  private allowed(branch: string): string {
    // SQL list of access tags this branch may see (never 'secret').
    return ['normal', 'personal', 'finance', 'mail'].filter((a) => mayAccess(branch, a as Access)).map((a) => `'${a}'`).join(',') || "'normal'"
  }
  search(text: string, o: { branch: string; types?: string[]; limit?: number; includeExpired?: boolean }): KNode[] {
    const q = `%${text.trim().toLowerCase()}%`
    const types = o.types?.length ? `AND type IN (${o.types.map(() => '?').join(',')})` : ''
    return (this.db.prepare(`SELECT * FROM kg_nodes WHERE access IN (${this.allowed(o.branch)}) ${o.includeExpired ? '' : 'AND valid_to IS NULL'} AND json_extract(meta, '$.mergedInto') IS NULL AND (lower(name) LIKE ? OR lower(description) LIKE ? OR id IN (SELECT node_id FROM kg_aliases WHERE alias LIKE ?)) ${types} ORDER BY importance DESC, updated_at DESC LIMIT ?`).all(q, q, `%${normName(text)}%`, ...(o.types ?? []), Math.min(200, o.limit ?? 50)) as Record<string, unknown>[]).map((r) => this.toNode(r))
  }
  /** Nodes reachable from a node within `depth` hops (permission-filtered, current relationships only by default). */
  neighbors(id: number, o: { branch: string; depth?: number; edgeTypes?: string[]; minConfidence?: number; limit?: number; includeExpired?: boolean }): GraphSlice {
    const depth = Math.max(1, Math.min(3, o.depth ?? 1))
    const seen = new Set<number>([id])
    const edges = new Map<number, KEdge>()
    let frontier = [id]
    for (let d = 0; d < depth && frontier.length; d++) {
      const next: number[] = []
      for (const n of frontier) {
        for (const e of this.edgesOf(n, o.branch)) {
          if (!o.includeExpired && e.validTo) continue
          if (o.edgeTypes?.length && !o.edgeTypes.includes(e.type)) continue
          if (e.confidence < (o.minConfidence ?? 0)) continue
          const other = e.src === n ? e.dst : e.src
          const node = this.node(other)
          if (!node || !mayAccess(o.branch, node.access) || node.meta.mergedInto) continue
          edges.set(e.id, e)
          if (!seen.has(other) && seen.size < (o.limit ?? 120)) {
            seen.add(other)
            next.push(other)
          }
        }
      }
      frontier = next
    }
    const nodes = [...seen].map((x) => this.node(x)!).filter(Boolean)
    const ids = new Set(nodes.map((n) => n.id))
    return { nodes, edges: [...edges.values()].filter((e) => ids.has(e.src) && ids.has(e.dst)), total: this.counts(), truncated: seen.size >= (o.limit ?? 120) }
  }
  /** A bounded view for visualisation: the most important / most connected current nodes and their edges. */
  slice(o: { branch: string; limit?: number; types?: string[]; minImportance?: number; since?: string; until?: string; trust?: Trust[]; includeExpired?: boolean; group?: string[]; sources?: string[]; edgeTypes?: string[]; tag?: string }): GraphSlice {
    const limit = Math.max(10, Math.min(1500, o.limit ?? 400))
    const where: string[] = [`n.access IN (${this.allowed(o.branch)})`, "json_extract(n.meta, '$.mergedInto') IS NULL"]
    const args: unknown[] = []
    if (!o.includeExpired) where.push('n.valid_to IS NULL')
    if (o.types?.length) (where.push(`n.type IN (${o.types.map(() => '?').join(',')})`), args.push(...o.types))
    if (o.trust?.length) (where.push(`n.trust IN (${o.trust.map(() => '?').join(',')})`), args.push(...o.trust))
    if (o.minImportance) (where.push('n.importance >= ?'), args.push(o.minImportance))
    if (o.since) (where.push('n.created_at >= ?'), args.push(o.since))
    if (o.until) (where.push('n.created_at <= ?'), args.push(o.until))
    if (o.sources?.length) (where.push(`n.source_type IN (${o.sources.map(() => '?').join(',')})`), args.push(...o.sources))
    if (o.tag) (where.push("EXISTS (SELECT 1 FROM json_each(n.meta, '$.tags') t WHERE t.value = ?)"), args.push(o.tag.toLowerCase()))
    const group = (o.group ?? []).filter((g) => g in CLUSTERABLE)
    const filters = [...where]
    const filterArgs = [...args]
    if (group.length) (where.push(`n.source_type NOT IN (${group.map(() => '?').join(',')})`), args.push(...group))
    const rows = this.db.prepare(`SELECT n.*, (SELECT count(*) FROM kg_edges e WHERE (e.src = n.id OR e.dst = n.id) AND e.valid_to IS NULL) AS degree FROM kg_nodes n WHERE ${where.join(' AND ')} ORDER BY n.importance * 2 + min(degree, 20) / 10.0 DESC LIMIT ?`).all(...args, limit) as Record<string, unknown>[]
    const nodes = rows.map((r) => this.toNode(r))
    const ids = nodes.map((n) => n.id)
    const edges = ids.length ? (this.db.prepare(`SELECT * FROM kg_edges WHERE src IN (${ids.map(() => '?').join(',')}) AND dst IN (${ids.map(() => '?').join(',')}) ${o.includeExpired ? '' : 'AND valid_to IS NULL'} AND access IN (${this.allowed(o.branch)}) ${o.edgeTypes?.length ? `AND type IN (${o.edgeTypes.map(() => '?').join(',')})` : ''} LIMIT 6000`).all(...ids, ...ids, ...(o.edgeTypes ?? [])) as Record<string, unknown>[]).map((r) => this.toEdge(r)) : []
    const total = this.counts()
    const clusters: NonNullable<GraphSlice['clusters']> = []
    group.forEach((g, i) => {
      const members = `SELECT n.id FROM kg_nodes n WHERE ${filters.join(' AND ')} AND n.source_type = ?`
      const count = (this.db.prepare(`SELECT count(*) AS c FROM (${members})`).get(...filterArgs, g) as { c: number }).c
      if (!count) return
      const id = -(i + 1)
      const at = this.now()
      nodes.push({ id, key: `cluster:${g}`, type: 'research', name: `${CLUSTERABLE[g]} (${count})`, description: `${count} ${CLUSTERABLE[g].toLowerCase()} grouped into one node. Select it to show them individually.`, meta: { cluster: g, count }, sourceType: 'cluster', sourceId: g, trust: 'unverified', confidence: 1, importance: 0.6, access: 'normal', validFrom: null, validTo: null, createdAt: at, updatedAt: at, degree: count })
      clusters.push({ sourceType: g, label: CLUSTERABLE[g], count, nodeId: id })
      // The members' links to shown nodes, combined into one link per (shown node, type).
      if (!ids.length) return
      const inIds = ids.map(() => '?').join(',')
      const linked = this.db.prepare(`SELECT CASE WHEN e.src IN (${members}) THEN e.dst ELSE e.src END AS other, e.type, max(e.confidence) AS confidence, max(e.explicit) AS explicit, count(*) AS n FROM kg_edges e WHERE e.valid_to IS NULL AND e.access IN (${this.allowed(o.branch)}) AND ((e.src IN (${members}) AND e.dst IN (${inIds})) OR (e.dst IN (${members}) AND e.src IN (${inIds}))) GROUP BY other, e.type`).all(...filterArgs, g, ...filterArgs, g, ...ids, ...filterArgs, g, ...ids) as { other: number; type: string; confidence: number; explicit: number; n: number }[]
      linked.forEach((l, j) => edges.push({ id: id * 100000 - j, src: id, dst: l.other, type: l.type, confidence: l.confidence, strength: Math.min(1, l.n / 10), explicit: !!l.explicit, access: 'normal', validFrom: null, validTo: null, createdAt: at, updatedAt: at, sources: [{ sourceType: 'cluster', sourceId: g, evidence: `${l.n} link(s) from ${CLUSTERABLE[g].toLowerCase()}`, confidence: l.confidence, at }] }))
    })
    return { nodes, edges, total, truncated: total.nodes > nodes.length - clusters.length + clusters.reduce((s, c) => s + c.count, 0), ...(clusters.length ? { clusters } : {}) }
  }
  counts(): { nodes: number; edges: number } {
    return { nodes: (this.db.prepare("SELECT count(*) AS n FROM kg_nodes WHERE valid_to IS NULL AND json_extract(meta, '$.mergedInto') IS NULL").get() as { n: number }).n, edges: (this.db.prepare('SELECT count(*) AS n FROM kg_edges WHERE valid_to IS NULL').get() as { n: number }).n }
  }
  status(): Omit<KStatus, 'pendingSources' | 'semantic'> {
    const group = (col: string) => Object.fromEntries((this.db.prepare(`SELECT ${col} AS k, count(*) AS n FROM kg_nodes WHERE valid_to IS NULL AND json_extract(meta, '$.mergedInto') IS NULL GROUP BY ${col}`).all() as { k: string; n: number }[]).map((r) => [r.k, r.n]))
    const c = this.counts()
    const r = this.kv('retrievalAt5')
    return { nodes: c.nodes, edges: c.edges, byType: group('type'), byTrust: group('trust'), lastIngest: this.kv('lastIngest'), lastMaintenance: this.kv('lastMaintenance'), retrievalAt5: r === null ? null : Number(r), discoveriesNew: (this.db.prepare("SELECT count(*) AS n FROM kg_discoveries WHERE status = 'new'").get() as { n: number }).n }
  }

  // ---------------------------------------------------------------- ingestion log
  ingested(sourceType: string, sourceId: string, stage: string): string | null {
    return (this.db.prepare('SELECT hash FROM kg_ingest WHERE source_type = ? AND source_id = ? AND stage = ?').get(sourceType, sourceId, stage) as { hash: string } | undefined)?.hash ?? null
  }
  markIngested(sourceType: string, sourceId: string, stage: string, hash: string, error: string | null = null): void {
    this.db.prepare('INSERT INTO kg_ingest (source_type, source_id, stage, hash, at, error) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(source_type, source_id, stage) DO UPDATE SET hash = excluded.hash, at = excluded.at, error = excluded.error').run(sourceType, sourceId, stage, hash, this.now(), error)
  }

  // ---------------------------------------------------------------- discoveries
  addDiscovery(d: Omit<Discovery, 'id' | 'at' | 'status'>, key: string, access: Access): boolean {
    return this.db.prepare('INSERT OR IGNORE INTO kg_discoveries (at, kind, title, why, evidence, node_ids, confidence, access, dedupe_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(this.now(), d.kind, d.title.slice(0, 300), d.why.slice(0, 2000), JSON.stringify(d.evidence.slice(0, 12)), JSON.stringify(d.nodeIds.slice(0, 50)), d.confidence, access, key).changes > 0
  }
  discoveries(o: { branch: string; status?: Discovery['status'] | 'all'; limit?: number }): Discovery[] {
    const st = o.status ?? 'new'
    return (this.db.prepare(`SELECT * FROM kg_discoveries WHERE access IN (${this.allowed(o.branch)}) ${st === 'all' ? '' : 'AND status = ?'} ORDER BY id DESC LIMIT ?`).all(...(st === 'all' ? [] : [st]), o.limit ?? 100) as Record<string, unknown>[]).map((r) => ({ id: r.id as number, at: r.at as string, kind: r.kind as Discovery['kind'], title: r.title as string, why: r.why as string, evidence: J(r.evidence, []), nodeIds: J(r.node_ids, []), confidence: r.confidence as number, status: r.status as Discovery['status'] }))
  }
  setDiscovery(id: number, status: Discovery['status']): void {
    this.db.prepare('UPDATE kg_discoveries SET status = ? WHERE id = ?').run(status, id)
  }
}
