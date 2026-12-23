// SCIENTIFIC INTELLIGENCE — Planet Discovery research engine (main process).
//
// An autonomous but bounded research agent: a persistent task queue (survives restarts; running
// tasks resume from checkpoints; failures retry with backoff) driven by a resource-aware scheduler.
// It (1) keeps NASA Exoplanet Archive catalogue snapshots with versions and change detection,
// (2) ingests the research literature for a rolling window (arXiv astro-ph.EP month by month, NASA
// NTRS reports, ADS when the user supplies a token) with duplicate prevention, entity extraction and
// full-text search, (3) lists TESS 2-minute light curves sector by sector, downloads them within
// hourly limits and runs the documented transit pipeline, (4) creates and vets candidates, cross-
// matches catalogues and literature, revisits candidates with new sectors, and (5) reports through
// the event log, notifications, the daily briefing and shared memory.
//
// Transparency rules: every count shown is a count of rows actually processed; every candidate field
// is labelled measured/estimated/catalogue/unknown; "confirmed" only ever comes from the archive.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import type { MainEvent } from '@shared/types'
import { assess, priority as priorityOf, relate, statusFor } from '@shared/science/assess'
import { ALGORITHM_VERSION, DEFAULT_PARAMS, equilibriumTemp, type AnalysisParams, type TransitFit, type Vetting } from '@shared/science/transit'
import { DEFAULT_SCIENCE_SETTINGS, STATUS_LABEL, STATUS_SOURCE, STATUSES, type AnalysisRunView, type CandidateStatus, type CandidateView, type CatalogMatch, type DocumentView, type ScienceOverview, type ScienceSettings, type TaskKind, type TaskView } from '@shared/science/types'
import { adsSearch, arxivMonth, arxivRecent, downloadLightCurve, extractEntities, fetchCatalog, Http, lcUri, lcUrl, listSector, ntrsSearch, sectorsForTic, sectorsInWindow, SOURCE_NAME, tapUrl, type CatalogRow, type Paper, type SourceId } from './sources'
import { runPipeline, type PipelineResult } from './analyse'

export interface ScienceDeps {
  db: Database.Database
  dataDir: string
  emit: (e: MainEvent) => void
  log: (m: string, e?: unknown) => void
  http?: Http
  notify?: (title: string, body: string, level: 'info' | 'warn' | 'error') => void
  memory?: { get(id: number): { id: number; content: string; status: string } | null; add(text: string): Promise<number | null>; update(id: number, text: string): void }
  /** On-device embedding model (shared with Memory) for semantic library search. */
  embedder?: () => Promise<{ embed(t: string[]): Promise<Float32Array[]>; embedQuery(t: string[]): Promise<Float32Array[]> } | null>
  pdfText?: (path: string) => Promise<string>
  adsToken?: () => string | null
  /** 1-minute load average divided by cores, and whether the Mac runs on battery. */
  load?: () => number
  onBattery?: () => boolean
  complete?: (p: { system: string; prompt: string; maxTokens?: number }) => Promise<string>
  now?: () => Date
  params?: Partial<AnalysisParams>
}

type TaskRow = { id: number; kind: TaskKind; key: string; status: TaskView['status']; priority: number; attempts: number; reason: string; checkpoint: string; error: string | null; result: string | null; not_before: string | null; created_at: string; started_at: string | null; finished_at: string | null }
type CandRow = { id: number; code: string; tic: number; status: CandidateStatus; period: number; t0: number; duration: number; depth: number; depth_err: number; snr: number; sde: number; n_transits: number; sectors: string; supporting_sectors: number; star: string; derived: string; assessment: string; matches: string; priority: number; best_run_id: number | null; memory_id: number | null; memory_suppressed: number; created_at: string; updated_at: string; last_analysed_at: string | null }

const J = <T>(v: string | null | undefined, d: T): T => {
  if (!v) return d
  try {
    return JSON.parse(v) as T
  } catch {
    return d
  }
}
const MAX_ATTEMPTS = 4

export class ScienceService {
  readonly http: Http
  private timer: NodeJS.Timeout | null = null
  private busy = false
  private stopped = false
  private current: { id: number; kind: TaskKind; key: string; since: number } | null = null
  readonly params: AnalysisParams

  constructor(private d: ScienceDeps) {
    this.http = d.http ?? new Http()
    this.params = { ...DEFAULT_PARAMS, ...d.params }
    mkdirSync(this.cacheDir, { recursive: true })
    // Resume after interruption: tasks that were running when JARVIS stopped go back to the queue
    // (their checkpoints are kept).
    this.db.prepare("UPDATE sci_tasks SET status = 'queued', started_at = NULL WHERE status = 'running'").run()
  }

  // ---------------------------------------------------------------- plumbing

  private get db() {
    return this.d.db
  }
  private get cacheDir() {
    return join(this.d.dataDir, 'science', 'cache')
  }
  private now(): Date {
    return this.d.now?.() ?? new Date()
  }
  private iso(): string {
    return this.now().toISOString()
  }
  private changed(): void {
    this.d.emit({ type: 'data-changed', entity: 'science' })
  }
  settings(): ScienceSettings {
    const r = this.db.prepare("SELECT value FROM sci_settings WHERE key = 'settings'").get() as { value: string } | undefined
    const v = J<Partial<ScienceSettings>>(r?.value, {})
    return { ...DEFAULT_SCIENCE_SETTINGS, ...v, sources: { ...DEFAULT_SCIENCE_SETTINGS.sources, ...v.sources }, notify: { ...DEFAULT_SCIENCE_SETTINGS.notify, ...v.notify } }
  }
  setSettings(patch: Partial<ScienceSettings>): ScienceSettings {
    const cur = this.settings()
    const n = (v: unknown, lo: number, hi: number, d: number) => (Number.isFinite(Number(v)) ? Math.max(lo, Math.min(hi, Number(v))) : d)
    const next: ScienceSettings = {
      ...cur,
      enabled: patch.enabled ?? cur.enabled,
      windowYears: patch.windowYears !== undefined ? Math.round(n(patch.windowYears, 1, 15, cur.windowYears)) : cur.windowYears,
      sources: { ...cur.sources, ...(patch.sources ?? {}) },
      maxAnalysesPerHour: patch.maxAnalysesPerHour !== undefined ? Math.round(n(patch.maxAnalysesPerHour, 0, 600, cur.maxAnalysesPerHour)) : cur.maxAnalysesPerHour,
      maxDownloadsPerHour: patch.maxDownloadsPerHour !== undefined ? Math.round(n(patch.maxDownloadsPerHour, 0, 600, cur.maxDownloadsPerHour)) : cur.maxDownloadsPerHour,
      maxLoadPerCore: patch.maxLoadPerCore !== undefined ? n(patch.maxLoadPerCore, 0.1, 4, cur.maxLoadPerCore) : cur.maxLoadPerCore,
      pauseOnBattery: patch.pauseOnBattery ?? cur.pauseOnBattery,
      cacheLimitMb: patch.cacheLimitMb !== undefined ? Math.round(n(patch.cacheLimitMb, 50, 50_000, cur.cacheLimitMb)) : cur.cacheLimitMb,
      keepRawDays: patch.keepRawDays !== undefined ? Math.round(n(patch.keepRawDays, 0, 3650, cur.keepRawDays)) : cur.keepRawDays,
      notify: { ...cur.notify, ...(patch.notify ?? {}) }
    }
    this.db.prepare("INSERT INTO sci_settings (key, value) VALUES ('settings', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(next))
    if (patch.enabled === true && !cur.enabled) this.event('control', 'info', 'Research engine started.', null)
    if (patch.enabled === false && cur.enabled) this.event('control', 'info', 'Research engine paused by you.', null)
    this.changed()
    return next
  }

  /** Research timeline / audit log. Important events become notifications per the settings. */
  event(kind: string, severity: 'info' | 'notable' | 'important' | 'error', text: string, link: string | null, notifyKey?: keyof ScienceSettings['notify']): void {
    this.db.prepare('INSERT INTO sci_events (at, kind, severity, text, link, notified) VALUES (?, ?, ?, ?, ?, ?)').run(this.iso(), kind, severity, text.slice(0, 600), link, 0)
    if (notifyKey && this.settings().notify[notifyKey] && this.d.notify) {
      this.d.notify(severity === 'error' ? 'Scientific Intelligence: needs attention' : 'Scientific Intelligence', text.slice(0, 240), severity === 'error' ? 'error' : severity === 'important' ? 'warn' : 'info')
      this.db.prepare('UPDATE sci_events SET notified = 1 WHERE id = last_insert_rowid()').run()
    }
  }

  // ---------------------------------------------------------------- scheduler

  start(): void {
    if (this.timer) return
    this.stopped = false
    this.timer = setInterval(() => void this.tick(), 20_000)
    this.timer.unref?.()
    setTimeout(() => void this.tick(), 3000).unref?.()
  }
  stop(): void {
    this.stopped = true
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  /** Why work is paused right now (null = free to run). */
  pausedReason(): string | null {
    const s = this.settings()
    if (!s.enabled) return 'The research engine is off. Start it in Research Settings.'
    if (s.pauseOnBattery && this.d.onBattery?.()) return 'Paused while the Mac is on battery (setting).'
    const load = this.d.load?.() ?? 0
    if (load > s.maxLoadPerCore) return `Paused: the Mac is busy (load ${load.toFixed(2)} per core, limit ${s.maxLoadPerCore}).`
    return null
  }

  private countSince(sql: string, ms: number): number {
    return (this.db.prepare(sql).get(new Date(this.now().getTime() - ms).toISOString()) as { n: number }).n
  }
  analysesLastHour() {
    return this.countSince('SELECT COUNT(*) AS n FROM sci_runs WHERE started_at >= ?', 3600_000)
  }
  downloadsLastHour() {
    return this.countSince('SELECT COUNT(*) AS n FROM sci_datasets WHERE retrieved_at >= ?', 3600_000)
  }

  /** One scheduler step: plan, then run tasks while allowed (bounded per tick). */
  async tick(maxTasks = 20): Promise<number> {
    if (this.busy || this.stopped) return 0
    this.busy = true
    let ran = 0
    try {
      if (this.pausedReason()) return 0
      this.plan()
      for (; ran < maxTasks; ran++) {
        if (this.pausedReason() || this.stopped) break
        const t = this.nextTask()
        if (!t) break
        await this.runTask(t)
      }
    } catch (e) {
      this.d.log('science tick failed', e)
    } finally {
      this.busy = false
      this.current = null
      if (ran) this.changed()
    }
    return ran
  }

  enqueue(kind: TaskKind, key: string, priority: number, reason: string, checkpoint: Record<string, unknown> = {}): boolean {
    const r = this.db.prepare("INSERT OR IGNORE INTO sci_tasks (kind, key, status, priority, reason, checkpoint, created_at) VALUES (?, ?, 'queued', ?, ?, ?, ?)").run(kind, key, priority, reason, JSON.stringify(checkpoint), this.iso())
    return r.changes > 0
  }
  private requeue(kind: TaskKind, key: string, priority: number, reason: string): void {
    if (!this.enqueue(kind, key, priority, reason)) this.db.prepare("UPDATE sci_tasks SET status = 'queued', priority = max(priority, ?), reason = ?, attempts = 0, error = NULL, not_before = NULL WHERE kind = ? AND key = ? AND status IN ('done','failed','skipped')").run(priority, reason, kind, key)
  }

  windowDates(): { from: Date; to: Date } {
    const to = this.now()
    const from = new Date(to)
    from.setUTCFullYear(from.getUTCFullYear() - this.settings().windowYears)
    return { from, to }
  }
  months(): string[] {
    const { from, to } = this.windowDates()
    const out: string[] = []
    const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1))
    while (d <= to) {
      out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`)
      d.setUTCMonth(d.getUTCMonth() + 1)
    }
    return out
  }

  /** Decides what to investigate next (deterministic priorities, each with a stated reason). */
  plan(): void {
    const s = this.settings()
    const today = this.iso().slice(0, 10)
    if (s.sources.exoplanetArchive) for (const k of ['confirmed', 'toi', 'koi']) this.enqueue('sync_catalog', `${k}:${today}`, 100, `Daily ${k === 'confirmed' ? 'confirmed-planet' : k.toUpperCase()} catalogue snapshot (detects new confirmations and changed dispositions).`)
    if (s.sources.arxiv) {
      this.enqueue('ingest_recent', `arxiv:${today}`, 80, 'Daily check for new astro-ph.EP publications.')
      // Historical window, newest months first (most relevant), one month at a time.
      for (const m of [...this.months()].reverse()) this.enqueue('ingest_month', `arxiv:${m}`, 40, `Historical literature: astro-ph.EP papers from ${m} (rolling ${s.windowYears}-year window).`)
    }
    if (s.sources.ntrs) {
      const { from, to } = this.windowDates()
      for (let y = to.getUTCFullYear(); y >= from.getUTCFullYear(); y--) this.enqueue('ingest_month', `ntrs:${y}`, 35, `NASA technical reports on exoplanets from ${y}.`)
    }
    if (s.sources.ads && this.d.adsToken?.()) this.enqueue('ingest_recent', `ads:${today}`, 70, 'Daily ADS query for new refereed exoplanet papers.')
    if (s.sources.mast) {
      // Observations: list the newest sector not yet listed (keeps the backlog bounded).
      const backlog = (this.db.prepare("SELECT COUNT(*) AS n FROM sci_datasets WHERE status = 'listed'").get() as { n: number }).n
      if (backlog < 2000) {
        const { from, to } = this.windowDates()
        const sectors = sectorsInWindow(from, new Date(to.getTime() - 60 * 86_400_000)).reverse()
        const done = new Set((this.db.prepare("SELECT key FROM sci_tasks WHERE kind = 'list_sector'").all() as { key: string }[]).map((r) => r.key))
        const nxt = sectors.find((x) => !done.has(`s${x}`))
        if (nxt) this.enqueue('list_sector', `s${nxt}`, 50, `List TESS 2-minute light curves from sector ${nxt}.`, { page: 1 })
      }
      // Analyses within the hourly budget: mostly stars with no known planet or TOI (novelty), plus
      // ~1 in 10 known hosts as calibration (does the pipeline recover what is already known?).
      const budget = Math.max(0, s.maxAnalysesPerHour - this.analysesLastHour())
      const queued = (this.db.prepare("SELECT COUNT(*) AS n FROM sci_tasks WHERE kind = 'analyse_target' AND status = 'queued'").get() as { n: number }).n
      const want = Math.min(budget, 10) - queued
      if (want > 0) {
        const novel = this.db.prepare("SELECT obs_id, tic, sector FROM sci_datasets WHERE status = 'listed' AND known_host = 0 ORDER BY sector DESC, id LIMIT ?").all(Math.ceil(want * 0.9)) as { obs_id: string; tic: number; sector: number }[]
        const known = this.db.prepare("SELECT obs_id, tic, sector FROM sci_datasets WHERE status = 'listed' AND known_host = 1 ORDER BY sector DESC, id LIMIT ?").all(Math.max(1, Math.floor(want * 0.1))) as { obs_id: string; tic: number; sector: number }[]
        for (const x of novel) this.enqueue('analyse_target', x.obs_id, 30, `Transit search of TIC ${x.tic} (sector ${x.sector}) — no known planet or TOI on this star.`)
        for (const x of known) this.enqueue('analyse_target', x.obs_id, 25, `Calibration: TIC ${x.tic} (sector ${x.sector}) hosts a known planet or TOI — checks that the pipeline recovers it.`)
      }
      // Revisit candidates that need more evidence (weekly).
      const week = `${this.now().getUTCFullYear()}-w${Math.floor(this.now().getTime() / (7 * 86_400_000))}`
      for (const c of this.db.prepare("SELECT id, tic FROM sci_candidates WHERE status IN ('new_signal','potential_candidate','needs_investigation')").all() as { id: number; tic: number }[]) this.enqueue('revisit_candidate', `${c.id}:${week}`, 60, `Weekly re-examination of candidate #${c.id} (TIC ${c.tic}) with all available TESS sectors.`)
    }
    if (this.d.embedder) {
      const missing = (this.db.prepare('SELECT COUNT(*) AS n FROM sci_documents WHERE embedding IS NULL').get() as { n: number }).n
      if (missing) this.enqueue('embed_documents', `${today}:${Math.floor(this.now().getTime() / 600_000)}`, 20, `Embed ${missing} documents for semantic search (on-device model).`)
    }
  }

