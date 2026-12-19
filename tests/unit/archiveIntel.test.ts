import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { beforeEach, describe, expect, it } from 'vitest'
import { ArchiveIntel } from '../../src/main/archive/intel'
import { openDatabase } from '../../src/main/db/client'
import { SyncEngine } from '../../src/main/sync/engine'

describe('Archive Centre 2.0', () => {
  let db: Database.Database
  let arc: ArchiveIntel
  let dir: string
  const note = (title: string, body: string, at: string) => db.prepare("INSERT INTO notes (title, body, tags, created_at, updated_at, uid) VALUES (?, ?, '[]', ?, ?, ?)").run(title, body, at, at, title).lastInsertRowid as number

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'arc-'))
    db = openDatabase(join(dir, 'j.db')).$raw
    arc = new ArchiveIntel({ db, dataDir: dir })
  })

  it('indexes existing records incrementally, searches, filters and orders them by time', async () => {
    note('Voice engine idea', 'First sketch of the JARVIS voice engine', '2026-01-02T00:00:00.000Z')
    const later = note('Voice engine decision', 'We chose a local voice engine for JARVIS', '2026-03-04T00:00:00.000Z')
    db.prepare("INSERT INTO memories (content, category, source, status, sensitive, created_at, updated_at, uid) VALUES ('voice password is hunter2', 'fact', 'user', 'active', 1, '2026-01-01', '2026-01-01', 'm1')").run()
    expect((await arc.search('voice engine')).map((r) => r.title).sort()).toEqual(['Voice engine decision', 'Voice engine idea'])
    expect(arc.timeline({ q: 'voice engine', oldestFirst: true }).items[0].title).toBe('Voice engine idea')
    expect(arc.timeline({ from: '2026-02-01' }).total).toBe(1)
    expect(arc.overview().projects).toEqual([['JARVIS', 2]])
    db.prepare('DELETE FROM notes WHERE id = ?').run(later)
    arc.sync()
    expect(arc.timeline({}).total).toBe(1)
  })

  it('answers with sources, and without AI says so instead of inventing', async () => {
    note('Rocket research', 'Methane engines are easier to reuse', '2026-01-02T00:00:00.000Z')
    expect((await arc.ask('zebra migration')).sources).toEqual([])
    const plain = await arc.ask('methane engines')
    expect(plain.answer).toBeNull()
    expect(plain.sources).toHaveLength(1)
    let calls = 0
    const ai = new ArchiveIntel({ db, dataDir: dir, complete: async () => `answer ${++calls} [1]` })
    expect((await ai.ask('methane engines')).answer).toBe('answer 1 [1]')
    expect((await ai.ask('methane engines')).answer).toBe('answer 1 [1]')
  })

  it('keeps versions and a recycle bin, and restores both', () => {
    const id = note('Plan', 'version one', '2026-01-01T00:00:00.000Z')
    db.prepare("UPDATE notes SET body = 'version two' WHERE id = ?").run(id)
    const edit = arc.recovery().bin[0]
    expect(edit.reason).toBe('edited')
    arc.restore(edit.id)
    const body = () => (db.prepare('SELECT body FROM notes WHERE id = ?').get(id) as { body: string } | undefined)?.body
    expect(body()).toBe('version one')
    db.prepare('DELETE FROM notes WHERE id = ?').run(id)
    arc.restore(arc.recovery().bin.find((v) => v.reason === 'deleted')!.id)
    expect(body()).toBe('version one')
    expect(db.prepare("SELECT COUNT(*) n FROM sync_tombstones WHERE uid = 'Plan'").get()).toEqual({ n: 0 })
    expect(arc.recovery().log.some((l) => l.action === 'restore')).toBe(true)
  })

  it('reports health findings without changing anything', () => {
    note('Same', 'the very same long body text repeated in two separate notes here', '2026-01-01T00:00:00.000Z')
    db.prepare("INSERT INTO notes (title, body, tags, created_at, updated_at, uid) VALUES ('Same', 'the very same long body text repeated in two separate notes here', '[]', '2026-01-01', '2026-01-01', 'x')").run()
    const h = Object.fromEntries(arc.health().map((f) => [f.kind, f.items.length]))
    expect(h).toMatchObject({ duplicate: 1, unlinked: 2, broken: 0 })
    expect(db.prepare('SELECT COUNT(*) n FROM notes').get()).toEqual({ n: 2 })
  })

  it('makes a verified backup, and an account wipe leaves no history behind', async () => {
    note('Private', 'belongs to the first account', '2026-01-01T00:00:00.000Z')
    await arc.backup()
    expect(arc.recovery().backups[0].ok).toBe(true)
    expect(() => arc.verify('../j.db')).toThrow()
    new SyncEngine(db, {} as never).wipeLocal()
    for (const t of ['notes', 'arc_versions', 'arc_records']) expect([t, db.prepare(`SELECT COUNT(*) n FROM ${t}`).get()]).toEqual([t, { n: 0 }])
  })
})
