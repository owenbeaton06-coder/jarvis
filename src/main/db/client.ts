import { existsSync, readdirSync, unlinkSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import Database from 'better-sqlite3'
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import * as schema from './schema'
import { migrations } from './migrations'

export type Db = BetterSQLite3Database<typeof schema> & { $raw: Database.Database }

export function openDatabase(path: string): Db {
  const sqlite = new Database(path)
  sqlite.pragma('journal_mode = WAL')
  sqlite.pragma('foreign_keys = ON')
  migrate(sqlite, path)
  const db = drizzle(sqlite, { schema }) as unknown as Db
  db.$raw = sqlite
  return db
}

function migrate(sqlite: Database.Database, path: string): void {
  sqlite.exec('CREATE TABLE IF NOT EXISTS _migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)')
  const applied = new Set((sqlite.prepare('SELECT id FROM _migrations').all() as { id: number }[]).map((r) => r.id))
  const pending = migrations.filter((m) => !applied.has(m.id))
  if (pending.length && applied.size) backupBeforeMigration(sqlite, path, pending[0].id)
  for (const m of migrations) {
    if (applied.has(m.id)) continue
    sqlite.transaction(() => {
      sqlite.exec(m.sql)
      sqlite.prepare('INSERT INTO _migrations (id, name, applied_at) VALUES (?, ?, ?)').run(m.id, m.name, new Date().toISOString())
    })()
  }
}

/**
 * A consistent copy of an existing database before its schema changes (VACUUM INTO works with WAL and
 * open connections). Keeps the three most recent; a failed backup is reported but never blocks start-up.
 */
function backupBeforeMigration(sqlite: Database.Database, path: string, firstId: number): void {
  if (!path || path === ':memory:' || !existsSync(path) || process.env.JARVIS_NO_DB_BACKUP === '1') return
  const dir = dirname(path)
  const stem = basename(path)
  const target = join(dir, `${stem}.pre-migration-${String(firstId).padStart(4, '0')}-${Date.now()}.bak`)
  try {
    sqlite.prepare('VACUUM INTO ?').run(target)
    const old = readdirSync(dir).filter((f) => f.startsWith(`${stem}.pre-migration-`) && f.endsWith('.bak')).sort()
    for (const f of old.slice(0, Math.max(0, old.length - 3))) unlinkSync(join(dir, f))
  } catch (e) {
    console.warn(`database backup before migration ${firstId} failed:`, e instanceof Error ? e.message : e)
  }
}

export const now = (): string => new Date().toISOString()

/** Turn free text into a safe FTS5 query: each word becomes a quoted prefix term, OR-joined. */
export function ftsQuery(input: string): string | null {
  const words = input
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOP.has(w))
  if (!words.length) return null
  // Prefix-match longer words ("deploy" finds "deployment"); short words match exactly so "tea" does not hit "team".
  return [...new Set(words)].map((w) => (w.length >= 4 ? `"${w}"*` : `"${w}"`)).join(" OR ")
}

const STOP = new Set(
  'the a an and or but if of to in on at for with is are was were be been it this that these those i me my you your we our what which who whom do does did can could should would will just about from as by so not no yes please jarvis hey'.split(
    ' '
  )
)
