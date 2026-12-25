// World Simulator 2: modules feed the shared engine; domino stages, sensitivity and reproducibility; power
// index, futures, alternative history, fictional worlds, the lab's storage, and honest handling of gaps.
import Database from 'better-sqlite3'
import { beforeEach, describe, expect, it } from 'vitest'
import { migrations } from '../../src/main/db/migrations'
import { WorldLab } from '../../src/main/worldsim/lab'
import { WorldSim, validate } from '../../src/main/worldsim/service'
import { parseCsv, parseWits, refreshExtra } from '../../src/main/worldsim/sources'
import { MODEL_VERSION, simulate, type Dataset, type ScenarioSpec, type Shock } from '../../src/shared/wsim/core'
import { EVENTS } from '../../src/shared/wsim/events'
import { FUTURE_PRESETS, simulateFuture } from '../../src/shared/wsim/futures'
import { simulateHistory, yearly } from '../../src/shared/wsim/history'
import { HAZARDS, LEVERS, RESOURCES, TECHS } from '../../src/shared/wsim/modules'
import { POWER_CATEGORIES, powerIndex } from '../../src/shared/wsim/power'
import { sampleWorld, validateWorld, worldDataset } from '../../src/shared/wsim/worlds'

const Y = new Date().getFullYear() - 10
const flat = (v: number) => Object.fromEntries(Array.from({ length: 10 }, (_, i) => [Y + i, v]))
const C = (iso3: string, name: string, lat: number, lon: number, income: string, o: Record<string, number>): [Dataset['countries'][number], Record<string, Record<number, number>>] => [{ iso3, iso2: iso3.slice(0, 2), name, region: 'Europe & Central Asia', income, capital: '', lat, lon }, Object.fromEntries(Object.entries({ gdpGrowth: 2, inflation: 2, unemployment: 6, debt: 50, birthRate: 12, deathRate: 9, age0014: 18, age65: 17, exports: 40, imports: 40, fuelExp: 5, fuelImp: 10, foodImp: 10, foodExp: 5, ...o }).map(([k, v]) => [k, flat(v)]))]
const parts = [
  C('AAA', 'Alphia', 50, 10, 'High income', { gdp: 3e12, population: 7e7, labour: 3.5e7, rnd: 3, internet: 95, secondary: 110, govEffect: 1.5, agriShare: 1, waterStress: 30, tax: 25, manufShare: 18, gdpPc: 43000, co2pc: 8 }),
  C('BBB', 'Betia', 47, 20, 'Upper middle income', { gdp: 3e11, population: 2e7, labour: 9e6, rnd: 0.5, internet: 70, secondary: 80, govEffect: 0, agriShare: 12, waterStress: 80, lowland: 20, tax: 15, gdpPc: 15000, co2pc: 5 }),
  C('CCC', 'Gammia', 40, 40, 'Low income', { gdp: 3e10, population: 3e7, labour: 1.2e7, govEffect: -1.2, agriShare: 35, agriJobs: 60, gdpPc: 1000, internet: 20, co2pc: 0.3 })
]
const ds: Dataset = { countries: parts.map((p) => p[0]), values: Object.fromEntries(parts.map((p) => [p[0].iso3, p[1]])), commodity: {} }
const spec = (shocks: Shock[], o: Partial<ScenarioSpec> = {}): ScenarioSpec => ({ name: 't', horizon: 15, runs: 80, focus: ['AAA', 'BBB', 'CCC'], shocks, ...o })
const end = (r: ReturnType<typeof simulate>, c: string) => (r.scenario[c].gdp.at(-1)!.p50 / r.baseline[c].gdp.at(-1)! - 1) * 100
const policy = (country: string, levers: object, years = 15): Shock => ({ type: 'module', module: 'policy', input: { country, years, levers } })

