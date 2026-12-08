import type { Migration } from './types'

export const m0013: Migration = {
    id: 13,
    name: 'archive',
    // ARCHIVE CENTRE: one row per stored original (unique by content hash, so the same file is never
    // stored twice), user collections (an item can be in many without copying it), the folders the
    // user authorized for import, and a search index over names, tags, descriptions, on-device labels
    // and the text read from images. Local to this Mac: media is not synced.
    sql: `
CREATE TABLE media_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  hash TEXT NOT NULL,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  original_name TEXT NOT NULL,
  ext TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  storage TEXT NOT NULL DEFAULT 'local',
  rel_path TEXT NOT NULL,
  thumb TEXT,
  preview TEXT,
  width INTEGER,
  height INTEGER,
  duration_ms INTEGER,
  has_audio INTEGER,
  codec TEXT,
  taken_at TEXT,
  file_created_at TEXT,
  added_at TEXT NOT NULL,
  modified_at TEXT NOT NULL,
  source TEXT NOT NULL,
  source_path TEXT,
  camera TEXT,
  software TEXT,
  embedded TEXT,
  category TEXT,
  category_manual TEXT,
  labels TEXT NOT NULL DEFAULT '[]',
  ocr TEXT NOT NULL DEFAULT '',
  faces INTEGER,
  description TEXT NOT NULL DEFAULT '',
  description_source TEXT,
  suggested TEXT NOT NULL DEFAULT '[]',
  tags TEXT NOT NULL DEFAULT '[]',
  favourite INTEGER NOT NULL DEFAULT 0,
  trashed_at TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  analysis TEXT NOT NULL DEFAULT 'off',
  error TEXT
);
CREATE UNIQUE INDEX media_items_hash_idx ON media_items(hash);
CREATE INDEX media_items_added_idx ON media_items(added_at);
CREATE INDEX media_items_created_idx ON media_items(coalesce(taken_at, file_created_at, added_at));
CREATE INDEX media_items_status_idx ON media_items(status, analysis);
CREATE TABLE media_collections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  description TEXT NOT NULL DEFAULT '',
  cover_id INTEGER REFERENCES media_items(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE media_collection_items (
  collection_id INTEGER NOT NULL REFERENCES media_collections(id) ON DELETE CASCADE,
  media_id INTEGER NOT NULL REFERENCES media_items(id) ON DELETE CASCADE,
  added_at TEXT NOT NULL,
  PRIMARY KEY (collection_id, media_id)
);
CREATE INDEX media_collection_items_media_idx ON media_collection_items(media_id);
CREATE TABLE media_folders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  path TEXT NOT NULL UNIQUE,
  auto INTEGER NOT NULL DEFAULT 0,
  added_at TEXT NOT NULL,
  last_scan TEXT,
  imported INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE media_seen (
  path TEXT PRIMARY KEY,
  size INTEGER NOT NULL,
  mtime TEXT NOT NULL,
  media_id INTEGER
);
CREATE VIRTUAL TABLE media_fts USING fts5(name, original_name, description, tags, labels, ocr, category, tokenize = 'porter unicode61');
`
  }
