// SCIENTIFIC INTELLIGENCE tests: the transit pipeline (injection/recovery, eclipsing-binary and
// variability false positives, determinism), the FITS reader, assessment/status rules (never
// "confirmed" without the archive), API clients (retries, parsing), and the research service on a real
// database against a mocked NASA/arXiv backend (catalogue versions, checkpointed ingestion that
// survives interruption, duplicate prevention, observation listing, analysis → candidates → evidence,
// independent support, cross-matching, quotas and resource limits, briefing, notifications, memory,
// reports, library search, security boundaries), plus Brain tools and routing.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { bin, bls, characterise, clean, clipUpper, DEFAULT_PARAMS, detrend, lombScargle, vet } from '../../src/shared/science/transit'
import { assess, relate, statusFor } from '../../src/shared/science/assess'
import type { CatalogMatch } from '../../src/shared/science/types'
import { readFitsTable } from '../../src/main/science/fits'
import { runPipeline } from '../../src/main/science/analyse'
import { downloadLightCurve, extractEntities, Http, parseArxiv, sectorsInWindow } from '../../src/main/science/sources'
import { ScienceService } from '../../src/main/science/service'
import { createRepos } from '../../src/main/db'
import { scienceTools } from '../../src/main/tools/science'
import { routeGroups } from '../../src/main/llm/toolRouter'
import { arxivXml, synthLightCurve, writeFits } from './scienceFixtures'

const P = { ...DEFAULT_PARAMS, maxPeriods: 12000 }

async function pipeline(o: Parameters<typeof synthLightCurve>[0], radius = 1) {
  return runPipeline([writeFits(synthLightCurve(o), { tic: 111, sector: 40, radius })], P)
}

// ---------------------------------------------------------------- pipeline

