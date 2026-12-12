// REPAIR (architecture): migrations live one per file; their order and content are guarded here.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { migrations } from '../../src/main/db/migrations'
import { createRepos } from '../../src/main/db'

describe('REPAIR migrations', () => {
  it('are numbered 1..N without gaps or duplicates', () => {
    expect(migrations.map((m) => m.id)).toEqual(migrations.map((_, i) => i + 1))
    expect(new Set(migrations.map((m) => m.name)).size).toBe(migrations.length)
  })

  it('a fresh database applies them all, and reopening applies nothing twice', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'jarvis-mig-')), 'a.db')
    createRepos(path)
    createRepos(path)
    const db = new Database(path)
    const cols = (db.prepare("SELECT name FROM pragma_table_info('conversations')").all() as { name: string }[]).map((c) => c.name)
    expect(cols).toContain('origin')
    expect(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'approvals'").get()).toBeTruthy()
    db.close()
  })

  it('upgrading an existing database marks earlier JARVIS-owned conversations as agent work, and keeps everything', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'jarvis-mig25-')), 'a.db')
    // A database as it was before migration 26 (all earlier migrations applied).
    const db = new Database(path)
    db.exec('CREATE TABLE IF NOT EXISTS _migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)')
    for (const m of migrations.filter((x) => x.id < 26)) {
      db.exec(m.sql)
      db.prepare('INSERT INTO _migrations (id, name, applied_at) VALUES (?, ?, ?)').run(m.id, m.name, new Date().toISOString())
    }
    const ins = db.prepare("INSERT INTO conversations (title, created_at, updated_at) VALUES (?, datetime('now'), datetime('now'))")
    for (const t of ['Trip planning', 'Web task: find a USB-C cable', 'Background · Morning research', 'Intel: Company report', 'Diagnostics: ask', 'Web Intelligence checks', 'Web design ideas']) ins.run(t)
    db.close()
    createRepos(path) // applies migration 26
    const after = new Database(path)
    const rows = after.prepare('SELECT title, origin FROM conversations ORDER BY id').all() as { title: string; origin: string }[]
    after.close()
    expect(rows.filter((r) => r.origin === 'user').map((r) => r.title)).toEqual(['Trip planning', 'Web design ideas'])
    expect(rows).toHaveLength(7)
  })
})
