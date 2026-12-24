// THE EVENT HUB. JARVIS's modules keep writing their own records and know nothing about each other. The hub looks
// at those records, turns what is new into typed events (src/shared/ops/events.ts), stores them and tells whoever
// subscribed. Because it reads records, it also catches things that happened while JARVIS was closed or that came
// from another device, and adding a module never means editing the others.
import type Database from 'better-sqlite3'
import { validateEvent, type EventType, type OpsEvent } from '@shared/ops/events'

type Row = Record<string, unknown>
interface Source {
  id: string
  /** Needs this table (a module may not exist in every build). */
  table: string
  /** New rows after the mark; must return `mark` (ordered by it), `key` and what `map` needs. */
  sql: string
  map: (r: Row) => { type: EventType; data: Row; made?: [kind: string, ref: string] } | null
}
const S = (v: unknown) => (v === null || v === undefined ? '' : String(v))
const cut = (v: unknown, n = 200) => S(v).replace(/\s+/g, ' ').trim().slice(0, n)
const iso = (col: string) => `strftime('%Y-%m-%dT%H:%M:%fZ', ${col} / 1000.0, 'unixepoch')`

export const SOURCES: Source[] = [
  { id: 'task.created', table: 'tasks', sql: 'SELECT created_at AS mark, id, title, priority, due_at, project_id FROM tasks WHERE created_at >= ?', map: (r) => ({ type: 'task.created', data: { id: S(r.id), title: cut(r.title), priority: r.priority, due: r.due_at, projectId: r.project_id }, made: ['task', S(r.id)] }) },
  { id: 'task.completed', table: 'tasks', sql: 'SELECT completed_at AS mark, id, title, priority, project_id FROM tasks WHERE completed_at >= ?', map: (r) => ({ type: 'task.completed', data: { id: S(r.id), title: cut(r.title), priority: r.priority, projectId: r.project_id } }) },
  { id: 'project.created', table: 'projects', sql: 'SELECT created_at AS mark, id, name, status FROM projects WHERE created_at >= ?', map: (r) => ({ type: 'project.created', data: { id: S(r.id), title: cut(r.name), status: r.status } }) },
  { id: 'project.updated', table: 'projects', sql: 'SELECT updated_at AS mark, id, name, status, due_at FROM projects WHERE updated_at >= ? AND updated_at > created_at', map: (r) => ({ type: 'project.updated', data: { id: S(r.id), title: cut(r.name), status: r.status, due: r.due_at } }) },
  { id: 'note.created', table: 'notes', sql: 'SELECT created_at AS mark, id, title FROM notes WHERE created_at >= ?', map: (r) => ({ type: 'note.created', data: { id: S(r.id), title: cut(r.title) || 'Note' }, made: ['note', S(r.id)] }) },
  // A sensitive memory is announced without its words.
  { id: 'memory', table: 'memories', sql: 'SELECT created_at AS mark, id, content, category, status, sensitive FROM memories WHERE created_at >= ?', map: (r) => ({ type: r.status === 'pending' ? 'memory.suggested' : 'memory.saved', data: { id: S(r.id), title: r.sensitive ? 'A personal memory' : cut(r.content), category: S(r.category) || 'general' }, made: ['memory', S(r.id)] }) },
  { id: 'discovery', table: 'kg_discoveries', sql: "SELECT at AS mark, id, title, why, confidence FROM kg_discoveries WHERE at >= ? AND access = 'normal'", map: (r) => ({ type: 'discovery.found', data: { id: S(r.id), title: cut(r.title), why: cut(r.why, 400) || 'Shared information', confidence: Number(r.confidence) } }) },
  { id: 'notion', table: 'notion_events', sql: 'SELECT at AS mark, id, kind, title, url FROM notion_events WHERE at >= ?', map: (r) => ({ type: 'notion.changed', data: { id: S(r.id), title: cut(r.title) || 'Untitled', change: r.kind, url: r.url } }) },
  { id: 'files', table: 'fi_events', sql: 'SELECT at AS mark, id, kind, path, name FROM fi_events WHERE at >= ?', map: (r) => (r.kind === 'added' ? { type: 'file.added', data: { id: S(r.id), title: S(r.name), path: r.path } } : { type: 'file.changed', data: { id: S(r.id), title: S(r.name), path: r.path, change: r.kind } }) },
  { id: 'reports', table: 'reports', sql: "SELECT updated_at AS mark, id, title, query, json_array_length(citations) AS n FROM reports WHERE updated_at >= ? AND status = 'done' AND kind <> 'document'", map: (r) => ({ type: 'research.completed', data: { id: S(r.id), title: cut(r.title), question: cut(r.query, 500) || cut(r.title), sources: Number(r.n ?? 0) } }) },
  { id: 'findings', table: 'res_findings', sql: 'SELECT f.at AS mark, f.id, f.text, p.title AS project, p.project_id FROM res_findings f JOIN res_projects p ON p.id = f.res_id WHERE f.at >= ? AND f.accepted = 1', map: (r) => ({ type: 'research.finding', data: { id: S(r.id), title: cut(r.text), project: S(r.project), projectId: r.project_id } }) },
  { id: 'science', table: 'sci_events', sql: "SELECT at AS mark, id, kind, severity, text FROM sci_events WHERE at >= ? AND severity IN ('notable', 'important')", map: (r) => ({ type: 'science.event', data: { id: S(r.id), title: cut(r.text), kind: r.kind, severity: r.severity } }) },
  { id: 'opportunity', table: 'strat_opps', sql: 'SELECT first_seen AS mark, id, title, category, priority FROM strat_opps WHERE first_seen >= ?', map: (r) => ({ type: 'opportunity.found', data: { id: S(r.id), title: cut(r.title), category: r.category, priority: Number(r.priority) } }) },
  { id: 'missions', table: 'wf_missions', sql: "SELECT updated_at AS mark, id, title, status, error FROM wf_missions WHERE updated_at >= ? AND status IN ('completed', 'failed')", map: (r) => (r.status === 'completed' ? { type: 'mission.completed', data: { id: S(r.id), title: cut(r.title) } } : { type: 'mission.failed', data: { id: S(r.id), title: cut(r.title), error: cut(r.error, 400) } }) },
  { id: 'jobs', table: 'job_events', sql: "SELECT e.at AS mark, e.id AS id, e.message, j.title, j.kind FROM job_events e JOIN jobs j ON j.id = e.job_id WHERE e.at >= ? AND e.status = 'failed'", map: (r) => ({ type: 'job.failed', data: { id: S(r.id), title: cut(r.title), kind: r.kind, error: cut(r.message, 400) } }) },
  { id: 'anomalies', table: 'anom_anomalies', sql: `SELECT ${iso('detected_at')} AS mark, id, title, severity, category, observed, confidence FROM anom_anomalies WHERE detected_at >= CAST(strftime('%s', ?) AS INTEGER) * 1000`, map: (r) => ({ type: 'security.finding', data: { id: S(r.id), title: cut(r.title), severity: r.severity, category: r.category, observed: cut(r.observed, 400) || cut(r.title), confidence: Number(r.confidence) } }) },
  { id: 'contacts', table: 'contacts', sql: 'SELECT created_at AS mark, id, name, company FROM contacts WHERE created_at >= ?', map: (r) => ({ type: 'contact.added', data: { id: S(r.id), title: cut(r.name), company: r.company } }) }
]
/** What repeats for the same record needs the moment in its key; what happens once does not. */
const REPEATS = new Set<EventType>(['project.updated'])
const DAY = 86400_000
const KEEP_DAYS = 90
const MAX_AT_ONCE = 200

