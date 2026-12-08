import type { Migration } from './types'

export const m0016: Migration = {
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
  }
