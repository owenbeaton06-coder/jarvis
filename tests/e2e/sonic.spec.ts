// Sonic Intelligence through the real UI, in a throwaway profile: a 440 Hz beep (WAV) and an AAC file are
// uploaded and analysed, the beep becomes a full composition (the signature workflow), the multitrack is
// edited (mute, piano roll, undo/redo, re-render), a section is looped, the composition is exported, a
// laboratory experiment runs, past work is found conversationally, a long job is cancelled, and the
// model centre tests ElevenLabs against a local stand-in (a failing generation leaves everything working).
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { createServer, type Server } from 'node:http'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let app: ElectronApplication
let page: Page
let server: Server
const dataDir = mkdtempSync(join(tmpdir(), 'jarvis-sonic-e2e-'))
const files = mkdtempSync(join(tmpdir(), 'jarvis-sonic-files-'))
const exportDir = mkdtempSync(join(tmpdir(), 'jarvis-sonic-export-'))
const errors: string[] = []
const hits: string[] = []
let base = ''

function wav(freq: number, seconds: number, sr = 44100): Buffer {
  const n = Math.round(seconds * sr)
  const b = Buffer.alloc(44 + n * 2)
  b.write('RIFF', 0)
  b.writeUInt32LE(36 + n * 2, 4)
  b.write('WAVEfmt ', 8)
  b.writeUInt32LE(16, 16)
  b.writeUInt16LE(1, 20)
  b.writeUInt16LE(1, 22)
  b.writeUInt32LE(sr, 24)
  b.writeUInt32LE(sr * 2, 28)
  b.writeUInt16LE(2, 32)
  b.writeUInt16LE(16, 34)
  b.write('data', 36)
  b.writeUInt32LE(n * 2, 40)
  const fade = Math.round(0.005 * sr)
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(16000 * Math.sin((2 * Math.PI * freq * i) / sr) * Math.min(1, i / fade, (n - i) / fade)), 44 + i * 2)
  return b
}

