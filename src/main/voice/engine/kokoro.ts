// Kokoro-82M (Apache-2.0, hexgrad; ONNX export by onnx-community) run directly on onnxruntime-node — the
// runtime JARVIS already ships for embeddings and the wake word, so no new native code. Text becomes
// British English phonemes with eSpeak NG (phonemizer, WebAssembly), then Kokoro tokens; a 256-value
// style vector (the voice) conditions the model; output is 24 kHz mono audio.
//
// The style vector is what makes JARVIS's voice his own: identity.ts blends several of Kokoro's British
// voices into one original vector that no stock voice has.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import ort from 'onnxruntime-node'

export const KOKORO_RATE = 24000
const MAX_TOKENS = 510

let phonemizeFn: ((text: string, lang?: string) => Promise<string[]>) | null = null
async function phonemizer() {
  if (!phonemizeFn) phonemizeFn = (await import('phonemizer')).phonemize as unknown as (text: string, lang?: string) => Promise<string[]>
  return phonemizeFn
}

/** Kokoro's phoneme conventions applied to eSpeak NG output (same rules as Kokoro's reference code). */
export function kokoroPhonemes(ipa: string): string {
  return ipa
    .replace(/ʲ/g, 'j')
    .replace(/r/g, 'ɹ')
    .replace(/x/g, 'k')
    .replace(/ɬ/g, 'l')
    .replace(/(?<=[a-zɹː])(?=hˈʌndɹɪd)/g, ' ')
    .replace(/ z(?=[;:,.!?¡¿—…"«»“” ]|$)/g, 'z')
    .trim()
}

const PUNCT = /(\s*[;:,.!?¡¿—…"«»“”(){}[\]]+\s*)+/g
/** British English phonemes for a sentence, keeping punctuation (Kokoro uses it for prosody). Inline IPA
 *  given as [word](/ipa/) is used as-is (custom pronunciations). */
export async function phonemizeBritish(text: string): Promise<string> {
  const p = await phonemizer()
  const out: string[] = []
  // Split out explicit IPA first.
  const parts = text.split(/(\[[^\]]+\]\(\/[^/]+\/\))/g)
  for (const part of parts) {
    const ipa = /^\[[^\]]+\]\(\/([^/]+)\/\)$/.exec(part)
    if (ipa) {
      out.push(` ${ipa[1]} `)
      continue
    }
    let last = 0
    for (const m of part.matchAll(PUNCT)) {
      if (m.index! > last) out.push((await p(part.slice(last, m.index), 'en')).join(' '))
      out.push(m[0])
      last = m.index! + m[0].length
    }
    if (last < part.length) out.push((await p(part.slice(last), 'en')).join(' '))
  }
  return kokoroPhonemes(out.join('').replace(/\s+/g, ' '))
}

export class KokoroModel {
  private session: ort.InferenceSession | null = null
  private vocab: Record<string, number> | null = null
  private loading: Promise<void> | null = null
  constructor(
    readonly dir: string,
    readonly modelFile = 'onnx/model_q8f16.onnx'
  ) {}
  async load(): Promise<void> {
    if (this.session) return
    this.loading ??= (async () => {
      const tok = JSON.parse(readFileSync(join(this.dir, 'tokenizer.json'), 'utf8')) as { model: { vocab: Record<string, number> } }
      this.vocab = tok.model.vocab
      // Two intra-op threads keep the M4 responsive for everything else JARVIS does.
      this.session = await ort.InferenceSession.create(join(this.dir, this.modelFile), { intraOpNumThreads: 2, interOpNumThreads: 1, graphOptimizationLevel: 'all' })
    })()
    await this.loading
  }
  get loaded() {
    return !!this.session
  }
  /** A stock voice's style table: 510 rows (one per token count) × 256 values. */
  voice(name: string): Float32Array {
    const b = readFileSync(join(this.dir, 'voices', `${name}.bin`))
    return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))
  }
  tokens(phonemes: string): number[] {
    const v = this.vocab!
    const ids: number[] = []
    for (const ch of phonemes) if (v[ch] !== undefined) ids.push(v[ch])
    return ids
  }
  /** Synthesize phonemes (≤ 510 tokens; longer input must be split by the caller). */
  async synth(phonemes: string, style: Float32Array, speed = 1): Promise<Float32Array> {
    await this.load()
    const ids = this.tokens(phonemes).slice(0, MAX_TOKENS - 2)
    if (!ids.length) return new Float32Array(0)
    const row = Math.min(ids.length, 509)
    const s = style.subarray(row * 256, row * 256 + 256)
    const feeds = {
      input_ids: new ort.Tensor('int64', BigInt64Array.from([0, ...ids, 0].map((x) => BigInt(x))), [1, ids.length + 2]),
      style: new ort.Tensor('float32', Float32Array.from(s), [1, 256]),
      speed: new ort.Tensor('float32', Float32Array.from([speed]), [1])
    }
    const r = await this.session!.run(feeds)
    const out = r[this.session!.outputNames[0]]
    return Float32Array.from(out.data as Float32Array)
  }
  async release() {
    await this.session?.release()
    this.session = null
    this.loading = null
  }
}

/** Split phonemes into sentence-sized chunks under the model's token limit (long sentences at clause ends). */
export function chunkPhonemes(ph: string, max = 240): string[] {
  // Sentence by sentence (so cancellation and pacing are per sentence), packing very short ones together.
  const packed: string[] = []
  for (const sn of ph.split(/(?<=[.!?…])\s+/).filter((x) => x.trim())) {
    const last = packed.length - 1
    if (last >= 0 && [...packed[last]].length + [...sn].length < 60) packed[last] += ` ${sn}`
    else packed.push(sn)
  }
  return packed.flatMap((x) => ([...x].length <= max ? [x.trim()] : splitLong(x, max)))
}
/** A sentence longer than the limit, split at clause punctuation and then at word boundaries. */
function splitLong(ph: string, max: number): string[] {
  const out: string[] = []
  let cur = ''
  const push = () => {
    if (cur.trim()) out.push(cur.trim())
    cur = ''
  }
  for (const piece of ph.split(/(?<=[;:,—])\s+/)) {
    if ([...piece].length > max) {
      for (const w of piece.split(' ')) {
        if ([...cur].length + [...w].length + 1 > max) push()
        cur += `${w} `
      }
    } else {
      if ([...cur].length + [...piece].length + 1 > max) push()
      cur += `${piece} `
    }
  }
  push()
  return out
}