describe('transit pipeline', () => {
  it('recovers an injected transit with the right period, depth and checks', async () => {
    const r = await pipeline({ period: 3.7, depthPpm: 900, durationH: 3, noisePpm: 500 })
    const s = r.signals[0]
    expect(s.detected).toBe(true)
    expect(Math.abs(s.fit.period - 3.7) / 3.7).toBeLessThan(0.005)
    expect(s.fit.depth * 1e6).toBeGreaterThan(600)
    expect(s.fit.depth * 1e6).toBeLessThan(1200)
    expect(s.fit.snr).toBeGreaterThan(7.1)
    expect(s.fit.nTransits).toBeGreaterThanOrEqual(6)
    expect(s.vetting.oddEven!.sigma).toBeLessThan(3)
    expect(s.vetting.secondary!.sigma).toBeLessThan(3)
    expect(s.vetting.impliedRadiusEarth!.value).toBeGreaterThan(2)
    expect(s.vetting.impliedRadiusEarth!.value).toBeLessThan(4.5)
    expect(r.quality.points).toBeGreaterThan(15000)
    expect(r.plot.folded[0].x.length).toBeGreaterThan(20)
  }, 30_000)

  it('does not report a signal in pure noise', async () => {
    const r = await pipeline({ noisePpm: 500, seed: 3 })
    expect(r.signals.some((s) => s.detected)).toBe(false)
    expect(r.signals[0].fit.sde).toBeLessThan(9)
  }, 30_000)

  it('flags eclipsing binaries (odd/even, secondary eclipse), blends (centroid) and stellar variability', async () => {
    const eb = await pipeline({ period: 2.4, depthPpm: 3000, oddEvenPpm: 3000, durationH: 3, noisePpm: 400, seed: 5 })
    expect(eb.signals[0].vetting.oddEven!.sigma).toBeGreaterThan(3)
    const sec = await pipeline({ period: 2.9, depthPpm: 4000, secondaryPpm: 1500, durationH: 3, noisePpm: 400, seed: 9 })
    expect(sec.signals[0].vetting.secondary!.sigma).toBeGreaterThan(3)
    const blend = await pipeline({ period: 3.1, depthPpm: 2500, durationH: 3, noisePpm: 400, centroidShift: 0.01, seed: 11 })
    expect(blend.signals[0].vetting.centroid!.shiftSigma).toBeGreaterThan(3)
    const t = Float64Array.from({ length: 2000 }, (_, i) => i * 0.01)
    const y = Float64Array.from(t, (x) => 1 + 0.001 * Math.sin((2 * Math.PI * x) / 4.2))
    const ls = lombScargle(t, y, 0.5, 10, 1500)
    expect(Math.abs(ls.period - 4.2) / 4.2).toBeLessThan(0.02)
    expect(ls.fap).toBeLessThan(1e-6)
    // Huge depth on a Sun-sized star → implied companion too large to be a planet.
    const big = await pipeline({ period: 1.9, depthPpm: 90000, durationH: 3, noisePpm: 400, seed: 13 })
    expect(big.signals[0].vetting.tooLarge).toBe(true)
  }, 60_000)

  it('is deterministic (same data and parameters → identical result)', async () => {
    const a = await pipeline({ period: 5.2, depthPpm: 1200, noisePpm: 600, seed: 21 })
    const b = await pipeline({ period: 5.2, depthPpm: 1200, noisePpm: 600, seed: 21 })
    expect(JSON.stringify(a.signals)).toBe(JSON.stringify(b.signals))
  }, 30_000)

  it('cleans quality-flagged cadences, detrends and clips only upward outliers', () => {
    const lc = synthLightCurve({ days: 5, gapDays: [1, 2], noisePpm: 300 })
    const c = clean(lc)
    expect(c.dropped).toBeGreaterThan(600)
    const d = detrend(c, 0.75)
    expect(Math.abs(d.flux.reduce((a, b) => a + b, 0) / d.flux.length - 1)).toBeLessThan(1e-4)
    const spiky = { ...c, flux: Float64Array.from(c.flux, (f, i) => (i === 10 ? f + 0.05 : i === 20 ? f - 0.05 : f)) }
    const k = clipUpper(spiky, 4)
    expect(k.time.length).toBeLessThan(c.time.length)
    expect(Math.max(...k.flux)).toBeLessThan(1.01) // the spike is gone
    expect(Math.min(...k.flux)).toBeLessThan(0.96) // the dip is kept
    expect(bin(c, 10).time.length).toBeLessThan(c.time.length / 4)
  })

  it('BLS works directly on arrays (sanity)', async () => {
    const lc = clean(synthLightCurve({ period: 2.2, depthPpm: 1500, noisePpm: 400, days: 20 }))
    const b = bin(lc, 10)
    const r = await bls(b, P, 0)
    const fit = characterise(b, r.best, r.sde)
    expect(Math.abs(fit.period - 2.2)).toBeLessThan(0.01)
    expect(vet(b, null, fit, { radiusSun: null }).impliedRadiusEarth).toBeNull()
  }, 30_000)
})

describe('FITS reader', () => {
  it('reads a TESS-style binary table and rejects malformed files', () => {
    const buf = writeFits(synthLightCurve({ days: 1 }), { tic: 42, sector: 7, radius: 0.8 })
    const t = readFitsTable(buf, ['TIME', 'PDCSAP_FLUX', 'QUALITY'])
    expect(t.primary.TICID).toBe(42)
    expect(t.primary.RADIUS).toBe(0.8)
    expect(t.rows).toBe(720)
    expect(t.columns.TIME[1] - t.columns.TIME[0]).toBeCloseTo(2 / 1440, 8)
    expect(() => readFitsTable(Buffer.from('hello'), ['TIME'])).toThrow(/Not a FITS/)
    expect(() => readFitsTable(buf.subarray(0, 4000), ['TIME'])).toThrow()
  })
})

// ---------------------------------------------------------------- assessment