  private nextTask(): TaskRow | null {
    const s = this.settings()
    const now = this.iso()
    const rows = this.db.prepare("SELECT * FROM sci_tasks WHERE status = 'queued' AND (not_before IS NULL OR not_before <= ?) ORDER BY priority DESC, id LIMIT 50").all(now) as TaskRow[]
    // Fairness: after three tasks of one kind in a row, prefer a ready task of another kind, so a
    // large literature backlog never starves transit searches (and vice versa).
    const streak = this.recentKinds.length >= 3 && this.recentKinds.slice(-3).every((k) => k === this.recentKinds.at(-1)) ? this.recentKinds.at(-1) : null
    const ordered = streak ? [...rows.filter((t) => t.kind !== streak), ...rows.filter((t) => t.kind === streak)] : rows
    for (const t of ordered) {
      if (t.kind === 'analyse_target' && (this.analysesLastHour() >= s.maxAnalysesPerHour || this.downloadsLastHour() >= s.maxDownloadsPerHour)) continue
      if (t.kind === 'revisit_candidate' && this.downloadsLastHour() >= s.maxDownloadsPerHour) continue
      if (t.kind === 'sync_catalog' && !s.sources.exoplanetArchive) continue
      return t
    }
    return null
  }

  private recentKinds: TaskKind[] = []
  private async runTask(t: TaskRow): Promise<void> {
    this.recentKinds = [...this.recentKinds.slice(-5), t.kind]
    this.db.prepare("UPDATE sci_tasks SET status = 'running', started_at = ?, attempts = attempts + 1 WHERE id = ?").run(this.iso(), t.id)
    this.current = { id: t.id, kind: t.kind, key: t.key, since: Date.now() }
    this.changed()
    try {
      const result = await this.execute(t)
      this.db.prepare("UPDATE sci_tasks SET status = ?, finished_at = ?, result = ?, error = NULL WHERE id = ?").run(result.skipped ? 'skipped' : 'done', this.iso(), result.text.slice(0, 1000), t.id)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      const attempts = t.attempts + 1
      if (attempts >= MAX_ATTEMPTS) {
        this.db.prepare("UPDATE sci_tasks SET status = 'failed', finished_at = ?, error = ? WHERE id = ?").run(this.iso(), msg.slice(0, 1000), t.id)
        this.event('task_failed', 'error', `${t.kind} ${t.key} failed after ${attempts} attempts: ${msg}`, `task:${t.id}`, 'errors')
      } else {
        const wait = 2 ** attempts * 60_000
        this.db.prepare("UPDATE sci_tasks SET status = 'queued', error = ?, not_before = ? WHERE id = ?").run(msg.slice(0, 1000), new Date(this.now().getTime() + wait).toISOString(), t.id)
      }
      this.d.log(`science task ${t.kind} ${t.key} failed`, e)
    }
  }
  private checkpoint(id: number, cp: Record<string, unknown>): void {
    this.db.prepare('UPDATE sci_tasks SET checkpoint = ? WHERE id = ?').run(JSON.stringify(cp), id)
  }

  private async execute(t: TaskRow): Promise<{ text: string; skipped?: boolean }> {
    const cp = J<Record<string, unknown>>(t.checkpoint, {})
    switch (t.kind) {
      case 'sync_catalog':
        return this.syncCatalog(t.key.split(':')[0] as CatalogRow['kind'])
      case 'ingest_month':
        return t.key.startsWith('arxiv:') ? this.ingestArxivMonth(t.id, t.key.slice(6), cp) : this.ingestNtrsYear(t.id, Number(t.key.slice(5)), cp)
      case 'ingest_recent':
        return t.key.startsWith('ads:') ? this.ingestAds() : this.ingestArxivRecent()
      case 'list_sector':
        return this.listSectorTask(t.id, Number(t.key.slice(1)), cp)
      case 'analyse_target':
        return this.analyseDataset(t.key)
      case 'revisit_candidate':
        return this.revisit(Number(t.key.split(':')[0]))
      case 'fetch_fulltext':
        return this.fetchFulltext(Number(t.key))
      case 'link_papers':
        return this.linkPapers(Number(t.key))
      case 'embed_documents':
        return this.embedBatch()
    }
    return { text: 'Unknown task.', skipped: true }
  }

  // ---------------------------------------------------------------- catalogues

  async syncCatalog(kind: CatalogRow['kind']): Promise<{ text: string }> {
    const rows = await fetchCatalog(this.http, kind)
    if (!rows.length) throw new Error('The archive returned no rows.')
    const hash = createHash('sha256').update(JSON.stringify(rows)).digest('hex')
    const prev = this.db.prepare('SELECT hash FROM sci_catalog_versions WHERE kind = ? ORDER BY id DESC LIMIT 1').get(kind) as { hash: string } | undefined
    if (prev?.hash === hash) return { text: `${rows.length} rows, unchanged since the last snapshot.` }
    const before = new Map((this.db.prepare('SELECT name, disposition, tic FROM sci_catalog WHERE kind = ?').all(kind) as { name: string; disposition: string | null; tic: number | null }[]).map((r) => [r.name, r]))
    const firstSync = before.size === 0
    const urlMap = { confirmed: 'select … from pscomppars', toi: 'select … from toi', koi: 'select … from cumulative' }
    const vid = Number(this.db.prepare('INSERT INTO sci_catalog_versions (kind, url, retrieved_at, rows, hash) VALUES (?, ?, ?, ?, ?)').run(kind, tapUrl(urlMap[kind]), this.iso(), rows.length, hash).lastInsertRowid)
    const added: CatalogRow[] = []
    const changed: { row: CatalogRow; from: string | null }[] = []
    const up = this.db.prepare('INSERT INTO sci_catalog (kind, name, tic, kic, host, period, radius_earth, mass_earth, eq_temp, disposition, ra, dec, discovered, reference, updated, version_id, extra) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(kind, name) DO UPDATE SET tic = excluded.tic, kic = excluded.kic, host = excluded.host, period = excluded.period, radius_earth = excluded.radius_earth, mass_earth = excluded.mass_earth, eq_temp = excluded.eq_temp, disposition = excluded.disposition, ra = excluded.ra, dec = excluded.dec, discovered = excluded.discovered, reference = excluded.reference, updated = excluded.updated, version_id = excluded.version_id, extra = excluded.extra')
    this.db.transaction(() => {
      for (const r of rows) {
        const b = before.get(r.name)
        if (!b) added.push(r)
        else if ((b.disposition ?? '') !== (r.disposition ?? '')) changed.push({ row: r, from: b.disposition })
        up.run(kind, r.name, r.tic, r.kic, r.host, r.period, r.radiusEarth, r.massEarth, r.eqTemp, r.disposition, r.ra, r.dec, r.discovered, r.reference, r.updated, vid, JSON.stringify(r.extra ?? {}))
      }
    })()
    this.db.prepare('UPDATE sci_catalog_versions SET changes = ? WHERE id = ?').run(JSON.stringify({ added: added.length, changed: changed.length, sample: added.slice(0, 20).map((r) => r.name) }), vid)
    // Mark listed datasets whose star is now a known host.
    this.db.prepare("UPDATE sci_datasets SET known_host = 1 WHERE known_host = 0 AND tic IN (SELECT tic FROM sci_catalog WHERE tic IS NOT NULL)").run()
    if (!firstSync && added.length) this.event('catalog', kind === 'confirmed' ? 'notable' : 'info', `${SOURCE_NAME.exoplanetArchive}: ${added.length} new ${kind === 'confirmed' ? 'confirmed planets' : `${kind.toUpperCase()} entries`} (${added.slice(0, 4).map((r) => r.name).join(', ')}${added.length > 4 ? '…' : ''}).`, `catalog:${kind}`, kind === 'confirmed' ? 'majorPublication' : undefined)
    // Re-check our candidates against the new snapshot (external reports/confirmations).
    const tics = new Set([...added, ...changed.map((c) => c.row)].map((r) => r.tic).filter((x): x is number => !!x))
    for (const c of this.db.prepare('SELECT * FROM sci_candidates').all() as CandRow[]) if (firstSync || tics.has(c.tic)) this.rematch(c)
    return { text: `${rows.length} rows${firstSync ? ' (first snapshot)' : `; ${added.length} new, ${changed.length} changed`}.` }
  }

