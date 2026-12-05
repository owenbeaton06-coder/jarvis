// Visual Intelligence Engine: physics, the safe expression language, spec validation, commands,
// the engine, the AI tools and saved lessons.
import { describe, expect, it } from 'vitest'
import { blackHole, initialBodies, leapfrog, neutronStar, orbitOf, projectile, quadratic, totalEnergy } from '../../src/shared/visual/physics'
import { compile, ExprError, parseExpr } from '../../src/shared/visual/expr'
import { applyCommand, describeSession, derivedFor, resolveSpec, SpecError } from '../../src/shared/visual/doc'
import { TEMPLATE_DEFS } from '../../src/shared/visual/templates'
import { VisualEngine } from '../../src/main/visual/engine'
import { routeGroups } from '../../src/main/llm/toolRouter'
import { harness } from './helpers'

describe('physics', () => {
  it('Schwarzschild radius of the Sun is 2.95 km; Sgr A* (4.3 million M☉) about 12.7 million km', () => {
    expect(blackHole(1).rsKm).toBeCloseTo(2.953, 2)
    expect(blackHole(4.3e6).rsKm / 1e6).toBeCloseTo(12.7, 0)
    const b = blackHole(10)
    expect(b.photonSphereKm / b.rsKm).toBeCloseTo(1.5)
    expect(b.iscoKm / b.rsKm).toBeCloseTo(3)
    expect(b.shadowKm / b.rsKm).toBeCloseTo(2.598, 3)
    expect(blackHole(1).hawkingK).toBeCloseTo(6.17e-8, 9) // ~62 nK for one solar mass
  })
  it('a 1.4 M☉, 12 km neutron star: compactness ≈ 0.17, escape ≈ 0.59c, ~4.1 r_s… and 3 km would already be a black hole', () => {
    const n = neutronStar(1.4, 12, 0.033)
    expect(n.compactness).toBeCloseTo(0.172, 2)
    expect(n.escapeFractionC).toBeCloseTo(0.587, 2)
    expect(n.rsKm).toBeCloseTo(4.13, 1)
    expect(neutronStar(1.4, 3, 1).isBlackHoleAlready).toBe(true)
  })
  it('N-body: Earth’s orbit comes out at 1 AU and 1 year, energy is conserved, and 1.5× speed escapes', () => {
    const bodies = initialBodies(1)
    const e0 = totalEnergy(bodies)
    const earth = () => bodies.find((b) => b.id === 'earth')!
    const o = orbitOf(earth(), bodies[0])
    expect(o.bound && o.a).toBeCloseTo(1, 2)
    expect(o.bound && o.periodYears).toBeCloseTo(1, 2)
    for (let i = 0; i < 2000; i++) leapfrog(bodies, 0.0005) // one year
    expect(Math.abs((totalEnergy(bodies) - e0) / e0)).toBeLessThan(1e-4)
    expect(Math.hypot(earth().x - bodies[0].x, earth().y - bodies[0].y)).toBeGreaterThan(0.98)
    const fast = initialBodies(1, { earth: { vFactor: 1.5 } })
    expect(orbitOf(fast.find((b) => b.id === 'earth')!, fast[0]).bound).toBe(false)
    const heavyStar = initialBodies(4)
    const h = orbitOf(heavyStar.find((b) => b.id === 'earth')!, heavyStar[0])
    expect(h.bound && h.periodYears).toBeCloseTo(0.5, 2) // P ∝ 1/√M
  })
  it('quadratic and projectile closed forms', () => {
    const q = quadratic(2, 1, -8)
    expect(q.roots).toEqual([-1, 3])
    expect(q.b).toBe(-4)
    expect(q.c).toBe(-6)
    expect(q.discriminant).toBe(64)
    expect(quadratic(1, 0, 1).roots).toEqual([])
    expect(quadratic(0, 0, 3).degenerate).toBe(true)
    const p = projectile(20, 45, 9.81, 0)
    expect(p.range).toBeCloseTo(40.77, 1)
    expect(p.maxHeight).toBeCloseTo(10.19, 1)
    expect(p.at(p.flightTime).y).toBeCloseTo(0, 6)
  })
})

