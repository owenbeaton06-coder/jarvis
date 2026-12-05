// Ordered, append-only migrations. Each runs once inside a transaction.
// FTS5 virtual tables are SQLite-specific; the repository layer hides them so a
// PostgreSQL port can swap in tsvector indexes without touching callers.
export const migrations: { id: number; name: string; sql: string }[] = [
  {
    id: 1,
    name: 'initial',
    sql: `
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE secrets (name TEXT PRIMARY KEY, ciphertext TEXT NOT NULL, hint TEXT, updated_at TEXT NOT NULL);
CREATE TABLE conversations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  summary TEXT,
  summarized_through INTEGER NOT NULL DEFAULT 0,
  extracted_through INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user','assistant')),
  text TEXT NOT NULL,
  content TEXT NOT NULL,
  meta TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX messages_conv_idx ON messages(conversation_id, id);
CREATE TABLE memories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  content TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'general',
  source TEXT NOT NULL CHECK (source IN ('user','extracted','manual')),
  conversation_id INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE VIRTUAL TABLE memories_fts USING fts5(content, category, content='memories', content_rowid='id', tokenize='porter unicode61');
CREATE TRIGGER memories_ai AFTER INSERT ON memories BEGIN
  INSERT INTO memories_fts(rowid, content, category) VALUES (new.id, new.content, new.category);
END;
CREATE TRIGGER memories_ad AFTER DELETE ON memories BEGIN
  INSERT INTO memories_fts(memories_fts, rowid, content, category) VALUES ('delete', old.id, old.content, old.category);
END;
CREATE TRIGGER memories_au AFTER UPDATE ON memories BEGIN
  INSERT INTO memories_fts(memories_fts, rowid, content, category) VALUES ('delete', old.id, old.content, old.category);
  INSERT INTO memories_fts(rowid, content, category) VALUES (new.id, new.content, new.category);
END;
CREATE TABLE tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  notes TEXT,
  priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low','medium','high','critical')),
  due_at TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  tags TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE VIRTUAL TABLE notes_fts USING fts5(title, body, tags, content='notes', content_rowid='id', tokenize='porter unicode61');
CREATE TRIGGER notes_ai AFTER INSERT ON notes BEGIN
  INSERT INTO notes_fts(rowid, title, body, tags) VALUES (new.id, new.title, new.body, new.tags);
END;
CREATE TRIGGER notes_ad AFTER DELETE ON notes BEGIN
  INSERT INTO notes_fts(notes_fts, rowid, title, body, tags) VALUES ('delete', old.id, old.title, old.body, old.tags);
END;
CREATE TRIGGER notes_au AFTER UPDATE ON notes BEGIN
  INSERT INTO notes_fts(notes_fts, rowid, title, body, tags) VALUES ('delete', old.id, old.title, old.body, old.tags);
  INSERT INTO notes_fts(rowid, title, body, tags) VALUES (new.id, new.title, new.body, new.tags);
END;
CREATE TABLE activity_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tool TEXT NOT NULL,
  args TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ok','error','denied','pending')),
  approved_by TEXT CHECK (approved_by IN ('auto','user')),
  result TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX activity_created_idx ON activity_log(created_at);
`
  },
  {
    id: 2,
    name: 'jarvis-2.0',
    sql: `
ALTER TABLE tasks ADD COLUMN list_name TEXT NOT NULL DEFAULT 'Inbox';
ALTER TABLE notes ADD COLUMN category TEXT NOT NULL DEFAULT 'General';
CREATE TABLE reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('web','news','company','compare','document')),
  query TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  citations TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL CHECK (status IN ('running','done','error')),
  error TEXT,
  conversation_id INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX reports_created_idx ON reports(created_at);
`
  },
  {
    id: 3,
    name: 'semantic-memory',
    sql: `
ALTER TABLE memories ADD COLUMN status TEXT NOT NULL DEFAULT 'active';
ALTER TABLE memories ADD COLUMN importance INTEGER NOT NULL DEFAULT 2;
ALTER TABLE memories ADD COLUMN sensitive INTEGER NOT NULL DEFAULT 0;
ALTER TABLE memories ADD COLUMN expires_at TEXT;
ALTER TABLE memories ADD COLUMN last_used_at TEXT;
ALTER TABLE memories ADD COLUMN use_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE memories ADD COLUMN embedding BLOB;
CREATE TABLE episodes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation_id INTEGER NOT NULL UNIQUE,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  embedding BLOB,
  started_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE VIRTUAL TABLE episodes_fts USING fts5(title, summary, content='episodes', content_rowid='id', tokenize='porter unicode61');
CREATE TRIGGER episodes_ai AFTER INSERT ON episodes BEGIN
  INSERT INTO episodes_fts(rowid, title, summary) VALUES (new.id, new.title, new.summary);
END;
CREATE TRIGGER episodes_ad AFTER DELETE ON episodes BEGIN
  INSERT INTO episodes_fts(episodes_fts, rowid, title, summary) VALUES ('delete', old.id, old.title, old.summary);
END;
CREATE TRIGGER episodes_au AFTER UPDATE ON episodes BEGIN
  INSERT INTO episodes_fts(episodes_fts, rowid, title, summary) VALUES ('delete', old.id, old.title, old.summary);
  INSERT INTO episodes_fts(rowid, title, summary) VALUES (new.id, new.title, new.summary);
END;
`
  },
  {
    id: 4,
    name: 'account-sync',
    sql: syncMigration()
  },
  {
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
  },
  {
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
  },
  {
    id: 7,
    name: 'jobs',
    // Durable jobs (operational memory): one table for everything JARVIS does on its own schedule,
    // with leases (one runner at a time), idempotency keys (no duplicate work) and an event history.
    sql: `
CREATE TABLE jobs (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  objective TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL,
  priority INTEGER NOT NULL DEFAULT 3,
  target TEXT NOT NULL DEFAULT 'any',
  run_at TEXT,
  deadline TEXT,
  recur TEXT,
  payload TEXT NOT NULL DEFAULT '{}',
  requires_approval INTEGER NOT NULL DEFAULT 0,
  idempotency_key TEXT UNIQUE,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  lease_owner TEXT,
  lease_until TEXT,
  last_error TEXT,
  result TEXT,
  verified INTEGER,
  parent_id TEXT,
  project_id INTEGER,
  origin TEXT NOT NULL DEFAULT 'user',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT
);
CREATE INDEX jobs_due_idx ON jobs(status, run_at);
CREATE TABLE job_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  status TEXT NOT NULL,
  message TEXT NOT NULL
);
CREATE INDEX job_events_job_idx ON job_events(job_id, at);
CREATE INDEX job_events_at_idx ON job_events(at);
`
  },
  {
    id: 8,
    name: 'memory-provenance',
    // Memory provenance and history: how sure JARVIS is (confidence), whether you confirmed it
    // (verified), which project it belongs to, what replaced it, what it conflicts with, and a
    // revision log (created, corrected, confirmed, superseded, conflict) for the memory timeline.
    sql: `
ALTER TABLE memories ADD COLUMN confidence REAL NOT NULL DEFAULT 0.8;
ALTER TABLE memories ADD COLUMN verified INTEGER NOT NULL DEFAULT 0;
ALTER TABLE memories ADD COLUMN project_id INTEGER;
ALTER TABLE memories ADD COLUMN superseded_by INTEGER;
ALTER TABLE memories ADD COLUMN conflict_with INTEGER;
UPDATE memories SET verified = 1, confidence = 0.95 WHERE source IN ('user', 'manual');
UPDATE memories SET verified = 0, confidence = 0.6 WHERE source = 'extracted';
CREATE INDEX memories_project_idx ON memories(project_id);
DROP TRIGGER memories_sync_au;
CREATE TRIGGER memories_sync_au AFTER UPDATE OF content, category, source, conversation_id, status, importance, sensitive, expires_at, updated_at, confidence, verified, project_id, superseded_by, conflict_with ON memories WHEN (SELECT applying FROM sync_flags) = 0 BEGIN
  UPDATE memories SET dirty = 1, changed_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = new.id;
END;
CREATE TABLE memory_revisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  memory_id INTEGER NOT NULL,
  at TEXT NOT NULL,
  kind TEXT NOT NULL,
  before TEXT,
  after TEXT,
  reason TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT ''
);
CREATE INDEX memory_revisions_memory_idx ON memory_revisions(memory_id);
CREATE INDEX memory_revisions_at_idx ON memory_revisions(at);
INSERT INTO memory_revisions (memory_id, at, kind, after, reason, source) SELECT id, created_at, 'created', content, 'before provenance tracking', source FROM memories;
`
  }
]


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
