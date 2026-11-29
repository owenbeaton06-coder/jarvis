// "Hey JARVIS" wake-word detection using openWakeWord's pretrained models, ported from
// openwakeword/utils.py (AudioFeatures) so the streaming feature pipeline matches the
// one the models were trained against:
//   16 kHz int16 audio -> melspectrogram.onnx (x/10 + 2) -> 76-frame windows, stride 8
//   -> embedding_model.onnx (96-d) -> last 16 embeddings -> hey_jarvis_v0.1.onnx -> score
import { join } from 'node:path'
import ort from 'onnxruntime-node'

export const CHUNK = 1280 // 80 ms at 16 kHz
const MEL_CONTEXT = 160 * 3
const MEL_WINDOW = 76
const MEL_MAX = 970
const FEATURE_FRAMES = 16
const FEATURE_MAX = 120

export class WakeWordDetector {
  private mel!: ort.InferenceSession
  private emb!: ort.InferenceSession
  private clf!: ort.InferenceSession
  private raw = new Float32Array(0) // rolling raw-sample history (int16 values as float)
  private pending: number[] = [] // samples not yet forming a full chunk
  private melFrames: Float32Array[] = []
  private features: Float32Array[] = []
  private warmup = FEATURE_FRAMES
  private cooldownUntil = 0
  private samplesSeen = 0

  static async create(modelDir: string): Promise<WakeWordDetector> {
    const d = new WakeWordDetector()
    const opts: ort.InferenceSession.SessionOptions = { intraOpNumThreads: 1, interOpNumThreads: 1 }
    d.mel = await ort.InferenceSession.create(join(modelDir, 'melspectrogram.onnx'), opts)
    d.emb = await ort.InferenceSession.create(join(modelDir, 'embedding_model.onnx'), opts)
    d.clf = await ort.InferenceSession.create(join(modelDir, 'hey_jarvis_v0.1.onnx'), opts)
    await d.reset()
    return d
  }

  /** Reset to the same initial state openWakeWord uses (ones for mel, noise embeddings). */
  async reset(): Promise<void> {
    this.raw = new Float32Array(0)
    this.pending = []
    this.melFrames = Array.from({ length: MEL_WINDOW }, () => new Float32Array(32).fill(1))
    const noise = new Float32Array(16000 * 4)
    for (let i = 0; i < noise.length; i++) noise[i] = Math.floor(Math.random() * 2000) - 1000
    this.features = await this.embedAll(await this.melspec(noise))
    this.warmup = FEATURE_FRAMES // ignore scores until the noise-initialised window has fully scrolled out
  }

  private async melspec(samples: Float32Array): Promise<Float32Array[]> {
    const out = await this.mel.run({ [this.mel.inputNames[0]]: new ort.Tensor('float32', samples, [1, samples.length]) })
    const t = out[this.mel.outputNames[0]]
    const data = t.data as Float32Array
    const frames = data.length / 32
    const res: Float32Array[] = []
    for (let f = 0; f < frames; f++) {
      const row = new Float32Array(32)
      for (let k = 0; k < 32; k++) row[k] = data[f * 32 + k] / 10 + 2
      res.push(row)
    }
    return res
  }

  private async embedWindow(frames: Float32Array[]): Promise<Float32Array> {
    const flat = new Float32Array(MEL_WINDOW * 32)
    frames.forEach((r, i) => flat.set(r, i * 32))
    const out = await this.emb.run({ [this.emb.inputNames[0]]: new ort.Tensor('float32', flat, [1, MEL_WINDOW, 32, 1]) })
    return Float32Array.from(out[this.emb.outputNames[0]].data as Float32Array)
  }

  private async embedAll(spec: Float32Array[]): Promise<Float32Array[]> {
    const res: Float32Array[] = []
    for (let i = 0; i + MEL_WINDOW <= spec.length; i += 8) res.push(await this.embedWindow(spec.slice(i, i + MEL_WINDOW)))
    return res
  }

  private async score(): Promise<number> {
    const flat = new Float32Array(FEATURE_FRAMES * 96)
    this.features.slice(-FEATURE_FRAMES).forEach((r, i) => flat.set(r, i * 96))
    const out = await this.clf.run({ [this.clf.inputNames[0]]: new ort.Tensor('float32', flat, [1, FEATURE_FRAMES, 96]) })
    return (out[this.clf.outputNames[0]].data as Float32Array)[0]
  }

  /**
   * Feed int16 PCM (any length). Returns the highest wake score produced by the full
   * 80 ms chunks this call completed (0 if none completed).
   */
  async process(pcm: Int16Array): Promise<number> {
    for (let i = 0; i < pcm.length; i++) this.pending.push(pcm[i])
    let best = 0
    while (this.pending.length >= CHUNK) {
      const chunk = Float32Array.from(this.pending.splice(0, CHUNK))
      this.samplesSeen += CHUNK
      // keep enough raw history for the mel context
      const merged = new Float32Array(Math.min(this.raw.length + CHUNK, 16000 * 2))
      const keep = merged.length - CHUNK
      merged.set(this.raw.subarray(this.raw.length - keep), 0)
      merged.set(chunk, keep)
      this.raw = merged
      const input = this.raw.subarray(Math.max(0, this.raw.length - CHUNK - MEL_CONTEXT))
      this.melFrames.push(...(await this.melspec(Float32Array.from(input))))
      if (this.melFrames.length > MEL_MAX) this.melFrames = this.melFrames.slice(-MEL_MAX)
      this.features.push(await this.embedWindow(this.melFrames.slice(-MEL_WINDOW)))
      if (this.features.length > FEATURE_MAX) this.features = this.features.slice(-FEATURE_MAX)
      let s = await this.score()
      if (this.warmup > 0) {
        this.warmup--
        s = 0
      }
      if (s > best) best = s
    }
    return best
  }

  /** Convenience for streaming use: true once per utterance when score crosses threshold. */
  async detect(pcm: Int16Array, threshold: number): Promise<{ detected: boolean; score: number }> {
    const score = await this.process(pcm)
    const t = this.samplesSeen
    if (score >= threshold && t >= this.cooldownUntil) {
      this.cooldownUntil = t + 16000 * 2 // 2 s refractory period
      return { detected: true, score }
    }
    return { detected: false, score }
  }
}
