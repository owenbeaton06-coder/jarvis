// EXOPLANET RESEARCH LABORATORY (main process) — built on Planet Discovery's data: the NASA Exoplanet
// Archive catalogue snapshots (confirmed planets, TESS TOIs, Kepler KOIs, with extra columns), JARVIS's own
// TESS transit candidates, and the literature index. Adds the research layer: a unified, filterable
// discovery feed; a laboratory per candidate (overview, analysis, habitability, evidence, history, AI
// conclusions with numbered evidence); the 6-stage pipeline (Confirmed only from authoritative records);
// a configurable Habitability Index; research missions; the weekly Most Interesting Candidate; reports with
// PDF export. Missions and the weekly pick are local computations (no paid services); AI is used only when
// you ask for an AI report, and every claim it makes must cite the evidence list it was given.
import type Database from 'better-sqlite3'
import { DEFAULT_WEIGHTS, HAB_COMPONENTS, KIND_LABEL, MISSION_TEMPLATES, SOURCE_LABEL, STAGE_LABEL, STAGES, archiveStage, canSet, habitability, matches, population, recommend, significance, unusual, type Habitability, type MissionSpec, type Population, type Stage, type Target, type TargetKind, type Weights } from '@shared/science/lab'
import type { CandidateStatus, CandidateView } from '@shared/science/types'
import { fetchSpectraPlanets, Http } from './sources'

const n = (v: unknown): number | null => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v))
const J = <T,>(s: unknown, fb: T): T => {
  try {
    return typeof s === 'string' && s ? (JSON.parse(s) as T) : fb
  } catch {
    return fb
  }
}
const JARVIS_STAGE: Record<CandidateStatus, Stage> = { new_signal: 'new', potential_candidate: 'investigating', needs_investigation: 'follow_up', independently_supported: 'promising', externally_reported: 'investigating', confirmed_planet: 'confirmed', rejected: 'false_positive' }

export interface LabDeps {
  db: Database.Database
  /** Planet Discovery's own candidates and catalogue refresh. */
  candidates: () => CandidateView[]
  syncCatalog: (kind: 'confirmed' | 'toi' | 'koi') => Promise<{ text: string }>
  ai: { ready: () => boolean; complete: (p: { system: string; prompt: string; maxTokens?: number }) => Promise<string> }
  emit: () => void
  notify: (title: string, body: string) => void
  log: (m: string, e?: unknown) => void
  http?: Http
  now?: () => Date
}

export interface FeedQuery {
  q?: string
  kinds?: TargetKind[]
  stages?: Stage[]
  distMax?: number
  radiusMin?: number
  radiusMax?: number
  periodMin?: number
  periodMax?: number
  sort?: 'significance' | 'habitability' | 'distance' | 'recent' | 'radius' | 'period'
  collection?: boolean
  offset?: number
  limit?: number
}
export interface FeedRow {
  key: string
  kind: TargetKind
  name: string
  host: string | null
  stage: Stage
  stageSource: Target['stageSource']
  distPc: number | null
  radius: number | null
  mass: number | null
  period: number | null
  spectype: string | null
  teff: number | null
  method: string | null
  facility: string | null
  discovered: string | null
  source: string
  habitability: number | null
  habConfidence: number
  inHz: boolean | null
  significance: number
  saved: boolean
}

export class PlanetLab {
  private cache: { at: number; targets: Target[]; byKey: Map<string, Target>; pop: Population } | null = null
  private http: Http
  private now: () => Date

