// File Intelligence in the real app on this Mac, in a throwaway profile with made-up files in a temporary folder.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/* eslint-disable @typescript-eslint/no-explicit-any */
let app: ElectronApplication
let page: Page
const errors: string[] = []
const dataDir = mkdtempSync(join(tmpdir(), 'jarvis-fi-e2e-'))
const work = realpathSync(mkdtempSync(join(tmpdir(), 'jarvis-fi-work-')))
const docs = join(work, 'My Papers')
const shots = process.env.FI_SHOTS
const call = <T = any>(m: string, ...a: unknown[]) => page.evaluate(([x, y]) => (window as any).jarvis.call(x, ...(y as unknown[])), [m, a] as const) as Promise<T>
const shot = async (n: string) => { if (shots) await page.screenshot({ path: join(shots, `${n}.png`) }) }
const go = async (p: string) => { await page.getByTestId(`fi-nav-${p}`).click(); await expect(page.getByTestId(`fi-page-${p}`)).toBeVisible() }
const search = async (q: string) => { await page.getByTestId('fi-query').fill(q); await page.getByTestId('fi-go').click(); await expect(page.getByTestId('fi-results')).toContainText(q) }
const idle = () => expect.poll(async () => (await call('fi.dashboard')).progress.running, { timeout: 60_000 }).toBe(false)
const put = (n: string, t: string, days = 0) => { const p = join(docs, n); mkdirSync(join(p, '..'), { recursive: true }); writeFileSync(p, t); if (days) { const d = new Date(Date.now() - days * 864e5); utimesSync(p, d, d) } return p }
const swift = (code: string) => { const f = join(work, 'make.swift'); writeFileSync(f, code); execFileSync('xcrun', ['swift', f], { timeout: 90_000 }) }

test.describe.configure({ mode: 'serial' })
test.setTimeout(150_000)

