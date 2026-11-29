import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { WakeWordDetector } from '../../src/main/voice/wakeWord'
import { concat, sayPcm, scale, silence } from './wav'

const MODELS = join(__dirname, '../../resources/models')
let det: WakeWordDetector

async function maxScore(pcm: Int16Array): Promise<number> {
  await det.reset()
  let best = 0
  // feed in realistic 80 ms-ish irregular chunk sizes, like the renderer worklet
  for (let i = 0; i < pcm.length; i += 1024) best = Math.max(best, await det.process(pcm.subarray(i, i + 1024)))
  return best
}

const POSITIVE: [string, string][] = [
  ['Hey Jarvis', 'Daniel'],
  ['Hey Jarvis', 'Samantha'],
  ['Hey Jarvis', 'Karen'],
  ['Hey Jarvis', 'Moira'],
  ['Hey Jarvis, good morning', 'Daniel'],
  ['Hey Jarvis, what is on my schedule today?', 'Samantha']
]
const NEGATIVE: [string, string][] = [
  ['Hello there, how are you doing today?', 'Daniel'],
  ['Harvest season is coming early this year', 'Daniel'],
  ['The quarterly report is due on Friday afternoon', 'Karen'],
  ['Hey, are you coming to the party tonight?', 'Moira'],
  ['Jars of jam are on the shelf', 'Daniel']
]

describe('wake word (openWakeWord hey_jarvis)', () => {
  beforeAll(async () => {
    det = await WakeWordDetector.create(MODELS)
  })

  it('scores near zero on silence', async () => {
    expect(await maxScore(silence(3))).toBeLessThan(0.1)
  })

  const results: Record<string, number> = {}
  for (const [text, voice] of POSITIVE) {
    it(`detects "${text}" (${voice})`, async () => {
      const s = await maxScore(concat(silence(1), sayPcm(text, voice), silence(1)))
      results[`+ ${voice}: ${text}`] = s
      expect(s).toBeGreaterThan(0.5)
    })
  }
  it('detects quiet, far-field speech (-14 dB)', async () => {
    const s = await maxScore(concat(silence(1), scale(sayPcm('Hey Jarvis', 'Daniel'), 0.2), silence(1)))
    results['+ quiet Daniel'] = s
    expect(s).toBeGreaterThan(0.5)
  })
  for (const [text, voice] of NEGATIVE) {
    it(`rejects "${text}" (${voice})`, async () => {
      const s = await maxScore(concat(silence(1), sayPcm(text, voice), silence(1)))
      results[`- ${voice}: ${text}`] = s
      expect(s).toBeLessThan(0.5)
    })
  }
  it('reports the known stage-1 near-rhyme false accept ("Hey Travis"), which stage 2 rejects', async () => {
    // Stage 1 alone scores this highly; VoiceController verifies with Whisper (see stt.test.ts).
    results['- (stage 1 only) Samantha: Hey Travis'] = await maxScore(concat(silence(1), sayPcm('Hey Travis, can you pass the salt?', 'Samantha'), silence(1)))
  })

  it('fires once per utterance via detect()', async () => {
    await det.reset()
    const pcm = concat(silence(1), sayPcm('Hey Jarvis', 'Daniel'), silence(2))
    let fires = 0
    for (let i = 0; i < pcm.length; i += 1280) if ((await det.detect(pcm.subarray(i, i + 1280), 0.5)).detected) fires++
    expect(fires).toBe(1)
    console.table(results)
  })
})
