// NEXUS Knowledge Universe renderer (plain Three.js, same approach as the Memory Universe): nodes are one
// InstancedMesh, halos one Points cloud, relationships two LineSegments (from your records: solid;
// AI-inferred: dashed). 3D lays each node type out as a cluster around the centre; 2D flattens the same
// clusters onto a plane with a top-down camera. Relationships pull connected nodes together (a few
// deterministic relaxation steps, so the layout is stable between visits). Renders on demand; no motion
// at all with reduced motion; nothing while the window is hidden. Nodes can be added incrementally
// (expanding a node loads its neighbours next to it).
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import type { GraphSlice, KEdge, KNode } from '@shared/knowledge'
import { NODE_TYPES } from '@shared/knowledge'

export const TYPE_COLOR: Record<string, string> = {
  person: '#4fc3ff',
  organization: '#8fb0ff',
  project: '#3fe6c8',
  memory: '#b49cff',
  conversation: '#d8f6ff',
  document: '#9ad0ff',
  event: '#ffb86b',
  decision: '#ff9f6b',
  goal: '#7dffa8',
  task: '#5fe0a0',
  concept: '#c9a7ff',
  technology: '#6be4ff',
  location: '#ffc38f',
  research: '#a0e7ff',
  financial: '#f5d76e',
  software: '#59b8ff',
  video: '#ff9ec7',
  note: '#e0c6ff',
  custom: '#9fb3c8'
}
export const typeColor = (t: string): string => TYPE_COLOR[t] ?? '#9fb3c8'

export type ViewMode = '3d' | '2d'
export interface KSceneEvents {
  hover: (node: KNode | null, x: number, y: number) => void
  select: (node: KNode | null) => void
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
function hash(s: string, salt = 0): number {
  let h = 2166136261 ^ salt
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return ((h >>> 0) % 100000) / 100000
}

export class KnowledgeScene {
  readonly renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera: THREE.PerspectiveCamera
  private controls: OrbitControls
  private nodes: KNode[] = []
  private edges: KEdge[] = []
  private index = new Map<number, number>()
  private pos: THREE.Vector3[] = []
  private target: THREE.Vector3[] = []
  private mesh: THREE.InstancedMesh | null = null
  private halos: THREE.Points | null = null
  private solid: THREE.LineSegments | null = null
  private dashed: THREE.LineSegments | null = null
  private focus: THREE.LineSegments | null = null
  private glow = glowTexture()
  private raf = 0
  private clock = new THREE.Clock()
  private dirty = true
  private moving = 0
  private mode: ViewMode = '3d'
  private visible: Set<string> = new Set(NODE_TYPES)
  private highlighted = new Set<number>()
  private neighbors = new Set<number>()
  private selected: number | null = null
  private hovered: number | null = null
  private ray = new THREE.Raycaster()
  private labelEls = new Map<number, HTMLDivElement>()
  private labelOrder: number[] = []
  private disposed = false
  private fly: { from: THREE.Vector3; to: THREE.Vector3; tFrom: THREE.Vector3; tTo: THREE.Vector3; t: number } | null = null

  constructor(
    private host: HTMLElement,
    private labels: HTMLElement,
    private ev: KSceneEvents,
    private opts: { reducedMotion: boolean }
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    this.renderer.setClearColor(0x000000, 0)
    host.appendChild(this.renderer.domElement)
    this.camera = new THREE.PerspectiveCamera(55, 1, 0.5, 5000)
    this.camera.position.set(0, 80, 380)
    this.controls = new OrbitControls(this.camera, this.renderer.domElement)
    this.controls.enableDamping = !opts.reducedMotion
    this.controls.dampingFactor = 0.08
    this.controls.screenSpacePanning = true
    this.controls.minDistance = 20
    this.controls.maxDistance = 1400
    this.controls.autoRotate = !opts.reducedMotion
    this.controls.autoRotateSpeed = 0.2
    this.controls.addEventListener('change', () => (this.dirty = true))
    this.controls.addEventListener('start', () => (this.controls.autoRotate = false))
    this.scene.fog = new THREE.FogExp2(0x020814, 0.0012)
    const el = this.renderer.domElement
    el.addEventListener('pointermove', this.onMove)
    el.addEventListener('pointerleave', () => this.setHover(null, 0, 0))
    el.addEventListener('click', this.onClick)
    new ResizeObserver(() => this.resize()).observe(host)
    document.addEventListener('visibilitychange', this.onVisibility)
    this.resize()
    this.loop()
  }

