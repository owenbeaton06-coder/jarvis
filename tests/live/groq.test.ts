// Live tests against GroqCloud. Skipped unless a key is provided:
//   GROQ_API_KEY=gsk_... npm run test:live
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ProviderManager } from '../../src/main/llm/manager'
import { Orchestrator } from '../../src/main/llm/orchestrator'
import { VoiceServices } from '../../src/main/voice/services'
import { SpeechService } from '../../src/main/voice/speech'
import { VoiceController } from '../../src/main/voice/controller'
import { WakeWordDetector } from '../../src/main/voice/wakeWord'
import { LocalWhisper, Vad } from '../../src/main/voice/stt'
import type { MainEvent } from '../../src/shared/types'
import { harness } from '../unit/helpers'
import { concat, sayPcm, silence } from '../unit/wav'

const GROQ = process.env.GROQ_API_KEY
const MODELS = join(__dirname, '../../resources/models')

/** Duration (s) of an encoded clip, decoded by macOS's own audio stack. */
function decodedSeconds(audio: Uint8Array, ext: string): number {
  const f = join(mkdtempSync(join(tmpdir(), 'jarvis-clip-')), `c.${ext}`)
  writeFileSync(f, audio)
  const out = execFileSync('/usr/bin/afinfo', [f]).toString()
  return Number(out.match(/estimated duration: ([\d.]+)/)?.[1] ?? 0)
}

describe.skipIf(!GROQ)('live GroqCloud', () => {
  it('verifies the connection and answers with a real tool call', async () => {
    const h = harness()
    h.vault.set('groq', GROQ!)
    const pm = new ProviderManager(() => h.repos.settings.get(), h.vault, () => undefined)
    expect((await pm.verify(true)).state).toBe('online')
    const o = new Orchestrator({ repos: h.repos, registry: h.registry, provider: () => pm.build(), settings: () => h.repos.settings.get(), emit: h.emit, speech: () => null, gate: () => pm.canSend() })
    await o.send('Add a high priority task to test the Groq integration, due tomorrow.').done
    expect(h.repos.tasks.list()[0]?.title.toLowerCase()).toMatch(/groq/)
    const done = h.events.filter((e) => e.type === 'chat-done').at(-1) as Extract<MainEvent, { type: 'chat-done' }>
    console.log('JARVIS (Groq):', done.message.text)
    expect(done.message.text.length).toBeGreaterThan(5)
  }, 120000)

  it('transcribes speech with Groq Whisper', async () => {
    const h = harness()
    h.vault.set('groq', GROQ!)
    const vs = new VoiceServices(() => h.repos.settings.get(), h.vault, () => undefined, async () => LocalWhisper.create(MODELS, 'small.en'), () => undefined)
    const st = await vs.verifyStt()
    console.log('Groq STT:', st)
    expect(st.state).toBe('online')
  }, 60000)
})

describe.skipIf(!GROQ)('live full voice pipeline', () => {
  it('"Hey JARVIS, …" → wake → Groq STT → Groq reply → JARVIS voice; barge-in interrupts', async () => {
    const h = harness()
    h.vault.set('groq', GROQ!)
    const events: MainEvent[] = []
    const emit = (e: MainEvent) => (events.push(e), h.emit(e))
    const local = await LocalWhisper.create(MODELS, 'small.en')
    // The JARVIS voice when a model folder is given (JARVIS_KOKORO_DIR); the macOS voice otherwise.
    const { JarvisVoiceEngine, DEFAULT_ENGINE_SETTINGS } = await import('../../src/main/voice/engine/engine')
    const { ModelStore } = await import('../../src/main/voice/engine/models')
    const { mkdtempSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const engine = process.env.JARVIS_KOKORO_DIR ? new JarvisVoiceEngine({ store: new ModelStore(process.env.JARVIS_KOKORO_DIR), settings: () => DEFAULT_ENGINE_SETTINGS, custom: () => [], cacheDir: mkdtempSync(join(tmpdir(), 'vc-')) }) : null
    const vs = new VoiceServices(() => h.repos.settings.get(), h.vault, emit, async () => local, () => undefined, () => engine)
    const speech = new SpeechService(vs, emit, () => undefined)
    const pm = new ProviderManager(() => h.repos.settings.get(), h.vault, () => undefined)
    const o = new Orchestrator({ repos: h.repos, registry: h.registry, provider: () => pm.build(), settings: () => h.repos.settings.get(), emit, speech: () => speech.sink(), gate: () => pm.canSend() })
    let stopped = 0
    const vc = new VoiceController(
      {
        settings: () => h.repos.settings.get(),
        emit,
        submit: (t) => void o.send(t, { voice: true }),
        say: (t) => speech.say(t),
        stopSpeaking: () => (stopped++, speech.stop()),
        cancelTurn: () => o.cancel(),
        tryApproval: () => false
      },
      await WakeWordDetector.create(MODELS),
      await Vad.create(MODELS),
      vs.transcriber(),
      local
    )
    vc.start()
    const feed = async (pcm: Int16Array) => {
      for (let i = 0; i < pcm.length; i += 1280) await vc.push(pcm.subarray(i, i + 1280))
      await vc.idle()
    }
    await feed(concat(silence(1.5), sayPcm('Hey Jarvis, in one sentence, what is the capital of France?', 'Samantha'), silence(1.5)))
    for (let i = 0; i < 400 && !events.some((e) => e.type === 'tts-final'); i++) await new Promise((r) => setTimeout(r, 100))
    const reply = events.find((e) => e.type === 'chat-done') as Extract<MainEvent, { type: 'chat-done' }>
    console.log('heard:', (events.find((e) => e.type === 'voice-transcript') as { text: string })?.text, '| reply:', reply?.message.text)
    expect(reply.message.text).toMatch(/Paris/i)
    expect(events.some((e) => e.type === 'tts-audio' && e.mime === 'audio/wav')).toBe(true)
    if (engine) expect(vs.status().tts).toMatchObject({ engine: 'jarvis', state: 'online' })
    expect(vs.status().stt.engine).toBe('groq')
    // Barge-in while "speaking"
    vc.playbackStarted()
    await feed(concat(silence(0.5), sayPcm('Hey Jarvis, stop.', 'Daniel'), silence(1.5)))
    expect(stopped).toBeGreaterThan(0)
  }, 240000)
})
