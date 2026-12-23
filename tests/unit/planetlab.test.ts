// Exoplanet Research Laboratory rules: habitable-zone model, estimates labelled as estimates, the
// habitability-research index (missing data lowers confidence, never guessed), authoritative-only
// confirmation, evidence-based recommendations, significance and mission matching.
import { describe, expect, it } from 'vitest'
import { archiveStage, canSet, DEFAULT_WEIGHTS, habitability, hzLimits, insolation, matches, MISSION_TEMPLATES, population, recommend, significance, unusual, type Target } from '../../src/shared/science/lab'

const base: Target = { key: 'confirmed:X', kind: 'confirmed', name: 'X', host: 'Star', tic: null, kic: null, stage: 'confirmed', stageSource: 'archive', disposition: 'CONFIRMED', period: null, radius: null, radiusErr: null, mass: null, massProv: null, eqTemp: null, insol: null, a: null, ecc: null, distPc: null, spectype: null, teff: null, rStar: null, mStar: null, logLum: null, method: 'Transit', facility: 'Kepler', year: 2015, discovered: '2015', nPlanets: 1, density: null, spectra: false, fpFlags: null, koiScore: null, snr: null, depthPpm: null, durationH: null, tmag: null, confirmedAs: null, ra: null, dec: null, updated: null, reference: null }
const earth: Target = { ...base, name: 'Earth twin', period: 365.25, radius: 1, mass: 1, teff: 5772, rStar: 1, mStar: 1, logLum: 0, distPc: 10, a: 1 }

describe('habitable zone and estimates', () => {
  it('Kopparapu limits for the Sun bracket Earth; out-of-range stars give no model', () => {
    const hz = hzLimits(5780)!
    expect(hz.inner).toBeCloseTo(1.107, 2)
    expect(hz.outer).toBeCloseTo(0.356, 2)
    expect(hzLimits(2500)).toBeNull()
  })
  it('insolation is measured when given, otherwise an estimate that says how it was made', () => {
    expect(insolation({ ...earth, insol: 0.8 })).toEqual({ v: 0.8, basis: 'measured' })
    const est = insolation({ ...earth, a: null })
    expect(est.basis).toBe('estimated')
    expect(est.v).toBeCloseTo(1, 1)
    expect(est.note).toMatch(/Kepler/)
    expect(insolation({ ...base }).basis).toBe('unknown')
  })
})

describe('habitability-research index', () => {
  it('an Earth twin scores high with high confidence, inside the zone, rocky', () => {
    const h = habitability(earth)
    expect(h.inHz).toBe(true)
    expect(h.rocky).toBe('likely')
    expect(h.score!).toBeGreaterThan(85)
    expect(h.eqTemp.basis).toBe('estimated')
    expect(h.disclaimer).toMatch(/not evidence of life/)
  })
  it('a hot Jupiter scores low; missing data lowers confidence instead of being guessed', () => {
    const hj = habitability({ ...earth, period: 3, radius: 13, mass: 300, a: 0.04, eqTemp: 1500 })
    expect(hj.score!).toBeLessThan(40)
    const sparse = habitability({ ...base, radius: 1.1 })
    expect(sparse.confidence).toBeLessThan(0.3)
    expect(sparse.missing).toEqual(expect.arrayContaining(['planet mass', 'star temperature', 'distance']))
    expect(sparse.parts.find((p) => p.id === 'hz')!.score).toBeNull()
    expect(habitability({ ...base }).score).toBeNull()
  })
  it('weights are applied transparently', () => {
    const tilted = habitability({ ...earth, radius: 3 }, { ...DEFAULT_WEIGHTS, radius: 0 })
    const normal = habitability({ ...earth, radius: 3 })
    expect(tilted.score!).toBeGreaterThan(normal.score!)
  })
})

describe('classification is authoritative-only for confirmation', () => {
  it('derives archive stages', () => {
    expect(archiveStage('toi', 'CP')).toBe('confirmed')
    expect(archiveStage('toi', 'FP')).toBe('false_positive')
    expect(archiveStage('toi', 'PC')).toBeNull()
    expect(archiveStage('koi', 'CONFIRMED')).toBe('confirmed')
    expect(archiveStage('koi', 'CANDIDATE')).toBeNull()
  })
  it('only authoritative records confirm; a confirmed planet cannot be demoted', () => {
    expect(canSet('confirmed', null).ok).toBe(false)
    expect(canSet('promising', null).ok).toBe(true)
    expect(canSet('false_positive', 'confirmed').ok).toBe(false)
  })
  it('recommends false positive from Kepler vetting flags, follow-up for a small planet without a mass, never confirmation', () => {
    const koi: Target = { ...base, kind: 'koi', stage: 'new', stageSource: 'default', disposition: 'CANDIDATE', fpFlags: { nt: 0, ss: 1, co: 1, ec: 0 }, koiScore: 0.02 }
    const r = recommend(koi, habitability(koi))!
    expect(r.to).toBe('false_positive')
    expect(r.reasons.join(' ')).toMatch(/eclipsing binary/)
    const small: Target = { ...earth, kind: 'toi', stage: 'new', stageSource: 'default', mass: null, tmag: 8.5 }
    expect(recommend(small, habitability(small))!.to).not.toBe('confirmed')
    expect(recommend(earth, habitability(earth))).toBeNull() // already confirmed
  })
})

describe('significance, rarity and missions', () => {
  const pop = population([earth, { ...earth, period: 10, radius: 2 }, { ...earth, period: 50, radius: 3 }, { ...earth, period: 5, radius: 1.5 }])
  it('false positives have no significance; rare orbits are noticed', () => {
    expect(significance({ ...earth, stage: 'false_positive' }, habitability(earth), pop).score).toBe(0)
    const usp = unusual({ ...earth, period: 0.3, ecc: 0.7 }, pop)
    expect(usp.why.join(' ')).toMatch(/eccentric/)
    expect(usp.score).toBeGreaterThan(0.2)
  })
  it('mission criteria match as documented', () => {
    const rocky = MISSION_TEMPLATES.find((m) => m.id === 'rocky-hz')!.spec
    expect(matches(earth, habitability(earth), rocky, { score: 0 })).toBe(true)
    expect(matches({ ...earth, radius: 4 }, habitability({ ...earth, radius: 4 }), rocky, { score: 0 })).toBe(false)
    expect(matches(earth, habitability(earth), { distMax: 5 }, { score: 0 })).toBe(false)
    expect(matches(earth, habitability(earth), { missingMass: true }, { score: 0 })).toBe(false)
  })
})