  private matchesFor(tic: number, period: number, ra: number | null, dec: number | null): CatalogMatch[] {
    const rows = this.db.prepare('SELECT kind, name, period, disposition, ra, dec FROM sci_catalog WHERE tic = ?').all(tic) as { kind: CatalogMatch['kind']; name: string; period: number | null; disposition: string | null; ra: number | null; dec: number | null }[]
    // Confirmed planets without a TIC id: match by position (within 21″, one TESS pixel).
    if (ra !== null && dec !== null) {
      const box = 21 / 3600
      for (const r of this.db.prepare("SELECT kind, name, period, disposition, ra, dec FROM sci_catalog WHERE kind = 'confirmed' AND tic IS NULL AND ra BETWEEN ? AND ? AND dec BETWEEN ? AND ?").all(ra - box / Math.cos((dec * Math.PI) / 180), ra + box / Math.cos((dec * Math.PI) / 180), dec - box, dec + box) as typeof rows) rows.push(r)
    }
    return rows.map((r) => ({ kind: r.kind, name: r.name, period: r.period, disposition: r.disposition, relation: relate(period, r.period), url: r.kind === 'confirmed' ? `https://exoplanetarchive.ipac.caltech.edu/overview/${encodeURIComponent(r.name)}` : r.kind === 'toi' ? `https://exofop.ipac.caltech.edu/tess/target.php?id=${tic}` : 'https://exoplanetarchive.ipac.caltech.edu/cgi-bin/TblView/nph-tblView?app=ExoTbls&config=cumulative' }))
  }

