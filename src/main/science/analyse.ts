// Runs the transit pipeline on one or more TESS light-curve files. Pure with respect to its inputs
// (file bytes + parameters → identical result), so every analysis is reproducible.
import { ALGORITHM_VERSION, bin, bls, characterise, clean, clipUpper, detrend, folded, robustStd, transitMask, vet, type AnalysisParams, type LightCurve, type TransitFit, type Vetting } from '@shared/science/transit'
import { readFitsTable } from './fits'

export interface StarInfo {
  tic: number
  ra: number | null
  dec: number | null
  tmag: number | null
  teff: number | null
  radiusSun: number | null
  logg: number | null
}
export interface PipelineResult {
  algorithm: string
  star: StarInfo
  sectors: number[]
  quality: { points: number; dropped: number; cadenceMin: number; baselineDays: number; noisePpm: number }
  signals: { fit: TransitFit; vetting: Vetting; detected: boolean }[]
  plot: { time: number[]; flux: number[]; trend: number[]; folded: { x: number[]; y: number[] }[] }
}

const COLS = ['TIME', 'PDCSAP_FLUX', 'PDCSAP_FLUX_ERR', 'QUALITY', 'MOM_CENTR1', 'MOM_CENTR2']
const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)

export function readLightCurve(buf: Buffer): { star: StarInfo; sector: number; lc: ReturnType<typeof clean> } {
  const t = readFitsTable(buf, COLS)
  const c = t.columns
  if (!c.TIME || !c.PDCSAP_FLUX || !c.PDCSAP_FLUX_ERR) throw new Error('The file has no PDCSAP light curve.')
  const p = t.primary
  const lc = clean({ time: c.TIME, flux: c.PDCSAP_FLUX, err: c.PDCSAP_FLUX_ERR, quality: c.QUALITY, cx: c.MOM_CENTR1, cy: c.MOM_CENTR2 })
  if (lc.kept < 500) throw new Error(`Only ${lc.kept} good-quality points — too few to analyse.`)
  return { star: { tic: Number(p.TICID), ra: n(p.RA_OBJ), dec: n(p.DEC_OBJ), tmag: n(p.TESSMAG), teff: n(p.TEFF), radiusSun: n(p.RADIUS), logg: n(p.LOGG) }, sector: Number(p.SECTOR), lc }
}

const concat = (parts: Float64Array[]) => {
  const out = new Float64Array(parts.reduce((a, p) => a + p.length, 0))
  let o = 0
  for (const p of parts) (out.set(p, o), (o += p.length))
  return out
}

export async function runPipeline(files: Buffer[], p: AnalysisParams): Promise<PipelineResult> {
  const parts = files.map(readLightCurve).sort((a, b) => a.lc.time[0] - b.lc.time[0])
  const star = parts[0].star
  if (parts.some((x) => x.star.tic !== star.tic)) throw new Error('Files are for different stars.')
  // Detrend each sector separately, then join.
  const raw: LightCurve = { time: concat(parts.map((x) => x.lc.time)), flux: concat(parts.map((x) => x.lc.flux)), err: concat(parts.map((x) => x.lc.err)) }
  const det = parts.map((x) => detrend(x.lc, p.detrendWindowDays))
  const flat: LightCurve = { time: raw.time, flux: concat(det.map((d) => d.flux)), err: raw.err, centroidX: parts.every((x) => x.lc.centroidX) ? concat(parts.map((x) => x.lc.centroidX!)) : undefined, centroidY: parts.every((x) => x.lc.centroidY) ? concat(parts.map((x) => x.lc.centroidY!)) : undefined }
  const trend = concat(det.map((d) => d.trend))
  const clipped = clipUpper(flat, 4)
  const binned = bin(clipped, p.binMinutes)
  const signals: PipelineResult['signals'] = []
  let mask: Uint8Array | undefined
  for (let k = 0; k < p.maxSignals; k++) {
    const r = await bls(binned, p, 2000, mask)
    const masked: LightCurve = mask ? { time: binned.time.filter((_, i) => !mask![i]), flux: binned.flux.filter((_, i) => !mask![i]), err: binned.err.filter((_, i) => !mask![i]), centroidX: binned.centroidX?.filter((_, i) => !mask![i]), centroidY: binned.centroidY?.filter((_, i) => !mask![i]) } : binned
    const fit = characterise(masked, r.best, r.sde)
    const detected = fit.sde >= p.sdeThreshold && fit.snr >= p.snrThreshold && fit.nTransits >= p.minTransits
    const vetting = vet(masked, k === 0 ? raw : null, fit, { radiusSun: star.radiusSun })
    signals.push({ fit, vetting, detected })
    if (!detected) break
    mask = transitMask(binned, fit, mask)
  }
  // Plot data (downsampled) for the interface and reports.
  const step = Math.max(1, Math.floor(raw.time.length / 2500))
  const pick = (a: ArrayLike<number>) => Array.from({ length: Math.ceil(a.length / step) }, (_, i) => Math.round(a[i * step] * 1e6) / 1e6)
  const cadence = raw.time.length > 1 ? (raw.time[raw.time.length - 1] - raw.time[0]) / raw.time.length : 0
  return {
    algorithm: ALGORITHM_VERSION,
    star,
    sectors: parts.map((x) => x.sector),
    quality: { points: raw.time.length, dropped: parts.reduce((a, x) => a + x.lc.dropped, 0), cadenceMin: Math.round(cadence * 1440 * 10) / 10, baselineDays: Math.round((raw.time[raw.time.length - 1] - raw.time[0]) * 10) / 10, noisePpm: Math.round(robustStd(binned.flux) * 1e6) },
    signals,
    plot: { time: pick(raw.time), flux: pick(raw.flux), trend: pick(trend), folded: signals.filter((s) => s.detected || signals.length === 1).map((s) => folded(binned, s.fit)) }
  }
}
