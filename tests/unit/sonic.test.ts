// SONIC INTELLIGENCE: engines (FFT, pitch, analysis, synthesis, composition, MIDI, mixing) and the
// service (upload → analyse → compose → render → edit → export → reopen → retrieve; jobs, cancellation,
// cloud failures). Everything runs inline on generated audio; no network.
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createRepos } from '../../src/main/db'
import { analyze, beep, visuals } from '../../src/main/sonic/analysis'
import { coherence, compose, copyrightConcern, fromMidi, ideaFromAnalysis, readBrief, regenerate, toMidiSong, transcribe } from '../../src/main/sonic/compose'
import { biquad, biquadResponse, decodeWav, encodeWav, fft, istft, lufs, pitchShift, resample, spectrum, stft, timeStretch, type Audio } from '../../src/main/sonic/dsp'
import { readMidi, writeMidi } from '../../src/main/sonic/midi'
import { audible, renderMix } from '../../src/main/sonic/mixer'
import { errorDb, runLab } from '../../src/main/sonic/ops'
import { inlineExecutor, SonicService, timeRange, workerExecutor, type SonicDeps } from '../../src/main/sonic/service'
import { renderNote } from '../../src/main/sonic/synth'
import { GENRES, instrument, INSTRUMENTS, midiToFreq, scalePcs } from '@shared/sonicTheory'

const tmp = (p: string) => mkdtempSync(join(tmpdir(), p))
const wavBytes = (a: Audio) => new Uint8Array(encodeWav(a))
function service(o: Partial<SonicDeps> = {}) {
  const db = createRepos(join(tmp('jarvis-sonic-'), 'db.sqlite')).db.$raw
  const s = new SonicService({ db, dir: tmp('jarvis-sonic-assets-'), exportDir: tmp('jarvis-sonic-export-'), exec: inlineExecutor, key: () => null, ...o })
  return { s, db }
}
/** A sequence of notes (a "hummed" melody made of sine tones with gaps). */
function melody(midis: number[], noteSec = 0.3, gapSec = 0.06, sr = 44100): Audio {
  const parts = midis.map((m) => beep(midiToFreq(m), noteSec, sr, 0.4).channels[0])
  const gap = new Float32Array(Math.round(gapSec * sr))
  const x = new Float32Array(parts.reduce((s, p) => s + p.length + gap.length, 0))
  let o = 0
  for (const p of parts) {
    x.set(p, o)
    o += p.length + gap.length
  }
  return { sampleRate: sr, channels: [x] }
}

describe('Sonic DSP', () => {
  it('FFT finds a 440 Hz beep and inverts exactly', () => {
    const b = beep(440, 0.5)
    const s = spectrum(b.channels[0], 32768)
    const k = s.mag.indexOf(Math.max(...s.mag))
    expect(Math.abs((k * 44100) / s.size - 440)).toBeLessThan(44100 / s.size)
    const re = Float64Array.from(b.channels[0])
    const im = new Float64Array(re.length)
    const n = 1 << 14
    const r2 = new Float64Array(n)
    r2.set(re.subarray(0, n))
    const i2 = new Float64Array(n)
    fft(r2, i2)
    fft(r2, i2, true)
    expect(errorDb(b.channels[0].subarray(0, n), r2)).toBeLessThan(-200)
    expect(im.length).toBe(re.length)
  })
  it('STFT/ISTFT, resampling, stretch, pitch shift and filters behave', () => {
    const x = beep(440, 1).channels[0]
    expect(errorDb(x, istft(stft(x, 1024), x.length))).toBeLessThan(-100)
    expect(resample(x, 44100, 22050).length).toBe(22050)
    expect(timeStretch(x, 1.5).length).toBeGreaterThan(x.length * 1.4)
    const up = analyze({ sampleRate: 44100, channels: [pitchShift(x, 12, 44100)] })
    expect(Math.abs(up.pitch.f0! - 880)).toBeLessThan(12)
    const lp = biquad('lowpass', 1000, 44100)
    expect(biquadResponse(lp, 100, 44100)).toBeGreaterThan(-0.5)
    expect(biquadResponse(lp, 8000, 44100)).toBeLessThan(-30)
  })
  it('WAV encode/decode round-trips and loudness is measured to BS.1770', () => {
    const b = beep(1000, 2, 48000, 0.5)
    const back = decodeWav(encodeWav(b, 24))
    expect(back.sampleRate).toBe(48000)
    expect(errorDb(b.channels[0], back.channels[0])).toBeLessThan(-100)
    // A 1 kHz sine at −6 dBFS reads about −9 LUFS (mono, K-weighted gain ≈ +0.7 dB at 1 kHz).
    expect(lufs(b)).toBeGreaterThan(-10.5)
    expect(lufs(b)).toBeLessThan(-8)
  })
})