  private rematch(c: CandRow): void {
    const star = J<{ ra: number | null; dec: number | null }>(c.star, { ra: null, dec: null })
    const matches = this.matchesFor(c.tic, c.period, star.ra, star.dec)
    const a = J(c.assessment, null as never)
    const next = statusFor(a, matches, c.supporting_sectors)
    this.db.prepare('UPDATE sci_candidates SET matches = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(matches), this.iso(), c.id)
    if (next !== c.status) this.setStatus(c.id, c.status, next, next === 'confirmed_planet' ? `The NASA Exoplanet Archive lists ${matches.find((m) => m.kind === 'confirmed')?.name} as a confirmed planet with this period.` : next === 'externally_reported' ? `Matches ${matches.find((m) => m.kind !== 'confirmed')?.name} in the ${matches.find((m) => m.kind !== 'confirmed')?.kind.toUpperCase()} catalogue.` : 'Catalogue match changed.', { matches }, null)
  }

  // ---------------------------------------------------------------- literature

  private storePaper(p: Paper): { id: number; isNew: boolean } {
    const at = this.iso()
    const ex = this.db.prepare('SELECT id FROM sci_documents WHERE external_id = ?').get(p.externalId) as { id: number } | undefined
    if (ex) {
      this.db.prepare("UPDATE sci_documents SET title = ?, abstract = CASE WHEN length(?) > length(abstract) THEN ? ELSE abstract END, updated_at = ? WHERE id = ?").run(p.title, p.abstract, p.abstract, at, ex.id)
      return { id: ex.id, isNew: false }
    }
    // Duplicate detection across sources: same DOI, or same normalised title.
    const norm = p.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
    const dup = (p.doi ? this.db.prepare('SELECT id FROM sci_documents WHERE doi = ?').get(p.doi) : undefined) as { id: number } | undefined
    if (dup) return { id: dup.id, isNew: false }
    if (norm.length > 20) {
      const same = (this.db.prepare('SELECT id, title FROM sci_documents WHERE published = ? OR published IS NULL LIMIT 400').all(p.published) as { id: number; title: string }[]).find((r) => r.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() === norm)
      if (same) return { id: same.id, isNew: false }
    }
    const id = Number(this.db.prepare('INSERT INTO sci_documents (source, external_id, title, authors, abstract, published, url, pdf_url, doi, categories, level, retrieved_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(p.source, p.externalId, p.title, JSON.stringify(p.authors), p.abstract, p.published, p.url, p.pdfUrl, p.doi, JSON.stringify(p.categories), p.abstract ? 'abstract' : 'metadata', at, at).lastInsertRowid)
    const ins = this.db.prepare('INSERT OR IGNORE INTO sci_entities (doc_id, entity) VALUES (?, ?)')
    for (const e of extractEntities(`${p.title} ${p.abstract}`)) ins.run(id, e)
    return { id, isNew: true }
  }

  private afterNewPapers(ids: number[]): void {
    if (!ids.length) return
    // Literature that mentions a star we are investigating.
    const ph = ids.map(() => '?').join(',')
    const hits = this.db.prepare(`SELECT DISTINCT c.id AS cid, c.code, e.doc_id AS doc, e.entity FROM sci_entities e JOIN sci_candidates c ON (e.entity = 'TIC ' || c.tic OR e.entity IN (SELECT 'TOI-' || substr(name, 5, instr(substr(name, 5), '.') - 1) FROM sci_catalog WHERE kind = 'toi' AND tic = c.tic)) WHERE e.doc_id IN (${ph})`).all(...ids) as { cid: number; code: string; doc: number; entity: string }[]
    for (const h of hits) {
      const r = this.db.prepare('INSERT OR IGNORE INTO sci_citations (candidate_id, doc_id, relation) VALUES (?, ?, ?)').run(h.cid, h.doc, `mentions ${h.entity}`)
      if (r.changes) {
        const title = (this.db.prepare('SELECT title FROM sci_documents WHERE id = ?').get(h.doc) as { title: string }).title
        this.addEvidence(h.cid, 'literature', 'neutral', `Publication mentions ${h.entity}: “${title}”.`, 'document', String(h.doc))
        this.event('related_research', 'notable', `New research mentions candidate ${h.code} (${h.entity}): “${title.slice(0, 140)}”.`, `candidate:${h.cid}`, 'relatedResearch')
        this.enqueue('fetch_fulltext', String(h.doc), 45, `Full text of a paper that mentions candidate ${h.code}.`)
      }
    }
  }

  async ingestArxivMonth(taskId: number, month: string, cp: Record<string, unknown>): Promise<{ text: string }> {
    let start = Number(cp.start ?? 0)
    let total = Number(cp.total ?? -1)
    let added = Number(cp.added ?? 0)
    for (let guard = 0; guard < 200; guard++) {
      const r = await arxivMonth(this.http, month, start, 100)
      if (total < 0) total = r.total
      const fresh: number[] = []
      for (const p of r.papers) {
        const s = this.storePaper(p)
        if (s.isNew) (fresh.push(s.id), added++)
      }
      this.afterNewPapers(fresh)
      start += r.papers.length
      this.checkpoint(taskId, { start, total, added })
      if (!r.papers.length || start >= total) break
    }
    if (start < total) throw new Error(`Interrupted at ${start} of ${total}; will resume from the checkpoint.`)
    return { text: `${month}: ${total} papers listed by arXiv, ${start} processed, ${added} new.` }
  }
  async ingestArxivRecent(): Promise<{ text: string }> {
    const r = await arxivRecent(this.http, 100)
    const fresh: number[] = []
    for (const p of r.papers) {
      const s = this.storePaper(p)
      if (s.isNew) fresh.push(s.id)
    }
    this.afterNewPapers(fresh)
    for (const id of fresh) {
      const d = this.db.prepare('SELECT title FROM sci_documents WHERE id = ?').get(id) as { title: string }
      if (/\b(discover|detect|validat|confirm)\w*/i.test(d.title) && /\b(habitable|temperate|earth[- ]sized|earth[- ]like|super-earth)\b/i.test(d.title)) this.event('publication', 'notable', `New publication: “${d.title.slice(0, 160)}”.`, `document:${id}`, 'majorPublication')
    }
    return { text: `${r.papers.length} recent papers checked, ${fresh.length} new.` }
  }
  async ingestNtrsYear(taskId: number, year: number, cp: Record<string, unknown>): Promise<{ text: string }> {
    let page = Number(cp.page ?? 0)
    let total = Number(cp.total ?? -1)
    let added = Number(cp.added ?? 0)
    for (let guard = 0; guard < 50; guard++) {
      const r = await ntrsSearch(this.http, `${year}-01-01`, `${year}-12-31`, page, 100)
      if (total < 0) total = r.total
      const fresh: number[] = []
      for (const p of r.papers) {
        const s = this.storePaper(p)
        if (s.isNew) (fresh.push(s.id), added++)
      }
      this.afterNewPapers(fresh)
      page++
      this.checkpoint(taskId, { page, total, added })
      if (!r.papers.length || page * 100 >= total) break
    }
    return { text: `${year}: ${total} NASA reports found, ${added} new.` }
  }
  async ingestAds(): Promise<{ text: string }> {
    const token = this.d.adsToken?.()
    if (!token) return { text: 'No ADS token configured.' }
    const papers = await adsSearch(this.http, token, `(abs:"exoplanet" OR abs:"transiting planet") AND pubdate:[${this.windowDates().from.toISOString().slice(0, 7)} TO *] AND property:refereed`, 100)
    const fresh: number[] = []
    for (const p of papers) {
      const s = this.storePaper(p)
      if (s.isNew) fresh.push(s.id)
    }
    this.afterNewPapers(fresh)
    return { text: `${papers.length} ADS records, ${fresh.length} new.` }
  }

  async fetchFulltext(docId: number): Promise<{ text: string; skipped?: boolean }> {
    const d = this.db.prepare('SELECT * FROM sci_documents WHERE id = ?').get(docId) as { pdf_url: string | null; level: string; title: string } | undefined
    if (!d) return { text: 'Document gone.', skipped: true }
    if (d.level === 'fulltext') return { text: 'Already full text.', skipped: true }
    if (!d.pdf_url || !this.d.pdfText || !/^https:\/\/arxiv\.org\/pdf\/[\w.\-/]+$/.test(d.pdf_url)) return { text: 'No openly available PDF for this document.', skipped: true }
    const buf = await this.http.request('arxiv', d.pdf_url, { maxBytes: 40 * 1024 * 1024, timeoutMs: 120_000 })
    if (buf.toString('latin1', 0, 5) !== '%PDF-') throw new Error('The download is not a PDF.')
    const p = join(this.cacheDir, `doc-${docId}.pdf`)
    writeFileSync(p, buf)
    try {
      const text = (await this.d.pdfText(p)).replace(/\s+/g, ' ').slice(0, 400_000)
      this.db.prepare("UPDATE sci_documents SET body = ?, level = 'fulltext', updated_at = ? WHERE id = ?").run(text, this.iso(), docId)
      const ins = this.db.prepare('INSERT OR IGNORE INTO sci_entities (doc_id, entity) VALUES (?, ?)')
      for (const e of extractEntities(text)) ins.run(docId, e)
      return { text: `Full text indexed (${text.length} characters).` }
    } finally {
      try {
        unlinkSync(p)
      } catch {
        /* ignore */
      }
    }
  }

  async embedBatch(): Promise<{ text: string; skipped?: boolean }> {
    const m = await this.d.embedder?.()
    if (!m) return { text: 'Embedding model unavailable.', skipped: true }
    const rows = this.db.prepare('SELECT id, title, abstract FROM sci_documents WHERE embedding IS NULL LIMIT 64').all() as { id: number; title: string; abstract: string }[]
    if (!rows.length) return { text: 'Nothing to embed.', skipped: true }
    const v = await m.embed(rows.map((r) => `${r.title}. ${r.abstract}`.slice(0, 2000)))
    const up = this.db.prepare('UPDATE sci_documents SET embedding = ? WHERE id = ?')
    rows.forEach((r, i) => up.run(Buffer.from(v[i].buffer, v[i].byteOffset, v[i].byteLength), r.id))
    return { text: `Embedded ${rows.length} documents.` }
  }

  linkPapers(candidateId: number): { text: string } {
    const c = this.db.prepare('SELECT * FROM sci_candidates WHERE id = ?').get(candidateId) as CandRow | undefined
    if (!c) return { text: 'Candidate gone.' }
    const tois = (this.db.prepare("SELECT name FROM sci_catalog WHERE kind = 'toi' AND tic = ?").all(c.tic) as { name: string }[]).map((r) => r.name.split('.')[0])
    const ents = [`TIC ${c.tic}`, ...tois]
    const docs = this.db.prepare(`SELECT DISTINCT doc_id, entity FROM sci_entities WHERE entity IN (${ents.map(() => '?').join(',')})`).all(...ents) as { doc_id: number; entity: string }[]
    for (const d of docs) {
      if (this.db.prepare('INSERT OR IGNORE INTO sci_citations (candidate_id, doc_id, relation) VALUES (?, ?, ?)').run(c.id, d.doc_id, `mentions ${d.entity}`).changes) {
        const t = (this.db.prepare('SELECT title FROM sci_documents WHERE id = ?').get(d.doc_id) as { title: string }).title
        this.addEvidence(c.id, 'literature', 'neutral', `Publication mentions ${d.entity}: “${t}”.`, 'document', String(d.doc_id))
        this.enqueue('fetch_fulltext', String(d.doc_id), 45, `Full text of a paper that mentions candidate ${c.code}.`)
      }
    }
    return { text: `${docs.length} publication(s) mention this star.` }
  }

  // ---------------------------------------------------------------- observations

  async listSectorTask(taskId: number, sector: number, cp: Record<string, unknown>): Promise<{ text: string; skipped?: boolean }> {
    let page = Number(cp.page ?? 1)
    let pages = Number(cp.pages ?? 1)
    let listed = Number(cp.listed ?? 0)
    const known = new Set((this.db.prepare('SELECT DISTINCT tic FROM sci_catalog WHERE tic IS NOT NULL').all() as { tic: number }[]).map((r) => r.tic))
    const ins = this.db.prepare("INSERT OR IGNORE INTO sci_datasets (mission, tic, sector, obs_id, uri, url, t_min, t_max, ra, dec, known_host, status, listed_at) VALUES ('TESS', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'listed', ?)")
    // One request returns the sector's whole list; rows are inserted in batches with checkpoints.
    let all: Awaited<ReturnType<typeof listSector>>['rows']
    try {
      all = (await listSector(this.http, sector, 1, 1_000_000)).rows
    } catch (e) {
      // Sector numbers are estimated from the calendar; MAST may not have published this one yet.
      if (e instanceof Error && /answered 404/.test(e.message)) {
        this.http.status.set('mast', { ok: true, at: this.iso(), detail: `Sector ${sector} is not published yet` })
        return { text: `Sector ${sector} is not available at MAST yet.`, skipped: true } as { text: string }
      }
      throw e
    }
    pages = Math.max(1, Math.ceil(all.length / 500))
    for (; page <= pages; page++) {
      const batch = all.slice((page - 1) * 500, page * 500)
      this.db.transaction(() => {
        for (const o of batch) listed += ins.run(o.tic, o.sector, o.obsId, lcUri(o.obsId), lcUrl(o.obsId), null, null, null, null, known.has(o.tic) ? 1 : 0, this.iso()).changes
      })()
      this.checkpoint(taskId, { page: page + 1, pages, listed })
    }
    if (page <= pages) throw new Error(`Interrupted at page ${page} of ${pages}; will resume.`)
    this.event('observations', 'info', `TESS sector ${sector}: ${listed} two-minute light curves listed for analysis.`, `sector:${sector}`)
    return { text: `Sector ${sector}: ${listed} light curves listed (${pages} pages).` }
  }

  private cachePath(obsId: string) {
    return join(this.cacheDir, `${obsId}_lc.fits`)
  }
  /** Downloads (or reuses) a light curve, recording provenance (URI, SHA-256, time). */
  private async getFile(ds: { id: number; obs_id: string; sha256: string | null; cache_path: string | null }): Promise<Buffer> {
    if (ds.cache_path && existsSync(ds.cache_path)) {
      const b = readFileSync(ds.cache_path)
      if (!ds.sha256 || createHash('sha256').update(b).digest('hex') === ds.sha256) return b
    }
    const b = await downloadLightCurve(this.http, ds.obs_id)
    const sha = createHash('sha256').update(b).digest('hex')
    if (ds.sha256 && ds.sha256 !== sha) this.event('dataset_changed', 'info', `MAST product ${ds.obs_id} changed since it was last downloaded (new version); the new file is used.`, `dataset:${ds.id}`)
    const p = this.cachePath(ds.obs_id)
    writeFileSync(p, b)
    this.db.prepare("UPDATE sci_datasets SET status = CASE WHEN status = 'listed' THEN 'downloaded' ELSE status END, sha256 = ?, bytes = ?, cache_path = ?, retrieved_at = ? WHERE id = ?").run(sha, b.length, p, this.iso(), ds.id)
    this.pruneCache()
    return b
  }
  pruneCache(): void {
    const limit = this.settings().cacheLimitMb * 1024 * 1024
    let files: { p: string; size: number; at: number }[] = []
    try {
      files = readdirSync(this.cacheDir).map((f) => {
        const p = join(this.cacheDir, f)
        const st = statSync(p)
        return { p, size: st.size, at: st.mtimeMs }
      })
    } catch {
      return
    }
    let total = files.reduce((a, f) => a + f.size, 0)
    const keepMs = this.settings().keepRawDays * 86_400_000
    // Candidate light curves are kept (reproducibility) unless the cache is far over the limit.
    const keep = new Set((this.db.prepare("SELECT d.cache_path FROM sci_datasets d JOIN sci_candidates c ON c.tic = d.tic WHERE c.status != 'rejected'").all() as { cache_path: string | null }[]).map((r) => r.cache_path))
    for (const f of files.sort((a, b) => a.at - b.at)) {
      if (total <= limit && Date.now() - f.at < keepMs) continue
      if (keep.has(f.p) && total <= limit * 2) continue
      try {
        unlinkSync(f.p)
        total -= f.size
        this.db.prepare('UPDATE sci_datasets SET cache_path = NULL WHERE cache_path = ?').run(f.p)
      } catch {
        /* ignore */
      }
    }
  }
  cacheMb(): number {
    try {
      return Math.round(readdirSync(this.cacheDir).reduce((a, f) => a + statSync(join(this.cacheDir, f)).size, 0) / 1048576)
    } catch {
      return 0
    }
  }

  /** Transit search of one listed dataset (one sector of one star). */
  async analyseDataset(obsId: string): Promise<{ text: string; skipped?: boolean }> {
    const ds = this.db.prepare('SELECT * FROM sci_datasets WHERE obs_id = ?').get(obsId) as { id: number; tic: number; sector: number; obs_id: string; sha256: string | null; cache_path: string | null; status: string } | undefined
    if (!ds) return { text: 'Dataset not listed.', skipped: true }
    return this.analyse(ds.tic, [ds], `sector ${ds.sector}`)
  }

  /** Runs the pipeline on the given datasets of one star and updates candidates. */
  async analyse(tic: number, datasets: { id: number; obs_id: string; sha256: string | null; cache_path: string | null; sector: number }[], label: string, o: { update?: boolean } = {}): Promise<{ text: string; runId?: number }> {
    const runId = Number(this.db.prepare("INSERT INTO sci_runs (tic, sector, dataset_ids, algorithm, params, status, started_at) VALUES (?, ?, ?, ?, ?, 'running', ?)").run(tic, datasets.length === 1 ? datasets[0].sector : null, JSON.stringify(datasets.map((d) => d.id)), ALGORITHM_VERSION, JSON.stringify(this.params), this.iso()).lastInsertRowid)
    let res: PipelineResult
    try {
      const files: Buffer[] = []
      for (const d of datasets) files.push(await this.getFile(d))
      res = await runPipeline(files, this.params)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      this.db.prepare("UPDATE sci_runs SET status = 'failed', finished_at = ?, error = ? WHERE id = ?").run(this.iso(), msg, runId)
      if (datasets.length === 1) this.db.prepare("UPDATE sci_datasets SET status = 'failed', error = ? WHERE id = ?").run(msg, datasets[0].id)
      if (/too few|no PDCSAP|Not a FITS|inconsistent/.test(msg)) return { text: `Skipped: ${msg}` }
      throw e
    }
    const detected = res.signals.filter((s) => s.detected)
    const summary = detected.length ? `${detected.length} signal(s) passed detection: ${detected.map((s) => `P = ${s.fit.period.toFixed(4)} d, depth ${Math.round(s.fit.depth * 1e6)} ppm, SNR ${s.fit.snr.toFixed(1)}`).join('; ')}.` : `No signal passed detection (best SDE ${res.signals[0]?.fit.sde.toFixed(1) ?? '—'}, SNR ${res.signals[0]?.fit.snr.toFixed(1) ?? '—'}).`
    const signals: { fit: TransitFit; vetting: Vetting; candidateId: number | null; detected: boolean }[] = []
    for (const s of res.signals) {
      const cid = o.update !== false && (s.detected || (s.fit.sde >= this.params.sdeThreshold && s.fit.snr >= 6 && s.fit.nTransits >= 2)) ? this.upsertCandidate(tic, res, s.fit, s.vetting, runId) : null
      signals.push({ ...s, candidateId: cid })
    }
    this.db.prepare("UPDATE sci_runs SET status = 'done', finished_at = ?, summary = ?, signals = ?, plot = ?, quality = ? WHERE id = ?").run(this.iso(), `${label}: ${summary}`, JSON.stringify(signals), JSON.stringify(res.plot), JSON.stringify(res.quality), runId)
    for (const d of datasets) this.db.prepare("UPDATE sci_datasets SET status = 'analysed', analysed_at = ?, error = NULL WHERE id = ?").run(this.iso(), d.id)
    // Calibration on known hosts: did we recover the catalogued period?
    const known = this.db.prepare("SELECT name, period FROM sci_catalog WHERE tic = ? AND period IS NOT NULL AND kind IN ('confirmed','toi') AND (disposition IS NULL OR disposition NOT IN ('FP','FA'))").all(tic) as { name: string; period: number }[]
    if (known.length && datasets.length === 1) {
      const rec = known.find((k) => detected.some((s) => relate(s.fit.period, k.period) !== 'same_star_different_period'))
      this.db.prepare("INSERT INTO sci_events (at, kind, severity, text, link) VALUES (?, 'calibration', 'info', ?, ?)").run(this.iso(), rec ? `Calibration: recovered ${rec.name} (P = ${rec.period.toFixed(4)} d) in TIC ${tic} ${label}.` : `Calibration: did not recover ${known.map((k) => k.name).join(', ')} in TIC ${tic} ${label} (single sector; shallow or long-period signals can fall below the thresholds).`, `run:${runId}`)
    }
    return { text: `TIC ${tic} ${label}: ${summary}`, runId }
  }

  private nextCode(tic: number): string {
    const n = (this.db.prepare('SELECT COUNT(*) AS n FROM sci_candidates WHERE tic = ?').get(tic) as { n: number }).n
    return `JRV-${tic}.${String(n + 1).padStart(2, '0')}`
  }

  /** Creates a candidate or updates the existing one for the same star and period (duplicates are merged). */
  upsertCandidate(tic: number, res: PipelineResult, fit: TransitFit, v: Vetting, runId: number): number {
    const at = this.iso()
    const existing = (this.db.prepare('SELECT * FROM sci_candidates WHERE tic = ?').all(tic) as CandRow[]).find((c) => relate(fit.period, c.period) !== 'same_star_different_period')
    const sectors = [...new Set([...(existing ? J<number[]>(existing.sectors, []) : []), ...res.sectors])].sort((a, b) => a - b)
    // Independent support: the same period recovered from data that did not include earlier sectors.
    // Combined multi-sector detections count each sector; independent per-sector confirmations are
    // recorded by revisit() and never lowered here.
    const combined = res.sectors.length >= 2 && fit.nTransits >= 3 ? res.sectors.length : 1
    const supporting = existing ? Math.max(existing.supporting_sectors, combined) : combined
    const matches = this.matchesFor(tic, fit.period, res.star.ra, res.star.dec)
    const a = assess(fit, v, { sectors: sectors.length, supportingSectors: supporting, matches, thresholds: { sde: this.params.sdeThreshold, snr: this.params.snrThreshold, minTransits: this.params.minTransits } })
    const status = statusFor(a, matches, supporting)
    const eq = equilibriumTemp(fit.period, res.star.teff, res.star.radiusSun)
    const derived = { radius: v.impliedRadiusEarth, eqTemp: eq, starSource: 'TESS Input Catalog values from the light-curve file header' }
    const pr = priorityOf({ status, snr: fit.snr, radiusEarth: v.impliedRadiusEarth?.value ?? null, eqTemp: eq?.value ?? null, confidence: a.confidence })
    if (existing) {
      this.db.prepare('UPDATE sci_candidates SET period = ?, t0 = ?, duration = ?, depth = ?, depth_err = ?, snr = ?, sde = ?, n_transits = ?, sectors = ?, supporting_sectors = ?, star = ?, derived = ?, assessment = ?, matches = ?, priority = ?, best_run_id = ?, updated_at = ?, last_analysed_at = ? WHERE id = ?').run(fit.period, fit.t0, fit.duration, fit.depth, fit.depthErr, fit.snr, fit.sde, fit.nTransits, JSON.stringify(sectors), supporting, JSON.stringify(res.star), JSON.stringify(derived), JSON.stringify(a), JSON.stringify(matches), pr, runId, at, at, existing.id)
      this.addEvidence(existing.id, 'analysis', supporting > existing.supporting_sectors ? 'supports' : 'neutral', `Analysis run #${runId} (sectors ${res.sectors.join(', ')}): P = ${fit.period.toFixed(5)} d, depth ${Math.round(fit.depth * 1e6)} ± ${Math.round(fit.depthErr * 1e6)} ppm, SNR ${fit.snr.toFixed(1)}.`, 'run', String(runId))
      if (status !== existing.status) this.setStatus(existing.id, existing.status, status, `Re-analysis (run #${runId}) with sectors ${sectors.join(', ')}: ${a.confidenceWhy}`, { checks: a.checks }, runId)
      return existing.id
    }
    const code = this.nextCode(tic)
    const id = Number(this.db.prepare('INSERT INTO sci_candidates (code, tic, status, period, t0, duration, depth, depth_err, snr, sde, n_transits, sectors, supporting_sectors, star, derived, assessment, matches, priority, best_run_id, created_at, updated_at, last_analysed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(code, tic, status, fit.period, fit.t0, fit.duration, fit.depth, fit.depthErr, fit.snr, fit.sde, fit.nTransits, JSON.stringify(sectors), supporting, JSON.stringify(res.star), JSON.stringify(derived), JSON.stringify(a), JSON.stringify(matches), pr, runId, at, at, at).lastInsertRowid)
    this.db.prepare('INSERT INTO sci_candidate_events (candidate_id, at, from_status, to_status, reason, evidence, run_id) VALUES (?, ?, NULL, ?, ?, ?, ?)').run(id, at, status, `Detected by run #${runId}: ${a.confidenceWhy}`, JSON.stringify({ checks: a.checks, matches }), runId)
    this.addEvidence(id, 'analysis', 'supports', `Detection in run #${runId} (sectors ${res.sectors.join(', ')}): P = ${fit.period.toFixed(5)} d, depth ${Math.round(fit.depth * 1e6)} ± ${Math.round(fit.depthErr * 1e6)} ppm, SNR ${fit.snr.toFixed(1)}, SDE ${fit.sde.toFixed(1)}, ${fit.nTransits} transits.`, 'run', String(runId))
    for (const m of matches) this.addEvidence(id, 'catalogue', m.relation === 'same_star_different_period' ? 'neutral' : 'supports', `${m.name} (${m.kind.toUpperCase()}${m.disposition ? `, ${m.disposition}` : ''}) — ${m.relation.replace(/_/g, ' ')}${m.period ? `, P = ${m.period} d` : ''}.`, 'catalog', m.name)
    const own = STATUS_SOURCE[status] === 'jarvis' && status !== 'rejected' && status !== 'new_signal'
    if (own) {
      const hi = pr >= 70
      this.event('candidate', hi ? 'important' : 'notable', `New ${STATUS_LABEL[status].toLowerCase()} ${code} around TIC ${tic}: P = ${fit.period.toFixed(3)} d${v.impliedRadiusEarth ? `, ~${v.impliedRadiusEarth.value.toFixed(1)} Earth radii (estimate)` : ''}, SNR ${fit.snr.toFixed(1)}. JARVIS's internal assessment — not a confirmed planet.`, `candidate:${id}`, hi ? 'highPriority' : 'newSignal')
      void this.syncMemory(id)
    }
    this.enqueue('link_papers', String(id), 55, `Cross-reference the literature for candidate ${code}.`)
    return id
  }

  setStatus(id: number, from: CandidateStatus, to: CandidateStatus, reason: string, evidence: Record<string, unknown>, runId: number | null): void {
    if (!STATUSES.includes(to)) throw new Error('Unknown status.')
    this.db.prepare('UPDATE sci_candidates SET status = ?, updated_at = ? WHERE id = ?').run(to, this.iso(), id)
    this.db.prepare('INSERT INTO sci_candidate_events (candidate_id, at, from_status, to_status, reason, evidence, run_id) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, this.iso(), from, to, reason, JSON.stringify(evidence), runId)
    const code = (this.db.prepare('SELECT code FROM sci_candidates WHERE id = ?').get(id) as { code: string }).code
    const external = to === 'confirmed_planet' || to === 'externally_reported'
    this.event('status', external || to === 'independently_supported' ? 'important' : 'notable', `${code}: ${STATUS_LABEL[from]} → ${STATUS_LABEL[to]}. ${reason}`, `candidate:${id}`, external ? 'externalConfirmation' : 'statusChange')
    void this.syncMemory(id)
  }

  addEvidence(candidateId: number, kind: string, stance: 'supports' | 'conflicts' | 'neutral', summary: string, refType: string, refId: string): void {
    this.db.prepare('INSERT OR IGNORE INTO sci_evidence (candidate_id, at, kind, stance, summary, ref_type, ref_id) VALUES (?, ?, ?, ?, ?, ?, ?)').run(candidateId, this.iso(), kind, stance, summary.slice(0, 600), refType, refId)
  }

  /** Re-examines a candidate with every available sector of its star (independent support). */
  async revisit(candidateId: number): Promise<{ text: string; skipped?: boolean }> {
    const c = this.db.prepare('SELECT * FROM sci_candidates WHERE id = ?').get(candidateId) as CandRow | undefined
    if (!c) return { text: 'Candidate gone.', skipped: true }
    const obs = await sectorsForTic(this.http, c.tic)
    const ins = this.db.prepare("INSERT OR IGNORE INTO sci_datasets (mission, tic, sector, obs_id, uri, url, t_min, t_max, ra, dec, known_host, status, listed_at) VALUES ('TESS', ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'listed', ?)")
    for (const o of obs) ins.run(o.tic, o.sector, o.obsId, lcUri(o.obsId), lcUrl(o.obsId), o.tMin, o.tMax, o.ra, o.dec, this.iso())
    const ds = this.db.prepare('SELECT id, obs_id, sha256, cache_path, sector FROM sci_datasets WHERE tic = ? ORDER BY sector').all(c.tic) as { id: number; obs_id: string; sha256: string | null; cache_path: string | null; sector: number }[]
    const before = J<number[]>(c.sectors, [])
    const fresh = ds.filter((d) => !before.includes(d.sector))
    if (!fresh.length) return { text: `No new sectors for TIC ${c.tic} (${ds.length} total).`, skipped: true }
    // Independent check: analyse each new sector on its own, then all sectors together.
    let support = 0
    for (const d of fresh.slice(0, 4)) {
      const r = await this.analyse(c.tic, [d], `sector ${d.sector} (independent check of ${c.code})`, { update: false })
      const run = r.runId ? (this.db.prepare('SELECT signals FROM sci_runs WHERE id = ?').get(r.runId) as { signals: string } | undefined) : undefined
      const sig = J<{ fit: TransitFit; detected: boolean }[]>(run?.signals, [])
      const ok = sig.some((s) => s.detected && relate(s.fit.period, c.period) === 'same' && Math.abs(s.fit.depth - c.depth) < 3 * Math.hypot(s.fit.depthErr, c.depth_err))
      if (ok) support++
      this.addEvidence(c.id, 'independent_sector', ok ? 'supports' : 'conflicts', ok ? `Sector ${d.sector} independently shows the same period and a consistent depth. ${r.text}` : `Sector ${d.sector} does not show the signal at the same period and depth. ${r.text}`, 'sector', String(d.sector))
    }
    if (support) this.refreshSupport(c.id, c.supporting_sectors + support, `${support} independent sector(s) reproduced the signal`)
    if (ds.length >= 2 && ds.length <= 8) await this.analyse(c.tic, ds, `sectors ${ds.map((d) => d.sector).join(', ')} combined`)
    return { text: `${c.code}: ${fresh.length} new sector(s); ${support} independently support the signal.` }
  }

  /** Updates independent support and re-derives the assessment's repeat check and the status. */
  private refreshSupport(id: number, supporting: number, why: string): void {
    const c = this.db.prepare('SELECT * FROM sci_candidates WHERE id = ?').get(id) as CandRow
    const a = J<ReturnType<typeof assess>>(c.assessment, null as never)
    const sectors = J<number[]>(c.sectors, []).length
    const rep = a.checks.find((x) => x.id === 'repeat')
    if (rep) Object.assign(rep, { result: supporting >= 2 ? 'pass' : 'warn', value: `${supporting} of ${Math.max(sectors, supporting)} sector(s)` })
    const fails = a.checks.filter((x) => x.result === 'fail').length
    const warns = a.checks.filter((x) => x.result === 'warn').length
    a.confidence = fails ? 'low' : warns <= 1 && supporting >= 2 ? 'high' : warns <= 2 ? 'moderate' : 'low'
    a.confidenceWhy = `${a.checks.filter((x) => x.result === 'pass').length} passed, ${warns} warnings, ${fails} failed of ${a.checks.length} checks${supporting >= 2 ? '; repeated in independent sectors' : ''}. This is JARVIS's internal screening, not a probability that the object is a planet.`
    this.db.prepare('UPDATE sci_candidates SET supporting_sectors = ?, assessment = ?, updated_at = ? WHERE id = ?').run(supporting, JSON.stringify(a), this.iso(), id)
    const next = statusFor(a, J<CatalogMatch[]>(c.matches, []), supporting)
    if (next !== c.status) this.setStatus(id, c.status, next, why, { supporting }, null)
  }

  // ---------------------------------------------------------------- memory

  private async syncMemory(id: number): Promise<void> {
    const m = this.d.memory
    if (!m) return
    const c = this.db.prepare('SELECT * FROM sci_candidates WHERE id = ?').get(id) as CandRow | undefined
    if (!c || c.memory_suppressed || c.status === 'new_signal' || c.status === 'rejected') return
    const der = J<{ radius?: { value: number } | null }>(c.derived, {})
    const text = `Scientific Intelligence: planet candidate ${c.code} around TIC ${c.tic} — period ${c.period.toFixed(3)} days${der.radius ? `, estimated ${der.radius.value.toFixed(1)} Earth radii` : ''}; status “${STATUS_LABEL[c.status]}” (${STATUS_SOURCE[c.status] === 'jarvis' ? 'JARVIS’s internal assessment, not a confirmed planet' : 'from external catalogues'}).`
    try {
      if (c.memory_id) {
        const cur = m.get(c.memory_id)
        if (!cur) return void this.db.prepare('UPDATE sci_candidates SET memory_suppressed = 1 WHERE id = ?').run(id) // deleted by the user: respected
        if (cur.content !== text && cur.content.startsWith('Scientific Intelligence: planet candidate')) m.update(c.memory_id, text)
        return
      }
      const mid = await m.add(text)
      if (mid) this.db.prepare('UPDATE sci_candidates SET memory_id = ? WHERE id = ?').run(mid, id)
    } catch (e) {
      this.d.log('science memory sync failed', e)
    }
  }

  // ---------------------------------------------------------------- views

  candidate(id: number): CandidateView & { events: { at: string; from: string | null; to: string; reason: string }[]; evidence: { at: string; kind: string; stance: string; summary: string; refType: string; refId: string }[]; runs: { id: number; summary: string; at: string; sectors: string }[] } {
    const c = this.db.prepare('SELECT * FROM sci_candidates WHERE id = ?').get(id) as CandRow | undefined
    if (!c) throw new Error('That candidate does not exist.')
    return {
      ...this.view(c),
      events: (this.db.prepare('SELECT at, from_status, to_status, reason FROM sci_candidate_events WHERE candidate_id = ? ORDER BY id').all(id) as { at: string; from_status: string | null; to_status: string; reason: string }[]).map((e) => ({ at: e.at, from: e.from_status, to: e.to_status, reason: e.reason })),
      evidence: (this.db.prepare('SELECT at, kind, stance, summary, ref_type, ref_id FROM sci_evidence WHERE candidate_id = ? ORDER BY id').all(id) as { at: string; kind: string; stance: string; summary: string; ref_type: string; ref_id: string }[]).map((e) => ({ at: e.at, kind: e.kind, stance: e.stance, summary: e.summary, refType: e.ref_type, refId: e.ref_id })),
      runs: (this.db.prepare("SELECT id, summary, started_at, dataset_ids FROM sci_runs WHERE tic = ? AND status = 'done' ORDER BY id DESC").all(c.tic) as { id: number; summary: string; started_at: string; dataset_ids: string }[]).map((r) => ({ id: r.id, summary: r.summary, at: r.started_at, sectors: r.dataset_ids }))
    }
  }
  private view(c: CandRow): CandidateView {
    const star = J<{ ra: number | null; dec: number | null; tmag: number | null; teff: number | null; radiusSun: number | null }>(c.star, { ra: null, dec: null, tmag: null, teff: null, radiusSun: null })
    const der = J<{ radius: { value: number; low: number; high: number } | null; eqTemp: { value: number; assumption: string } | null }>(c.derived, { radius: null, eqTemp: null })
    const matches = J<CatalogMatch[]>(c.matches, [])
    const conf = matches.find((m) => m.kind === 'confirmed' && m.relation === 'same')
    const catRow = conf ? (this.db.prepare("SELECT mass_earth, host FROM sci_catalog WHERE kind = 'confirmed' AND name = ?").get(conf.name) as { mass_earth: number | null; host: string | null } | undefined) : undefined
    const runs = this.db.prepare("SELECT MIN(t_min) AS a, MAX(t_max) AS b FROM sci_datasets WHERE tic = ? AND status = 'analysed'").get(c.tic) as { a: number | null; b: number | null }
    const mjd = (x: number | null) => (x === null ? null : new Date((x - 40587) * 86_400_000).toISOString().slice(0, 10))
    const papers = this.db.prepare('SELECT d.id, d.title, d.url, c.relation FROM sci_citations c JOIN sci_documents d ON d.id = c.doc_id WHERE c.candidate_id = ? ORDER BY d.published DESC').all(c.id) as { id: number; title: string; url: string; relation: string }[]
    return {
      id: c.id,
      code: c.code,
      status: c.status,
      statusLabel: STATUS_LABEL[c.status],
      statusSource: STATUS_SOURCE[c.status],
      tic: c.tic,
      starName: catRow?.host ?? `TIC ${c.tic}`,
      ra: star.ra,
      dec: star.dec,
      tmag: star.tmag,
      teff: star.teff,
      rStar: star.radiusSun,
      sectors: J(c.sectors, []),
      observedFrom: mjd(runs.a),
      observedTo: mjd(runs.b),
      period: { value: c.period, kind: 'measured', note: 'Box Least Squares period from the TESS light curve.' },
      t0: { value: c.t0, kind: 'measured', note: 'Mid-transit time, BTJD (BJD − 2457000).' },
      durationHours: { value: c.duration * 24, kind: 'measured', note: 'Box duration from the BLS grid (coarse).' },
      depthPpm: { value: c.depth * 1e6, kind: 'measured', note: `± ${Math.round(c.depth_err * 1e6)} ppm` },
      radiusEarth: der.radius ? { value: der.radius, kind: 'estimated', note: 'From depth and the catalogue stellar radius (±10% assumed); ignores limb darkening and dilution.' } : { value: null, kind: 'unknown', note: 'Stellar radius unknown.' },
      massEarth: catRow?.mass_earth ? { value: null, kind: 'catalogue', note: `Archive value for the confirmed planet: ${catRow.mass_earth.toFixed(1)} M⊕.` } : { value: null, kind: 'unknown', note: 'Transit photometry cannot measure mass; radial-velocity or transit-timing data are needed.' },
      eqTempK: der.eqTemp ? { value: der.eqTemp.value, kind: 'estimated', note: der.eqTemp.assumption } : { value: null, kind: 'unknown', note: 'Stellar temperature or radius unknown.' },
      snr: c.snr,
      sde: c.sde,
      nTransits: c.n_transits,
      assessment: J(c.assessment, null as never),
      matches,
      papers,
      priority: c.priority,
      createdAt: c.created_at,
      updatedAt: c.updated_at,
      lastAnalysedAt: c.last_analysed_at
    }
  }
  candidates(f: { status?: CandidateStatus | 'own' | 'all'; q?: string; sort?: 'priority' | 'recent' | 'snr' | 'period' } = {}): CandidateView[] {
    const order = f.sort === 'recent' ? 'updated_at DESC' : f.sort === 'snr' ? 'snr DESC' : f.sort === 'period' ? 'period' : 'priority DESC, snr DESC'
    let rows = this.db.prepare(`SELECT * FROM sci_candidates ORDER BY ${order} LIMIT 1000`).all() as CandRow[]
    if (f.status === 'own') rows = rows.filter((r) => STATUS_SOURCE[r.status] === 'jarvis' && r.status !== 'rejected')
    else if (f.status && f.status !== 'all') rows = rows.filter((r) => r.status === f.status)
    const q = (f.q ?? '').trim().toLowerCase()
    if (q) rows = rows.filter((r) => r.code.toLowerCase().includes(q) || String(r.tic).includes(q.replace(/^tic\s*/, '')))
    return rows.map((r) => this.view(r))
  }
  run(id: number): AnalysisRunView {
    const r = this.db.prepare('SELECT * FROM sci_runs WHERE id = ?').get(id) as Record<string, unknown> | undefined
    if (!r) throw new Error('That analysis run does not exist.')
    return { id: r.id as number, tic: r.tic as number, sector: (r.sector as number) ?? null, datasetIds: J(r.dataset_ids as string, []), algorithm: r.algorithm as string, params: J(r.params as string, {}), startedAt: r.started_at as string, finishedAt: (r.finished_at as string) ?? null, status: r.status as AnalysisRunView['status'], error: (r.error as string) ?? null, summary: r.summary as string, signals: J(r.signals as string, []), plot: J(r.plot as string, null), quality: J(r.quality as string, { points: 0, dropped: 0, cadenceMin: 0, baselineDays: 0, noisePpm: 0 }) }
  }
  runs(limit = 100): { id: number; tic: number; sector: number | null; status: string; summary: string; at: string; detected: number }[] {
    return (this.db.prepare('SELECT id, tic, sector, status, summary, started_at, signals FROM sci_runs ORDER BY id DESC LIMIT ?').all(limit) as { id: number; tic: number; sector: number | null; status: string; summary: string; started_at: string; signals: string }[]).map((r) => ({ id: r.id, tic: r.tic, sector: r.sector, status: r.status, summary: r.summary, at: r.started_at, detected: J<{ detected: boolean }[]>(r.signals, []).filter((s) => s.detected).length }))
  }
  datasets(tic: number): { id: number; sector: number; obsId: string; url: string; status: string; sha256: string | null; bytes: number | null; retrievedAt: string | null }[] {
    return (this.db.prepare('SELECT * FROM sci_datasets WHERE tic = ? ORDER BY sector').all(tic) as Record<string, unknown>[]).map((d) => ({ id: d.id as number, sector: d.sector as number, obsId: d.obs_id as string, url: d.url as string, status: d.status as string, sha256: (d.sha256 as string) ?? null, bytes: (d.bytes as number) ?? null, retrievedAt: (d.retrieved_at as string) ?? null }))
  }

  private docView(r: Record<string, unknown>): DocumentView {
    const id = r.id as number
    return { id, source: r.source as string, externalId: r.external_id as string, title: r.title as string, authors: J(r.authors as string, []), published: (r.published as string) ?? null, abstract: r.abstract as string, url: r.url as string, level: r.level as DocumentView['level'], entities: (this.db.prepare('SELECT entity FROM sci_entities WHERE doc_id = ?').all(id) as { entity: string }[]).map((e) => e.entity), candidates: (this.db.prepare('SELECT candidate_id FROM sci_citations WHERE doc_id = ?').all(id) as { candidate_id: number }[]).map((x) => x.candidate_id) }
  }
  /** Library search: full-text (FTS5), object identifier, source, date range, or semantic similarity. */
  async searchLibrary(q: { text?: string; entity?: string; source?: string; from?: string; to?: string; semantic?: boolean; limit?: number } = {}): Promise<DocumentView[]> {
    const limit = Math.min(200, q.limit ?? 50)
    const where: string[] = []
    const args: unknown[] = []
    if (q.source) (where.push('d.source = ?'), args.push(q.source))
    if (q.from) (where.push('d.published >= ?'), args.push(q.from))
    if (q.to) (where.push('d.published <= ?'), args.push(q.to))
    if (q.entity) (where.push('d.id IN (SELECT doc_id FROM sci_entities WHERE entity = ?)'), args.push(q.entity.trim()))
    const text = (q.text ?? '').trim()
    if (text && q.semantic && this.d.embedder) {
      const m = await this.d.embedder()
      if (m) {
        const [v] = await m.embedQuery([text])
        const rows = this.db.prepare(`SELECT d.* FROM sci_documents d WHERE d.embedding IS NOT NULL ${where.length ? `AND ${where.join(' AND ')}` : ''} ORDER BY d.published DESC LIMIT 20000`).all(...args) as Record<string, unknown>[]
        const scored = rows.map((r) => {
          const e = r.embedding as Buffer
          const f = new Float32Array(e.buffer, e.byteOffset, e.byteLength / 4)
          let dot = 0
          for (let i = 0; i < f.length; i++) dot += f[i] * v[i]
          return { r, s: dot }
        })
        return scored.sort((a, b) => b.s - a.s).slice(0, limit).map((x) => this.docView(x.r))
      }
    }
    if (text) {
      const fts = text.replace(/["']/g, ' ').split(/\s+/).filter((w) => w.length > 1).map((w) => `"${w}"`).join(' ')
      if (fts) (where.push('d.id IN (SELECT rowid FROM sci_documents_fts WHERE sci_documents_fts MATCH ?)'), args.push(fts))
    }
    const rows = this.db.prepare(`SELECT d.* FROM sci_documents d ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY d.published DESC LIMIT ?`).all(...args, limit) as Record<string, unknown>[]
    return rows.map((r) => this.docView(r))
  }
  document(id: number): DocumentView & { body: string; related: DocumentView[]; doi: string | null } {
    const r = this.db.prepare('SELECT * FROM sci_documents WHERE id = ?').get(id) as Record<string, unknown> | undefined
    if (!r) throw new Error('That document does not exist.')
    const v = this.docView(r)
    const related = v.entities.length ? (this.db.prepare(`SELECT d.*, COUNT(*) AS k FROM sci_entities e JOIN sci_documents d ON d.id = e.doc_id WHERE e.entity IN (${v.entities.map(() => '?').join(',')}) AND d.id != ? GROUP BY d.id ORDER BY k DESC, d.published DESC LIMIT 10`).all(...v.entities, id) as Record<string, unknown>[]).map((x) => this.docView(x)) : []
    return { ...v, body: String(r.body ?? '').slice(0, 20000), related, doi: (r.doi as string) ?? null }
  }

  tasks(status?: TaskView['status'], limit = 200): TaskView[] {
    const rows = (status ? this.db.prepare('SELECT * FROM sci_tasks WHERE status = ? ORDER BY id DESC LIMIT ?').all(status, limit) : this.db.prepare("SELECT * FROM sci_tasks ORDER BY CASE status WHEN 'running' THEN 0 WHEN 'queued' THEN 1 ELSE 2 END, priority DESC, id DESC LIMIT ?").all(limit)) as TaskRow[]
    return rows.map((t) => ({ id: t.id, kind: t.kind, key: t.key, status: t.status, priority: t.priority, attempts: t.attempts, reason: t.reason, error: t.error, result: t.result, createdAt: t.created_at, startedAt: t.started_at, finishedAt: t.finished_at }))
  }
  retryTask(id: number): void {
    this.db.prepare("UPDATE sci_tasks SET status = 'queued', attempts = 0, error = NULL, not_before = NULL WHERE id = ? AND status = 'failed'").run(id)
    this.changed()
  }
  events(limit = 100, minSeverity: 'info' | 'notable' = 'info') {
    const sev = minSeverity === 'notable' ? "AND severity IN ('notable','important','error')" : ''
    return (this.db.prepare(`SELECT at, kind, severity, text, link FROM sci_events WHERE 1 ${sev} ORDER BY id DESC LIMIT ?`).all(limit) as ScienceOverview['recent'])
  }

  overview(): ScienceOverview {
    const s = this.settings()
    const months = this.months()
    const doneMonths = (this.db.prepare("SELECT COUNT(*) AS n FROM sci_tasks WHERE kind = 'ingest_month' AND key LIKE 'arxiv:%' AND status = 'done'").get() as { n: number }).n
    const discovered = (this.db.prepare("SELECT COALESCE(SUM(json_extract(checkpoint, '$.total')), 0) AS n FROM sci_tasks WHERE kind = 'ingest_month'").get() as { n: number }).n
    const counts = Object.fromEntries(STATUSES.map((x) => [x, 0])) as Record<CandidateStatus, number>
    for (const r of this.db.prepare('SELECT status, COUNT(*) AS n FROM sci_candidates GROUP BY status').all() as { status: CandidateStatus; n: number }[]) counts[r.status] = r.n
    const cat = (k: string) => (this.db.prepare('SELECT COUNT(*) AS n FROM sci_catalog WHERE kind = ?').get(k) as { n: number }).n
    const ds = (st: string) => (this.db.prepare('SELECT COUNT(*) AS n FROM sci_datasets WHERE status = ?').get(st) as { n: number }).n
    const q = (st: string) => (this.db.prepare('SELECT COUNT(*) AS n FROM sci_tasks WHERE status = ?').get(st) as { n: number }).n
    const sources: ScienceOverview['sources'] = (['exoplanetArchive', 'mast', 'arxiv', 'ntrs', 'ads'] as SourceId[]).map((id) => {
      const st = this.http.status.get(id)
      const enabled = s.sources[id]
      const unconf = id === 'ads' && !this.d.adsToken?.()
      return { id, name: SOURCE_NAME[id], status: !enabled ? 'disabled' : unconf ? 'unconfigured' : !st ? 'ok' : st.ok ? 'ok' : 'error', detail: !enabled ? 'Disabled in settings.' : unconf ? 'Needs your free NASA ADS API token (Settings → Research sources).' : st ? `${st.ok ? 'Last request succeeded' : `Last request failed: ${st.detail}`} (${new Date(st.at).toLocaleString()}).` : 'Not contacted yet in this session.', lastOk: st?.ok ? st.at : null }
    })
    const { from, to } = this.windowDates()
    return {
      settings: s,
      running: !!this.current,
      pausedReason: this.pausedReason(),
      history: { monthsTotal: months.length, monthsDone: doneMonths, windowStart: from.toISOString().slice(0, 10), windowEnd: to.toISOString().slice(0, 10), papersIndexed: (this.db.prepare("SELECT COUNT(*) AS n FROM sci_documents WHERE source IN ('arxiv','ads')").get() as { n: number }).n, papersDiscovered: discovered, reportsIndexed: (this.db.prepare("SELECT COUNT(*) AS n FROM sci_documents WHERE source = 'ntrs'").get() as { n: number }).n },
      catalog: { confirmed: cat('confirmed'), toi: cat('toi'), koi: cat('koi'), lastSync: (this.db.prepare('SELECT MAX(retrieved_at) AS t FROM sci_catalog_versions').get() as { t: string | null }).t },
      observations: { sectorsListed: (this.db.prepare("SELECT COUNT(*) AS n FROM sci_tasks WHERE kind = 'list_sector' AND status = 'done'").get() as { n: number }).n, targetsListed: (this.db.prepare('SELECT COUNT(*) AS n FROM sci_datasets').get() as { n: number }).n, downloaded: (this.db.prepare('SELECT COUNT(*) AS n FROM sci_datasets WHERE retrieved_at IS NOT NULL').get() as { n: number }).n, analysed: ds('analysed'), failed: ds('failed') },
      candidates: counts,
      queue: { queued: q('queued'), running: q('running'), failed: q('failed'), doneToday: (this.db.prepare("SELECT COUNT(*) AS n FROM sci_tasks WHERE status = 'done' AND finished_at >= ?").get(new Date(this.now().getTime() - 86_400_000).toISOString()) as { n: number }).n },
      recent: this.events(12),
      sources,
      resources: { loadPerCore: Math.round((this.d.load?.() ?? 0) * 100) / 100, cacheMb: this.cacheMb(), analysesLastHour: this.analysesLastHour(), downloadsLastHour: this.downloadsLastHour() }
    }
  }
  current_(): { kind: string; key: string; seconds: number } | null {
    return this.current ? { kind: this.current.kind, key: this.current.key, seconds: Math.round((Date.now() - this.current.since) / 1000) } : null
  }
  calibration(): { attempted: number; recovered: number } {
    const rows = this.db.prepare("SELECT text FROM sci_events WHERE kind = 'calibration'").all() as { text: string }[]
    return { attempted: rows.length, recovered: rows.filter((r) => r.text.startsWith('Calibration: recovered')).length }
  }

  /** Manually queue a transit search for a star (all available sectors, newest first). */
  async investigateTic(tic: number): Promise<{ queued: number; text: string }> {
    if (!Number.isInteger(tic) || tic <= 0) throw new Error('Give a TIC number.')
    const obs = await sectorsForTic(this.http, tic)
    if (!obs.length) return { queued: 0, text: `MAST has no TESS 2-minute light curves for TIC ${tic}.` }
    const known = !!this.db.prepare('SELECT 1 FROM sci_catalog WHERE tic = ?').get(tic)
    const ins = this.db.prepare("INSERT OR IGNORE INTO sci_datasets (mission, tic, sector, obs_id, uri, url, t_min, t_max, ra, dec, known_host, status, listed_at) VALUES ('TESS', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'listed', ?)")
    let queued = 0
    for (const o of obs.sort((a, b) => b.sector - a.sector).slice(0, 6)) {
      ins.run(o.tic, o.sector, o.obsId, lcUri(o.obsId), lcUrl(o.obsId), o.tMin, o.tMax, o.ra, o.dec, known ? 1 : 0, this.iso())
      this.requeue('analyse_target', o.obsId, 90, `Requested by you: transit search of TIC ${tic} (sector ${o.sector}).`)
      queued++
    }
    this.changed()
    return { queued, text: `Queued ${queued} sector(s) of TIC ${tic} for analysis${this.settings().enabled ? '' : ' — start the research engine to run them'}.` }
  }

  // ---------------------------------------------------------------- briefing and report

  /** Meaningful developments for the daily briefing (last 24 h), never routine activity. */
  briefingItems(): { level: 'info' | 'warn' | 'critical'; text: string }[] {
    const since = new Date(this.now().getTime() - 86_400_000).toISOString()
    const ev = this.db.prepare("SELECT kind, severity, text FROM sci_events WHERE at >= ? AND severity IN ('notable','important','error') AND kind != 'calibration' ORDER BY CASE severity WHEN 'important' THEN 0 WHEN 'error' THEN 1 ELSE 2 END, id DESC LIMIT 6").all(since) as { kind: string; severity: string; text: string }[]
    return ev.map((e) => ({ level: e.severity === 'error' ? 'warn' : e.severity === 'important' ? 'warn' : 'info', text: `Scientific Intelligence — ${e.text}` }))
  }

  /** Full candidate report (deterministic; optional AI plain-language summary, labelled). */
  async report(id: number, withAi = false): Promise<{ markdown: string; aiSummary: string | null; svg: string | null }> {
    const c = this.candidate(id)
    const run = this.db.prepare('SELECT best_run_id FROM sci_candidates WHERE id = ?').get(id) as { best_run_id: number | null }
    const r = run.best_run_id ? this.run(run.best_run_id) : null
    const ds = this.datasets(c.tic)
    const L: string[] = []
    const fmt = (m: { value: unknown; kind: string; note?: string }, f: (v: never) => string) => (m.value === null || m.value === undefined ? `unknown${m.note ? ` (${m.note})` : ''}` : `${f(m.value as never)} — ${m.kind}${m.note ? ` (${m.note})` : ''}`)
    L.push(`# Candidate report: ${c.code}`, '', `Generated ${this.iso().slice(0, 16).replace('T', ' ')} UTC by JARVIS Scientific Intelligence (${ALGORITHM_VERSION}).`, '', `**Status:** ${c.statusLabel}. ${c.statusSource === 'jarvis' ? 'This is JARVIS’s internal assessment from public data. It is not a scientific confirmation and has not been reviewed by astronomers.' : 'This status comes from an external catalogue.'}`, '')
    L.push('## 1. Executive summary', `JARVIS found a repeating dip in the brightness of the star TIC ${c.tic} every ${c.period.value.toFixed(4)} days, about ${Math.round(c.depthPpm.value)} parts per million deep, in NASA TESS observations${c.sectors.length ? ` (sector${c.sectors.length > 1 ? 's' : ''} ${c.sectors.join(', ')})` : ''}. A planet passing in front of its star would cause such a dip — but so can other things, listed below. ${c.assessment.confidenceWhy}`, '')
    L.push('## 2. Why the signal is interesting', c.radiusEarth.value ? `If it is a planet, its size would be roughly ${c.radiusEarth.value.value.toFixed(1)} times Earth’s (range ${c.radiusEarth.value.low.toFixed(1)}–${c.radiusEarth.value.high.toFixed(1)}).${c.radiusEarth.value.value < 2 ? ' Planets this small are hard to find.' : ''}` : 'The size cannot be estimated because the star’s radius is unknown.', c.eqTempK.value ? `Its estimated equilibrium temperature is about ${Math.round(c.eqTempK.value)} K (${c.eqTempK.note}).${c.eqTempK.value > 180 && c.eqTempK.value < 320 ? ' That is in the temperate range.' : ''}` : '', c.matches.length ? `Catalogue matches: ${c.matches.map((m) => `${m.name} (${m.relation.replace(/_/g, ' ')})`).join('; ')}.` : 'No entry for this signal was found in the NASA Exoplanet Archive confirmed-planet, TOI or KOI tables at the last snapshot.', '')
    L.push('## 3. Original observations', ...ds.map((d) => `- TESS sector ${d.sector}: ${d.obsId} (${d.status}${d.sha256 ? `, SHA-256 ${d.sha256.slice(0, 16)}…` : ''}${d.retrievedAt ? `, retrieved ${d.retrievedAt.slice(0, 10)}` : ''})`), '')
    L.push('## 4. Data source', 'NASA TESS mission, Science Processing Operations Center (SPOC) 2-minute cadence light curves (PDCSAP flux), from the Mikulski Archive for Space Telescopes (MAST). Stellar parameters from the TESS Input Catalog values in the file headers.', '')
    L.push('## 5. Analysis methodology', 'Quality-flagged cadences removed; each sector normalised and detrended with a running median (0.75-day window); upward outliers clipped at 4σ; data binned to 10 minutes; Box Least Squares transit search (Kovács et al. 2002) over periods from 0.5 days to half the baseline; detection requires SDE ≥ 9, SNR ≥ 7.1 and at least three transits. Vetting follows the diagnostics used in Kepler/TESS data validation: odd/even depths, secondary eclipse, transit shape, centroid shift, stellar variability (Lomb–Scargle), instrumental periods and implied size.', r ? `Run #${r.id}, parameters: ${JSON.stringify(r.params)}.` : '', '')
    L.push('## 6. Measurements', `- Period: ${fmt(c.period, (v: number) => `${v.toFixed(5)} d`)}`, `- Mid-transit time: ${fmt(c.t0, (v: number) => `${v.toFixed(4)} BTJD`)}`, `- Duration: ${fmt(c.durationHours, (v: number) => `${v.toFixed(2)} h`)}`, `- Depth: ${fmt(c.depthPpm, (v: number) => `${Math.round(v)} ppm`)}`, `- Radius: ${c.radiusEarth.value ? `${c.radiusEarth.value.value.toFixed(2)} R⊕ (${c.radiusEarth.value.low.toFixed(2)}–${c.radiusEarth.value.high.toFixed(2)}) — estimated (${c.radiusEarth.note})` : `unknown (${c.radiusEarth.note})`}`, `- Mass: ${c.massEarth.kind === 'catalogue' ? c.massEarth.note : `unknown — ${c.massEarth.note}`}`, `- Equilibrium temperature: ${c.eqTempK.value ? `${Math.round(c.eqTempK.value)} K — estimated (${c.eqTempK.note})` : `unknown (${c.eqTempK.note})`}`, `- Host star: TIC ${c.tic}${c.tmag ? `, TESS magnitude ${c.tmag.toFixed(2)}` : ''}${c.teff ? `, Teff ${Math.round(c.teff)} K` : ''}${c.rStar ? `, R* ${c.rStar.toFixed(2)} R☉` : ''}${c.ra !== null ? `, RA ${c.ra.toFixed(5)}°, Dec ${c.dec!.toFixed(5)}°` : ''} (catalogue values)`, '')
    L.push('## 7. Statistical significance', `Signal detection efficiency ${c.sde.toFixed(1)} (threshold 9); transit SNR ${c.snr.toFixed(1)} (threshold 7.1); ${c.nTransits} transits observed. These measure how far the signal stands above the noise in these data; they are not the probability that it is a planet.`, '')
    L.push('## 8. Uncertainty', `Depth uncertainty ±${c.depthPpm.note?.replace('± ', '')}; period precision is limited by the observing baseline; the radius estimate assumes the catalogue stellar radius with ±10% uncertainty and ignores possible dilution by nearby stars; equilibrium temperature rests on stated assumptions.`, '')
    L.push('## 9. Alternative explanations', ...c.assessment.alternatives.map((a) => `- ${a}`), '')
    L.push('## 10. Comparison with existing research', c.matches.length ? c.matches.map((m) => `- ${m.name}: ${m.kind === 'confirmed' ? 'confirmed planet' : `${m.kind.toUpperCase()}${m.disposition ? ` (disposition ${m.disposition})` : ''}`}, ${m.relation.replace(/_/g, ' ')}${m.period ? `, catalogue period ${m.period} d` : ''} — ${m.url}`).join('\n') : '- No catalogue entry for this star and period.', c.papers.length ? `- ${c.papers.length} indexed publication(s) mention this star.` : '- No indexed publication mentions this star (TIC or TOI designation).', '')
    L.push('## 11. Supporting evidence', ...c.evidence.filter((e) => e.stance === 'supports').map((e) => `- ${e.summary}`), ...(c.evidence.some((e) => e.stance === 'supports') ? [] : ['- None beyond the detection itself.']), '')
    L.push('## 12. Conflicting evidence', ...c.evidence.filter((e) => e.stance === 'conflicts').map((e) => `- ${e.summary}`), ...c.assessment.checks.filter((x) => x.result === 'fail').map((x) => `- ${x.label}: ${x.value} — ${x.why}`), ...(c.evidence.some((e) => e.stance === 'conflicts') || c.assessment.checks.some((x) => x.result === 'fail') ? [] : ['- None found so far.']), '')
    L.push('## 13. Current assessment', `${c.statusLabel} (${c.statusSource === 'jarvis' ? 'JARVIS internal' : 'external catalogue'}). Checks:`, ...c.assessment.checks.map((x) => `- ${x.result.toUpperCase()} — ${x.label}: ${x.value}`), '', 'Status history:', ...c.events.map((e) => `- ${e.at.slice(0, 10)}: ${e.from ? `${STATUS_LABEL[e.from as CandidateStatus]} → ` : ''}${STATUS_LABEL[e.to as CandidateStatus]} — ${e.reason}`), '')
    L.push('## 14. Recommended next investigations', ...c.assessment.nextSteps.map((x) => `- ${x}`), '')
    L.push('## 15. References', ...ds.map((d) => `- TESS SPOC light curve ${d.obsId}: ${d.url}`), '- NASA Exoplanet Archive (Akeson et al. 2013, PASP 125, 989): https://exoplanetarchive.ipac.caltech.edu', '- Kovács, Zucker & Mazeh 2002, A&A 391, 369 (Box Least Squares).', '- Zechmeister & Kürster 2009, A&A 496, 577 (generalised Lomb–Scargle).', '- Twicken et al. 2018, PASP 130, 064502 (Kepler Data Validation diagnostics).', ...c.papers.map((p) => `- ${p.title}: ${p.url}`))
    const svg = r?.plot?.folded[0] ? foldedSvg(r.plot.folded[0]) : null
    let aiSummary: string | null = null
    if (withAi && this.d.complete) {
      try {
        aiSummary = (await this.d.complete({ system: 'You explain an astronomy candidate report to a non-expert in 5–7 sentences. Use ONLY the report text. Never call it a discovery or a confirmed planet unless the report says it is confirmed by the NASA Exoplanet Archive. Mention the main alternative explanations.', prompt: L.join('\n').slice(0, 12000), maxTokens: 600 })).trim()
      } catch {
        aiSummary = null
      }
    }
    return { markdown: L.filter((x) => x !== undefined).join('\n'), aiSummary, svg }
  }

  /** Deletes caches and research data (settings kept). */
  reset(): void {
    this.db.transaction(() => {
      for (const t of ['sci_citations', 'sci_evidence', 'sci_candidate_events', 'sci_candidates', 'sci_runs', 'sci_datasets', 'sci_entities', 'sci_documents', 'sci_catalog', 'sci_catalog_versions', 'sci_tasks', 'sci_events']) this.db.prepare(`DELETE FROM ${t}`).run()
    })()
    try {
      for (const f of readdirSync(this.cacheDir)) unlinkSync(join(this.cacheDir, f))
    } catch {
      /* ignore */
    }
    this.changed()
  }
}

/** A small SVG of the folded transit for reports. */
export function foldedSvg(f: { x: number[]; y: number[] }): string {
  if (!f.x.length) return ''
  const W = 520
  const H = 200
  const xs = f.x
  const ys = f.y
  const x0 = Math.min(...xs)
  const x1 = Math.max(...xs)
  const y0 = Math.min(...ys)
  const y1 = Math.max(...ys)
  const sx = (x: number) => 40 + ((x - x0) / (x1 - x0 || 1)) * (W - 50)
  const sy = (y: number) => 10 + ((y1 - y) / (y1 - y0 || 1)) * (H - 40)
  const pts = xs.map((x, i) => `<circle cx="${sx(x).toFixed(1)}" cy="${sy(ys[i]).toFixed(1)}" r="2" fill="#5ab0ff"/>`).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="#0b1118"/>${pts}<text x="${W / 2}" y="${H - 6}" fill="#9fb3c2" font-size="11" text-anchor="middle">hours from mid-transit</text><text x="4" y="14" fill="#9fb3c2" font-size="10">${(y1 - 1) * 1e6 > 0 ? '+' : ''}${Math.round((y1 - 1) * 1e6)} ppm</text><text x="4" y="${H - 30}" fill="#9fb3c2" font-size="10">${Math.round((y0 - 1) * 1e6)} ppm</text></svg>`
}
