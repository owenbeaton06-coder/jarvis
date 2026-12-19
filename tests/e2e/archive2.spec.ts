import { _electron as electron, expect, test, type Page } from '@playwright/test'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('Archive Centre 2.0: overview, ask, inspector, timeline, health, backup and media', async () => {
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
  await p.getByTestId('system-toggle-intelligence').click()
  await p.getByTestId('system-modules-intelligence').getByRole('button', { name: /^Archive Centre/ }).click()
  await expect(p.getByTestId('archive-hub')).toBeVisible()

  // Real records, created through the same calls the app uses.
  await p.evaluate(async () => {
    const api = (window as unknown as { jarvis: { call: (m: string, ...a: unknown[]) => Promise<unknown> } }).jarvis
    await api.call('notes.add', { title: 'Voice engine decision', body: 'JARVIS will use a local voice engine.' })
    await api.call('notes.add', { title: 'Voice engine research', body: 'Comparison of local speech models for JARVIS.' })
  })
  await p.getByTestId('arc-tab-Ask').click()
  await p.getByTestId('arc-q').fill('voice engine')
  await p.getByTestId('arc-search').click()
  await p.getByTestId('arc-row').first().click()
  await expect(p.getByTestId('arc-inspector')).toContainText('Voice engine')
  await expect(p.getByTestId('arc-graph')).toBeVisible()
  await p.screenshot({ path: 'test-results/archive2-ask.png' })
  await p.getByTestId('arc-tab-Overview').click()
  await expect(p.getByTestId('arc-cat-Memory')).toContainText('2')
  await p.screenshot({ path: 'test-results/archive2-overview.png' })
  await p.getByTestId('arc-tab-Timeline').click()
  await expect(p.getByTestId('arc-timeline')).toContainText('Voice engine research')
  await p.getByTestId('arc-tab-Health').click()
  await expect(p.getByTestId('arc-health')).toContainText('Unlinked notes')
  await p.getByTestId('arc-tab-Recovery').click()
  await p.getByTestId('arc-backup').click()
  await expect(p.getByTestId('arc-backups')).toContainText('verified')
  await p.getByTestId('arc-tab-Media').click()
  await p.screenshot({ path: 'test-results/archive2-media.png' })
  expect(errors).toEqual([])
  await app.close()
})
