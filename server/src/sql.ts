// The two things the hub needs from PostgreSQL: queries and transactions. Implemented by node-postgres
// (production, Supabase) and PGlite (tests: a real PostgreSQL compiled to WebAssembly).
export type Query = <T = Record<string, unknown>>(text: string, params?: unknown[]) => Promise<T[]>

export interface Sql {
  query: Query
  tx<T>(fn: (q: Query) => Promise<T>): Promise<T>
  close(): Promise<void>
}

export async function pgSql(connectionString: string): Promise<Sql> {
  const { default: pg } = await import('pg')
  const pool = new pg.Pool({ connectionString, max: 8, ssl: /localhost|127\.0\.0\.1/.test(connectionString) ? undefined : { rejectUnauthorized: false } })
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
