import type { Migration } from './types'

export const m0042: Migration = {
  id: 42,
  name: 'devusage',
  // Development Analytics: Claude Code responses (from local logs; kept even after Claude prunes them) and
  // append-only subscription limit readings. No prompt or code content is stored.
  sql: `
CREATE TABLE du_messages (key TEXT PRIMARY KEY, ts TEXT NOT NULL, day TEXT NOT NULL, session TEXT NOT NULL, project TEXT NOT NULL, model TEXT NOT NULL,
  input INTEGER NOT NULL, cache_write INTEGER NOT NULL, cache_read INTEGER NOT NULL, output INTEGER NOT NULL,
  c_input REAL NOT NULL, c_write REAL NOT NULL, c_read REAL NOT NULL, c_output REAL NOT NULL);
CREATE INDEX du_messages_day ON du_messages(day);
CREATE TABLE du_limits (ts TEXT NOT NULL, window TEXT NOT NULL, pct REAL NOT NULL, resets_at TEXT, source TEXT NOT NULL, PRIMARY KEY (ts, window));
CREATE TABLE du_files (path TEXT PRIMARY KEY, stamp TEXT NOT NULL);
CREATE TABLE du_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`
}
