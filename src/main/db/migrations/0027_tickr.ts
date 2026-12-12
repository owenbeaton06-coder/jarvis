import type { Migration } from './types'

export const m0027: Migration = {
  id: 27,
  name: 'tickr',
  // TICKR (market intelligence inside Financial Intelligence). Additive only: existing holdings and
  // quotes are untouched. Trades record buys/sells and update the same holdings (average-cost basis);
  // quotes from the market provider gain their previous close and freshness; plus a watchlist, a cache
  // for provider data (saves API credits across restarts), recommendation history (to notice changes)
  // and an alert log (each alert fires once).
  sql: `
CREATE TABLE fin_trades (
  id INTEGER PRIMARY KEY AUTOINCREMENT, account_id INTEGER NOT NULL REFERENCES fin_accounts(id) ON DELETE CASCADE,
  symbol TEXT NOT NULL, exchange TEXT NOT NULL DEFAULT '', side TEXT NOT NULL CHECK (side IN ('buy', 'sell')), trade_date TEXT NOT NULL,
  quantity_micro INTEGER NOT NULL, price_micro INTEGER NOT NULL, fees_minor INTEGER NOT NULL DEFAULT 0, currency TEXT NOT NULL,
  realized_minor INTEGER, source TEXT NOT NULL DEFAULT 'manual', created_at TEXT NOT NULL
);
CREATE INDEX fin_trades_pos_idx ON fin_trades(account_id, symbol, exchange, trade_date);
CREATE TABLE fin_watchlist (id INTEGER PRIMARY KEY AUTOINCREMENT, symbol TEXT NOT NULL, exchange TEXT NOT NULL DEFAULT '', name TEXT NOT NULL DEFAULT '', currency TEXT, added_at TEXT NOT NULL, UNIQUE(symbol, exchange));
CREATE TABLE fin_market_cache (key TEXT PRIMARY KEY, value TEXT NOT NULL, fetched_at TEXT NOT NULL, expires_at TEXT NOT NULL);
CREATE TABLE fin_market_kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE fin_recommendations (id INTEGER PRIMARY KEY AUTOINCREMENT, symbol TEXT NOT NULL, exchange TEXT NOT NULL DEFAULT '', classification TEXT NOT NULL, score INTEGER NOT NULL, confidence TEXT NOT NULL, payload TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE INDEX fin_recommendations_sym_idx ON fin_recommendations(symbol, exchange, id);
CREATE TABLE fin_alert_log (key TEXT PRIMARY KEY, fired_at TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '');
ALTER TABLE fin_quotes ADD COLUMN previous_close_micro INTEGER;
ALTER TABLE fin_quotes ADD COLUMN freshness TEXT;
`
}