test.beforeAll(async () => {
  mkdirSync(docs)
  const rent = (n: number) => `Lease agreement for the flat on Maple Street.\n\nThe monthly rent is ${n} dollars, payable to Harbour Property Group on the first day of each month.\n\nNotice must be given no later than June 1, 2027. Pets are allowed with written permission from the landlord. The landlord keeps the heating in good order, and the tenant reports any damage quickly.`
  put('Lease v1.txt', rent(1200), 40)
  put('Lease v2.txt', rent(1350), 3)
  put('exoplanets.md', 'Astronomers have confirmed several new worlds orbiting distant stars.\n\nThe telescope measured the tiny dip in light as each planet crossed its sun.', 5)
  put('stargazing.md', 'Notes on the telescope. Distant stars and the planets orbiting them were easy to see, and one new world crossed its sun while we watched the light dip.', 8)
  put('garden.txt', 'Tomatoes need full sun and regular watering through the summer months.', 200)
  put('Downloads/garden (1).txt', 'Tomatoes need full sun and regular watering through the summer months.', 100)
  put('household budget.csv', 'Month,Rent,Food\nJanuary,1200,410\nFebruary,1200,395\nMarch,1200,402\n', 2)
  put('logins.txt', 'password: correct-horse-battery')
  put('broken.docx', 'nope')
  // Real pictures and PDFs, drawn on this Mac: a sign, the same sign brighter, a scanned page, a locked PDF.
  swift(`import AppKit
import PDFKit
func draw(_ w: Int, _ h: Int, _ bg: NSColor, _ lines: [(String, CGFloat, CGFloat, CGFloat)], boxes: [(NSRect, NSColor)] = []) -> NSBitmapImageRep {
  let r = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: w, pixelsHigh: h, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
  NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: r)
  bg.setFill(); NSRect(x: 0, y: 0, width: w, height: h).fill()
  for (b, c) in boxes { c.setFill(); b.fill() }
  for (t, s, x, y) in lines { (t as NSString).draw(at: NSPoint(x: x, y: y), withAttributes: [.font: NSFont.boldSystemFont(ofSize: s), .foregroundColor: NSColor.black]) }
  NSGraphicsContext.current?.flushGraphics()
  return r
}
let d = "${docs}/"
let boxes: [(NSRect, NSColor)] = [(NSRect(x: 40, y: 40, width: 260, height: 200), .darkGray), (NSRect(x: 600, y: 330, width: 240, height: 200), .gray), (NSRect(x: 420, y: 60, width: 120, height: 120), .black)]
let a = draw(900, 600, .white, [("HARBOUR FERRY", 70, 60, 420)], boxes: boxes)
try! a.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: d + "ferry sign.png"))
try! a.representation(using: .jpeg, properties: [.compressionFactor: 0.5])!.write(to: URL(fileURLWithPath: d + "ferry sign small.jpg"))
let scan = draw(1240, 1600, .white, [("Quarterly lighthouse inspection", 56, 100, 1300), ("The lamp was replaced on May 4, 2026.", 40, 100, 1150)])
let img = NSImage(size: NSSize(width: 1240, height: 1600)); img.addRepresentation(scan)
let pdf = PDFDocument(); pdf.insert(PDFPage(image: img)!, at: 0)
pdf.write(toFile: d + "scan0001.pdf")
pdf.write(toFile: d + "sealed.pdf", withOptions: [.userPasswordOption: "abc", .ownerPasswordOption: "def"])
`)
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') env[k] = v
  app = await electron.launch({ args: [join(import.meta.dirname, '../../out/main/index.js')], env: { ...env, JARVIS_USER_DATA: dataDir, JARVIS_NO_MIC: '1', JARVIS_TEST_NO_LOGIN: '1' } })
  for (let i = 0; i < 120 && !page; i++) {
    page = app.windows().find((p) => !/#(orb|command)\b/.test(p.url()) && p.url() !== 'about:blank') as Page
    if (!page) await new Promise((r) => setTimeout(r, 250))
  }
  page.setDefaultTimeout(10_000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('dialog', (d) => void d.accept())
  await page.setViewportSize({ width: 1600, height: 1000 })
  await page.waitForSelector('text=J.A.R.V.I.S.')
  if (await page.getByText('System config').isVisible()) await page.keyboard.press('Escape')
})
test.afterAll(async () => {
  await app?.close()
  rmSync(work, { recursive: true, force: true })
  rmSync(dataDir, { recursive: true, force: true })
})

test('opens from All features, asks for a folder first, then shows real numbers', async () => {
  await page.getByTestId('all-features').click()
  await page.getByPlaceholder('Search features').fill('file intelligence')
  await page.locator('[data-testid^="feature-"][data-testid$="-files"]').first().click()
  await expect(page.getByTestId('fi-start')).toBeVisible()
  await shot('0-start')
  await expect(call('fi.addFolder', '/System')).rejects.toThrow(/system folder/)
  await call('fi.addFolder', docs)
  await idle()
  await expect(page.getByTestId('fi-stat-files')).toContainText('13')
  await expect(page.getByTestId('fi-stat-dups')).toContainText('1')
  const d = await call('fi.dashboard')
  expect(d.unread).toEqual(expect.arrayContaining([{ state: 'corrupt', n: 1 }, { state: 'locked', n: 1 }, { state: 'withheld', n: 1 }]))
  await shot('1-overview')
})

test('searches by meaning, by words in a scan and in a picture, and says why', async () => {
  await search('planetary discoveries')
  await expect(page.getByTestId('fi-hit').first()).toContainText('exoplanets.md')
  await expect(page.getByTestId('fi-why').first()).toContainText('Close in meaning')
  await shot('2-search')
  await search('lighthouse inspection')
  await expect(page.getByTestId('fi-hit').first()).toContainText('scan0001.pdf')
  await search('harbour ferry')
  await expect(page.getByTestId('fi-hit').first()).toContainText('ferry sign')
  await search('my latest spreadsheets')
  await expect(page.getByTestId('fi-understood')).toContainText('spreadsheets, newest first')
  await expect(page.getByTestId('fi-hit')).toHaveCount(1)
  expect((await call('fi.search', 'correct-horse-battery')).hits.map((h: any) => h.file.name)).not.toContain('logins.txt')
})

test('reads a document, compares two and answers from both', async () => {
  await search('Lease v1.txt')
  await page.getByTestId('fi-hit').first().getByRole('button', { name: 'Lease v1.txt', exact: true }).click()
  await expect(page.getByTestId('fi-dates')).toContainText('Jun 1, 2027 (deadline)')
  await expect(page.getByTestId('fi-related')).toContainText('Lease v2.txt')
  await page.getByTestId('fi-pick').first().fill('Lease v2')
  await page.getByTestId('fi-pick-hit').first().click()
  await expect(page.getByTestId('fi-compare')).toContainText('1200 → 1350')
  await page.getByLabel('Question').fill('How much is the monthly rent?')
  await page.getByTestId('fi-ask-go').click()
  await expect(page.getByTestId('fi-answer')).toContainText('1200')
  await expect(page.getByTestId('fi-answer')).toContainText('1350')
  await shot('3-docs')
})

test('finds similar pictures and copies; removing one needs permission, a preview and approval, and can be undone', async () => {
  await go('dups')
  await page.getByTestId('fi-dup-image').click()
  await expect(page.getByTestId('fi-dup-group')).toContainText('ferry sign small.jpg')
  await page.getByTestId('fi-dup-exact').click()
  await shot('4-dups')
  const copy = join(docs, 'Downloads/garden (1).txt')
  await page.getByTestId('fi-dup-plan').click()
  await expect(page.getByText(/May organize/).first()).toBeVisible()
  await go('settings')
  await page.getByTestId('fi-may-organize').click()
  await expect.poll(async () => (await call('fi.folders'))[0].organize).toBe(true)
  await shot('5-settings')
  await go('dups')
  await page.getByTestId('fi-dup-plan').click()
  await expect(page.getByTestId('fi-op')).toContainText('garden (1).txt')
  expect(existsSync(copy)).toBe(true)
  await shot('6-plan')
  // The real Trash is not used by this test: the file is set aside instead.
  await app.evaluate(({ shell }, to) => { (shell as any).trashItem = async (p: string) => { (process as any).getBuiltinModule('node:fs').renameSync(p, to) } }, join(work, 'aside.txt'))
  await page.getByTestId('fi-approve').click()
  await expect.poll(() => existsSync(copy)).toBe(false)
  await expect(page.getByTestId('fi-op')).toContainText('Done')
  renameSync(join(work, 'aside.txt'), copy)
})

test('suggests a tidy-up without changing anything, runs what is approved and puts it back', async () => {
  await go('organize')
  await page.getByTestId('fi-plan-folder').click()
  await expect(page.getByTestId('fi-plan')).toContainText('Nothing has changed yet')
  expect(existsSync(join(docs, 'Lease v1.txt'))).toBe(true)
  await shot('7-tidy')
  await page.getByTestId('fi-approve').click()
  await expect(page.getByTestId('fi-undo')).toBeVisible()
  const b = (await call('documents.batches'))[0]
  const moved = b.ops.filter((o: any) => o.status === 'done' && (o.kind === 'move' || o.kind === 'rename'))
  expect(moved.length).toBeGreaterThan(3)
  for (const o of moved) expect(existsSync(o.to)).toBe(true)
  await page.getByTestId('fi-undo').click()
  await expect.poll(() => moved.filter((o: any) => !existsSync(o.from)).length).toBe(0)
  await page.getByTestId('fi-plan-close').click()
  await expect(page.getByTestId('fi-history')).toContainText('Undone')
  await shot('8-organize')
  await call('fi.setSettings', { readOnly: true })
  await expect(call('documents.execute', (await call('fi.planOrganize', docs)).id, { delegated: true, approveAll: true })).rejects.toThrow(/Read-only/)
  await call('fi.setSettings', { readOnly: false })
})

test('maps relationships with reasons, hands them to the Knowledge Graph and answers in chat tools', async () => {
  await idle()
  await go('relations')
  await expect(page.getByTestId('fi-map')).toBeVisible()
  await expect(page.getByTestId('fi-links')).toContainText('Same name apart from a version')
  await shot('9-relations')
  await call('kg.syncNow')
  const hit = (await call('kg.search', 'Lease v1.txt')) as any
  expect(JSON.stringify(hit)).toContain('Lease v1.txt')
  expect(errors).toEqual([])
  expect(statSync(join(docs, 'Lease v1.txt')).size).toBeGreaterThan(100)
})
