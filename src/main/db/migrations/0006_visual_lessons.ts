import type { Migration } from './types'

export const m0006: Migration = {
    id: 6,
    name: 'visual-lessons',
    // Saved Visual Intelligence lessons (this Mac): the resolved visualization and its state, as JSON.
    sql: `
CREATE TABLE visual_lessons (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  kind TEXT NOT NULL,
  doc TEXT NOT NULL,
  state TEXT NOT NULL,
  compare TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX visual_lessons_updated_idx ON visual_lessons(updated_at);
`
  }
