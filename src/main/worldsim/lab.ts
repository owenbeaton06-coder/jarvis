// WORLD SIMULATOR 2 — the lab on top of the engine: observed trade and dependencies, supply cuts, long-run
// futures, alternative history, the power index, fictional worlds, the event timeline, projects, reports, and
// JARVIS's own analysis (suggestions, reality checks, alternatives). Everything here is computed from stored
// data and results; AI is never needed and never supplies a number.
import { COMMODITIES, CHOKEPOINTS, MODEL_VERSION, latest, type Dataset, type ScenarioSpec, type Shock, type SimResult } from '@shared/wsim/core'
import { EVENTS, type WorldEvent } from '@shared/wsim/events'
import { FUTURE_KNOBS, FUTURE_PRESETS, MILESTONES, type FutureInput, type FutureResult } from '@shared/wsim/futures'
import { HISTORY_PRESETS, simulateHistory, type HistoryInput, type HistoryResult, type LongSeries } from '@shared/wsim/history'
import { HAZARDS, LEVERS, RESOURCES, TECHS, type PolicyInput, type SupplyInput } from '@shared/wsim/modules'
import { POWER_CATEGORIES, powerIndex } from '@shared/wsim/power'
import { sampleWorld, validateWorld, worldDataset, type World } from '@shared/wsim/worlds'
import { PRODUCTS } from './sources'
import { describeShock, type WorldSim } from './service'

const now = () => new Date().toISOString()
const sg = (x: number, d = 2) => `${x >= 0 ? '+' : ''}${x.toFixed(d)}`
const bn = (v: number) => (v >= 1e12 ? `$${(v / 1e12).toFixed(2)}T` : v >= 1e9 ? `$${(v / 1e9).toFixed(1)}B` : `$${(v / 1e6).toFixed(0)}M`)

export interface Suggestion { title: string; why: string; spec?: ScenarioSpec; command?: string }

export class WorldLab {
  private long = new Map<string, LongSeries>()
  constructor(private w: WorldSim) {}
  private get db() {
    return this.w.d.db
  }
  private series(name: string): LongSeries {
    if (!this.long.has(name)) {
      const out: LongSeries = {}
      for (const r of this.db.prepare('SELECT code, year, value FROM wsim_long WHERE series = ?').iterate(name) as Iterable<{ code: string; year: number; value: number }>) (out[r.code] ??= {})[r.year] = r.value
      if (!Object.keys(out).length) throw new Error('The historical data has not been downloaded yet. Press “Refresh data” first.')
      this.long.set(name, out)
    }
    return this.long.get(name)!
  }
  /** Forget cached series after a refresh. */
  reset(): void {
    this.long.clear()
  }

  // ======================================================== trade
  private rows(sql: string, ...a: unknown[]) {
    return this.db.prepare(sql).all(...a) as { reporter: string; partner: string; product: string; flow: string; year: number; value: number }[]
  }
  /** What a country buys and sells, from whom, how concentrated, and what it depends on. Observed trade only. */
  trade(iso3: string) {
    const ds = this.w.dataset()
    const gdp = latest(ds.values[iso3]?.gdp)?.v ?? null
    const own = this.rows('SELECT * FROM wsim_trade WHERE reporter = ?', iso3)
    const mirror = !own.length
    // Countries that do not report are seen through their partners' reports, with the flow turned round.
    const rows = mirror ? this.rows('SELECT partner AS reporter, reporter AS partner, product, CASE flow WHEN \'X\' THEN \'M\' ELSE \'X\' END AS flow, year, value FROM wsim_trade WHERE partner = ?', iso3) : own
    const groups = (['X', 'M'] as const).map((flow) =>
      Object.entries(PRODUCTS).flatMap(([product, label]) => {
        const rs = rows.filter((r) => r.flow === flow && r.product === product)
        const ps = rs.filter((r) => r.partner !== 'WLD').sort((a, b) => b.value - a.value)
        const total = rs.find((r) => r.partner === 'WLD')?.value ?? ps.reduce((a, r) => a + r.value, 0)
        if (!total || !ps.length) return []
        const partners = ps.map((p) => ({ iso3: p.partner, name: this.w.nameOf(p.partner), usd: p.value * 1000, share: p.value / total }))
        return [{ product, label, usd: total * 1000, pctGdp: gdp ? ((total * 1000) / gdp) * 100 : null, hhi: Math.round(partners.reduce((a, p) => a + (p.share * 100) ** 2, 0)), partners: partners.slice(0, 12) }]
      })
    )
    const [exports, imports] = groups
    const total = imports.find((g) => g.product === 'Total')?.usd ?? 0
    const dependencies = imports
      .filter((g) => g.product !== 'Total' && g.partners[0])
      .map((g) => ({ product: g.product, label: g.label, supplier: g.partners[0], pctGdp: g.pctGdp, hhi: g.hhi, level: g.partners[0].share > 0.5 ? 'high' : g.partners[0].share > 0.3 ? 'medium' : 'low' }))
      .sort((a, b) => b.supplier.share * (b.pctGdp ?? 0) - a.supplier.share * (a.pctGdp ?? 0))
    const region = ds.countries.find((c) => c.iso3 === iso3)?.region ?? ''
    const v = ds.values[iso3] ?? {}
    return {
      iso3,
      name: this.w.nameOf(iso3),
      year: rows.length ? Math.max(...rows.map((r) => r.year)) : null,
      mirror,
      exports,
      imports,
      totalImports: total,
      dependencies,
      energy: { netImports: latest(v.energyImports), renewables: latest(v.renewables), fuelShare: latest(v.fuelImp) },
      routes: CHOKEPOINTS.map((c) => ({ id: c.id, name: c.name, exposure: c.exposure[region] ?? 0.1, note: c.note })).filter((c) => c.exposure >= 0.3).sort((a, b) => b.exposure - a.exposure)
    }
  }
  /** Biggest observed flows, for the animated map. */
  flows(product: string, iso3?: string, n = 90) {
    const rs = iso3
      ? this.rows("SELECT * FROM wsim_trade WHERE product = ? AND reporter = ? AND partner <> 'WLD' ORDER BY value DESC LIMIT ?", product, iso3, n)
      : this.rows("SELECT * FROM wsim_trade WHERE product = ? AND flow = 'X' AND partner <> 'WLD' ORDER BY value DESC LIMIT ?", product, n)
    return rs.map((r) => ({ from: r.flow === 'X' ? r.reporter : r.partner, to: r.flow === 'X' ? r.partner : r.reporter, usd: r.value * 1000, year: r.year }))
  }
  supplyInput(supplier: string, product: string, loss: number, years: number): SupplyInput {
    const ds = this.w.dataset()
    const rs = this.rows("SELECT * FROM wsim_trade WHERE partner = ? AND product = ? AND flow = 'M'", supplier, product)
    const totals = new Map(this.rows("SELECT * FROM wsim_trade WHERE partner = 'WLD' AND product = ? AND flow = 'M'", product).map((r) => [r.reporter, r.value]))
    const buyers = rs.flatMap((r) => {
      const gdp = latest(ds.values[r.reporter]?.gdp)?.v
      return gdp && gdp > 0 ? [{ iso3: r.reporter, pctGdp: ((r.value * 1000) / gdp) * 100, share: r.value / (totals.get(r.reporter) || r.value) }] : []
    })
    const gdp = latest(ds.values[supplier]?.gdp)?.v
    return { supplier, product, productLabel: PRODUCTS[product] ?? product, loss, years, year: rs.length ? Math.max(...rs.map((r) => r.year)) : 0, buyers: buyers.filter((b) => b.pctGdp > 0.003), supplierPctGdp: gdp ? Math.min(60, (rs.reduce((a, r) => a + r.value * 1000, 0) / gdp) * 100) : 0 }
  }
  async supply(supplier: string, product: string, loss: number, years: number) {
    const input = this.supplyInput(supplier, product, loss, years)
    if (!input.buyers.length) throw new Error(`No observed imports of ${input.productLabel.toLowerCase()} from ${this.w.nameOf(supplier)}.`)
    return this.w.run({ name: `${this.w.nameOf(supplier)} supplies ${Math.round(loss * 100)}% less: ${input.productLabel.toLowerCase()}`, horizon: Math.max(5, years + 2), runs: 200, focus: [supplier], shocks: [{ type: 'module', module: 'supply', input }] })
  }

