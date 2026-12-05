// ThreeStage: one Three.js renderer, camera, orbit controls and label layer, shared by every 3D model.
// Models plug in through the Model3D interface. The loop renders only while something moves (animation
// playing, camera moving) and stops when the window is hidden; everything is disposed on close.
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { CSS2DObject, CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js'
import type { VisualState } from '@shared/visual/doc'

export interface Model3D {
  root: THREE.Object3D
  /** Component id → the objects that make it up (picking, highlighting, visibility). */
  parts: Map<string, THREE.Object3D[]>
  /** Component id → where its label sits (and where the camera focuses). */
  anchors: Map<string, THREE.Vector3>
  /** Typical size of the scene (camera presets scale with it). */
  radius: number
  /** Default polar angle of the "front" view, in degrees from the top (e.g. a disk's inclination). */
  frontPolar?: number
  update(t: number, dt: number, state: VisualState): void
  /** Called before the main pass (e.g. lensing of the sky into a render target). */
  prerender?(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera): void
  onParams?(params: Record<string, number>, prev: Record<string, number>, state: VisualState): void
  restart?(): void
  /** Live readouts (numerical simulations). */
  live?(state: VisualState): { label: string; value: string }[]
  dispose?(): void
}

export function webglAvailable(): boolean {
  try {
    const c = document.createElement('canvas')
    return !!(c.getContext('webgl2') || c.getContext('webgl'))
  } catch {
    return false
  }
}

const ease = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2)

export class ThreeStage {
  readonly renderer: THREE.WebGLRenderer
  readonly labels: CSS2DRenderer
  readonly scene = new THREE.Scene()
  readonly camera = new THREE.PerspectiveCamera(45, 1, 0.01, 5000)
  readonly controls: OrbitControls
  private model: Model3D | null = null
  private labelObjs = new Map<string, CSS2DObject>()
  private raf = 0
  private last = 0
  private t = 0
  private state: VisualState | null = null
  private tween: { from: { pos: THREE.Vector3; target: THREE.Vector3 }; to: { pos: THREE.Vector3; target: THREE.Vector3 }; start: number; ms: number } | null = null
  private dirty = true
  private ro: ResizeObserver
  private visible = true
  /** Frame times (ms) for the performance check. */
  readonly stats = { frames: 0, totalMs: 0, worstMs: 0 }
  onPick: (id: string | null) => void = () => undefined

