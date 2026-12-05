// A resolved visualization (VisualDoc) and its live state (VisualState), plus every change to that state
// as a checked command. Shared by the main process (tools, persistence) and the renderer (workspace).
import { checkSpec, LEVELS, VisualSpecSchema, type Accuracy, type Component, type Equation, type GenericSpec, type Level, type Param, type Source, type Step, type TemplateId, type View } from './spec'
import { TEMPLATE_DEFS } from './templates'

export type Mode = 'explore' | 'guided' | 'experiment' | 'math' | 'quiz'
export type RendererKind = 'three' | 'graph2d' | 'dom'

export interface VisualDoc {
  title: string
  format: GenericSpec['format'] | 'template'
  template: TemplateId | null
  renderer: RendererKind
  accuracy: Accuracy
  overviewByLevel: Record<Level, string> | null
  overview: string
  steps: Step[]
  equations: Equation[]
  assumptions: string[]
  limitations: string[]
  sources: Source[]
  /** Built-in sources are curated; sources the AI supplied are shown as unverified. */
  sourcesCurated: boolean
  components: Component[]
  params: Param[]
  animated: boolean
  scrubbable: boolean
  spec: GenericSpec | null
}

export interface VisualState {
  selected: string | null
  highlighted: string[]
  hidden: string[]
  params: Record<string, number>
  playing: boolean
  speed: number
  labels: boolean
  /** Camera request; nonce changes make the renderer act even when the preset repeats. */
  camera: { action: View | 'reset' | 'zoom-in' | 'zoom-out' | 'rotate-left' | 'rotate-right' | 'rotate-up' | 'rotate-down' | 'focus'; nonce: number } | null
  level: Level
  step: number
  mode: Mode
  /** Seek request for scrubbable animations (seconds of model time). */
  seek: { t: number; nonce: number } | null
  /** Extra explanation pushed by JARVIS (explain_visualization). */
  notes: { overview: string | null; steps: Step[]; equations: Equation[] }
}

export interface VisualSession {
  id: string
  doc: VisualDoc
  state: VisualState
  compare: { doc: VisualDoc; state: VisualState } | null
  lessonId: number | null
  createdAt: string
}

export class SpecError extends Error {}

/** Validate any input as a spec and resolve it into a complete document. Throws SpecError with every problem. */
export function resolveSpec(input: unknown): { doc: VisualDoc; state: VisualState } {
  const parsed = VisualSpecSchema.safeParse(input)
  if (!parsed.success) throw new SpecError(parsed.error.issues.slice(0, 8).map((i) => `${i.path.join('.') || 'spec'}: ${i.message}`).join('; '))
  const s = parsed.data
  const problems = checkSpec(s)
  if (problems.length) throw new SpecError(problems.join('; '))
  if (s.format === 'template') {
    const t = TEMPLATE_DEFS[s.template]
    const params: Record<string, number> = {}
    for (const p of t.params) params[p.id] = p.value
    for (const [k, v] of Object.entries(s.params)) {
      const def = t.params.find((p) => p.id === k)
      if (!def) throw new SpecError(`${t.title} has no parameter “${k}” (it has: ${t.params.map((p) => p.id).join(', ')})`)
      if (v < def.min || v > def.max) throw new SpecError(`${def.label} must be between ${def.min} and ${def.max} ${def.unit}`.trim())
      params[k] = v
    }
    const doc: VisualDoc = {
      title: s.title ?? t.title,
      format: 'template',
      template: t.id,
      renderer: t.renderer,
      accuracy: t.accuracy,
      overviewByLevel: t.overview,
      overview: t.overview[s.level],
      steps: t.steps,
      equations: t.equations,
      assumptions: t.assumptions,
      limitations: t.limitations,
      sources: t.sources,
      sourcesCurated: true,
      components: t.components,
      params: t.params,
      animated: t.animated,
      scrubbable: t.scrubbable,
      spec: null
    }
    return { doc, state: initialState(params, s.level) }
  }
  const components: Component[] =
    s.format === 'scene'
      ? s.objects.map((o) => ({ id: o.id, label: o.label, description: o.description }))
      : s.format === 'graph'
        ? s.functions.map((f) => ({ id: f.id, label: f.label, description: `y = ${f.expr}` }))
        : s.format === 'timeline'
          ? s.events.map((e) => ({ id: e.id, label: e.label, description: e.detail }))
          : s.format === 'flowchart'
            ? s.nodes.map((n) => ({ id: n.id, label: n.label, description: n.detail }))
            : s.format === 'globe'
              ? s.points.map((p) => ({ id: p.id, label: p.label, description: p.detail }))
              : []
  const params = s.format === 'graph' ? s.params : []
  const doc: VisualDoc = {
    title: s.title,
    format: s.format,
    template: null,
    renderer: s.format === 'scene' || s.format === 'globe' ? 'three' : s.format === 'graph' ? 'graph2d' : 'dom',
    accuracy: s.accuracy,
    overviewByLevel: null,
    overview: s.overview,
    steps: s.steps,
    equations: s.equations,
    assumptions: s.assumptions,
    limitations: s.limitations,
    sources: s.sources,
    sourcesCurated: false,
    components,
    params,
    animated: s.format === 'scene' ? s.objects.some((o) => o.orbit || o.spin) : s.format === 'globe',
    scrubbable: false,
    spec: s
  }
  return { doc, state: initialState(Object.fromEntries(params.map((p) => [p.id, p.value])), s.level) }
}

