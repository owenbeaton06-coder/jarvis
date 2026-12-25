// CONTACTS INTELLIGENCE for the brain: look people up, see upcoming birthdays and follow-ups, add
// contacts and log interactions — all against the user's own stored contacts (never invented).
import { z } from 'zod'
import { KIND_LABEL, INTERACTION_KINDS, followUps, upcomingDates, type Contact } from '@shared/contacts'
import { contactBookFor } from '../contacts/books'
import { defineTool, type Tool, type ToolContext } from './registry'

const book = (ctx: ToolContext) => {
  const b = contactBookFor(ctx.repos)
  if (!b) throw new Error('Contacts are not available yet.')
  return b
}
const line = (c: Contact) =>
  `#${c.id} ${c.name}${c.nickname ? ` (“${c.nickname}”)` : ''} — ${c.category}${c.title || c.company ? `, ${[c.title, c.company].filter(Boolean).join(' at ')}` : ''}${c.location ? `, ${c.location}` : ''}${c.birthday ? `; birthday ${c.birthday}` : ''}${c.phones.length ? `; phone ${c.phones.map((p) => p.value).join(', ')}` : ''}${c.emails.length ? `; email ${c.emails.map((e) => e.value).join(', ')}` : ''}${c.tags.length ? `; tags ${c.tags.join(', ')}` : ''}${c.lastInteraction ? `; last interaction ${c.lastInteraction.slice(0, 10)}` : ''}`

export const contactsTools: Tool[] = [
  defineTool({
    name: 'contacts_search',
    description: "Search the user's own contacts (Contacts Intelligence) by name, company, tag, category, location or notes. Returns stored details only; if nobody matches, say so — never invent people or details.",
    schema: z.object({ query: z.string().max(200).default('').describe('words to match; empty lists everyone'), category: z.string().max(60).optional() }),
    risk: 'safe',
    category: 'contacts',
    describe: (i) => ({ title: 'Search contacts', detail: i.query || i.category || 'all' }),
    run: async (i, ctx) => {
      const r = book(ctx).list({ q: i.query || undefined, category: i.category })
      return r.length ? `${r.length} contact(s):\n${r.slice(0, 30).map(line).join('\n')}` : 'No stored contact matches.'
    }
  }),
  defineTool({
    name: 'contact_get',
    description: 'Full stored profile of one contact by id: details, notes, important dates, interaction history (newest first), connections, and memories that name them.',
    schema: z.object({ id: z.number().int().positive() }),
    risk: 'safe',
    category: 'contacts',
    describe: (i) => ({ title: 'Open contact', detail: `#${i.id}` }),
    run: async (i, ctx) => {
      const d = book(ctx).get(i.id)
      return [line(d.contact), d.contact.notes ? `Notes: ${d.contact.notes}` : '', d.contact.dates.length ? `Dates: ${d.contact.dates.map((x) => `${x.label} ${x.date}`).join(', ')}` : '', d.upcoming.length ? `Next: ${d.upcoming.map((u) => `${u.label} ${u.date} (${u.days} days${u.turning ? `, ${u.turning}` : ''})`).join('; ')}` : '', d.interactions.length ? `Interactions:\n${d.interactions.slice(0, 20).map((x) => `- ${x.occurredAt.slice(0, 10)} ${KIND_LABEL[x.kind]}: ${x.summary}`).join('\n')}` : 'No interactions recorded.', d.connections.length ? `Connections: ${d.connections.map((x) => `${x.name} (${x.reason})`).join('; ')}` : '', d.memories.length ? `Memories: ${d.memories.join(' | ')}` : '', d.followUp ? `Follow-up: ${d.followUp.reason}` : ''].filter(Boolean).join('\n')
    }
  }),
  defineTool({
    name: 'contacts_upcoming',
    description: 'Upcoming birthdays and important dates of the user’s contacts, and overdue follow-ups based on the recorded interaction history.',
    schema: z.object({ days: z.number().int().min(1).max(366).default(30) }),
    risk: 'safe',
    category: 'contacts',
    describe: (i) => ({ title: 'Upcoming contact dates', detail: `next ${i.days} days` }),
    run: async (i, ctx) => {
      const all = book(ctx).list()
      const up = upcomingDates(all, new Date(), i.days)
      const fu = followUps(all, new Date()).slice(0, 10)
      return [up.length ? `Dates in the next ${i.days} days:\n${up.map((u) => `- ${u.name}: ${u.label} ${u.date} (${u.days === 0 ? 'today' : `in ${u.days} days`}${u.turning ? `, ${u.turning}` : ''})`).join('\n')}` : `No birthdays or saved dates in the next ${i.days} days.`, fu.length ? `Follow-ups:\n${fu.map((f) => `- ${f.name}: ${f.reason}`).join('\n')}` : 'No overdue follow-ups.'].join('\n\n')
    }
  }),
  defineTool({
    name: 'contact_add',
    description: 'Add a person to the user’s contacts with only the details the user gave (everything but the name is optional).',
    schema: z.object({ name: z.string().min(1).max(200), category: z.string().max(60).optional(), company: z.string().max(200).optional(), title: z.string().max(200).optional(), birthday: z.string().max(10).optional().describe('YYYY-MM-DD, or --MM-DD without a year'), phone: z.string().max(60).optional(), email: z.string().max(200).optional(), location: z.string().max(300).optional(), notes: z.string().max(4000).optional(), tags: z.array(z.string().max(40)).max(20).optional() }),
    risk: 'confirm',
    category: 'contacts',
    describe: (i) => ({ title: 'Add contact', detail: [i.name, i.category, i.company, i.birthday].filter(Boolean).join(' · ') }),
    run: async (i, ctx) => {
      const c = book(ctx).create({ name: i.name, category: i.category, company: i.company, title: i.title, birthday: i.birthday, phones: i.phone ? [{ label: 'mobile', value: i.phone }] : undefined, emails: i.email ? [{ label: 'email', value: i.email }] : undefined, location: i.location, notes: i.notes, tags: i.tags })
      ctx.emit({ type: 'data-changed', entity: 'contacts' })
      return { text: `Added contact #${c.id}: ${line(c)}`, summary: `Contact: ${c.name}` }
    }
  }),
  defineTool({
    name: 'contact_log_interaction',
    description: 'Record an interaction with a contact (meeting, call, message, email, event or other) with its date and a short description of what happened, as the user described it.',
    schema: z.object({ id: z.number().int().positive().describe('contact id from contacts_search'), kind: z.enum(INTERACTION_KINDS), date: z.string().max(40).describe('ISO date or date-time; today if the user did not say'), summary: z.string().max(4000) }),
    risk: 'confirm',
    category: 'contacts',
    describe: (i) => ({ title: 'Log interaction', detail: `#${i.id} · ${KIND_LABEL[i.kind]} · ${i.date}\n${i.summary}` }),
    run: async (i, ctx) => {
      const x = book(ctx).addInteraction({ contactId: i.id, kind: i.kind, occurredAt: i.date, summary: i.summary })
      ctx.emit({ type: 'data-changed', entity: 'contacts' })
      return { text: `Logged ${KIND_LABEL[x.kind].toLowerCase()} on ${x.occurredAt.slice(0, 10)} for contact #${i.id}.`, summary: 'Interaction logged' }
    }
  })
]
