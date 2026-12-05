// A globe for spatial questions: latitude/longitude grid, labelled points and great-circle arcs with
// their surface distances (haversine, mean Earth radius 6,371 km). No coastline basemap is bundled.
import * as THREE from 'three'
import type { VisualState } from '@shared/visual/doc'
import type { GlobeSpec } from '@shared/visual/spec'
import type { z } from 'zod'
import type { Model3D } from '../stage'
import { starfield } from './common'

type Spec = z.infer<typeof GlobeSpec>
const R = 4
const toVec = (lat: number, lon: number, r = R) => {
  const phi = THREE.MathUtils.degToRad(90 - lat)
  const th = THREE.MathUtils.degToRad(lon + 180)
  return new THREE.Vector3(-r * Math.sin(phi) * Math.cos(th), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(th))
}
export const haversineKm = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => {
  const d = THREE.MathUtils.degToRad
  const h = Math.sin(d(b.lat - a.lat) / 2) ** 2 + Math.cos(d(a.lat)) * Math.cos(d(b.lat)) * Math.sin(d(b.lon - a.lon) / 2) ** 2
  return 2 * 6371 * Math.asin(Math.sqrt(h))
}

export function globeModel(spec: Spec, _state: VisualState): Model3D {
  const root = new THREE.Group()
  const parts = new Map<string, THREE.Object3D[]>()
  const anchors = new Map<string, THREE.Vector3>()
  root.add(starfield(2500))
  root.add(new THREE.HemisphereLight('#ffffff', '#223344', 1.2))
  const earth = new THREE.Group()
  root.add(earth)
  earth.add(new THREE.Mesh(new THREE.SphereGeometry(R, 64, 48), new THREE.MeshStandardMaterial({ color: '#0d3b66', roughness: 0.9, transparent: true, opacity: 0.92 })))
  const gridMat = new THREE.LineBasicMaterial({ color: '#3fe6ff', transparent: true, opacity: 0.18 })
  for (let lat = -60; lat <= 60; lat += 30) earth.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(Array.from({ length: 121 }, (_, i) => toVec(lat, -180 + i * 3, R * 1.002))), gridMat))
  for (let lon = -180; lon < 180; lon += 30) earth.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(Array.from({ length: 61 }, (_, i) => toVec(-90 + i * 3, lon, R * 1.002))), gridMat))
  for (const p of spec.points) {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.07, 16, 12), new THREE.MeshStandardMaterial({ color: '#ffd27a', emissive: '#ff9f1a', emissiveIntensity: 0.6 }))
    m.position.copy(toVec(p.lat, p.lon, R * 1.01))
    earth.add(m)
    parts.set(p.id, [m])
    anchors.set(p.id, toVec(p.lat, p.lon, R * 1.08))
  }
  for (const a of spec.arcs) {
    const A = spec.points.find((p) => p.id === a.from)!
    const B = spec.points.find((p) => p.id === a.to)!
    const va = toVec(A.lat, A.lon).normalize()
    const vb = toVec(B.lat, B.lon).normalize()
    const pts = Array.from({ length: 65 }, (_, i) => {
      const t = i / 64
      const v = va.clone().lerp(vb, t).normalize()
      return v.multiplyScalar(R * (1.01 + 0.15 * Math.sin(Math.PI * t)))
    })
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: '#ff7a3d' }))
    line.userData.noPick = true
    line.userData.km = haversineKm(A, B)
    earth.add(line)
  }
  return {
    root,
    parts,
    anchors,
    radius: R * 1.3,
    frontPolar: 70,
    update(t) {
      earth.rotation.y = t * 0.05
      // Anchors rotate with the globe.
      for (const p of spec.points) anchors.set(p.id, toVec(p.lat, p.lon, R * 1.08).applyAxisAngle(new THREE.Vector3(0, 1, 0), earth.rotation.y))
    }
  }
}
