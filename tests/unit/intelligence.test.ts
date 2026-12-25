import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { knowledgeGraph, profileView, projectOverview, resetProfile, timeline } from '../../src/main/insight/intelligence'
import { LibraryService, chunkText } from '../../src/main/library'
import { NativeBridge } from '../../src/main/integrations/native'
import { harness } from './helpers'

function seed() {
  const h = harness()
  const r = h.repos
  const tickr = r.projects.add({ name: 'Tickr', description: '', dueAt: null, milestones: [{ title: 'Beta', dueAt: '2099-01-10', done: false }] })
  const other = r.projects.add({ name: 'Garden', description: 'Backyard' })
  const t1 = r.tasks.add({ title: 'Write launch post', projectId: tickr.id, dueAt: '2000-01-01T09:00' })
  r.tasks.add({ title: 'Waiting on legal review of terms', projectId: tickr.id })
  const t3 = r.tasks.add({ title: 'Ship pricing page', projectId: tickr.id })
  r.tasks.setCompleted(t3.id, true)
  r.tasks.add({ title: 'Plant tomatoes', projectId: other.id })
  r.notes.add({ title: 'Tickr launch checklist', body: 'Domains and analytics', projectId: tickr.id })
  r.notes.add({ title: 'Recipes', body: 'nothing related' })
  const c = r.conversations.create('Pricing chat')
  r.conversations.addMessage(c.id, { role: 'user', text: 'Should Tickr cost nine dollars?', content: [] })
  r.conversations.addMessage(c.id, { role: 'assistant', text: 'Nine dollars a month is sensible.', content: [] })
  r.episodes.upsert(c.id, 'Tickr pricing', 'Decided Tickr costs $9/month.', new Date().toISOString())
  r.memories.add('Decided Tickr will cost $9 per month', { category: 'decision', source: 'extracted', conversationId: c.id })
  r.memories.add('Prefers bullet points', { category: 'preference', source: 'manual' })
  r.memories.add('Sister is called Anna', { category: 'person', source: 'user' })
  r.activity.log({ tool: 'web_search', args: {}, status: 'ok' })
  r.activity.log({ tool: 'web_search', args: {}, status: 'ok' })
  r.activity.log({ tool: 'tasks_add', args: {}, status: 'ok' })
  return { h, r, tickr, other, c, t1 }
}

describe('timeline', () => {
  it('collects conversations, decisions, saved items, completed work, projects and notes, newest first', () => {
    const { r } = seed()
    const { items, upcoming } = timeline(r)
    const kinds = new Set(items.map((i) => i.kind))
    for (const k of ['conversation', 'decision', 'saved', 'task-done', 'project', 'note']) expect(kinds.has(k as never)).toBe(true)
    expect(items.map((i) => i.at)).toEqual([...items.map((i) => i.at)].sort().reverse())
    expect(upcoming.find((u) => u.title === 'Write launch post')?.detail).toBe('Overdue')
  })
  it('searches inside what was said, and filters by project, kind and bookmark', () => {
    const { r, tickr, c } = seed()
    const hit = timeline(r, { q: 'nine dollars' }).items.find((i) => i.kind === 'conversation')
    expect(hit?.snippet).toMatch(/nine dollars/i)
    expect(timeline(r, { projectId: tickr.id }).items.every((i) => i.projectId === tickr.id)).toBe(true)
    expect(timeline(r, { kinds: ['decision'] }).items.map((i) => i.kind)).toEqual(['decision'])
    expect(timeline(r, { bookmarkedOnly: true }).items).toHaveLength(0)
    const before = r.conversations.get(c.id)!.updatedAt
    r.conversations.setBookmark(c.id, true)
    expect(timeline(r, { bookmarkedOnly: true }).items.map((i) => i.ref.id)).toEqual([c.id])
    expect(r.conversations.get(c.id)!.updatedAt).toBe(before) // bookmarking is not an edit
  })
})

describe('profile', () => {
  it('shows what was learned with evidence, measured tool use, and resets only chosen categories', () => {
    const { r } = seed()
    const p = profileView(r, r.settings.get())
    expect(p.learned.find((g) => g.category === 'preference')?.items.map((m) => m.content)).toEqual(['Prefers bullet points'])
    expect(p.toolsUsed[0]).toEqual({ tool: 'web_search', count: 2 })
    expect(p.recentTopics[0].title).toBe('Tickr pricing')
    expect(resetProfile(r, ['preference'])).toBe(1)
    expect(r.memories.list().some((m) => m.content === 'Sister is called Anna')).toBe(true)
  })
})

