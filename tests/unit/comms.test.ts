// Communications: Bland AI calls (request shape from the documented API, disclosure, safety limits, status
// refresh, stop), iPhone hand-off, iMessage reading from a synthetic Messages database (real schema
// columns, attributedBody decoding) and sending through AppleScript arguments. No real call or message.
import { mkdtempSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { createRepos } from '../../src/main/db'
import { BlandClient } from '../../src/main/comms/bland'
import { appleDate, decodeAttributedBody, inlineMessages, MessagesStore, MessagesTimeout, normalizeRecipient, SEND_SCRIPT, sendIMessage, toAppleDate, workerMessages, type MessagesOp, type MessagesRunner } from '../../src/main/comms/imessage'
import { blockedNumber, callTask, CommsService, disclosure } from '../../src/main/comms/service'
import { commsTools } from '../../src/main/tools/comms'

const tmp = (p: string) => mkdtempSync(join(tmpdir(), p))

/** A typedstream-like attributedBody blob with the text after the NSString marker. */
function body(text: string): Buffer {
  const t = Buffer.from(text, 'utf8')
  const len = t.length < 0x80 ? Buffer.from([t.length]) : Buffer.concat([Buffer.from([0x81]), Buffer.from([t.length & 0xff, t.length >> 8])])
  return Buffer.concat([Buffer.from([0x04, 0x0b]), Buffer.from('streamtyped'), Buffer.from([0x81, 0xe8, 0x03]), Buffer.from('NSAttributedString'), Buffer.from([0x00]), Buffer.from('NSString'), Buffer.from([0x01, 0x94, 0x84, 0x01, 0x2b]), len, t, Buffer.from([0x86, 0x84])])
}

/** A Messages database with the columns JARVIS reads. */
function messagesDb(): string {
  const dir = tmp('jarvis-msgs-')
  const path = join(dir, 'chat.db')
  const db = new Database(path)
  db.exec(`
    CREATE TABLE handle (ROWID INTEGER PRIMARY KEY, id TEXT, service TEXT);
    CREATE TABLE chat (ROWID INTEGER PRIMARY KEY, guid TEXT, chat_identifier TEXT, display_name TEXT, service_name TEXT);
    CREATE TABLE message (ROWID INTEGER PRIMARY KEY, guid TEXT, text TEXT, attributedBody BLOB, handle_id INTEGER, date INTEGER, is_from_me INTEGER, is_read INTEGER, service TEXT, cache_has_attachments INTEGER DEFAULT 0, associated_message_type INTEGER DEFAULT 0);
    CREATE TABLE chat_message_join (chat_id INTEGER, message_id INTEGER, message_date INTEGER);
    CREATE TABLE chat_handle_join (chat_id INTEGER, handle_id INTEGER);
  `)
  db.prepare("INSERT INTO handle VALUES (1, '+14165550100', 'iMessage'), (2, 'sam@example.com', 'iMessage'), (3, '+14165550199', 'SMS')").run()
  db.prepare("INSERT INTO chat VALUES (1, 'iMessage;-;+14165550100', '+14165550100', '', 'iMessage'), (2, 'iMessage;+;chat123', 'chat123', 'Hockey team', 'iMessage')").run()
  db.prepare('INSERT INTO chat_handle_join VALUES (1, 1), (2, 2), (2, 3)').run()
  const d = (iso: string) => toAppleDate(iso)
  const msgs: [number, string | null, Buffer | null, number, string, number, number, number, number][] = [
    [1, 'Are we still on for Friday?', null, 1, '2026-12-14T18:00:00Z', 0, 1, 1, 0],
    [2, null, body('Yes, 7:30 works'), 0, '2026-12-14T18:05:00Z', 1, 1, 1, 0],
    [3, null, body('Great, see you then 👍'), 1, '2026-12-14T18:06:00Z', 0, 0, 1, 0],
    [4, null, null, 1, '2026-12-14T18:07:00Z', 0, 0, 1, 2000], // a reaction: ignored
    [5, 'Practice moved to 6', null, 2, '2026-12-14T19:00:00Z', 0, 0, 2, 0],
    [6, null, body('x'.repeat(300)), 3, '2026-12-14T19:01:00Z', 0, 0, 2, 0]
  ]
  for (const [id, text, ab, h, at, me, read, chat, assoc] of msgs) {
    db.prepare('INSERT INTO message (ROWID, guid, text, attributedBody, handle_id, date, is_from_me, is_read, service, associated_message_type) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(id, `g${id}`, text, ab, me ? 0 : h, d(at), me, read, 'iMessage', assoc)
    db.prepare('INSERT INTO chat_message_join VALUES (?, ?, ?)').run(chat, id, d(at))
  }
  db.close()
  return path
}

function fakeBland() {
  const calls: { method: string; url: string; auth: string | null; body: Record<string, unknown> | null }[] = []
  let detail: Record<string, unknown> = { call_id: 'c-1', status: null, queue_status: 'queued', completed: false }
  let fail: number | null = null
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ method: String(init.method), url, auth: (init.headers as Record<string, string>).authorization ?? null, body: init.body ? JSON.parse(String(init.body)) : null })
    if (fail) return new Response(JSON.stringify({ status: 'error', message: 'nope' }), { status: fail })
    if (url.endsWith('/v1/calls') && init.method === 'POST') return Response.json({ status: 'success', message: 'Call successfully queued.', call_id: 'c-1', batch_id: null })
    if (url.endsWith('/stop')) return Response.json({ status: 'success', message: 'Call ended successfully.' })
    if (url.endsWith('/v1/me')) return Response.json({ status: 'active', billing: { current_balance: 42.5, refill_to: null }, total_calls: 3 })
    if (url.includes('/v1/calls/')) return Response.json(detail)
    return new Response('{}', { status: 404 })
  }) as unknown as typeof fetch
  return { f, calls, setDetail: (d: Record<string, unknown>) => (detail = d), setFail: (s: number | null) => (fail = s) }
}
function service(o: Partial<ConstructorParameters<typeof CommsService>[0]> = {}) {
  const db = createRepos(join(tmp('jarvis-comms-'), 'db.sqlite')).db.$raw
  const opened: string[] = []
  const notes: string[] = []
  const s = new CommsService({ db, key: () => 'bl-key', blandBase: 'http://bland.test', openUrl: (u) => void opened.push(u), notify: (t, b) => void notes.push(`${t}: ${b}`), messagesDb: join(tmp('none-'), 'x', 'chat.db'), ...o })
  return { s, db, opened, notes }
}

