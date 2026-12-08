import type { Migration } from './types'

export const m0019: Migration = {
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
  }
