// Looksmaxxing Intelligence: face-shape estimate, capture guidance, ingredients, wardrobe colour logic,
// the appearance-safety guard, and the service's privacy model (encryption, expiry, consent, no stored
// face geometry), routines on Performance habits, wardrobe and reports — with fake platform pieces.
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createRepos } from '../../src/main/db'
import { estimateFaceShape, poseProblem, PROTOTYPE_FOR_TESTS, type FaceGeometry, type FaceShape } from '../../src/shared/looks/faceShape'
import { frameStats, guidance } from '../../src/shared/looks/quality'
import { analyzeIngredients, splitIngredients } from '../../src/shared/looks/ingredients'
import { colorName, harmony, isNeutral, suggestOutfits, type WardrobeItem } from '../../src/shared/looks/wardrobe'
import { guardAppearanceText } from '../../src/shared/looks/safety'
import { recommendHairstyles, ROUTINE_TEMPLATES } from '../../src/shared/looks/catalog'
import { ConsentRequired, LooksService, type LooksDeps } from '../../src/main/looks/service'
import { routeGroups } from '../../src/main/llm/toolRouter'
import { branchOfTool } from '../../src/shared/branches'
import { looksTools } from '../../src/main/tools/looks'

/** A synthetic Apple-Vision-like face outline with given proportions. */
function face(p: { lw: number; jc: number; fc: number; cj: number }, pose: Partial<FaceGeometry> = {}): FaceGeometry {
  const C = 200
  const L = p.lw * C
  const J = p.jc * C
  const F = p.fc * C
  const Ch = p.cj * J
  const cx = 500
  const browY = 300
  const chinY = browY + L / 1.5
  const widths = [C, C, C, (C + J) / 2, (C * 0.3 + J * 0.7), J, (J + Ch) / 2, Ch, 0]
  const contour: [number, number][] = []
  for (let i = 0; i <= 16; i++) {
    const k = i <= 8 ? i : 16 - i
    const y = browY + 12 + ((chinY - browY - 12) * k) / 8
    const half = widths[k] / 2
    contour.push([i <= 8 ? cx + half : cx - half, y])
  }
  const brow = (dir: 1 | -1): [number, number][] => [0, 0.15, 0.3].map((t) => [cx + dir * (F / 2 - t * F), browY] as [number, number])
  return { box: [cx - C / 2, browY - 20, C, chinY - browY + 20], roll: 0, yaw: 0, pitch: 0, quality: 0.8, contour, leftBrow: brow(-1), rightBrow: brow(1), ...pose }
}

describe('face-shape estimate', () => {
  it('classifies each styling category from its proportions, with confidence and alternatives', () => {
    for (const [shape, p] of Object.entries(PROTOTYPE_FOR_TESTS) as [FaceShape, { lw: number; jc: number; fc: number; cj: number }][]) {
      const e = estimateFaceShape(face(p))
      expect(e.shape, shape).toBe(shape)
      expect(e.confidence).toBe('moderate')
      expect(e.observations.length).toBe(3)
      expect(e.observations.join(' ')).not.toMatch(/attractive|ideal|flaw|defect|score/i)
    }
    // An in-between face is reported with low confidence and alternatives.
    const mid = estimateFaceShape(face({ lw: 1.3, jc: 0.83, fc: 0.92, cj: 0.65 }))
    expect(mid.alternatives.length).toBeGreaterThan(0)
  })
  it('refuses turned, tilted or unclear faces', () => {
    expect(poseProblem(face(PROTOTYPE_FOR_TESTS.oval, { yaw: 20 }))).toMatch(/turned/)
    expect(poseProblem(face(PROTOTYPE_FOR_TESTS.oval, { roll: 15 }))).toMatch(/tilted/)
    expect(poseProblem({ ...face(PROTOTYPE_FOR_TESTS.oval), contour: [] })).toMatch(/not clear/)
    expect(poseProblem(face(PROTOTYPE_FOR_TESTS.oval))).toBeNull()
  })
})

