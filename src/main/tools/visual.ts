// Visual Intelligence tools: create and drive interactive visualizations through validated commands.
import { z } from 'zod'
import { TEMPLATES } from '@shared/visual/spec'
import { TEMPLATE_DEFS } from '@shared/visual/templates'
import { derivedFor, SpecError } from '@shared/visual/doc'
import { defineTool, type Tool, type ToolContext } from './registry'

const engine = (ctx: ToolContext) => {
  if (!ctx.visual) throw new Error('The Visual workspace is available in the JARVIS app.')
  return ctx.visual
}
const target = z.enum(['main', 'compare']).default('main').describe('"compare" for the second model in a comparison')

const TEMPLATE_HELP = TEMPLATES.map((t) => `${t} (params: ${TEMPLATE_DEFS[t].params.map((p) => `${p.id} ${p.min}–${p.max}${p.unit ? ' ' + p.unit : ''}`).join(', ')})`).join('; ')

const SPEC_HELP = `spec: EITHER a built-in scientific model {format:"template", template, params?, level?} — ${TEMPLATE_HELP} — prefer these whenever they fit; OR a generic visual with title, level, overview, steps[{title,text,component?,view?}], equations[{latex,meaning}], assumptions[], limitations[], sources[{title,url(https)}], accuracy (educational-approximation|conceptual|mathematical|data; data needs sources) and one of: {format:"graph", functions[{id,label,expr in x and param ids, e.g. "a*sin(b*x)"}], x{min,max}, params[{id,label,unit,min,max,step,value}]} | {format:"scene", objects[{id,label,shape:sphere|box|cylinder|cone|torus|ring, position[x,y,z], size, color "#rrggbb", emissive?, opacity?, orbit?{around,radius,period}, spin?, description}], links[{from,to,label}]} | {format:"timeline", events[{id,year,date,label,detail}]} | {format:"flowchart", nodes[{id,label,kind:start|process|decision|end|data,detail}], edges[{from,to,label}]} | {format:"table", columns[], rows[[]]} | {format:"globe", points[{id,label,lat,lon,detail}], arcs[{from,to}]}. Ids: lowercase-with-dashes.`

function wrap<T>(fn: () => T): T {
  try {
    return fn()
  } catch (e) {
    // Spec problems go back to the model as fixable errors.
    if (e instanceof SpecError) throw new Error(`Invalid visualization: ${e.message}`)
    throw e
  }
}

