import type { Migration } from './types'

export const m0059: Migration = {
  id: 59,
  name: 'parallel-execution',
  // Task groups, per-task deadlines, locks and pauses, and one row per execution. Additive.
  sql: `
ALTER TABLE wf_missions ADD COLUMN shape TEXT NOT NULL DEFAULT 'mission';
ALTER TABLE wf_missions ADD COLUMN max_parallel INTEGER;
ALTER TABLE wf_missions ADD COLUMN synthesis TEXT;
ALTER TABLE wf_tasks ADD COLUMN deadline TEXT;
ALTER TABLE wf_tasks ADD COLUMN locks TEXT NOT NULL DEFAULT '[]';
ALTER TABLE wf_tasks ADD COLUMN held INTEGER NOT NULL DEFAULT 0;
ALTER TABLE wf_tasks ADD COLUMN tried TEXT NOT NULL DEFAULT '[]';
CREATE TABLE wf_runs (id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT NOT NULL REFERENCES wf_tasks(id) ON DELETE CASCADE, mission_id TEXT NOT NULL, agent_id TEXT, attempt INTEGER NOT NULL, started_at TEXT NOT NULL, ended_at TEXT, outcome TEXT NOT NULL DEFAULT 'running', queued_ms INTEGER NOT NULL DEFAULT 0, model_calls INTEGER NOT NULL DEFAULT 0, model_ms INTEGER NOT NULL DEFAULT 0, held_back_ms INTEGER NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT '');
CREATE INDEX wf_runs_task ON wf_runs(task_id, id);
CREATE INDEX wf_runs_mission ON wf_runs(mission_id, id);
CREATE INDEX wf_runs_at ON wf_runs(started_at);
CREATE TABLE wf_attachments (task_id TEXT PRIMARY KEY REFERENCES wf_tasks(id) ON DELETE CASCADE, name TEXT NOT NULL, text TEXT NOT NULL);
`
}
