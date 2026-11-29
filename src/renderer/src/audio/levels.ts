// Shared, non-React audio data read by the core's animation loop every frame.
// mic/tts: smoothed RMS level 0..1; micWave/ttsWave: latest real waveform (128 samples, -1..1).
export const levels: { mic: number; tts: number; micWave: Float32Array<ArrayBufferLike>; ttsWave: Float32Array<ArrayBufferLike> } = { mic: 0, tts: 0, micWave: new Float32Array(128), ttsWave: new Float32Array(128) }
