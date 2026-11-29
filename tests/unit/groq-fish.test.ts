import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { OpenAICompatProvider, GROQ_BASE_URL } from '../../src/main/llm/openaiCompat'
import { ProviderManager } from '../../src/main/llm/manager'
import { FishAudioClient, FishAudioSpeech, isImpersonation } from '../../src/main/voice/fish'
import { VoiceServices } from '../../src/main/voice/services'
import { SpeechService } from '../../src/main/voice/speech'
import { LocalWhisper } from '../../src/main/voice/stt'
import { sayPcm16k } from '../../src/main/voice/tts'
import type { MainEvent } from '../../src/shared/types'
import { harness } from './helpers'
import { join } from 'node:path'

const MODELS = join(__dirname, '../../resources/models')

describe('GroqCloud provider', () => {
  it('is the default provider and model', () => {
    const h = harness()
    const s = h.repos.settings.get()
    expect(s.provider).toBe('groq')
    expect(s.groqModel).toBe('openai/gpt-oss-120b')
  })

  it('reports a rejected key as an error after a real Groq request (never online)', async () => {
    const h = harness()
    h.vault.set('groq', 'gsk_invalid_key_for_testing_000000000000')
    const pm = new ProviderManager(() => h.repos.settings.get(), h.vault, () => undefined)
    expect(pm.status().state).toBe('untested')
    const st = await pm.verify(false)
    expect(st.state).toBe('error')
    expect(st.message).toMatch(/rejected/)
    expect(pm.canSend().ok).toBe(false)
  })

  describe('rate limits: exponential backoff honouring Retry-After', () => {
    let server: Server
    let hits = 0
    beforeAll(async () => {
      // Minimal OpenAI-compatible endpoint: two 429s, then a streamed reply.
      server = createServer((req, res) => {
        hits++
        if (hits <= 2) {
          res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '0.2' })
          return res.end(JSON.stringify({ error: { message: 'Rate limit reached', type: 'rate_limit' } }))
        }
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        const chunk = (c: unknown) => res.write(`data: ${JSON.stringify(c)}\n\n`)
        chunk({ id: '1', object: 'chat.completion.chunk', model: 'm', choices: [{ index: 0, delta: { role: 'assistant', content: 'Good ' } }] })
        chunk({ id: '1', object: 'chat.completion.chunk', model: 'm', choices: [{ index: 0, delta: { content: 'evening.' }, finish_reason: 'stop' }] })
        res.end('data: [DONE]\n\n')
      })
      await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    })
    afterAll(() => server.close())

    it('retries transparently and reports each wait', async () => {
      const port = (server.address() as AddressInfo).port
      const p = new OpenAICompatProvider('k', `http://127.0.0.1:${port}/v1`, 'm', 'groq')
      const retries: number[] = []
      let streamed = ''
      const t0 = Date.now()
      const r = await p.run({ system: 's', messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }], tools: [], onRetry: (i) => retries.push(i.delayMs), onText: (d) => (streamed += d) })
      expect(retries).toEqual([200, 200])
      expect(Date.now() - t0).toBeGreaterThanOrEqual(350)
      expect(streamed).toBe('Good evening.')
      expect(r.stopReason).toBe('end')
    })
  })

  it('uses the Groq OpenAI-compatible endpoint', () => {
    expect(GROQ_BASE_URL).toBe('https://api.groq.com/openai/v1')
  })
})

describe('Fish Audio', () => {
  it('rejects an invalid key on a real credit check and TTS request', async () => {
    await expect(new FishAudioClient('invalid-test-key').credit()).rejects.toMatchObject({ kind: 'auth' })
    await expect(new FishAudioSpeech('invalid-test-key', { voiceId: '', model: 's2.1-pro', latency: 'balanced', speed: 1, volume: 0 }).synthesize('Hello.')).rejects.toMatchObject({ kind: 'auth' })
  })

  it('searches the real public voice library and never offers character/actor impersonations', async () => {
    const r = await new FishAudioClient(null).voices({ query: 'british narrator' })
    expect(r.voices.length).toBeGreaterThan(0)
    expect(r.voices[0]).toMatchObject({ id: expect.any(String), title: expect.any(String) })
    const j = await new FishAudioClient(null).voices({ query: 'jarvis' })
    expect(j.voices.every((v) => !isImpersonation(v))).toBe(true)
    expect(isImpersonation({ title: 'Paul Bettany AI butler' })).toBe(true)
    expect(isImpersonation({ title: 'Calm British narrator' })).toBe(false)
  })
})