describe('knowledge graph', () => {
  it('connects only on evidence: assignment, where learned, and explicit mentions', () => {
    const { r, tickr, other } = seed()
    const g = knowledgeGraph(r)
    const has = (s: string, t: string, kind?: string) => g.edges.some((e) => e.source === s && e.target === t && (!kind || e.kind === kind))
    const task = r.tasks.list('all').find((t) => t.title === 'Write launch post')!
    expect(has(`task:${task.id}`, `project:${tickr.id}`, 'belongs')).toBe(true)
    const decision = r.memories.list().find((m) => m.category === 'decision')!
    expect(has(`memory:${decision.id}`, `project:${tickr.id}`, 'mentions')).toBe(true)
    expect(g.edges.some((e) => e.kind === 'learned-in' && e.source === `memory:${decision.id}`)).toBe(true)
    // Nothing invented: the unrelated note and the Garden project are not linked to Tickr things.
    const recipes = r.notes.list().find((n) => n.title === 'Recipes')!
    expect(g.edges.some((e) => e.source === `note:${recipes.id}` || e.target === `note:${recipes.id}`)).toBe(false)
    expect(g.edges.some((e) => e.target === `project:${other.id}` && e.kind === 'mentions')).toBe(false)
  })
})

describe('project intelligence', () => {
  it('finds progress, overdue work, blockers, missing information and related context', () => {
    const { r, tickr } = seed()
    const o = projectOverview(r, r.projects.get(tickr.id)!)
    expect(o.progress).toEqual({ done: 1, open: 2, percent: 33 })
    expect(o.overdue.map((t) => t.title)).toEqual(['Write launch post'])
    expect(o.blockers.map((b) => b.title)).toEqual(expect.arrayContaining(['Waiting on legal review of terms', 'Write launch post']))
    expect(o.missing).toEqual(expect.arrayContaining(['No description of what the project is for', '1 open task has no due date']))
    expect(o.upcoming.map((u) => u.title)).toContain('Beta')
    expect(o.decisions.map((d) => d.content)).toEqual(['Decided Tickr will cost $9 per month'])
    expect(o.conversations.map((c) => c.title)).toEqual(['Tickr pricing'])
    expect(o.notes.map((n) => n.title)).toEqual(['Tickr launch checklist'])
  })
})

describe('Second Brain', () => {
  it('splits text into overlapping passages at natural breaks', () => {
    const text = Array.from({ length: 30 }, (_, i) => `Paragraph ${i} talks about something specific and useful.`).join('\n\n')
    const chunks = chunkText(text)
    expect(chunks.length).toBeGreaterThan(1)
    expect(chunks.every((c) => c.length <= 1250)).toBe(true)
  })

  it('indexes authorized folders only, finds documents by meaning and words, detects duplicates, and never changes files', async () => {
    const { h } = seed()
    const root = mkdtempSync(join(tmpdir(), 'brain-'))
    const docs = join(root, 'Docs')
    mkdirSync(join(docs, 'node_modules'), { recursive: true })
    writeFileSync(join(docs, 'pricing.md'), '# Tickr pricing\n\nWe decided the subscription costs nine dollars per month after comparing competitors.')
    writeFileSync(join(docs, 'garden.txt'), 'Tomatoes need full sun and regular watering through the summer.')
    writeFileSync(join(docs, 'copy-of-garden.txt'), 'Tomatoes need full sun and regular watering through the summer.')
    writeFileSync(join(docs, 'node_modules', 'ignored.md'), 'should not be indexed')
    writeFileSync(join(root, 'outside.md'), 'Tickr secret outside the authorized folder')
    h.repos.settings.update({ allowedFolders: [docs] })
    const before = statSync(join(docs, 'pricing.md')).mtimeMs
    const lib = new LibraryService({ repos: h.repos, memory: h.memory, native: new NativeBridge('/none'), settings: () => h.repos.settings.get(), homeDir: root, emit: () => undefined, log: () => undefined })
    const st = await lib.reindex()
    expect(st.files).toBe(3)
    expect(st.duplicates).toBe(1)
    const byMeaning = await lib.search('how much does the subscription cost?')
    expect(byMeaning[0].name).toBe('pricing.md')
    const byWord = await lib.search('tomatoes')
    expect(byWord.map((x) => x.name)).toEqual(expect.arrayContaining(['garden.txt']))
    expect((await lib.search('secret outside')).some((x) => x.name === 'outside.md')).toBe(false)
    expect(lib.duplicates()[0].map((f) => f.name).sort()).toEqual(['copy-of-garden.txt', 'garden.txt'])
    expect(statSync(join(docs, 'pricing.md')).mtimeMs).toBe(before)
    expect(readFileSync(join(docs, 'pricing.md'), 'utf8')).toMatch(/nine dollars/)
    // Removing the folder from the authorized list removes its entries.
    h.repos.settings.update({ allowedFolders: [] })
    expect((await lib.reindex()).files).toBe(0)
  }, 60_000)
})
