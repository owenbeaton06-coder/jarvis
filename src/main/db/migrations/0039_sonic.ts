import type { Migration } from './types'

export const m0039: Migration = {
  id: 39,
  name: 'sonic',
  // SONIC INTELLIGENCE: projects, audio assets (files stay in the asset folder; rows hold metadata, hashes
  // and licensing), analyses, compositions with every revision (undo/redo and named versions), processing
  // and generation jobs (recoverable), the model registry's test results, and presets.
  sql: `
CREATE TABLE sonic_projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE sonic_assets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES sonic_projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  file TEXT NOT NULL,
  original_file TEXT,
  format TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  duration REAL,
  sample_rate INTEGER,
  channels INTEGER,
  origin TEXT NOT NULL,
  model TEXT,
  prompt TEXT,
  licence TEXT NOT NULL DEFAULT '{}',
  derived_from TEXT NOT NULL DEFAULT '[]',
  composition_id INTEGER,
  meta TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX sonic_assets_project ON sonic_assets(project_id, created_at);
CREATE INDEX sonic_assets_hash ON sonic_assets(project_id, sha256);
CREATE TABLE sonic_analyses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  asset_id INTEGER NOT NULL REFERENCES sonic_assets(id) ON DELETE CASCADE,
  summary TEXT NOT NULL,
  json TEXT NOT NULL,
  engine TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX sonic_analyses_asset ON sonic_analyses(asset_id, created_at);
CREATE TABLE sonic_compositions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES sonic_projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  genre TEXT NOT NULL,
  seed_asset_id INTEGER,
  seed_kind TEXT NOT NULL,
  doc TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  render_asset_id INTEGER,
  render_revision INTEGER,
  render_report TEXT,
  pipeline TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX sonic_compositions_project ON sonic_compositions(project_id, updated_at);
CREATE TABLE sonic_revisions (
  composition_id INTEGER NOT NULL REFERENCES sonic_compositions(id) ON DELETE CASCADE,
  n INTEGER NOT NULL,
  doc TEXT NOT NULL,
  note TEXT NOT NULL,
  label TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (composition_id, n)
);
CREATE TABLE sonic_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  project_id INTEGER,
  composition_id INTEGER,
  asset_id INTEGER,
  status TEXT NOT NULL,
  progress REAL NOT NULL DEFAULT 0,
  step TEXT NOT NULL DEFAULT '',
  params TEXT NOT NULL DEFAULT '{}',
  result TEXT,
  error TEXT,
  created_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT
);
CREATE INDEX sonic_jobs_status ON sonic_jobs(status, created_at);
CREATE TABLE sonic_models (
  id TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_test_at TEXT,
  last_test_ok INTEGER,
  last_test_detail TEXT
);
CREATE TABLE sonic_presets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (kind, name)
);
CREATE VIRTUAL TABLE sonic_fts USING fts5(kind, ref, title, body, tokenize = 'porter unicode61');
`
}
