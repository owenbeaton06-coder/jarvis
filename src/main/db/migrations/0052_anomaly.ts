import type { Migration } from './types'

export const m0052: Migration = {
  id: 52,
  name: 'anomaly',
  // Anomaly Detection Intelligence. Additive only. sys_history (the monitor's minutes) stays the source
  // for resource baselines; these tables hold everything that is new.
  // anom_audit can only be added to: triggers refuse changes, and each row carries a hash of the one before.
  sql: `
CREATE TABLE anom_events (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, source TEXT NOT NULL, kind TEXT NOT NULL, resource TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '');
CREATE INDEX anom_events_at ON anom_events(at);
CREATE TABLE anom_incidents (
  id INTEGER PRIMARY KEY AUTOINCREMENT, uid TEXT NOT NULL UNIQUE, title TEXT NOT NULL, severity TEXT NOT NULL, confidence REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'open', opened_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, closed_at INTEGER,
  links TEXT NOT NULL DEFAULT '[]', report TEXT NOT NULL DEFAULT '{}', ai TEXT, notified TEXT
);
CREATE TABLE anom_anomalies (
  id INTEGER PRIMARY KEY AUTOINCREMENT, uid TEXT NOT NULL UNIQUE, key TEXT NOT NULL,
  detected_at INTEGER NOT NULL, began_at INTEGER NOT NULL, last_seen INTEGER NOT NULL, ended_at INTEGER, count INTEGER NOT NULL DEFAULT 1,
  category TEXT NOT NULL, detector TEXT NOT NULL, method TEXT NOT NULL, severity TEXT NOT NULL, confidence REAL NOT NULL,
  title TEXT NOT NULL, resource TEXT NOT NULL, resource_type TEXT NOT NULL, observed TEXT NOT NULL, expected TEXT NOT NULL, value REAL,
  evidence TEXT NOT NULL, explanations TEXT NOT NULL, actions TEXT NOT NULL, entities TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open', incident_id INTEGER REFERENCES anom_incidents(id), note TEXT NOT NULL DEFAULT ''
);
CREATE INDEX anom_anomalies_key ON anom_anomalies(key, status);
CREATE INDEX anom_anomalies_at ON anom_anomalies(detected_at);
CREATE TABLE anom_metrics (metric TEXT NOT NULL, t INTEGER NOT NULL, v REAL NOT NULL, PRIMARY KEY (metric, t)) WITHOUT ROWID;
CREATE TABLE anom_baselines (key TEXT PRIMARY KEY, n INTEGER NOT NULL, mean REAL NOT NULL, m2 REAL NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE anom_known (kind TEXT NOT NULL, key TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL, PRIMARY KEY (kind, key)) WITHOUT ROWID;
CREATE TABLE anom_folders (id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL UNIQUE, added_at INTEGER NOT NULL, scanned_at INTEGER, files INTEGER NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT '');
CREATE TABLE anom_files (folder_id INTEGER NOT NULL REFERENCES anom_folders(id) ON DELETE CASCADE, path TEXT NOT NULL, size INTEGER NOT NULL, mtime INTEGER NOT NULL, mode INTEGER NOT NULL, hash TEXT, PRIMARY KEY (folder_id, path)) WITHOUT ROWID;
CREATE TABLE anom_rules (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, metric TEXT NOT NULL, op TEXT NOT NULL, threshold REAL NOT NULL, minutes INTEGER NOT NULL, severity TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1);
CREATE TABLE anom_feedback (key TEXT PRIMARY KEY, verdict TEXT NOT NULL, severity TEXT NOT NULL, value REAL, at INTEGER NOT NULL);
CREATE TABLE anom_reports (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, period TEXT NOT NULL, at INTEGER NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, UNIQUE(kind, period));
CREATE TABLE anom_audit (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL, result TEXT NOT NULL, prev TEXT NOT NULL, hash TEXT NOT NULL);
CREATE TRIGGER anom_audit_no_update BEFORE UPDATE ON anom_audit BEGIN SELECT RAISE(ABORT, 'The audit record cannot be changed.'); END;
CREATE TRIGGER anom_audit_no_delete BEFORE DELETE ON anom_audit BEGIN SELECT RAISE(ABORT, 'The audit record cannot be deleted.'); END;
`
}