  constructor(private host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' })
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio))
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.shadowMap.enabled = true
    host.appendChild(this.renderer.domElement)
    this.labels = new CSS2DRenderer()
    Object.assign(this.labels.domElement.style, { position: 'absolute', inset: '0', pointerEvents: 'none' })
    host.appendChild(this.labels.domElement)
    this.controls = new OrbitControls(this.camera, this.renderer.domElement)
    this.controls.enableDamping = true
    this.controls.addEventListener('change', () => (this.dirty = true))
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.25))
    this.ro = new ResizeObserver(() => this.resize())
    this.ro.observe(host)
    this.resize()
    // Click (not drag) picks a component.
    let down: { x: number; y: number } | null = null
    this.renderer.domElement.addEventListener('pointerdown', (e) => (down = { x: e.clientX, y: e.clientY }))
    this.renderer.domElement.addEventListener('pointerup', (e) => {
      if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 5) this.onPick(this.pick(e.clientX, e.clientY))
      down = null
    })
    document.addEventListener('visibilitychange', this.onVisibility)
    this.loop(performance.now())
  }

  private onVisibility = () => {
    this.visible = !document.hidden
    if (this.visible) {
      this.last = performance.now()
      this.dirty = true
    }
  }

  resize(): void {
    const w = Math.max(1, this.host.clientWidth)
    const h = Math.max(1, this.host.clientHeight)
    this.renderer.setSize(w, h)
    this.labels.setSize(w, h)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
    this.dirty = true
  }

  setModel(m: Model3D, state: VisualState, names: Map<string, string> = new Map()): void {
    this.clearModel()
    this.model = m
    this.state = state
    this.scene.add(m.root)
    for (const [id, pos] of m.anchors) {
      const el = document.createElement('button')
      el.className = 'vlabel'
      el.textContent = names.get(id) ?? id
      el.dataset.id = id
      el.style.pointerEvents = 'auto'
      el.addEventListener('click', (e) => (e.stopPropagation(), this.onPick(id)))
      const o = new CSS2DObject(el)
      o.position.copy(pos)
      this.scene.add(o)
      this.labelObjs.set(id, o)
    }
    this.controls.maxDistance = m.radius * 30
    this.controls.minDistance = m.radius * 0.05
    this.cameraAction('front', true)
    this.dirty = true
  }

  setLabelText(id: string, text: string): void {
    const o = this.labelObjs.get(id)
    if (o) (o.element as HTMLElement).textContent = text
  }

  private clearModel(): void {
    if (!this.model) return
    for (const o of this.labelObjs.values()) {
      o.element.remove()
      this.scene.remove(o)
    }
    this.labelObjs.clear()
    this.scene.remove(this.model.root)
    this.model.dispose?.()
    disposeTree(this.model.root)
    this.model = null
  }

  /** Apply the shared state: visibility, highlight, selection, labels, camera and time requests. */
  sync(state: VisualState, prev: VisualState | null): void {
    const m = this.model
    if (!m) return
    this.state = state
    for (const [id, objs] of m.parts) {
      const hidden = state.hidden.includes(id)
      const lit = state.highlighted.includes(id) || state.selected === id
      for (const o of objs) {
        o.visible = !hidden
        highlight(o, lit)
      }
      const label = this.labelObjs.get(id)
      if (label) {
        label.visible = state.labels && !hidden
        label.element.classList.toggle('is-selected', state.selected === id)
        label.element.classList.toggle('is-lit', lit)
      }
    }
    if (prev && JSON.stringify(prev.params) !== JSON.stringify(state.params)) m.onParams?.(state.params, prev.params, state)
    if (state.camera && state.camera.nonce !== prev?.camera?.nonce) this.cameraAction(state.camera.action)
    if (state.seek && state.seek.nonce !== prev?.seek?.nonce) this.t = state.seek.t
    this.dirty = true
  }

  restartTime(): void {
    this.t = 0
    this.model?.restart?.()
    this.dirty = true
  }

  get time(): number {
    return this.t
  }

  live(): { label: string; value: string }[] {
    return this.model && this.state ? (this.model.live?.(this.state) ?? []) : []
  }

  cameraAction(action: NonNullable<VisualState['camera']>['action'], instant = false): void {
    const m = this.model
    if (!m) return
    const R = m.radius
    const target = this.controls.target.clone()
    const offset = this.camera.position.clone().sub(target)
    const sph = new THREE.Spherical().setFromVector3(offset.lengthSq() ? offset : new THREE.Vector3(0, 0, R * 3))
    let nextTarget = target
    const deg = THREE.MathUtils.degToRad
    switch (action) {
      case 'reset':
      case 'front':
        nextTarget = new THREE.Vector3()
        sph.set(R * 3, deg(m.frontPolar ?? 70), deg(20))
        break
      case 'top':
        nextTarget = new THREE.Vector3()
        sph.set(R * 3, 0.0001, 0)
        break
      case 'side':
        nextTarget = new THREE.Vector3()
        sph.set(R * 3, deg(90), deg(90))
        break
      case 'close':
        sph.radius = R * 1.2
        break
      case 'wide':
        nextTarget = new THREE.Vector3()
        sph.radius = R * 6
        break
      case 'zoom-in':
        sph.radius *= 0.65
        break
      case 'zoom-out':
        sph.radius *= 1.5
        break
      case 'rotate-left':
        sph.theta -= deg(35)
        break
      case 'rotate-right':
        sph.theta += deg(35)
        break
      case 'rotate-up':
        sph.phi = Math.max(0.05, sph.phi - deg(20))
        break
      case 'rotate-down':
        sph.phi = Math.min(Math.PI - 0.05, sph.phi + deg(20))
        break
      case 'focus': {
        const id = this.state?.selected
        const a = id ? m.anchors.get(id) : null
        if (a) {
          nextTarget = a.clone()
          sph.radius = Math.max(R * 0.4, a.length() * 0.8 + R * 0.6)
        }
        break
      }
    }
    sph.radius = THREE.MathUtils.clamp(sph.radius, this.controls.minDistance, this.controls.maxDistance)
    const pos = new THREE.Vector3().setFromSpherical(sph).add(nextTarget)
    if (instant) {
      this.camera.position.copy(pos)
      this.controls.target.copy(nextTarget)
      this.controls.update()
    } else this.tween = { from: { pos: this.camera.position.clone(), target: this.controls.target.clone() }, to: { pos, target: nextTarget }, start: performance.now(), ms: 900 }
    this.dirty = true
  }

  private pick(x: number, y: number): string | null {
    const m = this.model
    if (!m) return null
    const r = this.renderer.domElement.getBoundingClientRect()
    const ray = new THREE.Raycaster()
    ray.params.Points = { threshold: m.radius * 0.03 }
    ray.params.Line = { threshold: m.radius * 0.02 }
    ray.setFromCamera(new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1), this.camera)
    let best: { id: string; d: number } | null = null
    for (const [id, objs] of m.parts) {
      if (this.state?.hidden.includes(id)) continue
      for (const o of objs) {
        if (o.userData.noPick) continue
        const hit = ray.intersectObject(o, true)[0]
        if (hit && (!best || hit.distance < best.d)) best = { id, d: hit.distance }
      }
    }
    return best?.id ?? null
  }

  private loop = (now: number) => {
    this.raf = requestAnimationFrame(this.loop)
    if (!this.visible || !this.model || !this.state) return
    const dt = Math.min(0.1, (now - this.last) / 1000)
    this.last = now
    const playing = this.state.playing
    if (playing) this.t += dt * this.state.speed
    if (this.tween) {
      const k = Math.min(1, (now - this.tween.start) / this.tween.ms)
      const e = ease(k)
      this.camera.position.lerpVectors(this.tween.from.pos, this.tween.to.pos, e)
      this.controls.target.lerpVectors(this.tween.from.target, this.tween.to.target, e)
      if (k >= 1) this.tween = null
      this.dirty = true
    }
    const moving = this.controls.update()
    if (!playing && !this.dirty && !moving) return // nothing changed: no GPU work
    const t0 = performance.now()
    this.model.update(this.t, playing ? dt * this.state.speed : 0, this.state)
    for (const [id, o] of this.labelObjs) {
      const a = this.model.anchors.get(id)
      if (a) o.position.copy(a)
    }
    this.model.prerender?.(this.renderer, this.camera)
    this.renderer.setRenderTarget(null)
    this.renderer.render(this.scene, this.camera)
    this.labels.render(this.scene, this.camera)
    const ms = performance.now() - t0
    this.stats.frames++
    this.stats.totalMs += ms
    this.stats.worstMs = Math.max(this.stats.worstMs, ms)
    this.dirty = false
  }

  dispose(): void {
    cancelAnimationFrame(this.raf)
    document.removeEventListener('visibilitychange', this.onVisibility)
    this.ro.disconnect()
    this.clearModel()
    this.controls.dispose()
    this.renderer.dispose()
    this.renderer.forceContextLoss()
    this.renderer.domElement.remove()
    this.labels.domElement.remove()
  }
}

