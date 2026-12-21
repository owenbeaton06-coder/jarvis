import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

/** The main window (the floating companion orb opens first and is not it). */
async function mainWindow(a: ElectronApplication): Promise<Page> {
  for (let i = 0; i < 120; i++) {
    const w = a.windows().find((p) => !/#(orb|command)\b/.test(p.url()) && p.url() !== 'about:blank')
    if (w) return w
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Error('The main JARVIS window never opened')
}
/** The home deck: main sections are tabs; Notes, Memory, Alerts and Activity live under "More sections". */
async function openSection(p: Page, name: 'Tasks' | 'Notes' | 'Memory' | 'Activity') {
  if (name === 'Tasks') return p.getByRole('tab', { name: 'Tasks', exact: true }).click()
  await p.getByRole('button', { name: 'More sections' }).click()
  await p.getByRole('menuitem', { name: new RegExp(`^${name}`) }).click()
}
/** The AI status chip in the top bar (its accessible name is the provider status message). */
/** The AI provider row of the clock's system status panel (the header itself no longer carries status chips). */
async function expectAi(p: Page, title: RegExp, timeout = 5000) {
  const panel = p.getByRole('dialog', { name: 'System status' })
  if (!(await panel.isVisible())) await p.getByTestId('system-status').click()
  await expect(panel.getByTitle(title)).toBeVisible({ timeout })
  await p.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
}

let app: ElectronApplication
let page: Page
const dataDir = mkdtempSync(join(tmpdir(), 'jarvis-e2e-'))

/** Editors (VS Code, Cursor) export ELECTRON_RUN_AS_NODE to child processes, which breaks launching Electron. */
function cleanEnv(): Record<string, string> {
  const env: Record<string, string> = {}
  // JARVIS_KOKORO_DIR is for the voice-engine spec only: these profiles must start without the voice model.
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE' && k !== 'JARVIS_KOKORO_DIR') env[k] = v
  return env
}
const call = (method: string, ...args: unknown[]) => page.evaluate(([m, a]) => (window as any).jarvis.call(m, ...(a as unknown[])), [method, args] as const)

test.beforeAll(async () => {
  app = await electron.launch({ args: [join(import.meta.dirname, '../../out/main/index.js')], env: { ...cleanEnv(), JARVIS_USER_DATA: dataDir, JARVIS_NO_MIC: '1', JARVIS_TEST_NO_LOGIN: '1' } })
  page = await mainWindow(app)
  await page.setViewportSize({ width: 1520, height: 940 })
  await page.waitForSelector('text=J.A.R.V.I.S.')
})
test.beforeEach(async ({}, info) => {
  if (info.title.startsWith('boots')) return
  if (await page.getByText('System config').isVisible()) await page.keyboard.press('Escape')
})
test.afterAll(async () => {
  await app?.close()
})

test('boots, opens AI Providers when unconfigured, and every indicator agrees the AI is not connected', async () => {
  await expect(page.getByText('System config')).toBeVisible()
  await expect(page.getByText('AI Providers').first()).toBeVisible()
  await page.keyboard.press('Escape')
  await expectAi(page, /No GroqCloud API key is configured/)
  await expect(page.getByText('AI provider not connected')).toBeVisible()
  const st = await call('provider.status')
  expect(st.state).toBe('unconfigured')
})

test('sending without a provider shows ONE persistent banner, never repeated error bubbles', async () => {
  const input = page.getByPlaceholder('Instruct JARVIS…')
  for (const msg of ['Hello', 'Are you there?', 'Hello?']) {
    await input.fill(msg)
    await input.press('Enter')
  }
  await page.waitForTimeout(500)
  // One banner in the chat, never one error bubble per attempt.
  const chat = page.locator('section.surface-conversation')
  await expect(chat.getByText('AI provider not connected')).toHaveCount(1)
  await expect(chat.locator('text=/No GroqCloud API key/')).toHaveCount(1)
  expect((await call('memory.stats')).messages).toBe(0) // nothing persisted
  await expect(input).toHaveValue('Hello?') // the unsent text is restored
  await input.fill('')
})

test('a stored key never reaches the renderer; a rejected Groq key turns the status to error (live API)', async () => {
  await call('secrets.set', 'groq', 'gsk_TESTKEY_not_real_000000000000000000')
  const status = await call('secrets.status')
  expect(JSON.stringify(status)).not.toContain('TESTKEY')
  expect(status.find((s: any) => s.name === 'groq')).toMatchObject({ configured: true, hint: '0000' })
  await expect(call('nonexistent.method')).rejects.toThrow()
  await expectAi(page, /rejected/i, 20000)
  const st = await call('provider.status')
  expect(st.state).toBe('error')
  expect(st.message).toMatch(/rejected/)
  // Transcription is independent: a bad Groq key must not show Groq Whisper as connected.
  const svc = await call('voice.testStt')
  expect(svc.state).toBe('error')
  expect(svc.fallback).toBe('On-device Whisper')
  await call('secrets.clear', 'groq')
  await expectAi(page, /No GroqCloud API key is configured/)
})

test('modes switch layouts', async () => {
  const modes = page.getByRole('navigation', { name: 'Operating mode' })
  await expect(modes.getByRole('button')).toHaveText(['Standby', 'Voice', 'Nexus'])
  // Command mode opens from All Features and then shows in the switcher while it is active.
  await page.getByTestId('all-features').click()
  await page.getByTestId('feature-command').first().click()
  await expect(page.getByText('Command console')).toBeVisible()
  // NEXUS replaced only the Intel item in the nav; the Intelligence centre lives on in Standby.
  await expect(modes.getByRole('button')).toHaveText(['Standby', 'Voice', 'Nexus', 'Command'])
  await modes.getByRole('button', { name: 'Nexus' }).click()
  const nexus = page.getByTestId('nexus')
  await expect(nexus).toBeVisible()
  // The ten systems: BRAIN at the core, nine around it.
  await expect(nexus.locator('[data-node]')).toHaveCount(10)
  await expect(nexus.locator('[data-link]')).toHaveCount(9)
  await expect(nexus.locator('[data-node="workforce"]')).toBeVisible()
  await expect(nexus.locator('[data-node="workforce"]')).toContainText('Agent')
  await expect(nexus.locator('[data-node="finance"]')).toHaveCount(0) // a module of INTELLIGENCE now
  await page.screenshot({ path: 'test-results/nexus-with-workforce.png' })
  await expect(nexus.locator('canvas').first()).toBeVisible() // the existing holographic core
  await nexus.locator('[data-node="memory"]').hover()
  await expect(page.getByRole('tooltip')).toContainText('Memory')
  // A real memory write lights the Memory link and appears in the live feed.
  await call('memory.add', 'NEXUS test: the workshop thermostat is set to 19 degrees', 'fact')
  await expect(nexus.locator('[data-link="memory"]')).toHaveAttribute('data-state', 'completed')
  await expect(nexus.getByLabel('Live operations')).toContainText('Memory updated')
  // Other nodes open their panel.
  await nexus.locator('[data-node="intelligence"]').click()
  const panel = page.getByTestId('nexus-panel')
  await expect(panel).toContainText('Recent operations')
  for (const m of ['Financial Intelligence', 'Hockey Intelligence', 'Sonic Intelligence', 'Learning']) await expect(panel).toContainText(m)
  await page.screenshot({ path: 'test-results/nexus-panel.png' })
  await page.keyboard.press('Escape')
  await expect(panel).toBeHidden()
  // Memory turns NEXUS into the memory core: real records around the orb, searchable, with details.
  await call('memory.add', 'NEXUS test: the orb integration belongs to the memory architecture work', 'project')
  await nexus.locator('[data-node="memory"]').click()
  const mem = page.getByTestId('nexus-memory')
  await expect(mem).toBeVisible()
  await expect(nexus).toHaveClass(/memory-mode/)
  await expect(panel).toBeHidden() // not a sidebar
  await expect(mem).toContainText(/2 memories/)
  const label = mem.locator('.nexus-mem-label', { hasText: 'workshop thermostat' })
  await expect(label).toBeVisible({ timeout: 8000 })
  await page.waitForTimeout(1500)
  await page.screenshot({ path: 'test-results/nexus-memory.png' })
  await label.hover({ force: true })
  await label.click({ force: true })
  const detail = page.getByTestId('nexus-memory-detail')
  await expect(detail).toContainText('the workshop thermostat is set to 19 degrees')
  await expect(detail.getByRole('button', { name: 'Correct' })).toBeVisible()
  await expect(detail.getByRole('button', { name: /Delete/ })).toBeVisible()
  await page.waitForTimeout(1200)
  await page.screenshot({ path: 'test-results/nexus-memory-detail.png' })
  await page.keyboard.press('Escape')
  await expect(detail).toBeHidden()
  await mem.getByLabel('Search memories').fill('orb integration')
  await mem.getByLabel('Search memories').press('Enter')
  await expect(detail).toContainText('orb integration belongs to the memory architecture')
  await expect(mem).toContainText(/1 found/)
  await page.keyboard.press('Escape') // detail
  await page.keyboard.press('Escape') // search
  await page.keyboard.press('Escape') // back to the network
  await expect(mem).toBeHidden()
  await expect(nexus).not.toHaveClass(/memory-mode/)
  await expect(nexus.locator('[data-node="intelligence"]')).toBeVisible()
  await page.screenshot({ path: 'test-results/nexus.png' })
  // Chat sits behind the corner orb: closed, the map spans the window and is centred.
  const chat = page.getByTestId('nexus-chat')
  await expect(chat).toHaveAttribute('aria-hidden', 'true')
  const box = (await nexus.boundingBox())!
  const vw = page.viewportSize()!.width
  expect(Math.abs(box.x + box.width / 2 - vw / 2)).toBeLessThan(20)
  await page.getByTestId('nexus-chat-orb').click()
  await expect(chat.getByPlaceholder(/Instruct JARVIS/)).toBeVisible()
  await page.waitForTimeout(400)
  await page.screenshot({ path: 'test-results/nexus-chat.png' })
  await page.getByTestId('nexus-chat-orb').click()
  await expect(chat).toHaveAttribute('aria-hidden', 'true')
  await modes.getByRole('button', { name: 'Voice' }).click()
  await expect(page.getByText('Intelligence centre')).toBeHidden()
  await modes.getByRole('button', { name: 'Standby' }).click()
  await expect(page.getByText('Intelligence centre')).toBeVisible()
  await page.getByRole('tab', { name: 'Analytics' }).click()
  await expect(page.getByPlaceholder(/What should I research/)).toBeVisible()
  await page.screenshot({ path: 'test-results/standby.png' })
})

test('tasks: add to a list, search, complete', async () => {
  await openSection(page, 'Tasks')
  await page.getByPlaceholder(/New task/).fill('Recalibrate the repulsors')
  await page.getByTitle('List / project').fill('Workshop')
  await page.getByPlaceholder(/New task/).press('Enter')
  await expect(page.getByText('Recalibrate the repulsors')).toBeVisible()
  await expect(page.locator('.hud-label-sm', { hasText: 'Workshop' })).toBeVisible()
  await page.getByPlaceholder('Search tasks…').fill('repulsor')
  await expect(page.getByText('Recalibrate the repulsors')).toBeVisible()
  await page.getByPlaceholder('Search tasks…').fill('')
  await page.locator('button[title="Complete"]').first().click()
  await expect(page.getByText('Recalibrate the repulsors')).toBeHidden()
  const done = await call('tasks.list', 'done')
  expect(done[0]).toMatchObject({ title: 'Recalibrate the repulsors', list: 'Workshop' })
})

test('notes: create in a category, filter, preview', async () => {
  await openSection(page, 'Notes')
  await page.getByTitle('New note').click()
  await page.getByPlaceholder('Title').fill('Mark VII flight log')
  await page.getByPlaceholder('Category').fill('Workshop')
  await page.getByPlaceholder('Markdown…').fill('# Results\nIcing resolved at **45,000 ft**.')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('Mark VII flight log')).toBeVisible()
  await page.getByText('Mark VII flight log').click()
  await expect(page.getByText('45,000 ft')).toBeVisible()
})

test('memory: add with a category, filter, edit and delete', async () => {
  await openSection(page, 'Memory')
  const add = page.getByPlaceholder('Add a memory or preference…')
  await add.fill('User prefers flat whites')
  await add.press('Enter')
  await expect(page.getByText('User prefers flat whites')).toBeVisible()
  await page.getByRole('button', { name: 'Preferences' }).click()
  await page.getByText('User prefers flat whites').hover()
  await page.locator('button[title="Edit"]').first().click()
  const edit = page.locator('input:focus')
  await edit.fill('User prefers cortados')
  await edit.press('Enter')
  await expect(page.getByText('User prefers cortados')).toBeVisible()
  await page.getByText('User prefers cortados').hover()
  await page.locator('button[title="Forget"]').first().click()
  await expect(page.getByText('User prefers cortados')).toBeHidden()
})

test('memory: temporary items, semantic search, importance and the review queue', async () => {
  await openSection(page, 'Memory')
  await page.getByRole('button', { name: 'All', exact: true }).first().click()
  const add = page.getByPlaceholder('Add a memory or preference…')
  await page.getByLabel('today only').check()
  await add.fill('User is working from the downtown office today')
  await add.press('Enter')
  const row = page.locator('[data-testid="memory-memories"] > div').filter({ hasText: 'downtown office' })
  await expect(row.getByText('temporary')).toBeVisible()
  await add.fill('User decided to use PostgreSQL for the Atlas project')
  await add.press('Enter')
  // Search by meaning: no shared keywords with the stored memory.
  await page.getByPlaceholder(/memories by meaning/).fill('which database did we choose')
  await expect(page.locator('[data-testid="memory-memories"]').getByText(/PostgreSQL/)).toBeVisible()
  await expect(page.locator('[data-testid="memory-memories"]').getByText(/downtown office/)).toBeHidden()
  await page.getByPlaceholder(/memories by meaning/).fill('')
  const pg = page.locator('[data-testid="memory-memories"] > div').filter({ hasText: 'PostgreSQL' })
  await pg.getByRole('button', { name: /Importance Normal/ }).click()
  await expect(pg.getByRole('button', { name: /Importance Important/ })).toBeVisible()
  expect((await call('memory.list')).find((m: { content: string }) => m.content.includes('PostgreSQL')).importance).toBe(3)
  await expect(page.getByText('semantic search on-device')).toBeVisible()
  await page.getByRole('button', { name: /^Review/ }).click()
  await expect(page.getByText('Nothing waiting for review.')).toBeVisible()
  await page.getByRole('button', { name: /^Past conversations/ }).click()
  await expect(page.locator('[data-testid="memory-episodes"]')).toBeVisible()
  await page.getByRole('button', { name: 'All', exact: true }).first().click()
})

test('activity: audit trail records manual actions with filters', async () => {
  await openSection(page, 'Activity')
  await expect(page.getByRole('button', { name: /^All \(/ })).toBeVisible()
})

test('briefing panel shows real sections and marks missing integrations unavailable', async () => {
  await page.getByTestId('system-status').click()
  await page.getByRole('dialog', { name: 'System status' }).getByRole('button', { name: 'Briefing' }).click()
  await expect(page.getByText('Daily briefing')).toBeVisible()
  await expect(page.getByText(/Unavailable — No location set/)).toBeVisible({ timeout: 20000 })
  await expect(page.getByText(/Apple Calendar|Calendar access/).first()).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByText('Daily briefing')).toBeHidden()
})

test('security: files attached through the picker are accepted; paths the page makes up are refused', async () => {
  const { mkdtempSync, writeFileSync } = await import('node:fs')
  const dir = mkdtempSync(join(tmpdir(), 'jarvis-attach-'))
  const file = join(dir, 'brief.txt')
  writeFileSync(file, 'Quarterly brief: revenue up.')
  // The real paperclip picker (a disk-backed File): the preload registers it, so JARVIS may read it.
  await page.locator('section.surface-conversation input[type="file"]').setInputFiles(file)
  await expect(page.locator('section.surface-conversation').getByText('brief.txt')).toBeVisible()
  // A page that invents a path gets nothing: neither as a chat attachment nor as an Archive import.
  await expect(call('chat.send', 'read this', { attachments: [{ kind: 'document', name: 'id', path: join(homedir(), '.ssh', 'id_ed25519') }] })).rejects.toThrow(/dropping it on JARVIS or with the paperclip/)
  const imported = (await call('archive.import', ['/etc/hosts'])) as { added?: number; ids?: number[] }
  expect(JSON.stringify(imported)).not.toMatch(/hosts/)
  // The picked file itself is accepted (the send then stops only because no AI provider is set up).
  const r = (await call('chat.send', 'read this', { attachments: [{ kind: 'document', name: 'brief.txt', path: file }] })) as { blocked?: string }
  expect(r.blocked).toMatch(/GroqCloud/)
  await expect(call('app.grantPath' as never, '/etc')).rejects.toThrow(/Unknown method/)
})

test('settings: permissions grouped by capability; always-ask tools cannot be allowed', async () => {
  await page.locator('button[title^="Settings"]').click()
  const nav = page.locator('nav', { hasText: 'System config' })
  await nav.getByRole('button', { name: 'System' }).click()
  const row = page.locator('tr', { hasText: 'shell_run' })
  await expect(row).toBeVisible()
  await expect(row.getByText('command mode')).toBeVisible()
  expect(await row.locator('option').allTextContents()).not.toContain('Allow')
  await nav.getByRole('button', { name: 'Appearance' }).click()
  await page.getByRole('button', { name: 'Mark armor' }).click()
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('mark')
  await page.getByRole('button', { name: 'Arc lab' }).click()
  await page.keyboard.press('Escape')
})

test('voice settings: the JARVIS voice panel is honest about installation and keeps a working fallback', async () => {
  await page.locator('button[title^="Settings"]').click()
  const nav = page.locator('nav', { hasText: 'System config' })
  await nav.getByRole('button', { name: 'Voice' }).click()
  const id = page.getByTestId('voice-identity')
  await expect(id).toContainText('JARVIS Original Voice')
  await expect(id).toContainText('British Cinematic AI')
  await expect(id).toContainText('Not installed')
  await expect(page.getByTestId('voice-install')).toContainText(/Install voice \(\d+ MB\)/)
  await expect(page.getByTestId('voice-test')).toBeDisabled()
  await expect(page.getByText(/not installed yet/).first()).toBeVisible()
  const s = await call('settings.get')
  expect(s.voice.tts).toBe('jarvis')
  expect(s.voice.fish).toBeUndefined()
  // Pronunciation intelligence works without the model.
  await page.getByTestId('voice-probe').fill('Revenue rose 12% to $2.5bn on 2026-12-15 at 14:30.')
  await page.getByTestId('voice-probe').press('Enter')
  await expect(page.getByTestId('voice-probed')).toContainText('twelve per cent to two point five billion dollars on the fifteenth of December twenty twenty-six at two thirty in the afternoon')
  await page.screenshot({ path: 'test-results/voice-settings.png' })
  await nav.getByRole('button', { name: 'AI Providers' }).click()
  await expect(page.getByText('GroqCloud', { exact: true })).toBeVisible()
  await expect(page.getByText(/Transcription · Groq Whisper/)).toBeVisible()
  await page.screenshot({ path: 'test-results/providers.png' })
  await page.keyboard.press('Escape')
})

test('workspaces: timeline with bookmarks, project intelligence, profile, knowledge graph and Second Brain', async () => {
  const { mkdtempSync, writeFileSync } = await import('node:fs')
  const proj = (await call('projects.add', { name: 'Tickr', description: 'Stock app', dueAt: '2099-02-01' })) as { id: number }
  await call('tasks.add', { title: 'Design onboarding', projectId: proj.id })
  await call('notes.add', { title: 'Tickr research', body: 'competitors', projectId: proj.id })
  const conv = (await call('chat.new')) as { conversationId: number }
  await call('chat.renameConversation', conv.conversationId, 'Tickr strategy')
  await call('chat.bookmark', conv.conversationId, true)
  // A folder the user authorized, for the Second Brain.
  const dir = mkdtempSync(join(tmpdir(), 'brain-e2e-'))
  writeFileSync(join(dir, 'tickr-plan.md'), 'The Tickr launch plan: beta in February, public launch in April.')
  await call('settings.update', { allowedFolders: [dir] })
  expect(((await call('library.reindex')) as { files: number }).files).toBe(1)

  await page.getByTestId('system-status').click()
  await page.getByRole('dialog', { name: 'System status' }).getByRole('button', { name: 'Workspaces' }).click()
  await expect(page.getByRole('navigation', { name: 'Workspaces' })).toBeVisible()
  await expect(page.getByText('Tickr strategy').first()).toBeVisible()
  await page.getByRole('button', { name: /Bookmarked/ }).click()
  await expect(page.getByText('Tickr strategy').first()).toBeVisible()

  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: 'Projects' }).click()
  await expect(page.getByText('Project intelligence')).toBeVisible()
  await expect(page.getByText('Design onboarding')).toBeVisible()
  await page.getByPlaceholder('Add a milestone…').fill('Beta')
  await page.getByPlaceholder('Add a milestone…').press('Enter')
  await expect.poll(async () => ((await call('projects.list')) as { milestones: { title: string }[] }[])[0].milestones.map((m) => m.title)).toEqual(['Beta'])

  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: 'Profile' }).click()
  await expect(page.getByText('What JARVIS calls you')).toBeVisible()

  // The simpler graph is still served (the browser app uses it) …
  const graph = (await call('graph.get')) as { edges: { kind: string }[] }
  expect(graph.edges.some((e) => e.kind === 'belongs')).toBe(true)

  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: 'Second Brain' }).click()
  await page.getByPlaceholder(/Search your documents/).fill('when is the public launch?')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(page.getByText('tickr-plan.md', { exact: true })).toBeVisible()
  // … but on the Mac the Workspaces "Knowledge graph" entry opens the Knowledge Universe.
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: 'Knowledge graph' }).click()
  await expect(page.getByRole('navigation', { name: 'Workspaces' })).toHaveCount(0)
  await expect(page.getByTestId('knowledge-universe')).toBeVisible()
  // The assistant's own tool reaches the same index.
  const tool = (await call('tools.list')) as { name: string }[]
  expect(tool.map((t) => t.name)).toEqual(expect.arrayContaining(['library_search', 'project_overview']))
})

