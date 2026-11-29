// Wake-word benchmark on synthesized speech (macOS voices). Run: npx vitest run tests/bench
// Reports stage-1 (openWakeWord) and two-stage (with Whisper verification) results.
import { join } from 'node:path'
import { it } from 'vitest'
import { writeFileSync } from 'node:fs'
import { WakeWordDetector } from '../../src/main/voice/wakeWord'
import { LocalWhisper, heardWakeWord } from '../../src/main/voice/stt'
import { concat, sayPcm, scale, silence } from '../unit/wav'

const MODELS = join(__dirname, '../../resources/models')
const VOICES = ['Daniel', 'Samantha', 'Karen', 'Moira', 'Rishi', 'Tessa', 'Fred', 'Ralph', 'Kathy', 'Albert']
const POS = ['Hey Jarvis', 'Hey Jarvis, good morning', 'Hey Jarvis, what time is it?', 'Hey, Jarvis']
const NEG = [
  'Hello there, how are you doing today?', 'Hey Travis, can you pass the salt?', 'Harvest season is coming early this year',
  'The quarterly report is due on Friday afternoon', 'Hey, are you coming to the party tonight?', 'Jars of jam are on the shelf',
  'Hey Marvin, open the garage', 'Charges were dropped against him', 'Have you seen the new Jaguar?', 'Hey Siri, set a timer',
  'Okay Google, what is the weather', 'Alexa, play some music', 'They serve us dinner at seven', 'Carvings in the stone were ancient',
  'Hey Davis, nice to meet you', 'I need to buy some jars for the pickles'
]

it('benchmark', async () => {
  const wake = await WakeWordDetector.create(MODELS)
  const stt = await LocalWhisper.create(MODELS, 'small.en')
  const score = async (pcm: Int16Array) => {
    await wake.reset()
    let best = 0
    for (let i = 0; i < pcm.length; i += 1280) best = Math.max(best, await wake.process(pcm.subarray(i, i + 1280)))
    return best
  }
  const run = async (text: string, voice: string, gain = 1) => {
    let speech: Int16Array
    try {
      speech = sayPcm(text, voice)
    } catch {
      return null
    }
    const pcm = concat(silence(1.5), scale(speech, gain), silence(1))
    const s = await score(pcm)
    const verified = s >= 0.5 ? heardWakeWord(await stt.transcribe(concat(silence(0.2), scale(speech, gain), silence(0.2)))) : false
    return { s, verified }
  }
  let pos = 0, posHit = 0, posTwo = 0, neg = 0, negHit = 0, negTwo = 0
  const misses: string[] = [], falses: string[] = []
  for (const v of VOICES) {
    for (const t of POS)
      for (const g of [1, 0.25]) {
        const r = await run(t, v, g)
        if (!r) continue
        pos++
        if (r.s >= 0.5) posHit++
        else misses.push(`${v}${g < 1 ? ' (quiet)' : ''}: ${t} (${r.s.toFixed(2)})`)
        if (r.verified) posTwo++
      }
    for (const t of NEG) {
      const r = await run(t, v)
      if (!r) continue
      neg++
      if (r.s >= 0.5) {
        negHit++
        if (r.verified) negTwo++
        falses.push(`${v}: ${t} (${r.s.toFixed(2)}${r.verified ? ', passed verification' : ', rejected by Whisper'})`)
      }
    }
  }
  const report = JSON.stringify({ date: new Date().toISOString(), positives: pos, stage1Detected: posHit, twoStageDetected: posTwo, negatives: neg, stage1FalseAccepts: negHit, twoStageFalseAccepts: negTwo, misses, falses }, null, 2)
  writeFileSync(join(__dirname, 'wake-results.json'), report)
  console.log(report)
}, 1_800_000)
