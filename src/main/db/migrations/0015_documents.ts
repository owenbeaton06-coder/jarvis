import type { Migration } from './types'

export const m0015: Migration = {
    id: 15,
    name: 'documents',
    // DOCUMENT CENTRE: folders the user authorized for organizing (separate from read access), each
    // organization batch with its operations (verified, undoable), standing findings from monitoring,
    // and learned organization preferences. Local to this Mac.
    sql: `
CREATE TABLE doc_folders (
  path TEXT PRIMARY KEY,
  watch INTEGER NOT NULL DEFAULT 1,
  added_at TEXT NOT NULL,
  last_scan TEXT,
  files INTEGER
);
CREATE TABLE doc_batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mode TEXT NOT NULL,
  scope TEXT NOT NULL,
  instruction TEXT NOT NULL DEFAULT '',
  planner TEXT NOT NULL DEFAULT 'rules',
  status TEXT NOT NULL,
  report TEXT,
  created_at TEXT NOT NULL,
  finished_at TEXT,
  undone_at TEXT
);
CREATE TABLE doc_ops (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id INTEGER NOT NULL REFERENCES doc_batches(id) ON DELETE CASCADE,
  op_key TEXT NOT NULL,
  seq INTEGER NOT NULL,
  kind TEXT NOT NULL,
  src TEXT,
  dst TEXT,
  reason TEXT NOT NULL DEFAULT '',
  confidence REAL NOT NULL DEFAULT 1,
  needs_approval INTEGER NOT NULL DEFAULT 0,
  approval TEXT,
  status TEXT NOT NULL,
  error TEXT,
  size INTEGER,
  meta TEXT,
  at TEXT
);
CREATE INDEX doc_ops_batch_idx ON doc_ops(batch_id, seq);
CREATE TABLE doc_findings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL,
  root TEXT NOT NULL,
  title TEXT NOT NULL,
  detail TEXT NOT NULL,
  paths TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  notified_at TEXT
);
CREATE TABLE doc_prefs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  match TEXT NOT NULL,
  value TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'learned',
  created_at TEXT NOT NULL,
  UNIQUE (kind, match)
);
`
  }
