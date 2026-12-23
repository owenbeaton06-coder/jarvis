// The J.A.R.V.I.S. holographic intelligence core: real 3D geometry with custom GLSL shaders —
// a circuitry sphere with travelling light, thousands of data points joined by a neural lattice
// whose links fade in and out, counter-rotating transparent shells, an inner core with the
// triangular emblem, shader-driven particles, segmented orbital rings with markings, travelling
// nodes and energy pulses, and sound waves driven by the real microphone / speech level.
// It follows JARVIS's actual state (idle, listening, thinking, executing, speaking, error) and the
// operating mode. Performance: everything animates on the GPU from a few uniforms; no React
// re-renders per frame; quality adapts to measured frame time; pauses when hidden; reduced motion
// renders a still frame on state changes only.
import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { isLite, LITE_FRAME_MS } from '../lib/perf'
import type { AssistantState, OperatingMode } from '@shared/types'
import { levels } from '../audio/levels'

type Mode = OperatingMode

/** Target look per state: how active the lattice is, how fast things turn, how bright it glows. */
const STATE: Record<AssistantState, { activity: number; spin: number; glow: number; rings: number; waves: number }> = {
  idle: { activity: 0.22, spin: 1, glow: 0.85, rings: 1, waves: 0 },
  listening: { activity: 0.5, spin: 1.3, glow: 1.25, rings: 1.8, waves: 1 },
  processing: { activity: 1, spin: 3.2, glow: 1.3, rings: 1.6, waves: 0 },
  executing: { activity: 0.9, spin: 2.2, glow: 1.35, rings: 3.2, waves: 0 },
  speaking: { activity: 0.6, spin: 1.5, glow: 1.15, rings: 1.4, waves: 1 },
  error: { activity: 0.15, spin: 0.6, glow: 0.8, rings: 0.6, waves: 0 }
}
const MODE_BIAS: Record<Mode, number> = { standby: 0, voice: 0.08, intelligence: 0.15, command: 0.12, nexus: 0.1 }

const NOISE = /* glsl */ `
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float hash3(vec3 p){ return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
`

// ---------------------------------------------------------------- shaders
const circuitVert = /* glsl */ `
varying vec3 vN; varying vec3 vV; varying vec3 vP;
void main(){
  vP = normalize(position);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vN = normalize(normalMatrix * normal);
  vV = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`
const circuitFrag = /* glsl */ `
uniform float uTime; uniform float uActivity; uniform float uGlow; uniform vec3 uColor; uniform vec3 uHot;
varying vec3 vN; varying vec3 vV; varying vec3 vP;
${NOISE}
void main(){
  // Spherical coordinates → a grid of cells; each cell draws (or not) a trace segment: circuitry.
  float lon = atan(vP.z, vP.x) / 6.28318 + 0.5;
  float lat = asin(clamp(vP.y, -1.0, 1.0)) / 3.14159 + 0.5;
  vec2 g = vec2(lon * 64.0, lat * 32.0);
  vec2 cell = floor(g); vec2 f = fract(g);
  float h = hash(cell);
  float lineH = smoothstep(0.06, 0.0, abs(f.y - 0.5)) * step(0.45, h);
  float lineV = smoothstep(0.06, 0.0, abs(f.x - 0.5)) * step(h, 0.3);
  float pad = smoothstep(0.16, 0.08, length(f - 0.5)) * step(0.82, hash(cell + 7.0));
  float trace = max(max(lineH, lineV), pad);
  // Light pulses travelling along the traces.
  float run = fract(lon * 3.0 + lat * 1.7 - uTime * (0.05 + 0.25 * uActivity) + h);
  float pulse = smoothstep(0.92, 1.0, run) * (0.4 + 1.6 * uActivity);
  float fres = pow(1.0 - max(dot(vN, vV), 0.0), 2.4);
  float a = trace * (0.18 + 0.5 * fres + pulse) * uGlow + fres * 0.35 * uGlow;
  vec3 col = mix(uColor, uHot, clamp(pulse, 0.0, 1.0));
  gl_FragColor = vec4(col, a * 0.85);
}`

