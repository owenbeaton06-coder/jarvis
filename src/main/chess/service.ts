// CHESS ACADEMY service (main process). Owns the chess records in SQLite, the adaptive learning
// model, exercises (assessment, lessons, puzzles, practice), games and engine analysis, the opening
// repertoire, the Chess Library, training sessions and the daily plan. It reuses JARVIS systems
// rather than duplicating them: the shared AI provider (tutor), long-term memory (chess facts are
// ordinary memories, editable and deletable in the Memory panel), and Performance Intelligence
// (chess goals are ordinary goals; training time becomes ordinary time entries).
//
// Answers to exercises stay on this side until the learner has answered, so solutions are never
// revealed prematurely, and every move the interface or the AI sends is validated with chess.js.
import type Database from 'better-sqlite3'
import type { MainEvent } from '@shared/types'
import { describeEval, expected, fmtScore, negate } from '@shared/chess/evaluation'
import { mainMotif, motifsOfLine, motifsOfMove, MOTIF_LABEL } from '@shared/chess/motifs'
import { Chess, moveFromUci, nullMoveFen, parsePgn, positionKey, replay, sideName, splitPgn, START_FEN, statusOf, toPgn, UCI_RE, validateFen, validateLine } from '@shared/chess/rules'
import { agedRd, CONCEPT, CONCEPTS, confidenceOf, conceptsOfMotifs, explanationDepth, INITIAL_RATING, INITIAL_RD, overall, REVIEW_DAYS, SHOW_RD, SKILL_LABEL, SKILLS, skillWeights, targetDifficulty, update, weaknessState, type Skill } from '@shared/chess/skills'
import { LESSON, LESSONS, TRACK_LABEL, type Lesson, type LessonStep } from '@shared/chess/curriculum'
import { ENDGAMES } from '@shared/chess/endgames'
import { OPENING, OPENINGS } from '@shared/chess/openings'
import { buildDailyPlan } from '@shared/chess/daily'
import { forcedMate, search as miniSearch } from '@shared/chess/miniEngine'
import { AREA_LABEL, type AssessArea, type AssessmentAnswer, type AssessmentItemView, type ChessOverview, type ChessProfile, type ChessStats, type DailyPlan, type EngineSettings, type ExerciseFeedback, type GameAnalysis, type GameDetail, type GameReport, type GameSummary, type LessonListItem, type LessonProgressView, type LibraryItem, type LibraryKind, type MoveAnalysis, type PositionAnalysis, type PracticeExercise, type PracticeKind, type PracticeResult, type PuzzleStepResult, type PuzzleView, type RepertoireLine, type SkillView, type TutorReply, type TutorTurn, type WeaknessView } from '@shared/chess/types'
import { allPuzzles, bookPlies, checkPuzzle, conceptsOf, explorer, identifyOpening, pickPuzzle, puzzleById, PUZZLE_SETS, searchOpenings, THEME_LABEL, type Puzzle } from './bank'
import { DEFAULT_ENGINE_SETTINGS, STRENGTHS, StockfishService, type StockfishDeps } from './stockfish'
import { analyseMoves, buildReport, METHOD } from './analysis'
import { boardFacts, boardThreat, factsText, parseReply, rulesReply, systemPrompt, userPrompt, type TutorFacts } from './tutor'
import { EngineError } from './uci'

const ALL_LESSONS: Lesson[] = [...LESSONS, ...ENDGAMES]
const lessonById = (id: string): Lesson | undefined => LESSON[id] ?? ENDGAMES.find((l) => l.id === id)

export interface ChessDeps {
  db: Database.Database
  emit: (e: MainEvent) => void
  log: (m: string, e?: unknown) => void
  homeDir: string
  /** The shared AI provider; throws when none is configured. */
  complete?: (p: { system: string; prompt: string; maxTokens?: number }) => Promise<string>
  /** Long-term memory (the shared memories table). */
  memory?: {
    get(id: number): { id: number; content: string; status: string } | null
    add(text: string, category: string): Promise<number | null>
    update(id: number, text: string): void
  }
  /** Performance Intelligence (goals and time). */
  performance?: {
    createGoal(i: { name: string; description?: string; kind?: 'long' | 'short'; category?: string; targetDate?: string | null; progressMode?: 'manual' | 'metric'; metric?: { start?: number; target: number; current?: number; unit?: string } | null; tags?: string[]; notes?: string }): { id: number }
    goals(): { id: number; name: string; kind: string; status: string; targetDate: string | null; progress: number; tags: string[]; metric: { start: number; target: number; current: number; unit: string } | null }[]
    setMetric(id: number, metric: { start: number; target: number; current: number; unit: string }): void
    addTime(i: { goalId: number; start: string; minutes: number; note: string }): { id: number }
  }
  notify?: (title: string, body: string) => void
  now?: () => Date
  /** Engine overrides (tests). */
  engine?: Partial<StockfishDeps>
}

type Prefs = { mode: 'structured' | 'interactive'; availability: number[]; tracking: boolean; goalId: number | null; explanation: 'auto' | 'detailed' | 'standard' | 'concise' }
const DEFAULT_PREFS: Prefs = { mode: 'interactive', availability: [20, 20, 20, 20, 20, 20, 20], tracking: false, goalId: null, explanation: 'auto' }
type ProfileRow = { assessed: boolean; assessmentId: number | null; rulesKnown: boolean | null }

type AItem = {
  area: AssessArea
  kind: 'move' | 'choice' | 'threat'
  prompt: string
  fen: string | null
  setup: string | null
  orientation: 'w' | 'b'
  options: string[] | null
  answer: number | null
  solution: string | null
  puzzleId: string | null
  difficulty: number
  rdj: number
  weights: Partial<Record<Skill, number>>
  explain: string
}
type AState = { items: AItem[]; answers: { correct: boolean }[]; stairs: Record<AssessArea, number>; seen: string[]; plan: AssessArea[] }
const ASSESS_PLAN: AssessArea[] = ['rules', 'checkmates', 'tactics', 'threats', 'openings', 'calculation', 'positional', 'endgames', 'rules', 'checkmates', 'tactics', 'threats', 'openings', 'calculation', 'positional', 'endgames', 'tactics', 'calculation']

const SESSION_GAP_MS = 10 * 60_000
const s = (v: unknown, max = 300) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const J = <T>(v: string | null | undefined, d: T): T => {
  if (!v) return d
  try {
    return JSON.parse(v) as T
  } catch {
    return d
  }
}

export class ChessService {
  readonly engine: StockfishService
  private analysing = new Map<number, AbortController>()
  private timer: NodeJS.Timeout | null = null

  constructor(private d: ChessDeps) {
    this.engine = new StockfishService({
      settings: () => this.engineSettings(),
      save: (x) => this.setKv('engine', x),
      homeDir: d.homeDir,
      log: (m, e) => d.log(m, e),
      onStatus: () => this.changed(),
      ...d.engine
    })
  }

  // ---------------------------------------------------------------- plumbing

  private get db() {
    return this.d.db
  }
  private now(): Date {
    return this.d.now?.() ?? new Date()
  }
  private iso(): string {
    return this.now().toISOString()
  }
  private today(): string {
    const n = this.now()
    return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`
  }
  private localDay(iso: string): string {
    const n = new Date(iso)
    return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`
  }
  private changed(): void {
    this.d.emit({ type: 'data-changed', entity: 'chess' })
  }
  private kv<T>(key: string, def: T): T {
    const r = this.db.prepare('SELECT value FROM chess_settings WHERE key = ?').get(key) as { value: string } | undefined
    return r ? { ...def, ...J<T>(r.value, def) } : def
  }
  private setKv(key: string, v: unknown): void {
    this.db.prepare('INSERT INTO chess_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(v))
  }
  engineSettings(): EngineSettings {
    return this.kv<EngineSettings>('engine', DEFAULT_ENGINE_SETTINGS)
  }
  prefs(): Prefs {
    const p = this.kv<Prefs>('prefs', DEFAULT_PREFS)
    return { ...p, availability: Array.isArray(p.availability) && p.availability.length === 7 ? p.availability : DEFAULT_PREFS.availability }
  }
  private profileRow(): ProfileRow {
    return this.kv<ProfileRow>('profile', { assessed: false, assessmentId: null, rulesKnown: null })
  }
  private activity(kind: string, ref: string | null, detail: Record<string, unknown> = {}): void {
    this.db.prepare('INSERT INTO chess_activity (at, kind, ref, detail) VALUES (?, ?, ?, ?)').run(this.iso(), kind, ref, JSON.stringify(detail))
    this.touch(kind)
  }

  /** Starts background housekeeping (closing idle sessions, auto-connecting the engine). */
  start(): void {
    if (this.timer) return
    this.timer = setInterval(() => this.tick(), 60_000)
    this.timer.unref?.()
    if (this.engineSettings().autoConnect && this.engineSettings().path) void this.engine.connect().catch(() => undefined)
  }
  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    for (const a of this.analysing.values()) a.abort()
    await this.engine.shutdown()
  }
  tick(): void {
    try {
      this.closeIdleSessions()
    } catch (e) {
      this.d.log('chess tick failed', e)
    }
  }

  // ---------------------------------------------------------------- training sessions (time)

  /** Training time is measured from actual activity: actions less than 10 minutes apart form one session. */
  private touch(kind: string): void {
    const at = this.now()
    const last = this.db.prepare('SELECT * FROM chess_sessions WHERE closed = 0 ORDER BY id DESC LIMIT 1').get() as { id: number; started_at: string; ended_at: string; kinds: string; activities: number } | undefined
    if (last && at.getTime() - Date.parse(last.ended_at) <= SESSION_GAP_MS) {
      const kinds = J<string[]>(last.kinds, [])
      if (!kinds.includes(kind)) kinds.push(kind)
      const minutes = Math.max(1, Math.round((at.getTime() - Date.parse(last.started_at)) / 60_000))
      this.db.prepare('UPDATE chess_sessions SET ended_at = ?, minutes = ?, kinds = ?, activities = activities + 1 WHERE id = ?').run(at.toISOString(), minutes, JSON.stringify(kinds), last.id)
      return
    }
    if (last) this.closeSession(last.id)
    this.db.prepare('INSERT INTO chess_sessions (started_at, ended_at, minutes, kinds, activities) VALUES (?, ?, 1, ?, 1)').run(at.toISOString(), at.toISOString(), JSON.stringify([kind]))
  }
  private closeIdleSessions(): void {
    const cutoff = this.now().getTime() - SESSION_GAP_MS
    for (const r of this.db.prepare('SELECT id, ended_at FROM chess_sessions WHERE closed = 0').all() as { id: number; ended_at: string }[]) if (Date.parse(r.ended_at) < cutoff) this.closeSession(r.id)
  }
  /** Closing a session records it in Performance Intelligence when tracking is on. */
  private closeSession(id: number): void {
    const r = this.db.prepare('SELECT * FROM chess_sessions WHERE id = ?').get(id) as { id: number; started_at: string; minutes: number; kinds: string; closed: number } | undefined
    if (!r || r.closed) return
    this.db.prepare('UPDATE chess_sessions SET closed = 1 WHERE id = ?').run(id)
    const p = this.prefs()
    if (!p.tracking || !p.goalId || !this.d.performance) return
    const goal = this.d.performance.goals().find((g) => g.id === p.goalId)
    if (!goal || goal.status === 'archived' || goal.status === 'completed') return
    try {
      const kinds = J<string[]>(r.kinds, []).filter((k) => k !== 'engine')
      const te = this.d.performance.addTime({ goalId: p.goalId, start: r.started_at, minutes: Math.max(1, r.minutes), note: `Chess Academy: ${kinds.join(', ') || 'training'}` })
      this.db.prepare('UPDATE chess_sessions SET time_entry_id = ? WHERE id = ?').run(te.id, id)
    } catch (e) {
      this.d.log('chess: could not record training time', e)
    }
  }

  // ---------------------------------------------------------------- skills

  private skillRows(): Record<Skill, { rating: number; rd: number; n: number; updatedAt: string | null }> {
    const rows = this.db.prepare('SELECT * FROM chess_skills').all() as { skill: Skill; rating: number; rd: number; n: number; updated_at: string | null }[]
    const out = {} as Record<Skill, { rating: number; rd: number; n: number; updatedAt: string | null }>
    for (const sk of SKILLS) {
      const r = rows.find((x) => x.skill === sk)
      const days = r?.updated_at ? (this.now().getTime() - Date.parse(r.updated_at)) / 86_400_000 : 0
      out[sk] = r ? { rating: r.rating, rd: agedRd(r.rd, days), n: r.n, updatedAt: r.updated_at } : { rating: INITIAL_RATING, rd: INITIAL_RD, n: 0, updatedAt: null }
    }
    return out
  }
  skills(): SkillView[] {
    const rows = this.skillRows()
    return SKILLS.map((sk) => {
      const r = rows[sk]
      const shown = r.rd < SHOW_RD ? Math.round(r.rating) : null
      return { skill: sk, label: SKILL_LABEL[sk], rating: Math.round(r.rating), rd: Math.round(r.rd), shown, range: shown !== null ? [Math.round(r.rating - 2 * r.rd), Math.round(r.rating + 2 * r.rd)] : null, confidence: confidenceOf(r.rd), n: r.n, updatedAt: r.updatedAt }
    })
  }
  /** Applies one exercise result to the skills it trains. */
  private rate(weights: Partial<Record<Skill, number>>, rj: number, rdj: number, score: number, source: string, ref: string | null): { skill: Skill; before: number; after: number }[] {
    const rows = this.skillRows()
    const out: { skill: Skill; before: number; after: number }[] = []
    const at = this.iso()
    for (const [sk, w] of Object.entries(weights) as [Skill, number][]) {
      if (!w) continue
      const cur = rows[sk]
      const u = update({ rating: cur.rating, rd: cur.rd }, rj, rdj, score, w)
      this.db.prepare('INSERT INTO chess_skills (skill, rating, rd, n, updated_at) VALUES (?, ?, ?, 1, ?) ON CONFLICT(skill) DO UPDATE SET rating = excluded.rating, rd = excluded.rd, n = chess_skills.n + 1, updated_at = excluded.updated_at').run(sk, u.rating, u.rd, at)
      this.db.prepare('INSERT INTO chess_skill_log (skill, at, rating, rd, source, ref) VALUES (?, ?, ?, ?, ?, ?)').run(sk, at, u.rating, u.rd, source, ref)
      out.push({ skill: sk, before: Math.round(cur.rating), after: Math.round(u.rating) })
    }
    return out
  }
  private recent(skill: Skill | null, concept: string | null, n = 8): { ok: boolean; rating: number }[] {
    const rows = this.db.prepare("SELECT solved, rating, themes, concepts FROM chess_puzzle_attempts WHERE solved IS NOT NULL AND mode = 'solve' ORDER BY id DESC LIMIT 80").all() as { solved: number; rating: number; themes: string; concepts: string }[]
    return rows
      .filter((r) => (!concept || J<string[]>(r.concepts, []).includes(concept)) && (!skill || (skillWeights(J<string[]>(r.themes, []))[skill] ?? 0) > 0))
      .slice(0, n)
      .reverse()
      .map((r) => ({ ok: !!r.solved, rating: r.rating }))
  }
  private struggling(): boolean {
    const r = this.recent(null, null, 6)
    return r.length >= 4 && r.filter((x) => x.ok).length / r.length < 0.4
  }

