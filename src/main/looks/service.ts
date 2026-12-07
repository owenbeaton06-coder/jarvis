// LOOKSMAXXING INTELLIGENCE (personal presentation and care) — main-process service.
// Privacy model: photos are only taken by the user, kept encrypted on this Mac, deleted automatically
// after a short retention unless the user explicitly saves them, and deletable at any time. Face
// geometry is computed on-device (Apple Vision) and never stored; only the face-shape estimate the
// user chooses to keep is. Nothing goes to a cloud service without consent for that purpose, and then
// only a cropped, metadata-free copy. Routines are Performance Intelligence habits (one tracker);
// preferences live in JARVIS's long-term memory (inspectable, editable, deletable there and here).
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import type { MainEvent } from '@shared/types'
import { EYEWEAR, HAIRSTYLES, recommendHairstyles, ROUTINE_TEMPLATES, type RoutineArea } from '@shared/looks/catalog'
import { estimateFaceShape, poseProblem, type FaceGeometry } from '@shared/looks/faceShape'
import { analyzeIngredients } from '@shared/looks/ingredients'
import { CARE_SYSTEM, guardAppearanceText } from '@shared/looks/safety'
import { colorName, harmony, suggestOutfits, type Category, type Formality, type Occasion, type WardrobeItem } from '@shared/looks/wardrobe'
import { PURPOSE_TEXT, type Analysis, type CloudPurpose, type Consent, type FaceShapeResult, type ImageKind, type LooksDashboard, type LooksImage, type LooksProfile, type OutfitView, type ProductView, type Routine, type SavedHairstyle, type WardrobeView } from '@shared/looks/types'

export class ConsentRequired extends Error {
  constructor(
    readonly purpose: CloudPurpose,
    readonly provider: string
  ) {
    super(`Cloud processing needs your consent: ${PURPOSE_TEXT[purpose]} (sent to ${provider}).`)
  }
}

export interface LooksDeps {
  db: Database.Database
  dataDir: string
  emit: (e: MainEvent) => void
  log: (m: string, e?: unknown) => void
  native: {
    faceLandmarks(path: string): Promise<{ width: number; height: number; brightness: number; faces: FaceGeometry[] }>
    readText(path: string): Promise<string>
  }
  /** Decode, auto-orient, optionally crop and downscale, and re-encode as JPEG without metadata. */
  image: { normalize(bytes: Buffer, o?: { maxSide?: number; crop?: { x: number; y: number; width: number; height: number } }): { jpeg: Buffer; width: number; height: number } }
  /** Encryption at rest (the OS keychain protects the key). */
  protect: (b: Buffer) => Buffer
  unprotect: (b: Buffer) => Buffer
  /** Cloud vision through JARVIS's configured provider. */
  vision?: { available(): { ok: true; provider: string } | { ok: false; why: string }; ask(jpegBase64: string, question: string, system: string): Promise<string> }
  /** Image editing for hairstyle previews (e.g. OpenAI Images edits). */
  imageEdit?: { available(): { ok: true; provider: string } | { ok: false; why: string }; edit(image: Buffer, mask: Buffer | null, prompt: string): Promise<Buffer> }
  habits: {
    add(h: { name: string; description: string; frequency: 'daily' | 'weekly' | 'weekdays'; target: number; days: number[]; reminder: string | null; minutes: number }): { id: number }
    list(): { id: number; name: string; frequency: string; target: number; days: number[]; reminder: string | null; archivedAt: string | null; pausedAt: string | null }[]
    check(id: number, day: string, done: boolean): void
    archive(id: number): void
    days(id: number, from: string, to: string): string[]
  }
  memory: { save(text: string): Promise<string>; list(): { id: number; content: string }[]; remove(id: number): void }
  /** Web Intelligence research for products (opens a visible research task). */
  research?: (question: string) => Promise<{ taskId: number }>
  now?: () => Date
}

const J = <T>(s: string | null | undefined, d: T): T => {
  try {
    return s ? (JSON.parse(s) as T) : d
  } catch {
    return d
  }
}
const noDot = (s: string) => s.replace(/[.\s]+$/, '')
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

const DEFAULT_PROFILE: LooksProfile = { hairTexture: null, hairLength: null, maintenance: null, styles: [], skinType: null, sensitivities: [], budget: null, faceShape: null, photoRetentionMin: 60 }

const PROMPTS: Record<Exclude<CloudPurpose, 'hairstyle-preview'>, string> = {
  'hair-analysis': 'Describe the visible hairstyle and hair: approximate length on top and sides, texture (straight/wavy/curly/coily), how it is cut or styled (fade, taper, part, fringe, layers), and practical notes for maintaining or restyling it. Then suggest two or three hairstyle directions that would work with this hair texture and length. Plain bullet points.',
  'skin-observation': 'Describe only general visible skin characteristics in this photo (for example: shine, visible dryness or flaking, redness, uneven texture or tone), noting that lighting and the camera affect what is visible. Do not diagnose or name conditions. Then suggest a simple general routine focus (gentle cleansing, moisturising, sun protection) and say when to see a pharmacist or doctor. Plain bullet points.',
  'hairstyle-reference': 'Describe the hairstyle in this inspiration photo so it can be explained to a barber or stylist: length on top and sides, fade/taper level, texture, parting, fringe, finish and the products it likely needs. Do not describe the person, only the hair.',
  'wardrobe-tagging': 'Describe this clothing item for a wardrobe catalogue as JSON only: {"name": short name, "category": one of top|outerwear|bottom|dress|shoes|accessory, "formality": one of casual|smart-casual|business|formal|athletic, "season": one of all|warm|cold, "pattern": one of solid|striped|checked|printed|other}.'
}

