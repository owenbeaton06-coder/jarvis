// The solar system as a live Newtonian N-body simulation (leapfrog in AU, years, solar masses; G = 4π²).
// Distances are to scale (AU); planet sizes are exaggerated (labelled in the assumptions).
import * as THREE from 'three'
import type { VisualState } from '@shared/visual/doc'
import { G_AU, initialBodies, leapfrog, orbitOf, PLANETS, totalEnergy, M_EARTH_IN_SUN, type Body } from '@shared/visual/physics'
import type { Model3D } from '../stage'
import { starfield } from './common'

const TRAIL = 700

export function solarSystemModel(state: VisualState): Model3D {
  const root = new THREE.Group()
  const parts = new Map<string, THREE.Object3D[]>()
  const anchors = new Map<string, THREE.Vector3>()
  root.add(starfield(4000, 1500))
  const sunLight = new THREE.PointLight('#fff2d6', 3, 0, 0)
  root.add(sunLight)

  const sun = new THREE.Mesh(new THREE.SphereGeometry(0.18, 48, 32), new THREE.MeshBasicMaterial({ color: '#ffd36b' }))
  const glow = new THREE.Mesh(new THREE.SphereGeometry(0.3, 32, 16), new THREE.MeshBasicMaterial({ color: '#ffb347', transparent: true, opacity: 0.25, blending: THREE.AdditiveBlending, depthWrite: false }))
  sun.add(glow)
  root.add(sun)
  parts.set('sun', [sun])

  const meshes = new Map<string, THREE.Mesh>()
  const trails = new Map<string, { line: THREE.Line; buf: Float32Array; n: number }>()
  for (const p of PLANETS) {
    const size = 0.05 + 0.035 * Math.log10(p.radiusKm / 1000 + 1) * 3
    const m = new THREE.Mesh(new THREE.SphereGeometry(size, 32, 16), new THREE.MeshStandardMaterial({ color: p.color, roughness: 0.8, emissive: '#000000' }))
    root.add(m)
    meshes.set(p.id, m)
    const buf = new Float32Array(TRAIL * 3)
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(buf, 3))
    g.setDrawRange(0, 0)
    const line = new THREE.Line(g, new THREE.LineBasicMaterial({ color: p.color, transparent: true, opacity: 0.45 }))
    root.add(line)
    trails.set(p.id, { line, buf, n: 0 })
    parts.set(p.id, [m, line])
  }

  let bodies: Body[] = initialBodies(state.params.starMass ?? 1)
  let e0 = totalEnergy(bodies)
  let years = 0
  const reset = (p: Record<string, number>) => {
    bodies = initialBodies(p.starMass ?? 1)
    e0 = totalEnergy(bodies)
    years = 0
    for (const t of trails.values()) {
      t.n = 0
      t.line.geometry.setDrawRange(0, 0)
    }
  }
  const place = () => {
    for (const b of bodies) {
      const pos = new THREE.Vector3(b.x, 0, -b.y)
      if (b.id === 'sun') {
        sun.position.copy(pos)
        sunLight.position.copy(pos)
        anchors.set('sun', pos.clone().add(new THREE.Vector3(0, 0.35, 0)))
        continue
      }
      const m = meshes.get(b.id)!
      m.position.copy(pos)
      anchors.set(b.id, pos.clone().add(new THREE.Vector3(0, 0.2, 0)))
    }
  }
  const pushTrails = () => {
    for (const b of bodies) {
      const t = trails.get(b.id)
      if (!t) continue
      if (t.n === TRAIL) t.buf.copyWithin(0, 3)
      else t.n++
      t.buf.set([b.x, 0, -b.y], (t.n - 1) * 3)
      t.line.geometry.setDrawRange(0, t.n)
      t.line.geometry.attributes.position.needsUpdate = true
    }
  }
  place()
  let sinceTrail = 0
  let latest = state
  const target = (st: VisualState) => bodies.find((b) => b.id === (st.selected && st.selected !== 'sun' ? st.selected : 'earth'))!

  return {
    root,
    parts,
    anchors,
    radius: 2.5,
    frontPolar: 55,
    update(_t, dt, st) {
      latest = st
      if (dt > 0) {
        // Simulated years this frame, integrated in steps small enough for Mercury (≤ 0.0008 yr).
        const simYears = dt * (st.params.years ?? 0.5)
        const steps = Math.min(4000, Math.max(1, Math.ceil(simYears / 0.0008)))
        const h = simYears / steps
        for (let i = 0; i < steps; i++) leapfrog(bodies, h)
        years += simYears
        sinceTrail += simYears
        if (sinceTrail > 0.004) {
          pushTrails()
          sinceTrail = 0
        }
        // A body flung far away is removed from view rather than shrinking the scene.
        for (const b of bodies) if (b.id !== 'sun') meshes.get(b.id)!.visible = !st.hidden.includes(b.id) && Math.hypot(b.x, b.y) < 200
      }
      place()
    },
    onParams(p, prev, st) {
      if (p.starMass !== prev.starMass) bodies[0].m = p.starMass
      const b = target(st)
      if (p.planetMass !== prev.planetMass) b.m = p.planetMass * M_EARTH_IN_SUN
      if (p.distance !== prev.distance || p.velocity !== prev.velocity) {
        // Re-launch the selected planet at that distance, moving perpendicular at velocity × circular speed.
        const s = bodies[0]
        const ang = Math.atan2(b.y - s.y, b.x - s.x)
        const v = Math.sqrt((G_AU * (s.m + b.m)) / p.distance) * p.velocity
        b.x = s.x + p.distance * Math.cos(ang)
        b.y = s.y + p.distance * Math.sin(ang)
        b.vx = s.vx - v * Math.sin(ang)
        b.vy = s.vy + v * Math.cos(ang)
        const t = trails.get(b.id)
        if (t) t.n = 0
      }
      e0 = totalEnergy(bodies)
    },
    restart() {
      reset(latest.params)
    },
    live(st) {
      const b = target(st)
      const o = orbitOf(b, bodies[0])
      const name = PLANETS.find((p) => p.id === b.id)?.label ?? b.id
      const drift = Math.abs((totalEnergy(bodies) - e0) / e0)
      return [
        { label: 'Simulated time', value: `${years.toFixed(2)} years` },
        { label: `${name}: distance`, value: `${o.r.toFixed(3)} AU` },
        { label: `${name}: speed`, value: `${o.speedKms.toFixed(1)} km/s` },
        o.bound ? { label: `${name}: orbit`, value: `a = ${o.a.toFixed(3)} AU, e = ${o.e.toFixed(3)}, period ${o.periodYears.toFixed(3)} yr` } : { label: `${name}: orbit`, value: `unbound (escaping), e = ${o.e.toFixed(2)}` },
        { label: 'Energy drift (accuracy check)', value: drift.toExponential(1) }
      ]
    }
  }
}