describe('safe expressions (no code execution)', () => {
  it('evaluates maths with parameters, implicit multiplication and functions', () => {
    const f = compile('a*sin(b x) + 2x^2 - pi', ['x', 'a', 'b'])
    expect(f({ x: 1, a: 2, b: 0 })).toBeCloseTo(2 - Math.PI)
    expect(compile('sqrt(x)', ['x'])({ x: -1 })).toBeNaN()
    expect(compile('-x^2', ['x'])({ x: 3 })).toBe(-9)
  })
  it('rejects anything that is not maths', () => {
    for (const bad of ['process.exit()', 'constructor', 'toString(x)', '__proto__', 'valueOf', 'x; alert(1)', 'window', 'y + 1', 'eval("1")', '[1]', 'x => x']) expect(() => parseExpr(bad, ['x'])).toThrow(ExprError)
  })
})

describe('spec validation', () => {
  it('fills a template with its parameters and refuses unknown or out-of-range ones', () => {
    const { doc, state } = resolveSpec({ format: 'template', template: 'black-hole', params: { mass: 4.3e6 } })
    expect(doc.accuracy).toBe('simulation')
    expect(state.params.mass).toBe(4.3e6)
    expect(() => resolveSpec({ format: 'template', template: 'black-hole', params: { mass: 0.1 } })).toThrow(/between 1 and/)
    expect(() => resolveSpec({ format: 'template', template: 'black-hole', params: { spin: 1 } })).toThrow(/no parameter “spin”/)
    expect(() => resolveSpec({ format: 'template', template: 'wormhole' })).toThrow(SpecError)
  })
  it('checks generic specs: references, expressions, ids and honesty', () => {
    const graph = { format: 'graph', title: 'Sine', functions: [{ id: 'f', label: 'f', expr: 'a*sin(x)' }], params: [{ id: 'a', label: 'a', min: 0, max: 5, step: 0.1, value: 1 }] }
    expect(resolveSpec(graph).doc.renderer).toBe('graph2d')
    expect(() => resolveSpec({ ...graph, functions: [{ id: 'f', label: 'f', expr: 'require("fs")' }] })).toThrow(/cannot read|unknown name/)
    expect(() => resolveSpec({ format: 'scene', title: 'X', accuracy: 'simulation', objects: [{ id: 'a', label: 'A', shape: 'sphere' }] })).toThrow(/reserved for the built-in/)
    expect(() => resolveSpec({ format: 'scene', title: 'X', objects: [{ id: 'a', label: 'A', shape: 'sphere', orbit: { around: 'ghost', radius: 2, period: 5 } }] })).toThrow(/unknown object “ghost”/)
    expect(() => resolveSpec({ format: 'flowchart', title: 'X', nodes: [{ id: 'a', label: 'A' }], edges: [{ from: 'a', to: 'b' }] })).toThrow(/unknown node/)
    expect(() => resolveSpec({ format: 'table', title: 'X', accuracy: 'data', columns: ['a'], rows: [[1]] })).toThrow(/needs at least one source/)
    expect(() => resolveSpec({ format: 'table', title: 'X', columns: ['a', 'b'], rows: [[1]] })).toThrow(/1 cells for 2 columns/)
    expect(() => resolveSpec({ format: 'scene', title: 'X', objects: [{ id: 'Bad Id', label: 'A', shape: 'sphere' }] })).toThrow(/lowercase/)
    expect(() => resolveSpec({ format: 'globe', title: 'X', points: [{ id: 'p', label: 'P', lat: 95, lon: 0 }] })).toThrow()
    expect(() => resolveSpec({ format: 'scene', title: 'X', objects: [{ id: 'a', label: 'A', shape: 'sphere', position: [1e6, 0, 0] }] })).toThrow()
  })
  it('every built-in template declares assumptions, limitations, sources and equations', () => {
    for (const t of Object.values(TEMPLATE_DEFS)) {
      expect(t.assumptions.length, t.id).toBeGreaterThan(0)
      expect(t.limitations.length, t.id).toBeGreaterThan(0)
      expect(t.sources.every((s) => s.url.startsWith('https://')), t.id).toBe(true)
      expect(t.equations.length, t.id).toBeGreaterThan(0)
      for (const l of ['beginner', 'intermediate', 'advanced', 'university'] as const) expect(t.overview[l].length, `${t.id} ${l}`).toBeGreaterThan(40)
      for (const st of t.steps) if (st.component) expect(t.components.some((c) => c.id === st.component), `${t.id} step ${st.title}`).toBe(true)
    }
  })
})

