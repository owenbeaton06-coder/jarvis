import type { Migration } from './types'

export const m0020: Migration = {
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
  }
