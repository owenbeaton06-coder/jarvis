// Contacts Intelligence through the real UI, in a throwaway profile: open from the Feature Hub, create
// with a photo, edit, search/filter/sort, log interactions, import a vCard, export, ask, delete with
// confirmation — then quit and relaunch JARVIS on the same profile and find everything still there.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'

let app: ElectronApplication
let page: Page
const errors: string[] = []
const dataDir = mkdtempSync(join(tmpdir(), 'jarvis-contacts-e2e-'))
const files = mkdtempSync(join(tmpdir(), 'jarvis-contacts-files-'))
const call = (method: string, ...args: unknown[]) => page.evaluate(([m, a]) => (window as any).jarvis.call(m, ...(a as unknown[])), [method, args] as const) // eslint-disable-line @typescript-eslint/no-explicit-any
test.describe.configure({ mode: 'serial' })

async function launch() {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') env[k] = v
  app = await electron.launch({ args: [join(import.meta.dirname, '../../out/main/index.js')], env: { ...env, JARVIS_USER_DATA: dataDir, JARVIS_NO_MIC: '1', JARVIS_TEST_NO_LOGIN: '1' } })
  page = undefined as unknown as Page
  for (let i = 0; i < 120 && !page; i++) {
    page = app.windows().find((p) => !/#(orb|command)\b/.test(p.url()) && p.url() !== 'about:blank') as Page
    if (!page) await new Promise((r) => setTimeout(r, 250))
  }
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('dialog', (d) => void d.accept())
  await page.setViewportSize({ width: 1600, height: 1000 })
  await page.waitForSelector('text=J.A.R.V.I.S.')
  if (await page.getByText('System config').isVisible()) await page.keyboard.press('Escape')
}
const openContacts = async () => {
  await page.getByTestId('all-features').click()
  await page.getByTestId('feature-contacts').first().click()
  await expect(page.getByTestId('contacts')).toBeVisible()
}

/** A tiny valid PNG (solid colour) for the photo upload. */
function png(path: string) {
  const crc = (b: Buffer) => {
    let c = ~0
    for (const x of b) {
      c ^= x
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1))
    }
    return ~c >>> 0
  }
  const chunk = (type: string, data: Buffer) => {
    const t = Buffer.concat([Buffer.from(type), data])
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length)
    const c = Buffer.alloc(4)
    c.writeUInt32BE(crc(t))
    return Buffer.concat([len, t, c])
  }
  const w = 40
  const raw = Buffer.alloc((w * 3 + 1) * w)
  for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) raw.set([30, 140, 255], y * (w * 3 + 1) + 1 + x * 3)
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(w, 4)
  ihdr.set([8, 2, 0, 0, 0], 8)
  writeFileSync(path, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]))
}

test.beforeAll(launch)
test.afterAll(async () => {
  await app?.close()
})

const soon = (d: number) => {
  const x = new Date(Date.now() + d * 86_400_000)
  return `1990-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`
}

test('create a contact with photo, birthday, phone and tags; it appears on the dashboard', async () => {
  await openContacts()
  await expect(page.getByTestId('contacts-total')).toContainText('0')
  await page.getByTestId('contact-new').click()
  const f = page.getByTestId('contact-form')
  await f.getByTestId('contact-field-name').fill('Lena Park')
  await f.getByTestId('contact-field-category').selectOption('Investors')
  await f.getByTestId('contact-field-company').fill('North VC')
  await f.getByTestId('contact-field-birthday').fill(soon(3))
  await f.getByTestId('contact-phone-add').click()
  await f.getByTestId('contact-phone-0').fill('+1 416 555 0100')
  await f.getByTestId('contact-email-add').click()
  await f.getByTestId('contact-email-0').fill('lena@north.vc')
  await f.getByTestId('contact-field-tags').fill('seed, climate')
  await f.getByTestId('contact-field-notes').fill('Met at the Toronto demo day. Her assistant is kim@north.vc.')
  png(join(files, 'lena.png'))
  await f.getByTestId('contact-photo-input').setInputFiles(join(files, 'lena.png'))
  await expect(f.locator('img')).toBeVisible()
  await f.getByTestId('contact-save').click()
  const p = page.getByTestId('contact-profile')
  await expect(p.getByTestId('contact-name')).toContainText('Lena Park')
  await expect(p).toContainText('#seed')
  await expect(p.getByTestId('contact-dates')).toContainText('in 3 days')
  await expect(p.locator('img').first()).toBeVisible()
  await page.getByTestId('contacts-back').click()
  await expect(page.getByTestId('contacts-total')).toContainText('1')
  await expect(page.getByTestId('contacts-upcoming')).toContainText('Lena Park')
  await expect(page.getByTestId('contacts-reminders')).toContainText('birthday is in 3 days')
})

