// COSMOS renderer: one three.js scene with three scales. Textures load on first use; repeated bodies are
// point clouds; it renders only while visible.
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { OBJECTS, type Obj, type Scale } from './data'

export type Mode = 'educational' | 'proportional' | 'cinematic'
/** A city on the Earth globe. */
export interface Pin { key: string; text: string; lat: number; lon: number }
export interface Options { orbits: boolean; labels: boolean; motion: boolean; quality: 'high' | 'low' }
const TEX = import.meta.glob('../assets/cosmos/*.{jpg,png}', { eager: true, query: '?url', import: 'default' }) as Record<string, string>
const url = (name: string) => Object.entries(TEX).find(([k]) => k.endsWith(`/${name}.jpg`) || k.endsWith(`/${name}.png`))![1]
const AU_KM = 1.496e8
const loader = new THREE.TextureLoader()
const cache = new Map<string, THREE.Texture>()
const tex = (name: string) => {
  let t = cache.get(name)
  if (!t) {
    t = loader.load(url(name))
    t.colorSpace = THREE.SRGBColorSpace
    t.anisotropy = 8
    cache.set(name, t)
  }
  return t
}
let seed = 7
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
const gauss = () => Math.sqrt(-2 * Math.log(rnd() || 1e-9)) * Math.cos(2 * Math.PI * rnd())
const dot = (() => {
  const c = document.createElement('canvas')
  c.width = c.height = 64
  const g = c.getContext('2d')!
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32)
  r.addColorStop(0, 'rgba(255,255,255,1)')
  r.addColorStop(0.35, 'rgba(255,255,255,0.45)')
  r.addColorStop(1, 'rgba(255,255,255,0)')
  g.fillStyle = r
  g.fillRect(0, 0, 64, 64)
  return new THREE.CanvasTexture(c)
})()

/** Cratered surface for bodies without a mapped texture (artistic). */
function rocky(color: string, key: string) {
  let t = cache.get(`rock:${key}`)
  if (t) return t
  const c = document.createElement('canvas')
  c.width = 1024
  c.height = 512
  const g = c.getContext('2d')!
  g.fillStyle = color
  g.fillRect(0, 0, 1024, 512)
  for (let i = 0; i < 2600; i++) {
    const x = rnd() * 1024, y = rnd() * 512, r = 1 + rnd() ** 5 * 34
    g.fillStyle = `rgba(${rnd() < 0.55 ? '0,0,0' : '255,255,255'},${0.03 + rnd() * 0.09})`
    g.beginPath()
    g.arc(x, y, r, 0, 7)
    g.fill()
    if (r > 6) {
      g.strokeStyle = 'rgba(255,255,255,0.14)'
      g.lineWidth = 1.5
      g.beginPath()
      g.arc(x, y, r, 2.4, 5.6)
      g.stroke()
    }
  }
  t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  cache.set(`rock:${key}`, t)
  return t
}

function cloud(n: number, size: number, at: (i: number) => [THREE.Vector3, THREE.Color], opacity = 0.9) {
  const pos = new Float32Array(n * 3), col = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) {
    const [p, c] = at(i)
    pos.set([p.x, p.y, p.z], i * 3)
    col.set([c.r, c.g, c.b], i * 3)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  g.setAttribute('color', new THREE.BufferAttribute(col, 3))
  return new THREE.Points(g, new THREE.PointsMaterial({ size, map: dot, vertexColors: true, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending }))
}
const glow = (color: string, size: number, opacity = 0.8) => {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: dot, color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending }))
  s.scale.setScalar(size)
  return s
}
/** Soft limb glow around a planet with air. */
const atmosphere = (r: number, color: string) =>
  new THREE.Mesh(
    new THREE.SphereGeometry(r * 1.07, 64, 64),
    new THREE.ShaderMaterial({
      transparent: true, side: THREE.BackSide, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { c: { value: new THREE.Color(color) } },
      vertexShader: 'varying vec3 n; varying vec3 v; void main(){ n = normalize(normalMatrix*normal); vec4 p = modelViewMatrix*vec4(position,1.); v = normalize(-p.xyz); gl_Position = projectionMatrix*p; }',
      fragmentShader: 'uniform vec3 c; varying vec3 n; varying vec3 v; void main(){ float f = pow(clamp(-dot(n,v)*2.6,0.,1.),2.2); gl_FragColor = vec4(c, f); }'
    })
  )

