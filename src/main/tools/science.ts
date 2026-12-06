// SCIENTIFIC INTELLIGENCE tools: the Brain can report the research engine's state, list and explain
// planet candidates (with their evidence), search the research library, queue a transit search for a
// star, and open the module. Every answer separates retrieved facts (catalogue values, measurements,
// publications) from interpretation, and never calls a JARVIS candidate a confirmed planet.
import { z } from 'zod'
import { STATUS_LABEL, STATUSES } from '@shared/science/types'
import { defineTool, type Tool, type ToolContext } from './registry'

const sc = (ctx: ToolContext) => {
  if (!ctx.science) throw new Error('Scientific Intelligence runs in the JARVIS Mac app.')
  return ctx.science
}
const RULES = 'Facts below are retrieved from stored records (measurements, catalogue entries, publications). When you add interpretation, say it is yours. A JARVIS candidate is never a confirmed planet unless its status says the NASA Exoplanet Archive confirms it.'

export const scienceTools: Tool[] = [
  defineTool({
    name: 'science_status',
    description: `Scientific Intelligence / Planet Discovery: research engine status — historical literature progress, catalogue snapshots, observations listed/downloaded/analysed, candidate counts by status, queue, recent findings, data sources and resource use. ${RULES}`,
    schema: z.object({}),
    risk: 'safe',
    category: 'science',
    describe: () => ({ title: 'Research status', detail: '' }),
    run: async (_i, ctx) => {
      const o = sc(ctx).overview()
      const cal = sc(ctx).calibration()
      return [
        `Engine: ${o.settings.enabled ? (o.pausedReason ? `on but paused — ${o.pausedReason}` : 'running') : 'off (the user must start it in Research Settings)'}.`,
        `Literature (${o.history.windowStart} to ${o.history.windowEnd}): ${o.history.monthsDone} of ${o.history.monthsTotal} months of arXiv astro-ph.EP processed; ${o.history.papersIndexed} papers and ${o.history.reportsIndexed} NASA reports indexed.`,
        `Catalogues (NASA Exoplanet Archive${o.catalog.lastSync ? `, last snapshot ${o.catalog.lastSync.slice(0, 10)}` : ', not yet synced'}): ${o.catalog.confirmed} confirmed planets, ${o.catalog.toi} TOIs, ${o.catalog.koi} KOIs.`,
        `TESS observations: ${o.observations.targetsListed} light curves listed from ${o.observations.sectorsListed} sector(s); ${o.observations.downloaded} downloaded; ${o.observations.analysed} analysed; ${o.observations.failed} failed.`,
        `Pipeline calibration on known planets: recovered ${cal.recovered} of ${cal.attempted}.`,
        `Candidates: ${STATUSES.map((s) => `${STATUS_LABEL[s]} ${o.candidates[s]}`).join('; ')}.`,
        `Queue: ${o.queue.queued} queued, ${o.queue.running} running, ${o.queue.failed} failed.`,
        `Recent: ${o.recent.slice(0, 6).map((e) => `${e.at.slice(0, 16)} ${e.text}`).join(' | ') || 'nothing yet'}.`,
        RULES
      ].join('\n')
    }
  }),
  defineTool({
    name: 'science_candidates',
    description: `List planet candidates (filter by status, search by code/TIC, sort), or get one candidate's full profile with checks, alternative explanations, evidence, status history and catalogue matches, or compare two candidates. ${RULES}`,
    schema: z.object({ action: z.enum(['list', 'detail', 'compare']).default('list'), id: z.number().int().positive().optional(), otherId: z.number().int().positive().optional(), status: z.enum([...STATUSES, 'own', 'all']).optional(), query: z.string().max(60).optional() }),
    risk: 'safe',
    category: 'science',
    describe: (i) => ({ title: i.action === 'list' ? 'Planet candidates' : `Candidate #${i.id}`, detail: '' }),
    run: async (i, ctx) => {
      const s = sc(ctx)
      const line = (c: ReturnType<typeof s.candidates>[number]) => `#${c.id} ${c.code} (TIC ${c.tic}) — ${c.statusLabel} [${c.statusSource === 'jarvis' ? 'JARVIS internal assessment' : 'external catalogue'}]; P = ${c.period.value.toFixed(4)} d (measured); depth ${Math.round(c.depthPpm.value)} ppm (measured); radius ${c.radiusEarth.value ? `${c.radiusEarth.value.value.toFixed(1)} R⊕ (estimated)` : 'unknown'}; SNR ${c.snr.toFixed(1)}; confidence ${c.assessment.confidence} (${c.assessment.confidenceWhy})`
      if (i.action === 'list') {
        const list = s.candidates({ status: i.status ?? 'own', q: i.query })
        return list.length ? list.slice(0, 25).map(line).join('\n') : 'No candidates match. (The engine may not have analysed enough data yet.)'
      }
      if (!i.id) return 'Give a candidate id.'
      const detail = (id: number) => {
        const c = s.candidate(id)
        return [line(c), `Checks: ${c.assessment.checks.map((x) => `${x.label} ${x.result} (${x.value})`).join('; ')}.`, `Alternative explanations: ${c.assessment.alternatives.join(' ')}`, `Catalogue matches: ${c.matches.map((m) => `${m.name} (${m.relation})`).join(', ') || 'none'}.`, `Evidence: ${c.evidence.map((e) => `[${e.stance}] ${e.summary}`).join(' ')}`, `History: ${c.events.map((e) => `${e.at.slice(0, 10)} → ${e.to}: ${e.reason}`).join(' | ')}`, `Next steps: ${c.assessment.nextSteps.join(' ')}`, `Papers: ${c.papers.map((p) => p.title).join('; ') || 'none indexed'}.`].join('\n')
      }
      if (i.action === 'compare' && i.otherId) return `${detail(i.id)}\n---\n${detail(i.otherId)}\n${RULES}`
      ctx.emit({ type: 'navigate', target: 'view:science' as never, tab: `candidate:${i.id}` })
      return `${detail(i.id)}\n${RULES}`
    }
  }),
  defineTool({
    name: 'science_library',
    description: 'Search the Scientific Intelligence research library (indexed arXiv astro-ph.EP papers, NASA technical reports, ADS records): full-text, by object identifier (e.g. "TIC 12345", "TOI-700", "Kepler-186 f"), by date, or semantically. Returns titles, dates, identifiers and links — cite them; do not invent papers.',
    schema: z.object({ query: z.string().max(300).optional(), entity: z.string().max(60).optional(), from: z.string().max(10).optional(), to: z.string().max(10).optional(), semantic: z.boolean().default(false) }),
    risk: 'safe',
    category: 'science',
    describe: (i) => ({ title: 'Search research library', detail: i.query ?? i.entity ?? '' }),
    run: async (i, ctx) => {
      const r = await sc(ctx).searchLibrary({ text: i.query, entity: i.entity, from: i.from, to: i.to, semantic: i.semantic, limit: 15 })
      return r.length ? r.map((d) => `#${d.id} ${d.externalId} (${d.published ?? 'n.d.'}) “${d.title}” — ${d.url}${d.entities.length ? ` [mentions ${d.entities.slice(0, 6).join(', ')}]` : ''}\n   ${d.abstract.slice(0, 300)}`).join('\n') : 'Nothing in the library matches (it may not have been ingested yet).'
    }
  }),
  defineTool({
    name: 'science_investigate',
    description: 'Queue a transit search of a star by TESS Input Catalog number (downloads its public TESS 2-minute light curves from MAST and analyses them). Runs in the background when the research engine is on.',
    schema: z.object({ tic: z.number().int().positive() }),
    risk: 'safe',
    category: 'science',
    describe: (i) => ({ title: 'Investigate star', detail: `TIC ${i.tic}` }),
    run: async (i, ctx) => (await sc(ctx).investigateTic(i.tic)).text
  }),
  defineTool({
    name: 'science_control',
    description: 'Start or pause the autonomous research engine (it downloads public NASA/arXiv data within the configured hourly limits), or open Planet Discovery.',
    schema: z.object({ action: z.enum(['start', 'pause', 'open']) }),
    risk: 'confirm',
    category: 'science',
    describe: (i) => ({ title: i.action === 'start' ? 'Start research engine' : i.action === 'pause' ? 'Pause research engine' : 'Open Planet Discovery', detail: '' }),
    run: async (i, ctx) => {
      if (i.action === 'open') {
        ctx.emit({ type: 'navigate', target: 'view:science' as never })
        return 'Opened Scientific Intelligence → Planet Discovery.'
      }
      sc(ctx).setSettings({ enabled: i.action === 'start' })
      return i.action === 'start' ? 'Research engine started. It works within the hourly limits in Research Settings and only while JARVIS is running.' : 'Research engine paused.'
    }
  })
]
