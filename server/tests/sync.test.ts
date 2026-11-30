import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createRepos, type Repos } from '../../src/main/db'
import { SyncEngine } from '../../src/main/sync/engine'
import type { SyncTransport } from '../../src/shared/sync'
import { Hub } from '../src/hub'
import { SecretBox } from '../src/crypto'
import { migrate } from '../src/schema'
import { pgliteSql, type Sql } from '../src/sql'
import { mergeChange } from '../src/merge'

const USER_A = '11111111-1111-4111-8111-111111111111'
const USER_B = '22222222-2222-4222-8222-222222222222'

let sql: Sql
let hub: Hub

beforeAll(async () => {
  sql = await pgliteSql()
  await migrate(sql)
  hub = new Hub(sql, new SecretBox(Buffer.alloc(32, 7).toString('base64')))
})
afterAll(async () => sql.close())

beforeEach(async () => {
  for (const t of ['records', 'cursors', 'conflicts', 'secrets', 'devices']) await sql.query(`DELETE FROM jarvis.${t}`)
})

function device(user = USER_A): { repos: Repos; engine: SyncEngine } {
  const repos = createRepos(join(mkdtempSync(join(tmpdir(), 'jarvis-sync-')), 'jarvis.db'))
  const transport: SyncTransport = { push: (req) => hub.push(user, req), pull: (since, limit) => hub.pull(user, since, limit) }
  return { repos, engine: new SyncEngine(repos.db.$raw, transport) }
}

