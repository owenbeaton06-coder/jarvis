import type { Migration } from './types'

export const m0021: Migration = {
    id: 21,
    name: 'web_intelligence',
    // WEB INTELLIGENCE: JARVIS's own browser sessions (each with an isolated browsing profile; cookies and
    // sign-ins live in that profile, never here), web tasks with their live timelines, the audit trail of
    // consequential browser actions and approvals, and website monitors with version and change history.
    sql: `
CREATE TABLE web_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active','paused','closed')),
  authorized INTEGER NOT NULL DEFAULT 0,
  tabs TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE web_tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER REFERENCES web_sessions(id) ON DELETE SET NULL,
  kind TEXT NOT NULL,
  objective TEXT NOT NULL,
  status TEXT NOT NULL,
  current TEXT NOT NULL DEFAULT '',
  progress REAL,
  result TEXT,
  error TEXT,
  data TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  finished_at TEXT
);
CREATE INDEX web_tasks_status_idx ON web_tasks(status, id);
CREATE TABLE web_task_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id INTEGER NOT NULL REFERENCES web_tasks(id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  status TEXT NOT NULL,
  action TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  url TEXT,
  shot TEXT,
  error TEXT
);
CREATE INDEX web_task_events_idx ON web_task_events(task_id, id);
CREATE TABLE web_audit (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, session_id INTEGER, task_id INTEGER, action TEXT NOT NULL, detail TEXT NOT NULL, url TEXT NOT NULL DEFAULT '', decision TEXT NOT NULL);
CREATE TABLE web_monitors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  url TEXT NOT NULL,
  label TEXT NOT NULL,
  selector TEXT,
  interval_min INTEGER NOT NULL,
  notify TEXT NOT NULL CHECK (notify IN ('all','significant','none')),
  briefing INTEGER NOT NULL DEFAULT 1,
  render INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  last_checked_at TEXT,
  last_changed_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE web_monitor_versions (id INTEGER PRIMARY KEY AUTOINCREMENT, monitor_id INTEGER NOT NULL REFERENCES web_monitors(id) ON DELETE CASCADE, at TEXT NOT NULL, blocks TEXT NOT NULL);
CREATE INDEX web_monitor_versions_idx ON web_monitor_versions(monitor_id, id);
CREATE TABLE web_monitor_changes (id INTEGER PRIMARY KEY AUTOINCREMENT, monitor_id INTEGER NOT NULL REFERENCES web_monitors(id) ON DELETE CASCADE, at TEXT NOT NULL, summary TEXT NOT NULL, added TEXT NOT NULL, removed TEXT NOT NULL, significant INTEGER NOT NULL, read INTEGER NOT NULL DEFAULT 0);
CREATE INDEX web_monitor_changes_idx ON web_monitor_changes(monitor_id, id);
`
  }