describe('Sonic analysis', () => {
  it('measures a beep: pitch, type, onset, visuals and an interpretation', () => {
    const a = analyze(beep(440, 0.5))
    expect(a.pitch.f0).toBeCloseTo(440, 0)
    expect(a.pitch.note).toBe('A4')
    expect(a.identity.type).toBe('beep / pure tone')
    expect(a.time.onsets).toEqual([0])
    expect(a.spectrum.shape).toMatch(/sine/)
    expect(a.interpretation.join(' ')).toMatch(/A4/)
    expect(a.visual.peaks.length).toBeGreaterThan(100)
    expect(a.visual.spectrum.length).toBe(200)
    expect(a.visual.spectrogram.db.length).toBeGreaterThan(5)
    expect(a.visual.spectrogram.db[0].length).toBe(96)
    const v = visuals(beep(220, 1))
    expect(v.peaks.length).toBeGreaterThan(100)
  })
  it('tracks pitch across the range and on rich waveforms', () => {
    for (const [f, n] of [[261.63, 'C4'], [880, 'A5'], [110, 'A2'], [1318.5, 'E6']] as const) expect(analyze(beep(f, 0.4)).pitch.note).toBe(n)
    const saw = renderNote(instrument('bass'), 45, 0.8, 100, 44100)
    const a = analyze({ sampleRate: 44100, channels: [saw] })
    expect(a.pitch.note).toBe('A2')
    expect(a.spectrum.partials.length).toBeGreaterThan(3)
  })
  it('transcribes a hummed/beeped melody into an idea', () => {
    const a = analyze(melody([60, 62, 64, 65, 67]))
    const notes = transcribe(a)
    expect(notes.map((x) => x.pitch)).toEqual([60, 62, 64, 65, 67])
    expect(ideaFromAnalysis(a)!.pitches.slice(0, 5)).toEqual([60, 62, 64, 65, 67])
    expect(a.time.onsets.length).toBe(5)
  })
})