const shellFrag = /* glsl */ `
uniform vec3 uColor; uniform float uGlow; uniform float uPower;
varying vec3 vN; varying vec3 vV; varying vec3 vP;
void main(){
  float fres = pow(1.0 - max(dot(vN, vV), 0.0), uPower);
  gl_FragColor = vec4(uColor, fres * 0.32 * uGlow);
}`

const pointVert = /* glsl */ `
uniform float uTime; uniform float uActivity; uniform float uSize; uniform float uPixel;
attribute float aSeed;
varying float vA;
void main(){
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float tw = 0.55 + 0.45 * sin(uTime * (0.8 + 2.4 * uActivity) + aSeed * 40.0);
  vA = tw;
  gl_PointSize = uSize * uPixel * (0.7 + 0.6 * tw) / -mv.z;
  gl_Position = projectionMatrix * mv;
}`
const pointFrag = /* glsl */ `
uniform vec3 uColor; uniform float uGlow;
varying float vA;
void main(){
  float d = length(gl_PointCoord - 0.5);
  float a = smoothstep(0.5, 0.0, d);
  gl_FragColor = vec4(uColor, a * vA * uGlow);
}`

const linkVert = /* glsl */ `
uniform float uTime; uniform float uActivity;
attribute float aLink; attribute float aEnd;
varying float vA; varying float vEnd; varying float vRun;
${NOISE}
void main(){
  // Each link lives on its own slow cycle: it fades in, carries a signal, fades out.
  float cycle = fract(uTime * (0.03 + 0.18 * uActivity) + hash(vec2(aLink, 3.1)));
  float on = smoothstep(0.0, 0.15, cycle) * smoothstep(1.0, 0.7, cycle);
  float chosen = step(1.0 - (0.25 + 0.7 * uActivity), hash(vec2(aLink, floor(uTime * 0.2 + aLink))));
  vA = on * chosen;
  vEnd = aEnd;
  vRun = cycle;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`
const linkFrag = /* glsl */ `
uniform vec3 uColor; uniform vec3 uHot; uniform float uGlow;
varying float vA; varying float vEnd; varying float vRun;
void main(){
  float signal = smoothstep(0.12, 0.0, abs(vEnd - fract(vRun * 2.5)));
  vec3 col = mix(uColor, uHot, signal);
  gl_FragColor = vec4(col, vA * (0.22 + 0.9 * signal) * uGlow);
}`

const particleVert = /* glsl */ `
uniform float uTime; uniform float uSpeed; uniform float uPixel;
attribute vec4 aOrbit; // radius, start angle, speed, tilt
attribute float aSeed;
varying float vA;
void main(){
  float ang = aOrbit.y + uTime * aOrbit.z * uSpeed;
  vec3 p = vec3(cos(ang) * aOrbit.x, sin(ang * 0.7 + aSeed * 6.0) * aOrbit.x * 0.25, sin(ang) * aOrbit.x);
  float c = cos(aOrbit.w), s = sin(aOrbit.w);
  p = vec3(p.x, p.y * c - p.z * s, p.y * s + p.z * c);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  vA = 0.35 + 0.65 * fract(aSeed * 13.0);
  gl_PointSize = (0.012 + 0.022 * fract(aSeed * 7.0)) * uPixel / -mv.z;
  gl_Position = projectionMatrix * mv;
}`

const ringFrag = /* glsl */ `
uniform float uTime; uniform float uSegments; uniform float uGap; uniform float uSpeed; uniform float uPulse;
uniform vec3 uColor; uniform vec3 uHot; uniform float uGlow; uniform float uTicks;
varying vec2 vUv;
void main(){
  // vUv.x = angle (0..1 around), vUv.y = across the ring width.
  float a = vUv.x;
  float seg = fract(a * uSegments + uTime * uSpeed);
  float body = step(uGap, seg) * (0.55 + 0.45 * step(0.5, fract(a * uSegments * 0.5)));
  float ticks = uTicks > 0.0 ? step(0.86, fract(a * uTicks)) * step(0.55, vUv.y) : 0.0;
  float edge = smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.75, vUv.y);
  float p = fract(a - uTime * uPulse);
  float pulse = smoothstep(0.035, 0.0, min(p, 1.0 - p)) * 1.6;
  float alpha = (body * 0.55 + ticks * 0.9) * edge * uGlow + pulse * edge;
  gl_FragColor = vec4(mix(uColor, uHot, clamp(pulse, 0.0, 1.0)), alpha);
}`
const ringVert = /* glsl */ `
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`

