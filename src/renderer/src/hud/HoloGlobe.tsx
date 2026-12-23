// Home-screen centrepiece: a holographic dotted Earth (real coastlines from Natural Earth via the
// bundled land mask), orbit rings, a base platform and the JARVIS emblem. It reacts to JARVIS's
// state (listening, thinking, speaking, error) and is clickable to talk. Renders only while visible;
// no motion with reduced motion.
import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { isLite, LITE_FRAME_MS } from '../lib/perf'
import type { AssistantState } from '@shared/types'
import { LAND_BITS, LAND_H, LAND_W } from './landmask'
import { levels } from '../audio/levels'

const land = (() => {
  const raw = atob(LAND_BITS)
  const bytes = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
  return (lat: number, lon: number) => {
    const row = Math.min(LAND_H - 1, Math.max(0, Math.floor(((90 - lat) / 180) * LAND_H)))
    const col = Math.min(LAND_W - 1, Math.max(0, Math.floor(((lon + 180) / 360) * LAND_W)))
    const k = row * LAND_W + col
    return ((bytes[k >> 3] >> (k & 7)) & 1) === 1
  }
})()

const toVec = (lat: number, lon: number, r: number) => {
  const phi = THREE.MathUtils.degToRad(90 - lat)
  const th = THREE.MathUtils.degToRad(lon + 180)
  return new THREE.Vector3(-r * Math.sin(phi) * Math.cos(th), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(th))
}

function dotTexture(): THREE.Texture {
  const c = document.createElement('canvas')
  c.width = c.height = 32
  const g = c.getContext('2d')!
  const grd = g.createRadialGradient(16, 16, 0, 16, 16, 16)
  grd.addColorStop(0, 'rgba(255,255,255,1)')
  grd.addColorStop(0.4, 'rgba(255,255,255,0.6)')
  grd.addColorStop(1, 'rgba(255,255,255,0)')
  g.fillStyle = grd
  g.fillRect(0, 0, 32, 32)
  return new THREE.CanvasTexture(c)
}

const STATE_COLOR: Record<AssistantState, string> = { idle: '', listening: '#7fe8ff', processing: '#9fb8ff', executing: '#ffb547', speaking: '#7fe8ff', error: '#ff4d5e' }

