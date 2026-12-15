// Text-to-speech engines. Each returns an encoded audio clip that the renderer plays
// (so Chromium's echo cancellation can remove JARVIS's own voice from the microphone).
import { execFile } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import OpenAI from 'openai'

export interface Clip {
  audio: Buffer
  mime: string
}

export interface TextToSpeech {
  readonly id: string
  /** `profile` selects a delivery profile where the engine supports it (the JARVIS Voice Engine). */
  synthesize(text: string, signal?: AbortSignal, o?: { profile?: string }): Promise<Clip>
}

export class MacSay implements TextToSpeech {
  readonly id = 'macsay'
  constructor(
    private voice: string,
    private rate: number
  ) {}
  synthesize(text: string, signal?: AbortSignal): Promise<Clip> {
    const dir = mkdtempSync(join(tmpdir(), 'jarvis-tts-'))
    const file = join(dir, 'out.wav')
    return new Promise((resolve, reject) => {
      const child = execFile(
        '/usr/bin/say',
        ['-v', this.voice, '-r', String(this.rate), '-o', file, '--file-format=WAVE', '--data-format=LEI16@22050', '--', text],
        { timeout: 30000 },
        (err) => {
          try {
            if (err) return reject(new Error(`macOS speech failed: ${err.message}`))
            resolve({ audio: readFileSync(file), mime: 'audio/wav' })
          } finally {
            rmSync(dir, { recursive: true, force: true })
          }
        }
      )
      signal?.addEventListener('abort', () => child.kill(), { once: true })
    })
  }
}

export class OpenAISpeech implements TextToSpeech {
  readonly id = 'openai'
  private client: OpenAI
  constructor(
    apiKey: string,
    private voice: string,
    private speed: number
  ) {
    this.client = new OpenAI({ apiKey })
  }
  async synthesize(text: string, signal?: AbortSignal): Promise<Clip> {
    const r = await this.client.audio.speech.create(
      {
        model: 'gpt-4o-mini-tts',
        voice: this.voice as 'onyx',
        input: text,
        response_format: 'mp3',
        speed: this.speed,
        instructions: 'Speak as a calm, articulate British butler-like AI assistant: measured pace, crisp diction, understated warmth.'
      },
      { signal }
    )
    return { audio: Buffer.from(await r.arrayBuffer()), mime: 'audio/mpeg' }
  }
}

export class ElevenLabsSpeech implements TextToSpeech {
  readonly id = 'elevenlabs'
  constructor(
    private apiKey: string,
    private voiceId: string
  ) {}
  async synthesize(text: string, signal?: AbortSignal): Promise<Clip> {
    if (!this.voiceId) throw new Error('Choose an ElevenLabs voice ID in Settings > Voice.')
    const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(this.voiceId)}?output_format=mp3_44100_128`, {
      method: 'POST',
      headers: { 'xi-api-key': this.apiKey, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
      body: JSON.stringify({ text, model_id: 'eleven_flash_v2_5' }),
      signal
    })
    if (res.status === 401) throw new Error('The ElevenLabs API key was rejected.')
    if (!res.ok) throw new Error(`ElevenLabs error ${res.status}: ${(await res.text()).slice(0, 200)}`)
    return { audio: Buffer.from(await res.arrayBuffer()), mime: 'audio/mpeg' }
  }
}

export function listMacVoices(): Promise<{ name: string; locale: string; quality: string }[]> {
  return new Promise((resolve) => {
    execFile('/usr/bin/say', ['-v', '?'], (err, out) => {
      if (err) return resolve([])
      const voices = out
        .toString()
        .split('\n')
        .map((l) => l.match(/^(.+?)\s+([a-z]{2,3}_[A-Za-z0-9]{2,4})\s+#/))
        .filter((m): m is RegExpMatchArray => !!m)
        .map((m) => {
          // Non-tty output qualifies multi-language voices: "Daniel (English (UK))" -> "Daniel".
          const name = m[1].trim().replace(/\s+\((?:[^()]|\([^()]*\))*\)$/, (q) => (/Enhanced|Premium/i.test(q) ? q : ''))
          const quality = /Premium/i.test(name) ? 'premium' : /Enhanced/i.test(name) ? 'enhanced' : 'standard'
          return { name, locale: m[2], quality }
        })
      resolve(voices)
    })
  })
}

/** Make model output speakable: drop markdown, citations, URLs and code. */
export function speakable(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' (code shown on screen) ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\s*\[\d+(?:[,\s–-]+\d+)*\]/g, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*•]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*|__([^_]+)__/g, '$1$2')
    .replace(/(^|\s)[*_]([^*_]+)[*_](?=\s|[.,!?]|$)/g, '$1$2')
    .replace(/\|/g, ', ')
    .replace(/[ \t]+/g, ' ')
    .trim()
}

/** Incrementally split streamed text into sentences suitable for synthesis. */
export class SentenceSplitter {
  private buf = ''
  push(delta: string): string[] {
    this.buf += delta
    const out: string[] = []
    // sentence end: . ! ? or newline, followed by whitespace; avoid splitting "e.g." / "3.5" / "Mr."
    const re = /([.!?…]+["')\]]?|\n{1,})(\s+)/g
    let last = 0
    let m: RegExpExecArray | null
    while ((m = re.exec(this.buf))) {
      const end = m.index + m[1].length
      const candidate = this.buf.slice(last, end)
      if (/\b(e\.g|i\.e|etc|Mr|Mrs|Ms|Dr|St|vs|approx|No)\.$/i.test(candidate) || /\d\.$/.test(candidate) && /^\d/.test(this.buf.slice(end + m[2].length))) continue
      if (candidate.trim().length < 2) continue
      out.push(candidate.trim())
      last = end + m[2].length
    }
    this.buf = this.buf.slice(last)
    // very long run-on without punctuation: flush at a comma
    if (this.buf.length > 220) {
      const cut = this.buf.lastIndexOf(', ', 200)
      if (cut > 40) {
        out.push(this.buf.slice(0, cut + 1).trim())
        this.buf = this.buf.slice(cut + 2)
      }
    }
    return out
  }
  flush(): string[] {
    const rest = this.buf.trim()
    this.buf = ''
    return rest ? [rest] : []
  }
}

/** Synthesize speech with macOS into 16 kHz mono int16 PCM (used for real transcription tests). */
export function sayPcm16k(text: string, voice = 'Samantha'): Promise<Int16Array> {
  const dir = mkdtempSync(join(tmpdir(), 'jarvis-say-'))
  const file = join(dir, 'a.wav')
  return new Promise((resolve, reject) =>
    execFile('/usr/bin/say', ['-v', voice, '-o', file, '--file-format=WAVE', '--data-format=LEI16@16000', '--', text], { timeout: 20000 }, (err) => {
      try {
        if (err) return reject(err)
        const buf = readFileSync(file)
        let off = 12
        while (off < buf.length) {
          const id = buf.toString('ascii', off, off + 4)
          const size = buf.readUInt32LE(off + 4)
          if (id === 'data') {
            const d = buf.subarray(off + 8, off + 8 + size)
            return resolve(new Int16Array(d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength)))
          }
          off += 8 + size + (size % 2)
        }
        reject(new Error('no audio'))
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    })
  )
}
