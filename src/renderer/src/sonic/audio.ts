// Sonic Intelligence, window side: decode any audio Chromium can read (MP3, AAC, FLAC, Ogg, WebM, WAV) to
// WAV for the analysis engine, record from the microphone, and play assets. Files never leave this Mac.

/** 32-bit float WAV from decoded channels (lossless for the engine; the main process reads it natively). */
export function encodeWavFloat(channels: Float32Array[], sampleRate: number): Uint8Array {
  const n = channels[0]?.length ?? 0
  const ch = channels.length
  const data = n * ch * 4
  const b = new ArrayBuffer(44 + data)
  const v = new DataView(b)
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)))
  str(0, 'RIFF')
  v.setUint32(4, 36 + data, true)
  str(8, 'WAVE')
  str(12, 'fmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, 3, true)
  v.setUint16(22, ch, true)
  v.setUint32(24, sampleRate, true)
  v.setUint32(28, sampleRate * ch * 4, true)
  v.setUint16(32, ch * 4, true)
  v.setUint16(34, 32, true)
  str(36, 'data')
  v.setUint32(40, data, true)
  let o = 44
  for (let i = 0; i < n; i++)
    for (let c = 0; c < ch; c++) {
      v.setFloat32(o, channels[c][i], true)
      o += 4
    }
  return new Uint8Array(b)
}

const MIDI = /\.(mid|midi)$/i
const WAV = /\.(wav|wave)$/i
export const ACCEPT = 'audio/*,.wav,.mp3,.flac,.ogg,.oga,.opus,.m4a,.aac,.aif,.aiff,.caf,.webm,.mid,.midi'

/** Prepare a file for import: WAV and MIDI as they are; anything else decoded here to WAV (original kept). */
export async function prepare(file: File): Promise<{ name: string; bytes: Uint8Array; wav: Uint8Array | null }> {
  if (file.size > 500 * 1024 * 1024) throw new Error('That file is larger than 500 MB.')
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (MIDI.test(file.name) || WAV.test(file.name)) return { name: file.name, bytes, wav: null }
  const ctx = new AudioContext({ sampleRate: 44100 })
  try {
    const buf = await ctx.decodeAudioData(bytes.slice().buffer).catch(() => {
      throw new Error(`This window could not decode “${file.name}”. Supported: WAV, MP3, AAC/M4A, FLAC, Ogg, WebM, MIDI.`)
    })
    if (buf.duration > 15 * 60) throw new Error('Sonic Intelligence works on sounds up to 15 minutes long.')
    const chans = Array.from({ length: Math.min(2, buf.numberOfChannels) }, (_, c) => buf.getChannelData(c))
    return { name: file.name, bytes, wav: encodeWavFloat(chans, buf.sampleRate) }
  } finally {
    void ctx.close()
  }
}

/** Microphone recording → { webm original, decoded WAV }. */
export class Recorder {
  private rec: MediaRecorder | null = null
  private chunks: Blob[] = []
  private stream: MediaStream | null = null
  private analyser: AnalyserNode | null = null
  private ctx: AudioContext | null = null
  started = 0
  async start(): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('This window cannot record audio.')
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } })
    this.ctx = new AudioContext()
    this.analyser = this.ctx.createAnalyser()
    this.analyser.fftSize = 2048
    this.ctx.createMediaStreamSource(this.stream).connect(this.analyser)
    this.rec = new MediaRecorder(this.stream)
    this.chunks = []
    this.rec.ondataavailable = (e) => e.data.size && this.chunks.push(e.data)
    this.rec.start(250)
    this.started = Date.now()
  }
  /** Current input level (0–1) and waveform for the live meter. */
  level(): { rms: number; wave: Float32Array } | null {
    if (!this.analyser) return null
    const w = new Float32Array(this.analyser.fftSize)
    this.analyser.getFloatTimeDomainData(w)
    let s = 0
    for (const v of w) s += v * v
    return { rms: Math.sqrt(s / w.length), wave: w }
  }
  async stop(): Promise<{ name: string; bytes: Uint8Array; wav: Uint8Array }> {
    const rec = this.rec
    if (!rec) throw new Error('Not recording.')
    await new Promise<void>((ok) => {
      rec.onstop = () => ok()
      rec.stop()
    })
    this.stream?.getTracks().forEach((t) => t.stop())
    void this.ctx?.close()
    const blob = new Blob(this.chunks, { type: rec.mimeType || 'audio/webm' })
    this.rec = null
    const bytes = new Uint8Array(await blob.arrayBuffer())
    const ctx = new AudioContext({ sampleRate: 44100 })
    try {
      const buf = await ctx.decodeAudioData(bytes.slice().buffer)
      const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ')
      return { name: `Recording ${stamp}.webm`, bytes, wav: encodeWavFloat([buf.getChannelData(0)], buf.sampleRate) }
    } finally {
      void ctx.close()
    }
  }
  cancel() {
    try {
      this.rec?.stop()
    } catch {
      /* already stopped */
    }
    this.stream?.getTracks().forEach((t) => t.stop())
    void this.ctx?.close()
    this.rec = null
  }
}

/** Seconds as m:ss.s */
export const clock = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`
export const NOTE_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']
export const noteName = (m: number) => `${NOTE_NAMES[((Math.round(m) % 12) + 12) % 12]}${Math.floor(Math.round(m) / 12) - 1}`
export const freqNote = (f: number) => (f > 0 ? noteName(69 + 12 * Math.log2(f / 440)) : '—')
export const hz = (f: number) => (f >= 1000 ? `${(f / 1000).toFixed(f >= 10000 ? 0 : 1)} kHz` : `${Math.round(f)} Hz`)

/** Categorical track colours (validated dark-mode palette, fixed order, keyed to the track's own id so a
 *  track keeps its colour when others are added or removed). Beyond eight, tracks are neutral grey —
 *  every lane is also labelled by name, so colour is never the only identifier. */
export const TRACK_COLORS = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263']
export const trackColor = (id: string) => {
  const n = Number(id.replace(/\D/g, ''))
  return n >= 1 && n <= 8 ? TRACK_COLORS[n - 1] : '#9c9c9c'
}
/** Sequential one-hue ramp (blue) for spectrograms: near-zero recedes into the surface. */
const RAMP: [number, [number, number, number]][] = [
  [0, [6, 11, 18]],
  [0.25, [14, 61, 126]],
  [0.5, [27, 100, 190]],
  [0.72, [51, 140, 237]],
  [0.88, [132, 185, 243]],
  [1, [204, 227, 253]]
]
export function ramp(t: number): [number, number, number] {
  const x = Math.max(0, Math.min(1, t))
  for (let i = 1; i < RAMP.length; i++)
    if (x <= RAMP[i][0]) {
      const [a, ca] = RAMP[i - 1]
      const [b, cb] = RAMP[i]
      const u = (x - a) / (b - a)
      return [0, 1, 2].map((k) => Math.round(ca[k] + (cb[k] - ca[k]) * u)) as [number, number, number]
    }
  return RAMP[RAMP.length - 1][1]
}