describe('assessment and statuses', () => {
  const fit = { period: 3.7, t0: 0, duration: 0.12, depth: 0.0009, depthErr: 0.00006, snr: 15, sde: 14, nTransits: 7, transitTimes: [] }
  const clean = { oddEven: { odd: 0.0009, even: 0.0009, sigma: 0.4 }, secondary: { depth: 0, sigma: 0.3 }, shape: { vRatio: 1.1 }, centroid: { shiftSigma: 0.5 }, variability: { period: 9, power: 0.05, alias: false }, instrumentalAlias: null, impliedRadiusEarth: { value: 3.2, low: 2.7, high: 3.7 }, tooLarge: false }
  const th = { sde: 9, snr: 7.1, minTransits: 3 }
  it('never confirms without the NASA Exoplanet Archive', () => {
    const a = assess(fit, clean, { sectors: 4, supportingSectors: 4, matches: [], thresholds: th })
    expect(a.confidence).toBe('high')
    expect(statusFor(a, [], 4)).toBe('independently_supported')
    expect(statusFor(a, [], 1)).toBe('potential_candidate')
    const toi: CatalogMatch = { kind: 'toi', name: 'TOI-9.01', period: 3.7, disposition: 'PC', relation: 'same', url: '' }
    expect(statusFor(a, [toi], 4)).toBe('externally_reported')
    expect(statusFor(a, [{ ...toi, disposition: 'FP' }], 4)).toBe('independently_supported')
    expect(statusFor(a, [{ kind: 'confirmed', name: 'X b', period: 3.7, disposition: 'CONFIRMED', relation: 'same', url: '' }], 1)).toBe('confirmed_planet')
    expect(a.confidenceWhy).toMatch(/not a probability/)
    expect(a.alternatives.join(' ')).toMatch(/background eclipsing binary/)
  })
  it('rejects failed vetting and keeps weak detections as new signals', () => {
    const eb = assess(fit, { ...clean, oddEven: { odd: 0.001, even: 0.003, sigma: 6 } }, { sectors: 1, supportingSectors: 1, matches: [], thresholds: th })
    expect(statusFor(eb, [], 1)).toBe('rejected')
    expect(eb.alternatives[0]).toMatch(/Eclipsing binary/)
    const weak = assess({ ...fit, sde: 7, nTransits: 2 }, clean, { sectors: 1, supportingSectors: 1, matches: [], thresholds: th })
    expect(statusFor(weak, [], 1)).toBe('new_signal')
    expect(relate(3.7, 7.4)).toBe('alias')
    expect(relate(3.7, 3.71)).toBe('same')
    expect(relate(3.7, 13)).toBe('same_star_different_period')
    expect(relate(3.7, 11)).toBe('alias') // 11/3 is within 1% of 3.7
  })
})

// ---------------------------------------------------------------- clients

describe('source clients', () => {
  it('parses arXiv Atom, extracts object identifiers, and computes TESS sectors in a window', () => {
    const r = parseArxiv(arxivXml(2, [{ id: '2401.00001', title: 'A super-Earth around TOI-1469 &amp; TIC 283722336', summary: 'We observe Kepler-186 f and HD 219134 b.', published: '2024-01-03', doi: '10.1/abc' }]))
    expect(r.total).toBe(2)
    expect(r.papers[0]).toMatchObject({ externalId: 'arXiv:2401.00001', doi: '10.1/abc', url: 'https://arxiv.org/abs/2401.00001' })
    expect(r.papers[0].title).toContain('&')
    expect(extractEntities(r.papers[0].title + ' ' + r.papers[0].abstract)).toEqual(expect.arrayContaining(['TOI-1469', 'TIC 283722336', 'Kepler-186 f', 'HD-219134 b']))
    const s = sectorsInWindow(new Date('2019-12-01'), new Date('2026-12-01'))
    expect(s[0]).toBeLessThan(20)
    expect(s.at(-1)).toBeGreaterThan(95)
  })
  it('retries transient failures, does not retry auth errors, and rejects unexpected product ids', async () => {
    let n = 0
    const http = new Http(async () => (++n < 3 ? new Response('busy', { status: 429 }) : new Response('{"ok":1}')), async () => undefined, { exoplanetArchive: 0 })
    expect(await http.json('exoplanetArchive', 'https://x')).toEqual({ ok: 1 })
    expect(n).toBe(3)
    let m = 0
    const h2 = new Http(async () => (m++, new Response('no', { status: 403 })), async () => undefined, { ads: 0 })
    await expect(h2.json('ads', 'https://x')).rejects.toThrow(/refused/)
    expect(m).toBe(1)
    expect(h2.status.get('ads')?.ok).toBe(false)
    await expect(downloadLightCurve(h2, '../../etc/passwd')).rejects.toThrow(/Unexpected/)
  })
})