describe('modules on the shared engine', () => {
  it('policy: investment helps output and adds debt; paying with taxes costs growth but saves debt', () => {
    const a = simulate(ds, spec([policy('BBB', { infrastructure: 2 })]))
    const b = simulate(ds, spec([policy('BBB', { infrastructure: 2, tax: 2 })]))
    expect(end(a, 'BBB')).toBeGreaterThan(1)
    expect(a.scenario.BBB.debt.at(-1)!.p50).toBeGreaterThan(a.baseline.BBB.debt.at(-1)! + 5)
    expect(end(b, 'BBB')).toBeLessThan(end(a, 'BBB'))
    expect(b.scenario.BBB.debt.at(-1)!.p50).toBeLessThan(a.scenario.BBB.debt.at(-1)!.p50 - 5)
    expect(a.modules![0].notes.some((n) => n.kind === 'data' && /Starting debt/.test(n.label))).toBe(true)
    expect(a.assumptions.some((x) => /IMF World Economic Outlook, October 2014/.test(x.detail))).toBe(true)
  })
  it('immigration raises total output through the labour force', () => {
    const r = simulate(ds, spec([policy('AAA', { immigration: 8 })]))
    expect(r.scenario.AAA.population.at(-1)!.p50).toBeGreaterThan(r.baseline.AAA.population.at(-1)! * 1.05)
    expect(end(r, 'AAA')).toBeGreaterThan(1)
  })
  it('technology: ready countries gain more, faster adoption gains more', () => {
    const t = (adoption: 'slow' | 'fast') => simulate(ds, spec([{ type: 'module', module: 'technology', input: { tech: 'ai', adoption, countries: 'world', start: 0 } }]))
    const f = t('fast')
    expect(end(f, 'AAA')).toBeGreaterThan(end(f, 'CCC'))
    expect(end(f, 'AAA')).toBeGreaterThan(end(t('slow'), 'AAA'))
  })
  it('disasters: farming countries suffer most from drought; missing exposure is reported, not guessed', () => {
    const d = simulate(ds, spec([{ type: 'module', module: 'disaster', input: { hazard: 'drought', severity: 1, countries: 'world', start: 0, years: 1 } }], { horizon: 5 }))
    expect(end(d, 'CCC')).toBeLessThan(end(d, 'AAA'))
    const s = simulate(ds, spec([{ type: 'module', module: 'disaster', input: { hazard: 'sea', severity: 1, countries: 'world', start: 0, years: 15 } }]))
    expect(s.modules![0].notes.find((n) => n.label === 'No exposure data')?.value).toMatch(/^2 countries/)
    expect(s.spread!.direct.AAA).toBeUndefined()
  })
  it('resources: a find lifts output, weak institutions keep less of it, dependency is stated', () => {
    const f = (country: string, size: number) => simulate(ds, spec([{ type: 'module', module: 'resource', input: { resource: 'oil', country, size, price: 80, lead: 4, life: 30 } }]))
    const r = f('BBB', 5)
    expect(end(r, 'BBB')).toBeGreaterThan(1)
    expect(r.modules![0].notes.map((n) => n.label)).toEqual(expect.arrayContaining(['Yearly sales at full production', 'Resource dependency', 'Climate cost if all of it is burned']))
    expect(f('CCC', 50).modules![0].notes.some((n) => n.label === 'Capped')).toBe(true)
  })
  it('every lever, technology, hazard and resource gives a finite result', () => {
    const all: Shock[] = [...LEVERS.map((l) => policy('BBB', { [l.id]: l.max })), ...TECHS.map((t): Shock => ({ type: 'module', module: 'technology', input: { tech: t.id, adoption: 'central', countries: 'world', start: 0 } })), ...HAZARDS.map((h): Shock => ({ type: 'module', module: 'disaster', input: { hazard: h.id, severity: 1, countries: 'world', start: 0, years: 5 } })), ...RESOURCES.map((x): Shock => ({ type: 'module', module: 'resource', input: { resource: x.id, country: 'CCC', size: x.max, price: x.price, lead: 1, life: 5 } }))]
    for (const s of all) {
      validate(spec([s]), ds)
      const r = simulate(ds, spec([s], { runs: 20, horizon: 12 }))
      for (const c of r.countries) for (const b of r.scenario[c].gdp) expect(Number.isFinite(b.p10 + b.p50 + b.p90) && b.p10 > 0, JSON.stringify(s)).toBe(true)
    }
  })
  it('rejects impossible module inputs', () => {
    expect(() => validate(spec([policy('BBB', { tax: 40 })]), ds)).toThrow(/Taxation/)
    expect(() => validate(spec([policy('ZZZ', { tax: 1 })]), ds)).toThrow(/No data/)
    expect(() => validate(spec([policy('BBB', {})]), ds)).toThrow(/slider/)
  })
})

