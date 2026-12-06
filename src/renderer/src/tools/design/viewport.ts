// The 3D Design Studio viewport (three.js). It builds real, editable geometry from the design model —
// floors, walls with door and window openings, roofs, stairs, procedural furniture, outdoor features and
// imported models — and provides orbit/orthographic cameras, transform gizmos, selection, drop placement,
// a first-person walkthrough, lighting with time of day and render presets, screenshots and exports.
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js'
import { PointerLockControls } from 'three/examples/jsm/controls/PointerLockControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'
import { OBJExporter } from 'three/examples/jsm/exporters/OBJExporter.js'
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js'
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js'
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js'
import { MATERIAL, OBJECT, type MaterialDef } from '@shared/design/catalog'
import { bounds, floorElevation, walls, type DesignDoc, type Obj } from '@shared/design/model'

export type ViewMode = '3d' | 'interior' | 'exterior' | 'walk'
export interface ViewOpts {
  view: ViewMode
  floor: number
  ortho: boolean
  selection: string[]
  snap: boolean
  gizmo: 'translate' | 'rotate' | 'scale'
  showRoof: boolean
}
export interface ViewportEvents {
  onPick: (id: string | null, additive: boolean) => void
  onTransform: (id: string, t: { x: number; y: number; z: number; rotY: number; w: number; d: number; h: number }) => void
  onWalkExit: () => void
  loadAsset: (id: number) => Promise<{ base64: string; ext: string } | null>
}

// ---------------------------------------------------------------- procedural materials

const texCache = new Map<string, THREE.Texture>()
function patternTexture(m: MaterialDef): THREE.Texture | null {
  if (m.pattern === 'none') return null
  const key = `${m.id}`
  if (texCache.has(key)) return texCache.get(key)!
  const c = document.createElement('canvas')
  c.width = c.height = 256
  const g = c.getContext('2d')!
  const base = new THREE.Color(m.color)
  const shade = (k: number) => `#${base.clone().multiplyScalar(k).getHexString()}`
  g.fillStyle = m.color
  g.fillRect(0, 0, 256, 256)
  let seed = m.id.length * 9973
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  switch (m.pattern) {
    case 'planks':
      for (let y = 0; y < 256; y += 32) {
        g.fillStyle = shade(0.88 + rnd() * 0.2)
        g.fillRect(0, y, 256, 31)
        g.fillStyle = shade(0.7)
        g.fillRect(0, y + 31, 256, 1)
        const off = rnd() * 256
        g.fillRect(off, y, 1, 32)
        for (let k = 0; k < 6; k++) {
          g.strokeStyle = shade(0.8 + rnd() * 0.15)
          g.beginPath()
          g.moveTo(0, y + rnd() * 30)
          g.bezierCurveTo(80, y + rnd() * 30, 170, y + rnd() * 30, 256, y + rnd() * 30)
          g.stroke()
        }
      }
      break
    case 'tiles':
      for (let y = 0; y < 256; y += 64)
        for (let x = 0; x < 256; x += 64) {
          g.fillStyle = shade(0.93 + rnd() * 0.12)
          g.fillRect(x + 1, y + 1, 62, 62)
        }
      g.fillStyle = shade(0.7)
      for (let i = 0; i <= 256; i += 64) (g.fillRect(i - 1, 0, 2, 256), g.fillRect(0, i - 1, 256, 2))
      break
    case 'bricks':
      for (let y = 0; y < 256; y += 24)
        for (let x = (y / 24) % 2 ? -32 : 0; x < 256; x += 64) {
          g.fillStyle = shade(0.85 + rnd() * 0.3)
          g.fillRect(x + 2, y + 2, 60, 20)
        }
      break
    case 'marble':
      for (let k = 0; k < 14; k++) {
        g.strokeStyle = shade(0.75 + rnd() * 0.15)
        g.lineWidth = 0.5 + rnd() * 2
        g.beginPath()
        g.moveTo(rnd() * 256, 0)
        g.bezierCurveTo(rnd() * 256, 90, rnd() * 256, 170, rnd() * 256, 256)
        g.stroke()
      }
      break
    case 'concrete':
    case 'stone':
    case 'grass':
    case 'fabric': {
      const img = g.getImageData(0, 0, 256, 256)
      const amp = m.pattern === 'grass' ? 40 : m.pattern === 'fabric' ? 14 : m.pattern === 'stone' ? 30 : 18
      for (let i = 0; i < img.data.length; i += 4) {
        const n = (rnd() - 0.5) * amp
        img.data[i] += n
        img.data[i + 1] += n
        img.data[i + 2] += n
      }
      g.putImageData(img, 0, 0)
      if (m.pattern === 'stone')
        for (let k = 0; k < 40; k++) {
          g.strokeStyle = shade(0.75)
          g.strokeRect(rnd() * 256, rnd() * 256, 20 + rnd() * 50, 15 + rnd() * 30)
        }
      break
    }
  }
  const t = new THREE.CanvasTexture(c)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 4
  texCache.set(key, t)
  return t
}

const matCache = new Map<string, THREE.MeshStandardMaterial>()
export function material(id: string, color?: string, repeat: [number, number] = [1, 1]): THREE.MeshStandardMaterial {
  const m = MATERIAL[id] ?? MATERIAL['paint-white']
  const key = `${m.id}|${color ?? ''}|${repeat[0].toFixed(1)}x${repeat[1].toFixed(1)}`
  const c = matCache.get(key)
  if (c) return c
  const tex = patternTexture(m)
  let map: THREE.Texture | null = null
  if (tex) {
    map = tex.clone()
    map.needsUpdate = true
    map.repeat.set(repeat[0], repeat[1])
  }
  const out = new THREE.MeshStandardMaterial({ color: color ?? (map ? '#ffffff' : m.color), map, roughness: m.roughness, metalness: m.metalness, transparent: m.opacity !== undefined, opacity: m.opacity ?? 1, envMapIntensity: m.kind === 'metal' || m.kind === 'glass' || m.kind === 'marble' ? 1 : 0.5 })
  if (color && map) out.color.set(color)
  out.name = m.name
  matCache.set(key, out)
  return out
}

// ---------------------------------------------------------------- procedural objects

