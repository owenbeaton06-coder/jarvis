// The 3D Design Studio document model — the single source of truth for the 3D viewport, the 2D floor
// plan, the AI assistant, estimates and exports, so dimensions always agree between 2D and 3D.
// All edits are pure operations (doc in → new doc out), validated, so the AI and the editor change the
// same real scene and every change can be undone.
import { MATERIAL, OBJECT } from './catalog'

export const DOC_VERSION = 1
export type Side = 'n' | 's' | 'e' | 'w'
export type RoomType = 'bedroom' | 'master_bedroom' | 'bathroom' | 'ensuite' | 'kitchen' | 'living' | 'dining' | 'office' | 'cinema' | 'gym' | 'court' | 'garage' | 'laundry' | 'hallway' | 'closet' | 'family' | 'playroom' | 'storage' | 'lobby' | 'meeting' | 'open_office' | 'room'

export interface Room {
  id: string
  name: string
  type: RoomType
  /** Rectangle on the floor plan, metres (x → east, z → south). */
  x: number
  z: number
  w: number
  d: number
  floorMaterial: string
  wallMaterial: string
  ceiling: boolean
}
export interface Opening {
  id: string
  roomId: string
  side: Side
  /** Centre position along the side, 0..1. */
  t: number
  kind: 'door' | 'window' | 'garage_door' | 'sliding_door'
  width: number
  height: number
  sill: number
}
export interface Stair {
  id: string
  x: number
  z: number
  w: number
  d: number
  /** Direction of ascent. */
  dir: Side
}
export interface Floor {
  id: string
  name: string
  height: number
  rooms: Room[]
  openings: Opening[]
  stairs: Stair[]
}
export interface Obj {
  id: string
  catalog: string
  name: string
  /** Floor index, or -1 for the site (outdoor, ground level). */
  floor: number
  x: number
  y: number
  z: number
  rotY: number
  w: number
  d: number
  h: number
  material: string
  material2?: string
  color?: string
  groupId?: string | null
  locked?: boolean
  modelAssetId?: number | null
}
export interface Group {
  id: string
  name: string
}
export interface DesignDoc {
  version: number
  kind: 'building' | 'room' | 'outdoor' | 'object' | 'empty'
  name: string
  style: string
  floors: Floor[]
  objects: Obj[]
  groups: Group[]
  site: { w: number; d: number; ground: string; x: number; z: number }
  roof: { type: 'flat' | 'gable' | 'none'; material: string; overhang: number }
  exterior: { wall: string; trim: string }
  env: { time: number; preset: 'draft' | 'standard' | 'high' | 'photo'; warmth: number }
  region: { country: string; region: string; currency: string }
  notes: string
}

