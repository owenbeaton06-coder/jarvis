// TOOLS tests: the 3D design model (generation from descriptions, layout sanity, walls and openings,
// every operation and its validation, immutability for undo, estimates), the Tools service (projects,
// versions, conflicts, assets with content checks, AI and rule-based generation, the design assistant
// with validation and confirmation of structural changes, AI context, Video Creation Studio adapter),
// the Brain's design tools and routing.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { apply, applyAll, bounds, emptyDoc, estimate, generate, measurements, parseDescription, roomArea, summarize, walls, type DesignDoc, type Op } from '../../src/shared/design/model'
import { MATERIALS, OBJECTS } from '../../src/shared/design/catalog'
import { TOOLS } from '../../src/shared/tools/registry'
import { ToolsService, type ToolsDeps } from '../../src/main/tools-studio/service'
import { createRepos } from '../../src/main/db'
import { designTools } from '../../src/main/tools/design'
import { routeGroups } from '../../src/main/llm/toolRouter'

const HOUSE = 'Create a modern two-storey luxury house with five bedrooms, a large kitchen, a home cinema, an indoor basketball court, a swimming pool and a three-car garage.'

function overlaps(doc: DesignDoc, f: number): number {
  const rs = doc.floors[f].rooms
  let n = 0
  for (let i = 0; i < rs.length; i++)
    for (let j = i + 1; j < rs.length; j++) {
      const a = rs[i]
      const b = rs[j]
      const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
      const oz = Math.min(a.z + a.d, b.z + b.d) - Math.max(a.z, b.z)
      if (ox > 0.01 && oz > 0.01) n++
    }
  return n
}

