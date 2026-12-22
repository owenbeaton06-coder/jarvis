import type { Migration } from './types'

export const m0047: Migration = {
  id: 47,
  name: 'devcentre',
  // Development Centre. Additive only.
  // dev_tasks — orchestrated engineering tasks (plan → approve → implement → check → test → review → report).
  // dev_test_runs — test history per project (counts parsed from real runner output).
  sql: `
CREATE TABLE dev_tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  root TEXT NOT NULL,
  objective TEXT NOT NULL,
  mode TEXT NOT NULL,
  stage TEXT NOT NULL,
  resume_stage TEXT,
  plan TEXT,
  report TEXT,
  review TEXT,
  files TEXT NOT NULL DEFAULT '[]',
  diagnostics TEXT,
  tests TEXT,
  error TEXT,
  cost_usd REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX dev_tasks_root_idx ON dev_tasks(root, id);
CREATE TABLE dev_test_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  root TEXT NOT NULL,
  target TEXT NOT NULL,
  runner TEXT NOT NULL,
  passed INTEGER NOT NULL,
  failed INTEGER NOT NULL,
  skipped INTEGER NOT NULL,
  ok INTEGER NOT NULL,
  failures TEXT NOT NULL DEFAULT '[]',
  ms INTEGER NOT NULL,
  output TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX dev_test_runs_root_idx ON dev_test_runs(root, id);
`
}