describe('sync between two devices through the hub', () => {
  it('carries tasks, notes, memories, projects, settings and whole conversations across', async () => {
    const mac = device()
    const web = device()
    const p = mac.repos.projects.add({ name: 'Website relaunch', description: 'Q1' })
    mac.repos.tasks.add({ title: 'Draft landing copy', priority: 'high', projectId: p.id })
    mac.repos.notes.add({ title: 'Brand voice', body: 'Calm, precise, a little dry.', tags: ['brand'] })
    mac.repos.memories.add('Prefers Postgres for new projects', { category: 'preference', source: 'manual' })
    const conv = mac.repos.conversations.create('Planning')
    mac.repos.conversations.addMessage(conv.id, { role: 'user', text: 'Plan the relaunch', content: [{ type: 'text', text: 'Plan the relaunch' }] })
    mac.repos.conversations.addMessage(conv.id, { role: 'assistant', text: 'Three phases.', content: [{ type: 'text', text: 'Three phases.' }] })
    mac.repos.settings.update({ userName: 'Owen', hotkey: 'Alt+J', profile: { honorific: 'sir', units: 'metric', responseStyle: 'concise', about: '' } })

    await mac.engine.sync()
    expect(mac.engine.pending()).toBe(0)
    await web.engine.sync()

    const wp = web.repos.projects.list()
    expect(wp.map((x) => x.name)).toEqual(['Website relaunch'])
    const task = web.repos.tasks.list('all')[0]
    expect(task.title).toBe('Draft landing copy')
    expect(task.projectId).toBe(wp[0].id) // pointer translated to the web device's local id
    expect(web.repos.notes.list()[0].tags).toEqual(['brand'])
    expect(web.repos.memories.list()[0].content).toBe('Prefers Postgres for new projects')
    const wc = web.repos.conversations.list()
    expect(wc[0].title).toBe('Planning')
    expect(web.repos.conversations.messages(wc[0].id).map((m) => m.text)).toEqual(['Plan the relaunch', 'Three phases.'])
    // Shared preferences follow the account; the hotkey is per device.
    expect(web.repos.settings.get().userName).toBe('Owen')
    expect(web.repos.settings.get().profile.responseStyle).toBe('concise')
    expect(web.repos.settings.get().hotkey).toBe('Alt+Space')
    // Nothing pulled is mistaken for a local edit.
    expect(web.engine.pending()).toBe(0)
  })

  it('carries bookmarks, project deadlines and milestones across', async () => {
    const mac = device()
    const web = device()
    const c = mac.repos.conversations.create('Important call')
    mac.repos.conversations.setBookmark(c.id, true)
    mac.repos.projects.add({ name: 'Tickr', dueAt: '2027-03-01', milestones: [{ title: 'Beta', dueAt: '2027-01-15', done: false }] })
    await mac.engine.sync()
    await web.engine.sync()
    expect(web.repos.conversations.list()[0]).toMatchObject({ title: 'Important call', bookmarked: true })
    expect(web.repos.projects.list()[0]).toMatchObject({ dueAt: '2027-03-01', milestones: [{ title: 'Beta', dueAt: '2027-01-15', done: false }] })
  })

  it('continues a conversation started on the other device', async () => {
    const mac = device()
    const web = device()
    const conv = mac.repos.conversations.create('Trip')
    mac.repos.conversations.addMessage(conv.id, { role: 'user', text: 'Book Lisbon?', content: [] })
    await mac.engine.sync()
    await web.engine.sync()
    const wid = web.repos.conversations.list()[0].id
    web.repos.conversations.addMessage(wid, { role: 'assistant', text: 'Flights found.', content: [] })
    await web.engine.sync()
    await mac.engine.sync()
    expect(mac.repos.conversations.messages(conv.id).map((m) => m.text)).toEqual(['Book Lisbon?', 'Flights found.'])
  })

  it('merges edits to different fields of the same task', async () => {
    const mac = device()
    const web = device()
    const t = mac.repos.tasks.add({ title: 'Renew passport', priority: 'medium' })
    await mac.engine.sync()
    await web.engine.sync()
    const wt = web.repos.tasks.list('all')[0]
    mac.repos.tasks.update(t.id, { priority: 'critical' })
    web.repos.tasks.setCompleted(wt.id, true)
    await mac.engine.sync()
    await web.engine.sync()
    await mac.engine.sync()
    for (const d of [mac, web]) {
      const x = d.repos.tasks.list('all')[0]
      expect(x.priority).toBe('critical')
      expect(x.completedAt).not.toBeNull()
    }
  })

  it('keeps the newer edit of a note and saves the other version as a conflict copy, with a notification', async () => {
    const mac = device()
    const web = device()
    const n = mac.repos.notes.add({ title: 'Ideas', body: 'v1' })
    await mac.engine.sync()
    await web.engine.sync()
    const wn = web.repos.notes.list()[0]
    mac.repos.notes.update(n.id, { body: 'mac version' })
    await new Promise((r) => setTimeout(r, 15))
    web.repos.notes.update(wn.id, { body: 'web version' })
    await mac.engine.sync()
    await web.engine.sync() // newer edit: wins
    await mac.engine.sync()
    for (const d of [mac, web]) {
      const notes = d.repos.notes.list()
      expect(notes.find((x) => x.title === 'Ideas')?.body).toBe('web version')
      expect(notes.find((x) => x.title === 'Ideas (conflict copy)')?.body).toBe('mac version')
      expect(d.repos.notifications.list().some((x) => x.kind === 'sync-conflict')).toBe(true)
    }
    const [{ n: conflicts }] = await sql.query<{ n: string }>('SELECT count(*) AS n FROM jarvis.conflicts')
    expect(Number(conflicts)).toBeGreaterThan(0)
  })

  it('propagates deletes, including a conversation and its messages', async () => {
    const mac = device()
    const web = device()
    const conv = mac.repos.conversations.create('Scratch')
    mac.repos.conversations.addMessage(conv.id, { role: 'user', text: 'hi', content: [] })
    const t = mac.repos.tasks.add({ title: 'Temporary' })
    await mac.engine.sync()
    await web.engine.sync()
    expect(web.repos.tasks.list('all')).toHaveLength(1)
    mac.repos.tasks.delete(t.id)
    mac.repos.conversations.delete(conv.id)
    await mac.engine.sync()
    await web.engine.sync()
    expect(web.repos.tasks.list('all')).toHaveLength(0)
    expect(web.repos.conversations.list()).toHaveLength(0)
    expect(mac.engine.pending()).toBe(0)
    const live = await sql.query("SELECT 1 FROM jarvis.records WHERE entity = 'message' AND NOT deleted")
    expect(live).toHaveLength(0)
  })

  it('keeps a local edit made while a push was in flight', async () => {
    const mac = device()
    const t = mac.repos.tasks.add({ title: 'Original' })
    let editDuringPush = true
    const slow: SyncTransport = {
      push: async (req) => {
        if (editDuringPush) {
          editDuringPush = false
          mac.repos.tasks.update(t.id, { title: 'Edited mid-flight' })
        }
        return hub.push(USER_A, req)
      },
      pull: (s, l) => hub.pull(USER_A, s, l)
    }
    const engine = new SyncEngine(mac.repos.db.$raw, slow)
    await engine.sync()
    expect(mac.repos.tasks.get(t.id)?.title).toBe('Edited mid-flight')
    const [row] = await sql.query<{ data: { title: string } }>("SELECT data FROM jarvis.records WHERE entity = 'task'")
    expect(row.data.title).toBe('Edited mid-flight')
    expect(engine.pending()).toBe(0)
  })

  it('never shows one account another account\'s records', async () => {
    const a = device(USER_A)
    const b = device(USER_B)
    a.repos.notes.add({ title: 'A private', body: 'secret plans' })
    await a.engine.sync()
    await b.engine.sync()
    expect(b.repos.notes.list()).toHaveLength(0)
    const pulled = await hub.pull(USER_B, 0, 1000)
    expect(pulled.records).toHaveLength(0)
  })

  it('rejects malformed records without blocking the rest of the batch', async () => {
    const res = await hub.push(USER_A, {
      deviceId: 'device-test-1',
      changes: [
        { entity: 'task', uid: 'bad1', data: { title: 5 }, deleted: false, baseRev: 0, base: null, changedAt: new Date().toISOString() },
        { entity: 'project', uid: 'ok1', data: { name: 'Fine', description: '', status: 'active', color: 'cyan', createdAt: 'x', updatedAt: 'x' }, deleted: false, baseRev: 0, base: null, changedAt: new Date().toISOString() }
      ]
    })
    expect('rejected' in res.results[0]).toBe(true)
    expect('rev' in res.results[1]).toBe(true)
  })

  it('stores keys encrypted and bound to their account', async () => {
    await hub.setSecret(USER_A, 'groq', 'gsk_live_abcdefgh12345678')
    const [row] = await sql.query<{ ciphertext: string }>('SELECT ciphertext FROM jarvis.secrets')
    expect(row.ciphertext).not.toContain('gsk_live')
    expect((await hub.secrets(USER_A)).groq).toBe('gsk_live_abcdefgh12345678')
    expect((await hub.secretStatus(USER_A)).find((s) => s.name === 'groq')).toMatchObject({ configured: true, hint: '5678' })
    // Copying the ciphertext into another account does not decrypt.
    await sql.query("INSERT INTO jarvis.secrets (user_id, name, ciphertext) SELECT $1, name, ciphertext FROM jarvis.secrets WHERE user_id = $2", [USER_B, USER_A])
    expect((await hub.secrets(USER_B)).groq).toBeUndefined()
    expect(await hub.secrets(USER_B)).toEqual({})
  })

  it('verifies device credentials and honours revocation', async () => {
    const d = await hub.registerDevice(USER_A, 'Mac', 'darwin')
    expect(await hub.verifyDevice(USER_A, d.id, d.secret)).toBe(true)
    expect(await hub.verifyDevice(USER_B, d.id, d.secret)).toBe(false)
    expect(await hub.verifyDevice(USER_A, d.id, 'wrong')).toBe(false)
    await hub.revokeDevice(USER_A, d.id)
    expect(await hub.verifyDevice(USER_A, d.id, d.secret)).toBe(false)
  })
})

