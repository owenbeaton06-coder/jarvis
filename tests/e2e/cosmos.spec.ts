import { _electron as electron, expect, test, type Page } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('COSMOS: three scales, profiles, search, learning, investigations', async () => {
  test.setTimeout(120_000)
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') env[k] = v
  const app = await electron.launch({ args: [join(import.meta.dirname, '../../out/main/index.js')], env: { ...env, JARVIS_USER_DATA: mkdtempSync(join(tmpdir(), 'cosmos-')), JARVIS_NO_MIC: '1', JARVIS_TEST_NO_LOGIN: '1' } })
  let page: Page | undefined
  for (let i = 0; i < 120 && !page; i++) {
    page = app.windows().find((p) => !/#(orb|command)\b/.test(p.url()) && p.url() !== 'about:blank')
    if (!page) await new Promise((r) => setTimeout(r, 250))
  }
  const p = page!
  const errors: string[] = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(m.text()))
  await p.setViewportSize({ width: 1500, height: 940 })
  await p.waitForSelector('text=J.A.R.V.I.S.')
  if (await p.getByText('System config').isVisible()) await p.keyboard.press('Escape')
  await p.getByTestId('system-toggle-science').click()
  await p.getByTestId('system-modules-science').getByRole('button', { name: /^COSMOS/ }).click()
  await expect(p.getByTestId('cosmos')).toBeVisible()
  await p.waitForTimeout(3000)
  await p.screenshot({ path: 'test-results/cosmos-solar.png' })
  const search = p.getByTestId('cosmos-search')
  for (const [name, shot] of [['Earth', 'earth'], ['Saturn', 'saturn']]) {
    await search.fill(name)
    await search.press('Enter')
    await expect(p.getByTestId('cosmos-profile')).toContainText(name)
    await p.waitForTimeout(2800)
    await p.screenshot({ path: `test-results/cosmos-${shot}.png` })
  }
  await p.getByTestId('cosmos-profile').getByRole('button', { name: 'Structure' }).click()
  await expect(p.getByTestId('cosmos-profile')).toContainText('Metallic hydrogen')
  await p.getByTestId('cosmos-profile').getByRole('button', { name: 'Overview' }).click()
  await p.getByTestId('cosmos-profile').locator('select').selectOption('earth')
  await expect(p.getByTestId('cosmos-compare')).toBeVisible()
  await search.fill('Phobos')
  await search.press('Enter')
  await p.waitForTimeout(2800)
  await p.screenshot({ path: 'test-results/cosmos-phobos.png' })
  await p.getByTestId('cosmos-nav-timeline').click()
  await expect(p.getByTestId('cosmos-timeline')).toContainText('Big Bang')
  for (const s of ['galaxy', 'universe']) {
    await p.getByTestId(`cosmos-nav-${s}`).click()
    await p.waitForTimeout(2000)
    await p.screenshot({ path: `test-results/cosmos-${s}.png` })
  }
  await p.getByTestId('cosmos-nav-investigations').click()
  await expect(p.getByTestId('cosmos-investigations')).toContainText('Evidence against')
  await p.getByRole('button', { name: 'Zoo hypothesis' }).click()
  await expect(p.getByTestId('cosmos-investigations')).toContainText('John A. Ball')
  await p.screenshot({ path: 'test-results/cosmos-case.png' })
  await p.getByTestId('cosmos-nav-learning').click()
  await p.getByRole('button', { name: 'Hydrogen into helium' }).click()
  await expect(p.getByTestId('cosmos-learning')).toContainText('1 of 12 mastered')
  for (const v of ['explore', 'missions', 'map']) {
    await p.getByTestId(`cosmos-nav-${v}`).click()
    await expect(p.getByTestId(`cosmos-${v}`)).toBeVisible()
  }
  expect(errors).toEqual([])
  await app.close()
})
