// World Simulator for JARVIS's conversation and voice: run a what-if scenario described in words, look up
// a country's real data, explain a saved scenario. Results are model projections, never facts.
import { z } from 'zod'
import { describeShock } from '../worldsim/service'
import { defineTool, type Tool, type ToolContext } from './registry'

const W = (ctx: ToolContext) => {
  if (!ctx.worldSim) throw new Error('The World Simulator runs in the JARVIS Mac app.')
  return ctx.worldSim
}

export const worldSimTools: Tool[] = [
  defineTool({
    name: 'world_sim',
    description:
      'World Simulator (World Bank data for ~217 economies + a documented macro-demographic model with Monte Carlo uncertainty). op "simulate": run a what-if described in words (e.g. "what if oil prices dropped 40%", "Canada–India free-trade agreement", "Suez Canal closed for a year", "global birth rates fall 20%") and save it. op "country": real latest data for one country (with years and sources). op "explain": explain a saved scenario (id) or answer a follow-up question about it. op "list": saved scenarios. Always say results are hypothetical model projections with uncertainty ranges, not forecasts or facts.',
    schema: z.object({ op: z.enum(['simulate', 'country', 'explain', 'list']), text: z.string().max(1000).optional(), country: z.string().max(80).optional(), id: z.number().int().optional() }),
    risk: 'safe',
    category: 'strategy',
    describe: (i) => ({ title: `World Simulator: ${i.op}`, detail: i.text ?? i.country ?? (i.id ? `#${i.id}` : '') }),
    run: async (i, ctx) => {
      const w = W(ctx)
      if (i.op === 'list') return w.list().slice(0, 20).map((s) => `#${s.id} ${s.name} — ${s.summary}`).join('\n') || 'No saved scenarios.'
      if (i.op === 'country') {
        const ds = w.dataset()
        const q = (i.country ?? '').toLowerCase()
        const c = ds.countries.find((x) => x.name.toLowerCase() === q || x.iso3.toLowerCase() === q) ?? ds.countries.find((x) => x.name.toLowerCase().includes(q))
        if (!c) return `No World Bank data for “${i.country}”.`
        const d = w.country(c.iso3)
        return `${c.name} (${c.region}, ${c.income}). Real data (latest year, World Bank):\n${d.indicators.filter((x) => x.value !== null).map((x) => `• ${x.label}: ${x.value!.toLocaleString(undefined, { maximumFractionDigits: 2 })} ${x.unit} (${x.year})`).join('\n')}\nOrganisations: ${d.organizations.map((o) => o.name).join(', ') || 'none in the reference list'}.`
      }
      if (i.op === 'explain') {
        const id = i.id ?? w.list()[0]?.id
        if (!id) return 'No saved scenarios yet.'
        return (await w.explain(id, i.text)).text
      }
      const spec = await w.plan(i.text ?? '')
      const r = await w.run(spec, true)
      ctx.emit({ type: 'navigate', target: 'view:world' })
      return `Scenario #${r.id} “${spec.name}” (${spec.shocks.map(describeShock).join('; ')}).\n${r.summary}\nImplications: ${w.implications(r.result).join(' ')}\nThese are hypothetical model projections (${r.result.confidence} confidence); key assumptions: ${r.result.assumptions.filter((a) => a.kind !== 'data').slice(0, 4).map((a) => a.label).join(', ')}.`
    }
  })
]
