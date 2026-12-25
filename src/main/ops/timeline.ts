// One timeline over everything JARVIS already records. It copies nothing: each source below is a query on the
// module's own table, so the timeline can never disagree with the module. Private content stays out: email and
// message text is not listed, and sensitive memories and encrypted security details appear without their words.
import type Database from 'better-sqlite3'
import type { Target } from '@shared/ops/intent'
import type { Category, Entry, TimelineQuery } from '@shared/ops/timeline'

const ms = (c: string) => `strftime('%Y-%m-%dT%H:%M:%fZ', ${c} / 1000.0, 'unixepoch')`
interface Feed { source: string; table: string; category: Category; /** Columns: at, id, title, detail, ok (1, 0 or NULL), pid. */ sql: string; open: (id: string) => Target | null }
const view = (v: string, focus?: (id: string) => string) => (id: string): Target => ({ view: v, ...(focus ? { focus: focus(id) } : {}) })
const F: Feed[] = [
  { source: 'Tasks', table: 'tasks', category: 'task', sql: "SELECT completed_at AS at, 'd' || id AS id, 'Completed: ' || title AS title, '' AS detail, 1 AS ok, project_id AS pid FROM tasks WHERE completed_at IS NOT NULL UNION ALL SELECT created_at, 'c' || id, 'Added: ' || title, coalesce(notes, ''), NULL, project_id FROM tasks", open: () => ({ deck: 'tasks' }) },
  { source: 'Projects', table: 'projects', category: 'project', sql: "SELECT created_at AS at, 'c' || id AS id, 'Project started: ' || name AS title, description AS detail, NULL AS ok, id AS pid FROM projects UNION ALL SELECT updated_at, 'u' || id, 'Project changed: ' || name, 'Now ' || status, NULL, id FROM projects WHERE updated_at > created_at", open: () => ({ workspace: 'projects' }) },
  { source: 'Notes', table: 'notes', category: 'project', sql: "SELECT updated_at AS at, id, CASE WHEN updated_at > created_at THEN 'Note changed: ' ELSE 'Note: ' END || title AS title, '' AS detail, NULL AS ok, project_id AS pid FROM notes", open: () => ({ deck: 'notes' }) },
  { source: 'Memory', table: 'memories', category: 'memory', sql: "SELECT created_at AS at, 'm' || id AS id, CASE status WHEN 'pending' THEN 'Waiting for your approval: ' ELSE 'Remembered: ' END || CASE WHEN sensitive THEN 'something personal' ELSE substr(content, 1, 200) END AS title, category || CASE WHEN verified THEN ', confirmed' ELSE ', inferred' END AS detail, NULL AS ok, project_id AS pid FROM memories", open: () => ({ deck: 'memory' }) },
  { source: 'Memory', table: 'memory_revisions', category: 'memory', sql: "SELECT r.at AS at, 'r' || r.id AS id, 'Memory ' || replace(r.kind, '_', ' ') || CASE WHEN m.id IS NULL OR m.sensitive THEN '' ELSE ': ' || substr(coalesce(r.after, m.content), 1, 160) END AS title, r.reason AS detail, NULL AS ok, m.project_id AS pid FROM memory_revisions r LEFT JOIN memories m ON m.id = r.memory_id", open: () => ({ deck: 'memory' }) },
  { source: 'Knowledge Graph', table: 'kg_discoveries', category: 'discovery', sql: "SELECT at, id, 'Possible connection: ' || title AS title, why || ' (' || CAST(round(confidence * 100) AS INTEGER) || '% sure, not confirmed)' AS detail, NULL AS ok, NULL AS pid FROM kg_discoveries WHERE access = 'normal'", open: view('knowledge') },
  { source: 'Scientific Intelligence', table: 'sci_events', category: 'discovery', sql: "SELECT at, id, text AS title, kind AS detail, CASE severity WHEN 'error' THEN 0 END AS ok, NULL AS pid FROM sci_events WHERE severity <> 'info'", open: view('science') },
  { source: 'Strategic Intelligence', table: 'strat_opps', category: 'discovery', sql: "SELECT first_seen AS at, id, 'Opportunity: ' || title AS title, summary AS detail, NULL AS ok, project_id AS pid FROM strat_opps", open: view('strategy') },
  { source: 'Research', table: 'reports', category: 'research', sql: "SELECT updated_at AS at, id, CASE status WHEN 'done' THEN 'Report ready: ' WHEN 'error' THEN 'Report failed: ' ELSE 'Researching: ' END || title AS title, coalesce(error, '') AS detail, CASE status WHEN 'done' THEN 1 WHEN 'error' THEN 0 END AS ok, NULL AS pid FROM reports", open: () => ({ deck: 'intel' }) },
  { source: 'Research Workspace', table: 'res_log', category: 'research', sql: 'SELECT l.at, l.id, p.title || \': \' || l.text AS title, \'\' AS detail, NULL AS ok, p.project_id AS pid FROM res_log l JOIN res_projects p ON p.id = l.res_id', open: view('research') },
  { source: 'Agent Workforce', table: 'wf_missions', category: 'agent', sql: "SELECT updated_at AS at, id, 'Mission ' || replace(status, '_', ' ') || ': ' || title AS title, coalesce(error, '') AS detail, CASE status WHEN 'completed' THEN 1 WHEN 'failed' THEN 0 END AS ok, NULL AS pid FROM wf_missions", open: view('workforce', (id) => `mission:${id}`) },
  { source: 'Objectives', table: 'ic_log', category: 'agent', sql: "SELECT l.at, l.id, g.name || ': ' || l.text AS title, l.actor AS detail, NULL AS ok, NULL AS pid FROM ic_log l JOIN goals g ON g.id = l.goal_id", open: view('centre', () => 'objectives') },
  { source: 'Decisions', table: 'ic_decisions', category: 'agent', sql: "SELECT coalesce(decided_at, created_at) AS at, id, CASE status WHEN 'decided' THEN 'Decided: ' ELSE 'Options compared: ' END || question AS title, reason AS detail, NULL AS ok, NULL AS pid FROM ic_decisions WHERE status <> 'dropped'", open: view('centre', (id) => `strategy:${id}`) },
  { source: 'Research Pipeline', table: 'ic_pipeline', category: 'research', sql: "SELECT updated_at AS at, id, CASE stage WHEN 'done' THEN 'Research finished: ' WHEN 'failed' THEN 'Research failed: ' WHEN 'review' THEN 'Research ready to check: ' ELSE 'Research: ' END || question AS title, coalesce(error, '') AS detail, CASE stage WHEN 'done' THEN 1 WHEN 'failed' THEN 0 END AS ok, NULL AS pid FROM ic_pipeline", open: view('centre', (id) => `research:${id}`) },
  { source: 'Tools', table: 'activity_log', category: 'agent', sql: "SELECT created_at AS at, id, CASE status WHEN 'error' THEN 'Failed: ' WHEN 'denied' THEN 'Not allowed: ' ELSE 'Used ' END || replace(tool, '_', ' ') AS title, CASE status WHEN 'ok' THEN '' ELSE coalesce(substr(result, 1, 200), '') END AS detail, CASE status WHEN 'ok' THEN 1 WHEN 'pending' THEN NULL ELSE 0 END AS ok, NULL AS pid FROM activity_log", open: () => ({ deck: 'activity' }) },
  { source: 'Background jobs', table: 'job_events', category: 'automation', sql: "SELECT e.at, e.id, CASE e.status WHEN 'failed' THEN 'Failed: ' ELSE 'Finished: ' END || j.title AS title, CASE e.status WHEN 'failed' THEN substr(e.message, 1, 300) ELSE '' END AS detail, CASE e.status WHEN 'failed' THEN 0 ELSE 1 END AS ok, j.project_id AS pid FROM job_events e JOIN jobs j ON j.id = e.job_id WHERE e.status = 'failed' OR (e.status = 'completed' AND j.origin <> 'system')", open: () => ({ deck: 'automations' }) },
  { source: 'Workflows', table: 'ops_runs', category: 'automation', sql: "SELECT started_at AS at, id, 'Workflow ' || CASE status WHEN 'done' THEN 'finished: ' WHEN 'failed' THEN 'failed: ' ELSE status || ': ' END || name AS title, coalesce(error, '') AS detail, CASE status WHEN 'done' THEN 1 WHEN 'failed' THEN 0 END AS ok, NULL AS pid FROM ops_runs WHERE test = 0", open: view('command', (id) => `flows:run:${id}`) },
  { source: 'Automation rules', table: 'autonomy_rule_runs', category: 'automation', sql: "SELECT r.at, r.id, coalesce(a.name, 'A removed rule') AS title, r.detail, r.ok, NULL AS pid FROM autonomy_rule_runs r LEFT JOIN autonomy_rules a ON a.id = r.rule_id", open: view('strategy') },
  { source: 'File Intelligence', table: 'fi_events', category: 'file', sql: "SELECT at, id, 'File ' || kind || ': ' || name AS title, path AS detail, NULL AS ok, NULL AS pid FROM fi_events", open: view('files') },
  { source: 'Document Centre', table: 'doc_ops', category: 'file', sql: "SELECT at, id, kind || ' ' || status || ': ' || coalesce(src, dst, '') AS title, reason AS detail, CASE status WHEN 'done' THEN 1 WHEN 'failed' THEN 0 END AS ok, NULL AS pid FROM doc_ops WHERE at IS NOT NULL", open: view('documents') },
  { source: 'Anomaly Detection', table: 'anom_anomalies', category: 'security', sql: `SELECT ${ms('detected_at')} AS at, id, title, severity || ' · ' || observed AS detail, NULL AS ok, NULL AS pid FROM anom_anomalies`, open: view('anomaly') },
  { source: 'Cybersecurity Centre', table: 'sec_events', category: 'security', sql: `SELECT ${ms('at')} AS at, id, title, severity AS detail, NULL AS ok, NULL AS pid FROM sec_events`, open: view('security') },
  { source: 'Notion', table: 'notion_events', category: 'integration', sql: "SELECT at, id, 'Notion page ' || kind || ': ' || title AS title, '' AS detail, NULL AS ok, NULL AS pid FROM notion_events", open: view('notion') },
  { source: 'JARVIS Evolution', table: 'sii_history', category: 'system', sql: "SELECT at, id, title, substr(detail, 1, 300) AS detail, NULL AS ok, NULL AS pid FROM sii_history WHERE domain = 'evolution'", open: view('evolution') },
  { source: 'Software Engineering', table: 'dev_tasks', category: 'project', sql: "SELECT updated_at AS at, id, 'Coding task ' || stage || ': ' || substr(objective, 1, 160) AS title, coalesce(error, '') AS detail, CASE WHEN error IS NOT NULL THEN 0 END AS ok, NULL AS pid FROM dev_tasks", open: view('dev') },
  { source: 'Notifications', table: 'notifications', category: 'system', sql: "SELECT created_at AS at, id, title, body AS detail, CASE level WHEN 'error' THEN 0 END AS ok, NULL AS pid FROM notifications WHERE kind NOT IN ('job', 'science', 'task-due', 'anomaly', 'security', 'workflow') OR level = 'error'", open: () => ({ deck: 'alerts' }) },
  { source: 'Contacts', table: 'contact_interactions', category: 'people', sql: "SELECT i.occurred_at AS at, i.id, 'You and ' || c.name || ': ' || i.kind AS title, i.summary AS detail, NULL AS ok, NULL AS pid FROM contact_interactions i JOIN contacts c ON c.id = i.contact_id", open: view('contacts') }
]
export class Timeline {
  constructor(private db: Database.Database, private log: (m: string, e?: unknown) => void) {}
  private tables: Set<string> | null = null
  private has(t: string): boolean { this.tables ??= new Set((this.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((x) => x.name)); return this.tables.has(t) }
  sources(): string[] { return [...new Set(F.filter((f) => this.has(f.table)).map((f) => f.source))].sort() }
  query(q: TimelineQuery = {}): { entries: Entry[]; more: boolean; missing: string[] } {
    const limit = Math.min(200, q.limit ?? 60)
    const all: Entry[] = []
    const missing: string[] = []
    const names = new Map((this.db.prepare('SELECT id, name FROM projects').all() as { id: number; name: string }[]).map((p) => [p.id, p.name]))
    for (const f of F) {
      if (!this.has(f.table) || (q.categories?.length && !q.categories.includes(f.category)) || (q.source && q.source !== f.source)) continue
      const w: string[] = ['at IS NOT NULL'], a: unknown[] = []
      if (q.before) (w.push('at < ?'), a.push(q.before))
      if (q.from) (w.push('at >= ?'), a.push(q.from))
      if (q.to) (w.push('at < ?'), a.push(q.to))
      if (q.project) (w.push('pid = ?'), a.push(q.project))
      if (q.text?.trim()) { const t = `%${q.text.trim().replace(/[\\%_]/g, '\\$&')}%`; w.push("(title LIKE ? ESCAPE '\\' OR detail LIKE ? ESCAPE '\\')"); a.push(t, t) }
      try {
        for (const r of this.db.prepare(`SELECT at, id, title, detail, ok, pid FROM (${f.sql}) WHERE ${w.join(' AND ')} ORDER BY at DESC LIMIT ?`).all(...a, limit + 1) as Record<string, unknown>[]) {
          const id = String(r.id)
          all.push({ id: `${f.table}:${id}`, at: String(r.at), category: f.category, source: f.source, title: String(r.title ?? '').slice(0, 300), detail: String(r.detail ?? '').slice(0, 400), ok: r.ok === null ? null : !!r.ok, project: r.pid ? (names.get(Number(r.pid)) ?? null) : null, open: f.open(id) })
        }
      } catch (e) { missing.push(f.source); this.log(`timeline source ${f.source} failed`, e) }
    }
    all.sort((x, y) => (x.at < y.at ? 1 : x.at > y.at ? -1 : 0))
    return { entries: all.slice(0, limit), more: all.length > limit, missing }
  }
}
