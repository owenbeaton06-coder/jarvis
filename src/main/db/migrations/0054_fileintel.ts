import type { Migration } from './types'

export const m0054: Migration = {
  id: 54,
  name: 'fileintel',
  // Universal File Intelligence extends the Second Brain index (doc_files / doc_chunks). Additive only.
  sql: `
ALTER TABLE doc_files ADD COLUMN type TEXT NOT NULL DEFAULT 'other';
ALTER TABLE doc_files ADD COLUMN created TEXT;
ALTER TABLE doc_files ADD COLUMN ino TEXT;
ALTER TABLE doc_files ADD COLUMN category TEXT NOT NULL DEFAULT 'other';
ALTER TABLE doc_files ADD COLUMN state TEXT NOT NULL DEFAULT 'pending';
ALTER TABLE doc_files ADD COLUMN sensitive TEXT NOT NULL DEFAULT '[]';
ALTER TABLE doc_files ADD COLUMN topics TEXT NOT NULL DEFAULT '[]';
ALTER TABLE doc_files ADD COLUMN people TEXT NOT NULL DEFAULT '[]';
ALTER TABLE doc_files ADD COLUMN orgs TEXT NOT NULL DEFAULT '[]';
ALTER TABLE doc_files ADD COLUMN sig BLOB;
ALTER TABLE doc_files ADD COLUMN phash TEXT;
ALTER TABLE doc_files ADD COLUMN ocr INTEGER NOT NULL DEFAULT 0;
CREATE INDEX doc_files_type ON doc_files(type);
CREATE INDEX doc_files_size ON doc_files(size);
CREATE INDEX doc_files_mtime ON doc_files(mtime);
CREATE INDEX doc_files_ino ON doc_files(ino);
CREATE TABLE fi_events (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, kind TEXT NOT NULL, path TEXT NOT NULL, from_path TEXT, name TEXT NOT NULL);
CREATE INDEX fi_events_at ON fi_events(at);
CREATE TABLE fi_links (a INTEGER NOT NULL REFERENCES doc_files(id) ON DELETE CASCADE, b INTEGER NOT NULL REFERENCES doc_files(id) ON DELETE CASCADE, kind TEXT NOT NULL, why TEXT NOT NULL, strength REAL NOT NULL, PRIMARY KEY (a, b, kind)) WITHOUT ROWID;
CREATE INDEX fi_links_b ON fi_links(b);
CREATE TABLE fi_audit (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, action TEXT NOT NULL, detail TEXT NOT NULL);
CREATE TABLE fi_dismissed (key TEXT PRIMARY KEY, at TEXT NOT NULL);
CREATE TABLE fi_kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`
}
