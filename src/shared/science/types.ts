// Scientific Intelligence — shared types. Planet Discovery is the first module; the module registry
// lets future modules (astrophysics, solar system, climate…) plug into the same framework.
import type { TransitFit, Vetting } from './transit'

export interface ScienceModule {
  id: string
  name: string
  description: string
  available: boolean
}
export const SCIENCE_MODULES: ScienceModule[] = [{ id: 'planets', name: 'Planet Discovery', description: 'Exoplanet Research Laboratory: discovery feed, candidate laboratory, habitability index, research missions and reports on NASA Exoplanet Archive data, plus JARVIS’s own TESS transit search.', available: true }]

/** Separate statuses — JARVIS's internal assessment is never presented as official confirmation. */
export const STATUSES = ['new_signal', 'potential_candidate', 'needs_investigation', 'independently_supported', 'externally_reported', 'confirmed_planet', 'rejected'] as const
export type CandidateStatus = (typeof STATUSES)[number]
export const STATUS_LABEL: Record<CandidateStatus, string> = {
  new_signal: 'Newly detected signal',
  potential_candidate: 'Potential planetary candidate',
  needs_investigation: 'Candidate requiring further investigation',
  independently_supported: 'Independently supported candidate',
  externally_reported: 'Externally reported candidate',
  confirmed_planet: 'Scientifically confirmed planet (NASA Exoplanet Archive)',
  rejected: 'Likely false positive (JARVIS assessment)'
}
export const STATUS_SOURCE: Record<CandidateStatus, 'jarvis' | 'external'> = { new_signal: 'jarvis', potential_candidate: 'jarvis', needs_investigation: 'jarvis', independently_supported: 'jarvis', externally_reported: 'external', confirmed_planet: 'external', rejected: 'jarvis' }

export type Check = { id: string; label: string; result: 'pass' | 'warn' | 'fail' | 'unknown'; value: string; why: string }
export interface Assessment {
  checks: Check[]
  /** Transparent summary — counts of checks, never a fabricated probability. */
  confidence: 'low' | 'moderate' | 'high'
  confidenceWhy: string
  alternatives: string[]
  nextSteps: string[]
}

export type Measured<T> = { value: T; kind: 'measured' | 'estimated' | 'catalogue' | 'unknown'; note?: string }

export interface CatalogMatch {
  kind: 'confirmed' | 'toi' | 'koi'
  name: string
  period: number | null
  disposition: string | null
  relation: 'same' | 'alias' | 'same_star_different_period'
  url: string
}

export interface CandidateView {
  id: number
  code: string
  status: CandidateStatus
  statusLabel: string
  statusSource: 'jarvis' | 'external'
  tic: number
  starName: string | null
  ra: number | null
  dec: number | null
  tmag: number | null
  teff: number | null
  rStar: number | null
  sectors: number[]
  observedFrom: string | null
  observedTo: string | null
  period: Measured<number>
  t0: Measured<number>
  durationHours: Measured<number>
  depthPpm: Measured<number>
  radiusEarth: Measured<{ value: number; low: number; high: number } | null>
  massEarth: Measured<null>
  eqTempK: Measured<number | null>
  snr: number
  sde: number
  nTransits: number
  assessment: Assessment
  matches: CatalogMatch[]
  papers: { id: number; title: string; url: string; relation: string }[]
  priority: number
  createdAt: string
  updatedAt: string
  lastAnalysedAt: string | null
}

export interface AnalysisRunView {
  id: number
  tic: number
  sector: number | null
  datasetIds: number[]
  algorithm: string
  params: Record<string, unknown>
  startedAt: string
  finishedAt: string | null
  status: 'running' | 'done' | 'failed'
  error: string | null
  summary: string
  signals: { fit: TransitFit; vetting: Vetting; candidateId: number | null; detected: boolean }[]
  plot: { time: number[]; flux: number[]; trend: number[]; folded: { x: number[]; y: number[] }[] } | null
  quality: { points: number; dropped: number; cadenceMin: number; baselineDays: number; noisePpm: number }
}

export interface DocumentView {
  id: number
  source: string
  externalId: string
  title: string
  authors: string[]
  published: string | null
  abstract: string
  url: string
  level: 'metadata' | 'abstract' | 'fulltext'
  entities: string[]
  candidates: number[]
}

export type TaskKind = 'sync_catalog' | 'ingest_month' | 'ingest_recent' | 'list_sector' | 'analyse_target' | 'revisit_candidate' | 'fetch_fulltext' | 'link_papers' | 'embed_documents'
export interface TaskView {
  id: number
  kind: TaskKind
  key: string
  status: 'queued' | 'running' | 'done' | 'failed' | 'skipped'
  priority: number
  attempts: number
  reason: string
  error: string | null
  result: string | null
  createdAt: string
  startedAt: string | null
  finishedAt: string | null
}

export interface ScienceSettings {
  enabled: boolean
  windowYears: number
  sources: { exoplanetArchive: boolean; mast: boolean; arxiv: boolean; ntrs: boolean; ads: boolean }
  /** Analyses per hour (each downloads ~2 MB and runs a transit search). */
  maxAnalysesPerHour: number
  maxDownloadsPerHour: number
  /** Skip work when the 1-minute load average per core is above this. */
  maxLoadPerCore: number
  pauseOnBattery: boolean
  cacheLimitMb: number
  keepRawDays: number
  notify: { newSignal: boolean; highPriority: boolean; statusChange: boolean; relatedResearch: boolean; externalConfirmation: boolean; errors: boolean; majorPublication: boolean }
}
export const DEFAULT_SCIENCE_SETTINGS: ScienceSettings = {
  enabled: false,
  windowYears: 7,
  sources: { exoplanetArchive: true, mast: true, arxiv: true, ntrs: true, ads: false },
  maxAnalysesPerHour: 30,
  maxDownloadsPerHour: 40,
  maxLoadPerCore: 0.7,
  pauseOnBattery: true,
  cacheLimitMb: 1500,
  keepRawDays: 30,
  notify: { newSignal: false, highPriority: true, statusChange: true, relatedResearch: true, externalConfirmation: true, errors: true, majorPublication: false }
}

export interface ScienceOverview {
  settings: ScienceSettings
  running: boolean
  pausedReason: string | null
  history: { monthsTotal: number; monthsDone: number; windowStart: string; windowEnd: string; papersIndexed: number; papersDiscovered: number; reportsIndexed: number }
  catalog: { confirmed: number; toi: number; koi: number; lastSync: string | null }
  observations: { sectorsListed: number; targetsListed: number; downloaded: number; analysed: number; failed: number }
  candidates: Record<CandidateStatus, number>
  queue: { queued: number; running: number; failed: number; doneToday: number }
  recent: { at: string; kind: string; text: string; severity: 'info' | 'notable' | 'important' | 'error'; link: string | null }[]
  sources: { id: string; name: string; status: 'ok' | 'error' | 'unconfigured' | 'disabled'; detail: string; lastOk: string | null }[]
  resources: { loadPerCore: number; cacheMb: number; analysesLastHour: number; downloadsLastHour: number }
}
