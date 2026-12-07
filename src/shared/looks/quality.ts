// Capture quality and live guidance, computed on this device from the camera frame (brightness,
// contrast, sharpness, framing and head pose). Nothing here leaves the device.

export type CaptureStep = 'front' | 'left' | 'right' | 'reference'

export interface FrameStats {
  brightness: number // 0..1 mean luminance
  contrast: number // 0..1 standard deviation of luminance
  sharpness: number // variance of the Laplacian (higher = sharper), on a 0..~2000 scale
  clipped: number // fraction of pixels near pure white (blown highlights)
  sideBalance: number // -1..1 left/right brightness imbalance (uneven light)
}

/** Statistics from greyscale pixels (row-major, values 0..255). */
export function frameStats(gray: Uint8Array | number[], width: number, height: number): FrameStats {
  const n = width * height
  let sum = 0
  let sq = 0
  let clipped = 0
  let left = 0
  let right = 0
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const v = gray[y * width + x]
      sum += v
      sq += v * v
      if (v >= 250) clipped++
      if (x < width / 2) left += v
      else right += v
    }
  const mean = sum / n
  const sd = Math.sqrt(Math.max(0, sq / n - mean * mean))
  let lap = 0
  let lapSq = 0
  let m = 0
  for (let y = 1; y < height - 1; y += 2)
    for (let x = 1; x < width - 1; x += 2) {
      const i = y * width + x
      const l = gray[i - 1] + gray[i + 1] + gray[i - width] + gray[i + width] - 4 * gray[i]
      lap += l
      lapSq += l * l
      m++
    }
  const lapMean = lap / Math.max(1, m)
  const half = (n / 2) * 255
  return { brightness: mean / 255, contrast: sd / 255, sharpness: Math.max(0, lapSq / Math.max(1, m) - lapMean * lapMean), clipped: clipped / n, sideBalance: half ? (left - right) / half : 0 }
}

export interface FacePose {
  box: [number, number, number, number] // x, y, w, h in frame pixels
  roll: number
  yaw: number
  pitch: number
}

export interface Guidance {
  ok: boolean
  /** Most important problem first; empty when ready. */
  issues: { kind: 'light' | 'focus' | 'framing' | 'pose' | 'face'; text: string }[]
  ready: string | null
}

const STEP_TEXT: Record<CaptureStep, string> = {
  front: 'Look straight at the camera',
  left: 'Turn your head to show your left side',
  right: 'Turn your head to show your right side',
  reference: 'Frame what you want to capture'
}

/** Live guidance for one capture step from frame statistics and (when available) the detected face. */
export function guidance(step: CaptureStep, s: FrameStats, frame: { width: number; height: number }, faces: FacePose[] | null): Guidance {
  const issues: Guidance['issues'] = []
  if (s.brightness < 0.22) issues.push({ kind: 'light', text: 'The lighting is too dim. Try moving somewhere brighter or facing a window.' })
  else if (s.brightness > 0.82 || s.clipped > 0.18) issues.push({ kind: 'light', text: 'The image is too bright or washed out. Move away from direct light behind or above you.' })
  if (Math.abs(s.sideBalance) > 0.35) issues.push({ kind: 'light', text: `The light is uneven — one side of the frame is much ${s.sideBalance > 0 ? 'brighter on the left' : 'brighter on the right'}. Face the light source more directly.` })
  if (s.contrast < 0.07) issues.push({ kind: 'light', text: 'The image looks flat or hazy; check the lens is clean and the lighting is even.' })
  if (s.sharpness < 35) issues.push({ kind: 'focus', text: 'The image looks blurry. Hold still and keep the camera steady.' })
  if (step !== 'reference' && faces) {
    if (!faces.length) issues.push({ kind: 'face', text: step === 'front' ? 'No face is visible yet. Centre yourself in the frame.' : 'No face is visible; turn a little less so the side of your face stays in view.' })
    else if (faces.length > 1) issues.push({ kind: 'face', text: 'More than one face is in view. Make sure only you are in the frame.' })
    else {
      const f = faces[0]
      const cx = (f.box[0] + f.box[2] / 2) / frame.width
      const cy = (f.box[1] + f.box[3] / 2) / frame.height
      const size = f.box[3] / frame.height
      if (size < 0.22) issues.push({ kind: 'framing', text: 'Move closer to the camera so your face fills more of the frame.' })
      else if (size > 0.72) issues.push({ kind: 'framing', text: 'Move back a little so your whole head, including your hair, is visible.' })
      if (cx < 0.3 || cx > 0.7 || cy < 0.25 || cy > 0.72) issues.push({ kind: 'framing', text: 'Centre your face in the frame.' })
      if (Math.abs(f.roll) > 8) issues.push({ kind: 'pose', text: 'Your camera (or head) is tilted. Adjust it to a level position.' })
      if (step === 'front' && Math.abs(f.yaw) > 10) issues.push({ kind: 'pose', text: 'Turn to face the camera directly.' })
      if ((step === 'left' || step === 'right') && Math.abs(f.yaw) < 25) issues.push({ kind: 'pose', text: `Turn your head further to show your ${step} side.` })
      if (step === 'front' && Math.abs(f.pitch) > 15) issues.push({ kind: 'pose', text: 'Keep your chin level — look straight ahead rather than up or down.' })
    }
  }
  return { ok: issues.length === 0, issues, ready: issues.length ? null : `${STEP_TEXT[step]} — the image is clear and well lit. Ready to capture.` }
}
