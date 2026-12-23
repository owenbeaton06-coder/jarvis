// EXOPLANET RESEARCH LABORATORY — shared model and pure science rules (tested). Every value carries
// where it came from: measured (catalogue), estimated (computed by JARVIS from catalogue values, with the
// formula named) or unknown. Habitability scores rank candidates for habitability *research*; they are
// not evidence of life or of actual habitability.

export const STAGES = ['new', 'investigating', 'promising', 'follow_up', 'false_positive', 'confirmed'] as const
export type Stage = (typeof STAGES)[number]
export const STAGE_LABEL: Record<Stage, string> = { new: 'New Candidate', investigating: 'Under Investigation', promising: 'Promising Candidate', follow_up: 'Requires Follow-up', false_positive: 'False Positive', confirmed: 'Confirmed Planet' }

export type TargetKind = 'confirmed' | 'toi' | 'koi' | 'jarvis'
export const KIND_LABEL: Record<TargetKind, string> = { confirmed: 'Confirmed planet', toi: 'TESS Object of Interest', koi: 'Kepler Object of Interest', jarvis: 'JARVIS transit signal' }
export const SOURCE_LABEL: Record<TargetKind, string> = { confirmed: 'NASA Exoplanet Archive — Planetary Systems Composite (pscomppars)', toi: 'NASA Exoplanet Archive — TESS Project Candidates (toi)', koi: 'NASA Exoplanet Archive — Kepler Cumulative KOI table', jarvis: 'JARVIS transit search on TESS light curves (MAST)' }

export type Basis = 'measured' | 'estimated' | 'unknown'
export interface Value<T = number> {
  v: T | null
  basis: Basis
  note?: string
}

export interface Target {
  key: string
  kind: TargetKind
  name: string
  host: string | null
  tic: number | null
  kic: number | null
  stage: Stage
  stageSource: 'archive' | 'you' | 'jarvis-pipeline' | 'default'
  disposition: string | null
  period: number | null
  radius: number | null
  radiusErr: [number, number] | null
  mass: number | null
  massProv: string | null
  eqTemp: number | null
  insol: number | null
  a: number | null
  ecc: number | null
  distPc: number | null
  spectype: string | null
  teff: number | null
  rStar: number | null
  mStar: number | null
  /** log10 of stellar luminosity in solar units (archive convention). */
  logLum: number | null
  method: string | null
  facility: string | null
  year: number | null
  discovered: string | null
  nPlanets: number | null
  density: number | null
  spectra: boolean
  fpFlags: { nt: number; ss: number; co: number; ec: number } | null
  koiScore: number | null
  snr: number | null
  depthPpm: number | null
  durationH: number | null
  tmag: number | null
  confirmedAs: string | null
  ra: number | null
  dec: number | null
  updated: string | null
  reference: string | null
}

// ---------------------------------------------------------------- physics (documented estimates)
/** Kopparapu et al. (2014) habitable-zone limits for a 1 Earth-mass planet: runaway greenhouse (inner)
 *  and maximum greenhouse (outer), in units of Earth's insolation. Valid for 2600 K ≤ Teff ≤ 7200 K. */
