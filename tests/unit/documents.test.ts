// DOCUMENT CENTRE on real temporary folders: classification and naming rules, delegated judgment
// (ordinary steps run; destructive, uncertain and high-impact ones wait), explicit instructions (no
// silent substitutes, missing destinations asked about), every safety rule (authorized folders only,
// no symlink escapes, no overwrites, no deletion, project folders kept), verification, reports, undo,
// learned preferences and monitoring findings.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { classify, isDelegation, poorlyNamed, proposeName, versionStem } from '../../src/shared/documents'
import { createRepos } from '../../src/main/db'
import { DocumentService } from '../../src/main/documents/service'
import { documentTools } from '../../src/main/tools/documents'

describe('rules', () => {
  it('classify, name, group versions and recognise delegation', () => {
    expect(classify({ name: 'Questrade statement March.pdf', ext: 'pdf' }).category).toBe('finance')
    expect(classify({ name: 'scan0003.pdf', ext: 'pdf', text: 'Your order receipt\nSubtotal $42.10' }).category).toBe('receipts')
    expect(classify({ name: 'Screenshot 2026-12-01 at 10.00.png', ext: 'png' }).category).toBe('screenshots')
    expect(classify({ name: 'Zoom.dmg', ext: 'dmg' }).category).toBe('installers')
    expect(classify({ name: 'notes.txt', ext: 'txt' })).toMatchObject({ category: 'documents', confidence: 0.5 })
    expect(classify({ name: 'invoice-7.pdf', ext: 'pdf' }, [{ id: 1, kind: 'classify', match: '^invoice', value: 'work', note: '', source: 'user', createdAt: '' }]).category).toBe('work')
    for (const n of ['IMG_1234.jpg', 'Untitled.docx', 'scan0001.pdf', 'Document1.docx', '9f86d081884c7d659a2feaa0c55ad015.pdf', 'download (3).pdf']) expect(poorlyNamed(n), n).toBe(true)
    for (const n of ['Questrade statement March.pdf', 'Essay on Hamlet.docx']) expect(poorlyNamed(n), n).toBe(false)
    expect(versionStem('Essay final v2.docx')).toBe(versionStem('Copy of Essay (1).docx'))
    expect(proposeName({ name: 'scan0001.pdf', ext: 'pdf', text: '\n\nCity of Toronto Parking Permit\nPermit 22', mtime: '2026-03-04T10:00:00Z', birthtime: '2026-03-04T10:00:00Z' }, 'date-title')).toBe('2026-03-04 City of Toronto Parking Permit.pdf')
    expect(isDelegation('just organize my downloads, do what you think is best')).toBe(true)
    expect(isDelegation('clean up my desktop')).toBe(true)
    expect(isDelegation('move the tax PDFs to Finance/Tax')).toBe(false)
  })
})

function setup() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'jarvis-docs-')))
  const home = join(base, 'home')
  const root = join(home, 'Downloads')
  const outside = join(base, 'outside')
  mkdirSync(root, { recursive: true })
  mkdirSync(outside)
  writeFileSync(join(outside, 'secret.txt'), 'not yours')
  const repos = createRepos(join(base, 'd.db'))
  const trashed: string[] = []
  const notes: string[] = []
  const svc = new DocumentService({
    db: repos.db,
    homeDir: home,
    emit: () => undefined,
    log: () => undefined,
    readText: async (p) => (await readFile(p, 'utf8')).slice(0, 3000),
    // The real app uses the macOS Trash; here the "Trash" is a folder outside the test roots.
    trash: async (p) => {
      const t = join(base, 'Trash')
      mkdirSync(t, { recursive: true })
      await (await import('node:fs/promises')).rename(p, join(t, `${trashed.length}-${p.split('/').pop()}`))
      trashed.push(p)
    },
    notify: (t, b) => notes.push(`${t}: ${b}`)
  })
  return { base, home, root, outside, svc, trashed, notes, repos }
}

