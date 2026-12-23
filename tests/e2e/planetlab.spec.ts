// Exoplanet Research Laboratory end to end in a throwaway profile, seeded with real NASA Exoplanet Archive
// values for a few well-known objects (no network). Overview, feed filters and search, the candidate
// laboratory (measured vs estimated values, system diagram, evidence), the 6-stage pipeline (confirmation
// refused; a Kepler false-positive recommendation accepted with history), collection, comparison, the
// Habitability Index with weights, a mission from natural language, the weekly pick, a report and the archive.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let app: ElectronApplication
let page: Page
const errors: string[] = []
const dataDir = mkdtempSync(join(tmpdir(), 'jarvis-lab-e2e-'))
const call = <T = any>(m: string, ...a: unknown[]) => page.evaluate(([m, a]) => (window as any).jarvis.call(m, ...(a as unknown[])), [m, a] as const) as Promise<T> // eslint-disable-line @typescript-eslint/no-explicit-any
const q = (s: string) => s.replace(/'/g, "''")

test.describe.configure({ mode: 'serial' })
test.setTimeout(180_000)

test.beforeAll(async () => {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') env[k] = v
  app = await electron.launch({ args: [join(import.meta.dirname, '../../out/main/index.js')], env: { ...env, JARVIS_USER_DATA: dataDir, JARVIS_NO_MIC: '1', JARVIS_TEST_NO_LOGIN: '1' } })
  for (let i = 0; i < 120 && !page; i++) {
    page = app.windows().find((p) => !/#(orb|command)\b/.test(p.url()) && p.url() !== 'about:blank') as Page
    if (!page) await new Promise((r) => setTimeout(r, 250))
  }
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('dialog', (d) => void d.accept())
  await page.setViewportSize({ width: 1600, height: 1000 })
  await page.waitForSelector('text=J.A.R.V.I.S.')
  if (await page.getByText('System config').isVisible()) await page.keyboard.press('Escape')
  const now = new Date().toISOString()
  const rows: [string, string, number | null, number | null, string | null, number | null, number | null, number | null, number | null, string | null, string | null, Record<string, unknown>][] = [
    // kind, name, tic, kic, host, period, radius, mass, teq, disposition, discovered, extra   (archive values)
    ['confirmed', 'TRAPPIST-1 e', 278892590, null, 'TRAPPIST-1', 6.101013, 0.92, 0.692, 250, 'CONFIRMED', '2017', { sy_dist: 12.43, st_spectype: 'M8.0 V', st_teff: 2566, st_rad: 0.119, st_mass: 0.09, st_lum: -3.26, pl_orbsmax: 0.02925, pl_insol: 0.65, discoverymethod: 'Transit', disc_facility: 'Multiple Observatories', sy_pnum: 7, pl_orbeccen: 0.005 }],
    ['confirmed', 'Kepler-186 f', null, null, 'Kepler-186', 129.9441, 1.17, null, null, 'CONFIRMED', '2014', { sy_dist: 177.6, st_spectype: 'M1 V', st_teff: 3755, st_rad: 0.52, st_mass: 0.54, st_lum: -1.28, pl_orbsmax: 0.432, pl_insol: 0.29, discoverymethod: 'Transit', disc_facility: 'Kepler', sy_pnum: 5 }],
    ['confirmed', 'Proxima Cen b', null, null, 'Proxima Cen', 11.18465, null, 1.07, 234, 'CONFIRMED', '2016', { sy_dist: 1.301, st_spectype: 'M5.5 V', st_teff: 2900, st_rad: 0.141, st_mass: 0.12, st_lum: -2.81, pl_orbsmax: 0.04856, pl_insol: 0.65, discoverymethod: 'Radial Velocity', disc_facility: 'European Southern Observatory', sy_pnum: 2, pl_bmassprov: 'Msini' }],
    ['confirmed', 'WASP-12 b', null, null, 'WASP-12', 1.0914, 21.3, 465, 2580, 'CONFIRMED', '2008', { sy_dist: 427, st_teff: 6300, st_rad: 1.66, st_mass: 1.43, discoverymethod: 'Transit', disc_facility: 'SuperWASP', sy_pnum: 1 }],
    ['koi', 'K00140.01', null, 5130281, null, 3.94, 1.86, null, 1182, 'FALSE POSITIVE', null, { koi_fpflag_nt: 0, koi_fpflag_ss: 1, koi_fpflag_co: 1, koi_fpflag_ec: 0, koi_score: 0.0, koi_pdisposition: 'FALSE POSITIVE', koi_steff: 6100, koi_srad: 1.2 }],
    ['koi', 'K09999.01', null, 9999999, null, 22.5, 1.4, null, 300, 'CANDIDATE', null, { koi_fpflag_nt: 0, koi_fpflag_ss: 1, koi_fpflag_co: 0, koi_fpflag_ec: 0, koi_score: 0.1, koi_steff: 5100, koi_srad: 0.8, koi_insol: 1.1 }],
    ['toi', 'TOI-700.04', 150428135, null, null, 27.8, 1.1, null, 268, 'PC', now.slice(0, 10), { st_dist: 31.1, st_teff: 3459, st_rad: 0.42, st_tmag: 9.47, pl_insol: 1.27 }]
  ]
  execFileSync('sqlite3', [join(dataDir, 'jarvis.db'), rows.map((r) => `INSERT INTO sci_catalog (kind, name, tic, kic, host, period, radius_earth, mass_earth, eq_temp, disposition, discovered, extra) VALUES ('${r[0]}', '${q(r[1])}', ${r[2] ?? 'NULL'}, ${r[3] ?? 'NULL'}, ${r[4] ? `'${q(r[4])}'` : 'NULL'}, ${r[5] ?? 'NULL'}, ${r[6] ?? 'NULL'}, ${r[7] ?? 'NULL'}, ${r[8] ?? 'NULL'}, ${r[9] ? `'${r[9]}'` : 'NULL'}, ${r[10] ? `'${r[10]}'` : 'NULL'}, '${q(JSON.stringify(r[11]))}');`).join('\n') + `\nINSERT INTO sci_catalog_versions (kind, url, retrieved_at, rows, hash) VALUES ('confirmed', 'test', '${now}', 4, 'x');`])
})
test.afterAll(async () => {
  await app?.close()
})

test('overview, feed and candidate laboratory with measured vs estimated values', async () => {
  await page.getByTestId('all-features').click()
  await page.getByPlaceholder('Search features').fill('Scientific Intelligence')
  await page.getByTestId('feature-science-centre').first().click()
  await expect(page.getByTestId('planet-lab')).toBeVisible()
  await expect(page.getByTestId('lab-overview')).toContainText('Objects tracked')
  await expect(page.getByTestId('lab-weekly')).toBeVisible()
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-overview.png` })
  await page.getByTestId('lab-tab-feed').click()
  await expect(page.getByTestId('lab-feed')).toContainText('TRAPPIST-1 e')
  // Filters: nearest within 15 pc → TRAPPIST-1 e and Proxima b only.
  await page.getByPlaceholder('Max pc').fill('15')
  await expect(page.getByTestId('lab-feed')).not.toContainText('Kepler-186 f')
  await expect(page.getByTestId('lab-feed')).toContainText('Proxima Cen b')
  await page.getByPlaceholder('Max pc').fill('')
  await page.getByTestId('lab-search').fill('Kepler-186')
  await page.getByTestId('lab-feed').getByText('Kepler-186 f').click()
  await expect(page.getByTestId('lab-name')).toHaveText('Kepler-186 f')
  await expect(page.getByTestId('lab-candidate')).toContainText('Kepler-186')
  await expect(page.getByTestId('lab-system')).toBeVisible()
  // No mass: density unknown, equilibrium temperature estimated (labelled).
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-lab.png` })
  await page.getByTestId('lab-sub-habitability').click()
  await expect(page.getByTestId('lab-hab-score')).toContainText('inside')
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-hab.png` })
  await expect(page.getByTestId('lab-candidate')).toContainText('estimated')
  await expect(page.getByTestId('lab-candidate')).toContainText('not evidence of life')
  await page.getByTestId('lab-sub-analysis').click()
  await expect(page.getByTestId('lab-evidence')).toContainText('E1')
})

test('pipeline: confirmation refused; Kepler false-positive recommendation accepted with history', async () => {
  await expect(call('lab.setStage', 'toi:TOI-700.04', 'confirmed', 'I think so')).rejects.toThrow(/Only authoritative/)
  await expect(call('lab.setStage', 'confirmed:TRAPPIST-1 e', 'false_positive', '')).rejects.toThrow(/confirmed in the NASA/)
  await page.getByTestId('lab-tab-feed').click()
  await page.getByTestId('lab-search').fill('K09999')
  await page.getByTestId('lab-feed').getByText('K09999.01').click()
  await page.getByTestId('lab-sub-history').click()
  await expect(page.getByTestId('lab-recommendation')).toContainText('False Positive')
  await page.getByTestId('lab-accept').click()
  await expect(page.getByTestId('lab-candidate')).toContainText('by jarvis-recommendation')
  // Your own classification with a reason.
  await call('lab.setStage', 'toi:TOI-700.04', 'promising', 'Temperate, Earth-sized, bright host')
  const d = await call<{ target: { stage: string }; history: { reason: string }[] }>('lab.detail', 'toi:TOI-700.04')
  expect(d.target.stage).toBe('promising')
  expect(d.history[0].reason).toMatch(/bright host/)
})

test('collection, comparison, habitability index and weights', async () => {
  await call('lab.save', 'confirmed:TRAPPIST-1 e', true)
  expect((await call<{ rows: { name: string }[] }>('lab.feed', { collection: true })).rows.map((r) => r.name)).toEqual(['TRAPPIST-1 e'])
  const cmp = await call<{ target: { name: string } }[]>('lab.compare', ['confirmed:TRAPPIST-1 e', 'confirmed:WASP-12 b'])
  expect(cmp.map((c) => c.target.name)).toEqual(['TRAPPIST-1 e', 'WASP-12 b'])
  await page.getByTestId('lab-tab-habitability').click()
  await expect(page.getByTestId('lab-hab-index')).toContainText('TRAPPIST-1 e')
  // The ultra-hot giant ranks last with a low score.
  await expect(page.getByTestId('lab-hab-index').locator('tbody tr').last()).toContainText('WASP-12 b')
  const idx = await call<{ rows: { name: string; score: number }[] }>('lab.habitability', {})
  expect(idx.rows.find((r) => r.name === 'WASP-12 b')!.score).toBeLessThan(30)
  await expect(page.getByTestId('lab-hab-index')).not.toContainText('K00140.01') // false positives excluded
})

test('missions from words and templates, weekly pick, reports and archive', async () => {
  await page.getByTestId('lab-tab-missions').click()
  await page.getByTestId('lab-mission-text').fill('Find rocky planets within 50 light-years')
  await page.getByTestId('lab-mission-start').click()
  // Rocky (radius ≤ 1.8 R⊕) within 15.3 pc: TRAPPIST-1 e. Proxima b has no measured radius, so it is not claimed rocky.
  await expect(page.getByTestId('lab-mission')).toContainText('TRAPPIST-1 e', { timeout: 20_000 })
  await expect(page.getByTestId('lab-mission')).not.toContainText('Proxima Cen b')
  await expect(page.getByTestId('lab-mission')).toContainText('Methodology')
  await page.getByTestId('lab-template-nearby').click()
  await expect(page.getByTestId('lab-mission')).toContainText('Proxima Cen b', { timeout: 20_000 })
  // Weekly pick exists and is not a false positive.
  const w = await call<{ key: string; reasons: string[] }>('lab.weekly')
  expect(w.key).not.toMatch(/K00140|K09999/)
  await page.getByTestId('lab-tab-interesting').click()
  await expect(page.getByTestId('lab-interesting')).toContainText('Selected for')
  // Evidence report for TRAPPIST-1 e with numbered references, then the archive.
  await page.getByTestId('lab-tab-feed').click()
  await page.getByTestId('lab-search').fill('TRAPPIST')
  await page.getByTestId('lab-feed').getByText('TRAPPIST-1 e').click()
  await page.getByTestId('lab-sub-conclusions').click()
  await page.getByTestId('lab-report').click()
  await expect(page.getByTestId('lab-report-body')).toContainText('Executive summary', { timeout: 20_000 })
  await expect(page.getByTestId('lab-report-body')).toContainText('[E1]')
  await expect(page.getByTestId('lab-report-body')).toContainText('References')
  await page.getByTestId('lab-tab-archive').click()
  await expect(page.getByTestId('lab-archive-report').first()).toContainText('TRAPPIST-1 e')
  // The transit-search engine is still there.
  await page.getByTestId('lab-tab-pipeline').click()
  expect(errors).toEqual([])
})
