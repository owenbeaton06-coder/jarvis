// Gmail through the Mac's own Mail app: no developer setup. The user signs into Google once in
// System Settings → Internet Accounts (Mail on) and JARVIS reads their inbox through Mail's
// scripting interface (macOS asks once for permission to control Mail). Same surface as the Gmail
// API client for the parts Mail supports; sending is left to Mail (drafts open there).
import { execFile } from 'node:child_process'
import type { MailDraft, MailHeader, MailMessage, MailOverview, MailThread, PriorityMail } from '@shared/types'

export class MacMailError extends Error {}

const run = (script: string, args: unknown, timeout = 30_000) =>
  new Promise<unknown>((resolve, reject) => {
    execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script, JSON.stringify(args)], { timeout, maxBuffer: 16 * 1024 * 1024 }, (err, out, errOut) => {
      if (err) {
        const msg = String(errOut || err.message)
        if (/-1743|not allowed|Not authorized/i.test(msg)) return reject(new MacMailError('JARVIS is not allowed to control Mail. Allow it in System Settings → Privacy & Security → Automation → JARVIS → Mail.'))
        if (/-600|isn.t running/i.test(msg)) return reject(new MacMailError('Mail is not running.'))
        return reject(new MacMailError(`Mail did not respond: ${msg.trim().slice(0, 200)}`))
      }
      try {
        resolve(JSON.parse(out.toString() || 'null'))
      } catch {
        reject(new MacMailError('Unexpected reply from Mail.'))
      }
    })
  })

// JXA helpers shared by every script: find Google accounts and read message headers in bulk.
const PRELUDE = `
const Mail = Application('Mail');
function googleAccounts(){
  return Mail.accounts().filter(a => {
    try { const emails = a.emailAddresses().join(' '); const server = (a.serverName && a.serverName()) || '';
      return /gmail\\.com|googlemail\\.com/i.test(emails) || /gmail|google/i.test(server) || /google/i.test(a.name()); } catch (e) { return false }
  });
}
function inboxes(){
  const accts = googleAccounts();
  const out = [];
  for (const a of accts) { try { const mb = a.mailboxes.byName('INBOX'); mb.name(); out.push(mb) } catch (e) { try { out.push(a.mailboxes[0]) } catch (e2) {} } }
  return out;
}
function bulk(spec){
  // One Apple Event per field for the whole set (fast), instead of one per message.
  const ids = spec.id(); if (!ids.length) return [];
  const mids = spec.messageId(), subs = spec.subject(), snd = spec.sender(), dts = spec.dateReceived(), rd = spec.readStatus(), fl = spec.flaggedStatus();
  return ids.map((id, i) => ({ id: String(id), mid: mids[i], subject: subs[i], sender: snd[i], to: '', date: dts[i].toISOString(), read: rd[i], flagged: fl[i] }));
}
function headers(msgs){
  if (!msgs.length) return [];
  const res = [];
  for (const m of msgs) {
    res.push({ id: String(m.id()), mid: m.messageId(), subject: m.subject(), sender: m.sender(), to: (m.toRecipients().map(r => r.address()).join(', ')), date: m.dateReceived().toISOString(), read: m.readStatus(), flagged: m.flaggedStatus() });
  }
  return res;
}
`

type RawHeader = { id: string; mid: string; subject: string; sender: string; to: string; date: string; read: boolean; flagged: boolean; content?: string }

const emailOf = (s: string) => /<([^>]+)>/.exec(s)?.[1] ?? s.trim()
const toHeader = (r: RawHeader): MailHeader => ({ id: r.id, threadId: `subj:${baseSubject(r.subject)}`, from: r.sender, fromEmail: emailOf(r.sender), to: r.to, subject: r.subject || '(no subject)', date: r.date, snippet: (r.content ?? '').replace(/\s+/g, ' ').slice(0, 200), unread: !r.read, important: r.flagged, starred: r.flagged, hasAttachments: false, labels: ['INBOX', ...(r.read ? [] : ['UNREAD'])] })
export const baseSubject = (s: string) => (s ?? '').replace(/^\s*((re|fwd?|fw)\s*:\s*)+/i, '').trim().toLowerCase()

