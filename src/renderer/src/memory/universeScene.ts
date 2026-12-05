// 3D Memory Universe renderer (plain Three.js, like the Visual engine). Nodes are one InstancedMesh
// (one draw call however many memories), halos one Points cloud, links one LineSegments; particles
// travel along real links only. Renders on demand: continuously only while something is animating,
// never while the window is hidden, and with no motion at all when reduced motion is on.
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import type { UniverseData, UniverseEdge, UniverseGroup, UniverseNode } from '@shared/memoryUniverse'
import { UNIVERSE_GROUPS } from '@shared/memoryUniverse'

export const GROUP_COLOR: Record<UniverseGroup, string> = {
  personal: '#338ced',
  preferences: '#e76624',
  projects: '#00a888',
  knowledge: '#a46ee8',
  events: '#d9b310',
  conversations: '#e05a9a'
}

/** Cluster directions: the six axes around the core, so clusters never overlap. */
const DIRS: Record<UniverseGroup, THREE.Vector3> = {
  personal: new THREE.Vector3(1, 0.15, 0),
  preferences: new THREE.Vector3(-1, 0.15, 0),
  projects: new THREE.Vector3(0, 1, 0.1),
  knowledge: new THREE.Vector3(0, -1, 0.1),
  events: new THREE.Vector3(0.1, 0, 1),
  conversations: new THREE.Vector3(-0.1, 0, -1)
}
const CLUSTER_DIST = 70

export interface SceneEvents {
  hover: (node: UniverseNode | null, x: number, y: number) => void
  select: (node: UniverseNode | null) => void
}

function glowTexture(): THREE.Texture {
  const c = document.createElement('canvas')
  c.width = c.height = 64
  const g = c.getContext('2d')!
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32)
  grd.addColorStop(0, 'rgba(255,255,255,1)')
  grd.addColorStop(0.25, 'rgba(255,255,255,0.45)')
  grd.addColorStop(1, 'rgba(255,255,255,0)')
  g.fillStyle = grd
  g.fillRect(0, 0, 64, 64)
  return new THREE.CanvasTexture(c)
}

/** Deterministic pseudo-random in [0,1) from a string (stable layout between visits). */
function hash(s: string, salt = 0): number {
  let h = 2166136261 ^ salt
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return ((h >>> 0) % 100000) / 100000
}

export class UniverseScene {
  readonly renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera: THREE.PerspectiveCamera
  private controls: OrbitControls
  private nodes: UniverseNode[] = []
  private edges: UniverseEdge[] = []
  private index = new Map<string, number>()
  private pos: THREE.Vector3[] = []
  private base: number[] = []
  private mesh: THREE.InstancedMesh | null = null
  private halos: THREE.Points | null = null
  private lines: THREE.LineSegments | null = null
  private focusLines: THREE.LineSegments | null = null
  private particles: THREE.Points | null = null
  private particleEdges: { a: number; b: number; phase: number; speed: number }[] = []
  private core: THREE.Group
  private glow = glowTexture()
  private raf = 0
  private clock = new THREE.Clock()
  private dirty = true
  private visible = new Set<UniverseGroup>(UNIVERSE_GROUPS)
  private highlighted = new Set<number>()
  private selected: number | null = null
  private hovered: number | null = null
  private recent: number[] = []
  private fly: { from: THREE.Vector3; to: THREE.Vector3; tFrom: THREE.Vector3; tTo: THREE.Vector3; t: number } | null = null
  private ray = new THREE.Raycaster()
  private disposed = false

