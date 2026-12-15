// SONIC INTELLIGENCE as a module: the sonic.* handlers (validated), the worker-backed job queue, start-up
// recovery, and the Sonic Engineer's seven agents as they appear in the app. Nothing here publishes audio
// or spends money on its own: cloud generation runs only when the user starts it (and confirms the cost).
import { z } from 'zod'
import { GENRES, INSTRUMENTS, SCALES } from '@shared/sonicTheory'
import type { AppModule } from '../modules/types'
import { fileResponse } from '../hockey/assets'
import type { LabKind } from './ops'
import { SonicService, type Edit, type SonicDeps } from './service'

export interface SonicHost extends SonicDeps {
  locked: () => boolean
  /** Choose an audio/MIDI file with the native open dialog. */
  pickFile?: () => Promise<string | null>
  /** Choose an export folder with the native dialog. */
  pickFolder?: () => Promise<string | null>
  /** Show a file in Finder. */
  reveal?: (path: string) => void
}

const id = z.number().int().positive()
const licence = z.object({ status: z.enum(['own', 'licensed', 'public-domain', 'unknown', 'generated']), holder: z.string().max(200), terms: z.string().max(1000), notes: z.string().max(1000).optional() })
const genreId = z.enum(GENRES.map((g) => g.id) as [string, ...string[]])
const instrumentId = z.enum(INSTRUMENTS.map((i) => i.id) as [string, ...string[]])
const key = z.object({ tonic: z.number().int().min(0).max(11), mode: z.enum(Object.keys(SCALES) as [string, ...string[]]) })
const params = z
  .object({
    genre: genreId.optional(),
    complexity: z.number().min(0).max(1).optional(),
    duration: z.number().min(8).max(600).optional(),
    instrumentation: z.array(instrumentId).max(12).optional(),
    direction: z.string().max(2000).optional(),
    bpm: z.number().min(30).max(240).nullable().optional(),
    key: key.nullable().optional(),
    seed: z.number().int().min(0).max(2 ** 31).optional()
  })
  .strict()
const note = z.object({ pitch: z.number().int().min(0).max(127), start: z.number().min(0).max(100_000), duration: z.number().min(0.01).max(1000), velocity: z.number().int().min(1).max(127) })
const mix = z
  .object({
    gainDb: z.number().min(-60).max(12),
    pan: z.number().min(-1).max(1),
    mute: z.boolean(),
    solo: z.boolean(),
    eq: z.object({ low: z.number().min(-18).max(18), mid: z.number().min(-18).max(18), high: z.number().min(-18).max(18) }).partial(),
    comp: z.object({ threshold: z.number().min(-60).max(0), ratio: z.number().min(1).max(20) }).partial(),
    reverb: z.number().min(0).max(1),
    delay: z.number().min(0).max(1),
    automation: z.array(z.object({ beat: z.number().min(0).max(100_000), db: z.number().min(-60).max(12) })).max(500)
  })
  .partial()
const role = z.enum(['melody', 'counter', 'harmony', 'pad', 'bass', 'drums', 'source', 'texture', 'arp'])
const trackId = z.string().regex(/^t\d{1,4}$/)
const sectionId = z.string().regex(/^s\d{1,4}$/)
const edit = z.discriminatedUnion('type', [
  z.object({ type: z.literal('mix'), trackId, mix }),
  z.object({ type: z.literal('notes'), trackId, notes: z.array(note).max(20_000) }),
  z.object({ type: z.literal('instrument'), trackId, instrument: instrumentId }),
  z.object({ type: z.literal('renameTrack'), trackId, name: z.string().min(1).max(80) }),
  z.object({ type: z.literal('removeTrack'), trackId }),
  z.object({ type: z.literal('addTrack'), role, instrument: instrumentId }),
  z.object({ type: z.literal('master'), master: z.object({ targetLufs: z.number().min(-30).max(-6), ceilingDb: z.number().min(-6).max(0), glue: z.number().min(0).max(1) }).partial() }),
  z.object({ type: z.literal('tempo'), bpm: z.number().min(30).max(240) }),
  z.object({ type: z.literal('transpose'), semitones: z.number().int().min(-12).max(12) }),
  z.object({ type: z.literal('regenerate'), trackId, sectionId: sectionId.nullable().optional() }),
  z.object({ type: z.literal('regenerateSection'), sectionId }),
  z.object({ type: z.literal('recompose'), params: params.partial() }),
  z.object({ type: z.literal('title'), title: z.string().min(1).max(120) })
])
const LAB: LabKind[] = ['fft-roundtrip', 'stft-roundtrip', 'phase-scramble', 'additive-resynthesis', 'filter', 'convolve-room', 'resample', 'time-stretch', 'pitch-shift', 'synth']

