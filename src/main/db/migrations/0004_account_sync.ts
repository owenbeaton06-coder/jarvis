import type { Migration } from './types'

/**
 * Migration 4 (frozen: later changes need a new migration). Every synced table gets a global
 * uid, a dirty flag and a change time maintained by triggers, so repositories need no changes.
 * Deletes leave tombstones. Rows written by the sync engine itself are excluded by raising
 * sync_flags.applying inside its transaction.
 */
function syncMigration(): string {
  const NOW = `strftime('%Y-%m-%dT%H:%M:%fZ','now')`
  const tables: [table: string, entity: string, watch: string[]][] = [
    ['projects', 'project', ['name', 'description', 'status', 'color', 'updated_at']],
    ['conversations', 'conversation', ['title', 'summary', 'summarized_through', 'extracted_through', 'updated_at']],
    ['messages', 'message', ['conversation_id', 'role', 'text', 'content', 'meta']],
    ['memories', 'memory', ['content', 'category', 'source', 'conversation_id', 'status', 'importance', 'sensitive', 'expires_at', 'updated_at']],
    ['episodes', 'episode', ['conversation_id', 'title', 'summary', 'started_at', 'updated_at']],
    ['tasks', 'task', ['title', 'notes', 'priority', 'due_at', 'list_name', 'completed_at', 'project_id']],
    ['notes', 'note', ['title', 'body', 'tags', 'category', 'project_id', 'updated_at']],
    ['reports', 'report', ['title', 'kind', 'query', 'body', 'citations', 'status', 'error', 'conversation_id', 'updated_at']],
    ['notifications', 'notification', ['kind', 'title', 'body', 'level', 'read_at']],
    ['activity_log', 'activity', ['tool', 'args', 'status', 'approved_by', 'result']]
  ]
  const applying = '(SELECT applying FROM sync_flags) = 0'
  let sql = `
CREATE TABLE projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','done','archived')),
  color TEXT NOT NULL DEFAULT 'cyan',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  level TEXT NOT NULL DEFAULT 'info' CHECK (level IN ('info','warn','error')),
  read_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX notifications_created_idx ON notifications(created_at);
ALTER TABLE tasks ADD COLUMN project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL;
ALTER TABLE notes ADD COLUMN project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL;
CREATE TABLE sync_flags (applying INTEGER NOT NULL);
INSERT INTO sync_flags (applying) VALUES (0);
CREATE TABLE sync_meta (entity TEXT NOT NULL, uid TEXT NOT NULL, rev INTEGER NOT NULL, base TEXT, PRIMARY KEY (entity, uid));
CREATE TABLE sync_tombstones (entity TEXT NOT NULL, uid TEXT NOT NULL, deleted_at TEXT NOT NULL, PRIMARY KEY (entity, uid));
CREATE TABLE sync_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`
  // Full-text index triggers only need to run when indexed text changes. Restricting them also keeps
  // the sync triggers' bookkeeping updates (uid, dirty) from touching the index mid-insert.
  const fts: [table: string, cols: string[]][] = [
    ['memories', ['content', 'category']],
    ['notes', ['title', 'body', 'tags']],
    ['episodes', ['title', 'summary']]
  ]
  for (const [t, cols] of fts) {
    sql += `
DROP TRIGGER ${t}_au;
CREATE TRIGGER ${t}_au AFTER UPDATE OF ${cols.join(', ')} ON ${t} BEGIN
  INSERT INTO ${t}_fts(${t}_fts, rowid, ${cols.join(', ')}) VALUES ('delete', old.id, ${cols.map((c) => `old.${c}`).join(', ')});
  INSERT INTO ${t}_fts(rowid, ${cols.join(', ')}) VALUES (new.id, ${cols.map((c) => `new.${c}`).join(', ')});
END;
`
  }
  for (const [t, entity, watch] of tables) {
    // Episodes are one per conversation, so their uid derives from the conversation's: two devices
    // summarizing the same conversation update one record instead of colliding.
    const uid = t === 'episodes' ? `(SELECT uid || '.ep' FROM conversations WHERE id = new.conversation_id)` : `lower(hex(randomblob(16)))`
    sql += `
ALTER TABLE ${t} ADD COLUMN uid TEXT;
ALTER TABLE ${t} ADD COLUMN dirty INTEGER NOT NULL DEFAULT 1;
ALTER TABLE ${t} ADD COLUMN changed_at TEXT;
UPDATE ${t} SET ${t === 'episodes' ? `uid = (SELECT uid || '.ep' FROM conversations c WHERE c.id = episodes.conversation_id)` : 'uid = lower(hex(randomblob(16)))'}, changed_at = ${NOW};
CREATE UNIQUE INDEX ${t}_uid_idx ON ${t}(uid);
CREATE INDEX ${t}_dirty_idx ON ${t}(dirty) WHERE dirty = 1;
CREATE TRIGGER ${t}_sync_ai AFTER INSERT ON ${t} WHEN ${applying} BEGIN
  UPDATE ${t} SET uid = coalesce(new.uid, ${uid}), dirty = 1, changed_at = ${NOW} WHERE id = new.id;
END;
CREATE TRIGGER ${t}_sync_au AFTER UPDATE OF ${watch.join(', ')} ON ${t} WHEN ${applying} BEGIN
  UPDATE ${t} SET dirty = 1, changed_at = ${NOW} WHERE id = new.id;
END;
CREATE TRIGGER ${t}_sync_ad AFTER DELETE ON ${t} WHEN old.uid IS NOT NULL AND ${applying} BEGIN
  INSERT OR REPLACE INTO sync_tombstones (entity, uid, deleted_at) VALUES ('${entity}', old.uid, ${NOW});
END;
`
  }
  sql += `
ALTER TABLE settings ADD COLUMN dirty INTEGER NOT NULL DEFAULT 0;
ALTER TABLE settings ADD COLUMN changed_at TEXT;
UPDATE settings SET dirty = 1, changed_at = ${NOW} WHERE key = 'app';
CREATE TRIGGER settings_sync_ai AFTER INSERT ON settings WHEN new.key = 'app' AND ${applying} BEGIN
  UPDATE settings SET dirty = 1, changed_at = ${NOW} WHERE key = 'app';
END;
CREATE TRIGGER settings_sync_au AFTER UPDATE OF value ON settings WHEN new.key = 'app' AND ${applying} BEGIN
  UPDATE settings SET dirty = 1, changed_at = ${NOW} WHERE key = 'app';
END;
`
  return sql
}

export const m0004: Migration = {
    id: 4,
    name: 'account-sync',
    sql: syncMigration()
  }