export function hzLimits(teff: number): { inner: number; outer: number } | null {
  if (!(teff >= 2600 && teff <= 7200)) return null
  const t = teff - 5780
  const f = (s: number, a: number, b: number, c: number, d: number) => s + a * t + b * t ** 2 + c * t ** 3 + d * t ** 4
  return { inner: f(1.107, 1.332e-4, 1.58e-8, -8.308e-12, -1.931e-15), outer: f(0.356, 6.171e-5, 1.698e-9, -3.198e-12, -5.575e-16) }
}
/** Insolation (S⊕): measured, or L/a² with L from log L or R²(T/5772)⁴, and a from the orbit or Kepler's third law. */
export function insolation(t: Pick<Target, 'insol' | 'logLum' | 'rStar' | 'teff' | 'a' | 'period' | 'mStar'>): Value {
  if (t.insol !== null) return { v: t.insol, basis: 'measured' }
  const L = t.logLum !== null ? 10 ** t.logLum : t.rStar !== null && t.teff !== null ? t.rStar ** 2 * (t.teff / 5772) ** 4 : null
  const a = t.a ?? (t.period !== null && t.mStar !== null ? Math.cbrt(t.mStar * (t.period / 365.25) ** 2) : null)
  if (L === null || a === null || a <= 0) return { v: null, basis: 'unknown' }
  return { v: L / a ** 2, basis: 'estimated', note: `L/a² with L ${t.logLum !== null ? 'from the catalogue' : '= R★²(T★/5772 K)⁴'} and a ${t.a !== null ? 'from the catalogue' : 'from Kepler’s third law'}` }
}
/** Equilibrium temperature: measured, or 255 K × S^¼ (Bond albedo 0.3, full redistribution). */
export function eqTemperature(t: Pick<Target, 'eqTemp'>, s: Value): Value {
  if (t.eqTemp !== null) return { v: t.eqTemp, basis: 'measured', note: 'Catalogue value (albedo assumptions vary by source)' }
  if (s.v === null) return { v: null, basis: 'unknown' }
  return { v: 255 * s.v ** 0.25, basis: 'estimated', note: '255 K × S^¼ (Earth-like albedo 0.3)' }
}
/** Bulk density relative to Earth → g/cm³ (5.51 × M/R³). */
export function densityOf(t: Pick<Target, 'mass' | 'radius' | 'density'>): Value {
  if (t.density !== null) return { v: t.density, basis: 'measured' }
  if (t.mass !== null && t.radius !== null && t.radius > 0) return { v: (5.51 * t.mass) / t.radius ** 3, basis: 'estimated', note: '5.51 g/cm³ × M/R³' }
  return { v: null, basis: 'unknown' }
}

// ---------------------------------------------------------------- habitability index
export const HAB_COMPONENTS = ['hz', 'radius', 'temperature', 'composition', 'star', 'atmosphere', 'completeness'] as const
export type HabComponent = (typeof HAB_COMPONENTS)[number]
export const HAB_LABEL: Record<HabComponent, string> = { hz: 'Habitable-zone position', radius: 'Planet radius', temperature: 'Equilibrium temperature', composition: 'Possible rocky composition', star: 'Host star', atmosphere: 'Atmospheric observations', completeness: 'Data completeness' }
export type Weights = Record<HabComponent, number>
export const DEFAULT_WEIGHTS: Weights = { hz: 3, radius: 2, temperature: 2, composition: 1.5, star: 1, atmosphere: 0.5, completeness: 1 }

export interface HabPart {
  id: HabComponent
  score: number | null
  basis: Basis
  detail: string
}
export interface Habitability {
  score: number | null
  confidence: number
  parts: HabPart[]
  missing: string[]
  inHz: boolean | null
  insol: Value
  eqTemp: Value
  density: Value
  hz: { inner: number; outer: number } | null
  rocky: 'likely' | 'possible' | 'unlikely' | 'unknown'
  disclaimer: string
}
const clamp = (x: number) => Math.max(0, Math.min(1, x))
const KEY_FIELDS: [keyof Target, string][] = [
  ['radius', 'planet radius'],
  ['mass', 'planet mass'],
  ['period', 'orbital period'],
  ['teff', 'star temperature'],
  ['rStar', 'star radius'],
  ['distPc', 'distance'],
  ['eqTemp', 'equilibrium temperature (catalogue)'],
  ['insol', 'insolation (catalogue)']
]

