import type { Migration } from './types'

export const m0002: Migration = {
    id: 2,
    name: 'jarvis-2.0',
    sql: `
ALTER TABLE tasks ADD COLUMN list_name TEXT NOT NULL DEFAULT 'Inbox';
ALTER TABLE notes ADD COLUMN category TEXT NOT NULL DEFAULT 'General';
CREATE TABLE reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('web','news','company','compare','document')),
  query TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  citations TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL CHECK (status IN ('running','done','error')),
  error TEXT,
  conversation_id INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX reports_created_idx ON reports(created_at);
`
  }
