import type { Migration } from './types'

export const m0009: Migration = {
    id: 9,
    name: 'finance',
    // Financial Intelligence ledger (this Mac only for now). Money is INTEGER minor units with an
    // ISO-4217 currency; every record keeps its source and verification state; imports are
    // idempotent (dedupe_key) and staged for review before they become transactions.
    sql: `
CREATE TABLE fin_institutions (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, country TEXT NOT NULL DEFAULT 'CA', created_at TEXT NOT NULL);
CREATE TABLE fin_connections (
  id INTEGER PRIMARY KEY AUTOINCREMENT, provider TEXT NOT NULL, institution_id INTEGER REFERENCES fin_institutions(id),
  status TEXT NOT NULL, last_sync_at TEXT, error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE fin_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, kind TEXT NOT NULL, currency TEXT NOT NULL DEFAULT 'CAD',
  institution_id INTEGER REFERENCES fin_institutions(id), connection_id INTEGER REFERENCES fin_connections(id),
  liability INTEGER NOT NULL DEFAULT 0, balance_minor INTEGER, balance_as_of TEXT, balance_source TEXT NOT NULL DEFAULT 'manual',
  mask TEXT, source TEXT NOT NULL DEFAULT 'manual', verified INTEGER NOT NULL DEFAULT 1, archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE fin_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'expense', parent_id INTEGER REFERENCES fin_categories(id),
  system INTEGER NOT NULL DEFAULT 0, UNIQUE(name, kind)
);
CREATE TABLE fin_transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, account_id INTEGER NOT NULL REFERENCES fin_accounts(id) ON DELETE CASCADE,
  posted_at TEXT NOT NULL, amount_minor INTEGER NOT NULL, currency TEXT NOT NULL, description TEXT NOT NULL, merchant TEXT,
  category_id INTEGER REFERENCES fin_categories(id), status TEXT NOT NULL DEFAULT 'posted', source TEXT NOT NULL,
  import_id INTEGER, dedupe_key TEXT, verified INTEGER NOT NULL DEFAULT 1, notes TEXT, tax_minor INTEGER,
  original_amount_minor INTEGER, original_currency TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  UNIQUE(account_id, dedupe_key)
);
CREATE INDEX fin_tx_date_idx ON fin_transactions(posted_at);
CREATE INDEX fin_tx_account_idx ON fin_transactions(account_id, posted_at);
CREATE TABLE fin_imports (
  id INTEGER PRIMARY KEY AUTOINCREMENT, account_id INTEGER NOT NULL REFERENCES fin_accounts(id) ON DELETE CASCADE, file_name TEXT NOT NULL,
  file_hash TEXT NOT NULL, mapping TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'review', rows_total INTEGER NOT NULL DEFAULT 0,
  rows_new INTEGER NOT NULL DEFAULT 0, rows_duplicate INTEGER NOT NULL DEFAULT 0, rows_error INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, committed_at TEXT
);
CREATE TABLE fin_import_rows (
  id INTEGER PRIMARY KEY AUTOINCREMENT, import_id INTEGER NOT NULL REFERENCES fin_imports(id) ON DELETE CASCADE, line INTEGER NOT NULL,
  posted_at TEXT, amount_minor INTEGER, description TEXT, dedupe_key TEXT, duplicate_of INTEGER, include INTEGER NOT NULL DEFAULT 1,
  issue TEXT, category_id INTEGER
);
CREATE TABLE fin_holdings (
  id INTEGER PRIMARY KEY AUTOINCREMENT, account_id INTEGER NOT NULL REFERENCES fin_accounts(id) ON DELETE CASCADE, symbol TEXT NOT NULL,
  exchange TEXT NOT NULL DEFAULT '', name TEXT NOT NULL DEFAULT '', asset_class TEXT NOT NULL DEFAULT 'stock',
  quantity_micro INTEGER NOT NULL, cost_minor INTEGER, currency TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'manual',
  as_of TEXT NOT NULL, verified INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE fin_quotes (
  id INTEGER PRIMARY KEY AUTOINCREMENT, symbol TEXT NOT NULL, exchange TEXT NOT NULL DEFAULT '', price_minor INTEGER NOT NULL,
  currency TEXT NOT NULL, as_of TEXT NOT NULL, source TEXT NOT NULL, delayed INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX fin_quotes_sym_idx ON fin_quotes(symbol, exchange, as_of);
CREATE TABLE fin_fx_rates (
  id INTEGER PRIMARY KEY AUTOINCREMENT, base TEXT NOT NULL, quote TEXT NOT NULL, rate_micro INTEGER NOT NULL, as_of TEXT NOT NULL,
  source TEXT NOT NULL, UNIQUE(base, quote, as_of)
);
CREATE TABLE fin_goals (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, target_minor INTEGER NOT NULL, currency TEXT NOT NULL DEFAULT 'CAD',
  target_date TEXT, account_id INTEGER REFERENCES fin_accounts(id) ON DELETE SET NULL, saved_minor INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE fin_budget_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT, month TEXT NOT NULL, category_id INTEGER NOT NULL REFERENCES fin_categories(id),
  limit_minor INTEGER NOT NULL, currency TEXT NOT NULL DEFAULT 'CAD', UNIQUE(month, category_id)
);
CREATE TABLE fin_recurring (
  id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL, account_id INTEGER NOT NULL, status TEXT NOT NULL,
  note TEXT, updated_at TEXT NOT NULL, UNIQUE(key, account_id)
);
CREATE TABLE fin_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT NOT NULL UNIQUE, currency TEXT NOT NULL, assets_minor INTEGER NOT NULL,
  liabilities_minor INTEGER NOT NULL, net_minor INTEGER NOT NULL, unconverted TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL
);
CREATE TABLE fin_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, entity TEXT NOT NULL,
  entity_id INTEGER, detail TEXT NOT NULL DEFAULT ''
);
CREATE INDEX fin_audit_at_idx ON fin_audit(at);
INSERT INTO fin_categories (name, kind, system) VALUES
  ('Groceries', 'expense', 1), ('Dining', 'expense', 1), ('Transport', 'expense', 1), ('Housing', 'expense', 1), ('Utilities', 'expense', 1),
  ('Phone & Internet', 'expense', 1), ('Subscriptions', 'expense', 1), ('Shopping', 'expense', 1), ('Entertainment', 'expense', 1),
  ('Health', 'expense', 1), ('Education', 'expense', 1), ('Travel', 'expense', 1), ('Gifts', 'expense', 1), ('Fees & Interest', 'expense', 1),
  ('Other', 'expense', 1), ('Salary', 'income', 1), ('Self-employment', 'income', 1), ('Investment income', 'income', 1), ('Other income', 'income', 1),
  ('Transfer', 'transfer', 1);
`
  }