  // ---------------------------------------------------------------- layout
  private clusterCenter(type: string): THREE.Vector3 {
    const k = Math.max(0, NODE_TYPES.indexOf(type as (typeof NODE_TYPES)[number]))
    const n = NODE_TYPES.length
    if (this.mode === '2d') {
      const a = (k / n) * Math.PI * 2
      return new THREE.Vector3(Math.cos(a) * 190, Math.sin(a) * 150, 0)
    }
    const y = 1 - ((k + 0.5) / n) * 2
    const r = Math.sqrt(1 - y * y)
    const th = Math.PI * (1 + Math.sqrt(5)) * k
    return new THREE.Vector3(Math.cos(th) * r, y * 0.8, Math.sin(th) * r).multiplyScalar(150)
  }

  /** Positions for every node in the current mode; nodes already placed keep theirs unless `relayout`. */
  private layout(relayout: boolean, prev: Map<number, THREE.Vector3>): THREE.Vector3[] {
    const byType = new Map<string, number[]>()
    this.nodes.forEach((n, i) => byType.set(n.type, [...(byType.get(n.type) ?? []), i]))
    const out: THREE.Vector3[] = new Array(this.nodes.length)
    const fresh: number[] = []
    for (const [type, list] of byType) {
      const c = this.clusterCenter(type)
      const sorted = [...list].sort((a, b) => this.weight(b) - this.weight(a))
      const R = 8 + Math.sqrt(sorted.length) * 6
      sorted.forEach((idx, k) => {
        const n = this.nodes[idx]
        const old = prev.get(n.id)
        if (old && !relayout) return void (out[idx] = old.clone())
        fresh.push(idx)
        const t = (k + 0.5) / sorted.length
        const th = Math.PI * (3 - Math.sqrt(5)) * k
        const r = R * Math.sqrt(t) * (0.85 + 0.3 * hash(n.key, 2))
        out[idx] =
          this.mode === '2d'
            ? new THREE.Vector3(Math.cos(th) * r, Math.sin(th) * r, 0).add(c)
            : (() => {
                const phi = Math.acos(1 - 2 * hash(n.key, 1))
                return new THREE.Vector3(Math.sin(phi) * Math.cos(th), Math.cos(phi), Math.sin(phi) * Math.sin(th)).multiplyScalar(r).add(c)
              })()
      })
    }
    // A new node joining an existing graph (expansion) starts next to something it is connected to.
    if (!relayout && prev.size) {
      for (const i of fresh) {
        const id = this.nodes[i].id
        const e = this.edges.find((x) => (x.src === id && prev.has(x.dst)) || (x.dst === id && prev.has(x.src)))
        if (!e) continue
        const anchor = prev.get(e.src === id ? e.dst : e.src)!
        const j = new THREE.Vector3(hash(String(id), 3) - 0.5, hash(String(id), 4) - 0.5, this.mode === '2d' ? 0 : hash(String(id), 5) - 0.5).multiplyScalar(36)
        out[i] = anchor.clone().add(j)
      }
    }
    // Relationships pull their ends together (only nodes placed now move).
    const movable = new Set(relayout || !prev.size ? out.map((_, i) => i) : fresh)
    for (let it = 0; it < 24 && movable.size; it++) {
      for (const e of this.edges) {
        const a = this.index.get(e.src)
        const b = this.index.get(e.dst)
        if (a === undefined || b === undefined) continue
        const d = out[b].clone().sub(out[a])
        const len = d.length()
        if (len < 22) continue
        const pull = d.multiplyScalar((0.04 * (len - 22)) / len)
        if (movable.has(a)) out[a].add(pull)
        if (movable.has(b)) out[b].sub(pull)
      }
    }
    return out
  }