  constructor(
    private host: HTMLElement,
    private ev: SceneEvents,
    private opts: { reducedMotion: boolean }
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    this.renderer.setClearColor(0x000000, 0) // transparent: the HUD (and Transparent Mode) shows behind
    host.appendChild(this.renderer.domElement)
    this.camera = new THREE.PerspectiveCamera(55, 1, 0.5, 4000)
    this.camera.position.set(0, 60, 260)
    this.controls = new OrbitControls(this.camera, this.renderer.domElement)
    this.controls.enableDamping = !opts.reducedMotion
    this.controls.dampingFactor = 0.08
    this.controls.screenSpacePanning = true
    this.controls.minDistance = 20
    this.controls.maxDistance = 900
    this.controls.autoRotate = !opts.reducedMotion
    this.controls.autoRotateSpeed = 0.25
    this.controls.addEventListener('change', () => (this.dirty = true))
    this.controls.addEventListener('start', () => (this.controls.autoRotate = false))
    this.core = this.makeCore()
    this.scene.add(this.core)
    this.scene.fog = new THREE.FogExp2(0x02060a, 0.0016)
    const el = this.renderer.domElement
    el.addEventListener('pointermove', this.onMove)
    el.addEventListener('pointerleave', () => this.setHover(null, 0, 0))
    el.addEventListener('click', this.onClick)
    new ResizeObserver(() => this.resize()).observe(host)
    document.addEventListener('visibilitychange', this.onVisibility)
    this.resize()
    this.loop()
  }