test('edit, log interactions, extract details from notes, summarise', async () => {
  await page.getByTestId('contacts-list').getByText('Lena Park').click()
  await page.getByTestId('contact-edit').click()
  // Cancel discards; it must not submit the form.
  await page.getByTestId('contact-field-company').fill('Wrong Corp')
  await page.getByTestId('contact-form').getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByTestId('contact-profile')).toContainText('North VC')
  await page.getByTestId('contact-edit').click()
  await page.getByTestId('contact-field-company').fill('North Ventures')
  await page.getByTestId('contact-save').click()
  const p = page.getByTestId('contact-profile')
  await expect(p).toContainText('North Ventures')
  await p.getByTestId('log-kind').selectOption('meeting')
  await p.getByTestId('log-date').fill('2026-11-02')
  await p.getByTestId('log-summary').fill('Coffee about the seed round')
  await p.getByTestId('log-add').click()
  await p.getByTestId('log-kind').selectOption('call')
  await p.getByTestId('log-date').fill('2026-12-01')
  await p.getByTestId('log-summary').fill('Follow-up call')
  await p.getByTestId('log-add').click()
  await expect(p.getByTestId('interaction')).toHaveCount(2)
  await expect(p.getByTestId('interaction').first()).toContainText('Follow-up call') // newest first
  await p.getByTestId('contact-extract').click()
  await expect(p.getByTestId('contact-extraction')).toContainText('kim@north.vc')
  await p.getByTestId('contact-extraction').getByRole('button', { name: 'Add to profile' }).first().click()
  await expect(p).toContainText('kim@north.vc', { timeout: 10000 })
  await p.getByTestId('contact-summarize').click()
  await expect(p.getByTestId('contact-summary')).toContainText('Lena Park — Investors')
  await page.screenshot({ path: 'test-results/contacts-profile.png', fullPage: true })
})

test('import a vCard (duplicates flagged), search, filter, sort, ask', async () => {
  const vcf = join(files, 'contacts.vcf')
  writeFileSync(vcf, ['BEGIN:VCARD', 'VERSION:3.0', 'FN:Lena Park', 'EMAIL:lena@north.vc', 'END:VCARD', 'BEGIN:VCARD', 'VERSION:3.0', 'FN:Coach Dan Miller', 'TEL;TYPE=CELL:+1 905 555 0111', 'CATEGORIES:Coaches,goalie', `BDAY:${soon(40)}`, 'END:VCARD', 'BEGIN:VCARD', 'VERSION:3.0', 'FN:Mia Park', 'CATEGORIES:Family', 'END:VCARD'].join('\r\n'))
  await page.getByTestId('contacts-import').click()
  await page.getByTestId('contacts-import-file').setInputFiles(vcf)
  await expect(page.getByTestId('import-row')).toHaveCount(3)
  await expect(page.getByTestId('contacts-import-panel')).toContainText('matches Lena Park')
  await page.getByTestId('contacts-import-commit').click()
  await expect(page.getByTestId('contacts-total')).toContainText('3')
  await page.getByTestId('contacts-search').fill('park')
  await expect(page.getByTestId('contacts-list').getByRole('button')).toHaveCount(2)
  await page.getByTestId('contacts-filter-category').selectOption('Family')
  await expect(page.getByTestId('contacts-list').getByRole('button')).toHaveCount(1)
  await page.getByRole('button', { name: 'Clear filters' }).click()
  await page.getByTestId('contacts-sort').selectOption('birthday')
  await expect(page.getByTestId('contacts-list').getByRole('button').first()).toContainText('Lena Park')
  await page.getByTestId('contacts-ask').click()
  await page.getByTestId('contacts-question').fill('Whose birthday is coming up?')
  await page.getByTestId('contacts-ask-run').click()
  await expect(page.getByTestId('contacts-answer')).toContainText('Lena Park: Birthday')
})

test('export, then delete with confirmation', async () => {
  await page.getByTestId('contacts-back').click()
  // The Export menu hands this file to the system Save dialog (not opened here, to keep the test off-screen).
  const out = (await call('contacts.export', 'vcf')) as { filename: string; text: string; count: number }
  expect(out).toMatchObject({ count: 3 })
  expect(out.filename).toMatch(/\.vcf$/)
  expect(out.text).toContain('FN:Coach Dan Miller')
  await page.getByTestId('contacts-list').getByText('Mia Park').click()
  await page.getByTestId('contact-delete').click() // the confirmation dialog is accepted
  await expect(page.getByTestId('contacts-total')).toContainText('2')
})

test('everything is still there after quitting and relaunching JARVIS', async () => {
  await app.close()
  await launch()
  await openContacts()
  await expect(page.getByTestId('contacts-total')).toContainText('2')
  await page.getByTestId('contacts-list').getByText('Lena Park').click()
  const p = page.getByTestId('contact-profile')
  await expect(p).toContainText('North Ventures')
  await expect(p.getByTestId('interaction')).toHaveCount(2)
  await expect(p).toContainText('kim@north.vc')
  await expect(p.locator('img').first()).toBeVisible()
  expect(((await call('contacts.list', { q: 'coach' })) as { tags: string[]; category: string }[])[0]).toMatchObject({ category: 'Coaches', tags: ['goalie'] })
  expect(errors).toEqual([])
})
