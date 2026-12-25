// A few worker threads for table work, started when first needed and stopped after a quiet minute.
import type { Worker } from 'node:worker_threads'
import type { CrunchJob } from './crunch'

interface Item { id: number; job: CrunchJob; ok: (r: string) => void; fail: (e: Error) => void }
interface Lane { w: Worker; item: Item | null; timer: NodeJS.Timeout | null }
const LONGEST_MS = 30_000
export class CrunchPool {
  private lanes: Lane[] = []
  private queue: Item[] = []
  private next = 1
  private idle: NodeJS.Timeout | null = null
  constructor(private factory: () => Worker, private size = 3) {}
  get active(): number { return this.lanes.filter((l) => l.item).length }

  run(job: CrunchJob): Promise<string> {
    return new Promise((ok, fail) => { this.queue.push({ id: this.next++, job, ok, fail }); this.pump() })
  }
  private pump(): void {
    if (this.idle) { clearTimeout(this.idle); this.idle = null }
    while (this.queue.length) {
      let l = this.lanes.find((x) => !x.item)
      if (!l) { if (this.lanes.length >= this.size) return; l = this.open() }
      const item = this.queue.shift()!
      l.item = item
      l.timer = setTimeout(() => this.drop(l, 'it took longer than 30 seconds'), LONGEST_MS)
      l.w.postMessage({ id: item.id, job: item.job })
    }
    if (!this.active && this.lanes.length) { this.idle = setTimeout(() => void this.stop(), 60_000); this.idle.unref?.() }
  }
  private open(): Lane {
    const w = this.factory(), l: Lane = { w, item: null, timer: null }
    w.unref()
    w.on('message', (m: { id: number; result?: string; error?: string }) => {
      const it = l.item
      if (!it || it.id !== m.id) return
      if (l.timer) clearTimeout(l.timer)
      l.item = null
      if (m.error !== undefined) it.fail(new Error(m.error)); else it.ok(m.result!)
      this.pump()
    })
    w.on('error', (e) => this.drop(l, e.message))
    w.on('exit', () => this.drop(l, 'the worker stopped'))
    this.lanes.push(l)
    return l
  }
  private drop(l: Lane, why: string): void {
    if (!this.lanes.includes(l)) return
    this.lanes = this.lanes.filter((x) => x !== l)
    if (l.timer) clearTimeout(l.timer)
    l.item?.fail(new Error(`The calculation was stopped: ${why}.`))
    void l.w.terminate()
    this.pump()
  }
  async stop(): Promise<void> { const all = this.lanes; this.lanes = []; for (const l of all) { l.item?.fail(new Error('JARVIS is closing.')); if (l.timer) clearTimeout(l.timer) } await Promise.all(all.map((l) => l.w.terminate())) }
}