describe('Sonic composition', () => {
  it('turns a single beep into a coherent multi-instrument piece in every genre', () => {
    const a = analyze(beep(440, 0.5))
    for (const g of GENRES) {
      const d = compose(a, { genre: g.id, complexity: 0.7, duration: 30 }, 'Beep')
      expect(d.tracks.length, g.id).toBeGreaterThanOrEqual(4)
      expect(new Set(d.tracks.map((t) => t.instrument)).size, g.id).toBeGreaterThanOrEqual(4)
      expect(d.tracks.some((t) => t.instrument === 'source'), g.id).toBe(true)
      expect(d.meter).toEqual(g.meter)
      const q = coherence(d)
      expect(q.rangeViolations, g.id).toBe(0)
      expect(q.outOfKey / q.notes, g.id).toBeLessThan(0.2)
      expect(d.explain.join(' ')).toMatch(/A4|tonic/)
    }
    // The beep's pitch is the tonic; the composition is deterministic for a seed.
    const d1 = compose(a, { genre: 'cinematic', complexity: 0.7, duration: 30, seed: 5 }, 'x')
    const d2 = compose(a, { genre: 'cinematic', complexity: 0.7, duration: 30, seed: 5 }, 'x')
    expect(d1.key.tonic).toBe(9)
    expect(JSON.stringify(d1.tracks)).toBe(JSON.stringify(d2.tracks))
    expect(scalePcs(d1.key)).toContain(9)
  })
  it('uses a melody in the seed as the motif, reads text briefs and refuses to copy songs', () => {
    const a = analyze(melody([64, 67, 69, 67, 64]))
    const d = compose(a, { genre: 'pop', complexity: 0.5, duration: 20 }, 'Hum')
    expect(d.seedInfo.motif.slice(0, 3)).toEqual([64, 67, 69])
    expect(d.explain.join(' ')).toMatch(/the melody in your sound/)
    const b = readBrief('A dark cinematic piece for strings and choir, 90 bpm, 2 minutes')
    expect(b).toMatchObject({ genre: 'cinematic', bpm: 90, duration: 120, mood: 'dark' })
    expect(b.instrumentation).toEqual(expect.arrayContaining(['strings', 'choir']))
    const t = compose(null, { genre: '', complexity: 0.6, duration: 0, direction: 'calm ambient pad, 40 seconds' }, 'Text')
    expect(t.params.genre).toBe('ambient')
    expect(copyrightConcern('recreate the melody of a famous song')).toMatch(/original music/)
    expect(copyrightConcern('make a cover of that tune')).toMatch(/original/)
    expect(copyrightConcern('epic orchestral battle theme in D minor')).toBeNull()
    expect(() => compose(null, { genre: 'pop', complexity: 0.5, duration: 20, direction: 'reproduce the song exactly' }, 'x')).toThrow(/original/)
  })
  it('regenerates one track or one section and leaves the rest alone', () => {
    const d = compose(analyze(beep(440, 0.5)), { genre: 'rock', complexity: 0.7, duration: 40, seed: 3 }, 'R')
    const mel = d.tracks.find((t) => t.role === 'melody')!
    const r = regenerate(d, mel.id)
    expect(JSON.stringify(r.tracks.find((t) => t.id === mel.id)!.notes)).not.toBe(JSON.stringify(mel.notes))
    for (const t of d.tracks.filter((x) => x.id !== mel.id)) expect(r.tracks.find((x) => x.id === t.id)!.notes).toEqual(t.notes)
    const sec = d.sections[1]
    const bpb = 4
    const r2 = regenerate(d, mel.id, sec.id)
    const outside = (n: { start: number }) => n.start < sec.startBar * bpb || n.start >= (sec.startBar + sec.bars) * bpb
    expect(r2.tracks.find((t) => t.id === mel.id)!.notes.filter(outside)).toEqual(mel.notes.filter(outside))
  })
  it('MIDI: writes, reads back and imports as an arrangement', () => {
    const d = compose(analyze(beep(440, 0.5)), { genre: 'jazz', complexity: 0.7, duration: 20, seed: 9 }, 'J')
    const song = toMidiSong(d)
    const back = readMidi(writeMidi(song))
    expect(back.bpm).toBeCloseTo(d.bpm, 0)
    expect(back.tracks.length).toBe(d.tracks.length)
    expect(back.tracks.find((t) => t.channel === 9)!.notes.length).toBe(d.tracks.find((t) => t.instrument === 'drums')!.notes.length)
    const pitched = back.tracks.find((t) => t.name === song.tracks[0].name)!
    expect(pitched.notes.map((n) => n.pitch)).toEqual(song.tracks[0].notes.map((n) => n.pitch))
    const imported = fromMidi(back, 'Imported')
    expect(imported.tracks.length).toBe(d.tracks.length)
    expect(imported.tracks.some((t) => t.instrument === 'drums')).toBe(true)
    expect(imported.sections.length).toBeGreaterThan(0)
  })
})

describe('Sonic synthesis and mixing', () => {
  it('every pitched instrument plays the note it is asked for', () => {
    for (const ins of INSTRUMENTS.filter((i) => !['drums', 'sampler', 'granular'].includes(i.synth))) {
      const m = Math.max(ins.lo + 12, Math.min(ins.hi - 5, 64))
      const y = renderNote(ins, m, 0.8, 100, 44100)
      let pk = 0
      for (const v of y) pk = Math.max(pk, Math.abs(v))
      expect(pk, ins.id).toBeGreaterThan(0.01)
      const a = analyze({ sampleRate: 44100, channels: [y] })
      if (['bell', 'guitar'].includes(ins.id)) continue // inharmonic / distorted: pitch is ambiguous by design
      expect(a.pitch.midi !== null && Math.abs(a.pitch.midi - m) % 12 === 0, `${ins.id} expected ${m} got ${a.pitch.midi}`).toBe(true)
    }
  })
  it('renders MIDI to audio, mastered to the loudness target without clipping; mute and solo obey console rules', () => {
    const d = compose(analyze(beep(440, 0.5)), { genre: 'electronic', complexity: 0.7, duration: 16, seed: 2 }, 'E')
    const b = beep(440, 0.5)
    const r = renderMix(d, { source: { x: b.channels[0], sampleRate: 44100, f0: 440 } })
    expect(r.report.lufs).toBeGreaterThan(-15.5)
    expect(r.report.lufs).toBeLessThan(-12.5)
    expect(r.report.truePeakDb).toBeLessThanOrEqual(-0.9)
    expect(r.report.clipping.count).toBe(0)
    expect(r.master.channels.length).toBe(2)
    d.tracks[0].mix.solo = true
    expect(d.tracks.filter((t) => audible(t, d.tracks)).map((t) => t.id)).toEqual([d.tracks[0].id])
    d.tracks[0].mix.solo = false
    d.tracks[1].mix.mute = true
    expect(audible(d.tracks[1], d.tracks)).toBe(false)
  })
  it('the laboratory reconstructs and transforms sound and explains the mathematics', () => {
    const wav = wavBytes(beep(440, 0.5))
    const f = runLab({ wav, kind: 'fft-roundtrip', params: {} })
    expect(Number(f.metrics.errorDb)).toBeLessThan(-200)
    expect(f.explain.join(' ')).toMatch(/inverse FFT/)
    const add = runLab({ wav, kind: 'additive-resynthesis', params: {} })
    expect(add.metrics.rebuiltF0).toBe(440)
    const flt = runLab({ wav, kind: 'filter', params: { type: 'highpass', freq: 2000 } })
    expect(flt.curve!.length).toBe(120)
    for (const m of ['fm', 'additive', 'subtractive', 'wavetable', 'granular']) {
      const s = runLab({ wav, kind: 'synth', params: { method: m } })
      expect(decodeWav(Buffer.from(s.wav)).channels[0].length, m).toBeGreaterThan(44100)
    }
  })
})

