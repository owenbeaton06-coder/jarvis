// System Intelligence end to end on this Mac, in a throwaway profile. Investigations are read-only. A
// harmless decoy (a compiled program that only sleeps, named "xmrig" with mining-style arguments, no
// network) must be CONFIRMED as a miner with evidence, must not be ended without approval, and is ended
// once approved. Critical macOS processes are refused. Quarantine and restore work on a throwaway file.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let app: ElectronApplication
let page: Page
let decoy: ChildProcess | null = null
const errors: string[] = []
const dataDir = mkdtempSync(join(tmpdir(), 'jarvis-sysi-e2e-'))
const work = realpathSync(mkdtempSync(join(tmpdir(), 'jarvis-sysi-decoy-')))
const call = <T = any>(method: string, ...args: unknown[]) => page.evaluate(([m, a]) => (window as any).jarvis.call(m, ...(a as unknown[])), [method, args] as const) as Promise<T> // eslint-disable-line @typescript-eslint/no-explicit-any

test.describe.configure({ mode: 'serial' })
test.setTimeout(180_000)

test.beforeAll(async () => {
  writeFileSync(join(work, 'decoy.c'), '#include <unistd.h>\nint main(void){ sleep(600); return 0; }\n')
  execFileSync('xcrun', ['clang', '-O2', '-o', join(work, 'xmrig'), join(work, 'decoy.c')])
  decoy = spawn(join(work, 'xmrig'), ['-o', 'stratum+tcp://pool.example.invalid:3333', '--donate-level', '1', '-a', 'rx/0'], { stdio: 'ignore' })
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') env[k] = v
  app = await electron.launch({ args: [join(import.meta.dirname, '../../out/main/index.js')], env: { ...env, JARVIS_USER_DATA: dataDir, JARVIS_NO_MIC: '1', JARVIS_TEST_NO_LOGIN: '1', JARVIS_TEST_SYSINTEL: '1' } })
  for (let i = 0; i < 120 && !page; i++) {
    page = app.windows().find((p) => !/#(orb|command)\b/.test(p.url()) && p.url() !== 'about:blank') as Page
    if (!page) await new Promise((r) => setTimeout(r, 250))
  }
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('dialog', (d) => void d.accept())
  await page.setViewportSize({ width: 1600, height: 1000 })
  await page.waitForSelector('text=J.A.R.V.I.S.')
  if (await page.getByText('System config').isVisible()) await page.keyboard.press('Escape')
})
test.afterAll(async () => {
  decoy?.kill('SIGKILL')
  await app?.close()
})

test('the miner sweep confirms the decoy with evidence and leaves normal software alone', async () => {
  const m = await call<{ assessments: { verdict: string; subject: string; pid: number; evidence: { signal: string }[] }[]; scanned: number }>('sysi.miners')
  const hit = m.assessments.find((a) => a.pid === decoy!.pid)
  expect(hit?.verdict).toBe('CONFIRMED')
  expect(hit!.evidence.map((e) => e.signal)).toEqual(expect.arrayContaining(['Known miner', 'Mining configuration', 'Unusual location']))
  expect(m.scanned).toBeGreaterThan(20)
  // Nothing else on this Mac is called a confirmed miner.
  expect(m.assessments.filter((a) => a.verdict === 'CONFIRMED' && a.pid !== decoy!.pid)).toEqual([])
  const f = await call<{ verdict: string; subject: string }[]>('sysi.findings', 'open')
  expect(f.some((x) => x.subject === 'xmrig' && x.verdict === 'CONFIRMED')).toBe(true)
})

test('actions need approval; critical processes are never ended', async () => {
  await expect(call('sysi.terminate', decoy!.pid, false)).rejects.toThrow(/approval/)
  expect(decoy!.exitCode).toBeNull()
  await expect(call('sysi.terminate', 1, true)).rejects.toThrow(/critical/)
  const wsPid = Number(execFileSync('/usr/bin/pgrep', ['-x', 'WindowServer']).toString().trim().split('\n')[0])
  if (wsPid) await expect(call('sysi.terminate', wsPid, true)).rejects.toThrow(/critical|part of macOS|belongs/)
  await call('sysi.terminate', decoy!.pid, true)
  await expect.poll(() => decoy!.exitCode !== null || decoy!.signalCode !== null, { timeout: 10_000 }).toBe(true)
  const audit = await call<{ action: string; target: string }[]>('sysi.audit')
  expect(audit.some((a) => a.action === 'end process' && a.target.includes('xmrig'))).toBe(true)
})

test('quarantine moves a file aside and restores it', async () => {
  const f = join(work, 'suspicious-tool')
  writeFileSync(f, '#!/bin/sh\necho hi\n', { mode: 0o755 })
  await expect(call('sysi.quarantineFile', '/usr/bin/true', true)).rejects.toThrow(/only quarantines/)
  await call('sysi.quarantineFile', f, true)
  expect(existsSync(f)).toBe(false)
  const q = await call<{ id: number; original: string }[]>('sysi.quarantine')
  await call('sysi.restore', q.find((x) => x.original === f)!.id, true)
  expect(existsSync(f)).toBe(true)
})

test('investigations read the real Mac: health, thermal, security, startup, network, battery, recommendations', async () => {
  const h = await call<{ score: number; parts: { area: string }[] }>('sysi.health')
  expect(h.score).toBeGreaterThan(0)
  expect(h.parts.map((p) => p.area)).toEqual(expect.arrayContaining(['CPU', 'Memory', 'Thermal', 'Security settings']))
  const t = await call<{ thermal: { pressure: string | null }; limits: string[]; diagnoses: unknown[] }>('sysi.thermal')
  expect(t.limits.join(' ')).toMatch(/never invents temperatures/)
  const s = await call<{ posture: { gatekeeper: boolean | null; sip: boolean | null; xprotect: string | null }; limits: string[] }>('sysi.security')
  expect(s.posture.sip).not.toBeNull()
  expect(s.posture.xprotect).toBeTruthy()
  expect(s.limits[0]).toMatch(/not a full antivirus scan/)
  const st = await call<{ items: unknown[]; systemCount: number }>('sysi.startup')
  expect(st.systemCount).toBeGreaterThan(100)
  const n = await call<{ processes: unknown[] }>('sysi.network')
  expect(Array.isArray(n.processes)).toBe(true)
  const r = await call<{ recommendations: unknown[] }>('sysi.recommendations')
  expect(Array.isArray(r.recommendations)).toBe(true)
  const p = await call<{ name: string; cls: string }[]>('sysi.processes')
  expect(p.find((x) => x.name === 'launchd')?.cls).toBe('macOS system')
})

test('the dashboard shows every view with live data', async () => {
  await page.getByTestId('all-features').click()
  await page.getByPlaceholder('Search features').fill('system intelligence')
  await page.getByTestId('feature-improve-system').first().click()
  await expect(page.getByTestId('system-centre')).toBeVisible()
  await expect(page.getByTestId('sysi-score')).toBeVisible({ timeout: 30_000 })
  await page.getByTestId('sysi-tab-processes').click()
  await expect(page.getByTestId('sysi-processes')).toContainText('launchd', { timeout: 30_000 })
  await page.getByTestId('sysi-proc-filter').fill('launchd')
  await page.getByTestId('sysi-processes').getByText('launchd', { exact: true }).first().click()
  await expect(page.getByTestId('sysi-proc-detail')).toContainText('macOS system')
  await page.getByTestId('sysi-tab-thermal').click()
  await expect(page.getByTestId('sysi-thermal')).toContainText('Thermal pressure', { timeout: 30_000 })
  await page.getByTestId('sysi-tab-security').click()
  await expect(page.getByTestId('sysi-security')).toContainText('Gatekeeper', { timeout: 60_000 })
  await expect(page.getByTestId('sysi-startup')).toBeVisible()
  await page.getByTestId('sysi-tab-miners').click()
  await expect(page.getByTestId('sysi-miners')).toContainText(/No process shows signs|CONFIRMED|HIGH RISK|INVESTIGATE/, { timeout: 60_000 })
  await page.getByTestId('sysi-tab-history').click()
  await expect(page.getByTestId('sysi-audit')).toContainText('end process')
  await page.getByTestId('sysi-tab-optimize').click()
  await expect(page.getByTestId('sysi-recs')).toBeVisible({ timeout: 30_000 })
})

test('the background tracker records history and stays light', async () => {
  await expect.poll(async () => (await call<{ historyRows: number }>('sysi.status')).historyRows, { timeout: 40_000 }).toBeGreaterThan(0)
  const st = await call<{ cost: { lastMs: number } }>('sysi.status')
  expect(st.cost.lastMs).toBeLessThan(1500)
})

test('no renderer errors', () => {
  expect(errors.filter((e) => !/ResizeObserver loop/.test(e))).toEqual([])
})
