import { describe, expect, it } from 'vitest'
import { MacSay, SentenceSplitter, listMacVoices, speakable } from '../../src/main/voice/tts'
import { parseWav } from './wav'

describe('text-to-speech', () => {
  it('synthesizes real audio with macOS say', async () => {
    const clip = await new MacSay('Daniel', 185).synthesize('Good evening. All systems are operational.')
    expect(clip.mime).toBe('audio/wav')
    const pcm = parseWav(clip.audio)
    expect(pcm.length / 22050).toBeGreaterThan(1) // > 1 second of audio
  })

  it('lists installed voices', async () => {
    const v = await listMacVoices()
    expect(v.some((x) => x.name === 'Daniel')).toBe(true)
  })

  it('splits streamed text into sentences without breaking abbreviations or decimals', () => {
    const s = new SentenceSplitter()
    const out = [...s.push('Good morning. It is 3.5 degrees, e.g. cold'), ...s.push('. Shall I '), ...s.push('continue? Yes'), ...s.flush()]
    expect(out).toEqual(['Good morning.', 'It is 3.5 degrees, e.g. cold.', 'Shall I continue?', 'Yes'])
  })

  it('strips markdown, citations and links for speech', () => {
    expect(speakable('**Revenue** rose 12% [1][2]. See [the filing](https://sec.gov/x) or https://x.com.')).toBe('Revenue rose 12%. See the filing or')
    expect(speakable('- first\n- second')).toBe('first\nsecond')
  })
})