export function initialState(params: Record<string, number>, level: Level = 'intermediate'): VisualState {
  return { selected: null, highlighted: [], hidden: [], params, playing: true, speed: 1, labels: true, camera: null, level, step: 0, mode: 'explore', seek: null, notes: { overview: null, steps: [], equations: [] } }
}

/** Derived numbers for the current parameters (built-in models), for the panel and for JARVIS. */
export function derivedFor(doc: VisualDoc, state: VisualState): { label: string; value: string }[] {
  return doc.template ? TEMPLATE_DEFS[doc.template].derived(state.params) : []
}

export type VisualCommand =
  | { kind: 'select'; component: string | null }
  | { kind: 'highlight'; component: string; on: boolean }
  | { kind: 'visibility'; component: string; visible: boolean }
  | { kind: 'labels'; on: boolean }
  | { kind: 'param'; id: string; value: number }
  | { kind: 'play' }
  | { kind: 'pause' }
  | { kind: 'reset' }
  | { kind: 'speed'; value: number }
  | { kind: 'camera'; action: NonNullable<VisualState['camera']>['action'] }
  | { kind: 'level'; level: Level }
  | { kind: 'step'; index: number }
  | { kind: 'mode'; mode: Mode }
  | { kind: 'seek'; t: number }
  | { kind: 'notes'; overview?: string | null; steps?: Step[]; equations?: Equation[] }

const nonce = () => Math.floor(Math.random() * 1e9)