export function habitability(t: Target, w: Weights = DEFAULT_WEIGHTS): Habitability {
  const insol = insolation(t)
  const eq = eqTemperature(t, insol)
  const dens = densityOf(t)
  const hz = t.teff !== null ? hzLimits(t.teff) : null
  const parts: HabPart[] = []
  // Habitable zone.
  if (insol.v !== null && hz) {
    const s = insol.v
    const inside = s <= hz.inner && s >= hz.outer
    const edge = s > hz.inner ? hz.inner : hz.outer
    parts.push({ id: 'hz', score: inside ? 1 : clamp(1 - Math.abs(Math.log(s / edge)) / Math.log(2.5)), basis: insol.basis, detail: `${s.toFixed(2)} S⊕ (${insol.basis}); conservative zone ${hz.outer.toFixed(2)}–${hz.inner.toFixed(2)} S⊕ for a ${Math.round(t.teff!)} K star (Kopparapu 2014)${inside ? ' — inside' : s > hz.inner ? ' — too much starlight' : ' — too little starlight'}` })
  } else parts.push({ id: 'hz', score: null, basis: 'unknown', detail: insol.v === null ? 'Insolation unknown (needs stellar luminosity and orbit)' : 'Star temperature outside the 2600–7200 K range of the habitable-zone model' })
  // Radius.
  if (t.radius !== null) {
    const r = t.radius
    parts.push({ id: 'radius', score: r < 0.5 ? 0.6 : r <= 1.6 ? 1 : r <= 2 ? 0.5 : r <= 3 ? 0.2 : 0, basis: 'measured', detail: `${r.toFixed(2)} R⊕ — ${r <= 1.6 ? 'Earth-sized range (most planets this size are rocky)' : r <= 2 ? 'between rocky and gaseous (radius valley)' : 'likely a thick gas envelope (mini-Neptune or larger)'}` })
  } else parts.push({ id: 'radius', score: null, basis: 'unknown', detail: 'Radius unknown' })
  // Temperature.
  if (eq.v !== null) {
    const T = eq.v
    parts.push({ id: 'temperature', score: T >= 175 && T <= 320 ? 1 : clamp(1 - (T < 175 ? 175 - T : T - 320) / 150), basis: eq.basis, detail: `${Math.round(T)} K (${eq.basis}${eq.note ? `: ${eq.note}` : ''}). Equilibrium temperature ignores any greenhouse effect.` })
  } else parts.push({ id: 'temperature', score: null, basis: 'unknown', detail: 'Temperature unknown' })
  // Composition.
  let rocky: Habitability['rocky'] = 'unknown'
  if (dens.v !== null) {
    rocky = dens.v >= 4 ? 'likely' : dens.v >= 2.5 ? 'possible' : 'unlikely'
    parts.push({ id: 'composition', score: dens.v >= 4 ? 1 : dens.v >= 2.5 ? 0.5 : 0.1, basis: dens.basis, detail: `Bulk density ${dens.v.toFixed(2)} g/cm³ (${dens.basis}) → rocky ${rocky}${t.massProv && /sin/i.test(t.massProv) ? '; mass is a minimum (M sin i)' : ''}` })
  } else if (t.radius !== null) {
    rocky = t.radius < 1.5 ? 'likely' : t.radius < 2 ? 'possible' : 'unlikely'
    parts.push({ id: 'composition', score: t.radius < 1.5 ? 0.8 : t.radius < 2 ? 0.4 : 0.05, basis: 'estimated', detail: `No mass measured: from radius alone (planets under ~1.5 R⊕ are usually rocky) → rocky ${rocky}` })
  } else parts.push({ id: 'composition', score: null, basis: 'unknown', detail: 'Composition unknown (needs radius and mass)' })
  // Star.
  if (t.teff !== null) {
    const T = t.teff
    parts.push({ id: 'star', score: T >= 3900 && T <= 7000 ? 1 : T >= 3000 && T < 3900 ? 0.6 : T < 3000 ? 0.4 : 0.3, basis: 'measured', detail: `${Math.round(T)} K${t.spectype ? ` (${t.spectype})` : ''} — ${T < 3900 ? 'M dwarf: frequent flares and likely tidal locking in the habitable zone' : T > 7000 ? 'hot star: short lifetime and strong ultraviolet' : 'Sun-like range'}` })
  } else parts.push({ id: 'star', score: null, basis: 'unknown', detail: 'Star temperature unknown' })
  // Atmosphere (observations exist — not evidence of habitability).
  parts.push(t.spectra ? { id: 'atmosphere', score: 1, basis: 'measured', detail: 'Atmospheric spectroscopy exists in the NASA Exoplanet Archive (observations, not a detection of habitability)' } : { id: 'atmosphere', score: null, basis: 'unknown', detail: 'No atmospheric observations in the archive' })
  const present = KEY_FIELDS.filter(([k]) => t[k] !== null).length
  const completeness = present / KEY_FIELDS.length
  parts.push({ id: 'completeness', score: completeness, basis: 'measured', detail: `${present} of ${KEY_FIELDS.length} key properties known` })
  const avail = parts.filter((p) => p.score !== null && w[p.id] > 0)
  const den = avail.reduce((a, p) => a + w[p.id], 0)
  const score = den && avail.some((p) => p.id !== 'completeness') ? Math.round((avail.reduce((a, p) => a + w[p.id] * p.score!, 0) / den) * 100) : null
  const known = parts.filter((p) => p.id !== 'completeness' && p.score !== null && w[p.id] > 0)
  const estimated = known.filter((p) => p.basis === 'estimated').length
  const confidence = Math.round(clamp(completeness * 0.6 + (known.length / 6) * 0.4 - estimated * 0.05) * 100) / 100
  const inHz = insol.v !== null && hz ? insol.v <= hz.inner && insol.v >= hz.outer : null
  return { score, confidence, parts, missing: KEY_FIELDS.filter(([k]) => t[k] === null).map(([, l]) => l), inHz, insol, eqTemp: eq, density: dens, hz, rocky, disclaimer: 'Ranks candidates for habitability research. It is not evidence of life, liquid water or actual habitability.' }
}

