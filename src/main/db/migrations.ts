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
  },
  {
    id: 9,
    name: 'finance',
    // Financial Intelligence ledger (this Mac only for now). Money is INTEGER minor units with an
    // ISO-4217 currency; every record keeps its source and verification state; imports are
    // idempotent (dedupe_key) and staged for review before they become transactions.
    sql: `
CREATE TABLE fin_institutions (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, country TEXT NOT NULL DEFAULT 'CA', created_at TEXT NOT NULL);
CREATE TABLE fin_connections (
  id INTEGER PRIMARY KEY AUTOINCREMENT, provider TEXT NOT NULL, institution_id INTEGER REFERENCES fin_institutions(id),
  status TEXT NOT NULL, last_sync_at TEXT, error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE fin_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, kind TEXT NOT NULL, currency TEXT NOT NULL DEFAULT 'CAD',
  institution_id INTEGER REFERENCES fin_institutions(id), connection_id INTEGER REFERENCES fin_connections(id),
  liability INTEGER NOT NULL DEFAULT 0, balance_minor INTEGER, balance_as_of TEXT, balance_source TEXT NOT NULL DEFAULT 'manual',
  mask TEXT, source TEXT NOT NULL DEFAULT 'manual', verified INTEGER NOT NULL DEFAULT 1, archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE fin_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'expense', parent_id INTEGER REFERENCES fin_categories(id),
  system INTEGER NOT NULL DEFAULT 0, UNIQUE(name, kind)
);
CREATE TABLE fin_transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, account_id INTEGER NOT NULL REFERENCES fin_accounts(id) ON DELETE CASCADE,
  posted_at TEXT NOT NULL, amount_minor INTEGER NOT NULL, currency TEXT NOT NULL, description TEXT NOT NULL, merchant TEXT,
  category_id INTEGER REFERENCES fin_categories(id), status TEXT NOT NULL DEFAULT 'posted', source TEXT NOT NULL,
  import_id INTEGER, dedupe_key TEXT, verified INTEGER NOT NULL DEFAULT 1, notes TEXT, tax_minor INTEGER,
  original_amount_minor INTEGER, original_currency TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  UNIQUE(account_id, dedupe_key)
);
CREATE INDEX fin_tx_date_idx ON fin_transactions(posted_at);
CREATE INDEX fin_tx_account_idx ON fin_transactions(account_id, posted_at);
CREATE TABLE fin_imports (
  id INTEGER PRIMARY KEY AUTOINCREMENT, account_id INTEGER NOT NULL REFERENCES fin_accounts(id) ON DELETE CASCADE, file_name TEXT NOT NULL,
  file_hash TEXT NOT NULL, mapping TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'review', rows_total INTEGER NOT NULL DEFAULT 0,
  rows_new INTEGER NOT NULL DEFAULT 0, rows_duplicate INTEGER NOT NULL DEFAULT 0, rows_error INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, committed_at TEXT
);
CREATE TABLE fin_import_rows (
  id INTEGER PRIMARY KEY AUTOINCREMENT, import_id INTEGER NOT NULL REFERENCES fin_imports(id) ON DELETE CASCADE, line INTEGER NOT NULL,
  posted_at TEXT, amount_minor INTEGER, description TEXT, dedupe_key TEXT, duplicate_of INTEGER, include INTEGER NOT NULL DEFAULT 1,
  issue TEXT, category_id INTEGER
);
CREATE TABLE fin_holdings (
  id INTEGER PRIMARY KEY AUTOINCREMENT, account_id INTEGER NOT NULL REFERENCES fin_accounts(id) ON DELETE CASCADE, symbol TEXT NOT NULL,
  exchange TEXT NOT NULL DEFAULT '', name TEXT NOT NULL DEFAULT '', asset_class TEXT NOT NULL DEFAULT 'stock',
  quantity_micro INTEGER NOT NULL, cost_minor INTEGER, currency TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'manual',
  as_of TEXT NOT NULL, verified INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE fin_quotes (
  id INTEGER PRIMARY KEY AUTOINCREMENT, symbol TEXT NOT NULL, exchange TEXT NOT NULL DEFAULT '', price_minor INTEGER NOT NULL,
  currency TEXT NOT NULL, as_of TEXT NOT NULL, source TEXT NOT NULL, delayed INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX fin_quotes_sym_idx ON fin_quotes(symbol, exchange, as_of);
CREATE TABLE fin_fx_rates (
  id INTEGER PRIMARY KEY AUTOINCREMENT, base TEXT NOT NULL, quote TEXT NOT NULL, rate_micro INTEGER NOT NULL, as_of TEXT NOT NULL,
  source TEXT NOT NULL, UNIQUE(base, quote, as_of)
);
CREATE TABLE fin_goals (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, target_minor INTEGER NOT NULL, currency TEXT NOT NULL DEFAULT 'CAD',
  target_date TEXT, account_id INTEGER REFERENCES fin_accounts(id) ON DELETE SET NULL, saved_minor INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE fin_budget_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT, month TEXT NOT NULL, category_id INTEGER NOT NULL REFERENCES fin_categories(id),
  limit_minor INTEGER NOT NULL, currency TEXT NOT NULL DEFAULT 'CAD', UNIQUE(month, category_id)
);
CREATE TABLE fin_recurring (
  id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL, account_id INTEGER NOT NULL, status TEXT NOT NULL,
  note TEXT, updated_at TEXT NOT NULL, UNIQUE(key, account_id)
);
CREATE TABLE fin_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT NOT NULL UNIQUE, currency TEXT NOT NULL, assets_minor INTEGER NOT NULL,
  liabilities_minor INTEGER NOT NULL, net_minor INTEGER NOT NULL, unconverted TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL
);
CREATE TABLE fin_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, entity TEXT NOT NULL,
  entity_id INTEGER, detail TEXT NOT NULL DEFAULT ''
);
CREATE INDEX fin_audit_at_idx ON fin_audit(at);
INSERT INTO fin_categories (name, kind, system) VALUES
  ('Groceries', 'expense', 1), ('Dining', 'expense', 1), ('Transport', 'expense', 1), ('Housing', 'expense', 1), ('Utilities', 'expense', 1),
  ('Phone & Internet', 'expense', 1), ('Subscriptions', 'expense', 1), ('Shopping', 'expense', 1), ('Entertainment', 'expense', 1),
  ('Health', 'expense', 1), ('Education', 'expense', 1), ('Travel', 'expense', 1), ('Gifts', 'expense', 1), ('Fees & Interest', 'expense', 1),
  ('Other', 'expense', 1), ('Salary', 'income', 1), ('Self-employment', 'income', 1), ('Investment income', 'income', 1), ('Other income', 'income', 1),
  ('Transfer', 'transfer', 1);
`
  },
  {
    id: 10,
    name: 'branches',
    // Branches and the Brain: how long each tool run took (for measured branch performance), and one
    // row per reasoning turn recording which branches the Brain planned, which it actually used,
    // and the outcome. Plus "Savings" and "Investments" categories (money moved, not spent).
    sql: `
ALTER TABLE activity_log ADD COLUMN duration_ms INTEGER;
CREATE TABLE brain_runs (
  id TEXT PRIMARY KEY,
  conversation_id INTEGER,
  origin TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  ms INTEGER,
  status TEXT NOT NULL,
  planned TEXT NOT NULL DEFAULT '[]',
  used TEXT NOT NULL DEFAULT '[]',
  tools INTEGER NOT NULL DEFAULT 0,
  tool_errors INTEGER NOT NULL DEFAULT 0,
  error TEXT
);
CREATE INDEX brain_runs_started_idx ON brain_runs(started_at);
INSERT INTO fin_categories (name, kind, system) SELECT 'Savings', 'transfer', 1 WHERE NOT EXISTS (SELECT 1 FROM fin_categories WHERE name = 'Savings');
INSERT INTO fin_categories (name, kind, system) SELECT 'Investments', 'transfer', 1 WHERE NOT EXISTS (SELECT 1 FROM fin_categories WHERE name = 'Investments');
`
  },
  {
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
  },
  {
    id: 12,
    name: 'quote-precision-personality',
    // Prices with more than two decimals (e.g. $0.1234 or 12.34567): quotes keep the price per unit
    // in millionths (price_minor stays, rounded, for older readers). Personality: a short record of
    // JARVIS's recent openings (to avoid repeating itself) and how the user reacted to its humour.
    sql: `
ALTER TABLE fin_quotes ADD COLUMN price_micro INTEGER;
UPDATE fin_quotes SET price_micro = price_minor * 10000;
CREATE TABLE personality_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  kind TEXT NOT NULL,
  text TEXT NOT NULL
);
CREATE INDEX personality_log_kind_idx ON personality_log(kind, at);
`
  },
  {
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
  },
  {
    id: 14,
    name: 'studio',
    // VIDEO CREATION CENTRE: projects (creative documents and the timeline as JSON, versioned),
    // approval history, project assets (references into the Archive: files live there, never in rows),
    // and generation/render jobs (provider job ids persisted so work resumes after a restart without
    // paying twice). Archive items gain provenance (who/what made them) and can be audio.
    sql: `
CREATE TABLE studio_projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'concept',
  category TEXT NOT NULL DEFAULT 'youtube',
  aspect TEXT NOT NULL DEFAULT '16:9',
  resolution TEXT NOT NULL DEFAULT '1080p',
  fps INTEGER NOT NULL DEFAULT 30,
  doc TEXT NOT NULL,
  timeline TEXT NOT NULL,
  collection_id INTEGER REFERENCES media_collections(id) ON DELETE SET NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT,
  trashed_at TEXT
);
CREATE TABLE studio_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES studio_projects(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  label TEXT NOT NULL,
  doc TEXT NOT NULL,
  timeline TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX studio_versions_project_idx ON studio_versions(project_id, id);
CREATE TABLE studio_approvals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES studio_projects(id) ON DELETE CASCADE,
  stage TEXT NOT NULL,
  decision TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  by TEXT NOT NULL DEFAULT 'user',
  at TEXT NOT NULL
);
CREATE INDEX studio_approvals_project_idx ON studio_approvals(project_id, stage, id);
CREATE TABLE studio_assets (
  project_id INTEGER NOT NULL REFERENCES studio_projects(id) ON DELETE CASCADE,
  media_id INTEGER NOT NULL REFERENCES media_items(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  scene_id TEXT,
  shot_id TEXT,
  added_at TEXT NOT NULL,
  PRIMARY KEY (project_id, media_id)
);
CREATE INDEX studio_assets_media_idx ON studio_assets(media_id);
CREATE TABLE studio_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES studio_projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT,
  status TEXT NOT NULL,
  request TEXT NOT NULL,
  provider_job_id TEXT,
  progress REAL,
  estimate_usd REAL,
  error TEXT,
  output_ids TEXT NOT NULL DEFAULT '[]',
  engine_job_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX studio_jobs_project_idx ON studio_jobs(project_id, id);
CREATE INDEX studio_jobs_status_idx ON studio_jobs(status);
ALTER TABLE media_items ADD COLUMN provenance TEXT;
ALTER TABLE media_items ADD COLUMN peaks TEXT;
`
  },
  {
    id: 15,
    name: 'documents',
    // DOCUMENT CENTRE: folders the user authorized for organizing (separate from read access), each
    // organization batch with its operations (verified, undoable), standing findings from monitoring,
    // and learned organization preferences. Local to this Mac.
    sql: `
CREATE TABLE doc_folders (
  path TEXT PRIMARY KEY,
  watch INTEGER NOT NULL DEFAULT 1,
  added_at TEXT NOT NULL,
  last_scan TEXT,
  files INTEGER
);
CREATE TABLE doc_batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mode TEXT NOT NULL,
  scope TEXT NOT NULL,
  instruction TEXT NOT NULL DEFAULT '',
  planner TEXT NOT NULL DEFAULT 'rules',
  status TEXT NOT NULL,
  report TEXT,
  created_at TEXT NOT NULL,
  finished_at TEXT,
  undone_at TEXT
);
CREATE TABLE doc_ops (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id INTEGER NOT NULL REFERENCES doc_batches(id) ON DELETE CASCADE,
  op_key TEXT NOT NULL,
  seq INTEGER NOT NULL,
  kind TEXT NOT NULL,
  src TEXT,
  dst TEXT,
  reason TEXT NOT NULL DEFAULT '',
  confidence REAL NOT NULL DEFAULT 1,
  needs_approval INTEGER NOT NULL DEFAULT 0,
  approval TEXT,
  status TEXT NOT NULL,
  error TEXT,
  size INTEGER,
  meta TEXT,
  at TEXT
);
CREATE INDEX doc_ops_batch_idx ON doc_ops(batch_id, seq);
CREATE TABLE doc_findings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL,
  root TEXT NOT NULL,
  title TEXT NOT NULL,
  detail TEXT NOT NULL,
  paths TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  notified_at TEXT
);
CREATE TABLE doc_prefs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  match TEXT NOT NULL,
  value TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'learned',
  created_at TEXT NOT NULL,
  UNIQUE (kind, match)
);
`
  },
  {
    id: 16,
    name: 'performance',
    // PERFORMANCE INTELLIGENCE: goals (long/short-term, nested), milestones, links from the existing
    // tasks table (goal tasks are ordinary JARVIS tasks), dependencies, progress history, measured
    // values, habits and their check-ins (and paused spans), time entries, reports (one per kind and
    // period), recommendations with proposed changes, calendar block links and an audit trail.
    sql: `
CREATE TABLE perf_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  builtin INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE goals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('long','short')),
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category_id INTEGER REFERENCES perf_categories(id) ON DELETE SET NULL,
  start_date TEXT,
  target_date TEXT,
  priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low','medium','high','critical')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('not_started','active','at_risk','paused','completed','archived')),
  progress_mode TEXT NOT NULL DEFAULT 'tasks' CHECK (progress_mode IN ('manual','milestones','tasks','metric')),
  manual_progress REAL NOT NULL DEFAULT 0 CHECK (manual_progress BETWEEN 0 AND 100),
  metric_start REAL,
  metric_target REAL,
  metric_current REAL,
  metric_unit TEXT,
  parent_id INTEGER REFERENCES goals(id) ON DELETE SET NULL,
  notes TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT,
  archived_at TEXT
);
CREATE INDEX goals_status_idx ON goals(status, target_date);
CREATE INDEX goals_parent_idx ON goals(parent_id);
CREATE TABLE goal_milestones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  goal_id INTEGER NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  deadline TEXT,
  priority TEXT NOT NULL DEFAULT 'medium',
  status TEXT NOT NULL DEFAULT 'not_started',
  weight REAL NOT NULL DEFAULT 1,
  manual_progress REAL NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  completed_at TEXT
);
CREATE INDEX goal_milestones_goal_idx ON goal_milestones(goal_id, sort);
CREATE TABLE perf_task_links (
  task_id INTEGER PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
  goal_id INTEGER REFERENCES goals(id) ON DELETE CASCADE,
  milestone_id INTEGER REFERENCES goal_milestones(id) ON DELETE SET NULL,
  parent_task_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
  weight REAL NOT NULL DEFAULT 1,
  estimate_min INTEGER,
  recurrence TEXT,
  slips INTEGER NOT NULL DEFAULT 0,
  linked_at TEXT NOT NULL
);
CREATE INDEX perf_task_links_goal_idx ON perf_task_links(goal_id);
CREATE TABLE perf_dependencies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_type TEXT NOT NULL,
  from_id INTEGER NOT NULL,
  to_type TEXT NOT NULL,
  to_id INTEGER NOT NULL,
  UNIQUE (from_type, from_id, to_type, to_id)
);
CREATE TABLE goal_progress_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  goal_id INTEGER NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  progress REAL NOT NULL,
  source TEXT NOT NULL
);
CREATE INDEX goal_progress_history_idx ON goal_progress_history(goal_id, at);
CREATE TABLE goal_metric_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  goal_id INTEGER NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  value REAL NOT NULL
);
CREATE TABLE habits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  frequency TEXT NOT NULL CHECK (frequency IN ('daily','weekly','weekdays')),
  target INTEGER NOT NULL DEFAULT 1,
  days TEXT NOT NULL DEFAULT '[]',
  start_date TEXT NOT NULL,
  end_date TEXT,
  goal_id INTEGER REFERENCES goals(id) ON DELETE SET NULL,
  reminder TEXT,
  paused_at TEXT,
  archived_at TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE habit_checks (
  habit_id INTEGER NOT NULL REFERENCES habits(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  done INTEGER NOT NULL,
  at TEXT NOT NULL,
  PRIMARY KEY (habit_id, date)
);
CREATE TABLE habit_pauses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  habit_id INTEGER NOT NULL REFERENCES habits(id) ON DELETE CASCADE,
  from_date TEXT NOT NULL,
  to_date TEXT NOT NULL
);
CREATE TABLE time_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  goal_id INTEGER REFERENCES goals(id) ON DELETE SET NULL,
  task_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  minutes INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX time_entries_start_idx ON time_entries(started_at);
CREATE UNIQUE INDEX time_entries_one_running ON time_entries(source) WHERE ended_at IS NULL AND source = 'timer';
CREATE TABLE perf_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  timezone TEXT NOT NULL,
  data TEXT NOT NULL,
  summary TEXT NOT NULL,
  notion_url TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (kind, period_start)
);
CREATE TABLE perf_recommendations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  observed TEXT NOT NULL,
  why TEXT NOT NULL,
  data TEXT NOT NULL DEFAULT '[]',
  action TEXT NOT NULL,
  benefit TEXT NOT NULL,
  confidence TEXT,
  basis TEXT NOT NULL,
  change TEXT,
  goal_id INTEGER REFERENCES goals(id) ON DELETE SET NULL,
  status TEXT NOT NULL,
  source TEXT NOT NULL,
  created_at TEXT NOT NULL,
  decided_at TEXT
);
CREATE TABLE perf_event_links (
  event_id TEXT PRIMARY KEY,
  goal_id INTEGER NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL
);
CREATE TABLE perf_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  kind TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id INTEGER,
  detail TEXT NOT NULL
);
CREATE INDEX perf_events_idx ON perf_events(kind, at);
`
  },
  {
    id: 17,
    name: 'performance-forecasting',
    // PREDICTIVE PERFORMANCE INTELLIGENCE: effort estimates on goals and milestones (tasks already have
    // one on their link), minutes a habit takes (reserved from weekly capacity), every estimate ever
    // given (original and revisions, never overwritten), and the published forecasts (so a forecast
    // only changes on meaningful new data, and predictions can be compared with outcomes later).
    sql: `
ALTER TABLE goals ADD COLUMN estimate_min INTEGER;
ALTER TABLE goal_milestones ADD COLUMN estimate_min INTEGER;
ALTER TABLE habits ADD COLUMN minutes INTEGER;
CREATE TABLE perf_estimates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entity TEXT NOT NULL CHECK (entity IN ('goal','milestone','task')),
  entity_id INTEGER NOT NULL,
  minutes INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('original','revised')),
  at TEXT NOT NULL
);
CREATE INDEX perf_estimates_idx ON perf_estimates(entity, entity_id, id);
CREATE TABLE perf_forecasts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  goal_id INTEGER NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  method TEXT NOT NULL,
  predicted TEXT,
  target TEXT,
  status TEXT NOT NULL,
  probability REAL,
  confidence TEXT,
  remaining_min INTEGER,
  inputs TEXT NOT NULL
);
CREATE INDEX perf_forecasts_idx ON perf_forecasts(goal_id, id);
`
  },
  {
    id: 18,
    name: 'chess-academy',
    // CHESS ACADEMY (Learning Mode): skill estimates with uncertainty, assessments, lesson progress,
    // puzzle attempts, games and their moves, engine analyses, opening repertoire, the chess library,
    // training sessions and activity, recurring weaknesses, practice exercises, daily plans, engine
    // settings, and links from chess facts to the shared long-term memory (memories stay in
    // the memories table, editable and deletable in the Memory panel; nothing here duplicates them).
    sql: `
CREATE TABLE chess_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE chess_skills (
  skill TEXT PRIMARY KEY CHECK (skill IN ('tactics','calculation','openings','positional','endgames','defence','strategy')),
  rating REAL NOT NULL,
  rd REAL NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT
);
CREATE TABLE chess_skill_log (id INTEGER PRIMARY KEY AUTOINCREMENT, skill TEXT NOT NULL, at TEXT NOT NULL, rating REAL NOT NULL, rd REAL NOT NULL, source TEXT NOT NULL, ref TEXT);
CREATE INDEX chess_skill_log_idx ON chess_skill_log(skill, at);
CREATE TABLE chess_assessments (id INTEGER PRIMARY KEY AUTOINCREMENT, started_at TEXT NOT NULL, finished_at TEXT, state TEXT NOT NULL, result TEXT);
CREATE TABLE chess_lesson_progress (
  lesson_id TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('in_progress','completed')),
  step INTEGER NOT NULL DEFAULT 0,
  score REAL,
  attempts INTEGER NOT NULL DEFAULT 0,
  answers TEXT NOT NULL DEFAULT '{}',
  started_at TEXT NOT NULL,
  completed_at TEXT,
  updated_at TEXT NOT NULL
);
CREATE TABLE chess_puzzle_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  puzzle_id TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('puzzles','lesson','assessment','practice','review','daily')),
  context TEXT,
  mode TEXT NOT NULL DEFAULT 'solve' CHECK (mode IN ('solve','threat')),
  rating INTEGER NOT NULL,
  themes TEXT NOT NULL,
  concepts TEXT NOT NULL,
  moves TEXT NOT NULL DEFAULT '[]',
  hints INTEGER NOT NULL DEFAULT 0,
  solved INTEGER,
  verified TEXT,
  started_at TEXT NOT NULL,
  finished_at TEXT
);
CREATE INDEX chess_puzzle_attempts_idx ON chess_puzzle_attempts(started_at);
CREATE TABLE chess_games (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL CHECK (source IN ('jarvis','import','practice')),
  white TEXT NOT NULL,
  black TEXT NOT NULL,
  result TEXT NOT NULL,
  user_color TEXT CHECK (user_color IN ('w','b')),
  date TEXT NOT NULL,
  start_fen TEXT NOT NULL,
  pgn TEXT NOT NULL,
  headers TEXT NOT NULL DEFAULT '{}',
  eco TEXT,
  opening TEXT,
  strength TEXT,
  plies INTEGER NOT NULL,
  undos INTEGER NOT NULL DEFAULT 0,
  hints INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE chess_game_moves (
  game_id INTEGER NOT NULL REFERENCES chess_games(id) ON DELETE CASCADE,
  ply INTEGER NOT NULL,
  san TEXT NOT NULL,
  uci TEXT NOT NULL,
  fen_after TEXT NOT NULL,
  PRIMARY KEY (game_id, ply)
);
CREATE TABLE chess_analyses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id INTEGER NOT NULL UNIQUE REFERENCES chess_games(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('running','done','failed')),
  depth INTEGER NOT NULL,
  engine TEXT,
  progress REAL NOT NULL DEFAULT 0,
  moves TEXT NOT NULL DEFAULT '[]',
  report TEXT,
  error TEXT,
  created_at TEXT NOT NULL,
  finished_at TEXT
);
CREATE TABLE chess_repertoire (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  color TEXT NOT NULL CHECK (color IN ('w','b')),
  name TEXT NOT NULL,
  eco TEXT,
  moves TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  course_id TEXT,
  drills INTEGER NOT NULL DEFAULT 0,
  correct INTEGER NOT NULL DEFAULT 0,
  mem_stage INTEGER NOT NULL DEFAULT 0,
  memorization REAL,
  last_drilled TEXT,
  next_due TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE chess_library (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('game','position','lesson','opening','pattern','note','analysis','explanation','variation')),
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  fen TEXT,
  pgn TEXT,
  tags TEXT NOT NULL DEFAULT '[]',
  opening TEXT,
  concept TEXT,
  game_id INTEGER REFERENCES chess_games(id) ON DELETE SET NULL,
  lesson_id TEXT,
  source TEXT NOT NULL DEFAULT 'user' CHECK (source IN ('user','jarvis','ai')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX chess_library_kind_idx ON chess_library(kind, updated_at);
CREATE TABLE chess_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at TEXT NOT NULL,
  ended_at TEXT NOT NULL,
  minutes INTEGER NOT NULL DEFAULT 1,
  kinds TEXT NOT NULL DEFAULT '[]',
  activities INTEGER NOT NULL DEFAULT 0,
  closed INTEGER NOT NULL DEFAULT 0,
  time_entry_id INTEGER
);
CREATE TABLE chess_activity (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, kind TEXT NOT NULL, ref TEXT, detail TEXT NOT NULL DEFAULT '{}');
CREATE INDEX chess_activity_idx ON chess_activity(at);
CREATE TABLE chess_weaknesses (
  concept TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('watching','active','resolved','dismissed')),
  history TEXT NOT NULL DEFAULT '[]',
  misses INTEGER NOT NULL DEFAULT 0,
  hits INTEGER NOT NULL DEFAULT 0,
  last_seen TEXT,
  stage INTEGER NOT NULL DEFAULT 0,
  next_review TEXT,
  dismissed_at TEXT,
  updated_at TEXT NOT NULL
);
CREATE TABLE chess_memory_links (key TEXT PRIMARY KEY, memory_id INTEGER, content TEXT NOT NULL DEFAULT '', suppressed INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL);
CREATE TABLE chess_practice (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  fen TEXT NOT NULL,
  setup TEXT,
  side TEXT NOT NULL,
  prompt TEXT NOT NULL,
  options TEXT,
  solution TEXT NOT NULL,
  source TEXT NOT NULL,
  verified TEXT NOT NULL,
  concept TEXT,
  rating INTEGER,
  created_at TEXT NOT NULL,
  answered_at TEXT,
  correct INTEGER,
  answer TEXT,
  feedback TEXT
);
CREATE TABLE chess_daily (date TEXT PRIMARY KEY, plan TEXT NOT NULL, updated_at TEXT NOT NULL);
`
  },
  {
    id: 19,
    name: 'scientific-intelligence',
    // SCIENTIFIC INTELLIGENCE / Planet Discovery: research documents (with full-text index and
    // extracted object identifiers), catalogue snapshots with versions, observation datasets with
    // provenance (URI, SHA-256, retrieval time), reproducible analysis runs, candidates with a
    // status history and evidence, citations, the persistent research task queue (checkpoints,
    // retries) and the research event log (notifications and briefing items).
    sql: `
CREATE TABLE sci_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE sci_documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL,
  external_id TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  authors TEXT NOT NULL DEFAULT '[]',
  abstract TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  published TEXT,
  url TEXT NOT NULL,
  pdf_url TEXT,
  doi TEXT,
  categories TEXT NOT NULL DEFAULT '[]',
  level TEXT NOT NULL DEFAULT 'abstract' CHECK (level IN ('metadata','abstract','fulltext')),
  embedding BLOB,
  retrieved_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX sci_documents_pub_idx ON sci_documents(published);
CREATE VIRTUAL TABLE sci_documents_fts USING fts5(title, abstract, body, content='sci_documents', content_rowid='id', tokenize='porter unicode61');
CREATE TRIGGER sci_documents_ai AFTER INSERT ON sci_documents BEGIN
  INSERT INTO sci_documents_fts(rowid, title, abstract, body) VALUES (new.id, new.title, new.abstract, new.body);
END;
CREATE TRIGGER sci_documents_ad AFTER DELETE ON sci_documents BEGIN
  INSERT INTO sci_documents_fts(sci_documents_fts, rowid, title, abstract, body) VALUES ('delete', old.id, old.title, old.abstract, old.body);
END;
CREATE TRIGGER sci_documents_au AFTER UPDATE OF title, abstract, body ON sci_documents BEGIN
  INSERT INTO sci_documents_fts(sci_documents_fts, rowid, title, abstract, body) VALUES ('delete', old.id, old.title, old.abstract, old.body);
  INSERT INTO sci_documents_fts(rowid, title, abstract, body) VALUES (new.id, new.title, new.abstract, new.body);
END;
CREATE TABLE sci_entities (doc_id INTEGER NOT NULL REFERENCES sci_documents(id) ON DELETE CASCADE, entity TEXT NOT NULL, PRIMARY KEY (doc_id, entity));
CREATE INDEX sci_entities_idx ON sci_entities(entity);
CREATE TABLE sci_catalog_versions (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, url TEXT NOT NULL, retrieved_at TEXT NOT NULL, rows INTEGER NOT NULL, hash TEXT NOT NULL, changes TEXT NOT NULL DEFAULT '{}');
CREATE TABLE sci_catalog (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('confirmed','toi','koi')),
  name TEXT NOT NULL,
  tic INTEGER,
  kic INTEGER,
  host TEXT,
  period REAL,
  radius_earth REAL,
  mass_earth REAL,
  eq_temp REAL,
  disposition TEXT,
  ra REAL,
  dec REAL,
  discovered TEXT,
  reference TEXT,
  updated TEXT,
  version_id INTEGER REFERENCES sci_catalog_versions(id),
  UNIQUE (kind, name)
);
CREATE INDEX sci_catalog_tic_idx ON sci_catalog(tic);
CREATE TABLE sci_datasets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mission TEXT NOT NULL DEFAULT 'TESS',
  tic INTEGER NOT NULL,
  sector INTEGER NOT NULL,
  obs_id TEXT NOT NULL UNIQUE,
  uri TEXT NOT NULL,
  url TEXT NOT NULL,
  t_min REAL,
  t_max REAL,
  ra REAL,
  dec REAL,
  known_host INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'listed' CHECK (status IN ('listed','downloaded','analysed','failed','skipped')),
  sha256 TEXT,
  bytes INTEGER,
  cache_path TEXT,
  listed_at TEXT NOT NULL,
  retrieved_at TEXT,
  analysed_at TEXT,
  error TEXT
);
CREATE INDEX sci_datasets_status_idx ON sci_datasets(status, known_host);
CREATE INDEX sci_datasets_tic_idx ON sci_datasets(tic);
CREATE TABLE sci_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tic INTEGER NOT NULL,
  sector INTEGER,
  dataset_ids TEXT NOT NULL,
  algorithm TEXT NOT NULL,
  params TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running','done','failed')),
  started_at TEXT NOT NULL,
  finished_at TEXT,
  error TEXT,
  summary TEXT NOT NULL DEFAULT '',
  signals TEXT NOT NULL DEFAULT '[]',
  plot TEXT,
  quality TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX sci_runs_tic_idx ON sci_runs(tic);
CREATE TABLE sci_candidates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  tic INTEGER NOT NULL,
  status TEXT NOT NULL,
  period REAL NOT NULL,
  t0 REAL NOT NULL,
  duration REAL NOT NULL,
  depth REAL NOT NULL,
  depth_err REAL NOT NULL,
  snr REAL NOT NULL,
  sde REAL NOT NULL,
  n_transits INTEGER NOT NULL,
  sectors TEXT NOT NULL DEFAULT '[]',
  supporting_sectors INTEGER NOT NULL DEFAULT 1,
  star TEXT NOT NULL DEFAULT '{}',
  derived TEXT NOT NULL DEFAULT '{}',
  assessment TEXT NOT NULL,
  matches TEXT NOT NULL DEFAULT '[]',
  priority INTEGER NOT NULL DEFAULT 0,
  best_run_id INTEGER,
  memory_id INTEGER,
  memory_suppressed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_analysed_at TEXT
);
CREATE INDEX sci_candidates_tic_idx ON sci_candidates(tic);
CREATE TABLE sci_candidate_events (id INTEGER PRIMARY KEY AUTOINCREMENT, candidate_id INTEGER NOT NULL REFERENCES sci_candidates(id) ON DELETE CASCADE, at TEXT NOT NULL, from_status TEXT, to_status TEXT NOT NULL, reason TEXT NOT NULL, evidence TEXT NOT NULL DEFAULT '{}', run_id INTEGER);
CREATE TABLE sci_evidence (id INTEGER PRIMARY KEY AUTOINCREMENT, candidate_id INTEGER NOT NULL REFERENCES sci_candidates(id) ON DELETE CASCADE, at TEXT NOT NULL, kind TEXT NOT NULL, stance TEXT NOT NULL CHECK (stance IN ('supports','conflicts','neutral')), summary TEXT NOT NULL, ref_type TEXT NOT NULL, ref_id TEXT NOT NULL, UNIQUE (candidate_id, kind, ref_type, ref_id));
CREATE TABLE sci_citations (candidate_id INTEGER NOT NULL REFERENCES sci_candidates(id) ON DELETE CASCADE, doc_id INTEGER NOT NULL REFERENCES sci_documents(id) ON DELETE CASCADE, relation TEXT NOT NULL, PRIMARY KEY (candidate_id, doc_id));
CREATE TABLE sci_tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  key TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued','running','done','failed','skipped')),
  priority INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  reason TEXT NOT NULL DEFAULT '',
  checkpoint TEXT NOT NULL DEFAULT '{}',
  error TEXT,
  result TEXT,
  not_before TEXT,
  created_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT,
  UNIQUE (kind, key)
);
CREATE INDEX sci_tasks_status_idx ON sci_tasks(status, priority);
CREATE TABLE sci_events (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, kind TEXT NOT NULL, severity TEXT NOT NULL CHECK (severity IN ('info','notable','important','error')), text TEXT NOT NULL, link TEXT, notified INTEGER NOT NULL DEFAULT 0);
CREATE INDEX sci_events_at_idx ON sci_events(at);
`
  },
  {
    id: 20,
    name: 'tools',
    // TOOLS: the shared project system for creation tools (3D Design Studio first; the Video Creation
    // Studio keeps its own studio_* tables and is listed through an adapter), version history, the
    // shared asset store for files other libraries do not hold (3D models, textures, fonts), tool
    // activity and per-user tool preferences (favourites).
    sql: `
CREATE TABLE tool_projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tool TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  data TEXT NOT NULL,
  thumbnail TEXT,
  revision INTEGER NOT NULL DEFAULT 1,
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX tool_projects_tool_idx ON tool_projects(tool, updated_at);
CREATE TABLE tool_project_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES tool_projects(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  label TEXT NOT NULL,
  data TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX tool_project_versions_idx ON tool_project_versions(project_id, id);
CREATE TABLE tool_assets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('model','texture','image','font','document','other')),
  name TEXT NOT NULL,
  ext TEXT NOT NULL,
  mime TEXT NOT NULL,
  path TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL UNIQUE,
  source TEXT NOT NULL DEFAULT 'import',
  project_id INTEGER REFERENCES tool_projects(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE tool_events (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, tool TEXT NOT NULL, project_id INTEGER, kind TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '');
CREATE INDEX tool_events_idx ON tool_events(at);
CREATE TABLE tool_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`
  },
  {
    id: 21,
    name: 'web_intelligence',
    // WEB INTELLIGENCE: JARVIS's own browser sessions (each with an isolated browsing profile; cookies and
    // sign-ins live in that profile, never here), web tasks with their live timelines, the audit trail of
    // consequential browser actions and approvals, and website monitors with version and change history.
    sql: `
CREATE TABLE web_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active','paused','closed')),
  authorized INTEGER NOT NULL DEFAULT 0,
  tabs TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE web_tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER REFERENCES web_sessions(id) ON DELETE SET NULL,
  kind TEXT NOT NULL,
  objective TEXT NOT NULL,
  status TEXT NOT NULL,
  current TEXT NOT NULL DEFAULT '',
  progress REAL,
  result TEXT,
  error TEXT,
  data TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  finished_at TEXT
);
CREATE INDEX web_tasks_status_idx ON web_tasks(status, id);
CREATE TABLE web_task_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id INTEGER NOT NULL REFERENCES web_tasks(id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  status TEXT NOT NULL,
  action TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  url TEXT,
  shot TEXT,
  error TEXT
);
CREATE INDEX web_task_events_idx ON web_task_events(task_id, id);
CREATE TABLE web_audit (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, session_id INTEGER, task_id INTEGER, action TEXT NOT NULL, detail TEXT NOT NULL, url TEXT NOT NULL DEFAULT '', decision TEXT NOT NULL);
CREATE TABLE web_monitors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  url TEXT NOT NULL,
  label TEXT NOT NULL,
  selector TEXT,
  interval_min INTEGER NOT NULL,
  notify TEXT NOT NULL CHECK (notify IN ('all','significant','none')),
  briefing INTEGER NOT NULL DEFAULT 1,
  render INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  last_checked_at TEXT,
  last_changed_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE web_monitor_versions (id INTEGER PRIMARY KEY AUTOINCREMENT, monitor_id INTEGER NOT NULL REFERENCES web_monitors(id) ON DELETE CASCADE, at TEXT NOT NULL, blocks TEXT NOT NULL);
CREATE INDEX web_monitor_versions_idx ON web_monitor_versions(monitor_id, id);
CREATE TABLE web_monitor_changes (id INTEGER PRIMARY KEY AUTOINCREMENT, monitor_id INTEGER NOT NULL REFERENCES web_monitors(id) ON DELETE CASCADE, at TEXT NOT NULL, summary TEXT NOT NULL, added TEXT NOT NULL, removed TEXT NOT NULL, significant INTEGER NOT NULL, read INTEGER NOT NULL DEFAULT 0);
CREATE INDEX web_monitor_changes_idx ON web_monitor_changes(monitor_id, id);
`
  },
  {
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
  },
  {
    id: 23,
    name: 'engineering_strategy_autonomy',
    // SOFTWARE ENGINEERING INTELLIGENCE (connected repositories, their knowledge graph, durable tasks
    // with timelines, bug history), STRATEGIC INTELLIGENCE (discovery evidence de-duplicated by link,
    // opportunities with multi-dimensional evaluations, scans) and the shared AUTONOMY layer (audit
    // trail of autonomous actions, automation rules and their runs).
    sql: `
CREATE TABLE eng_projects (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, root TEXT NOT NULL UNIQUE, summary TEXT, analyzed_at TEXT, branch TEXT, watching INTEGER NOT NULL DEFAULT 0, origin TEXT NOT NULL DEFAULT 'connected', jarvis_project_id INTEGER, created_at TEXT NOT NULL);
CREATE TABLE eng_files (project_id INTEGER NOT NULL REFERENCES eng_projects(id) ON DELETE CASCADE, path TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (project_id, path));
CREATE TABLE eng_tasks (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL REFERENCES eng_projects(id) ON DELETE CASCADE, kind TEXT NOT NULL, objective TEXT NOT NULL, stage TEXT NOT NULL, input TEXT NOT NULL DEFAULT '{}', branch TEXT, worktree TEXT, base_commit TEXT, agent TEXT, plan TEXT, report TEXT, error TEXT, tests TEXT, findings TEXT NOT NULL DEFAULT '[]', files_changed TEXT NOT NULL DEFAULT '[]', rollback_available INTEGER NOT NULL DEFAULT 0, job_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, finished_at TEXT);
CREATE INDEX eng_tasks_project_idx ON eng_tasks(project_id, id);
CREATE TABLE eng_events (id INTEGER PRIMARY KEY AUTOINCREMENT, task_id INTEGER NOT NULL REFERENCES eng_tasks(id) ON DELETE CASCADE, at TEXT NOT NULL, kind TEXT NOT NULL, agent TEXT, text TEXT NOT NULL, file TEXT);
CREATE INDEX eng_events_task_idx ON eng_events(task_id, id);
CREATE TABLE eng_bugs (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL REFERENCES eng_projects(id) ON DELETE CASCADE, title TEXT NOT NULL, error TEXT NOT NULL, root_cause TEXT, components TEXT NOT NULL DEFAULT '[]', fix TEXT, tests TEXT, status TEXT NOT NULL, task_id INTEGER, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE strat_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE strat_evidence (id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL, url TEXT NOT NULL UNIQUE, title TEXT NOT NULL, text TEXT NOT NULL, author TEXT, published_at TEXT, engagement INTEGER NOT NULL DEFAULT 0, category TEXT NOT NULL, needs TEXT NOT NULL DEFAULT '[]', credibility TEXT NOT NULL, terms TEXT NOT NULL DEFAULT '[]', collected_at TEXT NOT NULL, opportunity_id INTEGER);
CREATE INDEX strat_evidence_opp_idx ON strat_evidence(opportunity_id, collected_at);
CREATE TABLE strat_opps (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, category TEXT NOT NULL, summary TEXT NOT NULL, terms TEXT NOT NULL, status TEXT NOT NULL, dims TEXT NOT NULL, priority REAL NOT NULL, report TEXT, report_by TEXT, research TEXT NOT NULL DEFAULT '[]', competitors INTEGER, project_id INTEGER, eng_project_id INTEGER, history TEXT NOT NULL DEFAULT '[]', first_seen TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE strat_scans (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, finished_at TEXT, sources TEXT NOT NULL, new_evidence INTEGER NOT NULL, new_opportunities INTEGER NOT NULL, updated_opportunities INTEGER NOT NULL, status TEXT NOT NULL, note TEXT NOT NULL DEFAULT '');
CREATE TABLE autonomy_audit (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, module TEXT NOT NULL, action TEXT NOT NULL, level TEXT NOT NULL, what TEXT NOT NULL, why TEXT NOT NULL, target TEXT, files TEXT NOT NULL DEFAULT '[]', tests TEXT, result TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', rollback TEXT);
CREATE INDEX autonomy_audit_idx ON autonomy_audit(module, id);
CREATE TABLE autonomy_rules (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, trigger TEXT NOT NULL, schedule TEXT, action TEXT NOT NULL, conditions TEXT NOT NULL DEFAULT '{}', enabled INTEGER NOT NULL DEFAULT 1, last_run_at TEXT, runs INTEGER NOT NULL DEFAULT 0, failures INTEGER NOT NULL DEFAULT 0);
CREATE TABLE autonomy_rule_runs (id INTEGER PRIMARY KEY AUTOINCREMENT, rule_id INTEGER NOT NULL, at TEXT NOT NULL, ok INTEGER NOT NULL, detail TEXT NOT NULL);
`
  },
  {
    id: 24,
    name: 'durable_approvals',
    // Every approval request is recorded with how it ended (approved / declined by the user / expired
    // unanswered / cancelled / interrupted by a restart). High-risk actions of background jobs that
    // nobody answered are PARKED: the job waits in awaiting_approval and resumes only after the user
    // approves that job; the grant is bound to that exact action and used once.
    sql: `
CREATE TABLE approvals (id TEXT PRIMARY KEY, tool TEXT NOT NULL, request TEXT NOT NULL, status TEXT NOT NULL, action_key TEXT, job_id TEXT, created_at TEXT NOT NULL, resolved_at TEXT);
CREATE INDEX approvals_status_idx ON approvals(status);
CREATE INDEX approvals_key_idx ON approvals(action_key, status);
CREATE INDEX approvals_job_idx ON approvals(job_id, status);
`
  },
  {
    id: 25,
    name: 'memory_recall_indexes',
    // Recall runs on every message: expiring temporary memories and finding un-embedded rows must not
    // scan the whole table.
    sql: `
CREATE INDEX IF NOT EXISTS memories_status_idx ON memories(status);
CREATE INDEX IF NOT EXISTS memories_expires_idx ON memories(expires_at) WHERE expires_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS memories_unembedded_idx ON memories(id) WHERE embedding IS NULL;
`
  },
  {
    id: 26,
    name: 'conversation_origin',
    // Who a conversation belongs to: the user ('user') or JARVIS's own work ('agent': background jobs,
    // the web operator, the engineering developer, Intel reports, diagnostics). Agent conversations
    // never appear in the chat list and never become "the current conversation". Device-only (not synced).
    sql: `
ALTER TABLE conversations ADD COLUMN origin TEXT NOT NULL DEFAULT 'user';
UPDATE conversations SET origin = 'agent' WHERE title LIKE 'Background · %' OR title LIKE 'Intel: %' OR title LIKE 'Diagnostics:%' OR title = 'Web Intelligence checks';
CREATE INDEX conversations_origin_idx ON conversations(origin, updated_at);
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