export function HoloGlobe({ state, reduceMotion, onClick }: { state: AssistantState; reduceMotion: boolean; onClick: () => void }) {
  const host = useRef<HTMLDivElement>(null)
  const emblem = useRef<SVGSVGElement>(null)
  const live = useRef({ state })
  live.current = { state }

  useEffect(() => {
    const el = host.current
    if (!el) return
    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
    } catch {
      return // no WebGL: the emblem overlay alone is shown
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.setClearColor(0x000000, 0)
    el.appendChild(renderer.domElement)
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 100)
    camera.position.set(0, 0.55, 7.4)
    camera.lookAt(0, -0.45, 0)
    const accent = new THREE.Color(getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#3fe6ff')
    const tex = dotTexture()

    const globe = new THREE.Group()
    globe.rotation.z = THREE.MathUtils.degToRad(-12)
    scene.add(globe)
    // Occluding inner sphere (hides the far side's dots) with a faint body colour.
    globe.add(new THREE.Mesh(new THREE.SphereGeometry(0.975, 64, 48), new THREE.MeshBasicMaterial({ color: new THREE.Color('#031424'), transparent: true, opacity: 0.7 })))
    // Dots: land bright, ocean sparse and faint. Spacing keeps dots even towards the poles.
    const landPts: number[] = []
    const seaPts: number[] = []
    for (let lat = -82; lat <= 82; lat += 1.25) {
      const step = 1.25 / Math.max(0.2, Math.cos(THREE.MathUtils.degToRad(lat)))
      for (let lon = -180; lon < 180; lon += step) {
        if (land(lat, lon)) landPts.push(...toVec(lat, lon, 1.0).toArray())
        else if ((Math.round(lat / 1.25) + Math.round(lon / step)) % 6 === 0) seaPts.push(...toVec(lat, lon, 1.0).toArray())
      }
    }
    const mkPoints = (arr: number[], size: number, color: THREE.Color, opacity: number) => {
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3))
      const m = new THREE.PointsMaterial({ size, map: tex, color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending })
      return new THREE.Points(g, m)
    }
    const landDots = mkPoints(landPts, 0.05, accent.clone().lerp(new THREE.Color('#ffffff'), 0.45), 1)
    const seaDots = mkPoints(seaPts, 0.026, accent, 0.3)
    globe.add(landDots, seaDots)
    // Latitude/longitude graticule.
    const gridMat = new THREE.LineBasicMaterial({ color: accent, transparent: true, opacity: 0.08, depthWrite: false })
    for (let lat = -60; lat <= 60; lat += 30) globe.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(Array.from({ length: 121 }, (_, i) => toVec(lat, -180 + i * 3, 1.004))), gridMat))
    for (let lon = -180; lon < 180; lon += 30) globe.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(Array.from({ length: 61 }, (_, i) => toVec(-90 + i * 3, lon, 1.004))), gridMat))
    // Atmosphere: fresnel rim.
    const rimMat = new THREE.ShaderMaterial({
      uniforms: { color: { value: accent.clone() }, strength: { value: 1 } },
      vertexShader: 'varying vec3 vN; varying vec3 vV; void main(){ vec4 mv = modelViewMatrix * vec4(position,1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }',
      fragmentShader: 'uniform vec3 color; uniform float strength; varying vec3 vN; varying vec3 vV; void main(){ float f = pow(1.0 - max(dot(vN, vV), 0.0), 3.4); gl_FragColor = vec4(color, f * 0.75 * strength); }',
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.FrontSide
    })
    scene.add(new THREE.Mesh(new THREE.SphereGeometry(1.06, 64, 48), rimMat))

    // Orbit rings with a travelling light each.
    const orbits: { line: THREE.Line; dot: THREE.Mesh; curve: THREE.EllipseCurve; speed: number; group: THREE.Group }[] = []
    const ringDefs = [
      { a: 2.05, b: 0.62, rx: 1.32, ry: 0.0, rz: 0.16, speed: 0.09 },
      { a: 1.85, b: 0.7, rx: 1.15, ry: 0.5, rz: -0.32, speed: -0.12 },
      { a: 1.6, b: 1.2, rx: 1.45, ry: -0.6, rz: 0.55, speed: 0.15 }
    ]
    for (const d of ringDefs) {
      const curve = new THREE.EllipseCurve(0, 0, d.a, d.b, 0, Math.PI * 2, false, 0)
      const pts = curve.getPoints(200).map((p) => new THREE.Vector3(p.x, p.y, 0))
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: accent, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }))
      const dot = new THREE.Mesh(new THREE.SphereGeometry(0.025, 12, 8), new THREE.MeshBasicMaterial({ color: '#ffffff' }))
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: accent, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }))
      glow.scale.setScalar(0.22)
      dot.add(glow)
      const group = new THREE.Group()
      group.rotation.set(d.rx, d.ry, d.rz)
      group.add(line, dot)
      scene.add(group)
      orbits.push({ line, dot, curve, speed: d.speed, group })
    }

    // Base platform: concentric rings under the globe.
    const base = new THREE.Group()
    base.position.y = -1.45
    for (const [r, w, o] of [
      [0.9, 0.012, 0.6],
      [1.25, 0.02, 0.45],
      [1.6, 0.008, 0.35],
      [2.0, 0.03, 0.18],
      [2.5, 0.006, 0.2]
    ] as const) {
      const ring = new THREE.Mesh(new THREE.RingGeometry(r, r + w, 128), new THREE.MeshBasicMaterial({ color: accent, transparent: true, opacity: o, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false }))
      ring.rotation.x = -Math.PI / 2
      base.add(ring)
    }
    const floor = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: accent, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false }))
    floor.scale.set(4.2, 0.7, 1)
    base.add(floor)
    scene.add(base)

    // Sparse stars.
    const stars: number[] = []
    for (let i = 0; i < 260; i++) {
      const v = new THREE.Vector3((Math.random() - 0.5) * 16, (Math.random() - 0.5) * 8, -2 - Math.random() * 6)
      stars.push(...v.toArray())
    }
    scene.add(mkPoints(stars, 0.035, accent, 0.4))

    const resize = () => {
      const w = el.clientWidth || 1
      const h = el.clientHeight || 1
      renderer.setSize(w, h, false)
      renderer.domElement.style.width = '100%'
      renderer.domElement.style.height = '100%'
      camera.aspect = w / h
      // Keep the globe and its rings in frame on narrow or short areas.
      camera.position.z = 7.4 * Math.max(1, 1.25 / camera.aspect) * Math.max(1, 360 / h)
      camera.updateProjectionMatrix()
    }
    const ro = new ResizeObserver(resize)
    ro.observe(el)
    resize()

    const clock = new THREE.Clock()
    let raf = 0
    const tint = new THREE.Color()
    let liteOn = false
    let lastDraw = 0
    const loop = () => {
      raf = requestAnimationFrame(loop)
      if (document.hidden) return
      const lite = isLite()
      if (lite !== liteOn) {
        liteOn = lite
        renderer.setPixelRatio(lite ? 1 : Math.min(window.devicePixelRatio, 2))
        resize()
      }
      if (lite) {
        const now = performance.now()
        if (now - lastDraw < LITE_FRAME_MS) return
        lastDraw = now
      }
      const dt = Math.min(0.05, clock.getDelta())
      const t = clock.elapsedTime
      const st = live.current.state
      const lv = st === 'speaking' ? levels.tts : st === 'listening' ? levels.mic : 0
      const busy = st === 'processing' || st === 'executing'
      tint.set(STATE_COLOR[st] || accent)
      ;(landDots.material as THREE.PointsMaterial).color.lerp(tint.clone().lerp(new THREE.Color('#ffffff'), 0.3), 0.08)
      rimMat.uniforms.color.value.lerp(tint, 0.08)
      const pulse = st === 'speaking' ? 1 + lv * 0.9 : st === 'listening' ? 1.1 + lv * 0.8 + Math.sin(t * 5) * 0.08 : 1
      rimMat.uniforms.strength.value += (pulse - rimMat.uniforms.strength.value) * 0.2
      if (!reduceMotion) {
        globe.rotation.y += dt * (busy ? 0.35 : 0.09)
        for (const o of orbits) {
          const f = (((t * o.speed * (busy ? 2.4 : 1)) % 1) + 1) % 1
          const p = o.curve.getPoint(f)
          o.dot.position.set(p.x, p.y, 0)
        }
        base.rotation.y += dt * 0.05
      }
      renderer.render(scene, camera)
      // Keep the emblem on the globe's centre at its projected size.
      const e = emblem.current
      if (e) {
        const c = new THREE.Vector3(0, 0, 0).project(camera)
        const edge = new THREE.Vector3(0, 1, 0).project(camera)
        const r = Math.abs(edge.y - c.y) / 2 // fraction of height
        e.style.left = `${((c.x + 1) / 2) * 100}%`
        e.style.top = `${((1 - c.y) / 2) * 100}%`
        e.style.height = `${r * 0.62 * 100}%`
      }
    }
    loop()
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      scene.traverse((o) => {
        const m = o as THREE.Mesh
        m.geometry?.dispose()
      })
      renderer.dispose()
      renderer.domElement.remove()
    }
  }, [reduceMotion])

  return (
    <button type="button" onClick={onClick} className="holo-globe relative block h-full w-full cursor-pointer" aria-label="Talk to JARVIS">
      <div ref={host} className="absolute inset-0" />
      {/* The emblem sits at the globe's centre. */}
      <svg ref={emblem} viewBox="-60 -60 120 120" className={`holo-emblem pointer-events-none absolute top-1/2 left-1/2 h-[17%] -translate-x-1/2 -translate-y-1/2 ${state === 'error' ? 'is-error' : ''}`} aria-hidden>
        <defs>
          <radialGradient id="emb" cx="50%" cy="55%" r="55%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.95" />
            <stop offset="45%" stopColor="var(--accent)" stopOpacity="0.55" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
          </radialGradient>
        </defs>
        <circle r="52" fill="url(#emb)" opacity="0.55" />
        <circle r="40" fill="none" stroke="var(--accent)" strokeOpacity="0.55" strokeWidth="1.2" />
        <circle r="46" fill="none" stroke="var(--accent)" strokeOpacity="0.25" strokeWidth="0.8" strokeDasharray="3 4" />
        <polygon points="0,-26 23,14 -23,14" fill="rgba(var(--accent-rgb),0.18)" stroke="#e9fbff" strokeWidth="2.4" strokeLinejoin="round" />
        <polygon points="0,-15 13,8 -13,8" fill="none" stroke="var(--accent)" strokeOpacity="0.8" strokeWidth="1" />
      </svg>
    </button>
  )
}
