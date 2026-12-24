import type { Migration } from './types'

export const m0055: Migration = {
  id: 55,
  name: 'notion-intelligence',
  // Notion Intelligence extends the page index from 0011. An index, not a copy: Notion stays the original,
  // pages are read live when opened, and disconnecting empties all of it. Additive only.
  sql: `
ALTER TABLE notion_pages ADD COLUMN created TEXT;
ALTER TABLE notion_pages ADD COLUMN db_id TEXT;
ALTER TABLE notion_pages ADD COLUMN props TEXT NOT NULL DEFAULT '[]';
ALTER TABLE notion_pages ADD COLUMN schema TEXT NOT NULL DEFAULT '[]';
ALTER TABLE notion_pages ADD COLUMN role TEXT NOT NULL DEFAULT 'other';
ALTER TABLE notion_pages ADD COLUMN status TEXT;
ALTER TABLE notion_pages ADD COLUMN done INTEGER;
ALTER TABLE notion_pages ADD COLUMN due TEXT;
ALTER TABLE notion_pages ADD COLUMN due_name TEXT;
ALTER TABLE notion_pages ADD COLUMN priority TEXT;
ALTER TABLE notion_pages ADD COLUMN state TEXT NOT NULL DEFAULT 'pending';
ALTER TABLE notion_pages ADD COLUMN note TEXT;
ALTER TABLE notion_pages ADD COLUMN sensitive TEXT NOT NULL DEFAULT '[]';
ALTER TABLE notion_pages ADD COLUMN todos TEXT NOT NULL DEFAULT '[]';
ALTER TABLE notion_pages ADD COLUMN links TEXT NOT NULL DEFAULT '[]';
ALTER TABLE notion_pages ADD COLUMN unsupported TEXT NOT NULL DEFAULT '{}';
ALTER TABLE notion_pages ADD COLUMN head INTEGER NOT NULL DEFAULT 0;
ALTER TABLE notion_pages ADD COLUMN read_at TEXT;
ALTER TABLE notion_pages ADD COLUMN seen_at TEXT;
CREATE INDEX notion_pages_parent ON notion_pages(parent);
CREATE INDEX notion_pages_role ON notion_pages(role);
CREATE INDEX notion_pages_state ON notion_pages(state);
CREATE TABLE notion_chunks (id INTEGER PRIMARY KEY AUTOINCREMENT, page TEXT NOT NULL REFERENCES notion_pages(id) ON DELETE CASCADE, ord INTEGER NOT NULL, text TEXT NOT NULL, embedding BLOB);
CREATE INDEX notion_chunks_page ON notion_chunks(page);
CREATE TABLE notion_links (a TEXT NOT NULL REFERENCES notion_pages(id) ON DELETE CASCADE, b TEXT NOT NULL REFERENCES notion_pages(id) ON DELETE CASCADE, kind TEXT NOT NULL, why TEXT NOT NULL, strength REAL NOT NULL, PRIMARY KEY (a, b, kind)) WITHOUT ROWID;
CREATE INDEX notion_links_b ON notion_links(b);
CREATE TABLE notion_events (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, kind TEXT NOT NULL, page TEXT NOT NULL, title TEXT NOT NULL, url TEXT NOT NULL);
CREATE TABLE notion_recent (id TEXT PRIMARY KEY REFERENCES notion_pages(id) ON DELETE CASCADE, at TEXT NOT NULL);
CREATE TABLE notion_kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`
}
