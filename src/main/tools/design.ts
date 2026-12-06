// TOOLS / 3D Design Studio tools for the Brain: create a design from a description (it opens in the
// studio as real editable geometry), read the open design, and change it through the same validated
// operations the editor uses. Structural changes are proposed for the user to confirm in the studio.
import { z } from 'zod'
import { estimate, measurements, summarize, type DesignDoc } from '@shared/design/model'
import { defineTool, type Tool, type ToolContext } from './registry'

const ts = (ctx: ToolContext) => {
  if (!ctx.toolsStudio) throw new Error('Tools run in the JARVIS Mac app.')
  return ctx.toolsStudio
}
const active = (ctx: ToolContext, id?: number) => {
  const c = ts(ctx).activeContext()
  const pid = id ?? (c?.tool === 'design3d' ? c.projectId : null)
  if (!pid) throw new Error('No 3D design is open. Ask the user to open one in Tools → 3D Design Studio, or create one with design_create.')
  return { pid, selection: c?.projectId === pid ? c.selection : [] }
}

export const designTools: Tool[] = [
  defineTool({
    name: 'design_create',
    description: 'Tools → 3D Design Studio: build a new editable 3D design (room, apartment, house, mansion, office, garden, pool…) from a natural-language description, then open it. The result is real geometry the user can walk through and edit.',
    schema: z.object({ description: z.string().min(3).max(2000) }),
    risk: 'safe',
    category: 'design',
    describe: (i) => ({ title: 'Create 3D design', detail: i.description.slice(0, 80) }),
    run: async (i, ctx) => {
      const r = await ts(ctx).generateProject(i.description)
      const doc = r.project.data as DesignDoc
      const m = measurements(doc)
      ctx.emit({ type: 'navigate', target: 'view:tools' as never, tab: `design3d:${r.project.id}` })
      return `Created project #${r.project.id} “${r.project.name}” (${r.source === 'ai' ? 'AI-interpreted' : 'built-in reading'}${r.note ? `; ${r.note}` : ''}): ${doc.floors.length} floor(s), ${m.rooms.length} rooms, ${doc.objects.length} objects, about ${Math.round(m.grossArea)} m² gross floor area. It is open in the 3D Design Studio. Rooms: ${m.rooms.map((x) => `${x.name} ${x.area} m²`).join(', ')}.`
    }
  }),
  defineTool({
    name: 'design_scene',
    description: 'Read the open (or given) 3D design: rooms with sizes and materials, objects with ids, selection, measurements, and optionally a rough cost estimate (clearly an estimate).',
    schema: z.object({ projectId: z.number().int().positive().optional(), estimate: z.boolean().default(false) }),
    risk: 'safe',
    category: 'design',
    describe: () => ({ title: 'Read 3D design', detail: '' }),
    run: async (i, ctx) => {
      const { pid, selection } = active(ctx, i.projectId)
      const doc = ts(ctx).project(pid).data as DesignDoc
      const out = [summarize(doc, selection), `Gross floor area ≈ ${Math.round(measurements(doc).grossArea)} m².`]
      if (i.estimate) {
        const e = estimate(doc)
        out.push(`Rough estimate (${e.currency}, NOT a quotation): ${e.total.low.toLocaleString()}–${e.total.high.toLocaleString()}. ${e.assumptions.join(' ')}`)
      }
      return out.join('\n')
    }
  }),
  defineTool({
    name: 'design_edit',
    description: 'Change the open 3D design from a natural-language request (e.g. “change the flooring to dark oak”, “replace the sofa with a larger one”, “add a pool”, “make the lighting warmer”). Small edits apply to the real scene immediately; structural changes (rooms, floors, merging) are sent to the studio for the user to confirm.',
    schema: z.object({ request: z.string().min(2).max(2000), projectId: z.number().int().positive().optional() }),
    risk: 'safe',
    category: 'design',
    describe: (i) => ({ title: 'Edit 3D design', detail: i.request.slice(0, 80) }),
    run: async (i, ctx) => {
      const { pid, selection } = active(ctx, i.projectId)
      const s = ts(ctx)
      const r = await s.assist(pid, i.request, selection)
      if (r.needsConfirmation) {
        ctx.emit({ type: 'tools-design-proposal', projectId: pid, request: i.request, result: r } as never)
        return `Proposed (waiting for the user to confirm in the 3D Design Studio): ${r.preview.join('; ')}. ${r.reply}`
      }
      if (r.ops.length) s.applyOps(pid, r.ops)
      return `${r.ops.length ? `Applied: ${r.preview.join('; ')}.` : 'No change made.'} ${r.reply}${r.variants.length ? ` Options shown in the studio: ${r.variants.map((v) => v.name).join('; ')}.` : ''}${r.suggestions.length ? ` Suggestions: ${r.suggestions.join(' ')}` : ''}${r.rejected.length ? ` (${r.rejected.join(' ')})` : ''}`
    }
  })
]
