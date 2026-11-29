import workletUrl from './pcm-worklet.js?url'
import { call } from '../lib/rpc'
import { levels } from './levels'

let ctx: AudioContext | null = null
let stream: MediaStream | null = null
let node: AudioWorkletNode | null = null

/** Start streaming 16 kHz mono PCM from the microphone to the main process. */
export async function startCapture(): Promise<void> {
  if (ctx) return
  stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true }
  })
  ctx = new AudioContext({ sampleRate: 16000, latencyHint: 'interactive' })
  await ctx.audioWorklet.addModule(workletUrl)
  const src = ctx.createMediaStreamSource(stream)
  node = new AudioWorkletNode(ctx, 'pcm-capture', { numberOfInputs: 1, numberOfOutputs: 0, channelCount: 1 })
  node.port.onmessage = (e: MessageEvent<{ pcm: ArrayBuffer; rms: number }>) => {
    levels.mic = Math.min(1, e.data.rms * 7)
    void call('voice.audio', e.data.pcm)
  }
  src.connect(node)
}

export async function stopCapture(): Promise<void> {
  node?.disconnect()
  stream?.getTracks().forEach((t) => t.stop())
  await ctx?.close().catch(() => undefined)
  ctx = node = stream = null
  levels.mic = 0
}

export const isCapturing = () => !!ctx
