// Communications (VOICE) through the real UI, in a throwaway profile: iMessage conversations and threads
// read from a synthetic Messages database (real schema, attributedBody text), a reply confirmed and sent
// (captured — the real Messages app is never driven in test profiles), an AI call placed with Bland
// against a local stand-in (disclosure shown before confirming; status, transcript and summary after),
// emergency numbers refused, a call handed to the iPhone (not opened in test profiles), and the Bland key
// checked in Plugins.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let app: ElectronApplication
let page: Page
let server: Server
const dataDir = mkdtempSync(join(tmpdir(), 'jarvis-comms-e2e-'))
const files = mkdtempSync(join(tmpdir(), 'jarvis-comms-files-'))
const sendLog = join(files, 'sent.log')
const errors: string[] = []
const bland: { method: string; url: string; auth: string; body: Record<string, unknown> | null }[] = []
let polls = 0

/** attributedBody bytes with text after the NSString marker (the shape Messages stores). */
const body = (text: string) => {
  const t = Buffer.from(text, 'utf8')
  return Buffer.concat([Buffer.from('040b73747265616d7479706564', 'hex'), Buffer.from('NSAttributedString'), Buffer.from([0]), Buffer.from('NSString'), Buffer.from([0x01, 0x94, 0x84, 0x01, 0x2b, t.length]), t, Buffer.from([0x86])]).toString('hex')
}
const apple = (iso: string) => (Date.parse(iso) - Date.UTC(2001, 0, 1)) * 1e6

