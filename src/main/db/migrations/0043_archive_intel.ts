import type { Migration } from './types'

// Archive Centre 2.0: a search index over existing records (nothing is moved), and version history and a
// recycle bin for notes, memories and tasks, captured by triggers so every code path is covered.
export const m0043: Migration = {
  id: 43,
  name: 'archive_intel',
  sql: `
CREATE TABLE arc_records (id INTEGER PRIMARY KEY, source TEXT NOT NULL, ref TEXT NOT NULL, category TEXT NOT NULL, project TEXT, title TEXT NOT NULL, body TEXT NOT NULL, ts TEXT NOT NULL, stamp TEXT NOT NULL, hash TEXT NOT NULL, vec BLOB, UNIQUE (source, ref));
CREATE INDEX arc_records_ts ON arc_records(ts);
CREATE VIRTUAL TABLE arc_fts USING fts5(title, body, tokenize = 'porter unicode61');
CREATE TRIGGER arc_records_gone AFTER DELETE ON arc_records BEGIN DELETE FROM arc_fts WHERE rowid = old.id; END;
CREATE TABLE arc_versions (id INTEGER PRIMARY KEY, kind TEXT NOT NULL, ref INTEGER NOT NULL, data TEXT NOT NULL, reason TEXT NOT NULL, at TEXT NOT NULL);
CREATE TABLE arc_log (at TEXT NOT NULL, action TEXT NOT NULL, detail TEXT NOT NULL);
CREATE TABLE arc_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TRIGGER arc_note_edit AFTER UPDATE ON notes WHEN old.title IS NOT new.title OR old.body IS NOT new.body OR old.tags IS NOT new.tags BEGIN INSERT INTO arc_versions (kind, ref, data, reason, at) VALUES ('note', old.id, json_object('id', old.id, 'title', old.title, 'body', old.body, 'tags', old.tags, 'created_at', old.created_at, 'updated_at', old.updated_at, 'category', old.category, 'project_id', old.project_id, 'uid', old.uid), 'edited', strftime('%Y-%m-%dT%H:%M:%fZ','now')); END;
CREATE TRIGGER arc_note_delete AFTER DELETE ON notes BEGIN INSERT INTO arc_versions (kind, ref, data, reason, at) VALUES ('note', old.id, json_object('id', old.id, 'title', old.title, 'body', old.body, 'tags', old.tags, 'created_at', old.created_at, 'updated_at', old.updated_at, 'category', old.category, 'project_id', old.project_id, 'uid', old.uid), 'deleted', strftime('%Y-%m-%dT%H:%M:%fZ','now')); END;
CREATE TRIGGER arc_memory_edit AFTER UPDATE ON memories WHEN old.content IS NOT new.content OR old.category IS NOT new.category BEGIN INSERT INTO arc_versions (kind, ref, data, reason, at) VALUES ('memory', old.id, json_object('id', old.id, 'content', old.content, 'category', old.category, 'source', old.source, 'conversation_id', old.conversation_id, 'created_at', old.created_at, 'updated_at', old.updated_at, 'status', old.status, 'importance', old.importance, 'sensitive', old.sensitive, 'uid', old.uid, 'project_id', old.project_id, 'expires_at', old.expires_at, 'confidence', old.confidence, 'verified', old.verified, 'superseded_by', old.superseded_by, 'conflict_with', old.conflict_with, 'last_used_at', old.last_used_at, 'use_count', old.use_count), 'edited', strftime('%Y-%m-%dT%H:%M:%fZ','now')); END;
CREATE TRIGGER arc_memory_delete AFTER DELETE ON memories BEGIN INSERT INTO arc_versions (kind, ref, data, reason, at) VALUES ('memory', old.id, json_object('id', old.id, 'content', old.content, 'category', old.category, 'source', old.source, 'conversation_id', old.conversation_id, 'created_at', old.created_at, 'updated_at', old.updated_at, 'status', old.status, 'importance', old.importance, 'sensitive', old.sensitive, 'uid', old.uid, 'project_id', old.project_id, 'expires_at', old.expires_at, 'confidence', old.confidence, 'verified', old.verified, 'superseded_by', old.superseded_by, 'conflict_with', old.conflict_with, 'last_used_at', old.last_used_at, 'use_count', old.use_count), 'deleted', strftime('%Y-%m-%dT%H:%M:%fZ','now')); END;
CREATE TRIGGER arc_task_edit AFTER UPDATE ON tasks WHEN old.title IS NOT new.title OR old.notes IS NOT new.notes OR old.due_at IS NOT new.due_at BEGIN INSERT INTO arc_versions (kind, ref, data, reason, at) VALUES ('task', old.id, json_object('id', old.id, 'title', old.title, 'notes', old.notes, 'priority', old.priority, 'due_at', old.due_at, 'completed_at', old.completed_at, 'created_at', old.created_at, 'list_name', old.list_name, 'project_id', old.project_id, 'uid', old.uid), 'edited', strftime('%Y-%m-%dT%H:%M:%fZ','now')); END;
CREATE TRIGGER arc_task_delete AFTER DELETE ON tasks BEGIN INSERT INTO arc_versions (kind, ref, data, reason, at) VALUES ('task', old.id, json_object('id', old.id, 'title', old.title, 'notes', old.notes, 'priority', old.priority, 'due_at', old.due_at, 'completed_at', old.completed_at, 'created_at', old.created_at, 'list_name', old.list_name, 'project_id', old.project_id, 'uid', old.uid), 'deleted', strftime('%Y-%m-%dT%H:%M:%fZ','now')); END;
`
}
