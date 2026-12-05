// Visualization specifications: what the AI may ask for, validated before anything is rendered.
// The AI never supplies code. It picks a built-in scientific template (with parameters) or describes a
// generic visual (scene, graph, timeline, flowchart, table, globe) in this constrained format.
import { z } from 'zod'
import { parseExpr } from './expr'

export const LEVELS = ['beginner', 'intermediate', 'advanced', 'university'] as const
export type Level = (typeof LEVELS)[number]
export const TEMPLATES = ['black-hole', 'neutron-star', 'solar-system', 'quadratic', 'projectile'] as const
export type TemplateId = (typeof TEMPLATES)[number]
/** How much to trust what is shown. "simulation" is reserved for built-in models with stated equations. */
export const ACCURACY = ['simulation', 'educational-approximation', 'conceptual', 'mathematical', 'data'] as const
export type Accuracy = (typeof ACCURACY)[number]

const id = z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, 'ids are lowercase letters, digits and dashes')
const text = (max: number) => z.string().trim().min(1).max(max)
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#3fe6ff')
const num = (min: number, max: number) => z.number().finite().min(min).max(max)

export const ParamSchema = z
  .object({ id, label: text(60), unit: z.string().max(20).default(''), min: z.number().finite(), max: z.number().finite(), step: z.number().positive(), value: z.number().finite(), log: z.boolean().default(false) })
  .refine((p) => p.min < p.max && p.value >= p.min && p.value <= p.max, 'a parameter needs min < max and min ≤ value ≤ max')
export type Param = z.infer<typeof ParamSchema>
export const EquationSchema = z.object({ latex: text(300), meaning: z.string().max(300).default('') })
export type Equation = z.infer<typeof EquationSchema>
export const SourceSchema = z.object({ title: text(160), url: z.string().url().refine((u) => u.startsWith('https://'), 'sources must be https links') })
export type Source = z.infer<typeof SourceSchema>
export const ViewSchema = z.enum(['front', 'top', 'side', 'close', 'wide'])
export type View = z.infer<typeof ViewSchema>
export const StepSchema = z.object({ title: text(80), text: text(800), component: id.optional(), view: ViewSchema.optional() })
export type Step = z.infer<typeof StepSchema>
export const ComponentSchema = z.object({ id, label: text(60), description: z.string().max(800).default('') })
export type Component = z.infer<typeof ComponentSchema>

const common = {
  title: text(80),
  level: z.enum(LEVELS).default('intermediate'),
  overview: z.string().max(1500).default(''),
  steps: z.array(StepSchema).max(12).default([]),
  equations: z.array(EquationSchema).max(10).default([]),
  assumptions: z.array(text(240)).max(10).default([]),
  limitations: z.array(text(240)).max(10).default([]),
  sources: z.array(SourceSchema).max(8).default([]),
  accuracy: z.enum(ACCURACY).default('conceptual')
}

const vec3 = z.tuple([num(-60, 60), num(-60, 60), num(-60, 60)])
export const SceneObjectSchema = z.object({
  id,
  label: text(60),
  shape: z.enum(['sphere', 'box', 'cylinder', 'cone', 'torus', 'ring']),
  position: vec3.default([0, 0, 0]),
  size: z.union([num(0.05, 30), z.tuple([num(0.05, 30), num(0.05, 30), num(0.05, 30)])]).default(1),
  color,
  emissive: z.boolean().default(false),
  opacity: num(0.1, 1).default(1),
  /** Circular orbit around another object (or the origin), period in seconds of animation. */
  orbit: z.object({ around: id.nullable().default(null), radius: num(0.1, 60), period: num(0.5, 600) }).optional(),
  spin: num(-10, 10).default(0),
  description: z.string().max(800).default('')
})

