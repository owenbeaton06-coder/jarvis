// Built-in scientific models. Each states its variables, units, equations, assumptions and limits, and
// computes its derived quantities with the real equations in physics.ts.
import type { Accuracy, Component, Equation, Level, Param, Source, Step, TemplateId } from './spec'
import { blackHole, neutronStar, PLANETS, projectile, quadratic } from './physics'

export interface TemplateDef {
  id: TemplateId
  title: string
  /** three = 3D scene; graph2d = 2D plot. */
  renderer: 'three' | 'graph2d'
  accuracy: Accuracy
  params: Param[]
  components: Component[]
  equations: Equation[]
  overview: Record<Level, string>
  steps: Step[]
  assumptions: string[]
  limitations: string[]
  sources: Source[]
  animated: boolean
  /** Time can be scrubbed (analytic models); numerical simulations can only restart. */
  scrubbable: boolean
  derived: (p: Record<string, number>) => { label: string; value: string }[]
}

const P = (id: string, label: string, unit: string, min: number, max: number, step: number, value: number, log = false): Param => ({ id, label, unit, min, max, step, value, log })
const fmt = (n: number, digits = 3) => (Math.abs(n) >= 1e5 || (Math.abs(n) < 1e-3 && n !== 0) ? n.toExponential(digits - 1).replace('e+', 'e') : Number(n.toPrecision(digits)).toLocaleString('en-CA'))

