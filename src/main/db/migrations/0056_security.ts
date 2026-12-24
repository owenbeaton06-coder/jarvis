import type { Migration } from './types'

export const m0056: Migration = {
  id: 56,
  name: 'cybersecurity-centre',
  // Columns ending in _enc are encrypted with the Mac's Keychain. No column ever holds a password or a key:
  // exposed keys are kept as a one-way fingerprint and a masked hint. Threats, incidents and the sealed audit
  // log stay in the anom_* tables. Additive only.
  sql: `
CREATE TABLE sec_accounts (id INTEGER PRIMARY KEY AUTOINCREMENT, provider TEXT NOT NULL, label TEXT NOT NULL, ident_enc TEXT, ident_hint TEXT, source TEXT NOT NULL DEFAULT 'you', facts TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL, read_at INTEGER, UNIQUE(provider, ident_hint));
CREATE TABLE sec_checks (account_id INTEGER NOT NULL REFERENCES sec_accounts(id) ON DELETE CASCADE, chk TEXT NOT NULL, ok INTEGER, basis TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (account_id, chk));
CREATE TABLE sec_emails (id INTEGER PRIMARY KEY AUTOINCREMENT, email_enc TEXT NOT NULL, hint TEXT NOT NULL, hash TEXT NOT NULL UNIQUE, added_at INTEGER NOT NULL, checked_at INTEGER, note TEXT);
CREATE TABLE sec_breaches (name TEXT PRIMARY KEY, title TEXT NOT NULL, domain TEXT NOT NULL, date TEXT NOT NULL, added TEXT NOT NULL, count INTEGER NOT NULL, data TEXT NOT NULL, verified INTEGER NOT NULL);
CREATE INDEX sec_breaches_domain ON sec_breaches(domain);
CREATE TABLE sec_exposures (id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL UNIQUE, kind TEXT NOT NULL, title TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '{}', severity TEXT NOT NULL, email_id INTEGER REFERENCES sec_emails(id) ON DELETE CASCADE, folder_id INTEGER, status TEXT NOT NULL DEFAULT 'open', first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL, fixed_at INTEGER);
CREATE INDEX sec_exposures_status ON sec_exposures(status);
CREATE TABLE sec_folders (id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL UNIQUE, added_at INTEGER NOT NULL, scanned_at INTEGER, files INTEGER, skipped INTEGER, note TEXT);
CREATE TABLE sec_rotation (id INTEGER PRIMARY KEY AUTOINCREMENT, label TEXT NOT NULL UNIQUE, source TEXT NOT NULL DEFAULT 'you', changed_at INTEGER NOT NULL, every_days INTEGER NOT NULL, reminded_at INTEGER);
CREATE TABLE sec_devices (id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL UNIQUE, kind TEXT NOT NULL, name TEXT NOT NULL, detail_enc TEXT, trust TEXT NOT NULL DEFAULT 'new', first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL, gone_at INTEGER);
CREATE TABLE sec_items (kind TEXT NOT NULL, key TEXT NOT NULL, label TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '{}', severity TEXT NOT NULL DEFAULT 'info', ok INTEGER NOT NULL DEFAULT 0, first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL, gone_at INTEGER, PRIMARY KEY (kind, key));
CREATE TABLE sec_events (id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL UNIQUE, at INTEGER NOT NULL, seen_at INTEGER NOT NULL, source TEXT NOT NULL, kind TEXT NOT NULL, severity TEXT NOT NULL, basis TEXT NOT NULL, title TEXT NOT NULL, detail_enc TEXT, account_id INTEGER REFERENCES sec_accounts(id) ON DELETE SET NULL);
CREATE INDEX sec_events_at ON sec_events(at);
CREATE TABLE sec_scores (day INTEGER PRIMARY KEY, at INTEGER NOT NULL, score INTEGER, coverage REAL NOT NULL, threats INTEGER NOT NULL, exposed INTEGER NOT NULL, parts TEXT NOT NULL);
CREATE TABLE sec_cases (incident_id INTEGER PRIMARY KEY, at INTEGER NOT NULL, steps TEXT NOT NULL, verdict TEXT NOT NULL, plan TEXT NOT NULL, done TEXT NOT NULL DEFAULT '[]');
CREATE TABLE sec_actions (id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL, kind TEXT NOT NULL, target TEXT NOT NULL, label TEXT NOT NULL, effect TEXT NOT NULL, undo TEXT NOT NULL, incident_id INTEGER, state TEXT NOT NULL DEFAULT 'waiting', by TEXT NOT NULL, created_at INTEGER NOT NULL, decided_at INTEGER, result TEXT);
CREATE TABLE sec_reports (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, period TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, incident_id INTEGER, at INTEGER NOT NULL, UNIQUE(kind, period));
CREATE TABLE sec_runs (task TEXT PRIMARY KEY, at INTEGER NOT NULL, ok INTEGER NOT NULL, note TEXT);
`
}
