import type { Migration } from './types'

export const m0058: Migration = {
  id: 58,
  name: 'intelligence-centre',
  // Objectives on top of goals, decisions, the intelligence bus, the research pipeline and operations reports. Additive only.
  sql: `
CREATE TABLE ic_kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE ic_objectives (goal_id INTEGER PRIMARY KEY REFERENCES goals(id) ON DELETE CASCADE, done_when TEXT NOT NULL DEFAULT '[]', helping INTEGER NOT NULL DEFAULT 0, pace TEXT, created_at TEXT NOT NULL);
CREATE TABLE ic_assign (milestone_id INTEGER PRIMARY KEY REFERENCES goal_milestones(id) ON DELETE CASCADE, agent_id TEXT NOT NULL, at TEXT NOT NULL);
CREATE TABLE ic_links (id INTEGER PRIMARY KEY AUTOINCREMENT, goal_id INTEGER NOT NULL REFERENCES goals(id) ON DELETE CASCADE, milestone_id INTEGER REFERENCES goal_milestones(id) ON DELETE SET NULL, kind TEXT NOT NULL CHECK (kind IN ('mission','research','decision')), ref TEXT NOT NULL, at TEXT NOT NULL, UNIQUE (kind, ref));
CREATE INDEX ic_links_goal ON ic_links(goal_id);
CREATE TABLE ic_log (id INTEGER PRIMARY KEY AUTOINCREMENT, goal_id INTEGER NOT NULL REFERENCES goals(id) ON DELETE CASCADE, at TEXT NOT NULL, actor TEXT NOT NULL, text TEXT NOT NULL);
CREATE INDEX ic_log_goal ON ic_log(goal_id, id);
CREATE INDEX ic_log_at ON ic_log(at);
CREATE TABLE ic_decisions (id INTEGER PRIMARY KEY AUTOINCREMENT, question TEXT NOT NULL, context TEXT NOT NULL DEFAULT '', criteria TEXT NOT NULL, options TEXT NOT NULL, source TEXT NOT NULL CHECK (source IN ('ai','you')), notes TEXT NOT NULL DEFAULT '[]', goal_id INTEGER REFERENCES goals(id) ON DELETE SET NULL, status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','decided','dropped')), chosen TEXT, reason TEXT NOT NULL DEFAULT '', outcome TEXT NOT NULL DEFAULT '', review_at TEXT, created_at TEXT NOT NULL, decided_at TEXT);
CREATE TABLE ic_bus (id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL UNIQUE, at TEXT NOT NULL, topic TEXT NOT NULL, sender TEXT NOT NULL, recipient TEXT NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', privacy TEXT NOT NULL DEFAULT 'normal', ref TEXT NOT NULL DEFAULT '', status TEXT NOT NULL CHECK (status IN ('delivered','refused','failed')), note TEXT NOT NULL DEFAULT '');
CREATE INDEX ic_bus_topic ON ic_bus(topic, at);
CREATE TABLE ic_pipeline (id INTEGER PRIMARY KEY AUTOINCREMENT, question TEXT NOT NULL, stage TEXT NOT NULL, asked TEXT NOT NULL, error TEXT, goal_id INTEGER REFERENCES goals(id) ON DELETE SET NULL, report_id INTEGER, res_id INTEGER, attempts INTEGER NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT '', remembered INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE ic_reports (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL CHECK (kind IN ('daily','weekly')), period TEXT NOT NULL, data TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE (kind, period));
`
}
