// HOCKEY KNOWLEDGE UNIVERSITY (progress and learning path) and PERSONAL PROGRESS INTELLIGENCE.
// Course content lives in @shared/hockeyUniversity; progress is the user's own data and stays local.
import type Database from 'better-sqlite3'
import { ALL_LESSONS, COURSES, LEVELS } from '@shared/hockeyUniversity'

type Row = Record<string, unknown>
const num = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0)

export class HockeyUniversity {
  constructor(private d: { db: Database.Database; now: () => Date }) {}
  private get db() {
    return this.d.db
  }
  private progress(): Map<string, Row> {
    return new Map((this.db.prepare('SELECT * FROM hk_learning').all() as Row[]).map((r) => [String(r.lesson), r]))
  }
  /** Courses with progress, the learner's level and the recommended next lesson. */
  overview() {
    const p = this.progress()
    const done = (id: string) => !!p.get(id)?.completed_at
    const completed = ALL_LESSONS.filter((l) => done(l.id))
    // The learner's level: the highest level where they have completed at least half the lessons, plus one step.
    const level = ([1, 2, 3] as const).filter((lv) => {
      const ls = ALL_LESSONS.filter((l) => l.level === lv)
      return ls.length && ls.filter((l) => done(l.id)).length / ls.length >= 0.5
    }).length
    const target = Math.min(3, level + 1)
    const next = ALL_LESSONS.find((l) => !done(l.id) && l.level <= target) ?? ALL_LESSONS.find((l) => !done(l.id)) ?? null
    return {
      courses: COURSES.map((c) => ({
        id: c.id,
        title: c.title,
        level: c.level,
        levelLabel: LEVELS[c.level],
        about: c.about,
        lessons: c.lessons.map((l) => ({ id: l.id, title: l.title, level: l.level, done: done(l.id), score: (p.get(l.id)?.quiz_score as number | null) ?? null, attempts: num(p.get(l.id)?.attempts) }))
      })),
      completed: completed.length,
      total: ALL_LESSONS.length,
      level: LEVELS[Math.max(1, target) as 1 | 2 | 3],
      next: next ? { id: next.id, title: next.title } : null
    }
  }
  lesson(id: string) {
    const l = ALL_LESSONS.find((x) => x.id === id)
    if (!l) throw new Error('No such lesson.')
    this.db.prepare('INSERT OR IGNORE INTO hk_learning (lesson, started_at) VALUES (?, ?)').run(id, this.d.now().toISOString())
    // The quiz is served without its answers; they are checked on submission.
    return { ...l, quiz: l.quiz.map((q) => ({ q: q.q, options: q.options })), progress: this.progress().get(id) ?? null }
  }
  submit(id: string, answers: number[]) {
    const l = ALL_LESSONS.find((x) => x.id === id)
    if (!l) throw new Error('No such lesson.')
    const results = l.quiz.map((q, i) => ({ q: q.q, correct: answers[i] === q.answer, answer: q.options[q.answer], why: q.why }))
    const score = results.filter((r) => r.correct).length / l.quiz.length
    const passed = score >= 2 / 3
    this.db
      .prepare(
        'INSERT INTO hk_learning (lesson, started_at, completed_at, quiz_score, attempts) VALUES (?, ?, ?, ?, 1) ON CONFLICT(lesson) DO UPDATE SET quiz_score = max(coalesce(hk_learning.quiz_score, 0), excluded.quiz_score), completed_at = coalesce(hk_learning.completed_at, excluded.completed_at), attempts = hk_learning.attempts + 1'
      )
      .run(id, this.d.now().toISOString(), passed ? this.d.now().toISOString() : null, score)
    return { score, passed, results }
  }

  /** Personal progress from the user's own game log: rolling form, trends and goal status. */
  personalProgress() {
    const games = this.db.prepare('SELECT * FROM hk_me_games ORDER BY date').all() as Row[]
    const roll = (k: string, n = 5) =>
      games.map((_, i) => {
        const w = games.slice(Math.max(0, i - n + 1), i + 1).filter((g) => g[k] !== null && g[k] !== undefined)
        return w.length ? w.reduce((s, g) => s + num(g[k]), 0) / w.length : null
      })
    const pts = games.map((g) => (g.goals === null && g.assists === null ? null : num(g.goals) + num(g.assists)))
    const series = games.map((g, i) => ({
      date: String(g.date),
      points: pts[i],
      shots: g.shots as number | null,
      rating: g.self_rating as number | null,
      rollPoints: (() => {
        const w = pts.slice(Math.max(0, i - 4), i + 1).filter((x): x is number => x !== null)
        return w.length ? w.reduce((a, b) => a + b, 0) / w.length : null
      })(),
      rollShots: roll('shots')[i],
      rollRating: roll('self_rating')[i]
    }))
    const half = Math.floor(games.length / 2)
    const avg = (xs: (number | null)[]) => {
      const v = xs.filter((x): x is number => x !== null)
      return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null
    }
    const trend = (k: 'points' | 'shots' | 'rating') => (games.length >= 6 ? { before: avg(series.slice(0, half).map((s) => s[k])), recent: avg(series.slice(half).map((s) => s[k])) } : null)
    const goals = this.db.prepare('SELECT * FROM hk_me_goals ORDER BY id').all() as Row[]
    const logs = this.db.prepare('SELECT goal_id, count(*) AS n, max(at) AS last FROM hk_me_log WHERE goal_id IS NOT NULL GROUP BY goal_id').all() as Row[]
    return {
      games: games.length,
      series,
      trends: { points: trend('points'), shots: trend('shots'), rating: trend('rating') },
      goals: goals.map((g) => ({ ...g, sessions: num(logs.find((l) => l.goal_id === g.id)?.n), lastSession: logs.find((l) => l.goal_id === g.id)?.last ?? null })),
      note: games.length < 6 ? 'Trends appear after six logged games.' : 'Trends compare the first and second half of your logged games. Only what you logged is used.'
    }
  }
}
