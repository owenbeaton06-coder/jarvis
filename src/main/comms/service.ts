// VOICE → Communications: AI phone calls (Bland AI), calls handed to the user's iPhone (Continuity), and
// iMessage (read in place; sent through Messages). Every call and message needs the user's approval (the
// tools are always-confirm and the window asks); the AI caller always discloses that it is an AI; it may
// not pay, share secrets or agree to anything binding; emergency and N11 numbers are refused; one AI call
// at a time and a daily limit.
import type Database from 'better-sqlite3'
import { BlandClient, BlandError, type BlandCallDetails } from './bland'
import { inlineMessages, MessagesTimeout, normalizeRecipient, sendIMessage, type Access, type Conversation, type Exec, type Message, type MessagesRunner } from './imessage'

export interface CallRow {
  id: number
  provider: 'bland' | 'iphone'
  externalId: string | null
  to: string
  task: string
  firstSentence: string | null
  voice: string | null
  record: boolean
  maxMinutes: number | null
  status: string
  queueStatus: string | null
  answeredBy: string | null
  callLength: number | null
  price: number | null
  summary: string | null
  transcript: { user: string; text: string }[] | null
  recordingUrl: string | null
  error: string | null
  createdAt: string
  updatedAt: string
  endedAt: string | null
}
export interface CommsSettings {
  ownerName: string
  defaultVoice: string
  maxMinutes: number
  dailyCallLimit: number
  notifyIncoming: boolean
  /** iMessage reading is off until the user turns it on (JARVIS never touches Messages before that). */
  messagesEnabled: boolean
}
export interface CommsDeps {
  db: Database.Database
  key: () => string | null
  blandBase?: string
  fetch?: typeof fetch
  messagesDb?: string
  /** Where Messages reads run (a worker thread in the app, so a macOS prompt can never freeze JARVIS). */
  messagesRunner?: MessagesRunner
  exec?: Exec
  openUrl: (url: string) => Promise<void> | void
  notify?: (title: string, body: string) => void
  changed?: () => void
  now?: () => Date
  log?: (m: string, e?: unknown) => void
}

const DEFAULTS: CommsSettings = { ownerName: '', defaultVoice: '', maxMinutes: 10, dailyCallLimit: 10, notifyIncoming: false, messagesEnabled: false }
const OPEN = ['queued', 'in-progress']
const AI_WORDS = /\b(AI|A\.I\.|artificial intelligence|automated assistant|virtual assistant|AI assistant)\b/i

/** Emergency, crisis and N11 service numbers are never dialled by the AI caller. */
export function blockedNumber(e164: string): string | null {
  const d = e164.replace(/\D/g, '')
  // +1 numbers: drop the country code (also for short codes written with it, e.g. +1 911).
  const national = d.startsWith('1') && (d.length === 11 || d.length === 4) ? d.slice(1) : d
  if (/^(911|112|999|000|110|119|988|933)$/.test(national) || /^[2-9]11$/.test(national)) return 'Emergency and service numbers (911, 988, N11) are never called by the AI caller. Call them yourself.'
  if (/^1?(900|976)\d{7}$/.test(d)) return 'Premium-rate numbers are not called.'
  return null
}

/** The first sentence always discloses that the caller is an AI (and that the call is recorded, if so). */
export function disclosure(first: string | null | undefined, owner: string, record: boolean): string {
  const who = owner.trim() ? `on behalf of ${owner.trim()}` : 'on behalf of the person I assist'
  let s = (first ?? '').trim()
  if (!s || !AI_WORDS.test(s)) s = `Hi, this is an AI assistant calling ${who}.${s ? ` ${s}` : ''}`
  if (record && !/record/i.test(s)) s += ' This call is being recorded.'
  return s
}