  profile(): ChessProfile {
    const p = this.prefs()
    const pr = this.profileRow()
    const skills = this.skills()
    const ov = overall(skills.map((x) => ({ skill: x.skill, rating: x.rating, rd: x.rd, n: x.n, updatedAt: x.updatedAt })))
    const depth = p.explanation === 'auto' ? explanationDepth(ov?.rating ?? null, this.struggling()) : p.explanation
    return {
      assessed: pr.assessed,
      assessmentId: pr.assessmentId,
      skills,
      overall: ov,
      rulesKnown: pr.rulesKnown,
      mode: p.mode,
      explanation: depth,
      availability: p.availability,
      goalId: p.goalId,
      tracking: p.tracking,
      note: 'Training ratings are JARVIS’s own estimates from your exercises — not FIDE, Lichess or any official rating. The ± range shows how sure the estimate is.'
    }
  }

  setPrefs(patch: Partial<Prefs>): ChessProfile {
    const p = this.prefs()
    const next: Prefs = { ...p }
    if (patch.mode === 'structured' || patch.mode === 'interactive') next.mode = patch.mode
    if (patch.explanation && ['auto', 'detailed', 'standard', 'concise'].includes(patch.explanation)) next.explanation = patch.explanation
    if (Array.isArray(patch.availability)) {
      if (patch.availability.length !== 7) throw new Error('Availability needs 7 values (Sunday first).')
      next.availability = patch.availability.map((x) => Math.max(0, Math.min(600, Math.round(Number(x) || 0))))
    }
    this.setKv('prefs', next)
    this.db.prepare('DELETE FROM chess_daily WHERE date = ?').run(this.today())
    void this.syncMemory('prefs', `Chess learning preferences: prefers ${next.mode === 'structured' ? 'structured lessons' : 'interactive learning'}; about ${Math.round(next.availability.reduce((a, b) => a + b, 0) / 7)} minutes of chess training per day on average.`, 'preference')
    this.changed()
    return this.profile()
  }

  // ---------------------------------------------------------------- weaknesses

  private recordConcept(concept: string, ok: boolean): void {
    if (!CONCEPT[concept]) return
    const at = this.iso()
    const r = this.db.prepare('SELECT * FROM chess_weaknesses WHERE concept = ?').get(concept) as { status: WeaknessView['status']; history: string; stage: number; next_review: string | null; dismissed_at: string | null } | undefined
    const history = [...J<boolean[]>(r?.history, []), ok].slice(-20)
    const st = weaknessState(history)
    let status: WeaknessView['status'] = r?.status ?? 'watching'
    let stage = r?.stage ?? 0
    let next = r?.next_review ?? null
    const day = (n: number) => new Date(this.now().getTime() + n * 86_400_000).toISOString()
    if (status === 'dismissed') {
      // Respect a dismissal; only fresh evidence after it (3+ new misses in the last 10) reopens it.
      const since = history.slice(-10).filter((x) => !x).length
      if (r?.dismissed_at && since >= 3 && Date.now() - Date.parse(r.dismissed_at) > 7 * 86_400_000) status = 'active'
    } else if (st === 'active' && status !== 'active') {
      status = 'active'
      stage = 0
      next = day(REVIEW_DAYS[0])
    } else if (st === 'resolved' && status === 'active') {
      status = 'resolved'
      next = null
    } else if (status === 'active' && next && Date.parse(next) <= this.now().getTime()) {
      // A due review: success moves it along the spaced schedule, failure resets it.
      stage = ok ? Math.min(REVIEW_DAYS.length - 1, stage + 1) : 0
      next = day(REVIEW_DAYS[stage])
    }
    this.db
      .prepare('INSERT INTO chess_weaknesses (concept, status, history, misses, hits, last_seen, stage, next_review, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(concept) DO UPDATE SET status = excluded.status, history = excluded.history, misses = chess_weaknesses.misses + excluded.misses, hits = chess_weaknesses.hits + excluded.hits, last_seen = excluded.last_seen, stage = excluded.stage, next_review = excluded.next_review, updated_at = excluded.updated_at')
      .run(concept, status, JSON.stringify(history), ok ? 0 : 1, ok ? 1 : 0, at, stage, next, at)
    if (status !== (r?.status ?? 'watching') && (status === 'active' || status === 'resolved')) void this.syncWeaknessMemory(concept)
  }

  weaknesses(all = false): WeaknessView[] {
    const rows = this.db.prepare('SELECT * FROM chess_weaknesses ORDER BY updated_at DESC').all() as { concept: string; status: WeaknessView['status']; history: string; misses: number; hits: number; last_seen: string | null; next_review: string | null }[]
    const links = new Map((this.db.prepare("SELECT key, memory_id FROM chess_memory_links WHERE key LIKE 'weakness:%'").all() as { key: string; memory_id: number | null }[]).map((l) => [l.key.slice(9), l.memory_id]))
    return rows
      .filter((r) => CONCEPT[r.concept] && (all || r.status === 'active' || r.status === 'watching'))
      .map((r) => {
        const h = J<boolean[]>(r.history, []).slice(-10)
        const c = CONCEPT[r.concept]
        return { concept: r.concept, label: c.label, skill: c.skill, status: r.status, misses: r.misses, hits: r.hits, recent: `${h.filter(Boolean).length} of the last ${h.length} correct`, lastSeen: r.last_seen, nextReview: r.next_review, lesson: c.lesson, principle: c.principle, memoryId: links.get(r.concept) ?? null }
      })
      .sort((a, b) => Number(b.status === 'active') - Number(a.status === 'active'))
  }
  dismissWeakness(concept: string): WeaknessView[] {
    this.db.prepare("UPDATE chess_weaknesses SET status = 'dismissed', dismissed_at = ?, updated_at = ? WHERE concept = ?").run(this.iso(), this.iso(), concept)
    this.changed()
    return this.weaknesses(true)
  }

  // ---------------------------------------------------------------- memory (shared long-term memory)

  /** Writes/updates one chess fact in the shared memory. Respects the Memory panel: a memory the user
   *  deleted is never recreated, and one the user edited is no longer overwritten. */
  private async syncMemory(key: string, text: string, category: string): Promise<void> {
    const m = this.d.memory
    if (!m) return
    const link = this.db.prepare('SELECT * FROM chess_memory_links WHERE key = ?').get(key) as { memory_id: number | null; content: string; suppressed: number } | undefined
    if (link?.suppressed) return
    const at = this.iso()
    try {
      if (link?.memory_id) {
        const cur = m.get(link.memory_id)
        if (!cur) {
          this.db.prepare('UPDATE chess_memory_links SET suppressed = 1, updated_at = ? WHERE key = ?').run(at, key)
          if (key.startsWith('weakness:')) this.db.prepare("UPDATE chess_weaknesses SET status = 'dismissed', dismissed_at = ? WHERE concept = ?").run(at, key.slice(9))
          return
        }
        if (cur.content !== link.content) {
          this.db.prepare('UPDATE chess_memory_links SET suppressed = 2, updated_at = ? WHERE key = ?').run(at, key)
          return
        }
        if (cur.content === text) return
        m.update(link.memory_id, text)
        this.db.prepare('UPDATE chess_memory_links SET content = ?, updated_at = ? WHERE key = ?').run(text, at, key)
        return
      }
      const id = await m.add(text, category)
      this.db.prepare('INSERT INTO chess_memory_links (key, memory_id, content, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET memory_id = excluded.memory_id, content = excluded.content, updated_at = excluded.updated_at').run(key, id, text, at)
    } catch (e) {
      this.d.log('chess memory sync failed', e)
    }
  }
  private async syncWeaknessMemory(concept: string): Promise<void> {
    const w = this.weaknesses(true).find((x) => x.concept === concept)
    if (!w) return
    const text = w.status === 'resolved' ? `Chess: used to struggle with ${w.label.toLowerCase()}, now handles them well (${w.recent}).` : `Chess: recurring weakness — ${w.label.toLowerCase()} (${w.recent}). Recommended practice: the “${lessonById(w.lesson)?.title ?? w.lesson}” lesson and targeted puzzles.`
    await this.syncMemory(`weakness:${concept}`, text, 'fact')
  }
  private async syncProfileMemory(): Promise<void> {
    const sk = this.skills().filter((x) => x.shown !== null)
    if (!sk.length) return
    const sorted = [...sk].sort((a, b) => b.rating - a.rating)
    const text = `Chess training ratings (JARVIS estimates, not official ratings): ${sk.map((x) => `${x.label.toLowerCase()} ~${x.shown}`).join(', ')}. Strongest: ${sorted[0].label.toLowerCase()}; weakest: ${sorted[sorted.length - 1].label.toLowerCase()}.`
    await this.syncMemory('profile', text, 'fact')
  }
  private async syncRepertoireMemory(): Promise<void> {
    const lines = this.repertoire()
    if (!lines.length) return
    const w = lines.filter((l) => l.color === 'w').map((l) => l.name)
    const b = lines.filter((l) => l.color === 'b').map((l) => l.name)
    await this.syncMemory('repertoire', `Chess opening repertoire: as White ${w.join(', ') || 'not set'}; as Black ${b.join(', ') || 'not set'}.`, 'preference')
  }
  /** Chess memories as they are now in the Memory panel (edited text included, deleted ones gone). */
  memories(): { key: string; id: number; content: string; managed: boolean }[] {
    const m = this.d.memory
    if (!m) return []
    const out: { key: string; id: number; content: string; managed: boolean }[] = []
    for (const l of this.db.prepare('SELECT * FROM chess_memory_links WHERE memory_id IS NOT NULL').all() as { key: string; memory_id: number; suppressed: number }[]) {
      const cur = m.get(l.memory_id)
      if (cur && cur.status === 'active') out.push({ key: l.key, id: l.memory_id, content: cur.content, managed: l.suppressed === 0 })
    }
    return out
  }

  // ---------------------------------------------------------------- assessment

  assessmentStart(): AssessmentItemView {
    const st: AState = { items: [], answers: [], stairs: { rules: 650, tactics: 1000, openings: 800, positional: 1000, calculation: 1100, endgames: 950, checkmates: 900, threats: 1000 }, seen: [], plan: ASSESS_PLAN }
    const id = Number(this.db.prepare('INSERT INTO chess_assessments (started_at, state) VALUES (?, ?)').run(this.iso(), JSON.stringify(st)).lastInsertRowid)
    const item = this.nextAssessItem(st)
    this.db.prepare('UPDATE chess_assessments SET state = ? WHERE id = ?').run(JSON.stringify(st), id)
    this.activity('assessment', String(id), { started: true })
    return this.itemView(id, st, item)
  }
  assessmentCurrent(): AssessmentItemView | null {
    const r = this.db.prepare('SELECT id, state FROM chess_assessments WHERE finished_at IS NULL ORDER BY id DESC LIMIT 1').get() as { id: number; state: string } | undefined
    if (!r) return null
    const st = J<AState>(r.state, null as never)
    const item = st.items[st.answers.length]
    return item ? this.itemView(r.id, st, item) : null
  }
  private itemView(id: number, st: AState, it: AItem): AssessmentItemView {
    return { assessmentId: id, index: st.answers.length, total: st.plan.length, area: it.area, kind: it.kind, prompt: it.prompt, fen: it.fen, setup: it.setup, orientation: it.orientation, options: it.options, difficulty: it.difficulty }
  }
  private quizPool(skillKeys: string[]): (LessonStep & { kind: 'quiz' })[] {
    return ALL_LESSONS.flatMap((l) => l.steps).filter((x): x is LessonStep & { kind: 'quiz' } => x.kind === 'quiz' && skillKeys.includes(x.skill ?? ''))
  }
  private nextAssessItem(st: AState): AItem {
    const area = st.plan[st.items.length]
    const target = st.stairs[area]
    const fromQuiz = (keys: string[], weights: Partial<Record<Skill, number>>): AItem | null => {
      const pool = this.quizPool(keys).filter((q) => !st.seen.includes(`q:${q.question}`))
      if (!pool.length) return null
      const q = pool.sort((a, b) => Math.abs(a.difficulty - target) - Math.abs(b.difficulty - target))[0]
      st.seen.push(`q:${q.question}`)
      const fen = q.fen ?? (q.setup ? replay(q.setup).fen() : null)
      return { area, kind: 'choice', prompt: q.question, fen, setup: null, orientation: fen ? (new Chess(fen).turn() as 'w' | 'b') : 'w', options: q.options, answer: q.answer, solution: null, puzzleId: null, difficulty: q.difficulty, rdj: 150, weights, explain: q.explain }
    }
    const fromPuzzle = (themes: string[], mode: 'move' | 'threat', weights?: Partial<Record<Skill, number>>): AItem => {
      const p = pickPuzzle({ themes, rating: target, exclude: new Set(st.seen) }) ?? pickPuzzle({ themes: [], rating: target, exclude: new Set(st.seen) })!
      st.seen.push(p.id)
      const chk = checkPuzzle(p)!
      const solver = chk.solverSide
      const w = weights ?? skillWeights(p.themes)
      if (mode === 'threat')
        return { area, kind: 'threat', prompt: `You are ${sideName(solver === 'w' ? 'b' : 'w')}. Your opponent (${sideName(solver)}) has just been given the move after ${chk.setupSan}. What are they threatening? Play their strongest move on the board.`, fen: p.fen, setup: p.moves[0], orientation: solver === 'w' ? 'b' : 'w', options: null, answer: null, solution: p.moves[1], puzzleId: p.id, difficulty: p.rating, rdj: 80, weights: { defence: 1, tactics: 0.3 }, explain: `The threat was ${chk.san[1]}.` }
      return { area, kind: 'move', prompt: `${sideName(solver)} to move after ${chk.setupSan}. Find the best move.`, fen: p.fen, setup: p.moves[0], orientation: solver, options: null, answer: null, solution: p.moves[1], puzzleId: p.id, difficulty: p.rating, rdj: 80, weights: w, explain: `The key move was ${chk.san[1]} (${p.themes.map((t) => THEME_LABEL[t]).filter(Boolean).join(', ') || 'tactic'}).` }
    }
    let item: AItem | null = null
    switch (area) {
      case 'rules':
        item = fromQuiz(['rules'], {})
        break
      case 'openings':
        item = st.items.filter((i) => i.area === 'openings').length % 2 === 0 ? fromQuiz(['openings'], { openings: 1 }) : fromPuzzle(['opening'], 'move', { openings: 0.6, tactics: 0.5 })
        break
      case 'positional':
        item = fromQuiz(['positional', 'strategy'], { positional: 1, strategy: 0.5 })
        break
      case 'endgames':
        item = st.items.filter((i) => i.area === 'endgames').length % 2 === 1 ? fromQuiz(['endgames'], { endgames: 1 }) : null
        break
    }
    if (!item) {
      const themes: Record<AssessArea, string[]> = {
        rules: ['mateIn1'],
        checkmates: target < 1200 ? ['mateIn1'] : ['mateIn2', 'backRankMate', 'smotheredMate'],
        tactics: ['fork', 'pin', 'skewer', 'discoveredAttack', 'hangingPiece', 'deflection'],
        threats: ['fork', 'mateIn1', 'mateIn2', 'hangingPiece', 'discoveredAttack', 'skewer'],
        openings: ['opening'],
        calculation: ['mateIn2', 'mateIn3', 'quietMove', 'sacrifice'],
        positional: ['quietMove'],
        endgames: ['pawnEndgame', 'rookEndgame', 'queenEndgame', 'bishopEndgame', 'knightEndgame', 'promotion', 'zugzwang']
      }
      const w: Partial<Record<Skill, number>> | undefined = area === 'calculation' ? { calculation: 1, tactics: 0.4 } : area === 'positional' ? { positional: 0.6, calculation: 0.6 } : area === 'endgames' ? { endgames: 1, calculation: 0.3 } : undefined
      item = fromPuzzle(themes[area], area === 'threats' ? 'threat' : 'move', w)
    }
    st.items.push(item)
    return item
  }