  private weight(i: number): number {
    const n = this.nodes[i]
    return n.importance * 2 + Math.min(20, n.degree ?? 0) / 10 + (n.trust === 'user' ? 0.3 : 0)
  }

  // ---------------------------------------------------------------- data
  /** Show a slice. `merge` adds to what is shown (expanding a node) instead of replacing it. */
  setData(slice: GraphSlice, merge = false): void {
    const prev = new Map(this.nodes.map((n, i) => [n.id, this.pos[i]]))
    const nodes = merge ? [...this.nodes] : []
    const seen = new Set(nodes.map((n) => n.id))
    for (const n of slice.nodes) if (!seen.has(n.id)) (nodes.push(n), seen.add(n.id))
    const edgeMap = new Map((merge ? this.edges : []).map((e) => [e.id, e]))
    for (const e of slice.edges) edgeMap.set(e.id, e)
    this.clear()
    this.nodes = nodes
    this.edges = [...edgeMap.values()].filter((e) => seen.has(e.src) && seen.has(e.dst))
    this.index = new Map(this.nodes.map((n, i) => [n.id, i]))
    this.target = this.layout(!merge, merge ? prev : new Map())
    this.pos = this.target.map((p, i) => prev.get(this.nodes[i].id)?.clone() ?? (merge ? p.clone() : p.clone()))
    this.build()
    if (!merge) this.recenter(false)
  }

  get size(): number {
    return this.nodes.length
  }

  setMode(mode: ViewMode): void {
    if (mode === this.mode) return
    this.mode = mode
    this.target = this.layout(true, new Map())
    this.controls.enableRotate = mode === '3d'
    this.controls.autoRotate = mode === '3d' && !this.opts.reducedMotion
    if (this.opts.reducedMotion) this.pos = this.target.map((p) => p.clone())
    else this.moving = 1
    this.applyInstances()
    this.rebuildLines()
    this.recenter(true)
  }

  setVisibleTypes(types: Set<string>): void {
    this.visible = new Set(types)
    this.applyInstances()
    this.rebuildLines()
    this.syncLabels()
  }

  highlight(ids: number[], fly = true): void {
    this.highlighted = new Set(ids.map((id) => this.index.get(id)).filter((x): x is number => x !== undefined))
    this.applyInstances()
    this.rebuildLines()
    this.syncLabels()
    if (fly && this.highlighted.size) {
      const c = new THREE.Vector3()
      for (const i of this.highlighted) c.add(this.pos[i])
      c.divideScalar(this.highlighted.size)
      let spread = 0
      for (const i of this.highlighted) spread = Math.max(spread, this.pos[i].distanceTo(c))
      this.flyTo(c, Math.max(120, spread * 3))
    }
  }

  select(id: number | null, fly = true): void {
    const i = id === null ? undefined : this.index.get(id)
    this.selected = i ?? null
    this.neighbors = new Set()
    if (i !== undefined)
      for (const e of this.edges) {
        const a = this.index.get(e.src)!
        const b = this.index.get(e.dst)!
        if (a === i) this.neighbors.add(b)
        if (b === i) this.neighbors.add(a)
      }
    this.applyInstances()
    this.rebuildLines()
    this.syncLabels()
    if (fly && i !== undefined) this.flyTo(this.pos[i], 110)
  }

  has(id: number): boolean {
    return this.index.has(id)
  }

