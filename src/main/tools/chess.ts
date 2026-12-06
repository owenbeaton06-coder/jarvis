// CHESS ACADEMY tools: the Brain can report the learner's chess profile and plan, analyse a position
// with the user's own Stockfish (facts only — evaluations are never made up), search or save to the
// Chess Library, open the Academy at the right place, and create a chess learning goal.
import { z } from 'zod'
import { describeEval, fmtScore } from '@shared/chess/evaluation'
import { MOTIF_LABEL, motifsOfLine } from '@shared/chess/motifs'
import { replay, sideName, START_FEN, validateFen } from '@shared/chess/rules'
import { defineTool, type Tool, type ToolContext } from './registry'

const ch = (ctx: ToolContext) => {
  if (!ctx.chess) throw new Error('Chess Academy runs in the JARVIS Mac app.')
  return ctx.chess
}
const SECTIONS = ['overview', 'tutor', 'lessons', 'openings', 'tactics', 'practice', 'analysis', 'endgames', 'library', 'progress', 'engine', 'assessment', 'play'] as const

export const chessTools: Tool[] = [
  defineTool({
    name: 'chess_status',
    description: 'Chess Academy: the learner’s chess skill estimates (JARVIS training ratings with confidence — never call them FIDE or official), recurring weaknesses, today’s suggested training, recent games, training time, and whether Stockfish is connected. Use for “how is my chess going?”, “what should I practise?”, “what are my chess weaknesses?”.',
    schema: z.object({}),
    risk: 'safe',
    category: 'chess',
    describe: () => ({ title: 'Chess status', detail: '' }),
    run: async (_i, ctx) => {
      const c = ch(ctx)
      const o = c.overview()
      const p = o.profile
      const L: string[] = []
      L.push(p.assessed ? 'Placement assessment: done.' : 'Placement assessment: not taken yet (the level is unknown — suggest it).')
      L.push(`Skill estimates (training ratings, not official): ${p.skills.map((s) => `${s.label} ${s.shown !== null ? `${s.shown} (±${2 * s.rd}, ${s.confidence} confidence, ${s.n} exercises)` : 'not enough evidence'}`).join('; ')}.`)
      if (p.overall) L.push(`Overall estimate ~${p.overall.rating}.`)
      L.push(o.weaknesses.filter((w) => w.status === 'active').length ? `Recurring weaknesses: ${o.weaknesses.filter((w) => w.status === 'active').map((w) => `${w.label} (${w.recent})`).join('; ')}.` : 'No recurring weaknesses detected yet.')
      L.push(`Today’s suggestions (${o.plan.available} min available): ${o.plan.items.map((i) => `${i.done ? '[done] ' : ''}${i.title} — ${i.why}`).join(' | ') || 'none'}.`)
      L.push(`Last 7 days: ${o.week.minutes} min, ${o.week.puzzles} puzzles (${o.week.solved} solved), ${o.week.lessons} lessons, ${o.week.games} games.`)
      L.push(`Stockfish: ${o.engine.state === 'ready' || o.engine.state === 'busy' ? `connected (${o.engine.name})` : `not connected${o.engine.error ? ` — ${o.engine.error}` : ''}`}.`)
      return L.join('\n')
    }
  }),
  defineTool({
    name: 'chess_analyse',
    description: 'Analyse a chess position with the user’s Stockfish (objective engine facts: evaluation, best lines in SAN, motifs). Give a FEN, or moves in SAN from the starting position. If Stockfish is not connected the result says so — then do not state evaluations. Always attribute numbers to Stockfish.',
    schema: z.object({ fen: z.string().max(120).optional(), moves: z.array(z.string().max(10)).max(300).optional(), depth: z.number().int().min(8).max(24).optional() }),
    risk: 'safe',
    category: 'chess',
    describe: (i) => ({ title: 'Analyse chess position', detail: i.fen ?? (i.moves?.join(' ') || 'start position') }),
    run: async (i, ctx) => {
      const c = ch(ctx)
      let fen = START_FEN
      if (i.fen) {
        const v = validateFen(i.fen)
        if (!v.ok) return `That FEN is not a legal position: ${v.error}`
        fen = v.fen
      } else if (i.moves?.length) {
        try {
          fen = replay(i.moves).fen()
        } catch (e) {
          return e instanceof Error ? e.message : 'Illegal move list.'
        }
      }
      if (!c.engine.ready) return `Stockfish is not connected, so there is no engine evaluation. Position: ${fen}, ${sideName(fen.split(' ')[1] as 'w' | 'b')} to move. Tell the user engine analysis is unavailable and offer to open Engine Settings (chess_open section "engine").`
      const a = await c.analysePosition(fen, { depth: i.depth ?? 18, multipv: 3 })
      return [`Stockfish (${a.engine}, depth ${a.depth}) — position ${fen}, ${sideName(a.turn)} to move.`, ...a.lines.map((l) => `${l.multipv}. ${fmtScore(l.score, 'w', a.turn)} (White’s view): ${l.san.slice(0, 10).join(' ')}${l.pv.length ? ` — motifs: ${motifsOfLine(fen, l.pv, 3).map((m) => MOTIF_LABEL[m]).join(', ') || 'none'}` : ''}`), a.lines[0] ? `Verdict: ${describeEval(a.lines[0].score, a.turn)}.` : ''].join('\n')
    }
  }),
  defineTool({
    name: 'chess_open',
    description: 'Open Chess Academy (in Learning Mode) at a section: overview, tutor, lessons, openings, tactics, practice, analysis, endgames, library, progress, engine (Stockfish settings), assessment (placement test) or play (game against Stockfish). Optionally a lesson id or a position (FEN) to load on the tutor board.',
    schema: z.object({ section: z.enum(SECTIONS).default('overview'), lessonId: z.string().max(80).optional(), fen: z.string().max(120).optional() }),
    risk: 'safe',
    category: 'chess',
    describe: (i) => ({ title: 'Open Chess Academy', detail: i.section }),
    run: async (i, ctx) => {
      if (i.fen && !validateFen(i.fen).ok) return 'That FEN is not a legal position.'
      const tab = `chess:${i.section}${i.lessonId ? `:${i.lessonId}` : i.fen ? `:${i.fen}` : ''}`
      ctx.emit({ type: 'navigate', target: 'view:learn', tab })
      return `Opened Chess Academy — ${i.section}.`
    }
  }),
  defineTool({
    name: 'chess_library',
    description: 'Search the user’s Chess Library (saved games, positions, lessons, openings, tactical patterns, notes, analyses, explanations, variations), or save a note/explanation/position to it.',
    schema: z.object({ action: z.enum(['search', 'save']), query: z.string().max(200).optional(), kind: z.enum(['game', 'position', 'lesson', 'opening', 'pattern', 'note', 'analysis', 'explanation', 'variation']).optional(), title: z.string().max(200).optional(), body: z.string().max(8000).optional(), fen: z.string().max(120).optional(), tags: z.array(z.string().max(40)).max(10).optional() }),
    risk: 'safe',
    category: 'chess',
    describe: (i) => ({ title: i.action === 'save' ? 'Save to Chess Library' : 'Search Chess Library', detail: i.title ?? i.query ?? '' }),
    run: async (i, ctx) => {
      const c = ch(ctx)
      if (i.action === 'save') {
        if (!i.title) return 'A title is needed to save.'
        const it = c.librarySave({ kind: i.kind ?? 'note', title: i.title, body: i.body ?? '', fen: i.fen ?? null, tags: i.tags ?? [], source: 'ai' })
        return `Saved to the Chess Library as #${it.id} (${it.kind}).`
      }
      const r = c.librarySearch({ text: i.query ?? '', kind: i.kind ?? null })
      return r.length ? r.slice(0, 12).map((x) => `#${x.id} [${x.kind}] ${x.title}${x.opening ? ` (${x.opening})` : ''}: ${x.body.slice(0, 160)}`).join('\n') : 'Nothing in the Chess Library matches.'
    }
  }),
  defineTool({
    name: 'chess_goal',
    description: 'Create a chess learning goal in Performance Intelligence (an ordinary goal tagged “chess”; optional target date; optional training-rating target for a skill or overall). Chess training time is then logged to it.',
    schema: z.object({ name: z.string().min(3).max(200), kind: z.enum(['long', 'short']).default('long'), targetDate: z.string().max(10).optional(), skill: z.enum(['overall', 'tactics', 'calculation', 'openings', 'positional', 'endgames', 'defence', 'strategy']).optional(), targetRating: z.number().int().min(400).max(3000).optional() }),
    risk: 'confirm',
    category: 'chess',
    describe: (i) => ({ title: 'Create chess goal', detail: `${i.name}${i.targetDate ? ` by ${i.targetDate}` : ''}${i.targetRating ? `, target ${i.targetRating}` : ''}` }),
    run: async (i, ctx) => {
      const g = ch(ctx).createGoal({ name: i.name, kind: i.kind, targetDate: i.targetDate ?? null, metric: i.skill && i.targetRating ? { skill: i.skill, target: i.targetRating } : null })
      return `Created chess goal #${g.id} in Performance Intelligence; training time will be logged to it.`
    }
  })
]
