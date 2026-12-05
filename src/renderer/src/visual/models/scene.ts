// Generic 3D scenes described by the AI: validated primitives (no code), optional circular orbits and
// spin, links drawn as lines. Always labelled as conceptual or approximate (never "simulation").
import * as THREE from 'three'
import type { VisualState } from '@shared/visual/doc'
import type { SceneSpec } from '@shared/visual/spec'
import type { z } from 'zod'
import type { Model3D } from '../stage'
import { starfield } from './common'

type Spec = z.infer<typeof SceneSpec>

function geometry(shape: Spec['objects'][number]['shape'], size: number | [number, number, number]): THREE.BufferGeometry {
  const s = Array.isArray(size) ? size : [size, size, size]
  switch (shape) {
    case 'box':
      return new THREE.BoxGeometry(s[0], s[1], s[2])
    case 'cylinder':
      return new THREE.CylinderGeometry(s[0] / 2, s[0] / 2, s[1], 48)
    case 'cone':
      return new THREE.ConeGeometry(s[0] / 2, s[1], 48)
    case 'torus':
      return new THREE.TorusGeometry(s[0] / 2, Math.max(0.02, s[1] / 8), 24, 96)
    case 'ring':
      return new THREE.RingGeometry(s[0] / 2 - Math.max(0.02, s[1] / 10), s[0] / 2, 96)
    default:
      return new THREE.SphereGeometry(s[0] / 2, 48, 32)
  }
}

export function sceneModel(spec: Spec, _state: VisualState): Model3D {
  const root = new THREE.Group()
  const parts = new Map<string, THREE.Object3D[]>()
  const anchors = new Map<string, THREE.Vector3>()
  root.add(starfield(2500))
  const key = new THREE.DirectionalLight('#ffffff', 2)
  key.position.set(6, 10, 8)
  root.add(key, new THREE.HemisphereLight('#bfe8ff', '#101820', 0.8))
  const meshes = new Map<string, THREE.Mesh>()
  for (const o of spec.objects) {
    const mat = new THREE.MeshStandardMaterial({ color: o.color, emissive: o.emissive ? o.color : '#000000', emissiveIntensity: o.emissive ? 0.9 : 1, transparent: o.opacity < 1, opacity: o.opacity, side: o.shape === 'ring' ? THREE.DoubleSide : THREE.FrontSide, roughness: 0.55 })
    const m = new THREE.Mesh(geometry(o.shape, o.size), mat)
    if (o.shape === 'ring') m.rotation.x = -Math.PI / 2
    m.position.set(...o.position)
    root.add(m)
    meshes.set(o.id, m)
    parts.set(o.id, [m])
  }
  const linkLines: { line: THREE.Line; from: string; to: string }[] = []
  for (const l of spec.links) {
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), new THREE.LineBasicMaterial({ color: '#7fd8ff', transparent: true, opacity: 0.6 }))
    line.userData.noPick = true
    root.add(line)
    linkLines.push({ line, from: l.from, to: l.to })
  }
  const box = new THREE.Box3()
  for (const m of meshes.values()) box.expandByObject(m)
  for (const o of spec.objects) if (o.orbit) box.expandByPoint(new THREE.Vector3(o.orbit.radius, 0, o.orbit.radius))
  const radius = Math.max(1, box.getBoundingSphere(new THREE.Sphere()).radius)
  const size = (o: Spec['objects'][number]) => (Array.isArray(o.size) ? Math.max(...o.size) : o.size)
  const place = (t: number) => {
    // Parents first, so an orbit around a moving object follows it.
    for (const o of spec.objects) {
      const m = meshes.get(o.id)!
      if (o.orbit) {
        const c = o.orbit.around ? meshes.get(o.orbit.around)!.position : new THREE.Vector3()
        const a = (t / o.orbit.period) * Math.PI * 2
        m.position.set(c.x + o.orbit.radius * Math.cos(a), c.y, c.z + o.orbit.radius * Math.sin(a))
      }
      if (o.spin) m.rotation.y = t * o.spin
      anchors.set(o.id, m.position.clone().add(new THREE.Vector3(0, size(o) / 2 + 0.15, 0)))
    }
    for (const l of linkLines) {
      const a = meshes.get(l.from)!.position
      const b = meshes.get(l.to)!.position
      l.line.geometry.setFromPoints([a, b])
    }
  }
  place(0)
  return { root, parts, anchors, radius, frontPolar: 65, update: (t) => place(t) }
}
