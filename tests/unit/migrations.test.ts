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
})
