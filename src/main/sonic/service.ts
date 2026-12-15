// SONIC INTELLIGENCE — the service: projects, audio assets (files in JARVIS's private asset folder,
// owner-only; rows hold metadata, hashes and licensing), analyses, compositions with every revision
// (autosaved; undo/redo; named versions), a recoverable job queue (analysis, composition, render,
// laboratory, cloud generation) whose jobs can be cancelled, the model registry, export, and search for
// conversational retrieval. Heavy work runs in a worker thread so the app stays responsive.
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, extname, join } from 'node:path'
import type { Worker } from 'node:worker_threads'
import type Database from 'better-sqlite3'
import { beatsPerBar, GENRES, genre as genreOf, instrument, INSTRUMENTS, keyName, snapToScale } from '@shared/sonicTheory'
import type { Analysis } from './analysis'
import { compose, coherence, copyrightConcern, docSeconds, fromMidi, regenerate, toMidiSong, type CompositionDoc, type CompositionParams, type Mix, type Role, type Track } from './compose'
import { decodeWav, encodeWav, type Audio } from './dsp'
import { readMidi, writeMidi, type Note } from './midi'
import type { MixReport } from './mixer'
import { runOp, type LabKind, type LabResult, type OpName, type RenderResult } from './ops'
import { SONIC_MODELS, type ModelEntry } from './models'

// ---------------------------------------------------------------- execution (worker or inline)
export interface Handle {
  promise: Promise<unknown>
  cancel: () => void
}
export interface Executor {
  run(op: OpName, payload: unknown, progress: (p: number, step: string) => void): Handle
}
/** Inline execution (tests): cancellation is cooperative (renders check between notes and tracks). */
export const inlineExecutor: Executor = {
  run(op, payload, progress) {
    let cancelled = false
    const promise = new Promise<unknown>((ok, fail) =>
      setImmediate(() => {
        try {
          if (cancelled) throw new Error('Cancelled')
          ok(runOp(op, payload, progress, () => cancelled))
        } catch (e) {
          fail(e)
        }
      })
    )
    return { promise, cancel: () => (cancelled = true) }
  }
}
/** One worker per job; cancelling terminates it immediately (no cooperation needed from the maths). */
export function workerExecutor(factory: () => Worker): Executor {
  return {
    run(op, payload, progress) {
      const w = factory()
      let done = false
      let cancel = () => undefined as void
      const promise = new Promise<unknown>((ok, fail) => {
        const finish = (f: () => void) => {
          if (done) return
          done = true
          f()
          void w.terminate()
        }
        w.on('message', (m: { progress?: number; step?: string; result?: unknown; error?: string }) => {
          if (m.progress !== undefined) progress(m.progress, m.step ?? '')
          else if (m.error !== undefined) finish(() => fail(new Error(m.error)))
          else finish(() => ok(m.result))
        })
        w.on('error', (e) => finish(() => fail(e)))
        w.on('exit', (code) => finish(() => fail(new Error(code === 1 ? 'Cancelled' : `The audio worker stopped (exit ${code}).`))))
        cancel = () => finish(() => fail(new Error('Cancelled')))
        w.postMessage({ op, payload })
      })
      return { promise, cancel: () => cancel() }
    }
  }
}

// ---------------------------------------------------------------- types
export type Licence = { status: 'own' | 'licensed' | 'public-domain' | 'unknown' | 'generated'; holder: string; terms: string; notes?: string }
export interface Project {
  id: number
  title: string
  description: string
  tags: string[]
  status: string
  createdAt: string
  updatedAt: string
}
export interface Asset {
  id: number
  projectId: number
  kind: 'upload' | 'recording' | 'render' | 'preview' | 'stem' | 'midi' | 'generated' | 'lab' | 'export'
  name: string
  format: string
  bytes: number
  sha256: string
  duration: number | null
  sampleRate: number | null
  channels: number | null
  origin: string
  model: string | null
  prompt: string | null
  licence: Licence
  derivedFrom: number[]
  compositionId: number | null
  meta: Record<string, unknown>
  createdAt: string
  url: string
}
export interface CompositionRow {
  id: number
  projectId: number
  title: string
  genre: string
  seedAssetId: number | null
  seedKind: string
  doc: CompositionDoc
  revision: number
  revisions: number
  renderAssetId: number | null
  renderRevision: number | null
  renderReport: (MixReport & { visual?: unknown; analysis?: unknown }) | null
  pipeline: PipelineStep[]
  licence: { status: string; notes: string[] }
  createdAt: string
  updatedAt: string
}
export interface PipelineStep {
  agent: string
  stage: string
  detail: string
  at: string
}
export interface SonicJob {
  id: number
  kind: 'analyze' | 'compose' | 'render' | 'lab' | 'generate' | 'preview'
  projectId: number | null
  compositionId: number | null
  assetId: number | null
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted'
  progress: number
  step: string
  params: Record<string, unknown>
  result: Record<string, unknown> | null
  error: string | null
  createdAt: string
  startedAt: string | null
  finishedAt: string | null
}
export type Edit =
  | { type: 'mix'; trackId: string; mix: Partial<Mix> }
  | { type: 'notes'; trackId: string; notes: Note[] }
  | { type: 'instrument'; trackId: string; instrument: string }
  | { type: 'renameTrack'; trackId: string; name: string }
  | { type: 'removeTrack'; trackId: string }
  | { type: 'addTrack'; role: Role; instrument: string }
  | { type: 'master'; master: Partial<CompositionDoc['master']> }
  | { type: 'tempo'; bpm: number }
  | { type: 'transpose'; semitones: number }
  | { type: 'regenerate'; trackId: string; sectionId?: string | null }
  | { type: 'regenerateSection'; sectionId: string }
  | { type: 'recompose'; params: Partial<CompositionParams> }
  | { type: 'title'; title: string }

export interface SonicDeps {
  db: Database.Database
  dir: string
  exec: Executor
  now?: () => Date
  changed?: () => void
  log?: (m: string, e?: unknown) => void
  /** Keychain-backed keys by name (ElevenLabs). Values never leave the main process. */
  key: (name: string) => string | null
  /** Decode MP3/AAC/M4A/FLAC/AIFF/CAF to WAV (macOS Core Audio `afconvert`); null off macOS. */
  decode?: ((file: string) => Promise<Buffer>) | null
  /** Encode WAV to AAC in an .m4a container (Core Audio). */
  encodeAac?: ((wav: Buffer) => Promise<Buffer>) | null
  /** Where exports go when no folder is given. */
  exportDir: string
  /** ElevenLabs base URL (tests point it at a local fixture). */
  elevenBase?: string
  fetch?: typeof fetch
  ai?: { ready: () => boolean; complete: (p: { system: string; prompt: string; maxTokens?: number }) => Promise<string>; label: () => string }
}

type Row = Record<string, unknown>
const J = <T>(v: unknown, d: T): T => {
  try {
    return typeof v === 'string' ? (JSON.parse(v) as T) : d
  } catch {
    return d
  }
}
export const AUDIO_EXT = ['.wav', '.wave', '.mp3', '.flac', '.ogg', '.oga', '.opus', '.aac', '.m4a', '.aif', '.aiff', '.caf', '.webm']
const MIDI_EXT = ['.mid', '.midi']
const MAX_BYTES = 500 * 1024 * 1024
const MAX_SECONDS = 15 * 60
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'audio'
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex')
const run = (cmd: string, args: string[]) => new Promise<void>((ok, fail) => execFile(cmd, args, { timeout: 120_000 }, (e, _o, err) => (e ? fail(new Error(String(err || e.message).slice(0, 300))) : ok())))

/** macOS Core Audio conversion (built into macOS; MP3/AAC/ALAC/FLAC/AIFF/CAF in, WAV or AAC out). */
export const coreAudio = {
  decode: async (file: string): Promise<Buffer> => {
    const d = mkdtempSync(join(tmpdir(), 'jarvis-sonic-'))
    try {
      const out = join(d, 'out.wav')
      await run('/usr/bin/afconvert', ['-f', 'WAVE', '-d', 'LEF32', file, out])
      return readFileSync(out)
    } finally {
      rmSync(d, { recursive: true, force: true })
    }
  },
  encodeAac: async (wav: Buffer): Promise<Buffer> => {
    const d = mkdtempSync(join(tmpdir(), 'jarvis-sonic-'))
    try {
      writeFileSync(join(d, 'in.wav'), wav)
      await run('/usr/bin/afconvert', ['-f', 'm4af', '-d', 'aac', '-b', '256000', join(d, 'in.wav'), join(d, 'out.m4a')])
      return readFileSync(join(d, 'out.m4a'))
    } finally {
      rmSync(d, { recursive: true, force: true })
    }
  }
}

const AGENTS = {
  analyst: 'Audio Analyst',
  theorist: 'Music Theorist',
  composer: 'Composer',
  arranger: 'Arranger',
  designer: 'Sound Designer',
  engineer: 'Audio Engineer',
  evaluator: 'Quality Evaluator'
}

export class SonicService {
  private queue: number[] = []
  private running = new Map<number, Handle>()
  private waiters = new Map<number, ((j: SonicJob) => void)[]>()
  private concurrency = 2
  constructor(private d: SonicDeps) {
    mkdirSync(d.dir, { recursive: true })
  }
  private get db() {
    return this.d.db
  }
  private iso() {
    return (this.d.now?.() ?? new Date()).toISOString()
  }
  private changed() {
    this.d.changed?.()
  }

