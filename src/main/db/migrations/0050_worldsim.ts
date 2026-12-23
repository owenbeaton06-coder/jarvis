import type { Migration } from './types'

export const m0050: Migration = {
  id: 50,
  name: 'worldsim',
  // World Simulator. Additive only.
  // wsim_countries / wsim_values — World Bank country metadata and indicator values (one row per country,
  //   indicator and year), with wsim_sources recording when each indicator was fetched and from where.
  // wsim_commodity — monthly commodity prices (market data). wsim_scenarios — saved scenarios and results.
  sql: `
CREATE TABLE wsim_countries (iso3 TEXT PRIMARY KEY, iso2 TEXT NOT NULL, name TEXT NOT NULL, region TEXT NOT NULL, income TEXT NOT NULL, capital TEXT NOT NULL, lat REAL, lon REAL);
CREATE TABLE wsim_values (iso3 TEXT NOT NULL, indicator TEXT NOT NULL, year INTEGER NOT NULL, value REAL NOT NULL, PRIMARY KEY (iso3, indicator, year));
CREATE INDEX wsim_values_ind ON wsim_values(indicator, year);
CREATE TABLE wsim_sources (indicator TEXT PRIMARY KEY, source TEXT NOT NULL, url TEXT NOT NULL, fetched_at TEXT NOT NULL, rows INTEGER NOT NULL, latest_year INTEGER, error TEXT);
CREATE TABLE wsim_commodity (id TEXT NOT NULL, date TEXT NOT NULL, price REAL NOT NULL, PRIMARY KEY (id, date));
CREATE TABLE wsim_scenarios (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, spec TEXT NOT NULL, result TEXT, summary TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
`
}