  private makeCore(): THREE.Group {
    const g = new THREE.Group()
    const accent = new THREE.Color(getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#3fe6ff')
    const ball = new THREE.Mesh(new THREE.IcosahedronGeometry(7, 3), new THREE.MeshBasicMaterial({ color: accent, transparent: true, opacity: 0.9 }))
    const wire = new THREE.Mesh(new THREE.IcosahedronGeometry(11, 1), new THREE.MeshBasicMaterial({ color: accent, wireframe: true, transparent: true, opacity: 0.25 }))
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glow, color: accent, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false }))
    halo.scale.setScalar(40)
    g.add(ball, wire, halo)
    g.userData = { wire, halo }
    return g
  }

  /** Lay out and draw the graph. Positions are deterministic from record ids. */
  setData(data: UniverseData): void {
    this.clearGraph()
    this.nodes = data.nodes
    this.edges = data.edges
    this.index = new Map(this.nodes.map((n, i) => [n.id, i]))
    const byGroup = new Map<UniverseGroup, number[]>()
    this.nodes.forEach((n, i) => byGroup.set(n.group, [...(byGroup.get(n.group) ?? []), i]))
    this.pos = new Array(this.nodes.length)
    for (const [g, list] of byGroup) {
      const center = DIRS[g].clone().normalize().multiplyScalar(CLUSTER_DIST)
      // More important / project hubs closer to the cluster centre; spread on a Fibonacci sphere.
      const sorted = [...list].sort((a, b) => this.weight(this.nodes[b]) - this.weight(this.nodes[a]))
      const R = 10 + Math.sqrt(sorted.length) * 5.5
      sorted.forEach((idx, k) => {
        const n = this.nodes[idx]
        const t = (k + 0.5) / sorted.length
        const phi = Math.acos(1 - 2 * hash(n.id, 1))
        const theta = Math.PI * (1 + Math.sqrt(5)) * k
        const r = R * (0.35 + 0.65 * Math.sqrt(t)) * (0.85 + 0.3 * hash(n.id, 2))
        this.pos[idx] = new THREE.Vector3(Math.sin(phi) * Math.cos(theta), Math.cos(phi), Math.sin(phi) * Math.sin(theta)).multiplyScalar(r).add(center)
      })
    }
    // Project memories gather near their project hub (a real assignment), not at random.
    this.nodes.forEach((n, i) => {
      if (n.kind !== 'memory' || !n.projectId || n.group !== 'projects') return
      const hub = this.index.get(`project:${n.projectId}`)
      if (hub !== undefined) this.pos[i].lerp(this.pos[hub], 0.55)
    })
    this.base = this.nodes.map((n) => (n.kind === 'project' ? 2.4 : n.kind === 'conversation' ? 1.6 : 0.8 + n.importance * 0.3))
    const day = 48 * 3600_000
    this.recent = this.nodes.map((n, i) => ({ n, i })).filter(({ n }) => Date.now() - Date.parse(n.lastUsedAt ?? n.createdAt) < day).map(({ i }) => i)

    const geo = new THREE.IcosahedronGeometry(1, 2)
    const mat = new THREE.MeshBasicMaterial({ color: 0xffffff })
    this.mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, this.nodes.length))
    this.mesh.count = this.nodes.length
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    this.scene.add(this.mesh)

    const hp = new Float32Array(this.nodes.length * 3)
    const hc = new Float32Array(this.nodes.length * 3)
    this.nodes.forEach((n, i) => {
      this.pos[i].toArray(hp, i * 3)
      new THREE.Color(GROUP_COLOR[n.group]).toArray(hc, i * 3)
    })
    const hg = new THREE.BufferGeometry()
    hg.setAttribute('position', new THREE.BufferAttribute(hp, 3))
    hg.setAttribute('color', new THREE.BufferAttribute(hc, 3))
    this.halos = new THREE.Points(hg, new THREE.PointsMaterial({ size: 6, map: this.glow, vertexColors: true, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true }))
    this.scene.add(this.halos)

    this.rebuildLines()
    this.buildParticles()
    this.applyInstances()
    this.recenter(false)
  }

  private weight(n: UniverseNode): number {
    return (n.kind === 'project' ? 10 : 0) + n.importance + Math.min(3, n.useCount / 5)
  }

  private edgeColor(e: UniverseEdge, a: number): THREE.Color {
    if (e.kind === 'conflict') return new THREE.Color('#ff4d5e')
    if (e.kind === 'replaced') return new THREE.Color('#6b7c88')
    if (e.kind === 'similar') return new THREE.Color('#3fe6ff')
    return new THREE.Color(GROUP_COLOR[this.nodes[a].group])
  }

  private shown(i: number): boolean {
    return this.visible.has(this.nodes[i].group)
  }

  private rebuildLines(): void {
    for (const l of [this.lines, this.focusLines]) if (l) (this.scene.remove(l), l.geometry.dispose())
    const p: number[] = []
    const c: number[] = []
    const fp: number[] = []
    const fc: number[] = []
    for (const e of this.edges) {
      const a = this.index.get(e.source)
      const b = this.index.get(e.target)
      if (a === undefined || b === undefined || !this.shown(a) || !this.shown(b)) continue
      const col = this.edgeColor(e, a)
      const focus = this.selected !== null && (a === this.selected || b === this.selected)
      ;(focus ? fp : p).push(...this.pos[a].toArray(), ...this.pos[b].toArray())
      ;(focus ? fc : c).push(...col.toArray(), ...col.toArray())
    }
    const mk = (pp: number[], cc: number[], opacity: number) => {
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.Float32BufferAttribute(pp, 3))
      g.setAttribute('color', new THREE.Float32BufferAttribute(cc, 3))
      const l = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false }))
      this.scene.add(l)
      return l
    }
    this.lines = mk(p, c, this.selected !== null || this.highlighted.size ? 0.07 : 0.18)
    this.focusLines = mk(fp, fc, 0.95)
    this.dirty = true
  }

  private buildParticles(): void {
    if (this.particles) (this.scene.remove(this.particles), this.particles.geometry.dispose())
    this.particles = null
    if (this.opts.reducedMotion || !this.edges.length) return
    const pool = this.edges.map((e) => [this.index.get(e.source), this.index.get(e.target)] as const).filter((x): x is readonly [number, number] => x[0] !== undefined && x[1] !== undefined)
    const n = Math.min(500, pool.length * 2)
    this.particleEdges = Array.from({ length: n }, (_, k) => {
      const [a, b] = pool[k % pool.length]
      return { a, b, phase: hash(String(k), 7), speed: 0.08 + hash(String(k), 9) * 0.12 }
    })
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3))
    this.particles = new THREE.Points(g, new THREE.PointsMaterial({ size: 2.2, map: this.glow, color: 0xbff6ff, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }))
    this.scene.add(this.particles)
  }

  private applyInstances(time = 0): void {
    if (!this.mesh) return
    const m = new THREE.Matrix4()
    const col = new THREE.Color()
    const dim = this.highlighted.size > 0 || this.selected !== null
    const recent = new Set(this.recent)
    for (let i = 0; i < this.nodes.length; i++) {
      const show = this.shown(i)
      const lit = this.highlighted.has(i) || i === this.selected || i === this.hovered
      let s = show ? this.base[i] * (lit ? 1.6 : 1) : 0
      if (show && recent.has(i) && !this.opts.reducedMotion) s *= 1 + 0.25 * Math.sin(time * 3 + i)
      m.makeScale(s, s, s).setPosition(this.pos[i])
      this.mesh.setMatrixAt(i, m)
      col.set(GROUP_COLOR[this.nodes[i].group])
      if (this.nodes[i].status === 'pending') col.lerp(new THREE.Color('#ffffff'), 0.35)
      if (dim && !lit) col.multiplyScalar(0.25)
      if (lit) col.lerp(new THREE.Color('#ffffff'), 0.35)
      this.mesh.setColorAt(i, col)
    }
    this.mesh.instanceMatrix.needsUpdate = true
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true
    if (this.halos) {
      const sizes = this.halos.geometry.getAttribute('position') as THREE.BufferAttribute
      for (let i = 0; i < this.nodes.length; i++) {
        const p = this.shown(i) ? this.pos[i] : new THREE.Vector3(0, 99999, 0)
        sizes.setXYZ(i, p.x, p.y, p.z)
      }
      sizes.needsUpdate = true
    }
    this.dirty = true
  }

  setVisibleGroups(groups: Set<UniverseGroup>): void {
    this.visible = new Set(groups)
    this.rebuildLines()
    this.applyInstances()
  }

  /** Highlight search matches and fly to them (ids of real records from the memory backend). */
  highlight(ids: string[], flyTo = true): void {
    this.highlighted = new Set(ids.map((id) => this.index.get(id)).filter((x): x is number => x !== undefined))
    this.rebuildLines()
    this.applyInstances()
    if (flyTo && this.highlighted.size) {
      const c = new THREE.Vector3()
      for (const i of this.highlighted) c.add(this.pos[i])
      c.divideScalar(this.highlighted.size)
      let spread = 0
      for (const i of this.highlighted) spread = Math.max(spread, this.pos[i].distanceTo(c))
      this.flyTo(c, Math.max(140, spread * 3.2))
    }
  }

  select(id: string | null, fly = true): void {
    const i = id ? this.index.get(id) : undefined
    this.selected = i ?? null
    this.rebuildLines()
    this.applyInstances()
    if (fly && i !== undefined) this.flyTo(this.pos[i], 90)
  }

  recenter(animate = true): void {
    this.controls.autoRotate = !this.opts.reducedMotion
    const extent = this.pos.reduce((m, p) => Math.max(m, p.length()), 120)
    const to = new THREE.Vector3(0, extent * 0.35, extent * 2.1)
    if (animate && !this.opts.reducedMotion) this.fly = { from: this.camera.position.clone(), to, tFrom: this.controls.target.clone(), tTo: new THREE.Vector3(), t: 0 }
    else {
      this.camera.position.copy(to)
      this.controls.target.set(0, 0, 0)
      this.controls.update()
    }
    this.dirty = true
  }

  zoom(factor: number): void {
    const dir = this.camera.position.clone().sub(this.controls.target)
    dir.multiplyScalar(factor)
    this.camera.position.copy(this.controls.target).add(dir)
    this.controls.update()
    this.dirty = true
  }

  private flyTo(target: THREE.Vector3, dist: number): void {
    this.controls.autoRotate = false
    const dir = this.camera.position.clone().sub(this.controls.target).normalize()
    const to = target.clone().add(dir.multiplyScalar(dist))
    if (this.opts.reducedMotion) {
      this.camera.position.copy(to)
      this.controls.target.copy(target)
      this.controls.update()
      this.dirty = true
      return
    }
    this.fly = { from: this.camera.position.clone(), to, tFrom: this.controls.target.clone(), tTo: target.clone(), t: 0 }
  }

  private pick(e: PointerEvent | MouseEvent): number | null {
    if (!this.mesh) return null
    const r = this.renderer.domElement.getBoundingClientRect()
    this.ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), this.camera)
    const hits = this.ray.intersectObject(this.mesh)
    const hit = hits.find((h) => h.instanceId !== undefined && this.shown(h.instanceId))
    return hit?.instanceId ?? null
  }

  private lastMove = 0
  private onMove = (e: PointerEvent) => {
    const now = performance.now()
    if (now - this.lastMove < 40) return
    this.lastMove = now
    const i = this.pick(e)
    this.setHover(i, e.clientX, e.clientY)
  }

  private setHover(i: number | null, x: number, y: number): void {
    if (i !== this.hovered) {
      this.hovered = i
      this.applyInstances(this.clock.elapsedTime)
      this.renderer.domElement.style.cursor = i === null ? 'grab' : 'pointer'
    }
    this.ev.hover(i === null ? null : this.nodes[i], x, y)
  }

  private onClick = (e: MouseEvent) => {
    const i = this.pick(e)
    this.ev.select(i === null ? null : this.nodes[i])
  }

  private onVisibility = () => {
    if (document.hidden) cancelAnimationFrame(this.raf)
    else this.loop()
  }

  private resize(): void {
    const w = this.host.clientWidth || 1
    const h = this.host.clientHeight || 1
    this.renderer.setSize(w, h, false)
    this.renderer.domElement.style.width = '100%'
    this.renderer.domElement.style.height = '100%'
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
    this.dirty = true
  }

  private loop = () => {
    if (this.disposed) return
    cancelAnimationFrame(this.raf)
    this.raf = requestAnimationFrame(this.loop)
    const dt = this.clock.getDelta()
    const t = this.clock.elapsedTime
    const animating = !this.opts.reducedMotion
    if (this.fly) {
      this.fly.t = Math.min(1, this.fly.t + dt / 0.9)
      const k = 1 - Math.pow(1 - this.fly.t, 3)
      this.camera.position.lerpVectors(this.fly.from, this.fly.to, k)
      this.controls.target.lerpVectors(this.fly.tFrom, this.fly.tTo, k)
      if (this.fly.t >= 1) this.fly = null
      this.dirty = true
    }
    const changed = this.controls.update()
    if (animating) {
      const { wire, halo } = this.core.userData as { wire: THREE.Mesh; halo: THREE.Sprite }
      wire.rotation.y += dt * 0.25
      wire.rotation.x += dt * 0.1
      halo.scale.setScalar(40 + Math.sin(t * 1.6) * 4)
      if (this.particles) {
        const a = this.particles.geometry.getAttribute('position') as THREE.BufferAttribute
        const v = new THREE.Vector3()
        this.particleEdges.forEach((p, k) => {
          if (!this.shown(p.a) || !this.shown(p.b)) return a.setXYZ(k, 0, 99999, 0)
          const f = (p.phase + t * p.speed) % 1
          v.lerpVectors(this.pos[p.a], this.pos[p.b], f)
          a.setXYZ(k, v.x, v.y, v.z)
        })
        a.needsUpdate = true
      }
      if (this.recent.length) this.applyInstances(t)
      this.dirty = true
    }
    if (this.dirty || changed) {
      this.renderer.render(this.scene, this.camera)
      this.dirty = false
    }
  }

  private clearGraph(): void {
    for (const o of [this.mesh, this.halos, this.lines, this.focusLines, this.particles]) {
      if (!o) continue
      this.scene.remove(o)
      o.geometry.dispose()
    }
    this.mesh = this.halos = this.particles = null
    this.lines = this.focusLines = null
  }

  dispose(): void {
    this.disposed = true
    cancelAnimationFrame(this.raf)
    document.removeEventListener('visibilitychange', this.onVisibility)
    this.clearGraph()
    this.controls.dispose()
    this.renderer.dispose()
    this.renderer.domElement.remove()
  }
}

/** Whether WebGL can be used here (else the list view is shown). */
export function webglAvailable(): boolean {
  try {
    const c = document.createElement('canvas')
    return !!(c.getContext('webgl2') || c.getContext('webgl'))
  } catch {
    return false
  }
}