let seq = 0
export const uid = (p: string) => `${p}${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
const r2 = (v: number) => Math.round(v * 100) / 100

export function emptyDoc(name = 'Untitled design'): DesignDoc {
  return { version: DOC_VERSION, kind: 'empty', name, style: 'modern', floors: [{ id: uid('f'), name: 'Ground floor', height: 2.7, rooms: [], openings: [], stairs: [] }], objects: [], groups: [], site: { w: 30, d: 30, ground: 'grass', x: -5, z: -5 }, roof: { type: 'none', material: 'roof-shingle', overhang: 0.4 }, exterior: { wall: 'stucco-white', trim: 'metal-black' }, env: { time: 14, preset: 'standard', warmth: 0.5 }, region: { country: 'CA', region: 'ON', currency: 'CAD' }, notes: '' }
}

// ---------------------------------------------------------------- geometry helpers

export const floorElevation = (doc: DesignDoc, i: number) => doc.floors.slice(0, Math.max(0, i)).reduce((a, f) => a + f.height + 0.25, 0)
export function bounds(doc: DesignDoc): { x: number; z: number; w: number; d: number } | null {
  const rs = doc.floors.flatMap((f) => f.rooms)
  if (!rs.length) return null
  const x0 = Math.min(...rs.map((r) => r.x))
  const z0 = Math.min(...rs.map((r) => r.z))
  const x1 = Math.max(...rs.map((r) => r.x + r.w))
  const z1 = Math.max(...rs.map((r) => r.z + r.d))
  return { x: x0, z: z0, w: x1 - x0, d: z1 - z0 }
}
export const roomArea = (r: Room) => r.w * r.d
export function sideSegment(r: Room, s: Side): { x1: number; z1: number; x2: number; z2: number } {
  if (s === 'n') return { x1: r.x, z1: r.z, x2: r.x + r.w, z2: r.z }
  if (s === 's') return { x1: r.x, z1: r.z + r.d, x2: r.x + r.w, z2: r.z + r.d }
  if (s === 'w') return { x1: r.x, z1: r.z, x2: r.x, z2: r.z + r.d }
  return { x1: r.x + r.w, z1: r.z, x2: r.x + r.w, z2: r.z + r.d }
}

export interface WallSeg {
  x1: number
  z1: number
  x2: number
  z2: number
  exterior: boolean
  /** Openings on this segment: position along it (m from x1,z1) and size. */
  holes: { at: number; width: number; height: number; sill: number; kind: Opening['kind']; id: string }[]
  material: string
}

/** Derives wall segments from room rectangles: shared edges become one interior wall; edges on the
 *  building outline are exterior walls. Openings attach by their room side. */
export function walls(doc: DesignDoc, floorIndex: number): WallSeg[] {
  const f = doc.floors[floorIndex]
  if (!f) return []
  const EPS = 0.02
  type E = { horiz: boolean; c: number; a: number; b: number; rooms: Room[] }
  const edges: E[] = []
  for (const r of f.rooms) {
    for (const s of ['n', 's', 'w', 'e'] as Side[]) {
      const g = sideSegment(r, s)
      const horiz = s === 'n' || s === 's'
      edges.push({ horiz, c: horiz ? g.z1 : g.x1, a: horiz ? g.x1 : g.z1, b: horiz ? g.x2 : g.z2, rooms: [r] })
    }
  }
  // Split all edges at every breakpoint of collinear edges so overlaps become identical pieces.
  const out: WallSeg[] = []
  const groups = new Map<string, E[]>()
  for (const e of edges) {
    const k = `${e.horiz ? 'h' : 'v'}:${Math.round(e.c / EPS)}`
    const g = groups.get(k) ?? []
    g.push(e)
    groups.set(k, g)
  }
  for (const g of groups.values()) {
    const pts = [...new Set(g.flatMap((e) => [r2(e.a), r2(e.b)]))].sort((a, b) => a - b)
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i]
      const b = pts[i + 1]
      if (b - a < EPS) continue
      const mid = (a + b) / 2
      const owners = g.filter((e) => e.a - EPS <= mid && e.b + EPS >= mid).flatMap((e) => e.rooms)
      if (!owners.length) continue
      const c = g[0].c
      const horiz = g[0].horiz
      const seg: WallSeg = horiz ? { x1: a, z1: c, x2: b, z2: c, exterior: owners.length === 1, holes: [], material: owners[0].wallMaterial } : { x1: c, z1: a, x2: c, z2: b, exterior: owners.length === 1, holes: [], material: owners[0].wallMaterial }
      // Openings whose centre falls on this piece.
      for (const o of f.openings) {
        const r = owners.find((x) => x.id === o.roomId)
        if (!r) continue
        const sg = sideSegment(r, o.side)
        const oh = o.side === 'n' || o.side === 's'
        if (oh !== horiz) continue
        const oc = oh ? sg.z1 : sg.x1
        if (Math.abs(oc - c) > EPS) continue
        const pos = (oh ? sg.x1 : sg.z1) + o.t * (oh ? sg.x2 - sg.x1 : sg.z2 - sg.z1)
        if (pos < a || pos > b) continue
        seg.holes.push({ at: pos - a, width: Math.min(o.width, b - a - 0.1), height: o.height, sill: o.sill, kind: o.kind, id: o.id })
      }
      // Merge with a previous collinear piece of the same kind and no gap (fewer meshes).
      const prev = out[out.length - 1]
      if (prev && prev.exterior === seg.exterior && !seg.holes.length && !prev.holes.length && (horiz ? prev.z1 === seg.z1 && prev.z2 === seg.z2 && Math.abs(prev.x2 - seg.x1) < EPS : prev.x1 === seg.x1 && Math.abs(prev.z2 - seg.z1) < EPS) && prev.material === seg.material) {
        if (horiz) prev.x2 = seg.x2
        else prev.z2 = seg.z2
      } else out.push(seg)
    }
  }
  return out
}

// ---------------------------------------------------------------- operations

export type Op =
  | { op: 'add_object'; catalog: string; floor?: number; x?: number; z?: number; y?: number; rotY?: number; w?: number; d?: number; h?: number; material?: string; name?: string; room?: string; id?: string; modelAssetId?: number }
  | { op: 'update_object'; id: string; patch: Partial<Omit<Obj, 'id'>> }
  | { op: 'remove_object'; id: string }
  | { op: 'replace_object'; id: string; catalog: string; scale?: number }
  | { op: 'duplicate'; ids: string[]; dx?: number; dz?: number }
  | { op: 'group'; ids: string[]; name?: string }
  | { op: 'ungroup'; groupId: string }
  | { op: 'add_room'; floor: number; type: RoomType; name?: string; x?: number; z?: number; w: number; d: number; furnish?: boolean }
  | { op: 'update_room'; id: string; patch: Partial<Omit<Room, 'id'>> }
  | { op: 'remove_room'; id: string }
  | { op: 'add_floor'; name?: string; height?: number; copyFootprint?: boolean }
  | { op: 'remove_floor'; index: number }
  | { op: 'add_opening'; roomId: string; side: Side; kind: Opening['kind']; t?: number; width?: number; height?: number }
  | { op: 'remove_opening'; id: string }
  | { op: 'merge_rooms'; ids: string[]; name?: string; type?: RoomType }
  | { op: 'set_materials'; target: 'floors' | 'walls' | 'exterior' | 'roof' | 'ground'; material: string; roomIds?: string[] }
  | { op: 'set_roof'; type: DesignDoc['roof']['type']; material?: string }
  | { op: 'set_env'; time?: number; preset?: DesignDoc['env']['preset']; warmth?: number }
  | { op: 'set_style'; style: string }
  | { op: 'set_region'; country: string; region: string }
  | { op: 'furnish_room'; roomId: string }
  | { op: 'add_outdoor'; feature: 'pool' | 'patio' | 'garden' | 'driveway' | 'fence' | 'outdoor_kitchen' | 'court' | 'trees' }

export const STRUCTURAL: Op['op'][] = ['add_room', 'remove_room', 'add_floor', 'remove_floor', 'merge_rooms']

function findRoom(doc: DesignDoc, id: string): { f: number; r: Room } | null {
  for (let f = 0; f < doc.floors.length; f++) {
    const r = doc.floors[f].rooms.find((x) => x.id === id)
    if (r) return { f, r }
  }
  return null
}
const mat = (id: string | undefined, fallback: string) => (id && MATERIAL[id] ? id : fallback)

export function makeObject(catalog: string, p: Partial<Obj> = {}): Obj {
  const def = OBJECT[catalog] ?? OBJECT.box
  return { id: p.id ?? uid('o'), catalog: def.id, name: p.name ?? def.name, floor: p.floor ?? 0, x: p.x ?? 0, y: p.y ?? 0, z: p.z ?? 0, rotY: p.rotY ?? 0, w: p.w ?? def.size[0], d: p.d ?? def.size[1], h: p.h ?? def.size[2], material: mat(p.material, def.material), material2: def.material2, groupId: null, modelAssetId: p.modelAssetId ?? null }
}

/** Applies one operation. Throws on invalid input (unknown ids, impossible values). */
export function apply(doc: DesignDoc, op: Op): DesignDoc {
  const d: DesignDoc = structuredClone(doc)
  switch (op.op) {
    case 'add_object': {
      if (!OBJECT[op.catalog]) throw new Error(`Unknown object type “${op.catalog}”.`)
      let x = op.x
      let z = op.z
      let floor = op.floor ?? 0
      if (op.room) {
        const fr = findRoom(d, op.room)
        if (!fr) throw new Error('Unknown room.')
        floor = fr.f
        x ??= fr.r.x + fr.r.w / 2
        z ??= fr.r.z + fr.r.d / 2
      }
      if (floor >= d.floors.length || floor < -1) throw new Error('Unknown floor.')
      const o = makeObject(op.catalog, { id: op.id, floor, x: x ?? 0, z: z ?? 0, y: op.y ?? 0, rotY: op.rotY ?? 0, w: op.w, d: op.d, h: op.h, material: op.material, name: op.name, modelAssetId: op.modelAssetId })
      d.objects.push(o)
      if (d.kind === 'empty') d.kind = 'object'
      return d
    }
    case 'update_object': {
      const o = d.objects.find((x) => x.id === op.id)
      if (!o) throw new Error('Unknown object.')
      const p = op.patch
      if (p.material !== undefined && !MATERIAL[p.material]) throw new Error(`Unknown material “${p.material}”.`)
      Object.assign(o, p)
      o.w = clamp(o.w, 0.02, 200)
      o.d = clamp(o.d, 0.02, 200)
      o.h = clamp(o.h, 0.005, 100)
      if (p.color !== undefined && p.color && !/^#[0-9a-f]{6}$/i.test(p.color)) throw new Error('Colours are #rrggbb.')
      return d
    }
    case 'remove_object': {
      const before = d.objects.length
      d.objects = d.objects.filter((x) => x.id !== op.id)
      if (d.objects.length === before) throw new Error('Unknown object.')
      return d
    }
    case 'replace_object': {
      const o = d.objects.find((x) => x.id === op.id)
      const def = OBJECT[op.catalog]
      if (!o || !def) throw new Error('Unknown object or type.')
      const s = op.scale ?? 1
      Object.assign(o, { catalog: def.id, name: def.name, w: def.size[0] * s, d: def.size[1] * s, h: def.size[2] * (s > 1 ? 1 : s), material: def.material, material2: def.material2 })
      return d
    }
    case 'duplicate': {
      for (const id of op.ids) {
        const o = d.objects.find((x) => x.id === id)
        if (!o) throw new Error('Unknown object.')
        d.objects.push({ ...structuredClone(o), id: uid('o'), x: o.x + (op.dx ?? 0.5), z: o.z + (op.dz ?? 0.5), groupId: null })
      }
      return d
    }
    case 'group': {
      if (op.ids.length < 2) throw new Error('Select at least two objects to group.')
      const g = { id: uid('g'), name: op.name ?? `Group ${d.groups.length + 1}` }
      d.groups.push(g)
      for (const id of op.ids) {
        const o = d.objects.find((x) => x.id === id)
        if (!o) throw new Error('Unknown object.')
        o.groupId = g.id
      }
      return d
    }
    case 'ungroup': {
      d.groups = d.groups.filter((g) => g.id !== op.groupId)
      for (const o of d.objects) if (o.groupId === op.groupId) o.groupId = null
      return d
    }
    case 'add_room': {
      const f = d.floors[op.floor]
      if (!f) throw new Error('Unknown floor.')
      const b = bounds(d)
      const x = op.x ?? (b ? b.x + b.w : 0)
      const z = op.z ?? (b ? b.z : 0)
      const r = newRoom(op.type, op.name, x, z, clamp(op.w, 1, 60), clamp(op.d, 1, 60), d.style)
      f.rooms.push(r)
      autoOpenings(d, op.floor, r)
      if (op.furnish !== false) d.objects.push(...furnish(r, op.floor, d.style))
      if (d.kind === 'empty') d.kind = 'room'
      return d
    }
    case 'update_room': {
      const fr = findRoom(d, op.id)
      if (!fr) throw new Error('Unknown room.')
      const p = op.patch
      if (p.floorMaterial && !MATERIAL[p.floorMaterial]) throw new Error('Unknown floor material.')
      if (p.wallMaterial && !MATERIAL[p.wallMaterial]) throw new Error('Unknown wall material.')
      const before = { ...fr.r }
      Object.assign(fr.r, p)
      fr.r.w = clamp(fr.r.w, 0.8, 80)
      fr.r.d = clamp(fr.r.d, 0.8, 80)
      // Furniture in the room moves with it.
      const dx = fr.r.x - before.x
      const dz = fr.r.z - before.z
      if (dx || dz) for (const o of d.objects) if (o.floor === fr.f && o.x >= before.x && o.x <= before.x + before.w && o.z >= before.z && o.z <= before.z + before.d) (o.x += dx, (o.z += dz))
      return d
    }
    case 'remove_room': {
      const fr = findRoom(d, op.id)
      if (!fr) throw new Error('Unknown room.')
      const r = fr.r
      d.floors[fr.f].rooms = d.floors[fr.f].rooms.filter((x) => x.id !== op.id)
      d.floors[fr.f].openings = d.floors[fr.f].openings.filter((o) => o.roomId !== op.id)
      d.objects = d.objects.filter((o) => !(o.floor === fr.f && o.x > r.x && o.x < r.x + r.w && o.z > r.z && o.z < r.z + r.d))
      return d
    }
    case 'add_floor': {
      const top = d.floors[d.floors.length - 1]
      const f: Floor = { id: uid('f'), name: op.name ?? `${ordinal(d.floors.length)} floor`, height: clamp(op.height ?? 2.7, 2.2, 6), rooms: [], openings: [], stairs: [] }
      if (op.copyFootprint !== false && top) {
        const b = bounds({ ...d, floors: [top] })
        if (b) f.rooms.push(newRoom('room', 'Open space', b.x, b.z, b.w, b.d, d.style))
      }
      d.floors.push(f)
      return d
    }
    case 'remove_floor': {
      if (d.floors.length <= 1) throw new Error('A design needs at least one floor.')
      if (!d.floors[op.index]) throw new Error('Unknown floor.')
      d.floors.splice(op.index, 1)
      d.objects = d.objects.filter((o) => o.floor !== op.index).map((o) => (o.floor > op.index ? { ...o, floor: o.floor - 1 } : o))
      return d
    }
    case 'add_opening': {
      const fr = findRoom(d, op.roomId)
      if (!fr) throw new Error('Unknown room.')
      const def = op.kind === 'window' ? { width: 1.4, height: 1.3, sill: 0.9 } : op.kind === 'garage_door' ? { width: 2.7, height: 2.3, sill: 0 } : op.kind === 'sliding_door' ? { width: 2.4, height: 2.2, sill: 0 } : { width: 0.9, height: 2.1, sill: 0 }
      d.floors[fr.f].openings.push({ id: uid('op'), roomId: op.roomId, side: op.side, t: clamp(op.t ?? 0.5, 0.05, 0.95), kind: op.kind, width: op.width ?? def.width, height: op.height ?? def.height, sill: def.sill })
      return d
    }
    case 'remove_opening': {
      for (const f of d.floors) f.openings = f.openings.filter((o) => o.id !== op.id)
      return d
    }
    case 'merge_rooms': {
      const rs = op.ids.map((id) => findRoom(d, id))
      if (rs.some((x) => !x) || new Set(rs.map((x) => x!.f)).size !== 1 || rs.length < 2) throw new Error('Choose two or more rooms on the same floor.')
      const f = rs[0]!.f
      const x0 = Math.min(...rs.map((x) => x!.r.x))
      const z0 = Math.min(...rs.map((x) => x!.r.z))
      const x1 = Math.max(...rs.map((x) => x!.r.x + x!.r.w))
      const z1 = Math.max(...rs.map((x) => x!.r.z + x!.r.d))
      if (Math.abs(rs.reduce((a, x) => a + roomArea(x!.r), 0) - (x1 - x0) * (z1 - z0)) > 0.5) throw new Error('Only rooms that together form a rectangle can be merged (open-concept).')
      const first = rs[0]!.r
      const merged = { ...first, id: uid('r'), name: op.name ?? rs.map((x) => x!.r.name).join(' + '), type: op.type ?? first.type, x: x0, z: z0, w: x1 - x0, d: z1 - z0 }
      const ids = new Set(op.ids)
      const fl = d.floors[f]
      const keptOpenings = fl.openings.filter((o) => ids.has(o.roomId) && isExteriorOpening(d, f, o)).map((o) => reattach(o, findRoom(d, o.roomId)!.r, merged))
      fl.rooms = fl.rooms.filter((r) => !ids.has(r.id)).concat(merged)
      fl.openings = fl.openings.filter((o) => !ids.has(o.roomId)).concat(keptOpenings)
      return d
    }
    case 'set_materials': {
      if (!MATERIAL[op.material]) throw new Error(`Unknown material “${op.material}”.`)
      if (op.target === 'exterior') d.exterior.wall = op.material
      else if (op.target === 'roof') d.roof.material = op.material
      else if (op.target === 'ground') d.site.ground = op.material
      else for (const f of d.floors) for (const r of f.rooms) if (!op.roomIds?.length || op.roomIds.includes(r.id)) r[op.target === 'floors' ? 'floorMaterial' : 'wallMaterial'] = op.material
      return d
    }
    case 'set_roof':
      d.roof.type = op.type
      if (op.material) d.roof.material = mat(op.material, d.roof.material)
      return d
    case 'set_env':
      if (op.time !== undefined) d.env.time = clamp(op.time, 0, 24)
      if (op.preset) d.env.preset = op.preset
      if (op.warmth !== undefined) d.env.warmth = clamp(op.warmth, 0, 1)
      return d
    case 'set_style':
      d.style = op.style.slice(0, 40)
      return d
    case 'set_region': {
      const cur: Record<string, string> = { CA: 'CAD', US: 'USD', GB: 'GBP', EU: 'EUR', AU: 'AUD' }
      if (!cur[op.country]) throw new Error('Unsupported country.')
      d.region = { country: op.country, region: op.country === 'CA' ? (op.region || 'ON') : '', currency: cur[op.country] }
      return d
    }
    case 'furnish_room': {
      const fr = findRoom(d, op.roomId)
      if (!fr) throw new Error('Unknown room.')
      d.objects.push(...furnish(fr.r, fr.f, d.style))
      return d
    }
    case 'add_outdoor':
      d.objects.push(...outdoor(d, op.feature))
      return d
  }
  throw new Error('Unknown operation.')
}
export const applyAll = (doc: DesignDoc, ops: Op[]) => ops.reduce(apply, doc)

function isExteriorOpening(doc: DesignDoc, f: number, o: Opening): boolean {
  const ws = walls(doc, f)
  return ws.some((w) => w.exterior && w.holes.some((h) => h.id === o.id))
}
function reattach(o: Opening, from: Room, to: Room): Opening {
  const s = sideSegment(from, o.side)
  const horiz = o.side === 'n' || o.side === 's'
  const pos = (horiz ? s.x1 : s.z1) + o.t * (horiz ? s.x2 - s.x1 : s.z2 - s.z1)
  const t2 = sideSegment(to, o.side)
  const t = (pos - (horiz ? t2.x1 : t2.z1)) / Math.max(0.01, horiz ? t2.x2 - t2.x1 : t2.z2 - t2.z1)
  return { ...o, roomId: to.id, t: clamp(t, 0.05, 0.95) }
}
const ordinal = (n: number) => ['Ground', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth'][n] ?? `Level ${n + 1}`

// ---------------------------------------------------------------- rooms and furnishing

const STYLE_FLOOR: Record<string, Partial<Record<RoomType, string>>> = {
  modern: { living: 'oak-light', kitchen: 'tile-grey', bathroom: 'marble-white', ensuite: 'marble-white', garage: 'concrete', court: 'court-maple', cinema: 'carpet-beige', gym: 'vinyl-grey', laundry: 'tile-grey', hallway: 'oak-light' },
  luxury: { living: 'marble-white', kitchen: 'marble-white', bathroom: 'marble-black', ensuite: 'marble-white', dining: 'walnut', master_bedroom: 'walnut', garage: 'concrete', court: 'court-maple', cinema: 'carpet-beige', gym: 'vinyl-grey', hallway: 'marble-white', lobby: 'marble-white' },
  rustic: { living: 'oak-dark', kitchen: 'stone-slate', bathroom: 'tile-white', garage: 'concrete', hallway: 'oak-dark' },
  industrial: { living: 'concrete', kitchen: 'concrete', bathroom: 'tile-grey', office: 'concrete', open_office: 'concrete', garage: 'concrete' },
  scandinavian: { living: 'oak-light', kitchen: 'oak-light', bathroom: 'tile-white', bedroom: 'oak-light', master_bedroom: 'oak-light' }
}
export const ROOM_NAME: Record<RoomType, string> = { bedroom: 'Bedroom', master_bedroom: 'Primary bedroom', bathroom: 'Bathroom', ensuite: 'Ensuite', kitchen: 'Kitchen', living: 'Living room', dining: 'Dining room', office: 'Office', cinema: 'Home cinema', gym: 'Gym', court: 'Basketball court', garage: 'Garage', laundry: 'Laundry', hallway: 'Hallway', closet: 'Walk-in closet', family: 'Family room', playroom: 'Playroom', storage: 'Storage', lobby: 'Lobby', meeting: 'Meeting room', open_office: 'Open office', room: 'Room' }

export function newRoom(type: RoomType, name: string | undefined, x: number, z: number, w: number, d: number, style: string): Room {
  const sf = STYLE_FLOOR[style] ?? STYLE_FLOOR.modern
  const floorMaterial = sf[type] ?? (type.includes('bed') ? 'carpet-beige' : 'oak-light')
  const wallMaterial = type === 'bathroom' || type === 'ensuite' ? 'tile-white' : type === 'garage' || type === 'court' ? 'concrete-rough' : type === 'cinema' ? 'paint-charcoal' : style === 'industrial' ? 'concrete' : 'paint-white'
  return { id: uid('r'), name: name ?? ROOM_NAME[type], type, x: r2(x), z: r2(z), w: r2(w), d: r2(d), floorMaterial, wallMaterial, ceiling: true }
}

/** Furniture placement rules per room type (objects positioned relative to the room rectangle). */
export function furnish(r: Room, floor: number, style = 'modern'): Obj[] {
  const out: Obj[] = []
  const at = (catalog: string, fx: number, fz: number, rotY = 0, p: Partial<Obj> = {}) => {
    const def = OBJECT[catalog]
    const rot = (rotY * Math.PI) / 180
    const halfX = Math.abs(Math.cos(rot)) * def.size[0] / 2 + Math.abs(Math.sin(rot)) * def.size[1] / 2
    const halfZ = Math.abs(Math.sin(rot)) * def.size[0] / 2 + Math.abs(Math.cos(rot)) * def.size[1] / 2
    const x = clamp(r.x + fx * r.w, r.x + halfX + 0.05, r.x + r.w - halfX - 0.05)
    const z = clamp(r.z + fz * r.d, r.z + halfZ + 0.05, r.z + r.d - halfZ - 0.05)
    out.push(makeObject(catalog, { floor, x: r2(x), z: r2(z), rotY: rot, ...p }))
  }
  const lux = style === 'luxury'
  switch (r.type) {
    case 'master_bedroom':
    case 'bedroom': {
      const bed = r.type === 'master_bedroom' || r.w * r.d > 16 ? 'bed-king' : r.w * r.d > 10 ? 'bed-queen' : 'bed-single'
      at(bed, 0.5, 0)
      at('nightstand', 0.5 - (OBJECT[bed].size[0] / 2 + 0.35) / r.w, 0)
      if (bed !== 'bed-single') at('nightstand', 0.5 + (OBJECT[bed].size[0] / 2 + 0.35) / r.w, 0)
      at('wardrobe', 1, 0.75, -90)
      at('rug', 0.5, 0.55)
      at('lamp-ceiling', 0.5, 0.5, 0, { y: 0 })
      if (r.w * r.d > 18) at('armchair', 0.12, 0.85, 45)
      break
    }
    case 'bathroom':
    case 'ensuite':
      at('vanity', 0.3, 0)
      at('toilet', 0.75, 0)
      if (r.w * r.d > 7) at('bathtub', 0.5, 1)
      else at('shower', 1, 1)
      at('lamp-ceiling', 0.5, 0.5)
      break
    case 'kitchen':
      at('counter', 0.5, 0)
      at('fridge', 0.05, 0)
      at('stove', 0.62, 0)
      at('sink-kitchen', 0.38, 0)
      if (r.w > 3.6 && r.d > 3.6) {
        at('island', 0.5, 0.55)
        at('stool', 0.4, 0.8, 180)
        at('stool', 0.6, 0.8, 180)
      }
      at('pendant', 0.5, 0.55)
      break
    case 'dining':
      at('table-dining', 0.5, 0.5)
      for (const [fx, fz, rot] of [[0.35, 0.3, 0], [0.5, 0.3, 0], [0.65, 0.3, 0], [0.35, 0.7, 180], [0.5, 0.7, 180], [0.65, 0.7, 180]] as const) at('chair-dining', fx, fz, rot)
      at('pendant', 0.5, 0.5)
      break
    case 'living':
    case 'family':
      at(lux || r.w * r.d > 30 ? 'sofa-l' : 'sofa-3', 0.5, 0.82, 180)
      at('table-coffee', 0.5, 0.55)
      at('tv-unit', 0.5, 0)
      at('tv', 0.5, 0, 0, { y: 0.5 })
      at('rug', 0.5, 0.6)
      at('lamp-floor', 0.08, 0.9)
      at('plant', 0.95, 0.08)
      at('armchair', 0.12, 0.45, 90)
      break
    case 'office':
      at(lux ? 'desk-standing' : 'desk', 0.5, 0.1)
      at('chair-office', 0.5, 0.3, 180)
      at('bookshelf', 0, 0.5, 90)
      at('lamp-floor', 0.9, 0.1)
      break
    case 'cinema':
      at('cinema-screen', 0.5, 0)
      at('cinema-seats', 0.5, 0.6, 180)
      if (r.d > 6) at('cinema-seats', 0.5, 0.85, 180, { y: 0.3 })
      break
    case 'gym':
      at('rug', 0.5, 0.5, 0, { w: Math.min(4, r.w - 1), d: Math.min(3, r.d - 1), material: 'vinyl-grey' })
      at('bench', 0.5, 0.5)
      break
    case 'court':
      at('court-lines', 0.5, 0.5, 0, { w: r.w - 1, d: r.d - 1 })
      at('hoop', 0.5, 0.02)
      at('hoop', 0.5, 0.98, 180)
      break
    case 'garage': {
      const cars = Math.max(1, Math.floor(r.w / 3.2))
      for (let i = 0; i < cars; i++) at('car', (i + 0.5) / cars, 0.5)
      break
    }
    case 'laundry':
      at('counter', 0.5, 0, 0, { w: Math.min(2.4, r.w - 0.2) })
      break
    case 'meeting':
      at('table-dining', 0.5, 0.5, 0, { w: Math.min(3.6, r.w - 1.6) })
      at('tv', 0.5, 0, 0, { y: 1 })
      break
    case 'open_office':
      for (let i = 0; i < Math.min(8, Math.floor(r.w / 2)); i++) {
        at('desk', (i + 0.5) / Math.min(8, Math.floor(r.w / 2)), 0.3)
        at('chair-office', (i + 0.5) / Math.min(8, Math.floor(r.w / 2)), 0.45, 180)
      }
      break
    case 'lobby':
      at('sofa-3', 0.5, 0.75, 180)
      at('plant', 0.1, 0.1)
      at('plant', 0.9, 0.1)
      break
  }
  return out
}

function autoOpenings(d: DesignDoc, f: number, r: Room): void {
  const fl = d.floors[f]
  const b = bounds({ ...d, floors: [fl] })
  if (!b) return
  // A door toward the building's interior and a window on each exterior side.
  const sides: Side[] = ['n', 's', 'e', 'w']
  const onOutline = (s: Side) => (s === 'n' ? Math.abs(r.z - b.z) < 0.05 : s === 's' ? Math.abs(r.z + r.d - (b.z + b.d)) < 0.05 : s === 'w' ? Math.abs(r.x - b.x) < 0.05 : Math.abs(r.x + r.w - (b.x + b.w)) < 0.05)
  const inner = sides.find((s) => !onOutline(s))
  if (inner) fl.openings.push({ id: uid('op'), roomId: r.id, side: inner, t: 0.25, kind: r.type === 'garage' ? 'door' : 'door', width: 0.9, height: 2.1, sill: 0 })
  for (const s of sides.filter(onOutline)) {
    if (r.type === 'garage') {
      if (s === 'n') fl.openings.push({ id: uid('op'), roomId: r.id, side: s, t: 0.5, kind: 'garage_door', width: Math.min(r.w - 0.6, 2.7 * Math.max(1, Math.floor(r.w / 3.2)) + 0.3 * (Math.floor(r.w / 3.2) - 1)), height: 2.3, sill: 0 })
      continue
    }
    if (['closet', 'storage', 'hallway', 'cinema', 'court', 'laundry'].includes(r.type)) continue
    const len = s === 'n' || s === 's' ? r.w : r.d
    const n = Math.max(1, Math.min(3, Math.floor(len / 3)))
    for (let i = 0; i < n; i++) fl.openings.push({ id: uid('op'), roomId: r.id, side: s, t: (i + 0.5) / n, kind: r.type === 'living' && s === 's' && i === 0 ? 'sliding_door' : 'window', width: r.type === 'bathroom' || r.type === 'ensuite' ? 0.7 : 1.4, height: r.type === 'living' && s === 's' && i === 0 ? 2.2 : 1.3, sill: r.type === 'living' && s === 's' && i === 0 ? 0 : r.type === 'bathroom' || r.type === 'ensuite' ? 1.5 : 0.9 })
  }
}

// ---------------------------------------------------------------- outdoor

function outdoor(d: DesignDoc, feature: 'pool' | 'patio' | 'garden' | 'driveway' | 'fence' | 'outdoor_kitchen' | 'court' | 'trees'): Obj[] {
  const b = bounds(d) ?? { x: 0, z: 0, w: 10, d: 8 }
  const back = b.z + b.d // south side = back yard
  const mk = (c: string, p: Partial<Obj>) => makeObject(c, { floor: -1, ...p })
  const s = d.site
  switch (feature) {
    case 'pool':
      ensureSite(d, b, 18)
      return [mk('pool', { x: b.x + b.w / 2, z: back + 9, w: Math.min(12, Math.max(8, b.w * 0.5)), d: 5 }), mk('lounger', { x: b.x + b.w / 2 - 3, z: back + 13.2 }), mk('lounger', { x: b.x + b.w / 2 - 1.8, z: back + 13.2 }), mk('umbrella', { x: b.x + b.w / 2 + 4, z: back + 13 })]
    case 'patio':
      ensureSite(d, b, 8)
      return [mk('patio', { x: b.x + b.w / 2, z: back + 2.2, w: Math.min(b.w, 8), d: 4 }), mk('table-dining', { x: b.x + b.w / 2, z: back + 2.2, material: 'siding-wood' })]
    case 'outdoor_kitchen':
      ensureSite(d, b, 8)
      return [mk('outdoor-kitchen', { x: b.x + b.w * 0.2 + 1.5, z: back + 2 })]
    case 'driveway':
      return [mk('driveway', { x: b.x + Math.min(b.w - 4, 4), z: b.z - 5.5, w: 7, d: 10 })]
    case 'garden':
      ensureSite(d, b, 12)
      return [mk('hedge', { x: b.x - 2, z: back + 6, w: 0.8, d: 8, rotY: 0 }), mk('tree', { x: b.x - 3, z: back + 12 }), mk('tree', { x: b.x + b.w + 3, z: back + 11 }), mk('bench', { x: b.x + 2, z: back + 14 }), mk('plant', { x: b.x + 4, z: back + 1 })]
    case 'trees':
      return [mk('tree', { x: s.x + 2, z: s.z + 2 }), mk('tree', { x: s.x + s.w - 2, z: s.z + 2 }), mk('tree', { x: s.x + 2, z: s.z + s.d - 2 }), mk('tree', { x: s.x + s.w - 2, z: s.z + s.d - 2 })]
    case 'court':
      ensureSite(d, b, 20)
      return [mk('patio', { x: b.x + b.w + 9, z: back + 8, w: 15, d: 14, material: 'concrete' }), mk('hoop', { x: b.x + b.w + 9, z: back + 1.6 }), mk('hoop', { x: b.x + b.w + 9, z: back + 14.4, rotY: Math.PI })]
    case 'fence': {
      const out: Obj[] = []
      const segs: [number, number, number, number][] = [[s.x, s.z, s.x + s.w, s.z], [s.x, s.z + s.d, s.x + s.w, s.z + s.d], [s.x, s.z, s.x, s.z + s.d], [s.x + s.w, s.z, s.x + s.w, s.z + s.d]]
      for (const [x1, z1, x2, z2] of segs) {
        const len = Math.hypot(x2 - x1, z2 - z1)
        const n = Math.ceil(len / 5)
        for (let i = 0; i < n; i++) {
          const t = (i + 0.5) / n
          out.push(mk('fence', { x: x1 + (x2 - x1) * t, z: z1 + (z2 - z1) * t, w: len / n, rotY: z1 === z2 ? 0 : Math.PI / 2 }))
        }
      }
      return out
    }
  }
}
function ensureSite(d: DesignDoc, b: { x: number; z: number; w: number; d: number }, backyard: number): void {
  const x = Math.min(d.site.x, b.x - 8)
  const z = Math.min(d.site.z, b.z - 12)
  const x2 = Math.max(d.site.x + d.site.w, b.x + b.w + 8 + (backyard >= 20 ? 18 : 0))
  const z2 = Math.max(d.site.z + d.site.d, b.z + b.d + backyard)
  d.site = { ...d.site, x, z, w: x2 - x, d: z2 - z }
}

// ---------------------------------------------------------------- generation from a specification

export interface DesignSpec {
  name: string
  kind: 'building' | 'room' | 'outdoor'
  style: string
  floors: number
  rooms: { type: RoomType; name?: string; area?: number; floor?: number; count?: number }[]
  outdoor: ('pool' | 'patio' | 'garden' | 'driveway' | 'fence' | 'outdoor_kitchen' | 'court' | 'trees')[]
  roof?: 'flat' | 'gable'
  garageCars?: number
}
export const DEFAULT_AREA: Record<RoomType, number> = { bedroom: 13, master_bedroom: 22, bathroom: 6, ensuite: 8, kitchen: 20, living: 30, dining: 16, office: 12, cinema: 32, gym: 25, court: 420, garage: 21, laundry: 7, hallway: 10, closet: 6, family: 25, playroom: 18, storage: 6, lobby: 30, meeting: 20, open_office: 80, room: 15 }
const PUBLIC: RoomType[] = ['living', 'kitchen', 'dining', 'garage', 'cinema', 'gym', 'court', 'office', 'laundry', 'family', 'lobby', 'meeting', 'open_office', 'playroom', 'storage']

/** Lays out rooms deterministically: two rows along a 1.5 m corridor per floor, with oversized spaces
 *  (courts) as an annex. Produces editable geometry, openings, stairs, furniture and outdoor features. */
export function generate(spec: DesignSpec): DesignDoc {
  const doc = emptyDoc(spec.name || 'Generated design')
  doc.kind = spec.kind === 'room' ? 'room' : spec.kind === 'outdoor' ? 'outdoor' : 'building'
  doc.style = spec.style || 'modern'
  doc.exterior.wall = doc.style === 'rustic' ? 'siding-wood' : doc.style === 'industrial' ? 'brick-red' : doc.style === 'luxury' ? 'stone-sand' : 'stucco-white'
  const floors = clamp(Math.round(spec.floors || 1), 1, 5)
  // Expand counts and assign floors.
  const list: { type: RoomType; name?: string; area: number; floor: number }[] = []
  for (const r of spec.rooms) for (let i = 0; i < clamp(r.count ?? 1, 1, 30); i++) {
    const area = clamp(r.area ?? (r.type === 'garage' ? (spec.garageCars ?? 2) * 3.2 * 6 : DEFAULT_AREA[r.type]), 2, 2000)
    const floor = r.floor !== undefined ? clamp(r.floor, 0, floors - 1) : floors === 1 || PUBLIC.includes(r.type) ? 0 : r.type === 'bathroom' && list.filter((x) => x.type === 'bathroom').length === 0 ? 0 : 1 + (list.filter((x) => x.floor >= 1).length % Math.max(1, floors - 1))
    list.push({ type: r.type, name: r.count && r.count > 1 ? `${r.name ?? ROOM_NAME[r.type]} ${i + 1}` : r.name, area, floor })
  }
  if (spec.garageCars && !list.some((r) => r.type === 'garage')) list.push({ type: 'garage', area: spec.garageCars * 3.2 * 6, floor: 0 })
  for (const r of list) if (r.type === 'garage' && spec.garageCars) r.area = spec.garageCars * 3.2 * 6
  if (doc.kind === 'room') {
    const r = list[0] ?? { type: 'room' as RoomType, area: 15, floor: 0 }
    const w = Math.sqrt(r.area * 1.3)
    const room = newRoom(r.type, r.name, 0, 0, r2(w), r2(r.area / w), doc.style)
    doc.floors[0].rooms.push(room)
    autoOpenings(doc, 0, room)
    doc.objects.push(...furnish(room, 0, doc.style))
    doc.site = { w: w + 10, d: r.area / w + 10, ground: 'grass', x: -5, z: -5 }
    return doc
  }
  while (doc.floors.length < floors) doc.floors.push({ id: uid('f'), name: `${ordinal(doc.floors.length)} floor`, height: 2.7, rooms: [], openings: [], stairs: [] })
  const ROW = 6
  const CORR = 1.6
  const MIN_W = 2.4
  type Item = (typeof list)[number]
  // Columns along each row: a large room alone (full depth), or two small rooms stacked (3 m each).
  type Col = { items: Item[]; w: number }
  const columnsFor = (rooms: Item[]): Col[] => {
    const big = rooms.filter((r) => r.area > 10)
    const small = rooms.filter((r) => r.area <= 10)
    const cols: Col[] = big.map((r) => ({ items: [r], w: Math.max(MIN_W, r.area / ROW) }))
    for (let i = 0; i < small.length; i += 2) {
      const pair = small.slice(i, i + 2)
      cols.push({ items: pair, w: Math.max(MIN_W, ...pair.map((r) => r.area / (pair.length === 2 ? ROW / 2 : ROW))) })
    }
    return cols
  }
  let width = 0
  const annexes: typeof list = []
  const placed: { f: number; r: Room }[] = []
  const plans: { a: Col[]; b: Col[] }[] = []
  for (let f = 0; f < floors; f++) {
    const rooms = list.filter((r) => r.floor === f && !(r.type === 'court' || r.area > 150))
    if (f === 0) annexes.push(...list.filter((r) => r.floor === f && (r.type === 'court' || r.area > 150)))
    const cols = columnsFor(rooms).sort((x, y) => y.w - x.w)
    const rows = { a: [] as Col[], b: [] as Col[] }
    const len = (c: Col[]) => c.reduce((t, x) => t + x.w, 0)
    for (const c of cols) (len(rows.a) <= len(rows.b) ? rows.a : rows.b).push(c)
    plans.push(rows)
    width = Math.max(width, len(rows.a), len(rows.b))
  }
  const stairW = floors > 1 ? 3 : 0
  width = Math.max(8, Math.ceil((width + stairW) * 2) / 2)
  for (let f = 0; f < floors; f++) {
    const fl = doc.floors[f]
    const rows = [plans[f].a, plans[f].b]
    rows.forEach((row, ri) => {
      const z = ri === 0 ? 0 : ROW + CORR
      const len = row.reduce((t, c) => t + c.w, 0)
      const avail = width - stairW
      // Stretch columns to fill the footprint (never shrink below the room's own size).
      const scale = len > 0 ? Math.max(1, avail / len) : 1
      let x = 0
      for (const c of row) {
        const w = r2(c.w * scale)
        if (c.items.length === 1) {
          const room = newRoom(c.items[0].type, c.items[0].name, x, z, w, ROW, doc.style)
          fl.rooms.push(room)
          placed.push({ f, r: room })
        } else {
          c.items.forEach((it, k) => {
            // The half next to the corridor holds the first room.
            const zz = (ri === 0) === (k === 0) ? z + ROW / 2 : z
            const room = newRoom(it.type, it.name, x, zz, w, ROW / 2, doc.style)
            fl.rooms.push(room)
            placed.push({ f, r: room })
          })
        }
        x = r2(x + w)
      }
      if (!row.length) {
        const room = newRoom(f === 0 ? 'family' : 'room', f === 0 ? 'Family room' : 'Open space', 0, z, r2(width - stairW), ROW, doc.style)
        fl.rooms.push(room)
        placed.push({ f, r: room })
        x = r2(width - stairW)
      }
      if (x < width - 0.05) {
        const room = newRoom(stairW && ri === 0 ? 'hallway' : 'storage', stairW && ri === 0 ? 'Stair hall' : 'Storage', x, z, r2(width - x), ROW, doc.style)
        fl.rooms.push(room)
        placed.push({ f, r: room })
      }
    })
    fl.rooms.push(newRoom('hallway', 'Hallway', 0, ROW, width, CORR, doc.style))
    if (floors > 1) fl.stairs.push({ id: uid('s'), x: width - stairW + 0.9, z: 0.6, w: 1.2, d: ROW - 1.2, dir: 's' })
  }
  // Annexes (e.g. an indoor basketball court) attached to the east side of the ground floor.
  let ax = width
  for (const a of annexes) {
    const depth = 2 * ROW + CORR
    const w = r2(Math.max(8, a.area / depth))
    const room = newRoom(a.type, a.name, ax, 0, w, depth, doc.style)
    doc.floors[0].rooms.push(room)
    placed.push({ f: 0, r: room })
    ax = r2(ax + w)
  }
  // Openings: doors to the corridor, windows on the outline (computed per floor after layout).
  for (const { f, r } of placed) {
    const fl = doc.floors[f]
    const b = bounds({ ...doc, floors: [fl] })!
    const corridorSide: Side | null = Math.abs(r.z + r.d - ROW) < 0.01 && r.d <= ROW ? 's' : Math.abs(r.z - (ROW + CORR)) < 0.01 ? 'n' : null
    if (corridorSide && !(r.type === 'court' && r.d > ROW)) fl.openings.push({ id: uid('op'), roomId: r.id, side: corridorSide, t: r.type === 'garage' ? 0.85 : 0.3, kind: 'door', width: r.type === 'living' ? 1.6 : 0.9, height: 2.1, sill: 0 })
    if (!corridorSide && r.d < ROW && r.type !== 'hallway') fl.openings.push({ id: uid('op'), roomId: r.id, side: r.z < ROW ? 's' : 'n', t: 0.5, kind: 'door', width: 0.8, height: 2.1, sill: 0 })
    if (r.type === 'court' || r.d > ROW) fl.openings.push({ id: uid('op'), roomId: r.id, side: 'w', t: 0.5, kind: 'door', width: 1.8, height: 2.4, sill: 0 })
    const onOutline = (s: Side) => (s === 'n' ? Math.abs(r.z - b.z) < 0.05 : s === 's' ? Math.abs(r.z + r.d - (b.z + b.d)) < 0.05 : s === 'w' ? Math.abs(r.x - b.x) < 0.05 : Math.abs(r.x + r.w - (b.x + b.w)) < 0.05)
    for (const s of (['n', 's', 'e', 'w'] as Side[]).filter(onOutline)) {
      if (r.type === 'garage') {
        if (s === (r.z === 0 ? 'n' : 's')) {
          const cars = Math.max(1, Math.floor(r.w / 3.2))
          for (let i = 0; i < cars; i++) fl.openings.push({ id: uid('op'), roomId: r.id, side: s, t: (i + 0.5) / cars, kind: 'garage_door', width: Math.min(2.7, r.w / cars - 0.4), height: 2.3, sill: 0 })
        }
        continue
      }
      if (['closet', 'storage', 'cinema', 'laundry'].includes(r.type) || (r.type === 'hallway' && r.name !== 'Hallway')) continue
      const len = s === 'n' || s === 's' ? r.w : r.d
      const n = Math.max(1, Math.min(r.type === 'court' ? 6 : 3, Math.floor(len / 3)))
      for (let i = 0; i < n; i++) {
        const big = (r.type === 'living' || r.type === 'family') && s === 's' && i === 0
        const small = r.type === 'bathroom' || r.type === 'ensuite'
        const high = r.type === 'court' || r.type === 'gym'
        fl.openings.push({ id: uid('op'), roomId: r.id, side: s, t: (i + 0.5) / n, kind: big ? 'sliding_door' : r.type === 'hallway' && f === 0 && s === 'w' ? 'door' : 'window', width: big ? 2.4 : small ? 0.7 : r.type === 'hallway' ? 1.1 : 1.4, height: big ? 2.2 : high ? 1.0 : 1.3, sill: big ? 0 : high ? 2.0 : small ? 1.5 : 0.9 })
      }
    }
    doc.objects.push(...furnish(r, f, doc.style))
  }
  // Taller ceilings for annexes are expressed by object heights; the court gets a high wall via floor height.
  if (annexes.some((a) => a.type === 'court')) doc.floors[0].height = Math.max(doc.floors[0].height, 3.0)
  doc.roof = { type: spec.roof ?? (doc.style === 'modern' || doc.style === 'industrial' || doc.style === 'luxury' ? 'flat' : 'gable'), material: doc.style === 'rustic' ? 'roof-shingle' : doc.style === 'luxury' ? 'roof-metal' : 'roof-shingle', overhang: 0.4 }
  const b = bounds(doc)!
  doc.site = { w: b.w + 16, d: b.d + 22, ground: 'grass', x: b.x - 8, z: b.z - 12 }
  for (const o of spec.outdoor) doc.objects.push(...outdoor(doc, o))
  return doc
}

// ---------------------------------------------------------------- offline description parser

const NUM: Record<string, number> = { one: 1, a: 1, an: 1, single: 1, two: 2, double: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 }
/** A deterministic reading of a description (used without an AI provider, and to check the AI's spec). */
export function parseDescription(text: string): DesignSpec {
  const t = ` ${text.toLowerCase().replace(/[^a-z0-9\s-]/g, ' ')} `
  const n = (re: RegExp, def = 0) => {
    const m = t.match(re)
    if (!m) return def
    return Number(m[1]) || NUM[m[1]] || def
  }
  const word = '(\\d+|one|a|an|single|two|double|three|four|five|six|seven|eight|nine|ten)'
  const style = ['luxury', 'modern', 'rustic', 'industrial', 'scandinavian'].find((s) => t.includes(s)) ?? (t.includes('mansion') ? 'luxury' : t.includes('contemporary') || t.includes('minimal') ? 'modern' : 'modern')
  const floors = /\b(two|2)[- ]?(storey|story|stories|storeys|floors?|level)/.test(t) ? 2 : /\b(three|3)[- ]?(storey|story|stories|storeys|floors?|level)/.test(t) ? 3 : t.includes('mansion') ? 2 : t.includes('bungalow') || t.includes('apartment') || t.includes('condo') ? 1 : 1
  const roomOnly = /\b(bedroom|bathroom|kitchen|living room|office|studio)\b/.test(t) && !/\b(house|home|mansion|apartment|building|villa|cottage|bungalow|condo|floors?|storey|story)\b/.test(t) && !new RegExp(`\\b${word}[- ]bedrooms?\\b`).test(t)
  const rooms: DesignSpec['rooms'] = []
  const bedrooms = n(new RegExp(`\\b${word}[- ]bed(room)?s?\\b`), t.includes('mansion') ? 5 : t.includes('apartment') ? 2 : 3)
  const baths = n(new RegExp(`\\b${word}[- ](full )?bath(room)?s?\\b`), Math.max(1, Math.ceil(bedrooms / 2)))
  if (roomOnly) {
    const type: RoomType = t.includes('bathroom') ? 'bathroom' : t.includes('kitchen') ? 'kitchen' : t.includes('living') ? 'living' : t.includes('office') || t.includes('studio') ? 'office' : /master|primary/.test(t) ? 'master_bedroom' : 'bedroom'
    const area = n(/\b(\d+)\s*(m2|sqm|square met)/) || (n(/\b(\d+)\s*(sq ?ft|square feet)/) ? Math.round(n(/\b(\d+)\s*(sq ?ft|square feet)/) / 10.76) : undefined)
    return { name: titleOf(text), kind: 'room', style, floors: 1, rooms: [{ type, area }], outdoor: [] }
  }
  if (/\b(office building|commercial|offices)\b/.test(t)) {
    return { name: titleOf(text), kind: 'building', style: style === 'luxury' ? 'modern' : style, floors: Math.max(floors, 2), rooms: [{ type: 'lobby' }, { type: 'open_office', count: Math.max(1, floors) }, { type: 'meeting', count: 2 }, { type: 'kitchen', name: 'Staff kitchen' }, { type: 'bathroom', count: 2 }], outdoor: t.includes('parking') ? ['driveway'] : [] }
  }
  rooms.push({ type: 'master_bedroom' })
  if (bedrooms > 1) rooms.push({ type: 'bedroom', count: bedrooms - 1 })
  rooms.push({ type: 'ensuite' })
  if (baths > 1) rooms.push({ type: 'bathroom', count: baths - 1 })
  rooms.push({ type: 'kitchen', area: /\b(large|big|huge|chef)\b[^.]{0,12}kitchen/.test(t) ? 32 : undefined }, { type: 'living', area: t.includes('mansion') || style === 'luxury' ? 45 : undefined })
  if (!t.includes('apartment') || t.includes('dining')) rooms.push({ type: 'dining' })
  if (/cinema|theater|theatre|media room/.test(t)) rooms.push({ type: 'cinema' })
  if (/\bgym\b|fitness/.test(t)) rooms.push({ type: 'gym' })
  if (/\boffice\b|study/.test(t)) rooms.push({ type: 'office' })
  if (/laundry/.test(t) || bedrooms >= 3) rooms.push({ type: 'laundry' })
  if (/basketball court|indoor court|sports court/.test(t) && /indoor/.test(t)) rooms.push({ type: 'court' })
  const garageCars = /garage/.test(t) ? n(new RegExp(`\\b${word}[- ]car garage`), n(new RegExp(`garage for ${word}`), 2)) : 0
  if (garageCars) rooms.push({ type: 'garage' })
  const outdoorF: DesignSpec['outdoor'] = []
  if (/pool/.test(t)) outdoorF.push('pool')
  if (/patio|deck|terrace/.test(t)) outdoorF.push('patio')
  if (/garden|landscap|backyard|yard/.test(t)) outdoorF.push('garden')
  if (garageCars || /driveway/.test(t)) outdoorF.push('driveway')
  if (/fence/.test(t)) outdoorF.push('fence')
  if (/outdoor kitchen|bbq|barbecue/.test(t)) outdoorF.push('outdoor_kitchen')
  if (/basketball court|tennis court|sports court/.test(t) && !/indoor/.test(t)) outdoorF.push('court')
  if (/trees|wooded/.test(t)) outdoorF.push('trees')
  return { name: titleOf(text), kind: 'building', style, floors, rooms, outdoor: outdoorF, garageCars: garageCars || undefined, roof: /gable|pitched/.test(t) ? 'gable' : /flat roof/.test(t) ? 'flat' : undefined }
}
const titleOf = (text: string) => {
  const s = text.trim().replace(/^(please\s+)?(create|design|build|make|generate)\s+(me\s+)?(a|an)?\s*/i, '')
  return (s.charAt(0).toUpperCase() + s.slice(1)).split(/[,.;]/)[0].slice(0, 60) || 'New design'
}

// ---------------------------------------------------------------- measurements and estimates

export function measurements(doc: DesignDoc) {
  const rooms = doc.floors.flatMap((f, fi) => f.rooms.map((r) => ({ floor: fi, name: r.name, type: r.type, w: r.w, d: r.d, area: r2(roomArea(r)), height: f.height })))
  const gross = doc.floors.reduce((a, f, i) => {
    const b = bounds({ ...doc, floors: [f] })
    return a + (b ? b.w * b.d : 0) * (i >= 0 ? 1 : 0)
  }, 0)
  return { rooms, grossArea: r2(gross), floorCount: doc.floors.length, footprint: bounds(doc) }
}

export interface Estimate {
  currency: string
  lines: { group: string; item: string; quantity: string; low: number; high: number }[]
  total: { low: number; high: number }
  assumptions: string[]
}
const REGION_FACTOR: Record<string, number> = { ON: 1.05, BC: 1.12, AB: 0.98, QC: 0.95, MB: 0.92, SK: 0.9, NS: 0.9, NB: 0.88, NL: 0.95, PE: 0.88, YT: 1.25, NT: 1.35, NU: 1.6 }
const FX: Record<string, { currency: string; rate: number }> = { CA: { currency: 'CAD', rate: 1 }, US: { currency: 'USD', rate: 0.73 }, GB: { currency: 'GBP', rate: 0.57 }, EU: { currency: 'EUR', rate: 0.67 }, AU: { currency: 'AUD', rate: 1.1 } }

/** Rough planning estimate from the model's quantities. Clearly an estimate, not a quotation. */
export function estimate(doc: DesignDoc, quality: 'basic' | 'standard' | 'premium' = 'standard'): Estimate {
  const fx = FX[doc.region.country] ?? FX.CA
  const factor = doc.region.country === 'CA' ? REGION_FACTOR[doc.region.region] ?? 1 : 1
  const k = fx.rate * factor
  const lines: Estimate['lines'] = []
  const add = (group: string, item: string, quantity: string, low: number, high: number) => lines.push({ group, item, quantity, low: Math.round(low * k), high: Math.round(high * k) })
  // Flooring by material.
  const floorBy = new Map<string, number>()
  const wallBy = new Map<string, number>()
  let openingsArea = 0
  doc.floors.forEach((f, fi) => {
    for (const r of f.rooms) floorBy.set(r.floorMaterial, (floorBy.get(r.floorMaterial) ?? 0) + roomArea(r))
    for (const w of walls(doc, fi)) {
      const len = Math.hypot(w.x2 - w.x1, w.z2 - w.z1)
      const holes = w.holes.reduce((a, h) => a + h.width * h.height, 0)
      openingsArea += holes
      const area = len * f.height - holes
      wallBy.set(w.material, (wallBy.get(w.material) ?? 0) + area * (w.exterior ? 1 : 2))
    }
  })
  for (const [m, a] of floorBy) {
    const def = MATERIAL[m]
    if (def?.pricePerM2) add('Flooring', def.name, `${Math.round(a * 1.1)} m² (incl. 10% waste)`, a * 1.1 * def.pricePerM2[0], a * 1.1 * def.pricePerM2[1])
  }
  let paintArea = 0
  for (const [m, a] of wallBy) {
    const def = MATERIAL[m]
    if (def?.kind === 'paint') paintArea += a
    else if (def?.pricePerM2) add('Wall finishes', def.name, `${Math.round(a)} m²`, a * def.pricePerM2[0], a * def.pricePerM2[1])
  }
  if (paintArea) add('Paint', `Interior paint (2 coats, ~10 m²/L)`, `${Math.round(paintArea)} m² · ≈${Math.ceil((paintArea * 2) / 10)} L`, paintArea * 8, paintArea * 18)
  const m = measurements(doc)
  if (doc.kind === 'building' && m.grossArea) {
    const per = quality === 'basic' ? [2200, 3000] : quality === 'premium' ? [4200, 7000] : [2900, 4200]
    add('Construction', `Building shell and systems (${quality})`, `${Math.round(m.grossArea)} m² gross floor area`, m.grossArea * per[0], m.grossArea * per[1])
    const b = m.footprint!
    if (doc.roof.type !== 'none') {
      const roofA = b.w * b.d * (doc.roof.type === 'gable' ? 1.15 : 1)
      const rd = MATERIAL[doc.roof.material]
      if (rd?.pricePerM2) add('Roofing', rd.name, `${Math.round(roofA)} m²`, roofA * rd.pricePerM2[0], roofA * rd.pricePerM2[1])
    }
    add('Windows & doors', 'Openings (supply and install)', `${Math.round(openingsArea)} m²`, openingsArea * 700, openingsArea * 1500)
  }
  for (const o of doc.objects) {
    const def = OBJECT[o.catalog]
    if (def?.price && def.price[1] > 0) add(o.floor < 0 ? 'Outdoor' : 'Furniture & fixtures', o.name, '1', def.price[0], def.price[1])
  }
  // Collapse identical furniture lines.
  const merged = new Map<string, Estimate['lines'][number] & { n: number }>()
  for (const l of lines) {
    const key = `${l.group}|${l.item}`
    const ex = merged.get(key)
    if (ex && l.quantity === '1') (ex.low += l.low, (ex.high += l.high), ex.n++, (ex.quantity = String(ex.n)))
    else merged.set(key, { ...l, n: 1 })
  }
  const out = [...merged.values()].map(({ n: _n, ...l }) => (void _n, l))
  return {
    currency: fx.currency,
    lines: out,
    total: { low: out.reduce((a, l) => a + l.low, 0), high: out.reduce((a, l) => a + l.high, 0) },
    assumptions: [
      'Rough planning ranges built into JARVIS (supply and install, before tax), not quotations — get professional quotes before any decision.',
      doc.region.country === 'CA' ? `Canadian dollars with a regional factor for ${doc.region.region} (${factor.toFixed(2)}).` : `Converted from CAD at a fixed planning rate (${fx.rate}); local prices vary more than this.`,
      'Construction cost per m² covers structure, envelope and basic systems; land, permits, design fees, site work and financing are excluded.',
      'Quantities come from the model; walls are measured at their centre lines; 10% flooring waste is added.'
    ]
  }
}

/** Compact scene description for the AI assistant (ids included so it can refer to objects). */
export function summarize(doc: DesignDoc, selection: string[] = []): string {
  const L: string[] = [`Design “${doc.name}” (${doc.kind}, style ${doc.style}); ${doc.floors.length} floor(s); roof ${doc.roof.type} (${doc.roof.material}); exterior ${doc.exterior.wall}; lighting time ${doc.env.time}h, warmth ${doc.env.warmth}.`]
  doc.floors.forEach((f, i) => {
    L.push(`Floor ${i} “${f.name}” (height ${f.height} m):`)
    for (const r of f.rooms) L.push(`  room ${r.id} “${r.name}” [${r.type}] x=${r.x} z=${r.z} ${r.w}×${r.d} m (${r2(roomArea(r))} m²), floor ${r.floorMaterial}, walls ${r.wallMaterial}`)
  })
  const objs = doc.objects.slice(0, 160)
  if (objs.length) L.push('Objects:', ...objs.map((o) => `  obj ${o.id} ${o.catalog} “${o.name}” floor ${o.floor} at (${r2(o.x)}, ${r2(o.z)}) ${r2(o.w)}×${r2(o.d)}×${r2(o.h)} m, material ${o.material}${selection.includes(o.id) ? ' [SELECTED]' : ''}`))
  if (doc.objects.length > objs.length) L.push(`  …and ${doc.objects.length - objs.length} more objects`)
  const selRooms = doc.floors.flatMap((f) => f.rooms).filter((r) => selection.includes(r.id))
  if (selRooms.length) L.push(`Selected room(s): ${selRooms.map((r) => `${r.id} “${r.name}”`).join(', ')}`)
  return L.join('\n')
}
