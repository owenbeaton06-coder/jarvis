import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createRepos } from '../../src/main/db'
import { redact } from '../../src/main/db/repos/activity'

const fresh = () => createRepos(join(mkdtempSync(join(tmpdir(), 'jarvis-')), 'test.db'))

describe('database', () => {
  it('migrates idempotently and persists across reopen', () => {
    const dir = mkdtempSync(join(tmpdir(), 'jarvis-'))
    const a = createRepos(join(dir, 'x.db'))
    a.memories.add('User prefers espresso over drip coffee', { source: 'user' })
    a.db.$raw.close()
    const b = createRepos(join(dir, 'x.db'))
    expect(b.memories.list()).toHaveLength(1)
  })

  it('searches memories with FTS, ranks relevant ones, and tracks edits/deletes', () => {
    const r = fresh()
    const coffee = r.memories.add('User prefers espresso over drip coffee', { source: 'user', category: 'preference' })
    r.memories.add('User works at Northwind on the payments team', { source: 'extracted' })
    expect(r.memories.search('what coffee do I like')[0].id).toBe(coffee.id)
    r.memories.update(coffee.id, { content: 'User now prefers green tea' })
    expect(r.memories.search('coffee')).toHaveLength(0)
    expect(r.memories.search('tea')[0].id).toBe(coffee.id)
    r.memories.delete(coffee.id)
    expect(r.memories.search('tea')).toHaveLength(0)
    expect(r.memories.count()).toBe(1)
  })

  it('orders open tasks by priority then due date, and completes them', () => {
    const r = fresh()
    r.tasks.add({ title: 'Low thing', priority: 'low' })
    const crit = r.tasks.add({ title: 'Patch the reactor', priority: 'critical' })
    r.tasks.add({ title: 'High later', priority: 'high', dueAt: '2030-01-02T00:00:00Z' })
    r.tasks.add({ title: 'High sooner', priority: 'high', dueAt: '2030-01-01T00:00:00Z' })
    expect(r.tasks.list().map((t) => t.title)).toEqual(['Patch the reactor', 'High sooner', 'High later', 'Low thing'])
    r.tasks.setCompleted(crit.id, true)
    expect(r.tasks.list('open')).toHaveLength(3)
    expect(r.tasks.list('done')[0].id).toBe(crit.id)
    expect(r.tasks.findOpenByTitle('sooner')).toHaveLength(1)
  })

  it('searches notes and settings deep-merge', () => {
    const r = fresh()
    r.notes.add({ title: 'Mark II flight test', body: 'Icing problem at altitude', tags: ['suit'] })
    expect(r.notes.search('icing')[0].title).toBe('Mark II flight test')
    const s = r.settings.update({ voice: { rate: 200 } as never })
    expect(s.voice.rate).toBe(200)
    expect(s.voice.macVoice).toBe('Daniel')
    expect(r.settings.get().voice.rate).toBe(200)
  })

  it('stores conversation messages in order', () => {
    const r = fresh()
    const c = r.conversations.create()
    r.conversations.addMessage(c.id, { role: 'user', text: 'hi', content: [{ type: 'text', text: 'hi' }] })
    r.conversations.addMessage(c.id, { role: 'assistant', text: 'hello', content: [{ type: 'text', text: 'hello' }] })
    expect(r.conversations.messages(c.id).map((m) => m.role)).toEqual(['user', 'assistant'])
  })

  it('redacts credentials in activity logs', () => {
    expect(redact('key sk-ant-api03-abcdefghijklmnop end')).toBe('key [REDACTED] end')
    expect(redact('{"api_key":"hunter2"}')).toContain('[REDACTED]')
    const r = fresh()
    const e = r.activity.log({ tool: 'shell', args: { cmd: 'export TOKEN=abc123' }, status: 'ok' })
    expect(e.args).not.toContain('abc123')
  })
})
