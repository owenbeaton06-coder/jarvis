// Image helpers that run in the window (on this device): decode any photo the browser can read into an
// upright JPEG (re-encoding drops EXIF/GPS metadata), greyscale frame statistics for live guidance,
// dominant garment colours, and the mask that protects the face in hairstyle previews.
import { frameStats, type FrameStats } from '@shared/looks/quality'

export const ACCEPT = 'image/jpeg,image/png,image/webp,image/heic,image/heif,image/gif,image/bmp'

/** File → base64 JPEG (max side 1600), upright. Throws a clear error for unsupported files. */
export async function fileToJpeg(file: File, maxSide = 1600): Promise<string> {
  if (!/^image\//.test(file.type) && !/\.(jpe?g|png|webp|heic|heif|gif|bmp)$/i.test(file.name)) throw new Error(`“${file.name}” is not an image. Use a JPEG, PNG, WebP or HEIC photo.`)
  if (file.size > 25 * 1024 * 1024) throw new Error('That image is over 25 MB.')
  let bmp: ImageBitmap
  try {
    bmp = await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    throw new Error(`“${file.name}” could not be read as an image (unsupported or damaged file).`)
  }
  return bitmapToJpeg(bmp, maxSide)
}

export function bitmapToJpeg(src: CanvasImageSource & { width: number; height: number }, maxSide = 1600, quality = 0.9): string {
  const s = Math.min(1, maxSide / Math.max(src.width, src.height))
  const c = document.createElement('canvas')
  c.width = Math.round(src.width * s)
  c.height = Math.round(src.height * s)
  c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height)
  return c.toDataURL('image/jpeg', quality).split(',')[1]
}

/** Grab the current video frame (mirrored preview is not mirrored in the capture). */
export function videoFrame(video: HTMLVideoElement, maxSide = 1600, quality = 0.92): string {
  const s = Math.min(1, maxSide / Math.max(video.videoWidth, video.videoHeight))
  const c = document.createElement('canvas')
  c.width = Math.round(video.videoWidth * s)
  c.height = Math.round(video.videoHeight * s)
  c.getContext('2d')!.drawImage(video, 0, 0, c.width, c.height)
  return c.toDataURL('image/jpeg', quality).split(',')[1]
}

const scratch = document.createElement('canvas')

/** Brightness, contrast, sharpness and evenness of a video frame (small greyscale sample). */
export function videoStats(video: HTMLVideoElement): FrameStats | null {
  if (!video.videoWidth) return null
  const w = 160
  const h = Math.round((video.videoHeight / video.videoWidth) * w)
  scratch.width = w
  scratch.height = h
  const ctx = scratch.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(video, 0, 0, w, h)
  const d = ctx.getImageData(0, 0, w, h).data
  const g = new Uint8Array(w * h)
  for (let i = 0; i < g.length; i++) g[i] = Math.round(0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2])
  return frameStats(g, w, h)
}

export async function loadImage(base64: string): Promise<HTMLImageElement> {
  const img = new Image()
  img.src = `data:image/jpeg;base64,${base64}`
  await img.decode()
  return img
}

/** Dominant colours of a garment photo (centre region, simple k-means), as hex. */
export async function dominantColors(base64: string, k = 3): Promise<string[]> {
  const img = await loadImage(base64)
  const w = 80
  const h = Math.round((img.height / img.width) * w)
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(img, 0, 0, w, h)
  const data = ctx.getImageData(Math.round(w * 0.2), Math.round(h * 0.15), Math.round(w * 0.6), Math.round(h * 0.7)).data
  const px: [number, number, number][] = []
  for (let i = 0; i < data.length; i += 4) px.push([data[i], data[i + 1], data[i + 2]])
  let cent = Array.from({ length: k }, (_, i) => px[Math.floor(((i + 0.5) / k) * px.length)])
  let assign = new Array(px.length).fill(0)
  for (let it = 0; it < 8; it++) {
    assign = px.map((p) => cent.reduce((best, c2, j) => ((p[0] - c2[0]) ** 2 + (p[1] - c2[1]) ** 2 + (p[2] - c2[2]) ** 2 < (p[0] - cent[best][0]) ** 2 + (p[1] - cent[best][1]) ** 2 + (p[2] - cent[best][2]) ** 2 ? j : best), 0))
    cent = cent.map((c2, j) => {
      const m = px.filter((_, i) => assign[i] === j)
      return m.length ? ([0, 1, 2].map((ch) => Math.round(m.reduce((s, p) => s + p[ch], 0) / m.length)) as [number, number, number]) : c2
    })
  }
  const counts = cent.map((_, j) => assign.filter((a) => a === j).length)
  return cent
    .map((c2, j) => ({ c: c2, n: counts[j] }))
    .filter((x) => x.n > px.length * 0.08)
    .sort((a, b) => b.n - a.n)
    .map(({ c: [r, g, b] }) => `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`)
}

/**
 * PNG mask for hairstyle previews at the photo's size: transparent (editable) everywhere except an
 * opaque ellipse over the face, so the edit can only change the hair and not facial features.
 */
export async function faceMask(base64: string, box: [number, number, number, number], scaleFrom: { width: number; height: number }): Promise<string> {
  const img = await loadImage(base64)
  const c = document.createElement('canvas')
  c.width = img.width
  c.height = img.height
  const ctx = c.getContext('2d')!
  const sx = img.width / scaleFrom.width
  const sy = img.height / scaleFrom.height
  const [x, y, w, h] = box
  ctx.fillStyle = 'rgba(0,0,0,1)'
  ctx.beginPath()
  ctx.ellipse((x + w / 2) * sx, (y + h * 0.58) * sy, (w / 2) * 0.98 * sx, h * 0.62 * sy, 0, 0, Math.PI * 2)
  ctx.fill()
  return c.toDataURL('image/png').split(',')[1]
}
