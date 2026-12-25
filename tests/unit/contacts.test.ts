// Contacts Intelligence: deterministic helpers (dates, follow-ups, search, vCard/CSV) and the service on a
// real database — CRUD, validation, interactions, sync bookkeeping, import/export, reminders, and AI that
// only sees stored data, never saves without the user, and is cached.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createRepos } from '../../src/main/db'
import { ContactsService } from '../../src/main/contacts/service'
import { followUps, fromCsvRows, matches, nextOccurrence, normDate, parseVCard, sortContacts, toVCard, upcomingDates, type Contact } from '../../src/shared/contacts'
import { parseCsv } from '../../src/shared/finance/analysis'
import { LOCAL_DEFS } from '../../src/main/sync/entities'
import { RECORD_SCHEMAS } from '../../src/shared/sync'

const TODAY = new Date(2026, 11, 21, 10) // 21 Dec 2026, local time

describe('dates', () => {
  it('normalises dates and rejects impossible ones', () => {
    expect(normDate('2001-03-09')).toBe('2001-03-09')
    expect(normDate('--02-29')).toBe('--02-29')
    expect(normDate('2001-02-30')).toBeNull()
    expect(normDate('')).toBe('')
    expect(normDate('March 9')).toBeNull()
  })
  it('next occurrence, days until and age', () => {
    expect(nextOccurrence('2000-12-21', TODAY)).toEqual({ date: '2026-12-21', days: 0, years: 26 })
    expect(nextOccurrence('1990-12-25', TODAY)).toEqual({ date: '2026-12-25', days: 4, years: 36 })
    expect(nextOccurrence('--01-02', TODAY)).toEqual({ date: '2027-01-02', days: 12, years: null })
  })
  it('29 February falls on 28 February in a common year', () => {
    expect(nextOccurrence('2004-02-29', TODAY)!.date).toBe('2027-02-28')
  })
  it('upcoming dates include custom dates, sorted by days', () => {
    const up = upcomingDates([{ id: 1, name: 'A', photo: '', birthday: '1990-12-25', dates: [{ label: 'Anniversary', date: '2020-12-22' }] }], TODAY, 30)
    expect(up.map((u) => [u.label, u.days, u.turning])).toEqual([
      ['Anniversary', 1, 6],
      ['Birthday', 4, 36]
    ])
  })
})

const base = (o: Partial<Contact>): Contact => ({ id: 1, name: 'X', nickname: '', photo: '', birthday: '', phones: [], emails: [], location: '', address: '', category: 'Friends', company: '', title: '', socials: [], notes: '', tags: [], dates: [], favorite: false, remind: true, summary: '', summaryAt: null, createdAt: '2026-01-01', updatedAt: '2026-01-01', lastInteraction: null, interactionCount: 0, ...o })

describe('search, sort, follow-ups', () => {
  it('matches across fields, accent-insensitive, all words required', () => {
    const c = base({ name: 'Zoë Martin', company: 'Shopify', tags: ['hockey'], phones: [{ label: 'm', value: '+1 (555) 010-2030' }] })
    expect(matches(c, 'zoe shopify')).toBe(true)
    expect(matches(c, '5550102030')).toBe(true)
    expect(matches(c, 'zoe google')).toBe(false)
  })
  it('sorts by next birthday', () => {
    const r = sortContacts([base({ id: 1, name: 'Late', birthday: '--06-01' }), base({ id: 2, name: 'Soon', birthday: '--12-24' }), base({ id: 3, name: 'None' })], 'birthday', TODAY)
    expect(r.map((c) => c.name)).toEqual(['Soon', 'Late', 'None'])
  })
  it('follow-ups need recorded history and respect the cadence', () => {
    const r = followUps([base({ id: 1, name: 'Mom', category: 'Family', lastInteraction: '2026-11-01T12:00:00Z', interactionCount: 3 }), base({ id: 2, name: 'New', category: 'Family' }), base({ id: 3, name: 'Recent', category: 'Family', lastInteraction: '2026-12-15T12:00:00Z', interactionCount: 1 })], TODAY)
    expect(r.map((f) => f.name)).toEqual(['Mom'])
    expect(r[0].reason).toMatch(/50 days ago/)
  })
})