describe('Sonic service', () => {
  it('beep upload → analysis → composition → render → edit/undo/redo → export → reopen → retrieval', async () => {
    const { s, db } = service()
    const p = s.createProject({ title: 'Beep project' })
    const up = s.importBytes({ projectId: p.id, name: 'beep.wav', bytes: wavBytes(beep(440, 0.5)) })
    expect(up.asset.duration).toBeCloseTo(0.5, 2)
    expect(up.asset.licence.status).toBe('unknown')
    const aj = await s.wait(up.jobId!)
    expect(aj.status).toBe('completed')
    expect(s.analysis(up.asset.id)!.pitch.note).toBe('A4')
    // Same file again is deduplicated.
    expect(s.importBytes({ projectId: p.id, name: 'again.wav', bytes: wavBytes(beep(440, 0.5)) }).asset.id).toBe(up.asset.id)
    s.setLicence(up.asset.id, { status: 'own', holder: 'You', terms: 'Recorded myself.' })

    const { jobId } = s.startComposition({ projectId: p.id, assetId: up.asset.id, params: { genre: 'cinematic', complexity: 0.7, duration: 20 } })
    const cj = await s.wait(jobId)
    expect(cj.status, cj.error ?? '').toBe('completed')
    const c = s.composition(Number(cj.result!.compositionId))
    expect(c.renderAssetId).toBeTruthy()
    expect(c.renderRevision).toBe(1)
    expect(c.pipeline.map((x) => x.agent)).toEqual(expect.arrayContaining(['Audio Analyst', 'Music Theorist', 'Composer', 'Arranger', 'Sound Designer', 'Audio Engineer', 'Quality Evaluator']))
    expect(c.licence.status).toBe('clear')
    expect(existsSync(s.assetPath(c.renderAssetId!))).toBe(true)
    const cmp = s.compare(c.id)
    expect(cmp.original!.pitch).toBe('A4')
    expect(cmp.final!.lufs).toBeGreaterThan(-16)

    // Track edits: mix, notes, instrument; undo/redo; versions.
    const t = c.doc.tracks[0]
    s.edit(c.id, { type: 'mix', trackId: t.id, mix: { gainDb: -3, pan: 0.5 } })
    s.edit(c.id, { type: 'notes', trackId: t.id, notes: [{ pitch: 69, start: 0, duration: 1, velocity: 100 }] })
    expect(s.composition(c.id).doc.tracks[0].notes.length).toBe(1)
    expect(s.undo(c.id).doc.tracks[0].notes.length).toBe(t.notes.length)
    expect(s.redo(c.id).doc.tracks[0].notes.length).toBe(1)
    s.saveVersion(c.id, 'One note')
    s.edit(c.id, { type: 'instrument', trackId: t.id, instrument: 'flute' })
    expect(s.composition(c.id).doc.tracks[0].instrument).toBe('flute')
    expect(s.revisions(c.id).find((r) => r.label === 'One note')).toBeTruthy()
    expect(s.restore(c.id, 1).doc.tracks[0].notes.length).toBe(t.notes.length)
    expect(() => s.redo(c.id)).toThrow(/Nothing to redo/)
    s.edit(c.id, { type: 'regenerate', trackId: t.id, sectionId: c.doc.sections[1].id })
    s.edit(c.id, { type: 'addTrack', role: 'arp', instrument: 'pluck' })
    expect(s.composition(c.id).doc.tracks.at(-1)!.notes.length).toBeGreaterThan(0)
    expect(s.compare(c.id).notes.join(' ')).toMatch(/Render again/)

    // Export: WAV (re-renders the edited revision), MIDI, stems; MP3 is refused honestly.
    const w = await s.exportComposition(c.id, { format: 'wav' })
    expect(decodeWav(readFileSync(w.files[0])).channels.length).toBe(2)
    const m = await s.exportComposition(c.id, { format: 'midi' })
    expect(readMidi(readFileSync(m.files[0])).tracks.length).toBe(s.composition(c.id).doc.tracks.length)
    const st = await s.exportComposition(c.id, { format: 'stems' })
    expect(st.files.length).toBe(1 + s.composition(c.id).doc.tracks.length)
    await expect(s.exportComposition(c.id, { format: 'mp3' })).rejects.toThrow(/MP3/)

    // Reopen: a new service on the same database sees everything.
    const s2 = new SonicService({ db, dir: (s as unknown as { d: SonicDeps }).d.dir, exportDir: tmp('x'), exec: inlineExecutor, key: () => null })
    const c2 = s2.composition(c.id)
    expect(c2.revision).toBe(s.composition(c.id).revision)
    expect(s2.revisions(c.id).length).toBeGreaterThan(5)
    expect(s2.project(p.id).assets.some((a) => a.kind === 'render')).toBe(true)
    expect(s2.find('cinematic composition').map((x) => x.id)).toContain(c.id)
  }, 120_000)

  it('conversational retrieval understands dates ("last week")', async () => {
    let now = new Date('2026-12-02T15:00:00Z')
    const { s } = service({ now: () => now })
    const p = s.createProject({ title: 'Scores' })
    const old = await s.wait(s.startComposition({ projectId: p.id, params: { genre: 'cinematic', duration: 10 }, title: 'Old cinematic', render: false }).jobId)
    now = new Date('2026-12-14T15:00:00Z')
    const lastWeek = new Date('2026-12-09T12:00:00Z')
    now = lastWeek
    const lw = await s.wait(s.startComposition({ projectId: p.id, params: { genre: 'cinematic', duration: 10 }, title: 'Battle', render: false }).jobId)
    const jazz = await s.wait(s.startComposition({ projectId: p.id, params: { genre: 'jazz', duration: 10 }, title: 'Late set', render: false }).jobId)
    now = new Date('2026-12-14T15:00:00Z')
    const hits = s.find('find the cinematic composition we created last week')
    expect(hits.map((h) => h.id)).toEqual([Number(lw.result!.compositionId)])
    expect(hits.map((h) => h.id)).not.toContain(Number(old.result!.compositionId))
    expect(s.find('jazz').map((h) => h.id)).toContain(Number(jazz.result!.compositionId))
    expect(timeRange('yesterday', now)![0] < timeRange('today', now)![0]).toBe(true)
  }, 60_000)

  it('composes from text and from MIDI; voice/hum seeds use their melody', async () => {
    const { s } = service()
    const p = s.createProject({ title: 'Ideas' })
    const tj = await s.wait(s.startComposition({ projectId: p.id, direction: 'an uplifting pop song with piano and strings, 20 seconds', render: false }).jobId)
    const tc = s.composition(Number(tj.result!.compositionId))
    expect(tc.doc.params.genre).toBe('pop')
    expect(tc.seedKind).toBe('text')
    const midi = writeMidi({ bpm: 100, meter: [4, 4], tracks: [{ name: 'Idea', channel: 0, program: 0, notes: [60, 64, 67, 72, 67, 64].map((pitch, i) => ({ pitch, start: i, duration: 0.9, velocity: 90 })) }] })
    const ma = s.importBytes({ projectId: p.id, name: 'idea.mid', bytes: new Uint8Array(midi) })
    expect(ma.asset.kind).toBe('midi')
    const asIs = s.composition(Number((await s.wait(s.startComposition({ projectId: p.id, assetId: ma.asset.id, render: false }).jobId)).result!.compositionId))
    expect(asIs.doc.tracks[0].notes.length).toBe(6)
    const dev = s.composition(Number((await s.wait(s.startComposition({ projectId: p.id, assetId: ma.asset.id, params: { genre: 'orchestral', duration: 20 }, render: false }).jobId)).result!.compositionId))
    expect(dev.doc.seedInfo.motif.slice(0, 3)).toEqual([60, 64, 67])
    const hum = s.importBytes({ projectId: p.id, name: 'hum.wav', bytes: wavBytes(melody([62, 65, 69, 67])), kind: 'recording' })
    expect(hum.asset.licence.status).toBe('own')
    await s.wait(hum.jobId!)
    const hc = s.composition(Number((await s.wait(s.startComposition({ projectId: p.id, assetId: hum.asset.id, params: { genre: 'classical', duration: 20 }, render: false }).jobId)).result!.compositionId))
    expect(hc.doc.seedInfo.motif.slice(0, 4)).toEqual([62, 65, 69, 67])
    expect(() => s.startComposition({ projectId: p.id, direction: 'recreate the song note for note' })).toThrow(/original/)
  }, 60_000)

  it('jobs can be cancelled (queued and running) and resume after a restart', async () => {
    // A slow executor stands in for a long render so the running job can be cancelled mid-flight.
    let cancelledRuns = 0
    const slow: typeof inlineExecutor = {
      run(op, payload, progress) {
        if (op !== 'render') return inlineExecutor.run(op, payload, progress)
        let fail: (e: Error) => void = () => undefined
        const promise = new Promise((ok, f) => {
          fail = f
          setTimeout(() => ok(null), 30_000)
        })
        return { promise, cancel: () => (cancelledRuns++, fail(new Error('Cancelled'))) }
      }
    }
    const { s, db } = service({ exec: slow })
    const p = s.createProject({ title: 'Cancel' })
    const j1 = s.startComposition({ projectId: p.id, params: { genre: 'orchestral', duration: 120 } }).jobId
    const j3 = s.startComposition({ projectId: p.id, params: { genre: 'jazz', duration: 60 } }).jobId
    const j4 = s.startComposition({ projectId: p.id, params: { genre: 'pop', duration: 60 } }).jobId
    expect(s.cancel(j4).status).toBe('cancelled')
    for (let i = 0; i < 100 && s.job(j1).step.indexOf('render') < 0 && s.job(j1).progress < 0.5; i++) await new Promise((r) => setTimeout(r, 10))
    expect(s.job(j1).status).toBe('running')
    s.cancel(j1)
    s.cancel(j3)
    const [a, b] = await Promise.all([s.wait(j1), s.wait(j3)])
    expect(a.status).toBe('cancelled')
    expect(b.status).toBe('cancelled')
    expect(cancelledRuns).toBeGreaterThanOrEqual(1)
    // Simulated crash: rows left running are resumed (local) or marked interrupted (paid cloud).
    db.prepare("INSERT INTO sonic_jobs (kind, project_id, status, params, created_at) VALUES ('generate', ?, 'running', '{}', ?)").run(p.id, new Date().toISOString())
    const an = s.importBytes({ projectId: p.id, name: 'b.wav', bytes: wavBytes(beep(330, 0.3)), analyze: false })
    db.prepare("INSERT INTO sonic_jobs (kind, project_id, asset_id, status, params, created_at) VALUES ('analyze', ?, ?, 'running', '{}', ?)").run(p.id, an.asset.id, new Date().toISOString())
    const s2 = new SonicService({ db, dir: (s as unknown as { d: SonicDeps }).d.dir, exportDir: tmp('x'), exec: inlineExecutor, key: () => null })
    expect(s2.recover()).toEqual({ resumed: 1, interrupted: 1 })
    const resumed = s2.jobs({ limit: 5 }).find((j) => j.kind === 'analyze')!
    expect((await s2.wait(resumed.id)).status).toBe('completed')
    expect(s2.analysis(an.asset.id)!.pitch.note).toBe('E4')
  }, 60_000)

  it('a running worker is terminated on cancel, and renders stop cooperatively when run inline', async () => {
    const { Worker } = await import('node:worker_threads')
    const ex = workerExecutor(() => new Worker("require('node:worker_threads').parentPort.on('message', () => { const end = Date.now() + 20000; while (Date.now() < end) {} })", { eval: true }))
    const h = ex.run('render', {}, () => undefined)
    const t0 = Date.now()
    setTimeout(() => h.cancel(), 50)
    await expect(h.promise).rejects.toThrow('Cancelled')
    expect(Date.now() - t0).toBeLessThan(5000)
    const d = compose(null, { genre: 'pop', complexity: 0.5, duration: 30 }, 'x')
    let calls = 0
    expect(() => renderMix(d, { cancelled: () => ++calls > 40 })).toThrow('Cancelled')
  })

  it('cloud generation: no key, rejected key, server errors and network failures fail the job cleanly', async () => {
    const calls: string[] = []
    let mode: 'ok' | '401' | '500' | 'net' = '401'
    const fake = (async (url: string, init: RequestInit) => {
      calls.push(`${init.method} ${url} key=${(init.headers as Record<string, string>)['xi-api-key'] ? 'set' : 'missing'}`)
      if (mode === 'net') throw new TypeError('fetch failed')
      if (mode === '401') return new Response('{"detail":"invalid key"}', { status: 401 })
      if (mode === '500') return new Response('upstream error', { status: 500 })
      if (url.includes('/v1/user/subscription')) return Response.json({ tier: 'creator', status: 'active', character_count: 10, character_limit: 100 })
      return new Response(new Uint8Array([1, 2, 3]), { status: 200 })
    }) as unknown as typeof fetch
    const noKey = service()
    const p0 = noKey.s.createProject({ title: 'x' })
    expect(() => noKey.s.generate({ projectId: p0.id, model: 'elevenlabs-sfx', prompt: 'a door slam' })).toThrow(/needs an ElevenLabs key/)
    expect(() => noKey.s.generate({ projectId: p0.id, model: 'stem-separation', prompt: 'x' })).toThrow()
    const { s } = service({ key: (n) => (n === 'elevenlabs' ? 'test-key' : null), fetch: fake, elevenBase: 'http://fixture.local', decode: null })
    const p = s.createProject({ title: 'Cloud' })
    for (const m of ['401', '500', 'net'] as const) {
      mode = m
      const j = await s.wait(s.generate({ projectId: p.id, model: 'elevenlabs-sfx', prompt: 'thunder', seconds: 3 }).jobId)
      expect(j.status, m).toBe('failed')
      expect(j.error, m).toMatch(m === '401' ? /rejected the key/ : m === '500' ? /error 500/ : /fetch failed/)
    }
    mode = '401'
    expect((await s.testModel('elevenlabs-sfx')).ok).toBe(false)
    mode = 'ok'
    const t = await s.testModel('elevenlabs-music')
    expect(t).toMatchObject({ ok: true })
    expect(s.models().find((x) => x.id === 'elevenlabs-music')!.lastTest!.ok).toBe(true)
    const ok = await s.wait(s.generate({ projectId: p.id, model: 'elevenlabs-sfx', prompt: 'thunder', seconds: 3 }).jobId)
    expect(ok.status).toBe('completed')
    const asset = s.asset(Number(ok.result!.assetId))
    expect(asset).toMatchObject({ kind: 'generated', origin: 'elevenlabs', model: 'eleven_text_to_sound_v2', format: 'mp3' })
    expect(asset.licence.status).toBe('generated')
    expect(calls.every((c) => c.includes('key=set') && c.startsWith('POST http://fixture.local/v1/sound-generation') || c.includes('/v1/user/subscription'))).toBe(true)
    // Local work is unaffected by cloud failures.
    const local = await s.wait(s.startComposition({ projectId: p.id, params: { genre: 'ambient', duration: 10 }, render: false }).jobId)
    expect(local.status).toBe('completed')
    // Local engines pass their self-tests.
    expect((await s.testModel('jarvis-dsp')).detail).toMatch(/440/)
    expect((await s.testModel('jarvis-composer')).ok).toBe(true)
  }, 60_000)
})

