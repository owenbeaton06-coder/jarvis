// Extra World Simulator sources, all free and without a key. A failed source keeps its old data and records
// the error; nothing is filled in.
// • WITS (World Bank / UN Comtrade): observed goods trade by partner and product group, latest year reported.
// • Our World in Data: Maddison Project Database 2023, population with UN projections, reserves, temperature.
// • IMF DataMapper: World Economic Outlook growth, inflation and government debt, including projections.
import type Database from 'better-sqlite3'
import { INDICATORS } from '@shared/wsim/core'

type Get = (url: string) => Promise<string>
const now = () => new Date().toISOString()
export const PRODUCTS: Record<string, string> = { Total: 'All goods', Food: 'Food', Fuels: 'Fuels', OresMtls: 'Ores and metals', '28-38_Chemicals': 'Chemicals and medicines', '84-85_MachElec': 'Machinery and electronics', '86-89_Transport': 'Vehicles and transport equipment', '50-63_TextCloth': 'Textiles and clothing' }
/** WITS uses a few of its own country codes. */
const FIX: Record<string, string> = { ROM: 'ROU', ZAR: 'COD', SER: 'SRB', MNT: 'MNE', SUD: 'SDN', TMP: 'TLS' }
const WITS = 'https://wits.worldbank.org/API/V1/SDMX/V21/rest/data/DF_WITS_TradeStats_Trade'
const OWID = 'https://ourworldindata.org/grapher'
const IMF = 'https://www.imf.org/external/datamapper/api/v1'

export function parseCsv(text: string): { head: string[]; rows: string[][] } {
  const line = (l: string) => {
    const out: string[] = []
    let cur = ''
    let q = false
    for (let i = 0; i < l.length; i++) {
      const c = l[i]
      if (c === '"') q && l[i + 1] === '"' ? ((cur += '"'), i++) : (q = !q)
      else if (c === ',' && !q) (out.push(cur), (cur = ''))
      else cur += c
    }
    return [...out, cur]
  }
  const ls = text.split(/\r?\n/).filter(Boolean)
  return { head: line(ls[0] ?? ''), rows: ls.slice(1).map(line) }
}

export function parseWits(xml: string): { reporter: string; partner: string; product: string; flow: 'X' | 'M'; year: number; value: number }[] {
  const out: ReturnType<typeof parseWits> = []
  for (const s of xml.split('<generic:Series>').slice(1)) {
    const g = (id: string) => s.match(new RegExp(`id="${id}" value="([^"]*)"`))?.[1] ?? ''
    const fix = (c: string) => FIX[c] ?? c
    for (const o of s.matchAll(/id="TIME_PERIOD" value="(\d{4})"[^]*?<generic:ObsValue value="([^"]+)"/g)) {
      const value = Number(o[2])
      if (Number.isFinite(value)) out.push({ reporter: fix(g('REPORTER')), partner: fix(g('PARTNER')), product: g('PRODUCTCODE'), flow: g('INDICATOR').startsWith('XPRT') ? 'X' : 'M', year: Number(o[1]), value })
    }
  }
  return out
}

export async function pool<T>(items: T[], n: number, f: (x: T) => Promise<void>): Promise<void> {
  const q = [...items]
  await Promise.all(Array.from({ length: n }, async () => { while (q.length) await f(q.shift()!) }))
}

export const EXTRA_SOURCES = ['long.gdppc', 'long.pop', 'long.popProj', 'long.temp', 'imf.growth', 'imf.inflation', 'imf.debt', 'trade']

