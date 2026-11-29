import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { MailHeader } from '../../src/shared/types'
import { rankMail } from '../../src/main/integrations/google/priority'
import { GmailClient } from '../../src/main/integrations/google/gmail'
import { harness } from './helpers'

const now = new Date('2026-11-29T15:00:00Z')
const mk = (p: Partial<MailHeader>): MailHeader => ({ id: p.id ?? 'x', threadId: 't', from: 'Someone <someone@example.com>', fromEmail: 'someone@example.com', to: 'me@x.com', subject: 'Hello', date: '2026-11-29T10:00:00Z', snippet: '', unread: false, important: false, starred: false, hasAttachments: false, labels: ['INBOX'], ...p })

describe('rankMail', () => {
  it('ranks a contact with a deadline above promotions and automated mail', () => {
    const r = rankMail(
      [
        mk({ id: 'promo', from: 'Shop <deals@shop.com>', fromEmail: 'deals@shop.com', subject: '50% off today only', labels: ['INBOX', 'CATEGORY_PROMOTIONS'], unread: true }),
        mk({ id: 'bot', from: 'GitHub <noreply@github.com>', fromEmail: 'noreply@github.com', subject: '[repo] CI passed', labels: ['INBOX', 'CATEGORY_UPDATES'], unread: true }),
        mk({ id: 'boss', from: 'Pepper Potts <pepper@stark.com>', fromEmail: 'pepper@stark.com', subject: 'Contract needs your signature by tomorrow', snippet: 'Can you sign before noon?', unread: true, important: true }),
        mk({ id: 'friend', from: 'Rhodey <rhodey@af.mil>', fromEmail: 'rhodey@af.mil', subject: 'Dinner?', date: '2026-11-20T10:00:00Z' })
      ],
      { contacts: new Set(['pepper@stark.com']), people: ["User's friend Rhodey is in the Air Force"], now }
    )
    expect(r.map((m) => m.id).slice(0, 2)).toEqual(['boss', 'friend'])
    expect(r.slice(2).map((m) => m.level)).toEqual(['low', 'low'])
    expect(r[0].level).toBe('high')
    expect(r[0].reasons).toEqual(expect.arrayContaining(['Gmail marked important', 'someone you write to']))
    expect(r[0].reasons.join(' ')).toMatch(/contract|signature|tomorrow/)
    expect(r[1].reasons).toContain('in your memory')
    expect(r.at(-1)!.level).toBe('low')
  })
})

describe('GmailClient.priority', () => {
  let api: Server
  let port = 0
  const queries: string[] = []
  beforeAll(async () => {
    const msgs: Record<string, object> = {
      a: { id: 'a', threadId: 'ta', labelIds: ['INBOX', 'UNREAD', 'CATEGORY_PROMOTIONS'], snippet: 'sale', internalDate: String(now.getTime() - 3600e3), payload: { headers: [{ name: 'From', value: 'Deals <deals@shop.com>' }, { name: 'Subject', value: 'Sale' }] } },
      b: { id: 'b', threadId: 'tb', labelIds: ['INBOX', 'UNREAD'], snippet: 'Please review asap?', internalDate: String(now.getTime() - 7200e3), payload: { headers: [{ name: 'From', value: 'Tony <tony@stark.com>' }, { name: 'Subject', value: 'Review the Mark 50 specs' }] } },
      s: { id: 's', threadId: 'ts', labelIds: ['SENT'], snippet: '', internalDate: String(now.getTime() - 86400e3), payload: { headers: [{ name: 'From', value: 'me@x.com' }, { name: 'To', value: 'Tony Stark <tony@stark.com>, happy@stark.com' }, { name: 'Subject', value: 'Re: specs' }] } }
    }
    api = createServer((req, res) => {
      const url = new URL(req.url!, 'http://x')
      res.setHeader('content-type', 'application/json')
      if (url.pathname.endsWith('/messages')) {
        const q = url.searchParams.get('q') ?? ''
        queries.push(q)
        return res.end(JSON.stringify({ messages: (q.includes('in:sent') ? ['s'] : ['a', 'b']).map((id) => ({ id })), resultSizeEstimate: 2 }))
      }
      const id = url.pathname.split('/').pop()!
      if (msgs[id]) return res.end(JSON.stringify(msgs[id]))
      res.writeHead(404).end('{}')
    })
    port = await new Promise<number>((r) => api.listen(0, '127.0.0.1', () => r((api.address() as AddressInfo).port)))
  })
  afterAll(() => api.close())

  it('ranks the inbox using contacts learned from Sent', async () => {
    const c = new GmailClient(async () => 'token', `http://127.0.0.1:${port}/gmail/v1/users/me`)
    const r = await c.priority({ days: 3 })
    expect(queries).toEqual(expect.arrayContaining(['in:inbox newer_than:3d', 'in:sent newer_than:180d']))
    expect(r[0].id).toBe('b')
    expect(r[0].reasons).toContain('someone you write to')
    expect(r[1].level).toBe('low')
  })

  it('gmail_priority tool lists what needs attention without logging content', async () => {
    const h = harness()
    const client = new GmailClient(async () => 'token', `http://127.0.0.1:${port}/gmail/v1/users/me`)
    ;(h.registry as unknown as { services: { gmail: () => GmailClient } }).services.gmail = () => client
    const r = await h.registry.execute('gmail_priority', {}, { conversationId: h.repos.conversations.create().id })
    expect(r.status).toBe('ok')
    expect(r.content).toMatch(/Review the Mark 50 specs/)
    expect(r.content).not.toMatch(/Subject: Sale/)
    expect(JSON.stringify(h.repos.activity.list(10))).not.toMatch(/Mark 50/)
  })
})