  constructor(private d: LabDeps) {
    this.http = d.http ?? new Http()
    this.now = d.now ?? (() => new Date())
  }
  private iso = () => this.now().toISOString()
  private kv(key: string): string | null {
    return (this.d.db.prepare('SELECT value FROM lab_kv WHERE key = ?').get(key) as { value: string } | undefined)?.value ?? null
  }
  private setKv(key: string, value: string): void {
    this.d.db.prepare('INSERT INTO lab_kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)
  }
  invalidate(): void {
    this.cache = null
  }

  // ======================================================== targets (one model for every source)
  private load() {
    if (this.cache && Date.now() - this.cache.at < 5 * 60_000) return this.cache
    const spectra = new Set(J<string[]>(this.kv('spectra'), []))
    const overrides = new Map((this.d.db.prepare('SELECT key, stage FROM lab_status').all() as { key: string; stage: Stage }[]).map((r) => [r.key, r.stage]))
    const rows = this.d.db.prepare('SELECT * FROM sci_catalog').all() as Record<string, unknown>[]
    const confirmedNames = new Set(rows.filter((r) => r.kind === 'confirmed').map((r) => String(r.name)))
    const confirmedByTic = new Map(rows.filter((r) => r.kind === 'confirmed' && r.tic).map((r) => [Number(r.tic), String(r.name)]))
    const targets: Target[] = []
    for (const r of rows) {
      const x = J<Record<string, unknown>>(r.extra, {})
      const kind = r.kind as TargetKind
      const key = `${kind}:${r.name}`
      const disposition = (r.disposition as string | null) ?? (kind === 'koi' ? null : null)
      const arch = archiveStage(kind, disposition)
      const own = overrides.get(key)
      const stage: Stage = arch === 'confirmed' ? 'confirmed' : (own ?? arch ?? 'new')
      const confirmedAs = kind === 'koi' && x.kepler_name && confirmedNames.has(String(x.kepler_name)) ? String(x.kepler_name) : kind === 'toi' && r.tic && arch === 'confirmed' ? (confirmedByTic.get(Number(r.tic)) ?? null) : null
      targets.push({
        key,
        kind,
        name: String(r.name),
        host: (r.host as string | null) ?? (kind === 'toi' && r.tic ? `TIC ${r.tic}` : kind === 'koi' && r.kic ? `KIC ${r.kic}` : null),
        tic: n(r.tic),
        kic: n(r.kic),
        stage,
        stageSource: arch === 'confirmed' || (arch && !own) ? 'archive' : own ? 'you' : 'default',
        disposition,
        period: n(r.period),
        radius: n(r.radius_earth),
        radiusErr: kind === 'koi' ? (n(x.koi_prad_err1) !== null ? [n(x.koi_prad_err1)!, n(x.koi_prad_err2) ?? 0] : null) : n(x.pl_radeerr1) !== null ? [n(x.pl_radeerr1)!, n(x.pl_radeerr2) ?? 0] : null,
        mass: n(r.mass_earth),
        massProv: (x.pl_bmassprov as string) ?? null,
        eqTemp: n(r.eq_temp),
        insol: n(x.pl_insol ?? x.koi_insol),
        a: n(x.pl_orbsmax),
        ecc: n(x.pl_orbeccen),
        distPc: n(x.sy_dist ?? x.st_dist),
        spectype: (x.st_spectype as string) ?? null,
        teff: n(x.st_teff ?? x.koi_steff),
        rStar: n(x.st_rad ?? x.koi_srad),
        mStar: n(x.st_mass),
        logLum: n(x.st_lum),
        method: (x.discoverymethod as string) ?? (kind === 'toi' || kind === 'koi' ? 'Transit' : null),
        facility: (x.disc_facility as string) ?? (kind === 'toi' ? 'Transiting Exoplanet Survey Satellite (TESS)' : kind === 'koi' ? 'Kepler' : null),
        year: kind === 'confirmed' ? n(r.discovered) : r.discovered ? Number(String(r.discovered).slice(0, 4)) : null,
        discovered: (r.discovered as string | null) ?? null,
        nPlanets: n(x.sy_pnum),
        density: n(x.pl_dens),
        spectra: kind === 'confirmed' && spectra.has(String(r.name)),
        fpFlags: kind === 'koi' && x.koi_fpflag_nt !== undefined ? { nt: Number(x.koi_fpflag_nt) || 0, ss: Number(x.koi_fpflag_ss) || 0, co: Number(x.koi_fpflag_co) || 0, ec: Number(x.koi_fpflag_ec) || 0 } : null,
        koiScore: n(x.koi_score),
        snr: n(x.koi_model_snr),
        depthPpm: n(x.pl_trandep ?? x.koi_depth),
        durationH: n(x.pl_trandurh ?? x.koi_duration),
        tmag: n(x.st_tmag),
        confirmedAs,
        ra: n(r.ra),
        dec: n(r.dec),
        updated: (r.updated as string | null) ?? null,
        reference: (r.reference as string | null) ?? null
      })
    }
    // JARVIS's own transit candidates.
    for (const c of this.d.candidates()) {
      const key = `jarvis:${c.code}`
      const arch: Stage = JARVIS_STAGE[c.status]
      const own = overrides.get(key)
      const stage: Stage = arch === 'confirmed' ? 'confirmed' : (own ?? arch)
      targets.push({ key, kind: 'jarvis', name: c.code, host: c.starName ?? `TIC ${c.tic}`, tic: c.tic, kic: null, stage, stageSource: arch === 'confirmed' ? 'archive' : own ? 'you' : 'jarvis-pipeline', disposition: c.statusLabel, period: c.period.value, radius: c.radiusEarth.value?.value ?? null, radiusErr: c.radiusEarth.value ? [c.radiusEarth.value.high - c.radiusEarth.value.value, c.radiusEarth.value.low - c.radiusEarth.value.value] : null, mass: null, massProv: null, eqTemp: c.eqTempK.value, insol: null, a: null, ecc: null, distPc: null, spectype: null, teff: c.teff, rStar: c.rStar, mStar: null, logLum: null, method: 'Transit', facility: 'TESS (JARVIS analysis)', year: Number(c.createdAt.slice(0, 4)), discovered: c.createdAt.slice(0, 10), nPlanets: null, density: null, spectra: false, fpFlags: null, koiScore: null, snr: c.snr, depthPpm: c.depthPpm.value, durationH: c.durationHours.value, tmag: c.tmag, confirmedAs: c.matches.find((m) => m.kind === 'confirmed')?.name ?? null, ra: c.ra, dec: c.dec, updated: c.updatedAt, reference: null })
    }
    const byKey = new Map(targets.map((t) => [t.key, t]))
    this.cache = { at: Date.now(), targets, byKey, pop: population(targets.filter((t) => t.kind === 'confirmed')) }
    return this.cache
  }
  weights(): Weights {
    return { ...DEFAULT_WEIGHTS, ...J<Partial<Weights>>(this.kv('weights'), {}) }
  }
  setWeights(w: Partial<Weights>): Weights {
    const cur = this.weights()
    for (const k of HAB_COMPONENTS) if (w[k] !== undefined) cur[k] = Math.max(0, Math.min(10, Number(w[k]) || 0))
    this.setKv('weights', JSON.stringify(cur))
    return cur
  }
  private target(key: string): Target {
    const t = this.load().byKey.get(key)
    if (!t) throw new Error('That candidate is not in the current catalogue.')
    return t
  }
  private saved(): Set<string> {
    return new Set((this.d.db.prepare('SELECT key FROM lab_collection').all() as { key: string }[]).map((r) => r.key))
  }
  private row(t: Target, w: Weights, saved: Set<string>, pop: Population): FeedRow & { _h: Habitability } {
    const h = habitability(t, w)
    const s = significance(t, h, pop, this.now())
    return { key: t.key, kind: t.kind, name: t.name, host: t.host, stage: t.stage, stageSource: t.stageSource, distPc: t.distPc, radius: t.radius, mass: t.mass, period: t.period, spectype: t.spectype, teff: t.teff, method: t.method, facility: t.facility, discovered: t.discovered, source: SOURCE_LABEL[t.kind], habitability: h.score, habConfidence: h.confidence, inHz: h.inHz, significance: s.score, saved: saved.has(t.key), _h: h }
  }

  // ======================================================== overview & feed
  overview() {
    const { targets } = this.load()
    // A TOI/KOI that is confirmed is the same object as an entry in the confirmed-planet table: count objects once.
    const dup = (t: Target) => (t.kind === 'toi' || t.kind === 'koi') && t.stage === 'confirmed'
    const by = (s: Stage) => targets.filter((t) => t.stage === s && !dup(t)).length
    const versions = this.d.db.prepare('SELECT kind, retrieved_at, rows FROM sci_catalog_versions WHERE id IN (SELECT max(id) FROM sci_catalog_versions GROUP BY kind)').all() as { kind: string; retrieved_at: string; rows: number }[]
    const extra = (this.d.db.prepare("SELECT count(*) AS n FROM sci_catalog WHERE extra != '{}'").get() as { n: number }).n
    return {
      total: targets.filter((t) => !dup(t)).length,
      confirmedDuplicates: targets.filter(dup).length,
      stages: Object.fromEntries(STAGES.map((s) => [s, by(s)])) as Record<Stage, number>,
      byKind: { confirmed: targets.filter((t) => t.kind === 'confirmed').length, toi: targets.filter((t) => t.kind === 'toi').length, koi: targets.filter((t) => t.kind === 'koi').length, jarvis: targets.filter((t) => t.kind === 'jarvis').length },
      missionsActive: (this.d.db.prepare("SELECT count(*) AS n FROM lab_missions WHERE status IN ('queued','running')").get() as { n: number }).n,
      missionsDone: (this.d.db.prepare("SELECT count(*) AS n FROM lab_missions WHERE status = 'done'").get() as { n: number }).n,
      recent: this.d.db.prepare('SELECT key, at, from_stage AS fromStage, to_stage AS toStage, actor, reason FROM lab_status_history ORDER BY id DESC LIMIT 8').all(),
      reports: this.d.db.prepare('SELECT id, title, created_at AS at FROM lab_reports ORDER BY id DESC LIMIT 5').all(),
      weekly: this.weekly(true),
      catalogues: versions,
      enriched: extra,
      spectraAt: this.kv('spectraAt'),
      saved: this.saved().size
    }
  }

  feed(q: FeedQuery = {}): { rows: FeedRow[]; total: number } {
    const { targets, pop } = this.load()
    const w = this.weights()
    const saved = this.saved()
    const text = q.q?.trim().toLowerCase()
    let list = targets.filter(
      (t) =>
        (!q.kinds?.length || q.kinds.includes(t.kind)) &&
        (!q.stages?.length || q.stages.includes(t.stage)) &&
        (q.distMax === undefined || (t.distPc !== null && t.distPc <= q.distMax)) &&
        (q.radiusMin === undefined || (t.radius !== null && t.radius >= q.radiusMin)) &&
        (q.radiusMax === undefined || (t.radius !== null && t.radius <= q.radiusMax)) &&
        (q.periodMin === undefined || (t.period !== null && t.period >= q.periodMin)) &&
        (q.periodMax === undefined || (t.period !== null && t.period <= q.periodMax)) &&
        (!q.collection || saved.has(t.key)) &&
        (!text || `${t.name} ${t.host ?? ''} ${t.tic ?? ''} ${t.kic ?? ''} ${t.confirmedAs ?? ''}`.toLowerCase().includes(text))
    )
    const rows = list.map((t) => this.row(t, w, saved, pop))
    const sort = q.sort ?? 'significance'
    const num = (x: number | null, dflt: number) => (x === null ? dflt : x)
    rows.sort((a, b) =>
      sort === 'habitability' ? num(b.habitability, -1) * b.habConfidence - num(a.habitability, -1) * a.habConfidence : sort === 'distance' ? num(a.distPc, 1e9) - num(b.distPc, 1e9) : sort === 'recent' ? String(b.discovered ?? '').localeCompare(String(a.discovered ?? '')) : sort === 'radius' ? num(a.radius, 1e9) - num(b.radius, 1e9) : sort === 'period' ? num(a.period, 1e9) - num(b.period, 1e9) : b.significance - a.significance
    )
    list = []
    const off = Math.max(0, q.offset ?? 0)
    return { rows: rows.slice(off, off + Math.min(500, q.limit ?? 100)).map(({ _h, ...r }) => (void _h, r)), total: rows.length }
  }

  // ======================================================== candidate laboratory
  detail(key: string) {
    const t = this.target(key)
    const { pop, targets } = this.load()
    const h = habitability(t, this.weights())
    const sig = significance(t, h, pop, this.now())
    const u = unusual(t, pop)
    const rec = recommend(t, h)
    const history = this.d.db.prepare('SELECT at, from_stage AS fromStage, to_stage AS toStage, actor, reason, evidence FROM lab_status_history WHERE key = ? ORDER BY id DESC').all(key) as Record<string, unknown>[]
    const literature = this.literature(t)
    const siblings = targets.filter((x) => x.key !== key && ((t.host && x.host === t.host) || (t.tic && x.tic === t.tic) || (t.kic && x.kic === t.kic))).slice(0, 20).map((x) => ({ key: x.key, name: x.name, kind: x.kind, period: x.period, radius: x.radius, stage: x.stage, a: x.a }))
    const jarvis = t.kind === 'jarvis' ? this.d.candidates().find((c) => `jarvis:${c.code}` === key) ?? null : null
    const evidence = this.evidence(t, h, literature, jarvis)
    const reports = this.d.db.prepare('SELECT id, title, created_at AS at, ai FROM lab_reports WHERE key = ? ORDER BY id DESC').all(key)
    return {
      target: t,
      kindLabel: KIND_LABEL[t.kind],
      source: SOURCE_LABEL[t.kind],
      sourceUrl: this.sourceUrl(t),
      habitability: h,
      significance: sig,
      unusual: u,
      recommendation: rec,
      archiveStage: archiveStage(t.kind, t.disposition),
      history: history.map((r) => ({ ...r, evidence: J(r.evidence, []) })),
      literature,
      siblings,
      jarvis: jarvis ? { id: jarvis.id, assessment: jarvis.assessment, sectors: jarvis.sectors, nTransits: jarvis.nTransits, sde: jarvis.sde, matches: jarvis.matches } : null,
      evidence,
      reports,
      saved: this.saved().has(key)
    }
  }
  private sourceUrl(t: Target): string {
    if (t.kind === 'confirmed') return `https://exoplanetarchive.ipac.caltech.edu/overview/${encodeURIComponent(t.host ?? t.name)}`
    if (t.kind === 'toi' && t.tic) return `https://exofop.ipac.caltech.edu/tess/target.php?id=${t.tic}`
    if (t.kind === 'koi' && t.kic) return `https://exoplanetarchive.ipac.caltech.edu/overview/KIC%20${t.kic}`
    if (t.tic) return `https://exofop.ipac.caltech.edu/tess/target.php?id=${t.tic}`
    return 'https://exoplanetarchive.ipac.caltech.edu/'
  }
  /** Papers in the local literature index that mention this object (full-text search). */
  private literature(t: Target): { id: number; title: string; url: string; published: string | null; source: string }[] {
    const terms = [t.name, t.host, t.confirmedAs, t.tic ? `TIC ${t.tic}` : null, t.kic ? `KIC ${t.kic}` : null, t.kind === 'koi' ? t.name.replace(/^K0*/, 'KOI-') : null].filter((x): x is string => !!x && x.length > 3)
    const out = new Map<number, { id: number; title: string; url: string; published: string | null; source: string }>()
    for (const term of terms.slice(0, 5)) {
      try {
        const rows = this.d.db.prepare('SELECT d.id, d.title, d.url, d.published, d.source FROM sci_documents_fts f JOIN sci_documents d ON d.id = f.rowid WHERE sci_documents_fts MATCH ? ORDER BY d.published DESC LIMIT 8').all(`"${term.replace(/"/g, '')}"`) as { id: number; title: string; url: string; published: string | null; source: string }[]
        for (const r of rows) out.set(r.id, r)
      } catch {
        /* the literature index may not exist yet */
      }
    }
    return [...out.values()].slice(0, 15)
  }
  /** Numbered evidence: every conclusion (and the AI report) must cite these. */
  private evidence(t: Target, h: Habitability, lit: ReturnType<PlanetLab['literature']>, jarvis: CandidateView | null): { id: string; kind: 'catalogue' | 'estimate' | 'vetting' | 'literature' | 'pipeline'; text: string; source: string; url?: string }[] {
    const ev: { id: string; kind: 'catalogue' | 'estimate' | 'vetting' | 'literature' | 'pipeline'; text: string; source: string; url?: string }[] = []
    const add = (kind: (typeof ev)[number]['kind'], text: string, source: string, url?: string) => ev.push({ id: `E${ev.length + 1}`, kind, text, source, url })
    const src = SOURCE_LABEL[t.kind]
    const url = this.sourceUrl(t)
    add('catalogue', `${KIND_LABEL[t.kind]}${t.disposition ? `, archive disposition “${t.disposition}”` : ''}${t.confirmedAs ? `; same object as confirmed planet ${t.confirmedAs}` : ''}.`, src, url)
    if (t.period !== null) add('catalogue', `Orbital period ${t.period.toFixed(t.period < 10 ? 4 : 2)} days.`, src, url)
    if (t.radius !== null) add('catalogue', `Planet radius ${t.radius.toFixed(2)} R⊕${t.radiusErr ? ` (+${t.radiusErr[0].toFixed(2)}/${t.radiusErr[1].toFixed(2)})` : ''}.`, src, url)
    if (t.mass !== null) add('catalogue', `Planet mass ${t.mass.toFixed(2)} M⊕${t.massProv ? ` (${t.massProv})` : ''}.`, src, url)
    if (t.teff !== null || t.rStar !== null) add('catalogue', `Host star${t.spectype ? ` ${t.spectype}` : ''}: ${t.teff !== null ? `${Math.round(t.teff)} K` : 'temperature unknown'}, ${t.rStar !== null ? `${t.rStar.toFixed(2)} R☉` : 'radius unknown'}${t.distPc !== null ? `, ${t.distPc.toFixed(1)} pc (${(t.distPc * 3.2616).toFixed(0)} light-years)` : ''}.`, src, url)
    if (t.method || t.facility) add('catalogue', `Discovered by ${t.method ?? 'unknown method'}${t.facility ? ` with ${t.facility}` : ''}${t.year ? ` (${t.year})` : ''}.`, src, url)
    for (const p of h.parts.filter((x) => x.score !== null && x.basis === 'estimated')) add('estimate', `${p.detail}.`, 'JARVIS estimate from catalogue values')
    if (t.fpFlags) add('vetting', `Kepler vetting flags — not transit-like: ${t.fpFlags.nt ? 'yes' : 'no'}; stellar eclipse: ${t.fpFlags.ss ? 'yes' : 'no'}; centroid offset: ${t.fpFlags.co ? 'yes' : 'no'}; ephemeris match: ${t.fpFlags.ec ? 'yes' : 'no'}${t.koiScore !== null ? `; disposition score ${t.koiScore.toFixed(2)}` : ''}.`, src, url)
    if (t.spectra) add('catalogue', 'Atmospheric spectroscopy is listed in the NASA Exoplanet Archive.', 'NASA Exoplanet Archive — Atmospheric Spectroscopy table', 'https://exoplanetarchive.ipac.caltech.edu/cgi-bin/atmospheres/nph-firefly?atmospheres')
    if (jarvis) {
      add('pipeline', `JARVIS transit search: SNR ${jarvis.snr.toFixed(1)}, SDE ${jarvis.sde.toFixed(1)}, ${jarvis.nTransits} transits in TESS sector(s) ${jarvis.sectors.join(', ')}.`, 'JARVIS BLS pipeline on TESS SPOC light curves (MAST)')
      for (const c of jarvis.assessment.checks.filter((c) => c.result !== 'unknown')) add('vetting', `${c.label}: ${c.result} — ${c.value}. ${c.why}`, 'JARVIS vetting')
    }
    for (const l of lit.slice(0, 8)) add('literature', `“${l.title}”${l.published ? ` (${l.published.slice(0, 10)})` : ''}.`, l.source, l.url)
    return ev
  }

  // ======================================================== status pipeline
  setStage(key: string, to: Stage, reason: string, actor: 'you' | 'jarvis-recommendation' = 'you', evidence: string[] = []): Target {
    const t = this.target(key)
    const arch = archiveStage(t.kind, t.disposition)
    const ok = canSet(to, arch === 'confirmed' ? 'confirmed' : t.kind === 'jarvis' && t.stageSource === 'archive' ? 'confirmed' : null)
    if (!ok.ok) throw new Error(ok.why)
    if (t.stage === to) return t
    this.d.db.transaction(() => {
      this.d.db.prepare('INSERT INTO lab_status (key, stage, reason, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET stage = excluded.stage, reason = excluded.reason, updated_at = excluded.updated_at').run(key, to, reason, this.iso())
      this.d.db.prepare('INSERT INTO lab_status_history (key, at, from_stage, to_stage, actor, reason, evidence) VALUES (?, ?, ?, ?, ?, ?, ?)').run(key, this.iso(), t.stage, to, actor, reason.slice(0, 1000), JSON.stringify(evidence.slice(0, 20)))
    })()
    this.invalidate()
    this.d.emit()
    return this.target(key)
  }
  acceptRecommendation(key: string): Target {
    const t = this.target(key)
    const r = recommend(t, habitability(t, this.weights()))
    if (!r) throw new Error('There is no recommendation for this candidate now.')
    return this.setStage(key, r.to, `Accepted JARVIS recommendation: ${r.reasons.join(' ')}`, 'jarvis-recommendation', r.reasons)
  }

  // ======================================================== collection & comparison
  save(key: string, on: boolean, note = ''): void {
    this.target(key)
    if (on) this.d.db.prepare('INSERT INTO lab_collection (key, added_at, note) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET note = excluded.note').run(key, this.iso(), note)
    else this.d.db.prepare('DELETE FROM lab_collection WHERE key = ?').run(key)
    this.d.emit()
  }
  compare(keys: string[]) {
    const w = this.weights()
    const { pop } = this.load()
    return keys.slice(0, 6).map((k) => {
      const t = this.target(k)
      const h = habitability(t, w)
      return { target: t, habitability: h, significance: significance(t, h, pop, this.now()) }
    })
  }

  // ======================================================== habitability index
  habitabilityIndex(o: { includeFalse?: boolean; minConfidence?: number; limit?: number; kinds?: TargetKind[] } = {}) {
    const w = this.weights()
    const { targets } = this.load()
    const rows = targets
      .filter((t) => (o.includeFalse || t.stage !== 'false_positive') && (!o.kinds?.length || o.kinds.includes(t.kind)))
      .map((t) => ({ t, h: habitability(t, w) }))
      .filter((x) => x.h.score !== null && x.h.confidence >= (o.minConfidence ?? 0))
      .sort((a, b) => b.h.score! * (0.5 + b.h.confidence / 2) - a.h.score! * (0.5 + a.h.confidence / 2))
      .slice(0, Math.min(300, o.limit ?? 100))
    return { weights: w, rows: rows.map(({ t, h }) => ({ key: t.key, name: t.name, kind: t.kind, stage: t.stage, host: t.host, score: h.score, confidence: h.confidence, inHz: h.inHz, rocky: h.rocky, radius: t.radius, eqTemp: h.eqTemp, insol: h.insol, missing: h.missing, parts: h.parts })), disclaimer: 'A high score marks an interesting target for habitability research, not evidence of life or actual habitability.' }
  }

  // ======================================================== missions
  missions() {
    return (this.d.db.prepare('SELECT * FROM lab_missions ORDER BY id DESC LIMIT 100').all() as Record<string, unknown>[]).map((r) => ({ id: r.id as number, title: r.title as string, objective: r.objective as string, spec: J<MissionSpec>(r.spec, {}), method: r.method as string, origin: r.origin as string, status: r.status as string, progress: r.progress as number, investigated: r.investigated as number, findings: J<{ key: string; name: string; why: string[]; score: number; evidence: string[] }[]>(r.findings, []), report: r.report as string | null, error: r.error as string | null, createdAt: r.created_at as string, finishedAt: r.finished_at as string | null }))
  }
  templates() {
    return MISSION_TEMPLATES
  }
  /** Turn a natural-language request into criteria: AI when available (validated), else keyword rules. */
  async planMission(text: string): Promise<{ title: string; objective: string; spec: MissionSpec; method: string; via: 'ai' | 'rules' }> {
    const rules = (): MissionSpec => {
      const t = text.toLowerCase()
      const s: MissionSpec = { sort: 'significance', limit: 40 }
      if (/habitab|rocky|earth-?like|earth-?sized|liquid water|goldilocks/.test(t)) Object.assign(s, { inHz: /habitab|goldilocks|water/.test(t) ? true : undefined, radiusMax: 1.8, sort: 'habitability' as const })
      const pc = t.match(/(\d+)\s*(pc|parsec)/)
      const ly = t.match(/(\d+)\s*(ly|light[- ]?years?)/)
      if (pc) s.distMax = Number(pc[1])
      else if (ly) s.distMax = Number(ly[1]) / 3.2616
      else if (/nearby|close|closest|near/.test(t)) Object.assign(s, { distMax: 20, sort: 'distance' as const })
      if (/unusual|weird|strange|eccentric|rare|odd/.test(t)) Object.assign(s, { unusual: true, sort: 'unusual' as const })
      if (/multi|several planets|systems? with|rich system/.test(t)) s.minPlanets = 4
      if (/atmospher|spectr/.test(t)) s.hasSpectra = true
      if (/incomplete|missing|follow[- ]?up|no mass/.test(t)) Object.assign(s, { missingMass: true, stages: ['new', 'investigating', 'promising', 'follow_up'] as Stage[] })
      if (/tess|toi/.test(t)) s.kinds = ['toi']
      if (/kepler|koi/.test(t)) s.kinds = ['koi']
      if (/confirmed/.test(t)) s.kinds = ['confirmed']
      if (/hot jupiter/.test(t)) Object.assign(s, { radiusMin: 8, periodMax: 10 })
      if (/super-?earth/.test(t)) Object.assign(s, { radiusMin: 1.25, radiusMax: 2 })
      return s
    }
    let spec = rules()
    let via: 'ai' | 'rules' = 'rules'
    if (this.d.ai.ready()) {
      try {
        const raw = await this.d.ai.complete({ system: 'Convert an exoplanet research request into JSON criteria. Allowed keys: kinds (array of "confirmed","toi","koi","jarvis"), stages (array of "new","investigating","promising","follow_up","false_positive","confirmed"), radiusMin, radiusMax (Earth radii), periodMin, periodMax (days), distMax (parsecs; 1 pc = 3.26 light-years), eqTempMin, eqTempMax (K), inHz (boolean), minPlanets, hasSpectra (boolean), missingMass (boolean), incomplete (boolean), unusual (boolean), sort ("habitability"|"significance"|"distance"|"unusual"|"completeness"), limit (≤100), title (short), objective (one sentence). Reply with JSON only.', prompt: text, maxTokens: 300 })
        const j = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)) as MissionSpec & { title?: string; objective?: string }
        const clean: MissionSpec = {}
        const nums = ['radiusMin', 'radiusMax', 'periodMin', 'periodMax', 'distMax', 'eqTempMin', 'eqTempMax', 'minPlanets', 'limit'] as const
        for (const k of nums) if (typeof j[k] === 'number' && Number.isFinite(j[k])) (clean as Record<string, number>)[k] = j[k] as number
        for (const k of ['inHz', 'hasSpectra', 'missingMass', 'incomplete', 'unusual'] as const) if (typeof j[k] === 'boolean') clean[k] = j[k]
        if (Array.isArray(j.kinds)) clean.kinds = j.kinds.filter((k) => ['confirmed', 'toi', 'koi', 'jarvis'].includes(k))
        if (Array.isArray(j.stages)) clean.stages = j.stages.filter((k) => (STAGES as readonly string[]).includes(k))
        if (j.sort && ['habitability', 'significance', 'distance', 'unusual', 'completeness'].includes(j.sort)) clean.sort = j.sort
        clean.limit = Math.min(100, clean.limit ?? 40)
        spec = clean
        via = 'ai'
        return { title: (j.title ?? text).slice(0, 80), objective: (j.objective ?? text).slice(0, 300), spec, method: describeSpec(spec), via }
      } catch (e) {
        this.d.log('lab: mission planning with AI failed; using keyword rules', e)
      }
    }
    return { title: text.slice(0, 80), objective: text.slice(0, 300), spec, method: describeSpec(spec), via }
  }
  async createMission(o: { template?: string; text?: string; origin?: 'you' | 'jarvis' }): Promise<ReturnType<PlanetLab['missions']>[number]> {
    let plan: { title: string; objective: string; spec: MissionSpec; method: string }
    if (o.template) {
      const t = MISSION_TEMPLATES.find((x) => x.id === o.template)
      if (!t) throw new Error('Unknown mission template.')
      plan = { title: t.title, objective: t.objective, spec: t.spec, method: t.method }
    } else if (o.text?.trim()) plan = await this.planMission(o.text.trim())
    else throw new Error('Describe the mission or pick a template.')
    const id = Number(this.d.db.prepare("INSERT INTO lab_missions (title, objective, spec, method, origin, status, created_at) VALUES (?, ?, ?, ?, ?, 'queued', ?)").run(plan.title, plan.objective, JSON.stringify(plan.spec), plan.method, o.origin ?? 'you', this.iso()).lastInsertRowid)
    void this.runMission(id)
    return this.missions().find((m) => m.id === id)!
  }
  /** Runs locally over the catalogue (no external or paid calls): filter, investigate, rank, report. */
  async runMission(id: number): Promise<void> {
    const m = this.missions().find((x) => x.id === id)
    if (!m) return
    const set = (p: Record<string, unknown>) => this.d.db.prepare(`UPDATE lab_missions SET ${Object.keys(p).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(p).map((v) => (typeof v === 'object' && v !== null ? JSON.stringify(v) : (v as never))), id)
    try {
      set({ status: 'running', progress: 0, error: null })
      this.d.emit()
      const { targets, pop } = this.load()
      const w = this.weights()
      const spec = m.spec
      const hits: { t: Target; h: Habitability; s: number; u: ReturnType<typeof unusual>; sig: ReturnType<typeof significance> }[] = []
      const chunk = 2000
      for (let i = 0; i < targets.length; i += chunk) {
        for (const t of targets.slice(i, i + chunk)) {
          if (t.stage === 'false_positive' && !spec.stages?.includes('false_positive')) continue
          const h = habitability(t, w)
          const u = unusual(t, pop)
          if (!matches(t, h, spec, u)) continue
          const sig = significance(t, h, pop, this.now())
          const s = spec.sort === 'habitability' ? (h.score ?? 0) * (0.5 + h.confidence / 2) : spec.sort === 'distance' ? -(t.distPc ?? 1e9) : spec.sort === 'unusual' ? u.score * 100 : spec.sort === 'completeness' ? h.confidence * 100 : sig.score
          hits.push({ t, h, s, u, sig })
        }
        set({ progress: Math.min(0.95, (i + chunk) / targets.length), investigated: Math.min(targets.length, i + chunk) })
        await new Promise((r) => setImmediate(r))
      }
      hits.sort((a, b) => b.s - a.s)
      // Duplicates: a TOI/KOI that is the same object as a confirmed planet is reported once.
      const seen = new Set<string>()
      const top = hits.filter((x) => (x.t.confirmedAs && x.t.kind !== 'confirmed' ? (seen.has(x.t.confirmedAs) ? false : (seen.add(x.t.confirmedAs), true)) : (seen.add(x.t.name), true))).slice(0, spec.limit ?? 40)
      const findings = top.map((x) => ({ key: x.t.key, name: x.t.name, score: Math.round(x.s * 10) / 10, why: [...(x.h.score !== null ? [`habitability index ${x.h.score} (confidence ${Math.round(x.h.confidence * 100)}%)`] : []), ...(x.h.inHz ? ['inside the conservative habitable zone'] : []), ...(x.t.distPc !== null ? [`${x.t.distPc.toFixed(1)} pc away`] : []), ...x.u.why, ...(x.h.missing.length ? [`missing: ${x.h.missing.slice(0, 3).join(', ')}`] : [])], evidence: [SOURCE_LABEL[x.t.kind]] }))
      const report = missionReport(m.title, m.objective, m.method, targets.length, hits.length, findings)
      set({ status: 'done', progress: 1, investigated: targets.length, findings, report, finished_at: this.iso() })
      this.d.emit()
    } catch (e) {
      set({ status: 'failed', error: (e as Error).message })
      this.d.emit()
    }
  }
  deleteMission(id: number): void {
    this.d.db.prepare('DELETE FROM lab_missions WHERE id = ?').run(id)
    this.d.emit()
  }
  /** Mission ideas from gaps and patterns in the data (local counts, no AI). */
  suggestMissions() {
    const { targets, pop } = this.load()
    const w = this.weights()
    const ideas: { title: string; why: string; template?: string; text?: string }[] = []
    let hzNoMass = 0
    let newSmall = 0
    let spectraTemperate = 0
    const year = this.now().getFullYear()
    for (const t of targets) {
      if (t.stage === 'false_positive') continue
      const h = habitability(t, w)
      if (h.inHz && t.mass === null && (t.radius ?? 99) < 2) hzNoMass++
      if (t.kind === 'toi' && (t.year ?? 0) >= year - 1 && (t.radius ?? 99) < 2) newSmall++
      if (t.spectra && h.eqTemp.v !== null && h.eqTemp.v < 600) spectraTemperate++
    }
    if (hzNoMass) ideas.push({ title: 'Habitable-zone candidates without a mass', why: `${hzNoMass} small candidates sit in the habitable zone with no mass measurement — prime radial-velocity targets.`, template: 'incomplete' })
    if (newSmall) ideas.push({ title: 'New small TESS candidates', why: `${newSmall} TOIs under 2 R⊕ were added in the last two years.`, text: 'TESS candidates smaller than 2 Earth radii added recently' })
    if (spectraTemperate) ideas.push({ title: 'Temperate planets with atmospheric data', why: `${spectraTemperate} planets cooler than 600 K have spectroscopy in the archive.`, template: 'atmospheres' })
    const desert = targets.filter((t) => t.radius !== null && t.radius >= 2 && t.radius <= 4 && t.period !== null && t.period < 4).length
    if (desert) ideas.push({ title: 'The hot-Neptune desert', why: `${desert} objects sit in a region where few planets are found — each is scientifically valuable.`, text: 'unusual planets between 2 and 4 Earth radii with periods under 4 days' })
    void pop
    return ideas
  }

  // ======================================================== most interesting (weekly)
  private week(d = this.now()): string {
    const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
    const day = t.getUTCDay() || 7
    t.setUTCDate(t.getUTCDate() + 4 - day)
    const y = t.getUTCFullYear()
    return `${y}-W${String(Math.ceil(((t.getTime() - Date.UTC(y, 0, 1)) / 86400000 + 1) / 7)).padStart(2, '0')}`
  }
  weekly(create = true): { week: string; key: string; name: string; score: number; reasons: string[]; report: string; selectedAt: string } | null {
    const wk = this.week()
    const have = this.d.db.prepare('SELECT * FROM lab_weekly WHERE week = ?').get(wk) as Record<string, unknown> | undefined
    if (have) return { week: wk, key: have.key as string, name: have.name as string, score: have.score as number, reasons: J(have.reasons, []), report: have.report as string, selectedAt: have.selected_at as string }
    if (!create) return null
    const { targets, pop } = this.load()
    if (!targets.length) return null
    const past = new Set((this.d.db.prepare('SELECT key FROM lab_weekly').all() as { key: string }[]).map((r) => r.key))
    const w = this.weights()
    let best: { t: Target; h: Habitability; sig: ReturnType<typeof significance>; score: number } | null = null
    for (const t of targets) {
      if (t.stage === 'false_positive' || past.has(t.key)) continue
      const h = habitability(t, w)
      if (h.confidence < 0.35) continue
      const sig = significance(t, h, pop, this.now())
      // Interesting ≠ most habitable: novelty and rarity count as much as habitability, and evidence quality gates it.
      const score = sig.parts.unusual * 30 + sig.parts.novelty * 25 + sig.parts.habitability * 25 + sig.parts.evidence * 20
      if (!best || score > best.score) best = { t, h, sig, score }
    }
    if (!best) return null
    const reasons = best.sig.why.length ? best.sig.why : ['well-characterised candidate with complete data']
    const report = weeklyReport(best.t, best.h, best.sig, reasons)
    this.d.db.prepare('INSERT INTO lab_weekly (week, key, name, score, reasons, report, selected_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(wk, best.t.key, best.t.name, Math.round(best.score * 10) / 10, JSON.stringify(reasons), report, this.iso())
    this.d.notify('Most interesting candidate this week', `${best.t.name}: ${reasons.slice(0, 2).join('; ')}.`)
    return { week: wk, key: best.t.key, name: best.t.name, score: Math.round(best.score * 10) / 10, reasons, report, selectedAt: this.iso() }
  }
  weeklyArchive() {
    return (this.d.db.prepare('SELECT * FROM lab_weekly ORDER BY week DESC').all() as Record<string, unknown>[]).map((r) => ({ week: r.week as string, key: r.key as string, name: r.name as string, score: r.score as number, reasons: J<string[]>(r.reasons, []), selectedAt: r.selected_at as string }))
  }

  // ======================================================== reports
  async report(key: string, useAi: boolean): Promise<{ id: number; title: string; body: string; ai: boolean }> {
    const d = this.detail(key)
    const t = d.target
    const h = d.habitability
    const ev = d.evidence
    const cite = (pred: (e: (typeof ev)[number]) => boolean) => ev.filter(pred).map((e) => `[${e.id}]`).join('')
    const fmt = (v: number | null, digits = 2, unit = '') => (v === null ? 'unknown' : `${v.toFixed(digits)}${unit}`)
    const sections: string[] = []
    sections.push(`# Research report: ${t.name}`)
    sections.push(`*${KIND_LABEL[t.kind]} · status: ${STAGE_LABEL[t.stage]} (${t.stageSource === 'archive' ? 'from the archive' : t.stageSource === 'you' ? 'your assessment' : t.stageSource === 'jarvis-pipeline' ? 'JARVIS pipeline' : 'default'}) · generated ${this.iso().slice(0, 10)}*`)
    let summary = `${t.name}${t.host ? ` orbits ${t.host}` : ''}${t.period !== null ? ` every ${fmt(t.period, 2)} days` : ''}${t.radius !== null ? ` and is ${fmt(t.radius, 2)} times Earth's radius` : ''} ${cite((e) => e.kind === 'catalogue')}. ${h.score !== null ? `Its habitability-research index is ${h.score}/100 with ${Math.round(h.confidence * 100)}% data confidence${h.inHz ? ' and it lies inside the conservative habitable zone' : ''}.` : 'There is not enough data to assess habitability.'} ${d.recommendation ? `JARVIS recommends moving it to “${STAGE_LABEL[d.recommendation.to]}”.` : ''}`
    let analysis = ''
    let ai = false
    if (useAi && this.d.ai.ready()) {
      try {
        const prompt = `Object: ${t.name} (${KIND_LABEL[t.kind]}). Evidence (cite as [E#] for every claim; do not use any other facts):\n${ev.map((e) => `${e.id} (${e.kind}, ${e.source}): ${e.text}`).join('\n')}\nHabitability index: ${h.score ?? 'n/a'} (confidence ${h.confidence}); missing: ${h.missing.join(', ') || 'none'}.\nWrite four short sections with markdown headings: "What is known", "What the evidence suggests", "What remains uncertain", "Recommended observations and whether further investigation is justified". Distinguish measured values, estimates and hypotheses. Never state the planet is habitable or that life exists. Never claim confirmation unless evidence says the archive confirms it.`
        const text = await this.d.ai.complete({ system: 'You are a careful exoplanet scientist writing for an educated reader. Every factual sentence ends with evidence citations like [E2]. Hypotheses are labelled as hypotheses.', prompt, maxTokens: 1200 })
        // Keep only paragraphs that cite evidence (or are headings): uncited claims are dropped, not shown.
        analysis = text.split(/\n{2,}/).filter((p) => /^#/.test(p.trim()) || /\[E\d+\]/.test(p)).join('\n\n')
        ai = !!analysis
      } catch (e) {
        this.d.log('lab: AI report failed; using the rule-based report', e)
      }
    }
    if (!analysis) {
      analysis = [
        '## What is known',
        ev.filter((e) => e.kind === 'catalogue').map((e) => `- ${e.text} [${e.id}]`).join('\n'),
        '## What the evidence suggests',
        h.parts.filter((p) => p.score !== null && p.id !== 'completeness').map((p) => `- ${p.detail} ${p.basis === 'estimated' ? '(estimate)' : ''}`).join('\n') || '- Too little data for any assessment.',
        ...(t.fpFlags ? [`- Vetting: ${ev.find((e) => e.kind === 'vetting')?.text ?? ''} ${cite((e) => e.kind === 'vetting')}`] : []),
        '## What remains uncertain',
        h.missing.length ? `- Not measured: ${h.missing.join(', ')}.` : '- All key properties have catalogue values; their uncertainties are listed in the source.',
        ...(t.mass === null ? ['- Without a mass, composition is inferred from radius alone.'] : []),
        ...(t.kind !== 'confirmed' && t.stage !== 'confirmed' ? ['- It is not a confirmed planet: the signal could still be a false positive (e.g. an eclipsing binary or a blended star).'] : []),
        '## Recommended observations',
        [t.mass === null && t.radius !== null && t.radius < 4 ? '- Radial-velocity measurements to determine the mass and density.' : '', t.kind !== 'confirmed' ? '- Independent photometric follow-up and high-resolution imaging to rule out false positives.' : '', !t.spectra && h.inHz ? '- Transmission spectroscopy (e.g. JWST) if the host star is bright enough.' : '', d.recommendation ? `- ${d.recommendation.reasons.join(' ')}` : ''].filter(Boolean).join('\n') || '- No specific follow-up identified from the available data.'
      ].join('\n\n')
    }
    sections.push('## Executive summary', summary.trim())
    sections.push('## Candidate information', `| Property | Value | Basis |\n|---|---|---|\n| Period | ${fmt(t.period, 4, ' d')} | ${t.period !== null ? 'measured' : 'unknown'} |\n| Radius | ${fmt(t.radius, 2, ' R⊕')} | ${t.radius !== null ? 'measured' : 'unknown'} |\n| Mass | ${fmt(t.mass, 2, ' M⊕')} | ${t.mass !== null ? (t.massProv ?? 'measured') : 'unknown'} |\n| Insolation | ${fmt(h.insol.v, 2, ' S⊕')} | ${h.insol.basis} |\n| Equilibrium temperature | ${fmt(h.eqTemp.v, 0, ' K')} | ${h.eqTemp.basis} |\n| Distance | ${fmt(t.distPc, 1, ' pc')} | ${t.distPc !== null ? 'measured' : 'unknown'} |\n| Host star | ${t.spectype ?? ''} ${fmt(t.teff, 0, ' K')} | ${t.teff !== null ? 'measured' : 'unknown'} |\n| Discovery | ${t.method ?? 'unknown'}${t.facility ? `, ${t.facility}` : ''}${t.year ? ` (${t.year})` : ''} | catalogue |`)
    sections.push('## Methodology', `Catalogue values from ${SOURCE_LABEL[t.kind]} (snapshot dated in the Research Archive). Estimates are computed by JARVIS from catalogue values with the formula stated beside each. Habitable-zone limits: Kopparapu et al. (2014), conservative (runaway–maximum greenhouse). The habitability-research index is a weighted average of the available components (weights: ${HAB_COMPONENTS.map((k) => `${k} ${this.weights()[k]}`).join(', ')}); missing data lowers its confidence rather than being guessed.${ai ? ' The analysis sections were drafted by an AI model from the numbered evidence only; paragraphs without citations were removed.' : ''}`)
    sections.push(analysis)
    sections.push('## Habitability assessment', `${h.score !== null ? `Index ${h.score}/100, confidence ${Math.round(h.confidence * 100)}%.` : 'Not enough data.'} ${h.disclaimer}\n\n${h.parts.map((p) => `- **${p.id}**: ${p.score === null ? 'unknown' : Math.round(p.score * 100) + '%'} — ${p.detail}`).join('\n')}`)
    sections.push('## Uncertainties and limitations', `- ${h.missing.length ? `Missing: ${h.missing.join(', ')}.` : 'No key values missing.'}\n- Equilibrium temperatures ignore atmospheres and greenhouse warming.\n- Status “${STAGE_LABEL[t.stage]}”${t.stageSource === 'you' ? ' is your assessment, not an official classification' : ''}.`)
    sections.push('## References', ev.map((e) => `- [${e.id}] ${e.source}${e.url ? ` — ${e.url}` : ''}`).join('\n'))
    const body = sections.join('\n\n')
    const title = `${t.name} — research report`
    const id = Number(this.d.db.prepare('INSERT INTO lab_reports (key, title, body, sources, ai, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(key, title, body, JSON.stringify(ev.map((e) => ({ id: e.id, source: e.source, url: e.url }))), ai ? 1 : 0, this.iso()).lastInsertRowid)
    this.d.emit()
    return { id, title, body, ai }
  }
  reports() {
    return this.d.db.prepare('SELECT id, key, title, ai, created_at AS at FROM lab_reports ORDER BY id DESC LIMIT 200').all()
  }
  reportGet(id: number) {
    return this.d.db.prepare('SELECT id, key, title, body, ai, created_at AS at FROM lab_reports WHERE id = ?').get(id) ?? null
  }

  // ======================================================== data refresh
  /** Refresh the three catalogues (with the extra columns) and the spectroscopy list. Free, public APIs. */
  async refresh(): Promise<{ results: string[]; errors: string[] }> {
    const results: string[] = []
    const errors: string[] = []
    for (const kind of ['confirmed', 'toi', 'koi'] as const) {
      try {
        results.push(`${kind}: ${(await this.d.syncCatalog(kind)).text}`)
      } catch (e) {
        errors.push(`${kind}: could not be retrieved (${(e as Error).message})`)
      }
    }
    try {
      const names = await fetchSpectraPlanets(this.http)
      this.setKv('spectra', JSON.stringify(names))
      this.setKv('spectraAt', this.iso())
      results.push(`spectroscopy: ${names.length} planets`)
    } catch (e) {
      errors.push(`spectroscopy: could not be retrieved (${(e as Error).message})`)
    }
    this.setKv('refreshedAt', this.iso())
    this.invalidate()
    this.d.emit()
    return { results, errors }
  }
  needsEnrichment(): boolean {
    return (this.d.db.prepare("SELECT count(*) AS n FROM sci_catalog WHERE extra = '{}'").get() as { n: number }).n > 0 || !this.kv('spectraAt')
  }
}

function describeSpec(s: MissionSpec): string {
  const p: string[] = []
  if (s.kinds?.length) p.push(`sources: ${s.kinds.join(', ')}`)
  if (s.stages?.length) p.push(`stages: ${s.stages.join(', ')}`)
  if (s.radiusMin !== undefined || s.radiusMax !== undefined) p.push(`radius ${s.radiusMin ?? 0}–${s.radiusMax ?? '∞'} R⊕`)
  if (s.periodMin !== undefined || s.periodMax !== undefined) p.push(`period ${s.periodMin ?? 0}–${s.periodMax ?? '∞'} d`)
  if (s.distMax !== undefined) p.push(`within ${s.distMax.toFixed(1)} pc`)
  if (s.eqTempMin !== undefined || s.eqTempMax !== undefined) p.push(`equilibrium temperature ${s.eqTempMin ?? 0}–${s.eqTempMax ?? '∞'} K`)
  if (s.inHz) p.push('inside the conservative habitable zone (Kopparapu 2014)')
  if (s.minPlanets) p.push(`systems with ≥ ${s.minPlanets} planets`)
  if (s.hasSpectra) p.push('with atmospheric spectroscopy in the archive')
  if (s.missingMass) p.push('no mass measured')
  if (s.incomplete) p.push('three or more key properties missing')
  if (s.unusual) p.push('rare against the catalogue population')
  return `Filter every catalogue object and JARVIS signal (${p.join('; ') || 'no filters'}), excluding false positives; rank by ${s.sort ?? 'significance'}; report the top ${s.limit ?? 40}, merging duplicates of the same object.`
}

function missionReport(title: string, objective: string, method: string, total: number, matched: number, f: { name: string; why: string[] }[]): string {
  return `# Mission report: ${title}\n\n**Objective.** ${objective}\n\n**Method.** ${method}\n\n**Result.** ${total} objects examined; ${matched} met the criteria; the ${f.length} most relevant are listed below.\n\n${f.slice(0, 20).map((x, i) => `${i + 1}. **${x.name}** — ${x.why.join('; ')}`).join('\n')}\n\n**Limits.** Based on catalogue values and JARVIS estimates; missing measurements are treated as unknown, not guessed. Findings are research leads, not conclusions.`
}

function weeklyReport(t: Target, h: Habitability, sig: ReturnType<typeof significance>, reasons: string[]): string {
  return `# Most interesting candidate: ${t.name}\n\nSelected for: ${reasons.join('; ')}.\n\n**Why it matters.** Scores: rarity ${Math.round(sig.parts.unusual * 100)}%, novelty ${Math.round(sig.parts.novelty * 100)}%, habitability-research value ${Math.round(sig.parts.habitability * 100)}%, evidence quality ${Math.round(sig.parts.evidence * 100)}%. It was not chosen just for its habitability score.\n\n**Profile.** ${KIND_LABEL[t.kind]}${t.host ? ` orbiting ${t.host}` : ''}${t.period !== null ? `, period ${t.period.toFixed(2)} d` : ''}${t.radius !== null ? `, radius ${t.radius.toFixed(2)} R⊕` : ''}${t.distPc !== null ? `, ${t.distPc.toFixed(1)} pc away` : ''}. Habitability-research index ${h.score ?? 'n/a'} (confidence ${Math.round(h.confidence * 100)}%).\n\n**Open questions.** ${h.missing.length ? `Not yet measured: ${h.missing.join(', ')}.` : 'Key properties are all measured.'}\n\nSource: ${SOURCE_LABEL[t.kind]}.`
}
