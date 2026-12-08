import type { Migration } from './types'

export const m0005: Migration = {
    id: 5,
    name: 'core-intelligence',
    // Bookmarks (timeline), project deadlines and milestones (synced), and the Second Brain index of
    // the user's authorized folders (this Mac only: paths and contents never leave the device).
    sql: `
ALTER TABLE conversations ADD COLUMN bookmarked INTEGER NOT NULL DEFAULT 0;
ALTER TABLE projects ADD COLUMN due_at TEXT;
ALTER TABLE projects ADD COLUMN milestones TEXT NOT NULL DEFAULT '[]';
DROP TRIGGER conversations_sync_au;
CREATE TRIGGER conversations_sync_au AFTER UPDATE OF title, summary, summarized_through, extracted_through, updated_at, bookmarked ON conversations WHEN (SELECT applying FROM sync_flags) = 0 BEGIN
  UPDATE conversations SET dirty = 1, changed_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = new.id;
END;
DROP TRIGGER projects_sync_au;
CREATE TRIGGER projects_sync_au AFTER UPDATE OF name, description, status, color, updated_at, due_at, milestones ON projects WHEN (SELECT applying FROM sync_flags) = 0 BEGIN
  UPDATE projects SET dirty = 1, changed_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = new.id;
END;
CREATE TABLE doc_files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  path TEXT NOT NULL UNIQUE,
  folder TEXT NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  size INTEGER NOT NULL,
  mtime TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  chars INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  indexed_at TEXT NOT NULL
);
CREATE INDEX doc_files_hash ON doc_files(sha256);
CREATE TABLE doc_chunks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  file_id INTEGER NOT NULL REFERENCES doc_files(id) ON DELETE CASCADE,
  ord INTEGER NOT NULL,
  text TEXT NOT NULL,
  embedding BLOB
);
CREATE INDEX doc_chunks_file ON doc_chunks(file_id, ord);
CREATE VIRTUAL TABLE doc_chunks_fts USING fts5(text, content='doc_chunks', content_rowid='id', tokenize='porter unicode61');
CREATE TRIGGER doc_chunks_ai AFTER INSERT ON doc_chunks BEGIN
  INSERT INTO doc_chunks_fts(rowid, text) VALUES (new.id, new.text);
END;
CREATE TRIGGER doc_chunks_ad AFTER DELETE ON doc_chunks BEGIN
  INSERT INTO doc_chunks_fts(doc_chunks_fts, rowid, text) VALUES ('delete', old.id, old.text);
END;
`
  }
