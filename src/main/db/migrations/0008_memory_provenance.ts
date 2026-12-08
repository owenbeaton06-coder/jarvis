import type { Migration } from './types'

export const m0008: Migration = {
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