describe('commands', () => {
  const { doc, state } = resolveSpec({ format: 'template', template: 'black-hole' })
  it('select, highlight, hide and parameters are checked against the model', () => {
    let s = applyCommand(doc, state, { kind: 'select', component: 'event-horizon' })
    expect(s.selected).toBe('event-horizon')
    expect(s.camera?.action).toBe('focus')
    s = applyCommand(doc, s, { kind: 'visibility', component: 'accretion-disk', visible: false })
    expect(s.hidden).toEqual(['accretion-disk'])
    s = applyCommand(doc, s, { kind: 'param', id: 'mass', value: 1e6 })
    expect(derivedFor(doc, s)[0].value).toMatch(/2\.95e6 km|2,950,000 km|2\.95e6/)
    expect(() => applyCommand(doc, s, { kind: 'select', component: 'wormhole' })).toThrow(/no component “wormhole”/)
    expect(() => applyCommand(doc, s, { kind: 'param', id: 'mass', value: -5 })).toThrow(/between/)
    expect(() => applyCommand(doc, s, { kind: 'speed', value: 99 })).toThrow(/0.1× and 10×/)
  })
  it('guided steps select their component and move the camera; reset restores defaults', () => {
    let s = applyCommand(doc, state, { kind: 'step', index: 3 })
    expect(s.mode).toBe('guided')
    expect(s.selected).toBe('accretion-disk')
    expect(s.camera?.action).toBe('wide')
    s = applyCommand(doc, applyCommand(doc, s, { kind: 'param', id: 'mass', value: 50 }), { kind: 'reset' })
    expect(s.params.mass).toBe(10)
    expect(s.selected).toBeNull()
  })
  it('scrubbing only for analytic models; the N-body simulation can only restart', () => {
    const solar = resolveSpec({ format: 'template', template: 'solar-system' })
    expect(() => applyCommand(solar.doc, solar.state, { kind: 'seek', t: 3 })).toThrow(/cannot|can be restarted but not scrubbed/)
    expect(applyCommand(doc, state, { kind: 'seek', t: 3 }).seek?.t).toBe(3)
  })
  it('the AI context names the selection and live values', () => {
    const s = applyCommand(doc, state, { kind: 'select', component: 'photon-sphere' })
    const text = describeSession({ id: 'x', doc, state: s, compare: null, lessonId: null, createdAt: '' })
    expect(text).toMatch(/selected: Photon sphere \(photon-sphere\)/)
    expect(text).toMatch(/Schwarzschild radius r_s 29\.5 km/)
  })
})

