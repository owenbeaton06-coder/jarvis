// Transit analysis for Planet Discovery — established, published methods only, implemented
// deterministically so every result can be reproduced from the same data and parameters:
//   • Quality masking and normalisation of TESS SPOC PDCSAP photometry.
//   • Detrending with a running median (window ≫ transit duration), the usual first step before a
//     transit search; upward outliers are sigma-clipped (transits are never clipped).
//   • Box Least Squares (Kovács, Zucker & Mazeh 2002, A&A 391, 369): phase-folded box search over a
//     frequency grid (spacing ∝ minimum duration / baseline², as in astropy's BoxLeastSquares
//     autoperiod), Signal Detection Efficiency (SDE) of the peak, and iterative masking to look
//     for additional signals.
//   • Generalised Lomb–Scargle periodogram (Zechmeister & Kürster 2009) for stellar variability.
//   • Standard vetting diagnostics used by Kepler/TESS vetting (e.g. Twicken et al. 2018,
//     DV report): odd/even depth consistency, secondary eclipse search, transit shape (V vs U),
//     flux-weighted centroid shift in vs out of transit, implied companion size, period aliases of
//     known instrumental timescales, number of observed transits.
// Detection thresholds follow common practice: SDE ≥ 9 and SNR ≥ 7.1 with at least 3 transits.
// None of this establishes that a signal is a planet; it ranks signals for further investigation.

export const ALGORITHM_VERSION = 'jarvis-transit-1.0 (median detrend + BLS + DV-style vetting)'

export interface LightCurve {
  time: Float64Array // BTJD days
  flux: Float64Array // normalised (median 1)
  err: Float64Array
  centroidX?: Float64Array
  centroidY?: Float64Array
}

export interface AnalysisParams {
  detrendWindowDays: number
  binMinutes: number
  minPeriod: number
  maxPeriod: number
  durations: number[] // days
  minTransits: number
  sdeThreshold: number
  snrThreshold: number
  maxSignals: number
  maxPeriods: number
}
export const DEFAULT_PARAMS: AnalysisParams = {
  detrendWindowDays: 0.75,
  binMinutes: 10,
  minPeriod: 0.5,
  maxPeriod: 40,
  durations: [0.04, 0.06, 0.08, 0.11, 0.15, 0.2, 0.25],
  minTransits: 3,
  sdeThreshold: 9,
  snrThreshold: 7.1,
  maxSignals: 3,
  maxPeriods: 40000
}

// ------------------------------------------------------------------ basic statistics

export const median = (a: ArrayLike<number>): number => {
  const s = Array.from(a).filter(Number.isFinite).sort((x, y) => x - y)
  if (!s.length) return NaN
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}
/** Robust standard deviation: 1.4826 × median absolute deviation. */
export const robustStd = (a: ArrayLike<number>): number => {
  const m = median(a)
  return 1.4826 * median(Array.from(a, (x) => Math.abs(x - m)))
}
const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / (a.length || 1)

// ------------------------------------------------------------------ preparation

export function clean(raw: { time: ArrayLike<number>; flux: ArrayLike<number>; err: ArrayLike<number>; quality?: ArrayLike<number>; cx?: ArrayLike<number>; cy?: ArrayLike<number> }): LightCurve & { kept: number; dropped: number } {
  const idx: number[] = []
  for (let i = 0; i < raw.time.length; i++) {
    if (!Number.isFinite(raw.time[i]) || !Number.isFinite(raw.flux[i]) || !Number.isFinite(raw.err[i])) continue
    if (raw.quality && raw.quality[i] !== 0) continue
    idx.push(i)
  }
  const med = median(idx.map((i) => raw.flux[i]))
  const pick = (a: ArrayLike<number> | undefined, norm = 1) => (a ? Float64Array.from(idx, (i) => a[i] / norm) : undefined)
  return { time: pick(raw.time)!, flux: pick(raw.flux, med)!, err: pick(raw.err, med)!, centroidX: pick(raw.cx), centroidY: pick(raw.cy), kept: idx.length, dropped: raw.time.length - idx.length }
}

