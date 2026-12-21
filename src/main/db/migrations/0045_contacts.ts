import type { Migration } from './types'

const NOW = `strftime('%Y-%m-%dT%H:%M:%fZ','now')`
const applying = '(SELECT applying FROM sync_flags) = 0'
/** The same account-sync bookkeeping every synced table has (see 0004): uid, dirty flag, tombstones. */
const sync = (t: string, entity: string, watch: string[]) => `
CREATE UNIQUE INDEX ${t}_uid_idx ON ${t}(uid);
CREATE INDEX ${t}_dirty_idx ON ${t}(dirty) WHERE dirty = 1;
CREATE TRIGGER ${t}_sync_ai AFTER INSERT ON ${t} WHEN ${applying} BEGIN
  UPDATE ${t} SET uid = coalesce(new.uid, lower(hex(randomblob(16)))), dirty = 1, changed_at = ${NOW} WHERE id = new.id;
END;
CREATE TRIGGER ${t}_sync_au AFTER UPDATE OF ${watch.join(', ')} ON ${t} WHEN ${applying} BEGIN
  UPDATE ${t} SET dirty = 1, changed_at = ${NOW} WHERE id = new.id;
END;
CREATE TRIGGER ${t}_sync_ad AFTER DELETE ON ${t} WHEN old.uid IS NOT NULL AND ${applying} BEGIN
  INSERT OR REPLACE INTO sync_tombstones (entity, uid, deleted_at) VALUES ('${entity}', old.uid, ${NOW});
END;
`
const CONTACT_COLS = ['name', 'nickname', 'photo', 'birthday', 'phones', 'emails', 'location', 'address', 'category', 'company', 'title', 'socials', 'notes', 'tags', 'dates', 'favorite', 'remind', 'summary', 'summary_at', 'updated_at']

export const m0045: Migration = {
  id: 45,
  name: 'contacts',
  // CONTACTS INTELLIGENCE: a personal CRM on the account (synced to every device like tasks and notes).
  // Additive only. Lists (phones, emails, socials, dates, tags) are JSON text; birthday is YYYY-MM-DD,
  // or --MM-DD when the year is unknown.
  sql: `
CREATE TABLE contacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, nickname TEXT NOT NULL DEFAULT '', photo TEXT NOT NULL DEFAULT '',
  birthday TEXT NOT NULL DEFAULT '', phones TEXT NOT NULL DEFAULT '[]', emails TEXT NOT NULL DEFAULT '[]', location TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '', category TEXT NOT NULL DEFAULT 'Other', company TEXT NOT NULL DEFAULT '', title TEXT NOT NULL DEFAULT '',
  socials TEXT NOT NULL DEFAULT '[]', notes TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '[]', dates TEXT NOT NULL DEFAULT '[]',
  favorite INTEGER NOT NULL DEFAULT 0, remind INTEGER NOT NULL DEFAULT 1, summary TEXT NOT NULL DEFAULT '', summary_at TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  uid TEXT, dirty INTEGER NOT NULL DEFAULT 1, changed_at TEXT
);
CREATE INDEX contacts_name_idx ON contacts(name COLLATE NOCASE);
CREATE TABLE contact_interactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, occurred_at TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL,
  uid TEXT, dirty INTEGER NOT NULL DEFAULT 1, changed_at TEXT
);
CREATE INDEX contact_interactions_contact_idx ON contact_interactions(contact_id, occurred_at);
CREATE TABLE contact_kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
${sync('contacts', 'contact', CONTACT_COLS)}
${sync('contact_interactions', 'interaction', ['contact_id', 'kind', 'occurred_at', 'summary'])}
`
}
