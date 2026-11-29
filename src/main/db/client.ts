import Database from 'better-sqlite3'
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import * as schema from './schema'
import { migrations } from './migrations'

export type Db = BetterSQLite3Database<typeof schema> & { $raw: Database.Database }

export function openDatabase(path: string): Db {
  const sqlite = new Database(path)
  sqlite.pragma('journal_mode = WAL')
  sqlite.pragma('foreign_keys = ON')
  migrate(sqlite)
  const db = drizzle(sqlite, { schema }) as unknown as Db
  db.$raw = sqlite
  return db
}

function migrate(sqlite: Database.Database): void {
  sqlite.exec('CREATE TABLE IF NOT EXISTS _migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)')
  const applied = new Set((sqlite.prepare('SELECT id FROM _migrations').all() as { id: number }[]).map((r) => r.id))
  for (const m of migrations) {
    if (applied.has(m.id)) continue
    sqlite.transaction(() => {
      sqlite.exec(m.sql)
      sqlite.prepare('INSERT INTO _migrations (id, name, applied_at) VALUES (?, ?, ?)').run(m.id, m.name, new Date().toISOString())
    })()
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
