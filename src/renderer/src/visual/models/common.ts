import * as THREE from 'three'

/** A random starfield (with a faint galactic band) on a large sphere. */
export function starfield(count = 6000, radius = 900): THREE.Points {
  const pos = new Float32Array(count * 3)
  const col = new Float32Array(count * 3)
  const c = new THREE.Color()
  for (let i = 0; i < count; i++) {
    // Half the stars concentrated near a tilted band, like the Milky Way.
    const band = i % 2 === 0
    const u = Math.random() * 2 - 1
    const th = Math.random() * Math.PI * 2
    const y = band ? (Math.random() - 0.5) * 0.25 : u
    const r = Math.sqrt(1 - y * y)
    const v = new THREE.Vector3(r * Math.cos(th), y, r * Math.sin(th)).applyAxisAngle(new THREE.Vector3(1, 0, 0), 0.5).multiplyScalar(radius)
    pos.set([v.x, v.y, v.z], i * 3)
    const temp = Math.random()
    c.setHSL(temp < 0.2 ? 0.08 : temp < 0.5 ? 0.6 : 0.14, 0.3 + Math.random() * 0.3, 0.6 + Math.random() * 0.4)
    const b = Math.pow(Math.random(), 3) * 1.4 + 0.25
    col.set([c.r * b, c.g * b, c.b * b], i * 3)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  g.setAttribute('color', new THREE.BufferAttribute(col, 3))
  return new THREE.Points(g, new THREE.PointsMaterial({ size: 1.6, sizeAttenuation: false, vertexColors: true, depthWrite: false }))
}

/** A circle as a line (optionally dashed), in the XZ plane. */
export function ring(radius: number, color: string, opts: { dashed?: boolean; opacity?: number; segments?: number } = {}): THREE.Line {
  const pts: THREE.Vector3[] = []
  const n = opts.segments ?? 160
  for (let i = 0; i <= n; i++) pts.push(new THREE.Vector3(Math.cos((i / n) * Math.PI * 2) * radius, 0, Math.sin((i / n) * Math.PI * 2) * radius))
  const g = new THREE.BufferGeometry().setFromPoints(pts)
  const mat = opts.dashed ? new THREE.LineDashedMaterial({ color, dashSize: radius * 0.08, gapSize: radius * 0.06, transparent: true, opacity: opts.opacity ?? 0.8 }) : new THREE.LineBasicMaterial({ color, transparent: true, opacity: opts.opacity ?? 0.8 })
  const l = new THREE.Line(g, mat)
  if (opts.dashed) l.computeLineDistances()
  return l
}

/** Black-body-ish colour for a relative temperature 0 (cool, red) … 1 (hot, blue-white). */
export function heatColor(x: number, out = new THREE.Color()): THREE.Color {
  const t = THREE.MathUtils.clamp(x, 0, 1)
  return out.setRGB(1, 0.35 + 0.6 * t, 0.12 + 0.85 * t * t)
}

/** A soft round sprite (radial gradient) so particles read as glowing gas, not squares. */
let dot: THREE.Texture | null = null
export function softDot(): THREE.Texture {
  if (dot) return dot.clone()
  const c = document.createElement('canvas')
  c.width = c.height = 64
  const g = c.getContext('2d')!
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32)
  grad.addColorStop(0, 'rgba(255,255,255,1)')
  grad.addColorStop(0.35, 'rgba(255,255,255,0.55)')
  grad.addColorStop(1, 'rgba(255,255,255,0)')
  g.fillStyle = grad
  g.fillRect(0, 0, 64, 64)
  dot = new THREE.CanvasTexture(c)
  return dot.clone()
}