export const TemplateSpec = z.object({ format: z.literal('template'), template: z.enum(TEMPLATES), params: z.record(z.string(), z.number().finite()).default({}), title: text(80).optional(), level: z.enum(LEVELS).default('intermediate') })
export const SceneSpec = z.object({ format: z.literal('scene'), ...common, objects: z.array(SceneObjectSchema).min(1).max(40), links: z.array(z.object({ from: id, to: id, label: z.string().max(40).default('') })).max(40).default([]) })
export const GraphSpec = z.object({
  format: z.literal('graph'),
  ...common,
  accuracy: z.enum(ACCURACY).default('mathematical'),
  functions: z.array(z.object({ id, label: text(60), expr: text(200), color })).min(1).max(6),
  x: z.object({ min: z.number().finite(), max: z.number().finite() }).refine((r) => r.min < r.max, 'x.min must be below x.max').default({ min: -10, max: 10 }),
  y: z.object({ min: z.number().finite(), max: z.number().finite() }).refine((r) => r.min < r.max, 'y.min must be below y.max').optional(),
  params: z.array(ParamSchema).max(8).default([])
})
export const TimelineSpec = z.object({ format: z.literal('timeline'), ...common, events: z.array(z.object({ id, year: num(-5e9, 3000), date: z.string().max(40).default(''), label: text(80), detail: z.string().max(800).default('') })).min(1).max(60) })
export const FlowchartSpec = z.object({
  format: z.literal('flowchart'),
  ...common,
  nodes: z.array(z.object({ id, label: text(60), kind: z.enum(['start', 'process', 'decision', 'end', 'data']).default('process'), detail: z.string().max(800).default('') })).min(1).max(30),
  edges: z.array(z.object({ from: id, to: id, label: z.string().max(30).default('') })).max(60).default([])
})
export const TableSpec = z.object({ format: z.literal('table'), ...common, columns: z.array(text(40)).min(1).max(8), rows: z.array(z.array(z.union([z.string().max(120), z.number().finite()]))).min(1).max(60) })
export const GlobeSpec = z.object({ format: z.literal('globe'), ...common, points: z.array(z.object({ id, label: text(60), lat: num(-90, 90), lon: num(-180, 180), detail: z.string().max(800).default('') })).min(1).max(60), arcs: z.array(z.object({ from: id, to: id })).max(40).default([]) })

export const VisualSpecSchema = z.discriminatedUnion('format', [TemplateSpec, SceneSpec, GraphSpec, TimelineSpec, FlowchartSpec, TableSpec, GlobeSpec])
export type VisualSpec = z.infer<typeof VisualSpecSchema>
export type GenericSpec = Exclude<VisualSpec, z.infer<typeof TemplateSpec>>
export type Format = VisualSpec['format']

/** Semantic checks zod cannot express: references exist, ids unique, expressions parse, honesty rules. */
export function checkSpec(s: VisualSpec): string[] {
  const problems: string[] = []
  const uniq = (ids: string[], what: string) => {
    const seen = new Set<string>()
    for (const i of ids) {
      if (seen.has(i)) problems.push(`${what} id “${i}” is used twice`)
      seen.add(i)
    }
    return seen
  }
  if (s.format === 'template') return problems
  if (s.accuracy === 'simulation') problems.push('accuracy “simulation” is reserved for the built-in scientific templates; use educational-approximation, conceptual, mathematical or data')
  if (s.accuracy === 'data' && !s.sources.length) problems.push('accuracy “data” needs at least one source')
  if (s.format === 'scene') {
    const ids = uniq(s.objects.map((o) => o.id), 'object')
    for (const o of s.objects) if (o.orbit?.around && !ids.has(o.orbit.around)) problems.push(`${o.id} orbits unknown object “${o.orbit.around}”`)
    for (const l of s.links) if (!ids.has(l.from) || !ids.has(l.to)) problems.push(`link ${l.from} → ${l.to} refers to an unknown object`)
    for (const st of s.steps) if (st.component && !ids.has(st.component)) problems.push(`step “${st.title}” refers to unknown object “${st.component}”`)
  }
  if (s.format === 'graph') {
    uniq(s.functions.map((f) => f.id), 'function')
    const pids = uniq(s.params.map((p) => p.id), 'parameter')
    for (const f of s.functions) {
      try {
        parseExpr(f.expr, ['x', ...pids])
      } catch (e) {
        problems.push(`function ${f.id}: ${(e as Error).message}`)
      }
    }
  }
  if (s.format === 'timeline') uniq(s.events.map((e) => e.id), 'event')
  if (s.format === 'flowchart') {
    const ids = uniq(s.nodes.map((n) => n.id), 'node')
    for (const e of s.edges) if (!ids.has(e.from) || !ids.has(e.to)) problems.push(`edge ${e.from} → ${e.to} refers to an unknown node`)
  }
  if (s.format === 'table') s.rows.forEach((r, i) => r.length !== s.columns.length && problems.push(`row ${i + 1} has ${r.length} cells for ${s.columns.length} columns`))
  if (s.format === 'globe') {
    const ids = uniq(s.points.map((p) => p.id), 'point')
    for (const a of s.arcs) if (!ids.has(a.from) || !ids.has(a.to)) problems.push(`arc ${a.from} → ${a.to} refers to an unknown point`)
  }
  return problems
}