describe('domino stages, sensitivity, reproducibility', () => {
  const s = spec([{ type: 'growth', countries: ['AAA'], delta: -3, years: 2 }], { horizon: 5 })
  it('separates direct and spread effects, and links only add up from affected partners', () => {
    const r = simulate(ds, s)
    expect(r.spread!.direct).toEqual({ AAA: -6 })
    expect(r.spread!.first.BBB).toBeLessThan(0)
    expect(r.spread!.links.some((l) => l.from === 'AAA' && l.to === 'BBB' && l.pp < 0)).toBe(true)
    expect(Math.abs(r.spread!.first.BBB)).toBeLessThan(6)
  })
  it('gives the same numbers for the same inputs and says which model made them', () => {
    const [a, b] = [simulate(ds, s), simulate(ds, s)]
    expect({ ...a, ms: 0 }).toEqual({ ...b, ms: 0 })
    expect(a.modelVersion).toBe(MODEL_VERSION)
    expect(a.sensitivity!.of).toBe('Alphia')
  })
  it('uses observed trade when there is some', () => {
    const r = simulate({ ...ds, trade: { BBB: { CCC: 100, AAA: 0.0001 }, CCC: { BBB: 1, AAA: 1 }, AAA: { BBB: 1, CCC: 1 } } }, s)
    expect(r.spread!.observedTrade).toBe(true)
    expect(r.spread!.links.some((l) => l.from === 'AAA' && l.to === 'BBB')).toBe(false) // BBB sells almost nothing to AAA
  })
  it('projects a baseline with uncertainty and no shock', () => {
    validate(spec([], { baseline: true }), ds)
    const r = simulate(ds, spec([], { baseline: true }))
    const b = r.scenario.AAA.gdp.at(-1)!
    expect(b.p10).toBeLessThan(r.baseline.AAA.gdp.at(-1)!)
    expect(b.p90).toBeGreaterThan(r.baseline.AAA.gdp.at(-1)!)
    expect(() => validate(spec([]), ds)).toThrow()
  })
})

