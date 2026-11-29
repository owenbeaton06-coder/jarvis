// On-device sentence embeddings (all-MiniLM-L6-v2, quantized ONNX, 384-d) for semantic memory and
// file search. Text never leaves the Mac. Includes a minimal BERT WordPiece tokenizer (uncased).
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import ort from 'onnxruntime-node'

export const EMBED_DIM = 384
const MAX_TOKENS = 256

export class WordPiece {
  private vocab = new Map<string, number>()
  readonly cls: number
  readonly sep: number
  readonly unk: number
  constructor(vocabText: string) {
    vocabText.split('\n').forEach((t, i) => t && this.vocab.set(t, i))
    this.cls = this.vocab.get('[CLS]')!
    this.sep = this.vocab.get('[SEP]')!
    this.unk = this.vocab.get('[UNK]')!
  }

  /** Basic tokenization (lowercase, strip accents, split on whitespace/punctuation) then WordPiece. */
  encode(text: string, max = MAX_TOKENS): number[] {
    const clean = text
      .toLowerCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[\u0000-\u001f\u007f]/g, ' ')
    const words = clean.match(/[\p{L}\p{N}]+|[^\s\p{L}\p{N}]/gu) ?? []
    const ids: number[] = [this.cls]
    for (const w of words) {
      if (ids.length >= max - 1) break
      let start = 0
      const pieces: number[] = []
      let bad = false
      while (start < w.length) {
        let end = w.length
        let found: number | undefined
        while (start < end) {
          const sub = (start > 0 ? '##' : '') + w.slice(start, end)
          found = this.vocab.get(sub)
          if (found !== undefined) break
          end--
        }
        if (found === undefined) {
          bad = true
          break
        }
        pieces.push(found)
        start = end
      }
      ids.push(...(bad ? [this.unk] : pieces))
    }
    return [...ids.slice(0, max - 1), this.sep]
  }
}

export interface EmbedSpec {
  model: string
  vocab: string
  pooling: 'mean' | 'cls'
  queryPrefix?: string
}

export const DEFAULT_EMBED: EmbedSpec = { model: 'multi-qa-minilm-l6.onnx', vocab: 'minilm-vocab.txt', pooling: 'mean' }

export class Embedder {
  private constructor(
    private session: ort.InferenceSession,
    private tok: WordPiece,
    private spec: EmbedSpec
  ) {}

  static async create(modelDir: string, spec: EmbedSpec = DEFAULT_EMBED): Promise<Embedder> {
    const session = await ort.InferenceSession.create(join(modelDir, spec.model), { intraOpNumThreads: 2, interOpNumThreads: 1 })
    return new Embedder(session, new WordPiece(readFileSync(join(modelDir, spec.vocab), 'utf8')), spec)
  }

  /** Embed search queries (adds the model's query instruction, if it has one). */
  embedQuery(texts: string[]): Promise<Float32Array[]> {
    return this.embed(this.spec.queryPrefix ? texts.map((t) => this.spec.queryPrefix + t) : texts)
  }

  /** Pooled, L2-normalised embeddings (cosine similarity = dot product). */
  async embed(texts: string[]): Promise<Float32Array[]> {
    const out: Float32Array[] = []
    for (let i = 0; i < texts.length; i += 16) {
      const batch = texts.slice(i, i + 16).map((t) => this.tok.encode(t || ' '))
      const len = Math.max(...batch.map((b) => b.length))
      const ids = new BigInt64Array(batch.length * len)
      const mask = new BigInt64Array(batch.length * len)
      batch.forEach((b, r) => b.forEach((id, c) => ((ids[r * len + c] = BigInt(id)), (mask[r * len + c] = 1n))))
      const feeds: Record<string, ort.Tensor> = {
        input_ids: new ort.Tensor('int64', ids, [batch.length, len]),
        attention_mask: new ort.Tensor('int64', mask, [batch.length, len])
      }
      if (this.session.inputNames.includes('token_type_ids')) feeds.token_type_ids = new ort.Tensor('int64', new BigInt64Array(batch.length * len), [batch.length, len])
      const res = await this.session.run(feeds)
      const hidden = res[this.session.outputNames[0]].data as Float32Array // [batch, len, 384]
      batch.forEach((b, r) => {
        const v = new Float32Array(EMBED_DIM)
        const n = this.spec.pooling === 'cls' ? 1 : b.length
        for (let c = 0; c < n; c++) for (let d = 0; d < EMBED_DIM; d++) v[d] += hidden[(r * len + c) * EMBED_DIM + d]
        let norm = 0
        for (let d = 0; d < EMBED_DIM; d++) (v[d] /= n), (norm += v[d] * v[d])
        norm = Math.sqrt(norm) || 1
        for (let d = 0; d < EMBED_DIM; d++) v[d] /= norm
        out.push(v)
      })
      await new Promise((r) => setImmediate(r)) // keep the main process responsive between batches
    }
    return out
  }
}

export const cosine = (a: Float32Array, b: Float32Array) => {
  let s = 0
  for (let i = 0; i < a.length; i++) s += a[i] * b[i]
  return s
}
export const toBlob = (v: Float32Array) => Buffer.from(v.buffer, v.byteOffset, v.byteLength)
export const fromBlob = (b: Buffer | Uint8Array | null | undefined) => (b && b.byteLength === EMBED_DIM * 4 ? new Float32Array(new Uint8Array(b).buffer) : null)
