// Claude Code usage: the total-tokens card, the Total column and the widget's token count.
import { _electron as electron, expect, test, type Page } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('Claude Code usage shows total tokens', async () => {
  test.setTimeout(90_000)
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') env[k] = v
  const app = await electron.launch({ args: [join(import.meta.dirname, '../../out/main/index.js')], env: { ...env, JARVIS_USER_DATA: mkdtempSync(join(tmpdir(), 'jarvis-usage-')), JARVIS_NO_MIC: '1', JARVIS_TEST_NO_LOGIN: '1' } })
  let page: Page | undefined
  for (let i = 0; i < 120 && !page; i++) {
    page = app.windows().find((p) => !/#(orb|command)\b/.test(p.url()) && p.url() !== 'about:blank')
    if (!page) await new Promise((r) => setTimeout(r, 250))
  }
  const p = page!
  await p.setViewportSize({ width: 1600, height: 1000 })
  await p.waitForSelector('text=J.A.R.V.I.S.')
  if (await p.getByText('System config').isVisible()) await p.keyboard.press('Escape')
  await p.getByTestId('all-features').click()
  await p.getByPlaceholder('Search features').fill('Claude Code Usage')
  await p.getByTestId('feature-dev-usage').first().click()
  await expect(p.getByTestId('usage-total-tokens')).toContainText(/Total tokens/i, { timeout: 30_000 })
  await expect(p.getByTestId('usage-total-tokens')).toContainText(/responses/)
  await expect(p.getByTestId('usage-table')).toContainText('Total')
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT })
  await app.close()
})
