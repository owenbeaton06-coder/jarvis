// REPAIR (performance): repository analysis runs in a worker thread, so the main process never stalls.
import { Worker } from 'node:worker_threads'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { analyzeRepo } from '../../src/main/engineering/analyzer'
import { AnalyzerPool } from '../../src/main/engineering/analyzerPool'

/** Longest gap between 1 ms timer ticks while `work` runs: how long the event loop was blocked. */
async function maxStall(work: () => Promise<unknown>): Promise<number> {
  let last = performance.now()
  let max = 0
  const t = setInterval(() => {
    const now = performance.now()
    max = Math.max(max, now - last)
    last = now
  }, 1)
  await new Promise((r) => setTimeout(r, 20))
  last = performance.now()
  await work()
  await new Promise((r) => setTimeout(r, 5))
  clearInterval(t)
  return max
}

const root = process.cwd() // the JARVIS repository itself (~500 files)
const worker = () => new Worker(join(root, 'src/main/engineering/analyzer.worker.ts'), { execArgv: ['--import', 'tsx'], env: { ...process.env, TSX_TSCONFIG_PATH: join(root, 'tsconfig.node.json') } })

describe('REPAIR analysis off the main thread', () => {
  it('produces the same knowledge graph as inline analysis, without blocking the event loop', async () => {
    const pool = new AnalyzerPool(worker)
    await pool.analyze(root, []) // warm-up: worker start-up and module loading are not analysis time
    const inline = { r: null as ReturnType<typeof analyzeRepo> | null }
    const inlineStall = await maxStall(async () => (inline.r = analyzeRepo(root, [])))
    let off: ReturnType<typeof analyzeRepo> | null = null
    const workerStall = await maxStall(async () => (off = await pool.analyze(root, [])))
    await pool.stop()
    expect(off!.files).toBe(inline.r!.files)
    expect(off!.summary.edges).toBe(inline.r!.summary.edges)
    expect(off!.summary.symbols).toBe(inline.r!.summary.symbols)
    writeFileSync(join(tmpdir(), 'jarvis-analyzer-stall.json'), JSON.stringify({ files: off!.files, inlineStallMs: Math.round(inlineStall), workerStallMs: Math.round(workerStall) }))
    expect(inlineStall).toBeGreaterThan(100) // the old behaviour: one long freeze
    expect(workerStall).toBeLessThan(inlineStall / 4)
  }, 120_000)

  it('a crashed worker fails its request with the reason, and the next request gets a fresh worker', async () => {
    let made = 0
    const pool = new AnalyzerPool(() => (made++, made === 1 ? new Worker('process.exit(3)', { eval: true }) : worker()))
    await expect(pool.analyze(root, [])).rejects.toThrow(/analysis worker stopped: exit 3/)
    const r = await pool.analyze(root, [])
    expect(r.files).toBeGreaterThan(100)
    expect(made).toBe(2)
    await pool.stop()
  }, 120_000)
})
