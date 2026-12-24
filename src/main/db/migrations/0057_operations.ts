import type { Migration } from './types'

export const m0057: Migration = {
  id: 57,
  name: 'operations-and-research',
  // The Event Hub, workflows, command history, health measurements and the Research Workspace. Additive only.
  sql: `
CREATE TABLE ops_events (id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, key TEXT NOT NULL UNIQUE, at TEXT NOT NULL, data TEXT NOT NULL, caused_by INTEGER, depth INTEGER NOT NULL DEFAULT 0);
CREATE INDEX ops_events_at ON ops_events(at);
CREATE TABLE ops_marks (source TEXT PRIMARY KEY, mark TEXT NOT NULL);
CREATE TABLE ops_made (kind TEXT NOT NULL, ref TEXT NOT NULL, flow_id INTEGER NOT NULL, depth INTEGER NOT NULL, at TEXT NOT NULL, PRIMARY KEY (kind, ref));
CREATE TABLE ops_flows (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', enabled INTEGER NOT NULL DEFAULT 0, graph TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, template TEXT, paused TEXT, next_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE ops_flow_versions (flow_id INTEGER NOT NULL REFERENCES ops_flows(id) ON DELETE CASCADE, version INTEGER NOT NULL, graph TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (flow_id, version));
CREATE TABLE ops_runs (id INTEGER PRIMARY KEY AUTOINCREMENT, flow_id INTEGER NOT NULL REFERENCES ops_flows(id) ON DELETE CASCADE, name TEXT NOT NULL, status TEXT NOT NULL, test INTEGER NOT NULL DEFAULT 0, graph TEXT NOT NULL, event TEXT NOT NULL, vars TEXT NOT NULL DEFAULT '{}', depth INTEGER NOT NULL DEFAULT 0, started_at TEXT NOT NULL, finished_at TEXT, error TEXT);
CREATE INDEX ops_runs_flow ON ops_runs(flow_id, id);
CREATE INDEX ops_runs_status ON ops_runs(status);
CREATE TABLE ops_steps (run_id INTEGER NOT NULL REFERENCES ops_runs(id) ON DELETE CASCADE, node TEXT NOT NULL, status TEXT NOT NULL, port TEXT, attempts INTEGER NOT NULL DEFAULT 0, wake_at TEXT, ask TEXT, input TEXT, output TEXT, error TEXT, started_at TEXT, finished_at TEXT, PRIMARY KEY (run_id, node));
CREATE TABLE ops_commands (id INTEGER PRIMARY KEY AUTOINCREMENT, text TEXT NOT NULL UNIQUE, intent TEXT NOT NULL, at TEXT NOT NULL, uses INTEGER NOT NULL DEFAULT 1);
CREATE TABLE ops_methods (day TEXT NOT NULL, method TEXT NOT NULL, calls INTEGER NOT NULL, errors INTEGER NOT NULL, ms REAL NOT NULL, max_ms REAL NOT NULL, last_error TEXT, PRIMARY KEY (day, method));
CREATE TABLE ops_faults (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, place TEXT NOT NULL, message TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 1, UNIQUE(place, message));
CREATE TABLE ops_vulns (id TEXT NOT NULL, package TEXT NOT NULL, version TEXT NOT NULL, severity TEXT NOT NULL, summary TEXT NOT NULL, fixed TEXT, direct INTEGER NOT NULL, dev INTEGER NOT NULL, seen_at TEXT NOT NULL, PRIMARY KEY (id, package, version));
CREATE TABLE ops_kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE res_projects (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, goal TEXT NOT NULL DEFAULT '', topic TEXT NOT NULL DEFAULT 'General', status TEXT NOT NULL DEFAULT 'active', conclusion TEXT NOT NULL DEFAULT '', project_id INTEGER, report_id INTEGER, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE res_questions (id INTEGER PRIMARY KEY AUTOINCREMENT, res_id INTEGER NOT NULL REFERENCES res_projects(id) ON DELETE CASCADE, text TEXT NOT NULL, answer TEXT NOT NULL DEFAULT '', open INTEGER NOT NULL DEFAULT 1);
CREATE TABLE res_hypotheses (id INTEGER PRIMARY KEY AUTOINCREMENT, res_id INTEGER NOT NULL REFERENCES res_projects(id) ON DELETE CASCADE, text TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', decided TEXT NOT NULL DEFAULT '');
CREATE TABLE res_sources (id INTEGER PRIMARY KEY AUTOINCREMENT, res_id INTEGER NOT NULL REFERENCES res_projects(id) ON DELETE CASCADE, title TEXT NOT NULL, url TEXT, doi TEXT, authors TEXT NOT NULL DEFAULT '', publisher TEXT NOT NULL DEFAULT '', year INTEGER, type TEXT NOT NULL, score INTEGER NOT NULL, why TEXT NOT NULL DEFAULT '[]', yours INTEGER NOT NULL DEFAULT 0, origin TEXT NOT NULL DEFAULT 'you', note TEXT NOT NULL DEFAULT '', added_at TEXT NOT NULL);
CREATE INDEX res_sources_res ON res_sources(res_id);
CREATE TABLE res_findings (id INTEGER PRIMARY KEY AUTOINCREMENT, res_id INTEGER NOT NULL REFERENCES res_projects(id) ON DELETE CASCADE, text TEXT NOT NULL, source_id INTEGER REFERENCES res_sources(id) ON DELETE SET NULL, basis TEXT NOT NULL, accepted INTEGER NOT NULL DEFAULT 1, at TEXT NOT NULL);
CREATE INDEX res_findings_res ON res_findings(res_id);
CREATE TABLE res_links (finding_id INTEGER NOT NULL REFERENCES res_findings(id) ON DELETE CASCADE, hypothesis_id INTEGER NOT NULL REFERENCES res_hypotheses(id) ON DELETE CASCADE, stance TEXT NOT NULL, PRIMARY KEY (finding_id, hypothesis_id));
CREATE TABLE res_notes (id INTEGER PRIMARY KEY AUTOINCREMENT, res_id INTEGER NOT NULL REFERENCES res_projects(id) ON DELETE CASCADE, text TEXT NOT NULL, at TEXT NOT NULL);
CREATE TABLE res_log (id INTEGER PRIMARY KEY AUTOINCREMENT, res_id INTEGER NOT NULL REFERENCES res_projects(id) ON DELETE CASCADE, at TEXT NOT NULL, text TEXT NOT NULL);
`
}
