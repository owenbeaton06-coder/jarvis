import { mkdirSync, mkdtempSync, writeFileSync, appendFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createRepos } from '../../src/main/db'
import { DevUsageService } from '../../src/main/devusage/service'

const line = (id: string, out: number, ts = '2026-12-19T12:00:00Z', cwd = '/Users/x/Projects/jarvis') =>
  JSON.stringify({ type: 'assistant', timestamp: ts, sessionId: 's1', requestId: 'r' + id, cwd, message: { id, model: 'claude-opus-5-5', usage: { input_tokens: 1_000_000, output_tokens: out, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } })

describe('Development Analytics', () => {
  it('dedupes, survives restarts, keeps reset windows apart and never invents limits', async () => {
    const claude = mkdtempSync(join(tmpdir(), 'du-'))
    mkdirSync(join(claude, 'projects', 'p'), { recursive: true })
    const log = join(claude, 'projects', 'p', 'a.jsonl')
    writeFileSync(log, [line('1', 10), line('1', 1_000_000), line('2', 0, undefined, '/Users/x/ultron'), '{broken "usage"'].join('\n') + '\n')
    const db = createRepos(join(claude, 'db.sqlite')).db.$raw
    let now = new Date('2026-12-19T13:00:00Z')
    const notes: string[] = []
    const make = () => new DevUsageService({ db, claudeDir: claude, statusScript: join(__dirname, '../../resources/claude-limits-statusline.py'), notify: (t) => void notes.push(t), now: () => now })
    let s = make()
    await s.refresh()
    let d = s.data()
    expect(d.rows.reduce((a, r) => a + r.responses, 0)).toBe(2)
    expect(d.rows.find((r) => r.project === 'JARVIS')).toMatchObject({ output: 1_000_000, cInput: 4, cOutput: 20 })
    expect(d.rows.some((r) => r.project === 'ULTRON')).toBe(true)
    expect(d.limits.week).toMatchObject({ status: 'unavailable', current: null })
    const at = (iso: string) => Date.parse(iso) / 1000
    const reading = (ts: string, pct: number, reset: string) => appendFileSync(join(claude, 'jarvis-limits.jsonl'), JSON.stringify({ ts: at(ts), five_hour: { pct, resets_at: at(reset) } }) + '\n')
    reading('2026-12-19T08:00:00Z', 60, '2026-12-19T09:00:00Z')
    reading('2026-12-19T12:00:00Z', 20, '2026-12-19T16:00:00Z')
    reading('2026-12-19T12:59:00Z', 72, '2026-12-19T16:00:00Z')
    await s.refresh()
    d = s.data()
    expect(d.limits['5h']).toMatchObject({ status: 'verified', current: { pct: 72 } })
    expect(d.limits['5h'].runsOutAt).toBeTruthy()
    // The first reading ever cannot be dated; then 20 in a new window and 52 more: never a plain sum.
    expect(d.dailyPct['5h'].reduce((a, x) => a + x.pct, 0)).toBe(72)
    expect(notes).toEqual(['Claude 5-hour limit 72%'])
    s = make()
    await s.refresh()
    expect(s.data().rows.reduce((a, r) => a + r.responses, 0)).toBe(2)
    expect(s.data().limits['5h'].history).toHaveLength(3)
    expect(notes).toHaveLength(1)
    now = new Date('2026-12-19T17:00:00Z')
    expect(s.data().limits['5h']).toMatchObject({ status: 'historical', current: null })
    writeFileSync(join(claude, 'settings.json'), JSON.stringify({ theme: 'dark' }))
    s.install()
    expect(s.statusline()).toBe('installed')
  })
})
