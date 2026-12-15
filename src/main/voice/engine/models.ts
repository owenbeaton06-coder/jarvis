// JARVIS Voice Engine — the model files: Kokoro-82M v1.0 ONNX (onnx-community, Apache-2.0), pinned to one
// revision and verified by SHA-256 after download. Only what the JARVIS identity needs is fetched: the
// tokenizer, the compact model (≈86 MB) or, for "high" quality, the full-precision model (≈326 MB), and
// the three British style tables the voice is blended from.
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/** The repository revision the files and checksums below were taken from (Hugging Face, December 2026). */
export const KOKORO_REV = '1939ad2a8e'
export interface ModelFile {
  path: string
  size: number
  /** First 16 hex characters of the published SHA-256 (Hugging Face LFS metadata), checked after download. */
  sha256: string | null
}
export const KOKORO_FILES: Record<'base' | 'standard' | 'high', ModelFile[]> = {
  base: [
    { path: 'tokenizer.json', size: 3497, sha256: null },
    { path: 'voices/bm_lewis.bin', size: 522240, sha256: 'b8f671cef828c30e' },
    { path: 'voices/bm_george.bin', size: 522240, sha256: 'c4b235a4c1f2cd3b' },
    { path: 'voices/bm_daniel.bin', size: 522240, sha256: '6b3194bbceffb746' }
  ],
  standard: [{ path: 'onnx/model_q8f16.onnx', size: 86033585, sha256: '04c658aec1b60088' }],
  high: [{ path: 'onnx/model.onnx', size: 325532232, sha256: '8fbea51ea711f2af' }]
}
export const modelFileFor = (q: 'standard' | 'high') => KOKORO_FILES[q][0].path

const sha = (file: string) =>
  new Promise<string>((ok, fail) => {
    const h = createHash('sha256')
    createReadStream(file)
      .on('data', (c) => h.update(c))
      .on('end', () => ok(h.digest('hex')))
      .on('error', fail)
  })

export class ModelStore {
  private busy: Promise<void> | null = null
  progress: { done: number; total: number; file: string } | null = null
  constructor(
    readonly dir: string,
    private f: typeof fetch = fetch,
    private base = `https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/${KOKORO_REV}`
  ) {}
  private files(q: 'standard' | 'high') {
    return [...KOKORO_FILES.base, ...KOKORO_FILES[q]]
  }
  installed(q: 'standard' | 'high'): boolean {
    return this.files(q).every((m) => existsSync(join(this.dir, m.path)) && statSync(join(this.dir, m.path)).size === m.size)
  }
  missingBytes(q: 'standard' | 'high'): number {
    return this.files(q)
      .filter((m) => !existsSync(join(this.dir, m.path)) || statSync(join(this.dir, m.path)).size !== m.size)
      .reduce((s, m) => s + m.size, 0)
  }
  /** Download what is missing (one download at a time), verifying each file before it is kept. */
  install(q: 'standard' | 'high', onProgress?: (p: { done: number; total: number; file: string }) => void): Promise<void> {
    this.busy ??= (async () => {
      const todo = this.files(q).filter((m) => !existsSync(join(this.dir, m.path)) || statSync(join(this.dir, m.path)).size !== m.size)
      const total = todo.reduce((s, m) => s + m.size, 0)
      let done = 0
      for (const m of todo) {
        const dest = join(this.dir, m.path)
        mkdirSync(dirname(dest), { recursive: true })
        const r = await this.f(`${this.base}/${m.path}`)
        if (!r.ok || !r.body) throw new Error(`Could not download ${m.path} (HTTP ${r.status}).`)
        const chunks: Uint8Array[] = []
        const reader = r.body.getReader()
        for (;;) {
          const { done: end, value } = await reader.read()
          if (end) break
          chunks.push(value)
          done += value.length
          this.progress = { done, total, file: m.path }
          onProgress?.(this.progress)
        }
        const tmp = `${dest}.part`
        writeFileSync(tmp, Buffer.concat(chunks))
        if (statSync(tmp).size !== m.size) {
          rmSync(tmp, { force: true })
          throw new Error(`${m.path} downloaded with the wrong size.`)
        }
        if (m.sha256 && !(await sha(tmp)).startsWith(m.sha256)) {
          rmSync(tmp, { force: true })
          throw new Error(`${m.path} failed its checksum; it was discarded.`)
        }
        renameSync(tmp, dest)
      }
      this.progress = null
    })().finally(() => (this.busy = null))
    return this.busy
  }
  get downloading() {
    return !!this.busy
  }
}
