import { _electron as electron, expect, test, type Page } from '@playwright/test'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('Development Analytics: widget, limits, a typed reading and the table from real log data', async () => {
  const claude = mkdtempSync(join(tmpdir(), 'du-e2e-claude-'))
  mkdirSync(join(claude, 'projects', 'p'), { recursive: true })
  writeFileSync(join(claude, 'projects', 'p', 'a.jsonl'), JSON.stringify({ type: 'assistant', timestamp: new Date().toISOString(), sessionId: 's1', requestId: 'r', cwd: '/x/Projects/jarvis', message: { id: 'm', model: 'claude-opus-5-5', usage: { input_tokens: 1000, output_tokens: 2000 } } }) + '\n')
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') env[k] = v
  const app = await electron.launch({ args: [join(import.meta.dirname, '../../out/main/index.js')], env: { ...env, JARVIS_USER_DATA: mkdtempSync(join(tmpdir(), 'du-e2e-')), JARVIS_CLAUDE_DIR: claude, JARVIS_NO_MIC: '1', JARVIS_TEST_NO_LOGIN: '1' } })
  let page: Page | undefined
  for (let i = 0; i < 120 && !page; i++) {
    page = app.windows().find((p) => !/#(orb|command)\b/.test(p.url()) && p.url() !== 'about:blank')
    if (!page) await new Promise((r) => setTimeout(r, 250))
  }
  const p = page!
  const errors: string[] = []
  p.on('pageerror', (e) => errors.push(e.message))
  await p.setViewportSize({ width: 1500, height: 940 })
  await p.waitForSelector('text=J.A.R.V.I.S.')
  if (await p.getByText('System config').isVisible()) await p.keyboard.press('Escape')
  await p.getByTestId('system-toggle-workforce').click()
  await p.getByTestId('system-modules-workforce').getByRole('button', { name: /^Software Engineering/ }).click()
  await p.getByRole('button', { name: 'Development Analytics' }).click()
  await expect(p.getByTestId('limit-Weekly usage')).toContainText('Unavailable')
  await expect(p.getByTestId('usage-table')).toContainText('$0.04')
  await p.getByTestId('usage-pct').fill('84')
  await p.getByTestId('usage-save').click()
  await expect(p.getByTestId('limit-5-hour usage')).toContainText('84%')
  await expect(p.getByTestId('limit-5-hour usage')).toContainText('16% remaining')
  await p.screenshot({ path: 'test-results/devusage.png' })
  expect(errors).toEqual([])
  await app.close()
})