// ---------------------------------------------------------------- status (authoritative vs assessment)
/** The stage the catalogues establish (null when they establish nothing beyond "candidate"). */
export function archiveStage(kind: TargetKind, disposition: string | null): Stage | null {
  const d = (disposition ?? '').toUpperCase()
  if (kind === 'confirmed') return 'confirmed'
  if (kind === 'toi') return d === 'CP' || d === 'KP' ? 'confirmed' : d === 'FP' || d === 'FA' ? 'false_positive' : null
  if (kind === 'koi') return d === 'CONFIRMED' ? 'confirmed' : d === 'FALSE POSITIVE' ? 'false_positive' : null
  return null
}
/** Only the archive can move something to (or out of) "Confirmed Planet". */
export function canSet(to: Stage, archive: Stage | null): { ok: boolean; why?: string } {
  if (to === 'confirmed' && archive !== 'confirmed') return { ok: false, why: 'Only authoritative records (the NASA Exoplanet Archive or the TESS follow-up working group) can confirm a planet.' }
  if (archive === 'confirmed' && to !== 'confirmed') return { ok: false, why: 'This planet is confirmed in the NASA Exoplanet Archive.' }
  return { ok: true }
}

export interface Recommendation {
  to: Stage
  reasons: string[]
  confidence: number
}
/** Evidence-based recommendation (never to "confirmed": that comes only from the archive). */
export function recommend(t: Target, h: Habitability): Recommendation | null {
  if (t.stage === 'confirmed') return null
  const f = t.fpFlags
  if (f && (f.nt || f.ss || f.co || f.ec)) {
    const why = [f.nt && 'the signal is not transit-like', f.ss && 'there is a stellar-eclipse signature (likely an eclipsing binary)', f.co && 'the light centroid shifts during transit (the source is probably a nearby star)', f.ec && 'the ephemeris matches another known object (contamination)'].filter(Boolean) as string[]
    if (t.stage !== 'false_positive') return { to: 'false_positive', reasons: [`Kepler vetting flags: ${why.join('; ')}.`, ...(t.koiScore !== null ? [`Disposition score ${t.koiScore.toFixed(2)} (0–1).`] : [])], confidence: 0.8 }
    return null
  }
  if (t.stage === 'false_positive') return null
  if (h.score !== null && h.score >= 65 && h.confidence >= 0.5 && h.inHz && t.stage !== 'promising') return { to: 'promising', reasons: [`Habitability-research index ${h.score}/100 with ${Math.round(h.confidence * 100)}% data confidence.`, 'Inside the conservative habitable zone.', ...(h.rocky === 'likely' ? ['Likely rocky.'] : [])], confidence: 0.65 }
  if ((h.inHz || (t.radius !== null && t.radius < 2)) && t.mass === null && t.stage !== 'follow_up') return { to: 'follow_up', reasons: ['No mass measurement: radial-velocity follow-up would establish its density and composition.', ...(t.tmag !== null && t.tmag < 10 ? [`Bright host (TESS magnitude ${t.tmag.toFixed(1)}): good for follow-up.`] : [])], confidence: 0.6 }
  if (t.stage === 'new' && (t.snr ?? 0) >= 10) return { to: 'investigating', reasons: [`Strong signal (SNR ${t.snr!.toFixed(1)}) worth a closer look.`], confidence: 0.55 }
  return null
}

