import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { VoiceController, greeting, parseYesNo, type VoiceHost } from '../../src/main/voice/controller'
import { WakeWordDetector } from '../../src/main/voice/wakeWord'
import { LocalWhisper, Vad } from '../../src/main/voice/stt'
import { DEFAULT_SETTINGS } from '../../src/main/db/repos/settings'
import type { MainEvent } from '../../src/shared/types'
import { concat, sayPcm, silence } from './wav'

const MODELS = join(__dirname, '../../resources/models')
let wake: WakeWordDetector, vad: Vad, stt: LocalWhisper

function host() {
  const events: MainEvent[] = []
  const submitted: string[] = []
  const said: string[] = []
  let stopped = 0
  let approvals: boolean[] = []
  const h: VoiceHost & { events: MainEvent[]; submitted: string[]; said: string[]; stopped: () => number; approvals: boolean[]; pendingApproval: boolean } = {
    events,
    submitted,
    said,
    approvals,
    pendingApproval: false,
    stopped: () => stopped,
    settings: () => DEFAULT_SETTINGS,
    emit: (e) => events.push(e),
    submit: (t) => submitted.push(t),
    say: (t) => said.push(t),
    stopSpeaking: () => void stopped++,
    cancelTurn: () => undefined,
    tryApproval(t) {
      if (!this.pendingApproval) return false
      const yn = parseYesNo(t)
      if (yn === null) return false
      approvals.push(yn)
      this.pendingApproval = false
      return true
    }
  }
  return h
}

async function stream(vc: VoiceController, pcm: Int16Array) {
  for (let i = 0; i < pcm.length; i += 1280) await vc.push(pcm.subarray(i, i + 1280))
  await vc.idle()
}

describe('voice conversation flow (real models, synthesized speech)', () => {
  beforeAll(async () => {
    ;[wake, vad, stt] = await Promise.all([WakeWordDetector.create(MODELS), Vad.create(MODELS), LocalWhisper.create(MODELS, 'small.en')])
  })
  afterAll(async () => {
    await vad.release()
    await stt.release()
  })

  it('"Hey JARVIS, <command>" in one breath submits the command', async () => {
    const h = host()
    const vc = new VoiceController(h, wake, vad, stt)
    await wake.reset()
    vc.start()
    await stream(vc, concat(silence(1), sayPcm('Hey Jarvis, what is on my schedule today?', 'Samantha'), silence(1.5)))
    expect(h.submitted).toHaveLength(1)
    expect(h.submitted[0].toLowerCase()).toMatch(/schedule today/)
    expect(h.submitted[0].toLowerCase()).not.toMatch(/jarvis/)
    expect(h.events.some((e) => e.type === 'assistant-state' && e.state === 'listening')).toBe(true)
  })

  it('bare "Hey JARVIS" greets, then captures the follow-up request', async () => {
    const h = host()
    const vc = new VoiceController(h, wake, vad, stt)
    await wake.reset()
    vc.start()
    await stream(vc, concat(silence(1), sayPcm('Hey Jarvis', 'Daniel'), silence(2)))
    expect(h.said).toEqual([greeting(new Date())])
    expect(h.submitted).toHaveLength(0)
    vc.playbackStarted()
    vc.playbackFinished()
    await stream(vc, concat(silence(0.4), sayPcm('Remind me to call Pepper tomorrow at nine.', 'Daniel'), silence(1.5)))
    expect(h.submitted).toHaveLength(1)
    expect(h.submitted[0].toLowerCase()).toMatch(/remind me to call pepper tomorrow/)
  })

  it('rejects a near-rhyme ("Hey Travis") via Whisper verification', async () => {
    const h = host()
    const vc = new VoiceController(h, wake, vad, stt)
    await wake.reset()
    vc.start()
    await stream(vc, concat(silence(1), sayPcm('Hey Travis, can you pass the salt?', 'Samantha'), silence(2)))
    expect(h.submitted).toHaveLength(0)
    expect(h.said).toHaveLength(0)
  })

  it('ignores ordinary speech in standby', async () => {
    const h = host()
    const vc = new VoiceController(h, wake, vad, stt)
    await wake.reset()
    vc.start()
    await stream(vc, concat(silence(0.5), sayPcm('I think the meeting went well, we should follow up next week.', 'Karen'), silence(1)))
    expect(h.submitted).toHaveLength(0)
    expect(vc.stats.wakes).toBe(0)
  })

  it('barge-in: the wake word while speaking stops playback', async () => {
    const h = host()
    const vc = new VoiceController(h, wake, vad, stt)
    await wake.reset()
    vc.start()
    vc.playbackStarted()
    await stream(vc, concat(silence(0.5), sayPcm('Hey Jarvis, stop.', 'Daniel'), silence(1.5)))
    expect(h.stopped()).toBeGreaterThan(0)
    expect(h.submitted).toHaveLength(0) // "stop" is handled locally
  })

  it('continuous mode: follow-up without the wake word after JARVIS replies', async () => {
    const h = host()
    const vc = new VoiceController(h, wake, vad, stt)
    await wake.reset()
    vc.start()
    await stream(vc, concat(silence(1), sayPcm('Hey Jarvis, what is the weather?', 'Samantha'), silence(1.5)))
    expect(h.submitted).toHaveLength(1)
    vc.playbackStarted()
    vc.playbackFinished()
    await stream(vc, concat(silence(0.3), sayPcm('And tomorrow?', 'Samantha'), silence(1.5)))
    expect(h.submitted).toHaveLength(2)
    expect(h.submitted[1].toLowerCase()).toMatch(/tomorrow/)
  })

  it('answers a pending approval by voice', async () => {
    const h = host()
    h.pendingApproval = true
    const vc = new VoiceController(h, wake, vad, stt)
    vc.pushToTalk(true)
    await stream(vc, concat(sayPcm('Yes, go ahead.', 'Daniel'), silence(1.2)))
    expect(h.approvals).toEqual([true])
    expect(h.submitted).toHaveLength(0)
  })

  it('parses yes/no', () => {
    expect(parseYesNo('Yes please')).toBe(true)
    expect(parseYesNo('No, cancel that')).toBe(false)
    expect(parseYesNo('What time is it')).toBeNull()
  })
})
