// The Claude Code → JARVIS bridge: a second launch with --learn= / --watch= hands the request to the
// running JARVIS (same profile), which writes learn.json / watch.json. Throwaway profile; no AI key.
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test'
import { execFile } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let app: ElectronApplication
const dataDir = mkdtempSync(join(tmpdir(), 'jarvis-bridge-'))
const env: Record<string, string> = {}
for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') env[k] = v
Object.assign(env, { JARVIS_USER_DATA: dataDir, JARVIS_NO_MIC: '1', JARVIS_TEST_NO_LOGIN: '1' })
const main = join(import.meta.dirname, '../../out/main/index.js')

test.beforeAll(async () => {
  app = await electron.launch({ args: [main], env })
  const page = await app.firstWindow()
  await page.waitForTimeout(2500)
})
test.afterAll(async () => {
  await app?.close()
})

const second = async (flag: string, file: string) => {
  rmSync(join(dataDir, file), { force: true })
  const bin = (await app.evaluate(({ app: a }) => a.getPath('exe'))) as string
  execFile(bin, [main, flag], { env })
  await expect.poll(() => existsSync(join(dataDir, file)), { timeout: 30000 }).toBe(true)
  return JSON.parse(readFileSync(join(dataDir, file), 'utf8')) as Record<string, unknown>
}

test('learn: a fact shared through Claude Code becomes a JARVIS memory', async () => {
  const r = await second('--learn=The workshop alarm code changed to the new one on Friday', 'learn.json')
  expect(r).toMatchObject({ ok: true, kind: 'memory' })
  const page = app.windows().find((p) => !/#(orb|command)\b/.test(p.url()))!
  const mems = (await page.evaluate(() => (window as any).jarvis.call('memory.list'))) as { content: string }[]
  expect(mems.some((m) => /workshop alarm code/.test(m.content))).toBe(true)
})

test('watch: the request reaches the running app and reports honestly (no AI provider here)', async () => {
  const r = await second('--watch=/does/not/exist.mp4', 'watch.json')
  expect(r).toMatchObject({ ok: false })
  expect(String(r.error)).toMatch(/No video at/)
})
