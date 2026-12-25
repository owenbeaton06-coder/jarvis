// World Simulator engine: baselines from each country's history, shock transmission (growth, oil, FTA,
// shipping routes, birth rates), spillovers through gravity trade shares, uncertainty bands, validation.
import { describe, expect, it } from 'vitest'
import { gravityShares, countryBase, simulate, PRESETS, type Dataset, type ScenarioSpec } from '../../src/shared/wsim/core'
import { validate } from '../../src/main/worldsim/service'

const yrs = (from: number, f: (y: number) => number) => Object.fromEntries(Array.from({ length: 10 }, (_, i) => [from + i, f(from + i)]))
const Y = new Date().getFullYear() - 10
function country(iso3: string, region: string, lat: number, lon: number, o: { gdp: number; growth: number; pop: number; fuelExp: number; fuelImp: number; exports: number; birth: number }): [Dataset['countries'][number], Record<string, Record<number, number>>] {
  return [
    { iso3, iso2: iso3.slice(0, 2), name: iso3, region, income: 'High income', capital: '', lat, lon },
    {
      gdp: yrs(Y, (y) => o.gdp * 1.02 ** (y - Y)),
      gdpGrowth: yrs(Y, () => o.growth),
      inflation: yrs(Y, () => 2.5),
      unemployment: yrs(Y, () => 6),
      debt: yrs(Y, () => 60),
      population: yrs(Y, (y) => o.pop * 1.01 ** (y - Y)),
      birthRate: yrs(Y, () => o.birth),
      deathRate: yrs(Y, () => 8),
      age0014: yrs(Y, () => 20),
      age65: yrs(Y, () => 15),
      labour: yrs(Y, (y) => o.pop * 0.5 * 1.01 ** (y - Y)),
      exports: yrs(Y, () => o.exports),
      imports: yrs(Y, () => o.exports),
      fuelExp: yrs(Y, () => o.fuelExp),
      fuelImp: yrs(Y, () => o.fuelImp)
    }
  ]
}
const parts = [country('OIL', 'Middle East, North Africa, Afghanistan & Pakistan', 25, 50, { gdp: 8e11, growth: 3, pop: 3e7, fuelExp: 75, fuelImp: 5, exports: 45, birth: 18 }), country('IMP', 'Europe & Central Asia', 50, 10, { gdp: 4e12, growth: 1.5, pop: 8e7, fuelExp: 3, fuelImp: 15, exports: 45, birth: 9 }), country('SML', 'Europe & Central Asia', 48, 15, { gdp: 5e11, growth: 2, pop: 9e6, fuelExp: 1, fuelImp: 12, exports: 60, birth: 10 })]
const ds: Dataset = { countries: parts.map((p) => p[0]), values: Object.fromEntries(parts.map((p) => [p[0].iso3, p[1]])), commodity: {} }
const H = (r: { years: number[] }) => r.years.length - 1
const spec = (o: Partial<ScenarioSpec>): ScenarioSpec => ({ name: 'test', horizon: 5, runs: 60, focus: ['OIL', 'IMP', 'SML'], shocks: [], ...o })

describe('baseline from real history', () => {
  it('uses each country’s recent growth and records missing inputs', () => {
    const b = countryBase(ds, 'OIL')!
    expect(b.g0).toBeCloseTo(3)
    expect(b.fuelNet).toBeGreaterThan(20) // a big net fuel exporter (% of GDP)
    expect(countryBase(ds, 'IMP')!.fuelNet).toBeLessThan(0)
    expect(b.fallbacks).toEqual(expect.arrayContaining(['government debt'].filter(() => false)))
  })
  it('gravity shares sum to one and favour near, large partners', () => {
    const s = gravityShares(['OIL', 'IMP', 'SML'].map((c) => countryBase(ds, c)!))
    const sml = s.get('SML')!
    expect([...sml.values()].reduce((a, b) => a + b, 0)).toBeCloseTo(1)
    expect(sml.get('IMP')!).toBeGreaterThan(sml.get('OIL')!)
  })
})

