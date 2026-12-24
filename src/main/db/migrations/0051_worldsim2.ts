import type { Migration } from './types'

export const m0051: Migration = {
  id: 51,
  name: 'worldsim2',
  // World Simulator 2. Additive only: new tables, and new columns with defaults on wsim_scenarios.
  // wsim_trade — observed goods trade (US$ thousand) by reporter, partner and product group (WITS/Comtrade).
  // wsim_long — long series by country code (Maddison income, population with UN projections, IMF, temperature).
  // wsim_projects, wsim_worlds — the Scenario Lab's projects and the user's fictional worlds.
  // wsim_runs — every simulation ever run, with its inputs, seed and model version.
  sql: `
CREATE TABLE wsim_trade (reporter TEXT NOT NULL, product TEXT NOT NULL, flow TEXT NOT NULL, partner TEXT NOT NULL, year INTEGER NOT NULL, value REAL NOT NULL, PRIMARY KEY (reporter, product, flow, partner)) WITHOUT ROWID;
CREATE INDEX wsim_trade_partner ON wsim_trade(partner, product, flow);
CREATE TABLE wsim_long (series TEXT NOT NULL, code TEXT NOT NULL, year INTEGER NOT NULL, value REAL NOT NULL, PRIMARY KEY (series, code, year)) WITHOUT ROWID;
CREATE TABLE wsim_projects (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL);
CREATE TABLE wsim_worlds (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, data TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE wsim_runs (id INTEGER PRIMARY KEY AUTOINCREMENT, scenario_id INTEGER, kind TEXT NOT NULL, name TEXT NOT NULL, spec TEXT NOT NULL, seed INTEGER NOT NULL, model_version TEXT NOT NULL, summary TEXT NOT NULL, ran_at TEXT NOT NULL);
ALTER TABLE wsim_scenarios ADD COLUMN kind TEXT NOT NULL DEFAULT 'scenario';
ALTER TABLE wsim_scenarios ADD COLUMN project_id INTEGER;
ALTER TABLE wsim_scenarios ADD COLUMN description TEXT NOT NULL DEFAULT '';
ALTER TABLE wsim_scenarios ADD COLUMN model_version TEXT NOT NULL DEFAULT '1.0';
ALTER TABLE wsim_scenarios ADD COLUMN world_id INTEGER;
`
}
