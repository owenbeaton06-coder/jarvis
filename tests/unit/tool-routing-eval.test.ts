// REPAIR (architecture): tool selection quality, measured on a labelled set of realistic requests.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { describe, expect, it } from 'vitest'
import { routeGroups, type ToolGroup } from '../../src/main/llm/toolRouter'
import { SemanticRouter } from '../../src/main/llm/semanticRouter'
import { harness } from './helpers'

const load = (f: string) => JSON.parse(readFileSync(join(__dirname, '../fixtures/routing', f), 'utf8')) as [string, ToolGroup[]][]
const SET = load('requests.json')
const HOLDOUT = load('holdout.json')

export function score(route: (text: string) => Set<ToolGroup> | Promise<Set<ToolGroup>>, set = SET) {
  return (async () => {
    let hit = 0
    let extra = 0
    const misses: string[] = []
    for (const [text, need] of set) {
      const g = await route(text)
      if (need.every((n) => g.has(n))) hit++
      else misses.push(`${text} → [${[...g].join(', ')}]`)
      extra += [...g].filter((x) => x !== 'memory' && !need.includes(x)).length
    }
    return { recall: hit / set.length, extraPerRequest: extra / set.length, misses }
  })()
}

describe('REPAIR tool routing quality', () => {
  it('keyword routing baseline (recorded)', async () => {
    const r = await score((t) => routeGroups(t, 'standby'))
    writeFileSync(join(tmpdir(), 'jarvis-routing-keyword.json'), JSON.stringify(r, null, 1))
    expect(r.recall).toBeGreaterThan(0)
  })

  it('threshold sweep for the semantic layer (recorded)', async () => {
    const h = harness()
    const out: Record<string, unknown> = {}
    for (const [anchors, threshold, max] of [['descriptions', 0.45, 2], ['examples', 0.5, 1], ['examples', 0.55, 1], ['examples', 0.6, 1], ['examples', 0.65, 1], ['examples', 0.6, 2]] as const) {
      const sr = new SemanticRouter(() => h.memory.embeddingModel(), { threshold, max, anchors })
      out[`${anchors}@${threshold}x${max}`] = await score(async (t) => {
        const g = routeGroups(t, 'standby')
        for (const x of await sr.suggest(t)) g.add(x)
        return g
      })
    }
    writeFileSync(join(tmpdir(), 'jarvis-routing-sweep.json'), JSON.stringify(out, null, 1))
  }, 120_000)

  it('keyword + semantic (the shipped setting) is at least as good as keywords alone on unseen requests, without extra noise', async () => {
    const h = harness()
    const sr = new SemanticRouter(() => h.memory.embeddingModel())
    const both = async (t: string) => {
      const g = routeGroups(t, 'standby')
      for (const x of await sr.suggest(t)) g.add(x)
      return g
    }
    const kw = await score((t) => routeGroups(t, 'standby'), HOLDOUT)
    const sem = await score(both, HOLDOUT)
    const main = await score(both)
    writeFileSync(join(tmpdir(), 'jarvis-routing-holdout.json'), JSON.stringify({ keyword: kw, combined: sem, combinedMain: main }, null, 1))
    expect(sem.recall).toBeGreaterThanOrEqual(kw.recall)
    expect(sem.extraPerRequest - kw.extraPerRequest).toBeLessThanOrEqual(0.25)
    expect(main.recall).toBe(1)
  }, 120_000)

  it('never offers both browser tool sets at once, and picks the right one', () => {
    const g = (t: string) => routeGroups(t, 'standby')
    expect([...g('Click the sign in button on this page in Safari')]).toContain('browser')
    expect([...g('Click the sign in button on this page in Safari')]).not.toContain('web')
    expect([...g('Open github in the browser and star the repo')]).toContain('web')
    expect([...g('Open github in the browser and star the repo')]).not.toContain('browser')
    expect([...g('Watch this page for price changes')]).toContain('web')
    expect([...g('download the file from this website')]).toContain('browser')
    // Command mode too: Safari is available by default, but never alongside JARVIS's own browser.
    const c = (t: string) => [...routeGroups(t, 'command')]
    expect(c('hello')).toContain('browser')
    expect(c('go to amazon.com and find a cable')).toContain('web')
    expect(c('go to amazon.com and find a cable')).not.toContain('browser')
    expect(c('click the button on this page')).toContain('browser')
    expect(c('click the button on this page')).not.toContain('web')
  })
})
