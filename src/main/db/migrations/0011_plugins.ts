import type { Migration } from './types'

export const m0011: Migration = {
    id: 11,
    name: 'plugins',
    // Plugins & Integrations: per-plugin test/sync record, and the Notion mirror (pages shared with
    // the integration: id, title, url, last edited, text excerpt and a hash to skip unchanged pages).
    sql: `
CREATE TABLE plugin_state (
  id TEXT PRIMARY KEY,
  last_test_at TEXT,
  last_test_ok INTEGER,
  last_test_detail TEXT,
  last_sync_at TEXT,
  last_sync_ok_at TEXT,
  last_sync_detail TEXT,
  last_error TEXT
);
CREATE TABLE notion_pages (
  id TEXT PRIMARY KEY,
  object TEXT NOT NULL,
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  parent TEXT,
  last_edited TEXT NOT NULL,
  text TEXT NOT NULL DEFAULT '',
  hash TEXT NOT NULL DEFAULT '',
  synced_at TEXT NOT NULL
);
CREATE INDEX notion_pages_edited_idx ON notion_pages(last_edited);
CREATE VIRTUAL TABLE notion_pages_fts USING fts5(title, text, content='notion_pages', content_rowid='rowid', tokenize='porter unicode61');
CREATE TRIGGER notion_pages_ai AFTER INSERT ON notion_pages BEGIN
  INSERT INTO notion_pages_fts(rowid, title, text) VALUES (new.rowid, new.title, new.text);
END;
CREATE TRIGGER notion_pages_ad AFTER DELETE ON notion_pages BEGIN
  INSERT INTO notion_pages_fts(notion_pages_fts, rowid, title, text) VALUES ('delete', old.rowid, old.title, old.text);
END;
CREATE TRIGGER notion_pages_au AFTER UPDATE ON notion_pages BEGIN
  INSERT INTO notion_pages_fts(notion_pages_fts, rowid, title, text) VALUES ('delete', old.rowid, old.title, old.text);
  INSERT INTO notion_pages_fts(rowid, title, text) VALUES (new.rowid, new.title, new.text);
END;
`
  }
