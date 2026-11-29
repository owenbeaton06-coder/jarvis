// Gmail tools. Reading and drafting are allowed; sending always requires explicit approval with
// the exact recipients, subject and body shown. Nothing here deletes, archives or relabels mail.
// Activity-log entries never contain message content (logArgs + content-free summaries).
import { z } from 'zod'
import type { MailHeader, MailMessage } from '@shared/types'
import { defineTool, type Tool, type ToolContext } from './registry'

const gmail = (ctx: ToolContext) => {
  if (!ctx.gmail) throw new Error('Gmail is not available.')
  return ctx.gmail()
}

const when = (iso: string) => new Date(iso).toLocaleString('en-CA', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const line = (m: MailHeader, i: number) =>
  `[${i + 1}] id=${m.id} thread=${m.threadId}\n    From: ${m.from}\n    Subject: ${m.subject}\n    Date: ${when(m.date)}${m.unread ? ' · UNREAD' : ''}${m.important ? ' · important' : ''}${m.hasAttachments ? ' · has attachments' : ''}\n    Preview: ${m.snippet.slice(0, 200)}`

const fullText = (m: MailMessage, limit = 15000) =>
  `From: ${m.from}\nTo: ${m.to}${m.cc ? `\nCc: ${m.cc}` : ''}\nSubject: ${m.subject}\nDate: ${when(m.date)}${m.unread ? ' (unread)' : ''}\nAttachments: ${m.attachments.length ? m.attachments.map((a) => `${a.filename} (${a.mimeType}, ${Math.round(a.size / 1024)} KB)`).join(', ') : 'none'}\n\n${m.body.length > limit ? m.body.slice(0, limit) + '\n…(truncated)' : m.body}`

/** Build a Gmail query from structured filters plus free text. */
export function buildQuery(i: { query?: string; unreadOnly?: boolean; importantOnly?: boolean; from?: string; hasAttachment?: boolean; newerThanDays?: number; inbox?: boolean }): string {
  const q: string[] = []
  if (i.query?.trim()) q.push(i.query.trim())
  if (i.from?.trim()) q.push(`from:${/\s/.test(i.from.trim()) ? `"${i.from.trim()}"` : i.from.trim()}`)
  if (i.unreadOnly) q.push('is:unread')
  if (i.importantOnly) q.push('is:important')
  if (i.hasAttachment) q.push('has:attachment')
  if (i.newerThanDays) q.push(`newer_than:${i.newerThanDays}d`)
  if (i.inbox ?? !i.query) q.push('in:inbox')
  return q.join(' ')
}

const addr = z.string().min(3).refine((s) => s.split(',').every((p) => /@/.test(p)), 'must be email address(es), comma-separated')

export const emailTools: Tool[] = [
  defineTool({
    name: 'gmail_overview',
    description: 'Inbox status: unread count, important unread, drafts, and the most recent unread messages (sender, subject, date). Use for "check my email" / "anything important?".',
    schema: z.object({}),
    risk: 'safe',
    category: 'email',
    logArgs: () => ({}),
    describe: () => ({ title: 'Check inbox', detail: '' }),
    run: async (_i, ctx) => {
      const g = gmail(ctx)
      const [o, unread] = await Promise.all([g.overview(), g.search('in:inbox is:unread', 8)])
      ctx.emit({ type: 'data-changed', entity: 'mail' })
      return {
        text: `Account: ${o.email}\nInbox: ${o.unreadInbox} unread of ${o.totalInbox}. Important & unread: ${o.importantUnread}. Drafts: ${o.drafts}.\n\nMost recent unread:\n${unread.messages.map(line).join('\n') || '(none)'}`,
        summary: `Inbox checked: ${o.unreadInbox} unread`
      }
    }
  }),
  defineTool({
    name: 'gmail_priority',
    description:
      'Rank recent inbox email by priority: what needs the user\'s attention first. Scored locally from Gmail\'s importance and star flags, people the user writes to or has in memory, urgency wording (deadlines, "action required"), unread state and recency; promotions and automated senders rank low. Use for "what\'s important in my email?", "anything urgent?", "what should I reply to?".',
    schema: z.object({ days: z.number().int().min(1).max(30).default(3), unreadOnly: z.boolean().default(false), max: z.number().int().min(1).max(15).default(8) }),
    risk: 'safe',
    category: 'email',
    logArgs: (i) => i,
    describe: () => ({ title: 'Rank important email', detail: '' }),
    run: async (i, ctx) => {
      const people = ctx.repos.memories.retrievable().filter((m) => m.category === 'person').map((m) => m.content)
      const ranked = await gmail(ctx).priority({ days: i.days, unreadOnly: i.unreadOnly, people })
      const top = ranked.filter((m) => m.level !== 'low').slice(0, i.max)
      if (!top.length) return { text: `Nothing stands out in the last ${i.days} day(s): ${ranked.length} message(s), all low priority (promotions, automated or already handled).`, summary: 'No priority email' }
      return {
        text: `${top.length} message(s) need attention (of ${ranked.length} in the last ${i.days} day(s)), highest first:\n\n${top.map((m, n) => `${line(m, n)}\n    Priority: ${m.level} (${m.reasons.join(', ')})`).join('\n')}`,
        summary: `${top.filter((m) => m.level === 'high').length} high-priority email(s)`
      }
    }
  }),
  defineTool({
    name: 'gmail_search',
    description:
      'Search Gmail. Free text uses Gmail search syntax (e.g. "invoice", "subject:receipt", "from:google.com", "after:2026/11/01"). Combine with filters. Returns ids, senders, subjects, dates and previews, newest first. Read a message with gmail_read before quoting or summarizing its content.',
    schema: z.object({
      query: z.string().default('').describe('Gmail search terms; empty = recent inbox'),
      from: z.string().optional().describe('sender name, address or domain'),
      unreadOnly: z.boolean().default(false),
      importantOnly: z.boolean().default(false),
      hasAttachment: z.boolean().default(false),
      newerThanDays: z.number().int().min(1).max(3650).optional(),
      max: z.number().int().min(1).max(30).default(10)
    }),
    risk: 'safe',
    category: 'email',
    logArgs: (i) => ({ filters: { from: !!i.from, unreadOnly: i.unreadOnly, importantOnly: i.importantOnly, hasAttachment: i.hasAttachment, newerThanDays: i.newerThanDays ?? null }, hasQuery: !!i.query, max: i.max }),
    describe: () => ({ title: 'Search email', detail: '' }),
    run: async (i, ctx) => {
      const q = buildQuery(i)
      const r = await gmail(ctx).search(q, i.max)
      return { text: `Query: ${q || '(recent)'} · about ${r.estimate} match(es)\n\n${r.messages.map(line).join('\n') || 'No matching emails.'}`, summary: `Email search: ${r.messages.length} result(s)` }
    }
  }),
  defineTool({
    name: 'gmail_read',
    description: 'Read one email in full (body text and attachment list) by message id. Use the actual text when summarizing or reading aloud; never guess content.',
    schema: z.object({ id: z.string().min(5) }),
    risk: 'safe',
    category: 'email',
    logArgs: () => ({}),
    describe: () => ({ title: 'Read email', detail: '' }),
    run: async (i, ctx) => {
      const m = await gmail(ctx).message(i.id)
      ctx.emit({ type: 'show-mail', messageId: m.id })
      return { text: `id=${m.id} thread=${m.threadId}\n${fullText(m)}`, summary: 'Read 1 email' }
    }
  }),
  defineTool({
    name: 'gmail_thread',
    description: 'Read a whole conversation (all messages in a thread) for summarizing or replying.',
    schema: z.object({ threadId: z.string().min(5) }),
    risk: 'safe',
    category: 'email',
    logArgs: () => ({}),
    describe: () => ({ title: 'Read conversation', detail: '' }),
    run: async (i, ctx) => {
      const t = await gmail(ctx).thread(i.threadId)
      ctx.emit({ type: 'show-mail', threadId: t.id })
      const per = Math.max(2000, Math.floor(40000 / t.messages.length))
      return { text: `Thread: ${t.subject} (${t.messages.length} messages)\n\n${t.messages.map((m, k) => `--- Message ${k + 1} (id=${m.id}) ---\n${fullText(m, per)}`).join('\n\n')}`, summary: `Read a ${t.messages.length}-message thread` }
    }
  }),
  defineTool({
    name: 'gmail_list_drafts',
    description: 'List existing Gmail drafts (ids, recipients, subjects).',
    schema: z.object({}),
    risk: 'safe',
    category: 'email',
    logArgs: () => ({}),
    describe: () => ({ title: 'List drafts', detail: '' }),
    run: async (_i, ctx) => {
      const d = await gmail(ctx).drafts(20)
      return { text: d.length ? d.map((x, k) => `[${k + 1}] draftId=${x.id}\n    To: ${x.to || '(none)'}\n    Subject: ${x.subject}\n    ${x.body.slice(0, 160).replace(/\s+/g, ' ')}`).join('\n') : 'No drafts.', summary: `${d.length} draft(s)` }
    }
  }),
  defineTool({
    name: 'gmail_create_draft',
    description:
      'Create a Gmail draft (it is NOT sent). For replies pass replyToId (a message id): recipients default to the sender, the subject gets "Re:", and the draft joins the thread. Write in the user\'s voice, signed with their name if known. After drafting, show the user the draft and ask whether to send it.',
    schema: z.object({
      to: addr.optional().describe('required unless replyToId is given'),
      cc: addr.optional(),
      subject: z.string().optional(),
      body: z.string().min(1),
      replyToId: z.string().optional()
    }),
    risk: 'confirm',
    category: 'email',
    logArgs: (i) => ({ reply: !!i.replyToId, recipients: (i.to ?? '').split(',').filter(Boolean).length }),
    describe: (i) => ({ title: 'Create email draft', detail: `To: ${i.to ?? '(reply to sender)'}\nSubject: ${i.subject ?? '(Re: original)'}\n\n${i.body.slice(0, 600)}` }),
    run: async (i, ctx) => {
      const g = gmail(ctx)
      let replyTo: MailMessage | undefined
      if (i.replyToId) replyTo = await g.message(i.replyToId)
      const to = i.to ?? replyTo?.fromEmail
      if (!to) throw new Error('A recipient (to) is required for a new email.')
      const subject = i.subject ?? (replyTo ? (/^re:/i.test(replyTo.subject) ? replyTo.subject : `Re: ${replyTo.subject}`) : '')
      const d = await g.createDraft({ to, cc: i.cc, subject, body: i.body, replyTo })
      ctx.emit({ type: 'data-changed', entity: 'mail' })
      return { text: `Draft created (draftId=${d.id}). It has NOT been sent.\nTo: ${d.to}${d.cc ? `\nCc: ${d.cc}` : ''}\nSubject: ${d.subject}\n\n${d.body}`, summary: 'Draft created (not sent)' }
    }
  }),
  defineTool({
    name: 'gmail_update_draft',
    description: 'Revise an existing draft (rewrite, change tone, fix recipients). Unspecified fields are kept.',
    schema: z.object({ draftId: z.string().min(3), to: addr.optional(), cc: addr.optional(), subject: z.string().optional(), body: z.string().optional() }),
    risk: 'confirm',
    category: 'email',
    logArgs: () => ({}),
    describe: (i) => ({ title: 'Update email draft', detail: i.body ? i.body.slice(0, 600) : '(recipients/subject only)' }),
    run: async (i, ctx) => {
      const g = gmail(ctx)
      const cur = await g.draft(i.draftId)
      const d = await g.updateDraft(i.draftId, { to: i.to ?? cur.to, cc: i.cc ?? cur.cc, subject: i.subject ?? cur.subject, body: i.body ?? cur.body })
      ctx.emit({ type: 'data-changed', entity: 'mail' })
      return { text: `Draft updated (draftId=${d.id}, not sent).\nTo: ${d.to}\nSubject: ${d.subject}\n\n${d.body}`, summary: 'Draft updated (not sent)' }
    }
  }),
  defineTool({
    name: 'gmail_delete_draft',
    description: 'Discard a draft. Asks the user first. (JARVIS cannot delete received emails.)',
    schema: z.object({ draftId: z.string().min(3) }),
    risk: 'confirm',
    defaultMode: 'ask',
    category: 'email',
    logArgs: () => ({}),
    describe: async (i, ctx) => {
      const d = await gmail(ctx).draft(i.draftId)
      return { title: 'Discard email draft', detail: `To: ${d.to}\nSubject: ${d.subject}` }
    },
    run: async (i, ctx) => {
      await gmail(ctx).deleteDraft(i.draftId)
      ctx.emit({ type: 'data-changed', entity: 'mail' })
      return { text: 'Draft discarded.', summary: 'Draft discarded' }
    }
  }),
  defineTool({
    name: 'gmail_send_draft',
    description:
      'Send an existing draft. Only when the user has explicitly asked to send it. The user always sees the exact recipients, subject and body and must approve; if they decline, it is not sent.',
    schema: z.object({ draftId: z.string().min(3) }),
    risk: 'always-confirm',
    category: 'email',
    logArgs: () => ({}),
    describe: async (i, ctx) => {
      const d = await gmail(ctx).draft(i.draftId)
      if (!d.to) throw new Error('This draft has no recipient; add one before sending.')
      return { title: 'SEND EMAIL', detail: `To: ${d.to}${d.cc ? `\nCc: ${d.cc}` : ''}\nSubject: ${d.subject}\n\n${d.body.slice(0, 3000)}`, danger: true }
    },
    run: async (i, ctx) => {
      const r = await gmail(ctx).sendDraft(i.draftId)
      ctx.emit({ type: 'data-changed', entity: 'mail' })
      return { text: `Sent (message id ${r.id}).`, summary: 'Email sent (approved)' }
    }
  })
]
