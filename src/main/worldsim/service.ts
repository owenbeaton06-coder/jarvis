// WORLD SIMULATOR (main process): real data in, scenarios out.
// • Data: World Bank WDI/WGI via api.worldbank.org (free, no key) for every country 2000–latest, with the
//   fetch time, URL and latest year per indicator; commodity prices from Yahoo Finance futures charts. If a
//   source fails, the old data stays and the failure is reported — nothing is invented.
// • Scenarios run the documented model in src/shared/worldsim.ts in a worker thread, are saved with their
//   results, compared side by side, and explained (deterministically; with AI only when asked, grounded in
//   the result numbers).
import type { Worker } from 'node:worker_threads'
import type Database from 'better-sqlite3'
import { CHOKEPOINTS, COMMODITIES, INDICATORS, INDICATOR_SOURCE, ORGANIZATIONS, PRESETS, SHOCK_LABEL, latest, MODEL_VERSION, type CountryMeta, type Dataset, type ScenarioSpec, type Shock, type SimResult } from '@shared/worldsim'
import { EXTRA_SOURCES, pool, refreshExtra } from './sources'
import { moduleTitle, validateModule } from '@shared/wsim/modules'

export interface WorldSimDeps {
  db: Database.Database
  worker: () => Worker
  ai: { ready: () => boolean; complete: (p: { system: string; prompt: string; maxTokens?: number }) => Promise<string> }
  emit: () => void
  log: (m: string, e?: unknown) => void
  fetch?: typeof fetch
}

const WB = 'https://api.worldbank.org/v2'
const now = () => new Date().toISOString()

export interface ScenarioRow { id: number; name: string; summary: string; notes: string; createdAt: string; kind: string; projectId: number | null; description: string; modelVersion: string }

export class WorldSim {
  private sentDs: Dataset | null = null
  private ds: Dataset | null = null
  private refreshing: Promise<{ ok: string[]; failed: string[] }> | null = null
  private progress = { done: 0, total: 0, label: '' }
  private w: Worker | null = null
  private next = 1
  private pending = new Map<number, { ok: (r: never) => void; fail: (e: Error) => void }>()
  private fetch: typeof fetch

  constructor(readonly d: WorldSimDeps) {
    this.fetch = d.fetch ?? ((u, i) => fetch(u, i))
  }

  // ======================================================== data
  status() {
    const sources = this.d.db.prepare('SELECT indicator, source, url, fetched_at AS fetchedAt, rows, latest_year AS latestYear, error FROM wsim_sources').all() as { indicator: string; source: string; url: string; fetchedAt: string; rows: number; latestYear: number | null; error: string | null }[]
    const countries = (this.d.db.prepare('SELECT count(*) AS n FROM wsim_countries').get() as { n: number }).n
    const fetched = sources.map((s) => s.fetchedAt).sort()[0] ?? null
    return { countries, sources, fetchedAt: fetched, refreshing: !!this.refreshing, progress: this.progress, stale: !fetched || EXTRA_SOURCES.some((x) => !sources.some((s) => s.indicator === x)) || Date.now() - Date.parse(fetched) > 30 * 86400_000, commodities: this.commodities() }
  }
  private async json<T>(url: string): Promise<T> {
    return JSON.parse(await this.text(url)) as T
  }
  private async text(url: string, tries = 3): Promise<string> {
    let last: unknown
    for (let i = 0; i < tries; i++) {
      try {
        const r = await this.fetch(url, { headers: { 'User-Agent': 'JARVIS World Simulator' }, signal: AbortSignal.timeout(60_000) })
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        return await r.text()
      } catch (e) {
        last = e
        await new Promise((res) => setTimeout(res, 800 * (i + 1)))
      }
    }
    throw last instanceof Error ? last : new Error(String(last))
  }

