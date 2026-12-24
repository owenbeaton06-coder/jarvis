import type { Migration } from './types'

export const m0053: Migration = {
  id: 53,
  name: 'anomaly2',
  // Anomaly Detection 2.0. Additive only.
  sql: `
CREATE TABLE anom_predictions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, resource TEXT NOT NULL, confidence REAL NOT NULL,
  eta TEXT, evidence TEXT NOT NULL, consequences TEXT NOT NULL, prevention TEXT NOT NULL, limit_value REAL, due_by INTEGER,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'active', closed_at INTEGER
);
CREATE INDEX anom_predictions_key ON anom_predictions(key, status);
CREATE TABLE anom_investigations (
  incident_id INTEGER PRIMARY KEY REFERENCES anom_incidents(id) ON DELETE CASCADE, state TEXT NOT NULL, started_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  severity TEXT NOT NULL, steps TEXT NOT NULL DEFAULT '[]', causes TEXT NOT NULL DEFAULT '[]', summary TEXT NOT NULL DEFAULT '', advice TEXT NOT NULL DEFAULT '[]', checks INTEGER NOT NULL DEFAULT 0, next_check INTEGER
);
CREATE TABLE anom_app_daily (app TEXT NOT NULL, day INTEGER NOT NULL, cpu REAL NOT NULL, mem REAL NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (app, day)) WITHOUT ROWID;
CREATE TABLE anom_workflows (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, spec TEXT NOT NULL);
CREATE TABLE anom_workflow_runs (id INTEGER PRIMARY KEY AUTOINCREMENT, workflow_id INTEGER NOT NULL, name TEXT NOT NULL, anomaly_id INTEGER NOT NULL, key TEXT NOT NULL, at INTEGER NOT NULL, ok INTEGER NOT NULL, result TEXT NOT NULL);
CREATE INDEX anom_workflow_runs_key ON anom_workflow_runs(workflow_id, key, at);
CREATE TABLE anom_approvals (id INTEGER PRIMARY KEY AUTOINCREMENT, anomaly_id INTEGER NOT NULL, action_id TEXT NOT NULL, label TEXT NOT NULL, asked_at INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'waiting', decided_at INTEGER, UNIQUE(anomaly_id, action_id));
CREATE TABLE anom_fixes (id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL, title TEXT NOT NULL, what TEXT NOT NULL, at INTEGER NOT NULL, result TEXT, checked_at INTEGER);
CREATE TABLE anom_storage (path TEXT NOT NULL, at INTEGER NOT NULL, kb INTEGER NOT NULL, PRIMARY KEY (path, at)) WITHOUT ROWID;
`
}