const box = (w: number, h: number, d: number, m: THREE.Material, x = 0, y = 0, z = 0) => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(Math.max(0.005, w), Math.max(0.005, h), Math.max(0.005, d)), m)
  mesh.position.set(x, y + h / 2, z)
  mesh.castShadow = true
  mesh.receiveShadow = true
  return mesh
}
const cyl = (r: number, h: number, m: THREE.Material, x = 0, y = 0, z = 0, seg = 20, rTop = r) => {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(rTop, r, h, seg), m)
  mesh.position.set(x, y + h / 2, z)
  mesh.castShadow = true
  mesh.receiveShadow = true
  return mesh
}

/** Builds one object: origin at its bottom centre, size w (x) × h (y) × d (z), facing −z (back at −z). */
export function buildObject(o: Obj): THREE.Group {
  const g = new THREE.Group()
  const def = OBJECT[o.catalog] ?? OBJECT.box
  const A = material(o.material, o.color)
  const B = material(o.material2 ?? def.material2 ?? o.material)
  const { w, d, h } = o
  const add = (...m: THREE.Object3D[]) => g.add(...m)
  const legs = (lh: number, m: THREE.Material, inset = 0.05, r = 0.025) => {
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) add(cyl(r, lh, m, sx * (w / 2 - inset), 0, sz * (d / 2 - inset), 8))
  }
  switch (def.shape) {
    case 'bed':
      add(box(w, 0.35, d, B), box(w - 0.06, 0.22, d - 0.1, A, 0, 0.35, 0.03), box(w, h - 0.35, 0.08, B, 0, 0.35, -d / 2 + 0.04))
      add(box(w * 0.38, 0.12, 0.35, material('fabric-cream'), -w * 0.22, 0.57, -d / 2 + 0.3), box(w * 0.38, 0.12, 0.35, material('fabric-cream'), w * 0.22, 0.57, -d / 2 + 0.3))
      break
    case 'sofa': {
      const seatH = 0.42
      add(box(w, seatH, d, A), box(w, h - seatH, 0.2, A, 0, seatH, -d / 2 + 0.1), box(0.18, h * 0.65 - seatH * 0.5, d, A, -w / 2 + 0.09, seatH, 0), box(0.18, h * 0.65 - seatH * 0.5, d, A, w / 2 - 0.09, seatH, 0))
      if (OBJECT[o.catalog]?.tags?.includes('l-shape')) add(box(0.9, seatH, d * 0.0 + 0.9, A, w / 2 - 0.45, 0, d / 2 + 0.45 - 0.9))
      legs(0.05, B, 0.08, 0.02)
      break
    }
    case 'chair':
      legs(h * 0.48, B === A ? material('metal-black') : A, 0.04, 0.018)
      add(box(w, 0.06, d, B, 0, h * 0.48, 0), box(w, h * 0.5, 0.05, B, 0, h * 0.5, -d / 2 + 0.03))
      break
    case 'table':
    case 'desk':
      add(box(w, 0.04, d, A, 0, h - 0.04, 0))
      legs(h - 0.04, B, 0.06, 0.025)
      break
    case 'wardrobe':
    case 'cabinet':
      add(box(w, h, d, A), box(0.02, h * 0.15, 0.02, material('brass'), w * 0.05, h * 0.55, d / 2 + 0.01), box(0.02, h * 0.15, 0.02, material('brass'), -w * 0.05, h * 0.55, d / 2 + 0.01))
      break
    case 'counter':
      add(box(w, h - 0.04, d, A), box(w + 0.02, 0.04, d + 0.03, B, 0, h - 0.04, 0.01), box(w, 0.7, 0.35, A, 0, 1.45, -d / 2 + 0.18))
      break
    case 'island':
      add(box(w, h - 0.04, d, A), box(w + 0.1, 0.04, d + 0.1, B, 0, h - 0.04, 0))
      break
    case 'fridge':
      add(box(w, h, d, A), box(0.03, 0.5, 0.03, material('metal-black'), w * 0.3, h * 0.55, d / 2 + 0.02))
      break
    case 'stove':
      add(box(w, h, d, A), box(w * 0.9, 0.01, d * 0.8, material('metal-black'), 0, h, 0))
      break
    case 'sink':
      add(box(w, h, d, material('oak-light')), box(w * 0.7, 0.02, d * 0.6, A, 0, h, 0))
      break
    case 'toilet':
      add(box(w, 0.4, d * 0.6, A, 0, 0, d * 0.15), box(w, 0.75, 0.2, A, 0, 0, -d / 2 + 0.1))
      break
    case 'bathtub':
      add(box(w, h, d, A), box(w - 0.12, 0.02, d - 0.12, material('water'), 0, h - 0.08, 0))
      break
    case 'shower':
      add(box(w, 0.08, d, B), box(0.01, h, d, A, w / 2, 0, 0), box(w, h, 0.01, A, 0, 0, d / 2), cyl(0.1, 0.02, material('steel-brushed'), 0, h - 0.2, -d / 2 + 0.2))
      break
    case 'vanity':
      add(box(w, h - 0.05, d, A), box(w, 0.05, d, B, 0, h - 0.05, 0), box(w * 0.8, 0.8, 0.02, material('glass-clear', '#cfe3ee'), 0, h + 0.3, -d / 2 + 0.01))
      break
    case 'lamp_floor':
      add(cyl(w * 0.35, 0.03, B === A ? A : material(o.material), 0, 0, 0), cyl(0.015, h - 0.35, A, 0, 0.03, 0, 8), cyl(w / 2, 0.32, B, 0, h - 0.35, 0, 20, w * 0.35))
      break
    case 'lamp_ceiling':
      add(cyl(0.01, h * 0.6, A, 0, 0, 0, 6), cyl(w / 2, h * 0.4, B, 0, -h * 0.4, 0, 20, w * 0.2))
      g.userData.hanging = true
      break
    case 'tv':
      add(box(w, h, d, A), box(w - 0.04, h - 0.04, 0.005, material('plastic-white', '#0a0e14'), 0, 0.02, d / 2))
      break
    case 'screen':
      add(box(w, h, d, A), box(w + 0.1, 0.08, d + 0.02, B, 0, h, 0))
      break
    case 'seat_row':
      for (let i = 0; i < 4; i++) {
        const x = -w / 2 + w / 8 + (i * w) / 4
        add(box(w / 4 - 0.06, 0.45, d * 0.8, A, x, 0, 0.05), box(w / 4 - 0.06, h - 0.45, 0.15, A, x, 0.45, -d / 2 + 0.08))
      }
      break
    case 'shelf':
      add(box(0.03, h, d, A, -w / 2, 0, 0), box(0.03, h, d, A, w / 2, 0, 0))
      for (let i = 0; i <= 5; i++) add(box(w, 0.025, d, A, 0, (i * (h - 0.03)) / 5, 0))
      break
    case 'plant':
      add(cyl(w * 0.3, h * 0.3, B, 0, 0, 0, 14, w * 0.35))
      for (let i = 0; i < 3; i++) {
        const s = new THREE.Mesh(new THREE.SphereGeometry(w * 0.32, 12, 10), A)
        s.position.set(Math.cos(i * 2) * w * 0.12, h * 0.55 + i * h * 0.13, Math.sin(i * 2) * w * 0.12)
        s.castShadow = true
        add(s)
      }
      break
    case 'tree': {
      add(cyl(0.15, h * 0.45, B, 0, 0, 0, 10, 0.12))
      const crown = new THREE.Mesh(new THREE.IcosahedronGeometry(Math.min(w, d) / 2, 1), A)
      crown.position.y = h * 0.65
      crown.scale.y = (h * 0.6) / Math.min(w, d)
      crown.castShadow = true
      add(crown)
      break
    }
    case 'rug':
      add(box(w, Math.max(0.005, h), d, A))
      g.traverse((m) => ((m as THREE.Mesh).castShadow = false))
      break
    case 'curtain':
      for (let i = 0; i < 8; i++) add(box(w / 8, h, d * (i % 2 ? 1 : 0.6), A, -w / 2 + w / 16 + (i * w) / 8, 0, i % 2 ? 0 : -d * 0.2))
      break
    case 'artwork':
      add(box(w, h, d, B), box(w - 0.08, h - 0.08, 0.005, A, 0, 0.04, d / 2))
      break
    case 'pool': {
      // Drawn at grade (the ground is a flat plane): water surface, a stone surround and a visible depth line.
      const rim = 0.3
      const P = material('pavers')
      add(box(w + 2 * rim, 0.06, rim, P, 0, 0, -d / 2 - rim / 2), box(w + 2 * rim, 0.06, rim, P, 0, 0, d / 2 + rim / 2), box(rim, 0.06, d, P, -w / 2 - rim / 2, 0, 0), box(rim, 0.06, d, P, w / 2 + rim / 2, 0, 0))
      const water = box(w, 0.03, d, A, 0, 0.005, 0)
      water.receiveShadow = true
      water.castShadow = false
      add(water, box(w * 0.98, 0.004, d * 0.98, B, 0, 0.001, 0))
      break
    }
    case 'fence':
      for (let x = -w / 2; x <= w / 2 + 1e-6; x += w / Math.max(1, Math.round(w / 2.5))) add(box(0.08, h, 0.08, B === A ? material('metal-black') : A, x, 0, 0))
      add(box(w, 0.08, 0.04, A, 0, h * 0.2, 0), box(w, 0.08, 0.04, A, 0, h * 0.85, 0))
      for (let x = -w / 2 + 0.06; x < w / 2; x += 0.14) add(box(0.1, h * 0.9, 0.02, A, x, 0.05, 0.03))
      break
    case 'hoop':
      add(cyl(0.08, h - 0.5, A, 0, 0, -d / 2 + 0.1, 10), box(w, 1.05, 0.05, B, 0, h - 0.95, -d / 2 + 0.6))
      {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.23, 0.015, 8, 24), material('brass', '#e05a1f'))
        ring.rotation.x = Math.PI / 2
        ring.position.set(0, 3.05, -d / 2 + 0.88)
        add(ring)
      }
      break
    case 'car':
      add(box(w, h * 0.5, d, A, 0, 0.18, 0), box(w * 0.85, h * 0.38, d * 0.5, material('glass-clear', '#253645'), 0, 0.18 + h * 0.5, -d * 0.05))
      for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const wh = new THREE.Mesh(new THREE.CylinderGeometry(0.33, 0.33, 0.22, 16), B)
        wh.rotation.z = Math.PI / 2
        wh.position.set(sx * (w / 2 - 0.1), 0.33, sz * (d / 2 - 0.8))
        add(wh)
      }
      break
    case 'bbq':
      add(box(w, h - 0.05, d, A), box(w, 0.05, d, material('marble-black'), 0, h - 0.05, 0), box(w * 0.3, 0.25, d * 0.7, B, -w * 0.2, h, 0))
      break
    case 'lounger':
      add(box(w, 0.3, d * 0.7, A, 0, 0, d * 0.15), box(w, 0.08, d * 0.35, A, 0, 0.3, -d * 0.3))
      g.children[1].rotation.x = -0.6
      break
    case 'umbrella':
      add(cyl(0.03, h, B, 0, 0, 0, 8), cyl(0.25, 0.05, B, 0, 0, 0))
      {
        const top = new THREE.Mesh(new THREE.ConeGeometry(w / 2, 0.5, 16, 1, true), A)
        top.position.y = h - 0.2
        top.castShadow = true
        add(top)
      }
      break
    case 'bench':
      add(box(w, 0.06, d, A, 0, 0.42, 0), box(w, 0.4, 0.05, A, 0, 0.45, -d / 2 + 0.03))
      legs(0.42, B, 0.08)
      break
    case 'cylinder':
      add(cyl(Math.min(w, d) / 2, h, A))
      g.scale.set(1, 1, d / w || 1)
      break
    case 'imported':
      add(box(w, h, d, material('paint-white', '#6a7d8f')))
      g.userData.placeholder = true
      break
    default:
      add(box(w, h, d, A))
  }
  return g
}

