// Accounts, keys, mail, calendar and plugins. What the screens can ask for; the work happens in the services on `jarvis`.
import type { MainEvent } from '@shared/types'
import { z } from 'zod'
import { PLUGIN_IDS } from '@shared/plugins'
import type { Handlers } from '../core/handlers'
import type { JarvisApp } from '../app'
import { openStripe } from './common'

export function connectionsHandlers(jarvis: JarvisApp) {
  const r = jarvis.repos
  const changed = (entity: Extract<MainEvent, { type: 'data-changed' }>['entity']) => jarvis.emit({ type: 'data-changed', entity })
  return {
    'secrets.status': () => jarvis.vault.status(),
    'secrets.set': (name, value) => {
      const st = jarvis.vault.set(name, value)
      void jarvis.account.keyChanged(name, value.trim() || null)
      void jarvis.providers.refresh()
      if (name === 'twelvedata' || name === 'alphavantage') {
        jarvis.ensureMarketJob()
        // A new key prices the holdings right away (even outside market hours), after checking it.
        if (value.trim())
          void (name === 'twelvedata' ? jarvis.market.connect() : jarvis.market.connectAlphaVantage())
            .then(() => jarvis.market.refreshPortfolio())
            .catch((e) => jarvis.log(`${name} connect/refresh failed`, e))
      }
      if (name === 'groq' && jarvis.settings.voice.stt === 'groq') void jarvis.voiceServices.verifyStt()
      return st
    },
    'secrets.clear': (name) => {
      const st = jarvis.vault.clear(name)
      if (name === 'twelvedata' || name === 'alphavantage') jarvis.ensureMarketJob()
      void jarvis.account.keyChanged(name, null)
      void jarvis.providers.refresh()
      return st
    },
    'google.status': () => ({ gmail: jarvis.google.refreshStatus(), calendar: jarvis.googleCalendar.refreshStatus() }),
    'google.setClient': (clientId, clientSecret) => {
      r.settings.update({ google: { clientId: clientId.trim() } })
      if (clientSecret.trim()) jarvis.vault.set('google_client_secret', clientSecret.trim())
      return { gmail: jarvis.google.refreshStatus(), calendar: jarvis.googleCalendar.refreshStatus() }
    },
    'google.connect': async (service) => {
      const st = await (service === 'calendar' ? jarvis.googleCalendar : jarvis.google).connect()
      changed(service === 'calendar' ? 'calendar' : 'mail')
      return st
    },
    'google.cancel': (service) => (service === 'calendar' ? jarvis.googleCalendar : jarvis.google).cancel(),
    'google.disconnect': async (service) => {
      const st = await (service === 'calendar' ? jarvis.googleCalendar : jarvis.google).disconnect()
      changed(service === 'calendar' ? 'calendar' : 'mail')
      return st
    },
    'mail.overview': () => jarvis.gmail().overview(),
    'mail.priority': (days) => jarvis.gmail().priority({ days: days ?? 3, people: r.memories.retrievable().filter((m) => m.category === 'person').map((m) => m.content) }),
    'mail.search': (q, max, pageToken) => jarvis.gmail().search(q, max ?? 25, pageToken),
    'mail.message': (id) => jarvis.gmail().message(id),
    'mail.thread': (id) => jarvis.gmail().thread(id),
    'mail.drafts': () => jarvis.gmail().drafts(30),
    'mail.createDraft': async (d) => {
      const g = jarvis.gmail()
      const replyTo = d.replyToId ? await g.message(d.replyToId) : undefined
      const out = await g.createDraft({ to: d.to, cc: d.cc, subject: d.subject, body: d.body, replyTo })
      r.activity.log({ tool: 'gmail_create_draft', args: { source: 'interface', reply: !!replyTo }, status: 'ok', approvedBy: 'user', result: 'Draft created (not sent)' })
      changed('mail')
      return out
    },
    'mail.updateDraft': async (id, d) => {
      const out = await jarvis.gmail().updateDraft(id, d)
      changed('mail')
      return out
    },
    'mail.deleteDraft': async (id) => {
      await jarvis.gmail().deleteDraft(id)
      r.activity.log({ tool: 'gmail_delete_draft', args: { source: 'interface' }, status: 'ok', approvedBy: 'user', result: 'Draft discarded' })
      changed('mail')
    },
    /** Sending from the interface: the renderer shows a confirmation dialog with the full draft first. */
    'mail.sendDraft': async (id) => {
      const res = await jarvis.gmail().sendDraft(id)
      r.activity.log({ tool: 'gmail_send_draft', args: { source: 'interface' }, status: 'ok', approvedBy: 'user', result: 'Email sent (confirmed in interface)' })
      changed('mail')
      changed('activity')
      return res
    },
    'account.status': () => jarvis.account.status(),
    'account.signIn': (email, password) => jarvis.account.signIn(email.trim(), password),
    'account.signUp': (email, password, name) => jarvis.account.signUp(email.trim(), password, name),
    'account.resetPassword': (email) => jarvis.account.resetPassword(email.trim()),
    'account.signOut': () => jarvis.account.signOut(),
    'account.resolveChoice': (mode) => jarvis.account.resolveChoice(mode),
    'account.syncNow': () => jarvis.account.syncNow(),
    'account.details': () => jarvis.account.details(),
    'account.updateProfile': (name) => jarvis.account.updateProfile(name),
    'account.changePassword': (current, next) => jarvis.account.changePassword(current, next),
    'account.changeEmail': (email) => jarvis.account.changeEmail(email),
    'account.revokeSession': (id) => jarvis.account.revokeSession(id),
    'account.revokeDevice': (id) => jarvis.account.revokeDevice(id),
    'account.signOutOthers': () => jarvis.account.signOutOthers(),
    'account.deleteAccount': (password) => jarvis.account.deleteAccount(password),
    'billing.status': () => jarvis.account.billing(),
    'billing.checkout': async (plan) => {
      const r = await jarvis.account.checkout(plan)
      await openStripe(r.url)
      return r
    },
    'billing.portal': async () => {
      const r = await jarvis.account.portal()
      await openStripe(r.url)
      return r
    },
    'calendar.upcoming': async (days) => {
      const start = new Date()
      start.setHours(0, 0, 0, 0)
      return jarvis.calendar().events(start, new Date(start.getTime() + (days ?? 1) * 86400000))
    },
    'reminders.list': () => jarvis.native.reminders(false),
    'integrations.status': () => jarvis.integrationStatus(),
    'integrations.requestCalendarAccess': (which) => jarvis.requestMacAccess(which),
    'plugins.list': () => jarvis.plugins.list(),
    'plugins.get': (id) => jarvis.plugins.info(z.enum(PLUGIN_IDS).parse(id)),
    'plugins.configure': (id, values) => jarvis.plugins.configure(z.enum(PLUGIN_IDS).parse(id), z.record(z.string(), z.string().max(20000)).parse(values)),
    'plugins.connect': (id, method) => jarvis.plugins.connect(z.enum(PLUGIN_IDS).parse(id), z.enum(['mac', 'api', 'oauth']).optional().parse(method)),
    'plugins.cancel': (id) => jarvis.plugins.cancel(z.enum(PLUGIN_IDS).parse(id)),
    'plugins.disconnect': (id) => jarvis.plugins.disconnect(z.enum(PLUGIN_IDS).parse(id)),
    'plugins.test': (id) => jarvis.plugins.test(z.enum(PLUGIN_IDS).parse(id)),
    'plugins.sync': (id) => jarvis.plugins.sync(z.enum(PLUGIN_IDS).parse(id)),
    'mac.status': () => ({ online: true, name: null, access: jarvis.settings.remote.access }),
    'mac.view': () => {
      throw new Error('This is the Mac.')
    }
  } satisfies Partial<Handlers>
}
