import type { Migration } from './types'

export const m0044: Migration = {
  id: 44,
  name: 'tickr_intelligence',
  // TICKR 3.0. Additive only: nothing existing is changed or removed. Research reports (append-only,
  // with the evidence snapshot they were built on), analytical calls and their measured outcomes
  // (outcomes are added, calls are never edited), custom watchlists, and explanations on alerts.
  sql: `
CREATE TABLE tickr_research (
  id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, question TEXT NOT NULL, symbols TEXT NOT NULL DEFAULT '',
  fingerprint TEXT NOT NULL, report TEXT NOT NULL, snapshot TEXT NOT NULL DEFAULT '{}', parent_id INTEGER, ai INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX tickr_research_fp_idx ON tickr_research(fingerprint, created_at);
CREATE TABLE tickr_calls (
  id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, ref TEXT NOT NULL, symbol TEXT NOT NULL, exchange TEXT NOT NULL DEFAULT '',
  direction TEXT NOT NULL, confidence TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '', made_at TEXT NOT NULL, payload TEXT NOT NULL DEFAULT '{}',
  UNIQUE(kind, ref)
);
CREATE INDEX tickr_calls_sym_idx ON tickr_calls(symbol, exchange, made_at);
CREATE TABLE tickr_outcomes (
  call_id INTEGER NOT NULL REFERENCES tickr_calls(id), horizon_days INTEGER NOT NULL, verdict TEXT NOT NULL, excess REAL NOT NULL,
  stock_return REAL NOT NULL, bench_return REAL, resolved_at TEXT NOT NULL, PRIMARY KEY (call_id, horizon_days)
);
CREATE TABLE tickr_lists (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL);
CREATE TABLE tickr_list_items (
  list_id INTEGER NOT NULL REFERENCES tickr_lists(id) ON DELETE CASCADE, symbol TEXT NOT NULL, exchange TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', added_at TEXT NOT NULL, PRIMARY KEY (list_id, symbol, exchange)
);
ALTER TABLE fin_alert_log ADD COLUMN body TEXT;
ALTER TABLE fin_alert_log ADD COLUMN severity TEXT;
ALTER TABLE fin_alert_log ADD COLUMN symbol TEXT;
`
}
