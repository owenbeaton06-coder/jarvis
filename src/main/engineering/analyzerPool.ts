// One long-lived analysis worker, created on first use. If it crashes, pending requests fail with the
// reason and the next request starts a fresh worker. The worker gets no credentials: it only reads the
// repository files it is given (same as the inline analyzer).
import type { Worker } from 'node:worker_threads'
import type { FileRecord, analyzeRepo } from './analyzer'

type Result = ReturnType<typeof analyzeRepo>

export class AnalyzerPool {
  private worker: Worker | null = null
  private next = 1
  private pending = new Map<number, { ok: (r: Result) => void; fail: (e: Error) => void }>()

  constructor(private factory: () => Worker) {}

  private get w(): Worker {
    if (this.worker) return this.worker
    const w = this.factory()
    w.unref()
    w.on('message', (m: { id: number; result?: Result; error?: string }) => {
      const p = this.pending.get(m.id)
      if (!p) return
      this.pending.delete(m.id)
      if (m.error !== undefined) p.fail(new Error(m.error))
      else p.ok(m.result!)
    })
    const down = (why: string) => {
      if (this.worker === w) this.worker = null
      for (const p of this.pending.values()) p.fail(new Error(`The analysis worker stopped: ${why}`))
      this.pending.clear()
    }
    w.on('error', (e) => down(e.message))
    w.on('exit', (code) => down(`exit ${code}`))
    this.worker = w
    return w
  }

  analyze(root: string, prev: FileRecord[]): Promise<Result> {
    const id = this.next++
    return new Promise<Result>((ok, fail) => {
      this.pending.set(id, { ok, fail })
      this.w.postMessage({ id, root, prev })
    })
  }

  async stop(): Promise<void> {
    const w = this.worker
    this.worker = null
    if (w) await w.terminate()
  }
}