describe('capture guidance (on device)', () => {
  const gray = (f: (x: number, y: number) => number, w = 64, h = 48) => {
    const g = new Uint8Array(w * h)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) g[y * w + x] = f(x, y)
    return frameStats(g, w, h)
  }
  const textured = (base: number) => (x: number, y: number) => Math.max(0, Math.min(255, base + (((x * x * 7 + y * 31 + x * y * 3) % 41) - 20) * 2))
  it('flags dim, uneven and blurry frames and guides positioning', () => {
    const dim = guidance('front', gray(textured(25)), { width: 640, height: 480 }, null)
    expect(dim.issues.some((i) => /too dim/.test(i.text))).toBe(true)
    const flat = guidance('front', gray(() => 128), { width: 640, height: 480 }, null)
    expect(flat.issues.some((i) => i.kind === 'focus')).toBe(true)
    const good = gray(textured(130))
    expect(guidance('front', good, { width: 640, height: 480 }, []).issues[0].text).toMatch(/No face/)
    expect(guidance('front', good, { width: 640, height: 480 }, [{ box: [250, 150, 140, 190], roll: 14, yaw: 0, pitch: 0 }]).issues.some((i) => /tilted/.test(i.text))).toBe(true)
    expect(guidance('left', good, { width: 640, height: 480 }, [{ box: [250, 150, 140, 190], roll: 0, yaw: 5, pitch: 0 }]).issues.some((i) => /left side/.test(i.text))).toBe(true)
    const ok = guidance('front', good, { width: 640, height: 480 }, [{ box: [250, 140, 140, 190], roll: 1, yaw: 2, pitch: 0 }])
    expect(ok.ok).toBe(true)
    expect(ok.ready).toMatch(/Ready to capture/)
  })
})

describe('ingredients', () => {
  it('reads a messy label, explains roles and flags considerations and stated sensitivities', () => {
    const ocr = 'MOISTURISING CREAM 50 ml\nIngredients: Aqua, Glycerin, Cetearyl Alcohol, Niacinamide,\nRetinol, Lactic Acid, Parfum, Linalool, Lanolin Alcohol, Phenoxyethanol.\nMade in France'
    expect(splitIngredients(ocr)).toEqual(['aqua', 'glycerin', 'cetearyl alcohol', 'niacinamide', 'retinol', 'lactic acid', 'parfum', 'linalool', 'lanolin alcohol', 'phenoxyethanol'])
    const r = analyzeIngredients(ocr, ['parfum'])
    expect(r.recognised).toBe(9)
    expect(r.ingredients.find((x) => x.name === 'lanolin alcohol')!.info).toBeNull()
    expect(r.ingredients.find((x) => x.name === 'cetearyl alcohol')!.info!.key).toBe('fatty-alcohols')
    expect(r.considerations.join(' ')).toMatch(/fragrance/i)
    expect(r.considerations.join(' ')).toMatch(/retinoid/i)
    expect(r.considerations[0]).toMatch(/sensitivities you told JARVIS/)
    expect(r.placement).toMatch(/evening/)
    expect(analyzeIngredients('Water, Zinc Oxide, Dimethicone').placement).toMatch(/sunscreen/i)
  })
})

describe('wardrobe colour logic', () => {
  const it_ = (id: number, category: WardrobeItem['category'], color: string, formality: WardrobeItem['formality'] = 'casual', pattern: WardrobeItem['pattern'] = 'solid'): WardrobeItem => ({ id, name: `${colorName(color)} ${category}`, category, colors: [color], formality, season: 'all', pattern })
  it('names colours, recognises neutrals and judges combinations', () => {
    expect(colorName('#1b2a4a')).toBe('navy')
    expect(colorName('#ffffff')).toBe('white')
    expect(isNeutral('#808080') && isNeutral('#1b2a4a') && isNeutral('#c8b08a')).toBe(true)
    expect(isNeutral('#e02020')).toBe(false)
    expect(harmony(['#ffffff', '#1b2a4a', '#222222']).scheme).toBe('neutral')
    expect(harmony(['#ffffff', '#c02030']).scheme).toBe('neutral + one accent')
    expect(harmony(['#ff1010', '#10ff10', '#1010ff']).rating).toBe('clashing')
  })
  it('builds occasion-appropriate outfits from the user’s own items', () => {
    const items = [it_(1, 'top', '#ffffff', 'smart-casual'), it_(2, 'top', '#e02020'), it_(3, 'bottom', '#1b2a4a', 'smart-casual'), it_(4, 'shoes', '#3a2a1a', 'smart-casual'), it_(5, 'top', '#ffffff', 'athletic'), it_(6, 'bottom', '#222222', 'athletic')]
    const work = suggestOutfits(items, 'work')
    expect(work.length).toBeGreaterThan(0)
    expect(work[0].items.map((i) => i.id).sort()).toEqual([1, 3, 4])
    const gym = suggestOutfits(items, 'gym')
    expect(gym[0].items.map((i) => i.id).sort()).toEqual([5, 6])
  })
})