/** Running median detrend (window in days). Returns the trend and the detrended flux. */
export function detrend(lc: LightCurve, windowDays: number): { flux: Float64Array; trend: Float64Array } {
  const n = lc.time.length
  const trend = new Float64Array(n)
  let lo = 0
  let hi = 0
  const half = windowDays / 2
  const buf: number[] = []
  for (let i = 0; i < n; i++) {
    while (lo < n && lc.time[lo] < lc.time[i] - half) lo++
    while (hi < n && lc.time[hi] <= lc.time[i] + half) hi++
    buf.length = 0
    // Subsample long windows for speed (the median is robust to it).
    const step = Math.max(1, Math.floor((hi - lo) / 200))
    for (let k = lo; k < hi; k += step) buf.push(lc.flux[k])
    buf.sort((a, b) => a - b)
    trend[i] = buf.length ? buf[buf.length >> 1] : 1
  }
  return { trend, flux: Float64Array.from(lc.flux, (f, i) => f / trend[i]) }
}

/** Removes points more than `sigma` robust standard deviations ABOVE the median (flares, cosmic rays). */
export function clipUpper(lc: LightCurve, sigma = 4): LightCurve {
  const m = median(lc.flux)
  const s = robustStd(lc.flux)
  const keep: number[] = []
  for (let i = 0; i < lc.flux.length; i++) if (lc.flux[i] - m <= sigma * s) keep.push(i)
  const pick = (a?: Float64Array) => (a ? Float64Array.from(keep, (i) => a[i]) : undefined)
  return { time: pick(lc.time)!, flux: pick(lc.flux)!, err: pick(lc.err)!, centroidX: pick(lc.centroidX), centroidY: pick(lc.centroidY) }
}

/** Bins to a fixed cadence (inverse-variance weighted). */
export function bin(lc: LightCurve, minutes: number): LightCurve {
  const w = minutes / 1440
  const out: { t: number; f: number; e: number; x: number; y: number; n: number }[] = []
  let cur: { t0: number; sw: number; st: number; sf: number; sx: number; sy: number; n: number } | null = null
  const flush = () => {
    if (cur && cur.n) out.push({ t: cur.st / cur.n, f: cur.sf / cur.sw, e: Math.sqrt(1 / cur.sw), x: cur.sx / cur.n, y: cur.sy / cur.n, n: cur.n })
  }
  for (let i = 0; i < lc.time.length; i++) {
    const t = lc.time[i]
    if (!cur || t - cur.t0 >= w) {
      flush()
      cur = { t0: t, sw: 0, st: 0, sf: 0, sx: 0, sy: 0, n: 0 }
    }
    const wi = 1 / Math.max(1e-12, lc.err[i] * lc.err[i])
    cur.sw += wi
    cur.sf += wi * lc.flux[i]
    cur.st += t
    cur.sx += lc.centroidX?.[i] ?? 0
    cur.sy += lc.centroidY?.[i] ?? 0
    cur.n++
  }
  flush()
  return { time: Float64Array.from(out, (o) => o.t), flux: Float64Array.from(out, (o) => o.f), err: Float64Array.from(out, (o) => o.e), centroidX: lc.centroidX ? Float64Array.from(out, (o) => o.x) : undefined, centroidY: lc.centroidY ? Float64Array.from(out, (o) => o.y) : undefined }
}

// ------------------------------------------------------------------ Box Least Squares

export interface BlsPeak {
  period: number
  t0: number
  duration: number
  depth: number
  power: number
}
export interface BlsResult {
  periods: Float64Array
  power: Float64Array
  best: BlsPeak
  sde: number
}

