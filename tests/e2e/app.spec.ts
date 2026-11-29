import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let app: ElectronApplication
let page: Page
const dataDir = mkdtempSync(join(tmpdir(), 'jarvis-e2e-'))

/** Editors (VS Code, Cursor) export ELECTRON_RUN_AS_NODE to child processes, which breaks launching Electron. */
function cleanEnv(): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') env[k] = v
  return env
}

test.beforeAll(async () => {
  app = await electron.launch({
    args: [join(import.meta.dirname, '../../out/main/index.js')],
    env: { ...cleanEnv(), JARVIS_USER_DATA: dataDir, JARVIS_NO_MIC: '1' }
  })
  page = await app.firstWindow()
  await page.waitForSelector('text=J.A.R.V.I.S.')
})
test.beforeEach(async ({}, info) => {
  if (info.title.startsWith('boots')) return
  if (await page.getByText('System config').isVisible()) await page.keyboard.press('Escape')
})
test.afterAll(async () => {
  await app?.close()
})

test('boots the HUD with live system data and opens AI settings when no key is set', async () => {
  await expect(page.getByText('Diagnostics')).toBeVisible()
  await expect(page.locator('text=/\\d+(\\.\\d)? GB \\/ \\d+(\\.\\d)? GB/')).toBeVisible({ timeout: 15000 })
  await expect(page.getByText('Anthropic API key')).toBeVisible()
  await page.screenshot({ path: 'test-results/01-settings-ai.png' })
  await page.locator('button[title="Close (Esc)"]').click()
  await expect(page.getByText('Anthropic API key')).toBeHidden()
})

test('stores an API key without ever exposing it to the renderer', async () => {
  await page.evaluate(() => (window as any).jarvis.call('secrets.set', 'anthropic', 'sk-ant-api03-TESTKEY-not-real-0000'))
  const status = await page.evaluate(() => (window as any).jarvis.call('secrets.status'))
  expect(JSON.stringify(status)).not.toContain('TESTKEY')
  expect(status.find((s: any) => s.name === 'anthropic')).toMatchObject({ configured: true, hint: '0000' })
  // the renderer has no route to the plaintext
  const settings = await page.evaluate(() => (window as any).jarvis.call('settings.get'))
  expect(JSON.stringify(settings)).not.toContain('TESTKEY')
  await expect(page.evaluate(() => (window as any).jarvis.call('nonexistent.method'))).rejects.toThrow()
})

test('a rejected key produces a graceful, spoken-style error in the chat', async () => {
  await page.evaluate(() => (window as any).jarvis.call('settings.update', { voice: { speakResponses: false } }))
  const input = page.getByPlaceholder(/Instruct JARVIS/)
  await input.fill('Hello JARVIS')
  await input.press('Enter')
  await expect(page.getByText(/API key was rejected/)).toBeVisible({ timeout: 30000 })
  await page.screenshot({ path: 'test-results/02-bad-key.png' })
})

test('tasks: add, complete and persist via the UI', async () => {
  await page.getByRole('button', { name: /^Tasks/ }).click()
  await page.getByPlaceholder('New task…').fill('Recalibrate the repulsors')
  await page.getByPlaceholder('New task…').press('Enter')
  await expect(page.getByText('Recalibrate the repulsors')).toBeVisible()
  await page.locator('button[title="Complete"]').first().click()
  await expect(page.getByText('Recalibrate the repulsors')).toBeHidden()
  const done = await page.evaluate(() => (window as any).jarvis.call('tasks.list', 'done'))
  expect(done[0].title).toBe('Recalibrate the repulsors')
})

test('memory: add, search, edit and delete from the memory panel', async () => {
  await page.getByRole('button', { name: /^Memory/ }).click()
  const add = page.getByPlaceholder('Add a memory…')
  await add.fill('User prefers flat whites')
  await add.press('Enter')
  await add.fill('User is allergic to shellfish')
  await add.press('Enter')
  await expect(page.getByText('User prefers flat whites')).toBeVisible()
  await page.getByPlaceholder(/Search \d+ memories/).fill('coffee flat white')
  await expect(page.getByText('User is allergic to shellfish')).toBeHidden()
  await page.getByText('User prefers flat whites').hover()
  await page.locator('button[title="Edit"]').first().click()
  const edit = page.locator('input:focus')
  await expect(edit).toHaveValue('User prefers flat whites')
  await edit.fill('User prefers cortados')
  await edit.press('Enter')
  await page.getByPlaceholder(/Search \d+ memories/).fill('')
  await expect(page.getByText('User prefers cortados')).toBeVisible()
  await page.getByText('User prefers cortados').hover()
  await page.locator('button[title="Forget"]').first().click()
  await expect(page.getByText('User prefers cortados')).toBeHidden()
  await page.screenshot({ path: 'test-results/03-memory.png' })
})

test('permissions screen lists every tool and always-ask tools cannot be set to allow', async () => {
  await page.locator('button[title="Settings"]').click()
  await page.getByRole('button', { name: 'Permissions' }).click()
  const row = page.locator('tr', { hasText: 'shell_run' })
  await expect(row).toBeVisible()
  const options = await row.locator('option').allTextContents()
  expect(options).not.toContain('Allow')
  await page.screenshot({ path: 'test-results/04-permissions.png' })
  await page.locator('button[title="Close (Esc)"]').click()
})

test('main HUD screenshot', async () => {
  await page.evaluate(() => (window as any).jarvis.call('secrets.clear', 'anthropic'))
  await page.waitForTimeout(1500)
  await page.screenshot({ path: 'test-results/05-hud.png' })
})
