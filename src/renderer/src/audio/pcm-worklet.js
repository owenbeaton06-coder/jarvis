// AudioWorklet: collects mono float samples (context runs at 16 kHz) and posts 80 ms int16 frames.
class PcmCapture extends AudioWorkletProcessor {
  constructor() {
    super()
    this.buf = new Int16Array(1280)
    this.n = 0
    this.sumSq = 0
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0]
    if (!ch) return true
    for (let i = 0; i < ch.length; i++) {
      const s = Math.max(-1, Math.min(1, ch[i]))
      this.sumSq += s * s
      this.buf[this.n++] = s < 0 ? s * 0x8000 : s * 0x7fff
      if (this.n === this.buf.length) {
        const rms = Math.sqrt(this.sumSq / this.n)
        // 128-point waveform for the visualizer (every 10th sample, normalized)
        const wave = new Float32Array(128)
        for (let k = 0; k < 128; k++) wave[k] = this.buf[k * 10] / 32768
        this.port.postMessage({ pcm: this.buf.buffer, rms, wave }, [this.buf.buffer, wave.buffer])
        this.buf = new Int16Array(1280)
        this.n = 0
        this.sumSq = 0
      }
    }
    return true
  }
}
registerProcessor('pcm-capture', PcmCapture)