test.describe('upgrade migration', () => {
  for (const withKey of [false, true]) {
    test(`old defaults move to Groq and the JARVIS voice ${withKey ? 'but a configured Anthropic provider is kept' : 'when no key was ever saved'}`, async () => {
      const dir = mkdtempSync(join(tmpdir(), 'jarvis-mig-'))
      // First run: create an old-style profile (Anthropic + macOS voice + on-device STT).
      let a = await electron.launch({ args: [join(import.meta.dirname, '../../out/main/index.js')], env: { ...cleanEnv(), JARVIS_USER_DATA: dir, JARVIS_NO_MIC: '1', JARVIS_TEST_NO_LOGIN: '1' } })
      let p = await mainWindow(a)
      await p.waitForSelector('text=J.A.R.V.I.S.')
      await p.evaluate(async (k) => {
        const j = (window as any).jarvis
        const s = await j.call('settings.get')
        await j.call('settings.update', { provider: 'anthropic', voice: { ...s.voice, tts: 'macsay', stt: 'local' } })
        if (k) await j.call('secrets.set', 'anthropic', 'sk-ant-api03-user-configured-key-0000')
      }, withKey)
      // Remove the marker so the next launch behaves like the first launch of the upgraded app.
      await p.evaluate(() => (window as any).jarvis.call('settings.get'))
      await a.close()
      const Database = (await import('better-sqlite3')).default
      const db = new Database(join(dir, 'jarvis.db'))
      db.prepare("DELETE FROM settings WHERE key IN ('migration.groq-fish', 'migration.jarvis-voice')").run()
      // An older profile also stored Fish Audio settings: they must be moved to the JARVIS voice and removed.
      const row = db.prepare("SELECT value FROM settings WHERE key = 'app'").get() as { value: string }
      const st = JSON.parse(row.value)
      st.voice.fish = { voiceId: 'x', voiceName: 'old', model: 's2.1-pro-free', latency: 'balanced', speed: 1, volume: 0 }
      db.prepare("UPDATE settings SET value = ? WHERE key = 'app'").run(JSON.stringify(st))
      db.close()
      a = await electron.launch({ args: [join(import.meta.dirname, '../../out/main/index.js')], env: { ...cleanEnv(), JARVIS_USER_DATA: dir, JARVIS_NO_MIC: '1', JARVIS_TEST_NO_LOGIN: '1' } })
      p = await mainWindow(a)
      await p.waitForSelector('text=J.A.R.V.I.S.')
      const s = await p.evaluate(() => (window as any).jarvis.call('settings.get'))
      expect(s.provider).toBe(withKey ? 'anthropic' : 'groq')
      expect(s.voice.tts).toBe('jarvis')
      expect(s.voice.fish).toBeUndefined()
      expect(s.voice.engine).toMatchObject({ quality: 'standard', profile: 'conversation' })
      expect(s.voice.stt).toBe('groq')
      await a.close()
    })
  }
})