export const visualTools: Tool[] = [
  defineTool({
    name: 'create_visualization',
    description: `Open an interactive visual explanation in the Visual workspace (3D model, simulation, graph, timeline, flowchart, table or globe) when seeing it would help: science, maths, history, engineering, geography, finance. Not every answer needs one. Then explain briefly in words, referring to the components. ${SPEC_HELP}`,
    schema: z.object({ spec: z.record(z.string(), z.unknown()) }),
    risk: 'safe',
    category: 'visual',
    describe: (i) => ({ title: 'Create visualization', detail: String((i.spec as { title?: string; template?: string }).title ?? (i.spec as { template?: string }).template ?? '') }),
    run: async (i, ctx) => {
      const s = wrap(() => engine(ctx).create(i.spec))
      return { text: engine(ctx).summary(s), summary: `Opened ${s.doc.title}` }
    }
  }),
  defineTool({
    name: 'compare_models',
    description: `Show a second model beside the open one in the same workspace (e.g. a neutron star next to a black hole of the same mass; both 3D models are drawn in units of their Schwarzschild radius). ${'Same spec format as create_visualization.'}`,
    schema: z.object({ spec: z.record(z.string(), z.unknown()) }),
    risk: 'safe',
    category: 'visual',
    describe: () => ({ title: 'Compare models', detail: '' }),
    run: async (i, ctx) => {
      const s = wrap(() => engine(ctx).compare(i.spec))
      return { text: `${engine(ctx).summary(s, 'compare')}\n(Left: “${s.doc.title}”.)`, summary: `Comparing with ${s.compare!.doc.title}` }
    }
  }),
  defineTool({
    name: 'control_visualization',
    description: 'Camera and playback for the open visualization: views (front, top, side, close, wide), zoom-in/zoom-out, rotate-left/right/up/down, reset, play, pause, speed (value 0.1–10), seek (value = seconds, analytic models only), labels-on/labels-off.',
    schema: z.object({
      action: z.enum(['front', 'top', 'side', 'close', 'wide', 'zoom-in', 'zoom-out', 'rotate-left', 'rotate-right', 'rotate-up', 'rotate-down', 'reset', 'play', 'pause', 'speed', 'seek', 'labels-on', 'labels-off']),
      value: z.number().finite().optional(),
      target
    }),
    risk: 'safe',
    category: 'visual',
    describe: (i) => ({ title: 'Control visualization', detail: i.action }),
    run: async (i, ctx) => {
      const e = engine(ctx)
      const a = i.action
      const cmd =
        a === 'play' || a === 'pause' || a === 'reset'
          ? { kind: a }
          : a === 'speed'
            ? { kind: 'speed' as const, value: i.value ?? 1 }
            : a === 'seek'
              ? { kind: 'seek' as const, t: i.value ?? 0 }
              : a === 'labels-on' || a === 'labels-off'
                ? { kind: 'labels' as const, on: a === 'labels-on' }
                : { kind: 'camera' as const, action: a }
      wrap(() => e.command(cmd as Parameters<typeof e.command>[0], i.target))
      return { text: `Done: ${a}${i.value !== undefined ? ` ${i.value}` : ''}.`, summary: a }
    }
  }),
  defineTool({
    name: 'select_component',
    description: 'Act on one component of the open visualization by id: select (focus the camera on it and tell the user what it is), highlight/unhighlight, show/hide, inspect (get its description without changing the view), or clear the selection.',
    schema: z.object({ component: z.string().min(1).max(40).optional(), action: z.enum(['select', 'highlight', 'unhighlight', 'show', 'hide', 'inspect', 'clear']).default('select'), target }),
    risk: 'safe',
    category: 'visual',
    describe: (i) => ({ title: 'Visualization component', detail: `${i.action} ${i.component ?? ''}` }),
    run: async (i, ctx) => {
      const e = engine(ctx)
      if (i.action === 'clear') {
        wrap(() => e.command({ kind: 'select', component: null }, i.target))
        return 'Selection cleared.'
      }
      if (!i.component) throw new Error('component is required for this action.')
      const doc = i.target === 'compare' ? e.session?.compare?.doc : e.session?.doc
      const comp = doc?.components.find((c) => c.id === i.component)
      if (i.action !== 'inspect') {
        const c = i.component
        const cmd = i.action === 'select' ? { kind: 'select' as const, component: c } : i.action === 'highlight' || i.action === 'unhighlight' ? { kind: 'highlight' as const, component: c, on: i.action === 'highlight' } : { kind: 'visibility' as const, component: c, visible: i.action === 'show' }
        wrap(() => e.command(cmd, i.target))
      } else if (!comp) wrap(() => e.command({ kind: 'highlight', component: i.component!, on: false }, i.target)) // raises the "no such component" error
      return { text: `${comp?.label ?? i.component}: ${comp?.description || '(no description)'}`, summary: `${i.action} ${comp?.label ?? i.component}` }
    }
  }),
  defineTool({
    name: 'set_simulation_parameter',
    description: 'Change a parameter of the open model or graph (e.g. black-hole mass, planet speed, quadratic a) within its range; returns the recomputed values to explain what changed.',
    schema: z.object({ parameter: z.string().min(1).max(40), value: z.number().finite(), target }),
    risk: 'safe',
    category: 'visual',
    describe: (i) => ({ title: 'Set parameter', detail: `${i.parameter} = ${i.value}` }),
    run: async (i, ctx) => {
      const e = engine(ctx)
      const s = wrap(() => e.command({ kind: 'param', id: i.parameter, value: i.value }, i.target))
      const v = i.target === 'compare' && s.compare ? s.compare : s
      const d = derivedFor(v.doc, v.state)
      return { text: `${i.parameter} = ${i.value}.${d.length ? ` Now: ${d.map((x) => `${x.label} ${x.value}`).join('; ')}.` : ' The simulation updates live.'}`, summary: `${i.parameter} = ${i.value}` }
    }
  }),
  defineTool({
    name: 'explain_visualization',
    description: 'Adapt the explanation panel: set the level (beginner, intermediate, advanced, university), the mode (explore, guided, experiment, math, quiz), go to a guided step (0-based), or add your own overview, steps and LaTeX equations for this topic.',
    schema: z.object({
      level: z.enum(['beginner', 'intermediate', 'advanced', 'university']).optional(),
      mode: z.enum(['explore', 'guided', 'experiment', 'math', 'quiz']).optional(),
      step: z.number().int().min(0).max(30).optional(),
      overview: z.string().max(1500).optional(),
      steps: z.array(z.object({ title: z.string().min(1).max(80), text: z.string().min(1).max(800), component: z.string().max(40).optional() })).max(10).optional(),
      equations: z.array(z.object({ latex: z.string().min(1).max(300), meaning: z.string().max(300).default('') })).max(8).optional()
    }),
    risk: 'safe',
    category: 'visual',
    describe: () => ({ title: 'Update explanation', detail: '' }),
    run: async (i, ctx) => {
      const e = engine(ctx)
      if (i.overview !== undefined || i.steps || i.equations) wrap(() => e.command({ kind: 'notes', overview: i.overview, steps: i.steps, equations: i.equations }))
      if (i.level) wrap(() => e.command({ kind: 'level', level: i.level! }))
      if (i.mode) wrap(() => e.command({ kind: 'mode', mode: i.mode! }))
      if (i.step !== undefined) wrap(() => e.command({ kind: 'step', index: i.step! }))
      const st = e.session!.state
      return `Explanation updated (level ${st.level}, mode ${st.mode}${st.mode === 'guided' ? `, step ${st.step + 1}` : ''}).`
    }
  }),
  defineTool({
    name: 'visual_lessons',
    description: 'Saved visual lessons: save the open one (optional title), list saved lessons, open one by id, duplicate, or delete (asks the user first).',
    schema: z.object({ action: z.enum(['save', 'list', 'open', 'duplicate', 'delete']), id: z.number().int().positive().optional(), title: z.string().max(80).optional() }),
    risk: 'confirm',
    defaultMode: 'auto',
    category: 'visual',
    escalate: (i) => i.action === 'delete',
    describe: (i, ctx) => ({ title: i.action === 'delete' ? 'Delete saved lesson' : 'Visual lessons', detail: i.id ? ctx.repos.visual.get(i.id)?.title ?? `#${i.id}` : '', danger: i.action === 'delete', reversible: i.action === 'delete' ? 'No' : undefined }),
    run: async (i, ctx) => {
      const e = engine(ctx)
      if (i.action === 'list') {
        const ls = ctx.repos.visual.list(50)
        return ls.length ? ls.map((l) => `#${l.id} ${l.title} (${l.kind}, saved ${l.updatedAt.slice(0, 10)})`).join('\n') : 'No saved lessons yet.'
      }
      if (i.action === 'save') {
        const l = wrap(() => e.save(i.title))
        return { text: `Saved “${l.title}” as lesson #${l.id}.`, summary: `Saved ${l.title}` }
      }
      if (!i.id) throw new Error('id is required (use action "list" to see them).')
      if (i.action === 'open') {
        const s = wrap(() => e.open(i.id!))
        return { text: e.summary(s), summary: `Opened ${s.doc.title}` }
      }
      if (i.action === 'duplicate') {
        const l = ctx.repos.visual.duplicate(i.id)
        if (!l) throw new Error(`There is no saved lesson #${i.id}.`)
        return `Duplicated as lesson #${l.id} “${l.title}”.`
      }
      if (!e.delete(i.id)) throw new Error(`There is no saved lesson #${i.id}.`)
      return { text: `Deleted lesson #${i.id}.`, summary: `Deleted lesson #${i.id}` }
    }
  })
]