/** Period grid uniform in frequency, spacing = minDuration / (oversample · baseline²). */
export function periodGrid(baseline: number, p: AnalysisParams): Float64Array {
  const minD = Math.min(...p.durations)
  const pMax = Math.min(p.maxPeriod, baseline / Math.max(1, p.minTransits - 1))
  const fMin = 1 / pMax
  const fMax = 1 / p.minPeriod
  let df = minD / (3 * baseline * baseline)
  let n = Math.ceil((fMax - fMin) / df)
  if (n > p.maxPeriods) {
    n = p.maxPeriods
    df = (fMax - fMin) / n
  }
  const out = new Float64Array(Math.max(0, n))
  for (let i = 0; i < n; i++) out[i] = 1 / (fMax - i * df)
  return out
}

/** Core BLS at one period: returns the best box (dip only). Uses phase binning + cyclic window sums. */
function blsAt(t: Float64Array, y: Float64Array, w: Float64Array, period: number, durations: number[], tRef: number): BlsPeak {
  const minD = Math.min(...durations)
  const nb = Math.max(16, Math.min(4000, Math.ceil(period / (minD / 3))))
  const sw = new Float64Array(nb)
  const sy = new Float64Array(nb)
  for (let i = 0; i < t.length; i++) {
    let ph = ((t[i] - tRef) / period) % 1
    if (ph < 0) ph += 1
    const b = Math.min(nb - 1, Math.floor(ph * nb))
    sw[b] += w[i]
    sy[b] += w[i] * y[i]
  }
  let best: BlsPeak = { period, t0: tRef, duration: durations[0], depth: 0, power: 0 }
  for (const d of durations) {
    const k = Math.max(1, Math.round((d / period) * nb))
    if (k >= nb / 2) continue
    let r = 0
    let s = 0
    for (let j = 0; j < k; j++) (r += sw[j], (s += sy[j]))
    for (let start = 0; start < nb; start++) {
      if (r > 0 && r < 1 && s < 0) {
        const pw = (s * s) / (r * (1 - r))
        if (pw > best.power) best = { period, t0: tRef + ((start + k / 2) / nb) * period, duration: (k / nb) * period, depth: -s / (r * (1 - r)), power: pw }
      }
      const out = start
      const inn = (start + k) % nb
      r += sw[inn] - sw[out]
      s += sy[inn] - sy[out]
    }
  }
  return best
}

export async function bls(lc: LightCurve, p: AnalysisParams, yieldEvery = 2000, mask?: Uint8Array): Promise<BlsResult> {
  const idx: number[] = []
  for (let i = 0; i < lc.time.length; i++) if (!mask || !mask[i]) idx.push(i)
  const t = Float64Array.from(idx, (i) => lc.time[i])
  const wRaw = Float64Array.from(idx, (i) => 1 / Math.max(1e-12, lc.err[i] ** 2))
  const W = wRaw.reduce((a, b) => a + b, 0)
  const w = Float64Array.from(wRaw, (x) => x / W)
  const mu = t.length ? idx.reduce((a, i, j) => a + w[j] * lc.flux[i], 0) : 1
  const y = Float64Array.from(idx, (i) => lc.flux[i] - mu)
  const baseline = t.length ? t[t.length - 1] - t[0] : 0
  const periods = periodGrid(baseline, p)
  const power = new Float64Array(periods.length)
  let best: BlsPeak = { period: periods[0] ?? 1, t0: t[0] ?? 0, duration: p.durations[0], depth: 0, power: 0 }
  for (let i = 0; i < periods.length; i++) {
    const r = blsAt(t, y, w, periods[i], p.durations, t[0])
    power[i] = r.power
    if (r.power > best.power) best = r
    if (yieldEvery && i % yieldEvery === yieldEvery - 1) await new Promise((res) => setImmediate(res))
  }
  // Local refinement around the peak.
  for (let i = -200; i <= 200; i++) {
    const per = best.period * (1 + (i / 200) * 0.002)
    const r = blsAt(t, y, w, per, p.durations, t[0])
    if (r.power > best.power) best = r
  }
  const m = mean(Array.from(power))
  const sd = Math.sqrt(mean(Array.from(power, (x) => (x - m) ** 2)))
  return { periods, power, best, sde: sd > 0 ? (best.power - m) / sd : 0 }
}

// ------------------------------------------------------------------ Lomb–Scargle (stellar variability)