/** Apply one command; the component, parameter or value must exist and be in range. Returns the new state. */
export function applyCommand(doc: VisualDoc, state: VisualState, c: VisualCommand): VisualState {
  const comp = (id: string) => {
    if (!doc.components.some((x) => x.id === id)) throw new SpecError(`“${doc.title}” has no component “${id}”. Components: ${doc.components.map((x) => `${x.id} (${x.label})`).join(', ') || 'none'}`)
  }
  const s: VisualState = { ...state }
  switch (c.kind) {
    case 'select':
      if (c.component) comp(c.component)
      s.selected = c.component
      if (c.component) s.camera = { action: 'focus', nonce: nonce() }
      break
    case 'highlight':
      comp(c.component)
      s.highlighted = c.on ? [...new Set([...s.highlighted, c.component])] : s.highlighted.filter((x) => x !== c.component)
      break
    case 'visibility':
      comp(c.component)
      s.hidden = c.visible ? s.hidden.filter((x) => x !== c.component) : [...new Set([...s.hidden, c.component])]
      break
    case 'labels':
      s.labels = c.on
      break
    case 'param': {
      const p = doc.params.find((x) => x.id === c.id)
      if (!p) throw new SpecError(`“${doc.title}” has no parameter “${c.id}”. Parameters: ${doc.params.map((x) => `${x.id} (${x.label}, ${x.min}–${x.max} ${x.unit})`).join(', ') || 'none'}`)
      if (!Number.isFinite(c.value) || c.value < p.min || c.value > p.max) throw new SpecError(`${p.label} must be between ${p.min} and ${p.max} ${p.unit}`.trim())
      s.params = { ...s.params, [c.id]: c.value }
      break
    }
    case 'play':
      if (!doc.animated) throw new SpecError(`“${doc.title}” has no animation to play.`)
      s.playing = true
      break
    case 'pause':
      s.playing = false
      break
    case 'reset':
      return { ...initialState(Object.fromEntries(doc.params.map((p) => [p.id, p.value])), state.level), camera: { action: 'reset', nonce: nonce() }, mode: state.mode }
    case 'speed':
      if (!(c.value >= 0.1 && c.value <= 10)) throw new SpecError('Animation speed must be between 0.1× and 10×.')
      s.speed = c.value
      break
    case 'camera':
      if (doc.renderer === 'dom') throw new SpecError(`“${doc.title}” is a ${doc.format}; it has no camera.`)
      s.camera = { action: c.action, nonce: nonce() }
      break
    case 'level':
      if (!LEVELS.includes(c.level)) throw new SpecError(`Level must be one of ${LEVELS.join(', ')}.`)
      s.level = c.level
      break
    case 'step': {
      const steps = [...doc.steps, ...state.notes.steps]
      if (!steps.length) throw new SpecError('This visualization has no guided steps.')
      const i = Math.max(0, Math.min(steps.length - 1, Math.round(c.index)))
      s.step = i
      s.mode = 'guided'
      const st = steps[i]
      if (st.component && doc.components.some((x) => x.id === st.component)) {
        s.selected = st.component
        s.highlighted = [st.component]
      }
      if (st.view && doc.renderer !== 'dom') s.camera = { action: st.view, nonce: nonce() }
      break
    }
    case 'mode':
      s.mode = c.mode
      break
    case 'seek':
      if (!doc.scrubbable) throw new SpecError(`“${doc.title}” is a live simulation: it can be restarted but not scrubbed.`)
      s.seek = { t: Math.max(0, c.t), nonce: nonce() }
      s.playing = false
      break
    case 'notes':
      s.notes = { overview: c.overview === undefined ? s.notes.overview : c.overview, steps: c.steps ?? s.notes.steps, equations: c.equations ?? s.notes.equations }
      break
  }
  return s
}

/** A compact, content-light summary for JARVIS's context while the workspace is open. */
export function describeSession(sess: VisualSession): string {
  const { doc, state } = sess
  const sel = state.selected ? doc.components.find((c) => c.id === state.selected) : null
  const params = doc.params.map((p) => `${p.id}=${state.params[p.id]}${p.unit ? ` ${p.unit}` : ''}`).join(', ')
  const derived = derivedFor(doc, state)
    .slice(0, 4)
    .map((d) => `${d.label} ${d.value}`)
    .join('; ')
  return [
    `Visual workspace open: “${doc.title}” (${doc.template ?? doc.format}, ${doc.accuracy}, level ${state.level}, mode ${state.mode}).`,
    sel ? `The user has selected: ${sel.label} (${sel.id}).` : 'Nothing selected.',
    `Components: ${doc.components.map((c) => c.id).join(', ') || 'none'}.`,
    params ? `Parameters: ${params}.` : '',
    derived ? `Current values: ${derived}.` : '',
    sess.compare ? `Comparing with: “${sess.compare.doc.title}”.` : ''
  ]
    .filter(Boolean)
    .join(' ')
}

/** A saved lesson: the visualization, its state and any comparison, reopened exactly as left. */
export interface VisualLesson {
  id: number
  title: string
  kind: string
  doc: VisualDoc
  state: VisualState
  compare: { doc: VisualDoc; state: VisualState } | null
  createdAt: string
  updatedAt: string
}
export type VisualLessonSummary = Pick<VisualLesson, 'id' | 'title' | 'kind' | 'createdAt' | 'updatedAt'>