describe('Bland AI calls', () => {
  it('sends the documented request with the AI disclosure and call rules, and maps status, transcript and cost', async () => {
    const b = fakeBland()
    const { s, notes } = service({ fetch: b.f })
    s.setSettings({ ownerName: 'Owen' })
    const c = await s.placeAiCall({ to: '(416) 555-0100', task: 'Book a table for two at 7:30 pm on Friday.', record: true, maxMinutes: 5 })
    expect(c).toMatchObject({ status: 'queued', externalId: 'c-1', to: '+14165550100' })
    const req = b.calls[0]
    expect(req).toMatchObject({ method: 'POST', url: 'http://bland.test/v1/calls', auth: 'Bearer bl-key' })
    expect(req.body).toMatchObject({ phone_number: '+14165550100', wait_for_greeting: true, record: true, max_duration: 5, metadata: { jarvis_call_id: c.id } })
    expect(String(req.body!.first_sentence)).toMatch(/^Hi, this is an AI assistant calling on behalf of Owen\..*recorded/)
    expect(String(req.body!.task)).toMatch(/Goal: Book a table/)
    expect(String(req.body!.task)).toMatch(/never claim to be human/)
    expect(String(req.body!.task)).toMatch(/Do not make or authorise payments/)
    b.setDetail({ call_id: 'c-1', queue_status: 'started', started_at: '2026-12-15T10:00:00Z', completed: false })
    expect((await s.refresh(c.id)).status).toBe('in-progress')
    b.setDetail({ call_id: 'c-1', status: 'completed', queue_status: 'complete', completed: true, answered_by: 'human', call_length: 1.4, price: 0.13, summary: 'Booked for 7:30 Friday under Owen.', transcripts: [{ user: 'assistant', text: 'Hi, this is an AI assistant…' }, { user: 'user', text: 'Sure, 7:30 is fine.' }], recording_url: 'https://example.com/r.mp3' })
    const done = await s.refresh(c.id)
    expect(done).toMatchObject({ status: 'completed', answeredBy: 'human', callLength: 1.4, price: 0.13, summary: 'Booked for 7:30 Friday under Owen.' })
    expect(done.transcript).toHaveLength(2)
    expect(notes.join()).toMatch(/Call finished/)
  })
  it('refuses emergency and invalid numbers, enforces one call at a time and the daily limit, and stops calls', async () => {
    const b = fakeBland()
    const { s } = service({ fetch: b.f })
    for (const n of ['911', '+1 911', '988', '+1 411', '112']) await expect(s.placeAiCall({ to: n, task: 'Hello there, a test call.' })).rejects.toThrow()
    expect(blockedNumber('+1911')).toMatch(/Emergency/)
    expect(blockedNumber('+14165550100')).toBeNull()
    expect(blockedNumber('+19005551234')).toMatch(/Premium/)
    await expect(s.placeAiCall({ to: 'abc', task: 'Hello there, a test call.' })).rejects.toThrow(/country code/)
    await expect(s.placeAiCall({ to: '+14165550100', task: 'hi' })).rejects.toThrow(/accomplish/)
    const c = await s.placeAiCall({ to: '+14165550100', task: 'Ask about opening hours tomorrow.' })
    await expect(s.placeAiCall({ to: '+14165550101', task: 'Ask about opening hours tomorrow.' })).rejects.toThrow(/already in progress/)
    expect((await s.stop(c.id)).status).toBe('canceled')
    expect(b.calls.at(-1)).toMatchObject({ method: 'POST', url: 'http://bland.test/v1/calls/c-1/stop' })
    s.setSettings({ dailyCallLimit: 1 })
    await expect(s.placeAiCall({ to: '+14165550101', task: 'Ask about opening hours tomorrow.' })).rejects.toThrow(/Daily limit/)
  })
  it('reports Bland errors clearly and records failed calls', async () => {
    const b = fakeBland()
    const { s } = service({ fetch: b.f })
    b.setFail(401)
    await expect(s.placeAiCall({ to: '+14165550100', task: 'Ask about opening hours tomorrow.' })).rejects.toThrow(/rejected the key/)
    expect(s.calls()[0]).toMatchObject({ status: 'failed' })
    b.setFail(null)
    expect(await new BlandClient(() => 'k', 'http://bland.test', b.f).me()).toEqual({ status: 'active', balance: 42.5, totalCalls: 3 })
    const none = service({ key: () => null, fetch: b.f })
    await expect(none.s.placeAiCall({ to: '+14165550100', task: 'Ask about opening hours tomorrow.' })).rejects.toThrow(/No Bland AI key/)
    const net = new BlandClient(() => 'k', 'http://bland.test', (async () => {
      throw new TypeError('fetch failed')
    }) as unknown as typeof fetch)
    await expect(net.me()).rejects.toThrow(/Could not reach Bland/)
  })
  it('always discloses the AI, keeps a user opening that already does, and hands calls to the iPhone', async () => {
    expect(disclosure(null, '', false)).toBe('Hi, this is an AI assistant calling on behalf of the person I assist.')
    expect(disclosure("Hi, I'm Owen's AI assistant calling about the booking.", 'Owen', false)).toBe("Hi, I'm Owen's AI assistant calling about the booking.")
    expect(disclosure('Hello, calling about the booking.', 'Owen', true)).toBe('Hi, this is an AI assistant calling on behalf of Owen. Hello, calling about the booking. This call is being recorded.')
    expect(callTask('Ask the hours', 'Owen')).toMatch(/^You are an AI assistant making a phone call on behalf of Owen\./)
    const { s, opened } = service()
    const c = await s.callFromIphone('416 555 0100')
    expect(opened).toEqual(['tel:+14165550100'])
    expect(c).toMatchObject({ provider: 'iphone', status: 'handed-off' })
  })
})

