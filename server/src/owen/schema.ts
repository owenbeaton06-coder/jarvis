// The Owen Corp control plane, in its own "owen" schema: applications, the products each user has
// connected, Owen ID profiles, roles and the audit log. Product data stays in each product's own
// schema ("jarvis", later "ultron"); products never read each other's schemas directly.
import type { Sql } from '../sql'

const MIGRATIONS: { id: number; sql: string }[] = [
  {
    id: 1,
    sql: `
CREATE TABLE IF NOT EXISTS owen.apps (
  id text PRIMARY KEY,
  name text NOT NULL,
  manifest jsonb NOT NULL,
  status text NOT NULL DEFAULT 'active',
  secret_hash text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS owen.profiles (
  user_id uuid PRIMARY KEY,
  email text,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  last_app text
);
CREATE TABLE IF NOT EXISTS owen.user_apps (
  user_id uuid NOT NULL,
  app_id text NOT NULL REFERENCES owen.apps(id),
  scopes jsonb NOT NULL DEFAULT '[]',
  connected_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  PRIMARY KEY (user_id, app_id)
);
CREATE TABLE IF NOT EXISTS owen.roles (
  user_id uuid NOT NULL,
  role text NOT NULL,
  granted_at timestamptz NOT NULL DEFAULT now(),
  granted_by uuid,
  PRIMARY KEY (user_id, role)
);
CREATE TABLE IF NOT EXISTS owen.audit_log (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  user_id uuid,
  actor_id uuid,
  app_id text,
  action text NOT NULL,
  target text,
  ip text,
  user_agent text,
  details jsonb
);
CREATE INDEX IF NOT EXISTS audit_user_at ON owen.audit_log (user_id, at DESC);
CREATE INDEX IF NOT EXISTS audit_at ON owen.audit_log (at DESC);
`
  }
]

export async function migrateOwen(sql: Sql): Promise<void> {
  await sql.query('CREATE SCHEMA IF NOT EXISTS owen')
  await sql.query('CREATE TABLE IF NOT EXISTS owen.migrations (id int PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())')
  const done = new Set((await sql.query<{ id: number }>('SELECT id FROM owen.migrations')).map((r) => r.id))
  for (const m of MIGRATIONS) {
    if (done.has(m.id)) continue
    await sql.tx(async (q) => {
      for (const stmt of m.sql.split(';').map((s) => s.trim()).filter(Boolean)) await q(stmt)
      await q('INSERT INTO owen.migrations (id) VALUES ($1)', [m.id])
    })
  }
  // Same defence in depth as the product schemas: unreachable through Supabase's public API.
  for (const t of ['apps', 'profiles', 'user_apps', 'roles', 'audit_log', 'migrations']) await sql.query(`ALTER TABLE owen.${t} ENABLE ROW LEVEL SECURITY`)
  const roles = (await sql.query<{ rolname: string }>("SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated')")).map((r) => r.rolname)
  for (const r of roles) {
    await sql.query(`REVOKE ALL ON SCHEMA owen FROM ${r}`)
    await sql.query(`REVOKE ALL ON ALL TABLES IN SCHEMA owen FROM ${r}`)
  }
}
