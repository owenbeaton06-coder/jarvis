// iMessage through macOS Messages. Reading: the Messages database (~/Library/Messages/chat.db), opened
// read-only in place — macOS requires Full Disk Access for JARVIS to read it. Sending: AppleScript to the
// Messages app (macOS asks once for Automation permission), with the recipient and text passed as
// arguments, never spliced into the script. Message text from others is untrusted content.
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'

export interface Conversation {
  chatId: number
  guid: string
  name: string
  participants: string[]
  service: string
  lastAt: string | null
  lastText: string | null
  lastFromMe: boolean
  unread: number
}
export interface Message {
  id: number
  chatId: number | null
  sender: string | null
  fromMe: boolean
  text: string
  at: string
  read: boolean
  service: string
  hasAttachments: boolean
}
export type Access = { ok: true } | { ok: false; reason: 'missing' | 'permission' | 'error' | 'waiting'; detail: string }

export const DEFAULT_DB = join(homedir(), 'Library', 'Messages', 'chat.db')
const APPLE_EPOCH = Date.UTC(2001, 0, 1)

/** Messages stores dates as nanoseconds (or, on old macOS, seconds) since 2001-01-01 UTC. */
export function appleDate(v: number | bigint | null): string | null {
  if (v === null || v === undefined) return null
  const n = Number(v)
  if (!n) return null
  const ms = n > 1e12 ? n / 1e6 : n * 1000
  return new Date(APPLE_EPOCH + ms).toISOString()
}
export const toAppleDate = (iso: string) => (Date.parse(iso) - APPLE_EPOCH) * 1e6

/** Text from the attributedBody blob (an NSAttributedString in Apple's typedstream format), used when the
 *  plain `text` column is empty (most messages on recent macOS). */
export function decodeAttributedBody(blob: Buffer | null): string | null {
  if (!blob || !blob.length) return null
  const marker = blob.indexOf('NSString')
  if (marker < 0) return null
  // After the class name: 5 bytes of typedstream header, then a length (1 byte, or 0x81 + 2 bytes LE,
  // or 0x82 + 4 bytes LE), then UTF-8.
  let i = marker + 'NSString'.length + 5
  if (i >= blob.length) return null
  let len = blob[i]
  i += 1
  if (len === 0x81) {
    len = blob.readUInt16LE(i)
    i += 2
  } else if (len === 0x82) {
    len = blob.readUInt32LE(i)
    i += 4
  }
  if (i + len > blob.length) return null
  return blob.subarray(i, i + len).toString('utf8')
}