// ---------------------------------------------------------------- significance & interestingness
export interface Population {
  logP: { mean: number; sd: number }
  logR: { mean: number; sd: number }
}
export function population(ts: Target[]): Population {
  const stat = (xs: number[]) => {
    const m = xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length)
    return { mean: m, sd: Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, xs.length)) || 1 }
  }
  return { logP: stat(ts.filter((t) => t.period).map((t) => Math.log10(t.period!))), logR: stat(ts.filter((t) => t.radius).map((t) => Math.log10(t.radius!))) }
}
export function unusual(t: Target, p: Population): { score: number; why: string[] } {
  const why: string[] = []
  let s = 0
  if (t.period !== null) {
    const z = Math.abs((Math.log10(t.period) - p.logP.mean) / p.logP.sd)
    if (z > 2) (s += 0.3, why.push(`orbital period ${t.period < 1 ? `under a day (${(t.period * 24).toFixed(1)} h)` : `of ${t.period.toFixed(0)} days`} is rare (${z.toFixed(1)}σ)`))
  }
  if (t.radius !== null) {
    const z = Math.abs((Math.log10(t.radius) - p.logR.mean) / p.logR.sd)
    if (z > 2) (s += 0.3, why.push(`radius ${t.radius.toFixed(1)} R⊕ is rare (${z.toFixed(1)}σ)`))
  }
  if (t.ecc !== null && t.ecc > 0.5) (s += 0.25, why.push(`highly eccentric orbit (e = ${t.ecc.toFixed(2)})`))
  if (t.nPlanets !== null && t.nPlanets >= 5) (s += 0.25, why.push(`one of ${t.nPlanets} planets in its system`))
  if (t.density !== null && t.density > 10) (s += 0.2, why.push(`very dense (${t.density.toFixed(1)} g/cm³)`))
  if (t.radius !== null && t.radius >= 2 && t.radius <= 4 && t.period !== null && t.period < 4) (s += 0.25, why.push('a “hot Neptune desert” planet: few planets this size orbit so close'))
  return { score: clamp(s), why }
}
export interface Significance {
  score: number
  parts: { habitability: number; novelty: number; unusual: number; evidence: number }
  why: string[]
}
export function significance(t: Target, h: Habitability, p: Population, now = new Date()): Significance {
  const u = unusual(t, p)
  const year = t.year ?? (t.discovered ? Number(t.discovered.slice(0, 4)) : null)
  const novelty = year ? clamp(1 - (now.getFullYear() - year) / 5) : t.kind === 'jarvis' ? 1 : 0.2
  const evidence = clamp(h.confidence * 0.6 + (t.stage === 'confirmed' ? 0.4 : t.stage === 'promising' ? 0.3 : t.stage === 'false_positive' ? 0 : 0.15) + (t.snr !== null ? Math.min(0.2, t.snr / 100) : 0))
  const hab = h.score !== null ? (h.score / 100) * h.confidence : 0
  const parts = { habitability: hab, novelty, unusual: u.score, evidence }
  const score = t.stage === 'false_positive' ? 0 : Math.round((hab * 0.35 + novelty * 0.2 + u.score * 0.25 + evidence * 0.2) * 100)
  const why = [...(h.inHz ? ['in the habitable zone'] : []), ...(novelty > 0.6 ? [`discovered recently (${year ?? 'new signal'})`] : []), ...u.why, ...(t.spectra ? ['has atmospheric observations'] : [])]
  return { score, parts, why }
}

