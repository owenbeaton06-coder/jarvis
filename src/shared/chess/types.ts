// Types shared by Chess Academy's backend (main process) and interface.
import type { Arrow } from './curriculum'
import type { MoveTag, Quality, Score } from './evaluation'
import type { Confidence, Skill } from './skills'

export type { Arrow }

// ---------------------------------------------------------------- engine

export type EngineState = 'disconnected' | 'connecting' | 'ready' | 'busy' | 'error'
export interface EngineSettings {
  /** Absolute path chosen or detected; null = not configured. */
  path: string | null
  threads: number
  hashMb: number
  /** Default analysis limits. */
  depth: number
  movetimeMs: number
  multiPv: number
  autoConnect: boolean
}
export interface EngineStatus {
  state: EngineState
  path: string | null
  name: string | null
  author: string | null
  /** Options the engine reported (name → type/default/min/max). */
  options: { name: string; type: string; default?: string; min?: number; max?: number }[]
  error: string | null
  /** A specific, actionable explanation (e.g. macOS blocked an unsigned download). */
  advice: string | null
  settings: EngineSettings
  cpus: number
  memoryMb: number
  lastTest: { at: string; ok: boolean; detail: string } | null
}
export interface EngineCandidate {
  path: string
  source: string
  /** File passes the static checks (exists, regular file, executable bit, Mach-O/script). */
  plausible: boolean
  note: string | null
}

export interface EngineLine {
  multipv: number
  depth: number
  score: Score
  /** UCI moves of the principal variation. */
  pv: string[]
  /** SAN of the same moves, validated by chess.js (stops at the first illegal move, never padded). */
  san: string[]
  nodes: number | null
}
export interface PositionAnalysis {
  fen: string
  source: 'stockfish'
  engine: string
  depth: number
  timeMs: number
  /** Side to move — scores are from its point of view. */
  turn: 'w' | 'b'
  lines: EngineLine[]
  bestmove: string | null
  bestSan: string | null
}

// ---------------------------------------------------------------- play

export interface Strength {
  id: string
  label: string
  /** Approximate playing strength; "calibrated" only when Stockfish's own UCI_Elo calibration is used. */
  elo: number
  calibrated: boolean
  how: string
}

// ---------------------------------------------------------------- learner

export interface SkillView {
  skill: Skill
  label: string
  rating: number
  rd: number
  /** null while the deviation is too high to show a number. */
  shown: number | null
  range: [number, number] | null
  confidence: Confidence
  n: number
  updatedAt: string | null
}
export interface ChessProfile {
  assessed: boolean
  assessmentId: number | null
  skills: SkillView[]
  overall: { rating: number; rd: number } | null
  rulesKnown: boolean | null
  mode: 'structured' | 'interactive'
  explanation: 'detailed' | 'standard' | 'concise'
  availability: number[]
  goalId: number | null
  tracking: boolean
  note: string
}

export interface WeaknessView {
  concept: string
  label: string
  skill: Skill
  status: 'active' | 'resolved' | 'dismissed' | 'watching'
  misses: number
  hits: number
  recent: string
  lastSeen: string | null
  nextReview: string | null
  lesson: string
  principle: string
  memoryId: number | null
}

// ---------------------------------------------------------------- exercises

export interface PuzzleView {
  attemptId: number
  puzzleId: string
  /** The position BEFORE the opponent's set-up move (it is played on the board first). */
  fen: string
  setup: string
  setupSan: string
  /** Side the learner plays. */
  side: 'w' | 'b'
  rating: number
  themes: string[]
  concepts: string[]
  objective: string
  solverMoves: number
  why: string
  source: string
}
export interface PuzzleStepResult {
  correct: boolean
  /** The opponent's reply (UCI) when the line continues. */
  reply: string | null
  replySan: string | null
  done: boolean
  solved: boolean | null
  /** Revealed only once the attempt is over. */
  solution?: { uci: string[]; san: string[] }
  feedback?: ExerciseFeedback
  ratingChange?: { skill: Skill; before: number; after: number }[]
}
export interface ExerciseFeedback {
  correct: boolean
  /** 1. The correct continuation. */
  solution: string[]
  /** 2. Why it works (board motifs and, when available, engine evidence). */
  why: string
  /** 3. What the learner's move did or missed. */
  yourMove: string | null
  /** 4. The principle to remember. */
  principle: string | null
  /** 5. Another position to practise the same concept. */
  next: { kind: 'puzzle'; concept: string; label: string } | null
  engine: { bestSan: string | null; score: string | null; yourScore: string | null } | null
  source: 'engine' | 'board' | 'ai'
}

