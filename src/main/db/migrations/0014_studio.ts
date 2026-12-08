import type { Migration } from './types'

export const m0014: Migration = {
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
  }