describe('power, futures, history, worlds', () => {
  it('ranks by the chosen weights, skips gaps and explains', () => {
    const p = powerIndex(ds, {})
    expect(p.rows[0].iso3).toBe('AAA')
    expect(p.rows[0].why).toMatch(/Lifted by .+ held back by/)
    const only = powerIndex(ds, Object.fromEntries(POWER_CATEGORIES.map((c) => [c.id, c.id === 'resources' ? 1 : 0])))
    expect(only.rows.map((r) => r.score)).not.toEqual(p.rows.map((r) => r.score))
    expect(p.rows.flatMap((r) => r.missing)).toContain('Logistics performance')
  })
  it('futures: pathways differ in the expected direction and stay finite to 2100', () => {
    const un = Object.fromEntries(ds.countries.map((c) => [c.iso3, Object.fromEntries(Array.from({ length: 90 }, (_, i) => [Y + 9 + i, 2e7 + i * 1e5]))]))
    const f = (n: string) => simulateFuture(ds, un, 1.4, FUTURE_PRESETS.find((p) => p.name === n)!, 40)
    const [green, fossil, tech, mid] = ['Green cooperation', 'Fossil-fuelled growth', 'Technology surge', 'Middle of the road'].map(f)
    const last = (r: typeof green) => r.world.temp.at(-1)!.p50
    expect(green.years.at(-1)).toBe(2100)
    expect(last(fossil)).toBeGreaterThan(last(green))
    expect(tech.world.gdpPc.at(-1)!.p50).toBeGreaterThan(mid.world.gdpPc.at(-1)!.p50)
    expect(JSON.stringify(green)).not.toContain('null')
  })
  it('history: never invents a record, matches it before the change, and marks what is observed', () => {
    const inc = { AAA: Object.fromEntries([1900, 1950, 2000, 2020].map((y, i) => [y, 1000 * 2 ** i])) }
    expect(yearly(inc.AAA, 1890, 1905).slice(0, 10)).toEqual(new Array(10).fill(null))
    const r = simulateHistory(inc, {}, { name: 'x', countries: ['AAA', 'BBB'], start: 1950, end: 2020, change: { kind: 'growth', pp: 1, years: 20 } })
    expect(r.skipped).toEqual(['BBB'])
    const c = r.countries[0]
    expect(c.alt[r.years.indexOf(1945)].p50).toBeCloseTo(c.recorded[r.years.indexOf(1945)]!)
    expect(c.gdpPct.p50).toBeGreaterThan(5)
    expect(c.observedYears).toEqual([1950, 2000, 2020])
    expect(() => simulateHistory(inc, {}, { name: 'x', countries: ['BBB'], start: 1950, end: 2020, change: { kind: 'growth', pp: 1, years: 20 } })).toThrow(/no income record/)
  })
  it('fictional worlds validate, simulate, and are labelled as invented', () => {
    const w = sampleWorld('resource')
    validateWorld(w)
    const d = worldDataset(w)
    const r = simulate(d, spec([{ type: 'growth', countries: ['X01'], delta: 2, years: 3 }], { focus: ['X01', 'X02'] }))
    expect(end(r, 'X01')).toBeGreaterThan(3)
    expect(r.assumptions[0].detail).toMatch(/fictional/)
    expect(() => validateWorld({ ...w, cells: w.cells.map((c) => (c === 2 ? 0 : c)) })).toThrow(/no territory/)
  })
  it('the timeline has a source for every event and only runnable links', () => {
    for (const e of EVENTS) {
      expect(e.ref).toMatch(/^https:\/\//)
      if (e.sim?.kind === 'history') expect(e.sim.input.start).toBeLessThan(e.sim.input.end)
    }
  })
})

describe('sources and the lab', () => {
  let db: Database.Database
  let w: WorldSim
  let lab: WorldLab
  beforeEach(() => {
    db = new Database(':memory:')
    for (const m of migrations.filter((m) => m.id === 50 || m.id === 51)) db.exec(m.sql)
    for (const c of ds.countries) db.prepare('INSERT INTO wsim_countries VALUES (?,?,?,?,?,?,?,?)').run(c.iso3, c.iso2, c.name, c.region, c.income, '', c.lat, c.lon)
    for (const [c, v] of Object.entries(ds.values)) for (const [k, s] of Object.entries(v)) for (const [y, x] of Object.entries(s)) db.prepare('INSERT INTO wsim_values VALUES (?,?,?,?)').run(c, k, Number(y), x)
    const t = db.prepare('INSERT INTO wsim_trade VALUES (?,?,?,?,?,?)')
    for (const [r, p, f, q, v] of [['AAA', 'Fuels', 'M', 'WLD', 100e6], ['AAA', 'Fuels', 'M', 'BBB', 80e6], ['AAA', 'Fuels', 'M', 'CCC', 20e6], ['AAA', 'Total', 'M', 'WLD', 500e6], ['AAA', 'Total', 'M', 'BBB', 300e6], ['AAA', 'Total', 'X', 'BBB', 200e6]] as const) t.run(r, p, f, q, 2023, v)
    for (let y = 1900; y <= 2020; y++) db.prepare("INSERT INTO wsim_long VALUES ('gdppc','AAA',?,?)").run(y, 1000 * 1.02 ** (y - 1900))
    db.prepare("INSERT INTO wsim_long VALUES ('pop','AAA',2000,7e7)").run()
    w = new WorldSim({ db, worker: () => { throw new Error('no worker in unit tests') }, ai: { ready: () => false, complete: async () => '' }, emit: () => undefined, log: () => undefined })
    w.compute = (async (j: { ds: Dataset; spec: ScenarioSpec }) => simulate(j.ds, { ...j.spec, runs: 30 })) as never
    lab = new WorldLab(w)
  })
  it('parses quoted CSV and WITS XML, including its odd country codes', () => {
    expect(parseCsv('a,b\n"x, y",2\n').rows).toEqual([['x, y', '2']])
    const xml = '<generic:Series><generic:SeriesKey><generic:Value id="REPORTER" value="ROM" /><generic:Value id="PARTNER" value="WLD" /><generic:Value id="PRODUCTCODE" value="Total" /><generic:Value id="INDICATOR" value="MPRT-TRD-VL" /></generic:SeriesKey><generic:Obs><generic:ObsDimension id="TIME_PERIOD" value="2022" /><generic:ObsValue value="5.5" /></generic:Obs></generic:Series>'
    expect(parseWits(xml)).toEqual([{ reporter: 'ROU', partner: 'WLD', product: 'Total', flow: 'M', year: 2022, value: 5.5 }])
  })
  it('a failed source keeps the old data and says so', async () => {
    const r = await refreshExtra(db, async () => { throw new Error('offline') }, () => undefined)
    expect(r.ok).toEqual([])
    expect(r.failed.length).toBeGreaterThan(5)
    expect(db.prepare('SELECT count(*) AS n FROM wsim_trade').get()).toEqual({ n: 6 })
    expect((db.prepare("SELECT error FROM wsim_sources WHERE indicator = 'trade'").get() as { error: string }).error).toBe('offline')
  })
  it('finds who a country depends on, mirrors non-reporters, and simulates losing a supplier', async () => {
    const t = lab.trade('AAA')
    expect(t.dependencies[0]).toMatchObject({ product: 'Fuels', level: 'high', supplier: { iso3: 'BBB', share: 0.8 } })
    expect(lab.trade('BBB')).toMatchObject({ mirror: true, year: 2023 })
    const r = await lab.supply('BBB', 'Fuels', 0.5, 1)
    expect(r.result.spread!.direct.AAA).toBeLessThan(0)
    await expect(lab.supply('CCC', 'Food', 0.5, 1)).rejects.toThrow(/No observed imports/)
  })
  it('projects, notes, copies, history and exports', async () => {
    const a = await w.run(spec([policy('BBB', { rnd: 1 })]))
    const p = lab.saveProject('Growth plans')
    lab.update(a.id!, { projectId: p, notes: 'check this', description: 'd' })
    const copy = lab.duplicate(a.id!)
    expect(w.get(copy)).toMatchObject({ name: 't (copy)', notes: 'check this', projectId: p, modelVersion: MODEL_VERSION })
    expect(lab.projects()[0].n).toBe(2)
    expect(lab.runs()[0]).toMatchObject({ scenarioId: a.id, seed: 42, modelVersion: MODEL_VERSION })
    expect(w.compare([a.id!, copy]).scenarios).toHaveLength(2)
    const md = lab.export(a.id!, 'md')
    for (const h of ['## What was changed', '## Result', '## Analysis', '## Assumptions', 'not a forecast']) expect(md).toContain(h)
    expect(lab.export(a.id!, 'csv').split('\n').length).toBeGreaterThan(100)
    expect(JSON.parse(lab.export(a.id!, 'json')).seed).toBe(42)
    lab.deleteProject(p)
    expect(w.get(a.id!).projectId).toBeNull()
  })
  it('challenges extreme assumptions and offers runnable alternatives', async () => {
    const r = await w.run(spec([{ type: 'growth', countries: ['AAA'], delta: 12, years: 10 }]))
    const a = lab.analyse(r.id!)
    expect(a.challenges.join()).toMatch(/extreme assumption/)
    for (const x of a.alternatives) validate(x.spec!, ds)
    expect(a.alternatives.length).toBeGreaterThanOrEqual(2)
  })
  it('understands the example commands', async () => {
    expect((await lab.command("Simulate Alphia's economic development over the next 20 years.")).summary).toMatch(/without any change/)
    const c = await lab.command('Compare three different energy policies for Alphia.')
    expect(c).toMatchObject({ kind: 'compare' })
    expect(c.ids).toHaveLength(3)
    expect((await lab.command('Show me how a major technological breakthrough could change the global economy.')).kind).toBe('scenario')
    const f = await lab.command('Build a fictional country with a resource-rich economy.')
    expect(lab.world(f.ids[0]).world.countries[0].resources.energy).toBeGreaterThan(80)
    expect((await lab.command('What if Alphia industrialised 20 years earlier?')).kind).toBe('history')
    expect((await lab.command('severe drought in Gammia')).summary).toMatch(/Gammia -/)
  })
})
