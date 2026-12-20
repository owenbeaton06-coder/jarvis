// The two things the hub needs from PostgreSQL: queries and transactions. Implemented by node-postgres
// (production, Supabase) and PGlite (tests: a real PostgreSQL compiled to WebAssembly).
export type Query = <T = Record<string, unknown>>(text: string, params?: unknown[]) => Promise<T[]>

export interface Sql {
  query: Query
  tx<T>(fn: (q: Query) => Promise<T>): Promise<T>
  close(): Promise<void>
}

/** With the provider's CA certificate the server's identity is checked too; without it the link is only encrypted. */
export function tlsFor(connectionString: string, ca?: string): { ca?: string; rejectUnauthorized: boolean } | undefined {
  if (/@(?:localhost|127\.0\.0\.1)[:/]/.test(connectionString)) return undefined
  const pem = ca?.replace(/\\n/g, '\n').trim()
  return pem ? { ca: pem, rejectUnauthorized: true } : { rejectUnauthorized: false }
}

export async function pgSql(connectionString: string, ca?: string): Promise<Sql> {
  const { default: pg } = await import('pg')
  const pool = new pg.Pool({ connectionString, max: 8, ssl: tlsFor(connectionString, ca), connectionTimeoutMillis: 15_000 })
  // An idle connection dropped by the database must not take the server down; the pool replaces it.
  pool.on('error', (e) => console.error('[jarvis-server] idle database connection lost:', e.message))
  const query: Query = async (text, params) => (await pool.query(text, params as unknown[])).rows
  return {
    query,
    async tx(fn) {
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        const out = await fn(async (text, params) => (await client.query(text, params as unknown[])).rows)
        await client.query('COMMIT')
        return out
      } catch (e) {
        await client.query('ROLLBACK').catch(() => undefined)
        throw e
      } finally {
        client.release()
      }
    },
    close: () => pool.end()
  }
}

/** Embedded PostgreSQL (WebAssembly). Used by the tests and for running the server locally without Supabase. */
export async function pgliteSql(dataDir?: string): Promise<Sql> {
  const { PGlite } = await import('@electric-sql/pglite')
  const db = new PGlite(dataDir)
  await db.waitReady
  // PGlite is a single connection: serialize transactions so they cannot interleave.
  let chain: Promise<unknown> = Promise.resolve()
  const query: Query = async (text, params) => (await db.query(text, params as unknown[])).rows as never
  return {
    query,
    tx(fn) {
      const run = chain.then(() => db.transaction(async (t) => fn(async (text, params) => (await t.query(text, params as unknown[])).rows as never)))
      chain = run.catch(() => undefined)
      return run
    },
    close: () => db.close()
  }
}