  // ======================================================== power, futures, history
  power(weights: Record<string, number>) {
    return { categories: POWER_CATEGORIES, ...powerIndex(this.w.dataset(), weights) }
  }
  async futures(inputs: FutureInput[], save = true): Promise<{ id: number | null; results: FutureResult[]; summary: string }> {
    if (!inputs.length || inputs.length > 5) throw new Error('Choose one to five pathways.')
    for (const i of inputs) for (const k of FUTURE_KNOBS) if (!Number.isFinite(i[k.id]) || Math.abs(i[k.id]) > 1) throw new Error(`${k.label} must be between −1 and 1.`)
    const unPop = this.series('popProj')
    const t = this.series('temp').OWID_WRL ?? {}
    // Observed warming: the average of the last five full years, to smooth single hot years.
    const ys = Object.keys(t).map(Number).filter((y) => y < new Date().getFullYear()).sort((a, b) => b - a).slice(0, 5)
    const temp0 = ys.length ? ys.reduce((a, y) => a + t[y], 0) / ys.length : null
    const results: FutureResult[] = []
    for (const input of inputs) results.push(await this.w.compute<FutureResult>({ kind: 'future', ds: this.w.dataset(), input, unPop, temp0 }))
    const last = results[0].years.length - 1
    const summary = `By 2100 (hypothetical pathways): ${results.map((r) => `${r.input.name}: ${(r.world.pop[last].p50 / 1e9).toFixed(1)} billion people, ${bn(r.world.gdp[last].p50)} GDP, ${r.world.temp[last].p50.toFixed(1)} °C (${r.world.temp[last].p10.toFixed(1)} to ${r.world.temp[last].p90.toFixed(1)})`).join('; ')}.`
    return { id: this.w.store('future', inputs.length > 1 ? `Futures: ${inputs.map((i) => i.name).join(' vs ')}` : `Future: ${inputs[0].name}`, inputs, results, summary, save), results, summary }
  }
  history(input: HistoryInput, save = true): { id: number | null; result: HistoryResult; summary: string } {
    const result = simulateHistory(this.series('gdppc'), this.series('pop'), input)
    const summary = `Speculative alternative history, ${input.start}–${input.end}: ${result.countries.map((c) => `${this.w.nameOf(c.iso3)} income per person ${sg(c.gdpPct.p50, 0)}% vs the record (range ${sg(c.gdpPct.p10, 0)} to ${sg(c.gdpPct.p90, 0)}%)`).join('; ')}.`
    return { id: this.w.store('history', input.name, input, result, summary, save), result, summary }
  }
  /** Which countries have an income record at a given year, with values. */
  historyYear(year: number) {
    const inc = this.series('gdppc')
    const pop = this.series('pop')
    return this.w.dataset().countries.flatMap((c) => {
      const ys = Object.keys(inc[c.iso3] ?? {}).map(Number).filter((y) => y <= year && y >= year - 15)
      const y = ys.length ? Math.max(...ys) : null
      return y ? [{ iso3: c.iso3, name: c.name, year: y, gdppc: inc[c.iso3][y], pop: pop[c.iso3]?.[year] ?? null }] : []
    }).sort((a, b) => b.gdppc - a.gdppc)
  }
  timeline(): WorldEvent[] {
    const out = [...EVENTS]
    try {
      const p = this.series('popProj')
      const h = this.series('pop')
      const src = 'https://population.un.org/wpp/'
      const w = p.OWID_WRL ?? {}
      const ys = Object.keys(w).map(Number).sort((a, b) => a - b)
      for (const n of [9, 10]) {
        const y = ys.find((x) => w[x] >= n * 1e9)
        if (y) out.push({ year: y, cat: 'demography', title: `World population projected to reach ${n} billion`, text: 'UN medium projection. The date moves with every revision.', ref: src, projected: true })
      }
      const peak = ys.reduce((a, y) => (w[y] > (w[a] ?? 0) ? y : a), ys[0])
      if (peak && peak < 2100) out.push({ year: peak, cat: 'demography', title: `World population projected to peak at ${(w[peak] / 1e9).toFixed(1)} billion`, text: 'UN medium projection.', ref: src, projected: true })
      for (const c of ['IND', 'USA', 'BRA', 'IDN', 'NGA', 'CHN', 'MEX', 'TUR']) {
        const s = p[c] ?? {}
        const k = Object.keys(s).map(Number)
        if (!k.length) continue
        const m = k.reduce((a, y) => (s[y] > s[a] ? y : a), k[0])
        if (m > Math.min(...k) + 2 && m < 2100 && s[m] > Math.max(0, ...Object.values(h[c] ?? {}).slice(-3))) out.push({ year: m, cat: 'demography', title: `${this.w.nameOf(c)}’s population projected to peak`, text: `At about ${(s[m] / 1e6).toFixed(0)} million (UN medium projection).`, ref: src, countries: [c], projected: true })
      }
    } catch {
      /* no projections downloaded yet: show documented events only */
    }
    return out.sort((a, b) => a.year - b.year)
  }

