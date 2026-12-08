import type { Migration } from './types'

export const m0022: Migration = {
    id: 22,
    name: 'looks',
    // LOOKSMAXXING INTELLIGENCE (personal presentation and care). Photos are files encrypted at rest
    // (only their metadata is here) with an expiry unless the user saves them; consent records per
    // cloud purpose; analyses keep plain-language results only (never face landmarks or proportions).
    // Routines are Performance Intelligence habits (habit_id); preferences live in long-term memory.
    sql: `
CREATE TABLE looks_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE looks_consents (id INTEGER PRIMARY KEY AUTOINCREMENT, purpose TEXT NOT NULL, scope TEXT NOT NULL CHECK (scope IN ('once','always')), provider TEXT NOT NULL, granted_at TEXT NOT NULL, revoked_at TEXT);
CREATE TABLE looks_images (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, file TEXT NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL, kept INTEGER NOT NULL DEFAULT 0, expires_at TEXT, note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL);
CREATE INDEX looks_images_expiry_idx ON looks_images(kept, expires_at);
CREATE TABLE looks_analyses (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, image_id INTEGER, processing TEXT NOT NULL CHECK (processing IN ('local','cloud')), provider TEXT, summary TEXT NOT NULL, data TEXT, created_at TEXT NOT NULL);
CREATE TABLE looks_routines (id INTEGER PRIMARY KEY AUTOINCREMENT, area TEXT NOT NULL, name TEXT NOT NULL, steps TEXT NOT NULL DEFAULT '[]', habit_id INTEGER, created_at TEXT NOT NULL, archived_at TEXT);
CREATE TABLE looks_hairstyles (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, catalog_key TEXT, image_id INTEGER, url TEXT, notes TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL);
CREATE TABLE looks_wardrobe (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, category TEXT NOT NULL, colors TEXT NOT NULL, formality TEXT NOT NULL, season TEXT NOT NULL, pattern TEXT NOT NULL, image_id INTEGER, notes TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL);
CREATE TABLE looks_outfits (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, item_ids TEXT NOT NULL, occasion TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL);
CREATE TABLE looks_products (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, brand TEXT NOT NULL DEFAULT '', category TEXT NOT NULL, ingredients TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', url TEXT, in_use INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
`
  }