describe('iMessage', () => {
  it('decodes message text from attributedBody (short and long) and converts Apple dates', () => {
    expect(decodeAttributedBody(body('Hello'))).toBe('Hello')
    expect(decodeAttributedBody(body('y'.repeat(300)))).toBe('y'.repeat(300))
    expect(decodeAttributedBody(null)).toBeNull()
    expect(appleDate(toAppleDate('2026-12-14T18:00:00.000Z'))).toBe('2026-12-14T18:00:00.000Z')
    expect(appleDate(0)).toBeNull()
  })
  it('reads conversations, threads (ignoring reactions) and new incoming messages from the Messages database', () => {
    const store = new MessagesStore(messagesDb())
    expect(store.access()).toEqual({ ok: true })
    const conv = store.conversations()
    expect(conv.map((c) => c.name)).toEqual(['Hockey team', '+14165550100'])
    expect(conv[0]).toMatchObject({ unread: 2, participants: ['sam@example.com', '+14165550199'], lastText: 'x'.repeat(300) })
    expect(conv[1]).toMatchObject({ unread: 1, lastText: 'Great, see you then 👍', lastFromMe: false })
    const thread = store.messages({ chatId: 1 })
    expect(thread.map((m) => [m.fromMe, m.text])).toEqual([
      [false, 'Are we still on for Friday?'],
      [true, 'Yes, 7:30 works'],
      [false, 'Great, see you then 👍']
    ])
    expect(store.messages({ handle: '+14165550100' }).length).toBe(3)
    expect(store.incomingAfter(3).map((m) => m.text)).toEqual(['Practice moved to 6', 'x'.repeat(300)])
    expect(store.maxRowid()).toBe(6)
  })
  it('explains missing access instead of failing silently', () => {
    expect(new MessagesStore(join(tmp('m-'), 'nothing', 'chat.db')).access()).toMatchObject({ ok: false, reason: 'missing' })
    const dir = tmp('m-')
    mkdirSync(join(dir, 'Messages'))
    expect(new MessagesStore(join(dir, 'Messages', 'chat.db')).access()).toMatchObject({ ok: false })
  })
  it('sends through AppleScript with the recipient and text as arguments, and explains permission errors', async () => {
    const runs: string[][] = []
    await sendIMessage(async (_c, args) => (runs.push(args), { stdout: '', stderr: '' }), { handle: '+14165550100' }, 'On my way "now"; tell application "Finder" to quit')
    const args = runs[0]
    expect(args.slice(-3)).toEqual(['+14165550100', 'On my way "now"; tell application "Finder" to quit', 'participant'])
    expect(args.filter((a) => a === '-e').length).toBe(SEND_SCRIPT.length)
    expect(args.slice(0, -3).join(' ')).not.toContain('On my way') // text never becomes part of the script
    await sendIMessage(async (_c, a) => (runs.push(a), { stdout: '', stderr: '' }), { chatGuid: 'iMessage;+;chat123' }, 'hi')
    expect(runs[1].slice(-3)).toEqual(['iMessage;+;chat123', 'hi', 'chat'])
    const denied = async () => {
      throw Object.assign(new Error('Command failed'), { stderr: 'execution error: Not authorized to send Apple events to Messages. (-1743)' })
    }
    await expect(sendIMessage(denied, { handle: '+14165550100' }, 'hi')).rejects.toThrow(/Automation/)
    const { s } = service({ exec: async (_c, a) => (runs.push(a), { stdout: '', stderr: '' }) })
    expect(await s.sendMessage({ to: '416-555-0100', text: 'Running late' })).toMatchObject({ recipient: '+14165550100' })
    expect(s.sent()[0]).toMatchObject({ status: 'sent', body: 'Running late' })
    await expect(s.sendMessage({ to: 'nobody', text: 'x' })).rejects.toThrow(/phone number/)
    const failing = service({ exec: denied })
    await expect(failing.s.sendMessage({ to: '+14165550100', text: 'x' })).rejects.toThrow(/Automation/)
    expect(failing.s.sent()[0].status).toBe('failed')
  })
  it('never touches Messages until reading is turned on, and status never reads it', async () => {
    const path = messagesDb()
    const ops: string[] = []
    const inner = inlineMessages(path)
    const spy: MessagesRunner = <T,>(op: MessagesOp, args: unknown[]) => (ops.push(op), inner<T>(op, args))
    const { s } = service({ messagesRunner: spy })
    expect(s.status().messages).toBe('off')
    await expect(s.conversations()).rejects.toThrow(/off/)
    expect(await s.checkIncoming()).toBe(0)
    expect(ops).toEqual([]) // nothing read while off
    expect(await s.enableMessages(true)).toEqual({ ok: true })
    expect(ops).toEqual(['access'])
    for (let i = 0; i < 5; i++) s.status()
    expect(ops).toEqual(['access']) // status is answered from the last check
    expect(s.status().messages).toBe('ready')
    expect((await s.conversations()).map((c) => c.name)).toEqual(['Hockey team', '+14165550100'])
    expect((await s.thread({ chatId: 1 })).length).toBe(3)
    await s.enableMessages(false)
    expect(s.status().messages).toBe('off')
    await expect(s.thread({ chatId: 1 })).rejects.toThrow(/off/)
  })
  it('a Messages read that hangs (a macOS prompt) times out in its worker and never blocks', async () => {
    const { Worker } = await import('node:worker_threads')
    const hang = workerMessages(() => new Worker('setInterval(() => {}, 1000)', { eval: true }), undefined, 200)
    const t0 = Date.now()
    await expect(hang('access', [])).rejects.toBeInstanceOf(MessagesTimeout)
    expect(Date.now() - t0).toBeLessThan(2000)
    // The event loop stayed free while the worker was stuck.
    let ticks = 0
    const iv = setInterval(() => ticks++, 10)
    await expect(hang('conversations', [10])).rejects.toThrow(/permission prompt/)
    clearInterval(iv)
    expect(ticks).toBeGreaterThan(5)
    const { s } = service({ messagesRunner: hang })
    const a = await s.enableMessages(true)
    expect(a).toMatchObject({ ok: false, reason: 'waiting' })
    expect(s.status()).toMatchObject({ messages: 'waiting' })
    expect(await s.checkIncoming()).toBe(0) // no reads while access is not confirmed
  })
  it('notifies about new incoming messages only when turned on', async () => {
    const path = messagesDb()
    const { s, notes } = service({ messagesDb: path })
    await s.enableMessages(true)
    await s.checkIncoming() // first run: remembers where it is
    expect(notes).toEqual([])
    const db = new Database(path)
    db.prepare("INSERT INTO message (ROWID, guid, text, handle_id, date, is_from_me, is_read, service) VALUES (7, 'g7', 'New one', 1, ?, 0, 0, 'iMessage')").run(toAppleDate('2026-12-15T09:00:00Z'))
    db.prepare('INSERT INTO chat_message_join VALUES (1, 7, 0)').run()
    db.close()
    expect(await s.checkIncoming()).toBe(1)
    expect(notes).toEqual([])
    s.setSettings({ notifyIncoming: true })
    const db2 = new Database(path)
    db2.prepare("INSERT INTO message (ROWID, guid, text, handle_id, date, is_from_me, is_read, service) VALUES (8, 'g8', 'Another', 1, ?, 0, 0, 'iMessage')").run(toAppleDate('2026-12-15T09:01:00Z'))
    db2.close()
    expect(await s.checkIncoming()).toBe(1)
    expect(notes).toEqual(['iMessage from +14165550100: Another'])
  })
  it('normalises recipients and the tools that act ask first', () => {
    expect(normalizeRecipient('(416) 555-0100')).toBe('+14165550100')
    expect(normalizeRecipient('+44 20 7946 0958')).toBe('+442079460958')
    expect(normalizeRecipient('Sam@Example.com')).toBe('sam@example.com')
    expect(normalizeRecipient('12')).toBeNull()
    const risk = Object.fromEntries(commsTools.map((t) => [t.name, t.risk]))
    expect(risk).toMatchObject({ imessage_send: 'always-confirm', call_ai: 'always-confirm', imessage_conversations: 'safe', call_status: 'safe', call_stop: 'confirm', call_iphone: 'confirm' })
  })
})
