import type { Migration } from './types'

export const m0032: Migration = {
  id: 32,
  name: 'knowledge_graph',
  // KNOWLEDGE GRAPH 2.0: a stored, evolving graph derived from JARVIS's own records (memories,
  // conversations, projects, goals, tasks, notes, research, science, engineering, finance, videos…).
  // Additive: source tables are untouched; the graph can always be rebuilt from them.
  sql: `
CREATE TABLE kg_nodes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  meta TEXT NOT NULL DEFAULT '{}',
  source_type TEXT NOT NULL,
  source_id TEXT,
  trust TEXT NOT NULL CHECK (trust IN ('user','verified','inferred','unverified')),
  confidence REAL NOT NULL DEFAULT 1,
  importance REAL NOT NULL DEFAULT 0.5,
  access TEXT NOT NULL DEFAULT 'normal',
  valid_from TEXT,
  valid_to TEXT,
  embedding BLOB,
  embedded_text_hash TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX kg_nodes_type ON kg_nodes(type);
CREATE INDEX kg_nodes_source ON kg_nodes(source_type, source_id);
CREATE INDEX kg_nodes_valid ON kg_nodes(valid_to);
CREATE TABLE kg_aliases (alias TEXT NOT NULL, node_id INTEGER NOT NULL REFERENCES kg_nodes(id) ON DELETE CASCADE, PRIMARY KEY (alias, node_id));
CREATE INDEX kg_aliases_node ON kg_aliases(node_id);
CREATE TABLE kg_edges (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  src INTEGER NOT NULL REFERENCES kg_nodes(id) ON DELETE CASCADE,
  dst INTEGER NOT NULL REFERENCES kg_nodes(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  confidence REAL NOT NULL,
  strength REAL NOT NULL DEFAULT 1,
  explicit INTEGER NOT NULL,
  access TEXT NOT NULL DEFAULT 'normal',
  valid_from TEXT,
  valid_to TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (src, dst, type)
);
CREATE INDEX kg_edges_src ON kg_edges(src, type);
CREATE INDEX kg_edges_dst ON kg_edges(dst, type);
CREATE TABLE kg_edge_sources (
  edge_id INTEGER NOT NULL REFERENCES kg_edges(id) ON DELETE CASCADE,
  source_type TEXT NOT NULL,
  source_id TEXT,
  evidence TEXT NOT NULL,
  confidence REAL NOT NULL,
  at TEXT NOT NULL,
  PRIMARY KEY (edge_id, source_type, source_id)
);
CREATE TABLE kg_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  entity TEXT NOT NULL CHECK (entity IN ('node','edge')),
  entity_id INTEGER NOT NULL,
  action TEXT NOT NULL,
  before TEXT,
  after TEXT,
  actor TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT ''
);
CREATE INDEX kg_history_entity ON kg_history(entity, entity_id);
CREATE INDEX kg_history_at ON kg_history(at);
CREATE TRIGGER kg_history_append_only_u BEFORE UPDATE ON kg_history BEGIN SELECT RAISE(ABORT, 'knowledge history is append-only'); END;
CREATE TRIGGER kg_history_append_only_d BEFORE DELETE ON kg_history BEGIN SELECT RAISE(ABORT, 'knowledge history is append-only'); END;
CREATE TABLE kg_ingest (
  source_type TEXT NOT NULL,
  source_id TEXT NOT NULL,
  hash TEXT NOT NULL,
  stage TEXT NOT NULL DEFAULT 'structure',
  at TEXT NOT NULL,
  error TEXT,
  PRIMARY KEY (source_type, source_id, stage)
);
CREATE TABLE kg_discoveries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  why TEXT NOT NULL,
  evidence TEXT NOT NULL DEFAULT '[]',
  node_ids TEXT NOT NULL DEFAULT '[]',
  confidence REAL NOT NULL,
  access TEXT NOT NULL DEFAULT 'normal',
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','dismissed','accepted')),
  dedupe_key TEXT UNIQUE
);
CREATE TABLE kg_kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`
}
