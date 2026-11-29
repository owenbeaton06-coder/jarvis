// Live Gmail tests. Skipped unless real OAuth credentials are provided:
//   GOOGLE_CLIENT_ID=… GOOGLE_CLIENT_SECRET=… GOOGLE_REFRESH_TOKEN=… npm run test:live
// Optional: GMAIL_TEST_SEND_TO=you@gmail.com to also send one test email (to yourself) after approval.
import { describe, expect, it } from 'vitest'
import { GoogleAuth, GMAIL_SCOPES } from '../../src/main/integrations/google/oauth'
import { GmailClient } from '../../src/main/integrations/google/gmail'
import { harness } from '../unit/helpers'

const { GOOGLE_CLIENT_ID: ID, GOOGLE_CLIENT_SECRET: SECRET, GOOGLE_REFRESH_TOKEN: RT, GMAIL_TEST_SEND_TO: SEND_TO } = process.env

describe.skipIf(!ID || !SECRET || !RT)('live Gmail', () => {
  const setup = () => {
    const h = harness()
    h.repos.settings.update({ google: { clientId: ID! } })
    h.vault.set('google_client_secret', SECRET!)
    h.vault.set('google_oauth', JSON.stringify({ refresh_token: RT, access_token: 'expired', expires_at: 0, scope: GMAIL_SCOPES.join(' '), email: null }))
    const auth = new GoogleAuth(h.vault, () => ID!, async () => undefined, () => undefined)
    return { h, auth, g: new GmailClient((f) => auth.accessToken(f)) }
  }

  it('refreshes the token, reads the inbox, searches, reads a thread, and manages a draft', async () => {
    const { h, auth, g } = setup()
    const o = await g.overview() // forces a refresh (stored access token is expired)
    expect(o.email).toMatch(/@/)
    expect(auth.getStatus().connected).toBe(true)
    const inbox = await g.search('in:inbox', 5)
    console.log(`inbox: ${o.unreadInbox} unread / ${o.totalInbox}; fetched ${inbox.messages.length} headers`)
    if (inbox.messages[0]) {
      const t = await g.thread(inbox.messages[0].threadId)
      expect(t.messages.length).toBeGreaterThan(0)
    }
    const d = await g.createDraft({ to: o.email, subject: 'JARVIS live test draft', body: 'Created by the JARVIS test suite. Safe to delete.' })
    expect((await g.drafts()).some((x) => x.id === d.id)).toBe(true)
    if (SEND_TO) {
      // The real tool path: an approval card is raised and explicitly approved here.
      ;(h.registry as unknown as { services: { gmail: () => GmailClient } }).services.gmail = () => g
      const sendDraft = await g.createDraft({ to: SEND_TO, subject: 'JARVIS live test (sent after approval)', body: 'If you can read this, sending works.' })
      const pending = h.registry.execute('gmail_send_draft', { draftId: sendDraft.id }, { conversationId: 1 })
      for (let i = 0; i < 200 && !h.approvals.hasPending; i++) await new Promise((r) => setTimeout(r, 25))
      expect(h.approvals.list()[0].detail).toContain(SEND_TO)
      h.approvals.respondOldest(true)
      expect((await pending).status).toBe('ok')
    }
    await g.deleteDraft(d.id) // clean up the test draft
    expect((await g.drafts()).some((x) => x.id === d.id)).toBe(false)
  }, 120000)
})
