import type { Migration } from './types'

export const m0040: Migration = {
  id: 40,
  name: 'comms',
  // Communications (VOICE): AI phone calls placed through Bland (with their transcript, summary, cost and
  // outcome), calls handed to the user's iPhone, iMessages JARVIS sent, and communication settings. The
  // Messages database itself is never copied: it is read in place, read-only, when needed.
  sql: `
CREATE TABLE comm_calls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider TEXT NOT NULL,
  external_id TEXT,
  to_number TEXT NOT NULL,
  task TEXT NOT NULL,
  first_sentence TEXT,
  voice TEXT,
  record INTEGER NOT NULL DEFAULT 0,
  max_minutes INTEGER,
  status TEXT NOT NULL,
  queue_status TEXT,
  answered_by TEXT,
  call_length REAL,
  price REAL,
  summary TEXT,
  transcript TEXT,
  recording_url TEXT,
  error TEXT,
  origin TEXT NOT NULL DEFAULT 'user',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  ended_at TEXT
);
CREATE INDEX comm_calls_status ON comm_calls(status, created_at);
CREATE TABLE comm_sent (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  service TEXT NOT NULL,
  recipient TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL,
  error TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE comm_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`
}
