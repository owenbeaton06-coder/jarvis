// Kokoro evaluation on demand (JARVIS_KOKORO_DIR=<model dir> JARVIS_EVAL_OUT=<dir>, system group):
// how close each compact model is to the full-precision model (spectral distance, duration, pitch) per
// voice, and the pitch/brightness of candidate voice blends for the JARVIS identity.
import { writeFileSync } from 'node:fs'
import { it } from 'vitest'
import { analyze } from '../../src/main/sonic/analysis'
import { encodeWav, spectrogram } from '../../src/main/sonic/dsp'
import { KOKORO_RATE, KokoroModel, phonemizeBritish } from '../../src/main/voice/engine/kokoro'

const DIR = process.env.JARVIS_KOKORO_DIR
const OUT = process.env.JARVIS_EVAL_OUT ?? '/tmp'
const TEXT = 'Good evening. I have reviewed the overnight data, and there are three items that need your attention.'

/** Mean absolute difference of time-averaged log spectra (dB): how different two renditions sound. */
function spectralDistance(a: Float32Array, b: Float32Array): number {
  const avg = (x: Float32Array) => {
    const s = spectrogram(x, KOKORO_RATE, { bins: 64, maxFrames: 200 })
    return s.db[0].map((_, j) => s.db.reduce((t, row) => t + row[j], 0) / s.db.length)
  }
  const A = avg(a)
  const B = avg(b)
  return A.reduce((t, v, j) => t + Math.abs(v - B[j]), 0) / A.length
}

it.skipIf(!DIR)('compares compact models with full precision, and candidate voice blends', async () => {
  const ph = await phonemizeBritish(TEXT)
  const ref = new KokoroModel(DIR!, 'onnx/model.onnx')
  const refs: Record<string, Float32Array> = {}
  for (const v of ['bm_lewis', 'bm_george', 'bm_daniel']) refs[v] = await ref.synth(ph, ref.voice(v), 1)
  await ref.release()
  const quality: Record<string, unknown>[] = []
  for (const f of ['onnx/model_q8f16.onnx', 'onnx/model_quantized.onnx']) {
    const m = new KokoroModel(DIR!, f)
    for (const v of Object.keys(refs)) {
      const a = await m.synth(ph, m.voice(v), 1)
      quality.push({ model: f, voice: v, spectralDistanceDb: +spectralDistance(refs[v], a).toFixed(2), durationDiffPct: +(((a.length - refs[v].length) / refs[v].length) * 100).toFixed(1) })
    }
    await m.release()
  }
  // Candidate blends: medium-low pitch, articulate, consistent.
  const m = new KokoroModel(DIR!, 'onnx/model_q8f16.onnx')
  const V = (n: string) => m.voice(n)
  const blend = (w: Record<string, number>) => {
    const out = new Float32Array(V('bm_lewis').length)
    const tot = Object.values(w).reduce((a, b) => a + b, 0)
    for (const [n, x] of Object.entries(w)) {
      const v = V(n)
      for (let i = 0; i < out.length; i++) out[i] += (v[i] * x) / tot
    }
    return out
  }
  const blends: Record<string, Record<string, number>> = {
    lewis: { bm_lewis: 1 },
    'lewis60-george25-daniel15': { bm_lewis: 0.6, bm_george: 0.25, bm_daniel: 0.15 },
    'lewis50-daniel30-george20': { bm_lewis: 0.5, bm_daniel: 0.3, bm_george: 0.2 },
    'lewis45-george35-daniel20': { bm_lewis: 0.45, bm_george: 0.35, bm_daniel: 0.2 },
    'george50-lewis50': { bm_george: 0.5, bm_lewis: 0.5 }
  }
  const voices: Record<string, unknown>[] = []
  for (const [name, w] of Object.entries(blends)) {
    const a = await m.synth(ph, blend(w), 1)
    const an = analyze({ sampleRate: KOKORO_RATE, channels: [a] })
    voices.push({ blend: name, f0: an.pitch.f0 ? Math.round(an.pitch.f0) : null, centroidHz: Math.round(an.spectrum.centroid), stabilityCents: an.pitch.stability ? Math.round(an.pitch.stability) : null, seconds: +(a.length / KOKORO_RATE).toFixed(2), lufs: +an.level.lufs.toFixed(1) })
    writeFileSync(`${OUT}/blend-${name}.wav`, encodeWav({ sampleRate: KOKORO_RATE, channels: [a] }))
  }
  await m.release()
  writeFileSync(`${OUT}/kokoro-quality.json`, JSON.stringify({ quality, voices }, null, 1))
}, 600_000)
