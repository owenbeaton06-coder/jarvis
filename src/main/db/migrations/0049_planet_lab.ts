import type { Migration } from './types'

export const m0049: Migration = {
  id: 49,
  name: 'planet_lab',
  // Exoplanet Research Laboratory. Additive only: existing Planet Discovery data is untouched.
  // sci_catalog.extra — more archive columns per row (distance, star type, discovery method/facility,
  //   insolation, Kepler vetting flags …), filled on the next catalogue refresh.
  // lab_status / lab_status_history — the 6-stage research pipeline you control (Confirmed only ever
  //   comes from the archive), with every change and its evidence.
  // lab_collection, lab_missions, lab_weekly, lab_reports, lab_kv.
  sql: `
ALTER TABLE sci_catalog ADD COLUMN extra TEXT NOT NULL DEFAULT '{}';
CREATE TABLE lab_status (key TEXT PRIMARY KEY, stage TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL);
CREATE TABLE lab_status_history (id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL, at TEXT NOT NULL, from_stage TEXT, to_stage TEXT NOT NULL, actor TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', evidence TEXT NOT NULL DEFAULT '[]');
CREATE INDEX lab_status_history_key ON lab_status_history(key, id);
CREATE TABLE lab_collection (key TEXT PRIMARY KEY, added_at TEXT NOT NULL, note TEXT NOT NULL DEFAULT '');
CREATE TABLE lab_missions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  objective TEXT NOT NULL,
  spec TEXT NOT NULL,
  method TEXT NOT NULL DEFAULT '',
  origin TEXT NOT NULL,
  status TEXT NOT NULL,
  progress REAL NOT NULL DEFAULT 0,
  investigated INTEGER NOT NULL DEFAULT 0,
  findings TEXT NOT NULL DEFAULT '[]',
  report TEXT,
  error TEXT,
  created_at TEXT NOT NULL,
  finished_at TEXT
);
CREATE TABLE lab_weekly (week TEXT PRIMARY KEY, key TEXT NOT NULL, name TEXT NOT NULL, score REAL NOT NULL, reasons TEXT NOT NULL, report TEXT NOT NULL, selected_at TEXT NOT NULL);
CREATE TABLE lab_reports (id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT, title TEXT NOT NULL, body TEXT NOT NULL, sources TEXT NOT NULL DEFAULT '[]', ai INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
CREATE TABLE lab_kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`
}
