// Candidate assessment: a transparent checklist built from the measured diagnostics, never a
// probability. The status rules decide what JARVIS may claim:
//   • JARVIS can only move a signal between its own internal statuses (new signal, potential
//     candidate, needs investigation, independently supported, likely false positive).
//   • "Externally reported" requires a match in the TOI/KOI catalogues; "confirmed planet" requires
//     the NASA Exoplanet Archive's confirmed-planets table. Nothing else can set them.
import type { TransitFit, Vetting } from './transit'
import type { Assessment, CandidateStatus, CatalogMatch, Check } from './types'

export function assess(fit: TransitFit, v: Vetting, o: { sectors: number; supportingSectors: number; matches: CatalogMatch[]; thresholds: { sde: number; snr: number; minTransits: number } }): Assessment {
  const C: Check[] = []
  const add = (id: string, label: string, result: Check['result'], value: string, why: string) => C.push({ id, label, result, value, why })
  add('sde', 'Signal detection efficiency', fit.sde >= o.thresholds.sde ? 'pass' : 'fail', fit.sde.toFixed(1), `BLS peak height in standard deviations above the periodogram mean; threshold ${o.thresholds.sde}.`)
  add('snr', 'Transit signal-to-noise', fit.snr >= o.thresholds.snr ? 'pass' : fit.snr >= 5 ? 'warn' : 'fail', fit.snr.toFixed(1), `Depth divided by its uncertainty; ${o.thresholds.snr} is the threshold used by Kepler and TESS pipelines.`)
  add('transits', 'Number of observed transits', fit.nTransits >= o.thresholds.minTransits ? 'pass' : fit.nTransits === 2 ? 'warn' : 'fail', String(fit.nTransits), 'Three or more transits establish a period; fewer may be coincidence.')
  if (v.oddEven) add('oddeven', 'Odd/even depth consistency', v.oddEven.sigma < 3 ? 'pass' : 'fail', `${v.oddEven.sigma.toFixed(1)}σ`, 'Different depths on alternate transits point to an eclipsing binary at twice the period.')
  else add('oddeven', 'Odd/even depth consistency', 'unknown', '—', 'Not enough points in odd and even transits.')
  if (v.secondary) add('secondary', 'Secondary eclipse', v.secondary.sigma < 3 ? 'pass' : 'fail', `${v.secondary.sigma.toFixed(1)}σ`, 'A significant dip at phase 0.5 suggests a self-luminous companion (eclipsing binary).')
  else add('secondary', 'Secondary eclipse', 'unknown', '—', 'No data at phase 0.5.')
  if (v.shape) add('shape', 'Transit shape', v.shape.vRatio < 1.35 ? 'pass' : 'warn', `centre/full depth ${v.shape.vRatio.toFixed(2)}`, 'Planets give flat-bottomed (U) transits; strongly V-shaped dips are often grazing binaries.')
  if (v.centroid) add('centroid', 'Centroid shift during transit', v.centroid.shiftSigma < 3 ? 'pass' : 'fail', `${v.centroid.shiftSigma.toFixed(1)}σ`, 'If the star image moves during the dip, the signal may come from a nearby star (blend).')
  else add('centroid', 'Centroid shift during transit', 'unknown', '—', 'No centroid data.')
  if (v.variability) add('variability', 'Stellar variability alias', v.variability.alias ? 'fail' : 'pass', `rotation/variability ${Number.isFinite(v.variability.period) ? `${v.variability.period.toFixed(2)} d` : '—'}`, 'A signal at the star’s variability period (or a harmonic) is likely spots or pulsation, not a transit.')
  add('instrumental', 'Instrumental timescales', v.instrumentalAlias ? 'fail' : 'pass', v.instrumentalAlias ?? 'none', 'Periods matching spacecraft timescales are often systematics.')
  if (v.impliedRadiusEarth) add('size', 'Implied companion size', v.tooLarge ? 'fail' : v.impliedRadiusEarth.value > 15 ? 'warn' : 'pass', `${v.impliedRadiusEarth.value.toFixed(1)} R⊕`, 'Objects much larger than Jupiter (≈11 R⊕) are stars or brown dwarfs.')
  else add('size', 'Implied companion size', 'unknown', '—', 'Stellar radius unknown, so the companion size cannot be estimated.')
  add('repeat', 'Seen in more than one sector', o.supportingSectors >= 2 ? 'pass' : o.sectors >= 2 ? 'warn' : 'unknown', `${o.supportingSectors} of ${o.sectors} sector(s)`, 'Recovering the same period and depth in independent observations is the strongest internal evidence.')
  const fails = C.filter((c) => c.result === 'fail').length
  const warns = C.filter((c) => c.result === 'warn').length
  const passes = C.filter((c) => c.result === 'pass').length
  const confidence: Assessment['confidence'] = fails ? 'low' : warns <= 1 && o.supportingSectors >= 2 ? 'high' : warns <= 2 ? 'moderate' : 'low'
  const alternatives: string[] = []
  if (C.find((c) => c.id === 'oddeven')?.result === 'fail' || C.find((c) => c.id === 'secondary')?.result === 'fail' || v.tooLarge) alternatives.push('Eclipsing binary star (odd/even difference, secondary eclipse or implausible size).')
  if (C.find((c) => c.id === 'centroid')?.result === 'fail') alternatives.push('Blended eclipsing binary on a nearby star (centroid shift).')
  if (v.variability?.alias) alternatives.push('Stellar variability (spots, pulsation) at the same period.')
  if (v.instrumentalAlias) alternatives.push('Instrumental systematic (spacecraft timescale).')
  if (fit.nTransits < 3) alternatives.push('Too few transits: the period may be an alias or the events coincidental.')
  alternatives.push('Even with all checks passing, a transit-like signal can be a background eclipsing binary that photometry alone cannot exclude; spectroscopic follow-up (radial velocities) is needed to measure a mass.')
  const nextSteps: string[] = []
  if (o.supportingSectors < 2) nextSteps.push('Re-analyse other TESS sectors of this star to test whether the signal repeats with the same period and depth.')
  if (!v.centroid) nextSteps.push('Check pixel-level data for contaminating stars.')
  if (!o.matches.length) nextSteps.push('Check ExoFOP-TESS and the literature for unpublished follow-up of this star.')
  nextSteps.push('Ground-based photometry to confirm the transit on target; radial-velocity observations to measure the mass.')
  return { checks: C, confidence, confidenceWhy: `${passes} passed, ${warns} warnings, ${fails} failed of ${C.length} checks${o.supportingSectors >= 2 ? '; repeated in independent sectors' : ''}. This is JARVIS's internal screening, not a probability that the object is a planet.`, alternatives, nextSteps }
}