const waveFrag = /* glsl */ `
uniform float uLife; uniform vec3 uColor; uniform float uAmp;
varying vec2 vUv;
void main(){
  float edge = smoothstep(0.0, 0.5, vUv.y) * smoothstep(1.0, 0.5, vUv.y);
  gl_FragColor = vec4(uColor, edge * (1.0 - uLife) * uAmp * 0.8);
}`

/** A ring as a flat band whose uv.x runs around the circle (for segment/tick shaders). */
function bandGeometry(r: number, w: number, seg = 256): THREE.BufferGeometry {
  const pos: number[] = []
  const uv: number[] = []
  const idx: number[] = []
  for (let i = 0; i <= seg; i++) {
    const t = i / seg
    const a = t * Math.PI * 2
    for (const [k, rr] of [
      [0, r - w / 2],
      [1, r + w / 2]
    ] as const) {
      pos.push(Math.cos(a) * rr, 0, Math.sin(a) * rr)
      uv.push(t, k)
    }
    if (i < seg) {
      const b = i * 2
      idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  g.setIndex(idx)
  return g
}

function glowTexture(): THREE.Texture {
  const c = document.createElement('canvas')
  c.width = c.height = 64
  const g = c.getContext('2d')!
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32)
  grd.addColorStop(0, 'rgba(255,255,255,1)')
  grd.addColorStop(0.3, 'rgba(255,255,255,0.45)')
  grd.addColorStop(1, 'rgba(255,255,255,0)')
  g.fillStyle = grd
  g.fillRect(0, 0, 64, 64)
  return new THREE.CanvasTexture(c)
}

/** Points evenly over a sphere. */
function fibonacci(n: number, r: number): Float32Array {
  const out = new Float32Array(n * 3)
  const ga = Math.PI * (3 - Math.sqrt(5))
  for (let i = 0; i < n; i++) {
    const y = 1 - (i / (n - 1)) * 2
    const rr = Math.sqrt(1 - y * y)
    const t = ga * i
    out.set([Math.cos(t) * rr * r, y * r, Math.sin(t) * rr * r], i * 3)
  }
  return out
}

/** Quality tier from the hardware (refined at runtime from measured frame times). */
function initialTier(): 0 | 1 | 2 {
  const cores = navigator.hardwareConcurrency ?? 4
  return cores >= 8 ? 2 : cores >= 4 ? 1 : 0
}
const TIER = [
  { points: 900, particles: 500, links: 2, pixel: 1 },
  { points: 1800, particles: 1100, links: 2, pixel: 1.5 },
  { points: 3000, particles: 1800, links: 3, pixel: 2 }
]

export function HoloCore({ state, mode, reduceMotion, onActivate }: { state: AssistantState; mode: Mode; reduceMotion: boolean; onActivate: () => void }) {
  const host = useRef<HTMLDivElement>(null)
  const emblem = useRef<SVGSVGElement>(null)
  const live = useRef({ state, mode, hover: 0, pressFlash: 0 })
  live.current.state = state
  live.current.mode = mode
  const [busyHint, setBusyHint] = useState(false)

  useEffect(() => {
    const el = host.current
    if (!el) return
    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' })
    } catch {
      return // no WebGL: the emblem overlay remains
    }
    let tier = initialTier()
    const T = () => TIER[tier]
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, T().pixel))
    renderer.setClearColor(0x000000, 0)
    el.appendChild(renderer.domElement)
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 100)
    camera.position.set(0, 0.5, 7.6)
    camera.lookAt(0, -0.35, 0)
    const css = getComputedStyle(document.documentElement)
    const accent = new THREE.Color(css.getPropertyValue('--accent').trim() || '#3aa8ff')
    const cyan = new THREE.Color('#5fe3ff')
    const hot = new THREE.Color('#e8fbff')
    const tex = glowTexture()
    const uTime = { value: 0 }
    const uActivity = { value: 0.2 }
    const uGlow = { value: 1 }
    const uPixel = { value: 600 } // set from the canvas height and field of view in resize()
    const baseColor = { value: accent.clone().lerp(cyan, 0.45) }

    const core = new THREE.Group()
    core.rotation.z = THREE.MathUtils.degToRad(-10)
    scene.add(core)
    const inner = new THREE.Group()
    core.add(inner)

    // Circuitry sphere.
    const circuitMat = new THREE.ShaderMaterial({ uniforms: { uTime, uActivity, uGlow, uColor: baseColor, uHot: { value: hot } }, vertexShader: circuitVert, fragmentShader: circuitFrag, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })
    const circuit = new THREE.Mesh(new THREE.SphereGeometry(1, 96, 64), circuitMat)
    inner.add(circuit)
    // Dark body so the far side reads as depth, not a flat disc.
    inner.add(new THREE.Mesh(new THREE.SphereGeometry(0.97, 64, 48), new THREE.MeshBasicMaterial({ color: '#02101c', transparent: true, opacity: 0.6 })))

    // Data points + neural lattice.
    const pointsMat = new THREE.ShaderMaterial({ uniforms: { uTime, uActivity, uGlow, uColor: { value: hot.clone().lerp(accent, 0.35) }, uSize: { value: 0.022 }, uPixel }, vertexShader: pointVert, fragmentShader: pointFrag, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })
    const pointsGeo = new THREE.BufferGeometry()
    const pts = fibonacci(TIER[2].points, 1.012)
    const seeds = new Float32Array(TIER[2].points).map(() => Math.random())
    pointsGeo.setAttribute('position', new THREE.BufferAttribute(pts, 3))
    pointsGeo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1))
    const points = new THREE.Points(pointsGeo, pointsMat)
    inner.add(points)
    const linkGeo = new THREE.BufferGeometry()
    {
      // Each point links to its nearest neighbours (a sparse lattice, computed once).
      const n = TIER[2].points
      const lp: number[] = []
      const lid: number[] = []
      const lend: number[] = []
      const v = (i: number) => new THREE.Vector3(pts[i * 3], pts[i * 3 + 1], pts[i * 3 + 2])
      let id = 0
      for (let i = 0; i < n; i += 2) {
        const a = v(i)
        const near: { j: number; d: number }[] = []
        for (let j = Math.max(0, i - 60); j < Math.min(n, i + 60); j++) {
          if (j === i) continue
          const d = a.distanceToSquared(v(j))
          if (d < 0.02) near.push({ j, d })
        }
        near.sort((x, y) => x.d - y.d)
        for (const { j } of near.slice(0, 3)) {
          const b = v(j).multiplyScalar(1.004)
          lp.push(a.x * 1.004, a.y * 1.004, a.z * 1.004, b.x, b.y, b.z)
          lid.push(id, id)
          lend.push(0, 1)
          id++
        }
      }
      linkGeo.setAttribute('position', new THREE.Float32BufferAttribute(lp, 3))
      linkGeo.setAttribute('aLink', new THREE.Float32BufferAttribute(lid, 1))
      linkGeo.setAttribute('aEnd', new THREE.Float32BufferAttribute(lend, 1))
    }
    const links = new THREE.LineSegments(linkGeo, new THREE.ShaderMaterial({ uniforms: { uTime, uActivity, uGlow, uColor: baseColor, uHot: { value: hot } }, vertexShader: linkVert, fragmentShader: linkFrag, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }))
    inner.add(links)

    // Transparent shells, each turning its own way.
    const shells: THREE.Object3D[] = []
    const mkShell = (r: number, power: number, wire: boolean) => {
      const g = new THREE.Group()
      g.add(new THREE.Mesh(new THREE.SphereGeometry(r, 64, 48), new THREE.ShaderMaterial({ uniforms: { uColor: baseColor, uGlow, uPower: { value: power } }, vertexShader: circuitVert, fragmentShader: shellFrag, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })))
      if (wire) g.add(new THREE.LineSegments(new THREE.WireframeGeometry(new THREE.IcosahedronGeometry(r, 2)), new THREE.LineBasicMaterial({ color: accent, transparent: true, opacity: 0.07, blending: THREE.AdditiveBlending, depthWrite: false })))
      core.add(g)
      shells.push(g)
      return g
    }
    mkShell(1.12, 3.2, true)
    mkShell(1.24, 4.5, false)
    const lattice = mkShell(1.36, 6, true)
    lattice.rotation.x = 0.6

    // Inner energy core and emblem glow.
    const coreGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: hot, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }))
    coreGlow.scale.setScalar(0.9)
    core.add(coreGlow)
    const coreHalo = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: accent, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false }))
    coreHalo.scale.setScalar(2.6)
    scene.add(coreHalo)

    // Particles circulating inside and around the sphere (positions computed on the GPU).
    const partGeo = new THREE.BufferGeometry()
    {
      const n = TIER[2].particles
      const orbit = new Float32Array(n * 4)
      const seed = new Float32Array(n)
      for (let i = 0; i < n; i++) {
        const inside = i % 3 === 0
        orbit.set([inside ? 0.25 + Math.random() * 0.65 : 1.15 + Math.random() * 1.1, Math.random() * Math.PI * 2, (0.08 + Math.random() * 0.35) * (Math.random() < 0.5 ? -1 : 1), (Math.random() - 0.5) * 1.6], i * 4)
        seed[i] = Math.random()
      }
      partGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3))
      partGeo.setAttribute('aOrbit', new THREE.BufferAttribute(orbit, 4))
      partGeo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1))
    }
    const uPartSpeed = { value: 1 }
    const particles = new THREE.Points(partGeo, new THREE.ShaderMaterial({ uniforms: { uTime, uSpeed: uPartSpeed, uPixel, uColor: { value: hot.clone().lerp(accent, 0.5) }, uGlow }, vertexShader: particleVert, fragmentShader: pointFrag.replace('varying float vA;', 'varying float vA;'), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }))
    particles.frustumCulled = false
    scene.add(particles)

    // Orbital rings: segmented, ticked, with travelling pulses and nodes.
    type Ring = { group: THREE.Group; mat: THREE.ShaderMaterial; speed: number; node: THREE.Sprite; nodeR: number; nodeSpeed: number; base: number }
    const rings: Ring[] = []
    const ringDefs = [
      // Tilted orbital ellipses…
      { r: 1.55, w: 0.03, seg: 48, gap: 0.18, ticks: 0, tilt: [0.42, 0, 0.22], speed: 0.06, pulse: 0.12 },
      { r: 1.95, w: 0.014, seg: 1, gap: 0.0, ticks: 0, tilt: [0.62, 0.5, -0.38], speed: 0.0, pulse: 0.16 },
      { r: 2.2, w: 0.012, seg: 1, gap: 0.0, ticks: 0, tilt: [0.3, -0.45, 0.48], speed: 0.0, pulse: -0.11 },
      // …and two face-on technical frames with markings.
      { r: 1.7, w: 0.055, seg: 12, gap: 0.35, ticks: 120, tilt: [1.45, 0.05, -0.1], speed: -0.03, pulse: -0.09 },
      { r: 2.0, w: 0.04, seg: 24, gap: 0.5, ticks: 240, tilt: [1.52, -0.08, 0.04], speed: 0.02, pulse: 0.07 }
    ]
    for (const d of ringDefs) {
      const mat = new THREE.ShaderMaterial({
        uniforms: { uTime, uSegments: { value: d.seg }, uGap: { value: d.gap }, uSpeed: { value: d.speed }, uPulse: { value: d.pulse }, uTicks: { value: d.ticks }, uColor: baseColor, uHot: { value: hot }, uGlow },
        vertexShader: ringVert,
        fragmentShader: ringFrag,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending
      })
      const group = new THREE.Group()
      group.rotation.set(d.tilt[0], d.tilt[1], d.tilt[2])
      group.add(new THREE.Mesh(bandGeometry(d.r, d.w), mat))
      const node = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: hot, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false }))
      node.scale.setScalar(0.16)
      group.add(node)
      scene.add(group)
      rings.push({ group, mat, speed: d.speed, node, nodeR: d.r, nodeSpeed: 0.18 + Math.random() * 0.2, base: d.pulse })
    }

    // Sound waves (listening / speaking): expanding rings that follow the real audio level.
    const waves: { mesh: THREE.Mesh; mat: THREE.ShaderMaterial; t: number }[] = []
    for (let i = 0; i < 4; i++) {
      const mat = new THREE.ShaderMaterial({ uniforms: { uLife: { value: 1 }, uColor: baseColor, uAmp: { value: 0 } }, vertexShader: ringVert, fragmentShader: waveFrag, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending })
      const mesh = new THREE.Mesh(bandGeometry(1, 0.035, 128), mat)
      mesh.rotation.x = Math.PI / 2
      mesh.visible = false
      scene.add(mesh)
      waves.push({ mesh, mat, t: i / 4 })
    }

    // Base platform (kept from the dashboard design).
    const base = new THREE.Group()
    base.position.y = -1.5
    for (const [r, w, o] of [
      [0.9, 0.012, 0.55],
      [1.25, 0.02, 0.4],
      [1.6, 0.008, 0.3],
      [2.0, 0.03, 0.16],
      [2.5, 0.006, 0.18]
    ] as const) {
      const ring = new THREE.Mesh(new THREE.RingGeometry(r, r + w, 128), new THREE.MeshBasicMaterial({ color: accent, transparent: true, opacity: o, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false }))
      ring.rotation.x = -Math.PI / 2
      base.add(ring)
    }
    const floor = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: accent, transparent: true, opacity: 0.32, blending: THREE.AdditiveBlending, depthWrite: false }))
    floor.scale.set(4.2, 0.7, 1)
    base.add(floor)
    scene.add(base)

    const applyTier = () => {
      pointsGeo.setDrawRange(0, T().points)
      partGeo.setDrawRange(0, T().particles)
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, T().pixel))
      resize()
    }

    const resize = () => {
      const w = el.clientWidth || 1
      const h = el.clientHeight || 1
      renderer.setSize(w, h, false)
      renderer.domElement.style.width = '100%'
      renderer.domElement.style.height = '100%'
      camera.aspect = w / h
      camera.position.z = 7.6 * Math.max(1, 1.3 / camera.aspect) * Math.max(1, 360 / h)
      camera.updateProjectionMatrix()
      // Pixels per world unit at distance 1, so point sizes are true world sizes.
      uPixel.value = renderer.domElement.height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2))
    }
    const ro = new ResizeObserver(resize)
    ro.observe(el)
    applyTier()

    // Smoothed state values (so changes glide, never snap).
    const cur = { activity: 0.2, spin: 1, glow: 1, rings: 1, waves: 0, surge: 0 }
    let lastState = live.current.state
    const clock = new THREE.Clock()
    let raf = 0
    let frames = 0
    let slowFrames = 0
    let checkAt = performance.now() + 3000
    const step = (dt: number) => {
      const L = live.current
      const tgt = STATE[L.state]
      const bias = MODE_BIAS[L.mode]
      const k = Math.min(1, dt * 2.5)
      cur.activity += (Math.min(1, tgt.activity + bias) - cur.activity) * k
      cur.spin += (tgt.spin - cur.spin) * k
      cur.glow += (tgt.glow + L.hover * 0.18 - cur.glow) * k
      cur.rings += (tgt.rings - cur.rings) * k
      cur.waves += (tgt.waves - cur.waves) * k
      if (L.state !== lastState) {
        if (L.state === 'processing' || L.state === 'executing') cur.surge = 1 // energy surge through the emblem
        lastState = L.state
      }
      cur.surge = Math.max(0, cur.surge - dt * 0.9)
      L.pressFlash = Math.max(0, L.pressFlash - dt * 2)
      const audio = L.state === 'speaking' ? levels.tts : L.state === 'listening' ? levels.mic : 0
      const breathe = 0.5 + 0.5 * Math.sin(uTime.value * 1.1)

      uTime.value += dt * (0.6 + 0.4 * cur.spin)
      uActivity.value = Math.min(1, cur.activity + audio * 0.4)
      uGlow.value = cur.glow * (0.92 + 0.08 * breathe) + audio * 0.5 + cur.surge * 0.4 + L.pressFlash * 0.3
      uPartSpeed.value = 0.6 + cur.activity * 2.2 + audio
      const tint = L.state === 'error' ? new THREE.Color('#ff4d5e') : L.state === 'executing' ? cyan : accent.clone().lerp(cyan, 0.45)
      baseColor.value.lerp(tint, Math.min(1, dt * 3))

      core.rotation.y += dt * 0.12 * cur.spin
      inner.rotation.x += dt * 0.05 * cur.spin
      shells[0].rotation.y -= dt * 0.18 * cur.spin
      shells[1].rotation.x += dt * 0.09 * cur.spin
      shells[2].rotation.z += dt * 0.06 * cur.spin
      for (const r of rings) {
        r.group.rotation.y += dt * (0.05 + Math.abs(r.speed)) * cur.rings * Math.sign(r.speed || 1)
        ;(r.mat.uniforms.uPulse.value as number) = r.base * (0.6 + 0.6 * cur.rings)
        const a = uTime.value * r.nodeSpeed * cur.rings
        r.node.position.set(Math.cos(a) * r.nodeR, 0, Math.sin(a) * r.nodeR)
      }
      coreGlow.scale.setScalar(0.75 + 0.15 * breathe + cur.surge * 0.6 + audio * 0.5)
      ;(coreGlow.material as THREE.SpriteMaterial).opacity = 0.75 + 0.25 * cur.surge
      ;(coreHalo.material as THREE.SpriteMaterial).opacity = 0.18 + 0.14 * cur.glow + audio * 0.25
      base.rotation.y += dt * 0.04

      // Waves expand while listening or speaking, stronger with the real audio level.
      for (const w of waves) {
        w.t = (w.t + dt * (0.35 + audio * 0.8)) % 1
        w.mesh.visible = cur.waves > 0.02
        const s = 1.05 + w.t * 1.7
        w.mesh.scale.setScalar(s)
        w.mesh.rotation.z = uTime.value * 0.1
        w.mat.uniforms.uLife.value = w.t
        w.mat.uniforms.uAmp.value = cur.waves * (0.25 + audio * 1.6)
      }
      if (emblem.current) {
        const c = new THREE.Vector3(0, 0, 0).project(camera)
        const edge = new THREE.Vector3(0, 1, 0).project(camera)
        const r = Math.abs(edge.y - c.y) / 2
        const e = emblem.current
        e.style.left = `${((c.x + 1) / 2) * 100}%`
        e.style.top = `${((1 - c.y) / 2) * 100}%`
        e.style.height = `${r * 0.56 * 100}%`
        e.style.opacity = String(Math.min(1, 0.75 + 0.25 * cur.glow + cur.surge * 0.4 + audio * 0.3))
      }
    }

    let liteOn = false
    let lastDraw = 0
    const loop = () => {
      raf = requestAnimationFrame(loop)
      if (document.hidden) {
        clock.getDelta()
        return
      }
      // Lighter animations: lowest quality tier, 1x pixels, ~24 fps.
      const lite = isLite()
      if (lite !== liteOn) {
        liteOn = lite
        tier = lite ? 0 : initialTier()
        applyTier()
      }
      if (lite) {
        const t = performance.now()
        if (t - lastDraw < LITE_FRAME_MS) return
        lastDraw = t
      }
      const dt = Math.min(0.05, clock.getDelta())
      step(dt)
      renderer.render(scene, camera)
      // Adapt quality: drop a tier if frames are consistently slow.
      frames++
      if (dt > 1 / 40) slowFrames++
      const now = performance.now()
      if (now > checkAt) {
        if (!liteOn && slowFrames / Math.max(1, frames) > 0.25 && tier > 0) {
          tier = (tier - 1) as 0 | 1
          applyTier()
        }
        frames = slowFrames = 0
        checkAt = now + 3000
      }
    }

    // Reduced motion: no continuous animation; a still frame now and whenever state changes.
    let stopStill: (() => void) | null = null
    if (reduceMotion) {
      const still = () => {
        step(0.016)
        for (let i = 0; i < 40; i++) step(0.05) // settle smoothed values to the current state
        renderer.render(scene, camera)
      }
      still()
      const t = setInterval(() => {
        if (live.current.state !== lastState || live.current.hover) still()
      }, 250)
      stopStill = () => clearInterval(t)
    } else loop()

    const onVis = () => clock.getDelta()
    document.addEventListener('visibilitychange', onVis)
    return () => {
      cancelAnimationFrame(raf)
      stopStill?.()
      document.removeEventListener('visibilitychange', onVis)
      ro.disconnect()
      scene.traverse((o) => {
        const m = o as THREE.Mesh
        m.geometry?.dispose()
        const mat = m.material as THREE.Material | THREE.Material[] | undefined
        if (Array.isArray(mat)) mat.forEach((x) => x.dispose())
        else mat?.dispose()
      })
      tex.dispose()
      renderer.dispose()
      renderer.domElement.remove()
    }
  }, [reduceMotion])

  const busy = state === 'processing' || state === 'executing' || state === 'speaking'
  const click = () => {
    live.current.pressFlash = 1
    if (busy) {
      // Never interrupt an operation by accident: the Stop button does that.
      setBusyHint(true)
      setTimeout(() => setBusyHint(false), 2200)
      return
    }
    onActivate()
  }
  return (
    <button
      type="button"
      onClick={click}
      onPointerEnter={() => (live.current.hover = 1)}
      onPointerLeave={() => (live.current.hover = 0)}
      className="holo-globe relative block h-full w-full cursor-pointer"
      aria-label={busy ? 'JARVIS is busy' : 'Talk to JARVIS'}
      title={busy ? 'Working… (use Stop to interrupt)' : 'Click to talk'}
    >
      <div ref={host} className="absolute inset-0" />
      <svg ref={emblem} viewBox="-60 -60 120 120" className={`holo-emblem pointer-events-none absolute top-1/2 left-1/2 h-[16%] -translate-x-1/2 -translate-y-1/2 ${state === 'error' ? 'is-error' : ''}`} aria-hidden>
        <defs>
          <radialGradient id="core-emb" cx="50%" cy="55%" r="55%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.95" />
            <stop offset="45%" stopColor="var(--accent)" stopOpacity="0.5" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
          </radialGradient>
        </defs>
        <circle r="44" fill="url(#core-emb)" opacity="0.5" />
        <circle r="36" fill="none" stroke="var(--accent)" strokeOpacity="0.55" strokeWidth="1.1" />
        <circle r="41" fill="none" stroke="var(--accent)" strokeOpacity="0.3" strokeWidth="0.7" strokeDasharray="2 3" />
        <polygon points="0,-24 21,13 -21,13" fill="rgba(var(--accent-rgb),0.2)" stroke="#e9fbff" strokeWidth="2.4" strokeLinejoin="round" />
        <polygon points="0,-14 12,7.5 -12,7.5" fill="none" stroke="var(--accent)" strokeOpacity="0.85" strokeWidth="1" />
      </svg>
      {busyHint && <span className="pointer-events-none absolute bottom-[26%] left-1/2 -translate-x-1/2 rounded-sm border border-white/15 bg-black/50 px-2 py-0.5 text-[11.5px] text-muted">Working: use Stop to interrupt</span>}
    </button>
  )
}