  // ---------------------------------------------------------------- projects
  projects(): (Project & { assets: number; compositions: number; lastComposition: string | null })[] {
    return (this.db.prepare("SELECT p.*, (SELECT count(*) FROM sonic_assets a WHERE a.project_id = p.id AND a.kind NOT IN ('preview')) AS assets, (SELECT count(*) FROM sonic_compositions c WHERE c.project_id = p.id) AS compositions, (SELECT title FROM sonic_compositions c WHERE c.project_id = p.id ORDER BY updated_at DESC LIMIT 1) AS last_c FROM sonic_projects p WHERE p.status = 'active' ORDER BY p.updated_at DESC").all() as Row[]).map((r) => ({ ...this.projectRow(r), assets: Number(r.assets), compositions: Number(r.compositions), lastComposition: (r.last_c as string) ?? null }))
  }
  private projectRow(r: Row): Project {
    return { id: Number(r.id), title: String(r.title), description: String(r.description), tags: J<string[]>(r.tags, []), status: String(r.status), createdAt: String(r.created_at), updatedAt: String(r.updated_at) }
  }
  project(id: number): { project: Project; assets: Asset[]; compositions: Omit<CompositionRow, 'doc'>[]; jobs: SonicJob[] } {
    const r = this.db.prepare('SELECT * FROM sonic_projects WHERE id = ?').get(id) as Row | undefined
    if (!r) throw new Error('No such project.')
    return {
      project: this.projectRow(r),
      assets: (this.db.prepare("SELECT * FROM sonic_assets WHERE project_id = ? AND kind != 'preview' ORDER BY created_at DESC, id DESC").all(id) as Row[]).map((x) => this.assetRow(x)),
      compositions: (this.db.prepare('SELECT * FROM sonic_compositions WHERE project_id = ? ORDER BY updated_at DESC').all(id) as Row[]).map((x) => {
        const { doc: _d, ...rest } = this.compRow(x)
        return rest
      }),
      jobs: this.jobs({ projectId: id, limit: 20 })
    }
  }
  createProject(o: { title: string; description?: string; tags?: string[] }): Project {
    const at = this.iso()
    const id = Number(this.db.prepare('INSERT INTO sonic_projects (title, description, tags, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(o.title.trim(), o.description?.trim() ?? '', JSON.stringify(o.tags ?? []), at, at).lastInsertRowid)
    this.index('project', id, o.title, `${o.description ?? ''} ${(o.tags ?? []).join(' ')}`)
    this.changed()
    return this.project(id).project
  }
  updateProject(id: number, o: { title?: string; description?: string; tags?: string[] }): Project {
    const p = this.project(id).project
    this.db.prepare('UPDATE sonic_projects SET title = ?, description = ?, tags = ?, updated_at = ? WHERE id = ?').run(o.title?.trim() || p.title, o.description ?? p.description, JSON.stringify(o.tags ?? p.tags), this.iso(), id)
    const n = this.project(id).project
    this.index('project', id, n.title, `${n.description} ${n.tags.join(' ')}`)
    this.changed()
    return n
  }
  /** Delete a project with its files (the UI confirms first). Running jobs for it are cancelled. */
  deleteProject(id: number): { deleted: boolean } {
    for (const j of this.jobs({ projectId: id, limit: 500 }).filter((x) => x.status === 'queued' || x.status === 'running')) this.cancel(j.id)
    const assets = this.db.prepare('SELECT id FROM sonic_assets WHERE project_id = ?').all(id) as { id: number }[]
    const comps = this.db.prepare('SELECT id FROM sonic_compositions WHERE project_id = ?').all(id) as { id: number }[]
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM sonic_projects WHERE id = ?').run(id)
      this.db.prepare("DELETE FROM sonic_fts WHERE (kind = 'project' AND ref = ?)").run(String(id))
      for (const a of assets) this.db.prepare("DELETE FROM sonic_fts WHERE kind = 'asset' AND ref = ?").run(String(a.id))
      for (const c of comps) this.db.prepare("DELETE FROM sonic_fts WHERE kind = 'composition' AND ref = ?").run(String(c.id))
    })()
    rmSync(join(this.d.dir, 'projects', String(id)), { recursive: true, force: true })
    this.changed()
    return { deleted: true }
  }
  private touch(projectId: number) {
    this.db.prepare('UPDATE sonic_projects SET updated_at = ? WHERE id = ?').run(this.iso(), projectId)
  }