export function createScene(host: HTMLElement, labels: HTMLElement, onSelect: (id: string) => void, onPin: (key: string) => void) {
  const scene = new THREE.Scene()
  scene.background = new THREE.Color('#01030a')
  const camera = new THREE.PerspectiveCamera(48, 1, 0.001, 6000)
  const renderer = new THREE.WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true, powerPreference: 'high-performance' })
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  host.appendChild(renderer.domElement)
  const controls = new OrbitControls(camera, renderer.domElement)
  controls.enableDamping = true
  controls.dampingFactor = 0.07
  const composer = new EffectComposer(renderer)
  composer.addPass(new RenderPass(scene, camera))
  const bloom = new UnrealBloomPass(new THREE.Vector2(512, 512), 0.65, 0.5, 0.8)
  composer.addPass(bloom)
  composer.addPass(new OutputPass())
  scene.add(new THREE.AmbientLight('#8fa8ff', 0.09))
  // Lights the facing side of the globe while city pins are shown, so night-side cities stay readable.
  const fill = new THREE.DirectionalLight('#dfe9ff', 1.1)
  fill.visible = false
  scene.add(fill, fill.target)

  let scale: Scale = 'solar', mode: Mode = 'educational', selected: string | null = null
  let opts: Options = { orbits: true, labels: true, motion: true, quality: 'high' }
  let group = new THREE.Group()
  const bodies = new Map<string, { obj: Obj; node: THREE.Object3D; radius: number; spin?: THREE.Object3D; el: HTMLButtonElement }>()
  let pins: Pin[] = [], pin: string | null = null
  let dots: { key: string; mesh: THREE.Mesh; el: HTMLButtonElement }[] = []
  const movers: ((days: number) => void)[] = []
  // Days since J2000, so planets start near today's real positions (circular-orbit approximation).
  let days = (Date.now() - Date.UTC(2000, 0, 1, 12)) / 86_400_000

  const radiusOf = (o: Obj) => {
    const km = o.r ?? 0
    if (mode === 'proportional') return Math.max((km / AU_KM) * 10, 0.00002)
    const k = mode === 'cinematic' ? 1.5 : 1
    if (o.id === 'sun') return 2.4 * k
    return (o.parent ? 0.05 + Math.sqrt(km / 70000) * 0.3 : 0.12 + Math.sqrt(km / 70000) * 1.05) * k
  }
  const distOf = (a: number) => (mode === 'proportional' ? a * 10 : 3.5 + Math.pow(a, 0.55) * 8)

  const label = (o: Obj) => {
    const el = document.createElement('button')
    el.textContent = o.name
    el.className = 'cosmos-label'
    el.dataset.id = o.id
    el.onclick = () => onSelect(o.id)
    labels.appendChild(el)
    return el
  }
  const sky = () => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(2500, 48, 48), new THREE.MeshBasicMaterial({ map: tex('stars_milky_way'), side: THREE.BackSide, color: scale === 'solar' ? '#777d8c' : '#262a36' }))
    group.add(m)
  }

  function solar() {
    const sun = OBJECTS.find((o) => o.id === 'sun')!
    group.add(new THREE.PointLight('#fff2dc', 3.2, 0, 0))
    const list = OBJECTS.filter((o) => o.scale === 'solar')
    for (const o of list) {
      if (['belt', 'kuiper', 'oort'].includes(o.id)) continue
      const node = new THREE.Group()
      const r = radiusOf(o)
      const tilted = new THREE.Group()
      tilted.rotation.z = ((o.tilt ?? 0) * Math.PI) / 180
      const material = o.id === 'sun'
        ? new THREE.MeshBasicMaterial({ map: tex('sun'), color: '#ffd9a8' })
        : new THREE.MeshStandardMaterial({ map: o.tex ? tex(o.tex) : rocky(o.color, o.id), roughness: 0.95, bumpMap: o.tex ? tex(o.tex) : rocky(o.color, o.id), bumpScale: o.tex ? 0.4 : 1.2 })
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(r, o.parent ? 40 : 96, o.parent ? 40 : 96), material)
      tilted.add(mesh)
      if (o.id === 'earth') {
        const clouds = new THREE.Mesh(new THREE.SphereGeometry(r * 1.008, 96, 96), new THREE.MeshStandardMaterial({ alphaMap: tex('earth_clouds'), color: '#fff', transparent: true, depthWrite: false }))
        tilted.add(clouds)
        movers.push((d) => (clouds.rotation.y = d * 0.9))
      }
      if (o.atm) tilted.add(atmosphere(r, o.atm))
      if (o.ring) {
        const [a, b] = o.id === 'saturn' ? [1.25, 2.3] : [1.7, 1.9]
        const g = new THREE.RingGeometry(r * a, r * b, 160)
        const p = g.attributes.position, uv = g.attributes.uv
        for (let i = 0; i < p.count; i++) uv.setXY(i, (Math.hypot(p.getX(i), p.getY(i)) - r * a) / (r * (b - a)), 0.5)
        const ring = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: o.id === 'saturn' ? tex('saturn_ring') : null, color: o.id === 'saturn' ? '#d8cfb4' : '#48606a', side: THREE.DoubleSide, transparent: true, opacity: o.id === 'saturn' ? 1 : 0.35, depthWrite: false }))
        ring.rotation.x = -Math.PI / 2
        tilted.add(ring)
      }
      if (o.id === 'sun') node.add(glow('#ff9d3c', r * 5.5, 0.55))
      if (o.cls.includes('comet')) node.add(glow('#aee8ff', 1.2, 0.5))
      node.add(tilted)
      group.add(node)
      const parent = o.parent ? OBJECTS.find((x) => x.id === o.parent)! : null
      const d = o.a == null ? 0 : parent ? (mode === 'proportional' ? o.a * 10 : radiusOf(parent) * 1.6 + 0.35 + Math.pow(o.a / 0.0016, 0.6) * 0.35) : distOf(o.a)
      const inc = ((o.inc ?? 0) * Math.PI) / 180
      const place = (t: number) => {
        const angle = ((o.lon ?? (o.name.length * 71) % 360) * Math.PI) / 180 + (o.period ? (t / o.period) * Math.PI * 2 : 0)
        const at = new THREE.Vector3(Math.cos(angle) * d, Math.sin(angle) * Math.sin(inc) * d, -Math.sin(angle) * Math.cos(inc) * d)
        node.position.copy(at.add(parent ? bodies.get(parent.id)!.node.position : new THREE.Vector3()))
        if (o.rot) mesh.rotation.y = (t * 24 * Math.PI * 2) / o.rot / (mode === 'proportional' ? 1 : 40)
      }
      place(days)
      movers.push(place)
      if (d && o.id !== 'sun' && opts.orbits) {
        const pts = Array.from({ length: 257 }, (_, i) => {
          const a = (i / 256) * Math.PI * 2
          return new THREE.Vector3(Math.cos(a) * d, Math.sin(a) * Math.sin(inc) * d, -Math.sin(a) * Math.cos(inc) * d)
        })
        const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: o.parent ? '#31516e' : '#2a4a72', transparent: true, opacity: 0.45 }))
        group.add(line)
        if (parent) movers.push(() => line.position.copy(bodies.get(parent.id)!.node.position))
        if (parent) line.position.copy(bodies.get(parent.id)!.node.position)
      }
      bodies.set(o.id, { obj: o, node, radius: r, spin: mesh, el: label(o) })
    }
    const n = opts.quality === 'high' ? 1 : 0.4
    const ringCloud = (count: number, lo: number, hi: number, thick: number, color: string, size: number) =>
      cloud(Math.round(count * n), size, () => {
        const a = rnd() * Math.PI * 2, au = lo + rnd() * (hi - lo), d = distOf(au)
        return [new THREE.Vector3(Math.cos(a) * d, gauss() * thick, Math.sin(a) * d), new THREE.Color(color).multiplyScalar(0.35 + rnd() * 0.65)]
      }, 0.8)
    const fine = mode === 'proportional'
    group.add(ringCloud(5000, 2.1, 3.3, fine ? 0.3 : 0.18, '#b0a48e', fine ? 0.08 : 0.09))
    group.add(ringCloud(5000, 33, 50, fine ? 6 : 0.9, '#7fa8c8', fine ? 1 : 0.2))
    const oortR = distOf(80)
    group.add(cloud(Math.round(5000 * n), fine ? 3 : 0.3, () => {
      const v = new THREE.Vector3(gauss(), gauss(), gauss()).normalize().multiplyScalar(oortR * (1 + rnd() * 0.5))
      return [v, new THREE.Color('#47658c').multiplyScalar(rnd())]
    }, 0.55))
    for (const [id, au] of [['belt', 2.7], ['kuiper', 44], ['oort', 95]] as const) {
      const node = new THREE.Object3D()
      node.position.set(-distOf(au) * 0.72, id === 'oort' ? distOf(au) * 0.5 : 0, distOf(au) * 0.69)
      group.add(node)
      bodies.set(id, { obj: OBJECTS.find((o) => o.id === id)!, node, radius: 1.5, el: label(OBJECTS.find((o) => o.id === id)!) })
    }
    void sun
  }

  function marker(o: Obj, size: number) {
    const node = new THREE.Group()
    node.position.set(...(o.pos ?? [0, 0, 0]))
    node.add(glow(o.color, size * 3, 0.55), glow('#ffffff', size * 0.8, 0.9))
    group.add(node)
    bodies.set(o.id, { obj: o, node, radius: size, el: label(o) })
    return node
  }
  function galaxy() {
    const n = opts.quality === 'high' ? 70000 : 25000
    group.add(cloud(n, 0.42, (i) => {
      const bulge = i < n * 0.18
      const rad = bulge ? Math.abs(gauss()) * 5 : 4 + Math.pow(rnd(), 0.85) * 52
      const a = bulge ? rnd() * Math.PI * 2 : (i % 4) * (Math.PI / 2) + Math.log(rad / 4) * 2.3 + gauss() * 0.28
      const c = new THREE.Color(bulge ? '#ffd9a0' : rnd() < 0.04 ? '#ff7aa8' : rnd() < 0.5 ? '#9bbcff' : '#e8eeff')
      return [new THREE.Vector3(Math.cos(a) * rad, gauss() * (bulge ? 1.6 : 0.6), Math.sin(a) * rad), c.multiplyScalar(0.25 + rnd() * 0.55)]
    }, 0.75))
    const here = new THREE.Object3D()
    here.position.set(26, 0, 0)
    group.add(glow('#ffffff', 1.2))
    for (const o of OBJECTS.filter((x) => x.scale === 'galaxy')) {
      const m = marker(o, 0.55)
      if (o.id === 'sgra') {
        const disk = new THREE.Mesh(new THREE.TorusGeometry(1.1, 0.28, 16, 96), new THREE.MeshBasicMaterial({ color: '#ff8a2a' }))
        disk.rotation.x = 1.25
        m.add(disk, new THREE.Mesh(new THREE.SphereGeometry(0.6, 32, 32), new THREE.MeshBasicMaterial({ color: '#000' })))
      }
    }
    const you = document.createElement('button')
    you.textContent = '◉ Solar System'
    you.className = 'cosmos-label'
    you.dataset.id = 'sun'
    you.onclick = () => onSelect('sun')
    labels.appendChild(you)
    here.position.set(26, 0, 0)
    bodies.set('here', { obj: OBJECTS[0], node: here, radius: 0.5, el: you })
  }
  function universe() {
    // A statistical cosmic web: galaxies along filaments between random cluster nodes.
    const nodes = Array.from({ length: 90 }, () => new THREE.Vector3(gauss(), gauss() * 0.7, gauss()).multiplyScalar(34))
    const links = nodes.flatMap((a) => nodes.filter((b) => b !== a).sort((x, y) => a.distanceTo(x) - a.distanceTo(y)).slice(0, 3).map((b) => [a, b] as const))
    const n = opts.quality === 'high' ? 60000 : 20000
    group.add(cloud(n, 0.55, (i) => {
      const [a, b] = links[i % links.length]
      const t = rnd()
      const p = a.clone().lerp(b, t).add(new THREE.Vector3(gauss(), gauss(), gauss()).multiplyScalar(0.5 + Math.sin(t * Math.PI) * 0.8))
      return [p, new THREE.Color(rnd() < 0.2 ? '#ffd2a0' : '#7f9cff').multiplyScalar(0.2 + rnd() * 0.5)]
    }, 0.65))
    for (const o of OBJECTS.filter((x) => x.scale === 'universe')) if (o.id !== 'cmb') marker(o, o.id === 'darkmatter' || o.id === 'laniakea' ? 2 : 1.1)
    const cmb = OBJECTS.find((o) => o.id === 'cmb')!
    group.add(cloud(9000, 1.3, () => {
      const v = new THREE.Vector3(gauss(), gauss(), gauss()).normalize().multiplyScalar(105)
      return [v, new THREE.Color(rnd() < 0.5 ? '#ff7a4a' : '#4a7aff').multiplyScalar(0.1 + rnd() * 0.18)]
    }, 0.5))
    marker(cmb, 1.6)
  }

  // `turn` rotates the camera around the body instead of cutting through it.
  let flight: { from: THREE.Vector3; to: THREE.Vector3; tFrom: THREE.Vector3; t: number; turn?: { off: THREE.Vector3; q: THREE.Quaternion } } | null = null
  let follow: THREE.Vector3 | null = null
  /** City pins sit on the globe's surface, so they turn with it. */
  function drawPins() {
    for (const d of dots) {
      d.mesh.removeFromParent()
      d.mesh.geometry.dispose()
      ;(d.mesh.material as THREE.Material).dispose()
      d.el.remove()
    }
    const earth = bodies.get('earth')
    dots = !earth?.spin ? [] : pins.map((p) => {
      const on = p.key === pin
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(earth.radius * (on ? 0.028 : 0.018), 16, 16), new THREE.MeshBasicMaterial({ color: on ? '#ffcf5f' : '#7fd4ff' }))
      const phi = ((90 - p.lat) * Math.PI) / 180, theta = ((p.lon + 180) * Math.PI) / 180, r = earth.radius * 1.01
      mesh.position.set(-r * Math.sin(phi) * Math.cos(theta), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(theta))
      earth.spin!.add(mesh)
      const el = document.createElement('button')
      el.textContent = p.text
      el.className = `cosmos-label cosmos-pin${on ? ' on' : ''}`
      el.onclick = () => onPin(p.key)
      labels.appendChild(el)
      return { key: p.key, mesh, el }
    })
  }
  /** Bring the chosen city round to the front of the globe. */
  function facePin() {
    const b = bodies.get('earth'), d = dots.find((x) => x.key === pin)
    if (selected !== 'earth' || !b || !d) return
    const dir = d.mesh.getWorldPosition(new THREE.Vector3()).sub(b.node.position).normalize()
    const off = camera.position.clone().sub(b.node.position)
    follow = null
    flight = { from: camera.position.clone(), tFrom: controls.target.clone(), to: dir.clone().multiplyScalar(b.radius * 3.6), t: 0, turn: { off, q: new THREE.Quaternion().setFromUnitVectors(off.clone().normalize(), dir) } }
  }
  function home() {
    const [p, t] = scale === 'solar' ? [new THREE.Vector3(0, mode === 'proportional' ? 190 : 34, mode === 'proportional' ? 330 : 56), new THREE.Vector3()] : scale === 'galaxy' ? [new THREE.Vector3(10, 62, 80), new THREE.Vector3(8, 0, 0)] : [new THREE.Vector3(20, 45, 115), new THREE.Vector3()]
    camera.position.copy(p)
    controls.target.copy(t)
  }
  function build() {
    scene.remove(group)
    group.traverse((o) => {
      const m = o as THREE.Mesh
      m.geometry?.dispose()
      ;(m.material as THREE.Material | undefined)?.dispose?.()
    })
    group = new THREE.Group()
    scene.add(group)
    labels.innerHTML = ''
    bodies.clear()
    movers.length = 0
    seed = 7
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, opts.quality === 'high' ? 2 : 1))
    sky()
    if (scale === 'solar') solar()
    else if (scale === 'galaxy') galaxy()
    else universe()
    dots = []
    drawPins()
    resize()
  }
  function focus(id: string | null) {
    selected = id
    follow = null
    const b = id ? bodies.get(id) : null
    if (!b) return
    const off = camera.position.clone().sub(controls.target).normalize()
    const dist = scale === 'solar' ? Math.max(b.radius * (b.obj.ring ? 8 : 5), mode === 'proportional' ? 0.002 : 0.6) : b.radius * 14
    flight = { from: camera.position.clone(), tFrom: controls.target.clone(), to: off.multiplyScalar(dist), t: 0 }
  }
  function resize() {
    const w = host.clientWidth, h = host.clientHeight
    if (!w || !h) return
    renderer.setSize(w, h)
    composer.setSize(w, h)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
  }
  const ro = new ResizeObserver(resize)
  ro.observe(host)

  let raf = 0, last = performance.now()
  const v = new THREE.Vector3()
  const tick = (now: number) => {
    raf = requestAnimationFrame(tick)
    const dt = Math.min(0.05, (now - last) / 1000)
    last = now
    if (document.hidden) return
    if (opts.motion) {
      days += dt * (selected ? 0.05 : 1.2)
      movers.forEach((m) => m(days))
    }
    const b = selected ? bodies.get(selected) : null
    if (b) {
      const at = b.node.position
      if (flight) {
        flight.t = Math.min(1, flight.t + dt / 1.6)
        const k = flight.t < 0.5 ? 4 * flight.t ** 3 : 1 - (-2 * flight.t + 2) ** 3 / 2
        controls.target.lerpVectors(flight.tFrom, at, k)
        if (flight.turn) {
          const { off, q } = flight.turn
          const len = off.length() + (flight.to.length() - off.length()) * k
          camera.position.copy(off).normalize().applyQuaternion(new THREE.Quaternion().slerp(q, k)).multiplyScalar(len).add(at)
        } else camera.position.lerpVectors(flight.from, at.clone().add(flight.to), k)
        if (flight.t === 1) flight = null
      } else if (follow) {
        camera.position.add(v.copy(at).sub(follow))
        controls.target.copy(at)
      }
      if (!flight) follow = at.clone()
    }
    controls.autoRotate = mode === 'cinematic' && opts.motion
    controls.autoRotateSpeed = 0.25
    controls.update()
    fill.visible = dots.length > 0
    fill.position.copy(camera.position)
    fill.target.position.copy(controls.target)
    const w = host.clientWidth, h = host.clientHeight
    const shown: [number, number][] = []
    // Cities first: each facing one is always labelled, nudged down where names would collide.
    const centre = bodies.get('earth')?.node.position
    for (const d of dots) {
      d.mesh.getWorldPosition(v)
      const facing = !!centre && v.clone().sub(centre).dot(camera.position.clone().sub(v)) > 0
      v.project(camera)
      const x = ((v.x + 1) / 2) * w
      let y = ((1 - v.y) / 2) * h
      const visible = opts.labels && facing && v.z < 1 && x > 0 && x < w && y > 0 && y < h
      if (visible) {
        for (let hit = true; hit; ) {
          hit = shown.some(([px, py]) => Math.abs(px - x) < 140 && Math.abs(py - y) < 18)
          if (hit) y += 18
        }
        shown.push([x, y])
      }
      d.el.style.display = visible ? '' : 'none'
      d.el.style.transform = `translate(${x}px, ${y}px) translate(-50%, 8px)`
    }
    const order = [...bodies.entries()].sort((a, z) => (a[0] === selected ? -1 : z[0] === selected ? 1 : (z[1].obj.r ?? 0) - (a[1].obj.r ?? 0)))
    for (const [, body] of order) {
      v.copy(body.node.position).project(camera)
      const x = ((v.x + 1) / 2) * w, y = ((1 - v.y) / 2) * h
      const visible = opts.labels && v.z < 1 && x > 0 && x < w && y > 0 && y < h && !shown.some(([px, py]) => Math.abs(px - x) < 70 && Math.abs(py - y) < 18)
      if (visible) shown.push([x, y])
      body.el.style.display = visible ? '' : 'none'
      body.el.style.transform = `translate(${x}px, ${y}px) translate(-50%, 10px)`
    }
    composer.render()
  }

  const ray = new THREE.Raycaster()
  let down: [number, number] = [0, 0]
  renderer.domElement.addEventListener('pointerdown', (e) => (down = [e.clientX, e.clientY]))
  renderer.domElement.addEventListener('pointerup', (e) => {
    if (Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return
    const r = renderer.domElement.getBoundingClientRect()
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera)
    let best: [number, string] | null = null
    for (const [id, b] of bodies) {
      const d = ray.ray.distanceToPoint(b.node.position)
      const dist = camera.position.distanceTo(b.node.position)
      if (d < Math.max(b.radius * 1.1, dist * 0.012) && (!best || dist < best[0])) best = [dist, id]
    }
    if (best) onSelect(best[1] === 'here' ? 'sun' : best[1])
  })

  build()
  home()
  raf = requestAnimationFrame(tick)
  return {
    set(next: { scale: Scale; mode: Mode; options: Options; selected: string | null; pins: Pin[]; pin: string | null }) {
      const rebuild = next.scale !== scale || next.mode !== mode || next.options.orbits !== opts.orbits || next.options.quality !== opts.quality
      const moved = next.scale !== scale || next.mode !== mode
      const repin = JSON.stringify(next.pins) !== JSON.stringify(pins) || next.pin !== pin
      const turn = next.pins.length > 0 && (next.pin !== pin || !pins.length || next.selected !== selected || moved)
      pins = next.pins
      pin = next.pin
      scale = next.scale
      mode = next.mode
      opts = next.options
      if (rebuild) build()
      else if (repin) drawPins()
      if (moved) (home(), (selected = null))
      if (next.selected !== selected) focus(next.selected)
      if (turn) facePin()
    },
    dispose() {
      cancelAnimationFrame(raf)
      ro.disconnect()
      controls.dispose()
      composer.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
      host.innerHTML = ''
      labels.innerHTML = ''
    }
  }
}
