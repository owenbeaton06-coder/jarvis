// One model per process for a fair memory measurement (JARVIS_KOKORO_FILE selects it).
import { writeFileSync } from 'node:fs'
import { it } from 'vitest'
import { KOKORO_RATE, KokoroModel, phonemizeBritish } from '../../src/main/voice/engine/kokoro'
const DIR = process.env.JARVIS_KOKORO_DIR
it.skipIf(!DIR || !process.env.JARVIS_KOKORO_FILE)('memory and speed for one model', async () => {
  const file = process.env.JARVIS_KOKORO_FILE!
  const base = process.memoryUsage().rss
  const m = new KokoroModel(DIR!, file)
  await m.load()
  const afterLoad = process.memoryUsage().rss
  const ph = await phonemizeBritish('The research summary is ready. Revenue grew by twelve percent in the third quarter, driven largely by the new subscription tier. Margins, however, narrowed slightly as hosting costs rose.')
  const style = m.voice('bm_lewis')
  let peak = 0
  const times: number[] = []
  let secs = 0
  for (let i = 0; i < 5; i++) {
    const t = performance.now()
    const a = await m.synth(ph, style, 1)
    times.push(performance.now() - t)
    secs = a.length / KOKORO_RATE
    peak = Math.max(peak, process.memoryUsage().rss)
  }
  writeFileSync(`${process.env.JARVIS_EVAL_OUT}/mem-${file.replace(/\W/g, '_')}.json`, JSON.stringify({ file, baseMB: Math.round(base / 1e6), loadMB: Math.round((afterLoad - base) / 1e6), peakMB: Math.round((peak - base) / 1e6), medianMs: Math.round(times.sort((a, b) => a - b)[2]), audioS: +secs.toFixed(2), rtf: +(times[2] / 1000 / secs).toFixed(3) }))
}, 300_000)