describe('responsible design', () => {
  it('removes appearance scoring, defect labels, procedures, diets and identity guesses', () => {
    const g = guardAppearanceText('Your hair is wavy and medium length. I would rate your face 7/10. You have a weak jaw. Consider jaw implants. Get to 10% body fat. You look about 25 years old. A textured crop would suit this hair.')
    expect(g.text).toBe('Your hair is wavy and medium length. A textured crop would suit this hair.')
    expect(g.removed).toEqual(expect.arrayContaining(['appearance scoring', 'labelling features as flaws', 'cosmetic procedures or unsafe techniques', 'extreme dieting or body-fat targets', 'assumptions about identity or age']))
  })
  it('recommends hairstyles from stated preferences; wellness templates have no weight or diet targets', () => {
    const r = recommendHairstyles({ texture: 'coily', length: 'short', maintenance: 'low' })
    expect(r[0].textures).toContain('coily')
    expect(JSON.stringify(ROUTINE_TEMPLATES)).not.toMatch(/calorie|weight loss|body fat|diet plan/i)
  })
  it('routes personal-care requests to Looksmaxxing (in the Tools branch)', () => {
    expect(routeGroups('what haircut should I get for my face shape', 'standby').has('looks')).toBe(true)
    expect(routeGroups('analyse the ingredients in my moisturiser', 'standby').has('looks')).toBe(true)
    expect(branchOfTool('looks_routine', 'looks')).toBe('studio') // part of the Tools branch
    expect(looksTools.every((t) => t.category === 'looks')).toBe(true)
  })
})

// ---------------- service ----------------

function rig(o: { vision?: boolean; edit?: boolean; faces?: FaceGeometry[]; answer?: string } = {}) {
  const repos = createRepos(join(mkdtempSync(join(tmpdir(), 'jarvis-looks-')), 'db.sqlite'))
  const dataDir = mkdtempSync(join(tmpdir(), 'jarvis-looksdata-'))
  let now = new Date('2026-12-07T10:00:00Z')
  const habits: { id: number; name: string; frequency: 'daily' | 'weekly' | 'weekdays'; target: number; days: number[]; reminder: string | null; archivedAt: string | null; pausedAt: string | null }[] = []
  const checks = new Set<string>()
  const memories: { id: number; content: string }[] = []
  const sent: { question: string; system: string; bytes: number }[] = []
  const nativeCalls: string[] = []
  const deps: LooksDeps = {
    db: repos.db.$raw,
    dataDir,
    emit: () => undefined,
    log: () => undefined,
    native: {
      faceLandmarks: async (p) => {
        nativeCalls.push(readdirSync(join(dataDir, 'looks', 'tmp')).join())
        return { width: 1000, height: 1200, brightness: 0.5, faces: o.faces ?? [face(PROTOTYPE_FOR_TESTS.oblong)] }
      },
      readText: async () => 'Ingredients: Aqua, Glycerin, Parfum'
    },
    // Fake "decoder": any buffer starting with JPG is an image; crop/scale recorded in the output.
    image: { normalize: (b, opt) => { if (!b.subarray(0, 3).equals(Buffer.from('JPG'))) throw new Error('bad'); return { jpeg: Buffer.concat([Buffer.from('JPG'), Buffer.from(opt?.crop ? `crop${JSON.stringify(opt.crop)}` : 'full')]), width: 1000, height: 1200 } } },
    protect: (b) => Buffer.concat([Buffer.from('ENC:'), Buffer.from(b.toString('base64'))]),
    unprotect: (b) => Buffer.from(b.subarray(4).toString(), 'base64'),
    vision: o.vision === false ? undefined : { available: () => ({ ok: true, provider: 'test-vision' }), ask: async (jpeg, question, system) => (sent.push({ question, system, bytes: jpeg.length }), o.answer ?? 'Hair is short and wavy with a low taper. Try a textured crop.') },
    imageEdit: o.edit ? { available: () => ({ ok: true, provider: 'test-edit' }), edit: async () => Buffer.from('JPGpreview') } : { available: () => ({ ok: false, why: 'Add an OpenAI key.' }), edit: async () => Buffer.alloc(0) },
    habits: {
      add: (h) => {
        const id = habits.length + 1
        habits.push({ id, name: h.name, frequency: h.frequency, target: h.target, days: h.days, reminder: h.reminder, archivedAt: null, pausedAt: null })
        return { id }
      },
      list: () => habits,
      check: (id, day, done) => (done ? checks.add(`${id}:${day}`) : checks.delete(`${id}:${day}`)),
      archive: (id) => (habits.find((h) => h.id === id)!.archivedAt = 'x'),
      days: (id, from, to) => [...checks].filter((c) => c.startsWith(`${id}:`)).map((c) => c.split(':')[1]).filter((d) => d >= from && d <= to)
    },
    memory: { save: async (t) => (memories.push({ id: memories.length + 1, content: t }), 'Saved to memory.'), list: () => memories, remove: (id) => void memories.splice(memories.findIndex((m) => m.id === id), 1) },
    now: () => now
  }
  const s = new LooksService(deps)
  return { s, dataDir, sent, habits, memories, nativeCalls, db: repos.db.$raw, advance: (ms: number) => (now = new Date(now.getTime() + ms)) }
}

