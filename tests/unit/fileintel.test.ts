// File Intelligence on made-up files in a throwaway folder: reading real formats, finding, following changes,
// duplicates, relationships, plans with approval and undo, and what must never happen.
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import * as F from '@shared/fileintel'
import { DocumentService } from '../../src/main/documents/service'
import { macAdapter, windowsAdapter } from '../../src/main/files/platform'
import { readAny, ReadError } from '../../src/main/files/readers'
import { FileIntel } from '../../src/main/files/service'
import { NativeBridge } from '../../src/main/integrations/native'
import { harness } from './helpers'

const NOW = new Date(2026, 11, 24, 12)
const dirs: string[] = []
const tmp = () => { const d = realpathSync(mkdtempSync(join(tmpdir(), 'fi-'))); dirs.push(d); return d }
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })))
/** A real zip made by the system’s own tool. */
function zip(path: string, files: Record<string, string>): void {
  const d = tmp()
  for (const [n, t] of Object.entries(files)) { mkdirSync(join(d, n, '..'), { recursive: true }); writeFileSync(join(d, n), t) }
  execFileSync('/usr/bin/zip', ['-qr', path, '.'], { cwd: d })
}
const xlsx = (path: string, rows: (string | number)[][], sheet = 'Budget') =>
  zip(path, {
    'xl/workbook.xml': `<workbook><sheets><sheet name="${sheet}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/styles.xml': '<styleSheet><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>',
    'xl/worksheets/sheet1.xml': `<worksheet><sheetData>${rows.map((r, i) => `<row r="${i + 1}">${r.map((c, j) => typeof c === 'number' ? `<c r="${String.fromCharCode(65 + j)}${i + 1}"><v>${c}</v></c>` : c.startsWith('date:') ? `<c r="${String.fromCharCode(65 + j)}${i + 1}" s="1"><v>${c.slice(5)}</v></c>` : `<c r="${String.fromCharCode(65 + j)}${i + 1}" t="inlineStr"><is><t>${c}</t></is></c>`).join('')}</row>`).join('')}</sheetData></worksheet>`
  })
const docx = (path: string, paras: string[]) => zip(path, { 'word/document.xml': `<w:document><w:body>${paras.map((p) => `<w:p><w:r><w:t>${p}</w:t></w:r></w:p>`).join('')}</w:body></w:document>` })
const pptx = (path: string, slides: string[][]) => zip(path, { 'ppt/presentation.xml': '<p/>', ...Object.fromEntries(slides.map((s, i) => [`ppt/slides/slide${i + 1}.xml`, `<p:sld>${s.map((t) => `<a:p><a:r><a:t>${t}</a:t></a:r></a:p>`).join('')}</p:sld>`])) })
const noNative = { available: false } as unknown as NativeBridge

describe('understanding a search', () => {
  const q = (s: string, f: string[] = []) => F.parseQuery(s, NOW, f)
  it('reads the five example searches', () => {
    expect(q('Find every document related to JARVIS').text).toBe('JARVIS')
    const fin = q('Show my latest financial spreadsheets')
    expect(fin).toMatchObject({ text: 'financial', sort: 'newest', filters: { types: ['spreadsheet'] } })
    expect(q('Find presentations about artificial intelligence')).toMatchObject({ text: 'artificial intelligence', filters: { types: ['presentation'] } })
    expect(q('Find PDFs containing information about planetary discoveries')).toMatchObject({ text: 'planetary discoveries', filters: { types: ['pdf'] } })
    const m = q('Show documents I modified last month')
    expect(m.text).toBe('')
    expect(new Date(m.filters.from!)).toEqual(new Date(2026, 10, 1))
    expect(new Date(m.filters.to!)).toEqual(new Date(2026, 11, 1))
    expect(m.filters.dateField).toBe('modified')
  })
  it('reads places, sizes, dates and exact names', () => {
    expect(q('invoices in Downloads', ['/u/me/Downloads'])).toMatchObject({ text: 'invoices', filters: { folder: '/u/me/Downloads' } })
    expect(q('videos larger than 2 GB').filters).toMatchObject({ types: ['video'], minSize: 2e9 })
    expect(q('photos created in 2024').filters).toMatchObject({ dateField: 'created', from: new Date(2024, 0, 1).toISOString() })
    expect(q('find report final.docx').exactName).toBe('final.docx')
    expect(q('open "Report Final.docx"').exactName).toBe('Report Final.docx')
    expect(new Date(q('files from the past 3 weeks').filters.from!)).toEqual(new Date(2026, 11, 3))
  })
})

describe('reading what is inside', () => {
  const opt = { native: noNative, ocr: true, platform: 'darwin' as const }
  const state = (p: Promise<unknown>) => p.then(() => 'read', (e) => (e instanceof ReadError ? e.state : `other: ${String(e)}`))
  it('reads Word, Excel, PowerPoint, CSV, web pages and archives without other programs', async () => {
    const d = tmp()
    docx(join(d, 'a.docx'), ['Lease agreement', 'Rent is $1,200 &amp; due monthly.'])
    expect((await readAny(join(d, 'a.docx'), opt)).text).toContain('Rent is $1,200 & due monthly.')
    xlsx(join(d, 'b.xlsx'), [['Item', 'Cost', 'When'], ['Desk', 250, 'date:46000'], ['Chair', 99.5, 'date:46001']])
    const x = await readAny(join(d, 'b.xlsx'), opt)
    expect(x.tables[0]).toEqual({ name: 'Budget', rows: [['Item', 'Cost', 'When'], ['Desk', '250', '2025-12-09'], ['Chair', '99.5', '2025-12-10']] })
    pptx(join(d, 'c.pptx'), [['Neural networks'], ['Thank you']])
    expect((await readAny(join(d, 'c.pptx'), opt)).text).toMatch(/Page 1 ---\nNeural networks[\s\S]*Page 2 ---\nThank you/)
    writeFileSync(join(d, 'd.html'), '<html><head><title>x</title></head><body><script>bad()</script><p>Hello</p><p>World</p></body></html>')
    expect((await readAny(join(d, 'd.html'), opt)).text).toBe('Hello\nWorld')
    zip(join(d, 'e.zip'), { 'inside/plan.txt': 'x' })
    expect((await readAny(join(d, 'e.zip'), opt)).text).toContain('inside/plan.txt')
  })
  it('says why when a file cannot be read, and never crashes', async () => {
    const d = tmp()
    const w = (n: string, b: string | Buffer) => (writeFileSync(join(d, n), b), join(d, n))
    expect(await state(readAny(w('cut.docx', 'PK not really'), opt))).toBe('corrupt')
    expect(await state(readAny(w('fake.pdf', 'hello'), opt))).toBe('corrupt')
    expect(await state(readAny(w('locked.xlsx', Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0]), Buffer.alloc(600)])), opt))).toBe('locked')
    expect(await state(readAny(w('old.xls', 'x'), opt))).toBe('unsupported')
    expect(await state(readAny(w('thing.bin', Buffer.from([1, 0, 2, 0])), opt))).toBe('unsupported')
    expect(await state(readAny(w('empty.txt', ''), opt))).toBe('no-text')
    zip(join(d, 'wrong.docx'), { 'other.txt': 'x' })
    expect(await state(readAny(join(d, 'wrong.docx'), opt))).toBe('corrupt')
    // A damaged zip directory with absurd numbers must not be believed.
    const z = readFileSync(join(d, 'wrong.docx'))
    z.writeUInt32LE(0xfffffff0, z.length - 10)
    expect(await state(readAny(w('huge.docx', z), opt))).toBe('corrupt')
  })
})

describe('text, tables, comparisons and privacy', () => {
  it('finds sensitive content by kind and leaves ordinary numbers alone', () => {
    expect(F.sensitiveKinds('notes.txt', 'card 4111 1111 1111 1111 exp 12/30')).toEqual(['payment card'])
    expect(F.sensitiveKinds('notes.txt', 'order 4111 1111 1111 1112')).toEqual([])
    expect(F.sensitiveKinds('x.txt', 'password: hunter22')).toEqual(['password'])
    expect(F.sensitiveKinds('server.pem')).toEqual(['key or certificate'])
    expect(F.sensitiveKinds('passport scan.jpg')).toEqual(['identity document'])
    expect(F.sensitiveKinds('essay.docx', 'The history of the password as an idea is long. In 2024 there were 1234567890123 of them.')).toEqual([])
  })
  it('finds dates and deadlines, and skips ones whose order is unclear', () => {
    const d = F.datesOf('Signed on March 3, 2026.\nRent is due no later than 1 April 2026.\nSeen 03/04/2026. Bad: 2026-13-45. ISO 2026-05-06.')
    expect(d.map((x) => [x.iso, x.deadline])).toEqual([['2026-04-01', true], ['2026-03-03', false], ['2026-05-06', false]])
  })
  it('works out tables without counting the total row twice', () => {
    const t = F.analyzeTable('S', [['Month', 'Cost'], ...Array.from({ length: 10 }, (_, i) => [`M${i}`, String(100 + i)]), ['Big', '$9,000'], ['Total', '10045']])
    expect(t.columns[1]).toMatchObject({ kind: 'number', sum: 10045, min: 100, max: 9000 })
    expect(t.notes.join()).toContain('9,000 (row 12)')
    expect(F.parseCsv('a,"b, ""c""",d\n1,2,3\n')).toEqual([['a', 'b, "c"', 'd'], ['1', '2', '3']])
  })
  it('compares two versions: changed figures are not lost among added and removed lines', () => {
    const c = F.compareTexts('Rent is $1,200 per month.\nPets are allowed.\nThe lease lasts one year.', 'Rent is $1,350 per month.\nThe lease lasts one year.\nParking is included.')
    expect(c.changedNumbers).toEqual([{ label: 'Rent is $1,200 per month.', from: '$1,200', to: '$1,350' }])
    expect(c.added).toEqual(['Parking is included.'])
    expect(c.removed).toEqual(['Pets are allowed.'])
    expect(F.compareTexts('Same words here.', 'Same words here.').similarity).toBe(1)
    expect(F.compareTexts('Rent is 1200.', 'Rent is 1350.').similarity).toBeLessThan(1)
  })
  it('groups near-identical texts and pictures only', () => {
    const base = Array.from({ length: 300 }, (_, i) => `word${(i * 7919) % 997}`)
    const alt = [...base]; alt[50] = 'changed'; alt[200] = 'other'
    const diff = Array.from({ length: 300 }, (_, i) => `term${(i * 6007) % 991}`)
    const sig = (w: string[]) => F.signature(w.join(' '))!
    const g = F.nearGroups([{ id: 1, sig: sig(base) }, { id: 2, sig: sig(alt) }, { id: 3, sig: sig(diff) }])
    expect(g.map((x) => x.ids)).toEqual([[1, 2]])
    expect(g[0].similarity).toBeGreaterThan(0.8)
    expect(F.hamming('ffff0000ffff0000', 'fffe0000ffff0001')).toBe(2)
    expect(F.imageGroups([{ id: 1, phash: 'ffff0000ffff0000' }, { id: 2, phash: 'fffe0000ffff0001' }, { id: 3, phash: '0f0f0f0f0f0f0f0f' }, { id: 4, phash: '0000000000000000' }, { id: 5, phash: '0000000000000001' }]).map((x) => x.ids)).toEqual([[1, 2]])
  })
  it('refuses system and private folders on both systems', () => {
    const m = macAdapter('/Users/me'), w = windowsAdapter('C:\\Users\\Me')
    for (const p of ['/', '/Users/me', '/System/x', '/Library', '/Users/me/Library/Mail', '/Users/me/.ssh', '/etc']) expect(m.refuse(p), p).toBeTruthy()
    for (const p of ['/Users/me/Documents', '/Volumes/Disk/Files', '/Users/me/Library/CloudStorage/Drive']) expect(m.refuse(p), p).toBeNull()
    for (const p of ['C:\\', 'c:\\users\\me', 'C:\\Windows\\System32', 'C:\\Program Files (x86)\\A', 'C:\\Users\\Me\\AppData\\Local', 'C:\\USERS\\me\\.ssh']) expect(w.refuse(p), p).toBeTruthy()
    for (const p of ['C:\\Users\\Me\\Documents', 'D:\\Photos']) expect(w.refuse(p), p).toBeNull()
    expect(w.inside('C:\\Users\\Me\\Docs', 'c:\\users\\me\\docs\\A.txt')).toBe(true)
    expect(w.inside('C:\\Users\\Me\\Docs', 'C:\\Users\\Me\\Docs2\\A.txt')).toBe(false)
    expect(m.cloudOnly({ size: 10, blocks: 0 })).toBe(true)
    expect(F.excluded('/a/b/secret/x.txt', ['secret'])).toBe(true)
    expect(F.excluded('/a/b/x.tmp', ['*.tmp'])).toBe(true)
    expect(F.excluded('/a/bc/x', ['/a/b'])).toBe(false)
  })
})

describe('the index, end to end', () => {
  const h = harness()
  const home = tmp()
  const docs = join(home, 'Papers')
  const trash = join(home, '.Trash')
  const sent: string[] = []
  let D: DocumentService
  let I: FileIntel
  const put = (n: string, t: string | Buffer, days = 0) => { const p = join(docs, n); mkdirSync(join(p, '..'), { recursive: true }); writeFileSync(p, t); if (days) { const at = new Date(Date.now() - days * 864e5); utimesSync(p, at, at) } return p }
  const names = async (q: string, f: F.FiFilters = {}) => (await I.search(q, f)).hits.map((x) => x.file.name)
  const id = (n: string) => (h.repos.db.$raw.prepare('SELECT id FROM doc_files WHERE name = ?').get(n) as { id: number }).id
  const lease = 'Lease agreement for the flat on Maple Street.\n\nThe monthly rent is 1200 dollars, payable to Harbour Property Group on the first day of each month.\n\nThe tenant must give notice no later than June 1, 2027 to end the agreement. Pets are allowed with written permission from the landlord. The landlord keeps the heating and plumbing in good order, and the tenant keeps the flat clean and reports any damage quickly.'

  beforeAll(async () => {
    mkdirSync(docs, { recursive: true })
    mkdirSync(trash)
    put('Lease v1.txt', lease, 40)
    put('Lease v2.txt', lease.replace('1200', '1350'), 3)
    put('exoplanets.md', 'Astronomers have confirmed several new worlds orbiting distant stars.\n\nThe telescope measured the tiny dip in light as each planet crossed its sun. One rocky world may hold liquid water.', 5)
    put('garden.txt', 'Tomatoes need full sun and regular watering through the summer months.', 200)
    put('Downloads/garden (1).txt', 'Tomatoes need full sun and regular watering through the summer months.', 100)
    xlsx(join(docs, 'household budget.xlsx'), [['Month', 'Rent', 'Savings account'], ['January', 1200, 48211], ['February', 1200, 48950], ['March', 1200, 51873]])
    put('money review.txt', 'Yearly review of our household budget. The savings account stood at 48211 in January, 48950 in February and 51873 in March, which is steady progress on the family finances.', 2)
    pptx(join(docs, 'AI talk.pptx'), [['Artificial intelligence for beginners'], ['Machine learning finds patterns in data']])
    put('bank login.txt', 'password: correct-horse-battery', 1)
    put('broken.docx', 'nope')
    put('node_modules/lib/readme.md', 'never index this')
    put('.hidden.txt', 'never index this either')
    put('Setup.dmg', 'installer', 60)
    h.repos.settings.update({ allowedFolders: [docs] })
    D = new DocumentService({ db: h.repos.db, homeDir: '/nowhere', emit: () => undefined, log: () => undefined, trash: async (p) => renameSync(p, join(trash, p.split('/').pop()!)), judge: async () => { sent.push('judge'); return [] }, blocked: () => I.blocked() })
    ;(D as unknown as { d: { homeDir: string } }).d.homeDir = home
    I = new FileIntel({ db: h.repos.db.$raw, native: noNative, homeDir: home, settings: () => h.repos.settings.get(), updateSettings: (p) => void h.repos.settings.update(p), model: () => h.memory.embeddingModel(), documents: () => D, log: (m, e) => console.error(m, e), ai: { info: () => ({ ready: true, label: 'Test AI' }), complete: async (p) => (sent.push(p.prompt), 'ok') } })
    I.setSettings({ gentle: false })
    await I.index.reindex()
  }, 60_000)

  it('indexes only what it should, and treats the first look as nothing new', () => {
    const d = I.dashboard()
    expect(d.files).toBe(11)
    expect(d.events).toEqual([])
    expect(d.progress.lastError).toBeNull()
    expect(I.problems().map((p) => [p.state, p.files.map((f) => f.name)])).toEqual(expect.arrayContaining([['corrupt', ['broken.docx']], ['withheld', ['bank login.txt']]]))
    expect(d.types.reduce((t, x) => t + x.n, 0)).toBe(11)
    expect(d.bytes).toBe(d.types.reduce((t, x) => t + x.bytes, 0))
  })
  it('finds by name, words, meaning, type and date, and says why', async () => {
    expect((await names('garden.txt'))[0]).toBe('garden.txt')
    expect((await names('Maple Street')).slice(0, 2).sort()).toEqual(['Lease v1.txt', 'Lease v2.txt'])
    const planets = await I.search('planetary discoveries')
    expect(planets.semantic).toBe(true)
    expect(planets.hits[0].file.name).toBe('exoplanets.md')
    expect(planets.hits[0].reasons.join()).toMatch(/Close in meaning/)
    expect(planets.hits[0].passage).toMatch(/planet|worlds/)
    expect(await names('presentations about artificial intelligence')).toEqual(['AI talk.pptx'])
    expect((await names('my latest financial spreadsheets'))[0]).toBe('household budget.xlsx')
    const old = await names('files modified before 2000')
    expect(old).toEqual([])
    expect(await names('the largest files in Downloads')).toEqual(['garden (1).txt'])
    expect((await names('', { types: ['presentation'] }))).toEqual(['AI talk.pptx'])
  })
  it('keeps sensitive text out of the index, out of answers and away from the AI', async () => {
    expect(h.repos.db.$raw.prepare("SELECT count(*) AS n FROM doc_chunks WHERE text LIKE '%correct-horse%'").get()).toEqual({ n: 0 })
    expect((await names('correct-horse-battery'))).not.toContain('bank login.txt')
    await expect(I.aiReport([id('bank login.txt')], 'summary', true)).rejects.toThrow(/sensitive/)
    await expect(I.aiReport([id('garden.txt')], 'summary', false)).rejects.toThrow(/Confirm first/)
    await expect(I.ask('what is the rent?', null, { ai: true })).rejects.toThrow(/Confirm first/)
    expect(sent).toEqual([])
    await I.aiReport([id('garden.txt')], 'summary', true)
    expect(sent).toHaveLength(1)
    expect(I.auditLog()[0]).toMatchObject({ action: 'sent to AI' })
  })
  it('answers across documents with sources, and reads dates, people and tables', async () => {
    const a = await I.ask('How much is the monthly rent?', [id('Lease v1.txt'), id('Lease v2.txt')])
    expect(a.answer).toMatch(/1200/)
    expect(a.answer).toMatch(/1350/)
    expect(a.sources).toHaveLength(2)
    const x = await I.insight(id('Lease v1.txt'))
    expect(x.dates[0]).toMatchObject({ iso: '2027-06-01', deadline: true })
    expect(x.organizations).toContain('Harbour Property Group')
    expect(x.summary.length).toBeGreaterThan(0)
    expect(x.summary.every((s) => lease.replace(/\s+/g, ' ').includes(s))).toBe(true)
    const b = await I.insight(id('household budget.xlsx'))
    expect(b.tables[0].columns[1]).toMatchObject({ name: 'Rent', sum: 3600 })
    expect((await I.compare(id('Lease v1.txt'), id('Lease v2.txt'))).changedNumbers[0]).toMatchObject({ from: '1200', to: '1350' })
  })
  it('links versions, matching figures and shared names, each with a reason', () => {
    const kinds = (n: string) => I.linksOf(id(n)).map((l) => l.kind)
    expect(kinds('Lease v1.txt')).toContain('version')
    expect(kinds('household budget.xlsx')).toContain('data')
    expect(I.map().links.every((l) => l.why.length > 5)).toBe(true)
  })
  it('finds copies and versions, and suggests keeping the tidy one', () => {
    const [g] = I.duplicates('exact')
    expect(g.files).toHaveLength(2)
    expect(I.file(g.keep).name).toBe('garden.txt')
    expect(g.wasted).toBe(statSync(join(docs, 'garden.txt')).size)
    expect(I.duplicates('version').some((v) => v.files.some((f) => f.name === 'Lease v1.txt'))).toBe(true)
    expect(I.unneeded().map((u) => u.file.name)).toEqual(['Setup.dmg'])
  })
  it('removes a copy only with permission, a plan and approval, checks again first, and can undo', async () => {
    const [g] = I.duplicates('exact')
    const drop = g.files.filter((f) => f.id !== g.keep).map((f) => f.id)
    expect(() => I.planTrash(drop, g.keep, 'x')).toThrow(/May organize/)
    await I.setFolder(docs, { organize: true })
    expect(() => I.planTrash([g.keep], g.keep, 'x')).toThrow(/Keep at least one/)
    const copy = join(docs, 'Downloads/garden (1).txt')
    const b = I.planTrash(drop, g.keep, 'Remove identical copies')
    expect(existsSync(copy)).toBe(true)
    // Without approval nothing runs, even when asked to use judgment.
    await D.execute(b.id, { delegated: true })
    expect(existsSync(copy)).toBe(true)
    // Read-only mode stops an approved plan too.
    I.setSettings({ readOnly: true })
    await expect(D.execute(b.id, { delegated: false, approveAll: true })).rejects.toThrow(/Read-only/)
    I.setSettings({ readOnly: false })
    // The kept file changed after the plan was made: the copy is no longer a copy.
    const keep = join(docs, 'garden.txt'), was = readFileSync(keep)
    writeFileSync(keep, 'something else entirely')
    const r = await D.execute(b.id, { delegated: false, approveAll: true })
    expect(r.ops[0]).toMatchObject({ status: 'failed' })
    expect(existsSync(copy)).toBe(true)
    writeFileSync(keep, was)
    const ok = await D.execute(I.planTrash(drop, g.keep, 'Remove identical copies').id, { delegated: false, approveAll: true })
    expect(ok.ops[0].status).toBe('done')
    expect(existsSync(copy)).toBe(false)
    const u = await D.undo(ok.id)
    expect(u).toEqual({ restored: 1, problems: [] })
    expect(existsSync(copy)).toBe(true)
  })
  it('plans tidying and grouping without an AI and without touching anything', async () => {
    const before = sent.length
    const p = await I.planOrganize(docs)
    expect(p.status).toBe('planned')
    expect(p.planner).toBe('rules')
    expect(sent.length).toBe(before)
    const g = I.planGroup([id('Lease v1.txt'), id('Lease v2.txt')], 'Flat / lease')
    expect(g.ops.map((o) => o.kind)).toEqual(['mkdir', 'move', 'move'])
    expect(existsSync(join(docs, 'Flat - lease'))).toBe(false)
    await D.execute(g.id, { delegated: false, approve: g.ops.map((o) => o.id) })
    expect(existsSync(join(docs, 'Flat - lease', 'Lease v1.txt'))).toBe(true)
    await D.undo(g.id)
    expect(existsSync(join(docs, 'Lease v1.txt'))).toBe(true)
  })
  it('notices new, changed, moved and deleted files, reading only what changed', async () => {
    await I.index.reindex()
    h.repos.db.$raw.prepare('DELETE FROM fi_events').run()
    const moved = id('exoplanets.md')
    renameSync(join(docs, 'exoplanets.md'), join(docs, 'Downloads', 'new worlds.md'))
    put('fresh.txt', 'A brand new note about sailing boats and the harbour wind.')
    put('money review.txt', 'The review was rewritten and now covers holidays instead of money.')
    rmSync(join(docs, 'Setup.dmg'))
    const stamp = h.repos.db.$raw.prepare("SELECT indexed_at FROM doc_files WHERE name = 'garden.txt'").get()
    await I.index.reindex()
    const ev = h.repos.db.$raw.prepare('SELECT kind, name FROM fi_events ORDER BY kind').all()
    expect(ev).toEqual([{ kind: 'deleted', name: 'Setup.dmg' }, { kind: 'modified', name: 'money review.txt' }, { kind: 'moved', name: 'new worlds.md' }, { kind: 'new', name: 'fresh.txt' }])
    expect(id('new worlds.md')).toBe(moved)
    expect(h.repos.db.$raw.prepare("SELECT indexed_at FROM doc_files WHERE name = 'garden.txt'").get()).toEqual(stamp)
    expect(await names('sailing boats')).toContain('fresh.txt')
    expect((await names('planetary discoveries'))[0]).toBe('new worlds.md')
  })
  it('keeps what it knows when a folder cannot be opened, and respects exclusions', async () => {
    const n = I.dashboard().files
    chmodSync(join(docs, 'Downloads'), 0o000)
    await I.index.reindex()
    chmodSync(join(docs, 'Downloads'), 0o755)
    expect(I.dashboard().files).toBe(n)
    expect(I.dashboard().progress.lastError).toMatch(/could not be opened: Downloads/)
    renameSync(docs, `${docs}-away`)
    await I.index.reindex()
    renameSync(`${docs}-away`, docs)
    expect(I.dashboard().files).toBe(n)
    I.setSettings({ exclude: ['Downloads'] })
    await I.index.reindex()
    expect(await names('new worlds.md')).toEqual([])
    I.setSettings({ exclude: [] })
  })
  it('follows changes as they happen', async () => {
    I.start()
    await new Promise((r) => setTimeout(r, 400))
    put('live note.txt', 'Written while JARVIS was watching the folder for changes.')
    await expect.poll(() => (h.repos.db.$raw.prepare("SELECT count(*) AS n FROM doc_files WHERE name = 'live note.txt'").get() as { n: number }).n, { timeout: 10_000 }).toBe(1)
    I.stop()
  }, 15_000)
  it('forgets a folder when told to, and leaves its files alone', async () => {
    await expect(I.addFolder(home)).rejects.toThrow(/specific folder/)
    await I.setFolder(docs, { indexed: false })
    expect(I.dashboard().files).toBe(0)
    expect(existsSync(join(docs, 'garden.txt'))).toBe(true)
  })
})