export class MessagesStore {
  constructor(private path: string = DEFAULT_DB) {}
  access(): Access {
    if (!existsSync(join(this.path, '..'))) return { ok: false, reason: 'missing', detail: 'Messages has no data on this Mac (open Messages and sign in to iMessage).' }
    try {
      const db = new Database(this.path, { readonly: true, fileMustExist: true })
      db.prepare('SELECT 1 FROM message LIMIT 1').get()
      db.close()
      return { ok: true }
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e)
      if (/unable to open|authori[sz]ation|permission|EPERM|EACCES|not permitted|SQLITE_CANTOPEN/i.test(m)) return { ok: false, reason: 'permission', detail: 'macOS blocks reading Messages until JARVIS has Full Disk Access (System Settings → Privacy & Security → Full Disk Access → JARVIS, then reopen JARVIS).' }
      if (/no such file/i.test(m)) return { ok: false, reason: 'missing', detail: 'No Messages database on this Mac yet.' }
      return { ok: false, reason: 'error', detail: m.slice(0, 200) }
    }
  }
  private open<T>(f: (db: Database.Database) => T): T {
    const a = this.access()
    if (!a.ok) throw new Error(a.detail)
    const db = new Database(this.path, { readonly: true, fileMustExist: true })
    try {
      return f(db)
    } finally {
      db.close()
    }
  }
  private text(r: { text: string | null; attributedBody: Buffer | null; cache_has_attachments?: number }): string {
    const t = (r.text && r.text.trim()) || decodeAttributedBody(r.attributedBody) || ''
    return t.replace(/￼/g, '').trim() || (r.cache_has_attachments ? '[attachment]' : '')
  }
  conversations(limit = 30): Conversation[] {
    return this.open((db) => {
      const rows = db
        .prepare(
          `SELECT c.ROWID AS chatId, c.guid, c.chat_identifier, c.display_name, c.service_name,
            (SELECT group_concat(h.id, ',') FROM chat_handle_join chj JOIN handle h ON h.ROWID = chj.handle_id WHERE chj.chat_id = c.ROWID) AS participants,
            m.text, m.attributedBody, m.date, m.is_from_me, m.cache_has_attachments,
            (SELECT count(*) FROM chat_message_join j2 JOIN message m2 ON m2.ROWID = j2.message_id WHERE j2.chat_id = c.ROWID AND m2.is_from_me = 0 AND m2.is_read = 0 AND m2.associated_message_type = 0) AS unread
           FROM chat c
           JOIN chat_message_join j ON j.chat_id = c.ROWID
           JOIN message m ON m.ROWID = j.message_id
           WHERE m.ROWID = (SELECT max(j3.message_id) FROM chat_message_join j3 JOIN message m3 ON m3.ROWID = j3.message_id WHERE j3.chat_id = c.ROWID AND m3.associated_message_type = 0)
           ORDER BY m.date DESC LIMIT ?`
        )
        .all(limit) as Record<string, unknown>[]
      return rows.map((r) => {
        const participants = String(r.participants ?? '').split(',').filter(Boolean)
        return {
          chatId: Number(r.chatId),
          guid: String(r.guid),
          name: String(r.display_name || '') || participants.join(', ') || String(r.chat_identifier ?? ''),
          participants,
          service: String(r.service_name ?? ''),
          lastAt: appleDate(r.date as number),
          lastText: this.text(r as { text: string | null; attributedBody: Buffer | null; cache_has_attachments: number }) || null,
          lastFromMe: Number(r.is_from_me) === 1,
          unread: Number(r.unread ?? 0)
        }
      })
    })
  }
  /** Messages in a conversation (by chat id) or with a handle (phone/email), oldest first. */
  messages(o: { chatId?: number; handle?: string; limit?: number; since?: string | null }): Message[] {
    return this.open((db) => {
      const where: string[] = ['m.associated_message_type = 0']
      const args: unknown[] = []
      if (o.chatId) where.push('j.chat_id = ?') && args.push(o.chatId)
      if (o.handle) where.push('(h.id = ? OR j.chat_id IN (SELECT chj.chat_id FROM chat_handle_join chj JOIN handle h2 ON h2.ROWID = chj.handle_id WHERE h2.id = ?))') && args.push(o.handle, o.handle)
      if (o.since) where.push('m.date > ?') && args.push(toAppleDate(o.since))
      const rows = db
        .prepare(
          `SELECT m.ROWID AS id, j.chat_id AS chatId, h.id AS sender, m.is_from_me, m.text, m.attributedBody, m.date, m.is_read, m.service, m.cache_has_attachments
           FROM message m LEFT JOIN handle h ON h.ROWID = m.handle_id LEFT JOIN chat_message_join j ON j.message_id = m.ROWID
           WHERE ${where.join(' AND ')} ORDER BY m.date DESC LIMIT ?`
        )
        .all(...args, Math.min(500, o.limit ?? 50)) as Record<string, unknown>[]
      return rows.reverse().map((r) => ({
        id: Number(r.id),
        chatId: r.chatId === null ? null : Number(r.chatId),
        sender: Number(r.is_from_me) === 1 ? null : ((r.sender as string) ?? null),
        fromMe: Number(r.is_from_me) === 1,
        text: this.text(r as { text: string | null; attributedBody: Buffer | null; cache_has_attachments: number }),
        at: appleDate(r.date as number) ?? '',
        read: Number(r.is_read) === 1,
        service: String(r.service ?? ''),
        hasAttachments: Number(r.cache_has_attachments) === 1
      }))
    })
  }
  /** Incoming messages after a message id (for notifications). */
  incomingAfter(rowid: number, limit = 20): (Message & { chatName: string | null })[] {
    return this.open((db) => {
      const rows = db
        .prepare(
          `SELECT m.ROWID AS id, j.chat_id AS chatId, h.id AS sender, m.text, m.attributedBody, m.date, m.is_read, m.service, m.cache_has_attachments, c.display_name
           FROM message m LEFT JOIN handle h ON h.ROWID = m.handle_id LEFT JOIN chat_message_join j ON j.message_id = m.ROWID LEFT JOIN chat c ON c.ROWID = j.chat_id
           WHERE m.ROWID > ? AND m.is_from_me = 0 AND m.associated_message_type = 0 ORDER BY m.ROWID LIMIT ?`
        )
        .all(rowid, limit) as Record<string, unknown>[]
      return rows.map((r) => ({ id: Number(r.id), chatId: r.chatId === null ? null : Number(r.chatId), sender: (r.sender as string) ?? null, fromMe: false, text: this.text(r as { text: string | null; attributedBody: Buffer | null; cache_has_attachments: number }), at: appleDate(r.date as number) ?? '', read: Number(r.is_read) === 1, service: String(r.service ?? ''), hasAttachments: Number(r.cache_has_attachments) === 1, chatName: (r.display_name as string) || null }))
    })
  }
  maxRowid(): number {
    return this.open((db) => Number((db.prepare('SELECT coalesce(max(ROWID), 0) AS n FROM message').get() as { n: number }).n))
  }
}