export interface AssessmentItemView {
  assessmentId: number
  index: number
  total: number
  area: AssessArea
  kind: 'move' | 'choice' | 'threat'
  prompt: string
  fen: string | null
  /** For move items: the move played on the board first (puzzle set-up), UCI. */
  setup: string | null
  orientation: 'w' | 'b'
  options: string[] | null
  difficulty: number
}
export type AssessArea = 'rules' | 'tactics' | 'openings' | 'positional' | 'calculation' | 'endgames' | 'checkmates' | 'threats'
export const AREA_LABEL: Record<AssessArea, string> = { rules: 'Rules', tactics: 'Tactical awareness', openings: 'Opening principles', positional: 'Positional understanding', calculation: 'Calculation', endgames: 'Endgames', checkmates: 'Checkmate patterns', threats: 'Threat recognition' }
export interface AssessmentAnswer {
  correct: boolean
  explain: string
  answer: string
  next: AssessmentItemView | null
  done: boolean
  result?: { skills: SkillView[]; summary: string[]; recommended: string[] }
}

export interface LessonProgressView {
  lessonId: string
  status: 'not_started' | 'in_progress' | 'completed'
  step: number
  score: number | null
  attempts: number
  completedAt: string | null
  updatedAt: string | null
}
export interface LessonListItem {
  id: string
  track: string
  title: string
  level: number
  minutes: number
  summary: string
  prerequisites: { id: string; title: string; done: boolean }[]
  locked: boolean
  recommended: boolean
  reason: string | null
  progress: LessonProgressView
  endgame: boolean
}

// ---------------------------------------------------------------- games and analysis

export interface GameSummary {
  id: number
  source: 'jarvis' | 'import' | 'practice'
  white: string
  black: string
  result: string
  userColor: 'w' | 'b' | null
  date: string
  opening: string | null
  eco: string | null
  plies: number
  strength: string | null
  analysed: 'none' | 'running' | 'done' | 'failed'
  accuracy: { w: number | null; b: number | null } | null
  createdAt: string
}
export interface GameDetail extends GameSummary {
  pgn: string
  startFen: string
  san: string[]
  uci: string[]
  fens: string[]
  headers: Record<string, string>
  analysis: GameAnalysis | null
}
export interface MoveAnalysis {
  ply: number
  san: string
  uci: string
  mover: 'w' | 'b'
  fenBefore: string
  /** Engine evaluation before the move (= best move), mover's POV. */
  best: Score
  bestUci: string | null
  bestSan: string | null
  bestLine: string[]
  /** After the played move, mover's POV. */
  played: Score
  second: Score | null
  quality: Quality
  tags: MoveTag[]
  loss: number
  difficulty: 'easy' | 'moderate' | 'hard' | null
  concept: string | null
  /** Concept behind what was missed (motifs of the best line) when the move was an error. */
  missed: string | null
  /** White-POV centipawns after the move, for the graph. */
  whiteCp: number
  depth: number
}
export interface GameAnalysis {
  status: 'running' | 'done' | 'failed'
  progress: number
  depth: number
  engine: string | null
  moves: MoveAnalysis[]
  report: GameReport | null
  error: string | null
  method: string
}
export interface GameReport {
  accuracy: { w: number | null; b: number | null }
  counts: Record<'w' | 'b', Record<Quality, number>>
  critical: { ply: number; label: string; why: string }[]
  opening: { name: string | null; eco: string | null; leftBookAt: number | null; verdict: string }
  concepts: { concept: string; label: string; count: number }[]
  recommendations: { kind: 'lesson' | 'puzzles' | 'opening'; id: string; label: string; why: string }[]
  summary: string[]
}

