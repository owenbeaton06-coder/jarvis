import type { Migration } from './types'

export const m0007: Migration = {
    id: 7,
    name: 'jobs',
    // Durable jobs (operational memory): one table for everything JARVIS does on its own schedule,
    // with leases (one runner at a time), idempotency keys (no duplicate work) and an event history.
    sql: `
CREATE TABLE jobs (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  objective TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL,
  priority INTEGER NOT NULL DEFAULT 3,
  target TEXT NOT NULL DEFAULT 'any',
  run_at TEXT,
  deadline TEXT,
  recur TEXT,
  payload TEXT NOT NULL DEFAULT '{}',
  requires_approval INTEGER NOT NULL DEFAULT 0,
  idempotency_key TEXT UNIQUE,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  lease_owner TEXT,
  lease_until TEXT,
  last_error TEXT,
  result TEXT,
  verified INTEGER,
  parent_id TEXT,
  project_id INTEGER,
  origin TEXT NOT NULL DEFAULT 'user',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT
);
CREATE INDEX jobs_due_idx ON jobs(status, run_at);
CREATE TABLE job_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  status TEXT NOT NULL,
  message TEXT NOT NULL
);
CREATE INDEX job_events_job_idx ON job_events(job_id, at);
CREATE INDEX job_events_at_idx ON job_events(at);
`
  }
