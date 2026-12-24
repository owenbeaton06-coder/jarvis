// The meaning index in memory: one small vector per passage, kept as bytes so 100,000 passages take about
// 40 MB, loaded in pages so JARVIS stays responsive, and dropped when it has not been used for a while.
import type Database from 'better-sqlite3'
import { EMBED_DIM } from '../ai/embeddings'

const PAGE = 2000
const breathe = () => new Promise<void>((r) => setImmediate(r))

export class Vectors {
  private data: Int8Array | null = null
  private chunk = new Int32Array(0)
  private file = new Int32Array(0)
  private n = 0
  private loading: Promise<void> | null = null
  private timer: NodeJS.Timeout | null = null
  private version = 0

  /** `source` = a table (or bracketed query) with id, file_id and embedding. */
  constructor(private db: () => Database.Database, private source = 'doc_chunks') {}

  invalidate(): void {
    this.version++
    this.data = null
  }
  private touch(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => this.invalidate(), 5 * 60_000)
    this.timer.unref?.()
  }
  stop(): void {
    if (this.timer) clearTimeout(this.timer)
    this.invalidate()
  }

  private async load(): Promise<void> {
    while (!this.data) {
      const v = this.version
      const total = (this.db().prepare(`SELECT count(*) AS n FROM ${this.source} WHERE embedding IS NOT NULL`).get() as { n: number }).n
      const data = new Int8Array(total * EMBED_DIM)
      const chunk = new Int32Array(total), file = new Int32Array(total)
      const q = this.db().prepare(`SELECT id, file_id, embedding FROM ${this.source} WHERE embedding IS NOT NULL AND id > ? ORDER BY id LIMIT ?`)
      let i = 0, last = 0
      for (;;) {
        const rows = q.all(last, PAGE) as { id: number; file_id: number; embedding: Buffer }[]
        for (const r of rows) {
          last = r.id
          if (i >= total || r.embedding.byteLength !== EMBED_DIM * 4) continue
          const f = new Float32Array(new Uint8Array(r.embedding).buffer)
          for (let k = 0; k < EMBED_DIM; k++) data[i * EMBED_DIM + k] = Math.max(-127, Math.min(127, Math.round(f[k] * 400)))
          chunk[i] = r.id
          file[i++] = r.file_id
        }
        if (rows.length < PAGE) break
        await breathe()
      }
      if (v !== this.version) continue
      ;[this.data, this.chunk, this.file, this.n] = [data, chunk, file, i]
    }
  }
  private async ready(): Promise<void> {
    if (!this.data) await (this.loading ??= this.load().finally(() => (this.loading = null)))
    this.touch()
  }

  /** The best passages for a question vector: similarity −1…1, highest first. */
  async nearest(v: Float32Array, k: number, allow?: Set<number>): Promise<{ chunk: number; file: number; sim: number }[]> {
    await this.ready()
    const { data, chunk, file, n } = this
    if (!data) return []
    const sims = new Float32Array(n)
    for (let i = 0; i < n; i++) {
      if (allow && !allow.has(file[i])) { sims[i] = -1; continue }
      let s = 0, m = 0
      const o = i * EMBED_DIM
      for (let j = 0; j < EMBED_DIM; j++) { const x = data[o + j]; s += v[j] * x; m += x * x }
      sims[i] = m ? s / Math.sqrt(m) : 0
      if (i % 20_000 === 19_999) await breathe()
    }
    return [...sims.keys()].filter((i) => sims[i] > 0.15).sort((a, b) => sims[b] - sims[a]).slice(0, k).map((i) => ({ chunk: chunk[i], file: file[i], sim: sims[i] }))
  }

  /** One vector per file: the average of its passages, length 1. */
  async files(): Promise<Map<number, Float32Array>> {
    await this.ready()
    const { data, file, n } = this
    const out = new Map<number, Float32Array>()
    if (!data) return out
    for (let i = 0; i < n; i++) {
      let v = out.get(file[i])
      if (!v) out.set(file[i], (v = new Float32Array(EMBED_DIM)))
      for (let j = 0; j < EMBED_DIM; j++) v[j] += data[i * EMBED_DIM + j]
      if (i % 20_000 === 19_999) await breathe()
    }
    for (const v of out.values()) {
      const m = Math.hypot(...v) || 1
      for (let j = 0; j < EMBED_DIM; j++) v[j] /= m
    }
    return out
  }
}