/** Parse the Gmail query subset the tools use: is:unread, in:inbox, from:x, newer_than:Nd, words. */
export function parseQuery(q: string): { unread: boolean; from: string | null; days: number; words: string[] } {
  let unread = false
  let from: string | null = null
  let days = 30
  const words: string[] = []
  for (const tok of q.match(/\S+:"[^"]+"|"[^"]+"|\S+/g) ?? []) {
    const t = tok.replace(/^"|"$/g, '')
    if (/^is:unread$/i.test(t)) unread = true
    else if (/^(in:inbox|is:important|has:attachment|is:starred)$/i.test(t)) continue
    else if (/^from:/i.test(t)) from = t.slice(5).replace(/^"|"$/g, '')
    else if (/^newer_than:(\d+)d$/i.test(t)) days = Number(/(\d+)/.exec(t)![1])
    else if (!/^[a-z_]+:/i.test(t)) words.push(t.toLowerCase())
  }
  return { unread, from, days, words }
}

export class MacMailClient {
  /** Start Mail in the background if needed (no window brought forward). */
  private async ensureRunning(): Promise<void> {
    await new Promise<void>((res) => execFile('/usr/bin/open', ['-gj', '-a', 'Mail'], () => res()))
  }

  /** Google accounts set up in Mail (also the connection test; triggers the macOS permission prompt once). */
  async accounts(): Promise<{ name: string; emails: string[] }[]> {
    await this.ensureRunning()
    return (await run(`${PRELUDE} function run(argv){ return JSON.stringify(googleAccounts().map(a => ({ name: a.name(), emails: a.emailAddresses() }))) }`, {})) as never
  }

  private async recent(o: { days: number; unread?: boolean; max: number }): Promise<RawHeader[]> {
    await this.ensureRunning()
    const since = new Date(Date.now() - o.days * 86400_000).toISOString()
    return (await run(
      `${PRELUDE} function run(argv){ const a = JSON.parse(argv[0]); const since = new Date(a.since); let all = [];
        for (const mb of inboxes()) { const filt = a.unread ? { _and: [{ dateReceived: { '>': since } }, { readStatus: false }] } : { dateReceived: { '>': since } };
          all = all.concat(bulk(mb.messages.whose(filt))) }
        all.sort((x, y) => y.date.localeCompare(x.date)); return JSON.stringify(all.slice(0, a.max)) }`,
      { since, unread: o.unread, max: o.max },
      60_000
    )) as RawHeader[]
  }

  async overview(): Promise<MailOverview> {
    await this.ensureRunning()
    const r = (await run(`${PRELUDE} function run(){ const accts = googleAccounts(); let unread = 0, total = 0; for (const mb of inboxes()) { unread += mb.unreadCount(); try { total += mb.messages.length } catch (e) {} }
      let drafts = 0; try { drafts = Mail.draftsMailbox.messages.length } catch (e) {}
      return JSON.stringify({ email: accts.length ? accts[0].emailAddresses()[0] : '', unread, total, drafts }) }`, {})) as { email: string; unread: number; total: number; drafts: number }
    if (!r.email) throw new MacMailError('No Google account is set up in Mail. Add it in System Settings → Internet Accounts (turn Mail on).')
    return { email: r.email, unreadInbox: r.unread, totalInbox: r.total, importantUnread: 0, drafts: r.drafts }
  }

  async profile(): Promise<{ emailAddress: string; messagesTotal: number }> {
    const o = await this.overview()
    return { emailAddress: o.email, messagesTotal: o.totalInbox }
  }

  async search(q: string, max = 15): Promise<{ messages: MailHeader[]; nextPageToken: string | null; estimate: number }> {
    const p = parseQuery(q)
    const rows = await this.recent({ days: p.days, unread: p.unread, max: p.words.length || p.from ? 400 : max })
    const hits = rows.filter((r) => (!p.from || r.sender.toLowerCase().includes(p.from.toLowerCase())) && p.words.every((w) => `${r.subject} ${r.sender}`.toLowerCase().includes(w)))
    return { messages: hits.slice(0, max).map(toHeader), nextPageToken: null, estimate: hits.length }
  }