export const TEMPLATE_DEFS: Record<TemplateId, TemplateDef> = {
  'black-hole': {
    id: 'black-hole',
    title: 'Black hole',
    renderer: 'three',
    accuracy: 'simulation',
    params: [P('mass', 'Mass', 'M☉', 1, 1e10, 1, 10, true), P('inclination', 'Viewing angle', '°', 0, 85, 1, 75), P('ring', 'Einstein ring size (viewing distance)', '× r_s', 2, 8, 0.5, 4)],
    components: [
      { id: 'event-horizon', label: 'Event horizon', description: 'The boundary at r = r_s from inside which nothing, not even light, can escape. It is not a surface: an infalling observer would notice nothing special crossing it.' },
      { id: 'photon-sphere', label: 'Photon sphere', description: 'At r = 1.5 r_s light can orbit the hole in (unstable) circles. Light passing just outside it is bent strongly; just inside, it spirals in.' },
      { id: 'shadow', label: 'Shadow', description: 'The dark disk we see is larger than the horizon: rays aimed within b = (3√3/2) r_s ≈ 2.6 r_s of the centre are captured. This is what the Event Horizon Telescope imaged.' },
      { id: 'isco', label: 'Innermost stable orbit (ISCO)', description: 'At r = 3 r_s (non-rotating hole) circular orbits stop being stable; gas inside it plunges in. It sets the inner edge of the accretion disk.' },
      { id: 'accretion-disk', label: 'Accretion disk', description: 'Gas spiralling in, orbiting faster closer in (Ω ∝ r^−3/2). Friction heats it to millions of kelvin, so it glows. The side moving towards you looks brighter (relativistic beaming).' },
      { id: 'lensed-sky', label: 'Lensed starlight', description: 'Background stars seen through the hole’s gravity. Light is bent around it, producing distorted, doubled images and an Einstein ring.' }
    ],
    equations: [
      { latex: 'r_s = \\frac{2GM}{c^2}', meaning: 'Schwarzschild radius: the event horizon of a non-rotating black hole.' },
      { latex: 'r_{ph} = \\tfrac{3}{2} r_s,\\quad r_{ISCO} = 3 r_s', meaning: 'Photon sphere and innermost stable circular orbit.' },
      { latex: 'b_c = \\tfrac{3\\sqrt{3}}{2}\\, r_s', meaning: 'Shadow radius (critical impact parameter).' },
      { latex: '\\beta = \\theta - \\frac{\\theta_E^2}{\\theta}', meaning: 'Point-mass lens equation used for the background stars.' },
      { latex: 'T_H = \\frac{\\hbar c^3}{8\\pi G M k_B}', meaning: 'Hawking temperature.' }
    ],
    overview: {
      beginner: 'A black hole is a place where so much mass is packed into a small space that gravity stops even light from escaping. The black ball is the “point of no return”; the glowing ring is hot gas swirling around it, and the stars behind it look bent because gravity bends light.',
      intermediate: 'When mass M is compressed inside its Schwarzschild radius r_s = 2GM/c², it forms an event horizon. Around it, light can orbit at 1.5 r_s (the photon sphere), gas can orbit stably only beyond 3 r_s (the ISCO), and the dark “shadow” we see is about 2.6 r_s across. Gravity bends light from background stars, producing lensed images.',
      advanced: 'In the Schwarzschild geometry, null geodesics with impact parameter b < 3√3/2 r_s are captured, giving the shadow; circular photon orbits exist at r = 3GM/c²; timelike circular orbits are stable only for r ≥ 6GM/c². The disk’s Keplerian angular velocity Ω = √(GM/r³) and Doppler beaming make one side brighter. Lensing of the background follows the point-mass lens equation in the weak-field limit.',
      university: 'Schwarzschild solution: ds² = −(1−r_s/r)c²dt² + (1−r_s/r)⁻¹dr² + r²dΩ². The effective potential for null geodesics peaks at r = 3M (G=c=1), giving b_c = 3√3 M; the ISCO at r = 6M follows from the timelike effective potential. Weak-field deflection α = 4GM/(c²b) = 2r_s/b; the thin-lens mapping β = θ − θ_E²/θ yields the Einstein ring at θ_E. Hawking temperature T = ħc³/(8πGMk_B), negligible for stellar masses.'
    },
    steps: [
      { title: 'The event horizon', text: 'The black sphere marks r = r_s. Inside it every path, even for light, leads inward.', component: 'event-horizon', view: 'close' },
      { title: 'The shadow is bigger', text: 'The dark region you see extends to about 2.6 r_s: light passing closer than that is captured.', component: 'shadow', view: 'front' },
      { title: 'The photon sphere', text: 'At 1.5 r_s light could circle the hole. Slightly outside it, light is bent by large angles.', component: 'photon-sphere', view: 'side' },
      { title: 'The accretion disk', text: 'Gas orbits from the ISCO (3 r_s) outward, faster closer in, heating up and glowing.', component: 'accretion-disk', view: 'wide' },
      { title: 'Gravitational lensing', text: 'Background stars are bent into arcs and a ring: compare a star’s position far from the hole with one near it.', component: 'lensed-sky', view: 'front' }
    ],
    assumptions: ['Non-rotating (Schwarzschild) black hole', 'Geometry drawn in units of r_s, so the picture is the same for every mass; the mass slider changes the physical numbers', 'Disk is thin, in the equatorial plane, with Keplerian speeds'],
    limitations: [
      'Background lensing uses the weak-field thin-lens equation in screen space; it is not a full relativistic ray-trace',
      'The disk itself is not lensed (the image of its far side above and below the hole is missing)',
      'Disk brightness and colour are illustrative, with simplified Doppler beaming',
      'Spin (Kerr), charge and Hawking radiation effects are not simulated'
    ],
    sources: [
      { title: 'Schwarzschild radius (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Schwarzschild_radius' },
      { title: 'Black holes — NASA Science', url: 'https://science.nasa.gov/universe/black-holes/' },
      { title: 'Innermost stable circular orbit (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Innermost_stable_circular_orbit' },
      { title: 'Event Horizon Telescope results', url: 'https://eventhorizontelescope.org/' }
    ],
    animated: true,
    scrubbable: true,
    derived: (p) => {
      const b = blackHole(p.mass)
      return [
        { label: 'Schwarzschild radius r_s', value: `${fmt(b.rsKm)} km` },
        { label: 'Photon sphere (1.5 r_s)', value: `${fmt(b.photonSphereKm)} km` },
        { label: 'Shadow radius (2.6 r_s)', value: `${fmt(b.shadowKm)} km` },
        { label: 'ISCO (3 r_s)', value: `${fmt(b.iscoKm)} km` },
        { label: 'Orbit period at ISCO', value: b.iscoPeriodS < 120 ? `${fmt(b.iscoPeriodS)} s` : b.iscoPeriodS < 86400 * 2 ? `${fmt(b.iscoPeriodS / 3600)} h` : `${fmt(b.iscoPeriodS / 86400)} days` },
        { label: 'Hawking temperature', value: `${fmt(b.hawkingK)} K` }
      ]
    }
  },

  'neutron-star': {
    id: 'neutron-star',
    title: 'Neutron star',
    renderer: 'three',
    accuracy: 'simulation',
    params: [P('mass', 'Mass', 'M☉', 1.1, 2.3, 0.05, 1.4), P('radius', 'Radius', 'km', 9, 15, 0.1, 12), P('spin', 'Spin period', 's', 0.0015, 10, 0.0005, 0.033, true), P('tilt', 'Magnetic axis tilt', '°', 0, 90, 1, 30)],
    components: [
      { id: 'star', label: 'Neutron star', description: 'The collapsed core of a massive star: about 1.4 solar masses in a ball roughly 12 km in radius, made mostly of neutrons. A teaspoon would weigh billions of tonnes.' },
      { id: 'schwarzschild-sphere', label: 'Its Schwarzschild radius', description: 'The radius this mass would need to be squeezed into to become a black hole (about 4 km for 1.4 M☉). The neutron star is only ~3× larger than that.' },
      { id: 'magnetic-field', label: 'Magnetic field', description: 'Dipole field lines (r ∝ sin²θ). Neutron star fields are 10⁸–10¹⁵ gauss, trillions of times Earth’s.' },
      { id: 'beams', label: 'Radio beams', description: 'Charged particles stream along the magnetic poles and emit beams. If the beams sweep past Earth as the star spins, we see a pulsar.' },
      { id: 'spin-axis', label: 'Spin axis', description: 'The rotation axis. Because the magnetic axis is tilted from it, the beams sweep around like a lighthouse.' }
    ],
    equations: [
      { latex: '\\frac{GM}{Rc^2}', meaning: 'Compactness: about 0.17 for a typical neutron star, 0.5 at a black hole’s horizon.' },
      { latex: 'g = \\frac{GM}{R^2}\\left(1-\\frac{r_s}{R}\\right)^{-1/2}', meaning: 'Surface gravity including the general-relativistic factor.' },
      { latex: 'v_{esc} = \\sqrt{\\frac{2GM}{R}}', meaning: 'Escape speed (a large fraction of c).' },
      { latex: 'r \\propto \\sin^2\\theta', meaning: 'Dipole magnetic field lines.' }
    ],
    overview: {
      beginner: 'A neutron star is what is left when a big star explodes: more mass than the Sun crushed into a ball the size of a city. It is not quite a black hole, so light can still escape, but its gravity and magnetic field are enormous. Many spin fast and flash like lighthouses (pulsars).',
      intermediate: 'Neutron stars are supported against gravity by neutron degeneracy pressure and nuclear forces. With M ≈ 1.4 M☉ and R ≈ 12 km they are only about three times larger than their Schwarzschild radius. Their magnetic field channels beams along the magnetic poles; when the tilted beams sweep past Earth we see a pulsar.',
      advanced: 'Compactness GM/Rc² ≈ 0.15–0.25 makes general relativity essential: surface gravity ~10¹² m/s², escape speed ~0.6c, strong light bending (more than half of the surface can be seen at once). The maximum mass (~2–2.3 M☉) depends on the unknown dense-matter equation of state.',
      university: 'Structure follows the Tolman–Oppenheimer–Volkoff equation with an uncertain equation of state; mass–radius measurements (e.g. NICER) constrain it. Rotation-powered pulsars lose energy by magnetic dipole radiation, Ė ∝ B²R⁶Ω⁴, giving spin-down; the magnetic and spin axes are misaligned by an angle α.'
    },
    steps: [
      { title: 'A star the size of a city', text: 'The sphere is drawn to scale against its own Schwarzschild radius (the inner shell).', component: 'star', view: 'close' },
      { title: 'Almost a black hole', text: 'The faint inner shell is the radius at which this mass would become a black hole.', component: 'schwarzschild-sphere', view: 'close' },
      { title: 'Magnetic field', text: 'Field lines loop from pole to pole, tilted from the spin axis.', component: 'magnetic-field', view: 'side' },
      { title: 'Pulsar beams', text: 'Beams along the magnetic poles sweep round as the star spins.', component: 'beams', view: 'wide' }
    ],
    assumptions: ['Spherical star; surface gravity uses the Schwarzschild exterior', 'Pure dipole magnetic field', 'Spin shown slowed down so it can be followed'],
    limitations: ['Interior structure (equation of state) is not modelled', 'Light bending around the star is not rendered', 'Beam shape and field-line extent are illustrative'],
    sources: [
      { title: 'Neutron star (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Neutron_star' },
      { title: 'Neutron stars — NASA Imagine the Universe', url: 'https://imagine.gsfc.nasa.gov/science/objects/neutron_stars1.html' },
      { title: 'Pulsar (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Pulsar' }
    ],
    animated: true,
    scrubbable: true,
    derived: (p) => {
      const n = neutronStar(p.mass, p.radius, p.spin)
      return [
        { label: 'Schwarzschild radius of this mass', value: `${fmt(n.rsKm)} km` },
        { label: 'Radius ÷ r_s', value: n.isBlackHoleAlready ? 'inside r_s — it would be a black hole' : fmt(n.radiusOverRs) },
        { label: 'Compactness GM/Rc²', value: fmt(n.compactness) },
        { label: 'Surface gravity', value: `${fmt(n.surfaceGravity)} m/s² (${fmt(n.surfaceGravity / 9.81)} g)` },
        { label: 'Escape speed', value: `${fmt(n.escapeFractionC)} c` },
        { label: 'Mean density', value: `${fmt(n.densityKgM3)} kg/m³` },
        { label: 'Equator speed', value: `${fmt(n.equatorSpeedFractionC)} c` }
      ]
    }
  },

  'solar-system': {
    id: 'solar-system',
    title: 'Solar system',
    renderer: 'three',
    accuracy: 'simulation',
    params: [P('starMass', 'Star mass', 'M☉', 0.1, 5, 0.05, 1), P('years', 'Simulation speed', 'years / s', 0.05, 20, 0.05, 0.5), P('distance', 'Selected planet: distance', 'AU', 0.2, 40, 0.01, 1), P('velocity', 'Selected planet: speed', '× orbital', 0.3, 1.6, 0.01, 1), P('planetMass', 'Selected planet: mass', 'M⊕', 0.01, 300000, 0.01, 1, true)],
    components: [
      { id: 'sun', label: 'Sun', description: 'The star at the centre: 99.86% of the system’s mass. Its gravity sets every planet’s orbit (period² ∝ distance³ / mass).' },
      ...PLANETS.map((p) => ({ id: p.id, label: p.label, description: `${p.label}: semi-major axis ${p.a} AU, eccentricity ${p.e}, mass ${p.massEarth} Earth masses, radius ${p.radiusKm.toLocaleString('en-CA')} km.` }))
    ],
    equations: [
      { latex: '\\ddot{\\mathbf r}_i = \\sum_{j\\ne i} \\frac{G m_j (\\mathbf r_j-\\mathbf r_i)}{|\\mathbf r_j-\\mathbf r_i|^3}', meaning: 'Newtonian gravity between every pair of bodies (integrated live).' },
      { latex: 'v^2 = GM\\left(\\frac{2}{r}-\\frac{1}{a}\\right)', meaning: 'Vis-viva: speed at distance r on an orbit of semi-major axis a.' },
      { latex: 'P^2 = \\frac{a^3}{M}', meaning: 'Kepler’s third law (P in years, a in AU, M in solar masses).' },
      { latex: 'v_{esc} = \\sqrt{2}\\, v_{circ}', meaning: 'Above √2 times the circular speed, an orbit is unbound.' }
    ],
    overview: {
      beginner: 'The planets all fall around the Sun. They move sideways fast enough that they keep missing it, which makes a loop called an orbit. Closer planets move faster. Try making a planet faster or slower, or the Sun heavier, and watch what happens.',
      intermediate: 'Each planet follows an ellipse with the Sun near one focus. The time to go round grows with distance (Kepler: P² = a³ for the Sun). The simulation computes gravity between every body, so changing a planet’s speed changes the shape of its orbit, and a very heavy planet disturbs its neighbours.',
      advanced: 'A Newtonian N-body integration (leapfrog, G = 4π² in AU–year–M☉ units). Orbital elements shown for the selected planet are osculating: computed from its instantaneous position and velocity with vis-viva and the specific angular momentum. Speeds above √2 v_circ give hyperbolic escape.',
      university: 'Kick-drift-kick leapfrog is symplectic and time-reversible, so energy errors stay bounded (relative drift is reported live). Osculating a and e follow from the two-body energy ε = v²/2 − μ/r and h = |r × v| via e = √(1 + 2εh²/μ²). Inclinations, relativity (Mercury’s 43″/century precession) and non-gravitational forces are omitted.'
    },
    steps: [
      { title: 'The Sun', text: 'Almost all the mass is here; everything else orbits it.', component: 'sun', view: 'top' },
      { title: 'Inner planets', text: 'Mercury, Venus, Earth and Mars race round in months to two years.', component: 'earth', view: 'top' },
      { title: 'Giant planets', text: 'Jupiter (11.9 years) and Saturn (29.5 years) are far slower.', component: 'jupiter', view: 'wide' },
      { title: 'Experiment', text: 'Select Earth and raise its speed above 1.41× to see it escape, or lower it to see a long ellipse.', component: 'earth', view: 'top' }
    ],
    assumptions: ['All orbits in one plane (inclinations ignored)', 'Starting points at each planet’s perihelion from J2000 elements, not today’s positions', 'Planet sizes are exaggerated and not to scale with distances'],
    limitations: ['Newtonian gravity only (no relativistic precession)', 'Moons, asteroids and the Sun’s motion through the galaxy are omitted', 'Close encounters are softened (1e−4 AU) to keep the integration stable'],
    sources: [
      { title: 'Approximate positions of the planets — NASA JPL', url: 'https://ssd.jpl.nasa.gov/planets/approx_pos.html' },
      { title: 'Planetary fact sheet — NASA', url: 'https://nssdc.gsfc.nasa.gov/planetary/factsheet/' },
      { title: 'Kepler’s laws (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Kepler%27s_laws_of_planetary_motion' }
    ],
    animated: true,
    scrubbable: false,
    derived: () => [] // live values come from the running simulation
  },

  quadratic: {
    id: 'quadratic',
    title: 'Quadratic function',
    renderer: 'graph2d',
    accuracy: 'mathematical',
    params: [P('a', 'a (stretch / direction)', '', -5, 5, 0.1, 1), P('h', 'h (horizontal shift)', '', -10, 10, 0.1, 0), P('k', 'k (vertical shift)', '', -10, 10, 0.1, 0)],
    components: [
      { id: 'parabola', label: 'Parabola', description: 'The graph of y = a(x − h)² + k.' },
      { id: 'vertex', label: 'Vertex', description: 'The turning point (h, k): the minimum when a > 0, the maximum when a < 0.' },
      { id: 'axis', label: 'Axis of symmetry', description: 'The vertical line x = h; the parabola is a mirror image across it.' },
      { id: 'roots', label: 'Roots (x-intercepts)', description: 'Where y = 0: x = h ± √(−k/a). There are none when −k/a < 0.' },
      { id: 'y-intercept', label: 'y-intercept', description: 'Where the graph crosses x = 0: y = ah² + k.' },
      { id: 'focus', label: 'Focus and directrix', description: 'Every point of the parabola is equally far from the focus (h, k + 1/4a) and the line y = k − 1/4a.' }
    ],
    equations: [
      { latex: 'y = a(x-h)^2 + k', meaning: 'Vertex form.' },
      { latex: 'y = ax^2 + bx + c,\\quad b=-2ah,\\quad c=ah^2+k', meaning: 'Standard form.' },
      { latex: 'x = h \\pm \\sqrt{-k/a}', meaning: 'Roots from vertex form.' },
      { latex: '\\Delta = b^2 - 4ac', meaning: 'Discriminant: two, one or no real roots.' }
    ],
    overview: {
      beginner: 'A quadratic makes a U-shaped curve called a parabola. Slide a to make it wider, narrower or upside-down, h to move it left and right, and k to move it up and down.',
      intermediate: 'In vertex form y = a(x − h)² + k the vertex is (h, k), the axis of symmetry is x = h, and a sets direction and width. The roots exist when −k/a ≥ 0.',
      advanced: 'Expanding gives b = −2ah and c = ah² + k, so the discriminant Δ = b² − 4ac = −4ak: the number of real roots depends only on the signs of a and k. The focus sits 1/(4a) above the vertex.',
      university: 'A parabola is the conic with eccentricity 1: the locus of points equidistant from the focus and the directrix. Completing the square maps any ax² + bx + c to vertex form with h = −b/2a, k = c − b²/4a.'
    },
    steps: [
      { title: 'The vertex', text: 'The turning point sits at (h, k).', component: 'vertex' },
      { title: 'Symmetry', text: 'The dashed line x = h mirrors the curve.', component: 'axis' },
      { title: 'Roots', text: 'Change k past 0 to watch the roots appear and disappear.', component: 'roots' },
      { title: 'Focus', text: 'Small |a| moves the focus far from the vertex: a wide parabola.', component: 'focus' }
    ],
    assumptions: ['Real numbers only'],
    limitations: ['When a = 0 the function is a horizontal line, not a quadratic'],
    sources: [{ title: 'Quadratic function (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Quadratic_function' }],
    animated: false,
    scrubbable: false,
    derived: (p) => {
      const q = quadratic(p.a, p.h, p.k)
      if (q.degenerate) return [{ label: 'Note', value: 'a = 0: y = k is a horizontal line' }]
      return [
        { label: 'Vertex', value: `(${fmt(p.h)}, ${fmt(p.k)})` },
        { label: 'Opens', value: q.opens! },
        { label: 'Standard form', value: `y = ${fmt(p.a)}x² ${q.b < 0 ? '−' : '+'} ${fmt(Math.abs(q.b))}x ${q.c < 0 ? '−' : '+'} ${fmt(Math.abs(q.c))}` },
        { label: 'Roots', value: q.roots.length ? q.roots.map((r) => fmt(r)).join(', ') : 'none (real)' },
        { label: 'Discriminant', value: fmt(q.discriminant!) },
        { label: 'y-intercept', value: fmt(q.yIntercept) }
      ]
    }
  },

  projectile: {
    id: 'projectile',
    title: 'Projectile motion',
    renderer: 'graph2d',
    accuracy: 'simulation',
    params: [P('speed', 'Launch speed', 'm/s', 1, 100, 0.5, 20), P('angle', 'Launch angle', '°', 1, 89, 1, 45), P('gravity', 'Gravity', 'm/s²', 1, 25, 0.01, 9.81), P('height', 'Launch height', 'm', 0, 100, 0.5, 0)],
    components: [
      { id: 'trajectory', label: 'Trajectory', description: 'The parabolic path y = h₀ + v sinθ·t − ½gt², x = v cosθ·t.' },
      { id: 'apex', label: 'Highest point', description: 'Where the vertical velocity is zero: y_max = h₀ + (v sinθ)²/2g.' },
      { id: 'landing', label: 'Landing point', description: 'Where the projectile returns to y = 0 after the flight time.' },
      { id: 'velocity', label: 'Velocity vector', description: 'Horizontal speed stays constant; vertical speed changes by g every second.' }
    ],
    equations: [
      { latex: 'x = v\\cos\\theta\\, t,\\quad y = h_0 + v\\sin\\theta\\, t - \\tfrac12 g t^2', meaning: 'Position over time.' },
      { latex: 'T = \\frac{v\\sin\\theta + \\sqrt{(v\\sin\\theta)^2 + 2gh_0}}{g}', meaning: 'Flight time.' },
      { latex: 'R = v\\cos\\theta\\, T', meaning: 'Range.' }
    ],
    overview: {
      beginner: 'Anything thrown moves forward at a steady speed while gravity pulls it down, so it travels in a curve. Change the speed, angle or gravity (try the Moon: 1.62) and see how far it goes.',
      intermediate: 'Horizontal and vertical motion are independent: constant horizontal velocity, constant downward acceleration g. From level ground the range is greatest at 45°.',
      advanced: 'With launch height h₀ the optimal angle drops below 45°. The trajectory is a parabola in x because t = x / (v cosθ).',
      university: 'Solving ẍ = 0, ÿ = −g with initial conditions gives the closed form shown; the range-maximising angle satisfies tan θ* = v / √(v² + 2gh₀).'
    },
    steps: [
      { title: 'The path', text: 'Press play to watch the projectile follow its parabola.', component: 'trajectory' },
      { title: 'The top', text: 'At the apex vertical speed is zero.', component: 'apex' },
      { title: 'Landing', text: 'The range depends on speed, angle, gravity and launch height.', component: 'landing' }
    ],
    assumptions: ['No air resistance', 'Uniform gravity', 'Flat ground at y = 0'],
    limitations: ['Real projectiles lose speed to drag, so real ranges are shorter'],
    sources: [{ title: 'Projectile motion (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Projectile_motion' }],
    animated: true,
    scrubbable: true,
    derived: (p) => {
      const r = projectile(p.speed, p.angle, p.gravity, p.height)
      return [
        { label: 'Flight time', value: `${fmt(r.flightTime)} s` },
        { label: 'Range', value: `${fmt(r.range)} m` },
        { label: 'Maximum height', value: `${fmt(r.maxHeight)} m` },
        { label: 'Horizontal speed', value: `${fmt(r.vx)} m/s` }
      ]
    }
  }
}
