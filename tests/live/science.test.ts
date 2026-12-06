// LIVE: Scientific Intelligence against the real public services (network required). Verifies that
// the integrations retrieve real information and that the pipeline recovers a known planet from a real
// TESS light curve. Skipped when JARVIS_OFFLINE=1.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { arxivMonth, fetchCatalog, Http, listSector, ntrsSearch, sectorsForTic } from '../../src/main/science/sources'
import { ScienceService } from '../../src/main/science/service'
import { createRepos } from '../../src/main/db'

describe.skipIf(process.env.JARVIS_OFFLINE === '1')('LIVE public scientific data', () => {
  const http = new Http()
  it('NASA Exoplanet Archive: confirmed planets and TOIs', async () => {
    const conf = await fetchCatalog(http, 'confirmed')
    expect(conf.length).toBeGreaterThan(5000)
    expect(conf.find((r) => r.name === 'HD 219134 b')?.tic).toBe(283722336)
    const toi = await fetchCatalog(http, 'toi')
    expect(toi.length).toBeGreaterThan(5000)
  }, 120_000)
  it('arXiv, NTRS and MAST answer with real records', async () => {
    const a = await arxivMonth(http, '2024-01', 0, 5)
    expect(a.total).toBeGreaterThan(100)
    expect(a.papers[0].externalId).toMatch(/^arXiv:2401\./)
    const n = await ntrsSearch(http, '2024-01-01', '2024-12-31', 0, 5)
    expect(n.total).toBeGreaterThan(0)
    const s = await listSector(http, 57, 1, 50)
    expect(s.rows.length).toBe(50)
    expect(s.pages).toBeGreaterThan(100)
    expect(s.rows[0].obsId).toMatch(/-s0057-.*-s$/)
  }, 120_000)
  it('recovers the known planet HD 219134 b (TOI-1469.01) from a real TESS light curve, end to end', async () => {
    const repos = createRepos(join(mkdtempSync(join(tmpdir(), 'jarvis-live-sci-')), 'db.sqlite'))
    const svc = new ScienceService({ db: repos.db.$raw, dataDir: mkdtempSync(join(tmpdir(), 'jarvis-live-sci-data-')), emit: () => undefined, log: () => undefined, http })
    await svc.syncCatalog('toi')
    const obs = (await sectorsForTic(http, 283722336)).find((o) => o.sector === 57)!
    expect(obs).toBeTruthy()
    repos.db.$raw.prepare("INSERT INTO sci_datasets (tic, sector, obs_id, uri, url, listed_at) VALUES (?, ?, ?, 'u', 'u', ?)").run(283722336, 57, obs.obsId, new Date().toISOString())
    const r = await svc.analyseDataset(obs.obsId)
    expect(r.text).toMatch(/passed detection: P = 3\.09/)
    const c = svc.candidates({ status: 'all' })[0]
    expect(c.status).toBe('externally_reported') // matched to TOI-1469.01, not claimed as JARVIS's own
    expect(c.matches.some((m) => m.name === 'TOI-1469.01' && m.relation === 'same')).toBe(true)
    expect(Math.abs(c.period.value - 3.0929) / 3.0929).toBeLessThan(0.001)
    console.info(`[live] ${r.text}`)
  }, 300_000)
})