export async function refreshExtra(db: Database.Database, get: Get, tick: (label: string) => void): Promise<{ ok: string[]; failed: string[] }> {
  const ok: string[] = []
  const failed: string[] = []
  const known = new Set((db.prepare('SELECT iso3 FROM wsim_countries').all() as { iso3: string }[]).map((r) => r.iso3))
  const done = (id: string, source: string, url: string, rows: number, year: number | null) => {
    if (!rows) throw new Error('no rows returned')
    db.prepare('INSERT INTO wsim_sources (indicator, source, url, fetched_at, rows, latest_year, error) VALUES (?,?,?,?,?,?,NULL) ON CONFLICT(indicator) DO UPDATE SET source=excluded.source, url=excluded.url, fetched_at=excluded.fetched_at, rows=excluded.rows, latest_year=excluded.latest_year, error=NULL').run(id, source, url, now(), rows, year)
    ok.push(`${id}: ${rows}`)
  }
  const attempt = async (id: string, source: string, url: string, label: string, f: () => Promise<void>) => {
    tick(label)
    try {
      await f()
    } catch (e) {
      failed.push(`${label}: ${(e as Error).message}`)
      db.prepare('INSERT INTO wsim_sources (indicator, source, url, fetched_at, rows, latest_year, error) VALUES (?,?,?,?,0,NULL,?) ON CONFLICT(indicator) DO UPDATE SET error=excluded.error').run(id, source, url, now(), (e as Error).message.slice(0, 300))
    }
  }
  const csv = async (slug: string) => {
    const { head, rows } = parseCsv(await get(`${OWID}/${slug}.csv?csvType=full&useColumnShortNames=true`))
    return (col: string) => {
      const k = head.indexOf(col)
      if (k < 0) throw new Error(`the source no longer has the column ${col}`)
      return rows.flatMap((r) => (r[1] && r[k] !== '' && Number.isFinite(Number(r[k])) ? [{ code: r[1], year: Number(r[2]), v: Number(r[k]) }] : []))
    }
  }
  const putLong = (series: string, rs: { code: string; year: number; v: number }[]) =>
    db.transaction(() => {
      if (!rs.length) throw new Error('no rows returned')
      db.prepare('DELETE FROM wsim_long WHERE series = ?').run(series)
      const ins = db.prepare('INSERT OR REPLACE INTO wsim_long (series, code, year, value) VALUES (?,?,?,?)')
      for (const r of rs) ins.run(series, r.code, r.year, r.v)
    })()
  const maxY = (rs: { year: number }[]) => rs.reduce((a, r) => Math.max(a, r.year), 0) || null

  for (const i of INDICATORS.filter((x) => x.owid)) {
    const [slug, col] = i.owid!
    await attempt(i.key, i.origin!, `${OWID}/${slug}`, i.label, async () => {
      const rs = (await csv(slug))(col).filter((r) => known.has(r.code) && r.year >= 2000)
      if (!rs.length) throw new Error('no rows returned')
      db.transaction(() => {
        db.prepare('DELETE FROM wsim_values WHERE indicator = ?').run(i.key)
        const ins = db.prepare('INSERT OR REPLACE INTO wsim_values (iso3, indicator, year, value) VALUES (?,?,?,?)')
        for (const r of rs) ins.run(r.code, i.key, r.year, r.v)
      })()
      done(i.key, i.origin!, `${OWID}/${slug}`, rs.length, maxY(rs))
    })
  }
  const M = 'Maddison Project Database 2023, via Our World in Data'
  await attempt('long.gdppc', M, `${OWID}/gdp-per-capita-maddison-project-database`, 'Historical income (Maddison)', async () => {
    const rs = (await csv('gdp-per-capita-maddison-project-database'))('gdp_per_capita')
    putLong('gdppc', rs)
    done('long.gdppc', M, `${OWID}/gdp-per-capita-maddison-project-database`, rs.length, maxY(rs))
  })
  const U = 'HYDE, Gapminder and UN World Population Prospects, via Our World in Data'
  await attempt('long.pop', U, `${OWID}/population-long-run-with-projections`, 'Population history and UN projections', async () => {
    const col = await csv('population-long-run-with-projections')
    const h = col('population_historical').filter((r) => r.year >= 1)
    const p = col('population_projection__projected')
    putLong('pop', h)
    putLong('popProj', p)
    done('long.pop', U, `${OWID}/population-long-run-with-projections`, h.length, maxY(h))
    done('long.popProj', 'UN World Population Prospects (medium projection), via Our World in Data', `${OWID}/population-long-run-with-projections`, p.length, maxY(p))
  })
  const T = 'Global temperature anomaly relative to 1850–1900, via Our World in Data'
  await attempt('long.temp', T, `${OWID}/temperature-anomaly`, 'Global temperature', async () => {
    const rs = (await csv('temperature-anomaly'))('near_surface_temperature_anomaly').filter((r) => r.code === 'OWID_WRL')
    putLong('temp', rs)
    done('long.temp', T, `${OWID}/temperature-anomaly`, rs.length, maxY(rs))
  })
  const I = 'IMF World Economic Outlook (DataMapper), includes IMF projections'
  for (const [id, code, label] of [['growth', 'NGDP_RPCH', 'IMF growth outlook'], ['inflation', 'PCPIPCH', 'IMF inflation outlook'], ['debt', 'GGXWDG_NGDP', 'IMF government debt']])
    await attempt(`imf.${id}`, I, `${IMF}/${code}`, label, async () => {
      const j = JSON.parse(await get(`${IMF}/${code}`)) as { values?: Record<string, Record<string, Record<string, number>>> }
      const rs = Object.entries(j.values?.[code] ?? {}).flatMap(([c, ys]) => (known.has(c) ? Object.entries(ys).flatMap(([y, v]) => (typeof v === 'number' ? [{ code: c, year: Number(y), v }] : [])) : []))
      putLong(`imf.${id}`, rs)
      done(`imf.${id}`, I, `${IMF}/${code}`, rs.length, maxY(rs))
    })

  // Observed trade: first the latest year each country reported, then one request per country.
  const W = 'UN Comtrade via WITS (World Bank), goods trade by partner'
  await attempt('trade', W, WITS, 'Observed trade by partner', async () => {
    const Y = new Date().getFullYear()
    const heads = parseWits(await get(`${WITS}/A..WLD.Total.XPRT-TRD-VL/?startperiod=${Y - 9}&endperiod=${Y}`))
    const last = new Map<string, number>()
    for (const h of heads) if (known.has(h.reporter)) last.set(h.reporter, Math.max(last.get(h.reporter) ?? 0, h.year))
    if (last.size < 50) throw new Error('the trade service returned too few countries')
    const back = Object.fromEntries(Object.entries(FIX).map(([a, b]) => [b, a]))
    let rows = 0
    let bad = 0
    let n = 0
    const ins = db.prepare('INSERT OR REPLACE INTO wsim_trade (reporter, product, flow, partner, year, value) VALUES (?,?,?,?,?,?)')
    await pool([...last], 3, async ([rep, year]) => {
      try {
        const all = parseWits(await get(`${WITS}/A.${back[rep] ?? rep}..${Object.keys(PRODUCTS).join('+')}.XPRT-TRD-VL+MPRT-TRD-VL/?startperiod=${year}&endperiod=${year}`))
        const world = new Map(all.filter((r) => r.partner === 'WLD').map((r) => [r.product + r.flow, r.value]))
        // Keep every partner for all goods; for product groups keep partners with at least 0.5%.
        const keep = all.filter((r) => r.value > 0 && (r.partner === 'WLD' || (known.has(r.partner) && r.partner !== rep && (r.product === 'Total' || r.value >= 0.005 * (world.get(r.product + r.flow) ?? 0)))))
        if (keep.length < 5) throw new Error('empty')
        db.transaction(() => {
          db.prepare('DELETE FROM wsim_trade WHERE reporter = ?').run(rep)
          for (const r of keep) ins.run(rep, r.product, r.flow, r.partner, r.year, r.value)
        })()
        rows += keep.length
      } catch {
        bad++
      }
      if (++n % 10 === 0) tick(`Observed trade (${n}/${last.size} countries)`)
    })
    done('trade', W, WITS, rows, Math.max(...last.values()))
    if (bad) failed.push(`Observed trade: ${bad} of ${last.size} countries did not answer (older data kept)`)
  })
  return { ok, failed }
}
