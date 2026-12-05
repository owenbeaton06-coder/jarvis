// The science behind the built-in models: real constants and equations, in SI unless stated.
// Everything here is plain math, unit-tested against known values.

export const G = 6.6743e-11 // m³ kg⁻¹ s⁻²
export const C = 299_792_458 // m/s
export const M_SUN = 1.98847e30 // kg
export const HBAR = 1.054571817e-34 // J s
export const K_B = 1.380649e-23 // J/K
export const AU = 1.495978707e11 // m
export const M_EARTH_IN_SUN = 3.003489e-6

/** Schwarzschild radius r_s = 2GM/c² (m). */
export const schwarzschildRadius = (massKg: number) => (2 * G * massKg) / (C * C)

/** Non-rotating black hole derived quantities for a mass in solar masses. */
export function blackHole(massSun: number) {
  const M = massSun * M_SUN
  const rs = schwarzschildRadius(M)
  const photonSphere = 1.5 * rs
  const isco = 3 * rs
  // Shadow (critical impact parameter) b_c = (3√3/2) r_s.
  const shadow = ((3 * Math.sqrt(3)) / 2) * rs
  const hawkingK = (HBAR * C ** 3) / (8 * Math.PI * G * M * K_B)
  const iscoPeriod = 2 * Math.PI * Math.sqrt(isco ** 3 / (G * M)) // s (coordinate time, Newtonian form)
  return { rsKm: rs / 1000, photonSphereKm: photonSphere / 1000, iscoKm: isco / 1000, shadowKm: shadow / 1000, hawkingK, iscoPeriodS: iscoPeriod }
}

/** Neutron star: compactness, surface gravity (with the GR redshift factor), escape speed, density. */
export function neutronStar(massSun: number, radiusKm: number, spinPeriodS: number) {
  const M = massSun * M_SUN
  const R = radiusKm * 1000
  const rs = schwarzschildRadius(M)
  const compactness = (G * M) / (R * C * C)
  const factor = 1 / Math.sqrt(1 - rs / R)
  return {
    rsKm: rs / 1000,
    radiusOverRs: R / rs,
    compactness,
    surfaceGravity: ((G * M) / (R * R)) * factor, // m/s²
    escapeFractionC: Math.sqrt((2 * G * M) / R) / C,
    densityKgM3: M / ((4 / 3) * Math.PI * R ** 3),
    equatorSpeedFractionC: (2 * Math.PI * R) / spinPeriodS / C,
    isBlackHoleAlready: R <= rs
  }
}

// ---- Solar system (Newtonian N-body in AU, years and solar masses: G = 4π²) ----

export const G_AU = 4 * Math.PI * Math.PI

/** J2000 orbital elements (JPL "Approximate Positions of the Planets") and physical data (NASA fact sheet). */
export const PLANETS = [
  { id: 'mercury', label: 'Mercury', a: 0.3871, e: 0.20563, peri: 77.457, massEarth: 0.0553, radiusKm: 2440, color: '#a8a29e' },
  { id: 'venus', label: 'Venus', a: 0.72333, e: 0.00678, peri: 131.6, massEarth: 0.815, radiusKm: 6052, color: '#e8c48a' },
  { id: 'earth', label: 'Earth', a: 1.0, e: 0.01671, peri: 102.94, massEarth: 1, radiusKm: 6371, color: '#4d9fff' },
  { id: 'mars', label: 'Mars', a: 1.52371, e: 0.09339, peri: -23.94, massEarth: 0.107, radiusKm: 3390, color: '#e0603a' },
  { id: 'jupiter', label: 'Jupiter', a: 5.20289, e: 0.04839, peri: 14.73, massEarth: 317.8, radiusKm: 69911, color: '#d9a066' },
  { id: 'saturn', label: 'Saturn', a: 9.53668, e: 0.05386, peri: 92.6, massEarth: 95.2, radiusKm: 58232, color: '#e3cf8f' },
  { id: 'uranus', label: 'Uranus', a: 19.18917, e: 0.04726, peri: 170.95, massEarth: 14.5, radiusKm: 25362, color: '#8fd3e0' },
  { id: 'neptune', label: 'Neptune', a: 30.06992, e: 0.00859, peri: 44.96, massEarth: 17.1, radiusKm: 24622, color: '#4f6ddc' }
] as const

export interface Body {
  id: string
  m: number // solar masses
  x: number
  y: number
  vx: number
  vy: number
}

/** Start each planet at perihelion r = a(1−e), moving perpendicular at the vis-viva speed v² = GM(2/r − 1/a). */
export function initialBodies(starMass: number, overrides: Record<string, { a?: number; vFactor?: number; massEarth?: number }> = {}): Body[] {
  const bodies: Body[] = [{ id: 'sun', m: starMass, x: 0, y: 0, vx: 0, vy: 0 }]
  for (const p of PLANETS) {
    const o = overrides[p.id] ?? {}
    const a = o.a ?? p.a
    const r = a * (1 - p.e)
    const v = Math.sqrt(G_AU * starMass * (2 / r - 1 / a)) * (o.vFactor ?? 1)
    const th = (p.peri * Math.PI) / 180
    bodies.push({ id: p.id, m: (o.massEarth ?? p.massEarth) * M_EARTH_IN_SUN, x: r * Math.cos(th), y: r * Math.sin(th), vx: -v * Math.sin(th), vy: v * Math.cos(th) })
  }
  // Remove net momentum so the system's centre of mass stays put.
  const M = bodies.reduce((s, b) => s + b.m, 0)
  const px = bodies.reduce((s, b) => s + b.m * b.vx, 0) / M
  const py = bodies.reduce((s, b) => s + b.m * b.vy, 0) / M
  for (const b of bodies) {
    b.vx -= px
    b.vy -= py
  }
  return bodies
}

