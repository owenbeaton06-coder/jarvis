// Speech-to-text engines behind one interface so they can be swapped from Settings.
import { initWhisper, initWhisperVad, type WhisperContext, type WhisperVadContext, type WhisperVadStream } from '@fugood/whisper.node'
import { join } from 'node:path'
import { existsSync } from 'node:fs'
import OpenAI, { toFile } from 'openai'

export interface SpeechToText {
  readonly id: string
  transcribe(pcm: Int16Array, opts?: { prompt?: string }): Promise<string>
  release(): Promise<void>
}

const toArrayBuffer = (pcm: Int16Array): ArrayBuffer => pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.byteLength) as ArrayBuffer

export class LocalWhisper implements SpeechToText {
  readonly id = 'local'
  private queue: Promise<unknown> = Promise.resolve()
  private constructor(private ctx: WhisperContext) {}

  static modelPath(modelDir: string, model: string): string {
    return join(modelDir, `ggml-${model}.bin`)
  }

  static async create(modelDir: string, model = 'base.en'): Promise<LocalWhisper> {
    const filePath = LocalWhisper.modelPath(modelDir, model)
    if (!existsSync(filePath)) throw new Error(`Whisper model missing at ${filePath}. Run "npm run models".`)
    // Metal GPU + flash attention: ~1.6x faster than without on Apple Silicon.
    return new LocalWhisper(await initWhisper({ filePath, useGpu: true, useFlashAttn: true }))
  }

  /** Transcriptions are serialized; whisper contexts are not re-entrant. */
  transcribe(pcm: Int16Array, opts: { prompt?: string } = {}): Promise<string> {
    const job = this.queue.then(async () => {
      const { promise } = this.ctx.transcribeData(toArrayBuffer(pcm), {
        language: 'en',
        temperature: 0,
        maxThreads: 4,
        ...(opts.prompt ? { prompt: opts.prompt } : {})
      })
      const r = await promise
      return cleanTranscript(r.result)
    })
    this.queue = job.catch(() => undefined)
    return job
  }

  release(): Promise<void> {
    return this.ctx.release()
  }
}

/** OpenAI-compatible transcription: OpenAI itself, or GroqCloud's Whisper (much faster). */
export class OpenAITranscriber implements SpeechToText {
  readonly id: string
  private client: OpenAI
  constructor(apiKey: string, private model = 'gpt-4o-mini-transcribe', baseURL?: string, id = 'openai') {
    this.id = id
    this.client = new OpenAI({ apiKey, baseURL, maxRetries: 2, timeout: 30000 })
  }
  async transcribe(pcm: Int16Array, opts: { prompt?: string } = {}): Promise<string> {
    const file = await toFile(encodeWav(pcm, 16000), 'speech.wav', { type: 'audio/wav' })
    const r = await this.client.audio.transcriptions.create({ file, model: this.model, language: 'en', temperature: 0, ...(opts.prompt ? { prompt: opts.prompt } : {}) })
    return cleanTranscript(r.text)
  }
  async release(): Promise<void> {}
}

/** Strip whisper artefacts such as "[BLANK_AUDIO]", "(music)" and stray whitespace. */
export function cleanTranscript(s: string): string {
  return s
    .replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

const WAKE_RE = /\b(hey|hi|okay|ok|a)?[\s,.-]*(jarvis|jarvi|jarvus|jarvas|jervis|javis|charvis|jarbis)\b/i
/** Second-stage wake verification on a transcript of the audio that triggered the detector. */
export function heardWakeWord(transcript: string): boolean {
  return WAKE_RE.test(transcript)
}

/** Remove a leading "Hey JARVIS," from a command transcript. */
export function stripWakePhrase(transcript: string): string {
  return transcript.replace(/^\s*(hey|hi|okay|ok)?[\s,.-]*(jarvis|jervis|javis)\b[\s,.!?-]*/i, '').trim()
}

export function encodeWav(pcm: Int16Array, sampleRate: number): Buffer {
  const data = Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength)
  const h = Buffer.alloc(44)
  h.write('RIFF', 0)
  h.writeUInt32LE(36 + data.length, 4)
  h.write('WAVE', 8)
  h.write('fmt ', 12)
  h.writeUInt32LE(16, 16)
  h.writeUInt16LE(1, 20)
  h.writeUInt16LE(1, 22)
  h.writeUInt32LE(sampleRate, 24)
  h.writeUInt32LE(sampleRate * 2, 28)
  h.writeUInt16LE(2, 32)
  h.writeUInt16LE(16, 34)
  h.write('data', 36)
  h.writeUInt32LE(data.length, 40)
  return Buffer.concat([h, data])
}

/** Streaming Silero voice-activity detection (32 ms hops). */
export class Vad {
  private constructor(
    private ctx: WhisperVadContext,
    private stream: WhisperVadStream
  ) {}
  static async create(modelDir: string): Promise<Vad> {
    const ctx = await initWhisperVad({ filePath: join(modelDir, 'ggml-silero-v6.2.0.bin'), nThreads: 1 })
    return new Vad(ctx, await ctx.createStream())
  }
  get hopSamples(): number {
    return this.stream.hopSamples
  }
  push(pcm: Int16Array): Promise<number[]> {
    return this.stream.push(pcm)
  }
  reset(): Promise<void> {
    return this.stream.reset()
  }
  async release(): Promise<void> {
    await this.ctx.release()
  }
}

export const groqTranscriber = (apiKey: string, model = 'whisper-large-v3-turbo') => new OpenAITranscriber(apiKey, model, 'https://api.groq.com/openai/v1', 'groq')