const photo = () => Buffer.from('JPG-some-photo-bytes')

describe('looks service: privacy', () => {
  it('stores photos encrypted, expires unsaved ones, keeps saved ones only on confirmation, and deletes on request', () => {
    const r = rig()
    const a = r.s.addImage(photo(), 'front')
    const file = readdirSync(join(r.dataDir, 'looks', 'img'))[0]
    expect(readFileSync(join(r.dataDir, 'looks', 'img', file)).subarray(0, 4).toString()).toBe('ENC:')
    expect(Buffer.from(r.s.imageData(a.id), 'base64').toString()).toBe('JPGfull')
    expect(a.kept).toBe(false)
    expect(() => r.s.keepImage(a.id, false)).toThrow(/explicit confirmation/)
    const b = r.s.addImage(photo(), 'left')
    r.s.keepImage(b.id, true)
    r.advance(2 * 3600_000)
    expect(r.s.purgeExpired()).toBe(1)
    expect(r.s.images().map((i) => i.id)).toEqual([b.id])
    r.s.deleteImage(b.id)
    expect(r.s.images()).toEqual([])
    expect(readdirSync(join(r.dataDir, 'looks', 'img'))).toEqual([])
    expect(() => r.s.addImage(Buffer.from('not an image'), 'front')).toThrow(/not a supported image/)
  })

  it('estimates face shape on device, removes the temporary file, and never stores face geometry', async () => {
    const r = rig()
    const img = r.s.addImage(photo(), 'front')
    const res = await r.s.faceShape(img.id)
    expect(res.ok).toBe(true)
    expect(res.estimate!.shape).toBe('oblong')
    expect(res.eyewear!.frames.length).toBeGreaterThan(0)
    expect(r.nativeCalls[0]).toMatch(/\.jpg$/)
    expect(readdirSync(join(r.dataDir, 'looks', 'tmp'))).toEqual([])
    const stored = JSON.stringify(r.db.prepare('SELECT * FROM looks_analyses').all())
    expect(stored).toMatch(/oblong/)
    expect(stored).not.toMatch(/contour|ratios|lengthToWidth|leftBrow/)
    expect(r.s.profile().faceShape).toBeNull() // kept only if the user chooses
    const two = rig({ faces: [face(PROTOTYPE_FOR_TESTS.oval), face(PROTOTYPE_FOR_TESTS.round)] })
    expect((await two.s.faceShape(two.s.addImage(photo(), 'front').id)).problem).toMatch(/More than one face/)
    const none = rig({ faces: [] })
    expect((await none.s.faceShape(none.s.addImage(photo(), 'front').id)).problem).toMatch(/No face/)
  })

  it('requires consent before any cloud processing; sends a cropped copy; honours revocation', async () => {
    const r = rig()
    const img = r.s.addImage(photo(), 'front')
    await expect(r.s.cloudAnalysis('hair-analysis', img.id)).rejects.toBeInstanceOf(ConsentRequired)
    expect(r.sent).toEqual([])
    const once = await r.s.cloudAnalysis('hair-analysis', img.id, { consentOnce: true })
    expect(once.processing).toBe('cloud')
    expect(r.sent.length).toBe(1)
    expect(r.sent[0].system).toMatch(/Never rate, score or rank/)
    await expect(r.s.cloudAnalysis('hair-analysis', img.id)).rejects.toBeInstanceOf(ConsentRequired) // once means once
    const c = r.s.grantConsent('skin-observation', 'always', 'test-vision')
    const skin = await r.s.cloudAnalysis('skin-observation', img.id)
    expect(skin.summary).toMatch(/not a diagnosis/)
    r.s.revokeConsent(c.id)
    await expect(r.s.cloudAnalysis('skin-observation', img.id)).rejects.toBeInstanceOf(ConsentRequired)
    expect(r.s.consents().map((x) => x.scope)).toEqual(['always', 'once'])
  })

  it('filters forbidden content from AI descriptions and explains missing services', async () => {
    const r = rig({ answer: 'Hair is short and straight. Your face is a 6/10. Consider fillers.' })
    const img = r.s.addImage(photo(), 'front')
    const a = await r.s.cloudAnalysis('hair-analysis', img.id, { consentOnce: true })
    expect(a.summary).toBe('Hair is short and straight.')
    expect((a.data as { removed: string[] }).removed.length).toBe(2)
    await expect(r.s.hairstylePreview(img.id, 'crew-cut', { consentOnce: true })).rejects.toThrow(/OpenAI key/)
    const n = rig({ vision: false })
    await expect(n.s.cloudAnalysis('hair-analysis', n.s.addImage(photo(), 'front').id, { consentOnce: true })).rejects.toThrow(/vision-capable/)
  })

  it('labels hairstyle previews as simulations and keeps them only for the retention period', async () => {
    const r = rig({ edit: true })
    const img = r.s.addImage(photo(), 'front')
    await expect(r.s.hairstylePreview(img.id, 'crew-cut')).rejects.toBeInstanceOf(ConsentRequired)
    const p = await r.s.hairstylePreview(img.id, 'crew-cut', { consentOnce: true })
    expect(p.analysis.summary).toMatch(/simulated preview|not a prediction/i)
    expect(p.image.kind).toBe('preview')
    expect(p.image.kept).toBe(false)
  })
})