// ---------------------------------------------------------------- missions
export interface MissionSpec {
  kinds?: TargetKind[]
  stages?: Stage[]
  radiusMin?: number
  radiusMax?: number
  periodMin?: number
  periodMax?: number
  distMax?: number
  eqTempMin?: number
  eqTempMax?: number
  inHz?: boolean
  minPlanets?: number
  hasSpectra?: boolean
  missingMass?: boolean
  incomplete?: boolean
  unusual?: boolean
  text?: string
  sort?: 'habitability' | 'significance' | 'distance' | 'unusual' | 'completeness'
  limit?: number
}
export const MISSION_TEMPLATES: { id: string; title: string; objective: string; spec: MissionSpec; method: string }[] = [
  { id: 'rocky-hz', title: 'Potentially habitable rocky planets', objective: 'Find planets and candidates that are likely rocky and inside their star’s conservative habitable zone.', spec: { radiusMax: 1.8, inHz: true, stages: ['new', 'investigating', 'promising', 'follow_up', 'confirmed'], sort: 'habitability', limit: 40 }, method: 'Filter radius ≤ 1.8 R⊕ and insolation inside the Kopparapu (2014) conservative habitable zone; rank by the Habitability Index weighted by data confidence.' },
  { id: 'nearby', title: 'Planets of nearby stars', objective: 'Investigate planets and candidates within 20 parsecs (65 light-years).', spec: { distMax: 20, sort: 'distance', limit: 60 }, method: 'Filter by catalogue distance ≤ 20 pc; rank by distance.' },
  { id: 'unusual-orbits', title: 'Unusual orbital configurations', objective: 'Identify ultra-short periods, very long periods and highly eccentric orbits.', spec: { unusual: true, sort: 'unusual', limit: 40 }, method: 'Score rarity against the catalogue population (period and radius z-scores, eccentricity > 0.5, hot-Neptune desert).' },
  { id: 'multi', title: 'Rich planetary systems', objective: 'Find systems with five or more known planets.', spec: { minPlanets: 5, kinds: ['confirmed'], sort: 'significance', limit: 60 }, method: 'Filter catalogue systems by planet count ≥ 5.' },
  { id: 'atmospheres', title: 'Atmospheric evidence', objective: 'Investigate planets with atmospheric spectroscopy in the archive, prioritising temperate ones.', spec: { hasSpectra: true, sort: 'habitability', limit: 40 }, method: 'Join with the NASA Exoplanet Archive spectroscopy table; rank by habitability-research index.' },
  { id: 'incomplete', title: 'Candidates with incomplete data', objective: 'Find promising small candidates that lack a mass or other key measurements — targets for follow-up.', spec: { radiusMax: 2.5, missingMass: true, stages: ['new', 'investigating', 'promising', 'follow_up'], sort: 'significance', limit: 50 }, method: 'Filter candidates ≤ 2.5 R⊕ without a mass; rank by significance.' },
  { id: 'scientifically-unusual', title: 'Scientifically unusual exoplanets', objective: 'Identify outliers across the catalogue (rare sizes, densities, desert planets).', spec: { unusual: true, sort: 'significance', limit: 40 }, method: 'Population rarity combined with evidence quality.' }
]

export function matches(t: Target, h: Habitability, s: MissionSpec, u: { score: number }): boolean {
  if (s.kinds?.length && !s.kinds.includes(t.kind)) return false
  if (s.stages?.length && !s.stages.includes(t.stage)) return false
  if (s.radiusMin !== undefined && !(t.radius !== null && t.radius >= s.radiusMin)) return false
  if (s.radiusMax !== undefined && !(t.radius !== null && t.radius <= s.radiusMax)) return false
  if (s.periodMin !== undefined && !(t.period !== null && t.period >= s.periodMin)) return false
  if (s.periodMax !== undefined && !(t.period !== null && t.period <= s.periodMax)) return false
  if (s.distMax !== undefined && !(t.distPc !== null && t.distPc <= s.distMax)) return false
  const T = h.eqTemp.v
  if (s.eqTempMin !== undefined && !(T !== null && T >= s.eqTempMin)) return false
  if (s.eqTempMax !== undefined && !(T !== null && T <= s.eqTempMax)) return false
  if (s.inHz && !h.inHz) return false
  if (s.minPlanets !== undefined && !(t.nPlanets !== null && t.nPlanets >= s.minPlanets)) return false
  if (s.hasSpectra && !t.spectra) return false
  if (s.missingMass && t.mass !== null) return false
  if (s.incomplete && h.missing.length < 3) return false
  if (s.unusual && u.score < 0.25) return false
  if (s.text) {
    const q = s.text.toLowerCase()
    if (!`${t.name} ${t.host ?? ''} ${t.facility ?? ''} ${t.method ?? ''}`.toLowerCase().includes(q)) return false
  }
  return true
}