  /** Fetch every indicator for every country (≈35 requests), and commodity prices. Old data survives failures. */
  refresh(): Promise<{ ok: string[]; failed: string[] }> {
    this.refreshing ??= this.doRefresh().finally(() => {
      this.refreshing = null
      this.ds = null
      this.d.emit()
    })
    return this.refreshing
  }
  private async doRefresh(): Promise<{ ok: string[]; failed: string[] }> {
    const ok: string[] = []
    const failed: string[] = []
    const db = this.d.db
    this.progress = { done: 0, total: INDICATORS.length + 2 + EXTRA_SOURCES.length, label: 'Countries' }
    try {
      const res = await this.json<[unknown, { id: string; iso2Code: string; name: string; region: { value: string }; incomeLevel: { value: string }; capitalCity: string; latitude: string; longitude: string }[]]>(`${WB}/country?format=json&per_page=400`)
      const rows = (res[1] ?? []).filter((c) => c.region?.value && c.region.value !== 'Aggregates')
      db.transaction(() => {
        for (const c of rows) db.prepare('INSERT INTO wsim_countries (iso3, iso2, name, region, income, capital, lat, lon) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(iso3) DO UPDATE SET iso2=excluded.iso2, name=excluded.name, region=excluded.region, income=excluded.income, capital=excluded.capital, lat=excluded.lat, lon=excluded.lon').run(c.id, c.iso2Code, c.name, c.region.value.trim(), c.incomeLevel?.value ?? '', c.capitalCity ?? '', c.latitude ? Number(c.latitude) : null, c.longitude ? Number(c.longitude) : null)
      })()
      ok.push(`countries: ${rows.length}`)
    } catch (e) {
      failed.push(`countries: ${(e as Error).message}`)
    }
    const known = new Set((db.prepare('SELECT iso3 FROM wsim_countries').all() as { iso3: string }[]).map((r) => r.iso3))
    const year = new Date().getFullYear()
    await pool(INDICATORS.filter((i) => !i.owid), 3, async (ind) => {
      this.progress = { ...this.progress, done: this.progress.done + 1, label: ind.label }
      const url = `${WB}/country/all/indicator/${ind.code}?format=json&date=2000:${year}&per_page=20000`
      try {
        const res = await this.json<[{ pages?: number; message?: { value: string }[] }, { countryiso3code: string; date: string; value: number | null }[] | null]>(url)
        if (!res[1]) throw new Error(res[0]?.message?.[0]?.value ?? 'no data returned')
        const rows = res[1].filter((r) => r.value !== null && known.has(r.countryiso3code))
        db.transaction(() => {
          db.prepare('DELETE FROM wsim_values WHERE indicator = ?').run(ind.key)
          const ins = db.prepare('INSERT OR REPLACE INTO wsim_values (iso3, indicator, year, value) VALUES (?,?,?,?)')
          for (const r of rows) ins.run(r.countryiso3code, ind.key, Number(r.date), r.value)
          db.prepare('INSERT INTO wsim_sources (indicator, source, url, fetched_at, rows, latest_year, error) VALUES (?,?,?,?,?,?,NULL) ON CONFLICT(indicator) DO UPDATE SET source=excluded.source, url=excluded.url, fetched_at=excluded.fetched_at, rows=excluded.rows, latest_year=excluded.latest_year, error=NULL').run(ind.key, INDICATOR_SOURCE(ind.code), url, now(), rows.length, rows.length ? Math.max(...rows.map((r) => Number(r.date))) : null)
        })()
        ok.push(`${ind.key}: ${rows.length}`)
      } catch (e) {
        failed.push(`${ind.label}: ${(e as Error).message}`)
        db.prepare("INSERT INTO wsim_sources (indicator, source, url, fetched_at, rows, latest_year, error) VALUES (?,?,?,?,0,NULL,?) ON CONFLICT(indicator) DO UPDATE SET error=excluded.error").run(ind.key, INDICATOR_SOURCE(ind.code), url, now(), (e as Error).message.slice(0, 300))
      }
    })
    this.progress = { ...this.progress, done: this.progress.done + 1, label: 'Commodity prices' }
    for (const c of COMMODITIES) {
      try {
        const j = await this.json<{ chart: { result: { timestamp: number[]; indicators: { quote: { close: (number | null)[] }[] } }[] } }>(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(c.symbol)}?range=10y&interval=1mo`)
        const r = j.chart.result[0]
        const closes = r.indicators.quote[0].close
        db.transaction(() => {
          for (let i = 0; i < r.timestamp.length; i++) if (closes[i] !== null && closes[i] !== undefined) db.prepare('INSERT OR REPLACE INTO wsim_commodity (id, date, price) VALUES (?,?,?)').run(c.id, new Date(r.timestamp[i] * 1000).toISOString().slice(0, 10), closes[i])
        })()
        ok.push(`${c.id} prices`)
      } catch (e) {
        failed.push(`${c.label} prices: ${(e as Error).message}`)
      }
    }
    const extra = await refreshExtra(db, (u) => this.text(u), (label) => (this.progress = { ...this.progress, done: Math.min(this.progress.total - 1, this.progress.done + (label.includes('/') ? 0 : 1)), label }))
    ok.push(...extra.ok)
    failed.push(...extra.failed)
    this.progress = { ...this.progress, done: this.progress.total, label: 'Done' }
    return { ok, failed }
  }

  commodities() {
    return COMMODITIES.map((c) => {
      const rows = this.d.db.prepare('SELECT date, price FROM wsim_commodity WHERE id = ? ORDER BY date').all(c.id) as { date: string; price: number }[]
      const last = rows[rows.length - 1] ?? null
      return { id: c.id, label: c.label, unit: c.unit, source: `Yahoo Finance futures (${c.symbol}), monthly`, price: last?.price ?? null, at: last?.date ?? null, history: rows.slice(-120) }
    })
  }

  dataset(): Dataset {
    if (this.ds) return this.ds
    const countries = this.d.db.prepare('SELECT * FROM wsim_countries ORDER BY name').all() as CountryMeta[]
    const values: Dataset['values'] = {}
    for (const r of this.d.db.prepare('SELECT iso3, indicator, year, value FROM wsim_values').iterate() as Iterable<{ iso3: string; indicator: string; year: number; value: number }>) {
      ;((values[r.iso3] ??= {})[r.indicator] ??= {})[r.year] = r.value
    }
    const commodity = Object.fromEntries(this.commodities().map((c) => [c.id, { price: c.price, at: c.at }]))
    const trade: NonNullable<Dataset['trade']> = {}
    for (const r of this.d.db.prepare("SELECT reporter, partner, value FROM wsim_trade WHERE product = 'Total' AND flow = 'X' AND partner <> 'WLD'").iterate() as Iterable<{ reporter: string; partner: string; value: number }>) (trade[r.reporter] ??= {})[r.partner] = r.value * 1000
    const imf: NonNullable<Dataset['imf']> = {}
    for (const r of this.d.db.prepare("SELECT series, code, year, value FROM wsim_long WHERE series LIKE 'imf.%'").iterate() as Iterable<{ series: string; code: string; year: number; value: number }>) ((imf[r.code] ??= {})[r.series.slice(4) as 'growth'] ??= {})[r.year] = r.value
    this.ds = { countries, values, commodity, ...(Object.keys(trade).length ? { trade } : {}), ...(Object.keys(imf).length ? { imf } : {}) }
    return this.ds
  }

  /** One indicator for every country (latest value within 12 years) — for the map. */
  map(key: string, year?: number): { iso3: string; v: number; year: number }[] {
    const ds = this.dataset()
    if (key.startsWith('long:')) {
      const s = key.slice(5)
      const y = year ?? 2020
      // Within 10 years of a record for income (sparse early on); exact years for population.
      return (this.d.db.prepare(`SELECT code AS iso3, value AS v, year FROM wsim_long l WHERE series IN (${s === 'pop' ? "'pop','popProj'" : "'gdppc'"}) AND year = (SELECT max(year) FROM wsim_long WHERE series = l.series AND code = l.code AND year <= ? AND year >= ?) AND length(code) = 3`).all(y, y - 10) as { iso3: string; v: number; year: number }[]).sort((a, b) => a.year - b.year)
    }
    if (year) return ds.countries.flatMap((c) => { const v = ds.values[c.iso3]?.[key]?.[year]; return v === undefined ? [] : [{ iso3: c.iso3, v, year }] })
    return ds.countries.map((c) => ({ iso3: c.iso3, l: latest(ds.values[c.iso3]?.[key]) })).filter((x) => x.l).map((x) => ({ iso3: x.iso3, v: x.l!.v, year: x.l!.year }))
  }

  country(iso3: string) {
    const ds = this.dataset()
    const meta = ds.countries.find((c) => c.iso3 === iso3)
    if (!meta) throw new Error('No World Bank data for that country (it may be a territory without statistics).')
    const v = ds.values[iso3] ?? {}
    const src = new Map((this.d.db.prepare('SELECT indicator, fetched_at FROM wsim_sources').all() as { indicator: string; fetched_at: string }[]).map((r) => [r.indicator, r.fetched_at]))
    const indicators = INDICATORS.map((i) => {
      const l = latest(v[i.key], 30)
      return { key: i.key, label: i.label, unit: i.unit, group: i.group, value: l?.v ?? null, year: l?.year ?? null, source: INDICATOR_SOURCE(i.code), code: i.code, fetchedAt: src.get(i.key) ?? null, history: Object.entries(v[i.key] ?? {}).map(([y, x]) => ({ year: Number(y), v: x })).sort((a, b) => a.year - b.year) }
    })
    const ranks = Object.fromEntries(['gdp', 'population', 'gdpPc'].map((k) => {
      const sorted = this.map(k).sort((a, b) => b.v - a.v)
      return [k, { rank: sorted.findIndex((x) => x.iso3 === iso3) + 1, of: sorted.length }]
    }))
    return { meta, indicators, organizations: ORGANIZATIONS.filter((o) => o.members.includes(iso3)).map((o) => ({ id: o.id, name: o.name, kind: o.kind })), chokepoints: CHOKEPOINTS.map((c) => ({ id: c.id, name: c.name, exposure: c.exposure[meta.region] ?? 0.1 })).filter((c) => c.exposure >= 0.5), ranks }
  }

  // ======================================================== scenarios
  /** Sends work to the background thread; the data set travels only when it changed. */
  compute<T>(job: { kind: 'simulate'; ds: Dataset; spec: ScenarioSpec } | { kind: 'future'; ds: Dataset; input: unknown; unPop: unknown; temp0: number | null }): Promise<T> {
    const id = this.next++
    const w = this.worker()
    const same = job.ds === this.sentDs
    this.sentDs = job.ds
    return new Promise<T>((ok, fail) => {
      this.pending.set(id, { ok: ok as (r: never) => void, fail })
      w.postMessage({ ...job, id, seed: 42, ds: same ? null : job.ds })
    })
  }
  private worker(): Worker {
    if (this.w) return this.w
    const w = this.d.worker()
    w.unref()
    w.on('message', (m: { id: number; result?: SimResult; error?: string }) => {
      const p = this.pending.get(m.id)
      if (!p) return
      this.pending.delete(m.id)
      if (m.error) p.fail(new Error(m.error))
      else p.ok(m.result as never)
    })
    const down = (why: string) => {
      if (this.w === w) ((this.w = null), (this.sentDs = null))
      for (const p of this.pending.values()) p.fail(new Error(`The simulator stopped: ${why}`))
      this.pending.clear()
    }
    w.on('error', (e) => down(e.message))
    w.on('exit', (c) => down(`exit ${c}`))
    this.w = w
    return w
  }
  async run(spec: ScenarioSpec, save = true, o: { ds?: Dataset; worldId?: number; projectId?: number | null } = {}): Promise<{ id: number | null; result: SimResult; summary: string }> {
    const ds = o.ds ?? this.dataset()
    if (!ds.countries.length) throw new Error('No data yet — refresh the World Bank data first.')
    validate(spec, ds)
    const result = await this.compute<SimResult>({ kind: 'simulate', ds, spec })
    const summary = this.summarize(result)
    return { id: this.store(o.worldId ? 'world' : 'scenario', spec.name, spec, result, summary, save, o), result, summary }
  }
  /** Every run goes into the history; saved ones also become scenarios. */
  store(kind: string, name: string, spec: unknown, result: unknown, summary: string, save: boolean, o: { worldId?: number; projectId?: number | null } = {}): number | null {
    let id: number | null = null
    if (save) id = Number(this.d.db.prepare('INSERT INTO wsim_scenarios (name, spec, result, summary, created_at, updated_at, kind, model_version, world_id, project_id) VALUES (?,?,?,?,?,?,?,?,?,?)').run(name.slice(0, 120), JSON.stringify(spec), JSON.stringify(result), summary, now(), now(), kind, MODEL_VERSION, o.worldId ?? null, o.projectId ?? null).lastInsertRowid)
    this.d.db.prepare('INSERT INTO wsim_runs (scenario_id, kind, name, spec, seed, model_version, summary, ran_at) VALUES (?,?,?,?,?,?,?,?)').run(id, kind, name.slice(0, 120), JSON.stringify(spec), 42, MODEL_VERSION, summary, now())
    if (save) this.d.emit()
    return id
  }
  list() {
    return this.d.db.prepare('SELECT id, name, summary, notes, created_at AS createdAt, kind, project_id AS projectId, description, model_version AS modelVersion FROM wsim_scenarios ORDER BY id DESC LIMIT 5000').all() as ScenarioRow[]
  }
  get(id: number): { id: number; name: string; spec: ScenarioSpec; result: SimResult | null; summary: string; notes: string; createdAt: string; kind: string; description: string; projectId: number | null; modelVersion: string } {
    const r = this.d.db.prepare('SELECT * FROM wsim_scenarios WHERE id = ?').get(id) as Record<string, unknown> | undefined
    if (!r) throw new Error('That scenario no longer exists.')
    return { id: r.id as number, name: r.name as string, spec: JSON.parse(r.spec as string), result: r.result ? JSON.parse(r.result as string) : null, summary: r.summary as string, notes: r.notes as string, createdAt: r.created_at as string, kind: r.kind as string, description: r.description as string, projectId: r.project_id as number | null, modelVersion: r.model_version as string }
  }
  remove(id: number): void {
    this.d.db.prepare('DELETE FROM wsim_scenarios WHERE id = ?').run(id)
    this.d.emit()
  }
  setNotes(id: number, notes: string): void {
    this.d.db.prepare('UPDATE wsim_scenarios SET notes = ?, updated_at = ? WHERE id = ?').run(notes.slice(0, 4000), now(), id)
  }
  presets() {
    return PRESETS
  }

  /** Side-by-side numbers for several saved scenarios (world, regions and chosen countries at the horizon). */
  compare(ids: number[]) {
    const items = ids.slice(0, 6).map((i) => this.get(i)).filter((x) => x.result && (x.kind === 'scenario' || x.kind === 'world'))
    if (items.length < 2) throw new Error('Choose at least two economic scenarios. Futures and histories are compared on their own pages.')
    const countries = [...new Set(items.flatMap((x) => x.result!.countries))]
    return {
      scenarios: items.map((x) => {
        const r = x.result!
        const H = r.years.length - 1
        const pct = (s: number, b: number) => (s / b - 1) * 100
        return {
          id: x.id,
          name: x.name,
          horizonYear: r.years[H],
          confidence: r.confidence,
          worldGdpPct: { p10: pct(r.world.gdp[H].p10, r.world.gdpBaseline[H]), p50: pct(r.world.gdp[H].p50, r.world.gdpBaseline[H]), p90: pct(r.world.gdp[H].p90, r.world.gdpBaseline[H]) },
          worldPopPct: pct(r.world.pop[H].p50, r.world.popBaseline[H]),
          regions: Object.fromEntries(Object.entries(r.regions).map(([k, v]) => [k, pct(v.scenario[H].p50, v.baseline[H])])),
          countries: Object.fromEntries(countries.filter((c) => r.scenario[c]).map((c) => [c, { gdpPct: pct(r.scenario[c].gdp[H].p50, r.baseline[c].gdp[H]), inflationPp: r.scenario[c].inflation.reduce((a, b) => a + b.p50, 0) / r.years.length - r.baseline[c].inflation.reduce((a, b) => a + b, 0) / r.years.length, unemploymentPp: r.scenario[c].unemployment[H].p50 - r.baseline[c].unemployment[H], popPct: pct(r.scenario[c].population[H].p50, r.baseline[c].population[H]), debtPp: r.scenario[c].debt[H].p50 - r.baseline[c].debt[H] }])),
          topEffects: r.effects.slice(0, 8)
        }
      }),
      countries
    }
  }

  // ======================================================== interpretation
  nameOf(iso3: string): string {
    return this.dataset().countries.find((x) => x.iso3 === iso3)?.name ?? iso3
  }
  summarize(r: SimResult): string {
    const H = r.years.length - 1
    if (r.spec.baseline) return `Projection to ${r.years[H]} without any change (model projection, ${r.confidence} confidence): ${r.countries.slice(0, 3).map((c) => `${this.nameOf(c)} GDP ${((r.scenario[c].gdp[H].p50 / r.baseline[c].gdp[0]) * 100 - 100).toFixed(0)}% above ${r.years[0]} (range ${((r.scenario[c].gdp[H].p10 / r.baseline[c].gdp[0]) * 100 - 100).toFixed(0)} to ${((r.scenario[c].gdp[H].p90 / r.baseline[c].gdp[0]) * 100 - 100).toFixed(0)}%)`).join('; ')}.`
    const w = (r.world.gdp[H].p50 / r.world.gdpBaseline[H] - 1) * 100
    const top = r.effects.slice(0, 5).map((e) => `${e.name} ${e.gdpPct.p50 >= 0 ? '+' : ''}${e.gdpPct.p50.toFixed(2)}%`)
    return `By ${r.years[H]}: world GDP ${w >= 0 ? '+' : ''}${w.toFixed(2)}% vs baseline (model projection, ${r.confidence} confidence). Largest effects: ${top.join(', ') || 'none'}.`
  }
  /** Geopolitical and structural implications derived from the numbers (rules, not AI). */
  implications(r: SimResult): string[] {
    const ds = this.dataset()
    const H = r.years.length - 1
    const out: string[] = []
    const name = (c: string) => ds.countries.find((x) => x.iso3 === c)?.name ?? c
    // GDP ranking changes among the reported countries.
    const base = Object.keys(r.baseline).sort((a, b) => r.baseline[b].gdp[H] - r.baseline[a].gdp[H])
    const scen = Object.keys(r.scenario).sort((a, b) => r.scenario[b].gdp[H].p50 - r.scenario[a].gdp[H].p50)
    for (let i = 0; i < scen.length; i++) if (base[i] !== scen[i] && base.indexOf(scen[i]) > i) out.push(`${name(scen[i])} would overtake ${name(base[i])} in GDP by ${r.years[H]} (model projection).`)
    // Regions most affected.
    const reg = Object.entries(r.regions).map(([k, v]) => [k, (v.scenario[H].p50 / v.baseline[H] - 1) * 100] as const).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
    if (reg[0] && Math.abs(reg[0][1]) > 0.01) out.push(`Most affected region: ${reg[0][0]} (${reg[0][1] >= 0 ? '+' : ''}${reg[0][1].toFixed(2)}% GDP vs baseline).`)
    for (const s of r.spec.shocks) {
      if (s.type === 'sanctions' || s.type === 'fta') {
        const orgs = ORGANIZATIONS.filter((o) => s.a.some((c) => o.members.includes(c)) && s.b.some((c) => o.members.includes(c)))
        const split = ORGANIZATIONS.filter((o) => (s.a.some((c) => o.members.includes(c)) || s.b.some((c) => o.members.includes(c))) && !orgs.includes(o))
        if (s.type === 'sanctions' && orgs.length) out.push(`Both sides belong to ${orgs.map((o) => o.name).join(', ')} — sanctions between members would strain these organisations.`)
        if (s.type === 'fta' && orgs.length) out.push(`They already share ${orgs.map((o) => o.name).join(', ')}; an FTA deepens an existing relationship.`)
        if (split.length) out.push(`Memberships involved: ${split.slice(0, 6).map((o) => o.name).join(', ')} — partners in these groups may react (trade diversion, coordinated measures).`)
      }
      if (s.type === 'commodity' && (s.commodity === 'oil' || s.commodity === 'gas')) {
        const opec = ORGANIZATIONS.find((o) => o.id === 'OPEC')!
        out.push(`${s.change < 0 ? 'Lower' : 'Higher'} energy prices shift income ${s.change < 0 ? 'from exporters (OPEC: ' + opec.members.slice(0, 5).map(name).join(', ') + '…) to importers' : 'from importers to exporters'}; fiscal pressure is greatest in exporters with high fuel dependence.`)
      }
      if (s.type === 'chokepoint') {
        const cp = CHOKEPOINTS.find((c) => c.id === s.route)!
        out.push(`${cp.name}: ${cp.note} Most exposed regions: ${Object.entries(cp.exposure).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k]) => k).join(', ')}.`)
      }
      if (s.type === 'birthRate') out.push('Fewer births mean smaller working-age cohorts only after ~15 years, so the economic effect grows over time; older populations raise pension and health spending.')
    }
    return out
  }
  async explain(id: number, question?: string): Promise<{ text: string; ai: boolean }> {
    const s = this.get(id)
    if (!s.result) throw new Error('This scenario has no result.')
    if (s.kind === 'future' || s.kind === 'history') return { text: `${s.summary}\n\nThis is a hypothetical pathway, not a forecast or evidence about the past.`, ai: false }
    const r = s.result
    const H = r.years.length - 1
    const lines = [
      `Scenario: ${s.name}. Shocks: ${r.spec.shocks.map(describeShock).join('; ')}. Horizon ${r.years[0]}–${r.years[H]}. Confidence: ${r.confidence}.`,
      s.summary,
      ...Object.keys(r.scenario).map((c) => `${c}: GDP ${((r.scenario[c].gdp[H].p50 / r.baseline[c].gdp[H] - 1) * 100).toFixed(2)}% (range ${((r.scenario[c].gdp[H].p10 / r.baseline[c].gdp[H] - 1) * 100).toFixed(2)} to ${((r.scenario[c].gdp[H].p90 / r.baseline[c].gdp[H] - 1) * 100).toFixed(2)}), inflation end ${r.scenario[c].inflation[H].p50.toFixed(1)}% vs ${r.baseline[c].inflation[H].toFixed(1)}%, unemployment ${r.scenario[c].unemployment[H].p50.toFixed(1)}% vs ${r.baseline[c].unemployment[H].toFixed(1)}%, population ${((r.scenario[c].population[H].p50 / r.baseline[c].population[H] - 1) * 100).toFixed(2)}%.`),
      ...this.implications(r)
    ]
    const facts = lines.join('\n')
    if (!this.d.ai.ready()) return { text: `${facts}\n\nAssumptions: ${r.assumptions.map((a) => a.label).join(', ')}.`, ai: false }
    const text = await this.d.ai.complete({ system: 'You explain results from a hypothetical economic simulation to a non-expert. Use only the numbers given; say they are model projections with uncertainty, not facts or forecasts; mention the main assumptions driving them; keep it under 200 words.', prompt: `${facts}\nAssumptions: ${r.assumptions.map((a) => `${a.label}: ${a.detail}`).join(' | ')}\n${question ? `Question: ${question}` : 'Explain what this scenario shows.'}`, maxTokens: 500 })
    return { text, ai: true }
  }

  /** Words → scenario (AI when available and validated; else simple rules for the common cases). */
  async plan(text: string): Promise<ScenarioSpec> {
    const ds = this.dataset()
    const find = (name: string) => ds.countries.find((c) => c.name.toLowerCase() === name.toLowerCase() || c.iso3 === name.toUpperCase() || c.iso2 === name.toUpperCase())?.iso3 ?? ds.countries.find((c) => c.name.toLowerCase().startsWith(name.toLowerCase()))?.iso3
    if (this.d.ai.ready()) {
      try {
        const raw = await this.d.ai.complete({ system: `Turn a what-if question into JSON {"name": string, "horizon": years 1-30, "focus": [ISO3], "shocks": [...]}. Shock types: {"type":"growth","countries":[ISO3],"delta":pp,"years":n} | {"type":"commodity","commodity":"oil"|"gas"|"metals"|"food"|"gold","change":percent,"years":n} | {"type":"fta","a":[ISO3],"b":[ISO3]} | {"type":"sanctions","a":[ISO3],"b":[ISO3],"severity":0-1} | {"type":"birthRate","countries":[ISO3] or "world","change":percent} | {"type":"chokepoint","route":"suez"|"hormuz"|"malacca"|"panama"|"babelmandeb"|"bosporus","years":n} | {"type":"rate","countries":[ISO3],"delta":pp,"years":n} | {"type":"currency","countries":[ISO3],"change":percent depreciation} | {"type":"fiscal","countries":[ISO3],"delta":% of GDP per year,"years":n} | {"type":"migration","countries":[ISO3],"delta":extra people per year} | {"type":"stability","countries":[ISO3],"delta":WGI units} | {"type":"module","module":"policy","input":{"country":ISO3,"years":n,"levers":{"tax"|"spending"|"education"|"healthcare"|"infrastructure"|"rnd"|"industrial"|"energy":pp of GDP a year,"immigration":per 1000 people,"trade":pp of GDP}}}. "Doubled growth" means delta = current growth. JSON only.`, prompt: text, maxTokens: 400 })
        const j = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)) as ScenarioSpec
        const spec: ScenarioSpec = { name: String(j.name ?? text).slice(0, 120), horizon: Number(j.horizon) || 10, runs: 200, focus: (j.focus ?? []).filter((c) => ds.values[c]), shocks: j.shocks ?? [] }
        validate(spec, ds)
        return spec
      } catch (e) {
        this.d.log('world sim: AI planning failed; using rules', e)
      }
    }
    const t = text.toLowerCase()
    const pct = Number(t.match(/(-?\d+(?:\.\d+)?)\s*%/)?.[1] ?? NaN)
    const drop = /drop|fall|declin|decreas|lower|cut|crash/.test(t)
    const mentioned = ds.countries.filter((c) => t.includes(c.name.toLowerCase())).map((c) => c.iso3)
    const preset = PRESETS.find((p) => t.includes(p.title.toLowerCase().slice(8, 30)))
    if (preset) return preset.spec
    if (/oil|gas|copper|wheat|gold|commodit/.test(t)) {
      const commodity = /gas/.test(t) ? 'gas' : /copper|metal/.test(t) ? 'metals' : /wheat|food/.test(t) ? 'food' : /gold/.test(t) ? 'gold' : 'oil'
      return { name: text.slice(0, 120), horizon: 5, runs: 200, focus: mentioned.length ? mentioned : ['SAU', 'USA', 'CHN', 'DEU', 'IND'], shocks: [{ type: 'commodity', commodity, change: (Number.isFinite(pct) ? Math.abs(pct) : 30) * (drop ? -1 : 1), years: 3 }] }
    }
    const cp = CHOKEPOINTS.find((c) => t.includes(c.name.toLowerCase().split(' ')[0]) || t.includes(c.id))
    if (cp) return { name: text.slice(0, 120), horizon: 5, runs: 200, focus: mentioned, shocks: [{ type: 'chokepoint', route: cp.id, years: 1 }] }
    if (/birth|fertility/.test(t)) return { name: text.slice(0, 120), horizon: 30, runs: 150, focus: mentioned, shocks: [{ type: 'birthRate', countries: mentioned.length && !/global|world/.test(t) ? mentioned : 'world', change: (Number.isFinite(pct) ? Math.abs(pct) : 20) * (drop ? -1 : 1) }] }
    if (/free[- ]trade|fta|trade (deal|agreement)/.test(t) && mentioned.length >= 2) return { name: text.slice(0, 120), horizon: 10, runs: 200, focus: mentioned, shocks: [{ type: 'fta', a: [mentioned[0]], b: mentioned.slice(1) }] }
    if (/sanction/.test(t) && mentioned.length >= 2) return { name: text.slice(0, 120), horizon: 5, runs: 200, focus: mentioned, shocks: [{ type: 'sanctions', a: [mentioned[0]], b: mentioned.slice(1), severity: 0.8 }] }
    if (/growth|gdp/.test(t) && mentioned.length) {
      const c = mentioned[0]
      const g = latest(ds.values[c]?.gdpGrowth)?.v ?? 2
      const delta = /doubl/.test(t) ? Math.max(0.5, g) : Number.isFinite(pct) ? pct : 1
      return { name: text.slice(0, 120), horizon: 10, runs: 200, focus: mentioned, shocks: [{ type: 'growth', countries: [c], delta: drop ? -Math.abs(delta) : delta, years: 10 }] }
    }
    if (/interest|rate hike|rates/.test(t) && mentioned.length) return { name: text.slice(0, 120), horizon: 5, runs: 200, focus: mentioned, shocks: [{ type: 'rate', countries: mentioned, delta: (Number.isFinite(pct) ? pct : 1) * (drop ? -1 : 1), years: 2 }] }
    throw new Error('I could not turn that into a scenario. Try naming the countries and the change (e.g. “What if oil prices dropped by 40%?”), or use the scenario builder.')
  }

  stop(): void {
    void this.w?.terminate()
    this.w = null
  }
}

export function describeShock(s: Shock): string {
  switch (s.type) {
    case 'growth':
      return `${s.countries.join(', ')} GDP growth ${s.delta >= 0 ? '+' : ''}${s.delta} pp for ${s.years} years`
    case 'commodity':
      return `${s.commodity} price ${s.change >= 0 ? '+' : ''}${s.change}% for ${s.years} years`
    case 'fta':
      return `free-trade agreement ${s.a.join('+')} ↔ ${s.b.join('+')}`
    case 'sanctions':
      return `sanctions ${s.a.join('+')} ↔ ${s.b.join('+')} (severity ${Math.round(s.severity * 100)}%)`
    case 'birthRate':
      return `birth rates ${s.change >= 0 ? '+' : ''}${s.change}% in ${s.countries === 'world' ? 'every country' : s.countries.join(', ')}`
    case 'chokepoint':
      return `${CHOKEPOINTS.find((c) => c.id === s.route)?.name ?? s.route} closed for ${s.years} year(s)`
    case 'rate':
      return `policy rate ${s.delta >= 0 ? '+' : ''}${s.delta} pp in ${s.countries.join(', ')} for ${s.years} years`
    case 'currency':
      return `${s.countries.join(', ')} currency ${s.change >= 0 ? 'depreciates' : 'appreciates'} ${Math.abs(s.change)}%`
    case 'fiscal':
      return `${s.countries.join(', ')} government spending ${s.delta >= 0 ? '+' : ''}${s.delta}% of GDP for ${s.years} years`
    case 'migration':
      return `${s.countries.join(', ')} net migration ${s.delta >= 0 ? '+' : ''}${s.delta.toLocaleString()} people a year`
    case 'module':
      return moduleTitle(s)
    case 'stability':
      return `${s.countries.join(', ')} political stability ${s.delta >= 0 ? '+' : ''}${s.delta} (WGI units)`
  }
}

export function validate(spec: ScenarioSpec, ds: Dataset): void {
  if (!spec.name?.trim()) throw new Error('Give the scenario a name.')
  if (!Array.isArray(spec.shocks) || (!spec.shocks.length && !spec.baseline)) throw new Error('Add at least one change to simulate.')
  if (spec.shocks.length > 12) throw new Error('At most 12 changes per scenario.')
  const has = (c: string) => !!ds.values[c]
  const chk = (cs: string[], what: string) => {
    if (!cs.length) throw new Error(`Choose at least one country for: ${what}.`)
    const bad = cs.filter((c) => !has(c))
    if (bad.length) throw new Error(`No data for ${bad.join(', ')}.`)
  }
  for (const s of spec.shocks) {
    const lim = (v: number, lo: number, hi: number, what: string) => {
      if (!Number.isFinite(v) || v < lo || v > hi) throw new Error(`${what} must be between ${lo} and ${hi}.`)
    }
    if (s.type === 'module') {
      validateModule(s, has)
      continue
    }
    if (!(s.type in SHOCK_LABEL)) throw new Error(`Unknown change type “${(s as Shock).type}”.`)
    if ('countries' in s && s.countries !== 'world') chk(s.countries as string[], SHOCK_LABEL[s.type])
    if ('a' in s) (chk(s.a, 'side A'), chk(s.b, 'side B'))
    if (s.type === 'growth') (lim(s.delta, -15, 15, 'Growth change (pp)'), lim(s.years, 1, 30, 'Years'))
    if (s.type === 'commodity') (lim(s.change, -90, 300, 'Price change (%)'), lim(s.years, 1, 30, 'Years'))
    if (s.type === 'sanctions') lim(s.severity, 0, 1, 'Severity')
    if (s.type === 'birthRate') lim(s.change, -80, 100, 'Birth-rate change (%)')
    if (s.type === 'chokepoint') (lim(s.years, 1, 10, 'Years'), CHOKEPOINTS.some((c) => c.id === s.route) || (() => { throw new Error('Unknown route.') })())
    if (s.type === 'rate') (lim(s.delta, -10, 10, 'Rate change (pp)'), lim(s.years, 1, 30, 'Years'))
    if (s.type === 'currency') lim(s.change, -80, 300, 'Currency change (%)')
    if (s.type === 'fiscal') (lim(s.delta, -20, 20, 'Spending change (% of GDP)'), lim(s.years, 1, 30, 'Years'))
    if (s.type === 'migration') lim(s.delta, -5_000_000, 5_000_000, 'Migration change')
    if (s.type === 'stability') lim(s.delta, -3, 3, 'Stability change')
  }
}
