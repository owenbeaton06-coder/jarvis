// VIDEO CREATION CENTRE: the production service. Projects (versioned creative documents + timeline),
// approval gates, assets (stored in ARCHIVE CENTRE, one collection per project), generation jobs (run on
// JARVIS's job engine: provider job ids are saved before polling so a restart resumes instead of paying
// twice; outputs are downloaded, validated and archived before a job counts as done) and renders (the
// native AVFoundation renderer; a render is complete only when the file exists and passes validation).
import { mkdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { MediaItem, Provenance } from '@shared/archive'
import type { MainEvent } from '@shared/types'
import {
  ASPECTS,
  DEFAULT_STUDIO_SETTINGS,
  STAGES,
  audioEnvelope,
  clipDuration,
  emptyTimeline,
  estimateUsd,
  frameSize,
  newClip,
  screenPrompt,
  timelineDuration,
  validateTimeline,
  type Approval,
  type Aspect,
  type Decision,
  type JobKind,
  type Project,
  type ProjectStatus,
  type ProjectSummary,
  type ProjectVersion,
  type ProviderInfo,
  type StageId,
  type StudioJob,
  type StudioSettings,
  type Timeline,
  type VideoCategory,
  type Resolution
} from '@shared/studio'
import type { Db } from '../db/client'
import { now } from '../db/client'
import type { ArchiveService } from '../archive/service'
import type { CreativeDirector } from './director'
import { extOf, fetchBytes, type MediaProvider, type Output } from './providers'

type ProjRow = { id: number; name: string; description: string; status: ProjectStatus; category: VideoCategory; aspect: Aspect; resolution: Resolution; fps: number; doc: string; timeline: string; collection_id: number | null; revision: number; created_at: string; updated_at: string; archived_at: string | null; trashed_at: string | null }
type JobRow = { id: number; project_id: number; kind: JobKind; provider: string; model: string | null; status: StudioJob['status']; request: string; provider_job_id: string | null; progress: number | null; estimate_usd: number | null; error: string | null; output_ids: string; engine_job_id: string | null; created_at: string; updated_at: string }

export interface StudioDeps {
  db: Db
  archive: ArchiveService
  director: CreativeDirector
  providers: () => MediaProvider[]
  settings: () => StudioSettings
  /** The job engine (background runner for generation and renders). */
  jobs: { create(n: { kind: 'studio'; title: string; objective?: string; payload: Record<string, unknown>; maxAttempts?: number; origin?: 'user' | 'jarvis' }): { id: string }; cancel(id: string, reason?: string): unknown }
  native: { available: boolean; stream(cmd: string, args: Record<string, unknown>, onLine: (o: Record<string, unknown>) => void, signal?: AbortSignal): Promise<Record<string, unknown>> }
  dataDir: string
  emit: (e: MainEvent) => void
  log: (m: string, e?: unknown) => void
  /** Last provider test (from Settings → Plugins). */
  lastTest?: (pluginId: string) => { at: string; ok: boolean; detail: string } | null
  /** Remember a creative preference (JARVIS Memory). */
  remember?: (text: string) => Promise<string>
  /** Poll interval for providers (tests shorten it). */
  pollMs?: number
}

const PLUGIN_OF: Record<string, string> = { runway: 'runway', 'gemini-omni': 'gemini', 'openai-images': 'openai-images', elevenlabs: 'elevenlabs' }
const STATUS_BY_STAGE: Partial<Record<StageId, ProjectStatus>> = { concept: 'planning', plan: 'storyboard', storyboard: 'production', generation: 'editing', 'rough-cut': 'editing', 'final-render': 'rendering', export: 'complete' }

export class StudioService {
  private running = new Map<number, AbortController>()

  constructor(private d: StudioDeps) {}

  private get db() {
    return this.d.db.$raw
  }
  private changed(projectId: number, what: string): void {
    this.d.emit({ type: 'studio-changed', projectId, what })
  }

  // ---------------------------------------------------------------- projects

  private toProject(r: ProjRow): Project {
    const doc = JSON.parse(r.doc) as Pick<Project, 'concept' | 'script' | 'storyboard' | 'continuity' | 'settings'>
    return { id: r.id, name: r.name, description: r.description, status: r.status, category: r.category, aspect: r.aspect, resolution: r.resolution, fps: r.fps, ...doc, timeline: JSON.parse(r.timeline) as Timeline, collectionId: r.collection_id, revision: r.revision, createdAt: r.created_at, updatedAt: r.updated_at, archivedAt: r.archived_at, trashedAt: r.trashed_at }
  }
  private rowOf(id: number): ProjRow {
    const r = this.db.prepare('SELECT * FROM studio_projects WHERE id = ?').get(id) as ProjRow | undefined
    if (!r) throw new Error('No such video project.')
    return r
  }

  get(id: number): Project {
    return this.toProject(this.rowOf(id))
  }

  list(o: { archived?: boolean; trash?: boolean } = {}): ProjectSummary[] {
    const where = o.trash ? 'p.trashed_at IS NOT NULL' : `p.trashed_at IS NULL AND p.archived_at IS ${o.archived ? 'NOT ' : ''}NULL`
    const rows = this.db
      .prepare(
        `SELECT p.*, (SELECT count(*) FROM studio_assets a WHERE a.project_id = p.id) AS assets, (SELECT count(*) FROM studio_jobs j WHERE j.project_id = p.id AND j.status IN ('queued','submitting','running','downloading')) AS active FROM studio_projects p WHERE ${where} ORDER BY p.updated_at DESC`
      )
      .all() as (ProjRow & { assets: number; active: number })[]
    return rows.map((r) => {
      const p = this.toProject(r)
      const thumb = p.storyboard.scenes.find((s) => s.thumbId)?.thumbId ?? (this.db.prepare(`SELECT a.media_id AS id FROM studio_assets a JOIN media_items m ON m.id = a.media_id WHERE a.project_id = ? AND m.thumb IS NOT NULL AND m.trashed_at IS NULL ORDER BY (a.role = 'export') DESC, a.added_at DESC LIMIT 1`).get(r.id) as { id: number } | undefined)?.id ?? null
      return { id: r.id, name: r.name, description: r.description, status: r.status, category: r.category, aspect: r.aspect, durationMs: timelineDuration(p.timeline), thumbId: thumb, updatedAt: r.updated_at, createdAt: r.created_at, archivedAt: r.archived_at, trashedAt: r.trashed_at, assets: r.assets, activeJobs: r.active }
    })
  }

  create(p: { name: string; description?: string; category?: VideoCategory; aspect?: Aspect; resolution?: Resolution; fps?: number; idea?: string }): Project {
    const name = p.name.trim().slice(0, 120) || 'Untitled production'
    const t = now()
    const doc = {
      concept: { idea: p.idea?.trim() ?? '', logline: '', audience: '', tone: '', format: '', targetSec: 60, notes: '' },
      script: { title: name, blocks: [], updatedAt: null },
      storyboard: { scenes: [], updatedAt: null },
      continuity: { items: [], style: { visual: '', palette: '', lighting: '', camera: '', grade: '' } },
      settings: { video: null, image: null, voice: 'mac-voice:say', voiceId: '', notes: '' }
    }
    const aspect = p.aspect && p.aspect in ASPECTS ? p.aspect : p.category === 'tiktok' || p.category === 'reels' ? '9:16' : '16:9'
    const id = Number(
      this.db
        .prepare('INSERT INTO studio_projects (name, description, status, category, aspect, resolution, fps, doc, timeline, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(name, p.description?.trim() ?? '', 'concept', p.category ?? 'youtube', aspect, p.resolution ?? '1080p', p.fps ?? 30, JSON.stringify(doc), JSON.stringify(emptyTimeline()), t, t).lastInsertRowid
    )
    this.ensureCollection(id)
    this.changed(id, 'created')
    return this.get(id)
  }

  /** The project's Archive collection ("Video · <name>"), created on demand. */
  private ensureCollection(id: number): number {
    const r = this.rowOf(id)
    if (r.collection_id && this.d.archive.collections().some((c) => c.id === r.collection_id)) return r.collection_id
    const base = `Video · ${r.name}`.slice(0, 80)
    let name = base
    for (let i = 2; this.d.archive.collectionByName(name); i++) name = `${base} (${i})`.slice(0, 80)
    const c = this.d.archive.saveCollection({ name, description: `Assets and exports of the video project “${r.name}” (Video Creation Centre).` })
    this.db.prepare('UPDATE studio_projects SET collection_id = ? WHERE id = ?').run(c.id, id)
    return c.id
  }

  /**
   * Autosave target: any of the creative documents, the timeline or metadata. Returns the new revision.
   * Every 20th revision (and any explicit label) also keeps a version for history.
   */
  save(id: number, patch: Partial<Pick<Project, 'name' | 'description' | 'status' | 'category' | 'aspect' | 'resolution' | 'fps' | 'concept' | 'script' | 'storyboard' | 'continuity' | 'settings' | 'timeline'>>, o: { fromJob?: boolean } = {}): { revision: number; updatedAt: string } {
    const cur = this.get(id)
    // Background jobs write results into shots (media, status) while the user may be editing an older
    // copy of the storyboard: keep the job's results instead of letting an autosave erase them.
    if (patch.storyboard && !o.fromJob) {
      const live = new Map(cur.storyboard.scenes.flatMap((s) => s.shots.map((sh) => [sh.id, sh] as const)))
      const liveScene = new Map(cur.storyboard.scenes.map((s) => [s.id, s]))
      patch = {
        ...patch,
        storyboard: {
          ...patch.storyboard,
          scenes: patch.storyboard.scenes.map((sc) => ({
            ...sc,
            thumbId: sc.thumbId ?? liveScene.get(sc.id)?.thumbId ?? null,
            shots: sc.shots.map((sh) => {
              const l = live.get(sh.id)
              if (!l) return sh
              const newer = l.mediaIds.filter((m) => !sh.mediaIds.includes(m) && !(sh as { removed?: number[] }).removed?.includes(m))
              const jobOwned = l.status === 'queued' || l.status === 'generating' || (newer.length > 0 && l.status !== sh.status)
              return { ...sh, mediaIds: [...sh.mediaIds, ...newer], status: jobOwned ? l.status : sh.status }
            })
          }))
        }
      }
    }
    const next = { ...cur, ...patch }
    if (patch.aspect && !(patch.aspect in ASPECTS)) throw new Error('Unknown aspect ratio.')
    if (patch.fps !== undefined && ![24, 25, 30, 50, 60].includes(patch.fps)) throw new Error('Frame rate must be 24, 25, 30, 50 or 60.')
    const t = now()
    const doc = { concept: next.concept, script: next.script, storyboard: next.storyboard, continuity: next.continuity, settings: next.settings }
    const rev = cur.revision + 1
    this.db
      .prepare('UPDATE studio_projects SET name = ?, description = ?, status = ?, category = ?, aspect = ?, resolution = ?, fps = ?, doc = ?, timeline = ?, revision = ?, updated_at = ? WHERE id = ?')
      .run(next.name.trim().slice(0, 120) || cur.name, next.description, next.status, next.category, next.aspect, next.resolution, next.fps, JSON.stringify(doc), JSON.stringify(next.timeline), rev, t, id)
    if (patch.name && patch.name !== cur.name && cur.collectionId) {
      const name = `Video · ${patch.name.trim()}`.slice(0, 80)
      if (!this.d.archive.collectionByName(name)) this.d.archive.saveCollection({ id: cur.collectionId, name })
    }
    if (rev % 20 === 0) this.snapshot(id, 'Autosave')
    this.changed(id, 'saved')
    return { revision: rev, updatedAt: t }
  }

  snapshot(id: number, label: string): ProjectVersion {
    const r = this.rowOf(id)
    const at = now()
    const vid = Number(this.db.prepare('INSERT INTO studio_versions (project_id, revision, label, doc, timeline, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, r.revision, label.slice(0, 120), r.doc, r.timeline, at).lastInsertRowid)
    // Keep the last 50 versions.
    this.db.prepare('DELETE FROM studio_versions WHERE project_id = ? AND id NOT IN (SELECT id FROM studio_versions WHERE project_id = ? ORDER BY id DESC LIMIT 50)').run(id, id)
    return { id: vid, revision: r.revision, label, createdAt: at }
  }

  versions(id: number): ProjectVersion[] {
    return (this.db.prepare('SELECT id, revision, label, created_at FROM studio_versions WHERE project_id = ? ORDER BY id DESC').all(id) as { id: number; revision: number; label: string; created_at: string }[]).map((v) => ({ id: v.id, revision: v.revision, label: v.label, createdAt: v.created_at }))
  }

  /** Restore a version (the current state is kept as a version first, so this can be undone). */
  restoreVersion(id: number, versionId: number): Project {
    const v = this.db.prepare('SELECT * FROM studio_versions WHERE id = ? AND project_id = ?').get(versionId, id) as { doc: string; timeline: string; label: string; created_at: string } | undefined
    if (!v) throw new Error('No such version.')
    this.snapshot(id, 'Before restoring an earlier version')
    this.db.prepare('UPDATE studio_projects SET doc = ?, timeline = ?, revision = revision + 1, updated_at = ? WHERE id = ?').run(v.doc, v.timeline, now(), id)
    this.changed(id, 'restored')
    return this.get(id)
  }

  /** Copies the plan and timeline; assets are shared (Archive items are referenced, not copied). */
  duplicate(id: number): Project {
    const r = this.rowOf(id)
    const t = now()
    const nid = Number(
      this.db
        .prepare('INSERT INTO studio_projects (name, description, status, category, aspect, resolution, fps, doc, timeline, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(`${r.name} (copy)`.slice(0, 120), r.description, r.status === 'complete' ? 'editing' : r.status, r.category, r.aspect, r.resolution, r.fps, r.doc, r.timeline, t, t).lastInsertRowid
    )
    const col = this.ensureCollection(nid)
    const assets = this.db.prepare('SELECT * FROM studio_assets WHERE project_id = ?').all(id) as { media_id: number; role: string; scene_id: string | null; shot_id: string | null }[]
    for (const a of assets.filter((x) => x.role !== 'export')) this.db.prepare('INSERT OR IGNORE INTO studio_assets (project_id, media_id, role, scene_id, shot_id, added_at) VALUES (?, ?, ?, ?, ?, ?)').run(nid, a.media_id, a.role, a.scene_id, a.shot_id, t)
    this.d.archive.addToCollection(col, assets.filter((x) => x.role !== 'export').map((a) => a.media_id))
    this.changed(nid, 'created')
    return this.get(nid)
  }

  setArchived(id: number, archived: boolean): void {
    this.db.prepare('UPDATE studio_projects SET archived_at = ? WHERE id = ?').run(archived ? now() : null, id)
    this.changed(id, 'archived')
  }
  trash(id: number): void {
    this.db.prepare('UPDATE studio_projects SET trashed_at = ? WHERE id = ?').run(now(), id)
    this.changed(id, 'trashed')
  }
  restore(id: number): void {
    this.db.prepare('UPDATE studio_projects SET trashed_at = NULL WHERE id = ?').run(id)
    this.changed(id, 'restored')
  }
  /** Permanently deletes the project record (after confirmation). Its media stays in the Archive. */
  purge(id: number): void {
    const r = this.rowOf(id)
    if (!r.trashed_at) throw new Error('Move the project to the Trash first.')
    for (const j of this.jobs(id).filter((x) => ['queued', 'submitting', 'running', 'downloading'].includes(x.status))) this.cancelJob(j.id)
    this.db.prepare('DELETE FROM studio_projects WHERE id = ?').run(id)
    this.changed(id, 'deleted')
  }

  // ---------------------------------------------------------------- approvals

  approvals(id: number): Approval[] {
    return (this.db.prepare('SELECT * FROM studio_approvals WHERE project_id = ? ORDER BY id').all(id) as { id: number; stage: StageId; decision: Decision; note: string; by: 'user' | 'jarvis'; at: string }[]).map((a) => ({ id: a.id, stage: a.stage, decision: a.decision, note: a.note, at: a.at, by: a.by }))
  }

  /** The latest decision for each stage. */
  gates(id: number): Record<StageId, Decision | null> {
    const out = Object.fromEntries(STAGES.map((s) => [s.id, null])) as Record<StageId, Decision | null>
    for (const a of this.approvals(id)) out[a.stage] = a.decision
    return out
  }
  gateOpen(id: number, stage: StageId): boolean {
    const g = this.gates(id)[stage]
    return g === 'approved' || g === 'skipped'
  }

  /** Approvals are the user's decisions; JARVIS records its own only as notes ("by: jarvis" with decision "changes"). */
  decide(id: number, stage: StageId, decision: Decision, note = '', by: 'user' | 'jarvis' = 'user'): Approval[] {
    const st = STAGES.find((s) => s.id === stage)
    if (!st) throw new Error('Unknown stage.')
    if (decision === 'skipped' && !st.optional) throw new Error(`The ${st.label} stage cannot be skipped.`)
    if (by === 'jarvis' && (decision === 'approved' || decision === 'skipped')) throw new Error('Only you can approve a stage.')
    this.db.prepare('INSERT INTO studio_approvals (project_id, stage, decision, note, by, at) VALUES (?, ?, ?, ?, ?, ?)').run(id, stage, decision, note.slice(0, 1000), by, now())
    if (decision === 'approved' || decision === 'skipped') {
      const next = STATUS_BY_STAGE[stage]
      if (next) this.db.prepare('UPDATE studio_projects SET status = ?, updated_at = ? WHERE id = ?').run(next, now(), id)
      if (stage === 'storyboard') this.save(id, { storyboard: { ...this.get(id).storyboard, scenes: this.get(id).storyboard.scenes.map((s) => ({ ...s, approved: true })) } })
      this.snapshot(id, `${st.label} ${decision}`)
    }
    this.changed(id, 'approval')
    return this.approvals(id)
  }

  // ---------------------------------------------------------------- creative director

  async develop(id: number, idea: string, signal?: AbortSignal): Promise<Project> {
    const p = this.get(id)
    const c = await this.d.director.concept(p, idea, signal)
    const { title, ...concept } = c
    this.save(id, { concept, ...(p.name.startsWith('Untitled') ? { name: title } : {}) })
    this.decide(id, 'concept', 'changes', 'New concept drafted by JARVIS: review and approve.', 'jarvis')
    return this.get(id)
  }
  async writeScript(id: number, signal?: AbortSignal): Promise<Project> {
    const p = this.get(id)
    if (!p.concept.idea && !p.description) throw new Error('Describe the idea first.')
    const script = await this.d.director.script(p, signal)
    this.save(id, { script })
    return this.get(id)
  }
  async buildStoryboard(id: number, signal?: AbortSignal): Promise<Project> {
    const p = this.get(id)
    const r = await this.d.director.storyboard(p, signal)
    // Keep continuity items the user already made (and their reference images).
    const items = [...p.continuity.items, ...r.continuity.items.filter((i) => !p.continuity.items.some((x) => x.name.toLowerCase() === i.name.toLowerCase()))]
    // Shots must point at the kept item (the user's own, with its references), not the draft duplicate.
    const remap = new Map(r.continuity.items.map((i) => [i.id, items.find((x) => x.name.toLowerCase() === i.name.toLowerCase())?.id ?? i.id]))
    const scenes = r.scenes.map((sc) => ({ ...sc, shots: sc.shots.map((sh) => ({ ...sh, characters: sh.characters.map((c) => remap.get(c) ?? c), referenceIds: [...new Set([...sh.referenceIds, ...items.filter((it) => sh.characters.map((c) => remap.get(c) ?? c).includes(it.id)).flatMap((it) => it.referenceIds)])] })) }))
    const style = Object.fromEntries(Object.entries(r.continuity.style).map(([k, v]) => [k, (p.continuity.style as Record<string, string>)[k] || v])) as Project['continuity']['style']
    this.save(id, { storyboard: { scenes, updatedAt: now() }, continuity: { items, style } })
    return this.get(id)
  }
  enhance(prompt: string, o: { projectId?: number; kind: 'video' | 'image'; shotId?: string }, signal?: AbortSignal) {
    const p = o.projectId ? this.get(o.projectId) : undefined
    const shot = p?.storyboard.scenes.flatMap((s) => s.shots).find((s) => s.id === o.shotId)
    const cont = p ? this.continuityText(p, shot?.characters ?? []) : ''
    return this.d.director.enhance(prompt, { project: p, kind: o.kind, continuity: cont }, signal)
  }
  audioPlan(id: number, signal?: AbortSignal) {
    return this.d.director.audioPlan(this.get(id), signal)
  }

  /** Continuity text for a prompt: the style plus the named items' descriptions. */
  continuityText(p: Project, ids: string[]): string {
    const st = p.continuity.style
    const items = p.continuity.items.filter((i) => ids.includes(i.id) || i.kind === 'environment')
    return [st.visual && `style: ${st.visual}`, st.palette && `palette: ${st.palette}`, st.lighting && `lighting: ${st.lighting}`, st.grade && `grade: ${st.grade}`, ...items.map((i) => `${i.name}: ${i.description}`)].filter(Boolean).join('; ')
  }

  async rememberPreference(text: string): Promise<string> {
    if (!this.d.remember) throw new Error('Memory is not available.')
    return this.d.remember(`Video production preference: ${text.trim().replace(/\.$/, '')}.`)
  }

  // ---------------------------------------------------------------- assets

  assets(id: number): (MediaItem & { role: string; sceneId: string | null; shotId: string | null })[] {
    const rows = this.db.prepare('SELECT media_id, role, scene_id, shot_id FROM studio_assets WHERE project_id = ? ORDER BY added_at DESC').all(id) as { media_id: number; role: string; scene_id: string | null; shot_id: string | null }[]
    return rows.map((r) => {
      const it = this.d.archive.get(r.media_id, 200)
      return it ? { ...it, role: r.role, sceneId: r.scene_id, shotId: r.shot_id } : null
    }).filter((x): x is NonNullable<typeof x> => !!x && !x.trashedAt)
  }

  link(id: number, mediaIds: number[], role: string, at: { sceneId?: string | null; shotId?: string | null } = {}): number {
    const col = this.ensureCollection(id)
    const t = now()
    let n = 0
    for (const m of mediaIds) n += this.db.prepare('INSERT OR IGNORE INTO studio_assets (project_id, media_id, role, scene_id, shot_id, added_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, m, role.slice(0, 30), at.sceneId ?? null, at.shotId ?? null, t).changes
    this.d.archive.addToCollection(col, mediaIds)
    this.changed(id, 'assets')
    return n
  }
  unlink(id: number, mediaIds: number[]): void {
    for (const m of mediaIds) this.db.prepare('DELETE FROM studio_assets WHERE project_id = ? AND media_id = ?').run(id, m)
    this.changed(id, 'assets')
  }
  /** Import files (picked, dropped, recorded) into the Archive and link them to the project. */
  async importFiles(id: number, paths: string[], role: string): Promise<{ ids: number[]; skipped: { name: string; reason: string }[] }> {
    const r = await this.d.archive.importPaths(paths, 'upload')
    const ids = [...r.added, ...r.duplicates.map((x) => x.existingId)]
    const p = this.get(id)
    for (const m of r.added) this.d.archive.setProvenance(m, { generated: false, project: { id, name: p.name }, role, at: now() })
    if (ids.length) this.link(id, ids, role)
    return { ids, skipped: r.skipped }
  }
  async importBytes(id: number, bytes: Buffer, name: string, role: string, prov: Partial<Provenance> = {}): Promise<number> {
    const p = this.get(id)
    const r = await this.d.archive.importBytes(bytes, name, prov.generated ? 'generated' : 'upload', { generated: false, ...prov, project: { id, name: p.name }, role, at: now() })
    this.link(id, [r.id], role)
    return r.id
  }

  // ---------------------------------------------------------------- providers

  providerInfo(): ProviderInfo[] {
    const s = { ...DEFAULT_STUDIO_SETTINGS, ...this.d.settings() }
    return this.d.providers().map((p) => {
      const configured = p.configured()
      const test = this.d.lastTest?.(PLUGIN_OF[p.id] ?? p.id) ?? null
      return {
        id: p.id,
        name: p.name,
        kind: p.kind,
        local: p.local,
        configured,
        enabled: !s.disabled.includes(p.id),
        models: p.models,
        keySetting: p.secret ? `plugins:${PLUGIN_OF[p.id] ?? p.id}` : null,
        status: p.local ? (configured ? 'Ready on this Mac (free)' : 'Unavailable on this computer') : !configured ? 'No API key' : test ? (test.ok ? 'Key verified' : `Last test failed: ${test.detail}`) : 'Key stored, not tested yet',
        lastTest: test,
        docs: p.docs,
        verified: p.verified
      }
    })
  }

  provider(id: string): MediaProvider {
    const p = this.d.providers().find((x) => x.id === id)
    if (!p) throw new Error(`Unknown provider “${id}”.`)
    return p
  }

  /** Estimated spend this calendar month (actual cost when the provider reported it). */
  monthSpend(): number {
    const start = new Date()
    start.setDate(1)
    start.setHours(0, 0, 0, 0)
    const rows = this.db.prepare(`SELECT request, estimate_usd FROM studio_jobs WHERE created_at >= ? AND status NOT IN ('failed','cancelled','awaiting_approval')`).all(start.toISOString()) as { request: string; estimate_usd: number | null }[]
    return Math.round(rows.reduce((t, r) => t + ((JSON.parse(r.request) as { actualUsd?: number }).actualUsd ?? r.estimate_usd ?? 0), 0) * 100) / 100
  }

  // ---------------------------------------------------------------- generation jobs

  private toJob(r: JobRow): StudioJob {
    return { id: r.id, projectId: r.project_id, kind: r.kind, provider: r.provider, model: r.model, status: r.status, request: JSON.parse(r.request), providerJobId: r.provider_job_id, progress: r.progress, estimateUsd: r.estimate_usd, error: r.error, outputIds: JSON.parse(r.output_ids), createdAt: r.created_at, updatedAt: r.updated_at }
  }
  jobs(projectId?: number, limit = 100): StudioJob[] {
    const rows = (projectId ? this.db.prepare('SELECT * FROM studio_jobs WHERE project_id = ? ORDER BY id DESC LIMIT ?').all(projectId, limit) : this.db.prepare('SELECT * FROM studio_jobs ORDER BY id DESC LIMIT ?').all(limit)) as JobRow[]
    return rows.map((r) => this.toJob(r))
  }
  job(id: number): StudioJob {
    const r = this.db.prepare('SELECT * FROM studio_jobs WHERE id = ?').get(id) as JobRow | undefined
    if (!r) throw new Error('No such job.')
    return this.toJob(r)
  }
  private setJob(id: number, patch: Partial<{ status: StudioJob['status']; provider_job_id: string | null; progress: number | null; error: string | null; output_ids: string; request: string; estimate_usd: number | null; engine_job_id: string }>): StudioJob {
    const keys = Object.keys(patch)
    this.db.prepare(`UPDATE studio_jobs SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...keys.map((k) => (patch as Record<string, unknown>)[k]), now(), id)
    const j = this.job(id)
    this.d.emit({ type: 'studio-job', job: j })
    return j
  }

  /**
   * Queue a generation. Paid jobs need `confirm: true`: the user saw the provider, model and estimated
   * cost and agreed (the UI's confirmation, or the approval card when the request came from chat).
   */
  queueGeneration(q: { projectId: number; kind: Exclude<JobKind, 'render'>; provider: string; model: string; prompt: string; negativePrompt?: string; seconds?: number; aspect?: Aspect; referenceIds?: number[]; sceneId?: string; shotId?: string; voice?: string; audio?: boolean; confirm?: boolean; consent?: boolean; origin?: 'user' | 'jarvis'; originalPrompt?: string; placeAt?: number | null }): StudioJob {
    const p = this.get(q.projectId)
    const prov = this.provider(q.provider)
    const s = { ...DEFAULT_STUDIO_SETTINGS, ...this.d.settings() }
    if (s.disabled.includes(prov.id)) throw new Error(`${prov.name} is switched off in Production Settings.`)
    if (!prov.configured()) throw new Error(`${prov.name} is not set up: add its API key in Settings → Plugins & Integrations.`)
    const model = prov.models.find((m) => m.id === q.model)
    if (!model) throw new Error(`${prov.name} has no model “${q.model}”.`)
    const prompt = q.prompt.trim()
    if (!prompt) throw new Error('Write a prompt first.')
    const screen = screenPrompt(prompt)
    if (screen.block) throw new Error(screen.block)
    // Real people: generation needs the user's confirmation that they have consent (or it's themselves).
    const refItems = (q.referenceIds ?? []).map((i) => p.continuity.items.find((c) => c.referenceIds.includes(i))).filter(Boolean)
    if ((screen.likeness || refItems.some((c) => c!.kind === 'character' && c!.consent === 'unconfirmed')) && !q.consent) throw new Error('This depicts a real person. Confirm you have their consent (or that it is you) before generating.')
    const aspect = q.aspect ?? p.aspect
    if (q.kind === 'video' || q.kind === 'image') {
      if (!model.ratios?.[aspect]) throw new Error(`${model.label} cannot make ${aspect}. Supported: ${Object.keys(model.ratios ?? {}).join(', ')}.`)
      if (q.kind === 'video' && !(q.referenceIds?.length) && !model.capabilities.includes('text-to-video')) throw new Error(`${model.label} needs a start image.`)
    }
    const est = prov.local ? 0 : estimateUsd(model, { seconds: q.kind === 'video' ? q.seconds ?? model.durations?.[0] : undefined, images: q.kind === 'image' ? 1 : undefined, chars: q.kind === 'voice' ? prompt.length : undefined })
    if (!prov.local) {
      if (!q.confirm) throw new Error(`Paid generation needs your confirmation: ${prov.name} ${model.label}${est !== null ? `, estimated $${est.toFixed(2)}` : ' (the provider publishes no per-item price)'}.`)
      const spent = this.monthSpend()
      if (spent + (est ?? 0) > s.monthlyUsd) throw new Error(`This would exceed your monthly studio budget ($${spent.toFixed(2)} of $${s.monthlyUsd.toFixed(2)} used). Raise it in Production Settings if you want to continue.`)
    }
    // Rate limits (all providers, all projects): protects against runaway loops and accidental floods.
    const recent = (ms: number) => (this.db.prepare(`SELECT count(*) AS n FROM studio_jobs WHERE kind != 'render' AND created_at >= ?`).get(new Date(Date.now() - ms).toISOString()) as { n: number }).n
    if (recent(60_000) >= RATE.perMinute) throw new Error(`Slow down: at most ${RATE.perMinute} generations a minute. Try again shortly.`)
    if (recent(3_600_000) >= RATE.perHour) throw new Error(`The studio’s limit of ${RATE.perHour} generations an hour was reached. Try again later.`)
    const t = now()
    const request = { prompt, originalPrompt: q.originalPrompt ?? null, negativePrompt: q.negativePrompt ?? '', seconds: q.seconds ?? null, aspect, referenceIds: q.referenceIds ?? [], sceneId: q.sceneId ?? null, shotId: q.shotId ?? null, voice: q.voice ?? null, audio: q.audio ?? false, consent: !!q.consent, origin: q.origin ?? 'user', placeAt: typeof q.placeAt === 'number' && q.placeAt >= 0 ? Math.round(q.placeAt) : null }
    const id = Number(this.db.prepare('INSERT INTO studio_jobs (project_id, kind, provider, model, status, request, estimate_usd, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(q.projectId, q.kind, prov.id, model.id, 'queued', JSON.stringify(request), est, t, t).lastInsertRowid)
    if (q.shotId) this.setShot(q.projectId, q.shotId, (sh) => ({ ...sh, status: 'queued' }))
    const e = this.d.jobs.create({ kind: 'studio', title: `${KIND_LABEL[q.kind]}: ${prompt.slice(0, 60)}`, objective: `${prov.name} ${model.label} for “${p.name}”`, payload: { studioJobId: id }, maxAttempts: 3, origin: q.origin ?? 'user' })
    return this.setJob(id, { engine_job_id: e.id })
  }

  private setShot(projectId: number, shotId: string, f: (s: Project['storyboard']['scenes'][number]['shots'][number]) => Project['storyboard']['scenes'][number]['shots'][number]): void {
    const p = this.get(projectId)
    let found = false
    const scenes = p.storyboard.scenes.map((sc) => ({ ...sc, shots: sc.shots.map((sh) => (sh.id === shotId ? ((found = true), f(sh)) : sh)) }))
    if (found) this.save(projectId, { storyboard: { ...p.storyboard, scenes } }, { fromJob: true })
  }

  cancelJob(id: number): StudioJob {
    const j = this.job(id)
    if (['succeeded', 'failed', 'cancelled'].includes(j.status)) return j
    this.running.get(id)?.abort()
    const prov = this.d.providers().find((x) => x.id === j.provider)
    if (j.providerJobId && prov?.cancel) void prov.cancel(j.providerJobId).catch((e) => this.d.log('studio: provider cancel failed', e))
    const row = this.db.prepare('SELECT engine_job_id FROM studio_jobs WHERE id = ?').get(id) as { engine_job_id: string | null }
    if (row.engine_job_id) {
      try {
        this.d.jobs.cancel(row.engine_job_id, 'Cancelled in the Video Creation Centre')
      } catch {
        /* already finished */
      }
    }
    if (typeof j.request.shotId === 'string') this.setShot(j.projectId, j.request.shotId, (sh) => ({ ...sh, status: sh.mediaIds.length ? 'ready' : 'none' }))
    return this.setJob(id, { status: 'cancelled', error: 'Cancelled by you' })
  }

  /** Engine runner for a studio job (generation or render). Resumes polling when a provider id exists. */
  async run(studioJobId: number, signal: AbortSignal): Promise<{ result: string; verified: boolean }> {
    const j = this.job(studioJobId)
    if (j.status === 'cancelled') return { result: 'Cancelled.', verified: true }
    if (j.status === 'succeeded') return { result: 'Already finished.', verified: true }
    // Never re-run a failed generation on its own: the user decides whether to pay for another try.
    if (j.status === 'failed') throw Object.assign(new Error(j.error ?? 'Failed'), { permanent: true })
    const ctrl = new AbortController()
    const abort = () => ctrl.abort()
    signal.addEventListener('abort', abort, { once: true })
    this.running.set(studioJobId, ctrl)
    try {
      if (j.kind === 'render') return await this.runRender(j, ctrl.signal)
      return await this.runGeneration(j, ctrl.signal)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      const cur = this.job(studioJobId)
      if (cur.status === 'cancelled') return { result: 'Cancelled.', verified: true }
      // A timeout while waiting on a provider job: keep its id so the next attempt resumes polling.
      if (signal.aborted && cur.providerJobId) {
        this.setJob(studioJobId, { status: 'running', error: 'Still waiting for the provider; will keep checking.' })
        throw e
      }
      this.setJob(studioJobId, { status: 'failed', error: msg })
      if (typeof j.request.shotId === 'string') this.setShot(j.projectId, j.request.shotId, (sh) => ({ ...sh, status: 'failed' }))
      throw Object.assign(e instanceof Error ? e : new Error(msg), { permanent: true })
    } finally {
      signal.removeEventListener('abort', abort)
      this.running.delete(studioJobId)
    }
  }

  private async runGeneration(j: StudioJob, signal: AbortSignal): Promise<{ result: string; verified: boolean }> {
    const prov = this.provider(j.provider)
    const r = j.request as { prompt: string; negativePrompt: string; seconds: number | null; aspect: Aspect; referenceIds: number[]; voice: string | null; audio: boolean; sceneId: string | null; shotId: string | null }
    let outputs: Output[] = []
    let providerId = j.providerJobId
    let cost: number | null = null
    // Interrupted while submitting (JARVIS quit or crashed mid-request): the provider may already have
    // accepted — and charged for — the generation. Never resubmit on our own; the user decides.
    if (!providerId && j.status === 'submitting')
      throw Object.assign(new Error('Interrupted while sending the request to the provider. It may or may not have been accepted (and charged); check the provider before trying again.'), { permanent: true })
    if (!providerId) {
      const images: { bytes: Buffer; mime: string }[] = []
      for (const id of r.referenceIds.slice(0, 3)) {
        const it = this.d.archive.get(id)
        if (!it || it.kind !== 'photo') continue
        const { readFileSync } = await import('node:fs')
        // Providers take JPEG/PNG/WebP: use the converted preview for HEIC/TIFF, the thumbnail for very large files.
        const path = this.d.archive.originalPath(id)
        const web = ['jpg', 'jpeg', 'png', 'webp'].includes(it.ext) && it.size < 3_000_000
        images.push(web ? { bytes: readFileSync(path), mime: it.mime === 'image/jpg' ? 'image/jpeg' : it.mime } : { bytes: readFileSync(this.d.archive.thumbPath(id) ?? path), mime: 'image/jpeg' })
      }
      this.setJob(j.id, { status: 'submitting', progress: 0 })
      const s = await prov.submit({ kind: j.kind, model: j.model ?? '', prompt: r.prompt, negativePrompt: r.negativePrompt || undefined, seconds: r.seconds ?? undefined, aspect: r.aspect, images, voice: r.voice ?? undefined, audio: r.audio }, signal)
      providerId = s.id
      // Persist the provider's job id before anything else can fail, so we never submit twice.
      this.setJob(j.id, { status: s.outputs ? 'downloading' : 'running', provider_job_id: providerId, ...(s.estimateUsd != null ? { estimate_usd: s.estimateUsd } : {}) })
      if (s.outputs) outputs = s.outputs
    }
    if (shotId(r)) this.setShot(j.projectId, r.shotId!, (sh) => ({ ...sh, status: 'generating' }))
    if (!outputs.length) {
      if (!providerId || !prov.poll) throw new Error('The provider returned nothing to wait for.')
      for (;;) {
        if (signal.aborted) throw new Error('timeout')
        const st = await prov.poll(providerId, signal)
        if (st.status === 'succeeded') {
          cost = st.costUsd ?? null
          this.setJob(j.id, { status: 'downloading', progress: 1 })
          outputs = st.outputs ?? []
          for (const u of st.urls ?? []) outputs.push({ bytes: await fetchBytes(u, signal), ext: extOf(u, j.kind === 'image' ? 'png' : 'mp4') })
          break
        }
        if (st.status === 'failed') throw new Error(`${prov.name}: ${st.error ?? 'generation failed'}`)
        if (st.status === 'cancelled') {
          this.setJob(j.id, { status: 'cancelled', error: 'Cancelled at the provider' })
          return { result: 'Cancelled at the provider.', verified: true }
        }
        this.setJob(j.id, { status: 'running', progress: st.progress ?? null })
        await sleep(this.d.pollMs ?? 5000, signal)
      }
    }
    if (!outputs.length) throw new Error(`${prov.name} reported success but returned no media.`)
    // Archive each output, then validate what was actually saved (readable, right kind, real duration).
    const p = this.get(j.projectId)
    const ids: number[] = []
    for (const [i, o] of outputs.entries()) {
      const name = `${p.name} · ${KIND_LABEL[j.kind]} ${new Date().toISOString().slice(0, 19).replace('T', ' ').replace(/:/g, '.')}${outputs.length > 1 ? ` (${i + 1})` : ''}.${o.ext}`
      const imp = await this.d.archive.importBytes(o.bytes, name, 'generated', { generated: !prov.local, provider: prov.name, model: j.model ?? undefined, prompt: r.prompt, project: { id: p.id, name: p.name }, role: ROLE_OF[j.kind], at: now(), license: prov.local ? 'Generated on this Mac' : `Generated with ${prov.name}; see the provider’s terms for usage rights.` })
      ids.push(imp.id)
    }
    await this.d.archive.idle()
    const want = j.kind === 'video' ? 'video' : j.kind === 'image' ? 'photo' : 'audio'
    const bad = ids.map((id) => this.d.archive.get(id)!).filter((it) => !it || it.status !== 'ready' || it.kind !== want || ((want === 'video' || want === 'audio') && !(it.durationMs && it.durationMs > 0)))
    if (bad.length) throw new Error(`The downloaded ${want} did not pass validation (${bad[0]?.error ?? 'unreadable or wrong type'}).`)
    this.link(j.projectId, ids, ROLE_OF[j.kind], { sceneId: r.sceneId, shotId: r.shotId })
    if (r.shotId) this.setShot(j.projectId, r.shotId, (sh) => ({ ...sh, status: 'ready', mediaIds: [...sh.mediaIds, ...ids] }))
    if (r.sceneId && j.kind !== 'voice' && j.kind !== 'sfx' && j.kind !== 'music') {
      const cur = this.get(j.projectId)
      const scenes = cur.storyboard.scenes.map((sc) => (sc.id === r.sceneId && !sc.thumbId ? { ...sc, thumbId: ids[0] } : sc))
      this.save(j.projectId, { storyboard: { ...cur.storyboard, scenes } }, { fromJob: true })
    }
    // Placed on the timeline when the user asked for it (e.g. a voiceover at a scene's start).
    if (typeof j.request.placeAt === 'number') this.appendToTimeline(j.projectId, ids, j.request.placeAt)
    const req = { ...j.request, ...(cost !== null ? { actualUsd: cost } : {}) }
    this.setJob(j.id, { status: 'succeeded', output_ids: JSON.stringify(ids), progress: 1, error: null, request: JSON.stringify(req) })
    return { result: `${KIND_LABEL[j.kind]} ready (${ids.length} item${ids.length === 1 ? '' : 's'} in the Archive).`, verified: true }
  }

  // ---------------------------------------------------------------- rendering

  /** Validation report for the render button (and the Brain). */
  check(id: number): { issues: ReturnType<typeof validateTimeline>; durationMs: number } {
    const p = this.get(id)
    const issues = validateTimeline(p.timeline, (m) => {
      const it = this.d.archive.get(m)
      return !!it && !it.trashedAt && it.status !== 'pending'
    })
    return { issues, durationMs: timelineDuration(p.timeline) }
  }

  queueRender(id: number, o: { quality: 'final' | 'preview'; origin?: 'user' | 'jarvis' }): StudioJob {
    if (!this.d.native.available) throw new Error('The renderer (jarvis-native) is not available on this computer.')
    const p = this.get(id)
    const { issues, durationMs } = this.check(id)
    const errors = issues.filter((i) => i.level === 'error')
    if (errors.length) throw new Error(`Fix these before rendering: ${errors.map((e) => e.message).join(' ')}`)
    if (o.quality === 'final' && !this.gateOpen(id, 'final-render')) throw new Error('The final render needs your approval first (Final render stage).')
    if (this.jobs(id).some((j) => j.kind === 'render' && ['queued', 'running'].includes(j.status))) throw new Error('A render of this project is already running.')
    const t = now()
    const size = frameSize(p.aspect, o.quality === 'preview' ? '720p' : p.resolution)
    const request = { quality: o.quality, ...size, fps: p.fps, durationMs, revision: p.revision, origin: o.origin ?? 'user' }
    const jid = Number(this.db.prepare('INSERT INTO studio_jobs (project_id, kind, provider, model, status, request, estimate_usd, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(id, 'render', 'jarvis-render', null, 'queued', JSON.stringify(request), 0, t, t).lastInsertRowid)
    const e = this.d.jobs.create({ kind: 'studio', title: `Render ${o.quality === 'final' ? 'final' : 'preview'}: ${p.name}`, objective: `${size.width}×${size.height} ${p.fps} fps MP4`, payload: { studioJobId: jid }, maxAttempts: 1, origin: o.origin ?? 'user' })
    this.db.prepare(`UPDATE studio_projects SET status = 'rendering' WHERE id = ? AND status != 'complete'`).run(id)
    return this.setJob(jid, { engine_job_id: e.id })
  }

  /** The render plan for the native renderer: the timeline resolved to files, with audio envelopes. */
  plan(p: Project, size: { width: number; height: number }, fps: number, durationMs: number, outPath: string, quality: string): Record<string, unknown> {
    const tl = p.timeline
    const vTracks = tl.tracks.filter((t) => t.kind === 'video' && !t.hidden)
    const tTracks = tl.tracks.filter((t) => t.kind === 'text' && !t.hidden)
    const video: Record<string, unknown>[] = []
    const audio: Record<string, unknown>[] = []
    const text: Record<string, unknown>[] = []
    for (const c of tl.clips) {
      const tr = tl.tracks.find((t) => t.id === c.trackId)
      if (!tr) continue
      if (tr.kind === 'text' && !tr.hidden && c.text) {
        text.push({ start: c.start, end: c.start + clipDuration(c), body: c.text.body, size: c.text.size, color: c.text.color, bold: c.text.weight === 'bold', align: c.text.align, box: c.text.box, subtitle: c.text.subtitle, x: c.x, y: c.y, opacity: c.opacity, fadeIn: c.fadeIn, fadeOut: c.fadeOut, z: tTracks.indexOf(tr) })
        continue
      }
      if (c.mediaId === null) continue
      const it = this.d.archive.get(c.mediaId)
      if (!it) continue
      const path = this.d.archive.originalPath(c.mediaId)
      if (tr.kind === 'video' && !tr.hidden && it.kind !== 'audio') {
        video.push({ id: c.id, path, kind: it.kind === 'photo' ? 'image' : 'video', start: c.start, in: c.in, out: c.out, speed: c.speed, z: vTracks.indexOf(tr) * 1000 + Math.round(c.start / 1000), x: c.x, y: c.y, scale: c.scale, rotation: c.rotation, crop: c.crop, opacity: c.opacity, brightness: c.brightness, contrast: c.contrast, saturation: c.saturation, fadeIn: c.fadeIn, fadeOut: c.fadeOut, transition: c.transition, keyframes: c.keyframes.filter((k) => k.prop !== 'volume') })
      }
      // Audio: audio clips and the sound of video clips (unless the track is muted).
      if (!tr.muted && (tr.kind === 'audio' || (tr.kind === 'video' && it.kind === 'video' && it.hasAudio))) {
        audio.push({ path, start: c.start, in: c.in, out: c.out, speed: c.speed, envelope: audioEnvelope(tl, c) })
      }
    }
    return { out: outPath, width: size.width, height: size.height, fps, durationMs, video, text, audio, quality }
  }

  private async runRender(j: StudioJob, signal: AbortSignal): Promise<{ result: string; verified: boolean }> {
    const p = this.get(j.projectId)
    const r = j.request as { quality: 'final' | 'preview'; width: number; height: number; fps: number; durationMs: number }
    const dir = join(this.d.dataDir, 'studio-renders')
    mkdirSync(dir, { recursive: true })
    const safe = p.name.replace(/[^\p{L}\p{N} _-]+/gu, '').trim().slice(0, 60) || 'Video'
    const stamp = new Date().toISOString().slice(0, 19).replace('T', ' ').replace(/:/g, '.')
    const out = join(dir, `${safe} — ${r.quality === 'final' ? 'Final' : 'Preview'} ${stamp}.mp4`)
    this.setJob(j.id, { status: 'running', progress: 0 })
    let lastEmit = 0
    try {
      const res = await this.d.native.stream(
        'video-render',
        this.plan(p, r, r.fps, r.durationMs, out, r.quality),
        (o) => {
          if (typeof o.progress === 'number' && Date.now() - lastEmit > 400) {
            lastEmit = Date.now()
            this.setJob(j.id, { progress: Math.min(0.99, o.progress) })
          }
        },
        signal
      )
      if (!res.done) throw new Error('The renderer stopped without finishing.')
      // Validate: the file exists, has the expected length and frame size.
      const st = statSync(out)
      if (st.size < 1000) throw new Error('The rendered file is empty.')
      if (Math.abs(Number(res.durationMs) - r.durationMs) > 1500) throw new Error(`The rendered video is ${Number(res.durationMs) / 1000}s but the timeline is ${r.durationMs / 1000}s.`)
      if (Number(res.width) !== r.width || Number(res.height) !== r.height) throw new Error(`The rendered frame is ${res.width}×${res.height}, expected ${r.width}×${r.height}.`)
      const imp = await this.d.archive.importPaths([out], 'upload')
      const id = imp.added[0] ?? imp.duplicates[0]?.existingId
      if (!id) throw new Error(`The render could not be saved to the Archive: ${imp.skipped[0]?.reason ?? 'unknown error'}`)
      this.d.archive.setProvenance(id, { generated: false, provider: 'JARVIS renderer (AVFoundation)', project: { id: p.id, name: p.name }, role: 'export', at: now(), license: 'Contains the project’s media; usage rights follow each source.' })
      this.d.archive.update(id, { tags: ['video export', r.quality === 'final' ? 'final' : 'preview', safe.toLowerCase()], description: `${r.quality === 'final' ? 'Final' : 'Preview'} render of “${p.name}” (${r.width}×${r.height}, ${r.fps} fps).` })
      await this.d.archive.idle()
      this.link(p.id, [id], r.quality === 'final' ? 'export' : 'preview')
      rmSync(out, { force: true }) // the Archive holds its own copy
      if (r.quality === 'final') this.db.prepare(`UPDATE studio_projects SET status = 'complete', updated_at = ? WHERE id = ?`).run(now(), p.id)
      else this.db.prepare(`UPDATE studio_projects SET status = CASE WHEN status = 'rendering' THEN 'editing' ELSE status END WHERE id = ?`).run(p.id)
      this.setJob(j.id, { status: 'succeeded', progress: 1, output_ids: JSON.stringify([id]), error: null })
      this.changed(p.id, 'render')
      return { result: `Rendered ${r.width}×${r.height} (${(Number(res.durationMs) / 1000).toFixed(1)} s, ${(st.size / 1e6).toFixed(1)} MB) and saved to the Archive.`, verified: true }
    } catch (e) {
      rmSync(out, { force: true })
      this.db.prepare(`UPDATE studio_projects SET status = CASE WHEN status = 'rendering' THEN 'editing' ELSE status END WHERE id = ?`).run(p.id)
      if (signal.aborted) {
        this.setJob(j.id, { status: 'cancelled', error: 'Render cancelled' })
        return { result: 'Render cancelled.', verified: true }
      }
      throw e
    }
  }

  /** Dashboard data: storage used by studio assets, recently generated media, production activity. */
  overview(): { bytes: number; assets: number; generated: MediaItem[]; activity: { at: string; text: string; projectId: number }[] } {
    const sz = this.db.prepare('SELECT count(DISTINCT a.media_id) AS n, coalesce(sum(m.size), 0) AS b FROM (SELECT DISTINCT media_id FROM studio_assets) a JOIN media_items m ON m.id = a.media_id WHERE m.trashed_at IS NULL').get() as { n: number; b: number }
    const gen = (this.db.prepare(`SELECT DISTINCT a.media_id AS id FROM studio_assets a JOIN media_items m ON m.id = a.media_id WHERE a.role IN ('generated','storyboard','voiceover','music','sfx','export','preview') AND m.trashed_at IS NULL ORDER BY a.added_at DESC LIMIT 40`).all() as { id: number }[]).map((r) => this.d.archive.get(r.id, 100)).filter((x): x is MediaItem => !!x && (x.source === 'generated' || x.provenance?.role === 'export')).slice(0, 12)
    const names = new Map((this.db.prepare('SELECT id, name FROM studio_projects').all() as { id: number; name: string }[]).map((r) => [r.id, r.name]))
    const ap = (this.db.prepare('SELECT project_id, stage, decision, by, at FROM studio_approvals ORDER BY id DESC LIMIT 15').all() as { project_id: number; stage: string; decision: string; by: string; at: string }[]).map((a) => ({ at: a.at, projectId: a.project_id, text: `${names.get(a.project_id) ?? 'Project'}: ${STAGES.find((s) => s.id === a.stage)?.label ?? a.stage} ${a.decision}${a.by === 'jarvis' ? ' (JARVIS)' : ''}` }))
    const jb = this.jobs(undefined, 15).map((j) => ({ at: j.updatedAt, projectId: j.projectId, text: `${names.get(j.projectId) ?? 'Project'}: ${KIND_LABEL[j.kind]} ${j.status.replace('_', ' ')}${j.error && j.status === 'failed' ? ` — ${j.error.slice(0, 80)}` : ''}` }))
    return { bytes: sz.b, assets: sz.n, generated: gen, activity: [...ap, ...jb].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 20) }
  }

  /** Add archive media to the timeline at the end of the right track (used by the Brain and quick actions). */
  appendToTimeline(id: number, mediaIds: number[], at?: number): Timeline {
    const p = this.get(id)
    const tl = structuredClone(p.timeline)
    for (const m of mediaIds) {
      const it = this.d.archive.get(m)
      if (!it) continue
      const track = tl.tracks.find((t) => (it.kind === 'audio' ? t.kind === 'audio' && t.role === (this.assets(id).find((a) => a.id === m)?.role === 'music' ? 'music' : this.assets(id).find((a) => a.id === m)?.role === 'sfx' ? 'sfx' : 'voice') : t.kind === 'video'))
      if (!track) continue
      const end = at ?? tl.clips.filter((c) => c.trackId === track.id).reduce((mx, c) => Math.max(mx, c.start + clipDuration(c)), 0)
      const dur = it.kind === 'photo' ? 4000 : it.durationMs ?? 4000
      tl.clips.push(newClip({ trackId: track.id, mediaId: m, start: end, out: dur, label: it.name, source: it.kind === 'photo' ? 'image' : it.kind === 'audio' ? 'audio' : 'video' }))
    }
    this.save(id, { timeline: tl })
    return tl
  }
}

/** Generation rate limits (renders are not limited: they are local and free). */
export const RATE = { perMinute: 6, perHour: 60 }

const KIND_LABEL: Record<JobKind, string> = { video: 'Video', image: 'Image', voice: 'Voiceover', sfx: 'Sound effect', music: 'Music', render: 'Render' }
const ROLE_OF: Record<JobKind, string> = { video: 'generated', image: 'storyboard', voice: 'voiceover', sfx: 'sfx', music: 'music', render: 'export' }
const shotId = (r: { shotId: string | null }) => !!r.shotId

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms)
    signal.addEventListener('abort', () => (clearTimeout(t), resolve()), { once: true })
  })
}
