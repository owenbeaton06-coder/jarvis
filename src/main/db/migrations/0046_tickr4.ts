import type { Migration } from './types'

export const m0046: Migration = {
  id: 46,
  name: 'tickr4',
  // TICKR 4.0. Additive only: no existing row or column changes.
  // fin_holding_events — a permanent history of every holding change (add, edit, remove), with the values
  //   before and after, so editing or removing a position never loses what was recorded.
  // fin_securities — the canonical identity of each listing TickR tracks (SYMBOL:EXCHANGE) and how each
  //   provider spells it, with when it was last verified against a provider's symbol search.
  sql: `
CREATE TABLE fin_holding_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  holding_id INTEGER NOT NULL,
  account_id INTEGER NOT NULL,
  action TEXT NOT NULL,
  symbol TEXT NOT NULL,
  exchange TEXT NOT NULL DEFAULT '',
  before TEXT,
  after TEXT,
  actor TEXT NOT NULL,
  at TEXT NOT NULL
);
CREATE INDEX fin_holding_events_holding_idx ON fin_holding_events(holding_id, id);
CREATE TABLE fin_securities (
  canonical_id TEXT PRIMARY KEY,
  symbol TEXT NOT NULL,
  exchange TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL DEFAULT '',
  currency TEXT,
  country TEXT,
  type TEXT,
  yahoo TEXT NOT NULL,
  td_symbol TEXT NOT NULL,
  td_exchange TEXT NOT NULL DEFAULT '',
  verified_at TEXT,
  source TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);
`
}
