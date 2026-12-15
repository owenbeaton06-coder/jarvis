// The JARVIS Voice Engine inside the real app, in a throwaway profile, with an installed model
// (JARVIS_KOKORO_DIR). TEST VOICE generates real speech with the production engine; replies spoken
// through the normal pipeline arrive in the window as JARVIS-voice audio; a custom pronunciation is
// stored and used. Skipped when no model folder is given.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const MODEL = process.env.JARVIS_KOKORO_DIR
let app: ElectronApplication
let page: Page
const errors: string[] = []

test.skip(!MODEL, 'set JARVIS_KOKORO_DIR to an installed Kokoro model folder')
test.beforeAll(async () => {
  if (!MODEL) return
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') env[k] = v
  app = await electron.launch({ args: [join(import.meta.dirname, '../../out/main/index.js')], env: { ...env, JARVIS_USER_DATA: mkdtempSync(join(tmpdir(), 'jarvis-voice-e2e-')), JARVIS_NO_MIC: '1', JARVIS_TEST_NO_LOGIN: '1', JARVIS_KOKORO_DIR: MODEL } })
  for (let i = 0; i < 120 && !page; i++) {
    page = app.windows().find((p) => !/#(orb|command)\b/.test(p.url()) && p.url() !== 'about:blank') as Page
    if (!page) await new Promise((r) => setTimeout(r, 250))
  }
  page.on('pageerror', (e) => errors.push(e.message))
  await page.setViewportSize({ width: 1500, height: 940 })
  await page.waitForSelector('text=J.A.R.V.I.S.')
  if (await page.getByText('System config').isVisible()) await page.keyboard.press('Escape')
})
test.afterAll(async () => {
  await app?.close()
})
const call = (method: string, ...args: unknown[]) => page.evaluate(([m, a]) => (window as any).jarvis.call(m, ...(a as unknown[])), [method, args] as const) // eslint-disable-line @typescript-eslint/no-explicit-any

test('JARVIS voice: TEST VOICE with the production engine, spoken replies in the JARVIS voice, custom pronunciation', async () => {
  test.setTimeout(120_000)
  // Every clip the main process sends to the window for playback.
  await page.evaluate(() => {
    const w = window as any // eslint-disable-line @typescript-eslint/no-explicit-any
    w.__clips = []
    w.jarvis.on((e: { type: string; mime?: string; audio?: Uint8Array; text?: string }) => e.type === 'tts-audio' && w.__clips.push({ mime: e.mime, bytes: e.audio?.length ?? 0, text: e.text }))
  })
  await page.locator('button[title^="Settings"]').click()
  await page.locator('nav', { hasText: 'System config' }).getByRole('button', { name: 'Voice' }).click()
  const id = page.getByTestId('voice-identity')
  await expect(id).toContainText('Active · on this Mac')
  await page.getByTestId('voice-test').click()
  await expect(page.getByText(/Generated in \d+\.\d+ s on this Mac/)).toBeVisible({ timeout: 30_000 })
  // Speed depends on what else the Mac is doing; it is measured in tests/unit/voiceengine.test.ts.
  await expect(page.getByTestId('voice-stats')).toContainText(/ms for \d+(\.\d+)? s of speech \(real-time factor \d+\.\d+\)/)
  await page.getByTestId('voice-sample-briefing').click()
  await expect.poll(() => page.evaluate(() => (window as any).__clips.length), { timeout: 30_000 }).toBeGreaterThanOrEqual(2) // eslint-disable-line @typescript-eslint/no-explicit-any
  // A spoken reply goes through the sentence pipeline: one JARVIS-voice WAV per sentence.
  await page.evaluate(() => ((window as any).__clips = [])) // eslint-disable-line @typescript-eslint/no-explicit-any
  await call('voice.speak', 'Good evening. Your calendar is clear until nine tomorrow. Shall I set a reminder?')
  await expect.poll(() => page.evaluate(() => (window as any).__clips.length), { timeout: 30_000 }).toBe(3) // eslint-disable-line @typescript-eslint/no-explicit-any
  const clips = (await page.evaluate(() => (window as any).__clips)) as { mime: string; bytes: number; text: string }[] // eslint-disable-line @typescript-eslint/no-explicit-any
  expect(clips.every((c) => c.mime === 'audio/wav' && c.bytes > 20_000)).toBe(true)
  // The status reports the JARVIS voice as the working engine.
  const st = (await call('voice.services')) as { tts: { engine: string; state: string } }
  expect(st.tts).toMatchObject({ engine: 'jarvis', state: 'online' })
  // Custom pronunciation: stored, shown and used by the engine.
  await call('voice.addPronunciation', { term: 'Michkov', ipa: 'mˈɪtʃkɒf', category: 'hockey' })
  const probe = (await call('voice.previewPronunciation', 'Michkov scored twice.')) as { spoken: string; phonemes: string }
  expect(probe.phonemes).toContain('mˈɪtʃkɒf')
  expect(errors).toEqual([])
})