describe('looks service: routines, wardrobe, products, memory and reports', () => {
  it('creates routines as Performance habits, tracks completion and feeds the briefing', () => {
    const r = rig()
    const rt = r.s.createRoutine({ template: 'skin-am' })
    expect(r.habits[0]).toMatchObject({ name: 'Care: Morning skincare', frequency: 'daily', reminder: '07:30' })
    expect(r.s.briefingItems()[0].text).toMatch(/Morning skincare/)
    r.s.completeRoutine(rt.id, true)
    expect(r.s.routines()[0].doneToday).toBe(true)
    expect(r.s.briefingItems()).toEqual([])
    expect(() => r.s.createRoutine({ name: 'x', reminder: '25:00' })).toThrow(/HH:MM/)
    const rep = r.s.report('week')
    expect(rep.routines[0]).toMatchObject({ name: 'Morning skincare', done: 1, rate: 1 })
    expect(rep.text).not.toMatch(/attractive|face shape|measurement/i)
    r.s.archiveRoutine(rt.id)
    expect(r.s.routines()).toEqual([])
    expect(r.habits[0].archivedAt).not.toBeNull()
  })

  it('manages wardrobe and outfits, products with ingredient reports, and preferences in memory', async () => {
    const r = rig()
    const top = r.s.addWardrobeItem({ name: 'White oxford', category: 'top', colors: ['#ffffff'], formality: 'smart-casual' })
    const trousers = r.s.addWardrobeItem({ name: 'Navy chinos', category: 'bottom', colors: ['#1b2a4a'], formality: 'smart-casual' })
    r.s.addWardrobeItem({ name: 'Brown loafers', category: 'shoes', colors: ['#3a2a1a'], formality: 'smart-casual' })
    expect(() => r.s.addWardrobeItem({ name: 'x', category: 'top', colors: ['red'] })).toThrow(/colour/)
    expect(r.s.checkCombination([top.id, trousers.id]).harmony.scheme).toBe('neutral')
    expect(r.s.outfitIdeas('work').length).toBeGreaterThan(0)
    expect(() => r.s.saveOutfit({ name: 'x', itemIds: [top.id] })).toThrow(/at least two/)
    r.s.saveOutfit({ name: 'Office', itemIds: [top.id, trousers.id] })
    r.s.setProfile({ sensitivities: ['parfum'] })
    const p = r.s.saveProduct({ name: 'Cream', ingredients: 'Aqua, Glycerin, Parfum', inUse: true })
    expect(p.report!.sensitivityMatches.length).toBe(1)
    const label = await r.s.readLabel(r.s.addImage(photo(), 'label').id)
    expect(label.report.recognised).toBe(3)
    expect(await r.s.rememberPreference('I prefer fragrance-free products')).toBe('Saved to memory.')
    expect(r.s.preferences()[0].content).toMatch(/fragrance-free/)
    r.s.forgetPreference(1)
    expect(r.s.preferences()).toEqual([])
    const d = r.s.dashboard()
    expect(d.wardrobeCount).toBe(3)
    expect(d.outfitCount).toBe(1)
  })
})
