// Visual Intelligence Engine (main process): owns the open lesson so JARVIS, the workspace and the
// companion all see one state. Every change is a validated command; specs are validated before
// anything is shown; nothing the AI writes is executed.
import { randomUUID } from 'node:crypto'
import type { MainEvent } from '@shared/types'
import { applyCommand, derivedFor, describeSession, resolveSpec, SpecError, type VisualCommand, type VisualSession } from '@shared/visual/doc'
import type { Repos } from '../db'

export interface VisualDeps {
  repos: Repos
  emit: (e: MainEvent) => void
  log: (msg: string, err?: unknown) => void
  /** Bring the main window forward (the workspace lives there). */
  show: () => void
  /** Remember a saved lesson in long-term memory (the existing memory system). */
  remember?: (text: string) => void
}

export class VisualEngine {
  session: VisualSession | null = null

  constructor(private d: VisualDeps) {}

  private publish(): void {
    this.d.emit({ type: 'visual-session', session: this.session })
  }

  create(spec: unknown): VisualSession {
    const { doc, state } = resolveSpec(spec)
    this.session = { id: randomUUID(), doc, state, compare: null, lessonId: null, createdAt: new Date().toISOString() }
    this.d.log(`visual: opened ${doc.template ?? doc.format} “${doc.title}”`)
    this.publish()
    this.d.show()
    return this.session
  }

  /** Show a second model beside the current one (opening the first if needed). */
  compare(spec: unknown): VisualSession {
    const { doc, state } = resolveSpec(spec)
    if (!this.session) throw new SpecError('Open a visualization first, then compare another model with it.')
    this.session = { ...this.session, compare: { doc, state } }
    this.publish()
    this.d.show()
    return this.session
  }

  command(c: VisualCommand, target: 'main' | 'compare' = 'main'): VisualSession {
    const s = this.session
    if (!s) throw new SpecError('No visualization is open. Create one first.')
    if (target === 'compare') {
      if (!s.compare) throw new SpecError('There is no comparison model open.')
      this.session = { ...s, compare: { doc: s.compare.doc, state: applyCommand(s.compare.doc, s.compare.state, c) } }
    } else this.session = { ...s, state: applyCommand(s.doc, s.state, c) }
    this.publish()
    return this.session
  }

  closeCompare(): void {
    if (this.session?.compare) {
      this.session = { ...this.session, compare: null }
      this.publish()
    }
  }

  close(): void {
    this.session = null
    this.publish()
  }

  /** JARVIS's context while a lesson is open (null otherwise). */
  context(): string | null {
    return this.session ? describeSession(this.session) : null
  }

  /** What JARVIS needs to keep manipulating the visualization: ids, parameters, current values. */
  summary(s: VisualSession = this.session!, which: 'main' | 'compare' = 'main'): string {
    const v = which === 'compare' && s.compare ? s.compare : s
    const derived = derivedFor(v.doc, v.state)
    return [
      `“${v.doc.title}” is open in the Visual workspace (${v.doc.template ? `built-in ${v.doc.template} model` : v.doc.format}; accuracy: ${v.doc.accuracy}).`,
      `Components (ids): ${v.doc.components.map((c) => `${c.id} = ${c.label}`).join('; ') || 'none'}.`,
      v.doc.params.length ? `Parameters: ${v.doc.params.map((p) => `${p.id} (${p.label}) = ${v.state.params[p.id]} ${p.unit}, range ${p.min}–${p.max}`).join('; ')}.` : '',
      derived.length ? `Computed: ${derived.map((x) => `${x.label} = ${x.value}`).join('; ')}.` : '',
      v.doc.limitations.length ? `Limitations to mention when relevant: ${v.doc.limitations.slice(0, 2).join('; ')}.` : ''
    ]
      .filter(Boolean)
      .join('\n')
  }

  // ---- lessons ----
  save(title?: string) {
    const s = this.session
    if (!s) throw new SpecError('No visualization is open to save.')
    const lesson = this.d.repos.visual.save({ id: s.lessonId, title: title?.trim() || s.doc.title, doc: s.doc, state: s.state, compare: s.compare })
    this.session = { ...s, lessonId: lesson.id }
    this.publish()
    this.d.remember?.(`Saved a visual lesson “${lesson.title}” (${lesson.kind}) in JARVIS’s Visual workspace.`)
    return lesson
  }

  open(id: number): VisualSession {
    const l = this.d.repos.visual.get(id)
    if (!l) throw new SpecError(`There is no saved lesson #${id}.`)
    this.session = { id: randomUUID(), doc: l.doc, state: { ...l.state, camera: { action: 'reset', nonce: 1 } }, compare: l.compare, lessonId: l.id, createdAt: l.createdAt }
    this.publish()
    this.d.show()
    return this.session
  }

  delete(id: number): boolean {
    const ok = this.d.repos.visual.delete(id)
    if (ok && this.session?.lessonId === id) this.session = { ...this.session, lessonId: null }
    return ok
  }
}
