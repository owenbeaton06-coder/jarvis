import type { Migration } from './types'

export const m0048: Migration = {
  id: 48,
  name: 'sysintel',
  // System Intelligence investigation layer. Additive only.
  // sys_history — one row per minute (averages of the live monitor's samples, plus the busiest processes).
  // sys_findings — security / miner / performance findings with evidence (deduplicated by key).
  // sys_audit — every action JARVIS took on the system, who approved it and the result.
  // sys_quarantine — files JARVIS moved aside (with approval) and where they came from, for restore.
  // sys_reports — health assessments and daily summaries.
  sql: `
CREATE TABLE sys_history (
  t INTEGER PRIMARY KEY,
  cpu REAL, mem REAL, gpu REAL, thermal INTEGER, pressure TEXT, swap REAL, battery REAL, net_rx REAL, net_tx REAL, idle INTEGER,
  top TEXT NOT NULL DEFAULT '[]'
);
CREATE TABLE sys_findings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL,
  verdict TEXT NOT NULL,
  subject TEXT NOT NULL,
  path TEXT,
  confidence REAL NOT NULL,
  summary TEXT NOT NULL,
  evidence TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  first_seen TEXT NOT NULL,
  last_seen TEXT NOT NULL
);
CREATE TABLE sys_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT NOT NULL,
  approved_by TEXT NOT NULL,
  result TEXT NOT NULL,
  ok INTEGER NOT NULL
);
CREATE TABLE sys_quarantine (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  original TEXT NOT NULL,
  stored TEXT NOT NULL,
  kind TEXT NOT NULL,
  at TEXT NOT NULL,
  restored_at TEXT
);
CREATE TABLE sys_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  kind TEXT NOT NULL,
  score INTEGER,
  summary TEXT NOT NULL,
  detail TEXT NOT NULL
);
`
}