// ---------------------------------------------------------------- viewport

export class DesignViewport {
  readonly renderer: THREE.WebGLRenderer
  readonly scene = new THREE.Scene()
  private persp: THREE.PerspectiveCamera
  private ortho: THREE.OrthographicCamera
  private orbit: OrbitControls
  private gizmo: TransformControls
  private walk: PointerLockControls
  private content = new THREE.Group()
  private helpers = new THREE.Group()
  private objects = new Map<string, THREE.Object3D>()
  private rooms = new Map<string, THREE.Object3D>()
  private sun = new THREE.DirectionalLight('#ffffff', 2.4)
  private hemi = new THREE.HemisphereLight('#cfe3ff', '#53473a', 0.6)
  private ambient = new THREE.AmbientLight('#ffffff', 0.15)
  private grid: THREE.GridHelper
  private pmrem: THREE.PMREMGenerator
  private envTex: THREE.Texture | null = null
  private doc: DesignDoc | null = null
  private opts: ViewOpts = { view: '3d', floor: 0, ortho: false, selection: [], snap: true, gizmo: 'translate', showRoof: false }
  private raf = 0
  private keys = new Set<string>()
  private lastT = performance.now()
  private assetCache = new Map<number, THREE.Object3D>()
  private disposed = false
  private ro: ResizeObserver