describe('mergeChange', () => {
  const rec = (data: Record<string, unknown>, rev = 2, updatedAt = '2026-01-02T00:00:00.000Z') => ({ entity: 'task' as const, uid: 'u', data, deleted: false, rev, updatedAt })
  const change = (data: Record<string, unknown> | null, base: Record<string, unknown> | null, changedAt: string, extra: Partial<{ deleted: boolean; baseRev: number }> = {}) => ({ entity: 'task' as const, uid: 'u', data, base, changedAt, deleted: false, baseRev: 1, ...extra })

  it('an edit older than a delete elsewhere does not resurrect the record', () => {
    const out = mergeChange({ ...rec({}), deleted: true, data: null }, change({ title: 'x' }, null, '2026-01-01T00:00:00.000Z'))
    expect(out.next).toBeNull()
    expect(out.conflicts[0]).toMatchObject({ kept: 'deletion' })
  })
  it('a delete older than an edit elsewhere is discarded', () => {
    const out = mergeChange(rec({ title: 'y' }), change(null, null, '2026-01-01T00:00:00.000Z', { deleted: true }))
    expect(out.next).toBeNull()
    expect(out.conflicts[0]).toMatchObject({ kept: 'edited version' })
  })
  it('the same field changed on both sides goes to the newer edit', () => {
    const out = mergeChange(rec({ title: 'server' }), change({ title: 'older' }, { title: 'base' }, '2026-01-01T00:00:00.000Z'))
    expect(out.next).toBeNull()
    expect(out.conflicts).toEqual([{ field: 'title', kept: 'server', discarded: 'older' }])
  })
})