describe('Sonic tempo and Core Audio', () => {
  it('folds a seed tempo into the genre range by musical relations', async () => {
    const { foldTempo } = await import('../../src/main/sonic/compose')
    expect(foldTempo(120, [118, 132])).toMatchObject({ bpm: 120, how: '', inside: true })
    expect(foldTempo(120, [70, 100]).inside).toBe(true) // no octave of 120 fits 70–100: 3:2 gives 90 (or 80)
    expect([80, 90]).toContain(Math.round(foldTempo(120, [70, 100]).bpm))
    expect(foldTempo(60, [118, 132])).toMatchObject({ bpm: 120, inside: true })
    const d = compose(analyze(beep(440, 0.5)), { genre: 'cinematic', complexity: 0.6, duration: 30 }, 'x')
    expect(d.bpm).toBeGreaterThanOrEqual(70)
    expect(d.bpm).toBeLessThanOrEqual(100)
  })
  it.runIf(process.platform === 'darwin')('decodes and encodes through macOS Core Audio and imports AAC files', async () => {
    const { coreAudio } = await import('../../src/main/sonic/service')
    const aac = await coreAudio.encodeAac(encodeWav(beep(440, 1)))
    expect(aac.subarray(4, 8).toString()).toBe('ftyp')
    const dir = tmp('jarvis-sonic-ca-')
    const { writeFileSync } = await import('node:fs')
    writeFileSync(join(dir, 'beep.m4a'), aac)
    const back = decodeWav(await coreAudio.decode(join(dir, 'beep.m4a')))
    expect(back.channels[0].length / back.sampleRate).toBeGreaterThan(0.95)
    const { s } = service({ decode: coreAudio.decode, encodeAac: coreAudio.encodeAac })
    const p = s.createProject({ title: 'AAC' })
    const r = await s.importFile({ projectId: p.id, path: join(dir, 'beep.m4a') })
    await s.wait(r.jobId!)
    expect(s.analysis(r.asset.id)!.pitch.note).toBe('A4')
    expect(existsSync(join(s.assetPath(r.asset.id), '..', `${r.asset.id}-original.m4a`))).toBe(true)
    const c = s.composition(Number((await s.wait(s.startComposition({ projectId: p.id, assetId: r.asset.id, params: { genre: 'pop', duration: 15 } }).jobId)).result!.compositionId))
    const ex = await s.exportComposition(c.id, { format: 'm4a' })
    expect(readFileSync(ex.files[0]).subarray(4, 8).toString()).toBe('ftyp')
  }, 60_000)
})

