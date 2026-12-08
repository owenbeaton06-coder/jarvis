import type { Migration } from './types'

export const m0010: Migration = {
    id: 10,
    name: 'branches',
    // Branches and the Brain: how long each tool run took (for measured branch performance), and one
    // row per reasoning turn recording which branches the Brain planned, which it actually used,
    // and the outcome. Plus "Savings" and "Investments" categories (money moved, not spent).
    sql: `
ALTER TABLE activity_log ADD COLUMN duration_ms INTEGER;
CREATE TABLE brain_runs (
  id TEXT PRIMARY KEY,
  conversation_id INTEGER,
  origin TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  ms INTEGER,
  status TEXT NOT NULL,
  planned TEXT NOT NULL DEFAULT '[]',
  used TEXT NOT NULL DEFAULT '[]',
  tools INTEGER NOT NULL DEFAULT 0,
  tool_errors INTEGER NOT NULL DEFAULT 0,
  error TEXT
);
CREATE INDEX brain_runs_started_idx ON brain_runs(started_at);
INSERT INTO fin_categories (name, kind, system) SELECT 'Savings', 'transfer', 1 WHERE NOT EXISTS (SELECT 1 FROM fin_categories WHERE name = 'Savings');
INSERT INTO fin_categories (name, kind, system) SELECT 'Investments', 'transfer', 1 WHERE NOT EXISTS (SELECT 1 FROM fin_categories WHERE name = 'Investments');
`
  }
