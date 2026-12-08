import type { Migration } from './types'

export const m0017: Migration = {
    id: 17,
    name: 'performance-forecasting',
    // PREDICTIVE PERFORMANCE INTELLIGENCE: effort estimates on goals and milestones (tasks already have
    // one on their link), minutes a habit takes (reserved from weekly capacity), every estimate ever
    // given (original and revisions, never overwritten), and the published forecasts (so a forecast
    // only changes on meaningful new data, and predictions can be compared with outcomes later).
    sql: `
ALTER TABLE goals ADD COLUMN estimate_min INTEGER;
ALTER TABLE goal_milestones ADD COLUMN estimate_min INTEGER;
ALTER TABLE habits ADD COLUMN minutes INTEGER;
CREATE TABLE perf_estimates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entity TEXT NOT NULL CHECK (entity IN ('goal','milestone','task')),
  entity_id INTEGER NOT NULL,
  minutes INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('original','revised')),
  at TEXT NOT NULL
);
CREATE INDEX perf_estimates_idx ON perf_estimates(entity, entity_id, id);
CREATE TABLE perf_forecasts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  goal_id INTEGER NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  method TEXT NOT NULL,
  predicted TEXT,
  target TEXT,
  status TEXT NOT NULL,
  probability REAL,
  confidence TEXT,
  remaining_min INTEGER,
  inputs TEXT NOT NULL
);
CREATE INDEX perf_forecasts_idx ON perf_forecasts(goal_id, id);
`
  }