  // ---------------------------------------------------------------- assets
  private folder(projectId: number) {
    const f = join(this.d.dir, 'projects', String(projectId))
    mkdirSync(f, { recursive: true, mode: 0o700 })
    return f
  }
  private assetRow(r: Row): Asset {
    return {
      id: Number(r.id),
      projectId: Number(r.project_id),
      kind: r.kind as Asset['kind'],
      name: String(r.name),
      format: String(r.format),
      bytes: Number(r.bytes),
      sha256: String(r.sha256),
      duration: (r.duration as number) ?? null,
      sampleRate: (r.sample_rate as number) ?? null,
      channels: (r.channels as number) ?? null,
      origin: String(r.origin),
      model: (r.model as string) ?? null,
      prompt: (r.prompt as string) ?? null,
      licence: J<Licence>(r.licence, { status: 'unknown', holder: '', terms: '' }),
      derivedFrom: J<number[]>(r.derived_from, []),
      compositionId: (r.composition_id as number) ?? null,
      meta: J<Record<string, unknown>>(r.meta, {}),
      createdAt: String(r.created_at),
      url: `jarvis-media://sonic/asset/${Number(r.id)}`
    }
  }
  asset(id: number): Asset {
    const r = this.db.prepare('SELECT * FROM sonic_assets WHERE id = ?').get(id) as Row | undefined
    if (!r) throw new Error('No such audio asset.')
    return this.assetRow(r)
  }
  assetPath(id: number): string {
    const r = this.db.prepare('SELECT project_id, file FROM sonic_assets WHERE id = ?').get(id) as { project_id: number; file: string } | undefined
    if (!r) throw new Error('No such audio asset.')
    return join(this.folder(r.project_id), r.file)
  }
  private wavOf(id: number): Buffer {
    const a = this.asset(id)
    if (a.format !== 'wav') throw new Error(`${a.name} is ${a.format.toUpperCase()}, not audio this engine can read.`)
    return readFileSync(this.assetPath(id))
  }
  private store(o: { projectId: number; kind: Asset['kind']; name: string; bytes: Buffer; format: string; original?: { bytes: Buffer; ext: string } | null; origin: string; model?: string | null; prompt?: string | null; licence: Licence; derivedFrom?: number[]; compositionId?: number | null; meta?: Record<string, unknown>; audio?: Audio | null }): Asset {
    if (o.bytes.length > MAX_BYTES) throw new Error('That file is larger than 500 MB.')
    const at = this.iso()
    const hash = sha(o.original?.bytes ?? o.bytes)
    if (o.kind === 'upload' || o.kind === 'recording') {
      const dup = this.db.prepare("SELECT id FROM sonic_assets WHERE project_id = ? AND sha256 = ? AND kind IN ('upload', 'recording')").get(o.projectId, hash) as { id: number } | undefined
      if (dup) return this.asset(dup.id)
    }
    let duration: number | null = null
    let sampleRate: number | null = null
    let channels: number | null = null
    if (o.format === 'wav') {
      const a = o.audio ?? decodeWav(o.bytes)
      duration = a.channels[0].length / a.sampleRate
      sampleRate = a.sampleRate
      channels = a.channels.length
      if (duration > MAX_SECONDS && (o.kind === 'upload' || o.kind === 'recording')) throw new Error('Sonic Intelligence works on sounds up to 15 minutes long.')
    }
    const id = Number(
      this.db
        .prepare('INSERT INTO sonic_assets (project_id, kind, name, file, original_file, format, bytes, sha256, duration, sample_rate, channels, origin, model, prompt, licence, derived_from, composition_id, meta, created_at) VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(o.projectId, o.kind, o.name, 'pending', o.format, o.bytes.length, hash, duration, sampleRate, channels, o.origin, o.model ?? null, o.prompt ?? null, JSON.stringify(o.licence), JSON.stringify(o.derivedFrom ?? []), o.compositionId ?? null, JSON.stringify(o.meta ?? {}), at).lastInsertRowid
    )
    const file = `${id}-${slug(basename(o.name, extname(o.name)))}.${o.format}`
    const dir = this.folder(o.projectId)
    writeFileSync(join(dir, file), o.bytes, { mode: 0o600 })
    let orig: string | null = null
    if (o.original) {
      orig = `${id}-original.${o.original.ext.replace(/^\./, '')}`
      writeFileSync(join(dir, orig), o.original.bytes, { mode: 0o600 })
    }
    this.db.prepare('UPDATE sonic_assets SET file = ?, original_file = ? WHERE id = ?').run(file, orig, id)
    if (o.kind !== 'preview') this.index('asset', id, o.name, `${o.kind} ${o.origin} ${o.prompt ?? ''} ${o.model ?? ''}`)
    this.touch(o.projectId)
    return this.asset(id)
  }

  /** Import bytes from the window (an upload or a recording). Non-WAV audio arrives already decoded to WAV
   *  by the window's audio decoder (`wav`), with the original file kept alongside for provenance. */
  importBytes(o: { projectId: number; name: string; bytes: Uint8Array; wav?: Uint8Array | null; kind?: 'upload' | 'recording'; licence?: Licence | null; analyze?: boolean }): { asset: Asset; jobId: number | null } {
    this.project(o.projectId)
    const ext = extname(o.name).toLowerCase()
    const kind = o.kind ?? 'upload'
    const licence = o.licence ?? (kind === 'recording' ? { status: 'own', holder: 'You', terms: 'Your own recording.' } : { status: 'unknown', holder: '', terms: 'Not stated at upload. Confirm you have the rights before publishing anything made from it.' })
    const bytes = Buffer.from(o.bytes)
    if (MIDI_EXT.includes(ext)) {
      const song = readMidi(bytes)
      const a = this.store({ projectId: o.projectId, kind: 'midi', name: o.name, bytes, format: 'mid', origin: kind === 'recording' ? 'recording' : 'upload', licence, meta: { tracks: song.tracks.length, notes: song.tracks.reduce((s, t) => s + t.notes.length, 0), bpm: song.bpm, meter: song.meter } })
      this.changed()
      return { asset: a, jobId: null }
    }
    let wav: Buffer
    let original: { bytes: Buffer; ext: string } | null = null
    if (ext === '.wav' || ext === '.wave') wav = bytes
    else if (o.wav) {
      wav = Buffer.from(o.wav)
      original = { bytes, ext: ext || '.bin' }
    } else throw new Error(`${ext || 'That'} audio must be decoded first; open it from the Sonic Intelligence window, which decodes MP3, AAC, FLAC, OGG and WebM.`)
    const audio = decodeWav(wav)
    const a = this.store({ projectId: o.projectId, kind, name: o.name, bytes: wav, format: 'wav', original, origin: kind, licence, audio })
    const jobId = o.analyze === false ? null : this.enqueue('analyze', { projectId: o.projectId, assetId: a.id })
    this.changed()
    return { asset: a, jobId }
  }
  /** Import a file on disk (chat tools, the open dialog): WAV and MIDI directly, other formats via Core Audio. */
  async importFile(o: { projectId: number; path: string; licence?: Licence | null; analyze?: boolean }): Promise<{ asset: Asset; jobId: number | null }> {
    const ext = extname(o.path).toLowerCase()
    if (!AUDIO_EXT.includes(ext) && !MIDI_EXT.includes(ext)) throw new Error('Choose a WAV, MP3, FLAC, OGG, AAC/M4A, AIFF or MIDI file.')
    const st = statSync(o.path)
    if (st.size > MAX_BYTES) throw new Error('That file is larger than 500 MB.')
    const bytes = readFileSync(o.path)
    if (ext === '.wav' || ext === '.wave' || MIDI_EXT.includes(ext)) return this.importBytes({ projectId: o.projectId, name: basename(o.path), bytes, licence: o.licence, analyze: o.analyze })
    if (['.ogg', '.oga', '.opus', '.webm'].includes(ext)) throw new Error('Core Audio cannot read Ogg/Opus/WebM files; drop the file into the Sonic Intelligence window instead (its decoder reads them).')
    if (!this.d.decode) throw new Error('Decoding this format needs macOS Core Audio (the JARVIS Mac app).')
    const wav = await this.d.decode(o.path)
    return this.importBytes({ projectId: o.projectId, name: basename(o.path), bytes, wav, licence: o.licence, analyze: o.analyze })
  }
  /** Measure an audio asset again (e.g. after an engine update). */
  reanalyze(assetId: number): { jobId: number } {
    const a = this.asset(assetId)
    if (a.format !== 'wav') throw new Error('Only audio can be analysed (MIDI has no sound until it is rendered).')
    return { jobId: this.enqueue('analyze', { projectId: a.projectId, assetId }) }
  }
  setLicence(assetId: number, licence: Licence): Asset {
    this.db.prepare('UPDATE sonic_assets SET licence = ? WHERE id = ?').run(JSON.stringify(licence), assetId)
    this.changed()
    return this.asset(assetId)
  }
  deleteAsset(id: number): { deleted: boolean } {
    const a = this.asset(id)
    const r = this.db.prepare('SELECT file, original_file FROM sonic_assets WHERE id = ?').get(id) as { file: string; original_file: string | null }
    const dir = this.folder(a.projectId)
    rmSync(join(dir, r.file), { force: true })
    if (r.original_file) rmSync(join(dir, r.original_file), { force: true })
    this.db.prepare('DELETE FROM sonic_assets WHERE id = ?').run(id)
    this.db.prepare("DELETE FROM sonic_fts WHERE kind = 'asset' AND ref = ?").run(String(id))
    this.db.prepare('UPDATE sonic_compositions SET render_asset_id = NULL WHERE render_asset_id = ?').run(id)
    this.changed()
    return { deleted: true }
  }
  /** jarvis-media://sonic/asset/<id> → the file (the protocol handler streams it with ranges). */
  fileFor(pathname: string): { path: string; type: string } | null {
    const m = /^\/asset\/(\d+)$/.exec(pathname)
    if (!m) return null
    try {
      const a = this.asset(Number(m[1]))
      const p = this.assetPath(a.id)
      return existsSync(p) ? { path: p, type: a.format === 'wav' ? 'audio/wav' : a.format === 'mid' ? 'audio/midi' : a.format === 'm4a' ? 'audio/mp4' : a.format === 'mp3' ? 'audio/mpeg' : 'application/octet-stream' } : null
    } catch {
      return null
    }
  }

  // ---------------------------------------------------------------- analyses
  analysis(assetId: number): Analysis | null {
    const r = this.db.prepare('SELECT json FROM sonic_analyses WHERE asset_id = ? ORDER BY id DESC LIMIT 1').get(assetId) as { json: string } | undefined
    return r ? J<Analysis | null>(r.json, null) : null
  }
  private saveAnalysis(assetId: number, a: Analysis) {
    const summary = [a.identity.type, a.pitch.note ? `${a.pitch.note} (${a.pitch.f0!.toFixed(1)} Hz)` : 'unpitched', a.harmony.keyName && a.harmony.keyConfidence >= 0.1 ? a.harmony.keyName : null, a.time.tempo.bpm ? `${Math.round(a.time.tempo.bpm)} BPM` : null, `${a.duration.toFixed(2)} s`, `${a.level.lufs.toFixed(1)} LUFS`].filter(Boolean).join(' · ')
    this.db.prepare('INSERT INTO sonic_analyses (asset_id, summary, json, engine, created_at) VALUES (?, ?, ?, ?, ?)').run(assetId, summary, JSON.stringify(a), 'jarvis-dsp', this.iso())
    const asset = this.asset(assetId)
    this.index('asset', assetId, asset.name, `${asset.kind} ${asset.origin} ${summary} ${a.interpretation.join(' ')}`)
    return summary
  }

  // ---------------------------------------------------------------- compositions
  private compRow(r: Row): CompositionRow {
    const doc = J<CompositionDoc>(r.doc, null as unknown as CompositionDoc)
    const revisions = (this.db.prepare('SELECT max(n) AS n FROM sonic_revisions WHERE composition_id = ?').get(r.id) as { n: number | null }).n ?? 1
    return {
      id: Number(r.id),
      projectId: Number(r.project_id),
      title: String(r.title),
      genre: String(r.genre),
      seedAssetId: (r.seed_asset_id as number) ?? null,
      seedKind: String(r.seed_kind),
      doc,
      revision: Number(r.revision),
      revisions,
      renderAssetId: (r.render_asset_id as number) ?? null,
      renderRevision: (r.render_revision as number) ?? null,
      renderReport: J(r.render_report, null),
      pipeline: J<PipelineStep[]>(r.pipeline, []),
      licence: this.compLicence((r.seed_asset_id as number) ?? null),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at)
    }
  }
  /** Licensing of a composition: original JARVIS composition; any seed material carries its own rights. */
  private compLicence(seedAssetId: number | null): CompositionRow['licence'] {
    const notes = ['The music (melody, harmony, arrangement) is an original composition generated on this Mac by JARVIS’s rule-based composer from your input; no existing work was copied.']
    if (!seedAssetId) return { status: 'clear', notes }
    let seed: Asset
    try {
      seed = this.asset(seedAssetId)
    } catch {
      return { status: 'clear', notes }
    }
    if (seed.licence.status === 'unknown') return { status: 'check', notes: [...notes, `Your seed sound “${seed.name}” plays in the piece (sampler/texture) and its rights were not stated. Confirm you can use it before publishing.`] }
    if (seed.licence.status === 'generated') return { status: 'check', notes: [...notes, `The seed “${seed.name}” was generated by ${seed.model ?? 'a cloud model'}; that provider’s terms apply (${seed.licence.terms}).`] }
    return { status: 'clear', notes: [...notes, `Seed “${seed.name}”: ${seed.licence.status} — ${seed.licence.terms}`] }
  }
  composition(id: number): CompositionRow {
    const r = this.db.prepare('SELECT * FROM sonic_compositions WHERE id = ?').get(id) as Row | undefined
    if (!r) throw new Error('No such composition.')
    return this.compRow(r)
  }
  compositions(o: { projectId?: number; limit?: number } = {}): Omit<CompositionRow, 'doc'>[] {
    const rows = (o.projectId ? this.db.prepare('SELECT * FROM sonic_compositions WHERE project_id = ? ORDER BY updated_at DESC LIMIT ?').all(o.projectId, o.limit ?? 50) : this.db.prepare('SELECT * FROM sonic_compositions ORDER BY updated_at DESC LIMIT ?').all(o.limit ?? 50)) as Row[]
    return rows.map((x) => {
      const { doc: _d, ...rest } = this.compRow(x)
      return rest
    })
  }
  private insertComposition(projectId: number, doc: CompositionDoc, seedAssetId: number | null, seedKind: string, pipeline: PipelineStep[]): number {
    const at = this.iso()
    const id = Number(this.db.prepare('INSERT INTO sonic_compositions (project_id, title, genre, seed_asset_id, seed_kind, doc, revision, pipeline, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)').run(projectId, doc.title, doc.params.genre, seedAssetId, seedKind, JSON.stringify(doc), JSON.stringify(pipeline), at, at).lastInsertRowid)
    this.db.prepare('INSERT INTO sonic_revisions (composition_id, n, doc, note, created_at) VALUES (?, 1, ?, ?, ?)').run(id, JSON.stringify(doc), 'Composed', at)
    this.indexComposition(id, doc)
    this.touch(projectId)
    return id
  }
  private indexComposition(id: number, doc: CompositionDoc) {
    const g = genreOf(doc.params.genre)
    this.index('composition', id, doc.title, `${g.name} ${doc.params.genre} ${keyName(doc.key)} ${doc.bpm} bpm ${doc.params.direction ?? ''} ${doc.tracks.map((t) => `${t.name} ${instrument(t.instrument).name}`).join(' ')} ${doc.seedInfo.note ?? ''} ${doc.seedInfo.from}`)
  }
  /** Save a new revision (autosave on every edit). Anything after the current revision (redo history) is dropped. */
  private commit(id: number, doc: CompositionDoc, note: string): CompositionRow {
    const c = this.composition(id)
    const n = c.revision + 1
    const at = this.iso()
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM sonic_revisions WHERE composition_id = ? AND n >= ? AND label IS NULL').run(id, n)
      // Named versions after the current point survive (renumbered past the new one).
      const kept = this.db.prepare('SELECT n FROM sonic_revisions WHERE composition_id = ? AND n >= ? ORDER BY n').all(id, n) as { n: number }[]
      kept.reverse().forEach((k, i) => this.db.prepare('UPDATE sonic_revisions SET n = ? WHERE composition_id = ? AND n = ?').run(n + 1000 + i, id, k.n))
      this.db.prepare('INSERT INTO sonic_revisions (composition_id, n, doc, note, created_at) VALUES (?, ?, ?, ?, ?)').run(id, n, JSON.stringify(doc), note.slice(0, 200), at)
      this.db.prepare('UPDATE sonic_compositions SET doc = ?, revision = ?, title = ?, genre = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(doc), n, doc.title, doc.params.genre, at, id)
    })()
    this.indexComposition(id, doc)
    this.touch(c.projectId)
    this.changed()
    return this.composition(id)
  }
  revisions(id: number): { n: number; note: string; label: string | null; createdAt: string; current: boolean }[] {
    const cur = this.composition(id).revision
    return (this.db.prepare('SELECT n, note, label, created_at FROM sonic_revisions WHERE composition_id = ? ORDER BY n DESC').all(id) as Row[]).map((r) => ({ n: Number(r.n), note: String(r.note), label: (r.label as string) ?? null, createdAt: String(r.created_at), current: Number(r.n) === cur }))
  }
  private goto(id: number, n: number, note: string): CompositionRow {
    const r = this.db.prepare('SELECT doc FROM sonic_revisions WHERE composition_id = ? AND n = ?').get(id, n) as { doc: string } | undefined
    if (!r) throw new Error(note === 'undo' ? 'Nothing to undo.' : note === 'redo' ? 'Nothing to redo.' : 'No such revision.')
    const doc = JSON.parse(r.doc) as CompositionDoc
    this.db.prepare('UPDATE sonic_compositions SET doc = ?, revision = ?, title = ?, genre = ?, updated_at = ? WHERE id = ?').run(r.doc, n, doc.title, doc.params.genre, this.iso(), id)
    this.changed()
    return this.composition(id)
  }
  undo(id: number): CompositionRow {
    return this.goto(id, this.composition(id).revision - 1, 'undo')
  }
  redo(id: number): CompositionRow {
    return this.goto(id, this.composition(id).revision + 1, 'redo')
  }
  /** Restore an earlier revision as a new revision (history is never rewritten by a restore). */
  restore(id: number, n: number): CompositionRow {
    const r = this.db.prepare('SELECT doc FROM sonic_revisions WHERE composition_id = ? AND n = ?').get(id, n) as { doc: string } | undefined
    if (!r) throw new Error('No such revision.')
    return this.commit(id, JSON.parse(r.doc) as CompositionDoc, `Restored revision ${n}`)
  }
  saveVersion(id: number, label: string): { n: number; label: string } {
    const c = this.composition(id)
    this.db.prepare('UPDATE sonic_revisions SET label = ? WHERE composition_id = ? AND n = ?').run(label.trim().slice(0, 80), id, c.revision)
    this.changed()
    return { n: c.revision, label }
  }

  /** Apply one edit as a new revision. */
  edit(id: number, e: Edit): CompositionRow {
    const c = this.composition(id)
    let doc: CompositionDoc = structuredClone(c.doc)
    const track = (tid: string) => {
      const t = doc.tracks.find((x) => x.id === tid)
      if (!t) throw new Error('No such track.')
      return t
    }
    let note: string
    switch (e.type) {
      case 'mix': {
        const t = track(e.trackId)
        t.mix = { ...t.mix, ...e.mix, eq: { ...t.mix.eq, ...(e.mix.eq ?? {}) }, comp: { ...t.mix.comp, ...(e.mix.comp ?? {}) } }
        note = `Mix: ${t.name} (${Object.keys(e.mix).join(', ')})`
        break
      }
      case 'notes': {
        const t = track(e.trackId)
        t.notes = [...e.notes].sort((a, b) => a.start - b.start)
        note = `Edited notes: ${t.name} (${e.notes.length} notes)`
        break
      }
      case 'instrument': {
        const t = track(e.trackId)
        if (!INSTRUMENTS.some((i) => i.id === e.instrument)) throw new Error('Unknown instrument.')
        const before = instrument(t.instrument).name
        t.instrument = e.instrument
        const ins = instrument(e.instrument)
        if (t.role !== 'drums') t.notes = t.notes.map((n) => {
          let p = n.pitch
          while (p < ins.lo) p += 12
          while (p > ins.hi) p -= 12
          return { ...n, pitch: p }
        })
        t.name = t.name.replace(before, ins.name)
        note = `Instrument: ${before} → ${ins.name}`
        break
      }
      case 'renameTrack':
        track(e.trackId).name = e.name.trim().slice(0, 80)
        note = `Renamed track to ${e.name}`
        break
      case 'removeTrack': {
        const t = track(e.trackId)
        doc.tracks = doc.tracks.filter((x) => x.id !== e.trackId)
        note = `Removed ${t.name}`
        break
      }
      case 'addTrack': {
        if (!INSTRUMENTS.some((i) => i.id === e.instrument)) throw new Error('Unknown instrument.')
        const tid = `t${Math.max(0, ...doc.tracks.map((t) => Number(t.id.slice(1)) || 0)) + 1}`
        const t: Track = { id: tid, name: `${e.role[0].toUpperCase()}${e.role.slice(1)} — ${instrument(e.instrument).name}`, instrument: e.instrument, role: e.role, notes: [], mix: { gainDb: -10, pan: 0, mute: false, solo: false, eq: { low: 0, mid: 0, high: 0 }, comp: { threshold: -24, ratio: 2 }, reverb: 0.25, delay: 0, automation: [] }, seed: (doc.params.seed ?? 1) + doc.tracks.length * 17 }
        doc.tracks.push(t)
        doc = regenerate(doc, tid, null, t.seed)
        note = `Added ${t.name}`
        break
      }
      case 'master':
        doc.master = { ...doc.master, ...e.master }
        note = 'Master settings'
        break
      case 'tempo':
        doc.bpm = Math.round(Math.max(30, Math.min(240, e.bpm)))
        note = `Tempo ${doc.bpm} BPM`
        break
      case 'transpose': {
        const s = Math.round(e.semitones)
        doc.key = { ...doc.key, tonic: (((doc.key.tonic + s) % 12) + 12) % 12 }
        for (const t of doc.tracks) if (t.role !== 'drums') t.notes = t.notes.map((n) => ({ ...n, pitch: n.pitch + s }))
        for (const sec of doc.sections) sec.chords = sec.chords.map((ch) => ({ ...ch, root: (((ch.root + s) % 12) + 12) % 12 }))
        doc.seedInfo = { ...doc.seedInfo, motif: doc.seedInfo.motif.map((m) => m + s) }
        note = `Transposed ${s > 0 ? '+' : ''}${s} → ${keyName(doc.key)}`
        break
      }
      case 'regenerate': {
        const t = track(e.trackId)
        doc = regenerate(doc, e.trackId, e.sectionId ?? null)
        note = `Regenerated ${t.name}${e.sectionId ? ` in ${doc.sections.find((s) => s.id === e.sectionId)?.name}` : ''}`
        break
      }
      case 'regenerateSection': {
        const sec = doc.sections.find((s) => s.id === e.sectionId)
        if (!sec) throw new Error('No such section.')
        for (const t of doc.tracks.filter((x) => x.role !== 'drums')) doc = regenerate(doc, t.id, e.sectionId)
        note = `Regenerated section ${sec.name}`
        break
      }
      case 'recompose': {
        const a = c.seedAssetId ? this.analysis(c.seedAssetId) : null
        const params = { ...doc.params, ...e.params, seed: e.params.seed ?? (doc.params.seed ?? 1) + 7919 }
        if (params.direction) {
          const concern = copyrightConcern(params.direction)
          if (concern) throw new Error(concern)
        }
        doc = compose(a, params, doc.title, doc.seedInfo.from)
        note = `Recomposed (${genreOf(params.genre).name}, complexity ${params.complexity}, ${Math.round(params.duration)} s)`
        break
      }
      case 'title':
        doc.title = e.title.trim().slice(0, 120) || doc.title
        note = `Renamed to ${doc.title}`
        break
    }
    return this.commit(id, doc, note)
  }

  // ---------------------------------------------------------------- jobs
  private jobRow(r: Row): SonicJob {
    return { id: Number(r.id), kind: r.kind as SonicJob['kind'], projectId: (r.project_id as number) ?? null, compositionId: (r.composition_id as number) ?? null, assetId: (r.asset_id as number) ?? null, status: r.status as SonicJob['status'], progress: Number(r.progress), step: String(r.step), params: J(r.params, {}), result: J(r.result, null), error: (r.error as string) ?? null, createdAt: String(r.created_at), startedAt: (r.started_at as string) ?? null, finishedAt: (r.finished_at as string) ?? null }
  }
  job(id: number): SonicJob {
    const r = this.db.prepare('SELECT * FROM sonic_jobs WHERE id = ?').get(id) as Row | undefined
    if (!r) throw new Error('No such job.')
    return this.jobRow(r)
  }
  jobs(o: { projectId?: number; open?: boolean; limit?: number } = {}): SonicJob[] {
    const where: string[] = []
    const args: unknown[] = []
    if (o.projectId) where.push('project_id = ?') && args.push(o.projectId)
    if (o.open) where.push("status IN ('queued', 'running')")
    return (this.db.prepare(`SELECT * FROM sonic_jobs ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ?`).all(...args, o.limit ?? 30) as Row[]).map((r) => this.jobRow(r))
  }
  private enqueue(kind: SonicJob['kind'], p: { projectId?: number | null; compositionId?: number | null; assetId?: number | null; params?: Record<string, unknown> }): number {
    const id = Number(this.db.prepare("INSERT INTO sonic_jobs (kind, project_id, composition_id, asset_id, status, params, created_at, step) VALUES (?, ?, ?, ?, 'queued', ?, ?, 'Queued')").run(kind, p.projectId ?? null, p.compositionId ?? null, p.assetId ?? null, JSON.stringify(p.params ?? {}), this.iso()).lastInsertRowid)
    this.queue.push(id)
    setImmediate(() => this.pump())
    return id
  }
  private setJob(id: number, f: Partial<{ status: SonicJob['status']; progress: number; step: string; result: unknown; error: string | null; started: boolean; finished: boolean }>) {
    const sets: string[] = []
    const args: unknown[] = []
    if (f.status) sets.push('status = ?') && args.push(f.status)
    if (f.progress !== undefined) sets.push('progress = ?') && args.push(Math.max(0, Math.min(1, f.progress)))
    if (f.step !== undefined) sets.push('step = ?') && args.push(f.step.slice(0, 200))
    if (f.result !== undefined) sets.push('result = ?') && args.push(JSON.stringify(f.result))
    if (f.error !== undefined) sets.push('error = ?') && args.push(f.error)
    if (f.started) sets.push('started_at = ?') && args.push(this.iso())
    if (f.finished) sets.push('finished_at = ?') && args.push(this.iso())
    if (sets.length) this.db.prepare(`UPDATE sonic_jobs SET ${sets.join(', ')} WHERE id = ?`).run(...args, id)
  }
  private pump() {
    while (this.running.size < this.concurrency && this.queue.length) {
      const id = this.queue.shift()!
      const j = this.job(id)
      if (j.status !== 'queued') continue
      void this.execute(j)
    }
  }
  /** Wait for a job to finish (chat tools and tests). */
  wait(id: number, timeoutMs = 10 * 60_000): Promise<SonicJob> {
    const j = this.job(id)
    if (['completed', 'failed', 'cancelled', 'interrupted'].includes(j.status)) return Promise.resolve(j)
    return new Promise((ok, fail) => {
      const t = setTimeout(() => fail(new Error('Timed out waiting for the audio job.')), timeoutMs)
      const list = this.waiters.get(id) ?? []
      list.push((x) => {
        clearTimeout(t)
        ok(x)
      })
      this.waiters.set(id, list)
    })
  }
  cancel(id: number): SonicJob {
    const j = this.job(id)
    if (j.status === 'queued') {
      this.queue = this.queue.filter((x) => x !== id)
      this.setJob(id, { status: 'cancelled', step: 'Cancelled before it started', finished: true })
      this.settle(id)
    } else if (j.status === 'running') this.running.get(id)?.cancel()
    this.changed()
    return this.job(id)
  }
  private settle(id: number) {
    const j = this.job(id)
    for (const w of this.waiters.get(id) ?? []) w(j)
    this.waiters.delete(id)
  }
  /** After a restart: local jobs resume; paid cloud generations are not repeated on their own. */
  recover(): { resumed: number; interrupted: number } {
    let resumed = 0
    let interrupted = 0
    for (const j of (this.db.prepare("SELECT * FROM sonic_jobs WHERE status IN ('queued', 'running') ORDER BY id").all() as Row[]).map((r) => this.jobRow(r))) {
      if (j.kind === 'generate') {
        this.setJob(j.id, { status: 'interrupted', step: 'JARVIS closed during a cloud generation; not repeated automatically (it may cost credits). Start it again if you want it.', finished: true })
        interrupted++
      } else {
        this.setJob(j.id, { status: 'queued', progress: 0, step: 'Resumed after restart' })
        this.queue.push(j.id)
        resumed++
      }
    }
    setImmediate(() => this.pump())
    return { resumed, interrupted }
  }
  private async execute(j: SonicJob) {
    let handle: Handle | null = null
    let cancelled = false
    const placeholder: Handle = { promise: Promise.resolve(), cancel: () => ((cancelled = true), handle?.cancel()) }
    this.running.set(j.id, placeholder)
    this.setJob(j.id, { status: 'running', started: true, step: 'Starting' })
    this.changed()
    let lastWrite = 0
    const progress = (p: number, step: string) => {
      const now = Date.now()
      if (now - lastWrite < 250 && p < 1) return
      lastWrite = now
      this.setJob(j.id, { progress: p, step })
      this.changed()
    }
    const exec = (op: OpName, payload: unknown, scale: [number, number] = [0, 1]) => {
      if (cancelled) throw new Error('Cancelled')
      handle = this.d.exec.run(op, payload, (p, s) => progress(scale[0] + p * (scale[1] - scale[0]), s))
      return handle.promise
    }
    try {
      const result = await this.perform(j, exec, progress, () => cancelled)
      this.setJob(j.id, { status: 'completed', progress: 1, step: 'Done', result, finished: true })
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      if (cancelled || msg === 'Cancelled') this.setJob(j.id, { status: 'cancelled', step: 'Cancelled', finished: true })
      else {
        this.setJob(j.id, { status: 'failed', step: 'Failed', error: msg.slice(0, 500), finished: true })
        this.d.log?.(`sonic job ${j.id} (${j.kind}) failed`, e)
      }
    } finally {
      this.running.delete(j.id)
      this.settle(j.id)
      this.changed()
      setImmediate(() => this.pump())
    }
  }

  private async perform(j: SonicJob, exec: (op: OpName, payload: unknown, scale?: [number, number]) => Promise<unknown>, progress: (p: number, s: string) => void, cancelled: () => boolean): Promise<Record<string, unknown>> {
    const P = j.params
    switch (j.kind) {
      case 'analyze': {
        const a = (await exec('analyze', { wav: new Uint8Array(this.wavOf(j.assetId!)) })) as Analysis
        return { summary: this.saveAnalysis(j.assetId!, a) }
      }
      case 'compose':
        return this.performCompose(j, exec, progress, cancelled)
      case 'render':
      case 'preview':
        return this.performRender(j, exec)
      case 'lab': {
        const src = this.asset(j.assetId!)
        const r = (await exec('lab', { wav: new Uint8Array(this.wavOf(src.id)), kind: P.kind, params: P.params ?? {} })) as LabResult
        const out = this.store({ projectId: src.projectId, kind: 'lab', name: `${basename(src.name, extname(src.name))} — ${String(P.kind)}.wav`, bytes: Buffer.from(r.wav), format: 'wav', origin: 'jarvis-lab', licence: { ...src.licence }, derivedFrom: [src.id], meta: { experiment: P.kind, params: P.params ?? {}, explain: r.explain, metrics: r.metrics, curve: r.curve ?? null, visual: r.visual } })
        return { assetId: out.id, explain: r.explain, metrics: r.metrics }
      }
      case 'generate':
        return this.performGenerate(j, progress)
    }
  }

  // ---------------------------------------------------------------- the signature workflow
  /** Single sound (or text, or MIDI) → composition: analyse → extract → interpret → theme → melody and
   *  harmony → arrangement → tracks → assemble → mix and master → evaluate → present. */
  startComposition(o: { projectId: number; assetId?: number | null; direction?: string | null; title?: string | null; params?: Partial<CompositionParams>; render?: boolean }): { jobId: number } {
    this.project(o.projectId)
    if (o.direction) {
      const c = copyrightConcern(o.direction)
      if (c) throw new Error(c)
    }
    if (!o.assetId && !o.direction?.trim() && !o.params?.genre) throw new Error('Give JARVIS a sound, a MIDI file or a description to compose from.')
    if (o.assetId) {
      const a = this.asset(o.assetId)
      if (a.projectId !== o.projectId) throw new Error('That sound belongs to another project.')
    }
    return { jobId: this.enqueue('compose', { projectId: o.projectId, assetId: o.assetId ?? null, params: { direction: o.direction ?? null, title: o.title ?? null, params: o.params ?? {}, render: o.render !== false } }) }
  }
  private async performCompose(j: SonicJob, exec: (op: OpName, payload: unknown, scale?: [number, number]) => Promise<unknown>, progress: (p: number, s: string) => void, cancelled: () => boolean): Promise<Record<string, unknown>> {
    const P = j.params as { direction: string | null; title: string | null; params: Partial<CompositionParams>; render: boolean }
    const pipeline: PipelineStep[] = []
    const log = (agent: string, stage: string, detail: string) => {
      pipeline.push({ agent, stage, detail, at: this.iso() })
      progress(Math.min(0.5, pipeline.length * 0.05), `${agent}: ${stage}`)
    }
    let analysis: Analysis | null = null
    let seed: Asset | null = null
    let doc: CompositionDoc
    if (j.assetId) {
      seed = this.asset(j.assetId)
      if (seed.format === 'mid') {
        const song = readMidi(readFileSync(this.assetPath(seed.id)))
        log(AGENTS.analyst, 'Read MIDI', `${song.tracks.length} track(s), ${song.tracks.reduce((s, t) => s + t.notes.length, 0)} notes, ${Math.round(song.bpm)} BPM, ${song.meter[0]}/${song.meter[1]}.`)
        if (P.params.genre || P.direction) {
          // Develop the MIDI idea into a new piece: its melody is the motif.
          const mel = [...song.tracks].filter((t) => t.channel !== 9).sort((a, z) => z.notes.length - a.notes.length)[0]
          const idea = mel ? { pitches: mel.notes.map((n) => n.pitch), durations: mel.notes.map((n, i) => (mel.notes[i + 1] ? mel.notes[i + 1].start - n.start : n.duration)), unit: 'beats' as const, from: `the melody of ${seed.name}` } : null
          doc = compose(null, { genre: P.params.genre ?? '', complexity: P.params.complexity ?? 0.6, duration: P.params.duration ?? 0, bpm: P.params.bpm ?? song.bpm, instrumentation: P.params.instrumentation, direction: P.direction ?? undefined, idea, seed: P.params.seed }, P.title || `${basename(seed.name, extname(seed.name))} — developed`, 'midi')
          log(AGENTS.composer, 'Develop the idea', doc.explain.slice(0, 3).join(' '))
        } else {
          doc = fromMidi(song, P.title || basename(seed.name, extname(seed.name)))
          log(AGENTS.arranger, 'Arrange as written', doc.explain.join(' '))
        }
      } else {
        analysis = this.analysis(seed.id)
        if (!analysis) {
          progress(0.02, `${AGENTS.analyst}: measuring the sound`)
          analysis = (await exec('analyze', { wav: new Uint8Array(this.wavOf(seed.id)) }, [0.02, 0.15])) as Analysis
          this.saveAnalysis(seed.id, analysis)
        }
        const A = analysis
        log(AGENTS.analyst, 'Analyse', `${A.identity.type}; ${A.duration.toFixed(2)} s; peak ${A.level.peakDb.toFixed(1)} dBFS, ${A.level.lufs.toFixed(1)} LUFS; ${A.time.onsets.length} onset(s); spectral centroid ${Math.round(A.spectrum.centroid)} Hz.`)
        log(AGENTS.analyst, 'Extract pitch and tone', A.pitch.f0 ? `Fundamental ${A.pitch.f0.toFixed(1)} Hz = ${A.pitch.note} (${A.pitch.cents! >= 0 ? '+' : ''}${A.pitch.cents} cents); ${A.spectrum.shape}; ${A.spectrum.partials.length} partial(s).` : `No stable pitch; ${A.spectrum.shape}; flatness ${A.spectrum.flatness.toFixed(2)}.`)
        log(AGENTS.theorist, 'Interpret', A.interpretation.join(' ') || 'A neutral sound: the genre and brief set the musical direction.')
        if (cancelled()) throw new Error('Cancelled')
        doc = compose(A, { genre: P.params.genre ?? '', complexity: P.params.complexity ?? 0.6, duration: P.params.duration ?? 0, bpm: P.params.bpm ?? null, key: P.params.key ?? null, instrumentation: P.params.instrumentation, direction: P.direction ?? undefined, seed: P.params.seed }, P.title || `${basename(seed.name, extname(seed.name))} — ${genreOf(P.params.genre ?? 'cinematic').name}`, seed.kind === 'recording' ? 'sound' : 'sound')
      }
    } else {
      log(AGENTS.theorist, 'Read the brief', P.direction ? `“${P.direction.slice(0, 200)}”` : `Genre ${genreOf(P.params.genre ?? '').name}.`)
      doc = compose(null, { genre: P.params.genre ?? '', complexity: P.params.complexity ?? 0.6, duration: P.params.duration ?? 0, bpm: P.params.bpm ?? null, key: P.params.key ?? null, instrumentation: P.params.instrumentation, direction: P.direction ?? undefined, seed: P.params.seed }, P.title || (P.direction ? P.direction.slice(0, 60) : `${genreOf(P.params.genre ?? '').name} sketch`), 'text')
    }
    if (doc.seedInfo.from !== 'midi' || P.params.genre || P.direction) {
      const ex = doc.explain
      log(AGENTS.theorist, 'Key, tempo and form', ex.filter((x) => /tonic|Key|key|Tempo|tempo|Form/.test(x)).join(' '))
      log(AGENTS.composer, 'Theme and motif', ex.filter((x) => /motif|Motif/.test(x)).join(' ') || `Motif ${doc.seedInfo.motif.length} notes.`)
      log(AGENTS.composer, 'Melody and harmony', ex.filter((x) => /Progressions/.test(x)).join(' ') + ' Melody on chord tones at strong beats; counter-melody in contrary motion, checked for parallel fifths and octaves.')
      log(AGENTS.arranger, 'Arrangement', ex.filter((x) => /Arrangement/.test(x)).join(' '))
    }
    log(AGENTS.designer, 'Instruments', doc.tracks.map((t) => `${t.name}: ${synthDescription(t.instrument)}`).join('; ') + '.')
    const q = coherence(doc)
    log(AGENTS.evaluator, 'Musical coherence', `${q.notes} notes checked. ${q.findings.join(' ')}`)
    const id = this.insertComposition(j.projectId!, doc, seed?.id ?? null, seed ? (seed.format === 'mid' ? 'midi' : seed.kind) : 'text', pipeline)
    this.db.prepare('UPDATE sonic_jobs SET composition_id = ? WHERE id = ?').run(id, j.id)
    if (!P.render) return { compositionId: id }
    progress(0.5, `${AGENTS.engineer}: rendering and mixing ${doc.tracks.length} tracks`)
    const r = await this.renderInto(id, exec, [0.5, 0.97])
    const rep = r.report
    pipeline.push({ agent: AGENTS.engineer, stage: 'Mix and master', detail: `${rep.notes.join(' ')} Result ${rep.lufs.toFixed(1)} LUFS, true peak ${rep.truePeakDb.toFixed(1)} dBTP.`, at: this.iso() })
    const checks: string[] = []
    if (rep.clipping.count) checks.push(`${rep.clipping.count} clipped sample(s).`)
    if (Math.abs(rep.lufs - doc.master.targetLufs) > 1.5) checks.push(`Loudness ${rep.lufs.toFixed(1)} LUFS is off the ${doc.master.targetLufs} LUFS target.`)
    if (rep.truePeakDb > doc.master.ceilingDb + 0.1) checks.push(`True peak ${rep.truePeakDb.toFixed(1)} dBTP is over the ${doc.master.ceilingDb} dBTP ceiling.`)
    pipeline.push({ agent: AGENTS.evaluator, stage: 'Technical check', detail: checks.length ? checks.join(' ') : `No clipping; loudness on target (${rep.lufs.toFixed(1)} LUFS); true peak under ${doc.master.ceilingDb} dBTP.`, at: this.iso() })
    if (this.d.ai?.ready()) {
      const notes = await this.d.ai.complete({ system: 'You are the Sonic Engineer, a record producer reviewing a composition JARVIS generated. From the structured facts only, write 3–5 sentences of producer’s notes: what works, one or two concrete changes to try in the Multitrack Studio (name tracks and controls). Do not claim to have listened; you are reading the analysis.', prompt: JSON.stringify({ title: doc.title, genre: doc.params.genre, key: keyName(doc.key), bpm: doc.bpm, sections: doc.sections.map((s) => `${s.name} ${s.bars} bars energy ${s.energy}`), tracks: doc.tracks.map((t) => ({ name: t.name, notes: t.notes.length, gainDb: t.mix.gainDb, peakDb: rep.tracks.find((x) => x.id === t.id)?.peakDb })), master: rep, coherence: q.findings }), maxTokens: 400 }).catch(() => null)
      if (notes) pipeline.push({ agent: 'Sonic Engineer', stage: `Producer’s notes (AI, ${this.d.ai.label()})`, detail: notes.trim(), at: this.iso() })
    }
    this.db.prepare('UPDATE sonic_compositions SET pipeline = ? WHERE id = ?').run(JSON.stringify(pipeline), id)
    return { compositionId: id, renderAssetId: r.assetId, lufs: rep.lufs }
  }

  render(compositionId: number, o: { sectionId?: string | null } = {}): { jobId: number } {
    const c = this.composition(compositionId)
    if (!c.doc.tracks.length) throw new Error('The composition has no tracks.')
    const sec = o.sectionId ? c.doc.sections.find((s) => s.id === o.sectionId) : null
    if (o.sectionId && !sec) throw new Error('No such section.')
    return { jobId: this.enqueue(sec ? 'preview' : 'render', { projectId: c.projectId, compositionId, params: sec ? { bars: [sec.startBar, sec.startBar + sec.bars], section: sec.name } : {} }) }
  }
  private async performRender(j: SonicJob, exec: (op: OpName, payload: unknown, scale?: [number, number]) => Promise<unknown>): Promise<Record<string, unknown>> {
    const r = await this.renderInto(j.compositionId!, exec, [0, 1], (j.params.bars as [number, number] | undefined) ?? null, (j.params.section as string | undefined) ?? null)
    return { assetId: r.assetId, lufs: r.report.lufs }
  }
  private sourceFor(c: CompositionRow): { wav: Uint8Array; f0: number | null } | null {
    if (!c.seedAssetId || !c.doc.tracks.some((t) => t.instrument === 'source' || t.instrument === 'texture')) return null
    try {
      const a = this.asset(c.seedAssetId)
      if (a.format !== 'wav') return null
      return { wav: new Uint8Array(this.wavOf(a.id)), f0: this.analysis(a.id)?.pitch.f0 ?? null }
    } catch {
      return null
    }
  }
  private async renderInto(id: number, exec: (op: OpName, payload: unknown, scale?: [number, number]) => Promise<unknown>, scale: [number, number], bars: [number, number] | null = null, sectionName: string | null = null): Promise<{ assetId: number; report: MixReport }> {
    const c = this.composition(id)
    const r = (await exec('render', { doc: c.doc, source: this.sourceFor(c), bars }, scale)) as RenderResult & { analysis?: Analysis }
    const name = sectionName ? `${c.title} — ${sectionName} (loop).wav` : `${c.title} — r${c.revision}.wav`
    const derived = c.seedAssetId ? [c.seedAssetId] : []
    const licence: Licence = c.licence.status === 'check' ? { status: 'unknown', holder: 'You (composition) + seed sound rights', terms: c.licence.notes.slice(1).join(' ') } : { status: 'own', holder: 'You', terms: 'Original composition generated by JARVIS on this Mac from your input.' }
    if (sectionName) {
      for (const old of this.db.prepare("SELECT id FROM sonic_assets WHERE composition_id = ? AND kind = 'preview'").all(id) as { id: number }[]) this.deleteAsset(old.id)
    }
    const asset = this.store({ projectId: c.projectId, kind: sectionName ? 'preview' : 'render', name, bytes: Buffer.from(r.wav), format: 'wav', origin: 'jarvis-render', licence, derivedFrom: derived, compositionId: id, meta: { revision: c.revision, report: r.report, visual: r.visual } })
    if (!sectionName) {
      // Keep the three most recent full renders of each composition.
      const old = this.db.prepare("SELECT id FROM sonic_assets WHERE composition_id = ? AND kind = 'render' ORDER BY id DESC LIMIT -1 OFFSET 3").all(id) as { id: number }[]
      for (const o of old) this.deleteAsset(o.id)
      this.db.prepare('UPDATE sonic_compositions SET render_asset_id = ?, render_revision = ?, render_report = ? WHERE id = ?').run(asset.id, c.revision, JSON.stringify({ ...r.report, visual: r.visual }), id)
    }
    this.changed()
    return { assetId: asset.id, report: r.report }
  }

  // ---------------------------------------------------------------- laboratory and cloud generation
  experiment(assetId: number, kind: LabKind, params: Record<string, number | string> = {}): { jobId: number } {
    const a = this.asset(assetId)
    if (a.format !== 'wav') throw new Error('Experiments need an audio file (not MIDI).')
    return { jobId: this.enqueue('lab', { projectId: a.projectId, assetId, params: { kind, params } }) }
  }
  models(): (ModelEntry & { enabled: boolean; configured: boolean; lastTest: { at: string; ok: boolean; detail: string } | null })[] {
    const rows = new Map((this.db.prepare('SELECT * FROM sonic_models').all() as Row[]).map((r) => [String(r.id), r]))
    return SONIC_MODELS.map((m) => {
      const r = rows.get(m.id)
      return { ...m, enabled: r ? !!r.enabled : true, configured: m.secret ? !!this.d.key(m.secret) : m.status === 'ready', lastTest: r?.last_test_at ? { at: String(r.last_test_at), ok: !!r.last_test_ok, detail: String(r.last_test_detail ?? '') } : null }
    })
  }
  setModelEnabled(id: string, on: boolean) {
    if (!SONIC_MODELS.some((m) => m.id === id)) throw new Error('Unknown model.')
    this.db.prepare('INSERT INTO sonic_models (id, enabled) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET enabled = excluded.enabled').run(id, on ? 1 : 0)
    this.changed()
  }
  private eleven(path: string, init: RequestInit): Promise<Response> {
    const k = this.d.key('elevenlabs')
    if (!k) throw new Error('No ElevenLabs key. Add it in Settings → Plugins & Integrations → ElevenLabs.')
    const f = this.d.fetch ?? fetch
    return f(`${this.d.elevenBase ?? 'https://api.elevenlabs.io'}${path}`, { ...init, headers: { ...(init.headers as Record<string, string>), 'xi-api-key': k } })
  }
  /** A real authenticated round trip for a model (local engines run a self-test). */
  async testModel(id: string): Promise<{ ok: boolean; detail: string }> {
    const m = SONIC_MODELS.find((x) => x.id === id)
    if (!m) throw new Error('Unknown model.')
    let ok = false
    let detail: string
    try {
      if (m.provider === 'local') detail = await this.selfTest(m.id)
      else if (m.provider === 'elevenlabs') {
        const r = await this.eleven('/v1/user/subscription', { method: 'GET' })
        if (r.status === 401 || r.status === 403) throw new Error(`ElevenLabs rejected the key (${r.status}).`)
        if (!r.ok) throw new Error(`ElevenLabs error ${r.status}.`)
        const o = (await r.json()) as { tier?: string; status?: string; character_count?: number; character_limit?: number }
        detail = `Key accepted: ${o.tier ?? 'plan'} (${o.status ?? 'status unknown'}), ${o.character_count ?? 0} of ${o.character_limit ?? '?'} credits used.`
      } else throw new Error(m.unavailable ?? 'Not integrated.')
      ok = true
    } catch (e) {
      detail = e instanceof Error ? e.message : String(e)
    }
    this.db.prepare('INSERT INTO sonic_models (id, last_test_at, last_test_ok, last_test_detail) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET last_test_at = excluded.last_test_at, last_test_ok = excluded.last_test_ok, last_test_detail = excluded.last_test_detail').run(id, this.iso(), ok ? 1 : 0, detail.slice(0, 400))
    this.changed()
    return { ok, detail }
  }
  private async selfTest(id: string): Promise<string> {
    const { beep, analyze } = await import('./analysis')
    if (id === 'jarvis-dsp') {
      const a = analyze(beep(440, 0.5))
      if (!a.pitch.f0 || Math.abs(a.pitch.f0 - 440) > 1) throw new Error(`Self-test failed: a 440 Hz beep measured ${a.pitch.f0 ?? 'no pitch'}.`)
      return `Self-test passed: a 440 Hz beep measured ${a.pitch.f0.toFixed(2)} Hz (${a.pitch.note}).`
    }
    if (id === 'jarvis-composer') {
      const d = compose(analyze(beep(440, 0.5)), { genre: 'classical', complexity: 0.5, duration: 20 }, 'self-test')
      const q = coherence(d)
      return `Self-test passed: ${d.tracks.length} tracks, ${q.notes} notes in ${keyName(d.key)}; ${q.findings[0]}`
    }
    if (id === 'jarvis-synth') {
      const { renderNote } = await import('./synth')
      const y = renderNote(instrument('piano'), 69, 0.5, 100, 44100)
      const a = analyze({ sampleRate: 44100, channels: [y] })
      return `Self-test passed: the piano voice at A4 measured ${a.pitch.f0?.toFixed(1) ?? '—'} Hz.`
    }
    if (id === 'coreaudio') {
      if (!this.d.decode || !this.d.encodeAac) throw new Error('Core Audio is available in the JARVIS Mac app only.')
      const aac = await this.d.encodeAac(encodeWav(beep(440, 0.5)))
      const d = mkdtempSync(join(tmpdir(), 'jarvis-sonic-'))
      try {
        writeFileSync(join(d, 't.m4a'), aac)
        const back = decodeWav(await this.d.decode(join(d, 't.m4a')))
        return `Self-test passed: encoded AAC (${aac.length} bytes) and decoded it back (${(back.channels[0].length / back.sampleRate).toFixed(2)} s).`
      } finally {
        rmSync(d, { recursive: true, force: true })
      }
    }
    return 'Runs in the window (Chromium’s audio decoder); tested when you import an MP3, FLAC, OGG or AAC file.'
  }
  /** Cloud generation (ElevenLabs sound effects or music). Costs the user's plan credits: callers confirm. */
  generate(o: { projectId: number; model: string; prompt: string; seconds?: number | null; loop?: boolean }): { jobId: number } {
    this.project(o.projectId)
    const m = this.models().find((x) => x.id === o.model)
    if (!m || m.kind !== 'generation') throw new Error('Choose a generation model.')
    if (m.status !== 'ready') throw new Error(m.unavailable ?? `${m.name} is not available.`)
    if (!m.enabled) throw new Error(`${m.name} is turned off in the Model Centre.`)
    if (!m.configured) throw new Error(`${m.name} needs an ElevenLabs key (Settings → Plugins & Integrations → ElevenLabs).`)
    const c = copyrightConcern(o.prompt)
    if (c) throw new Error(c)
    return { jobId: this.enqueue('generate', { projectId: o.projectId, params: { model: o.model, prompt: o.prompt.slice(0, 2000), seconds: o.seconds ?? null, loop: !!o.loop } }) }
  }
  private async performGenerate(j: SonicJob, progress: (p: number, s: string) => void): Promise<Record<string, unknown>> {
    const P = j.params as { model: string; prompt: string; seconds: number | null; loop: boolean }
    const m = SONIC_MODELS.find((x) => x.id === P.model)!
    progress(0.1, `Requesting ${m.name}`)
    let r: Response
    if (P.model === 'elevenlabs-sfx') r = await this.eleven('/v1/sound-generation?output_format=mp3_44100_128', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: P.prompt, duration_seconds: P.seconds ? Math.min(30, Math.max(0.5, P.seconds)) : null, prompt_influence: 0.3, loop: P.loop, model_id: 'eleven_text_to_sound_v2' }) })
    else if (P.model === 'elevenlabs-music') r = await this.eleven('/v1/music', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: P.prompt, music_length_ms: Math.round(Math.min(600, Math.max(3, P.seconds ?? 30)) * 1000), model_id: 'music_v1', force_instrumental: true }) })
    else throw new Error('Unknown generation model.')
    if (r.status === 401 || r.status === 403) throw new Error(`ElevenLabs rejected the key (${r.status}).`)
    if (r.status === 429) throw new Error('ElevenLabs is rate-limiting or the plan is out of credit (429).')
    if (!r.ok) throw new Error(`ElevenLabs error ${r.status}: ${(await r.text().catch(() => '')).slice(0, 200)}`)
    const mp3 = Buffer.from(await r.arrayBuffer())
    progress(0.8, 'Decoding')
    const licence: Licence = { status: 'generated', holder: 'ElevenLabs output, per your plan', terms: m.licence ?? 'Governed by your ElevenLabs plan and terms of service.' }
    const name = `${P.prompt.slice(0, 50)}.mp3`
    if (!this.d.decode) {
      const a = this.store({ projectId: j.projectId!, kind: 'generated', name, bytes: mp3, format: 'mp3', origin: 'elevenlabs', model: m.apiModel ?? m.id, prompt: P.prompt, licence })
      return { assetId: a.id, note: 'Saved as MP3 (decoding needs the Mac app).' }
    }
    const d = mkdtempSync(join(tmpdir(), 'jarvis-sonic-'))
    try {
      writeFileSync(join(d, 'g.mp3'), mp3)
      const wav = await this.d.decode(join(d, 'g.mp3'))
      const a = this.store({ projectId: j.projectId!, kind: 'generated', name: name.replace(/\.mp3$/, '.wav'), bytes: wav, format: 'wav', original: { bytes: mp3, ext: '.mp3' }, origin: 'elevenlabs', model: m.apiModel ?? m.id, prompt: P.prompt, licence })
      this.enqueue('analyze', { projectId: j.projectId, assetId: a.id })
      return { assetId: a.id }
    } finally {
      rmSync(d, { recursive: true, force: true })
    }
  }

  // ---------------------------------------------------------------- export
  async exportComposition(id: number, o: { format: 'wav' | 'wav24' | 'midi' | 'm4a' | 'mp3' | 'stems'; dir?: string | null }): Promise<{ files: string[]; notes: string[] }> {
    const c = this.composition(id)
    const dir = o.dir ?? join(this.d.exportDir, slug(c.title))
    mkdirSync(dir, { recursive: true })
    const base = join(dir, `${slug(c.title)}-r${c.revision}`)
    const notes = [...c.licence.notes]
    if (o.format === 'mp3') throw new Error('MP3 export is not available: macOS has no built-in MP3 encoder and none is bundled. Export WAV (lossless) or AAC (.m4a, plays everywhere MP3 does).')
    if (o.format === 'midi') {
      const f = `${base}.mid`
      writeFileSync(f, writeMidi(toMidiSong(c.doc)))
      this.recordExport(c, f, 'mid')
      return { files: [f], notes: [...notes, 'General MIDI: drums on channel 10; instruments mapped to the nearest GM program.'] }
    }
    const needs = o.format === 'stems' || o.format === 'wav24' || c.renderRevision !== c.revision || !c.renderAssetId
    let master: Buffer
    const files: string[] = []
    if (needs) {
      const h = this.d.exec.run('render', { doc: c.doc, source: this.sourceFor(c), stems: o.format === 'stems', bits: o.format === 'wav24' ? 24 : 16 }, () => undefined)
      const r = (await h.promise) as RenderResult
      master = Buffer.from(r.wav)
      if (o.format === 'stems')
        for (const [tid, wav] of Object.entries(r.stems)) {
          const t = c.doc.tracks.find((x) => x.id === tid)
          const f = `${base}-stem-${slug(t?.name ?? tid)}.wav`
          writeFileSync(f, Buffer.from(wav))
          files.push(f)
        }
    } else master = readFileSync(this.assetPath(c.renderAssetId!))
    if (o.format === 'm4a') {
      if (!this.d.encodeAac) throw new Error('AAC export needs macOS Core Audio (the JARVIS Mac app).')
      const f = `${base}.m4a`
      writeFileSync(f, await this.d.encodeAac(master))
      files.unshift(f)
      this.recordExport(c, f, 'm4a')
      return { files, notes: [...notes, 'AAC 256 kbit/s in an MPEG-4 container.'] }
    }
    const f = `${base}${o.format === 'stems' ? '-mix' : ''}.wav`
    writeFileSync(f, master)
    files.unshift(f)
    this.recordExport(c, f, 'wav')
    return { files, notes: [...notes, o.format === 'wav24' ? 'WAV 24-bit, 44.1 kHz stereo.' : 'WAV 16-bit, 44.1 kHz stereo.'] }
  }
  private recordExport(c: CompositionRow, file: string, format: string) {
    const meta = { exportedTo: file, revision: c.revision, format }
    this.db.prepare("UPDATE sonic_compositions SET pipeline = json_insert(pipeline, '$[#]', json(?)) WHERE id = ?").run(JSON.stringify({ agent: AGENTS.engineer, stage: 'Export', detail: `${format.toUpperCase()} → ${file}`, at: this.iso() }), c.id)
    this.d.log?.(`sonic export ${JSON.stringify(meta)}`)
    this.changed()
  }
  /** A MIDI file of a composition as an asset in the project (for the library). */
  saveMidiAsset(id: number): Asset {
    const c = this.composition(id)
    return this.store({ projectId: c.projectId, kind: 'midi', name: `${c.title} — r${c.revision}.mid`, bytes: writeMidi(toMidiSong(c.doc)), format: 'mid', origin: 'jarvis-composer', licence: { status: 'own', holder: 'You', terms: 'Original composition generated by JARVIS.' }, derivedFrom: c.seedAssetId ? [c.seedAssetId] : [], compositionId: id })
  }

  // ---------------------------------------------------------------- comparison and search
  /** Original sound vs final composition: the measurements side by side. */
  compare(id: number): { original: Record<string, string | number | null> | null; final: Record<string, string | number | null> | null; notes: string[] } {
    const c = this.composition(id)
    const a = c.seedAssetId ? this.analysis(c.seedAssetId) : null
    const rep = c.renderReport
    const notes: string[] = []
    const original = a ? { duration: Math.round(a.duration * 100) / 100, pitch: a.pitch.note, f0: a.pitch.f0 ? Math.round(a.pitch.f0 * 10) / 10 : null, key: a.harmony.keyConfidence >= 0.1 ? a.harmony.keyName : null, tempo: a.time.tempo.bpm, lufs: Math.round(a.level.lufs * 10) / 10, centroid: Math.round(a.spectrum.centroid), type: a.identity.type } : null
    const final = rep ? { duration: Math.round(rep.seconds * 100) / 100, pitch: null, f0: null, key: keyName(c.doc.key), tempo: c.doc.bpm, lufs: Math.round(rep.lufs * 10) / 10, centroid: null, type: `${c.doc.tracks.length}-track ${genreOf(c.doc.params.genre).name.toLowerCase()} composition` } : null
    if (a && rep) {
      notes.push(`${a.duration.toFixed(2)} s of sound became ${rep.seconds.toFixed(0)} s of music (${Math.round(rep.seconds / Math.max(0.01, a.duration))}×).`)
      if (a.pitch.note) notes.push(`The sound’s ${a.pitch.note} is ${(((c.doc.key.tonic - ((a.pitch.midi ?? 0) % 12)) % 12) + 12) % 12 === 0 ? 'the tonic' : 'a note'} of ${keyName(c.doc.key)}.`)
      notes.push(`Loudness ${a.level.lufs.toFixed(1)} → ${rep.lufs.toFixed(1)} LUFS (mastered to ${c.doc.master.targetLufs}).`)
    }
    if (c.renderRevision !== null && c.renderRevision !== c.revision) notes.push(`The last render is of revision ${c.renderRevision}; the composition is now at revision ${c.revision}. Render again to hear the changes.`)
    return { original, final, notes }
  }
  private index(kind: 'project' | 'asset' | 'composition', ref: number, title: string, body: string) {
    this.db.prepare('DELETE FROM sonic_fts WHERE kind = ? AND ref = ?').run(kind, String(ref))
    this.db.prepare('INSERT INTO sonic_fts (kind, ref, title, body) VALUES (?, ?, ?, ?)').run(kind, String(ref), title, body)
  }
  /** Conversational retrieval: "the cinematic composition we created last week", "the beep from yesterday". */
  find(q: string, limit = 10): { kind: string; id: number; title: string; projectId: number; detail: string; createdAt: string }[] {
    const range = timeRange(q, this.d.now?.() ?? new Date())
    const words = q
      .toLowerCase()
      .replace(/\b(last|this|past|previous)\s+(week|month|year|night)\b|\b(yesterday|today|tonight|recently|recent|ago|days?|weeks?)\b|\b\d+\b/g, ' ')
      .replace(/\b(the|a|an|we|i|you|jarvis|that|which|made|make|created|create|composed|find|show|me|my|our|from|with|of|in|on|for|and|did|was|were|piece|song|thing)\b/g, ' ')
      .replace(/[^a-z0-9#\s-]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 1)
    const wantKind = /\b(composition|track|piece|song|music|score)s?\b/.test(q.toLowerCase()) ? 'composition' : /\b(sound|beep|recording|sample|upload|file|audio)s?\b/.test(q.toLowerCase()) ? 'asset' : /\bproject\b/.test(q.toLowerCase()) ? 'project' : null
    const terms = words.filter((w) => !['composition', 'compositions', 'track', 'tracks', 'music', 'sound', 'sounds', 'project', 'recording', 'audio'].includes(w))
    let rows: { kind: string; ref: string; title: string; body: string }[] = []
    if (terms.length) {
      const match = terms.map((w) => `"${w.replace(/"/g, '')}"*`).join(' OR ')
      try {
        rows = this.db.prepare('SELECT kind, ref, title, body FROM sonic_fts WHERE sonic_fts MATCH ? ORDER BY rank LIMIT 100').all(match) as typeof rows
      } catch {
        rows = []
      }
    } else rows = this.db.prepare('SELECT kind, ref, title, body FROM sonic_fts LIMIT 500').all() as typeof rows
    const out: { kind: string; id: number; title: string; projectId: number; detail: string; createdAt: string }[] = []
    for (const r of rows) {
      if (wantKind && r.kind !== wantKind) continue
      const id = Number(r.ref)
      const meta = r.kind === 'composition' ? (this.db.prepare('SELECT project_id, created_at, updated_at, genre FROM sonic_compositions WHERE id = ?').get(id) as Row | undefined) : r.kind === 'asset' ? (this.db.prepare("SELECT project_id, created_at, kind FROM sonic_assets WHERE id = ? AND kind != 'preview'").get(id) as Row | undefined) : (this.db.prepare('SELECT id AS project_id, created_at FROM sonic_projects WHERE id = ?').get(id) as Row | undefined)
      if (!meta) continue
      const at = String(meta.created_at)
      if (range && (at < range[0] || at >= range[1])) continue
      out.push({ kind: r.kind, id, title: r.title, projectId: Number(meta.project_id), detail: r.body.slice(0, 160), createdAt: at })
    }
    out.sort((a, b) => (terms.length ? 0 : b.createdAt.localeCompare(a.createdAt)))
    return out.slice(0, limit)
  }

  overview() {
    const n = (sql: string) => (this.db.prepare(sql).get() as { n: number }).n
    return {
      projects: n("SELECT count(*) AS n FROM sonic_projects WHERE status = 'active'"),
      sounds: n("SELECT count(*) AS n FROM sonic_assets WHERE kind IN ('upload', 'recording', 'generated')"),
      compositions: n('SELECT count(*) AS n FROM sonic_compositions'),
      renders: n("SELECT count(*) AS n FROM sonic_assets WHERE kind = 'render'"),
      analyses: n('SELECT count(*) AS n FROM sonic_analyses'),
      minutesComposed: Math.round((this.db.prepare('SELECT doc FROM sonic_compositions').all() as { doc: string }[]).reduce((s, r) => s + docSeconds(JSON.parse(r.doc) as CompositionDoc), 0) / 6) / 10,
      recent: this.compositions({ limit: 6 }),
      recentSounds: (this.db.prepare("SELECT * FROM sonic_assets WHERE kind IN ('upload', 'recording', 'generated') ORDER BY id DESC LIMIT 6").all() as Row[]).map((r) => this.assetRow(r)),
      jobs: this.jobs({ limit: 8 }),
      openJobs: this.jobs({ open: true, limit: 20 }).length,
      genres: GENRES.map((g) => ({ id: g.id, name: g.name })),
      instruments: INSTRUMENTS.map((i) => ({ id: i.id, name: i.name, family: i.family })),
      models: this.models().map((m) => ({ id: m.id, name: m.name, status: m.status, configured: m.configured, enabled: m.enabled }))
    }
  }
  /** Branch health for the Nexus and Branches page. */
  status() {
    const o = this.overview()
    return { projects: o.projects, sounds: o.sounds, compositions: o.compositions, openJobs: o.openJobs, failedJobs: (this.db.prepare("SELECT count(*) AS n FROM sonic_jobs WHERE status = 'failed' AND finished_at > ?").get(new Date(Date.now() - 86_400_000).toISOString()) as { n: number }).n, models: o.models }
  }
  /** A note snapped to the key (piano-roll helper for the window). */
  snap(id: number, pitch: number): number {
    return snapToScale(pitch, this.composition(id).doc.key)
  }
  beatsPerBar(id: number): number {
    return beatsPerBar(this.composition(id).doc.meter)
  }
}

/** What each instrument is made of (the Sound Designer's description). */
export function synthDescription(id: string): string {
  const s = instrument(id).synth
  return (
    {
      piano: 'additive partials with hammer-noise attack and stretched tuning',
      epiano: 'FM tine (1:1 ratio, decaying index)',
      organ: 'additive drawbars (8′, 4′, 2⅔′, 2′)',
      strings: 'detuned band-limited saws through a low-pass, slow attack',
      pad: 'detuned saws, slow filter sweep',
      brass: 'saw through an envelope-driven low-pass (the brass "blat")',
      flute: 'sine with breath noise and vibrato',
      lead: 'square/saw blend, glide, vibrato',
      bass: 'saw through a resonant low-pass',
      subbass: 'sine with a little second harmonic',
      pluck: 'Karplus–Strong plucked string (physical model)',
      bell: 'FM with an inharmonic 3.5:1 ratio',
      guitar: 'Karplus–Strong string through soft-clip distortion and cabinet filter',
      drums: 'synthesized kit (pitch-swept sine kick, noise snare and hats, tuned toms)',
      sampler: 'your own sound, re-pitched per note with a crossfaded loop',
      granular: 'grains of your own sound, overlapped into a texture',
      choir: 'formant-filtered saws (vowel "ah")'
    } as Record<string, string>
  )[s]
}

/** "last week", "yesterday", "this month", "3 days ago" → an ISO range. */
export function timeRange(q: string, now: Date): [string, string] | null {
  const t = q.toLowerCase()
  const day = 86_400_000
  const start = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
  const today = start(now)
  const iso = (d: Date) => d.toISOString()
  if (/\btoday\b|\btonight\b/.test(t)) return [iso(today), iso(new Date(today.getTime() + day))]
  if (/\byesterday\b/.test(t)) return [iso(new Date(today.getTime() - day)), iso(today)]
  const ago = /\b(\d+)\s+days?\s+ago\b/.exec(t)
  if (ago) {
    const d = new Date(today.getTime() - Number(ago[1]) * day)
    return [iso(d), iso(new Date(d.getTime() + day))]
  }
  const weekStart = new Date(today.getTime() - ((today.getDay() + 6) % 7) * day)
  if (/\b(last|previous|past)\s+week\b/.test(t)) return [iso(new Date(weekStart.getTime() - 7 * day)), iso(new Date(now.getTime() + 1000))]
  if (/\bthis\s+week\b/.test(t)) return [iso(weekStart), iso(new Date(now.getTime() + 1000))]
  if (/\b(last|previous|past)\s+month\b/.test(t)) return [iso(new Date(now.getFullYear(), now.getMonth() - 1, 1)), iso(new Date(now.getTime() + 1000))]
  if (/\bthis\s+month\b/.test(t)) return [iso(new Date(now.getFullYear(), now.getMonth(), 1)), iso(new Date(now.getTime() + 1000))]
  return null
}