  assessmentAnswer(id: number, a: { uci?: string; option?: number }): AssessmentAnswer {
    const r = this.db.prepare('SELECT state, finished_at FROM chess_assessments WHERE id = ?').get(id) as { state: string; finished_at: string | null } | undefined
    if (!r || r.finished_at) throw new Error('That assessment is not in progress.')
    const st = J<AState>(r.state, null as never)
    const it = st.items[st.answers.length]
    if (!it) throw new Error('No question is waiting for an answer.')
    let correct = false
    let answer = ''
    if (it.kind === 'choice') {
      correct = a.option === it.answer
      answer = it.options![it.answer!]
    } else {
      const c = new Chess(it.fen!)
      moveFromUci(c, it.setup!)
      const before = c.fen()
      const uci = String(a.uci ?? '')
      const m = UCI_RE.test(uci) ? moveFromUci(c, uci) : null
      correct = !!m && (uci === it.solution || c.isCheckmate())
      answer = validateLine(before, [it.solution!]).san[0] ?? it.solution!
    }
    st.answers.push({ correct })
    if (it.area === 'rules') {
      /* rules knowledge is tracked separately (no skill rating) */
    } else this.rate(it.weights, it.difficulty, it.rdj, correct ? 1 : 0, 'assessment', `${id}:${st.answers.length}`)
    if (it.puzzleId) {
      const p = puzzleById(it.puzzleId)!
      this.db.prepare("INSERT INTO chess_puzzle_attempts (puzzle_id, source, context, mode, rating, themes, concepts, moves, solved, started_at, finished_at) VALUES (?, 'assessment', ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(p.id, String(id), it.kind === 'threat' ? 'threat' : 'solve', p.rating, JSON.stringify(p.themes), JSON.stringify(conceptsOf(p)), JSON.stringify(a.uci ? [a.uci] : []), correct ? 1 : 0, this.iso(), this.iso())
      for (const c of conceptsOf(p)) this.recordConcept(c, correct)
    }
    st.stairs[it.area] += correct ? 300 : -250
    st.stairs[it.area] = Math.max(400, Math.min(2600, st.stairs[it.area]))
    const done = st.answers.length >= st.plan.length
    let next: AssessmentItemView | null = null
    if (!done) next = this.itemView(id, st, this.nextAssessItem(st))
    this.db.prepare('UPDATE chess_assessments SET state = ? WHERE id = ?').run(JSON.stringify(st), id)
    this.activity('assessment', String(id), { area: it.area, correct })
    const out: AssessmentAnswer = { correct, explain: it.explain, answer, next, done }
    if (done) out.result = this.finishAssessment(id, st)
    this.changed()
    return out
  }

  private finishAssessment(id: number, st: AState): NonNullable<AssessmentAnswer['result']> {
    const rules = st.items.map((it, i) => ({ it, ok: st.answers[i]?.correct })).filter((x) => x.it.area === 'rules')
    const rulesKnown = rules.length ? rules.filter((x) => x.ok).length >= Math.ceil(rules.length / 2) : null
    const byArea = new Map<AssessArea, { n: number; ok: number }>()
    st.items.forEach((it, i) => {
      const x = byArea.get(it.area) ?? { n: 0, ok: 0 }
      x.n++
      if (st.answers[i]?.correct) x.ok++
      byArea.set(it.area, x)
    })
    const skills = this.skills()
    const summary = [...byArea.entries()].map(([a, x]) => `${AREA_LABEL[a]}: ${x.ok} of ${x.n} correct.`)
    const known = skills.filter((x) => x.shown !== null).sort((a, b) => a.rating - b.rating)
    const recommended: string[] = []
    if (rulesKnown === false) recommended.push('rules-basics', 'rules-check', 'rules-special')
    for (const k of known.slice(0, 2)) {
      const l = ALL_LESSONS.find((x) => CONCEPT[x.concept ?? '']?.skill === k.skill && !this.lessonDone(x.id))
      if (l && !recommended.includes(l.id)) recommended.push(l.id)
    }
    if (!recommended.length) recommended.push(this.nextLessonId() ?? 'tactic-forks')
    const result = { skills, summary, recommended }
    this.db.prepare('UPDATE chess_assessments SET finished_at = ?, result = ? WHERE id = ?').run(this.iso(), JSON.stringify(result), id)
    this.setKv('profile', { ...this.profileRow(), assessed: true, assessmentId: id, rulesKnown })
    void this.syncProfileMemory()
    this.lastGoalSync = 0
    this.syncGoalMetricsThrottled()
    return result
  }

  // ---------------------------------------------------------------- lessons

  private progressRow(id: string): LessonProgressView {
    const r = this.db.prepare('SELECT * FROM chess_lesson_progress WHERE lesson_id = ?').get(id) as { status: 'in_progress' | 'completed'; step: number; score: number | null; attempts: number; completed_at: string | null; updated_at: string } | undefined
    return r ? { lessonId: id, status: r.status, step: r.step, score: r.score, attempts: r.attempts, completedAt: r.completed_at, updatedAt: r.updated_at } : { lessonId: id, status: 'not_started', step: 0, score: null, attempts: 0, completedAt: null, updatedAt: null }
  }
  private lessonDone(id: string): boolean {
    return this.progressRow(id).status === 'completed'
  }
  private nextLessonId(endgame = false): string | null {
    const pool = (endgame ? ENDGAMES : LESSONS).filter((l) => !this.lessonDone(l.id) && l.prerequisites.every((p) => this.lessonDone(p) || (p.startsWith('rules') && this.profileRow().rulesKnown)))
    const inProg = pool.find((l) => this.progressRow(l.id).status === 'in_progress')
    return (inProg ?? pool.sort((a, b) => a.level - b.level)[0])?.id ?? null
  }

  lessons(): LessonListItem[] {
    const weak = new Set(this.weaknesses().filter((w) => w.status === 'active').map((w) => w.lesson))
    const next = this.nextLessonId()
    const nextEg = this.nextLessonId(true)
    const rulesKnown = this.profileRow().rulesKnown
    return ALL_LESSONS.map((l) => {
      const prereq = l.prerequisites.map((p) => ({ id: p, title: lessonById(p)?.title ?? p, done: this.lessonDone(p) || (p.startsWith('rules') && !!rulesKnown) }))
      const reason = weak.has(l.id) ? 'Targets one of your recurring weaknesses.' : l.id === next || l.id === nextEg ? 'Next in your curriculum.' : null
      return { id: l.id, track: TRACK_LABEL[l.track], title: l.title, level: l.level, minutes: l.minutes, summary: l.summary, prerequisites: prereq, locked: false, recommended: !!reason, reason, progress: this.progressRow(l.id), endgame: l.track === 'endgames' }
    })
  }

  /** A lesson for display — answers and explanations of unanswered exercises stay on the server. */
  lesson(id: string): { lesson: Lesson; progress: LessonProgressView; simpler: boolean; missingPrereqs: string[] } {
    const l = id.startsWith('target:') ? this.targetedLesson(id.slice(7)) : lessonById(id)
    if (!l) throw new Error('That lesson does not exist.')
    const prog = this.progressRow(id)
    const answers = J<Record<string, unknown>>((this.db.prepare('SELECT answers FROM chess_lesson_progress WHERE lesson_id = ?').get(id) as { answers: string } | undefined)?.answers, {})
    const steps = l.steps.map((st, i) => {
      if (st.kind === 'exercise' && !(String(i) in answers)) return { ...st, answer: {}, explain: '', continuation: undefined }
      if (st.kind === 'quiz' && !(String(i) in answers)) return { ...st, answer: -1, explain: '' }
      if (st.kind === 'position' || st.kind === 'demo' || st.kind === 'exercise' || st.kind === 'quiz') {
        if (st.setup && !st.fen) return { ...st, fen: replay(st.setup).fen() }
      }
      return st
    }) as LessonStep[]
    // Exercise/quiz steps with a setup also need the FEN while hidden.
    for (const st of steps) if ((st.kind === 'exercise' || st.kind === 'quiz') && st.setup && !st.fen) (st as { fen?: string }).fen = replay(st.setup).fen()
    const missingPrereqs = l.prerequisites.filter((p) => !this.lessonDone(p))
    return { lesson: { ...l, steps }, progress: prog, simpler: this.profile().explanation === 'detailed', missingPrereqs }
  }

  lessonStart(id: string): LessonProgressView {
    if (!lessonById(id) && !id.startsWith('target:')) throw new Error('That lesson does not exist.')
    const at = this.iso()
    this.db.prepare("INSERT INTO chess_lesson_progress (lesson_id, status, step, attempts, started_at, updated_at) VALUES (?, 'in_progress', 0, 1, ?, ?) ON CONFLICT(lesson_id) DO UPDATE SET attempts = chess_lesson_progress.attempts + (CASE WHEN chess_lesson_progress.status = 'completed' THEN 1 ELSE 0 END), status = CASE WHEN chess_lesson_progress.status = 'completed' THEN 'in_progress' ELSE chess_lesson_progress.status END, step = CASE WHEN chess_lesson_progress.status = 'completed' THEN 0 ELSE chess_lesson_progress.step END, answers = CASE WHEN chess_lesson_progress.status = 'completed' THEN '{}' ELSE chess_lesson_progress.answers END, updated_at = excluded.updated_at").run(id, at, at)
    this.activity('lesson', id, { started: true })
    this.changed()
    return this.progressRow(id)
  }

  private answers(id: string): Record<string, { correct: boolean }> {
    return J((this.db.prepare('SELECT answers FROM chess_lesson_progress WHERE lesson_id = ?').get(id) as { answers: string } | undefined)?.answers, {})
  }
  private setAnswer(id: string, step: number, v: { correct: boolean }): void {
    const a = this.answers(id)
    if (String(step) in a) return // first answer counts
    a[step] = v
    this.db.prepare('UPDATE chess_lesson_progress SET answers = ?, updated_at = ? WHERE lesson_id = ?').run(JSON.stringify(a), this.iso(), id)
  }
  private stepOf(id: string, step: number): LessonStep {
    const l = id.startsWith('target:') ? this.targetedLesson(id.slice(7)) : lessonById(id)
    const st = l?.steps[step]
    if (!st) throw new Error('That lesson step does not exist.')
    if (!this.db.prepare('SELECT 1 FROM chess_lesson_progress WHERE lesson_id = ?').get(id)) this.lessonStart(id)
    return st
  }

  /** Checks a lesson exercise move (server-side; the answer is revealed in the reply). */
  lessonCheck(id: string, step: number, uci: string): { correct: boolean; explain: string; solution: string[]; continuation: string[]; reason: string } {
    const st = this.stepOf(id, step)
    if (st.kind !== 'exercise') throw new Error('That step is not an exercise.')
    const fen = st.fen ?? replay(st.setup ?? []).fen()
    const c = new Chess(fen)
    const m = moveFromUci(c, uci)
    if (!m) throw new Error('That move is not legal here.')
    let correct = false
    let reason = ''
    if (st.answer.mate) {
      correct = c.isCheckmate()
      reason = correct ? 'Checkmate.' : c.inCheck() ? 'Check, but the king can escape.' : 'That is not checkmate.'
    } else if (st.answer.noMateIn1) {
      correct = !forcedMate(c.fen(), 1)
      reason = correct ? 'The mating threat is gone.' : `The threat still works: ${forcedMate(c.fen(), 1)}.`
    } else {
      correct = (st.answer.moves ?? []).includes(m.san)
      reason = correct ? 'Correct.' : 'Not the move we were looking for.'
    }
    this.setAnswer(id, step, { correct })
    if (st.concept) this.recordConcept(st.concept, correct)
    this.rate(st.concept ? { [CONCEPT[st.concept]?.skill ?? 'tactics']: 0.6 } : {}, st.difficulty, 200, correct ? 1 : 0, 'lesson', `${id}:${step}`)
    this.activity('lesson', id, { step, correct })
    const sol = st.answer.moves ?? (st.answer.mate ? [forcedMate(fen, 1) ?? ''] : [])
    return { correct, explain: st.explain, solution: sol.filter(Boolean), continuation: st.continuation ?? [], reason }
  }

  lessonQuiz(id: string, step: number, option: number): { correct: boolean; answer: number; explain: string } {
    const st = this.stepOf(id, step)
    if (st.kind !== 'quiz') throw new Error('That step is not a question.')
    const correct = option === st.answer
    this.setAnswer(id, step, { correct })
    if (st.skill && (SKILLS as readonly string[]).includes(st.skill)) this.rate({ [st.skill]: 0.7 }, st.difficulty, 200, correct ? 1 : 0, 'lesson', `${id}:${step}`)
    this.activity('lesson', id, { step, correct })
    return { correct, answer: st.answer, explain: st.explain }
  }

  /** Judges a lesson "play" exercise from the actual moves (replayed here, never trusted). */
  lessonPlay(id: string, step: number, moves: string[]): { success: boolean; reason: string } {
    const st = this.stepOf(id, step)
    if (st.kind !== 'play') throw new Error('That step is not a playing exercise.')
    const r = validateLine(st.fen, (moves ?? []).map(String).slice(0, 400))
    if (!r.valid) throw new Error('The game contains an illegal move.')
    const c = new Chess(st.fen)
    for (const m of r.san) c.move(m)
    const own = r.san.filter((_, i) => (i % 2 === 0) === (st.fen.split(' ')[1] === st.side)).length
    const promoted = r.san.some((m, i) => m.includes('=') && (i % 2 === 0) === (st.fen.split(' ')[1] === st.side))
    const status = statusOf(c)
    const won = status.reason === 'checkmate' && c.turn() !== st.side
    let success = false
    let reason = ''
    if (st.goal === 'mate') {
      success = won && own <= st.maxMoves
      reason = won ? (success ? `Mate in ${own} moves.` : `Mate, but it took ${own} moves (target ${st.maxMoves}).`) : status.over ? 'The game ended without mate (stalemate or a draw).' : 'Not mated yet.'
    } else if (st.goal === 'promote' || st.goal === 'win') {
      success = (promoted || won) && own <= st.maxMoves && !(status.over && status.result === '1/2-1/2')
      reason = success ? (won ? 'Checkmate.' : 'Promoted.') : status.result === '1/2-1/2' ? 'It ended in a draw.' : 'The goal was not reached in time.'
    } else {
      const lost = status.reason === 'checkmate' && c.turn() === st.side
      const enemyPromoted = r.san.some((m, i) => m.includes('=') && (i % 2 === 0) !== (st.fen.split(' ')[1] === st.side))
      success = !lost && !enemyPromoted && (own >= st.maxMoves || (status.over && status.result === '1/2-1/2'))
      reason = success ? 'Draw held.' : lost ? 'Checkmated.' : enemyPromoted ? 'The pawn promoted.' : `Keep going — ${own} of ${st.maxMoves} moves held.`
    }
    this.setAnswer(id, step, { correct: success })
    const l = lessonById(id)
    if (l?.concept) this.recordConcept(l.concept, success)
    if (l?.track === 'endgames') this.rate({ endgames: 0.8 }, 900 + l.level * 150, 200, success ? 1 : 0, 'lesson', `${id}:${step}`)
    this.activity(l?.track === 'endgames' ? 'endgame' : 'lesson', id, { step, success })
    return { success, reason }
  }

  /** Records step progress; completing the last step completes the lesson (score = graded steps correct). */
  lessonAdvance(id: string, step: number): LessonProgressView {
    const l = id.startsWith('target:') ? this.targetedLesson(id.slice(7)) : lessonById(id)
    if (!l) throw new Error('That lesson does not exist.')
    if (!this.db.prepare('SELECT 1 FROM chess_lesson_progress WHERE lesson_id = ?').get(id)) this.lessonStart(id)
    const at = this.iso()
    const last = step >= l.steps.length - 1
    const a = this.answers(id)
    const graded = Object.values(a)
    const score = graded.length ? graded.filter((x) => x.correct).length / graded.length : null
    if (last) {
      this.db.prepare("UPDATE chess_lesson_progress SET status = 'completed', step = ?, score = ?, completed_at = ?, updated_at = ? WHERE lesson_id = ?").run(l.steps.length - 1, score, at, at, id)
      this.activity(l.track === 'endgames' ? 'endgame' : 'lesson', id, { completed: true, score })
    } else this.db.prepare('UPDATE chess_lesson_progress SET step = max(step, ?), score = ?, updated_at = ? WHERE lesson_id = ?').run(Math.max(0, step + 1), score, at, id)
    this.changed()
    return this.progressRow(id)
  }

  /** A targeted lesson for a recurring weakness: the principle, positions from the learner's own
   *  games where the concept was missed, and practice at an adapted level. */
  targetedLesson(concept: string): Lesson {
    const c = CONCEPT[concept]
    if (!c) throw new Error('Unknown concept.')
    const own = (this.db.prepare("SELECT a.moves, g.id, g.user_color FROM chess_analyses a JOIN chess_games g ON g.id = a.game_id WHERE a.status = 'done' ORDER BY a.id DESC LIMIT 20").all() as { moves: string; id: number; user_color: string | null }[])
      .flatMap((r) => J<MoveAnalysis[]>(r.moves, []).filter((m) => (!r.user_color || m.mover === r.user_color) && ['mistake', 'blunder', 'inaccuracy'].includes(m.quality) && [m.concept, m.missed].some((x) => x && conceptsOfMotifs([x as never]).includes(concept))))
      .slice(0, 2)
    const steps: LessonStep[] = [{ kind: 'text', body: `You have been missing **${c.label.toLowerCase()}** recently. ${c.principle}`, simpler: c.principle }]
    for (const m of own) steps.push({ kind: 'position', fen: m.fenBefore, body: `From one of your games: you played ${m.san}. Stockfish preferred ${m.bestSan ?? '—'}${m.bestLine.length > 1 ? ` (${m.bestLine.slice(0, 4).join(' ')})` : ''}. Look for the ${c.label.toLowerCase()} idea.`, arrows: m.bestUci ? [{ from: m.bestUci.slice(0, 2), to: m.bestUci.slice(2, 4), tone: 'good' }] : [] })
    if (c.themes.length) steps.push({ kind: 'puzzles', themes: c.themes, count: 5, body: 'Practice, chosen around your current level.' })
    steps.push({ kind: 'text', body: `Remember: ${c.principle} For the full lesson, open “${lessonById(c.lesson)?.title ?? c.lesson}”. JARVIS will bring this concept back for review in a few days.` })
    return { id: `target:${concept}`, track: (lessonById(c.lesson)?.track ?? 'tactics') as Lesson['track'], title: `Targeted: ${c.label}`, level: 2, minutes: 12, prerequisites: [], concept, summary: `A short lesson built from your recent mistakes with ${c.label.toLowerCase()}.`, steps }
  }

  // ---------------------------------------------------------------- puzzles

  puzzleSets(): { id: string; label: string; count: number; attempts: number; solved: number }[] {
    const att = this.db.prepare("SELECT themes, solved FROM chess_puzzle_attempts WHERE solved IS NOT NULL AND mode = 'solve'").all() as { themes: string; solved: number }[]
    return PUZZLE_SETS.map((ps) => {
      const mine = att.filter((a) => !ps.themes.length || J<string[]>(a.themes, []).some((t) => ps.themes.includes(t)))
      return { id: ps.id, label: ps.label, count: allPuzzles().filter((p) => !ps.themes.length || p.themes.some((t) => ps.themes.includes(t))).length, attempts: mine.length, solved: mine.filter((a) => a.solved).length }
    })
  }

  /** Picks, validates and opens the next puzzle at the learner's level. */
  async puzzleNext(o: { set?: string; concept?: string; themes?: string[]; source?: 'puzzles' | 'lesson' | 'practice' | 'review' | 'daily'; context?: string; mode?: 'solve' | 'threat'; rating?: number } = {}): Promise<PuzzleView> {
    const themes = o.themes?.length ? o.themes : o.concept ? CONCEPT[o.concept]?.themes ?? [] : PUZZLE_SETS.find((x) => x.id === o.set)?.themes ?? []
    const skills = this.skillRows()
    const ws = skillWeights(themes.length ? themes : ['fork'])
    const main = (Object.entries(ws).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'tactics') as Skill
    const recent = this.recent(main, o.concept ?? null)
    const target = o.rating ?? targetDifficulty(skills[main], recent)
    const rating = typeof target === 'number' ? target : target.rating
    const why = typeof target === 'number' ? 'Chosen at the requested difficulty.' : target.reason
    const seen = new Set((this.db.prepare('SELECT puzzle_id FROM chess_puzzle_attempts ORDER BY id DESC LIMIT 400').all() as { puzzle_id: string }[]).map((r) => r.puzzle_id))
    let p: Puzzle | null = null
    let verified = 'lichess+rules'
    for (let tries = 0; tries < 4; tries++) {
      p = pickPuzzle({ themes, rating, exclude: seen }) ?? pickPuzzle({ themes, rating, exclude: new Set() })
      if (!p) throw new Error('No puzzle matches that selection.')
      if (!checkPuzzle(p)) {
        seen.add(p.id)
        continue
      }
      // With the engine connected, also confirm the first solution move before showing it.
      if (this.engine.ready) {
        try {
          const c = new Chess(p.fen)
          moveFromUci(c, p.moves[0])
          const a = await this.engine.analyse(c.fen(), { depth: 12, multipv: 2, priority: 0 })
          const ok = a.bestmove === p.moves[1] || (a.lines[0]?.score.mate !== undefined && a.lines[0].score.mate > 0) || (a.lines.find((l) => l.pv[0] === p!.moves[1]) && Math.abs(expected(a.lines[0].score) - expected(a.lines.find((l) => l.pv[0] === p!.moves[1])!.score)) < 0.05)
          if (!ok) {
            this.d.log(`chess: puzzle ${p.id} not confirmed by engine; skipped`)
            seen.add(p.id)
            continue
          }
          verified = 'lichess+rules+stockfish'
        } catch {
          /* engine busy or failed: legality-verified puzzle still shown */
        }
      }
      break
    }
    if (!p) throw new Error('No puzzle could be validated.')
    const chk = checkPuzzle(p)!
    const id = Number(this.db.prepare('INSERT INTO chess_puzzle_attempts (puzzle_id, source, context, mode, rating, themes, concepts, verified, started_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(p.id, o.source ?? 'puzzles', o.context ?? o.concept ?? o.set ?? null, o.mode ?? 'solve', p.rating, JSON.stringify(p.themes), JSON.stringify(conceptsOf(p)), verified, this.iso()).lastInsertRowid)
    const solverMoves = Math.ceil((p.moves.length - 1) / 2)
    const mateN = p.themes.find((t) => /^mateIn\d$/.test(t))
    const objective = o.mode === 'threat' ? `Predict the threat: what will ${sideName(chk.solverSide)} play?` : mateN ? `${sideName(chk.solverSide)} to move: mate in ${mateN.slice(6)}.` : p.themes.includes('defensiveMove') ? `${sideName(chk.solverSide)} to move: find the defence.` : p.themes.includes('equality') ? `${sideName(chk.solverSide)} to move: save the game.` : `${sideName(chk.solverSide)} to move: find the best move${solverMoves > 1 ? ` (a ${solverMoves}-move sequence)` : ''}.`
    this.touch('puzzle')
    return { attemptId: id, puzzleId: p.id, fen: p.fen, setup: p.moves[0], setupSan: chk.setupSan, side: chk.solverSide, rating: p.rating, themes: p.themes.filter((t) => THEME_LABEL[t]).map((t) => THEME_LABEL[t]), concepts: conceptsOf(p), objective, solverMoves: o.mode === 'threat' ? 1 : solverMoves, why, source: `Lichess puzzle ${p.id} (CC0), ${verified === 'lichess+rules+stockfish' ? 'rules- and Stockfish-checked' : 'rules-checked'}` }
  }

  private attempt(id: number): { id: number; puzzle_id: string; mode: 'solve' | 'threat'; moves: string; hints: number; solved: number | null; source: string; context: string | null; rating: number } {
    const a = this.db.prepare('SELECT * FROM chess_puzzle_attempts WHERE id = ?').get(id) as ReturnType<ChessService['attempt']> | undefined
    if (!a) throw new Error('That puzzle attempt does not exist.')
    return a
  }

  async puzzleMove(attemptId: number, uci: string): Promise<PuzzleStepResult> {
    const a = this.attempt(attemptId)
    if (a.solved !== null) throw new Error('This puzzle is already finished.')
    const p = puzzleById(a.puzzle_id)!
    const made = J<string[]>(a.moves, [])
    const k = made.length
    const expectedUci = p.moves[1 + 2 * k]
    const c = new Chess(p.fen)
    moveFromUci(c, p.moves[0])
    for (let i = 0; i < k; i++) {
      moveFromUci(c, made[i])
      moveFromUci(c, p.moves[2 + 2 * i])
    }
    const before = c.fen()
    if (!UCI_RE.test(uci)) throw new Error('Invalid move.')
    const m = moveFromUci(c, uci)
    if (!m) throw new Error('That move is not legal here.')
    const correct = uci === expectedUci || c.isCheckmate()
    if (!correct) return this.finishPuzzle(a, p, false, { uci, fen: before })
    made.push(uci)
    this.db.prepare('UPDATE chess_puzzle_attempts SET moves = ? WHERE id = ?').run(JSON.stringify(made), attemptId)
    const replyUci = p.moves[2 + 2 * k]
    if (a.mode === 'threat' || !replyUci || c.isCheckmate()) return this.finishPuzzle(a, p, true, null)
    const replySan = validateLine(c.fen(), [replyUci]).san[0] ?? null
    return { correct: true, reply: replyUci, replySan, done: false, solved: null }
  }

  puzzleHint(attemptId: number): { level: number; square: string; move?: string; text: string } {
    const a = this.attempt(attemptId)
    if (a.solved !== null) throw new Error('This puzzle is already finished.')
    const p = puzzleById(a.puzzle_id)!
    const k = J<string[]>(a.moves, []).length
    const next = p.moves[1 + 2 * k]
    const hints = a.hints + 1
    this.db.prepare('UPDATE chess_puzzle_attempts SET hints = ? WHERE id = ?').run(hints, attemptId)
    const c = new Chess(p.fen)
    moveFromUci(c, p.moves[0])
    const made = J<string[]>(a.moves, [])
    for (let i = 0; i < k; i++) (moveFromUci(c, made[i]), moveFromUci(c, p.moves[2 + 2 * i]))
    const piece = c.get(next.slice(0, 2) as never)
    const names: Record<string, string> = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' }
    const concepts = conceptsOf(p)
    if (hints === 1) return { level: 1, square: next.slice(0, 2), text: `Look at your ${names[piece?.type ?? 'p']} on ${next.slice(0, 2)}${concepts[0] ? ` — think ${CONCEPT[concepts[0]].label.toLowerCase()}` : ''}.` }
    const san = validateLine(c.fen(), [next]).san[0]
    return { level: 2, square: next.slice(0, 2), move: next, text: `The move is ${san}. (Shown moves count as not solved, but you can play it to see the rest.)` }
  }

  async puzzleGiveUp(attemptId: number): Promise<PuzzleStepResult> {
    const a = this.attempt(attemptId)
    if (a.solved !== null) throw new Error('This puzzle is already finished.')
    return this.finishPuzzle(a, puzzleById(a.puzzle_id)!, false, null)
  }

  private async finishPuzzle(a: ReturnType<ChessService['attempt']>, p: Puzzle, solved: boolean, wrong: { uci: string; fen: string } | null): Promise<PuzzleStepResult> {
    const hints = this.attempt(a.id).hints
    const ok = solved && hints < 2
    this.db.prepare('UPDATE chess_puzzle_attempts SET solved = ?, finished_at = ? WHERE id = ?').run(ok ? 1 : 0, this.iso(), a.id)
    const score = !ok ? 0 : hints === 1 ? 0.6 : 1
    const weights = a.mode === 'threat' ? { defence: 1, tactics: 0.3 } : skillWeights(p.themes)
    const ratingChange = this.rate(weights, p.rating, 75, score, a.source, p.id)
    for (const c of conceptsOf(p)) this.recordConcept(c, ok)
    this.activity('puzzle', p.id, { solved: ok, hints, rating: p.rating, source: a.source })
    const chk = checkPuzzle(p)!
    const solution = { uci: a.mode === 'threat' ? [p.moves[1]] : p.moves.slice(1), san: a.mode === 'threat' ? [chk.san[1]] : chk.san.slice(1) }
    const feedback = await this.feedback(p, ok, wrong, a.mode)
    if (ratingChange.some((r) => Math.abs(r.after - r.before) > 0)) {
      void this.syncProfileMemoryThrottled()
      this.syncGoalMetricsThrottled()
    }
    this.changed()
    return { correct: ok, reply: null, replySan: null, done: true, solved: ok, solution, feedback, ratingChange }
  }

  private lastGoalSync = 0
  private syncGoalMetricsThrottled(): void {
    if (Date.now() - this.lastGoalSync < 60_000) return
    this.lastGoalSync = Date.now()
    try {
      this.syncGoalMetrics()
    } catch (e) {
      this.d.log('chess goal sync failed', e)
    }
  }
  private lastProfileSync = 0
  private syncProfileMemoryThrottled(): Promise<void> {
    if (Date.now() - this.lastProfileSync < 6 * 3600_000) return Promise.resolve()
    this.lastProfileSync = Date.now()
    return this.syncProfileMemory()
  }

  /** The five-part feedback after an attempt: solution, why it works, what your move did, the
   *  principle, and another position for the same concept. Facts come from the board and Stockfish. */
  private async feedback(p: Puzzle, ok: boolean, wrong: { uci: string; fen: string } | null, mode: 'solve' | 'threat'): Promise<ExerciseFeedback> {
    const chk = checkPuzzle(p)!
    const c = new Chess(p.fen)
    moveFromUci(c, p.moves[0])
    const start = c.fen()
    const line = mode === 'threat' ? [p.moves[1]] : p.moves.slice(1)
    const motifs = motifsOfLine(start, line, line.length)
    const main = mainMotif(motifs)
    const concept = conceptsOf(p)[0] ?? (main ? conceptsOfMotifs([main])[0] : null) ?? null
    const def = concept ? CONCEPT[concept] : null
    const why: string[] = []
    if (main) why.push(`The key idea is a ${MOTIF_LABEL[main]}${motifs.length > 1 ? `, with ${motifs.filter((m) => m !== main && m !== 'check').map((m) => MOTIF_LABEL[m]).slice(0, 2).join(' and ') || 'forcing play'}` : ''}.`)
    const themesTxt = p.themes.map((t) => THEME_LABEL[t]).filter(Boolean)
    if (themesTxt.length) why.push(`Lichess tags this position: ${themesTxt.join(', ')}.`)
    let engine: ExerciseFeedback['engine'] = null
    let yourMove: string | null = null
    let source: ExerciseFeedback['source'] = 'board'
    if (wrong) {
      const wc = new Chess(wrong.fen)
      const wm = moveFromUci(wc, wrong.uci)!
      const yourMotifs = motifsOfMove(wrong.fen, wrong.uci)
      yourMove = `${wm.san}${yourMotifs.length ? ` (${yourMotifs.map((m) => MOTIF_LABEL[m]).slice(0, 2).join(', ')})` : ''} was not the solution.`
      if (this.engine.ready) {
        try {
          const before = await this.engine.analyse(wrong.fen, { depth: 14, multipv: 1, priority: 0 })
          const after = await this.engine.analyse(wc.fen(), { depth: 14, multipv: 1, priority: 0 })
          const bestScore = before.lines[0]?.score ?? null
          const yourScore = after.lines[0] ? negate(after.lines[0].score) : null
          engine = { bestSan: before.bestSan, score: bestScore ? fmtScore(bestScore, 'w', before.turn) : null, yourScore: yourScore ? fmtScore(yourScore, 'w', before.turn) : null }
          if (after.bestSan) yourMove += ` Stockfish’s answer to it is ${after.bestSan}${after.lines[0]?.san.length ? ` (${after.lines[0].san.slice(0, 4).join(' ')})` : ''}; ${yourScore ? describeEval(yourScore, before.turn).toLowerCase() : ''} instead of ${bestScore ? describeEval(bestScore, before.turn).toLowerCase() : 'the solution’s result'}.`
          source = 'engine'
        } catch {
          /* engine unavailable */
        }
      } else {
        const refute = miniSearch(wc.fen(), 2, { nodeLimit: 20000 })
        if (refute.san) yourMove += ` A quick board check (not Stockfish) suggests the reply ${refute.san}.`
      }
    } else if (!ok) yourMove = 'You asked for the solution.'
    else yourMove = 'You found it.'
    return {
      correct: ok,
      solution: mode === 'threat' ? [chk.san[1]] : chk.san.slice(1),
      why: why.join(' ') || 'The solution is the only line that keeps the advantage.',
      yourMove,
      principle: def?.principle ?? null,
      next: concept ? { kind: 'puzzle', concept, label: `Another ${def?.label.toLowerCase() ?? 'similar'} puzzle` } : null,
      engine,
      source
    }
  }

  // ---------------------------------------------------------------- AI-guided practice

  practiceKinds(): PracticeKind[] {
    return [
      { id: 'best_move', label: 'Find the best move', description: 'Positions from your own analysed games where you went wrong (or from the puzzle bank).', needsEngine: false },
      { id: 'tactic', label: 'Find the combination', description: 'A tactical shot at your level.', needsEngine: false },
      { id: 'threat', label: 'Spot the threat', description: 'Predict what your opponent wants to play.', needsEngine: false },
      { id: 'mate', label: 'Find checkmate', description: 'Forced mates in one to three moves.', needsEngine: false },
      { id: 'evaluate', label: 'Evaluate the position', description: 'Who is better? Judged against Stockfish.', needsEngine: true },
      { id: 'plan', label: 'Explain the plan', description: 'Describe a plan in words; the tutor reviews it (AI, with engine facts when available).', needsEngine: false },
      { id: 'defence', label: 'Find the defence', description: 'Only one move holds.', needsEngine: false }
    ]
  }

  async practiceNext(kind: PracticeKind['id']): Promise<PracticeExercise> {
    const at = this.iso()
    const insert = (x: Omit<PracticeExercise, 'id'> & { solution: unknown }) => {
      const id = Number(this.db.prepare('INSERT INTO chess_practice (kind, fen, setup, side, prompt, options, solution, source, verified, concept, rating, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(x.kind, x.fen, x.setup, x.side, x.prompt, x.options ? JSON.stringify(x.options) : null, JSON.stringify(x.solution), x.source, x.verified, x.concept, x.rating, at).lastInsertRowid)
      this.touch('practice')
      const { solution: _s, ...view } = x
      void _s
      return { id, ...view }
    }
    const fromPuzzle = async (themes: string[], mode: 'solve' | 'threat', prompt: (side: string) => string) => {
      const skill: Skill = mode === 'threat' ? 'defence' : ((Object.entries(skillWeights(themes)).sort((a, b) => b[1] - a[1])[0]?.[0] as Skill) ?? 'tactics')
      const tgt = targetDifficulty(this.skillRows()[skill], this.recent(skill, null))
      const seen = new Set((this.db.prepare('SELECT puzzle_id FROM chess_puzzle_attempts ORDER BY id DESC LIMIT 300').all() as { puzzle_id: string }[]).map((r) => r.puzzle_id))
      const p = pickPuzzle({ themes, rating: tgt.rating, exclude: seen })
      if (!p) throw new Error('No exercise available.')
      const chk = checkPuzzle(p)!
      const side = mode === 'threat' ? (chk.solverSide === 'w' ? 'b' : 'w') : chk.solverSide
      return insert({ kind, fen: p.fen, setup: p.moves[0], side, prompt: prompt(sideName(chk.solverSide)), options: null, solution: { uci: p.moves[1], line: p.moves.slice(1), puzzle: p.id, mode }, source: `Lichess puzzle ${p.id} (CC0)`, verified: 'lichess+rules', concept: conceptsOf(p)[0] ?? null, rating: p.rating })
    }
    switch (kind) {
      case 'tactic':
        return fromPuzzle(['fork', 'pin', 'skewer', 'discoveredAttack', 'deflection', 'attraction', 'capturingDefender', 'intermezzo', 'sacrifice'], 'solve', (s) => `${s} to move. Find the tactical combination — just the first move.`)
      case 'mate':
        return fromPuzzle(['mateIn1', 'mateIn2', 'mateIn3', 'backRankMate', 'smotheredMate'], 'solve', (s) => `${s} to move. Find the first move of the forced mate.`)
      case 'defence':
        return fromPuzzle(['defensiveMove'], 'solve', (s) => `${s} to move. Only one move holds — find the defence.`)
      case 'threat':
        return fromPuzzle(['fork', 'mateIn1', 'mateIn2', 'hangingPiece', 'discoveredAttack', 'skewer', 'backRankMate'], 'threat', (s) => `Your opponent (${s}) is to move. What are they threatening? Play their move.`)
      case 'best_move': {
        const own = (this.db.prepare("SELECT a.moves, g.user_color FROM chess_analyses a JOIN chess_games g ON g.id = a.game_id WHERE a.status = 'done' ORDER BY a.id DESC LIMIT 15").all() as { moves: string; user_color: string | null }[])
          .flatMap((r) => J<MoveAnalysis[]>(r.moves, []).filter((m) => (!r.user_color || m.mover === r.user_color) && ['mistake', 'blunder'].includes(m.quality) && m.bestUci))
        const used = new Set((this.db.prepare("SELECT fen FROM chess_practice WHERE kind = 'best_move'").all() as { fen: string }[]).map((r) => r.fen))
        const m = own.find((x) => !used.has(x.fenBefore))
        if (m) return insert({ kind, fen: m.fenBefore, setup: null, side: m.mover, prompt: `From your own game: ${sideName(m.mover)} to move. You played ${m.san} here — find something better.`, options: null, solution: { uci: m.bestUci, best: m.best, engine: true }, source: 'Your analysed game (Stockfish)', verified: 'engine', concept: conceptsOfMotifs([m.missed as never])[0] ?? null, rating: null })
        return fromPuzzle(['crushing', 'advantage', 'fork', 'hangingPiece'], 'solve', (s) => `${s} to move. Find the best move.`)
      }
      case 'evaluate': {
        if (!this.engine.ready) throw new Error('Evaluation exercises need Stockfish to judge the answer. Connect it in Engine Settings.')
        for (let i = 0; i < 6; i++) {
          const p = pickPuzzle({ themes: [], rating: 1200 + Math.random() * 800, exclude: new Set() })!
          const fen = p.fen
          const a = await this.engine.analyse(fen, { depth: 16, multipv: 1, priority: 0 })
          const sc = a.lines[0]?.score
          if (!sc || sc.mate !== undefined) continue
          const white = a.turn === 'w' ? sc.cp! : -sc.cp!
          if (Math.abs(white) > 50 && Math.abs(white) < 150) continue // ambiguous: skip
          const ans = white >= 150 ? 0 : white <= -150 ? 2 : 1
          return insert({ kind, fen, setup: null, side: a.turn, prompt: `${sideName(a.turn)} to move. Who stands better?`, options: ['White is better', 'Roughly equal', 'Black is better'], solution: { answer: ans, cp: white, depth: a.depth, best: a.bestSan, line: a.lines[0].san.slice(0, 6) }, source: 'Position from the puzzle bank, evaluated by Stockfish', verified: 'engine', concept: null, rating: null })
        }
        throw new Error('Could not find a clear-cut position to evaluate; try again.')
      }
      case 'plan': {
        const lessonsWithSetups = ALL_LESSONS.flatMap((l) => l.steps).filter((x): x is LessonStep & { kind: 'position' } => x.kind === 'position' && !!x.setup && x.setup.length > 8)
        const ends = OPENINGS.map((o) => ({ setup: o.moves, body: `${o.name}. Typical plans — White: ${o.plans.w.join(' ')} Black: ${o.plans.b.join(' ')}` }))
        const pool = [...lessonsWithSetups.map((x) => ({ setup: x.setup!, body: x.body })), ...ends]
        const pick = pool[Math.floor(Math.random() * pool.length)]
        const fen = replay(pick.setup).fen()
        const side = new Chess(fen).turn()
        return insert({ kind, fen, setup: null, side, prompt: `${sideName(side)} to move. In a few sentences: what is the plan for ${sideName(side)} here, and why?`, options: null, solution: { reference: pick.body }, source: 'Position from a lesson or opening course', verified: 'rules', concept: null, rating: null })
      }
    }
    throw new Error('Unknown exercise type.')
  }

  async practiceAnswer(id: number, a: { uci?: string; option?: number; text?: string }): Promise<PracticeResult> {
    const r = this.db.prepare('SELECT * FROM chess_practice WHERE id = ?').get(id) as { id: number; kind: PracticeKind['id']; fen: string; setup: string | null; side: string; solution: string; concept: string | null; rating: number | null; answered_at: string | null; prompt: string } | undefined
    if (!r) throw new Error('That exercise does not exist.')
    if (r.answered_at) throw new Error('That exercise was already answered.')
    const sol = J<Record<string, unknown>>(r.solution, {})
    const c = new Chess(r.fen)
    if (r.setup) moveFromUci(c, r.setup)
    const pos = c.fen()
    let correct = false
    let fb: ExerciseFeedback
    if (r.kind === 'evaluate') {
      const ans = Number(sol.answer)
      correct = a.option === ans
      const opts = ['White is better', 'Roughly equal', 'Black is better']
      fb = { correct, solution: [opts[ans]], why: `Stockfish (depth ${sol.depth}) gives ${(Number(sol.cp) / 100 > 0 ? '+' : '') + (Number(sol.cp) / 100).toFixed(1)} from White’s side; best line ${(sol.line as string[]).join(' ')}.`, yourMove: a.option !== undefined ? `You answered “${opts[a.option] ?? '?'}”.` : null, principle: 'Count material first, then compare king safety, piece activity and pawn structure. A lead in development matters most when the position is open.', next: null, engine: { bestSan: String(sol.best ?? ''), score: `${(Number(sol.cp) / 100).toFixed(1)}`, yourScore: null }, source: 'engine' }
    } else if (r.kind === 'plan') {
      const text = s(a.text, 2000)
      if (text.length < 10) throw new Error('Describe your plan in a sentence or two.')
      fb = await this.reviewPlan(pos, text, String(sol.reference ?? ''))
      correct = fb.correct
    } else {
      if (!a.uci || !UCI_RE.test(a.uci)) throw new Error('Play a move on the board.')
      const t = new Chess(pos)
      const m = moveFromUci(t, a.uci)
      if (!m) throw new Error('That move is not legal here.')
      if (sol.puzzle) {
        const p = puzzleById(String(sol.puzzle))!
        correct = a.uci === sol.uci || t.isCheckmate()
        // Mates: any move that keeps a forced mate also counts when the engine confirms it.
        if (!correct && this.engine.ready && p.themes.some((x) => x.startsWith('mateIn'))) {
          try {
            const an = await this.engine.analyse(t.fen(), { depth: 14, multipv: 1, priority: 0 })
            correct = an.lines[0]?.score.mate !== undefined && an.lines[0].score.mate < 0
          } catch {
            /* ignore */
          }
        }
        fb = await this.feedback(p, correct, correct ? null : { uci: a.uci, fen: pos }, String(sol.mode) === 'threat' ? 'threat' : 'solve')
        for (const cc of conceptsOf(p)) this.recordConcept(cc, correct)
        this.rate(String(sol.mode) === 'threat' ? { defence: 1 } : skillWeights(p.themes), p.rating, 75, correct ? 1 : 0, 'practice', p.id)
      } else {
        // Own-game position: judged by Stockfish (accept moves within 5% expected score of the best).
        correct = a.uci === sol.uci
        let yourScore: string | null = null
        let line: string[] = []
        if (!correct && this.engine.ready) {
          try {
            const an = await this.engine.analyse(t.fen(), { depth: 16, multipv: 1, priority: 0 })
            const mine = an.lines[0] ? negate(an.lines[0].score) : null
            if (mine) {
              correct = expected(sol.best as never) - expected(mine) < 0.05
              yourScore = fmtScore(mine, 'w', r.side as 'w' | 'b')
              line = an.lines[0].san.slice(0, 4)
            }
          } catch {
            /* ignore */
          }
        }
        const bestSan = validateLine(pos, [String(sol.uci)]).san[0]
        const motifs = motifsOfLine(pos, [String(sol.uci)], 1)
        fb = { correct, solution: [bestSan], why: `Stockfish’s choice was ${bestSan}${motifs.length ? `, a ${MOTIF_LABEL[mainMotif(motifs)!]}` : ''}.`, yourMove: `You played ${m.san}${yourScore ? ` (${yourScore} after Stockfish’s reply ${line.join(' ')})` : ''}.`, principle: r.concept ? CONCEPT[r.concept]?.principle ?? null : null, next: r.concept ? { kind: 'puzzle', concept: r.concept, label: `Puzzles: ${CONCEPT[r.concept]?.label}` } : null, engine: { bestSan, score: fmtScore(sol.best as never, 'w', r.side as 'w' | 'b'), yourScore }, source: 'engine' }
        if (r.concept) this.recordConcept(r.concept, correct)
      }
    }
    this.db.prepare('UPDATE chess_practice SET answered_at = ?, correct = ?, answer = ?, feedback = ? WHERE id = ?').run(this.iso(), correct ? 1 : 0, JSON.stringify(a), JSON.stringify(fb), id)
    this.activity('practice', String(id), { kind: r.kind, correct })
    this.changed()
    return { correct, feedback: fb }
  }

  private async reviewPlan(fen: string, text: string, reference: string): Promise<ExerciseFeedback> {
    let engine: PositionAnalysis | null = null
    if (this.engine.ready) engine = await this.engine.analyse(fen, { depth: 16, multipv: 2, priority: 0 }).catch(() => null)
    const facts = factsText({ ...boardFacts(fen, [], null), engine, engineNote: engine ? null : 'Stockfish not connected', threat: boardThreat(fen) })
    if (!this.d.complete) return { correct: false, solution: [reference], why: 'No AI provider is configured, so your plan cannot be reviewed automatically. Compare it with the reference plan above.', yourMove: null, principle: 'A plan comes from the pawn structure, the weaknesses and your worst piece.', next: null, engine: engine ? { bestSan: engine.bestSan, score: engine.lines[0] ? fmtScore(engine.lines[0].score, 'w', engine.turn) : null, yourScore: null } : null, source: 'board' }
    try {
      const raw = await this.d.complete({
        system: 'You review a chess learner’s plan. Use only the facts given for evaluations (ENGINE FACTS are Stockfish). Be fair and specific. Reply with JSON only: {"verdict": "good"|"partly"|"off", "solution": "the plan in 1-2 sentences", "why": "why it works", "yourMove": "what the learner’s plan gets right or misses", "principle": "one principle to remember"}',
        prompt: `POSITION FACTS:\n${facts}\n\nReference notes (authored): ${reference}\n\nLearner’s plan: ${text}`,
        maxTokens: 700
      })
      const j = J<Record<string, string>>(raw.match(/\{[\s\S]*\}/)?.[0], {})
      return { correct: j.verdict === 'good', solution: [s(j.solution, 600) || reference], why: s(j.why, 1200), yourMove: s(j.yourMove, 1200) || null, principle: s(j.principle, 400) || null, next: null, engine: engine ? { bestSan: engine.bestSan, score: engine.lines[0] ? fmtScore(engine.lines[0].score, 'w', engine.turn) : null, yourScore: null } : null, source: 'ai' }
    } catch (e) {
      return { correct: false, solution: [reference], why: `The AI review is unavailable (${e instanceof Error ? e.message : 'error'}). Compare your plan with the reference.`, yourMove: null, principle: null, next: null, engine: null, source: 'board' }
    }
  }

  // ---------------------------------------------------------------- engine (for play and analysis)

  engineStrengths() {
    return STRENGTHS
  }
  /** The engine's move for a practice game; without Stockfish, the clearly labelled built-in opponent. */
  async engineMove(fen: string, strength: string, allowFallback = true): Promise<{ uci: string; san: string; by: 'stockfish' | 'builtin'; strength: string }> {
    const v = validateFen(fen)
    if (!v.ok) throw new Error(v.error)
    if (this.engine.ready) {
      const r = await this.engine.playMove(v.fen, strength)
      this.touch('game')
      return { uci: r.uci, san: r.san, by: 'stockfish', strength: r.strength.label }
    }
    if (!allowFallback) throw new EngineError('Stockfish is not connected.', 'disconnected')
    const r = miniSearch(v.fen, 2, { nodeLimit: 40000, random: strength === 'novice' ? 150 : 40 })
    if (!r.best || !r.san) throw new Error('No legal move.')
    this.touch('game')
    return { uci: r.best, san: r.san, by: 'builtin', strength: 'Built-in basic opponent (not Stockfish)' }
  }
  async analysePosition(fen: string, o: { depth?: number; multipv?: number; movetimeMs?: number } = {}): Promise<PositionAnalysis> {
    const v = validateFen(fen)
    if (!v.ok) throw new Error(v.error)
    const r = await this.engine.analyse(v.fen, { depth: o.depth, multipv: o.multipv, movetimeMs: o.movetimeMs, priority: 0 })
    this.touch('engine')
    return r
  }
  async hint(fen: string): Promise<{ from: string; to: string; san: string; level: 'engine' }> {
    const a = await this.analysePosition(fen, { depth: 14, multipv: 1 })
    if (!a.bestmove || !a.bestSan) throw new Error('No hint available.')
    return { from: a.bestmove.slice(0, 2), to: a.bestmove.slice(2, 4), san: a.bestSan, level: 'engine' }
  }

  // ---------------------------------------------------------------- games

  saveGame(g: { san: string[]; startFen?: string; source?: 'jarvis' | 'import' | 'practice'; white?: string; black?: string; userColor?: 'w' | 'b' | null; strength?: string | null; result?: string; undos?: number; hints?: number; headers?: Record<string, string>; date?: string }): GameSummary {
    const startFen = g.startFen ? validateFen(g.startFen) : { ok: true as const, fen: START_FEN }
    if (!startFen.ok) throw new Error(startFen.error)
    const r = validateLine(startFen.fen, (g.san ?? []).map(String).slice(0, 1200))
    if (!r.valid) throw new Error(`Move ${(r.badAt ?? 0) + 1} (${g.san[r.badAt ?? 0]}) is illegal — the game was not saved.`)
    const c = new Chess(startFen.fen)
    for (const m of r.san) c.move(m)
    const st = statusOf(c)
    const result = st.over ? st.result : ['1-0', '0-1', '1/2-1/2', '*'].includes(String(g.result)) ? String(g.result) : '*'
    const op = identifyOpening(r.san, startFen.fen)
    const date = g.date && /^\d{4}[.-]\d{2}[.-]\d{2}$/.test(g.date) ? g.date.replace(/\./g, '-') : this.today()
    const strength = g.strength ? STRENGTHS.find((x) => x.id === g.strength)?.label ?? s(g.strength, 60) : null
    const white = s(g.white, 80) || (g.userColor === 'w' ? 'You' : strength ? `Stockfish (${strength})` : 'White')
    const black = s(g.black, 80) || (g.userColor === 'b' ? 'You' : strength ? `Stockfish (${strength})` : 'Black')
    const headers = { Event: g.source === 'import' ? g.headers?.Event ?? 'Imported game' : 'JARVIS Chess Academy', Date: date.replace(/-/g, '.'), White: white, Black: black, Result: result, ...(op ? { ECO: op.eco, Opening: op.name } : {}), ...Object.fromEntries(Object.entries(g.headers ?? {}).map(([k, v]) => [s(k, 40), s(v, 200)]).filter(([k, v]) => /^[A-Za-z]\w*$/.test(k) && v)) }
    headers.Result = result
    const pgn = toPgn({ san: r.san, startFen: startFen.fen, headers })
    const id = Number(
      this.db
        .prepare('INSERT INTO chess_games (source, white, black, result, user_color, date, start_fen, pgn, headers, eco, opening, strength, plies, undos, hints, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(g.source ?? 'jarvis', white, black, result, g.userColor ?? null, date, startFen.fen, pgn, JSON.stringify(headers), op?.eco ?? null, op?.name ?? null, strength, r.san.length, Math.max(0, Math.round(g.undos ?? 0)), Math.max(0, Math.round(g.hints ?? 0)), this.iso()).lastInsertRowid
    )
    const ins = this.db.prepare('INSERT INTO chess_game_moves (game_id, ply, san, uci, fen_after) VALUES (?, ?, ?, ?, ?)')
    this.db.transaction(() => r.san.forEach((m, i) => ins.run(id, i, m, r.uci[i], r.fens[i])))()
    this.activity('game', String(id), { source: g.source ?? 'jarvis', result, userColor: g.userColor ?? null })
    this.changed()
    return this.games().find((x) => x.id === id)!
  }

  importPgn(text: string, o: { userName?: string; userColor?: 'w' | 'b' | null } = {}): { imported: GameSummary[]; errors: string[] } {
    const parts = splitPgn(String(text ?? ''))
    if (!parts.length) throw new Error('No games found in that PGN.')
    const imported: GameSummary[] = []
    const errors: string[] = []
    for (const [i, part] of parts.entries()) {
      try {
        const g = parsePgn(part)
        const name = s(o.userName, 80).toLowerCase()
        const userColor = name && g.headers.White?.toLowerCase() === name ? 'w' : name && g.headers.Black?.toLowerCase() === name ? 'b' : (o.userColor ?? null)
        imported.push(this.saveGame({ san: g.san, startFen: g.startFen, source: 'import', white: g.headers.White, black: g.headers.Black, result: g.result, userColor, headers: g.headers, date: g.headers.Date && !g.headers.Date.includes('?') ? g.headers.Date : undefined }))
      } catch (e) {
        errors.push(`Game ${i + 1}: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    return { imported, errors }
  }

  games(): GameSummary[] {
    const rows = this.db.prepare('SELECT g.*, a.status AS astatus, a.report AS areport FROM chess_games g LEFT JOIN chess_analyses a ON a.game_id = g.id ORDER BY g.id DESC LIMIT 500').all() as Record<string, unknown>[]
    return rows.map((r) => this.summaryOf(r))
  }
  private summaryOf(r: Record<string, unknown>): GameSummary {
    const report = J<GameReport | null>(r.areport as string, null)
    return { id: r.id as number, source: r.source as GameSummary['source'], white: r.white as string, black: r.black as string, result: r.result as string, userColor: (r.user_color as 'w' | 'b' | null) ?? null, date: r.date as string, opening: (r.opening as string) ?? null, eco: (r.eco as string) ?? null, plies: r.plies as number, strength: (r.strength as string) ?? null, analysed: (r.astatus as GameSummary['analysed']) ?? 'none', accuracy: report?.accuracy ?? null, createdAt: r.created_at as string }
  }
  game(id: number): GameDetail {
    const r = this.db.prepare('SELECT g.*, a.status AS astatus, a.report AS areport FROM chess_games g LEFT JOIN chess_analyses a ON a.game_id = g.id WHERE g.id = ?').get(id) as Record<string, unknown> | undefined
    if (!r) throw new Error('That game no longer exists.')
    const moves = this.db.prepare('SELECT san, uci, fen_after FROM chess_game_moves WHERE game_id = ? ORDER BY ply').all(id) as { san: string; uci: string; fen_after: string }[]
    return { ...this.summaryOf(r), pgn: r.pgn as string, startFen: r.start_fen as string, san: moves.map((m) => m.san), uci: moves.map((m) => m.uci), fens: moves.map((m) => m.fen_after), headers: J(r.headers as string, {}), analysis: this.analysisOf(id) }
  }
  private analysisOf(gameId: number): GameAnalysis | null {
    const a = this.db.prepare('SELECT * FROM chess_analyses WHERE game_id = ?').get(gameId) as { status: GameAnalysis['status']; progress: number; depth: number; engine: string | null; moves: string; report: string | null; error: string | null } | undefined
    if (!a) return null
    return { status: a.status, progress: a.progress, depth: a.depth, engine: a.engine, moves: J(a.moves, []), report: J(a.report, null), error: a.error, method: METHOD }
  }
  deleteGame(id: number): void {
    this.analysing.get(id)?.abort()
    this.db.prepare('DELETE FROM chess_games WHERE id = ?').run(id)
    this.changed()
  }
  setGameColor(id: number, color: 'w' | 'b' | null): GameSummary {
    this.db.prepare('UPDATE chess_games SET user_color = ? WHERE id = ?').run(color === 'w' || color === 'b' ? color : null, id)
    this.changed()
    return this.games().find((g) => g.id === id)!
  }

  /** Starts (or restarts) engine analysis of a game in the background. */
  analyseGame(id: number, depth = 14): GameAnalysis {
    if (!this.engine.ready) throw new EngineError('Game analysis needs Stockfish. Connect it in Engine Settings — your game is saved and can be analysed later.', 'disconnected')
    const g = this.game(id)
    if (this.analysing.has(id)) return g.analysis!
    const D = Math.max(8, Math.min(24, Math.round(depth)))
    this.db.prepare("INSERT INTO chess_analyses (game_id, status, depth, engine, progress, moves, created_at) VALUES (?, 'running', ?, ?, 0, '[]', ?) ON CONFLICT(game_id) DO UPDATE SET status = 'running', depth = excluded.depth, engine = excluded.engine, progress = 0, moves = '[]', report = NULL, error = NULL, created_at = excluded.created_at, finished_at = NULL").run(id, D, this.engine.status().name, this.iso())
    const ac = new AbortController()
    this.analysing.set(id, ac)
    const book = bookPlies(g.san, g.startFen)
    let lastEmit = 0
    void analyseMoves({
      startFen: g.startFen,
      san: g.san,
      uci: g.uci,
      fens: g.fens,
      bookPlies: book,
      depth: D,
      signal: ac.signal,
      analyse: (fen) => this.engine.analyse(fen, { depth: D, multipv: 2, priority: 5, signal: ac.signal }),
      onProgress: (done, total) => {
        this.db.prepare('UPDATE chess_analyses SET progress = ? WHERE game_id = ?').run(done / total, id)
        if (Date.now() - lastEmit > 700) {
          lastEmit = Date.now()
          this.changed()
        }
      }
    })
      .then((moves) => {
        const op = identifyOpening(g.san, g.startFen)
        const report = buildReport(moves, { startFen: g.startFen, userColor: g.userColor, opening: op, bookPlies: book })
        this.db.prepare("UPDATE chess_analyses SET status = 'done', progress = 1, moves = ?, report = ?, finished_at = ? WHERE game_id = ?").run(JSON.stringify(moves), JSON.stringify(report), this.iso(), id)
        // The user's errors feed weakness tracking (only when we know which side was the user).
        if (g.userColor)
          for (const m of moves.filter((x) => x.mover === g.userColor)) {
            const bad = ['mistake', 'blunder'].includes(m.quality)
            const cs = new Set([...conceptsOfMotifs([m.concept as never]), ...conceptsOfMotifs([m.missed as never])])
            for (const c of cs) this.recordConcept(c, !bad)
          }
        this.activity('analysis', String(id), { accuracy: report.accuracy })
      })
      .catch((e) => {
        this.db.prepare("UPDATE chess_analyses SET status = 'failed', error = ?, finished_at = ? WHERE game_id = ?").run(e instanceof Error ? e.message : String(e), this.iso(), id)
        this.d.log('chess analysis failed', e)
      })
      .finally(() => {
        this.analysing.delete(id)
        this.changed()
      })
    return this.analysisOf(id)!
  }
  cancelAnalysis(id: number): void {
    this.analysing.get(id)?.abort()
  }

  // ---------------------------------------------------------------- openings and repertoire

  openingCourses() {
    return OPENINGS.map((o) => ({ ...o, study: this.progressRow(`opening:${o.id}`), inRepertoire: this.repertoire().some((r) => r.courseId === o.id) }))
  }
  explorer(fen: string) {
    const v = validateFen(fen)
    if (!v.ok) throw new Error(v.error)
    return explorer(v.fen)
  }
  searchOpenings(q: string) {
    return searchOpenings(s(q, 80))
  }
  /** Opening study: viewing the course and answering its plan questions builds familiarity. */
  openingStudy(courseId: string, part: 'moves' | 'plans' | 'traps' | 'quiz', correct?: boolean): LessonProgressView {
    const o = OPENING[courseId]
    if (!o) throw new Error('Unknown opening course.')
    const id = `opening:${courseId}`
    const at = this.iso()
    this.db.prepare("INSERT INTO chess_lesson_progress (lesson_id, status, step, attempts, started_at, updated_at) VALUES (?, 'in_progress', 0, 1, ?, ?) ON CONFLICT(lesson_id) DO NOTHING").run(id, at, at)
    const a = this.answers(id)
    a[part] = { correct: part === 'quiz' ? !!correct : true }
    const parts = ['moves', 'plans', 'traps', 'quiz'].filter((p) => p in a)
    const quizOk = a.quiz?.correct ? 1 : 0
    const familiarity = Math.min(1, ((parts.length - ('quiz' in a ? 1 : 0)) / 3) * 0.6 + quizOk * 0.4)
    const done = parts.length === 4
    this.db.prepare(`UPDATE chess_lesson_progress SET answers = ?, score = ?, status = ?, completed_at = ${done ? '?' : 'completed_at'}, updated_at = ? WHERE lesson_id = ?`).run(...([JSON.stringify(a), familiarity, done ? 'completed' : 'in_progress', ...(done ? [at] : []), at, id] as unknown[]))
    if (part === 'quiz') this.rate({ openings: 0.5 }, 900 + o.level * 150, 200, correct ? 1 : 0, 'opening', courseId)
    this.activity('opening', courseId, { part, correct: correct ?? null })
    this.changed()
    return this.progressRow(id)
  }
  /** A plan question for an opening course (options from this course and two others). */
  openingQuiz(courseId: string): { question: string; options: string[] } {
    const o = OPENING[courseId]
    if (!o) throw new Error('Unknown opening course.')
    const others = OPENINGS.filter((x) => x.id !== courseId && x.side === o.side).slice(0, 2)
    const opts = [o, ...others].map((x) => x.plans[o.side][0])
    const order = this.quizOrder(courseId, opts.length)
    return { question: `Which is a typical plan for ${o.side === 'w' ? 'White' : 'Black'} in the ${o.name}?`, options: order.map((i) => opts[i]) }
  }
  openingQuizAnswer(courseId: string, option: number): { correct: boolean; answer: number; explain: string } {
    const o = OPENING[courseId]
    if (!o) throw new Error('Unknown opening course.')
    const order = this.quizOrder(courseId, 3)
    const answer = order.indexOf(0)
    const correct = option === answer
    this.openingStudy(courseId, 'quiz', correct)
    return { correct, answer, explain: `${o.name}: ${o.plans[o.side].join(' ')}` }
  }
  private quizOrder(seed: string, n: number): number[] {
    let h = 0
    for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0
    const idx = Array.from({ length: n }, (_, i) => i)
    for (let i = n - 1; i > 0; i--) {
      h = (h * 1103515245 + 12345) >>> 0
      const j = h % (i + 1)
      ;[idx[i], idx[j]] = [idx[j], idx[i]]
    }
    return idx
  }

  repertoire(): RepertoireLine[] {
    const rows = this.db.prepare('SELECT * FROM chess_repertoire ORDER BY color, name').all() as Record<string, unknown>[]
    return rows.map((r) => {
      const study = r.course_id ? this.progressRow(`opening:${r.course_id}`) : null
      return { id: r.id as number, color: r.color as 'w' | 'b', name: r.name as string, eco: (r.eco as string) ?? null, moves: J(r.moves as string, []), notes: r.notes as string, courseId: (r.course_id as string) ?? null, drills: r.drills as number, correct: r.correct as number, memorization: (r.memorization as number) ?? null, familiarity: study?.score ?? null, lastDrilled: (r.last_drilled as string) ?? null, nextDue: (r.next_due as string) ?? null, createdAt: r.created_at as string }
    })
  }
  saveRepertoire(x: { id?: number; color: 'w' | 'b'; name: string; moves: string[]; notes?: string; courseId?: string | null }): RepertoireLine {
    if (x.color !== 'w' && x.color !== 'b') throw new Error('Choose White or Black.')
    const r = validateLine(START_FEN, (x.moves ?? []).map(String).slice(0, 60))
    if (!r.valid || !r.san.length) throw new Error('The line contains an illegal move.')
    const op = identifyOpening(r.san)
    const name = s(x.name, 120) || op?.name || r.san.slice(0, 6).join(' ')
    const at = this.iso()
    let id = x.id
    if (id) this.db.prepare('UPDATE chess_repertoire SET color = ?, name = ?, eco = ?, moves = ?, notes = ?, course_id = ?, updated_at = ? WHERE id = ?').run(x.color, name, op?.eco ?? null, JSON.stringify(r.san), s(x.notes, 4000), x.courseId ?? null, at, id)
    else id = Number(this.db.prepare('INSERT INTO chess_repertoire (color, name, eco, moves, notes, course_id, next_due, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(x.color, name, op?.eco ?? null, JSON.stringify(r.san), s(x.notes, 4000), x.courseId ?? null, at, at, at).lastInsertRowid)
    this.activity('opening', `rep:${id}`, { saved: true })
    void this.syncRepertoireMemory()
    this.changed()
    return this.repertoire().find((l) => l.id === id)!
  }
  deleteRepertoire(id: number): void {
    this.db.prepare('DELETE FROM chess_repertoire WHERE id = ?').run(id)
    void this.syncRepertoireMemory()
    this.changed()
  }
  /** Records a drill of a repertoire line. Memorization (recall of the moves) is tracked separately
   *  from familiarity (understanding the plans, from the opening course). */
  drillResult(id: number, r: { correct: number; total: number }): RepertoireLine {
    const line = this.repertoire().find((l) => l.id === id)
    if (!line) throw new Error('That repertoire line no longer exists.')
    const total = Math.max(1, Math.min(60, Math.round(r.total)))
    const correct = Math.max(0, Math.min(total, Math.round(r.correct)))
    const row = this.db.prepare('SELECT mem_stage, memorization FROM chess_repertoire WHERE id = ?').get(id) as { mem_stage: number; memorization: number | null }
    const perfect = correct === total
    const stage = perfect ? Math.min(REVIEW_DAYS.length - 1, row.mem_stage + 1) : 0
    const mem = Math.round(((row.memorization ?? correct / total) * 0.6 + (correct / total) * 0.4) * 100) / 100
    const next = new Date(this.now().getTime() + REVIEW_DAYS[stage] * 86_400_000).toISOString()
    this.db.prepare('UPDATE chess_repertoire SET drills = drills + 1, correct = correct + ?, mem_stage = ?, memorization = ?, last_drilled = ?, next_due = ?, updated_at = ? WHERE id = ?').run(correct, stage, mem, this.iso(), next, this.iso(), id)
    this.rate({ openings: 0.4 }, 900, 250, correct / total, 'drill', String(id))
    this.activity('opening', `rep:${id}`, { drill: true, correct, total })
    this.changed()
    return this.repertoire().find((l) => l.id === id)!
  }

  // ---------------------------------------------------------------- library

  private libRow(r: Record<string, unknown>): LibraryItem {
    return { id: r.id as number, kind: r.kind as LibraryKind, title: r.title as string, body: r.body as string, fen: (r.fen as string) ?? null, pgn: (r.pgn as string) ?? null, tags: J(r.tags as string, []), opening: (r.opening as string) ?? null, concept: (r.concept as string) ?? null, gameId: (r.game_id as number) ?? null, lessonId: (r.lesson_id as string) ?? null, source: r.source as LibraryItem['source'], createdAt: r.created_at as string, updatedAt: r.updated_at as string }
  }
  librarySave(x: Partial<LibraryItem> & { kind: LibraryKind; title: string }): LibraryItem {
    const kinds: LibraryKind[] = ['game', 'position', 'lesson', 'opening', 'pattern', 'note', 'analysis', 'explanation', 'variation']
    if (!kinds.includes(x.kind)) throw new Error('Unknown library item type.')
    const title = s(x.title, 200)
    if (!title) throw new Error('Give it a title.')
    let fen: string | null = null
    if (x.fen) {
      const v = validateFen(x.fen)
      if (!v.ok) throw new Error(`Invalid position: ${v.error}`)
      fen = v.fen
    }
    let pgn: string | null = null
    if (x.pgn) {
      parsePgn(x.pgn)
      pgn = String(x.pgn).slice(0, 200_000)
    }
    const tags = (Array.isArray(x.tags) ? x.tags : []).map((t) => s(t, 40)).filter(Boolean).slice(0, 20)
    const opening = s(x.opening, 120) || (pgn ? (() => { const g = parsePgn(pgn!); return identifyOpening(g.san, g.startFen)?.name ?? null })() : null)
    const at = this.iso()
    const vals = [x.kind, title, s(x.body, 20000), fen, pgn, JSON.stringify(tags), opening, x.concept && CONCEPT[x.concept] ? x.concept : null, x.gameId ?? null, x.lessonId ? s(x.lessonId, 80) : null, x.source === 'ai' || x.source === 'jarvis' ? x.source : 'user']
    let id = x.id
    if (id) this.db.prepare('UPDATE chess_library SET kind = ?, title = ?, body = ?, fen = ?, pgn = ?, tags = ?, opening = ?, concept = ?, game_id = ?, lesson_id = ?, source = ?, updated_at = ? WHERE id = ?').run(...vals, at, id)
    else id = Number(this.db.prepare('INSERT INTO chess_library (kind, title, body, fen, pgn, tags, opening, concept, game_id, lesson_id, source, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(...vals, at, at).lastInsertRowid)
    this.changed()
    return this.libRow(this.db.prepare('SELECT * FROM chess_library WHERE id = ?').get(id) as Record<string, unknown>)
  }
  libraryDelete(id: number): void {
    this.db.prepare('DELETE FROM chess_library WHERE id = ?').run(id)
    this.changed()
  }
  /** Search by keywords, kind, opening, concept, position (FEN), game, lesson and date range. */
  librarySearch(q: { text?: string; kind?: LibraryKind | null; opening?: string; concept?: string; fen?: string; gameId?: number; lessonId?: string; from?: string; to?: string } = {}): LibraryItem[] {
    const where: string[] = []
    const args: unknown[] = []
    if (q.kind) (where.push('kind = ?'), args.push(q.kind))
    if (q.concept) (where.push('concept = ?'), args.push(q.concept))
    if (q.opening) (where.push('opening LIKE ?'), args.push(`%${s(q.opening, 80)}%`))
    if (q.gameId) (where.push('game_id = ?'), args.push(q.gameId))
    if (q.lessonId) (where.push('lesson_id = ?'), args.push(q.lessonId))
    if (q.fen) (where.push('fen LIKE ?'), args.push(`${positionKey(String(q.fen)).split(' ')[0]}%`))
    if (q.from) (where.push('created_at >= ?'), args.push(q.from))
    if (q.to) (where.push('created_at <= ?'), args.push(`${q.to}T23:59:59.999Z`))
    for (const w of s(q.text, 200).toLowerCase().split(/\s+/).filter((x) => x.length > 1).slice(0, 6)) {
      where.push("(lower(title) LIKE ? OR lower(body) LIKE ? OR lower(tags) LIKE ? OR lower(coalesce(opening, '')) LIKE ? OR lower(coalesce(concept, '')) LIKE ?)")
      args.push(...Array(5).fill(`%${w}%`))
    }
    const rows = this.db.prepare(`SELECT * FROM chess_library ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY updated_at DESC LIMIT 200`).all(...args) as Record<string, unknown>[]
    return rows.map((r) => this.libRow(r))
  }

  // ---------------------------------------------------------------- tutor

  async tutorAsk(o: { question: string; fen?: string; history?: string[]; turns?: TutorTurn[]; context?: string }): Promise<TutorReply> {
    const question = s(o.question, 2000)
    if (!question) throw new Error('Ask a question.')
    const v = validateFen(o.fen ?? START_FEN)
    if (!v.ok) throw new Error(`Invalid position: ${v.error}`)
    const fen = v.fen
    const history = (o.history ?? []).map(String).slice(0, 400)
    const opening = history.length && validateLine(START_FEN, history).valid ? identifyOpening(history)?.name ?? null : null
    let engine: PositionAnalysis | null = null
    let engineNote: string | null = null
    let threat: TutorFacts['threat'] = null
    if (this.engine.ready) {
      try {
        engine = await this.engine.analyse(fen, { depth: Math.min(18, this.engineSettings().depth), multipv: 3, priority: 0 })
        const nf = nullMoveFen(fen)
        if (nf) {
          const t = await this.engine.analyse(nf, { depth: 12, multipv: 1, priority: 0 })
          if (t.bestSan && t.bestmove) threat = { san: t.bestSan, motifs: motifsOfLine(nf, t.lines[0]?.pv ?? [t.bestmove], 1).map((m) => MOTIF_LABEL[m]), source: 'stockfish' }
        }
      } catch (e) {
        engineNote = `Stockfish could not analyse this position (${e instanceof Error ? e.message : 'error'})`
      }
    } else engineNote = 'Stockfish is not connected'
    if (!threat) threat = boardThreat(fen)
    const facts: TutorFacts = { ...boardFacts(fen, history, opening), engine, engineNote, threat }
    const prof = this.profile()
    const weak = this.weaknesses().filter((w) => w.status === 'active')
    const learner = `${prof.overall ? `overall training estimate ~${prof.overall.rating} (not an official rating)` : 'level not yet established'}; ${prof.skills.filter((x) => x.shown !== null).map((x) => `${x.label} ~${x.shown}`).join(', ') || 'no skill estimates yet'}.${prof.rulesKnown === false ? ' Still learning the rules.' : ''}${weak.length ? ` Recurring weaknesses: ${weak.map((w) => w.label).join(', ')}.` : ''}`
    const memories = this.memories().map((m) => m.content).slice(0, 8)
    const library = this.librarySearch({ text: question.split(/\s+/).filter((w) => w.length > 4).slice(0, 3).join(' ') })
      .concat(this.librarySearch({ fen }))
      .slice(0, 4)
      .map((x) => `[${x.kind}] ${x.title}: ${x.body.slice(0, 200)}`)
    const base: Omit<TutorReply, 'text' | 'source'> = { engine, engineNote, threat: threat ? { san: threat.san, motifs: threat.motifs } : null, arrows: [], squares: [], variations: [], exercise: null, warnings: [] }
    if (engine?.bestmove) base.arrows = [{ from: engine.bestmove.slice(0, 2), to: engine.bestmove.slice(2, 4), tone: 'good' }]
    let reply: TutorReply
    if (!this.d.complete) reply = { ...base, text: rulesReply(facts, question), source: 'rules' }
    else {
      try {
        const raw = await this.d.complete({ system: systemPrompt({ depth: prof.explanation, mode: prof.mode, learner, memories, library }), prompt: userPrompt(question, factsText(facts), o.turns ?? [], o.context ? s(o.context, 1500) : null), maxTokens: 1800 })
        const p = parseReply(raw, fen)
        let exercise: TutorReply['exercise'] = null
        if (p.exercise) {
          let verified: 'engine' | 'rules' | 'unverified' = 'unverified'
          if (this.engine.ready) {
            try {
              const a = await this.engine.analyse(p.exercise.fen, { depth: 14, multipv: 2, priority: 0 })
              if (a.bestSan === p.exercise.solution[0]) verified = 'engine'
              else {
                p.warnings.push(`Stockfish does not agree with the tutor’s exercise solution (it prefers ${a.bestSan}); the exercise was discarded.`)
                p.exercise = null
              }
            } catch {
              /* keep unverified */
            }
          } else {
            const c = new Chess(p.exercise.fen)
            c.move(p.exercise.solution[0])
            verified = c.isCheckmate() ? 'rules' : 'unverified'
          }
          if (p.exercise) exercise = { ...p.exercise, verified }
        }
        reply = { ...base, text: p.text, source: 'ai', arrows: p.arrows.length ? p.arrows : base.arrows, squares: p.squares, variations: p.variations, exercise, warnings: p.warnings }
      } catch (e) {
        reply = { ...base, text: rulesReply(facts, question), source: 'rules', warnings: [`The AI tutor is unavailable (${e instanceof Error ? e.message : 'error'}); this is JARVIS’s rule-based summary instead.`] }
      }
    }
    this.activity('tutor', null, { q: question.slice(0, 200), source: reply.source })
    return reply
  }

  // ---------------------------------------------------------------- daily plan, stats, overview

  dailyPlan(refresh = false): DailyPlan {
    const date = this.today()
    const prof = this.profileRow()
    const avail = this.prefs().availability[this.now().getDay()]
    const due = this.weaknesses().filter((w) => w.status === 'active' && w.nextReview && Date.parse(w.nextReview) <= this.now().getTime())
    const next = this.nextLessonId()
    const nextEg = this.nextLessonId(true)
    const repDue = this.repertoire().filter((r) => !r.nextDue || Date.parse(r.nextDue) <= this.now().getTime())
    const unreviewed = this.games().filter((g) => g.analysed === 'none' && g.userColor && g.plies >= 10).slice(0, 3)
    const tact = this.skills().find((x) => x.skill === 'tactics')
    const goals = (this.d.performance?.goals() ?? []).filter((g) => g.tags.includes('chess') && g.status === 'active').map((g) => ({ name: g.name, daysLeft: g.targetDate ? Math.round((Date.parse(g.targetDate) - this.now().getTime()) / 86_400_000) : null }))
    // What has been done today (from the activity log).
    const today = (this.db.prepare('SELECT kind, ref, detail, at FROM chess_activity WHERE at >= ?').all(new Date(new Date(`${date}T00:00:00`).getTime()).toISOString()) as { kind: string; ref: string | null; detail: string }[]).filter(Boolean)
    const done: string[] = []
    const puzzlesToday = today.filter((x) => x.kind === 'puzzle').length
    if (puzzlesToday >= 5) done.push('puzzles')
    for (const x of today) {
      const det = J<Record<string, unknown>>(x.detail, {})
      if (x.kind === 'assessment' && det.area === undefined && det.started === undefined) done.push('assessment')
      if ((x.kind === 'lesson' || x.kind === 'endgame') && det.completed) done.push(`lesson:${x.ref}`, `endgame:${x.ref}`)
      if (x.kind === 'analysis') done.push(`game:${x.ref}`)
      if (x.kind === 'opening' && det.drill) done.push(`opening:${String(x.ref).replace('rep:', '')}`)
      if (x.kind === 'game') done.push('practice-game')
    }
    if (prof.assessed && this.db.prepare('SELECT 1 FROM chess_assessments WHERE finished_at >= ?').get(new Date(`${date}T00:00:00`).toISOString())) done.push('assessment')
    const conceptsToday = new Map<string, number>()
    for (const r of this.db.prepare('SELECT concepts FROM chess_puzzle_attempts WHERE finished_at >= ?').all(new Date(`${date}T00:00:00`).toISOString()) as { concepts: string }[]) for (const c of J<string[]>(r.concepts, [])) conceptsToday.set(c, (conceptsToday.get(c) ?? 0) + 1)
    for (const [c, n] of conceptsToday) if (n >= 3) done.push(`review:${c}`)
    const stored = refresh ? null : (this.db.prepare('SELECT plan FROM chess_daily WHERE date = ?').get(date) as { plan: string } | undefined)
    let plan: DailyPlan
    if (stored) {
      plan = J<DailyPlan>(stored.plan, null as never)
      plan.items = plan.items.map((it) => ({ ...it, done: done.includes(it.id) }))
      const n = plan.items.filter((x) => x.done).length
      plan.note = n === plan.items.length && n ? 'All of today’s suggestions are done. Well played.' : plan.note
    } else {
      plan = buildDailyPlan({ date, available: avail, assessed: prof.assessed, dueReviews: due.map((w) => ({ concept: w.concept, label: w.label })), activeWeaknesses: this.weaknesses().filter((w) => w.status === 'active').map((w) => ({ concept: w.concept, label: w.label })), nextLesson: next ? { id: next, title: lessonById(next)!.title, minutes: lessonById(next)!.minutes } : null, nextEndgame: nextEg ? { id: nextEg, title: lessonById(nextEg)!.title, minutes: lessonById(nextEg)!.minutes } : null, repertoireDue: repDue.map((r) => ({ id: r.id, name: r.name })), unreviewedGames: unreviewed.map((g) => ({ id: g.id, label: `${g.white} – ${g.black}` })), puzzleRating: tact?.shown ?? null, goals, done })
      this.db.prepare('INSERT INTO chess_daily (date, plan, updated_at) VALUES (?, ?, ?) ON CONFLICT(date) DO UPDATE SET plan = excluded.plan, updated_at = excluded.updated_at').run(date, JSON.stringify(plan), this.iso())
    }
    return plan
  }

  stats(days = 30): ChessStats {
    const since = new Date(this.now().getTime() - days * 86_400_000).toISOString()
    const acts = this.db.prepare('SELECT at, kind, detail FROM chess_activity WHERE at >= ? ORDER BY at').all(since) as { at: string; kind: string; detail: string }[]
    const sess = this.db.prepare('SELECT started_at, minutes FROM chess_sessions WHERE started_at >= ?').all(since) as { started_at: string; minutes: number }[]
    const byDay = new Map<string, ChessStats['days'][number]>()
    const day = (iso: string) => {
      const k = this.localDay(iso)
      if (!byDay.has(k)) byDay.set(k, { date: k, minutes: 0, puzzles: 0, solved: 0, lessons: 0, games: 0 })
      return byDay.get(k)!
    }
    for (const x of sess) day(x.started_at).minutes += x.minutes
    for (const a of acts) {
      const det = J<Record<string, unknown>>(a.detail, {})
      if (a.kind === 'puzzle') {
        day(a.at).puzzles++
        if (det.solved) day(a.at).solved++
      }
      if ((a.kind === 'lesson' || a.kind === 'endgame') && det.completed) day(a.at).lessons++
      if (a.kind === 'game') day(a.at).games++
    }
    const ds = [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date))
    let streak = 0
    for (let i = 0; ; i++) {
      const k = this.localDay(new Date(this.now().getTime() - i * 86_400_000).toISOString())
      if (byDay.get(k)?.minutes || byDay.get(k)?.puzzles) streak++
      else if (i > 0) break
      if (i > 365) break
    }
    const ratingHistory = (this.db.prepare('SELECT skill, at, rating FROM chess_skill_log WHERE at >= ? ORDER BY at').all(since) as { skill: Skill; at: string; rating: number }[]).map((r) => ({ at: r.at, skill: r.skill, rating: Math.round(r.rating) }))
    const att = this.db.prepare("SELECT concepts, solved FROM chess_puzzle_attempts WHERE solved IS NOT NULL AND started_at >= ? AND mode = 'solve'").all(since) as { concepts: string; solved: number }[]
    const bc = new Map<string, { attempts: number; solved: number }>()
    for (const a of att) for (const c of J<string[]>(a.concepts, [])) {
      const x = bc.get(c) ?? { attempts: 0, solved: 0 }
      x.attempts++
      if (a.solved) x.solved++
      bc.set(c, x)
    }
    const gs = this.db.prepare("SELECT result, user_color FROM chess_games WHERE user_color IS NOT NULL AND created_at >= ?").all(since) as { result: string; user_color: string }[]
    const won = gs.filter((g) => (g.result === '1-0' && g.user_color === 'w') || (g.result === '0-1' && g.user_color === 'b')).length
    const drawn = gs.filter((g) => g.result === '1/2-1/2').length
    return {
      days: ds,
      totals: { minutes: ds.reduce((a, d) => a + d.minutes, 0), sessions: sess.length, puzzles: ds.reduce((a, d) => a + d.puzzles, 0), solved: ds.reduce((a, d) => a + d.solved, 0), lessons: ds.reduce((a, d) => a + d.lessons, 0), games: ds.reduce((a, d) => a + d.games, 0), streak },
      ratingHistory,
      byConcept: [...bc.entries()].map(([c, x]) => ({ concept: c, label: CONCEPT[c]?.label ?? c, ...x })).sort((a, b) => b.attempts - a.attempts),
      games: { played: gs.length, won, drawn, lost: gs.filter((g) => g.result !== '*').length - won - drawn }
    }
  }

  overview(): ChessOverview {
    this.closeIdleSessions()
    const st = this.stats(7)
    const lessons = this.lessons()
    const cont = lessons.find((l) => l.progress.status === 'in_progress') ?? lessons.find((l) => l.recommended && l.progress.status !== 'completed') ?? null
    return { profile: this.profile(), plan: this.dailyPlan(), weaknesses: this.weaknesses(), engine: this.engine.status(), recentGames: this.games().slice(0, 5), continueLesson: cont, week: { minutes: st.totals.minutes, puzzles: st.totals.puzzles, solved: st.totals.solved, lessons: st.totals.lessons, games: st.totals.games } }
  }

  /** Compact summary for the home screen and other JARVIS surfaces. */
  summary(): { active: boolean; week: ChessOverview['week']; streak: number; overall: number | null; nextItem: string | null; weakness: string | null; engine: string } {
    const st = this.stats(7)
    const plan = this.dailyPlan()
    const ov = this.profile().overall
    const w = this.weaknesses().find((x) => x.status === 'active')
    const any = (this.db.prepare('SELECT COUNT(*) AS n FROM chess_activity').get() as { n: number }).n > 0
    return { active: any, week: { minutes: st.totals.minutes, puzzles: st.totals.puzzles, solved: st.totals.solved, lessons: st.totals.lessons, games: st.totals.games }, streak: st.totals.streak, overall: ov?.rating ?? null, nextItem: plan.items.find((i) => !i.done)?.title ?? null, weakness: w?.label ?? null, engine: this.engine.status().state }
  }

  // ---------------------------------------------------------------- Performance Intelligence

  /** Creates a chess learning goal in Performance Intelligence (an ordinary goal tagged "chess"). */
  createGoal(g: { name: string; kind?: 'long' | 'short'; targetDate?: string | null; metric?: { skill: Skill | 'overall'; target: number } | null; track?: boolean }): { id: number } {
    if (!this.d.performance) throw new Error('Performance Intelligence is unavailable.')
    const name = s(g.name, 200)
    if (!name) throw new Error('Name the goal.')
    let metric: { start: number; target: number; current: number; unit: string } | null = null
    if (g.metric) {
      const cur = g.metric.skill === 'overall' ? this.profile().overall?.rating ?? null : this.skills().find((x) => x.skill === g.metric!.skill)?.shown ?? null
      if (cur === null) throw new Error('That rating is not established yet — take the assessment or train a little first, or create the goal without a rating target.')
      const target = Math.round(Number(g.metric.target))
      if (!(target > cur)) throw new Error(`The target must be above the current estimate (${cur}).`)
      metric = { start: cur, current: cur, target, unit: `${g.metric.skill === 'overall' ? 'overall' : SKILL_LABEL[g.metric.skill as Skill].toLowerCase()} training rating` }
    }
    const goal = this.d.performance.createGoal({ name, kind: g.kind ?? 'long', category: 'Personal Development', targetDate: g.targetDate ?? null, progressMode: metric ? 'metric' : 'manual', metric, tags: ['chess', ...(metric ? [`chess-metric:${g.metric!.skill}`] : [])], description: 'Chess Academy learning goal.' })
    if (g.track !== false && !this.prefs().goalId) this.setKv('prefs', { ...this.prefs(), tracking: true, goalId: goal.id })
    this.changed()
    return goal
  }
  goals() {
    return (this.d.performance?.goals() ?? []).filter((g) => g.tags.includes('chess'))
  }
  setTracking(on: boolean, goalId?: number | null): ChessProfile {
    const p = this.prefs()
    if (on) {
      const id = goalId ?? p.goalId ?? this.goals()[0]?.id ?? this.createGoal({ name: 'Improve at chess', kind: 'long', track: false }).id
      this.setKv('prefs', { ...this.prefs(), tracking: true, goalId: id })
    } else this.setKv('prefs', { ...p, tracking: false })
    this.changed()
    return this.profile()
  }
  /** Keeps rating-target goals' measured value in step with the skill estimates. */
  syncGoalMetrics(): void {
    if (!this.d.performance) return
    for (const g of this.goals()) {
      const tag = g.tags.find((t) => t.startsWith('chess-metric:'))
      if (!tag || !g.metric || g.status !== 'active') continue
      const sk = tag.slice(13)
      const cur = sk === 'overall' ? this.profile().overall?.rating ?? null : this.skills().find((x) => x.skill === sk)?.shown ?? null
      if (cur !== null && cur !== g.metric.current) this.d.performance.setMetric(g.id, { ...g.metric, current: cur })
    }
  }

  /** The chess section of Performance Intelligence weekly/monthly reports (measured records only). */
  reportSection(from: Date, to: Date): { name: string; lines: string[]; data: Record<string, number | string | null> } | null {
    const end = new Date(to.getTime() + 86_400_000 - 1).toISOString()
    const start = from.toISOString()
    const acts = this.db.prepare('SELECT kind, detail FROM chess_activity WHERE at >= ? AND at <= ?').all(start, end) as { kind: string; detail: string }[]
    if (!acts.length) return null
    const minutes = (this.db.prepare('SELECT COALESCE(SUM(minutes), 0) AS m FROM chess_sessions WHERE started_at >= ? AND started_at <= ?').get(start, end) as { m: number }).m
    const days = new Set((this.db.prepare('SELECT started_at FROM chess_sessions WHERE started_at >= ? AND started_at <= ?').all(start, end) as { started_at: string }[]).map((r) => this.localDay(r.started_at))).size
    const puzzles = acts.filter((a) => a.kind === 'puzzle')
    const solved = puzzles.filter((a) => J<Record<string, unknown>>(a.detail, {}).solved).length
    const lessons = acts.filter((a) => (a.kind === 'lesson' || a.kind === 'endgame') && J<Record<string, unknown>>(a.detail, {}).completed).length
    const games = acts.filter((a) => a.kind === 'game').length
    const log = this.db.prepare('SELECT skill, rating, at FROM chess_skill_log WHERE at <= ? ORDER BY at').all(end) as { skill: Skill; rating: number; at: string }[]
    const changes: string[] = []
    for (const sk of SKILLS) {
      const before = log.filter((l) => l.skill === sk && l.at < start).at(-1)?.rating
      const after = log.filter((l) => l.skill === sk).at(-1)?.rating
      if (before !== undefined && after !== undefined && Math.abs(after - before) >= 15) changes.push(`${SKILL_LABEL[sk]} ${after > before ? '+' : ''}${Math.round(after - before)}`)
    }
    const weak = this.weaknesses().filter((w) => w.status === 'active').map((w) => w.label)
    const next = this.dailyPlan().items.find((i) => !i.done)?.title ?? null
    const lines = [`${Math.round(minutes)} min of training on ${days} day${days === 1 ? '' : 's'}.`, `${puzzles.length} puzzles (${solved} solved${puzzles.length ? `, ${Math.round((solved / puzzles.length) * 100)}%` : ''}), ${lessons} lesson${lessons === 1 ? '' : 's'} completed, ${games} game${games === 1 ? '' : 's'} played.`]
    if (changes.length) lines.push(`Skill estimate changes: ${changes.join(', ')} (training ratings, not official).`)
    if (weak.length) lines.push(`Current weaknesses: ${weak.join(', ')}.`)
    if (next) lines.push(`Recommended next: ${next}.`)
    return { name: 'Chess Academy', lines, data: { minutes: Math.round(minutes), days, puzzles: puzzles.length, solved, lessons, games } }
  }

  // ---------------------------------------------------------------- data control

  /** Deletes all Chess Academy records (games, progress, ratings…). Memories stay in the Memory panel. */
  resetAll(): void {
    this.db.transaction(() => {
      for (const t of ['chess_game_moves', 'chess_analyses', 'chess_games', 'chess_skills', 'chess_skill_log', 'chess_assessments', 'chess_lesson_progress', 'chess_puzzle_attempts', 'chess_repertoire', 'chess_library', 'chess_sessions', 'chess_activity', 'chess_weaknesses', 'chess_practice', 'chess_daily']) this.db.prepare(`DELETE FROM ${t}`).run()
      this.db.prepare("DELETE FROM chess_settings WHERE key IN ('profile', 'prefs')").run()
    })()
    this.changed()
  }
}