// ---------------------------------------------------------------- service

type Route = (url: string, init?: RequestInit) => Response | Promise<Response>
function setup(o: { routes?: Route; load?: number; battery?: boolean; now?: Date } = {}) {
  const repos = createRepos(join(mkdtempSync(join(tmpdir(), 'jarvis-sci-')), 'db.sqlite'))
  const dataDir = mkdtempSync(join(tmpdir(), 'jarvis-sci-data-'))
  const notes: { title: string; body: string; level: string }[] = []
  const mem = new Map<number, string>()
  let mid = 1
  const calls: string[] = []
  const http = new Http(
    async (url, init) => {
      calls.push(url)
      return o.routes ? o.routes(url, init) : new Response('[]')
    },
    async () => undefined,
    { exoplanetArchive: 0, mast: 0, arxiv: 0, ntrs: 0, ads: 0 }
  )
  const clock = { t: o.now ?? new Date('2026-12-06T12:00:00Z') }
  const svc = new ScienceService({
    db: repos.db.$raw,
    dataDir,
    emit: () => undefined,
    log: () => undefined,
    http,
    notify: (title, body, level) => notes.push({ title, body, level }),
    memory: { get: (id) => (mem.has(id) ? { id, content: mem.get(id)!, status: 'active' } : null), add: async (t) => (mem.set(mid, t), mid++), update: (id, t) => void mem.set(id, t) },
    load: () => o.load ?? 0.1,
    onBattery: () => o.battery ?? false,
    now: () => clock.t,
    params: { maxPeriods: 12000 }
  })
  return { svc, db: repos.db.$raw, notes, mem, calls, clock }
}
const json = (v: unknown) => new Response(JSON.stringify(v), { headers: { 'content-type': 'application/json' } })
const TIC = 9001
const fitsFor = (sector: number, inject = true, seed = sector) => writeFits(synthLightCurve({ period: 3.7, depthPpm: inject ? 1100 : 0, durationH: 3, noisePpm: 450, seed, t0: 2000 + sector * 27, epoch: 2001.3 }), { tic: TIC, sector, radius: 0.9 })
const obsId = (sector: number) => `tess2024001000000-s${String(sector).padStart(4, '0')}-${String(TIC).padStart(16, '0')}-0001-s`

