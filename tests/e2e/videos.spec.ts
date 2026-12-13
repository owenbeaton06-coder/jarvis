// Video Library through the real UI, in a throwaway profile: one watched video (real frames rendered here,
// stored as JARVIS stores them) — top-bar entry, filters and sort, thumbnail → detail with key points,
// frames, and the "apply to your life" action reporting honestly without an AI provider.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let app: ElectronApplication
let page: Page
const dataDir = mkdtempSync(join(tmpdir(), 'jarvis-videos-e2e-'))
const BIN = join(import.meta.dirname, '../../resources/bin/jarvis-native')
const errors: string[] = []

test.beforeAll(async () => {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') env[k] = v
  app = await electron.launch({ args: [join(import.meta.dirname, '../../out/main/index.js')], env: { ...env, JARVIS_USER_DATA: dataDir, JARVIS_NO_MIC: '1', JARVIS_TEST_NO_LOGIN: '1' } })
  for (let i = 0; i < 120 && !page; i++) {
    page = app.windows().find((p) => !/#(orb|command)\b/.test(p.url()) && p.url() !== 'about:blank') as Page
    if (!page) await new Promise((r) => setTimeout(r, 250))
  }
  page.on('pageerror', (e) => errors.push(e.message))
  await page.setViewportSize({ width: 1470, height: 920 })
  await page.waitForSelector('text=J.A.R.V.I.S.')
  if (await page.getByText('System config').isVisible()) await page.keyboard.press('Escape')
  // A watched video, stored the way JARVIS stores one (frames are real JPEGs from a rendered clip).
  const work = join(dataDir, 'videos', '1')
  mkdirSync(join(work, 'frames'), { recursive: true })
  const clip = join(dataDir, 'clip.mp4')
  execFileSync(BIN, ['video-render', JSON.stringify({ out: clip, width: 1280, height: 720, fps: 24, durationMs: 6000, text: [{ start: 0, end: 3000, body: 'MORNING ROUTINE', size: 80 }, { start: 3000, end: 6000, body: 'COLD SHOWER', size: 80 }] })], { timeout: 120000 })
  const fr = JSON.parse(execFileSync(BIN, ['video-frames', JSON.stringify({ path: clip, times: [1, 4], outDir: join(work, 'frames'), max: 768 })]).toString()) as { frames: { t: number; path: string; text: string }[] }
  const frames = fr.frames.map((f) => ({ t: f.t, path: f.path, ocr: f.text, description: 'Title card' }))
  const now = new Date().toISOString()
  const q = (s: string) => `'${s.replace(/'/g, "''")}'`
  execFileSync('sqlite3', [join(dataDir, 'jarvis.db'), `INSERT INTO videos (key, source, url, title, channel, duration, transcript_source, transcript, frames, summary, key_points, topics, gaps, subject, status, created_at, updated_at) VALUES ('youtube:aaaaaaaaaaa', 'https://www.youtube.com/watch?v=aaaaaaaaaaa', 'https://www.youtube.com/watch?v=aaaaaaaaaaa', 'The 5 AM Morning Routine', 'Habit Lab', 754, 'captions', '[]', ${q(JSON.stringify(frames))}, 'A morning routine built around waking early, a cold shower and planning the day.', ${q(JSON.stringify([{ t: 30, text: 'Wake at 5 AM without snoozing' }, { t: 240, text: 'Take a two-minute cold shower' }, { t: 600, text: 'Plan the three most important tasks' }]))}, '["habits","morning routine"]', '[]', 'Productivity', 'ready', ${q(now)}, ${q(now)});`])
})
test.afterAll(async () => {
  await app?.close()
})

test('Video Library: entry from Memory → Videos, filters, sort, thumbnail → key points, frames, apply-to-life', async () => {
  // The top bar no longer has a Video Library shortcut: videos live in Memory (Branches).
  await expect(page.getByRole('button', { name: /^Video Library/ })).toHaveCount(0)
  await page.getByRole('button', { name: 'More sections' }).click()
  await page.getByRole('menuitem', { name: 'Memory' }).click()
  await page.getByRole('button', { name: /^Videos \(1\)/ }).click()
  await page.getByTestId('memory-video-1').click()
  await page.getByTestId('video-detail').getByRole('button', { name: /All videos/ }).click()
  const lib = page.getByTestId('video-library')
  await expect(lib).toBeVisible()
  const card = page.getByTestId('video-card-1')
  await expect(card).toContainText('The 5 AM Morning Routine')
  await expect(card).toContainText('12:34')
  await expect(card.locator('img')).toHaveAttribute('src', /^data:image\/jpeg;base64,/)
  // Filters narrow and restore the grid.
  await lib.getByRole('group', { name: 'Subject' }).getByRole('button', { name: /Productivity/ }).click()
  await expect(card).toBeVisible()
  await lib.getByLabel('Length').selectOption('long')
  await expect(card).toBeHidden()
  await expect(lib).toContainText('No videos match these filters.')
  await lib.getByRole('button', { name: /Clear filters/ }).click()
  await lib.getByLabel('Search videos').fill('cold shower')
  await expect(card).toBeVisible()
  await lib.getByLabel('Search videos').fill('quantum physics')
  await expect(card).toBeHidden()
  await lib.getByRole('button', { name: /Clear filters/ }).click()
  await lib.getByLabel('Sort').selectOption('longest')
  await page.screenshot({ path: 'test-results/video-library.png' })
  await card.click()
  const detail = page.getByTestId('video-detail')
  await expect(page.getByTestId('key-points')).toContainText('Take a two-minute cold shower')
  await expect(page.getByTestId('key-points')).toContainText('4:00')
  await expect(detail).toContainText('What JARVIS saw (2 frames)')
  await expect(detail.locator('img').nth(1)).toHaveAttribute('src', /^data:image\/jpeg/)
  await page.getByTestId('make-applications').click()
  await expect(page.getByText(/Personal suggestions need a connected AI provider/)).toBeVisible()
  await page.screenshot({ path: 'test-results/video-detail.png' })
  await detail.getByRole('button', { name: /All videos/ }).click()
  await expect(lib).toBeVisible()
  expect(errors).toEqual([])
})

test('Memory has a Videos section that opens the video in the Video Library', async () => {
  await page.getByRole('button', { name: /Home/ }).first().click()
  await page.getByRole('button', { name: 'More sections' }).click()
  await page.getByRole('menuitem', { name: 'Memory' }).click()
  await page.getByRole('button', { name: /^Videos \(1\)/ }).click()
  const row = page.getByTestId('memory-video-1')
  await expect(row).toContainText('The 5 AM Morning Routine')
  await expect(row).toContainText('Productivity')
  await expect(row.locator('img')).toHaveAttribute('src', /^data:image\/jpeg/)
  await row.click()
  await expect(page.getByTestId('video-detail')).toContainText('Take a two-minute cold shower')
  await page.screenshot({ path: 'test-results/memory-videos.png' })
  expect(errors).toEqual([])
})