describe('vCard and CSV', () => {
  it('round-trips a contact through vCard', () => {
    const c = base({ name: 'Ann Lee', nickname: 'Annie', birthday: '1999-07-04', phones: [{ label: 'mobile', value: '+1 555 0100' }], emails: [{ label: 'work', value: 'ann@x.com' }], company: 'Acme, Inc.', title: 'CTO', notes: 'Met at\nhackathon; likes chess', tags: ['founder'], category: 'Entrepreneurs' })
    const [p] = parseVCard(toVCard([c]))
    expect(p).toMatchObject({ name: 'Ann Lee', nickname: 'Annie', birthday: '1999-07-04', company: 'Acme, Inc.', title: 'CTO', notes: 'Met at\nhackathon; likes chess', category: 'Entrepreneurs', tags: ['founder'] })
    expect(p.phones![0].value).toBe('+1 555 0100')
    expect(p.emails![0]).toEqual({ label: 'work', value: 'ann@x.com' })
  })
  it('reads an Apple-style vCard with folded lines and no-year birthday', () => {
    const v = 'BEGIN:VCARD\r\nVERSION:3.0\r\nN:Stark;Tony;;;\r\nFN:Tony Stark\r\nitem1.EMAIL;type=INTERNET;type=pref:tony@stark\r\n .com\r\nTEL;type=CELL;type=VOICE;type=pref:(555) 123-4567\r\nBDAY;X-APPLE-OMIT-YEAR=1604:1604-05-29\r\nEND:VCARD'
    const [p] = parseVCard(v)
    expect(p.name).toBe('Tony Stark')
    expect(p.birthday).toBe('--05-29') // never "born in 1604"
    expect(p.emails![0].value).toBe('tony@stark.com')
    expect(p.phones![0]).toEqual({ label: 'cell', value: '(555) 123-4567' })
  })
  it('reads a Google CSV export', () => {
    const rows = parseCsv('First Name,Last Name,E-mail 1 - Value,Phone 1 - Value,Organization Name,Birthday,Labels\nPepper,Potts,pepper@si.com,555 222 3333,Stark Industries,1980-11-02,* myContacts ::: Work\n')
    const [c] = fromCsvRows(rows)
    expect(c).toMatchObject({ name: 'Pepper Potts', company: 'Stark Industries', birthday: '1980-11-02', tags: ['Work'] })
    expect(c.emails![0].value).toBe('pepper@si.com')
  })
})

function rig(ai?: (p: { system: string; prompt: string }) => Promise<string>, now = TODAY) {
  const repos = createRepos(join(mkdtempSync(join(tmpdir(), 'jarvis-contacts-')), 'db.sqlite'))
  const prompts: string[] = []
  const svc = new ContactsService({ db: repos.db.$raw, now: () => now, complete: ai ? async (p) => (prompts.push(p.prompt), ai(p)) : undefined, aiReady: () => !!ai, memories: (q) => repos.memories.search(q, 10).map((m) => m.content) })
  return { repos, svc, prompts }
}

