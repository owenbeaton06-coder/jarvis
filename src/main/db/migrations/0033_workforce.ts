import type { Migration } from './types'

export const m0033: Migration = {
  id: 33,
  name: 'agent_workforce',
  // AGENT WORKFORCE: departments, agents (permanent, temporary, archived, templates), missions and their
  // task graph, structured agent messages, the approval queue, three-level workforce memory, model usage,
  // background schedules and an append-only change history (versioning and rollback of workforce changes).
  // Missions and tasks are durable: execution resumes from these rows after a restart.
  sql: `
CREATE TABLE wf_departments (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  objective TEXT NOT NULL DEFAULT '',
  director_id TEXT,
  kg_branch TEXT NOT NULL DEFAULT 'intelligence',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
  builtin INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE wf_agents (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  department_id TEXT NOT NULL REFERENCES wf_departments(id),
  role TEXT NOT NULL,
  specialization TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL CHECK (kind IN ('director','specialist','temporary')),
  supervisor_id TEXT,
  objective TEXT NOT NULL DEFAULT '',
  instructions TEXT NOT NULL DEFAULT '',
  capabilities TEXT NOT NULL DEFAULT '[]',
  tools TEXT NOT NULL DEFAULT '[]',
  max_level TEXT NOT NULL DEFAULT 'independent' CHECK (max_level IN ('independent','supervised','restricted')),
  model_tier TEXT NOT NULL DEFAULT 'standard' CHECK (model_tier IN ('light','standard','deep')),
  memory TEXT NOT NULL DEFAULT '{"agent":true,"department":true,"global":true}',
  lifecycle TEXT NOT NULL DEFAULT 'active' CHECK (lifecycle IN ('active','archived')),
  is_template INTEGER NOT NULL DEFAULT 0,
  template_id TEXT,
  state TEXT NOT NULL DEFAULT 'idle',
  state_detail TEXT NOT NULL DEFAULT '',
  current_task_id TEXT,
  created_by TEXT NOT NULL,
  created_for TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT
);
CREATE INDEX wf_agents_dept ON wf_agents(department_id, lifecycle);

CREATE TABLE wf_missions (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  objective TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('planning','awaiting_approval','running','paused','verifying','completed','failed','cancelled')),
  paused_reason TEXT,
  origin TEXT NOT NULL CHECK (origin IN ('user','jarvis','schedule','event')),
  schedule_id TEXT,
  priority INTEGER NOT NULL DEFAULT 3,
  deadline TEXT,
  plan TEXT NOT NULL DEFAULT '{}',
  budget_tokens INTEGER NOT NULL,
  budget_usd REAL,
  used_input INTEGER NOT NULL DEFAULT 0,
  used_output INTEGER NOT NULL DEFAULT 0,
  used_usd REAL NOT NULL DEFAULT 0,
  usd_known INTEGER NOT NULL DEFAULT 1,
  result TEXT,
  verification TEXT,
  error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  started_at TEXT,
  completed_at TEXT
);
CREATE INDEX wf_missions_status ON wf_missions(status, updated_at);

CREATE TABLE wf_tasks (
  id TEXT PRIMARY KEY,
  mission_id TEXT NOT NULL REFERENCES wf_missions(id) ON DELETE CASCADE,
  parent_id TEXT,
  key TEXT NOT NULL,
  title TEXT NOT NULL,
  objective TEXT NOT NULL,
  deliverable TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL,
  department_id TEXT,
  agent_id TEXT,
  depends_on TEXT NOT NULL DEFAULT '[]',
  tool_ceiling TEXT,
  important INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('pending','queued','running','awaiting_approval','review','completed','failed','cancelled','skipped')),
  priority INTEGER NOT NULL DEFAULT 3,
  depth INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  revisions INTEGER NOT NULL DEFAULT 0,
  feedback TEXT,
  result TEXT,
  summary TEXT,
  reasoning TEXT,
  evidence TEXT NOT NULL DEFAULT '[]',
  confidence REAL,
  verification TEXT,
  review TEXT,
  model TEXT,
  used_input INTEGER NOT NULL DEFAULT 0,
  used_output INTEGER NOT NULL DEFAULT 0,
  stage TEXT NOT NULL DEFAULT '',
  error TEXT,
  job_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  started_at TEXT,
  completed_at TEXT,
  UNIQUE (mission_id, key)
);
CREATE INDEX wf_tasks_mission ON wf_tasks(mission_id, status);
CREATE INDEX wf_tasks_agent ON wf_tasks(agent_id, status);

CREATE TABLE wf_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mission_id TEXT,
  task_id TEXT,
  sender TEXT NOT NULL,
  recipient TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('finding','report','request','delegation','conflict','review','feedback','recommendation','decision','status')),
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  evidence TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL
);
CREATE INDEX wf_messages_mission ON wf_messages(mission_id, id);

CREATE TABLE wf_approvals (
  id TEXT PRIMARY KEY,
  mission_id TEXT,
  task_id TEXT,
  agent_id TEXT NOT NULL,
  level TEXT NOT NULL CHECK (level IN ('supervised','restricted')),
  tool TEXT NOT NULL,
  input TEXT NOT NULL,
  action TEXT NOT NULL,
  why TEXT NOT NULL,
  systems TEXT NOT NULL,
  reversible TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','approved','rejected','cancelled','executed','failed')),
  outcome TEXT,
  created_at TEXT NOT NULL,
  decided_at TEXT
);
CREATE INDEX wf_approvals_status ON wf_approvals(status, created_at);

CREATE TABLE wf_memory (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scope TEXT NOT NULL CHECK (scope IN ('agent','department','global')),
  scope_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  content TEXT NOT NULL,
  source_mission TEXT,
  source_task TEXT,
  source_agent TEXT,
  verified INTEGER NOT NULL DEFAULT 0,
  access TEXT NOT NULL DEFAULT 'normal',
  superseded_by INTEGER,
  correction TEXT,
  nexus_memory_id INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX wf_memory_scope ON wf_memory(scope, scope_id);

CREATE TABLE wf_usage (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  mission_id TEXT,
  task_id TEXT,
  agent_id TEXT,
  purpose TEXT NOT NULL,
  model TEXT NOT NULL,
  tier TEXT NOT NULL,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  usage_reported INTEGER NOT NULL DEFAULT 1,
  usd REAL,
  ok INTEGER NOT NULL,
  ms INTEGER NOT NULL,
  error TEXT
);
CREATE INDEX wf_usage_at ON wf_usage(at);
CREATE INDEX wf_usage_mission ON wf_usage(mission_id);

CREATE TABLE wf_schedules (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  objective TEXT NOT NULL,
  recur TEXT,
  event TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  budget_tokens INTEGER NOT NULL,
  last_mission_id TEXT,
  last_run_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE wf_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  action TEXT NOT NULL,
  before TEXT,
  after TEXT,
  actor TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT ''
);
CREATE INDEX wf_history_entity ON wf_history(entity, entity_id);
CREATE TRIGGER wf_history_no_update BEFORE UPDATE ON wf_history BEGIN SELECT RAISE(ABORT, 'workforce history is append-only'); END;
CREATE TRIGGER wf_history_no_delete BEFORE DELETE ON wf_history BEGIN SELECT RAISE(ABORT, 'workforce history is append-only'); END;

CREATE TABLE wf_kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`
}