/** Phone numbers to E.164 (North America assumed for 10-digit numbers); emails pass through. */
export function normalizeRecipient(raw: string): string | null {
  const t = raw.trim()
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t)) return t.toLowerCase()
  const digits = t.replace(/[^\d+]/g, '')
  if (/^\+\d{7,15}$/.test(digits)) return digits
  const d = digits.replace(/\D/g, '')
  if (d.length === 10) return `+1${d}`
  if (d.length === 11 && d.startsWith('1')) return `+${d}`
  return null
}

export type Exec = (cmd: string, args: string[]) => Promise<{ stdout: string; stderr: string }>
export const realExec: Exec = (cmd, args) => new Promise((ok, fail) => execFile(cmd, args, { timeout: 30_000 }, (e, stdout, stderr) => (e ? fail(Object.assign(e, { stderr: String(stderr) })) : ok({ stdout: String(stdout), stderr: String(stderr) }))))

/** The AppleScript: arguments are (target, text, kind). Nothing user-supplied is part of the script. */
export const SEND_SCRIPT = [
  'on run argv',
  'set theTarget to item 1 of argv',
  'set theText to item 2 of argv',
  'set theKind to item 3 of argv',
  'tell application "Messages"',
  'if theKind is "chat" then',
  'send theText to chat id theTarget',
  'else',
  'set theService to 1st account whose service type = iMessage',
  'send theText to participant theTarget of theService',
  'end if',
  'end tell',
  'end run'
]

export async function sendIMessage(exec: Exec, target: { handle?: string; chatGuid?: string }, text: string): Promise<void> {
  const kind = target.chatGuid ? 'chat' : 'participant'
  const to = target.chatGuid ?? target.handle
  if (!to) throw new Error('Who should the message go to?')
  try {
    await exec('/usr/bin/osascript', [...SEND_SCRIPT.flatMap((l) => ['-e', l]), to, text, kind])
  } catch (e) {
    const m = `${(e as { stderr?: string }).stderr ?? ''} ${e instanceof Error ? e.message : ''}`
    if (/-1743|not authori[sz]ed|not allowed to send Apple events/i.test(m)) throw new Error('macOS blocked JARVIS from controlling Messages. Allow it in System Settings → Privacy & Security → Automation → JARVIS → Messages, then try again.')
    if (/-1728|Can’t get participant|Can't get participant|can’t get account|Can't get account/i.test(m)) throw new Error('Messages could not find that iMessage recipient (check the number or email, and that iMessage is signed in).')
    throw new Error(`Messages could not send it: ${m.trim().slice(0, 200)}`)
  }
}

// ---------------------------------------------------------------- safe access (never on the main thread)
export type MessagesOp = 'access' | 'conversations' | 'messages' | 'incomingAfter' | 'maxRowid'
/** Runs a MessagesStore operation somewhere that cannot freeze the app (a worker in the app; inline in tests). */
export type MessagesRunner = <T>(op: MessagesOp, args: unknown[]) => Promise<T>

export class MessagesTimeout extends Error {
  constructor() {
    super('Messages did not answer within 15 seconds. macOS may be showing a permission prompt for JARVIS (“access data from other apps” or Full Disk Access) — answer it, then try again.')
  }
}

/** Inline runner (tests): the same operations, synchronously behind a promise. */
export function inlineMessages(path?: string): MessagesRunner {
  const s = new MessagesStore(path)
  return async <T,>(op: MessagesOp, args: unknown[]) => (s as unknown as Record<string, (...a: unknown[]) => T>)[op].apply(s, args)
}

/** Worker runner (the app): a worker thread per request with a time limit; a stuck worker is abandoned. */
export function workerMessages(factory: (data: { path: string | undefined; op: MessagesOp; args: unknown[] }) => import('node:worker_threads').Worker, path: string | undefined, timeoutMs = 15_000): MessagesRunner {
  return <T,>(op: MessagesOp, args: unknown[]) =>
    new Promise<T>((ok, fail) => {
      const w = factory({ path, op, args })
      let done = false
      const finish = (f: () => void) => {
        if (done) return
        done = true
        clearTimeout(t)
        f()
        void w.terminate()
      }
      const t = setTimeout(() => finish(() => fail(new MessagesTimeout())), timeoutMs)
      w.on('message', (m: { result?: T; error?: string }) => finish(() => (m.error !== undefined ? fail(new Error(m.error)) : ok(m.result as T))))
      w.on('error', (e) => finish(() => fail(e)))
      w.on('exit', (code) => finish(() => fail(new Error(`The Messages reader stopped (exit ${code}).`))))
      w.unref()
    })
}