describe('voice services: honest status + fallback', () => {
  let local: LocalWhisper
  beforeAll(async () => {
    local = await LocalWhisper.create(MODELS, 'small.en')
  })
  afterAll(() => local.release())

  const make = () => {
    const h = harness()
    const events: MainEvent[] = []
    const vs = new VoiceServices(() => h.repos.settings.get(), h.vault, (e) => events.push(e), async () => local, () => undefined)
    return { h, vs, events }
  }

  it('defaults to Fish Audio + Groq; without keys both are unconfigured and fall back on-device', () => {
    const { vs } = make()
    const st = vs.status()
    expect(st.tts).toMatchObject({ engine: 'fishaudio', state: 'unconfigured', fallback: 'macOS voice' })
    expect(st.stt).toMatchObject({ engine: 'groq', state: 'unconfigured', fallback: 'On-device Whisper' })
    expect(vs.ttsEngine().engine.id).toBe('macsay')
  })

  it('a rejected Fish key: status error, speech falls back to the macOS voice (real audio)', async () => {
    const { h, vs, events } = make()
    h.vault.set('fishaudio', 'invalid-test-key-0000000000')
    expect((await vs.verifyTts()).state).toBe('error')
    const speech = new SpeechService(vs, (e) => events.push(e), () => undefined)
    const sink = speech.sink()
    sink.feed('Good evening. Systems nominal.')
    sink.end()
    for (let i = 0; i < 100 && !events.some((e) => e.type === 'tts-final'); i++) await new Promise((r) => setTimeout(r, 50))
    const clips = events.filter((e) => e.type === 'tts-audio') as Extract<MainEvent, { type: 'tts-audio' }>[]
    expect(clips.length).toBe(2)
    expect(clips.every((c) => c.mime === 'audio/wav' && c.audio.length > 10000)).toBe(true)
    expect(events.some((e) => e.type === 'tts-generating' && e.active)).toBe(true)
  })

  it('a rejected Groq key: transcription falls back to on-device Whisper and still understands you', async () => {
    const { h, vs } = make()
    h.vault.set('groq', 'gsk_invalid_key_for_testing_000000000000')
    const text = await vs.transcriber().transcribe(await sayPcm16k('What is on my schedule today?'))
    expect(text.toLowerCase()).toMatch(/schedule today/)
    expect(vs.status().stt).toMatchObject({ state: 'error', fallback: 'On-device Whisper' })
  })
})


describe('Fish sample previews', () => {
  it('allows Fish sample hosts only', async () => {
    const { isFishSampleUrl } = await import('../../src/main/voice/fish')
    expect(isFishSampleUrl('https://platform.r2.fish.audio/task/abc.mp3')).toBe(true)
    expect(isFishSampleUrl('https://c97f3361a1c971323738e24f451a0225.r2.cloudflarestorage.com/fish-platform-data/task/1f3b.mp3?X-Amz-Signature=x')).toBe(true)
    expect(isFishSampleUrl('https://evil.r2.cloudflarestorage.com/other-bucket/x.mp3')).toBe(false)
    expect(isFishSampleUrl('http://platform.r2.fish.audio/x.mp3')).toBe(false)
  })

  it('the default voice is an original British male voice from the public library', async () => {
    const r = await new FishAudioClient(null).voice('65c0b8155c464a648161af8877404f11')
    expect(r).toMatchObject({ title: 'Brian British', languages: ['en'] })
    expect(isImpersonation({ title: r!.title, description: r!.description })).toBe(false)
  })
})
