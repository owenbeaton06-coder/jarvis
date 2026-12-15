// JARVIS Voice Engine on the real Kokoro model (system group; JARVIS_KOKORO_DIR points at installed model
// files, JARVIS_EVAL_OUT receives the measurements and samples). Skipped when the model is not present.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { analyze } from '../../src/main/sonic/analysis'
import { decodeWav } from '../../src/main/sonic/dsp'
import { DEFAULT_ENGINE_SETTINGS, JarvisVoiceEngine, type VoiceEngineSettings } from '../../src/main/voice/engine/engine'
import { phonemizeBritish } from '../../src/main/voice/engine/kokoro'
import { ModelStore } from '../../src/main/voice/engine/models'

const DIR = process.env.JARVIS_KOKORO_DIR
const OUT = process.env.JARVIS_EVAL_OUT
const report: Record<string, unknown> = {}
function engine(o: Partial<VoiceEngineSettings> = {}) {
  let s: VoiceEngineSettings = { ...DEFAULT_ENGINE_SETTINGS, ...o }
  const e = new JarvisVoiceEngine({ store: new ModelStore(DIR!), settings: () => s, custom: () => [], cacheDir: mkdtempSync(join(tmpdir(), 'jarvis-voicecache-')), idleMs: 60_000 })
  return { e, set: (p: Partial<VoiceEngineSettings>) => (s = { ...s, ...p }) }
}
const wav = (b: Buffer) => decodeWav(b)

describe.skipIf(!DIR)('JARVIS Voice Engine (real model)', () => {
  it('speaks British English with the JARVIS identity, identically every session', async () => {
    const ph = await phonemizeBritish('Schedule the tomato delivery for half past nine.')
    expect(ph).toMatch(/ʃˈɛdjuːl/) // British "schedule"
    expect(ph).toMatch(/təmˈɑːtəʊ/) // British "tomato"
    const a = engine().e
    const rss0 = process.memoryUsage().rss
    let t = performance.now()
    const first = await a.synthesize('Good evening. All systems are running normally.', undefined, { profile: 'conversation' })
    report.coldFirstSentenceMs = Math.round(performance.now() - t)
    t = performance.now()
    await a.synthesize('I have finished reviewing the overnight results.', undefined, { profile: 'conversation' })
    report.warmSentenceMs = Math.round(performance.now() - t)
    const st = a.stats()
    report.loadMs = st.loadMs
    report.warmRtf = st.lastRtf
    report.rssAfterLoadMB = Math.round((process.memoryUsage().rss - rss0) / 1e6)
    const x = wav(first.audio)
    expect(x.sampleRate).toBe(24000)
    const an = analyze(x)
    report.f0 = an.pitch.f0 ? Math.round(an.pitch.f0) : null
    report.lufs = +an.level.lufs.toFixed(1)
    expect(an.pitch.f0).toBeGreaterThan(90)
    expect(an.pitch.f0).toBeLessThan(160) // medium-low male range
    expect(an.level.lufs).toBeGreaterThan(-21)
    expect(an.level.lufs).toBeLessThan(-15)
    expect(an.level.clipping.count).toBe(0)
    // A new session (fresh engine, cold model) produces exactly the same voice.
    const b = engine().e
    const again = await b.synthesize('Good evening. All systems are running normally.', undefined, { profile: 'conversation' })
    expect(Buffer.compare(first.audio, again.audio)).toBe(0)
    await a.unload()
    await b.unload()
    if (OUT) writeFileSync(join(OUT, 'jarvis-conversation.wav'), first.audio)
  })
  it('delivery profiles change pace and pauses but keep the same voice', async () => {
    const { e } = engine()
    const text = 'Three items need attention. The backup finished. Two invoices are overdue.'
    const out: Record<string, { seconds: number; f0: number | null }> = {}
    for (const p of ['conversation', 'briefing', 'critical', 'casual', 'research'] as const) {
      const c = await e.synthesize(text, undefined, { profile: p })
      const x = wav(c.audio)
      const an = analyze(x)
      out[p] = { seconds: +(x.channels[0].length / 24000).toFixed(2), f0: an.pitch.f0 ? Math.round(an.pitch.f0) : null }
      if (OUT) writeFileSync(join(OUT, `jarvis-${p}.wav`), c.audio)
    }
    report.profiles = out
    expect(out.briefing.seconds).toBeGreaterThan(out.conversation.seconds)
    expect(out.research.seconds).toBeGreaterThan(out.conversation.seconds)
    expect(out.critical.seconds).toBeLessThan(out.conversation.seconds)
    const f0s = Object.values(out).map((v) => v.f0!)
    expect(Math.max(...f0s) - Math.min(...f0s)).toBeLessThan(25) // same voice across profiles
    await e.unload()
  })
  it('handles long text in chunks, can be interrupted, caches repeats, and works offline', async () => {
    const { e } = engine()
    const long = Array.from({ length: 12 }, (_, i) => `Point ${i + 1}: the quarterly figures show steady growth in the subscription business, with costs held broadly flat.`).join(' ')
    const rss0 = process.memoryUsage().rss
    let t = performance.now()
    const c = await e.synthesize(long, undefined, { profile: 'research' })
    report.longTextMs = Math.round(performance.now() - t)
    report.longAudioS = +(wav(c.audio).channels[0].length / 24000).toFixed(1)
    report.longPeakRssDeltaMB = Math.round((process.memoryUsage().rss - rss0) / 1e6)
    expect(report.longAudioS as number).toBeGreaterThan(60)
    // Interruption: an aborted request stops between chunks.
    const ac = new AbortController()
    const p = e.synthesize(`${long} ${long}`, ac.signal, { profile: 'research' })
    setTimeout(() => ac.abort(), 300)
    t = performance.now()
    await expect(p).rejects.toThrow('Cancelled')
    report.cancelAfterMs = Math.round(performance.now() - t)
    // Cache: a repeated short phrase comes back instantly.
    await e.synthesize('Good morning.', undefined, { profile: 'conversation' })
    t = performance.now()
    await e.synthesize('Good morning.', undefined, { profile: 'conversation' })
    report.cachedMs = Math.round(performance.now() - t)
    expect(e.stats().cacheHits).toBe(1)
    // Offline: no network is used for generation.
    const real = globalThis.fetch
    let calls = 0
    globalThis.fetch = (async () => {
      calls++
      throw new Error('offline')
    }) as typeof fetch
    try {
      await e.synthesize('Working without a network connection.', undefined, { profile: 'casual' })
    } finally {
      globalThis.fetch = real
    }
    expect(calls).toBe(0)
    await e.unload()
    if (OUT) writeFileSync(join(OUT, 'voiceengine-report.json'), JSON.stringify(report, null, 1))
  })
})
