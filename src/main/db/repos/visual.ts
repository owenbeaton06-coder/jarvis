// Saved Visual Intelligence lessons: the resolved visualization, its state (parameters, selection,
// level, mode, JARVIS's notes) and any comparison, so a lesson reopens exactly where it was left.
import type { VisualDoc, VisualLesson, VisualLessonSummary, VisualState } from '@shared/visual/doc'
export type { VisualLesson, VisualLessonSummary }
import { now, type Db } from '../client'

interface Row {
  id: number
  title: string
  kind: string
  doc: string
  state: string
  compare: string | null
  created_at: string
  updated_at: string
}
const toLesson = (r: Row): VisualLesson => ({ id: r.id, title: r.title, kind: r.kind, doc: JSON.parse(r.doc), state: JSON.parse(r.state), compare: r.compare ? JSON.parse(r.compare) : null, createdAt: r.created_at, updatedAt: r.updated_at })

export class VisualRepo {
  constructor(private db: Db) {}

  save(l: { id?: number | null; title: string; doc: VisualDoc; state: VisualState; compare: VisualLesson['compare'] }): VisualLesson {
    const t = now()
    const kind = l.doc.template ?? l.doc.format
    // Camera and seek requests are one-shot: never replay them on reopen.
    const state = JSON.stringify({ ...l.state, camera: null, seek: null })
    const compare = l.compare ? JSON.stringify({ doc: l.compare.doc, state: { ...l.compare.state, camera: null, seek: null } }) : null
    if (l.id && this.get(l.id)) {
      this.db.$raw.prepare('UPDATE visual_lessons SET title = ?, kind = ?, doc = ?, state = ?, compare = ?, updated_at = ? WHERE id = ?').run(l.title, kind, JSON.stringify(l.doc), state, compare, t, l.id)
      return this.get(l.id)!
    }
    const r = this.db.$raw.prepare('INSERT INTO visual_lessons (title, kind, doc, state, compare, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(l.title, kind, JSON.stringify(l.doc), state, compare, t, t)
    return this.get(Number(r.lastInsertRowid))!
  }

  get(id: number): VisualLesson | null {
    const r = this.db.$raw.prepare('SELECT * FROM visual_lessons WHERE id = ?').get(id) as Row | undefined
    return r ? toLesson(r) : null
  }

  list(limit = 100): VisualLessonSummary[] {
    return (this.db.$raw.prepare('SELECT id, title, kind, created_at, updated_at FROM visual_lessons ORDER BY updated_at DESC LIMIT ?').all(limit) as Row[]).map((r) => ({ id: r.id, title: r.title, kind: r.kind, createdAt: r.created_at, updatedAt: r.updated_at }))
  }

  delete(id: number): boolean {
    return this.db.$raw.prepare('DELETE FROM visual_lessons WHERE id = ?').run(id).changes > 0
  }

  duplicate(id: number): VisualLesson | null {
    const l = this.get(id)
    return l ? this.save({ title: `${l.title} (copy)`, doc: l.doc, state: l.state, compare: l.compare }) : null
  }
}
