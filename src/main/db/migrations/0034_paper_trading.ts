import type { Migration } from './types'

export const m0034: Migration = {
  id: 34,
  name: 'paper_trading',
  // TICKR PAPER TRADING LAB: a simulated account that is completely separate from the user's real
  // finance ledger (no foreign keys to fin_*; the engine never writes fin_* tables). The cash/position
  // ledger, orders' fills, decisions, journal events and strategy versions are append-only (triggers),
  // so history cannot be rewritten to make performance look better. Amounts are integer micro-units.
  sql: `
CREATE TABLE paper_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('main','shadow')),
  strategy_id TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  starting_cash_micro INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  closed_at TEXT
);

CREATE TABLE paper_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL REFERENCES paper_accounts(id),
  at TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('deposit','buy','sell')),
  symbol TEXT,
  exchange TEXT,
  qty_micro INTEGER NOT NULL DEFAULT 0,
  price_micro INTEGER NOT NULL DEFAULT 0,
  ref_price_micro INTEGER,
  cash_micro INTEGER NOT NULL,
  fees_micro INTEGER NOT NULL DEFAULT 0,
  spread_micro INTEGER NOT NULL DEFAULT 0,
  slippage_micro INTEGER NOT NULL DEFAULT 0,
  realized_micro INTEGER,
  order_id INTEGER,
  decision_id TEXT,
  price_source TEXT,
  price_as_of TEXT,
  estimated TEXT NOT NULL DEFAULT '[]',
  note TEXT NOT NULL DEFAULT ''
);
CREATE INDEX paper_ledger_acct ON paper_ledger(account_id, id);

CREATE TABLE paper_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL REFERENCES paper_accounts(id),
  decision_id TEXT NOT NULL,
  side TEXT NOT NULL CHECK (side IN ('buy','sell')),
  symbol TEXT NOT NULL,
  exchange TEXT NOT NULL DEFAULT '',
  qty_micro INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
-- Order state changes are events (append-only), never edits.
CREATE TABLE paper_order_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES paper_orders(id),
  at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','partial','filled','cancelled','rejected')),
  filled_micro INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT ''
);

CREATE TABLE paper_decisions (
  id TEXT PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES paper_accounts(id),
  kind TEXT NOT NULL CHECK (kind IN ('entry','no-trade')),
  symbol TEXT NOT NULL,
  exchange TEXT NOT NULL DEFAULT '',
  company TEXT NOT NULL DEFAULT '',
  sector TEXT,
  at TEXT NOT NULL,
  market_price_micro INTEGER,
  entry_micro INTEGER,
  target_micro INTEGER,
  stop_micro INTEGER,
  qty_micro INTEGER,
  thesis TEXT NOT NULL,
  evidence TEXT NOT NULL DEFAULT '[]',
  news TEXT NOT NULL DEFAULT '[]',
  bull TEXT NOT NULL DEFAULT '[]',
  bear TEXT NOT NULL DEFAULT '[]',
  risks TEXT NOT NULL DEFAULT '[]',
  holding_days INTEGER,
  confidence REAL,
  strategy_id TEXT NOT NULL,
  strategy_version INTEGER NOT NULL,
  sources TEXT NOT NULL DEFAULT '[]',
  market TEXT NOT NULL DEFAULT '{}',
  reasons TEXT NOT NULL DEFAULT '[]'
);
CREATE INDEX paper_decisions_acct ON paper_decisions(account_id, at);

CREATE TABLE paper_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  decision_id TEXT NOT NULL REFERENCES paper_decisions(id),
  at TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('order','fill','update','risk','exit-signal','close','review','note','outage')),
  price_micro INTEGER,
  price_source TEXT,
  price_as_of TEXT,
  payload TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX paper_events_decision ON paper_events(decision_id, id);

CREATE TABLE paper_strategies (
  id TEXT NOT NULL,
  version INTEGER NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  params TEXT NOT NULL,
  parent_version INTEGER,
  rationale TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (id, version)
);
CREATE TABLE paper_strategy_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  strategy_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active','candidate','retired','rejected')),
  actor TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT ''
);

CREATE TABLE paper_snapshots (
  account_id INTEGER NOT NULL REFERENCES paper_accounts(id),
  day TEXT NOT NULL,
  at TEXT NOT NULL,
  cash_micro INTEGER NOT NULL,
  positions_micro INTEGER NOT NULL,
  equity_micro INTEGER NOT NULL,
  benchmark_symbol TEXT,
  benchmark_micro INTEGER,
  stale INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (account_id, day)
);

CREATE TABLE paper_cycles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL,
  at TEXT NOT NULL,
  summary TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE paper_kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TRIGGER paper_ledger_no_update BEFORE UPDATE ON paper_ledger BEGIN SELECT RAISE(ABORT, 'paper ledger is append-only'); END;
CREATE TRIGGER paper_ledger_no_delete BEFORE DELETE ON paper_ledger BEGIN SELECT RAISE(ABORT, 'paper ledger is append-only'); END;
CREATE TRIGGER paper_decisions_no_update BEFORE UPDATE ON paper_decisions BEGIN SELECT RAISE(ABORT, 'decisions are permanent'); END;
CREATE TRIGGER paper_decisions_no_delete BEFORE DELETE ON paper_decisions BEGIN SELECT RAISE(ABORT, 'decisions are permanent'); END;
CREATE TRIGGER paper_events_no_update BEFORE UPDATE ON paper_events BEGIN SELECT RAISE(ABORT, 'journal is append-only'); END;
CREATE TRIGGER paper_events_no_delete BEFORE DELETE ON paper_events BEGIN SELECT RAISE(ABORT, 'journal is append-only'); END;
CREATE TRIGGER paper_orders_no_update BEFORE UPDATE ON paper_orders BEGIN SELECT RAISE(ABORT, 'orders are append-only'); END;
CREATE TRIGGER paper_orders_no_delete BEFORE DELETE ON paper_orders BEGIN SELECT RAISE(ABORT, 'orders are append-only'); END;
CREATE TRIGGER paper_order_events_no_update BEFORE UPDATE ON paper_order_events BEGIN SELECT RAISE(ABORT, 'orders are append-only'); END;
CREATE TRIGGER paper_order_events_no_delete BEFORE DELETE ON paper_order_events BEGIN SELECT RAISE(ABORT, 'orders are append-only'); END;
CREATE TRIGGER paper_strategies_no_update BEFORE UPDATE ON paper_strategies BEGIN SELECT RAISE(ABORT, 'strategy versions are permanent'); END;
CREATE TRIGGER paper_strategies_no_delete BEFORE DELETE ON paper_strategies BEGIN SELECT RAISE(ABORT, 'strategy versions are permanent'); END;
CREATE TRIGGER paper_strategy_events_no_update BEFORE UPDATE ON paper_strategy_events BEGIN SELECT RAISE(ABORT, 'append-only'); END;
CREATE TRIGGER paper_strategy_events_no_delete BEFORE DELETE ON paper_strategy_events BEGIN SELECT RAISE(ABORT, 'append-only'); END;
CREATE TRIGGER paper_snapshots_no_update BEFORE UPDATE ON paper_snapshots BEGIN SELECT RAISE(ABORT, 'snapshots are append-only'); END;
CREATE TRIGGER paper_snapshots_no_delete BEFORE DELETE ON paper_snapshots BEGIN SELECT RAISE(ABORT, 'snapshots are append-only'); END;
`
}
