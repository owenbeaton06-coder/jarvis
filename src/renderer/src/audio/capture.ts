import workletUrl from './pcm-worklet.js?url'
import { call } from '../lib/rpc'
import { levels } from './levels'

let ctx: AudioContext | null = null
let stream: MediaStream | null = null
let node: AudioWorkletNode | null = null
let currentDevice = ''

/** Label of the microphone actually in use (empty when not capturing). */
export const activeDevice = () => currentDevice

/** Audio input devices (labels are available once microphone permission is granted). */
export async function listMicrophones(): Promise<{ id: string; label: string }[]> {
  const devs = await navigator.mediaDevices.enumerateDevices()
  return devs.filter((d) => d.kind === 'audioinput' && d.deviceId !== 'default' && d.deviceId !== 'communications').map((d) => ({ id: d.deviceId, label: d.label || 'Microphone' }))
}

/** Start streaming 16 kHz mono PCM from the microphone to the main process. */
export async function startCapture(deviceId = ''): Promise<void> {
  if (ctx) return
  const constraints: MediaTrackConstraints = { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true }
  if (deviceId) constraints.deviceId = { exact: deviceId }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: constraints })
  } catch (e) {
    // The chosen device may have been unplugged: fall back to the system default.
    if (!deviceId) throw e
    delete constraints.deviceId
    stream = await navigator.mediaDevices.getUserMedia({ audio: constraints })
  }
  currentDevice = stream.getAudioTracks()[0]?.label ?? ''
  ctx = new AudioContext({ sampleRate: 16000, latencyHint: 'interactive' })
  await ctx.audioWorklet.addModule(workletUrl)
  const src = ctx.createMediaStreamSource(stream)
  node = new AudioWorkletNode(ctx, 'pcm-capture', { numberOfInputs: 1, numberOfOutputs: 0, channelCount: 1 })
  node.port.onmessage = (e: MessageEvent<{ pcm: ArrayBuffer; rms: number; wave: Float32Array }>) => {
    levels.mic = Math.min(1, e.data.rms * 7)
    levels.micWave = e.data.wave
    void call('voice.audio', e.data.pcm)
  }
  src.connect(node)
}

export async function stopCapture(): Promise<void> {
  node?.disconnect()
  stream?.getTracks().forEach((t) => t.stop())
  await ctx?.close().catch(() => undefined)
  ctx = node = stream = null
  currentDevice = ''
  levels.mic = 0
  levels.micWave.fill(0)
}

export const isCapturing = () => !!ctx
