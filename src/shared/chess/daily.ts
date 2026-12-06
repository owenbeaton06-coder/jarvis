// Daily training recommendation (deterministic). It suggests — it never schedules or forces anything;
// the learner picks what to do. Inputs are the learner's own records: availability for the weekday,
// weaknesses due for spaced review, the next lessons, repertoire lines due, unreviewed games and
// learning goals with dates.
import type { DailyItem, DailyPlan } from './types'

export interface DailyInput {
  date: string
  available: number
  assessed: boolean
  dueReviews: { concept: string; label: string }[]
  activeWeaknesses: { concept: string; label: string }[]
  nextLesson: { id: string; title: string; minutes: number } | null
  nextEndgame: { id: string; title: string; minutes: number } | null
  repertoireDue: { id: number; name: string }[]
  unreviewedGames: { id: number; label: string }[]
  puzzleRating: number | null
  goals: { name: string; daysLeft: number | null }[]
  done: string[]
}

export function buildDailyPlan(i: DailyInput): DailyPlan {
  const items: DailyItem[] = []
  let left = Math.max(0, i.available)
  const add = (it: Omit<DailyItem, 'done'>) => {
    if (left <= 0 && items.length) return
    items.push({ ...it, done: i.done.includes(it.id) })
    left -= it.minutes
  }
  if (i.available <= 0) return { date: i.date, available: 0, planned: 0, items: [], note: 'No training time set for today — a rest day. Anything you do still counts.' }
  if (!i.assessed) add({ id: 'assessment', kind: 'assessment', title: 'Take the placement assessment', minutes: 15, why: 'Your level is not known yet; the assessment sets your starting skill estimates so everything else can adapt.', target: 'assessment' })
  for (const r of i.dueReviews.slice(0, 2)) add({ id: `review:${r.concept}`, kind: 'review', title: `Review: ${r.label}`, minutes: 8, why: 'A recurring weakness is due for its spaced review.', target: `concept:${r.concept}` })
  if (i.unreviewedGames[0]) add({ id: `game:${i.unreviewedGames[0].id}`, kind: 'game_review', title: `Review your game ${i.unreviewedGames[0].label}`, minutes: 10, why: 'Your own games show your real mistakes — the analysis turns them into lessons.', target: `game:${i.unreviewedGames[0].id}` })
  if (i.nextLesson) add({ id: `lesson:${i.nextLesson.id}`, kind: 'lesson', title: i.nextLesson.title, minutes: i.nextLesson.minutes, why: i.goals.some((g) => g.daysLeft !== null && g.daysLeft <= 14) ? 'Next in your curriculum — and a learning goal is due soon.' : 'Next lesson in your curriculum.', target: `lesson:${i.nextLesson.id}` })
  const weak = i.activeWeaknesses.find((w) => !i.dueReviews.some((d) => d.concept === w.concept))
  add({ id: 'puzzles', kind: 'puzzles', title: weak ? `Puzzles: ${weak.label}` : 'Tactics puzzles at your level', minutes: 10, why: weak ? 'Targets a weakness found in your recent attempts.' : i.puzzleRating ? `Chosen around your tactics estimate (${i.puzzleRating}).` : 'Regular tactics practice builds pattern recognition.', target: weak ? `concept:${weak.concept}` : 'puzzles' })
  if (i.repertoireDue[0]) add({ id: `opening:${i.repertoireDue[0].id}`, kind: 'opening', title: `Drill: ${i.repertoireDue[0].name}`, minutes: 5, why: 'This repertoire line is due for review.', target: `repertoire:${i.repertoireDue[0].id}` })
  if (i.nextEndgame && left >= 10) add({ id: `endgame:${i.nextEndgame.id}`, kind: 'endgame', title: i.nextEndgame.title, minutes: Math.min(i.nextEndgame.minutes, Math.max(10, left)), why: 'Endgame technique pays off in every game.', target: `lesson:${i.nextEndgame.id}` })
  if (left >= 20) add({ id: 'practice-game', kind: 'practice_game', title: 'Play a practice game', minutes: 20, why: 'Apply what you trained against an opponent at your level.', target: 'play' })
  const planned = items.reduce((a, x) => a + x.minutes, 0)
  const doneN = items.filter((x) => x.done).length
  return {
    date: i.date,
    available: i.available,
    planned,
    items,
    note: doneN === items.length && items.length ? 'All of today’s suggestions are done. Well played.' : `Suggestions for about ${i.available} minutes — pick any, in any order.`
  }
}