/** The task Bland receives: the user's goal plus JARVIS's non-negotiable rules for the call. */
export function callTask(task: string, owner: string): string {
  const who = owner.trim() || 'the person you assist'
  return [
    `You are an AI assistant making a phone call on behalf of ${who}.`,
    `Goal: ${task.trim()}`,
    'Rules: Say you are an AI if asked, and never claim to be human. Be polite and brief. Do not make or authorise payments, do not share passwords, account numbers, card details or other personal data beyond what the goal requires, and do not agree to contracts, purchases or legal commitments — say the person will follow up instead. If the other person asks not to be called or to end the call, apologise and end it. If you reach voicemail, leave a short message stating who you are calling for and the reason.'
  ].join('\n')
}

export class CommsService {
  readonly bland: BlandClient
  private run: MessagesRunner
  /** The last real access check (status never touches Messages itself). */
  private access: Access | null = null
  private checking = false
  constructor(private d: CommsDeps) {
    this.bland = new BlandClient(d.key, d.blandBase, d.fetch)
    this.run = d.messagesRunner ?? inlineMessages(d.messagesDb)
  }
  private iso() {
    return (this.d.now?.() ?? new Date()).toISOString()
  }

  // ---------------------------------------------------------------- settings
  settings(): CommsSettings {
    const rows = this.d.db.prepare('SELECT key, value FROM comm_settings').all() as { key: string; value: string }[]
    const o: Record<string, unknown> = { ...DEFAULTS }
    for (const r of rows) {
      try {
        o[r.key] = JSON.parse(r.value)
      } catch {
        /* ignore */
      }
    }
    return o as unknown as CommsSettings
  }
  setSettings(p: Partial<CommsSettings>): CommsSettings {
    const up = this.d.db.prepare('INSERT INTO comm_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    for (const [k, v] of Object.entries(p)) if (k in DEFAULTS && v !== undefined) up.run(k, JSON.stringify(v))
    this.d.changed?.()
    return this.settings()
  }
  private state(key: string): string | null {
    return (this.d.db.prepare('SELECT value FROM comm_settings WHERE key = ?').get(`_${key}`) as { value: string } | undefined)?.value ?? null
  }
  private setState(key: string, value: string) {
    this.d.db.prepare('INSERT INTO comm_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(`_${key}`, value)
  }

  // ---------------------------------------------------------------- calls
  private row(r: Record<string, unknown>): CallRow {
    let transcript: CallRow['transcript'] = null
    try {
      transcript = r.transcript ? (JSON.parse(String(r.transcript)) as CallRow['transcript']) : null
    } catch {
      transcript = null
    }
    return {
      id: Number(r.id),
      provider: r.provider as CallRow['provider'],
      externalId: (r.external_id as string) ?? null,
      to: String(r.to_number),
      task: String(r.task),
      firstSentence: (r.first_sentence as string) ?? null,
      voice: (r.voice as string) ?? null,
      record: !!r.record,
      maxMinutes: (r.max_minutes as number) ?? null,
      status: String(r.status),
      queueStatus: (r.queue_status as string) ?? null,
      answeredBy: (r.answered_by as string) ?? null,
      callLength: (r.call_length as number) ?? null,
      price: (r.price as number) ?? null,
      summary: (r.summary as string) ?? null,
      transcript,
      recordingUrl: (r.recording_url as string) ?? null,
      error: (r.error as string) ?? null,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
      endedAt: (r.ended_at as string) ?? null
    }
  }
  call(id: number): CallRow {
    const r = this.d.db.prepare('SELECT * FROM comm_calls WHERE id = ?').get(id) as Record<string, unknown> | undefined
    if (!r) throw new Error('No such call.')
    return this.row(r)
  }
  calls(limit = 30): CallRow[] {
    return (this.d.db.prepare('SELECT * FROM comm_calls ORDER BY id DESC LIMIT ?').all(limit) as Record<string, unknown>[]).map((r) => this.row(r))
  }
  /** Place an AI phone call through Bland. The caller (tool or window) has already obtained approval. */
  async placeAiCall(o: { to: string; task: string; firstSentence?: string | null; voice?: string | null; record?: boolean; maxMinutes?: number | null; waitForGreeting?: boolean; origin?: 'user' | 'jarvis' }): Promise<CallRow> {
    const to = normalizeRecipient(o.to)
    if (!to || !to.startsWith('+')) throw new Error('Give a phone number with its country code (for example +1 416 555 0100).')
    const blocked = blockedNumber(to)
    if (blocked) throw new Error(blocked)
    if (o.task.trim().length < 10) throw new Error('Describe what the call should accomplish (at least a sentence).')
    const s = this.settings()
    const active = (this.d.db.prepare(`SELECT count(*) AS n FROM comm_calls WHERE provider = 'bland' AND status IN ('queued', 'in-progress')`).get() as { n: number }).n
    if (active) throw new Error('An AI call is already in progress. Wait for it to finish or stop it first.')
    const today = this.iso().slice(0, 10)
    const n = (this.d.db.prepare(`SELECT count(*) AS n FROM comm_calls WHERE provider = 'bland' AND substr(created_at, 1, 10) = ?`).get(today) as { n: number }).n
    if (n >= s.dailyCallLimit) throw new Error(`Daily limit reached (${s.dailyCallLimit} AI calls). Change it in Communications → Settings.`)
    const minutes = Math.max(1, Math.min(30, Math.round(o.maxMinutes ?? s.maxMinutes)))
    const first = disclosure(o.firstSentence, s.ownerName, !!o.record)
    const voice = o.voice?.trim() || s.defaultVoice || undefined
    const at = this.iso()
    const id = Number(this.d.db.prepare(`INSERT INTO comm_calls (provider, to_number, task, first_sentence, voice, record, max_minutes, status, origin, created_at, updated_at) VALUES ('bland', ?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?)`).run(to, o.task.trim(), first, voice ?? null, o.record ? 1 : 0, minutes, o.origin ?? 'user', at, at).lastInsertRowid)
    try {
      const r = await this.bland.call({ phone_number: to, task: callTask(o.task, s.ownerName), first_sentence: first, ...(voice ? { voice } : {}), wait_for_greeting: o.waitForGreeting ?? true, record: !!o.record, max_duration: minutes, metadata: { jarvis_call_id: id } })
      this.d.db.prepare('UPDATE comm_calls SET external_id = ?, updated_at = ? WHERE id = ?').run(r.callId, this.iso(), id)
    } catch (e) {
      this.d.db.prepare(`UPDATE comm_calls SET status = 'failed', error = ?, updated_at = ?, ended_at = ? WHERE id = ?`).run(e instanceof Error ? e.message : String(e), this.iso(), this.iso(), id)
      this.d.changed?.()
      throw e
    }
    this.d.changed?.()
    return this.call(id)
  }
  private apply(id: number, x: BlandCallDetails) {
    const done = x.completed || ['completed', 'failed', 'busy', 'no-answer', 'canceled'].includes(String(x.status)) || /error/.test(String(x.queue_status))
    const status = done ? (x.status && x.status !== 'unknown' ? x.status : x.error_message ? 'failed' : 'completed') : x.queue_status === 'started' || x.started_at ? 'in-progress' : 'queued'
    const transcript = x.transcripts?.length ? JSON.stringify(x.transcripts.map((t) => ({ user: t.user, text: t.text }))) : x.concatenated_transcript ? JSON.stringify([{ user: 'transcript', text: x.concatenated_transcript }]) : null
    this.d.db
      .prepare('UPDATE comm_calls SET status = ?, queue_status = ?, answered_by = ?, call_length = ?, price = ?, summary = ?, transcript = coalesce(?, transcript), recording_url = ?, error = ?, updated_at = ?, ended_at = ? WHERE id = ?')
      .run(status, x.queue_status, x.answered_by, x.call_length, x.price, x.summary, transcript, x.recording_url, x.error_message, this.iso(), done ? (x.end_at ?? this.iso()) : null, id)
    return { done, status }
  }
  /** Refresh one call from Bland. */
  async refresh(id: number): Promise<CallRow> {
    const c = this.call(id)
    if (c.provider !== 'bland' || !c.externalId) return c
    const before = c.status
    const r = this.apply(id, await this.bland.details(c.externalId))
    if (r.done && OPEN.includes(before)) {
      const after = this.call(id)
      this.d.notify?.('Call finished', `${after.to}: ${after.status}${after.summary ? ` — ${after.summary.slice(0, 140)}` : ''}`)
    }
    this.d.changed?.()
    return this.call(id)
  }
  /** Refresh every call still open (background, every few seconds while one is active). */
  async refreshOpen(): Promise<number> {
    const open = this.d.db.prepare(`SELECT id FROM comm_calls WHERE provider = 'bland' AND status IN ('queued', 'in-progress') AND external_id IS NOT NULL`).all() as { id: number }[]
    for (const o of open) {
      try {
        await this.refresh(o.id)
      } catch (e) {
        this.d.log?.(`call ${o.id} refresh failed`, e)
        if (e instanceof BlandError && (e.status === 401 || e.status === 403)) this.d.db.prepare('UPDATE comm_calls SET error = ? WHERE id = ?').run(e.message, o.id)
      }
    }
    return open.length
  }
  async stop(id: number): Promise<CallRow> {
    const c = this.call(id)
    if (c.provider !== 'bland' || !c.externalId) throw new Error('Only AI calls can be stopped from JARVIS.')
    if (!OPEN.includes(c.status)) return c
    await this.bland.stop(c.externalId)
    this.d.db.prepare(`UPDATE comm_calls SET status = 'canceled', updated_at = ?, ended_at = ? WHERE id = ?`).run(this.iso(), this.iso(), id)
    this.d.changed?.()
    return this.call(id)
  }
  /** Hand a call to the user's iPhone (macOS Continuity): macOS asks to confirm in FaceTime. */
  async callFromIphone(raw: string): Promise<CallRow> {
    const to = normalizeRecipient(raw)
    if (!to || !to.startsWith('+')) throw new Error('Give a phone number (with country code if outside North America).')
    const at = this.iso()
    const id = Number(this.d.db.prepare(`INSERT INTO comm_calls (provider, to_number, task, status, created_at, updated_at) VALUES ('iphone', ?, 'Call from your iPhone', 'handed-off', ?, ?)`).run(to, at, at).lastInsertRowid)
    await this.d.openUrl(`tel:${to}`)
    this.d.changed?.()
    return this.call(id)
  }

  // ---------------------------------------------------------------- iMessage
  /** Turn iMessage reading on (checks access once, off the main thread) or off (stops all reads). */
  async enableMessages(on: boolean): Promise<Access | null> {
    this.setSettings({ messagesEnabled: on })
    if (!on) {
      this.access = null
      return null
    }
    return this.checkAccess()
  }
  /** A real access check, run through the safe runner. */
  async checkAccess(): Promise<Access> {
    if (!this.settings().messagesEnabled) throw new Error('iMessage reading is off. Turn it on in Communications first.')
    try {
      this.access = await this.run<Access>('access', [])
    } catch (e) {
      this.access = { ok: false, reason: e instanceof MessagesTimeout ? 'waiting' : 'error', detail: e instanceof Error ? e.message : String(e) } as Access
    }
    this.d.changed?.()
    return this.access
  }
  private async ready(): Promise<void> {
    if (!this.settings().messagesEnabled) throw new Error('iMessage reading is off. Turn it on in Communications → Setup.')
    const a = this.access?.ok ? this.access : await this.checkAccess()
    if (!a.ok) throw new Error(a.detail)
  }
  async conversations(limit = 30): Promise<Conversation[]> {
    await this.ready()
    return this.run<Conversation[]>('conversations', [limit])
  }
  async thread(o: { chatId?: number; handle?: string; limit?: number }): Promise<Message[]> {
    await this.ready()
    return this.run<Message[]>('messages', [o])
  }
  async sendMessage(o: { to?: string | null; chatGuid?: string | null; text: string }): Promise<{ id: number; recipient: string }> {
    const text = o.text.trim()
    if (!text) throw new Error('The message is empty.')
    if (text.length > 4000) throw new Error('That message is too long for one iMessage (4,000 characters).')
    const handle = o.to ? normalizeRecipient(o.to) : null
    if (!o.chatGuid && !handle) throw new Error('Give a phone number, an email address, or pick a conversation.')
    const recipient = o.chatGuid ?? handle!
    const at = this.iso()
    const id = Number(this.d.db.prepare(`INSERT INTO comm_sent (service, recipient, body, status, created_at) VALUES ('iMessage', ?, ?, 'sending', ?)`).run(recipient, text, at).lastInsertRowid)
    try {
      await sendIMessage(this.d.exec!, o.chatGuid ? { chatGuid: o.chatGuid } : { handle: handle! }, text)
      this.d.db.prepare(`UPDATE comm_sent SET status = 'sent' WHERE id = ?`).run(id)
    } catch (e) {
      this.d.db.prepare(`UPDATE comm_sent SET status = 'failed', error = ? WHERE id = ?`).run(e instanceof Error ? e.message : String(e), id)
      this.d.changed?.()
      throw e
    }
    this.d.changed?.()
    return { id, recipient }
  }
  sent(limit = 30): { id: number; recipient: string; body: string; status: string; error: string | null; createdAt: string }[] {
    return (this.d.db.prepare('SELECT * FROM comm_sent ORDER BY id DESC LIMIT ?').all(limit) as Record<string, unknown>[]).map((r) => ({ id: Number(r.id), recipient: String(r.recipient), body: String(r.body), status: String(r.status), error: (r.error as string) ?? null, createdAt: String(r.created_at) }))
  }
  /** New incoming iMessages since the last check (only when reading is on and access works; one at a time). */
  async checkIncoming(): Promise<number> {
    if (this.checking || !this.settings().messagesEnabled || !this.access?.ok) return 0
    this.checking = true
    try {
      const last = Number(this.state('lastRowid') ?? '0')
      if (!last) {
        this.setState('lastRowid', String(await this.run<number>('maxRowid', [])))
        return 0
      }
      const fresh = await this.run<(Message & { chatName: string | null })[]>('incomingAfter', [last])
      if (!fresh.length) return 0
      this.setState('lastRowid', String(fresh[fresh.length - 1].id))
      if (this.settings().notifyIncoming) for (const m of fresh.slice(0, 5)) this.d.notify?.(`iMessage from ${m.chatName ?? m.sender ?? 'unknown'}`, m.text.slice(0, 160))
      this.d.changed?.()
      return fresh.length
    } catch (e) {
      if (e instanceof MessagesTimeout) this.access = { ok: false, reason: 'waiting', detail: e.message } as Access
      throw e
    } finally {
      this.checking = false
    }
  }

  /** Cheap and synchronous: reports the last known Messages state; never reads Messages. */
  status() {
    const on = this.settings().messagesEnabled
    const a = this.access
    return { bland: !!this.d.key(), messages: !on ? 'off' : !a ? 'unchecked' : a.ok ? 'ready' : a.reason, messagesDetail: !on ? 'iMessage reading is off. Turn it on to see your conversations here.' : a && !a.ok ? a.detail : null, activeCalls: (this.d.db.prepare(`SELECT count(*) AS n FROM comm_calls WHERE status IN ('queued', 'in-progress')`).get() as { n: number }).n, callsToday: (this.d.db.prepare(`SELECT count(*) AS n FROM comm_calls WHERE provider = 'bland' AND substr(created_at, 1, 10) = ?`).get(this.iso().slice(0, 10)) as { n: number }).n }
  }
}