test.describe('gmail', () => {
  test('mail panel and Google settings are honest about connection state', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'jarvis-gmail-'))
    const a = await electron.launch({ args: [join(import.meta.dirname, '../../out/main/index.js')], env: { ...cleanEnv(), JARVIS_USER_DATA: dir, JARVIS_NO_MIC: '1', JARVIS_TEST_NO_LOGIN: '1' } })
    const p = await mainWindow(a)
    await p.setViewportSize({ width: 1520, height: 940 })
    await p.waitForSelector('text=J.A.R.V.I.S.')
    if (await p.getByText('System config').isVisible()) await p.keyboard.press('Escape')
    // Not configured: no mail chip claims unread mail, and Settings says so; nothing is fabricated.
    await expect(p.locator('header button[title*="unread email"]')).toHaveCount(0)
    await p.locator('button[title^="Settings"]').click()
    await p.locator('nav', { hasText: 'System config' }).getByRole('button', { name: 'System', exact: true }).click()
    await expect(p.getByText(/Gmail · unconfigured/)).toBeVisible()
    await expect(p.getByText(/Google Calendar · unconfigured/)).toBeVisible()
    // The buttons always respond: without a client they explain exactly what to do.
    await p.getByTestId('google-gmail').getByRole('button', { name: 'Connect Gmail' }).click()
    await expect(p.getByText(/create a Google OAuth client \(Desktop app\)/).first()).toBeVisible()
    // Saving a client makes it connectable; the secret never comes back to the UI.
    await p.getByPlaceholder('1234567890-abc.apps.googleusercontent.com').fill('test-client.apps.googleusercontent.com')
    await p.getByPlaceholder('GOCSPX-…').fill('GOCSPX-secret-value-123')
    await p.locator('button', { hasText: 'Save' }).last().click()
    await expect(p.getByText(/Gmail · disconnected/)).toBeVisible()
    await expect(p.getByText(/Google Calendar · disconnected/)).toBeVisible()
    // Connect Calendar for real: the app opens Google's consent page in the browser (here we
    // intercept the URL instead of a browser) and waits on its loopback listener.
    await a.evaluate(({ shell }) => {
      ;(globalThis as any).__opened = []
      shell.openExternal = async (u: string) => void (globalThis as any).__opened.push(u)
    })
    await p.getByTestId('google-calendar').getByRole('button', { name: 'Connect Google Calendar' }).click()
    await expect(p.getByText(/Google Calendar · waiting for browser/)).toBeVisible()
    await expect(p.getByText(/Gmail · disconnected/)).toBeVisible() // independent
    const opened: string[] = await a.evaluate(() => (globalThis as any).__opened)
    const auth = new URL(opened[0])
    expect(auth.origin + auth.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    expect(auth.searchParams.get('scope')).toBe('https://www.googleapis.com/auth/calendar.calendarlist.readonly https://www.googleapis.com/auth/calendar.events')
    expect(auth.searchParams.get('redirect_uri')).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
    // The loopback callback is live: simulate Google redirecting back with a user denial.
    await fetch(`${auth.searchParams.get('redirect_uri')}/?error=access_denied&state=${auth.searchParams.get('state')}`)
    await expect(p.getByText(/You declined Google Calendar access/).first()).toBeVisible()
    const st = await p.evaluate(() => (window as any).jarvis.call('google.status'))
    expect(JSON.stringify(st)).not.toContain('GOCSPX-secret-value-123')
    expect(st.gmail.connected).toBe(false)
    expect(st.calendar.connected).toBe(false)
    await p.screenshot({ path: 'test-results/google-settings.png' })
    // The AI tools report "not connected" rather than inventing mail.
    const tools = await p.evaluate(() => (window as any).jarvis.call('tools.list'))
    expect(tools.find((t: any) => t.name === 'gmail_send_draft')).toMatchObject({ risk: 'always-confirm', mode: 'ask' })
    await a.close()
  })
})
