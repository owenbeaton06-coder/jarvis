// Hub schema, in its own "jarvis" schema: Supabase's public REST API only exposes "public", and
// on top of that RLS is enabled with no policies and access is revoked from the API roles, so these
// tables are reachable only through the JARVIS server's own connection.
import type { Sql } from './sql'

const MIGRATIONS: { id: number; sql: string }[] = [
  {
    id: 1,
    sql: `
CREATE TABLE IF NOT EXISTS jarvis.cursors (user_id uuid PRIMARY KEY, rev bigint NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS jarvis.records (
  user_id uuid NOT NULL,
  entity text NOT NULL,
  uid text NOT NULL,
  data jsonb,
  deleted boolean NOT NULL DEFAULT false,
  rev bigint NOT NULL,
  updated_at text NOT NULL,
  device_id text,
  PRIMARY KEY (user_id, entity, uid)
);
CREATE INDEX IF NOT EXISTS records_user_rev ON jarvis.records (user_id, rev);
CREATE TABLE IF NOT EXISTS jarvis.devices (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  name text NOT NULL,
  platform text NOT NULL,
  secret_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz,
  revoked_at timestamptz
);
CREATE INDEX IF NOT EXISTS devices_user ON jarvis.devices (user_id);
CREATE TABLE IF NOT EXISTS jarvis.secrets (
  user_id uuid NOT NULL,
  name text NOT NULL,
  ciphertext text NOT NULL,
  hint text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, name)
);
CREATE TABLE IF NOT EXISTS jarvis.conflicts (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL,
  entity text NOT NULL,
  uid text NOT NULL,
  field text NOT NULL,
  kept jsonb,
  discarded jsonb,
  device_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS conflicts_user ON jarvis.conflicts (user_id, created_at);
`
  },
  {
    id: 2,
    sql: `
CREATE TABLE IF NOT EXISTS jarvis.subscriptions (
  user_id uuid PRIMARY KEY,
  plan text NOT NULL DEFAULT 'free',
  status text NOT NULL DEFAULT 'none',
  stripe_customer_id text UNIQUE,
  stripe_subscription_id text,
  current_period_end timestamptz,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS jarvis.usage (
  user_id uuid NOT NULL,
  day date NOT NULL,
  metric text NOT NULL,
  count integer NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day, metric)
);
CREATE TABLE IF NOT EXISTS jarvis.billing_events (
  id text PRIMARY KEY,
  type text NOT NULL,
  user_id uuid,
  received_at timestamptz NOT NULL DEFAULT now()
);
`
  },
  {
    id: 3,
    sql: `
CREATE TABLE IF NOT EXISTS jarvis.server_state (key text PRIMARY KEY, value text NOT NULL);
CREATE TABLE IF NOT EXISTS jarvis.push_subscriptions (
  endpoint text PRIMARY KEY,
  user_id uuid NOT NULL,
  p256dh text NOT NULL,
  auth text NOT NULL,
  categories jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS push_user ON jarvis.push_subscriptions (user_id);
CREATE TABLE IF NOT EXISTS jarvis.errors (
  fingerprint text PRIMARY KEY,
  source text NOT NULL,
  message text NOT NULL,
  detail text NOT NULL,
  version text NOT NULL,
  count integer NOT NULL DEFAULT 1,
  first_seen timestamptz NOT NULL DEFAULT now(),
  last_seen timestamptz NOT NULL DEFAULT now()
);
`
  },
  {
    // Its own step: databases that already ran step 3 must still get it.
    id: 4,
    sql: `
CREATE TABLE IF NOT EXISTS jarvis.mirror (
  user_id uuid NOT NULL,
  key text NOT NULL,
  data jsonb,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, key)
);
`
  }
]

export async function migrate(sql: Sql): Promise<void> {
  await sql.query('CREATE SCHEMA IF NOT EXISTS jarvis')
  await sql.query('CREATE TABLE IF NOT EXISTS jarvis.migrations (id int PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())')
  const done = new Set((await sql.query<{ id: number }>('SELECT id FROM jarvis.migrations')).map((r) => r.id))
  for (const m of MIGRATIONS) {
    if (done.has(m.id)) continue
    await sql.tx(async (q) => {
      for (const stmt of m.sql.split(';').map((s) => s.trim()).filter(Boolean)) await q(stmt)
      await q('INSERT INTO jarvis.migrations (id) VALUES ($1)', [m.id])
    })
  }
  await lockDown(sql)
}

/** Defence in depth for Supabase: no API role can touch the jarvis schema. Harmless elsewhere. */
async function lockDown(sql: Sql): Promise<void> {
  for (const t of ['cursors', 'records', 'devices', 'secrets', 'conflicts', 'migrations', 'subscriptions', 'usage', 'billing_events', 'server_state', 'push_subscriptions', 'errors', 'mirror']) await sql.query(`ALTER TABLE jarvis.${t} ENABLE ROW LEVEL SECURITY`)
  const roles = (await sql.query<{ rolname: string }>("SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated')")).map((r) => r.rolname)
  for (const r of roles) {
    await sql.query(`REVOKE ALL ON SCHEMA jarvis FROM ${r}`)
    await sql.query(`REVOKE ALL ON ALL TABLES IN SCHEMA jarvis FROM ${r}`)
  }
}