  // ======================================================== fictional worlds
  worlds() {
    return (this.db.prepare('SELECT id, name, data, updated_at AS updatedAt FROM wsim_worlds ORDER BY updated_at DESC').all() as { id: number; name: string; data: string; updatedAt: string }[]).map((r) => ({ id: r.id, name: r.name, updatedAt: r.updatedAt, countries: (JSON.parse(r.data) as World).countries.map((c) => c.name) }))
  }
  world(id: number): { id: number; world: World } {
    const r = this.db.prepare('SELECT id, data FROM wsim_worlds WHERE id = ?').get(id) as { id: number; data: string } | undefined
    if (!r) throw new Error('That world no longer exists.')
    return { id: r.id, world: JSON.parse(r.data) }
  }
  saveWorld(world: World, id?: number | null): number {
    validateWorld(world)
    const data = JSON.stringify(world)
    if (id && this.db.prepare('UPDATE wsim_worlds SET name = ?, data = ?, updated_at = ? WHERE id = ?').run(world.name, data, now(), id).changes) return (this.w.d.emit(), id)
    const nid = Number(this.db.prepare('INSERT INTO wsim_worlds (name, data, created_at, updated_at) VALUES (?,?,?,?)').run(world.name, data, now(), now()).lastInsertRowid)
    this.w.d.emit()
    return nid
  }
  deleteWorld(id: number): void {
    this.db.prepare('DELETE FROM wsim_worlds WHERE id = ?').run(id)
    this.w.d.emit()
  }
  async runWorld(id: number, spec: ScenarioSpec) {
    const { world } = this.world(id)
    return this.w.run({ ...spec, focus: spec.focus.length ? spec.focus : world.countries.map((c) => c.id) }, true, { ds: worldDataset(world), worldId: id })
  }

  // ======================================================== scenario lab
  projects() {
    return this.db.prepare('SELECT p.id, p.name, p.description, p.created_at AS createdAt, (SELECT count(*) FROM wsim_scenarios s WHERE s.project_id = p.id) AS n FROM wsim_projects p ORDER BY p.id DESC').all() as { id: number; name: string; description: string; createdAt: string; n: number }[]
  }
  saveProject(name: string, description = '', id?: number): number {
    if (!name.trim()) throw new Error('Give the project a name.')
    if (id) return (this.db.prepare('UPDATE wsim_projects SET name = ?, description = ? WHERE id = ?').run(name.trim(), description, id), id)
    return Number(this.db.prepare('INSERT INTO wsim_projects (name, description, created_at) VALUES (?,?,?)').run(name.trim(), description, now()).lastInsertRowid)
  }
  /** Removes the project only; its scenarios stay and become unfiled. */
  deleteProject(id: number): void {
    this.db.transaction(() => {
      this.db.prepare('UPDATE wsim_scenarios SET project_id = NULL WHERE project_id = ?').run(id)
      this.db.prepare('DELETE FROM wsim_projects WHERE id = ?').run(id)
    })()
  }
  update(id: number, p: { name?: string; description?: string; notes?: string; projectId?: number | null }): void {
    const s = this.w.get(id)
    if (p.projectId && !this.projects().some((x) => x.id === p.projectId)) throw new Error('That project no longer exists.')
    this.db.prepare('UPDATE wsim_scenarios SET name = ?, description = ?, notes = ?, project_id = ?, updated_at = ? WHERE id = ?').run((p.name?.trim() || s.name).slice(0, 120), p.description ?? s.description, p.notes ?? s.notes, p.projectId === undefined ? s.projectId : p.projectId, now(), id)
    this.w.d.emit()
  }
  duplicate(id: number): number {
    this.w.get(id)
    const n = Number(this.db.prepare("INSERT INTO wsim_scenarios (name, spec, result, summary, notes, created_at, updated_at, kind, project_id, description, model_version, world_id) SELECT substr(name, 1, 112) || ' (copy)', spec, result, summary, notes, ?, ?, kind, project_id, description, model_version, world_id FROM wsim_scenarios WHERE id = ?").run(now(), now(), id).lastInsertRowid)
    this.w.d.emit()
    return n
  }
  runs(limit = 200) {
    return this.db.prepare('SELECT id, scenario_id AS scenarioId, kind, name, spec, seed, model_version AS modelVersion, summary, ran_at AS ranAt FROM wsim_runs ORDER BY id DESC LIMIT ?').all(limit) as { id: number; scenarioId: number | null; kind: string; name: string; spec: string; seed: number; modelVersion: string; summary: string; ranAt: string }[]
  }