describe('3D design model', () => {
  it('reads the example description and generates every requested space as real geometry', () => {
    const spec = parseDescription(HOUSE)
    expect(spec).toMatchObject({ kind: 'building', style: 'luxury', floors: 2, garageCars: 3 })
    const types = spec.rooms.map((r) => r.type)
    for (const t of ['master_bedroom', 'bedroom', 'kitchen', 'cinema', 'court', 'garage']) expect(types).toContain(t)
    expect(spec.rooms.find((r) => r.type === 'bedroom')!.count).toBe(4)
    expect(spec.outdoor).toEqual(expect.arrayContaining(['pool', 'driveway']))
    const doc = generate(spec)
    expect(doc.floors).toHaveLength(2)
    const all = doc.floors.flatMap((f) => f.rooms)
    expect(all.filter((r) => r.type === 'bedroom' || r.type === 'master_bedroom')).toHaveLength(5)
    expect(all.find((r) => r.type === 'court')!.w * all.find((r) => r.type === 'court')!.d).toBeGreaterThan(300)
    const garage = all.find((r) => r.type === 'garage')!
    expect(Math.floor(garage.w / 3.2)).toBe(3)
    expect(doc.objects.filter((o) => o.catalog === 'car')).toHaveLength(3)
    expect(doc.objects.some((o) => o.catalog === 'pool')).toBe(true)
    expect(doc.objects.some((o) => o.catalog === 'cinema-screen')).toBe(true)
    // Layout sanity: no overlapping rooms, no slivers, stairs on both floors' footprint.
    for (let f = 0; f < 2; f++) {
      expect(overlaps(doc, f)).toBe(0)
      for (const r of doc.floors[f].rooms) expect(Math.min(r.w, r.d), r.name).toBeGreaterThanOrEqual(1.5)
    }
    expect(doc.floors[0].stairs).toHaveLength(1)
    // Furniture sits inside the room it furnishes.
    const kitchen = all.find((r) => r.type === 'kitchen')!
    const fridge = doc.objects.find((o) => o.catalog === 'fridge')!
    expect(fridge.x).toBeGreaterThan(kitchen.x)
    expect(fridge.x).toBeLessThan(kitchen.x + kitchen.w)
  })

  it('derives walls and openings consistently (the 2D plan and 3D scene use the same walls)', () => {
    const doc = generate(parseDescription(HOUSE))
    for (let f = 0; f < doc.floors.length; f++) {
      const ws = walls(doc, f)
      const holeIds = ws.flatMap((w) => w.holes.map((h) => h.id))
      // Every opening is placed on exactly one wall segment.
      expect(new Set(holeIds).size).toBe(holeIds.length)
      expect(holeIds.length).toBe(doc.floors[f].openings.length)
      // Exterior wall length equals the footprint perimeter for a rectangular floor.
      const b = bounds({ ...doc, floors: [doc.floors[f]] })!
      const ext = ws.filter((w) => w.exterior).reduce((a, w) => a + Math.hypot(w.x2 - w.x1, w.z2 - w.z1), 0)
      if (f === 1) expect(ext).toBeCloseTo(2 * (b.w + b.d), 1)
    }
    const m = measurements(doc)
    expect(m.rooms.every((r) => Math.abs(r.area - r.w * r.d) < 0.01)).toBe(true)
    expect(m.grossArea).toBeGreaterThan(600)
  })

  it('reads other kinds of requests', () => {
    expect(parseDescription('a cosy bedroom of 16 m2')).toMatchObject({ kind: 'room', rooms: [{ type: 'bedroom', area: 16 }] })
    expect(parseDescription('a kitchen').kind).toBe('room')
    const apt = parseDescription('a two bedroom apartment')
    expect(apt.floors).toBe(1)
    expect(apt.rooms.find((r) => r.type === 'bedroom')?.count).toBe(1)
    expect(parseDescription('a three-storey office building with parking')).toMatchObject({ floors: 3, outdoor: ['driveway'] })
    const room = generate(parseDescription('a bathroom of 7 m2'))
    expect(room.kind).toBe('room')
    expect(roomArea(room.floors[0].rooms[0])).toBeCloseTo(7, 0)
    expect(room.objects.some((o) => o.catalog === 'toilet')).toBe(true)
  })

  it('applies validated operations immutably (so undo is a pointer swap)', () => {
    const doc = generate(parseDescription('a modern bungalow with two bedrooms and a garden'))
    const snapshot = JSON.stringify(doc)
    const sofa = doc.objects.find((o) => o.catalog.startsWith('sofa'))!
    const living = doc.floors[0].rooms.find((r) => r.type === 'living')!
    const kitchen = doc.floors[0].rooms.find((r) => r.type === 'kitchen')!
    const ops: Op[] = [
      { op: 'update_object', id: sofa.id, patch: { w: 3, material: 'leather-brown' } },
      { op: 'replace_object', id: sofa.id, catalog: 'sofa-l' },
      { op: 'duplicate', ids: [sofa.id] },
      { op: 'set_materials', target: 'floors', material: 'oak-dark', roomIds: [living.id] },
      { op: 'set_env', time: 21, warmth: 0.9 },
      { op: 'add_outdoor', feature: 'pool' },
      { op: 'add_room', floor: 0, type: 'office', w: 4, d: 3 },
      { op: 'add_floor' },
      { op: 'set_roof', type: 'gable', material: 'roof-tile' },
      { op: 'set_region', country: 'CA', region: 'BC' }
    ]
    const next = applyAll(doc, ops)
    expect(JSON.stringify(doc)).toBe(snapshot) // input untouched
    expect(next.objects.find((o) => o.id === sofa.id)!.catalog).toBe('sofa-l')
    expect(next.floors[0].rooms.find((r) => r.id === living.id)!.floorMaterial).toBe('oak-dark')
    expect(next.floors).toHaveLength(2)
    expect(next.site.d).toBeGreaterThan(doc.site.d - 0.01)
    expect(next.region).toMatchObject({ region: 'BC', currency: 'CAD' })
    // Groups
    const ids = next.objects.slice(0, 3).map((o) => o.id)
    const g = apply(next, { op: 'group', ids })
    expect(g.groups).toHaveLength(1)
    expect(apply(g, { op: 'ungroup', groupId: g.groups[0].id }).objects.every((o) => !o.groupId)).toBe(true)
    // Validation
    expect(() => apply(doc, { op: 'update_object', id: 'nope', patch: {} })).toThrow(/Unknown object/)
    expect(() => apply(doc, { op: 'add_object', catalog: 'unicorn' })).toThrow(/Unknown object type/)
    expect(() => apply(doc, { op: 'set_materials', target: 'floors', material: 'gold-leaf' })).toThrow(/Unknown material/)
    expect(() => apply(doc, { op: 'update_object', id: sofa.id, patch: { color: 'red' } })).toThrow(/#rrggbb/)
    expect(() => apply(doc, { op: 'remove_floor', index: 0 })).toThrow(/at least one floor/)
    // Removing a room removes its furniture; merging needs a rectangle.
    const bed = doc.floors[0].rooms.find((r) => r.type === 'master_bedroom')!
    const without = apply(doc, { op: 'remove_room', id: bed.id })
    expect(without.objects.some((o) => o.catalog === 'bed-king' && o.x > bed.x && o.x < bed.x + bed.w && o.z > bed.z && o.z < bed.z + bed.d)).toBe(false)
    if (Math.abs(living.z - kitchen.z) < 0.01 && Math.abs(living.d - kitchen.d) < 0.01 && (Math.abs(living.x + living.w - kitchen.x) < 0.01 || Math.abs(kitchen.x + kitchen.w - living.x) < 0.01)) {
      const merged = apply(doc, { op: 'merge_rooms', ids: [living.id, kitchen.id], name: 'Open plan' })
      expect(merged.floors[0].rooms.find((r) => r.name === 'Open plan')).toBeTruthy()
    }
    const hall = doc.floors[0].rooms.find((r) => r.type === 'hallway')!
    expect(() => apply(doc, { op: 'merge_rooms', ids: [bed.id, hall.id] })).toThrow(/rectangle/)
  })

  it('estimates quantities and costs as clearly-labelled ranges, by region', () => {
    const doc = generate(parseDescription('a modern two-storey family house with four bedrooms and a two-car garage'))
    const on = estimate(doc)
    expect(on.currency).toBe('CAD')
    expect(on.total.low).toBeGreaterThan(100000)
    expect(on.total.high).toBeGreaterThan(on.total.low)
    expect(on.lines.some((l) => l.group === 'Flooring' && /waste/.test(l.quantity))).toBe(true)
    expect(on.lines.some((l) => l.group === 'Paint' && /L/.test(l.quantity))).toBe(true)
    expect(on.assumptions[0]).toMatch(/not quotations/)
    const bc = estimate(apply(doc, { op: 'set_region', country: 'CA', region: 'BC' }))
    expect(bc.total.low).toBeGreaterThan(on.total.low)
    expect(estimate(apply(doc, { op: 'set_region', country: 'US', region: '' })).currency).toBe('USD')
  })

  it('libraries are complete and consistent', () => {
    for (const o of OBJECTS) {
      expect(MATERIALS.some((m) => m.id === o.material), o.id).toBe(true)
      expect(o.size.every((x) => x > 0), o.id).toBe(true)
    }
    for (const cat of ['Beds', 'Sofas', 'Desks', 'Chairs', 'Tables', 'Wardrobes', 'Lighting', 'Electronics', 'Kitchen', 'Bathroom', 'Decor', 'Storage', 'Outdoor']) expect(OBJECTS.some((o) => o.category === cat), cat).toBe(true)
    for (const k of ['wood', 'marble', 'concrete', 'glass', 'metal', 'stone', 'fabric', 'paint', 'tile', 'flooring']) expect(MATERIALS.some((m) => m.kind === k), k).toBe(true)
    expect(TOOLS.filter((t) => t.status === 'available').map((t) => t.id)).toEqual(['design3d', 'video', 'looks'])
    expect(TOOLS.filter((t) => t.status === 'planned').every((t) => t.roadmap?.length)).toBe(true)
  })
})

// ---------------------------------------------------------------- service

function setup(o: Partial<ToolsDeps> = {}) {
  const repos = createRepos(join(mkdtempSync(join(tmpdir(), 'jarvis-tools-')), 'db.sqlite'))
  const events: unknown[] = []
  const imported: { id: number; name: string; bytes: number }[] = []
  const svc = new ToolsService({
    db: repos.db.$raw,
    dataDir: mkdtempSync(join(tmpdir(), 'jarvis-tools-data-')),
    emit: (e) => events.push(e),
    log: () => undefined,
    studio: { list: () => [{ id: 7, name: 'AI future film', description: 'idea', updatedAt: '2026-12-01T00:00:00Z', createdAt: '2026-11-30T00:00:00Z' }], importImage: async (id, png, name) => void imported.push({ id, name, bytes: png.length }) },
    ...o
  })
  return { svc, events, imported, db: repos.db.$raw }
}
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex')

describe('Tools service', () => {
  it('manages projects: create, autosave, versions, restore, duplicate, rename, archive, delete, conflicts', () => {
    const { svc } = setup()
    const p = svc.createProject({ tool: 'design3d', name: 'My room' })
    expect((p.data as DesignDoc).kind).toBe('empty')
    expect(() => svc.createProject({ tool: 'video', name: 'x' })).toThrow(/elsewhere/)
    expect(() => svc.createProject({ tool: 'design3d', name: 'bad', data: { hello: 1 } })).toThrow(/not a valid 3D design/)
    const d1 = apply(p.data as DesignDoc, { op: 'add_room', floor: 0, type: 'bedroom', w: 4, d: 4 })
    const s1 = svc.saveProject(p.id, { data: d1 })
    expect(s1.revision).toBe(2)
    expect(svc.versions(p.id).map((v) => v.label)).toEqual(['Created']) // autosaves don't spam versions
    svc.saveProject(p.id, { data: apply(d1, { op: 'add_floor' }), manual: true })
    expect(svc.versions(p.id)[0].label).toBe('Saved')
    expect(() => svc.saveProject(p.id, { data: d1, baseRevision: 1 })).toThrow(/changed elsewhere/)
    const restored = svc.restoreVersion(p.id, svc.versions(p.id).find((v) => v.label === 'Created')!.id)
    expect((restored.data as DesignDoc).floors[0].rooms).toHaveLength(0)
    expect(() => svc.saveProject(p.id, { thumbnail: 'javascript:alert(1)' })).toThrow(/thumbnail/)
    const dup = svc.duplicateProject(p.id)
    expect(dup.name).toBe('My room (copy)')
    svc.renameProject(p.id, 'Bedroom study')
    svc.archiveProject(dup.id, true)
    expect(svc.projects().map((x) => x.name)).toEqual(expect.arrayContaining(['Bedroom study', 'AI future film']))
    expect(svc.projects().some((x) => x.id === dup.id && x.tool === 'design3d')).toBe(false)
    expect(svc.projects({ includeArchived: true }).some((x) => x.id === dup.id)).toBe(true)
    svc.deleteProject(dup.id)
    expect(() => svc.project(dup.id)).toThrow(/no longer exists/)
    const dash = svc.dashboard()
    expect(dash.tools).toHaveLength(8)
    expect(dash.recentProjects.some((x) => x.tool === 'video')).toBe(true)
    expect(dash.activity.some((a) => a.kind === 'created')).toBe(true)
    svc.setFavorite('design3d', true)
    expect(svc.dashboard().tools.find((t) => t.id === 'design3d')!.favorite).toBe(true)
  })

  it('stores shared assets with content checks and deduplication', () => {
    const { svc } = setup()
    expect(() => svc.addAsset(Buffer.from('not a glb'), 'chair.glb')).toThrow(/valid GLB/)
    expect(() => svc.addAsset(Buffer.from('x'), 'virus.exe')).toThrow(/not supported/)
    expect(() => svc.addAsset(Buffer.from('{"nope":1}'), 'scene.gltf')).toThrow(/glTF/)
    const a = svc.addAsset(PNG, 'wood.png')
    expect(a.kind).toBe('texture')
    expect(svc.addAsset(PNG, 'copy.png').id).toBe(a.id) // same content → same asset
    const glb = Buffer.concat([Buffer.from('glTF'), Buffer.alloc(16)])
    expect(svc.addAsset(glb, 'model.glb').kind).toBe('model')
    expect(Buffer.from(svc.assetData(a.id).base64, 'base64').equals(PNG)).toBe(true)
    svc.deleteAsset(a.id)
    expect(svc.assets('texture')).toHaveLength(0)
  })

  it('generates from descriptions without AI, with AI, and falls back when the AI fails', async () => {
    const plain = setup()
    const r = await plain.svc.generateProject(HOUSE)
    expect(r.source).toBe('rules')
    expect(r.note).toMatch(/No AI provider/)
    expect((r.project.data as DesignDoc).floors).toHaveLength(2)
    // AI spec, with the built-in reading guaranteeing nothing requested is dropped.
    const ai = setup({ complete: async () => JSON.stringify({ name: 'Glass House', kind: 'building', style: 'modern', floors: 2, rooms: [{ type: 'master_bedroom' }, { type: 'bedroom', count: 4 }, { type: 'kitchen', area: 30 }, { type: 'living' }], outdoor: ['pool'] }) })
    const r2 = await ai.svc.generateProject(HOUSE)
    expect(r2.source).toBe('ai')
    expect(r2.project.name).toBe('Glass House')
    const types = (r2.project.data as DesignDoc).floors.flatMap((f) => f.rooms.map((x) => x.type))
    expect(types).toEqual(expect.arrayContaining(['cinema', 'court', 'garage'])) // added back from the request
    const bad = setup({ complete: async () => 'I cannot do that' })
    expect((await bad.svc.generateProject(HOUSE)).source).toBe('rules')
    await expect(plain.svc.generateProject('a room', { image: { base64: PNG.toString('base64'), mediaType: 'image/png' } })).rejects.toThrow(/vision-capable/)
    const vis = setup({ describeImage: async () => 'A bright kitchen with an island, about 20 square metres.' })
    const r3 = await vis.svc.generateProject('', { image: { base64: PNG.toString('base64'), mediaType: 'image/png' } })
    expect((r3.project.data as DesignDoc).floors[0].rooms[0].type).toBe('kitchen')
  })

  it('assistant: applies validated edits, asks before structural changes, offers variants, rejects bad operations', async () => {
    const { svc } = setup()
    const p = (await svc.generateProject('a modern bungalow with two bedrooms, a kitchen and a living room')).project
    const doc = p.data as DesignDoc
    const r = await svc.assist(p.id, 'Change the flooring to dark oak')
    expect(r.source).toBe('rules')
    expect(r.ops).toEqual([expect.objectContaining({ op: 'set_materials', target: 'floors', material: 'oak-dark' })])
    expect(r.needsConfirmation).toBe(false)
    const w = await svc.assist(p.id, 'Make the lighting warmer')
    expect(w.ops[0]).toMatchObject({ op: 'set_env' })
    const s = await svc.assist(p.id, 'add a bedroom upstairs')
    expect(s.needsConfirmation).toBe(true)
    expect(s.preview[0]).toMatch(/Add a bedroom/)
    const v = await svc.assist(p.id, 'Show me three different exterior designs')
    expect(v.variants).toHaveLength(3)
    // AI path: invalid or impossible operations are dropped, valid ones kept.
    const sofa = doc.objects.find((o) => o.catalog.startsWith('sofa'))!
    const ai = setup({ complete: async (q) => (q.system.includes('design assistant') ? JSON.stringify({ reply: 'Done.', ops: [{ op: 'replace_object', id: sofa.id, catalog: 'sofa-l', scale: 1.2 }, { op: 'update_object', id: 'ghost', patch: { x: 1 } }, { op: 'teleport' }] }) : 'null') })
    const p2 = ai.svc.createProject({ tool: 'design3d', name: 'x', data: doc })
    const r2 = await ai.svc.assist(p2.id, 'Replace the sofa with a larger one', [sofa.id])
    expect(r2.source).toBe('ai')
    expect(r2.ops).toHaveLength(1)
    expect(r2.rejected).toHaveLength(2)
    // applyOps (used by the Brain) changes the saved project and notifies the open editor.
    const after = ai.svc.applyOps(p2.id, r2.ops)
    expect((after.data as DesignDoc).objects.find((o) => o.id === sofa.id)!.catalog).toBe('sofa-l')
    expect(ai.events.some((e) => (e as { type: string }).type === 'tools-design-ops')).toBe(true)
    expect(summarize(after.data as DesignDoc, [sofa.id])).toMatch(/\[SELECTED\]/)
  })

  it('AI context, Video Creation Studio adapter and cross-tool send', async () => {
    const { svc, imported } = setup()
    const p = svc.createProject({ tool: 'design3d', name: 'Loft', data: generate(parseDescription('an office of 12 m2')) })
    const desk = (p.data as DesignDoc).objects.find((o) => o.catalog === 'desk')!
    svc.setContext({ tool: 'design3d', projectId: p.id, selection: [desk.id], view: '3d' })
    expect(svc.contextLine()).toMatch(/3D Design Studio is open with project “Loft” .*selected: Desk/)
    await svc.sendToVideo(7, `data:image/png;base64,${PNG.toString('base64')}`, 'Loft render')
    expect(imported[0]).toMatchObject({ id: 7, name: 'Loft render.png' })
    await expect(svc.sendToVideo(7, Buffer.from('nope').toString('base64'), 'x')).rejects.toThrow(/Not a PNG/)
  })
})

describe('design tools and routing', () => {
  it('routes design requests and builds/edits real scenes', async () => {
    for (const t of ['Design a house with a pool in 3D', 'Show me the floor plan', 'Replace the sofa with a larger one', 'make the lighting warmer']) expect(routeGroups(t, 'assistant' as never).has('design'), t).toBe(true)
    const { svc, events } = setup()
    const nav: unknown[] = []
    const ctx = { toolsStudio: svc, emit: (e: unknown) => nav.push(e) } as never
    const run = (n: string, i: unknown) => designTools.find((t) => t.name === n)!.run(i as never, ctx)
    const out = String(await run('design_create', { description: 'a scandinavian bungalow with three bedrooms and a garden' }))
    expect(out).toMatch(/Created project #\d+ .* rooms/)
    expect(nav[0]).toMatchObject({ type: 'navigate', target: 'view:tools' })
    await expect(run('design_scene', {})).rejects.toThrow(/No 3D design is open/)
    const id = svc.projects({ tool: 'design3d' })[0].id
    svc.setContext({ tool: 'design3d', projectId: id })
    expect(String(await run('design_scene', { estimate: true }))).toMatch(/NOT a quotation/)
    expect(String(await run('design_edit', { request: 'change the flooring to dark oak' }))).toMatch(/Applied: Set floors to Dark oak/)
    expect(String(await run('design_edit', { request: 'add a bedroom upstairs' }))).toMatch(/waiting for the user to confirm/)
    expect(nav.some((e) => (e as { type: string }).type === 'tools-design-proposal')).toBe(true)
    void events
  })
})