/** The Sonic Engineer's team as shown in the app (the same agents are seeded into the Agent Workforce). */
export const SONIC_AGENTS = [
  { id: 'audio-analyst', name: 'Audio Analyst', does: 'Measures the sound: level, pitch, spectrum, envelope, onsets, tempo, key; labels its type from measured features.' },
  { id: 'music-theorist', name: 'Music Theorist', does: 'Interprets the measurements musically: tonic, mode, tempo, form and progressions for the genre.' },
  { id: 'composer', name: 'Composer', does: 'Builds the motif from the sound (or your melody), develops it, writes melody and counter-melody.' },
  { id: 'arranger', name: 'Arranger', does: 'Chooses the instruments and parts for each section: harmony, pad, bass, drums, your sound as sampler/texture.' },
  { id: 'sound-designer', name: 'Sound Designer', does: 'Builds every instrument from synthesis (additive, subtractive, FM, wavetable, granular, physical models).' },
  { id: 'audio-engineer', name: 'Audio Engineer', does: 'Mixes (EQ, compression, pan, reverb, delay, automation) and masters to a loudness target with a true-peak limit.' },
  { id: 'quality-evaluator', name: 'Quality Evaluator', does: 'Checks the result: notes in key and range, voice-leading errors, clipping, loudness and true peak.' }
]