test.beforeAll(async () => {
  const db = join(files, 'chat.db')
  execFileSync('/usr/bin/sqlite3', [
    db,
    `CREATE TABLE handle (ROWID INTEGER PRIMARY KEY, id TEXT, service TEXT);
     CREATE TABLE chat (ROWID INTEGER PRIMARY KEY, guid TEXT, chat_identifier TEXT, display_name TEXT, service_name TEXT);
     CREATE TABLE message (ROWID INTEGER PRIMARY KEY, guid TEXT, text TEXT, attributedBody BLOB, handle_id INTEGER, date INTEGER, is_from_me INTEGER, is_read INTEGER, service TEXT, cache_has_attachments INTEGER DEFAULT 0, associated_message_type INTEGER DEFAULT 0);
     CREATE TABLE chat_message_join (chat_id INTEGER, message_id INTEGER, message_date INTEGER);
     CREATE TABLE chat_handle_join (chat_id INTEGER, handle_id INTEGER);
     INSERT INTO handle VALUES (1, '+14165550100', 'iMessage'), (2, 'coach@example.com', 'iMessage');
     INSERT INTO chat VALUES (1, 'iMessage;-;+14165550100', '+14165550100', '', 'iMessage'), (2, 'iMessage;+;chat777', 'chat777', 'Hockey team', 'iMessage');
     INSERT INTO chat_handle_join VALUES (1, 1), (2, 2);
     INSERT INTO message (ROWID, guid, text, attributedBody, handle_id, date, is_from_me, is_read, service) VALUES
       (1, 'g1', 'Are we still on for Friday?', NULL, 1, ${apple('2026-12-14T18:00:00Z')}, 0, 1, 'iMessage'),
       (2, 'g2', NULL, X'${body('Yes, 7:30 works')}', 0, ${apple('2026-12-14T18:05:00Z')}, 1, 1, 'iMessage'),
       (3, 'g3', 'Practice moved to 6', NULL, 2, ${apple('2026-12-14T19:00:00Z')}, 0, 0, 'iMessage');
     INSERT INTO chat_message_join VALUES (1, 1, 0), (1, 2, 0), (2, 3, 0);`
  ])
  // A stand-in for Bland's documented endpoints.
  server = createServer((req, res) => {
    let raw = ''
    req.on('data', (c) => (raw += c))
    req.on('end', () => {
      bland.push({ method: String(req.method), url: String(req.url), auth: String(req.headers.authorization ?? ''), body: raw ? JSON.parse(raw) : null })
      const js = (o: unknown) => (res.writeHead(200, { 'content-type': 'application/json' }), res.end(JSON.stringify(o)))
      if (req.url === '/v1/me') return js({ status: 'active', billing: { current_balance: 25 }, total_calls: 1 })
      if (req.url === '/v1/calls' && req.method === 'POST') return js({ status: 'success', message: 'Call successfully queued.', call_id: 'bl-1', batch_id: null })
      if (req.url === '/v1/calls/bl-1') {
        polls++
        return js(
          polls < 2
            ? { call_id: 'bl-1', queue_status: 'started', started_at: new Date().toISOString(), completed: false }
            : { call_id: 'bl-1', status: 'completed', queue_status: 'complete', completed: true, answered_by: 'human', call_length: 1.2, price: 0.11, summary: 'Table booked for two at 7:30 pm Friday.', transcripts: [{ user: 'assistant', text: 'Hi, this is an AI assistant calling on behalf of Owen.' }, { user: 'user', text: 'Sure, 7:30 is open.' }] }
        )
      }
      res.writeHead(404)
      res.end('{}')
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') env[k] = v
  app = await electron.launch({ args: [join(import.meta.dirname, '../../out/main/index.js')], env: { ...env, JARVIS_USER_DATA: dataDir, JARVIS_NO_MIC: '1', JARVIS_TEST_NO_LOGIN: '1', JARVIS_BLAND_URL: base, JARVIS_MESSAGES_DB: db, JARVIS_TEST_SEND_LOG: sendLog } })
  for (let i = 0; i < 120 && !page; i++) {
    page = app.windows().find((p) => !/#(orb|command)\b/.test(p.url()) && p.url() !== 'about:blank') as Page
    if (!page) await new Promise((r) => setTimeout(r, 250))
  }
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('dialog', (d) => void d.accept())
  await page.setViewportSize({ width: 1500, height: 940 })
  await page.waitForSelector('text=J.A.R.V.I.S.')
  if (await page.getByText('System config').isVisible()) await page.keyboard.press('Escape')
})
test.afterAll(async () => {
  await app?.close()
  server?.close()
})
const call = (method: string, ...args: unknown[]) => page.evaluate(([m, a]) => (window as any).jarvis.call(m, ...(a as unknown[])), [method, args] as const) // eslint-disable-line @typescript-eslint/no-explicit-any

test('Communications: iMessage threads and a confirmed reply; an AI call with disclosure, transcript and summary; iPhone hand-off; safety refusals', async () => {
  test.setTimeout(150_000)
  // From VOICE → iMessage.
  await page.getByTestId('system-voice').click()
  await page.getByTestId('module-voice-imessage').click()
  await expect(page.getByTestId('comms-centre')).toBeVisible()
  // Messages is never read until the user turns reading on.
  await expect(page.getByTestId('comms-access')).toContainText('iMessage reading is off')
  await page.getByTestId('comms-enable-messages').click()
  const convs = page.getByTestId('comms-conversations')
  await expect(convs).toContainText('Hockey team')
  await expect(convs).toContainText('+14165550100')
  await page.getByTestId('comms-conv-1').click()
  const thread = page.getByTestId('comms-thread')
  await expect(thread).toContainText('Are we still on for Friday?')
  await expect(thread).toContainText('Yes, 7:30 works') // decoded from attributedBody
  await page.getByTestId('comms-text').fill('See you at 7:30!')
  await page.getByTestId('comms-send').click()
  await expect(page.getByTestId('comms-confirm-send')).toContainText('Send this iMessage to +14165550100?')
  expect(existsSync(sendLog)).toBe(false) // nothing sent before confirming
  await page.getByTestId('comms-send-confirm').click()
  await expect.poll(() => (existsSync(sendLog) ? readFileSync(sendLog, 'utf8') : ''), { timeout: 10_000 }).toContain('See you at 7:30!')
  expect(JSON.parse(readFileSync(sendLog, 'utf8').trim()).args).toEqual(['iMessage;-;+14165550100', 'See you at 7:30!', 'chat'])

  // Calls: no key → the call button stays disabled; with a key, the disclosure is shown before confirming.
  await page.getByTestId('comms-tab-calls').click()
  await page.getByTestId('comms-call-to').fill('+1 416 555 0123')
  await page.getByTestId('comms-call-task').fill('Book a table for two at 7:30 pm Friday under the name Owen.')
  await expect(page.getByTestId('comms-call-go')).toBeDisabled()
  await call('secrets.set', 'bland', 'bl-test-key-not-real')
  await call('comms.setSettings', { ownerName: 'Owen' })
  await page.getByTestId('comms-tab-setup').click()
  await page.getByTestId('comms-tab-calls').click()
  await page.getByTestId('comms-call-to').fill('+1 416 555 0123')
  await page.getByTestId('comms-call-task').fill('Book a table for two at 7:30 pm Friday under the name Owen.')
  await page.getByTestId('comms-call-go').click()
  const confirm = page.getByTestId('comms-call-confirm')
  await expect(confirm).toContainText('Hi, this is an AI assistant calling on behalf of Owen.')
  expect(bland.filter((b) => b.url === '/v1/calls')).toHaveLength(0) // nothing dialled before confirming
  await page.getByTestId('comms-call-confirm-go').click()
  await expect.poll(() => bland.filter((b) => b.url === '/v1/calls').length, { timeout: 10_000 }).toBe(1)
  const req = bland.find((b) => b.url === '/v1/calls')!
  expect(req.auth).toBe('Bearer bl-test-key-not-real')
  expect(req.body).toMatchObject({ phone_number: '+14165550123', wait_for_greeting: true })
  expect(String(req.body!.first_sentence)).toContain('AI assistant')
  const detail = page.getByTestId('comms-call-detail')
  await expect(detail).toContainText('+14165550123')
  await detail.getByRole('button', { name: /Refresh/ }).click()
  await detail.getByRole('button', { name: /Refresh/ }).click()
  await expect(page.getByTestId('comms-call-summary')).toContainText('Table booked for two at 7:30 pm Friday.', { timeout: 30_000 })
  await expect(page.getByTestId('comms-call-transcript')).toContainText('Sure, 7:30 is open.')
  await expect(detail).toContainText('$0.11')

  // Safety: emergency numbers are refused; only one AI call at a time is enforced server-side.
  await expect(call('comms.placeCall', { to: '911', task: 'This should never be dialled at all.', confirmed: true })).rejects.toThrow(/Emergency|country code/)
  await expect(call('comms.placeCall', { to: '+1 988', task: 'This should never be dialled at all.', confirmed: true })).rejects.toThrow()
  await expect(call('comms.placeCall', { to: '+14165550123', task: 'Missing the confirmation flag.' })).rejects.toThrow()

  // A call from the user's iPhone (not opened in test profiles; recorded as handed off).
  await page.getByTestId('comms-call-to').fill('416 555 0199')
  await page.getByTestId('comms-iphone').click()
  await expect(page.getByTestId('comms-calls')).toContainText('handed-off')

  // The Bland key is checked by Plugins with a real round trip to the (stand-in) API.
  expect(((await call('plugins.test', 'bland')) as { lastTest: { ok: boolean; detail: string } }).lastTest).toMatchObject({ ok: true, detail: expect.stringContaining('Bland key works') })
  expect(bland.some((b) => b.url === '/v1/me')).toBe(true)
  writeFileSync(join(files, 'done'), '1')
  expect(errors).toEqual([])
})