  async message(id: string): Promise<MailMessage> {
    await this.ensureRunning()
    const r = (await run(
      `${PRELUDE} function run(argv){ const id = Number(JSON.parse(argv[0]).id);
        for (const mb of inboxes()) { const m = mb.messages.whose({ id: id })(); if (m.length) { const h = headers([m[0]])[0]; h.content = m[0].content(); h.cc = m[0].ccRecipients().map(r => r.address()).join(', '); return JSON.stringify(h) } }
        return 'null' }`,
      { id }
    )) as (RawHeader & { cc: string }) | null
    if (!r) throw new MacMailError('That message is no longer in the inbox.')
    return { ...toHeader(r), cc: r.cc, body: r.content ?? '', attachments: [], messageIdHeader: r.mid, references: null }
  }

  async thread(threadId: string): Promise<MailThread> {
    const subject = threadId.startsWith('subj:') ? threadId.slice(5) : threadId
    const rows = await this.recent({ days: 90, max: 600 })
    const same = rows.filter((r) => baseSubject(r.subject) === subject).slice(0, 15)
    const messages = await Promise.all(same.reverse().map((r) => this.message(r.id)))
    return { id: threadId, subject: messages[0]?.subject ?? subject, messages }
  }

  async priority(o: { days?: number; max?: number; unreadOnly?: boolean } = {}): Promise<PriorityMail[]> {
    const rows = await this.recent({ days: o.days ?? 3, unread: o.unreadOnly, max: o.max ?? 25 })
    return rows.map((r) => {
      const reasons: string[] = []
      let score = 0
      if (!r.read) ((score += 2), reasons.push('unread'))
      if (r.flagged) ((score += 3), reasons.push('flagged'))
      if (/urgent|asap|deadline|due|today|tomorrow|action required|invoice|payment/i.test(r.subject)) ((score += 3), reasons.push('time-sensitive subject'))
      if (/no-?reply|newsletter|notification/i.test(r.sender)) ((score -= 2), reasons.push('automated sender'))
      return { ...toHeader(r), score, level: score >= 5 ? 'high' : score >= 2 ? 'medium' : 'low', reasons } as PriorityMail
    }).sort((a, b) => b.score - a.score)
  }

  async drafts(): Promise<MailDraft[]> {
    await this.ensureRunning()
    const rows = (await run(`${PRELUDE} function run(){ let m = []; try { m = Mail.draftsMailbox.messages().slice(0, 20) } catch (e) {} return JSON.stringify(headers(m)) }`, {})) as RawHeader[]
    return rows.map((r) => ({ id: r.id, messageId: r.mid, threadId: null, to: r.to, cc: '', subject: r.subject, body: '', updatedAt: r.date }))
  }

  /** Creates the draft in Mail and opens it there, so you review and send it from Mail. */
  async createDraft(d: { to: string; cc?: string; subject: string; body: string }): Promise<MailDraft> {
    await this.ensureRunning()
    await run(
      `${PRELUDE} function run(argv){ const d = JSON.parse(argv[0]);
        const msg = Mail.OutgoingMessage({ subject: d.subject, content: d.body, visible: true }); Mail.outgoingMessages.push(msg);
        for (const t of d.to.split(',').map(s => s.trim()).filter(Boolean)) msg.toRecipients.push(Mail.Recipient({ address: t }));
        for (const c of (d.cc || '').split(',').map(s => s.trim()).filter(Boolean)) msg.ccRecipients.push(Mail.Recipient({ address: c }));
        msg.save(); return 'true' }`,
      d
    )
    return { id: `mail-draft:${Date.now()}`, messageId: '', threadId: null, to: d.to, cc: d.cc ?? '', subject: d.subject, body: d.body, updatedAt: new Date().toISOString() }
  }

  async draft(id: string): Promise<MailDraft> {
    const all = await this.drafts()
    const d = all.find((x) => x.id === id)
    if (!d) throw new MacMailError('Draft not found in Mail’s Drafts.')
    return d
  }

  async updateDraft(): Promise<MailDraft> {
    throw new MacMailError('Editing drafts is done in Mail when Gmail is used through your Mac’s account (the draft is open there).')
  }

  async deleteDraft(): Promise<void> {
    throw new MacMailError('Delete the draft in Mail (JARVIS does not delete mail through your Mac’s account).')
  }

  async sendDraft(): Promise<{ id: string; threadId: string }> {
    throw new MacMailError('With Gmail through your Mac’s account, review and send the draft in Mail; JARVIS opened it there.')
  }
}