  // ======================================================== analysis
  /** Is the assumed change within anything that has actually happened? Checked against the stored data. */
  challenges(spec: ScenarioSpec): string[] {
    const ds = this.w.dataset()
    const out: string[] = []
    const maxOf = (k: string) => { let b = { v: -Infinity, n: '' }; for (const c of ds.countries) { const l = latest(ds.values[c.iso3]?.[k]); if (l && l.v > b.v && (latest(ds.values[c.iso3]?.population)?.v ?? 0) > 1e6) b = { v: l.v, n: c.name } } return b }
    const sustained = (span: number) => {
      const xs: number[] = []
      for (const c of ds.countries) {
        const s = ds.values[c.iso3]?.gdpGrowth
        const ys = Object.keys(s ?? {}).map(Number).sort((a, b) => a - b)
        for (let i = 0; i + span <= ys.length; i++) xs.push(ys.slice(i, i + span).reduce((a, y) => a + s![y], 0) / span)
      }
      return xs.sort((a, b) => a - b)
    }
    for (const s of spec.shocks) {
      if (s.type === 'growth') {
        const span = Math.min(s.years, 15)
        const xs = sustained(span)
        for (const c of s.countries.slice(0, 3)) {
          const g = (ds.imf?.[c]?.growth?.[new Date().getFullYear()] ?? latest(ds.values[c]?.gdpGrowth)?.v ?? 2) + s.delta
          const rank = xs.length ? xs.filter((x) => x < g).length / xs.length : 0.5
          if (rank > 0.95 || rank < 0.05) out.push(`${this.w.nameOf(c)} would average about ${g.toFixed(1)}% growth for ${span} years. Only ${((rank > 0.5 ? 1 - rank : rank) * 100).toFixed(1)}% of all country periods since 2000 were ${rank > 0.5 ? 'faster' : 'slower'}. This is an extreme assumption.`)
        }
      } else if (s.type === 'commodity') {
        const h = this.w.commodities().find((x) => x.id === s.commodity)
        if (h?.price && h.history.length > 24) {
          const p = h.price * (1 + s.change / 100)
          const lo = Math.min(...h.history.map((x) => x.price))
          const hi = Math.max(...h.history.map((x) => x.price))
          if (p < lo || p > hi) out.push(`A ${sg(s.change, 0)}% move puts ${h.label.toLowerCase()} at ${p.toFixed(0)} ${h.unit}, outside its range of the last ten years (${lo.toFixed(0)} to ${hi.toFixed(0)}).`)
          if (s.years > 3) out.push(`Holding that price change for ${s.years} years is unusual: supply and demand normally pull prices back sooner.`)
        }
      } else if (s.type === 'chokepoint' && s.years >= 1) out.push(`A full closure of ${CHOKEPOINTS.find((c) => c.id === s.route)?.name} for ${s.years} year(s) is rare. The Suez Canal was shut from 1967 to 1975; most disruptions last days or months.`)
      else if (s.type === 'birthRate' && Math.abs(s.change) > 25) out.push(`Birth rates changing ${sg(s.change, 0)}% at once is unlikely; real shifts of that size take decades.`)
      else if (s.type === 'module' && s.module === 'policy') {
        const i = s.input
        for (const [l, k] of [['tax', 'tax'], ['education', 'education'], ['healthcare', 'health'], ['rnd', 'rnd']] as const) {
          const d = i.levers[l]
          const cur = latest(ds.values[i.country]?.[k])
          if (!d || !cur) continue
          const top = maxOf(k)
          if (cur.v + d > top.v) out.push(`${LEVERS.find((x) => x.id === l)!.label} would be ${(cur.v + d).toFixed(1)}% of GDP, more than any larger country today (${top.n}, ${top.v.toFixed(1)}%).`)
          if (cur.v + d < 0) out.push(`${LEVERS.find((x) => x.id === l)!.label} would fall below zero, which is impossible.`)
        }
        const deficit = LEVERS.filter((l) => !['tax', 'immigration', 'trade'].includes(l.id)).reduce((a, l) => a + (i.levers[l.id] ?? 0), 0) - (i.levers.tax ?? 0)
        if (deficit > 3) out.push(`The mix adds roughly ${deficit.toFixed(1)}% of GDP to the deficit every year. Lenders may demand higher interest, which the model only partly captures.`)
      } else if (s.type === 'module' && s.module === 'technology' && s.input.adoption === 'fast') out.push('Fast adoption is optimistic: electricity and computers both took decades to show up in productivity statistics.')
      else if (s.type === 'module' && s.module === 'resource') {
        const r = RESOURCES.find((x) => x.id === s.input.resource)!
        const gdp = latest(ds.values[s.input.country]?.gdp)?.v ?? 0
        const y = (s.input.size * r.per * s.input.price) / (r.annual ? 1 : s.input.life)
        if (gdp && y / gdp > 0.3) out.push(`Yearly sales would be ${((y / gdp) * 100).toFixed(0)}% of today’s economy. Few countries have ever depended on a resource that much.`)
        if (s.input.lead < 5) out.push(`Producing after ${s.input.lead} years is quick; large oil and mining projects often take 5 to 15 years.`)
      } else if (s.type === 'module' && s.module === 'supply' && s.input.loss > 0.8) out.push('Nearly complete supply losses are rare outside war or embargo; partial cuts are more typical.')
    }
    return out
  }
  alternatives(spec: ScenarioSpec): Suggestion[] {
    const out: Suggestion[] = []
    const scale = (k: number): ScenarioSpec | null => {
      const shocks = spec.shocks.map((s): Shock | null => {
        if ('delta' in s) return { ...s, delta: +(s.delta * k).toFixed(3) } as Shock
        if ('change' in s && typeof s.change === 'number') return { ...s, change: Math.max(-80, s.change * k) } as Shock
        if (s.type === 'module' && s.module === 'policy') return { ...s, input: { ...s.input, levers: Object.fromEntries(LEVERS.filter((l) => s.input.levers[l.id]).map((l) => [l.id, Math.max(l.min, Math.min(l.max, s.input.levers[l.id]! * k))])) } }
        if (s.type === 'module' && s.module === 'disaster' && k > 0) return { ...s, input: { ...s.input, severity: Math.max(0.05, Math.min(1, s.input.severity * k)) } }
        if (s.type === 'module' && s.module === 'supply' && k > 0) return { ...s, input: { ...s.input, loss: Math.max(0.05, Math.min(1, s.input.loss * k)) } }
        return null
      })
      return shocks.some((x) => x === null) ? null : { ...spec, shocks: shocks as Shock[] }
    }
    const half = scale(0.5)
    if (half) out.push({ title: 'Half as strong', why: 'Shows whether the result grows in step with the change.', spec: { ...half, name: `${spec.name.slice(0, 100)} (half)` } })
    const opp = scale(-1)
    if (opp && spec.shocks.every((s) => s.type !== 'module' || s.module === 'policy')) out.push({ title: 'The opposite', why: 'Shows who gains when the change runs the other way.', spec: { ...opp, name: `${spec.name.slice(0, 95)} (opposite)` } })
    const policy = spec.shocks.find((s) => s.type === 'module' && s.module === 'policy')
    if (policy && policy.type === 'module' && policy.module === 'policy' && !policy.input.levers.tax) {
      const cost = LEVERS.filter((l) => !['tax', 'immigration', 'trade'].includes(l.id)).reduce((a, l) => a + (policy.input.levers[l.id] ?? 0), 0)
      if (cost > 0) out.push({ title: 'The same plan, paid for with taxes', why: 'Separates the benefit of the spending from the cost of the debt.', spec: { ...spec, name: `${spec.name.slice(0, 95)} (tax-funded)`, shocks: spec.shocks.map((s) => (s === policy ? ({ ...policy, input: { ...policy.input, levers: { ...policy.input.levers, tax: Math.min(10, cost) } } } as Shock) : s)) } })
    }
    for (const s of spec.shocks) if (s.type === 'module' && s.module === 'technology') for (const a of ['slow', 'fast'] as const) if (s.input.adoption !== a) out.push({ title: a === 'slow' ? 'Slow adoption' : 'Fast adoption', why: 'Adoption speed is usually the biggest unknown.', spec: { ...spec, name: `${spec.name.slice(0, 95)} (${a})`, shocks: spec.shocks.map((x) => (x === s ? ({ ...s, input: { ...s.input, adoption: a } } as Shock) : x)) } })
    if (spec.horizon < 20) out.push({ title: 'Twice as long', why: 'Some effects fade and others build up with time.', spec: { ...spec, name: `${spec.name.slice(0, 100)} (longer)`, horizon: Math.min(30, spec.horizon * 2) } })
    return out
  }
  analyse(id: number) {
    const s = this.w.get(id)
    if (!s.result || (s.kind !== 'scenario' && s.kind !== 'world')) throw new Error('Analysis works on economic scenarios.')
    const r = s.result
    const variables = (r.sensitivity?.items ?? []).slice(0, 5).map((x) => `${x.label}: moves the result for ${r.sensitivity!.of} between ${sg(x.low)}% and ${sg(x.high)}%.`)
    const unexpected: string[] = []
    const d = r.spread?.direct ?? {}
    const biggest = Math.max(0, ...Object.values(d).map(Math.abs))
    for (const e of r.effects) {
      if (d[e.iso3] === undefined && biggest && Math.abs(e.gdpPct.p50) > 0.25 * biggest) unexpected.push(`${e.name} was not hit directly but still ends ${sg(e.gdpPct.p50)}%: it is closely tied to the affected economies through trade.`)
      else if (d[e.iso3] !== undefined && Math.sign(d[e.iso3]) !== Math.sign(e.gdpPct.p50) && Math.abs(d[e.iso3]) > 0.05) unexpected.push(`${e.name}’s direct effect is ${d[e.iso3] > 0 ? 'positive' : 'negative'}, but the final result is ${sg(e.gdpPct.p50)}%, because effects arriving from partners outweigh it.`)
      if (unexpected.length >= 4) break
    }
    const unsure = r.effects.filter((e) => e.gdpPct.p10 < 0 && e.gdpPct.p90 > 0).slice(0, 5).map((e) => e.name)
    if (unsure.length) unexpected.push(`Even the direction is uncertain for ${unsure.join(', ')}: the range includes both gains and losses.`)
    if (!unexpected.length) unexpected.push('Nothing surprising: the final effects follow the direct ones.')
    const missing = [...r.assumptions.filter((a) => a.label === 'Missing data').map((a) => a.detail), ...(r.modules ?? []).flatMap((m) => m.notes.filter((n) => /No exposure data/.test(n.label)).map((n) => `${m.title}: ${n.value}.`))]
    if (r.spread && !r.spread.observedTrade) missing.push('Observed trade between countries is not downloaded, so trade links are estimates.')
    return { variables, unexpected, missing: missing.length ? missing : ['No gaps found in the data used for the reported countries.'], challenges: s.kind === 'world' ? ['This world is invented, so there is no record to check it against.'] : this.challenges(s.spec), alternatives: s.kind === 'world' ? [] : this.alternatives(s.spec) }
  }
  /** Scenario ideas found in the data, not a fixed list. */
  suggest(): Suggestion[] {
    const ds = this.w.dataset()
    const out: Suggestion[] = []
    const big = (c: string, min = 3e7) => (latest(ds.values[c]?.population)?.v ?? 0) > min
    const deps = this.rows("SELECT m.reporter, m.partner, m.product, m.flow, m.year, m.value / t.value AS value FROM wsim_trade m JOIN wsim_trade t ON t.reporter = m.reporter AND t.product = m.product AND t.flow = 'M' AND t.partner = 'WLD' WHERE m.flow = 'M' AND m.product IN ('Fuels','Food','84-85_MachElec') AND m.partner <> 'WLD' AND m.value > 5000000 ORDER BY value DESC LIMIT 60")
    const seen = new Set<string>()
    for (const d of deps) {
      if (!big(d.reporter) || seen.has(d.partner) || out.length >= 3) continue
      seen.add(d.partner)
      out.push({ title: `What if exports of ${PRODUCTS[d.product].toLowerCase()} from ${this.w.nameOf(d.partner)} fell by half?`, why: `${this.w.nameOf(d.reporter)} buys ${(d.value * 100).toFixed(0)}% of its imported ${PRODUCTS[d.product].toLowerCase()} there (${d.year}).`, spec: { name: `${this.w.nameOf(d.partner)} halves its ${PRODUCTS[d.product].toLowerCase()} exports`, horizon: 5, runs: 200, focus: [d.partner, d.reporter], shocks: [{ type: 'module', module: 'supply', input: this.supplyInput(d.partner, d.product, 0.5, 1) }] } })
    }
    const top = (k: string, n = 1, min = 3e7, lowFirst = false) => ds.countries.filter((c) => big(c.iso3, min) && latest(ds.values[c.iso3]?.[k])).map((c) => ({ c, l: latest(ds.values[c.iso3][k])! })).sort((a, b) => (lowFirst ? a.l.v - b.l.v : b.l.v - a.l.v)).slice(0, n)
    const [low] = top('lowland')
    if (low) out.push({ title: `What if the sea rose around ${low.c.name}?`, why: `${low.l.v.toFixed(0)}% of its people live below 5 metres (${low.l.year}), the highest share of any large country.`, spec: { name: `Sea-level rise, ${low.c.name}`, horizon: 25, runs: 200, focus: [low.c.iso3], shocks: [{ type: 'module', module: 'disaster', input: { hazard: 'sea', severity: 0.5, countries: [low.c.iso3], start: 0, years: 25 } }] } })
    const [rents] = top('resourceRents')
    if (rents) out.push({ title: `What if energy prices fell by half for ${rents.c.name}?`, why: `Natural resources are ${rents.l.v.toFixed(0)}% of its GDP (${rents.l.year}).`, spec: { name: `Oil −50% and ${rents.c.name}`, horizon: 5, runs: 200, focus: [rents.c.iso3, 'SAU', 'USA'].filter((x) => ds.values[x]), shocks: [{ type: 'commodity', commodity: 'oil', change: -50, years: 3 }] } })
    const [old] = top('age65')
    if (old) out.push({ title: `Could immigration offset ageing in ${old.c.name}?`, why: `${old.l.v.toFixed(0)}% of its people are 65 or older (${old.l.year}).`, spec: { name: `${old.c.name}: more immigration`, horizon: 25, runs: 200, focus: [old.c.iso3], shocks: [{ type: 'module', module: 'policy', input: { country: old.c.iso3, years: 25, levers: { immigration: 5 } } }] } })
    const [rd] = top('rnd', 1, 3e7, true)
    if (rd) out.push({ title: `What if ${rd.c.name} raised research spending by 1% of GDP?`, why: `It spends only ${rd.l.v.toFixed(2)}% of GDP on research (${rd.l.year}).`, spec: { name: `${rd.c.name}: research push`, horizon: 20, runs: 200, focus: [rd.c.iso3], shocks: [{ type: 'module', module: 'policy', input: { country: rd.c.iso3, years: 20, levers: { rnd: 1 } } }] } })
    return out
  }