export class EventHub {
  private subs = new Set<(e: OpsEvent) => void>()
  private timer: NodeJS.Timeout | null = null
  private soon: NodeJS.Timeout | null = null
  private scanning = false
  /** Last problem per source, shown in App Health. */
  readonly problems = new Map<string, string>()
  constructor(private d: { db: Database.Database; log: (m: string, e?: unknown) => void; changed?: () => void; now?: () => Date }) {}

  private now(): Date { return this.d.now?.() ?? new Date() }
  private has(t: string): boolean { return !!this.d.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t) }

  subscribe(f: (e: OpsEvent) => void): () => void { this.subs.add(f); return () => void this.subs.delete(f) }
  start(): void { if (this.timer) return; this.scan(); this.timer = setInterval(() => this.scan(), 60_000); this.timer.unref?.() }
  stop(): void { if (this.timer) clearInterval(this.timer); if (this.soon) clearTimeout(this.soon); this.timer = this.soon = null }
  /** Some record changed: look soon (many changes at once are one look). */
  nudge(): void { if (!this.timer || this.soon) return; this.soon = setTimeout(() => { this.soon = null; this.scan() }, 400); this.soon.unref?.() }

  /** Marks a record as made by a workflow, so that workflow is not started by its own work. */
  made(kind: string, ref: string, flowId: number, depth: number): void { this.d.db.prepare('INSERT OR REPLACE INTO ops_made (kind, ref, flow_id, depth, at) VALUES (?, ?, ?, ?, ?)').run(kind, ref, flowId, depth, this.now().toISOString()) }

  /** Checks, stores and delivers one event. The same key is delivered only once, ever. */
  publish(type: EventType, key: string, data: Row, o: { at?: string; causedBy?: number | null; depth?: number } = {}): OpsEvent | null {
    const v = validateEvent(type, data)
    if (!v.ok) { this.problems.set(type, v.problem); this.d.log(`event refused: ${v.problem}`); return null }
    const at = o.at ?? this.now().toISOString()
    const r = this.d.db.prepare('INSERT OR IGNORE INTO ops_events (type, key, at, data, caused_by, depth) VALUES (?, ?, ?, ?, ?, ?)').run(type, key, at, JSON.stringify(v.data), o.causedBy ?? null, o.depth ?? 0)
    if (!r.changes) return null
    const e: OpsEvent = { id: Number(r.lastInsertRowid), type, key, at, data: v.data, causedBy: o.causedBy ?? null, depth: o.depth ?? 0 }
    for (const f of this.subs) try { f(e) } catch (err) { this.d.log('event listener failed', err) }
    return e
  }

  /** Looks at every source once. The first look only sets the starting point: old history is not news. */
  scan(): number {
    if (this.scanning) return 0
    this.scanning = true
    let n = 0
    try {
      const get = this.d.db.prepare('SELECT mark FROM ops_marks WHERE source = ?')
      const set = this.d.db.prepare('INSERT INTO ops_marks (source, mark) VALUES (?, ?) ON CONFLICT(source) DO UPDATE SET mark = excluded.mark')
      for (const s of SOURCES) {
        if (!this.has(s.table)) continue
        try {
          const m = get.get(s.id) as { mark: string } | undefined
          if (!m) { set.run(s.id, this.now().toISOString()); continue }
          const rows = this.d.db.prepare(`SELECT * FROM (${s.sql}) ORDER BY mark LIMIT ${MAX_AT_ONCE}`).all(m.mark) as Row[]
          for (const r of rows) {
            const x = s.map(r)
            if (!x) continue
            const made = x.made ? (this.d.db.prepare('SELECT flow_id, depth FROM ops_made WHERE kind = ? AND ref = ?').get(...x.made) as { flow_id: number; depth: number } | undefined) : undefined
            if (this.publish(x.type, `${x.type}:${S(x.data.id)}${REPEATS.has(x.type) ? `:${S(r.mark)}` : ''}`, x.data, { at: S(r.mark), causedBy: made?.flow_id ?? null, depth: made?.depth ?? 0 })) n++
          }
          const end = rows.length ? S(rows[rows.length - 1].mark) : null
          // A full page of one single moment would never move on; step past it.
          if (end) set.run(s.id, rows.length === MAX_AT_ONCE && end === m.mark ? new Date(Date.parse(end) + 1).toISOString() : end)
          this.problems.delete(s.id)
        } catch (e) { this.problems.set(s.id, (e as Error).message); this.d.log(`event source ${s.id} failed`, e) }
      }
      n += this.clock()
    } finally { this.scanning = false }
    if (n) this.d.changed?.()
    return n
  }

  /** Events that come from time passing rather than from a record changing. */
  private clock(): number {
    let n = 0
    const now = this.now()
    const until = new Date(+now + DAY).toISOString()
    for (const t of this.d.db.prepare('SELECT id, title, priority, due_at, project_id FROM tasks WHERE completed_at IS NULL AND due_at IS NOT NULL AND due_at <= ? AND due_at >= ?').all(until, new Date(+now - DAY).toISOString()) as Row[])
      if (this.publish('task.due', `task.due:${S(t.id)}:${S(t.due_at)}`, { id: S(t.id), title: cut(t.title), priority: t.priority, due: t.due_at, projectId: t.project_id })) n++
    for (const p of this.d.db.prepare("SELECT id, name, due_at FROM projects WHERE status = 'active' AND due_at IS NOT NULL AND due_at <= ? AND due_at >= ?").all(new Date(+now + 7 * DAY).toISOString(), new Date(+now - DAY).toISOString()) as Row[]) {
      const days = Math.max(0, Math.ceil((Date.parse(S(p.due_at)) - +now) / DAY))
      if (this.publish('project.deadline', `project.deadline:${S(p.id)}:${S(p.due_at)}:${days <= 1 ? 1 : 7}`, { id: S(p.id), title: cut(p.name), due: p.due_at, days })) n++
    }
    return n
  }
  prune(): void { const old = new Date(+this.now() - KEEP_DAYS * DAY).toISOString(); this.d.db.prepare('DELETE FROM ops_events WHERE at < ?').run(old); this.d.db.prepare('DELETE FROM ops_made WHERE at < ?').run(old) }
  recent(limit = 50, type?: string): OpsEvent[] {
    return (this.d.db.prepare(`SELECT * FROM ops_events ${type ? 'WHERE type = ?' : ''} ORDER BY id DESC LIMIT ?`).all(...(type ? [type, limit] : [limit])) as Row[]).map((r) => ({ id: Number(r.id), type: r.type as EventType, key: S(r.key), at: S(r.at), data: JSON.parse(S(r.data)), causedBy: r.caused_by as number | null, depth: Number(r.depth) }))
  }
}
