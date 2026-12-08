import type { Migration } from './types'

export const m0012: Migration = {
    id: 12,
    name: 'quote-precision-personality',
    // Prices with more than two decimals (e.g. $0.1234 or 12.34567): quotes keep the price per unit
    // in millionths (price_minor stays, rounded, for older readers). Personality: a short record of
    // JARVIS's recent openings (to avoid repeating itself) and how the user reacted to its humour.
    sql: `
ALTER TABLE fin_quotes ADD COLUMN price_micro INTEGER;
UPDATE fin_quotes SET price_micro = price_minor * 10000;
CREATE TABLE personality_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  kind TEXT NOT NULL,
  text TEXT NOT NULL
);
CREATE INDEX personality_log_kind_idx ON personality_log(kind, at);
`
  }