  // ======================================================== plain-language commands
  /** Runs a request in words. Rules first (they are predictable); otherwise the scenario planner. */
  async command(text: string): Promise<{ kind: 'scenario' | 'compare' | 'future' | 'history' | 'world'; ids: number[]; summary: string }> {
    const ds = this.w.dataset()
    const t = text.toLowerCase()
    const named = ds.countries.map((c) => ({ c, at: t.search(new RegExp(`\\b${c.name.toLowerCase().replace(/[^a-z ]/g, '.')}\\b`)) })).filter((x) => x.at >= 0).sort((a, b) => a.at - b.at).map((x) => x.c)
    for (const [w, iso] of [['united states|usa|america', 'USA'], ['britain|uk|england', 'GBR'], ['russia', 'RUS'], ['south korea', 'KOR'], ['turkey', 'TUR'], ['egypt', 'EGY'], ['iran', 'IRN'], ['vietnam', 'VNM']] as const) {
      const c = ds.countries.find((x) => x.iso3 === iso)
      if (c && new RegExp(`\\b(${w})\\b`).test(t) && !named.includes(c)) named.push(c)
    }
    const years = Math.max(3, Math.min(30, Number(t.match(/(\d+)\s*-?\s*years?/)?.[1] ?? 0) || 20))
    const one = async (spec: ScenarioSpec) => { const r = await this.w.run(spec); return { kind: 'scenario' as const, ids: [r.id!], summary: r.summary } }
    const many = async (specs: ScenarioSpec[]) => {
      const ids: number[] = []
      const lines: string[] = []
      for (const s of specs) { const r = await this.w.run(s); ids.push(r.id!); const c = r.result.countries[0]; const H = r.result.years.length - 1; lines.push(`• ${s.name}: ${this.w.nameOf(c)} GDP ${sg((r.result.scenario[c].gdp[H].p50 / r.result.baseline[c].gdp[H] - 1) * 100)}% vs baseline by ${r.result.years[H]} (${sg((r.result.scenario[c].gdp[H].p10 / r.result.baseline[c].gdp[H] - 1) * 100, 1)} to ${sg((r.result.scenario[c].gdp[H].p90 / r.result.baseline[c].gdp[H] - 1) * 100, 1)}), debt ${sg(r.result.scenario[c].debt[H].p50 - r.result.baseline[c].debt[H], 1)} pp of GDP`) }
      return { kind: 'compare' as const, ids, summary: `${lines.join('\n')}\nHypothetical model projections.` }
    }
    const policy = (c: string, name: string, levers: PolicyInput['levers']): ScenarioSpec => ({ name: `${this.w.nameOf(c)}: ${name}`, horizon: years, runs: 200, focus: [c], shocks: [{ type: 'module', module: 'policy', input: { country: c, years, levers } }] })
    const c = named[0]?.iso3
    if (/fictional|imaginary|invent(ed)? (a )?(country|world)|made-up/.test(t)) {
      const name = text.match(/(?:called|named)\s+["“]?([A-Z][\w-]+(?: [A-Z][\w-]+)?)/)?.[1]
      const w = sampleWorld(/resource|oil|mineral|rich in/.test(t) ? 'resource' : 'balanced', name ? `World of ${name}` : 'New world', name)
      const id = this.saveWorld(w)
      return { kind: 'world', ids: [id], summary: `Built a fictional world with ${w.countries.map((x) => x.name).join(', ')}. Every value in it is invented and can be edited in the World Builder.` }
    }
    if (/(industrial revolution|never happened|alternat\w* history|decades earlier|years (earlier|later)|had (been invented|industriali))/.test(t)) {
      const p = HISTORY_PRESETS.find((x) => (/industrial revolution/.test(t) && x.countries[0] === 'GBR') || (/trade agreement|nafta/.test(t) && x.countries[0] === 'CAN') || (/comput|invent/.test(t) && x.countries[0] === 'USA' && x.change.kind === 'growth'))
      const n = Number(t.match(/(\d+) years (?:earlier|sooner)/)?.[1] ?? NaN)
      const input: HistoryInput | undefined = c && !(p && /industrial revolution|trade agreement|nafta/.test(t)) ? { name: text.slice(0, 110), countries: named.slice(0, 5).map((x) => x.iso3), start: Number(t.match(/\b(1[5-9]\d\d|20[01]\d)\b/)?.[1] ?? 1950), end: 2020, change: { kind: 'earlier', years: Number.isFinite(n) ? n : 25 } } : p
      if (input) { const r = this.history(input); return { kind: 'history', ids: [r.id!], summary: r.summary } }
    }
    if (/\b(2050|2075|2100|futures?|end of the century)\b/.test(t) && !c) {
      const pick = /green|climate|clean/.test(t) ? [0, 1] : /tech/.test(t) ? [0, 3] : [0, 1, 2, 3]
      const r = await this.futures(pick.map((i) => FUTURE_PRESETS[i]))
      return { kind: 'future', ids: [r.id!], summary: r.summary }
    }
    if (c && /energy (polic|strateg|option|plan)/.test(t)) return many([policy(c, 'clean energy push', { energy: 1.5 }), { ...policy(c, 'nuclear build-out', { energy: 0.5 }), shocks: [{ type: 'module', module: 'policy', input: { country: c, years, levers: { energy: 0.5 } } }, { type: 'module', module: 'technology', input: { tech: 'nuclear', adoption: 'central', countries: [c], start: 3 } }] }, { ...policy(c, 'keep importing fuel while oil costs 50% more', { energy: 0.1 }), shocks: [{ type: 'commodity', commodity: 'oil', change: 50, years: Math.min(10, years) }] }])
    if (c && /(compare|competing).*(polic|strateg|plan)/.test(t)) return many([policy(c, 'invest in people', { education: 1, healthcare: 1 }), policy(c, 'invest in infrastructure and research', { infrastructure: 1.5, rnd: 0.5 }), policy(c, 'cut taxes', { tax: -2 })])
    const tech = TECHS.find((x) => t.includes(x.label.toLowerCase())) ?? (/\bai\b/.test(t) ? TECHS[0] : /robot/.test(t) ? TECHS[1] : /quantum/.test(t) ? TECHS.find((x) => x.id === 'quantum') : /technolog\w+ (breakthrough|revolution)/.test(t) ? TECHS[0] : undefined)
    if (tech) return one({ name: `${tech.label} transforms ${c ? named.map((x) => x.name).slice(0, 3).join(', ') : 'the global economy'}`, horizon: years, runs: 200, focus: c ? named.map((x) => x.iso3) : ['USA', 'CHN', 'DEU', 'IND', 'BRA', 'NGA'].filter((x) => ds.values[x]), shocks: [{ type: 'module', module: 'technology', input: { tech: tech.id, adoption: /slow/.test(t) ? 'slow' : /fast|major|breakthrough|rapid/.test(t) ? 'fast' : 'central', countries: c ? named.map((x) => x.iso3) : 'world', start: 0 } }] })
    const res = RESOURCES.find((r) => r.id !== 'other' && (t.includes(r.id) || t.includes(r.label.toLowerCase())))
    if (c && res && /(discover|finds?|found|deposit|reserve)/.test(t)) return one(this.resourceSpec(c, res.id, Number(t.match(/(\d+(?:\.\d+)?)\s*(billion|million|trillion|thousand)/)?.[1] ?? res.size)))
    const haz = HAZARDS.find((h) => new RegExp({ sea: 'sea[- ]level|sea rise', drought: 'drought', flood: 'flood', wildfire: 'wildfire|bushfire', crops: 'harvest|crop fail|famine', storm: 'hurricane|cyclone|typhoon|extreme weather|heatwave', water: 'water scarc|water short', degradation: 'degradation|deforest' }[h.id]).test(t))
    if (haz) return one({ name: `${haz.label}${c ? `, ${named.slice(0, 3).map((x) => x.name).join(', ')}` : ' worldwide'}`, horizon: haz.profile === 'hit' ? 6 : 25, runs: 200, focus: named.map((x) => x.iso3), shocks: [{ type: 'module', module: 'disaster', input: { hazard: haz.id, severity: /severe|extreme|major|massive/.test(t) ? 1 : 0.6, countries: c ? named.map((x) => x.iso3) : 'world', start: 0, years: haz.profile === 'hit' ? 1 : 25 } }] })
    if (c && /(simulate|project|forecast|develop|future|next \d+ years)/.test(t) && !/%|double|halv|oil|trade|birth|sanction|tax|invest|interest/.test(t)) return one({ name: `${named[0].name}: the next ${years} years`, horizon: years, runs: 200, focus: named.map((x) => x.iso3), shocks: [], baseline: true })
    return one(await this.w.plan(text))
  }
  resourceSpec(country: string, id: string, size: number): ScenarioSpec {
    const r = RESOURCES.find((x) => x.id === id)!
    return { name: `${this.w.nameOf(country)} discovers ${r.label.toLowerCase()}`, horizon: 25, runs: 200, focus: [country], shocks: [{ type: 'module', module: 'resource', input: { resource: id, country, size: Math.min(size, r.max), price: this.price(id), lead: 6, life: 30 } }] }
  }
  /** Today's market price where JARVIS has one (oil, copper); otherwise the stated default assumption. */
  price(id: string): number {
    const r = RESOURCES.find((x) => x.id === id)!
    const p = r.commodity ? this.w.commodities().find((c) => c.id === r.commodity)?.price : null
    if (!p) return r.price
    return id === 'copper' ? Math.round(p * 2204.62) : +p.toFixed(1)
  }

  // ======================================================== reports
  report(id: number): string {
    const s = this.w.get(id)
    const src = this.db.prepare('SELECT DISTINCT source, max(fetched_at) AS at FROM wsim_sources WHERE error IS NULL GROUP BY source').all() as { source: string; at: string }[]
    const head = [`# ${s.name}`, '', `World Simulator report. Created ${s.createdAt.slice(0, 10)}, model version ${s.modelVersion}. **This is a hypothetical model result, not a forecast.**`, '', s.description, s.notes ? `**Notes:** ${s.notes}` : ''].filter((x, i) => x || i < 4)
    const foot = ['', '## Data sources', ...(s.kind === 'world' ? ['A fictional world: no real data.'] : src.map((x) => `- ${x.source} (fetched ${x.at.slice(0, 10)})`))]
    const assume = (a: { label: string; detail: string; kind: string }[]) => ['', '## Assumptions', ...a.map((x) => `- **${x.label}** (${x.kind}): ${x.detail}`)]
    if (s.kind === 'history') {
      const h = s.result as unknown as HistoryResult
      return [...head, '## Result', s.summary, '', '| Year | ' + h.countries.map((c) => `${this.w.nameOf(c.iso3)} recorded | alternative (range)`).join(' | ') + ' |', '|---|' + h.countries.map(() => '---|---|').join(''), ...h.years.map((y, i) => [y, i] as const).filter(([y]) => y % 10 === 0 || y === h.input.end).map(([y, i]) => `| ${y} | ${h.countries.map((c) => (c.recorded[i] === null ? 'no record | ' : `${c.recorded[i]!.toFixed(0)} | ${c.alt[i].p50.toFixed(0)} (${c.alt[i].p10.toFixed(0)} to ${c.alt[i].p90.toFixed(0)})`)).join(' | ')} |`), ...assume(h.assumptions), ...foot].join('\n')
    }
    if (s.kind === 'future') {
      const f = s.result as unknown as FutureResult[]
      const cell = (b: { p10: number; p50: number; p90: number }, k: number, d: number) => `${(b.p50 / k).toFixed(d)} (${(b.p10 / k).toFixed(d)} to ${(b.p90 / k).toFixed(d)})`
      return [...head, '## Result', s.summary, ...f.flatMap((r) => ['', `### ${r.input.name}`, '| Year | Population, billion | GDP, US$ trillion | CO₂, Gt a year | Warming, °C |', '|---|---|---|---|---|', ...MILESTONES.filter((m) => r.years.includes(m)).map((m) => { const i = r.years.indexOf(m); return `| ${m} | ${cell(r.world.pop[i], 1e9, 2)} | ${cell(r.world.gdp[i], 1e12, 0)} | ${cell(r.world.co2[i], 1, 1)} | ${cell(r.world.temp[i], 1, 1)} |` })]), ...assume(f[0].assumptions), ...foot].join('\n')
    }
    const r = s.result as SimResult
    const H = r.years.length - 1
    const a = s.spec.baseline ? null : this.analyse(id)
    const p = (x: number, b: number) => sg((x / b - 1) * 100)
    return [
      ...head,
      '## What was changed',
      ...(s.spec.shocks.length ? s.spec.shocks.map((x) => `- ${describeShock(x)}`) : ['- Nothing: this projects the current path.']),
      '',
      '## Result',
      s.summary,
      '',
      `| Country | GDP vs baseline in ${r.years[H]} | Range (10th to 90th percentile) | Inflation, end | Unemployment, end | Debt, end |`,
      '|---|---|---|---|---|---|',
      ...r.countries.map((c) => `| ${s.kind === 'world' ? c : this.w.nameOf(c)} | ${p(r.scenario[c].gdp[H].p50, r.baseline[c].gdp[H])}% | ${p(r.scenario[c].gdp[H].p10, r.baseline[c].gdp[H])} to ${p(r.scenario[c].gdp[H].p90, r.baseline[c].gdp[H])}% | ${r.scenario[c].inflation[H].p50.toFixed(1)}% (${r.baseline[c].inflation[H].toFixed(1)}%) | ${r.scenario[c].unemployment[H].p50.toFixed(1)}% (${r.baseline[c].unemployment[H].toFixed(1)}%) | ${r.scenario[c].debt[H].p50.toFixed(0)}% (${r.baseline[c].debt[H].toFixed(0)}%) |`),
      '',
      'Values in brackets are the baseline.',
      ...(r.modules?.length ? ['', '## How the change was worked out', ...r.modules.flatMap((m) => [`**${m.title}**`, ...m.notes.map((n) => `- ${n.label} (${n.kind}): ${n.value}`)])] : []),
      '',
      '## Wider effects',
      ...r.effects.slice(0, 12).map((e) => `- ${e.name}: ${sg(e.gdpPct.p50)}% (${sg(e.gdpPct.p10)} to ${sg(e.gdpPct.p90)})`),
      ...(a ? ['', '## Analysis', '**What drives the result**', ...a.variables.map((x) => `- ${x}`), '', '**Worth noticing**', ...a.unexpected.map((x) => `- ${x}`), '', '**Reality check**', ...(a.challenges.length ? a.challenges : ['No assumption stands out as extreme against the data.']).map((x) => `- ${x}`), '', '**Missing data**', ...a.missing.map((x) => `- ${x}`), ...(a.alternatives.length ? ['', '**Worth trying next**', ...a.alternatives.map((x) => `- ${x.title}: ${x.why}`)] : [])] : []),
      ...assume(r.assumptions),
      ...foot
    ].join('\n')
  }
  csv(id: number): string {
    const s = this.w.get(id)
    const q = (x: unknown) => `"${String(x).replace(/"/g, '""')}"`
    if (s.kind === 'history') return ['country,year,recorded_or_interpolated,is_observation,alternative_p10,alternative_p50,alternative_p90', ...(s.result as unknown as HistoryResult).countries.flatMap((c) => (s.result as unknown as HistoryResult).years.flatMap((y, i) => (c.recorded[i] === null ? [] : [[c.iso3, y, c.recorded[i], c.observedYears.includes(y), c.alt[i].p10, c.alt[i].p50, c.alt[i].p90].join(',')])))].join('\n')
    if (s.kind === 'future') return ['pathway,metric,year,p10,p50,p90', ...(s.result as unknown as FutureResult[]).flatMap((r) => (Object.keys(r.world) as (keyof FutureResult['world'])[]).flatMap((m) => r.years.map((y, i) => [q(r.input.name), m, y, r.world[m][i].p10, r.world[m][i].p50, r.world[m][i].p90].join(','))))].join('\n')
    const r = s.result as SimResult
    return ['country,metric,year,baseline,scenario_p10,scenario_p50,scenario_p90', ...r.countries.flatMap((c) => (Object.keys(r.baseline[c]) as (keyof SimResult['baseline'][string])[]).flatMap((m) => r.years.map((y, i) => [c, m, y, r.baseline[c][m][i], r.scenario[c][m][i].p10, r.scenario[c][m][i].p50, r.scenario[c][m][i].p90].join(','))))].join('\n')
  }
  export(id: number, format: 'md' | 'csv' | 'json'): string {
    if (format === 'md') return this.report(id)
    if (format === 'csv') return this.csv(id)
    return JSON.stringify({ ...this.w.get(id), engine: MODEL_VERSION, seed: 42, note: 'Hypothetical model result, not a forecast.' }, null, 2)
  }
  defaults() {
    return { prices: Object.fromEntries(RESOURCES.map((r) => [r.id, this.price(r.id)])), market: COMMODITIES.map((c) => c.id), products: PRODUCTS }
  }
}
export type { Dataset }