// ---------------------------------------------------------------- openings and library

export interface RepertoireLine {
  id: number
  color: 'w' | 'b'
  name: string
  eco: string | null
  moves: string[]
  notes: string
  courseId: string | null
  drills: number
  correct: number
  memorization: number | null
  familiarity: number | null
  lastDrilled: string | null
  nextDue: string | null
  createdAt: string
}
export interface ExplorerNode {
  fen: string
  name: string | null
  eco: string | null
  moves: { san: string; uci: string; name: string | null; eco: string | null; count: number }[]
  book: boolean
}

export type LibraryKind = 'game' | 'position' | 'lesson' | 'opening' | 'pattern' | 'note' | 'analysis' | 'explanation' | 'variation'
export interface LibraryItem {
  id: number
  kind: LibraryKind
  title: string
  body: string
  fen: string | null
  pgn: string | null
  tags: string[]
  opening: string | null
  concept: string | null
  gameId: number | null
  lessonId: string | null
  source: 'user' | 'jarvis' | 'ai'
  createdAt: string
  updatedAt: string
}

// ---------------------------------------------------------------- daily training and stats

export interface DailyItem {
  id: string
  kind: 'review' | 'puzzles' | 'lesson' | 'endgame' | 'opening' | 'game_review' | 'practice_game' | 'assessment'
  title: string
  minutes: number
  why: string
  target: string
  done: boolean
}
export interface DailyPlan {
  date: string
  available: number
  planned: number
  items: DailyItem[]
  note: string
}
export interface ChessStats {
  days: { date: string; minutes: number; puzzles: number; solved: number; lessons: number; games: number }[]
  totals: { minutes: number; sessions: number; puzzles: number; solved: number; lessons: number; games: number; streak: number }
  ratingHistory: { at: string; skill: Skill; rating: number }[]
  byConcept: { concept: string; label: string; attempts: number; solved: number }[]
  games: { played: number; won: number; drawn: number; lost: number }
}
export interface ChessOverview {
  profile: ChessProfile
  plan: DailyPlan
  weaknesses: WeaknessView[]
  engine: EngineStatus
  recentGames: GameSummary[]
  continueLesson: LessonListItem | null
  week: { minutes: number; puzzles: number; solved: number; lessons: number; games: number }
}

// ---------------------------------------------------------------- tutor

export interface TutorTurn {
  role: 'user' | 'tutor'
  text: string
}
export interface TutorVariation {
  label: string
  san: string[]
  valid: boolean
}
export interface TutorReply {
  text: string
  /** 'ai' = written by the AI from the facts provided; 'rules' = deterministic fallback text. */
  source: 'ai' | 'rules'
  engine: PositionAnalysis | null
  engineNote: string | null
  threat: { san: string; motifs: string[] } | null
  arrows: Arrow[]
  squares: string[]
  variations: TutorVariation[]
  exercise: { fen: string; prompt: string; solution: string[]; verified: 'engine' | 'rules' | 'unverified' } | null
  warnings: string[]
}

export interface PracticeKind {
  id: 'best_move' | 'tactic' | 'threat' | 'mate' | 'evaluate' | 'plan' | 'defence'
  label: string
  description: string
  needsEngine: boolean
}
export interface PracticeExercise {
  id: number
  kind: PracticeKind['id']
  fen: string
  /** Move to play on the board first (UCI), e.g. the opponent's move in a puzzle. */
  setup: string | null
  side: 'w' | 'b'
  prompt: string
  options: string[] | null
  source: string
  verified: 'lichess+rules' | 'engine' | 'rules'
  concept: string | null
  rating: number | null
}
export interface PracticeResult {
  correct: boolean
  feedback: ExerciseFeedback
}
