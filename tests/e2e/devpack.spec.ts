// Packaged-app smoke test for the Development Centre (isolated profile, throwaway project).
import { _electron as electron, expect, test, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const exe = join(import.meta.dirname, '../../dist/mac-arm64/JARVIS.app/Contents/MacOS/JARVIS')
test.skip(!existsSync(exe), 'no packaged build')
test('packaged: terminal, Python language server and Claude Code work', async () => {
  test.setTimeout(240_000)
  const proj = realpathSync(mkdtempSync(join(tmpdir(), 'jarvis-devpack-proj-')))
  writeFileSync(join(proj, 'a.py'), 'x: int = "no"\n')
  writeFileSync(join(proj, 'README.md'), 'Packaged smoke test.\n')
  execFileSync('git', ['init', '-q', proj])
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') env[k] = v
  const app = await electron.launch({ executablePath: exe, env: { ...env, JARVIS_USER_DATA: mkdtempSync(join(tmpdir(), 'jarvis-devpack-')), JARVIS_NO_MIC: '1', JARVIS_TEST_NO_LOGIN: '1', JARVIS_TEST_DEV_FOLDER: proj } })
  let page: Page | undefined
  for (let i = 0; i < 160 && !page; i++) {
    page = app.windows().find((p) => !/#(orb|command)\b/.test(p.url()) && p.url() !== 'about:blank')
    if (!page) await new Promise((r) => setTimeout(r, 250))
  }
  const call = <T,>(m: string, ...a: unknown[]) => page!.evaluate(([m, a]) => (window as any).jarvis.call(m, ...(a as unknown[])), [m, a] as const) as Promise<T> // eslint-disable-line @typescript-eslint/no-explicit-any
  await page!.waitForSelector('text=J.A.R.V.I.S.')
  await call('dev.open', null)
  const t = await call<{ id: number }>('dev.term.create', proj, 80, 24)
  await call('dev.term.write', t.id, 'echo packaged-$((6*7))\n')
  await expect.poll(() => call<string>('dev.term.snapshot', t.id), { timeout: 20_000 }).toContain('packaged-42')
  const events: unknown[] = []
  await page!.exposeFunction('__ev', (e: unknown) => events.push(e))
  await page!.evaluate(() => (window as any).jarvis.on((e: any) => e.type === 'dev-event' && e.event.kind === 'lsp-diagnostics' && (window as any).__ev(e.event))) // eslint-disable-line @typescript-eslint/no-explicit-any
  expect(await call('dev.lsp.open', proj, 'a.py', 'python', 'x: int = "no"\n')).toMatchObject({ server: 'Python (Pyright)' })
  await expect.poll(() => JSON.stringify(events), { timeout: 60_000 }).toContain('not assignable')
  const inst = await call<{ found: boolean }>('dev.agent.install')
  expect(inst.found).toBe(true)
  await call('dev.agent.send', `chat:engineer@${proj}`, proj, 'engineer', 'read-only', 'Reply with exactly the word: ready')
  await expect.poll(async () => (await call<{ status: string; items: { kind: string; text: string }[] } | null>('dev.agent.get', `chat:engineer@${proj}`))?.status, { timeout: 120_000 }).toBe('done')
  const s = await call<{ items: { kind: string; text: string }[] }>('dev.agent.get', `chat:engineer@${proj}`)
  expect(s.items.filter((i) => i.kind === 'text').map((i) => i.text).join(' ')).toMatch(/ready/i)
  await app.close()
})