/** Free GPU memory: geometries, materials and textures in a subtree. */
export function disposeTree(o: THREE.Object3D): void {
  o.traverse((x) => {
    const m = x as THREE.Mesh
    m.geometry?.dispose()
    const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : []
    for (const mat of mats) {
      for (const v of Object.values(mat)) if (v instanceof THREE.Texture) v.dispose()
      mat.dispose()
    }
  })
}

const ACCENT = new THREE.Color('#3fe6ff')

/** Highlight without replacing materials: brighten emissive / colour, remembering the original. */
export function highlight(o: THREE.Object3D, on: boolean): void {
  o.traverse((x) => {
    const mats = (x as THREE.Mesh).material
    for (const mat of (Array.isArray(mats) ? mats : mats ? [mats] : []) as (THREE.Material & { color?: THREE.Color; emissive?: THREE.Color; opacity: number })[]) {
      const u = mat.userData
      if (u.baseColor === undefined && mat.color) u.baseColor = mat.color.getHex()
      if (u.baseEmissive === undefined && mat.emissive) u.baseEmissive = mat.emissive.getHex()
      if (u.baseOpacity === undefined) u.baseOpacity = mat.opacity
      if (mat.emissive && !u.keepColor) mat.emissive.setHex(on ? ACCENT.getHex() : u.baseEmissive).multiplyScalar(on ? 0.45 : 1)
      else if (mat.color && !u.keepColor) mat.color.setHex(on ? ACCENT.getHex() : u.baseColor)
      mat.opacity = on ? Math.min(1, u.baseOpacity * 1.8 + 0.15) : u.baseOpacity
    }
  })
}
