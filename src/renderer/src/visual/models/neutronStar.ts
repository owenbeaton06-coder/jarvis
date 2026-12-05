// Neutron star, in units of its own Schwarzschild radius (so it compares to scale with a black hole of
// the same mass). Dipole field lines r = L sin²θ around a magnetic axis tilted from the spin axis;
// beams along the magnetic poles. Spin is slowed for display (log-mapped from the real period).
import * as THREE from 'three'
import type { VisualState } from '@shared/visual/doc'
import { neutronStar } from '@shared/visual/physics'
import type { Model3D } from '../stage'
import { starfield } from './common'

export function neutronStarModel(state: VisualState): Model3D {
  const root = new THREE.Group()
  const parts = new Map<string, THREE.Object3D[]>()
  const anchors = new Map<string, THREE.Vector3>()
  root.add(starfield(3000))
  root.add(new THREE.PointLight('#bfe8ff', 40, 0, 1.2))
  const key = new THREE.DirectionalLight('#ffffff', 1.2)
  key.position.set(5, 8, 6)
  root.add(key)

  const spinGroup = new THREE.Group() // rotates about the spin (Y) axis
  const magGroup = new THREE.Group() // tilted magnetic frame inside it
  spinGroup.add(magGroup)
  root.add(spinGroup)

  const starMat = new THREE.MeshStandardMaterial({ color: '#cfe9ff', emissive: '#6fb6ff', emissiveIntensity: 0.6, roughness: 0.35, metalness: 0.1 })
  const star = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 48), starMat)
  spinGroup.add(star)
  parts.set('star', [star])

  const rsShell = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), new THREE.MeshBasicMaterial({ color: '#ffffff', wireframe: true, transparent: true, opacity: 0.12 }))
  root.add(rsShell)
  parts.set('schwarzschild-sphere', [rsShell])
  anchors.set('schwarzschild-sphere', new THREE.Vector3(0.7, 0.7, 0))

  // Field lines in the magnetic frame (axis = +Y of magGroup).
  const field = new THREE.Group()
  const lineMat = new THREE.LineBasicMaterial({ color: '#7fd8ff', transparent: true, opacity: 0.55 })
  const buildField = (R: number) => {
    field.clear()
    for (const L of [1.6, 2.4, 3.5, 5]) {
      for (let k = 0; k < 8; k++) {
        const phi = (k / 8) * Math.PI * 2
        const pts: THREE.Vector3[] = []
        for (let i = 0; i <= 80; i++) {
          const th = 0.02 + (i / 80) * (Math.PI - 0.04)
          const r = L * R * Math.sin(th) ** 2
          if (r < R) continue
          pts.push(new THREE.Vector3(r * Math.sin(th) * Math.cos(phi), r * Math.cos(th), r * Math.sin(th) * Math.sin(phi)))
        }
        if (pts.length > 2) field.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), lineMat))
      }
    }
  }
  magGroup.add(field)
  parts.set('magnetic-field', [field])

  // Beams along the magnetic poles.
  const beamMat = new THREE.MeshBasicMaterial({ color: '#b8f0ff', transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
  const beams = new THREE.Group()
  for (const s of [1, -1]) {
    const cone = new THREE.Mesh(new THREE.ConeGeometry(1.4, 14, 32, 1, true), beamMat)
    cone.position.y = s * 8
    cone.rotation.x = s > 0 ? Math.PI : 0
    beams.add(cone)
  }
  magGroup.add(beams)
  parts.set('beams', [beams])

  const axis = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, -12, 0), new THREE.Vector3(0, 12, 0)]), new THREE.LineDashedMaterial({ color: '#ffd27a', dashSize: 0.5, gapSize: 0.35 }))
  axis.computeLineDistances()
  root.add(axis)
  parts.set('spin-axis', [axis])
  anchors.set('spin-axis', new THREE.Vector3(0, 11, 0))

  let R = 3
  const apply = (p: Record<string, number>) => {
    const n = neutronStar(p.mass, p.radius, p.spin)
    R = Math.max(1.02, n.radiusOverRs)
    star.scale.setScalar(R)
    buildField(R)
    magGroup.rotation.z = THREE.MathUtils.degToRad(p.tilt ?? 30)
    anchors.set('star', new THREE.Vector3(R * 0.8, R * 0.8, 0))
    anchors.set('magnetic-field', new THREE.Vector3(R * 3, R * 1.2, 0))
    anchors.set('beams', new THREE.Vector3(0, 9, 3))
  }
  apply(state.params)
  // Display spin: a real 1.5 ms … 10 s period mapped to 0.15 … 2.5 turns per second (log scale).
  const spinRate = (period: number) => {
    const x = (Math.log10(period) - Math.log10(0.0015)) / (Math.log10(10) - Math.log10(0.0015))
    return Math.PI * 2 * (2.5 - 2.35 * THREE.MathUtils.clamp(x, 0, 1))
  }
  return {
    root,
    parts,
    anchors,
    radius: 6,
    frontPolar: 75,
    update(t, _dt, st) {
      spinGroup.rotation.y = t * spinRate(st.params.spin)
    },
    onParams(p) {
      apply(p)
    },
    dispose() {
      field.clear()
    }
  }
}
