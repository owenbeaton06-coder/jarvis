// The Exoplanet Research Laboratory for JARVIS's conversation and voice: search the discovery feed, look
// up a candidate (with measured vs estimated values), rank habitability-research targets, run research
// missions, the weekly most interesting candidate, and reports. Read-only except starting missions and
// generating reports (both local); status changes are made by you in the laboratory.
import { z } from 'zod'
import { STAGE_LABEL } from '@shared/science/lab'
import { defineTool, type Tool, type ToolContext } from './registry'

const L = (ctx: ToolContext) => {
  if (!ctx.planetLab) throw new Error('The Exoplanet Research Laboratory runs in the JARVIS Mac app.')
  return ctx.planetLab
}

export const planetLabTools: Tool[] = [
  defineTool({
    name: 'planet_lab',
    description:
      'Exoplanet Research Laboratory (NASA Exoplanet Archive confirmed planets, TESS TOIs, Kepler KOIs and JARVIS’s own TESS signals). op "search": find objects (q: name/host; optional filters). op "candidate": full profile of one object with measured/estimated/unknown values, habitability-research index and evidence. op "habitable": top habitability-research targets. op "nearby": nearest planets. op "mission": run a research mission described in words (local, free). op "weekly": this week’s most interesting candidate. op "report": generate an evidence report for one object. Never present estimates or hypotheses as measurements, and never call a candidate confirmed unless the archive does.',
    schema: z.object({ op: z.enum(['search', 'candidate', 'habitable', 'nearby', 'mission', 'weekly', 'report']), q: z.string().max(300).optional(), radiusMax: z.number().optional(), distMax: z.number().optional() }),
    risk: 'safe',
    category: 'science',
    describe: (i) => ({ title: `Exoplanet lab: ${i.op}`, detail: i.q ?? '' }),
    run: async (i, ctx) => {
      const lab = L(ctx)
      const keyFor = (q: string) => {
        const r = lab.feed({ q, limit: 1 }).rows[0]
        if (!r) throw new Error(`Nothing called “${q}” in the catalogues.`)
        return r.key
      }
      if (i.op === 'search' || i.op === 'nearby') {
        const r = lab.feed({ q: i.q, radiusMax: i.radiusMax, distMax: i.distMax, sort: i.op === 'nearby' ? 'distance' : 'significance', limit: 15 })
        return `${r.total} match.\n${r.rows.map((x) => `• ${x.name} (${x.kind}) — ${STAGE_LABEL[x.stage]}; ${x.radius !== null ? `${x.radius.toFixed(2)} R⊕` : 'radius unknown'}; ${x.distPc !== null ? `${x.distPc.toFixed(1)} pc` : 'distance unknown'}; habitability index ${x.habitability ?? 'n/a'}`).join('\n')}`
      }
      if (i.op === 'candidate') {
        const d = lab.detail(keyFor(i.q ?? ''))
        const h = d.habitability
        return `${d.target.name} — ${d.kindLabel}, status ${STAGE_LABEL[d.target.stage]} (${d.target.stageSource}).\nEvidence:\n${d.evidence.map((e) => `${e.id}: ${e.text} (${e.source})`).join('\n')}\nHabitability-research index ${h.score ?? 'n/a'} (confidence ${Math.round(h.confidence * 100)}%): ${h.parts.map((p) => `${p.id} ${p.score === null ? 'unknown' : Math.round(p.score * 100)} [${p.basis}]`).join(', ')}. Missing: ${h.missing.join(', ') || 'none'}. ${h.disclaimer}${d.recommendation ? `\nRecommendation: ${STAGE_LABEL[d.recommendation.to]} — ${d.recommendation.reasons.join(' ')}` : ''}`
      }
      if (i.op === 'habitable') {
        const r = lab.habitabilityIndex({ minConfidence: 0.5, limit: 15 })
        return `${r.disclaimer}\n${r.rows.map((x, n) => `${n + 1}. ${x.name} — ${x.score}/100 (confidence ${Math.round(x.confidence * 100)}%)${x.inHz ? ', in the habitable zone' : ''}${x.missing.length ? `; missing ${x.missing.slice(0, 2).join(', ')}` : ''}`).join('\n')}`
      }
      if (i.op === 'mission') {
        const m = await lab.createMission({ text: i.q ?? '' })
        await new Promise((r) => setTimeout(r, 2500))
        const done = lab.missions().find((x) => x.id === m.id)
        ctx.emit({ type: 'data-changed', entity: 'science' })
        return done?.report ?? `Mission “${m.title}” started; results appear in Research Missions.`
      }
      if (i.op === 'weekly') return lab.weekly(true)?.report ?? 'No selection yet.'
      const r = await lab.report(keyFor(i.q ?? ''), false)
      return `Report saved (${r.title}) in the Research Archive.\n\n${r.body.slice(0, 3000)}`
    }
  })
]
