// Gmail REST API client (https://developers.google.com/gmail/api/reference/rest).
// Read/search with gmail.readonly; drafts and sending with gmail.compose. Never deletes, archives
// or relabels mail. Message contents are returned to callers but never logged here.
import type { MailAttachment, MailDraft, MailHeader, MailMessage, MailOverview, MailThread, PriorityMail } from '@shared/types'
import { addrList, rankMail } from './priority'

const API = 'https://gmail.googleapis.com/gmail/v1/users/me'
const PART_FIELDS = 'filename,mimeType,body/attachmentId,body/size'
const LIST_FIELDS = `id,threadId,labelIds,snippet,internalDate,payload(headers,${PART_FIELDS},parts(${PART_FIELDS},parts(${PART_FIELDS},parts(${PART_FIELDS}))))`

export class GmailError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message)
  }
}

interface Part {
  mimeType?: string
  filename?: string
  headers?: { name: string; value: string }[]
  body?: { data?: string; size?: number; attachmentId?: string }
  parts?: Part[]
}
interface RawMessage {
  id: string
  threadId: string
  labelIds?: string[]
  snippet?: string
  internalDate?: string
  payload?: Part
}

export const decodeB64Url = (s: string) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')
const encodeB64Url = (s: string) => Buffer.from(s, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

const header = (p: Part | undefined, name: string) => p?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? ''

/** Decode HTML entities and strip tags to readable text. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h\d|table|blockquote)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, href, t) => (t.replace(/<[^>]+>/g, '').trim() && !/^mailto:/i.test(href) ? `${t.replace(/<[^>]+>/g, '')} (${href})` : t))
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(Number(n)))
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** Walk a MIME tree: prefer text/plain, fall back to text/html; collect attachments. */
export function extractBody(payload: Part | undefined): { text: string; attachments: MailAttachment[] } {
  let plain = ''
  let html = ''
  const attachments: MailAttachment[] = []
  const walk = (p: Part | undefined) => {
    if (!p) return
    if (p.filename && (p.body?.attachmentId || p.body?.size)) {
      attachments.push({ filename: p.filename, mimeType: p.mimeType ?? 'application/octet-stream', size: p.body?.size ?? 0 })
      return
    }
    if (p.mimeType === 'text/plain' && p.body?.data && !plain) plain = decodeB64Url(p.body.data)
    else if (p.mimeType === 'text/html' && p.body?.data && !html) html = decodeB64Url(p.body.data)
    p.parts?.forEach(walk)
  }
  walk(payload)
  return { text: (plain.trim() ? plain : htmlToText(html)).replace(/\r\n/g, '\n').trim(), attachments }
}

const emailOf = (from: string) => from.match(/<([^>]+)>/)?.[1] ?? from.trim()

export function toHeader(m: RawMessage): MailHeader {
  const labels = m.labelIds ?? []
  const dateHeader = header(m.payload, 'Date')
  const date = m.internalDate ? new Date(Number(m.internalDate)) : new Date(dateHeader)
  return {
    id: m.id,
    threadId: m.threadId,
    from: header(m.payload, 'From'),
    fromEmail: emailOf(header(m.payload, 'From')),
    to: header(m.payload, 'To'),
    subject: header(m.payload, 'Subject') || '(no subject)',
    date: Number.isNaN(date.getTime()) ? new Date(0).toISOString() : date.toISOString(),
    snippet: decodeEntities(m.snippet ?? ''),
    unread: labels.includes('UNREAD'),
    important: labels.includes('IMPORTANT'),
    starred: labels.includes('STARRED'),
    hasAttachments: hasAttachment(m.payload),
    labels
  }
}

const decodeEntities = (s: string) => htmlToText(s)
function hasAttachment(p: Part | undefined): boolean {
  if (!p) return false
  if (p.filename && (p.body?.attachmentId || p.body?.size)) return true
  return (p.parts ?? []).some(hasAttachment)
}

export function toMessage(m: RawMessage): MailMessage {
  const { text, attachments } = extractBody(m.payload)
  return { ...toHeader(m), cc: header(m.payload, 'Cc'), body: text, attachments, messageIdHeader: header(m.payload, 'Message-ID') || header(m.payload, 'Message-Id') || null, references: header(m.payload, 'References') || null }
}

/** RFC 2047 encode a header value only when it isn't plain ASCII. */
const encodeHeader = (v: string) => (/^[\x20-\x7e]*$/.test(v) ? v : `=?UTF-8?B?${Buffer.from(v, 'utf8').toString('base64')}?=`)
const cleanHeader = (v: string) => v.replace(/[\r\n]+/g, ' ').trim() // prevent header injection

/** Build an RFC 2822 message (UTF-8 plain text), base64url-encoded for the Gmail API. */
export function buildRaw(d: { to: string; cc?: string; subject: string; body: string; inReplyTo?: string | null; references?: string | null }): string {
  const lines = [
    `To: ${cleanHeader(d.to)}`,
    ...(d.cc ? [`Cc: ${cleanHeader(d.cc)}`] : []),
    `Subject: ${encodeHeader(cleanHeader(d.subject))}`,
    ...(d.inReplyTo ? [`In-Reply-To: ${cleanHeader(d.inReplyTo)}`, `References: ${cleanHeader([d.references, d.inReplyTo].filter(Boolean).join(' '))}`] : []),
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(d.body.replace(/\r?\n/g, '\r\n'), 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n')
  ]
  return encodeB64Url(lines.join('\r\n'))
}

export class GmailClient {
  private contactCache: { at: number; set: Set<string> } | null = null
  constructor(
    private token: (force?: boolean) => Promise<string>,
    private api = API
  ) {}

  private async req<T>(path: string, init: RequestInit = {}, retry = true): Promise<T> {
    const res = await fetch(`${this.api}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${await this.token()}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(30000)
    }).catch(() => {
      throw new GmailError('Cannot reach Gmail (network).', 0)
    })
    if (res.status === 401 && retry) {
      await this.token(true) // access token expired or revoked early: refresh once
      return this.req<T>(path, init, false)
    }
    if (res.status === 429 || res.status >= 500) {
      if (retry) {
        await new Promise((r) => setTimeout(r, 1000))
        return this.req<T>(path, init, false)
      }
    }
    if (!res.ok) {
      const j = (await res.json().catch(() => ({}))) as { error?: { message?: string } }
      const msg = j.error?.message ?? `HTTP ${res.status}`
      throw new GmailError(
        res.status === 403 && /insufficient|scope/i.test(msg) ? 'JARVIS does not have permission for that in Gmail. Reconnect your Google account to grant it.' : res.status === 404 ? 'That email or draft no longer exists.' : `Gmail error: ${msg}`,
        res.status
      )
    }
    return res.status === 204 ? (undefined as T) : ((await res.json()) as T)
  }

  /** Addresses the user has sent mail to recently (cached 15 min). Used for priority ranking. */
  async contacts(): Promise<Set<string>> {
    if (this.contactCache && Date.now() - this.contactCache.at < 15 * 60_000) return this.contactCache.set
    const sent = await this.search('in:sent newer_than:180d', 50)
    const set = new Set(sent.messages.flatMap((m) => addrList(m.to)))
    this.contactCache = { at: Date.now(), set }
    return set
  }

  /** Recent inbox ranked by priority (local, explainable scoring). */
  async priority(opts: { days?: number; max?: number; people?: string[]; unreadOnly?: boolean } = {}): Promise<PriorityMail[]> {
    const q = `in:inbox newer_than:${opts.days ?? 3}d${opts.unreadOnly ? ' is:unread' : ''}`
    const [list, contacts] = await Promise.all([this.search(q, opts.max ?? 40), this.contacts().catch(() => new Set<string>())])
    return rankMail(list.messages, { contacts, people: opts.people ?? [] })
  }

  async profile(): Promise<{ emailAddress: string; messagesTotal: number }> {
    return this.req('/profile')
  }

  async overview(): Promise<MailOverview> {
    const [profile, inbox, important, drafts] = await Promise.all([
      this.profile(),
      this.req<{ messagesTotal: number; messagesUnread: number }>('/labels/INBOX'),
      this.req<{ resultSizeEstimate: number }>(`/messages?${new URLSearchParams({ q: 'in:inbox is:unread is:important', maxResults: '1' })}`),
      this.req<{ resultSizeEstimate?: number; drafts?: unknown[] }>('/drafts?maxResults=100')
    ])
    return { email: profile.emailAddress, unreadInbox: inbox.messagesUnread, totalInbox: inbox.messagesTotal, importantUnread: important.resultSizeEstimate ?? 0, drafts: drafts.drafts?.length ?? 0 }
  }

  /** Search using Gmail's query syntax (e.g. "from:google is:unread has:attachment"). Newest first. */
  async search(q: string, max = 15, pageToken?: string): Promise<{ messages: MailHeader[]; nextPageToken: string | null; estimate: number }> {
    const params = new URLSearchParams({ maxResults: String(Math.min(50, Math.max(1, max))) })
    if (q.trim()) params.set('q', q.trim())
    if (pageToken) params.set('pageToken', pageToken)
    const list = await this.req<{ messages?: { id: string }[]; nextPageToken?: string; resultSizeEstimate?: number }>(`/messages?${params}`)
    const ids = list.messages?.map((m) => m.id) ?? []
    const out: MailHeader[] = new Array(ids.length)
    let next = 0
    await Promise.all(
      Array.from({ length: Math.min(8, ids.length) }, async () => {
        while (next < ids.length) {
          const i = next++
          // "full" + a fields mask: headers and the MIME tree (for attachment flags) but no body data.
          const p = new URLSearchParams({ format: 'full', fields: LIST_FIELDS })
          out[i] = toHeader(await this.req<RawMessage>(`/messages/${ids[i]}?${p}`))
        }
      })
    )
    return { messages: out.sort((a, b) => b.date.localeCompare(a.date)), nextPageToken: list.nextPageToken ?? null, estimate: list.resultSizeEstimate ?? out.length }
  }

  async message(id: string): Promise<MailMessage> {
    return toMessage(await this.req<RawMessage>(`/messages/${encodeURIComponent(id)}?format=full`))
  }

  async thread(id: string): Promise<MailThread> {
    const t = await this.req<{ id: string; messages: RawMessage[] }>(`/threads/${encodeURIComponent(id)}?format=full`)
    const messages = t.messages.map(toMessage)
    return { id: t.id, subject: messages[0]?.subject ?? '(no subject)', messages }
  }

  async drafts(max = 30): Promise<MailDraft[]> {
    const list = await this.req<{ drafts?: { id: string }[] }>(`/drafts?maxResults=${max}`)
    return Promise.all((list.drafts ?? []).map((d) => this.draft(d.id)))
  }

  async draft(id: string): Promise<MailDraft> {
    const d = await this.req<{ id: string; message: RawMessage }>(`/drafts/${encodeURIComponent(id)}?format=full`)
    const m = toMessage(d.message)
    return { id: d.id, messageId: d.message.id, threadId: d.message.threadId ?? null, to: m.to, cc: m.cc, subject: m.subject, body: m.body, updatedAt: m.date }
  }

  /** Create a draft; with replyTo, the draft joins that thread with proper reply headers. */
  async createDraft(d: { to: string; cc?: string; subject: string; body: string; replyTo?: MailMessage }): Promise<MailDraft> {
    const raw = buildRaw({ ...d, inReplyTo: d.replyTo?.messageIdHeader, references: d.replyTo?.references })
    const created = await this.req<{ id: string }>('/drafts', { method: 'POST', body: JSON.stringify({ message: { raw, ...(d.replyTo ? { threadId: d.replyTo.threadId } : {}) } }) })
    return this.draft(created.id)
  }

  async updateDraft(id: string, d: { to: string; cc?: string; subject: string; body: string }): Promise<MailDraft> {
    const existing = await this.req<{ id: string; message: RawMessage }>(`/drafts/${encodeURIComponent(id)}?format=full`)
    const prev = toMessage(existing.message)
    const raw = buildRaw({ ...d, inReplyTo: header(existing.message.payload, 'In-Reply-To') || null, references: prev.references })
    await this.req(`/drafts/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify({ id, message: { raw, ...(existing.message.threadId ? { threadId: existing.message.threadId } : {}) } }) })
    return this.draft(id)
  }

  async deleteDraft(id: string): Promise<void> {
    await this.req(`/drafts/${encodeURIComponent(id)}`, { method: 'DELETE' })
  }

  /** Send an existing draft. Callers must have obtained explicit user approval. */
  async sendDraft(id: string): Promise<{ id: string; threadId: string }> {
    return this.req('/drafts/send', { method: 'POST', body: JSON.stringify({ id }) })
  }
}

/** What JARVIS uses from a mail client (implemented by the Gmail API client and by Mail on the Mac). */
export type MailApi = Pick<GmailClient, 'overview' | 'profile' | 'search' | 'message' | 'thread' | 'priority' | 'drafts' | 'draft' | 'createDraft' | 'updateDraft' | 'deleteDraft' | 'sendDraft'>