describe('ContactsService', () => {
  it('creates, edits, searches and deletes, with optional fields optional', () => {
    const { svc, repos } = rig()
    const a = svc.create({ name: 'Sam Reid' })
    expect(a).toMatchObject({ name: 'Sam Reid', category: 'Other', phones: [], birthday: '' })
    const b = svc.create({ name: 'Lena Park', category: 'Investors', company: 'North VC', birthday: '1985-12-24', tags: ['seed', 'seed', ' '], emails: [{ label: 'work', value: 'lena@north.vc' }] })
    expect(b.tags).toEqual(['seed'])
    expect(svc.list({ q: 'north' }).map((c) => c.name)).toEqual(['Lena Park'])
    expect(svc.list({ kind: 'professional' }).map((c) => c.name)).toEqual(['Lena Park'])
    expect(svc.update(a.id, { nickname: 'Sammy', category: 'Hockey' })).toMatchObject({ nickname: 'Sammy', category: 'Hockey', name: 'Sam Reid' })
    expect(() => svc.create({ name: '  ' })).toThrow(/needs a name/)
    expect(() => svc.update(a.id, { birthday: '2001-02-30' })).toThrow(/real date/)
    expect(() => svc.update(a.id, { emails: [{ label: 'x', value: 'nope' }] })).toThrow(/not an email/)
    expect(() => svc.update(a.id, { photo: 'data:text/html;base64,AAAA' })).toThrow(/JPEG, PNG or WebP/)
    // Synced like tasks: a uid, a dirty flag, and a tombstone on delete.
    const row = repos.db.$raw.prepare('SELECT uid, dirty FROM contacts WHERE id = ?').get(a.id) as { uid: string; dirty: number }
    expect(row.uid).toMatch(/^[0-9a-f]{32}$/)
    expect(svc.remove(a.id)).toBe(true)
    expect(repos.db.$raw.prepare("SELECT count(*) AS n FROM sync_tombstones WHERE entity = 'contact'").get()).toEqual({ n: 1 })
    expect(() => svc.get(a.id)).toThrow(/no longer exists/)
  })
  it('logs interactions chronologically; deleting a contact removes them', () => {
    const { svc, repos } = rig()
    const c = svc.create({ name: 'Coach Dan', category: 'Coaches' })
    svc.addInteraction({ contactId: c.id, kind: 'call', occurredAt: '2026-10-01T12:00:00Z', summary: 'Season plan' })
    svc.addInteraction({ contactId: c.id, kind: 'meeting', occurredAt: '2026-12-01T12:00:00Z', summary: 'Skills session' })
    expect(svc.get(c.id).interactions.map((i) => i.summary)).toEqual(['Skills session', 'Season plan'])
    expect(svc.list()[0]).toMatchObject({ lastInteraction: '2026-12-01T12:00:00.000Z', interactionCount: 2 })
    const bare = svc.addInteraction({ contactId: c.id, kind: 'other', occurredAt: '2026-09-05', summary: 'date only' })
    expect(new Date(bare.occurredAt).getDate()).toBe(5) // the same day in local time
    svc.deleteInteraction(bare.id)
    expect(() => svc.addInteraction({ contactId: c.id, kind: 'call', occurredAt: 'yesterday-ish', summary: '' })).toThrow(/valid date/)
    svc.remove(c.id)
    expect(repos.db.$raw.prepare('SELECT count(*) AS n FROM contact_interactions').get()).toEqual({ n: 0 })
  })
  it('sync definitions match the record schemas', () => {
    const { svc, repos } = rig()
    const c = svc.create({ name: 'Ann', favorite: true, birthday: '--03-09' })
    for (const entity of ['contact', 'interaction'] as const) {
      const def = LOCAL_DEFS.find((d) => d.entity === entity)!
      if (entity === 'interaction') svc.addInteraction({ contactId: c.id, kind: 'email', occurredAt: '2026-12-01', summary: 'hi' })
      const row = repos.db.$raw.prepare(`SELECT * FROM ${def.table} LIMIT 1`).get() as Record<string, unknown>
      const data = Object.fromEntries(Object.entries(def.columns).map(([f, col]) => [f, def.bools?.includes(f) ? !!row[col] : f === 'contactId' ? 'uid' : row[col]]))
      expect(RECORD_SCHEMAS[entity].safeParse(data).success, entity).toBe(true)
    }
  })
  it('dashboard: counts, upcoming birthdays, reminders, companies, connections', () => {
    const { svc } = rig()
    const a = svc.create({ name: 'Lena Park', category: 'Investors', company: 'North VC', birthday: '1985-12-24' })
    const b = svc.create({ name: 'Raj Patel', category: 'Business Contacts', company: 'north vc', notes: 'Introduced me to Lena Park.' })
    svc.create({ name: 'Mia', category: 'Family' })
    const d = svc.dashboard()
    expect(d).toMatchObject({ total: 3, personal: 1, professional: 2 })
    expect(d.upcoming[0]).toMatchObject({ name: 'Lena Park', days: 3, turning: 41 })
    expect(d.reminders[0].text).toMatch(/Lena Park’s birthday is in 3 days/)
    expect(d.companies[0]).toMatchObject({ company: 'North VC', count: 2 })
    expect(svc.get(a.id).connections[0]).toMatchObject({ id: b.id })
    expect(svc.get(a.id).connections[0].reason).toMatch(/also at north vc · your notes on Raj Patel mention Lena Park/)
  })
  it('birthday reminders fire a week before, the day before and on the day — once each', () => {
    const r = rig(undefined, new Date(2026, 11, 17, 9))
    r.svc.create({ name: 'Lena', birthday: '1985-12-24' })
    r.svc.create({ name: 'Quiet', birthday: '1985-12-24', remind: false })
    expect(r.svc.dueReminders().map((x) => x.title)).toEqual(['Lena’s birthday is in a week'])
    expect(r.svc.dueReminders()).toEqual([])
  })
  it('import preview flags duplicates; commit skips or merges without losing data', () => {
    const { svc } = rig()
    svc.create({ name: 'Ann Lee', company: 'Acme', notes: 'Original' })
    const vcf = toVCard([base({ name: 'Ann Lee', birthday: '1999-07-04', notes: 'From phone' }), base({ name: 'Bo Chen', emails: [{ label: 'work', value: 'bo@x.com' }] })])
    const p = svc.importPreview(vcf)
    expect(p.map((r) => [r.contact.name, r.duplicateOf?.name ?? null])).toEqual([
      ['Ann Lee', 'Ann Lee'],
      ['Bo Chen', null]
    ])
    expect(svc.importCommit(vcf, 'merge')).toEqual({ added: 1, merged: 1, skipped: 0 })
    const ann = svc.list({ q: 'ann' })[0]
    expect(ann).toMatchObject({ company: 'Acme', birthday: '1999-07-04' })
    expect(ann.notes).toBe('Original\n\nFrom phone')
    const json = svc.exportAll('json')
    expect(JSON.parse(json.text).contacts).toHaveLength(2)
    expect(svc.exportAll('csv').text.split('\n')[0]).toMatch(/^Name,Nickname,Category/)
  })
  it('without AI: deterministic summary, pattern-based extraction, and search-based answers', async () => {
    const { svc } = rig()
    const c = svc.create({ name: 'Lena Park', category: 'Investors', notes: 'Her assistant: kim@north.vc or +1 416 555 0199' })
    expect((await svc.summarize(c.id)).ai).toBe(false)
    const ex = await svc.extract(c.id)
    expect(ex.suggestions.map((s) => [s.field, s.value])).toEqual([
      ['email', 'kim@north.vc'],
      ['phone', '+1 416 555 0199']
    ])
    expect(svc.get(c.id).contact.emails).toEqual([]) // nothing saved until the user applies it
    expect((await svc.ask('who is lena?')).contacts).toEqual([{ id: c.id, name: 'Lena Park' }])
  })
  it('AI summary sees only stored data, is cached until the data changes', async () => {
    const r = rig(async () => 'Lena is an investor at North VC.')
    const c = r.svc.create({ name: 'Lena Park', category: 'Investors', company: 'North VC', phones: [{ label: 'm', value: '+1 555 0100' }] })
    r.repos.memories.add('Lena Park prefers morning meetings.', { category: 'person', source: 'user' } as never)
    const s1 = await r.svc.summarize(c.id)
    expect(s1).toMatchObject({ ai: true, cached: false, summary: 'Lena is an investor at North VC.' })
    expect(r.prompts[0]).toContain('prefers morning meetings')
    expect(r.prompts[0]).not.toContain('555 0100') // contact numbers are not sent to the AI
    expect((await r.svc.summarize(c.id)).cached).toBe(true)
    r.svc.update(c.id, { title: 'Partner' })
    expect((await r.svc.summarize(c.id)).cached).toBe(false)
    expect(r.prompts).toHaveLength(2)
  })
  it('AI extraction keeps only items quoted from the notes', async () => {
    const r = rig(async () => JSON.stringify({ suggestions: [{ field: 'birthday', value: '1990-03-09', evidence: 'born March 9 1990' }, { field: 'company', value: 'Invented Corp', evidence: 'works at Invented Corp' }], facts: [{ text: 'Plays goalie', evidence: 'plays goalie' }] }))
    const c = r.svc.create({ name: 'Max', notes: 'Max was born March 9 1990 and plays goalie on Tuesdays.' })
    const ex = await r.svc.extract(c.id)
    expect(ex.suggestions.map((s) => s.field)).toEqual(['birthday'])
    expect(ex.facts.map((f) => f.text)).toEqual(['Plays goalie'])
  })
})