/** The status JARVIS may assign from its own evidence plus catalogue matches. */
export function statusFor(a: Assessment, matches: CatalogMatch[], supportingSectors: number): CandidateStatus {
  if (matches.some((m) => m.kind === 'confirmed' && m.relation === 'same')) return 'confirmed_planet'
  if (matches.some((m) => (m.kind === 'toi' || m.kind === 'koi') && (m.relation === 'same' || m.relation === 'alias') && !/^(FP|FA|FALSE)/i.test(m.disposition ?? ''))) return 'externally_reported'
  const fail = (id: string) => a.checks.find((c) => c.id === id)?.result === 'fail'
  if (fail('sde') || fail('transits')) return 'new_signal'
  if (fail('oddeven') || fail('secondary') || fail('size') || fail('instrumental') || fail('variability') || fail('centroid')) return 'rejected'
  if (supportingSectors >= 2 && a.checks.filter((c) => c.result === 'warn').length <= 1) return 'independently_supported'
  if (a.checks.some((c) => c.result === 'warn') || supportingSectors < 2) return a.checks.find((c) => c.id === 'snr')?.result === 'pass' ? 'potential_candidate' : 'needs_investigation'
  return 'potential_candidate'
}

/** Matches a signal to catalogue entries for the same star: same period (≤1%), alias (½, 2×, 3×, ⅓), or another period on the same star. */
export function relate(period: number, other: number | null): CatalogMatch['relation'] {
  if (!other) return 'same_star_different_period'
  if (Math.abs(period - other) / other < 0.01) return 'same'
  for (const k of [0.5, 2, 3, 1 / 3]) if (Math.abs(period - other * k) / (other * k) < 0.01) return 'alias'
  return 'same_star_different_period'
}

/** Research priority (higher first) — novelty, evidence quality and potential significance. */
export function priority(o: { status: CandidateStatus; snr: number; radiusEarth: number | null; eqTemp: number | null; confidence: Assessment['confidence'] }): number {
  let p = 0
  p += { new_signal: 5, potential_candidate: 40, needs_investigation: 30, independently_supported: 60, externally_reported: 10, confirmed_planet: 2, rejected: 0 }[o.status]
  p += Math.min(20, o.snr)
  if (o.radiusEarth !== null && o.radiusEarth < 2) p += 15 // small planets are rarer and more interesting
  if (o.eqTemp !== null && o.eqTemp > 180 && o.eqTemp < 320) p += 15 // temperate
  p += o.confidence === 'high' ? 10 : o.confidence === 'moderate' ? 5 : 0
  return Math.round(p)
}