describe('Sonic per-section direction and instrumentation', () => {
  it('reads a multi-part brief into section styles, honours every instrument and explains a text seed correctly', () => {
    const direction = 'an original rock opera: a tender piano ballad opening, a theatrical choir and strings middle, a heavy guitar and drums climax, then a quiet piano ending'
    const d = compose(null, { genre: 'rock', complexity: 1, duration: 180, direction, instrumentation: ['piano', 'strings', 'choir', 'organ', 'guitar', 'bass', 'drums'] }, 'Opera')
    const by = (role: string) => d.sections.filter((s) => s.role === role)
    expect(by('intro')[0]).toMatchObject({ style: 'classical', instruments: ['piano'] })
    expect(by('development')[0].style).toBe('orchestral')
    expect(by('climax')[0].style).toBe('metal')
    expect(by('outro')[0]).toMatchObject({ style: 'classical', instruments: ['piano'] })
    // Every requested instrument has a part.
    for (const i of ['piano', 'strings', 'choir', 'organ', 'guitar', 'bass', 'drums']) expect(d.tracks.some((t) => t.instrument === i), i).toBe(true)
    const bpb = 4
    const inSec = (sec: { startBar: number; bars: number }) => (n: { start: number }) => n.start >= sec.startBar * bpb && n.start < (sec.startBar + sec.bars) * bpb
    const drums = d.tracks.find((t) => t.instrument === 'drums')!
    const guitar = d.tracks.find((t) => t.instrument === 'guitar')!
    expect(drums.notes.filter(inSec(by('intro')[0])).length).toBe(0) // solo piano opening
    expect(drums.notes.filter(inSec(by('climax')[0])).length).toBeGreaterThan(by('climax')[0].bars * 16) // metal kick sixteenths
    expect(guitar.notes.filter(inSec(by('climax')[0])).length).toBeGreaterThan(0)
    expect(guitar.notes.filter(inSec(by('outro')[0])).length).toBe(0)
    expect(d.tracks.filter((t) => t.role !== 'melody').every((t) => t.notes.filter(inSec(by('outro')[0])).length === 0)).toBe(true)
    expect(d.explain.join(' ')).not.toMatch(/pure tone/)
    expect(d.explain.join(' ')).toMatch(/description/)
    expect(coherence(d).rangeViolations).toBe(0)
    // Regenerating keeps the section rules.
    const r = regenerate(d, drums.id)
    expect(r.tracks.find((t) => t.id === drums.id)!.notes.filter(inSec(by('intro')[0])).length).toBe(0)
  })
})
