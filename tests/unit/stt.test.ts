import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { LocalWhisper, Vad, heardWakeWord, stripWakePhrase } from '../../src/main/voice/stt'
import { concat, sayPcm, silence } from './wav'

const MODELS = join(__dirname, '../../resources/models')
let w: LocalWhisper

describe('local whisper speech-to-text', () => {
  beforeAll(async () => {
    w = await LocalWhisper.create(MODELS, 'base.en')
  })
  afterAll(() => w.release())

  it('transcribes a spoken command', async () => {
    const t0 = Date.now()
    const text = await w.transcribe(concat(silence(0.3), sayPcm('What do I have planned today?', 'Samantha'), silence(0.3)))
    console.log(`transcript: "${text}" in ${Date.now() - t0} ms`)
    expect(text.toLowerCase()).toMatch(/planned today/)
  })

  it('verifies the wake phrase and rejects near-rhymes', async () => {
    const yes = await w.transcribe(concat(silence(0.3), sayPcm('Hey Jarvis', 'Samantha'), silence(0.3)))
    const yes2 = await w.transcribe(concat(silence(0.3), sayPcm('Hey Jarvis', 'Daniel'), silence(0.3)))
    const no = await w.transcribe(concat(silence(0.3), sayPcm('Hey Travis, can you', 'Samantha'), silence(0.3)))
    console.log({ yes, yes2, no })
    expect(heardWakeWord(yes)).toBe(true)
    expect(heardWakeWord(yes2)).toBe(true)
    expect(heardWakeWord(no)).toBe(false)
  })

  it('strips the wake phrase from commands', () => {
    expect(stripWakePhrase('Hey Jarvis, good morning.')).toBe('good morning.')
    expect(stripWakePhrase('Jarvis open my development environment')).toBe('open my development environment')
    expect(stripWakePhrase('Remind me to call Jarvis')).toBe('Remind me to call Jarvis')
  })

  it('VAD distinguishes speech from silence', async () => {
    const vad = await Vad.create(MODELS)
    const sil = await vad.push(silence(1))
    const speech = await vad.push(sayPcm('This is definitely speech, spoken clearly.', 'Daniel'))
    await vad.release()
    expect(Math.max(...sil)).toBeLessThan(0.3)
    expect(speech.filter((p) => p > 0.5).length).toBeGreaterThan(10)
  })
})