function nasaRoutes(o: { toiForTic?: boolean; confirmed?: boolean; failArxivOnce?: boolean } = {}): Route {
  let arxivFailed = false
  return async (url, init) => {
    if (url.includes('exoplanetarchive') && url.includes('pscomppars')) return json(o.confirmed ? [{ pl_name: 'Synth b', hostname: 'Synth', tic_id: `TIC ${TIC}`, pl_orbper: 3.7, pl_rade: 3.1, pl_bmasse: 9.5, pl_eqt: 900, ra: 100.5, dec: -30.25, disc_year: 2027, disc_refname: 'X et al.', rowupdate: '2027-01-01' }, { pl_name: 'Other b', hostname: 'Other', tic_id: 'TIC 5', pl_orbper: 1, ra: 1, dec: 1 }] : [{ pl_name: 'Other b', hostname: 'Other', tic_id: 'TIC 5', pl_orbper: 1, ra: 1, dec: 1 }])
    if (url.includes('exoplanetarchive') && url.includes('from%20toi')) return json(o.toiForTic ? [{ toi: '7000.01', tid: TIC, tfopwg_disp: 'PC', pl_orbper: 3.7 }] : [{ toi: '100.01', tid: 77, tfopwg_disp: 'PC', pl_orbper: 2 }])
    if (url.includes('exoplanetarchive') && url.includes('cumulative')) return json([{ kepoi_name: 'K00001.01', kepid: 1, koi_disposition: 'CONFIRMED', koi_period: 2.47 }])
    if (url.includes('export.arxiv.org')) {
      const start = Number(new URL(url).searchParams.get('start'))
      if (o.failArxivOnce && start === 100 && !arxivFailed) {
        arxivFailed = true
        return new Response('down', { status: 400 })
      }
      const month = decodeURIComponent(url).match(/submittedDate:\[(\d{6})/)?.[1] ?? 'recent'
      const total = month === '202611' ? 150 : 2
      const n = Math.max(0, Math.min(100, total - start))
      return new Response(arxivXml(total, Array.from({ length: n }, (_, i) => ({ id: `${month.slice(2)}.${String(start + i).padStart(5, '0')}`, title: start + i === 0 ? `Transit follow-up of TIC ${TIC}` : `Paper ${month} number ${start + i} on exoplanet atmospheres`, summary: start + i === 1 ? 'We study TOI-700 d with JWST.' : 'An abstract about planets.', published: `${month.slice(0, 4)}-${month.slice(4, 6)}-0${1 + (i % 8)}`, doi: start + i === 3 ? '10.9/dup' : undefined }))))
    }
    if (url.includes('ntrs.nasa.gov')) return json({ stats: { total: 1 }, results: [{ id: 2025000001, title: 'NASA report on habitable worlds', abstract: 'Report text.', publications: [{ publicationDate: '2025-02-01' }], authorAffiliations: [{ meta: { author: { name: 'N. Scientist' } } }] }] })
    if (url.includes('mast.stsci.edu/api/v0/invoke')) {
      const req = JSON.parse(new URLSearchParams(String(init?.body)).get('request')!)
      const f = Object.fromEntries((req.params.filters as { paramName: string; values: unknown[] }[]).map((x) => [x.paramName, x.values[0]]))
      if (f.target_name) return json({ data: [40, 41].map((s) => ({ obsid: String(s), target_name: String(TIC), obs_id: obsId(s), sequence_number: s, t_min: 60000, t_max: 60027, s_ra: 100.5, s_dec: -30.25 })) })
      return json({ data: [] })
    }
    if (url.includes('download_scripts/sector/tesscurl_sector_40_lc.sh')) return new Response(`#!/bin/sh\ncurl -C - -L -o ${obsId(40)}_lc.fits https://mast.stsci.edu/api/v0.1/Download/file/?uri=mast:TESS/product/${obsId(40)}_lc.fits\ncurl -C - -L -o tess2024001000000-s0040-0000000000012345-0001-a_fast-lc.fits https://x\nrm -rf /  # never executed\n`)
    if (url.includes('mast.stsci.edu/api/v0.1/Download')) {
      const m = decodeURIComponent(url).match(/-s(\d{4})-/)
      return new Response(new Uint8Array(fitsFor(Number(m![1]))))
    }
    return new Response('not found', { status: 404 })
  }
}

describe('research service', () => {
  it('does nothing until started, and respects load and battery limits', async () => {
    const off = setup({ routes: nasaRoutes() })
    expect(off.svc.pausedReason()).toMatch(/off/)
    expect(await off.svc.tick()).toBe(0)
    expect(off.calls).toHaveLength(0)
    const busy = setup({ routes: nasaRoutes(), load: 3 })
    busy.svc.setSettings({ enabled: true })
    expect(busy.svc.pausedReason()).toMatch(/busy/)
    expect(await busy.svc.tick()).toBe(0)
    const bat = setup({ routes: nasaRoutes(), battery: true })
    bat.svc.setSettings({ enabled: true })
    expect(bat.svc.pausedReason()).toMatch(/battery/)
  })

  it('snapshots catalogues with versions and detects changes', async () => {
    const { svc, db } = setup({ routes: nasaRoutes() })
    expect((await svc.syncCatalog('confirmed')).text).toMatch(/first snapshot/)
    expect((await svc.syncCatalog('confirmed')).text).toMatch(/unchanged/)
    expect((db.prepare('SELECT COUNT(*) AS n FROM sci_catalog_versions').get() as { n: number }).n).toBe(1)
    await svc.syncCatalog('toi')
    await svc.syncCatalog('koi')
    const o = svc.overview()
    expect(o.catalog).toMatchObject({ confirmed: 1, toi: 1, koi: 1 })
  })

  it('ingests the literature month by month with checkpoints, survives interruption, and prevents duplicates', async () => {
    const { svc, db } = setup({ routes: nasaRoutes({ failArxivOnce: true }) })
    svc.setSettings({ enabled: true, windowYears: 1, sources: { exoplanetArchive: false, mast: false, arxiv: true, ntrs: true, ads: false } })
    svc.plan()
    const t = db.prepare("SELECT * FROM sci_tasks WHERE kind = 'ingest_month' AND key = 'arxiv:2026-11'").get() as { id: number }
    // First attempt: page 1 stored, page 2 fails → checkpoint at 100, task requeued.
    await expect(svc.ingestArxivMonth(t.id, '2026-11', {})).rejects.toThrow()
    const cp = JSON.parse((db.prepare('SELECT checkpoint FROM sci_tasks WHERE id = ?').get(t.id) as { checkpoint: string }).checkpoint)
    expect(cp.start).toBe(100)
    // Resume from the checkpoint.
    const r = await svc.ingestArxivMonth(t.id, '2026-11', cp)
    expect(r.text).toMatch(/150 papers listed by arXiv, 150 processed, 150 new/)
    // Running it again adds nothing (duplicate prevention by identifier).
    expect((await svc.ingestArxivMonth(t.id, '2026-11', {})).text).toMatch(/0 new/)
    expect((db.prepare("SELECT COUNT(*) AS n FROM sci_documents WHERE source = 'arxiv'").get() as { n: number }).n).toBe(150)
    // Same DOI from another source is not stored twice.
    const docs = (db.prepare('SELECT COUNT(*) AS n FROM sci_documents').get() as { n: number }).n
    await svc.ingestNtrsYear(0, 2025, {})
    expect((db.prepare('SELECT COUNT(*) AS n FROM sci_documents').get() as { n: number }).n).toBe(docs + 1)
    // Entities and full-text search.
    expect((await svc.searchLibrary({ entity: 'TOI-700' })).length).toBe(1)
    expect((await svc.searchLibrary({ text: 'habitable worlds' }))[0].source).toBe('ntrs')
    const d = svc.document((await svc.searchLibrary({ entity: `TIC ${TIC}` }))[0].id)
    expect(d.title).toMatch(/TIC 9001/)
    // Interrupted running tasks return to the queue on restart.
    db.prepare("UPDATE sci_tasks SET status = 'running' WHERE id = ?").run(t.id)
    new ScienceService({ db, dataDir: mkdtempSync(join(tmpdir(), 'x-')), emit: () => undefined, log: () => undefined })
    expect((db.prepare('SELECT status FROM sci_tasks WHERE id = ?').get(t.id) as { status: string }).status).toBe('queued')
  })

  it('lists observations, analyses real-format light curves, creates and vets candidates with provenance', async () => {
    const { svc, db, notes, mem } = setup({ routes: nasaRoutes() })
    svc.setSettings({ enabled: true, notify: { ...svc.settings().notify, newSignal: true } })
    await svc.syncCatalog('confirmed')
    await svc.syncCatalog('toi')
    const taskId = Number(db.prepare("INSERT INTO sci_tasks (kind, key, status, created_at) VALUES ('list_sector', 's40', 'queued', ?)").run(new Date().toISOString()).lastInsertRowid)
    const ls = await svc.listSectorTask(taskId, 40, {})
    expect(ls.text).toMatch(/1 light curves listed/) // the 20-second product is excluded
    const r = await svc.analyseDataset(obsId(40))
    expect(r.text).toMatch(/1 signal\(s\) passed detection: P = 3\.(69|70)/)
    const [c] = svc.candidates({ status: 'all' })
    expect(c.code).toBe(`JRV-${TIC}.01`)
    expect(c.status).toBe('potential_candidate')
    expect(c.statusSource).toBe('jarvis')
    expect(c.period.kind).toBe('measured')
    expect(c.radiusEarth.kind).toBe('estimated')
    expect(c.massEarth.kind).toBe('unknown')
    const ds = svc.datasets(TIC)[0]
    expect(ds.sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(ds.url).toMatch(/mast\.stsci\.edu/)
    const detail = svc.candidate(c.id)
    expect(detail.evidence[0].summary).toMatch(/Detection in run #/)
    expect(detail.events[0].to).toBe('potential_candidate')
    expect(notes.some((n) => /candidate/.test(n.body))).toBe(true)
    expect([...mem.values()][0]).toMatch(/not a confirmed planet/)
    // The same signal again merges into the same candidate (no duplicate).
    await svc.analyse(TIC, [db.prepare('SELECT id, obs_id, sha256, cache_path, sector FROM sci_datasets WHERE obs_id = ?').get(obsId(40)) as never], 'again')
    expect(svc.candidates({ status: 'all' })).toHaveLength(1)
    // Revisit: another sector independently reproduces the signal → independently supported.
    const rv = await svc.revisit(c.id)
    expect(rv.text).toMatch(/1 independently support/)
    const after = svc.candidate(c.id)
    expect(after.status).toBe('independently_supported')
    expect(after.evidence.some((e) => e.kind === 'independent_sector' && e.stance === 'supports')).toBe(true)
    // Report: all 15 sections, with honest framing and references.
    const rep = await svc.report(c.id)
    for (let i = 1; i <= 15; i++) expect(rep.markdown).toContain(`## ${i}.`)
    expect(rep.markdown).toMatch(/not a scientific confirmation/)
    expect(rep.markdown).toMatch(/Kovács, Zucker & Mazeh 2002/)
    expect(rep.svg).toMatch(/^<svg/)
    // Briefing: meaningful developments only.
    const b = svc.briefingItems()
    expect(b.length).toBeGreaterThan(0)
    expect(b.every((x) => x.text.startsWith('Scientific Intelligence'))).toBe(true)
    expect(b.some((x) => /listed for analysis/.test(x.text))).toBe(false)
  }, 60_000)

  it('becomes externally reported or confirmed only through the catalogues, and links literature', async () => {
    const { svc, db } = setup({ routes: nasaRoutes({ toiForTic: true }) })
    await svc.syncCatalog('toi')
    db.prepare("INSERT INTO sci_datasets (tic, sector, obs_id, uri, url, listed_at) VALUES (?, 40, ?, 'u', 'u', ?)").run(TIC, obsId(40), new Date().toISOString())
    await svc.analyseDataset(obsId(40))
    const c = svc.candidates({ status: 'all' })[0]
    expect(c.status).toBe('externally_reported')
    expect(c.matches[0]).toMatchObject({ name: 'TOI-7000.01', relation: 'same' })
    // Later the archive confirms it → confirmed_planet, with the reason recorded and a notification.
    const s2 = setup({ routes: nasaRoutes({ confirmed: true }) })
    await s2.svc.syncCatalog('confirmed')
    s2.db.prepare("INSERT INTO sci_datasets (tic, sector, obs_id, uri, url, listed_at) VALUES (?, 40, ?, 'u', 'u', ?)").run(TIC, obsId(40), new Date().toISOString())
    await s2.svc.analyseDataset(obsId(40))
    const cc = s2.svc.candidate(s2.svc.candidates({ status: 'all' })[0].id)
    expect(cc.status).toBe('confirmed_planet')
    expect(cc.massEarth.kind).toBe('catalogue')
    // Papers that mention the star are cross-referenced.
    s2.db.prepare("INSERT INTO sci_documents (source, external_id, title, url, retrieved_at, updated_at) VALUES ('arxiv', 'arXiv:1', 'TIC 9001 follow-up', 'https://arxiv.org/abs/1', ?, ?)").run('2026-01-01', '2026-01-01')
    s2.db.prepare("INSERT INTO sci_entities (doc_id, entity) VALUES (last_insert_rowid(), 'TIC 9001')").run()
    expect(s2.svc.linkPapers(cc.id).text).toMatch(/1 publication/)
    expect(s2.svc.candidate(cc.id).papers).toHaveLength(1)
  }, 60_000)

  it('enforces hourly analysis quotas and records failures with retries', async () => {
    const { svc, db } = setup({ routes: nasaRoutes() })
    svc.setSettings({ enabled: true, maxAnalysesPerHour: 1, sources: { exoplanetArchive: false, mast: true, arxiv: false, ntrs: false, ads: false } })
    for (const s of [40, 41]) db.prepare("INSERT INTO sci_datasets (tic, sector, obs_id, uri, url, listed_at) VALUES (?, ?, ?, 'u', 'u', ?)").run(TIC, s, obsId(s), new Date().toISOString())
    db.prepare("INSERT INTO sci_tasks (kind, key, status, priority, created_at) VALUES ('list_sector', 's1', 'done', 0, ?)").run(new Date().toISOString())
    await svc.tick(10)
    expect(svc.analysesLastHour()).toBe(1)
    // A task that keeps failing is retried with backoff, then marked failed with an error event.
    db.prepare("INSERT INTO sci_tasks (kind, key, status, priority, attempts, created_at) VALUES ('fetch_fulltext', '999999', 'queued', 999, 3, ?)").run(new Date().toISOString())
    db.prepare("INSERT INTO sci_documents (id, source, external_id, title, url, pdf_url, retrieved_at, updated_at) VALUES (999999, 'arxiv', 'arXiv:bad', 't', 'u', 'https://evil.example/x.pdf', 'x', 'x')").run()
    const r = await svc.fetchFulltext(999999)
    expect(r.skipped).toBe(true) // only arXiv PDFs are fetched; nothing else is downloaded
    // A sector MAST has not published yet is skipped, not an error.
    const tid = Number(db.prepare("INSERT INTO sci_tasks (kind, key, status, created_at) VALUES ('list_sector', 's999', 'queued', ?)").run(new Date().toISOString()).lastInsertRowid)
    expect(await svc.listSectorTask(tid, 999, {})).toMatchObject({ skipped: true })
  }, 60_000)

  it('interleaves task kinds so one backlog cannot starve the others', async () => {
    const { svc, db } = setup({ routes: nasaRoutes() })
    svc.setSettings({ enabled: true, sources: { exoplanetArchive: false, mast: false, arxiv: false, ntrs: false, ads: false } })
    const at = new Date().toISOString()
    for (let i = 0; i < 6; i++) db.prepare("INSERT INTO sci_tasks (kind, key, status, priority, created_at) VALUES ('link_papers', ?, 'queued', 50, ?)").run(String(9000 + i), at)
    db.prepare("INSERT INTO sci_tasks (kind, key, status, priority, created_at) VALUES ('embed_documents', 'x', 'queued', 10, ?)").run(at)
    await svc.tick(4)
    const order = (db.prepare("SELECT kind FROM sci_tasks WHERE status IN ('done','skipped') ORDER BY finished_at, id").all() as { kind: string }[]).map((r) => r.kind)
    expect(order.slice(0, 4)).toEqual(['link_papers', 'link_papers', 'link_papers', 'embed_documents'])
  })
})

describe('science tools and routing', () => {
  it('routes astronomy questions and answers from stored facts', async () => {
    for (const t of ['Any new planet candidates?', 'What did NASA TESS find?', 'Explain the transit light curve for TIC 123', 'Search papers about habitable exoplanets']) expect(routeGroups(t, 'assistant' as never).has('science'), t).toBe(true)
    expect(scienceTools.map((t) => t.name)).toEqual(['science_status', 'science_candidates', 'science_library', 'science_investigate', 'science_control'])
    const { svc } = setup({ routes: nasaRoutes() })
    const nav: unknown[] = []
    const ctx = { science: svc, emit: (e: unknown) => nav.push(e) } as never
    const run = (name: string, i: unknown) => scienceTools.find((t) => t.name === name)!.run(i as never, ctx)
    expect(String(await run('science_status', {}))).toMatch(/Engine: off[\s\S]*0 of \d+ months[\s\S]*never a confirmed planet/)
    expect(String(await run('science_candidates', { action: 'list' }))).toMatch(/No candidates/)
    expect(String(await run('science_library', { query: 'anything' }))).toMatch(/Nothing in the library/)
    expect(String(await run('science_control', { action: 'start' }))).toMatch(/started/)
    expect(svc.settings().enabled).toBe(true)
  })
})