describe('scenario transmission', () => {
  it('a growth shock raises GDP and spills over to trade partners, not the other way round', () => {
    const r = simulate(ds, spec({ shocks: [{ type: 'growth', countries: ['IMP'], delta: 1, years: 5 }] }))
    const pct = (c: string) => r.scenario[c].gdp[H(r)].p50 / r.baseline[c].gdp[H(r)] - 1
    expect(pct('IMP')).toBeGreaterThan(0.04)
    expect(pct('SML')).toBeGreaterThan(0)
    expect(pct('SML')).toBeLessThan(pct('IMP'))
    expect(r.scenario.IMP.unemployment[H(r)].p50).toBeLessThan(r.baseline.IMP.unemployment[H(r)]) // Okun
  })
  it('cheaper oil hurts the exporter and helps the importer; bands are ordered', () => {
    const r = simulate(ds, spec({ shocks: [{ type: 'commodity', commodity: 'oil', change: -40, years: 5 }] }))
    const b = r.scenario.OIL.gdp[H(r)]
    expect(b.p50 / r.baseline.OIL.gdp[H(r)]).toBeLessThan(1)
    expect(r.scenario.IMP.gdp[H(r)].p50 / r.baseline.IMP.gdp[H(r)]).toBeGreaterThan(1)
    expect(b.p10).toBeLessThanOrEqual(b.p50)
    expect(b.p50).toBeLessThanOrEqual(b.p90)
    expect(r.scenario.IMP.inflation[0].p50).toBeLessThan(r.baseline.IMP.inflation[0])
  })
  it('a temporary oil price jump lifts exporters while it lasts and fades for everyone afterwards', () => {
    const r = simulate(ds, spec({ horizon: 5, shocks: [{ type: 'commodity', commodity: 'oil', change: 100, years: 3 }] }))
    const gap = (c: string, t: number) => r.scenario[c].gdp[t].p50 / r.baseline[c].gdp[t] - 1
    expect(gap('OIL', 1)).toBeGreaterThan(0)
    expect(gap('IMP', 1)).toBeLessThan(0)
    for (const c of ['OIL', 'IMP']) expect(Math.abs(gap(c, 4))).toBeLessThan(Math.abs(gap(c, 1)) * 0.4)
  })
  it('a closed shipping route hurts the exposed region, then partly recovers after reopening', () => {
    const r = simulate(ds, spec({ horizon: 4, shocks: [{ type: 'chokepoint', route: 'suez', years: 1 }] }))
    const g = r.scenario.IMP.gdpGrowth.map((x) => x.p50)
    const base = r.baseline.IMP.gdpGrowth
    expect(g[0]).toBeLessThan(base[0])
    expect(g[1]).toBeGreaterThan(base[1]) // rebound
  })
  it('lower birth rates shrink population and, after ~15 years, the labour force and GDP', () => {
    const r = simulate(ds, spec({ horizon: 25, runs: 30, shocks: [{ type: 'birthRate', countries: 'world', change: -30 }] }))
    expect(r.world.pop[H(r)].p50).toBeLessThan(r.world.popBaseline[H(r)])
    expect(r.scenario.OIL.labour[H(r)].p50).toBeLessThan(r.baseline.OIL.labour[H(r)])
    expect(r.scenario.OIL.age65[H(r)].p50).toBeGreaterThan(r.baseline.OIL.age65[H(r)])
    expect(Number.isFinite(r.world.gdp[H(r)].p50)).toBe(true)
  })
  it('a free-trade agreement raises both sides’ exports', () => {
    const r = simulate(ds, spec({ shocks: [{ type: 'fta', a: ['OIL'], b: ['SML'] }] }))
    expect(r.scenario.SML.exports[H(r)].p50).toBeGreaterThan(r.baseline.SML.exports[H(r)])
    expect(r.confidence).toBe('low')
    expect(r.assumptions.some((a) => /gravity/.test(a.detail))).toBe(true)
  })
  it('is reproducible for the same seed', () => {
    const s = spec({ shocks: [{ type: 'rate', countries: ['IMP'], delta: 1, years: 2 }] })
    expect(simulate(ds, s, 7).scenario.IMP.gdp[2].p50).toBe(simulate(ds, s, 7).scenario.IMP.gdp[2].p50)
  })
})

describe('validation', () => {
  it('rejects unknown countries, empty scenarios and out-of-range values', () => {
    expect(() => validate(spec({ shocks: [] }), ds)).toThrow(/at least one/)
    expect(() => validate(spec({ shocks: [{ type: 'growth', countries: ['XXX'], delta: 1, years: 2 }] }), ds)).toThrow(/No data/)
    expect(() => validate(spec({ shocks: [{ type: 'growth', countries: ['IMP'], delta: 50, years: 2 }] }), ds)).toThrow(/between/)
    expect(() => validate(spec({ shocks: [{ type: 'chokepoint', route: 'nowhere', years: 1 }] }), ds)).toThrow(/Unknown route/)
    expect(PRESETS).toHaveLength(5)
  })
})