export class LooksService {
  private dir: string
  private tmp: string
  private timer: NodeJS.Timeout | null = null

  constructor(private d: LooksDeps) {
    this.dir = join(d.dataDir, 'looks', 'img')
    this.tmp = join(d.dataDir, 'looks', 'tmp')
    mkdirSync(this.dir, { recursive: true })
    mkdirSync(this.tmp, { recursive: true })
  }

  private now(): Date {
    return this.d.now?.() ?? new Date()
  }

  private changed(): void {
    this.d.emit({ type: 'data-changed', entity: 'looks' as never })
  }

  start(): void {
    this.purgeExpired()
    this.timer = setInterval(() => this.purgeExpired(), 10 * 60 * 1000)
    this.timer.unref?.()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
  }

  // ======================= profile =======================

  profile(): LooksProfile {
    const r = this.d.db.prepare("SELECT value FROM looks_settings WHERE key = 'profile'").get() as { value: string } | undefined
    return { ...DEFAULT_PROFILE, ...J<Partial<LooksProfile>>(r?.value, {}) }
  }

  setProfile(patch: Partial<LooksProfile>): LooksProfile {
    const next: LooksProfile = { ...this.profile(), ...patch }
    next.photoRetentionMin = Math.max(5, Math.min(7 * 24 * 60, Math.round(next.photoRetentionMin)))
    next.sensitivities = (next.sensitivities ?? []).map((s) => s.trim()).filter(Boolean).slice(0, 40)
    next.styles = (next.styles ?? []).map((s) => s.trim()).filter(Boolean).slice(0, 20)
    this.d.db.prepare("INSERT INTO looks_settings (key, value) VALUES ('profile', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(next))
    this.changed()
    return next
  }

  // ======================= consent =======================

  consents(): Consent[] {
    return (this.d.db.prepare('SELECT * FROM looks_consents ORDER BY id DESC LIMIT 100').all() as { id: number; purpose: string; scope: string; provider: string; granted_at: string; revoked_at: string | null }[]).map((r) => ({ id: r.id, purpose: r.purpose as CloudPurpose, scope: r.scope as Consent['scope'], provider: r.provider, grantedAt: r.granted_at, revokedAt: r.revoked_at }))
  }

  private hasStanding(purpose: CloudPurpose, provider: string): boolean {
    return !!this.d.db.prepare("SELECT id FROM looks_consents WHERE purpose = ? AND scope = 'always' AND provider = ? AND revoked_at IS NULL").get(purpose, provider)
  }

  grantConsent(purpose: CloudPurpose, scope: 'once' | 'always', provider: string): Consent {
    const id = Number(this.d.db.prepare('INSERT INTO looks_consents (purpose, scope, provider, granted_at) VALUES (?, ?, ?, ?)').run(purpose, scope, provider, this.now().toISOString()).lastInsertRowid)
    this.changed()
    return this.consents().find((c) => c.id === id)!
  }

  revokeConsent(id: number): void {
    this.d.db.prepare('UPDATE looks_consents SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').run(this.now().toISOString(), id)
    this.changed()
  }

  /** Throws ConsentRequired unless the user has standing consent or approved this one request. */
  private requireConsent(purpose: CloudPurpose, provider: string, once?: boolean): void {
    if (this.hasStanding(purpose, provider)) return
    if (once) {
      this.grantConsent(purpose, 'once', provider)
      return
    }
    throw new ConsentRequired(purpose, provider)
  }

  // ======================= images =======================

  private imageRow(id: number) {
    return this.d.db.prepare('SELECT * FROM looks_images WHERE id = ?').get(id) as { id: number; kind: string; file: string; width: number; height: number; kept: number; expires_at: string | null; note: string; created_at: string } | undefined
  }

  private view(r: NonNullable<ReturnType<LooksService['imageRow']>>): LooksImage {
    return { id: r.id, kind: r.kind as ImageKind, width: r.width, height: r.height, kept: !!r.kept, expiresAt: r.expires_at, note: r.note, createdAt: r.created_at }
  }

  images(kind?: ImageKind): LooksImage[] {
    const rows = (kind ? this.d.db.prepare('SELECT * FROM looks_images WHERE kind = ? ORDER BY id DESC LIMIT 200').all(kind) : this.d.db.prepare('SELECT * FROM looks_images ORDER BY id DESC LIMIT 200').all()) as NonNullable<ReturnType<LooksService['imageRow']>>[]
    return rows.map((r) => this.view(r))
  }

  /** Store a photo the user took or chose (encrypted; expires unless saved). */
  addImage(bytes: Buffer, kind: ImageKind, o: { note?: string; keep?: boolean } = {}): LooksImage {
    if (!bytes.length || bytes.length > 25 * 1024 * 1024) throw new Error('The image is empty or too large (over 25 MB).')
    let n: { jpeg: Buffer; width: number; height: number }
    try {
      n = this.d.image.normalize(bytes, { maxSide: 1600 })
    } catch {
      throw new Error('That file is not a supported image. Use a JPEG, PNG, HEIC or WebP photo.')
    }
    if (n.width < 64 || n.height < 64) throw new Error('The image is too small to analyse (at least 64×64 pixels).')
    const file = `${randomUUID()}.bin`
    writeFileSync(join(this.dir, file), this.d.protect(n.jpeg), { mode: 0o600 })
    const now = this.now()
    // Only an explicit save keeps a photo; everything else expires after the retention period.
    const keep = !!o.keep
    const expires = keep ? null : new Date(now.getTime() + this.profile().photoRetentionMin * 60000).toISOString()
    const id = Number(this.d.db.prepare('INSERT INTO looks_images (kind, file, width, height, kept, expires_at, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(kind, file, n.width, n.height, keep ? 1 : 0, expires, (o.note ?? '').slice(0, 200), now.toISOString()).lastInsertRowid)
    this.changed()
    return this.view(this.imageRow(id)!)
  }

  private bytes(id: number): Buffer {
    const r = this.imageRow(id)
    if (!r) throw new Error('That photo no longer exists (it may have expired or been deleted).')
    return this.d.unprotect(readFileSync(join(this.dir, r.file)))
  }

  imageData(id: number): string {
    return this.bytes(id).toString('base64')
  }

  /** Keep a photo past its retention — only with the user's explicit confirmation. */
  keepImage(id: number, confirmed: boolean): LooksImage {
    if (!confirmed) throw new Error('Saving a photo needs your explicit confirmation.')
    this.d.db.prepare('UPDATE looks_images SET kept = 1, expires_at = NULL WHERE id = ?').run(id)
    this.changed()
    return this.view(this.imageRow(id)!)
  }

  deleteImage(id: number): void {
    const r = this.imageRow(id)
    if (!r) return
    try {
      unlinkSync(join(this.dir, r.file))
    } catch {
      /* already gone */
    }
    this.d.db.prepare('UPDATE looks_analyses SET image_id = NULL WHERE image_id = ?').run(id)
    this.d.db.prepare('UPDATE looks_hairstyles SET image_id = NULL WHERE image_id = ?').run(id)
    this.d.db.prepare('UPDATE looks_wardrobe SET image_id = NULL WHERE image_id = ?').run(id)
    this.d.db.prepare('DELETE FROM looks_images WHERE id = ?').run(id)
    this.changed()
  }

  purgeExpired(): number {
    const rows = this.d.db.prepare('SELECT id FROM looks_images WHERE kept = 0 AND expires_at IS NOT NULL AND expires_at <= ?').all(this.now().toISOString()) as { id: number }[]
    for (const r of rows) this.deleteImage(r.id)
    return rows.length
  }

  /** Delete every photo and analysis (profile, routines, wardrobe and products are kept). */
  deleteAllPhotos(): number {
    const rows = this.d.db.prepare('SELECT id FROM looks_images').all() as { id: number }[]
    for (const r of rows) this.deleteImage(r.id)
    this.d.db.prepare('DELETE FROM looks_analyses').run()
    this.changed()
    return rows.length
  }

  /** Decrypt to a private temporary file for the on-device helper, then delete it. */
  private async withTemp<T>(jpeg: Buffer, f: (path: string) => Promise<T>): Promise<T> {
    const p = join(this.tmp, `${randomUUID()}.jpg`)
    writeFileSync(p, jpeg, { mode: 0o600 })
    try {
      return await f(p)
    } finally {
      try {
        unlinkSync(p)
      } catch {
        /* gone */
      }
    }
  }

  // ======================= analyses =======================

  private record(a: { kind: Analysis['kind']; imageId: number | null; processing: 'local' | 'cloud'; provider: string | null; summary: string; data: unknown }): Analysis {
    const at = this.now().toISOString()
    const id = Number(this.d.db.prepare('INSERT INTO looks_analyses (kind, image_id, processing, provider, summary, data, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(a.kind, a.imageId, a.processing, a.provider, a.summary.slice(0, 4000), JSON.stringify(a.data ?? null), at).lastInsertRowid)
    this.changed()
    return { id, ...a, createdAt: at }
  }

  analyses(limit = 30): Analysis[] {
    return (this.d.db.prepare('SELECT * FROM looks_analyses ORDER BY id DESC LIMIT ?').all(limit) as { id: number; kind: string; image_id: number | null; processing: string; provider: string | null; summary: string; data: string; created_at: string }[]).map((r) => ({ id: r.id, kind: r.kind as Analysis['kind'], imageId: r.image_id, processing: r.processing as 'local' | 'cloud', provider: r.provider, summary: r.summary, data: J(r.data, null), createdAt: r.created_at }))
  }

  deleteAnalysis(id: number): void {
    this.d.db.prepare('DELETE FROM looks_analyses WHERE id = ?').run(id)
    this.changed()
  }

  /** Live capture guidance: on-device face pose for one small frame. Nothing is kept. */
  async liveCheck(jpegBase64: string): Promise<{ faces: { box: [number, number, number, number]; roll: number; yaw: number; pitch: number }[]; width: number; height: number; brightness: number }> {
    const buf = Buffer.from(jpegBase64, 'base64')
    if (buf.length > 2 * 1024 * 1024) throw new Error('Frame too large.')
    const r = await this.withTemp(buf, (p) => this.d.native.faceLandmarks(p))
    return { width: r.width, height: r.height, brightness: r.brightness, faces: r.faces.map((f) => ({ box: f.box, roll: f.roll, yaw: f.yaw, pitch: f.pitch })) }
  }

  /** Face-shape estimate from a front photo, entirely on this Mac. */
  async faceShape(imageId: number): Promise<FaceShapeResult> {
    const r = await this.withTemp(this.bytes(imageId), (p) => this.d.native.faceLandmarks(p))
    if (!r.faces.length) return { ok: false, problem: 'No face was found in this photo. Use a clear, front-facing photo with your whole face visible.' }
    if (r.faces.length > 1) return { ok: false, problem: 'More than one face is in this photo. Use a photo of just you.' }
    if (r.brightness >= 0 && r.brightness < 0.18) return { ok: false, problem: 'The photo is too dark to see the outline of the face. Retake it in brighter, even light.' }
    const f = r.faces[0]
    const problem = poseProblem(f)
    if (problem) return { ok: false, problem: `${problem} Retake the front photo.` }
    const estimate = estimateFaceShape(f)
    const prof = this.profile()
    const hairstyles = recommendHairstyles({ shape: estimate.shape, length: prof.hairLength, texture: prof.hairTexture, maintenance: prof.maintenance }).map((h) => ({ key: h.key, name: h.name, reasons: h.reasons }))
    // Stored: the estimate and its plain-language basis only — not landmarks or proportions.
    this.record({ kind: 'face-shape', imageId, processing: 'local', provider: null, summary: `Estimated face shape: ${estimate.shape} (${estimate.confidence} confidence)${estimate.alternatives.length ? `; also possible: ${estimate.alternatives.map((a) => a.shape).join(', ')}` : ''}.`, data: { shape: estimate.shape, confidence: estimate.confidence, alternatives: estimate.alternatives, observations: estimate.observations } })
    return { ok: true, estimate, hairstyles, eyewear: EYEWEAR[estimate.shape] }
  }

  /** The user chose to keep (or clear) their face-shape estimate for future suggestions. */
  keepFaceShape(shape: LooksProfile['faceShape']): LooksProfile {
    return this.setProfile({ faceShape: shape })
  }

  aiStatus(): LooksDashboard['ai'] {
    const v = this.d.vision?.available()
    const e = this.d.imageEdit?.available()
    return { vision: !!v?.ok, imageEdit: !!e?.ok, why: [v && !v.ok ? v.why : null, e && !e.ok ? e.why : null].filter(Boolean).join(' ') || null }
  }

  /** Cropped, metadata-free copy for a cloud request (head for hair, face for skin). */
  private async cloudCopy(imageId: number, purpose: CloudPurpose): Promise<Buffer> {
    const raw = this.bytes(imageId)
    if (purpose !== 'hair-analysis' && purpose !== 'skin-observation') return this.d.image.normalize(raw, { maxSide: 1024 }).jpeg
    const r = await this.withTemp(raw, (p) => this.d.native.faceLandmarks(p)).catch(() => null)
    const f = r?.faces[0]
    if (!r || !f) return this.d.image.normalize(raw, { maxSide: 1024 }).jpeg
    const [x, y, w, h] = f.box
    const pad = purpose === 'hair-analysis' ? { l: 0.6, r: 0.6, t: 1.0, b: 0.35 } : { l: 0.12, r: 0.12, t: 0.25, b: 0.08 }
    const cx = Math.max(0, x - w * pad.l)
    const cy = Math.max(0, y - h * pad.t)
    const crop = { x: Math.round(cx), y: Math.round(cy), width: Math.round(Math.min(r.width - cx, w * (1 + pad.l + pad.r))), height: Math.round(Math.min(r.height - cy, h * (1 + pad.t + pad.b))) }
    return this.d.image.normalize(raw, { maxSide: 1024, crop }).jpeg
  }

  /** A described analysis through the cloud vision provider (with consent). */
  async cloudAnalysis(purpose: Exclude<CloudPurpose, 'hairstyle-preview'>, imageId: number, o: { consentOnce?: boolean } = {}): Promise<Analysis> {
    const v = this.d.vision?.available()
    if (!v || !v.ok) throw new Error(`This needs a vision-capable AI provider: ${v && !v.ok ? noDot(v.why) : 'not configured'}. Everything else in Looksmaxxing Intelligence works without it.`)
    this.requireConsent(purpose, v.provider, o.consentOnce)
    const jpeg = await this.cloudCopy(imageId, purpose)
    const prof = this.profile()
    const context = purpose === 'skin-observation' && prof.skinType ? `\nThe user describes their skin as ${prof.skinType}.` : purpose === 'hair-analysis' && prof.hairTexture ? `\nThe user describes their hair as ${prof.hairTexture}.` : ''
    const answer = await this.d.vision!.ask(jpeg.toString('base64'), PROMPTS[purpose] + context, CARE_SYSTEM)
    if (purpose === 'wardrobe-tagging') return this.record({ kind: 'wardrobe', imageId, processing: 'cloud', provider: v.provider, summary: answer.slice(0, 600), data: J(answer.match(/\{[\s\S]*\}/)?.[0], null) })
    const g = guardAppearanceText(answer)
    const kind: Analysis['kind'] = purpose === 'hair-analysis' ? 'hair' : purpose === 'skin-observation' ? 'skin' : 'hairstyle-reference'
    const tail = purpose === 'skin-observation' ? '\n\nThis is a general description of what is visible, not a diagnosis. For anything persistent, painful, spreading or changing, see a pharmacist, doctor or dermatologist.' : ''
    return this.record({ kind, imageId, processing: 'cloud', provider: v.provider, summary: (g.text || 'The description was withheld because it did not follow JARVIS’s personal-care rules.') + tail, data: { removed: g.removed } })
  }

  /** A simulated hairstyle preview on the user's photo (only the hair region may change). */
  async hairstylePreview(imageId: number, style: string, o: { mask?: Buffer | null; consentOnce?: boolean } = {}): Promise<{ analysis: Analysis; image: LooksImage }> {
    const e = this.d.imageEdit?.available()
    if (!e || !e.ok) throw new Error(`Hairstyle previews need an image-editing service: ${e && !e.ok ? noDot(e.why) : 'not configured'}.`)
    this.requireConsent('hairstyle-preview', e.provider, o.consentOnce)
    const known = HAIRSTYLES.find((h) => h.key === style)
    const desc = known ? `${known.name}: ${known.description}` : style.slice(0, 300)
    const prompt = `Change only the hairstyle to: ${desc}. Keep the same person exactly as they are — identical face, facial structure, features, skin tone, expression, age, body, clothing, background and lighting. Photorealistic, natural result. Do not beautify, slim, smooth or alter anything except the hair.`
    const src = this.d.image.normalize(this.bytes(imageId), { maxSide: 1024 }).jpeg
    const out = await this.d.imageEdit!.edit(src, o.mask ?? null, prompt)
    const img = this.addImage(out, 'preview', { note: `Simulated preview: ${known?.name ?? style.slice(0, 80)}` })
    const analysis = this.record({ kind: 'preview', imageId: img.id, processing: 'cloud', provider: e.provider, summary: `Simulated preview of “${known?.name ?? style.slice(0, 80)}” — an AI illustration of the style, not a prediction of exact results.`, data: { source: imageId, style } })
    return { analysis, image: img }
  }

  // ======================= hairstyles =======================

  recommendations(): { key: string; name: string; description: string; barber: string; styling: string; maintenance: string; length: string; reasons: string[] }[] {
    const p = this.profile()
    return recommendHairstyles({ shape: p.faceShape, length: p.hairLength, texture: p.hairTexture, maintenance: p.maintenance }, 8).map((h) => ({ key: h.key, name: h.name, description: h.description, barber: h.barber, styling: h.styling, maintenance: h.maintenance, length: h.length, reasons: h.reasons }))
  }

  savedHairstyles(): SavedHairstyle[] {
    return (this.d.db.prepare('SELECT * FROM looks_hairstyles ORDER BY id DESC').all() as { id: number; name: string; catalog_key: string | null; image_id: number | null; url: string | null; notes: string; created_at: string }[]).map((r) => ({ id: r.id, name: r.name, catalogKey: r.catalog_key, imageId: r.image_id, url: r.url, notes: r.notes, createdAt: r.created_at }))
  }

  saveHairstyle(h: { name?: string; catalogKey?: string | null; imageId?: number | null; url?: string | null; notes?: string }): SavedHairstyle {
    const cat = h.catalogKey ? HAIRSTYLES.find((x) => x.key === h.catalogKey) : null
    if (h.catalogKey && !cat) throw new Error('Unknown hairstyle.')
    if (h.url && !/^https?:\/\//.test(h.url)) throw new Error('Links must be web addresses.')
    const name = (h.name?.trim() || cat?.name || 'Hairstyle reference').slice(0, 80)
    const id = Number(this.d.db.prepare('INSERT INTO looks_hairstyles (name, catalog_key, image_id, url, notes, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(name, cat?.key ?? null, h.imageId ?? null, h.url ?? null, (h.notes ?? '').slice(0, 1000), this.now().toISOString()).lastInsertRowid)
    if (h.imageId) this.d.db.prepare('UPDATE looks_images SET kept = 1, expires_at = NULL WHERE id = ?').run(h.imageId)
    this.changed()
    return this.savedHairstyles().find((x) => x.id === id)!
  }

  deleteHairstyle(id: number): void {
    this.d.db.prepare('DELETE FROM looks_hairstyles WHERE id = ?').run(id)
    this.changed()
  }

  // ======================= routines (Performance habits) =======================

  routines(includeArchived = false): Routine[] {
    const habits = new Map(this.d.habits.list().map((h) => [h.id, h]))
    const today = this.now()
    const t = ymd(today)
    const from30 = ymd(new Date(today.getTime() - 29 * 86400000))
    const rows = this.d.db.prepare(`SELECT * FROM looks_routines ${includeArchived ? '' : 'WHERE archived_at IS NULL'} ORDER BY id`).all() as { id: number; area: string; name: string; steps: string; habit_id: number | null; archived_at: string | null; created_at: string }[]
    return rows.map((r) => {
      const h = r.habit_id ? habits.get(r.habit_id) : undefined
      const days = r.habit_id ? this.d.habits.days(r.habit_id, from30, t) : []
      const set = new Set(days)
      let streak = 0
      for (let i = set.has(t) ? 0 : 1; i < 400; i++) {
        if (h?.frequency !== 'daily') break
        if (set.has(ymd(new Date(today.getTime() - i * 86400000)))) streak++
        else break
      }
      // Expected only since the routine began (a new routine is not "behind").
      const span = Math.max(1, Math.min(30, Math.floor((today.getTime() - Date.parse(r.created_at)) / 86400000) + 1))
      const expected = !h ? 0 : h.frequency === 'daily' ? span : h.frequency === 'weekdays' ? Math.max(1, Math.round((span / 7) * h.days.length)) : Math.max(1, Math.round((span / 7) * h.target))
      return { id: r.id, area: r.area as RoutineArea, name: r.name, steps: J<string[]>(r.steps, []), habitId: r.habit_id, frequency: !h ? 'untracked' : h.frequency === 'daily' ? 'daily' : h.frequency === 'weekly' ? `${h.target}× a week` : `on ${h.days.map((d) => 'Sun Mon Tue Wed Thu Fri Sat'.split(' ')[d]).join(', ')}`, reminder: h?.reminder ?? null, doneToday: set.has(t), streak, rate30: expected && span >= 3 ? Math.min(1, days.length / expected) : null, archived: !!r.archived_at }
    })
  }

  /** Create a routine (from a template or custom); it is tracked and reminded as a Performance habit. */
  createRoutine(o: { template?: string; area?: RoutineArea; name?: string; steps?: string[]; frequency?: 'daily' | 'weekly' | 'weekdays'; target?: number; days?: number[]; reminder?: string | null; minutes?: number }): Routine {
    const tpl = o.template ? ROUTINE_TEMPLATES.find((t) => t.key === o.template) : null
    if (o.template && !tpl) throw new Error('Unknown routine template.')
    const name = (o.name?.trim() || tpl?.name || '').slice(0, 80)
    if (!name) throw new Error('Give the routine a name.')
    const steps = (o.steps ?? tpl?.steps ?? []).map((s) => s.trim()).filter(Boolean).slice(0, 20)
    const frequency = o.frequency ?? tpl?.frequency ?? 'daily'
    const reminder = o.reminder === undefined ? (tpl?.reminder ?? null) : o.reminder
    if (reminder && !/^([01]\d|2[0-3]):[0-5]\d$/.test(reminder)) throw new Error('Reminder time must be HH:MM.')
    const habit = this.d.habits.add({ name: `Care: ${name}`, description: `Personal-care routine (Looksmaxxing Intelligence): ${steps.join(' → ')}`.slice(0, 500), frequency, target: Math.max(1, Math.min(7, o.target ?? tpl?.target ?? 1)), days: o.days ?? tpl?.days ?? [], reminder, minutes: Math.max(1, Math.min(240, o.minutes ?? tpl?.minutes ?? 10)) })
    const id = Number(this.d.db.prepare('INSERT INTO looks_routines (area, name, steps, habit_id, created_at) VALUES (?, ?, ?, ?, ?)').run(o.area ?? tpl?.area ?? 'grooming', name, JSON.stringify(steps), habit.id, this.now().toISOString()).lastInsertRowid)
    this.changed()
    return this.routines().find((r) => r.id === id)!
  }

  completeRoutine(id: number, done = true, day?: string): Routine {
    const r = this.d.db.prepare('SELECT habit_id FROM looks_routines WHERE id = ?').get(id) as { habit_id: number | null } | undefined
    if (!r?.habit_id) throw new Error('No such routine.')
    this.d.habits.check(r.habit_id, day ?? ymd(this.now()), done)
    this.changed()
    return this.routines(true).find((x) => x.id === id)!
  }

  archiveRoutine(id: number): void {
    const r = this.d.db.prepare('SELECT habit_id FROM looks_routines WHERE id = ?').get(id) as { habit_id: number | null } | undefined
    if (!r) return
    if (r.habit_id) this.d.habits.archive(r.habit_id)
    this.d.db.prepare('UPDATE looks_routines SET archived_at = ? WHERE id = ?').run(this.now().toISOString(), id)
    this.changed()
  }

  private dueToday(): Routine[] {
    const today = this.now()
    const dow = today.getDay()
    const habits = new Map(this.d.habits.list().map((h) => [h.id, h]))
    return this.routines().filter((r) => {
      const h = r.habitId ? habits.get(r.habitId) : undefined
      if (!h || h.pausedAt || r.doneToday) return false
      if (h.frequency === 'daily') return true
      if (h.frequency === 'weekdays') return h.days.includes(dow)
      // weekly: due while this week's target is not met
      const monday = new Date(today.getTime() - ((dow + 6) % 7) * 86400000)
      return this.d.habits.days(h.id, ymd(monday), ymd(today)).length < h.target
    })
  }

  briefingItems(): { level: 'info' | 'warn' | 'critical'; text: string }[] {
    const due = this.dueToday()
    return due.length ? [{ level: 'info', text: `Personal care today: ${due.map((r) => r.name + (r.reminder ? ` (${r.reminder})` : '')).join(', ')}.` }] : []
  }

  // ======================= wardrobe =======================

  wardrobe(): WardrobeView[] {
    return (this.d.db.prepare('SELECT * FROM looks_wardrobe ORDER BY category, id').all() as { id: number; name: string; category: string; colors: string; formality: string; season: string; pattern: string; image_id: number | null; notes: string }[]).map((r) => {
      const colors = J<string[]>(r.colors, [])
      return { id: r.id, name: r.name, category: r.category as Category, colors, colorNames: colors.map(colorName), formality: r.formality as Formality, season: r.season as WardrobeView['season'], pattern: r.pattern as WardrobeView['pattern'], imageId: r.image_id, notes: r.notes }
    })
  }

  addWardrobeItem(i: { name: string; category: Category; colors: string[]; formality?: Formality; season?: WardrobeView['season']; pattern?: WardrobeView['pattern']; imageId?: number | null; notes?: string }): WardrobeView {
    const cats: Category[] = ['top', 'outerwear', 'bottom', 'dress', 'shoes', 'accessory']
    if (!cats.includes(i.category)) throw new Error('Unknown clothing category.')
    const colors = (i.colors ?? []).filter((c) => /^#[0-9a-f]{6}$/i.test(c)).slice(0, 4)
    if (!colors.length) throw new Error('Give at least one colour (e.g. #1f2a44).')
    const id = Number(this.d.db.prepare('INSERT INTO looks_wardrobe (name, category, colors, formality, season, pattern, image_id, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run((i.name?.trim() || `${colorName(colors[0])} ${i.category}`).slice(0, 80), i.category, JSON.stringify(colors), i.formality ?? 'casual', i.season ?? 'all', i.pattern ?? 'solid', i.imageId ?? null, (i.notes ?? '').slice(0, 500), this.now().toISOString()).lastInsertRowid)
    if (i.imageId) this.d.db.prepare('UPDATE looks_images SET kept = 1, expires_at = NULL WHERE id = ?').run(i.imageId)
    this.changed()
    return this.wardrobe().find((x) => x.id === id)!
  }

  updateWardrobeItem(id: number, patch: Partial<Pick<WardrobeView, 'name' | 'category' | 'formality' | 'season' | 'pattern' | 'notes' | 'colors'>>): WardrobeView {
    const cur = this.wardrobe().find((x) => x.id === id)
    if (!cur) throw new Error('No such item.')
    const n = { ...cur, ...patch }
    this.d.db.prepare('UPDATE looks_wardrobe SET name = ?, category = ?, colors = ?, formality = ?, season = ?, pattern = ?, notes = ? WHERE id = ?').run(n.name.slice(0, 80), n.category, JSON.stringify(n.colors.filter((c) => /^#[0-9a-f]{6}$/i.test(c)).slice(0, 4)), n.formality, n.season, n.pattern, n.notes.slice(0, 500), id)
    this.changed()
    return this.wardrobe().find((x) => x.id === id)!
  }

  deleteWardrobeItem(id: number): void {
    const r = this.d.db.prepare('SELECT image_id FROM looks_wardrobe WHERE id = ?').get(id) as { image_id: number | null } | undefined
    this.d.db.prepare('DELETE FROM looks_wardrobe WHERE id = ?').run(id)
    if (r?.image_id) this.deleteImage(r.image_id)
    this.changed()
  }

  private items(): WardrobeItem[] {
    return this.wardrobe().map((w) => ({ id: w.id, name: w.name, category: w.category, colors: w.colors, formality: w.formality, season: w.season, pattern: w.pattern }))
  }

  checkCombination(itemIds: number[]) {
    const items = this.items().filter((i) => itemIds.includes(i.id))
    return { items: items.map((i) => i.id), harmony: harmony(items.map((i) => i.colors[0])) }
  }

  outfitIdeas(occasion: Occasion, season: 'warm' | 'cold' | 'any' = 'any') {
    return suggestOutfits(this.items(), occasion, season).map((o) => ({ itemIds: o.items.map((i) => i.id), names: o.items.map((i) => i.name), harmony: o.harmony, why: o.why }))
  }

  outfits(): OutfitView[] {
    return (this.d.db.prepare('SELECT * FROM looks_outfits ORDER BY id DESC').all() as { id: number; name: string; item_ids: string; occasion: string; notes: string; created_at: string }[]).map((r) => ({ id: r.id, name: r.name, itemIds: J<number[]>(r.item_ids, []), occasion: r.occasion, notes: r.notes, createdAt: r.created_at }))
  }

  saveOutfit(o: { name: string; itemIds: number[]; occasion?: string; notes?: string }): OutfitView {
    const ids = [...new Set(o.itemIds)].filter((x) => this.items().some((i) => i.id === x))
    if (ids.length < 2) throw new Error('An outfit needs at least two items from your wardrobe.')
    const id = Number(this.d.db.prepare('INSERT INTO looks_outfits (name, item_ids, occasion, notes, created_at) VALUES (?, ?, ?, ?, ?)').run((o.name?.trim() || 'Outfit').slice(0, 80), JSON.stringify(ids), (o.occasion ?? 'everyday').slice(0, 40), (o.notes ?? '').slice(0, 500), this.now().toISOString()).lastInsertRowid)
    this.changed()
    return this.outfits().find((x) => x.id === id)!
  }

  deleteOutfit(id: number): void {
    this.d.db.prepare('DELETE FROM looks_outfits WHERE id = ?').run(id)
    this.changed()
  }

  // ======================= products =======================

  products(): ProductView[] {
    const sens = this.profile().sensitivities
    return (this.d.db.prepare('SELECT * FROM looks_products ORDER BY in_use DESC, id DESC').all() as { id: number; name: string; brand: string; category: string; ingredients: string; notes: string; url: string | null; in_use: number; created_at: string }[]).map((r) => ({ id: r.id, name: r.name, brand: r.brand, category: r.category, ingredients: r.ingredients, report: r.ingredients.trim() ? analyzeIngredients(r.ingredients, sens) : null, notes: r.notes, url: r.url, inUse: !!r.in_use, createdAt: r.created_at }))
  }

  saveProduct(p: { id?: number; name: string; brand?: string; category?: string; ingredients?: string; notes?: string; url?: string | null; inUse?: boolean }): ProductView {
    if (!p.name?.trim()) throw new Error('Give the product a name.')
    if (p.url && !/^https?:\/\//.test(p.url)) throw new Error('Links must be web addresses.')
    const vals = [p.name.trim().slice(0, 120), (p.brand ?? '').slice(0, 80), (p.category ?? 'skincare').slice(0, 40), (p.ingredients ?? '').slice(0, 8000), (p.notes ?? '').slice(0, 1000), p.url ?? null, p.inUse ? 1 : 0]
    let id = p.id
    if (id) this.d.db.prepare('UPDATE looks_products SET name = ?, brand = ?, category = ?, ingredients = ?, notes = ?, url = ?, in_use = ? WHERE id = ?').run(...vals, id)
    else id = Number(this.d.db.prepare('INSERT INTO looks_products (name, brand, category, ingredients, notes, url, in_use, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(...vals, this.now().toISOString()).lastInsertRowid)
    this.changed()
    return this.products().find((x) => x.id === id)!
  }

  deleteProduct(id: number): void {
    this.d.db.prepare('DELETE FROM looks_products WHERE id = ?').run(id)
    this.changed()
  }

  analyzeText(text: string) {
    return analyzeIngredients(text, this.profile().sensitivities)
  }

  /** Read a product label photo on this Mac and analyse its ingredients. */
  async readLabel(imageId: number): Promise<{ text: string; report: ReturnType<typeof analyzeIngredients> }> {
    const text = await this.withTemp(this.bytes(imageId), (p) => this.d.native.readText(p))
    if (!text.trim()) throw new Error('No text could be read from this photo. Photograph the ingredient list straight on, in good light, filling the frame.')
    const report = analyzeIngredients(text, this.profile().sensitivities)
    this.record({ kind: 'label', imageId, processing: 'local', provider: null, summary: `Read ${report.ingredients.length} ingredients (${report.recognised} recognised). ${report.placement}`, data: { text: text.slice(0, 6000) } })
    return { text, report }
  }

  async researchProduct(query: string): Promise<{ taskId: number }> {
    if (!this.d.research) throw new Error('Product research uses Web Intelligence, which runs in the JARVIS Mac app.')
    const q = query.trim().slice(0, 200)
    if (q.length < 3) throw new Error('What should JARVIS research?')
    return this.d.research(`Research ${q} using four reliable sources: what it is, ingredients or materials, price range and where it is sold, independent reviews, and who it suits. Be objective; do not favour expensive options.`)
  }

  // ======================= memory =======================

  preferences(): { id: number; content: string }[] {
    return this.d.memory.list()
  }

  async rememberPreference(text: string): Promise<string> {
    const t = text.trim()
    if (t.length < 3) throw new Error('Nothing to remember.')
    return this.d.memory.save(t.slice(0, 500))
  }

  forgetPreference(id: number): void {
    this.d.memory.remove(id)
    this.changed()
  }

  // ======================= progress =======================

  report(period: 'week' | 'month'): { period: string; text: string; routines: { name: string; done: number; rate: number | null }[] } {
    const days = period === 'week' ? 7 : 30
    const to = this.now()
    const from = new Date(to.getTime() - (days - 1) * 86400000)
    const habits = new Map(this.d.habits.list().map((h) => [h.id, h]))
    const created = new Map((this.d.db.prepare('SELECT id, created_at FROM looks_routines').all() as { id: number; created_at: string }[]).map((x) => [x.id, x.created_at]))
    const rows = this.routines().map((r) => {
      const h = r.habitId ? habits.get(r.habitId) : undefined
      const done = r.habitId ? this.d.habits.days(r.habitId, ymd(from), ymd(to)).length : 0
      const span = Math.max(1, Math.min(days, Math.floor((to.getTime() - Date.parse(created.get(r.id) ?? from.toISOString())) / 86400000) + 1))
      const expected = !h ? 0 : h.frequency === 'daily' ? span : h.frequency === 'weekdays' ? Math.max(1, Math.round((span / 7) * h.days.length)) : Math.max(1, Math.round((span / 7) * h.target))
      return { name: r.name, done, rate: expected ? Math.min(1, done / expected) : null }
    })
    const w = this.wardrobe().length
    const lines = [`Personal-care report for the last ${days} days (${ymd(from)} to ${ymd(to)}).`]
    if (!rows.length) lines.push('No routines are set up yet — add one from Grooming or Skin to start tracking.')
    for (const r of rows) lines.push(`• ${r.name}: completed ${r.done} time${r.done === 1 ? '' : 's'}${r.rate !== null ? ` (${Math.round(r.rate * 100)}% of planned)` : ''}.`)
    const strong = rows.filter((r) => (r.rate ?? 0) >= 0.8)
    const light = rows.filter((r) => r.rate !== null && r.rate < 0.4)
    if (strong.length) lines.push(`Consistent: ${strong.map((r) => r.name).join(', ')}.`)
    if (light.length) lines.push(`Room to build the habit: ${light.map((r) => r.name).join(', ')} — consider a reminder at a time that suits you, or fewer days a week.`)
    lines.push(`Wardrobe: ${w} item${w === 1 ? '' : 's'}, ${this.outfits().length} saved outfit${this.outfits().length === 1 ? '' : 's'}; ${this.savedHairstyles().length} saved hairstyle reference${this.savedHairstyles().length === 1 ? '' : 's'}.`)
    return { period, text: lines.join('\n'), routines: rows }
  }

  // ======================= dashboard =======================

  dashboard(): LooksDashboard {
    const routines = this.routines()
    const due = this.dueToday()
    const products = this.products()
    const insights: string[] = []
    const p = this.profile()
    if (!p.hairTexture && !p.hairLength) insights.push('Tell JARVIS your hair texture and preferred length (Hair) for more relevant hairstyle suggestions.')
    const low = routines.filter((r) => r.rate30 !== null && r.rate30 < 0.4 && r.habitId)
    if (low.length) insights.push(`${low[0].name} has been done less than you planned this month — a reminder time that fits your day may help.`)
    const fragranced = products.filter((x) => x.inUse && x.report?.considerations.some((c) => /fragrance/i.test(c)))
    if (p.skinType === 'sensitive' && fragranced.length) insights.push(`${fragranced.map((x) => x.name).join(', ')} contain${fragranced.length === 1 ? 's' : ''} fragrance, which sensitive skin often reacts to.`)
    if (this.wardrobe().length >= 4 && !this.outfits().length) insights.push('You have enough wardrobe items for outfit ideas — try Style & Wardrobe → Outfit ideas.')
    return {
      profile: p,
      routines,
      dueToday: due,
      briefing: [...this.briefingItems().map((b) => b.text), ...(due.length ? [] : routines.length ? ['All of today’s personal-care routines are done.'] : [])],
      recentImages: this.images().slice(0, 12),
      analyses: this.analyses(12),
      hairstyles: this.savedHairstyles(),
      wardrobeCount: this.wardrobe().length,
      outfitCount: this.outfits().length,
      products,
      consents: this.consents(),
      insights,
      ai: this.aiStatus()
    }
  }

  /** One line for the Brain's context: what is open, never photo content. */
  existsImage(id: number): boolean {
    const r = this.imageRow(id)
    return !!r && existsSync(join(this.dir, r.file))
  }
}