describe('engine, tools and lessons', () => {
  const setup = () => {
    const h = harness()
    const shown: number[] = []
    const remembered: string[] = []
    const engine = new VisualEngine({ repos: h.repos, emit: h.emit, log: () => undefined, show: () => shown.push(1), remember: (t) => remembered.push(t) })
    ;(h.registry as unknown as { services: Record<string, unknown> }).services.visual = engine
    return { h, engine, shown, remembered }
  }
  const run = (h: ReturnType<typeof harness>, name: string, input: unknown) => h.registry.execute(name, input, { conversationId: 1 })

  it('create → select → set parameter → compare, through the AI tools, with errors the model can fix', async () => {
    const { h, engine, shown } = setup()
    let r = await run(h, 'create_visualization', { spec: { format: 'template', template: 'black-hole', level: 'beginner' } })
    expect(r.status).toBe('ok')
    expect(r.content).toMatch(/event-horizon = Event horizon/)
    expect(shown).toHaveLength(1)
    expect(h.events.some((e) => e.type === 'visual-session')).toBe(true)
    r = await run(h, 'select_component', { component: 'event-horizon' })
    expect(r.content).toMatch(/nothing, not even light/)
    expect(engine.session!.state.selected).toBe('event-horizon')
    r = await run(h, 'set_simulation_parameter', { parameter: 'mass', value: 4300000 })
    expect(r.content).toMatch(/Schwarzschild radius r_s/)
    r = await run(h, 'select_component', { component: 'wormhole' })
    expect(r.isError).toBe(true)
    expect(r.content).toMatch(/no component “wormhole”.*event-horizon/)
    r = await run(h, 'compare_models', { spec: { format: 'template', template: 'neutron-star' } })
    expect(engine.session!.compare?.doc.template).toBe('neutron-star')
    r = await run(h, 'control_visualization', { action: 'zoom-in' })
    expect(engine.session!.state.camera?.action).toBe('zoom-in')
    r = await run(h, 'explain_visualization', { level: 'university', mode: 'math', equations: [{ latex: 'E=mc^2', meaning: 'x' }] })
    expect(engine.session!.state).toMatchObject({ level: 'university', mode: 'math' })
    expect(engine.session!.state.notes.equations).toHaveLength(1)
    r = await run(h, 'create_visualization', { spec: { format: 'graph', title: 'Bad', functions: [{ id: 'f', label: 'f', expr: 'alert(1)' }] } })
    expect(r.isError).toBe(true)
    expect(r.content).toMatch(/Invalid visualization/)
  })

  it('saves, lists, reopens, duplicates and deletes lessons (delete asks first) and remembers them', async () => {
    const { h, engine, remembered } = setup()
    await run(h, 'create_visualization', { spec: { format: 'template', template: 'quadratic' } })
    await run(h, 'set_simulation_parameter', { parameter: 'a', value: -2 })
    const saved = await run(h, 'visual_lessons', { action: 'save', title: 'Parabolas' })
    expect(saved.content).toMatch(/Saved “Parabolas” as lesson #1/)
    expect(remembered[0]).toMatch(/Parabolas/)
    engine.close()
    await run(h, 'visual_lessons', { action: 'open', id: 1 })
    expect(engine.session!.state.params.a).toBe(-2) // reopened where it was left
    expect((await run(h, 'visual_lessons', { action: 'duplicate', id: 1 })).content).toMatch(/#2/)
    expect((await run(h, 'visual_lessons', { action: 'list' })).content).toMatch(/Parabolas \(copy\)/)
    const del = run(h, 'visual_lessons', { action: 'delete', id: 2 })
    for (let i = 0; i < 100 && !h.approvals.hasPending; i++) await new Promise((r) => setTimeout(r, 5))
    expect(h.approvals.list()[0].danger).toBe(true)
    h.approvals.respondOldest(true)
    expect((await del).content).toMatch(/Deleted lesson #2/)
    expect(h.repos.visual.list()).toHaveLength(1)
  })

  it('routes visual requests to the visual tools but not everyday ones', () => {
    expect(routeGroups('Jarvis, explain how black holes work', 'standby').has('visual')).toBe(true)
    expect(routeGroups('graph y = x squared', 'standby').has('visual')).toBe(true)
    expect(routeGroups('show me my emails', 'standby').has('visual')).toBe(false)
    expect(routeGroups('add milk to my tasks', 'standby').has('visual')).toBe(false)
  })
})

describe('equations', () => {
  it('every built-in equation is valid LaTeX (KaTeX, strict)', async () => {
    const katex = (await import('katex')).default
    for (const t of Object.values(TEMPLATE_DEFS)) for (const e of t.equations) expect(() => katex.renderToString(e.latex, { throwOnError: true, strict: 'error' }), `${t.id}: ${e.latex}`).not.toThrow()
  })
})