  recenter(animate = true): void {
    this.controls.autoRotate = this.mode === '3d' && !this.opts.reducedMotion
    const pts = this.target.length ? this.target : [new THREE.Vector3()]
    const c = pts.reduce((s, p) => s.add(p), new THREE.Vector3()).divideScalar(pts.length)
    const extent = pts.reduce((m, p) => Math.max(m, p.distanceTo(c)), 80)
    const to = this.mode === '2d' ? c.clone().add(new THREE.Vector3(0, 0, extent * 2.3)) : c.clone().add(new THREE.Vector3(0, extent * 0.4, extent * 2.2))
    if (animate && !this.opts.reducedMotion) this.fly = { from: this.camera.position.clone(), to, tFrom: this.controls.target.clone(), tTo: c, t: 0 }
    else {
      this.camera.position.copy(to)
      this.controls.target.copy(c)
      this.controls.update()
    }
    this.dirty = true
  }

  zoom(f: number): void {
    const d = this.camera.position.clone().sub(this.controls.target).multiplyScalar(f)
    this.camera.position.copy(this.controls.target).add(d)
    this.controls.update()
    this.dirty = true
  }

  private flyTo(p: THREE.Vector3, dist: number): void {
    this.controls.autoRotate = false
    const dir = this.mode === '2d' ? new THREE.Vector3(0, 0, 1) : this.camera.position.clone().sub(this.controls.target).normalize()
    const to = p.clone().add(dir.multiplyScalar(dist))
    if (this.opts.reducedMotion) {
      this.camera.position.copy(to)
      this.controls.target.copy(p)
      this.controls.update()
      this.dirty = true
      return
    }
    this.fly = { from: this.camera.position.clone(), to, tFrom: this.controls.target.clone(), tTo: p.clone(), t: 0 }
  }

  // ---------------------------------------------------------------- drawing
  private shown(i: number): boolean {
    return this.visible.has(this.nodes[i].type)
  }

  private build(): void {
    const geo = new THREE.IcosahedronGeometry(1, 2)
    this.mesh = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({ color: 0xffffff }), Math.max(1, this.nodes.length))
    this.mesh.count = this.nodes.length
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    this.scene.add(this.mesh)
    const hp = new Float32Array(this.nodes.length * 3)
    const hc = new Float32Array(this.nodes.length * 3)
    this.nodes.forEach((n, i) => new THREE.Color(typeColor(n.type)).multiplyScalar(n.trust === 'user' || n.trust === 'verified' ? 1 : 0.6).toArray(hc, i * 3))
    const hg = new THREE.BufferGeometry()
    hg.setAttribute('position', new THREE.BufferAttribute(hp, 3))
    hg.setAttribute('color', new THREE.BufferAttribute(hc, 3))
    this.halos = new THREE.Points(hg, new THREE.PointsMaterial({ size: 7, map: this.glow, vertexColors: true, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false }))
    this.scene.add(this.halos)
    this.applyInstances()
    this.rebuildLines()
    this.syncLabels()
  }

  private applyInstances(): void {
    if (!this.mesh) return
    const m = new THREE.Matrix4()
    const col = new THREE.Color()
    const dim = this.selected !== null || this.highlighted.size > 0
    for (let i = 0; i < this.nodes.length; i++) {
      const n = this.nodes[i]
      const lit = i === this.selected || i === this.hovered || this.highlighted.has(i) || this.neighbors.has(i)
      const base = 0.9 + n.importance * 1.6 + Math.min(1.6, (n.degree ?? 0) / 12)
      const s = this.shown(i) ? base * (i === this.selected ? 1.8 : lit ? 1.35 : 1) : 0
      m.makeScale(s, s, s).setPosition(this.pos[i])
      this.mesh.setMatrixAt(i, m)
      col.set(typeColor(n.type))
      if (n.trust === 'inferred' || n.trust === 'unverified') col.multiplyScalar(0.7) // AI inferences are dimmer
      if (n.validTo) col.lerp(new THREE.Color('#556070'), 0.7) // no longer current
      if (dim && !lit) col.multiplyScalar(0.22)
      if (lit) col.lerp(new THREE.Color('#ffffff'), 0.3)
      this.mesh.setColorAt(i, col)
    }
    this.mesh.instanceMatrix.needsUpdate = true
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true
    if (this.halos) {
      const a = this.halos.geometry.getAttribute('position') as THREE.BufferAttribute
      for (let i = 0; i < this.nodes.length; i++) {
        const p = this.shown(i) ? this.pos[i] : new THREE.Vector3(0, 99999, 0)
        a.setXYZ(i, p.x, p.y, p.z)
      }
      a.needsUpdate = true
    }
    this.dirty = true
  }

