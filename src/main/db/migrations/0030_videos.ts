import type { Migration } from './types'

export const m0030: Migration = {
  id: 30,
  name: 'videos',
  // Videos JARVIS has watched: the evidence (transcript, frames) and what it took from them. Additive.
  sql: `
CREATE TABLE videos (
  id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL UNIQUE, source TEXT NOT NULL, url TEXT, title TEXT NOT NULL,
  channel TEXT, duration REAL NOT NULL DEFAULT 0, published_at TEXT, transcript_source TEXT NOT NULL,
  transcript TEXT NOT NULL DEFAULT '[]', frames TEXT NOT NULL DEFAULT '[]', summary TEXT NOT NULL DEFAULT '',
  key_points TEXT NOT NULL DEFAULT '[]', topics TEXT NOT NULL DEFAULT '[]', gaps TEXT NOT NULL DEFAULT '[]',
  note_id INTEGER, status TEXT NOT NULL, error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX videos_created ON videos(created_at);
`
}