  constructor(private host: HTMLElement, private ev: ViewportEvents) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.shadowMap.enabled = true
    host.appendChild(this.renderer.domElement)
    this.renderer.domElement.style.display = 'block'
    this.renderer.domElement.tabIndex = 0
    this.persp = new THREE.PerspectiveCamera(50, 1, 0.05, 2000)
    this.persp.position.set(18, 16, 22)
    this.ortho = new THREE.OrthographicCamera(-20, 20, 20, -20, -500, 2000)
    this.ortho.position.set(30, 30, 30)
    this.scene.background = new THREE.Color('#0b1219')
    this.scene.add(this.content, this.helpers, this.sun, this.sun.target, this.hemi, this.ambient)
    this.sun.castShadow = true
    this.grid = new THREE.GridHelper(200, 200, '#2a3b4b', '#16222d')
    this.grid.position.y = 0.001
    this.helpers.add(this.grid)
    this.pmrem = new THREE.PMREMGenerator(this.renderer)
    this.orbit = new OrbitControls(this.persp, this.renderer.domElement)
    this.orbit.enableDamping = true
    this.orbit.maxPolarAngle = Math.PI * 0.495
    this.gizmo = new TransformControls(this.persp, this.renderer.domElement)
    this.gizmo.addEventListener('dragging-changed', (e) => {
      this.orbit.enabled = !(e as unknown as { value: boolean }).value
      if (!(e as unknown as { value: boolean }).value) this.commitTransform()
    })
    this.scene.add(this.gizmo.getHelper())
    this.walk = new PointerLockControls(this.persp, this.renderer.domElement)
    this.walk.addEventListener('unlock', () => this.ev.onWalkExit())
    this.renderer.domElement.addEventListener('pointerdown', this.onDown)
    this.renderer.domElement.addEventListener('pointerup', this.onUp)
    window.addEventListener('keydown', this.onKey)
    window.addEventListener('keyup', this.onKeyUp)
    this.ro = new ResizeObserver(() => this.resize())
    this.ro.observe(host)
    this.resize()
    this.loop()
  }

  get camera(): THREE.Camera {
    return this.opts.view === 'walk' ? this.persp : this.opts.ortho ? this.ortho : this.persp
  }

  private resize(): void {
    const w = Math.max(10, this.host.clientWidth)
    const h = Math.max(10, this.host.clientHeight)
    this.renderer.setSize(w, h, false)
    this.renderer.domElement.style.width = `${w}px`
    this.renderer.domElement.style.height = `${h}px`
    this.persp.aspect = w / h
    this.persp.updateProjectionMatrix()
    const s = (this.ortho.top - this.ortho.bottom) / 2
    this.ortho.left = -s * (w / h)
    this.ortho.right = s * (w / h)
    this.ortho.updateProjectionMatrix()
  }

  private loop = () => {
    if (this.disposed) return
    this.raf = requestAnimationFrame(this.loop)
    const now = performance.now()
    const dt = Math.min(0.1, (now - this.lastT) / 1000)
    this.lastT = now
    if (this.opts.view === 'walk' && this.walk.isLocked) this.walkStep(dt)
    else this.orbit.update()
    this.renderer.render(this.scene, this.camera)
  }

  // ------------------------------------------------------------ scene build

  setDoc(doc: DesignDoc, opts: Partial<ViewOpts> = {}): void {
    const first = !this.doc
    this.doc = doc
    this.opts = { ...this.opts, ...opts }
    this.rebuild()
    this.applyEnv()
    if (first) this.frame()
    this.updateCameraMode()
  }
  setOpts(opts: Partial<ViewOpts>): void {
    const prev = this.opts
    this.opts = { ...this.opts, ...opts }
    if (prev.view !== this.opts.view || prev.floor !== this.opts.floor || prev.showRoof !== this.opts.showRoof) this.rebuild()
    if (prev.ortho !== this.opts.ortho || prev.view !== this.opts.view) this.updateCameraMode()
    this.applySelection()
  }

  private clear(g: THREE.Object3D): void {
    for (const c of [...g.children]) {
      g.remove(c)
      c.traverse((m) => {
        const mesh = m as THREE.Mesh
        if (mesh.geometry) mesh.geometry.dispose()
      })
    }
  }

  private rebuild(): void {
    const doc = this.doc
    if (!doc) return
    this.gizmo.detach()
    this.clear(this.content)
    this.objects.clear()
    this.rooms.clear()
    const v = this.opts.view
    const topVisible = v === 'exterior' || v === 'walk' ? doc.floors.length - 1 : this.opts.floor
    // Site
    const s = doc.site
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(s.w, s.d), material(doc.site.ground, undefined, [s.w / 4, s.d / 4]))
    ground.rotation.x = -Math.PI / 2
    ground.position.set(s.x + s.w / 2, -0.01, s.z + s.d / 2)
    ground.receiveShadow = true
    ground.name = 'Ground'
    this.content.add(ground)
    const b = bounds(doc)
    for (let fi = 0; fi <= topVisible && fi < doc.floors.length; fi++) {
      const f = doc.floors[fi]
      const y0 = floorElevation(doc, fi)
      const fg = new THREE.Group()
      fg.name = f.name
      const cut = v === 'interior' && fi === topVisible ? 1.2 : null
      for (const r of f.rooms) {
        const slab = new THREE.Mesh(new THREE.BoxGeometry(r.w, 0.12, r.d), [material(r.floorMaterial, undefined, [r.w / 2, r.d / 2]), material(r.floorMaterial, undefined, [r.w / 2, r.d / 2]), material(r.floorMaterial, undefined, [r.w / 2, r.d / 2]), material('concrete'), material(r.floorMaterial, undefined, [r.w / 2, r.d / 2]), material(r.floorMaterial, undefined, [r.w / 2, r.d / 2])])
        slab.position.set(r.x + r.w / 2, y0 - 0.06, r.z + r.d / 2)
        slab.receiveShadow = true
        slab.name = `${r.name} floor`
        slab.userData = { id: r.id, kind: 'room' }
        fg.add(slab)
        this.rooms.set(r.id, slab)
        if (r.ceiling && (v === 'walk' || v === 'exterior' || fi < topVisible)) {
          const ceil = new THREE.Mesh(new THREE.PlaneGeometry(r.w, r.d), material('paint-white'))
          ceil.rotation.x = Math.PI / 2
          ceil.position.set(r.x + r.w / 2, y0 + f.height - 0.001, r.z + r.d / 2)
          ceil.name = `${r.name} ceiling`
          fg.add(ceil)
        }
      }
      const cx = b ? b.x + b.w / 2 : 0
      const cz = b ? b.z + b.d / 2 : 0
      for (const w of walls(doc, fi)) fg.add(this.wallMesh(w, y0, cut ?? f.height, f.height, doc, cx, cz))
      for (const st of f.stairs) {
        const steps = 16
        const sg = new THREE.Group()
        sg.name = 'Stairs'
        for (let k = 0; k < steps; k++) {
          const along = st.dir === 's' || st.dir === 'n' ? st.d : st.w
          const step = box(st.dir === 's' || st.dir === 'n' ? st.w : along / steps, (f.height + 0.25) * ((k + 1) / steps), st.dir === 's' || st.dir === 'n' ? along / steps : st.d, material('oak-dark'))
          const off = -along / 2 + (along / steps) * (k + 0.5)
          step.position.set(st.x + st.w / 2 + (st.dir === 'e' ? off : st.dir === 'w' ? -off : 0), y0, st.z + st.d / 2 + (st.dir === 's' ? off : st.dir === 'n' ? -off : 0))
          sg.add(step)
        }
        fg.add(sg)
      }
      this.content.add(fg)
    }
    // Roof
    if (b && doc.roof.type !== 'none' && (v === 'exterior' || v === 'walk' || (this.opts.showRoof && topVisible === doc.floors.length - 1))) {
      const top = doc.floors.length - 1
      const y = floorElevation(doc, top) + doc.floors[top].height
      const ob = bounds({ ...doc, floors: [doc.floors[top]] }) ?? b
      const o = doc.roof.overhang
      const rm = material(doc.roof.material, undefined, [ob.w / 2, ob.d / 2])
      if (doc.roof.type === 'flat') {
        const slab = box(ob.w + o * 2, 0.3, ob.d + o * 2, rm, ob.x + ob.w / 2, y, ob.z + ob.d / 2)
        slab.name = 'Roof'
        this.content.add(slab)
      } else {
        const rise = Math.min(ob.d, ob.w) * 0.3
        const along = ob.w >= ob.d
        const span = (along ? ob.d : ob.w) / 2 + o
        const len = (along ? ob.w : ob.d) + o * 2
        const slope = Math.hypot(span, rise)
        const ang = Math.atan2(rise, span)
        for (const sgn of [-1, 1]) {
          const p = new THREE.Mesh(new THREE.BoxGeometry(along ? len : slope, 0.12, along ? slope : len), rm)
          p.castShadow = true
          if (along) {
            p.rotation.x = sgn * ang
            p.position.set(ob.x + ob.w / 2, y + rise / 2, ob.z + ob.d / 2 + (sgn * -span) / 2)
          } else {
            p.rotation.z = -sgn * ang
            p.position.set(ob.x + ob.w / 2 + (sgn * -span) / 2, y + rise / 2, ob.z + ob.d / 2)
          }
          p.name = 'Roof'
          this.content.add(p)
        }
        // Gable ends
        const tri = new THREE.Shape([new THREE.Vector2(-span + o, 0), new THREE.Vector2(span - o, 0), new THREE.Vector2(0, rise * ((span - o) / span))])
        for (const end of [-1, 1]) {
          const m = new THREE.Mesh(new THREE.ShapeGeometry(tri), material(doc.exterior.wall))
          m.material = material(doc.exterior.wall)
          ;(m.material as THREE.Material).side = THREE.DoubleSide
          if (along) {
            m.rotation.y = Math.PI / 2
            m.position.set(ob.x + (end < 0 ? 0 : ob.w), y, ob.z + ob.d / 2)
          } else m.position.set(ob.x + ob.w / 2, y, ob.z + (end < 0 ? 0 : ob.d))
          this.content.add(m)
        }
      }
    }
    // Objects
    for (const o of doc.objects) {
      if (o.floor > topVisible) continue
      const g = buildObject(o)
      const y0 = o.floor >= 0 ? floorElevation(doc, o.floor) : 0
      const hanging = g.userData.hanging
      const fh = o.floor >= 0 ? doc.floors[o.floor].height : 3
      g.position.set(o.x, hanging ? y0 + fh - (o.y || 0) : y0 + o.y, o.z)
      g.rotation.y = o.rotY
      g.name = o.name
      g.userData = { ...g.userData, id: o.id, kind: 'object' }
      g.traverse((m) => (m.userData.pick = o.id))
      if (v === 'interior' && o.floor === this.opts.floor && hanging) g.visible = false
      this.content.add(g)
      this.objects.set(o.id, g)
      if (o.catalog === 'imported' && o.modelAssetId) void this.swapImported(o, g)
      const def = OBJECT[o.catalog]
      if (def?.light && (this.doc!.env.time < 7 || this.doc!.env.time > 18.5)) {
        const l = new THREE.PointLight(new THREE.Color().setHSL(0.09, 0.8 * this.doc!.env.warmth + 0.1, 0.6), 2.2, 7, 2)
        l.position.set(0, hanging ? -0.5 : o.h - 0.2, 0)
        g.add(l)
      }
    }
    this.applySelection()
  }

  /** A wall segment as boxes split around its openings, with door/window/garage-door infill. */
  private wallMesh(w: ReturnType<typeof walls>[number], y0: number, visibleH: number, fullH: number, doc: DesignDoc, cx: number, cz: number): THREE.Group {
    const g = new THREE.Group()
    const len = Math.hypot(w.x2 - w.x1, w.z2 - w.z1)
    const t = w.exterior ? 0.25 : 0.12
    const ang = Math.atan2(w.z2 - w.z1, w.x2 - w.x1)
    const mx = (w.x1 + w.x2) / 2
    const mz = (w.z1 + w.z2) / 2
    // Which face (+z local / −z local) faces outside, for exterior walls.
    const nx = -Math.sin(ang)
    const nz = Math.cos(ang)
    const outsidePositive = (mx + nx - cx) ** 2 + (mz + nz - cz) ** 2 > (mx - nx - cx) ** 2 + (mz - nz - cz) ** 2
    const inner = material(w.material, undefined, [len / 2, fullH / 2])
    const outer = w.exterior ? material(doc.exterior.wall, undefined, [len / 2, fullH / 2]) : inner
    const mats = [inner, inner, inner, inner, outsidePositive ? outer : inner, outsidePositive ? inner : outer]
    const piece = (a: number, b: number, y: number, h: number) => {
      if (b - a < 0.01 || h < 0.01) return
      const m = new THREE.Mesh(new THREE.BoxGeometry(b - a, h, t), mats)
      m.position.set(-len / 2 + (a + b) / 2, y + h / 2, 0)
      m.castShadow = true
      m.receiveShadow = true
      g.add(m)
    }
    const holes = [...w.holes].sort((a, b) => a.at - b.at)
    let cur = 0
    for (const h of holes) {
      const a = Math.max(cur, h.at - h.width / 2)
      const b = Math.min(len, h.at + h.width / 2)
      piece(cur, a, 0, visibleH)
      const top = Math.min(visibleH, h.sill + h.height)
      if (h.sill > 0) piece(a, b, 0, Math.min(h.sill, visibleH))
      if (visibleH > h.sill + h.height) piece(a, b, h.sill + h.height, visibleH - (h.sill + h.height))
      // Infill
      const cxh = -len / 2 + (a + b) / 2
      if (h.kind === 'window' || h.kind === 'sliding_door') {
        if (top > h.sill) {
          const glass = new THREE.Mesh(new THREE.BoxGeometry(b - a, top - h.sill, 0.02), material('glass-clear'))
          glass.position.set(cxh, h.sill + (top - h.sill) / 2, 0)
          glass.name = h.kind === 'window' ? 'Window' : 'Sliding door'
          g.add(glass)
          const frame = material('metal-black')
          for (const yy of [h.sill, top - 0.04]) {
            const f = new THREE.Mesh(new THREE.BoxGeometry(b - a, 0.04, t + 0.02), frame)
            f.position.set(cxh, yy + 0.02, 0)
            g.add(f)
          }
        }
      } else if (h.kind === 'garage_door') {
        const door = new THREE.Mesh(new THREE.BoxGeometry(b - a, Math.min(h.height, visibleH), 0.05), material('steel-brushed', '#c9ccd0'))
        door.position.set(cxh, Math.min(h.height, visibleH) / 2, 0)
        door.name = 'Garage door'
        g.add(door)
      } else if (h.kind === 'door' && w.exterior) {
        const door = new THREE.Mesh(new THREE.BoxGeometry(b - a, Math.min(h.height, visibleH), 0.05), material('walnut'))
        door.position.set(cxh, Math.min(h.height, visibleH) / 2, 0)
        door.name = 'Door'
        g.add(door)
      }
      cur = b
    }
    piece(cur, len, 0, visibleH)
    g.position.set(mx, y0, mz)
    g.rotation.y = -ang
    g.name = w.exterior ? 'Exterior wall' : 'Wall'
    return g
  }

  private async swapImported(o: Obj, placeholder: THREE.Group): Promise<void> {
    if (!o.modelAssetId) return
    let model = this.assetCache.get(o.modelAssetId)
    if (!model) {
      const a = await this.ev.loadAsset(o.modelAssetId)
      if (!a) return
      model = await parseModel(a.base64, a.ext)
      this.assetCache.set(o.modelAssetId, model)
    }
    if (this.objects.get(o.id) !== placeholder) return
    const inst = model.clone(true)
    const bb = new THREE.Box3().setFromObject(inst)
    const size = bb.getSize(new THREE.Vector3())
    inst.position.sub(new THREE.Vector3((bb.min.x + bb.max.x) / 2, bb.min.y, (bb.min.z + bb.max.z) / 2))
    const wrap = new THREE.Group()
    wrap.add(inst)
    wrap.scale.set(o.w / Math.max(1e-6, size.x), o.h / Math.max(1e-6, size.y), o.d / Math.max(1e-6, size.z))
    placeholder.clear()
    placeholder.add(wrap)
    placeholder.traverse((m) => ((m.userData.pick = o.id), ((m as THREE.Mesh).castShadow = true)))
  }

  // ------------------------------------------------------------ lighting and quality

  applyEnv(): void {
    const doc = this.doc
    if (!doc) return
    const e = doc.env
    const p = e.preset
    const t = e.time
    const day = t >= 6 && t <= 19.5
    const elev = Math.max(-0.2, Math.sin(((t - 6) / 13.5) * Math.PI))
    const az = ((t - 6) / 13.5) * Math.PI
    const b = bounds(doc) ?? { x: 0, z: 0, w: 10, d: 10 }
    const c = new THREE.Vector3(b.x + b.w / 2, 0, b.z + b.d / 2)
    const r = Math.max(b.w, b.d) + 30
    this.sun.position.set(c.x + Math.cos(az) * r, Math.max(2, elev * r), c.z - Math.sin(az) * r * 0.6)
    this.sun.target.position.copy(c)
    const warm = new THREE.Color().setHSL(0.08, 0.7, 0.5 + 0.5 * (1 - e.warmth))
    this.sun.color.set(day ? '#ffffff' : '#7c90c8').lerp(warm, e.warmth * 0.5)
    this.sun.intensity = day ? 1.2 + 1.6 * elev : 0.15
    this.hemi.intensity = day ? 0.35 + 0.45 * elev : 0.08
    this.hemi.color.set(day ? '#cfe3ff' : '#203050')
    this.ambient.intensity = day ? 0.12 : 0.05
    this.ambient.color.copy(warm)
    this.scene.background = new THREE.Color(day ? new THREE.Color('#0d1620').lerp(new THREE.Color('#87b4d8'), Math.max(0, elev) * 0.85) : '#05080d')
    const shadows = p !== 'draft'
    this.renderer.shadowMap.enabled = shadows
    this.renderer.shadowMap.type = p === 'standard' ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap
    this.sun.castShadow = shadows
    const size = p === 'photo' ? 4096 : p === 'high' ? 2048 : 1024
    if (this.sun.shadow.mapSize.x !== size) {
      this.sun.shadow.mapSize.set(size, size)
      this.sun.shadow.map?.dispose()
      this.sun.shadow.map = null as never
    }
    const sc = this.sun.shadow.camera as THREE.OrthographicCamera
    const half = Math.max(b.w, b.d) / 2 + 20
    Object.assign(sc, { left: -half, right: half, top: half, bottom: -half, near: 1, far: r * 3 })
    sc.updateProjectionMatrix()
    this.sun.shadow.bias = -0.0005
    this.renderer.setPixelRatio(p === 'draft' ? 1 : p === 'photo' ? Math.min(2, window.devicePixelRatio * 1.5) : Math.min(2, window.devicePixelRatio))
    this.renderer.toneMappingExposure = p === 'photo' ? 1.05 : 1
    if ((p === 'high' || p === 'photo') && !this.envTex) this.envTex = this.pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    this.scene.environment = p === 'high' || p === 'photo' ? this.envTex : null
    this.resize()
  }

  // ------------------------------------------------------------ cameras and modes

  private updateCameraMode(): void {
    if (this.opts.view === 'walk') {
      this.gizmo.detach()
      this.orbit.enabled = false
      const doc = this.doc!
      const f = doc.floors[this.opts.floor]
      const r = f?.rooms.find((x) => x.type === 'living') ?? f?.rooms[0]
      const y = floorElevation(doc, this.opts.floor) + 1.65
      this.persp.position.set(r ? r.x + r.w / 2 : 0, y, r ? r.z + r.d / 2 : 0)
      this.persp.fov = 70
      this.persp.updateProjectionMatrix()
      this.walk.lock()
      return
    }
    if (this.walk.isLocked) this.walk.unlock()
    this.persp.fov = 50
    this.persp.updateProjectionMatrix()
    this.orbit.object = this.camera as THREE.PerspectiveCamera
    this.gizmo.camera = this.camera
    this.orbit.enabled = true
    this.orbit.maxPolarAngle = this.opts.ortho ? Math.PI / 2 : Math.PI * 0.495
  }
  /** Fits the camera to the design. */
  frame(): void {
    const b = this.doc ? bounds(this.doc) : null
    const box3 = b ? new THREE.Box3(new THREE.Vector3(b.x, 0, b.z), new THREE.Vector3(b.x + b.w, 6, b.z + b.d)) : new THREE.Box3().setFromObject(this.content)
    if (box3.isEmpty()) box3.set(new THREE.Vector3(-5, 0, -5), new THREE.Vector3(5, 3, 5))
    const c = box3.getCenter(new THREE.Vector3())
    const s = box3.getSize(new THREE.Vector3()).length()
    this.orbit.target.copy(c)
    this.persp.position.copy(c).add(new THREE.Vector3(s * 0.55, s * 0.55, s * 0.7))
    this.ortho.position.copy(c).add(new THREE.Vector3(0, s * 2, 0.001))
    const half = s * 0.6
    const asp = this.host.clientWidth / Math.max(1, this.host.clientHeight)
    Object.assign(this.ortho, { top: half, bottom: -half, left: -half * asp, right: half * asp })
    this.ortho.updateProjectionMatrix()
    this.orbit.update()
  }
  focus(id: string): void {
    const o = this.objects.get(id) ?? this.rooms.get(id)
    if (!o) return
    const bb = new THREE.Box3().setFromObject(o)
    const c = bb.getCenter(new THREE.Vector3())
    const s = Math.max(2, bb.getSize(new THREE.Vector3()).length())
    this.orbit.target.copy(c)
    this.persp.position.copy(c).add(new THREE.Vector3(s, s, s))
  }

  private walkStep(dt: number): void {
    const speed = (this.keys.has('shift') ? 4.5 : 2) * dt
    const dir = new THREE.Vector3()
    if (this.keys.has('w') || this.keys.has('arrowup')) dir.z += 1
    if (this.keys.has('s') || this.keys.has('arrowdown')) dir.z -= 1
    if (this.keys.has('a') || this.keys.has('arrowleft')) dir.x -= 1
    if (this.keys.has('d') || this.keys.has('arrowright')) dir.x += 1
    if (!dir.lengthSq()) return
    dir.normalize()
    const fwd = new THREE.Vector3()
    this.persp.getWorldDirection(fwd)
    fwd.y = 0
    fwd.normalize()
    const right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0))
    const move = fwd.multiplyScalar(dir.z).add(right.multiplyScalar(dir.x)).multiplyScalar(speed)
    // Collision: stop at walls (raycast at chest height).
    const ray = new THREE.Raycaster(this.persp.position.clone().add(new THREE.Vector3(0, -0.5, 0)), move.clone().normalize(), 0, move.length() + 0.3)
    const hit = ray.intersectObjects(this.content.children, true).find((h) => /wall|Door|Garage/.test(h.object.parent?.name ?? '') || /wall/i.test(h.object.parent?.name ?? ''))
    if (!hit) this.persp.position.add(move)
  }

  // ------------------------------------------------------------ selection and gizmo

  private boxes: THREE.Box3Helper[] = []
  private applySelection(): void {
    for (const b of this.boxes) this.helpers.remove(b)
    this.boxes = []
    for (const id of this.opts.selection) {
      const o = this.objects.get(id) ?? this.rooms.get(id)
      if (!o) continue
      const h = new THREE.Box3Helper(new THREE.Box3().setFromObject(o), new THREE.Color('#38e1ff'))
      this.helpers.add(h)
      this.boxes.push(h)
    }
    const single = this.opts.selection.length === 1 ? this.objects.get(this.opts.selection[0]) : undefined
    const locked = single && this.doc?.objects.find((o) => o.id === this.opts.selection[0])?.locked
    if (single && !locked && this.opts.view !== 'walk') {
      this.gizmo.attach(single)
      this.gizmo.setMode(this.opts.gizmo)
      this.gizmo.showX = this.gizmo.showZ = this.opts.gizmo !== 'rotate'
      this.gizmo.showY = true
      this.gizmo.setTranslationSnap(this.opts.snap ? 0.1 : null)
      this.gizmo.setRotationSnap(this.opts.snap ? THREE.MathUtils.degToRad(15) : null)
      this.gizmo.setScaleSnap(this.opts.snap ? 0.05 : null)
    } else this.gizmo.detach()
  }

  private commitTransform(): void {
    const obj = this.gizmo.object
    const doc = this.doc
    if (!obj || !doc) return
    const id = obj.userData.id as string
    const o = doc.objects.find((x) => x.id === id)
    if (!o) return
    const y0 = o.floor >= 0 ? floorElevation(doc, o.floor) : 0
    const hanging = obj.userData.hanging
    const fh = o.floor >= 0 ? doc.floors[o.floor].height : 3
    this.ev.onTransform(id, { x: round(obj.position.x), y: round(hanging ? y0 + fh - obj.position.y : obj.position.y - y0), z: round(obj.position.z), rotY: round(obj.rotation.y, 4), w: round(o.w * obj.scale.x), d: round(o.d * obj.scale.z), h: round(o.h * obj.scale.y) })
  }

  private downAt: { x: number; y: number } | null = null
  private onDown = (e: PointerEvent) => {
    this.downAt = { x: e.clientX, y: e.clientY }
  }
  private onUp = (e: PointerEvent) => {
    if (!this.downAt || this.opts.view === 'walk') return
    const moved = Math.hypot(e.clientX - this.downAt.x, e.clientY - this.downAt.y)
    this.downAt = null
    if (moved > 4 || this.gizmo.dragging) return
    const hit = this.raycast(e.clientX, e.clientY)
    const id = hit?.object.userData.pick ?? hit?.object.userData.id ?? null
    this.ev.onPick(id, e.shiftKey || e.metaKey)
  }
  private raycast(cx: number, cy: number): THREE.Intersection | null {
    const r = this.renderer.domElement.getBoundingClientRect()
    const p = new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1)
    const ray = new THREE.Raycaster()
    ray.setFromCamera(p, this.camera)
    return ray.intersectObjects(this.content.children, true).find((h) => h.object.userData.pick || h.object.userData.id) ?? null
  }
  /** Floor-plane point (x, z) under a screen position, on the active floor. */
  groundPoint(cx: number, cy: number): { x: number; z: number } | null {
    const r = this.renderer.domElement.getBoundingClientRect()
    const p = new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1)
    const ray = new THREE.Raycaster()
    ray.setFromCamera(p, this.camera)
    const y = this.doc ? floorElevation(this.doc, this.opts.floor) : 0
    const pt = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -y), new THREE.Vector3())
    return pt ? { x: round(pt.x), z: round(pt.z) } : null
  }

  private onKey = (e: KeyboardEvent) => {
    if (this.opts.view === 'walk') this.keys.add(e.key.toLowerCase())
  }
  private onKeyUp = (e: KeyboardEvent) => this.keys.delete(e.key.toLowerCase())

  // ------------------------------------------------------------ output

  screenshot(type: 'png' | 'jpeg' = 'png', scale = 1): string {
    const help = this.helpers.visible
    this.helpers.visible = false
    this.gizmo.getHelper().visible = false
    const prev = this.renderer.getPixelRatio()
    if (scale !== 1) this.renderer.setPixelRatio(prev * scale)
    this.renderer.render(this.scene, this.camera)
    const url = this.renderer.domElement.toDataURL(type === 'png' ? 'image/png' : 'image/jpeg', 0.92)
    if (scale !== 1) this.renderer.setPixelRatio(prev)
    this.helpers.visible = help
    this.gizmo.getHelper().visible = true
    return url
  }
  thumbnail(): string {
    const c = document.createElement('canvas')
    c.width = 320
    c.height = 200
    this.screenshot('jpeg') // renders a clean frame (no helpers) into the drawing buffer
    c.getContext('2d')!.drawImage(this.renderer.domElement, 0, 0, c.width, c.height)
    return c.toDataURL('image/jpeg', 0.7)
  }

  /** Exports the visible design (helpers excluded). ids limits it to objects (individual export). */
  async export(format: 'glb' | 'gltf' | 'obj' | 'stl', ids?: string[]): Promise<Uint8Array> {
    const root = new THREE.Group()
    root.name = this.doc?.name ?? 'Design'
    const src = ids?.length ? ids.map((id) => this.objects.get(id)).filter((x): x is THREE.Object3D => !!x) : this.content.children
    for (const c of src) root.add(c.clone(true))
    root.traverse((o) => {
      if ((o as THREE.Light).isLight) o.removeFromParent()
    })
    root.updateMatrixWorld(true)
    if (format === 'obj') return new TextEncoder().encode(new OBJExporter().parse(root))
    if (format === 'stl') {
      const r = new STLExporter().parse(root, { binary: true }) as unknown as DataView
      return new Uint8Array(r.buffer)
    }
    const out = await new GLTFExporter().parseAsync(root, { binary: format === 'glb', onlyVisible: true })
    return format === 'glb' ? new Uint8Array(out as ArrayBuffer) : new TextEncoder().encode(JSON.stringify(out))
  }

  dispose(): void {
    this.disposed = true
    cancelAnimationFrame(this.raf)
    this.ro.disconnect()
    window.removeEventListener('keydown', this.onKey)
    window.removeEventListener('keyup', this.onKeyUp)
    this.renderer.domElement.removeEventListener('pointerdown', this.onDown)
    this.renderer.domElement.removeEventListener('pointerup', this.onUp)
    if (this.walk.isLocked) this.walk.unlock()
    this.gizmo.dispose()
    this.orbit.dispose()
    this.clear(this.content)
    this.renderer.dispose()
    this.renderer.domElement.remove()
  }
}

