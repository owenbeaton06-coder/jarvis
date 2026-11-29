// Speech-recognition benchmark: word error rate + latency for each local Whisper model,
// on clean and noisy (≈10 dB SNR) synthesized speech. Run: npm run test:bench
import { writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { it } from 'vitest'
import { LocalWhisper, heardWakeWord, stripWakePhrase, type SpeechToText } from '../../src/main/voice/stt'
import { concat, sayPcm, silence } from '../unit/wav'

const MODELS = join(__dirname, '../../resources/models')
const VOICES = ['Samantha', 'Daniel', 'Rishi', 'Karen']
const SENTENCES = [
  'Hey Jarvis, good morning.',
  'What do I have planned for today?',
  'Research Northwind Traders and compare them with their competitors.',
  'Remind me to call Pepper tomorrow at nine thirty.',
  'Open my development environment.',
  'How many credits do I get with twenty dollars?',
  'Summarize the quarterly report and email it to nobody.',
  'Add a high priority task to finish the arc reactor schematics by Friday.'
]

function noisy(pcm: Int16Array, snrDb: number): Int16Array {
  let p = 0
  for (const v of pcm) p += v * v
  const sigRms = Math.sqrt(p / pcm.length)
  const noiseRms = sigRms / Math.pow(10, snrDb / 20)
  return Int16Array.from(pcm, (v) => Math.max(-32768, Math.min(32767, v + (Math.random() * 2 - 1) * noiseRms * Math.sqrt(3))))
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\b(9|nine)\b/g, 'nine').replace(/\b20\b|twenty/g, 'twenty').replace(/\$/g, '').split(/\s+/).filter(Boolean)
function wer(ref: string, hyp: string): number {
  const r = norm(ref), h = norm(hyp)
  const d = Array.from({ length: r.length + 1 }, (_, i) => [i, ...Array(h.length).fill(0)])
  for (let j = 1; j <= h.length; j++) d[0][j] = j
  for (let i = 1; i <= r.length; i++) for (let j = 1; j <= h.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (r[i - 1] === h[j - 1] ? 0 : 1))
  return d[r.length][h.length] / r.length
}

it('stt benchmark', async () => {
  const out: Record<string, unknown> = { date: new Date().toISOString() }
  const clips = VOICES.flatMap((v) => SENTENCES.map((s) => ({ v, s, pcm: concat(silence(0.3), sayPcm(s, v), silence(0.3)) })))
  for (const model of ['base.en', 'small.en', 'large-v3-turbo-q5_0']) {
    if (!existsSync(LocalWhisper.modelPath(MODELS, model))) continue
    const w: SpeechToText = await LocalWhisper.create(MODELS, model)
    await w.transcribe(silence(1)) // warm-up
    for (const cond of ['clean', 'noisy']) {
      let werSum = 0, ms = 0, wakeOk = 0, wakeN = 0
      const worst: string[] = []
      for (const c of clips) {
        const pcm = cond === 'clean' ? c.pcm : noisy(c.pcm, 10)
        const t0 = Date.now()
        const text = await w.transcribe(pcm, { prompt: 'Hey JARVIS.' })
        ms += Date.now() - t0
        const e = wer(stripWakePhrase(c.s), stripWakePhrase(text))
        werSum += e
        if (e > 0.25) worst.push(`${c.v}: "${text}"`)
        if (/jarvis/i.test(c.s)) {
          wakeN++
          if (heardWakeWord(await w.transcribe(pcm))) wakeOk++
        }
      }
      out[`${model} ${cond}`] = { wer: +(werSum / clips.length).toFixed(3), avgMs: Math.round(ms / clips.length), wakeVerified: `${wakeOk}/${wakeN}`, worst: worst.slice(0, 6) }
    }
    await w.release()
  }
  writeFileSync(join(__dirname, 'stt-results.json'), JSON.stringify(out, null, 2))
}, 1_800_000)
