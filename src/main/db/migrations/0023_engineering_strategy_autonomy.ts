import type { Migration } from './types'

export const m0023: Migration = {
    id: 23,
    name: 'engineering_strategy_autonomy',
    // SOFTWARE ENGINEERING INTELLIGENCE (connected repositories, their knowledge graph, durable tasks
    // with timelines, bug history), STRATEGIC INTELLIGENCE (discovery evidence de-duplicated by link,
    // opportunities with multi-dimensional evaluations, scans) and the shared AUTONOMY layer (audit
    // trail of autonomous actions, automation rules and their runs).
    sql: `
CREATE TABLE eng_projects (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, root TEXT NOT NULL UNIQUE, summary TEXT, analyzed_at TEXT, branch TEXT, watching INTEGER NOT NULL DEFAULT 0, origin TEXT NOT NULL DEFAULT 'connected', jarvis_project_id INTEGER, created_at TEXT NOT NULL);
CREATE TABLE eng_files (project_id INTEGER NOT NULL REFERENCES eng_projects(id) ON DELETE CASCADE, path TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (project_id, path));
CREATE TABLE eng_tasks (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL REFERENCES eng_projects(id) ON DELETE CASCADE, kind TEXT NOT NULL, objective TEXT NOT NULL, stage TEXT NOT NULL, input TEXT NOT NULL DEFAULT '{}', branch TEXT, worktree TEXT, base_commit TEXT, agent TEXT, plan TEXT, report TEXT, error TEXT, tests TEXT, findings TEXT NOT NULL DEFAULT '[]', files_changed TEXT NOT NULL DEFAULT '[]', rollback_available INTEGER NOT NULL DEFAULT 0, job_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, finished_at TEXT);
CREATE INDEX eng_tasks_project_idx ON eng_tasks(project_id, id);
CREATE TABLE eng_events (id INTEGER PRIMARY KEY AUTOINCREMENT, task_id INTEGER NOT NULL REFERENCES eng_tasks(id) ON DELETE CASCADE, at TEXT NOT NULL, kind TEXT NOT NULL, agent TEXT, text TEXT NOT NULL, file TEXT);
CREATE INDEX eng_events_task_idx ON eng_events(task_id, id);
CREATE TABLE eng_bugs (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL REFERENCES eng_projects(id) ON DELETE CASCADE, title TEXT NOT NULL, error TEXT NOT NULL, root_cause TEXT, components TEXT NOT NULL DEFAULT '[]', fix TEXT, tests TEXT, status TEXT NOT NULL, task_id INTEGER, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE strat_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE strat_evidence (id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL, url TEXT NOT NULL UNIQUE, title TEXT NOT NULL, text TEXT NOT NULL, author TEXT, published_at TEXT, engagement INTEGER NOT NULL DEFAULT 0, category TEXT NOT NULL, needs TEXT NOT NULL DEFAULT '[]', credibility TEXT NOT NULL, terms TEXT NOT NULL DEFAULT '[]', collected_at TEXT NOT NULL, opportunity_id INTEGER);
CREATE INDEX strat_evidence_opp_idx ON strat_evidence(opportunity_id, collected_at);
CREATE TABLE strat_opps (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, category TEXT NOT NULL, summary TEXT NOT NULL, terms TEXT NOT NULL, status TEXT NOT NULL, dims TEXT NOT NULL, priority REAL NOT NULL, report TEXT, report_by TEXT, research TEXT NOT NULL DEFAULT '[]', competitors INTEGER, project_id INTEGER, eng_project_id INTEGER, history TEXT NOT NULL DEFAULT '[]', first_seen TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE strat_scans (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, finished_at TEXT, sources TEXT NOT NULL, new_evidence INTEGER NOT NULL, new_opportunities INTEGER NOT NULL, updated_opportunities INTEGER NOT NULL, status TEXT NOT NULL, note TEXT NOT NULL DEFAULT '');
CREATE TABLE autonomy_audit (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, module TEXT NOT NULL, action TEXT NOT NULL, level TEXT NOT NULL, what TEXT NOT NULL, why TEXT NOT NULL, target TEXT, files TEXT NOT NULL DEFAULT '[]', tests TEXT, result TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', rollback TEXT);
CREATE INDEX autonomy_audit_idx ON autonomy_audit(module, id);
CREATE TABLE autonomy_rules (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, trigger TEXT NOT NULL, schedule TEXT, action TEXT NOT NULL, conditions TEXT NOT NULL DEFAULT '{}', enabled INTEGER NOT NULL DEFAULT 1, last_run_at TEXT, runs INTEGER NOT NULL DEFAULT 0, failures INTEGER NOT NULL DEFAULT 0);
CREATE TABLE autonomy_rule_runs (id INTEGER PRIMARY KEY AUTOINCREMENT, rule_id INTEGER NOT NULL, at TEXT NOT NULL, ok INTEGER NOT NULL, detail TEXT NOT NULL);
`
  }