export function lombScargle(t: Float64Array, y: Float64Array, minP = 0.1, maxP = 30, n = 3000): { period: number; power: number; fap: number } {
  const N = t.length
  if (N < 20) return { period: NaN, power: 0, fap: 1 }
  const ym = mean(Array.from(y))
  const yc = Float64Array.from(y, (v) => v - ym)
  const vy = mean(Array.from(yc, (v) => v * v))
  let best = { period: NaN, power: 0 }
  const fMin = 1 / maxP
  const fMax = 1 / minP
  for (let k = 0; k < n; k++) {
    const f = fMin + ((fMax - fMin) * k) / (n - 1)
    const w = 2 * Math.PI * f
    let s2 = 0
    let c2 = 0
    for (let i = 0; i < N; i++) (s2 += Math.sin(2 * w * t[i]), (c2 += Math.cos(2 * w * t[i])))
    const tau = Math.atan2(s2, c2) / (2 * w)
    let yc1 = 0
    let ys1 = 0
    let cc = 0
    let ss = 0
    for (let i = 0; i < N; i++) {
      const a = w * (t[i] - tau)
      const c = Math.cos(a)
      const s = Math.sin(a)
      yc1 += yc[i] * c
      ys1 += yc[i] * s
      cc += c * c
      ss += s * s
    }
    const pw = (yc1 * yc1 / cc + ys1 * ys1 / ss) / (N * vy)
    if (pw > best.power) best = { period: 1 / f, power: pw }
  }
  // False-alarm probability for the normalised periodogram (Zechmeister & Kürster 2009, eq. 24),
  // corrected for the number of frequencies searched (a conservative upper bound).
  const single = Math.pow(1 - Math.min(1, best.power), (N - 3) / 2)
  const fap = 1 - Math.pow(1 - single, n)
  return { ...best, fap: Math.max(0, Math.min(1, fap)) }
}

// ------------------------------------------------------------------ signal characterisation and vetting

export interface TransitFit {
  period: number
  t0: number
  duration: number
  depth: number
  depthErr: number
  snr: number
  sde: number
  nTransits: number
  transitTimes: number[]
}
export interface Vetting {
  oddEven: { odd: number; even: number; sigma: number } | null
  secondary: { depth: number; sigma: number } | null
  shape: { vRatio: number } | null
  centroid: { shiftSigma: number } | null
  variability: { period: number; power: number; alias: boolean } | null
  instrumentalAlias: string | null
  impliedRadiusEarth: { value: number; low: number; high: number } | null
  tooLarge: boolean
}

export function phaseOf(t: number, period: number, t0: number): number {
  let ph = ((t - t0) / period + 0.5) % 1
  if (ph < 0) ph += 1
  return ph - 0.5 // transit at 0
}

function inOut(lc: LightCurve, period: number, t0: number, duration: number, centerPhase = 0): { inn: number[]; out: number[] } {
  const inn: number[] = []
  const out: number[] = []
  const halfPh = duration / period / 2
  for (let i = 0; i < lc.time.length; i++) {
    let ph = phaseOf(lc.time[i], period, t0) - centerPhase
    if (ph > 0.5) ph -= 1
    if (ph < -0.5) ph += 1
    if (Math.abs(ph) < halfPh) inn.push(i)
    else if (Math.abs(ph) > halfPh * 2) out.push(i)
  }
  return { inn, out }
}

export function characterise(lc: LightCurve, peak: BlsPeak, sde: number): TransitFit {
  const { inn, out } = inOut(lc, peak.period, peak.t0, peak.duration)
  const fi = inn.map((i) => lc.flux[i])
  const fo = out.map((i) => lc.flux[i])
  const depth = median(fo) - mean(fi)
  const sOut = robustStd(fo)
  const depthErr = Math.sqrt((sOut * sOut) / Math.max(1, fi.length) + (sOut * sOut) / Math.max(1, fo.length))
  const epochs = new Set(inn.map((i) => Math.round((lc.time[i] - peak.t0) / peak.period)))
  const transitTimes = [...epochs].sort((a, b) => a - b).map((e) => peak.t0 + e * peak.period)
  return { period: peak.period, t0: peak.t0, duration: peak.duration, depth, depthErr, snr: depthErr > 0 ? depth / depthErr : 0, sde, nTransits: epochs.size, transitTimes }
}