test.beforeAll(async () => {
  writeFileSync(join(files, 'beep.wav'), wav(440, 0.5))
  writeFileSync(join(files, 'tone.wav'), wav(261.63, 1))
  execFileSync('/usr/bin/afconvert', ['-f', 'm4af', '-d', 'aac', join(files, 'tone.wav'), join(files, 'tone.m4a')])
  // A stand-in for ElevenLabs (same paths): the key check works; generation fails with a server error.
  server = createServer((req, res) => {
    hits.push(`${req.method} ${req.url} key=${req.headers['xi-api-key'] ? 'set' : 'missing'}`)
    if (req.url === '/v1/user/subscription') {
      res.writeHead(200, { 'content-type': 'application/json' })
      return res.end(JSON.stringify({ tier: 'creator', status: 'active', character_count: 120, character_limit: 100000 }))
    }
    res.writeHead(500, { 'content-type': 'text/plain' })
    res.end('upstream unavailable')
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') env[k] = v
  app = await electron.launch({
    args: [join(import.meta.dirname, '../../out/main/index.js')],
    env: { ...env, JARVIS_USER_DATA: dataDir, JARVIS_NO_MIC: '1', JARVIS_TEST_NO_LOGIN: '1', JARVIS_ELEVENLABS_URL: base, JARVIS_TEST_EXPORT_DIR: exportDir, JARVIS_TEST_PICK_AUDIO: join(files, 'tone.m4a') }
  })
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
  server?.close()
})

const call = (method: string, ...args: unknown[]) => page.evaluate(([m, a]) => (window as any).jarvis.call(m, ...(a as unknown[])), [method, args] as const) // eslint-disable-line @typescript-eslint/no-explicit-any

test('Sonic Intelligence: beep → analysis → composition → multitrack edits → export → laboratory → retrieval → cancel → models', async () => {
  test.setTimeout(240_000)
  // Sonic has its own workspace inside INTELLIGENCE.
  const mods = page.getByTestId('system-modules-intelligence')
  if (!(await mods.isVisible())) await page.getByTestId('system-toggle-intelligence').click()
  await page.getByTestId('system-modules-intelligence').getByRole('button', { name: /^Sonic Intelligence/ }).click()
  await expect(page.getByTestId('sonic-centre')).toBeVisible()
  await expect(page.getByTestId('sonic-agents')).toContainText('Quality Evaluator')

  // 1. Upload the beep: analysed on this Mac.
  await page.getByTestId('sonic-nav-analysis').click()
  await page.getByTestId('sonic-file').setInputFiles(join(files, 'beep.wav'))
  const analysis = page.getByTestId('sonic-analysis')
  await expect(page.getByTestId('sonic-identity')).toContainText('beep / pure tone', { timeout: 30_000 })
  await expect(page.getByTestId('sonic-identity')).toContainText('A4 · 440.0')
  await expect(page.getByTestId('sonic-measurements')).toContainText('440.0')
  await expect(page.getByTestId('sonic-interpretation')).toContainText('A4')
  await expect(page.getByTestId('sonic-waveform')).toBeVisible()
  await analysis.getByRole('tab', { name: 'Frequency spectrum' }).click()
  await expect(page.getByTestId('sonic-spectrum')).toBeVisible()
  await analysis.getByRole('tab', { name: 'Spectrogram' }).click()
  await expect(page.getByTestId('sonic-spectrogram')).toBeVisible()
  await analysis.getByRole('tab', { name: 'Pitch' }).click()
  await expect(page.getByTestId('sonic-pitch')).toBeVisible()
  // The asset is served to the window over the private media scheme.
  const beepId = ((await call('sonic.projects')) as { id: number }[])[0].id
  const proj = (await call('sonic.project', beepId)) as { assets: { id: number; name: string }[] }
  const beep = proj.assets.find((a) => a.name === 'beep.wav')!
  const served = await page.evaluate(
    (u) =>
      new Promise<number>((ok, fail) => {
        const a = new Audio(u)
        a.onloadedmetadata = () => ok(a.duration)
        a.onerror = () => fail(new Error('audio failed to load'))
      }),
    `jarvis-media://sonic/asset/${beep.id}`
  )
  expect(served).toBeCloseTo(0.5, 1)

  // 2. An AAC file: decoded by the window, original kept; and one through the native dialog (Core Audio).
  await page.getByTestId('sonic-file').setInputFiles(join(files, 'tone.m4a'))
  await expect.poll(async () => ((await call('sonic.project', beepId)) as { assets: { name: string }[] }).assets.filter((a) => a.name === 'tone.m4a').length, { timeout: 20_000 }).toBe(1)
  const tone = ((await call('sonic.project', beepId)) as { assets: { id: number; name: string }[] }).assets.find((a) => a.name === 'tone.m4a')!
  await expect.poll(async () => ((await call('sonic.asset', tone.id)) as { analysis: { pitch: { note: string } } | null }).analysis?.pitch.note, { timeout: 30_000 }).toBe('C4')

  // 3. The signature workflow: the beep becomes a composition.
  await page.getByTestId(`sonic-sound-${beep.id}`).click()
  await page.getByTestId('sonic-compose-from').click()
  await page.getByTestId('sonic-genre').selectOption('cinematic')
  await page.getByTestId('sonic-duration').fill('20')
  await page.getByTestId('sonic-compose-go').click()
  const comp = page.getByTestId('sonic-composition')
  await expect(comp).toBeVisible({ timeout: 90_000 })
  await expect(page.getByTestId('sonic-final-waveform')).toBeVisible({ timeout: 90_000 })
  const how = page.getByTestId('sonic-howmade')
  for (const a of ['Audio Analyst', 'Music Theorist', 'Composer', 'Arranger', 'Sound Designer', 'Audio Engineer', 'Quality Evaluator']) await expect(how).toContainText(a)
  await expect(how).toContainText('440.0 Hz')
  await expect(page.getByTestId('sonic-compare')).toContainText('A4')
  await expect(page.getByTestId('sonic-compare-spectrum')).toBeVisible()
  const cid = ((await call('sonic.compositions', {})) as { id: number }[])[0].id
  const c0 = (await call('sonic.composition', cid)) as { revision: number; renderAssetId: number; doc: { key: { tonic: number }; tracks: { id: string; instrument: string }[] }; renderReport: { lufs: number; truePeakDb: number } }
  expect(c0.doc.key.tonic).toBe(9) // A, from the beep
  expect(c0.doc.tracks.some((t) => t.instrument === 'source')).toBe(true) // the beep plays in the piece
  expect(c0.renderReport.lufs).toBeGreaterThan(-15.5)
  expect(c0.renderReport.truePeakDb).toBeLessThanOrEqual(-0.9)

  // 4. Multitrack: mute, piano-roll edit, undo/redo, re-render, loop a section.
  await page.getByTestId('sonic-open-multitrack').click()
  await expect(page.getByTestId('sonic-timeline')).toBeVisible()
  await expect(page.getByTestId('sonic-revision')).toHaveText('revision 1/1')
  await page.getByTestId('sonic-lane-t1').click()
  await page.getByTestId('sonic-mute').click()
  await expect(page.getByTestId('sonic-revision')).toHaveText('revision 2/2')
  await page.getByTestId('sonic-undo').click()
  await expect(page.getByTestId('sonic-revision')).toHaveText('revision 1/2')
  await page.getByTestId('sonic-redo').click()
  await expect(page.getByTestId('sonic-revision')).toHaveText('revision 2/2')
  const notesBefore = ((await call('sonic.composition', cid)) as { doc: { tracks: { notes: unknown[] }[] } }).doc.tracks[0].notes.length
  const roll = page.getByTestId('sonic-pianoroll').locator('svg').first()
  await roll.dblclick({ position: { x: 30, y: 30 } })
  await expect(page.getByTestId('sonic-revision')).toHaveText('revision 3/3')
  expect(((await call('sonic.composition', cid)) as { doc: { tracks: { notes: unknown[] }[] } }).doc.tracks[0].notes.length).toBe(notesBefore + 1)
  await page.getByTestId('sonic-render').click()
  await expect.poll(async () => ((await call('sonic.composition', cid)) as { renderRevision: number }).renderRevision, { timeout: 90_000 }).toBe(3)
  await page.getByTestId('sonic-timeline').getByRole('button', { name: 'Theme' }).first().click()
  await page.getByTestId('sonic-loop').click()
  await expect.poll(async () => ((await call('sonic.jobs', {})) as { kind: string; status: string }[]).some((j) => j.kind === 'preview' && j.status === 'completed'), { timeout: 60_000 }).toBe(true)

  // 5. Export (WAV through the export menu; MIDI and stems through the API).
  await page.getByTestId('sonic-export').first().click()
  await page.getByTestId('sonic-export-wav').click()
  await expect.poll(() => readdirSync(exportDir).filter((f) => f.endsWith('.wav')).length, { timeout: 60_000 }).toBe(1)
  expect(statSync(join(exportDir, readdirSync(exportDir).find((f) => f.endsWith('.wav'))!)).size).toBeGreaterThan(100_000)
  const midi = (await call('sonic.export', cid, 'midi')) as { files: string[] }
  expect(existsSync(midi.files[0])).toBe(true)
  await expect(call('sonic.export', cid, 'mp3')).rejects.toThrow(/MP3/)

  // 6. Laboratory: FFT round trip on the beep, explained.
  await page.getByTestId('sonic-nav-lab').click()
  await page.getByTestId(`sonic-sound-${beep.id}`).click()
  await page.getByTestId('sonic-lab-kind').selectOption('fft-roundtrip')
  await page.getByTestId('sonic-lab-run').click()
  await expect(page.getByTestId('sonic-lab-explain')).toContainText('inverse FFT', { timeout: 30_000 })
  await expect(page.getByTestId('sonic-lab-waveform')).toBeVisible()

  // 7. Conversational retrieval, in the Library and in the knowledge graph.
  await page.getByTestId('sonic-nav-library').click()
  await page.getByTestId('sonic-find-input').fill('the cinematic composition we created last week')
  await page.getByTestId('sonic-find-go').click()
  await expect(page.getByTestId('sonic-find-results')).toContainText('composition')
  await expect(page.getByTestId('sonic-find-results')).toContainText('beep')
  await call('kg.maintain')
  await expect.poll(async () => ((await call('kg.search', 'Composition beep')) as { name: string }[]).map((n) => n.name).join(' | '), { timeout: 30_000 }).toContain('Composition:')

  // 8. Cancel a long job from the jobs bar.
  const long = (await call('sonic.compose', { projectId: beepId, params: { genre: 'orchestral', duration: 300 } })) as { jobId: number }
  await page.getByTestId(`sonic-cancel-${long.jobId}`).click({ timeout: 20_000 })
  await expect.poll(async () => ((await call('sonic.job', long.jobId)) as { status: string }).status, { timeout: 30_000 }).toBe('cancelled')

  // 9. Models: local self-test; ElevenLabs key test against the stand-in; a failed generation is contained.
  await page.getByTestId('sonic-nav-models').click()
  await page.getByTestId('sonic-test-jarvis-dsp').click()
  await expect(page.getByTestId('sonic-model-jarvis-dsp')).toContainText('440', { timeout: 20_000 })
  await expect(page.getByTestId('sonic-model-elevenlabs-sfx')).toContainText('needs key')
  await call('secrets.set', 'elevenlabs', 'el-test-key-not-real')
  await page.getByTestId('sonic-nav-overview').click()
  await page.getByTestId('sonic-nav-models').click()
  await page.getByTestId('sonic-test-elevenlabs-sfx').click()
  await expect(page.getByTestId('sonic-model-elevenlabs-sfx')).toContainText('Key accepted', { timeout: 20_000 })
  await page.getByTestId('sonic-generate-prompt').fill('distant thunder rolling over hills')
  await expect(page.getByTestId('sonic-generate-go')).toBeDisabled() // cost not confirmed yet
  await page.getByTestId('sonic-generate-confirm').check()
  await page.getByTestId('sonic-generate-go').click()
  await expect.poll(async () => ((await call('sonic.jobs', {})) as { kind: string; status: string; error: string | null }[]).find((j) => j.kind === 'generate')?.status, { timeout: 30_000 }).toBe('failed')
  expect(((await call('sonic.jobs', {})) as { kind: string; error: string }[]).find((j) => j.kind === 'generate')!.error).toMatch(/error 500/)
  expect(hits.filter((h) => h.includes('/v1/sound-generation')).every((h) => h.includes('key=set'))).toBe(true)
  expect(((await call('sonic.composition', cid)) as { renderRevision: number }).renderRevision).toBe(3) // local work unaffected

  // Nexus shows the branch.
  expect(((await call('branches.list')) as { id: string }[]).some((b) => b.id === 'sonic')).toBe(true)
  expect(errors).toEqual([])
})
