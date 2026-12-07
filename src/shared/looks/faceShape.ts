// Face-shape estimate for styling (hairstyles, eyewear) from the outline of a face in a front photo.
// It compares broad proportions only — relative forehead, cheekbone and jaw width and approximate
// length — with six common styling categories. It is an estimate with a confidence and alternatives,
// never a measurement, score or judgement, and nothing here identifies a person.

export type FaceShape = 'oval' | 'round' | 'square' | 'oblong' | 'heart' | 'diamond'
export const FACE_SHAPES: FaceShape[] = ['oval', 'round', 'square', 'oblong', 'heart', 'diamond']

export interface FaceGeometry {
  box: [number, number, number, number]
  roll: number
  yaw: number
  pitch: number
  quality: number | null
  contour: [number, number][]
  leftBrow: [number, number][]
  rightBrow: [number, number][]
}

export interface FaceShapeEstimate {
  shape: FaceShape
  /** Never 'high': this is an estimate from one photo. */
  confidence: 'low' | 'moderate'
  probability: number
  alternatives: { shape: FaceShape; probability: number }[]
  /** Plain-language observations the estimate is based on. */
  observations: string[]
  /** Relative proportions (not measurements), shown with the explanation and never stored. */
  ratios: { lengthToWidth: number; jawToCheek: number; foreheadToCheek: number; chinToJaw: number }
}

const dist = (a: [number, number], b: [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1])

/** Why a photo cannot be used for the estimate, or null if it can. */
export function poseProblem(f: Pick<FaceGeometry, 'roll' | 'yaw' | 'pitch' | 'contour' | 'leftBrow' | 'rightBrow'>): string | null {
  if (f.contour.length < 11 || !f.leftBrow.length || !f.rightBrow.length) return 'The outline of the face is not clear enough (hair, hands or shadows may be covering it).'
  if (Math.abs(f.yaw) > 12) return 'The face is turned to one side; look straight at the camera.'
  if (Math.abs(f.roll) > 10) return 'The head is tilted; keep it level.'
  if (Math.abs(f.pitch) > 18) return 'The head is tipped up or down; look straight ahead.'
  return null
}

/** Proportions from Apple Vision's face outline (ear-side → chin → ear-side) and eyebrows. */
export function proportions(f: FaceGeometry) {
  const c = f.contour
  const n = c.length
  const pair = (i: number) => dist(c[i], c[n - 1 - i])
  const upper = Math.max(pair(0), pair(1))
  const cheek = Math.max(upper, pair(2))
  const jaw = pair(Math.round(n * 0.3))
  const chin = pair(Math.round(n * 0.4))
  const brows = [...f.leftBrow, ...f.rightBrow]
  const xs = brows.map((p) => p[0])
  const forehead = Math.max(...xs) - Math.min(...xs)
  const browY = brows.reduce((s, p) => s + p[1], 0) / brows.length
  const chinY = Math.max(...c.map((p) => p[1]))
  // The outline stops at the brows; the forehead is about a third of a face's length.
  const length = (chinY - browY) * 1.5
  return { lengthToWidth: length / cheek, jawToCheek: jaw / cheek, foreheadToCheek: forehead / cheek, chinToJaw: chin / jaw }
}

/** Typical proportions of each styling category (a soft reference, not an ideal). */
const PROTOTYPES: Record<FaceShape, { lw: number; jc: number; fc: number; cj: number }> = {
  oval: { lw: 1.42, jc: 0.8, fc: 0.9, cj: 0.62 },
  round: { lw: 1.18, jc: 0.86, fc: 0.9, cj: 0.68 },
  square: { lw: 1.22, jc: 0.93, fc: 0.95, cj: 0.74 },
  oblong: { lw: 1.62, jc: 0.86, fc: 0.93, cj: 0.66 },
  heart: { lw: 1.35, jc: 0.74, fc: 1.0, cj: 0.55 },
  diamond: { lw: 1.4, jc: 0.76, fc: 0.8, cj: 0.58 }
}
const SPREAD = { lw: 0.13, jc: 0.06, fc: 0.07, cj: 0.07 }

export function estimateFaceShape(f: FaceGeometry): FaceShapeEstimate {
  const r = proportions(f)
  const like = FACE_SHAPES.map((s) => {
    const p = PROTOTYPES[s]
    const d2 = ((r.lengthToWidth - p.lw) / SPREAD.lw) ** 2 + ((r.jawToCheek - p.jc) / SPREAD.jc) ** 2 + ((r.foreheadToCheek - p.fc) / SPREAD.fc) ** 2 + ((r.chinToJaw - p.cj) / SPREAD.cj) ** 2
    return { shape: s, w: Math.exp(-d2 / 2) }
  })
  const total = like.reduce((s, x) => s + x.w, 0) || 1
  const ranked = like.map((x) => ({ shape: x.shape, probability: x.w / total })).sort((a, b) => b.probability - a.probability)
  const top = ranked[0]
  const margin = top.probability - ranked[1].probability
  // Photo quality and pose also cap confidence: an estimate from a photo is never certain.
  const posePenalty = Math.abs(f.yaw) > 6 || Math.abs(f.roll) > 5 || (f.quality !== null && f.quality < 0.35)
  // The outline stops at the eyebrows (forehead height and the hairline are inferred) and hair, beards
  // and lighting change the visible outline, so an estimate from one photo is never stated as certain.
  const confidence: FaceShapeEstimate['confidence'] = top.probability > 0.4 && margin > 0.12 && !posePenalty ? 'moderate' : 'low'
  const rnd = (x: number) => Math.round(x * 100) / 100
  const obs: string[] = []
  obs.push(r.lengthToWidth > 1.5 ? 'The face appears noticeably longer than it is wide.' : r.lengthToWidth < 1.28 ? 'Length and width appear fairly similar.' : 'The face appears moderately longer than it is wide.')
  obs.push(r.jawToCheek > 0.9 ? 'The jaw appears about as wide as the cheekbones.' : r.jawToCheek < 0.77 ? 'The jaw appears narrower than the cheekbones, tapering towards the chin.' : 'The jaw appears a little narrower than the cheekbones.')
  obs.push(r.foreheadToCheek >= 0.97 ? 'The forehead (brow line) appears about as wide as, or wider than, the cheekbones.' : r.foreheadToCheek < 0.84 ? 'The cheekbones appear to be the widest part, with a narrower brow line.' : 'The brow line appears slightly narrower than the cheekbones.')
  return { shape: top.shape, confidence, probability: rnd(top.probability), alternatives: ranked.slice(1, 3).filter((x) => x.probability >= 0.08).map((x) => ({ shape: x.shape, probability: rnd(x.probability) })), observations: obs, ratios: { lengthToWidth: rnd(r.lengthToWidth), jawToCheek: rnd(r.jawToCheek), foreheadToCheek: rnd(r.foreheadToCheek), chinToJaw: rnd(r.chinToJaw) } }
}

/** Reference proportions, exported for tests. */
export const PROTOTYPE_FOR_TESTS = PROTOTYPES