/** One kick-drift-kick leapfrog step (symplectic: energy stays bounded over long runs). Softening avoids singular close passes. */
export function leapfrog(bodies: Body[], dt: number, soft = 1e-4): void {
  const acc = () => {
    const ax = new Float64Array(bodies.length)
    const ay = new Float64Array(bodies.length)
    for (let i = 0; i < bodies.length; i++)
      for (let j = i + 1; j < bodies.length; j++) {
        const dx = bodies[j].x - bodies[i].x
        const dy = bodies[j].y - bodies[i].y
        const r2 = dx * dx + dy * dy + soft * soft
        const inv = G_AU / (r2 * Math.sqrt(r2))
        ax[i] += dx * inv * bodies[j].m
        ay[i] += dy * inv * bodies[j].m
        ax[j] -= dx * inv * bodies[i].m
        ay[j] -= dy * inv * bodies[i].m
      }
    return [ax, ay] as const
  }
  let [ax, ay] = acc()
  for (let i = 0; i < bodies.length; i++) {
    bodies[i].vx += 0.5 * dt * ax[i]
    bodies[i].vy += 0.5 * dt * ay[i]
    bodies[i].x += dt * bodies[i].vx
    bodies[i].y += dt * bodies[i].vy
  }
  ;[ax, ay] = acc()
  for (let i = 0; i < bodies.length; i++) {
    bodies[i].vx += 0.5 * dt * ax[i]
    bodies[i].vy += 0.5 * dt * ay[i]
  }
}

export function totalEnergy(bodies: Body[]): number {
  let e = 0
  for (const b of bodies) e += 0.5 * b.m * (b.vx * b.vx + b.vy * b.vy)
  for (let i = 0; i < bodies.length; i++) for (let j = i + 1; j < bodies.length; j++) e -= (G_AU * bodies[i].m * bodies[j].m) / Math.hypot(bodies[j].x - bodies[i].x, bodies[j].y - bodies[i].y)
  return e
}

/** Osculating orbit of a body around the star (two-body): semi-major axis (vis-viva), eccentricity, period (Kepler III). */
export function orbitOf(b: Body, star: Body) {
  const rx = b.x - star.x
  const ry = b.y - star.y
  const vx = b.vx - star.vx
  const vy = b.vy - star.vy
  const r = Math.hypot(rx, ry)
  const v2 = vx * vx + vy * vy
  const mu = G_AU * (star.m + b.m)
  const energy = v2 / 2 - mu / r
  const h = rx * vy - ry * vx
  const e = Math.sqrt(Math.max(0, 1 + (2 * energy * h * h) / (mu * mu)))
  if (energy >= 0) return { bound: false as const, r, speedKms: (Math.sqrt(v2) * AU) / (365.25 * 86400) / 1000, e }
  const a = -mu / (2 * energy)
  return { bound: true as const, r, a, e, periodYears: Math.sqrt(a ** 3 / (star.m + b.m)), speedKms: (Math.sqrt(v2) * AU) / (365.25 * 86400) / 1000 }
}

// ---- Quadratic and projectile ----

/** y = a(x − h)² + k in vertex form, with standard form, roots and features. */
export function quadratic(a: number, h: number, k: number) {
  const b = -2 * a * h
  const c = a * h * h + k
  if (a === 0) return { degenerate: true as const, b, c, vertex: null, roots: [] as number[], yIntercept: k, discriminant: null, opens: null }
  const disc = b * b - 4 * a * c
  const roots = disc < 0 ? [] : disc === 0 ? [h] : [h - Math.sqrt(-k / a), h + Math.sqrt(-k / a)]
  return { degenerate: false as const, b, c, vertex: { x: h, y: k }, roots, yIntercept: c, discriminant: disc, opens: a > 0 ? ('up' as const) : ('down' as const), focus: { x: h, y: k + 1 / (4 * a) }, directrix: k - 1 / (4 * a) }
}

/** Drag-free projectile launched at speed v (m/s), angle (deg), from height h0 (m), gravity g (m/s²). */
export function projectile(v: number, angleDeg: number, g: number, h0: number) {
  const th = (angleDeg * Math.PI) / 180
  const vx = v * Math.cos(th)
  const vy = v * Math.sin(th)
  const T = (vy + Math.sqrt(vy * vy + 2 * g * h0)) / g
  return { vx, vy, flightTime: T, range: vx * T, maxHeight: h0 + (vy * vy) / (2 * g), at: (t: number) => ({ x: vx * t, y: h0 + vy * t - 0.5 * g * t * t }) }
}