export function createSonicModule(h: SonicHost) {
  const s = new SonicService(h)
  const exported = new Set<string>()
  const guard = <T>(f: () => T): T => {
    if (h.locked()) throw new Error('Sign in to use Sonic Intelligence.')
    return f()
  }
  const handlers = () => ({
    'sonic.overview': () => guard(() => ({ ...s.overview(), agents: SONIC_AGENTS })),
    'sonic.projects': () => guard(() => s.projects()),
    'sonic.project': (pid: number) => guard(() => s.project(id.parse(pid))),
    'sonic.createProject': (o: unknown) => guard(() => s.createProject(z.object({ title: z.string().min(1).max(120), description: z.string().max(2000).optional(), tags: z.array(z.string().max(40)).max(12).optional() }).parse(o))),
    'sonic.updateProject': (pid: number, o: unknown) => guard(() => s.updateProject(id.parse(pid), z.object({ title: z.string().min(1).max(120).optional(), description: z.string().max(2000).optional(), tags: z.array(z.string().max(40)).max(12).optional() }).parse(o))),
    'sonic.deleteProject': (pid: number) => guard(() => s.deleteProject(id.parse(pid))),
    'sonic.import': (o: unknown) =>
      guard(() => {
        const v = z.object({ projectId: id, name: z.string().min(1).max(200), bytes: z.instanceof(Uint8Array), wav: z.instanceof(Uint8Array).nullable().optional(), kind: z.enum(['upload', 'recording']).optional(), licence: licence.nullable().optional() }).parse(o)
        return s.importBytes(v)
      }),
    'sonic.importFile': async (pid: number, l?: unknown) => {
      guard(() => null)
      const p = await h.pickFile?.()
      if (!p) return null
      return s.importFile({ projectId: id.parse(pid), path: p, licence: l ? licence.parse(l) : null })
    },
    'sonic.asset': (aid: number) => guard(() => ({ asset: s.asset(id.parse(aid)), analysis: s.analysis(id.parse(aid)) })),
    'sonic.analyze': (aid: number) => guard(() => s.reanalyze(id.parse(aid))),
    'sonic.setLicence': (aid: number, l: unknown) => guard(() => s.setLicence(id.parse(aid), licence.parse(l))),
    'sonic.deleteAsset': (aid: number) => guard(() => s.deleteAsset(id.parse(aid))),
    'sonic.compose': (o: unknown) => guard(() => s.startComposition(z.object({ projectId: id, assetId: id.nullable().optional(), direction: z.string().max(2000).nullable().optional(), title: z.string().max(120).nullable().optional(), params: params.optional(), render: z.boolean().optional() }).parse(o))),
    'sonic.composition': (cid: number) => guard(() => s.composition(id.parse(cid))),
    'sonic.compositions': (o?: unknown) => guard(() => s.compositions(z.object({ projectId: id.optional(), limit: z.number().int().min(1).max(200).optional() }).parse(o ?? {}))),
    'sonic.edit': (cid: number, e: unknown) => guard(() => s.edit(id.parse(cid), edit.parse(e) as Edit)),
    'sonic.undo': (cid: number) => guard(() => s.undo(id.parse(cid))),
    'sonic.redo': (cid: number) => guard(() => s.redo(id.parse(cid))),
    'sonic.revisions': (cid: number) => guard(() => s.revisions(id.parse(cid))),
    'sonic.restore': (cid: number, n: number) => guard(() => s.restore(id.parse(cid), z.number().int().min(1).parse(n))),
    'sonic.saveVersion': (cid: number, label: string) => guard(() => s.saveVersion(id.parse(cid), z.string().min(1).max(80).parse(label))),
    'sonic.render': (cid: number, sec?: string | null) => guard(() => s.render(id.parse(cid), { sectionId: sec ? sectionId.parse(sec) : null })),
    'sonic.compare': (cid: number) => guard(() => s.compare(id.parse(cid))),
    'sonic.saveMidi': (cid: number) => guard(() => s.saveMidiAsset(id.parse(cid))),
    'sonic.export': async (cid: number, format: string, choose?: boolean) => {
      guard(() => null)
      const f = z.enum(['wav', 'wav24', 'midi', 'm4a', 'mp3', 'stems']).parse(format)
      const dir = choose ? await h.pickFolder?.() : null
      if (choose && !dir) return null
      const r = await s.exportComposition(id.parse(cid), { format: f, dir })
      for (const x of r.files) exported.add(x)
      return r
    },
    'sonic.reveal': (path: string) =>
      guard(() => {
        // Only files this session exported can be shown in Finder.
        if (!exported.has(path)) throw new Error('Not an export from this session.')
        h.reveal?.(path)
        return true
      }),
    'sonic.jobs': (o?: unknown) => guard(() => s.jobs(z.object({ projectId: id.optional(), open: z.boolean().optional(), limit: z.number().int().min(1).max(200).optional() }).parse(o ?? {}))),
    'sonic.job': (jid: number) => guard(() => s.job(id.parse(jid))),
    'sonic.cancel': (jid: number) => guard(() => s.cancel(id.parse(jid))),
    'sonic.experiment': (aid: number, kind: string, p?: unknown) => guard(() => s.experiment(id.parse(aid), z.enum(LAB as [LabKind, ...LabKind[]]).parse(kind), z.record(z.string().max(20), z.union([z.number().finite(), z.string().max(40)])).parse(p ?? {}))),
    'sonic.models': () => guard(() => s.models()),
    'sonic.testModel': (mid: string) => guard(() => s.testModel(z.string().max(60).parse(mid))),
    'sonic.setModelEnabled': (mid: string, on: boolean) => guard(() => s.setModelEnabled(z.string().max(60).parse(mid), !!on)),
    'sonic.generate': (o: unknown) => guard(() => s.generate(z.object({ projectId: id, model: z.string().max(60), prompt: z.string().min(3).max(2000), seconds: z.number().min(0.5).max(600).nullable().optional(), loop: z.boolean().optional(), confirmed: z.literal(true) }).parse(o))),
    'sonic.find': (q: string) => guard(() => s.find(z.string().min(1).max(300).parse(q))),
    'sonic.theory': () => ({ genres: GENRES, instruments: INSTRUMENTS, scales: Object.keys(SCALES), lab: LAB })
  })
  const module: AppModule & { sonic: SonicService; serve: (req: Request) => Promise<Response> } = {
    id: 'sonic',
    sonic: s,
    handlers,
    runners: {},
    serve: async (req) => {
      if (h.locked()) return new Response('Locked', { status: 403 })
      const f = s.fileFor(new URL(req.url).pathname)
      return f ? fileResponse(f.path, { 'Content-Type': f.type, 'Cache-Control': 'no-store', 'Accept-Ranges': 'bytes' }, req) : new Response('Not found', { status: 404 })
    },
    afterStart: () => {
      try {
        const r = s.recover()
        if (r.resumed || r.interrupted) h.log?.(`sonic: ${r.resumed} job(s) resumed, ${r.interrupted} interrupted`)
      } catch (e) {
        h.log?.('sonic recovery failed', e)
      }
    }
    // No stop(): worker threads end with the app, and jobs left running are resumed by recover() next start.
  }
  return module
}
export type SonicModule = ReturnType<typeof createSonicModule>