const round = (v: number, p = 3) => Math.round(v * 10 ** p) / 10 ** p

/** Parses an imported 3D model (GLB/GLTF/OBJ/STL/FBX) — data only, no scripts. */
export async function parseModel(base64: string, ext: string): Promise<THREE.Object3D> {
  const bin = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
  const e = ext.toLowerCase()
  if (e === 'glb' || e === 'gltf') {
    const gltf = await new GLTFLoader().parseAsync(e === 'glb' ? bin.buffer : new TextDecoder().decode(bin), '')
    return gltf.scene
  }
  if (e === 'obj') return new OBJLoader().parse(new TextDecoder().decode(bin))
  if (e === 'stl') {
    const geo = new STLLoader().parse(bin.buffer)
    return new THREE.Mesh(geo, material('paint-white', '#b8c4cf'))
  }
  if (e === 'fbx') return new FBXLoader().parse(bin.buffer, '')
  throw new Error(`.${ext} models are not supported.`)
}
export async function modelSize(base64: string, ext: string): Promise<{ w: number; d: number; h: number }> {
  const o = await parseModel(base64, ext)
  const s = new THREE.Box3().setFromObject(o).getSize(new THREE.Vector3())
  return { w: round(s.x || 1), d: round(s.z || 1), h: round(s.y || 1) }
}
