// Chess: games, lessons, puzzles and engines. What the screens can ask for; the work happens in the services on `jarvis`.
import { z } from 'zod'
import { ChessService } from '../chess/service'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { dialog } from 'electron'
import type { JarvisApp } from '../app'

export function chessHandlers(jarvis: JarvisApp) {
  const C = jarvis.chess
  const num = (v: unknown) => z.number().int().nonnegative().parse(v)
  const str = (v: unknown, max = 200) => z.string().max(max).parse(v)
  return {
    'chess.overview': () => C.overview(),
    'chess.summary': () => C.summary(),
    'chess.profile': () => C.profile(),
    'chess.setPrefs': (p: Parameters<ChessService['setPrefs']>[0]) => C.setPrefs(p ?? {}),
    'chess.weaknesses': (all?: boolean) => C.weaknesses(!!all),
    'chess.dismissWeakness': (concept: string) => C.dismissWeakness(str(concept, 60)),
    'chess.memories': () => C.memories(),
    'chess.engineStatus': () => C.engine.status(),
    'chess.engineDetect': () => C.engine.detect(),
    'chess.engineInspect': (path: string) => C.engine.inspect(str(path, 1024)),
    'chess.engineBrowse': async () => {
      const w = jarvis.window
      const opts: Electron.OpenDialogOptions = { title: 'Choose your Stockfish program', message: 'Select the Stockfish executable you downloaded (JARVIS will only run this file, through the UCI protocol).', properties: ['openFile', 'treatPackageAsDirectory'], defaultPath: join(homedir(), 'Downloads') }
      const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts)
      if (r.canceled || !r.filePaths[0]) return null
      return C.engine.inspect(r.filePaths[0])
    },
    'chess.engineConnect': async (path?: string | null) => {
      try {
        return await C.engine.connect(path ? str(path, 1024) : undefined)
      } catch {
        return C.engine.status()
      }
    },
    'chess.engineDisconnect': (forget?: boolean) => C.engine.disconnect(!!forget),
    'chess.engineTest': () => C.engine.test(),
    'chess.engineConfigure': (p: Parameters<ChessService['engine']['configure']>[0]) => C.engine.configure(p ?? {}),
    'chess.engineStrengths': () => C.engineStrengths(),
    'chess.engineAnalyse': (fen: string, o?: { depth?: number; multipv?: number; movetimeMs?: number }) => C.analysePosition(str(fen, 120), o ?? {}),
    'chess.engineMove': (fen: string, strength: string, allowFallback?: boolean) => C.engineMove(str(fen, 120), str(strength, 40), allowFallback !== false),
    'chess.hint': (fen: string) => C.hint(str(fen, 120)),
    'chess.assessmentStart': () => C.assessmentStart(),
    'chess.assessmentCurrent': () => C.assessmentCurrent(),
    'chess.assessmentAnswer': (id: number, a: { uci?: string; option?: number }) => C.assessmentAnswer(num(id), a ?? {}),
    'chess.lessons': () => C.lessons(),
    'chess.lesson': (id: string) => C.lesson(str(id, 80)),
    'chess.lessonStart': (id: string) => C.lessonStart(str(id, 80)),
    'chess.lessonCheck': (id: string, step: number, uci: string) => C.lessonCheck(str(id, 80), num(step), str(uci, 6)),
    'chess.lessonQuiz': (id: string, step: number, option: number) => C.lessonQuiz(str(id, 80), num(step), num(option)),
    'chess.lessonPlay': (id: string, step: number, moves: string[]) => C.lessonPlay(str(id, 80), num(step), z.array(z.string().max(10)).max(400).parse(moves)),
    'chess.lessonAdvance': (id: string, step: number) => C.lessonAdvance(str(id, 80), num(step)),
    'chess.puzzleSets': () => C.puzzleSets(),
    'chess.puzzleNext': (o?: Parameters<ChessService['puzzleNext']>[0]) => C.puzzleNext(o ?? {}),
    'chess.puzzleMove': (id: number, uci: string) => C.puzzleMove(num(id), str(uci, 6)),
    'chess.puzzleHint': (id: number) => C.puzzleHint(num(id)),
    'chess.puzzleGiveUp': (id: number) => C.puzzleGiveUp(num(id)),
    'chess.practiceKinds': () => C.practiceKinds(),
    'chess.practiceNext': (kind: Parameters<ChessService['practiceNext']>[0]) => C.practiceNext(kind),
    'chess.practiceAnswer': (id: number, a: { uci?: string; option?: number; text?: string }) => C.practiceAnswer(num(id), a ?? {}),
    'chess.saveGame': (g: Parameters<ChessService['saveGame']>[0]) => C.saveGame(g),
    'chess.importPgn': (text: string, o?: { userName?: string; userColor?: 'w' | 'b' | null }) => C.importPgn(str(text, 2_000_000), o ?? {}),
    'chess.games': () => C.games(),
    'chess.game': (id: number) => C.game(num(id)),
    'chess.deleteGame': (id: number) => C.deleteGame(num(id)),
    'chess.setGameColor': (id: number, color: 'w' | 'b' | null) => C.setGameColor(num(id), color),
    'chess.analyseGame': (id: number, depth?: number) => C.analyseGame(num(id), depth ?? 14),
    'chess.cancelAnalysis': (id: number) => C.cancelAnalysis(num(id)),
    'chess.openingCourses': () => C.openingCourses(),
    'chess.explorer': (fen: string) => C.explorer(str(fen, 120)),
    'chess.searchOpenings': (q: string) => C.searchOpenings(str(q, 80)),
    'chess.openingStudy': (id: string, part: 'moves' | 'plans' | 'traps') => C.openingStudy(str(id, 40), z.enum(['moves', 'plans', 'traps']).parse(part)),
    'chess.openingQuiz': (id: string) => C.openingQuiz(str(id, 40)),
    'chess.openingQuizAnswer': (id: string, option: number) => C.openingQuizAnswer(str(id, 40), num(option)),
    'chess.repertoire': () => C.repertoire(),
    'chess.saveRepertoire': (x: Parameters<ChessService['saveRepertoire']>[0]) => C.saveRepertoire(x),
    'chess.deleteRepertoire': (id: number) => C.deleteRepertoire(num(id)),
    'chess.drillResult': (id: number, r: { correct: number; total: number }) => C.drillResult(num(id), r),
    'chess.librarySearch': (q?: Parameters<ChessService['librarySearch']>[0]) => C.librarySearch(q ?? {}),
    'chess.librarySave': (x: Parameters<ChessService['librarySave']>[0]) => C.librarySave(x),
    'chess.libraryDelete': (id: number) => C.libraryDelete(num(id)),
    'chess.tutorAsk': (o: Parameters<ChessService['tutorAsk']>[0]) => C.tutorAsk(o),
    'chess.dailyPlan': (refresh?: boolean) => C.dailyPlan(!!refresh),
    'chess.stats': (days?: number) => C.stats(Math.max(1, Math.min(365, Math.round(days ?? 30)))),
    'chess.goals': () => C.goals(),
    'chess.createGoal': (g: Parameters<ChessService['createGoal']>[0]) => C.createGoal(g),
    'chess.setTracking': (on: boolean, goalId?: number | null) => C.setTracking(!!on, goalId ?? null),
    'chess.targetedLesson': (concept: string) => C.targetedLesson(str(concept, 60)),
    'chess.resetAll': () => C.resetAll()
  }
}