const TESS_ORBIT = 13.7
export function vet(lc: LightCurve, raw: LightCurve | null, fit: TransitFit, star: { radiusSun: number | null }): Vetting {
  // Odd/even depths
  const { inn } = inOut(lc, fit.period, fit.t0, fit.duration)
  const odd: number[] = []
  const even: number[] = []
  for (const i of inn) (Math.round((lc.time[i] - fit.t0) / fit.period) % 2 === 0 ? even : odd).push(lc.flux[i])
  const { out } = inOut(lc, fit.period, fit.t0, fit.duration)
  const base = median(out.map((i) => lc.flux[i]))
  const sOut = robustStd(out.map((i) => lc.flux[i]))
  let oddEven: Vetting['oddEven'] = null
  if (odd.length >= 3 && even.length >= 3) {
    const dO = base - mean(odd)
    const dE = base - mean(even)
    const e = Math.sqrt(sOut ** 2 / odd.length + sOut ** 2 / even.length)
    oddEven = { odd: dO, even: dE, sigma: e > 0 ? Math.abs(dO - dE) / e : 0 }
  }
  // Secondary eclipse at phase 0.5
  const sec = inOut(lc, fit.period, fit.t0, fit.duration, 0.5)
  let secondary: Vetting['secondary'] = null
  if (sec.inn.length >= 3) {
    const d = base - mean(sec.inn.map((i) => lc.flux[i]))
    const e = sOut / Math.sqrt(sec.inn.length)
    secondary = { depth: d, sigma: e > 0 ? d / e : 0 }
  }
  // Shape: depth in the central half vs the whole window (≈1 for U-shaped, larger for V-shaped)
  let shape: Vetting['shape'] = null
  const centre = inOut(lc, fit.period, fit.t0, fit.duration / 2)
  if (centre.inn.length >= 3 && inn.length >= 6) {
    const dc = base - mean(centre.inn.map((i) => lc.flux[i]))
    const dAll = base - mean(inn.map((i) => lc.flux[i]))
    shape = { vRatio: dAll > 0 ? dc / dAll : NaN }
  }
  // Centroid shift in vs out of transit, measured per transit against nearby out-of-transit data
  // (so slow pointing drift cancels), then tested across transits.
  let centroid: Vetting['centroid'] = null
  if (lc.centroidX && lc.centroidY && fit.transitTimes.length >= 2) {
    const dxs: number[] = []
    const dys: number[] = []
    for (const tc of fit.transitTimes) {
      const ix: number[] = []
      const ox: number[] = []
      for (let i = 0; i < lc.time.length; i++) {
        const dt = Math.abs(lc.time[i] - tc)
        if (dt < fit.duration / 2) ix.push(i)
        else if (dt > fit.duration && dt < fit.duration * 3) ox.push(i)
      }
      if (ix.length < 2 || ox.length < 4) continue
      dxs.push(mean(ix.map((i) => lc.centroidX![i])) - mean(ox.map((i) => lc.centroidX![i])))
      dys.push(mean(ix.map((i) => lc.centroidY![i])) - mean(ox.map((i) => lc.centroidY![i])))
    }
    if (dxs.length >= 3) {
      const z = (a: number[]) => {
        const m = mean(a)
        const sd = Math.sqrt(mean(a.map((x) => (x - m) ** 2)) * (a.length / (a.length - 1)))
        return sd > 0 ? m / (sd / Math.sqrt(a.length)) : 0
      }
      centroid = { shiftSigma: Math.hypot(z(dxs), z(dys)) / Math.SQRT2 }
    }
  }
  // Stellar variability on the undetrended light curve
  let variability: Vetting['variability'] = null
  if (raw && raw.time.length > 50) {
    const b = raw.time.length > 3000 ? bin(raw, 60) : raw
    const ls = lombScargle(b.time, b.flux, 0.2, Math.min(30, (b.time[b.time.length - 1] - b.time[0]) / 2), 2000)
    const ratio = ls.period / fit.period
    const alias = [0.5, 1, 2].some((k) => Math.abs(ratio - k) / k < 0.02) && ls.power > 0.2
    variability = { period: ls.period, power: ls.power, alias }
  }
  // Instrumental timescales (TESS orbit and fractions)
  let instrumentalAlias: string | null = null
  for (const k of [1, 0.5, 2]) if (Math.abs(fit.period - TESS_ORBIT * k) / (TESS_ORBIT * k) < 0.01) instrumentalAlias = `period is within 1% of ${k === 1 ? '' : `${k}× `}the TESS orbital period (13.7 d)`
  // Implied companion radius
  let impliedRadiusEarth: Vetting['impliedRadiusEarth'] = null
  let tooLarge = false
  if (star.radiusSun && fit.depth > 0) {
    const RE = 109.1 // Earth radii per solar radius
    const r = Math.sqrt(fit.depth) * star.radiusSun * RE
    const rLo = Math.sqrt(Math.max(0, fit.depth - fit.depthErr)) * star.radiusSun * 0.9 * RE
    const rHi = Math.sqrt(fit.depth + fit.depthErr) * star.radiusSun * 1.1 * RE
    impliedRadiusEarth = { value: r, low: rLo, high: rHi }
    tooLarge = r > 25 // larger than ~2.2 Jupiter radii: almost certainly a star
  }
  return { oddEven, secondary, shape, centroid, variability, instrumentalAlias, impliedRadiusEarth, tooLarge }
}

