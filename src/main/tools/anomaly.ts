// Anomaly Detection in chat and voice: “anything unusual on my Mac?”, “investigate the latest anomaly”.
// Read-only apart from recording your decision. Corrective actions are done in the Anomaly Centre or with
// system_action, both of which ask first.
import { z } from 'zod'
import { CATEGORIES } from '@shared/anomaly'
import { defineTool, type Tool } from './registry'

export const anomalyTools: Tool[] = [
  defineTool({
    name: 'anomaly_detection',
    description:
      'JARVIS’s Anomaly Detection: unusual activity on this Mac (system, security, network, watched folders, accounts) and in saved finances, compared with learned normal behaviour. op: "predictions" problems that may be coming (estimates with confidence and timeframe); "health" the digital health score by area; "reliability" recurring problems and whether fixes worked; "overview" health, active anomalies and what is or is not monitored; "list" active anomalies (optional category); "investigations" open investigations; "report" full root-cause report for one investigation id; "scan" run every monitor now; "history" trends and accuracy. Always give severity and confidence separately, call possible causes possible, and say what is not monitored. No bank or online account sign-in history is available.',
    schema: z.object({ op: z.enum(['overview', 'list', 'investigations', 'report', 'scan', 'history', 'predictions', 'health', 'reliability']), id: z.number().int().positive().optional(), category: z.enum(CATEGORIES).optional() }),
    risk: 'safe',
    category: 'system',
    describe: (i) => ({ title: `Anomaly Detection: ${i.op}`, detail: i.id ? `Investigation ${i.id}` : (i.category ?? '') }),
    run: async (i, ctx) => {
      const e = ctx.anomaly
      if (!e) throw new Error('Anomaly Detection runs in the JARVIS Mac app.')
      const line = (a: ReturnType<typeof e.list>[number]) => `• ${a.title}: ${a.observed} (normal: ${a.expected}). Severity ${a.severity}, confidence ${Math.round(a.confidence * 100)}%, investigation ${a.incidentId ?? 'none'}`
      switch (i.op) {
        case 'scan': {
          const r = await e.pass(true)
          return `Ran ${r.ran} monitors. ${r.found} signal(s) present now.\n${e.list({ status: 'active' }).slice(0, 15).map(line).join('\n')}`
        }
        case 'list':
          return e.list({ status: 'active', category: i.category }).slice(0, 25).map(line).join('\n') || 'Nothing unusual is open.'
        case 'investigations':
          return e.incidents({ open: true }).slice(0, 20).map((x) => `• ${x.id}: ${x.title} (${x.severity}, ${Math.round(x.confidence * 100)}% confidence, ${x.signals} signal(s))`).join('\n') || 'No open investigations.'
        case 'report': {
          const id = i.id ?? e.incidents({ open: true })[0]?.id
          if (!id) return 'No open investigations.'
          const x = e.incident(id)
          return JSON.stringify({ id: x.id, title: x.title, severity: x.severity, confidence: x.confidence, status: x.status, report: x.report, agent: x.agent && { summary: x.agent.summary, causes: x.agent.causes, advice: x.agent.advice, state: x.agent.state }, possibleExplanations: [...new Set(x.anomalies.flatMap((a) => a.explanations))] }).slice(0, 9000)
        }
        case 'predictions': {
          const v = e.insight.predictionView()
          return `These are estimates, not events.\n${v.active.map((p) => `• ${p.title}${p.eta ? `, between ${new Date(p.eta.from).toLocaleString()} and ${new Date(p.eta.to).toLocaleString()}` : ', no date can be given'}. Confidence ${Math.round(p.confidence * 100)}%. ${p.evidence[0]} Prevent it: ${p.prevention.join('; ')}.`).join('\n') || 'No trend points to a coming problem.'}\nStill learning: ${v.learning.filter((l) => !l.ready).map((l) => `${l.label} (needs ${l.need} days)`).join('; ') || 'nothing'}.`
        }
        case 'health': {
          const h = e.insight.digital()
          return `Digital health ${h.score ?? 'unknown'}/100; ${Math.round(h.coverage * 100)}% of areas can be seen.\n${h.parts.map((p) => `• ${p.label}: ${p.score ?? 'not enough data'} (${Math.round(p.coverage * 100)}% visible). ${p.evidence.join(' ')}`).join('\n')}`
        }
        case 'reliability':
          return e.insight.report('recurring', Date.now(), false).body
        case 'history': {
          const a = e.analytics(30)
          return `${a.total} anomalies in 30 days. Reviewed ${a.reviewed}${a.falsePositiveRate === null ? ' (no accuracy figure until you review some)' : `, false alarms ${Math.round(a.falsePositiveRate * 100)}%`}. Repeating: ${a.recurring.map((r) => `${r.title} (${r.n}×)`).join('; ') || 'none'}.`
        }
        default: {
          const o = e.overview()
          return `Health ${o.health.score ?? 'unknown'}/100. ${o.active.length} active. Monitors working: ${o.covered} of ${o.coverable}.\n${o.active.slice(0, 10).map(line).join('\n')}\nNot monitored: ${o.coverage.filter((c) => c.state !== 'on').map((c) => `${c.label} (${c.why ?? c.state})`).join('; ')}`
        }
      }
    }
  })
]