/** A realistic messy Downloads folder. */
function mess(root: string, outside: string) {
  const w = (rel: string, body: string | Buffer) => {
    mkdirSync(join(root, rel, '..'), { recursive: true })
    writeFileSync(join(root, rel), body)
  }
  w('Questrade statement March.txt', 'Questrade Account Summary\nTotal equity $24,812.40\nCash balance $3,422.25')
  w('scan0001.txt', '\nAmazon order receipt\nOrder #112-55\nSubtotal $42.10')
  w('IMG_1234.txt', 'City of Toronto Parking Permit\nPermit number 22')
  w('Screenshot 2026-12-01 at 10.00.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]))
  w('Zoom.dmg', Buffer.alloc(64, 7))
  w('photos.zip', Buffer.alloc(32, 9))
  w('lecture notes.txt', 'Physics 12 lecture: kinematics')
  w('Essay draft.txt', 'Hamlet essay, first draft')
  w('Essay final.txt', 'Hamlet essay, final')
  w('contract.txt', 'Rental lease agreement between...')
  w('contract (1).txt', 'Rental lease agreement between...') // identical copy
  w('School/Amazon receipt.txt', 'Amazon order receipt\nSubtotal $9.99') // misplaced
  w('School/Physics/notes2.txt', 'more physics')
  w('my-app/package.json', '{}') // a project folder
  w('my-app/index.js', 'console.log(1)')
  w('random.xyz', 'unknown stuff')
  mkdirSync(join(root, 'Empty folder'))
  symlinkSync(outside, join(root, 'link-to-outside'))
  symlinkSync(join(outside, 'secret.txt'), join(root, 'secret-link.txt'))
}

describe('organizing real folders', () => {
  it('refuses unsafe folders and works only where authorized', async () => {
    const t = setup()
    await expect(t.svc.addFolder(t.home)).rejects.toThrow(/not your whole home folder/)
    await expect(t.svc.scan(t.root)).rejects.toThrow(/not authorized/)
    await t.svc.addFolder(t.root)
    expect(t.svc.roots()).toEqual([t.root])
  })

  it('delegated judgment: organizes ordinary files, holds risky steps, verifies, reports and can undo', async () => {
    const t = setup()
    mess(t.root, t.outside)
    await t.svc.addFolder(t.root)
    const before = readdirSync(t.root).sort()
    const b = await t.svc.organize(t.root, 'organize my downloads, do what you think is best')
    expect(b.mode).toBe('delegated')
    const r = b.report!
    const at = (rel: string) => existsSync(join(t.root, rel))
    // Ordinary decisions were carried out without asking.
    expect(at('Finance/Questrade statement March.txt')).toBe(true)
    expect(at('Installers/Zoom.dmg')).toBe(true)
    expect(at('Archives/photos.zip')).toBe(true)
    expect(at('Screenshots/Screenshot 2026-12-01 at 10.00.png')).toBe(true)
    expect(at('School/lecture notes.txt')).toBe(true)
    expect(at('Legal/contract.txt')).toBe(true)
    // Poorly named files got descriptive names from their contents.
    const receipts = readdirSync(join(t.root, 'Finance/Receipts'))
    expect(receipts.some((n) => /\d{4}-\d{2}-\d{2} Amazon order receipt\.txt/.test(n))).toBe(true)
    expect(r.renamed.some((x) => x.from.endsWith('scan0001.txt'))).toBe(true)
    // Older version filed under "Older versions" next to the newest one.
    expect(r.versions.length).toBe(1)
    expect(readdirSync(join(t.root, 'School')).includes('Older versions') || readdirSync(join(t.root, 'Documents')).includes('Older versions')).toBe(true)
    // Held for approval: the duplicate (Trash), the empty folder, the misplaced file in the user's folder, the unsure file.
    const waiting = b.ops.filter((o) => o.status === 'proposed')
    expect(waiting.map((o) => o.kind).sort()).toEqual(expect.arrayContaining(['trash', 'rmdir', 'move']))
    expect(at('contract (1).txt')).toBe(true)
    expect(at('School/Amazon receipt.txt')).toBe(true)
    expect(at('Empty folder')).toBe(true)
    expect(t.trashed).toEqual([])
    expect(r.awaitingApproval).toBe(waiting.length)
    expect(r.duplicates[0]).toMatchObject({ keep: join(t.root, 'contract.txt'), copies: [join(t.root, 'contract (1).txt')] })
    // Never touched: project folder, symlinks; nothing outside changed.
    expect(at('my-app/index.js')).toBe(true)
    expect(r.untouched.map((u) => u.reason).join(' ')).toMatch(/project folder[\s\S]*symbolic link/)
    expect(readdirSync(t.outside)).toEqual(['secret.txt'])
    expect(r.organized).toBeGreaterThanOrEqual(8)
    expect(b.status).toBe('partial')
    // Approve the held steps: duplicate to the Trash, empty folder removed.
    const ok = await t.svc.execute(b.id, { delegated: true, approve: waiting.filter((o) => o.kind !== 'move').map((o) => o.id) })
    expect(t.trashed).toEqual([join(t.root, 'contract (1).txt')])
    expect(at('Empty folder')).toBe(false)
    expect(ok.ops.filter((o) => o.status === 'done').length).toBeGreaterThan(10)
    // Undo puts everything that moved back where it was (the Trash item needs Finder's Put Back).
    const u = await t.svc.undo(b.id)
    expect(u.problems.join(' ')).toMatch(/Put Back/)
    expect(readdirSync(t.root).filter((n) => n !== 'contract (1).txt').sort()).toEqual(before.filter((n) => n !== 'contract (1).txt').sort())
    expect(at('scan0001.txt')).toBe(true)
  }, 30_000)

  it('without delegation it only plans; explicit instructions are followed exactly', async () => {
    const t = setup()
    mess(t.root, t.outside)
    await t.svc.addFolder(t.root)
    const plan = await t.svc.organize(t.root, 'what is in my downloads?')
    expect(plan.status).toBe('planned')
    expect(existsSync(join(t.root, 'Zoom.dmg'))).toBe(true)
    // Missing destination: asked about, not created, nothing substituted.
    const dest = join(t.root, 'Finance', 'Tax 2026')
    const a = await t.svc.planExplicit({ files: [join(t.root, 'Questrade statement March.txt')], destination: dest, instruction: 'move my statement to Finance/Tax 2026' })
    expect(a).toMatchObject({ needs: 'destination', message: expect.stringMatching(/does not exist/) })
    expect(existsSync(dest)).toBe(false)
    // Outside the authorized folder: refused.
    expect(await t.svc.planExplicit({ files: [join(t.root, 'Zoom.dmg')], destination: t.outside, instruction: 'x' })).toMatchObject({ needs: 'destination' })
    // With permission to create it, and a requested name, it does exactly that.
    const b = await t.svc.planExplicit({ files: [join(t.root, 'Questrade statement March.txt'), join(t.root, 'IMG_1234.txt')], destination: dest, createDestination: true, rename: [{ from: join(t.root, 'IMG_1234.txt'), to: 'Parking permit.txt' }], instruction: 'x' })
    if ('needs' in b) throw new Error(b.message)
    const done = await t.svc.execute(b.id, { delegated: false, approveAll: true })
    expect(readdirSync(dest).sort()).toEqual(['Parking permit.txt', 'Questrade statement March.txt'])
    expect(done.report!.foldersCreated).toEqual([dest])
    // Never overwrites: a second file with the same name is reported, not replaced.
    writeFileSync(join(t.root, 'Questrade statement March.txt'), 'another one')
    const c = await t.svc.planExplicit({ files: [join(t.root, 'Questrade statement March.txt')], destination: dest, instruction: 'x' })
    if ('needs' in c) throw new Error(c.message)
    expect(c.ops).toEqual([])
    expect(c.report!.attention[0].reason).toMatch(/already exists/)
    expect(await readFile(join(dest, 'Questrade statement March.txt'), 'utf8')).toMatch(/Questrade/)
  })

  it('every step is re-checked before it runs (no escapes, no overwrites)', async () => {
    const t = setup()
    mess(t.root, t.outside)
    await t.svc.addFolder(t.root)
    const plan = await t.svc.planJudgment(t.root)
    const mv = plan.ops.find((o) => o.kind === 'move' && o.from?.endsWith('Zoom.dmg'))!
    expect(() => t.svc.editOp(plan.id, mv.id, { to: join(t.outside, 'Zoom.dmg') })).toThrow(/outside the authorized folders/)
    // Something appears at the destination after planning: not overwritten.
    mkdirSync(join(t.root, 'Installers'), { recursive: true })
    writeFileSync(join(t.root, 'Installers', 'Zoom.dmg'), 'already here')
    const r = await t.svc.execute(plan.id, { delegated: true })
    expect(r.ops.find((o) => o.id === mv.id)).toMatchObject({ status: 'failed', error: expect.stringMatching(/already exists/) })
    expect(await readFile(join(t.root, 'Installers', 'Zoom.dmg'), 'utf8')).toBe('already here')
    expect(existsSync(join(t.root, 'Zoom.dmg'))).toBe(true)
  })

  it('learns destinations from the user’s edits and applies them next time', async () => {
    const t = setup()
    mess(t.root, t.outside)
    await t.svc.addFolder(t.root)
    const plan = await t.svc.planJudgment(t.root)
    const dmg = plan.ops.find((o) => o.from?.endsWith('Zoom.dmg'))!
    t.svc.editOp(plan.id, dmg.id, { to: join(t.root, 'Apps to install', 'Zoom.dmg') })
    expect(t.svc.prefs().find((p) => p.kind === 'destination' && p.match === 'installers')).toMatchObject({ value: 'Apps to install', source: 'learned' })
    t.svc.discard(plan.id)
    writeFileSync(join(t.root, 'Slack.dmg'), Buffer.alloc(10, 1))
    const next = await t.svc.planJudgment(t.root)
    expect(next.ops.find((o) => o.from?.endsWith('Slack.dmg'))?.to).toBe(join(t.root, 'Apps to install', 'Slack.dmg'))
    t.svc.resetPrefs()
    expect(t.svc.prefs()).toEqual([])
  })

  it('monitors watched folders and offers approve / reject / delegate', async () => {
    const t = setup()
    mess(t.root, t.outside)
    writeFileSync(join(t.root, 'Untitled.txt'), 'Quarterly planning meeting notes')
    await t.svc.addFolder(t.root)
    const f = await t.svc.monitor()
    const kinds = f.map((x) => x.kind).sort()
    expect(kinds).toEqual(expect.arrayContaining(['duplicates', 'empty-folders', 'misplaced', 'versions', 'poor-names']))
    expect(t.notes[0]).toMatch(/Document Centre/)
    const dup = f.find((x) => x.kind === 'duplicates')!
    await t.svc.resolveFinding(dup.id, 'reject')
    expect((await t.svc.monitor()).find((x) => x.kind === 'duplicates')).toBeUndefined() // stays quiet
    const empty = f.find((x) => x.kind === 'empty-folders')!
    const plan = await t.svc.resolveFinding(empty.id, 'approve')
    expect(plan!.status).toBe('planned')
    expect(existsSync(join(t.root, 'Empty folder'))).toBe(true)
    const vers = f.find((x) => x.kind === 'versions')!
    const done = await t.svc.resolveFinding(vers.id, 'delegate')
    expect(done!.ops.filter((o) => o.status === 'done').some((o) => o.to?.includes('Older versions'))).toBe(true)
    expect(existsSync(join(t.root, 'Zoom.dmg'))).toBe(true) // unrelated files untouched by a targeted fix
  })

  it('the Brain tool needs delegation in the user’s own words before it changes anything', async () => {
    const t = setup()
    mess(t.root, t.outside)
    await t.svc.addFolder(t.root)
    const tool = documentTools.find((x) => x.name === 'documents_organize')!
    const ctx = { documents: t.svc, emit: () => undefined } as never
    const plan = String(((await tool.run({ folder: t.root, userWords: 'what could be tidier in my downloads?' }, ctx)) as { text: string }).text)
    expect(plan).toMatch(/Plan only/)
    expect(existsSync(join(t.root, 'Zoom.dmg'))).toBe(true)
    const did = String(((await tool.run({ folder: t.root, userWords: 'clean up my downloads, use your judgment' }, ctx)) as { text: string }).text)
    expect(did).toMatch(/Organized \d+ file/)
    expect(existsSync(join(t.root, 'Installers', 'Zoom.dmg'))).toBe(true)
  })
})

describe('Brain routing', () => {
  it('sends organization requests to Document Centre', async () => {
    const { routeGroups } = await import('../../src/main/llm/toolRouter')
    for (const q of ['organize my downloads', 'clean up my desktop, do what you think is best', 'move the tax PDFs to Finance', 'find duplicates in my documents', 'undo that organization']) expect(routeGroups(q, 'standby').has('documents'), q).toBe(true)
  })
})