  private rebuildLines(): void {
    for (const l of [this.solid, this.dashed, this.focus]) if (l) (this.scene.remove(l), l.geometry.dispose())
    const buf = { s: [[], []] as number[][], d: [[], []] as number[][], f: [[], []] as number[][] }
    for (const e of this.edges) {
      const a = this.index.get(e.src)
      const b = this.index.get(e.dst)
      if (a === undefined || b === undefined || !this.shown(a) || !this.shown(b)) continue
      const focus = this.selected !== null && (a === this.selected || b === this.selected)
      const c = e.type === 'contradicts' ? new THREE.Color('#ff4d5e') : e.type === 'replaces' ? new THREE.Color('#6b7c88') : new THREE.Color(typeColor(this.nodes[a].type))
      if (e.validTo) c.multiplyScalar(0.35)
      const t = focus ? buf.f : e.explicit ? buf.s : buf.d
      t[0].push(...this.pos[a].toArray(), ...this.pos[b].toArray())
      t[1].push(...c.toArray(), ...c.toArray())
    }
    const mk = (p: number[], c: number[], mat: THREE.LineBasicMaterial) => {
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3))
      g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3))
      const l = new THREE.LineSegments(g, mat)
      if (mat instanceof THREE.LineDashedMaterial) l.computeLineDistances()
      this.scene.add(l)
      return l
    }
    const dim = this.selected !== null || this.highlighted.size > 0
    const common = { vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }
    this.solid = mk(buf.s[0], buf.s[1], new THREE.LineBasicMaterial({ ...common, opacity: dim ? 0.06 : 0.3 }))
    this.dashed = mk(buf.d[0], buf.d[1], new THREE.LineDashedMaterial({ ...common, opacity: dim ? 0.04 : 0.2, dashSize: 2.5, gapSize: 2 }))
    this.focus = mk(buf.f[0], buf.f[1], new THREE.LineBasicMaterial({ ...common, opacity: 0.95 }))
    this.dirty = true
  }

  // ---------------------------------------------------------------- labels
  private labelSet(): number[] {
    const want: number[] = []
    const add = (i: number) => this.shown(i) && !want.includes(i) && want.push(i)
    if (this.selected !== null) add(this.selected)
    // Clusters are always named (they say what they hold and that they can be opened).
    this.nodes.forEach((n, i) => n.sourceType === 'cluster' && add(i))
    for (const i of this.neighbors) if (want.length < 16) add(i)
    for (const i of this.highlighted) if (want.length < 30) add(i)
    const top = this.nodes.map((_, i) => i).sort((a, b) => this.weight(b) - this.weight(a))
    for (const i of top) if (want.length < 26) add(i)
    return want
  }
  private syncLabels(): void {
    this.labelOrder = this.labelSet()
    const want = new Set(this.labelOrder)
    for (const [i, el] of this.labelEls) if (!want.has(i)) (el.remove(), this.labelEls.delete(i))
    for (const i of want) {
      if (this.labelEls.has(i)) continue
      const n = this.nodes[i]
      const el = document.createElement('div')
      el.className = 'nexus-mem-label'
      el.style.setProperty('--c', typeColor(n.type))
      const t = document.createElement('div')
      t.className = 't'
      t.textContent = n.name.length > 40 ? `${n.name.slice(0, 39)}…` : n.name
      const m = document.createElement('div')
      m.className = 'm'
      m.textContent = `${n.type}${n.trust === 'inferred' ? ' · AI inference' : n.trust === 'unverified' ? ' · unverified' : ''}`
      el.append(t, m)
      el.addEventListener('click', () => this.ev.select(n))
      el.dataset.kid = String(n.id)
      this.labels.appendChild(el)
      this.labelEls.set(i, el)
    }
    for (const [i, el] of this.labelEls) {
      el.classList.toggle('sel', i === this.selected)
      el.classList.toggle('rel', this.neighbors.has(i) || this.highlighted.has(i))
    }
  }
  private placeLabels(): void {
    const w = this.labels.clientWidth
    const h = this.labels.clientHeight
    const v = new THREE.Vector3()
    const placed: { x: number; y: number; w: number; h: number }[] = []
    for (const i of this.labelOrder) {
      const el = this.labelEls.get(i)
      if (!el) continue
      v.copy(this.pos[i]).project(this.camera)
      let vis = v.z < 1 && Math.abs(v.x) < 1.05 && Math.abs(v.y) < 1.05
      const x = ((v.x + 1) / 2) * w
      const y = ((1 - v.y) / 2) * h
      if (vis) {
        const r = { x: x - 84, y: y + 4, w: 168, h: 36 }
        if (i !== this.selected && placed.some((p) => r.x < p.x + p.w && p.x < r.x + r.w && r.y < p.y + p.h && p.y < r.y + r.h)) vis = false
        else placed.push(r)
      }
      el.style.display = vis ? '' : 'none'
      if (vis) el.style.transform = `translate(${x}px, ${y}px) translate(-50%, 10px)`
    }
  }

  // ---------------------------------------------------------------- interaction / loop
  private pick(e: MouseEvent): number | null {
    if (!this.mesh) return null
    const r = this.renderer.domElement.getBoundingClientRect()
    this.ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), this.camera)
    const hit = this.ray.intersectObject(this.mesh).find((h) => h.instanceId !== undefined && this.shown(h.instanceId))
    return hit?.instanceId ?? null
  }
  private lastMove = 0
  private onMove = (e: PointerEvent) => {
    const now = performance.now()
    if (now - this.lastMove < 40) return
    this.lastMove = now
    this.setHover(this.pick(e), e.clientX, e.clientY)
  }
  private setHover(i: number | null, x: number, y: number): void {
    if (i !== this.hovered) {
      this.hovered = i
      this.applyInstances()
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
    if (this.fly) {
      this.fly.t = Math.min(1, this.fly.t + dt / 0.9)
      const k = 1 - Math.pow(1 - this.fly.t, 3)
      this.camera.position.lerpVectors(this.fly.from, this.fly.to, k)
      this.controls.target.lerpVectors(this.fly.tFrom, this.fly.tTo, k)
      if (this.fly.t >= 1) this.fly = null
      this.dirty = true
    }
    if (this.moving > 0) {
      // 3D ↔ 2D: every node glides to its place in the other layout.
      this.moving = Math.max(0, this.moving - dt / 0.8)
      const k = Math.min(1, dt * 6)
      this.pos.forEach((p, i) => p.lerp(this.target[i], this.moving === 0 ? 1 : k))
      this.applyInstances()
      this.rebuildLines()
    }
    const changed = this.controls.update()
    if (this.dirty || changed || this.controls.autoRotate) {
      this.renderer.render(this.scene, this.camera)
      this.placeLabels()
      this.dirty = false
    }
  }
  private clear(): void {
    for (const el of this.labelEls.values()) el.remove()
    this.labelEls.clear()
    for (const o of [this.mesh, this.halos, this.solid, this.dashed, this.focus]) {
      if (!o) continue
      this.scene.remove(o)
      o.geometry.dispose()
    }
    this.mesh = this.halos = this.solid = this.dashed = this.focus = null
    this.selected = null
    this.neighbors = new Set()
    this.highlighted = new Set()
  }
  dispose(): void {
    this.disposed = true
    cancelAnimationFrame(this.raf)
    document.removeEventListener('visibilitychange', this.onVisibility)
    this.clear()
    this.controls.dispose()
    this.renderer.dispose()
    this.renderer.domElement.remove()
  }
}