/** Phase-folded, binned light curve for plots (and the report). */
export function folded(lc: LightCurve, fit: { period: number; t0: number; duration: number }, bins = 200, windowDurations = 3): { x: number[]; y: number[] } {
  const span = Math.min(0.5, (fit.duration * windowDurations) / fit.period)
  const sums = new Float64Array(bins)
  const ns = new Float64Array(bins)
  for (let i = 0; i < lc.time.length; i++) {
    const ph = phaseOf(lc.time[i], fit.period, fit.t0)
    if (Math.abs(ph) > span) continue
    const b = Math.min(bins - 1, Math.floor(((ph + span) / (2 * span)) * bins))
    sums[b] += lc.flux[i]
    ns[b]++
  }
  const x: number[] = []
  const y: number[] = []
  for (let b = 0; b < bins; b++) if (ns[b]) (x.push(((-span + ((b + 0.5) / bins) * 2 * span) * fit.period) * 24), y.push(sums[b] / ns[b]))
  return { x, y } // x in hours from mid-transit
}

/** Masks the in-transit points of a signal (for searching for further signals). */
export function transitMask(lc: LightCurve, fit: { period: number; t0: number; duration: number }, prev?: Uint8Array): Uint8Array {
  const m = prev ? Uint8Array.from(prev) : new Uint8Array(lc.time.length)
  for (let i = 0; i < lc.time.length; i++) if (Math.abs(phaseOf(lc.time[i], fit.period, fit.t0) * fit.period) < fit.duration) m[i] = 1
  return m
}

/** Equilibrium temperature estimate (zero albedo, full redistribution). Requires Teff and R*, and
 *  assumes M* from the main-sequence relation M ≈ R^1.25 (stated as an assumption). */
export function equilibriumTemp(period: number, teff: number | null, rStar: number | null): { value: number; assumption: string } | null {
  if (!teff || !rStar) return null
  const mStar = Math.pow(rStar, 1.25)
  const aAU = Math.cbrt(mStar * (period / 365.25) ** 2)
  const aRstar = (aAU * 215.03) / rStar
  return { value: teff * Math.sqrt(1 / (2 * aRstar)), assumption: 'Assumes zero albedo, full heat redistribution and a stellar mass from the main-sequence relation M ≈ R^1.25 (no measured mass).' }
}
