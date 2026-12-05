// Black hole (Schwarzschild), drawn in units of r_s. Background stars are lensed with the point-mass
// thin-lens equation β = θ − θ_E²/θ and magnification μ = |1 − (θ_E/θ)⁴|⁻¹; rays with impact parameter
// below b_c = 3√3/2 r_s are captured (the shadow). The disk orbits with Keplerian Ω ∝ r^−3/2 from the
// ISCO outward, brightness from the thin-disk temperature profile T ∝ r^−3/4 and Doppler beaming δ³.
import * as THREE from 'three'
import type { VisualState } from '@shared/visual/doc'
import type { Model3D } from '../stage'
import { heatColor, ring, softDot, starfield } from './common'

const SHADOW = (3 * Math.sqrt(3)) / 2

const lensVert = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.999, 1.0); }`
const lensFrag = `
uniform sampler2D tSky; uniform vec2 uCenter; uniform vec2 uRes; uniform float uRs; uniform float uThetaE; uniform float uShadow; uniform float uOn;
varying vec2 vUv;
void main(){
  vec2 p = vUv * uRes; vec2 c = uCenter * uRes; vec2 d = p - c; float th = length(d);
  if (uOn < 0.5) { gl_FragColor = texture2D(tSky, vUv); return; }
  if (th < uShadow * uRs) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
  float te = uThetaE * uRs;
  float beta = th - te * te / th;              // lens equation (negative = image on the far side)
  vec2 src = c + d / th * beta;
  vec2 uv = src / uRes;
  vec3 col = (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) ? vec3(0.0) : texture2D(tSky, uv).rgb;
  float mu = 1.0 / abs(1.0 - pow(te / th, 4.0));  // point-lens magnification
  gl_FragColor = vec4(col * clamp(mu, 0.0, 8.0), 1.0);
}`

export function blackHoleModel(state: VisualState): Model3D {
  const root = new THREE.Group()
  const parts = new Map<string, THREE.Object3D[]>()
  const anchors = new Map<string, THREE.Vector3>()

  // Sky rendered into a texture, then lensed onto a full-screen quad behind everything.
  const skyScene = new THREE.Scene()
  skyScene.background = new THREE.Color('#010205')
  skyScene.add(starfield())
  const rt = new THREE.WebGLRenderTarget(16, 16, { colorSpace: THREE.SRGBColorSpace })
  const lensMat = new THREE.ShaderMaterial({
    vertexShader: lensVert,
    fragmentShader: lensFrag,
    uniforms: { tSky: { value: rt.texture }, uCenter: { value: new THREE.Vector2(0.5, 0.5) }, uRes: { value: new THREE.Vector2(1, 1) }, uRs: { value: 10 }, uThetaE: { value: state.params.ring ?? 4 }, uShadow: { value: SHADOW }, uOn: { value: 1 } },
    depthWrite: false,
    depthTest: false
  })
  const lensQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), lensMat)
  lensQuad.frustumCulled = false
  lensQuad.renderOrder = -1
  lensQuad.userData.noPick = true
  root.add(lensQuad)
  parts.set('lensed-sky', [lensQuad])
  anchors.set('lensed-sky', new THREE.Vector3(9, 6, 0))

  // Event horizon: perfectly black.
  const horizon = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 48), new THREE.MeshBasicMaterial({ color: 0x000000 }))
  horizon.material.userData.keepColor = true
  root.add(horizon)
  const horizonRing = ring(1, '#3fe6ff', { opacity: 0.0 })
  root.add(horizonRing)
  parts.set('event-horizon', [horizon, horizonRing])
  anchors.set('event-horizon', new THREE.Vector3(0, 1.05, 0))

  // Photon sphere (1.5 r_s): faint shell plus its equator.
  const photon = new THREE.Mesh(new THREE.SphereGeometry(1.5, 48, 32), new THREE.MeshBasicMaterial({ color: '#ffd27a', wireframe: true, transparent: true, opacity: 0.06 }))
  const photonRing = ring(1.5, '#ffd27a', { dashed: true, opacity: 0.55 })
  root.add(photon, photonRing)
  parts.set('photon-sphere', [photon, photonRing])
  anchors.set('photon-sphere', new THREE.Vector3(1.5, 0.4, 0))

  // Shadow outline: a camera-facing circle at b_c ≈ 2.6 r_s.
  const shadowRing = new THREE.Mesh(new THREE.RingGeometry(SHADOW - 0.02, SHADOW + 0.02, 128), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.12, side: THREE.DoubleSide, depthWrite: false }))
  root.add(shadowRing)
  parts.set('shadow', [shadowRing])
  anchors.set('shadow', new THREE.Vector3(-SHADOW, SHADOW * 0.6, 0))

  // ISCO (3 r_s).
  const isco = ring(3, '#ff7a3d', { dashed: true, opacity: 0.7 })
  root.add(isco)
  parts.set('isco', [isco])
  anchors.set('isco', new THREE.Vector3(-3, 0.25, 0))

  // Continuous disk: Shakura–Sunyaev temperature T ∝ r^−3/4 (1 − √(r_in/r))^1/4 (zero torque at the ISCO,
  // so it peaks just outside), brightness × Doppler beaming δ³ toward the camera, streaks orbiting at Ω ∝ r^−3/2.
  const diskMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: { uCam: { value: new THREE.Vector3(0, 0, 30) }, uTime: { value: 0 } },
    vertexShader: `varying vec3 vPos; void main(){ vPos = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `
      uniform vec3 uCam; uniform float uTime; varying vec3 vPos;
      float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      void main(){
        float r = length(vPos.xy);
        float a = atan(vPos.y, vPos.x);
        float T = pow(r / 3.0, -0.75) * pow(max(0.0, 1.0 - sqrt(3.0 / r)), 0.25) * 1.9;
        // orbital velocity direction (prograde) and speed β = √(1/2r) in units of r_s
        vec3 p3 = vec3(vPos.x, 0.0, -vPos.y);
        vec3 v = normalize(vec3(-sin(a), 0.0, -cos(a)));
        float beta = sqrt(0.5 / r);
        float cosv = dot(v, normalize(uCam - p3));
        float delta = 1.0 / (inversesqrt(1.0 - beta * beta) * (1.0 - beta * cosv));
        float beam = clamp(pow(delta, 3.0), 0.0, 3.5);
        // turbulence that moves with the gas
        float ph = a + uTime * pow(r / 3.0, -1.5);
        float streak = 0.6 + 0.4 * sin(ph * 9.0 + r * 2.3) * sin(ph * 4.0 - r * 1.7 + hash(vec2(floor(r * 6.0), 0.0)) * 6.28);
        vec3 col = mix(vec3(1.0, 0.32, 0.08), vec3(1.0, 0.93, 0.8), clamp(T, 0.0, 1.0));
        float edge = smoothstep(14.0, 11.0, r);
        float I = T * beam * streak * edge;
        gl_FragColor = vec4(col * I, clamp(I, 0.0, 1.0));
      }`
  })
  const diskSheet = new THREE.Mesh(new THREE.RingGeometry(3, 14, 256, 32), diskMat)
  diskSheet.rotation.x = -Math.PI / 2
  diskSheet.material.userData.keepColor = true
  root.add(diskSheet)

  // Accretion disk particles from the ISCO to 14 r_s.
  const N = 5000
  const rIn = 3
  const rOut = 14
  const radius = new Float32Array(N)
  const angle = new Float32Array(N)
  const height = new Float32Array(N)
  const pos = new Float32Array(N * 3)
  const col = new Float32Array(N * 3)
  for (let i = 0; i < N; i++) {
    // More particles near the inner edge (surface density falls with radius).
    radius[i] = rIn + (rOut - rIn) * Math.pow(Math.random(), 1.8)
    angle[i] = Math.random() * Math.PI * 2
    height[i] = (Math.random() - 0.5) * 0.08 * radius[i] * 0.15
  }
  const dg = new THREE.BufferGeometry()
  dg.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  dg.setAttribute('color', new THREE.BufferAttribute(col, 3))
  const disk = new THREE.Points(dg, new THREE.PointsMaterial({ size: 0.11, map: softDot(), vertexColors: true, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false }))
  disk.material.userData.keepColor = true
  root.add(disk)
  parts.set('accretion-disk', [diskSheet, disk])
  anchors.set('accretion-disk', new THREE.Vector3(9, 0.3, 0))

  const tmp = new THREE.Color()
  const toCam = new THREE.Vector3()
  const vel = new THREE.Vector3()
  let camPos = new THREE.Vector3(0, 0, 30)

  const updateDisk = (t: number) => {
    const p = dg.attributes.position.array as Float32Array
    const c = dg.attributes.color.array as Float32Array
    for (let i = 0; i < N; i++) {
      const r = radius[i]
      // Keplerian angular speed in units where Ω(3 r_s) ≈ 1 rad per animation second.
      const om = Math.pow(r / 3, -1.5)
      const a = angle[i] + om * t
      const x = r * Math.cos(a)
      const z = r * Math.sin(a)
      p[i * 3] = x
      p[i * 3 + 1] = height[i]
      p[i * 3 + 2] = z
      // Orbital speed β = v/c = √(r_s / 2r) (Newtonian, in units of r_s) and Doppler beaming δ³ toward the camera.
      const beta = Math.sqrt(1 / (2 * r))
      vel.set(-Math.sin(a), 0, Math.cos(a))
      toCam.set(camPos.x - x, camPos.y - height[i], camPos.z - z).normalize()
      const cos = vel.dot(toCam)
      const gamma = 1 / Math.sqrt(1 - beta * beta)
      const delta = 1 / (gamma * (1 - beta * cos))
      const temp = Math.min(1, 1.9 * Math.pow(r / rIn, -0.75) * Math.pow(Math.max(0, 1 - Math.sqrt(rIn / r)), 0.25)) // thin-disk profile
      heatColor(temp * 0.9, tmp)
      const b = Math.min(3, Math.pow(delta, 3)) * (0.35 + 0.65 * temp)
      c[i * 3] = tmp.r * b
      c[i * 3 + 1] = tmp.g * b
      c[i * 3 + 2] = tmp.b * b
    }
    dg.attributes.position.needsUpdate = true
    dg.attributes.color.needsUpdate = true
  }

  const ndc = new THREE.Vector3()
  const up = new THREE.Vector3()
  let lensOn = true
  return {
    root,
    parts,
    anchors,
    radius: 6,
    frontPolar: state.params.inclination ?? 75,
    update(t, _dt, st) {
      lensOn = !st.hidden.includes('lensed-sky')
      updateDisk(t)
      diskMat.uniforms.uTime.value = t
      lensMat.uniforms.uThetaE.value = st.params.ring ?? 4
    },
    prerender(renderer, camera) {
      camPos = camera.position.clone()
      diskMat.uniforms.uCam.value.copy(camPos)
      shadowRing.quaternion.copy(camera.quaternion)
      const size = renderer.getDrawingBufferSize(new THREE.Vector2())
      if (rt.width !== size.x || rt.height !== size.y) rt.setSize(size.x, size.y)
      renderer.setRenderTarget(rt)
      renderer.render(skyScene, camera)
      // Where the hole is on screen and how many pixels one r_s spans there.
      ndc.set(0, 0, 0).project(camera)
      const cx = (ndc.x + 1) / 2
      const cy = (ndc.y + 1) / 2
      up.set(0, 1, 0).applyQuaternion(camera.quaternion)
      const edge = up.clone().project(camera)
      const rsPx = Math.hypot(((edge.x - ndc.x) / 2) * size.x, ((edge.y - ndc.y) / 2) * size.y)
      const behind = ndc.z > 1
      lensMat.uniforms.uCenter.value.set(cx, cy)
      lensMat.uniforms.uRes.value.set(size.x, size.y)
      lensMat.uniforms.uRs.value = rsPx
      lensMat.uniforms.uOn.value = lensOn && !behind ? 1 : 0
    },
    onParams() {
      // Geometry is in units of r_s, so mass changes the physical numbers (panel), not the picture.
    },
    dispose() {
      rt.dispose()
      skyScene.traverse((o) => {
        ;(o as THREE.Points).geometry?.dispose()
        const m = (o as THREE.Points).material as THREE.Material | undefined
        m?.dispose()
      })
    }
  }
}
