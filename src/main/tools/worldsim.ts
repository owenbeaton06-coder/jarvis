// World Simulator for JARVIS's conversation and voice: run a what-if scenario described in words, look up
// a country's real data, explain a saved scenario. Results are model projections, never facts.
import { z } from 'zod'
import { describeShock } from '../worldsim/service'
import { defineTool, type Tool, type ToolContext } from './registry'

const L = (ctx: ToolContext) => {
  if (!ctx.worldLab) throw new Error('The World Simulator runs in the JARVIS Mac app.')
  return ctx.worldLab
}
const W = (ctx: ToolContext) => {
  if (!ctx.worldSim) throw new Error('The World Simulator runs in the JARVIS Mac app.')
  return ctx.worldSim
}

export const worldSimTools: Tool[] = [
  defineTool({
    name: 'world_sim',
    description:
      'World Simulator: real data (World Bank, IMF, UN projections, observed trade, Maddison history) for ~217 economies plus documented models with uncertainty ranges. op "simulate": run any what-if in words and save it: shocks ("oil −40%"), a country\'s next N years, technology, disasters, resource discoveries, "compare three energy policies for Germany", alternative history, futures to 2100, or building a fictional country. op "policy": country + levers in pp of GDP a year. op "country": real latest data. op "trade": who a country depends on. op "supply": a supplier (country) cuts a product (text: Fuels, Food, OresMtls, 84-85_MachElec, 28-38_Chemicals, 86-89_Transport) by loss 0–1. op "power": ranking with optional category weights. op "analyse": reality-check a saved scenario, explain surprises, missing data, alternatives. op "suggest": ideas from the data. op "report": full written report. op "explain": explain or answer a follow-up. op "list": saved scenarios. Always say results are hypothetical model projections with ranges, not forecasts or facts.',
    schema: z.object({ op: z.enum(['simulate', 'policy', 'country', 'trade', 'supply', 'power', 'analyse', 'suggest', 'report', 'explain', 'list']), text: z.string().max(1000).optional(), country: z.string().max(80).optional(), id: z.number().int().optional(), years: z.number().int().min(1).max(30).optional(), loss: z.number().min(0.05).max(1).optional(), levers: z.object({ tax: z.number(), spending: z.number(), education: z.number(), healthcare: z.number(), infrastructure: z.number(), rnd: z.number(), industrial: z.number(), energy: z.number(), immigration: z.number(), trade: z.number() }).partial().optional(), weights: z.record(z.string(), z.number().min(0).max(10)).optional() }),
    risk: 'safe',
    category: 'strategy',
    describe: (i) => ({ title: `World Simulator: ${i.op}`, detail: i.text ?? i.country ?? (i.id ? `#${i.id}` : '') }),
    run: async (i, ctx) => {
      const w = W(ctx)
      if (i.op === 'list') return w.list().slice(0, 20).map((s) => `#${s.id} ${s.name} — ${s.summary}`).join('\n') || 'No saved scenarios.'
      const find = (name?: string) => {
        const q = (name ?? '').toLowerCase().trim()
        const cs = w.dataset().countries
        const c = q ? (cs.find((x) => x.name.toLowerCase() === q || x.iso3.toLowerCase() === q) ?? cs.find((x) => x.name.toLowerCase().includes(q))) : undefined
        if (!c) throw new Error(`No data for the country “${name ?? ''}”.`)
        return c
      }
      if (i.op === 'suggest') return L(ctx).suggest().map((s) => `• ${s.title} ${s.why}`).join('\n') || 'No suggestions yet: the data has not been downloaded.'
      if (i.op === 'power') {
        const p = L(ctx).power(i.weights ?? {})
        const c = i.country ? find(i.country).iso3 : null
        return `Power index (a judgement built from published statistics; the weights are a choice, not a fact):\n${p.rows.filter((r) => r.rank <= 15 || r.iso3 === c).map((r) => `${r.rank}. ${r.name} ${r.score.toFixed(1)}. ${r.why}`).join('\n')}`
      }
      if (i.op === 'trade') {
        const t = L(ctx).trade(find(i.country).iso3)
        if (!t.year) return `No observed trade data for ${t.name}.`
        return `${t.name}, observed goods trade ${t.year}${t.mirror ? ' (from partners’ reports)' : ''}. Depends most on:\n${t.dependencies.map((d) => `• ${d.label}: ${d.supplier.name} supplies ${(d.supplier.share * 100).toFixed(0)}% (${d.level} concentration${d.pctGdp ? `, imports worth ${d.pctGdp.toFixed(1)}% of GDP` : ''})`).join('\n')}\nShipping routes: ${t.routes.map((r) => r.name).join(', ') || 'none significant'}.`
      }
      if (i.op === 'supply') {
        const r = await L(ctx).supply(find(i.country).iso3, i.text ?? 'Fuels', i.loss ?? 0.5, i.years ?? 1)
        ctx.emit({ type: 'navigate', target: 'view:world' })
        return `Scenario #${r.id}. ${r.summary}`
      }
      if (i.op === 'policy') {
        const c = find(i.country)
        const years = i.years ?? 20
        const r = await w.run({ name: `${c.name}: policy mix`, horizon: years, runs: 200, focus: [c.iso3], shocks: [{ type: 'module', module: 'policy', input: { country: c.iso3, years, levers: i.levers ?? {} } }] })
        ctx.emit({ type: 'navigate', target: 'view:world' })
        return `Scenario #${r.id}. ${(await w.explain(r.id!)).text}`
      }
      if (i.op === 'analyse' || i.op === 'report') {
        const id = i.id ?? w.list().find((x) => i.op === 'report' || x.kind === 'scenario')?.id
        if (!id) return 'No saved scenarios yet.'
        if (i.op === 'report') return L(ctx).report(id)
        const a = L(ctx).analyse(id)
        return `Scenario #${id}.\nWhat drives it: ${a.variables.join(' ')}\nWorth noticing: ${a.unexpected.join(' ')}\nReality check: ${a.challenges.join(' ') || 'nothing extreme.'}\nMissing data: ${a.missing.join(' ')}\nTry next: ${a.alternatives.map((x) => `${x.title} (${x.why})`).join(' ')}`
      }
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
      const r = await L(ctx).command(i.text ?? '')
      ctx.emit({ type: 'navigate', target: 'view:world' })
      if (r.kind !== 'scenario') return `${r.kind === 'world' ? `Fictional world #${r.ids[0]}` : `Saved as #${r.ids.join(', #')}`}.\n${r.summary}`
      const g = w.get(r.ids[0])
      return `Scenario #${g.id} “${g.name}” (${g.spec.shocks.map(describeShock).join('; ') || 'no change: a projection'}).\n${r.summary}\nImplications: ${w.implications(g.result!).join(' ')}\nThese are hypothetical model projections (${g.result!.confidence} confidence); key assumptions: ${g.result!.assumptions.filter((a) => a.kind !== 'data').slice(0, 4).map((a) => a.label).join(', ')}.`
    }
  })
]
