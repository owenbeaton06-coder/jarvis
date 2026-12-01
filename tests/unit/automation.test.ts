import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { harness } from './helpers'

describe('desktop automation', () => {
  it('lists real running applications', async () => {
    const h = harness()
    const r = await h.registry.execute('get_running_applications', {}, { conversationId: 1 })
    expect(r.content).toMatch(/Finder/)
  })

  it('runs only registered scripts, with approval, and lists them', async () => {
    const h = harness()
    h.repos.settings.update({ scripts: [{ name: 'hello', command: 'echo hi-from-script', cwd: '', description: 'test' }] })
    // default mode is "ask": the run waits for the approval card
    const pending = h.registry.execute('run_script', { name: 'hello' }, { conversationId: 1 })
    for (let i = 0; i < 50 && !h.approvals.hasPending; i++) await new Promise((r) => setTimeout(r, 10))
    expect(h.approvals.list()[0].detail).toMatch(/echo hi-from-script/)
    h.approvals.respondOldest(true)
    expect((await pending).content).toMatch(/hi-from-script/)
    h.repos.settings.update({ permissions: { run_script: 'auto' } })
    const list = await h.registry.execute('run_script', { name: '?' }, { conversationId: 1 })
    expect(list.content).toMatch(/hello: test/)
  })

  it('refuses unregistered scripts', async () => {
    const h = harness()
    h.repos.settings.update({ permissions: { run_script: 'auto' } })
    const r = await h.registry.execute('run_script', { name: 'rm-everything' }, { conversationId: 1 })
    expect(r.isError).toBe(true)
    expect(r.content).toMatch(/No registered script/)
  })

  it('searches allowed folders with Spotlight-compatible queries (no approval needed)', async () => {
    const h = harness()
    const dir = join(h.dir, 'Docs')
    mkdirSync(dir)
    writeFileSync(join(dir, 'arc-reactor-notes.txt'), 'palladium core')
    h.repos.settings.update({ allowedFolders: [dir] })
    const r = await h.registry.execute('file_search', { query: 'arc-reactor' }, { conversationId: 1 })
    expect(r.status).toBe('ok')
    expect(h.approvals.hasPending).toBe(false)
  })

  it('reads the sound devices', async () => {
    const h = harness()
    const r = await h.registry.execute('get_system_status', { section: 'audio' }, { conversationId: 1 })
    expect(r.content).toMatch(/^Output: .+Input: /)
  })
})
