import { z } from 'zod'
import { defineTool, type Tool } from './registry'

export const devusageTools: Tool[] = [
  defineTool({
    name: 'claude_usage',
    description: 'The user’s Claude Code usage from stored data: 5-hour and weekly limit percentages and reset times, run-out forecast, tokens and API-equivalent cost by day and project (JARVIS, ULTRON, Other), this week against last week, the busiest day.',
    schema: z.object({}),
    risk: 'safe',
    category: 'engineering',
    describe: () => ({ title: 'Claude Code usage', detail: '' }),
    run: async (_i, ctx) => {
      if (!ctx.devusage) return 'Development Analytics runs in the JARVIS Mac app.'
      await ctx.devusage.refresh()
      const d = ctx.devusage.data()
      const lim = (['5h', 'week'] as const).map((w) => {
        const l = d.limits[w]
        const r = l.current ?? l.last
        if (!r) return `${w} limit: unavailable (no reading stored; do not estimate it).`
        return `${w} limit: ${r.pct}% used, ${100 - r.pct}% remaining (${l.status}, read ${new Date(r.ts).toLocaleString()}${r.resetsAt ? `, resets ${new Date(r.resetsAt).toLocaleString()}` : ''}${l.runsOutAt ? `, at this pace runs out ${new Date(l.runsOutAt).toLocaleString()}` : ''}).`
      })
      const sum = (key: (r: (typeof d.rows)[number]) => string) => {
        const m = new Map<string, number>()
        for (const r of d.rows) m.set(key(r), (m.get(key(r)) ?? 0) + r.cInput + r.cWrite + r.cRead + r.cOutput)
        return [...m].sort((a, b) => b[1] - a[1])
      }
      const money = (x: [string, number][]) => x.map(([k, v]) => `${k} $${v.toFixed(2)}`).join(', ')
      return [
        ...lim,
        'Costs below are API list-price equivalents, not what the subscription charged.',
        `By project: ${money(sum((r) => r.project))}`,
        `Today $${d.forecast.today.toFixed(2)}; last 7 days $${d.forecast.week.toFixed(2)}; 7 days before $${d.forecast.previousWeek.toFixed(2)}.`,
        `Busiest days: ${money(sum((r) => r.day).slice(0, 5))}`,
        `Recent days: ${money(sum((r) => r.day).sort((a, b) => b[0].localeCompare(a[0])).slice(0, 7))}`,
        ...d.tips
      ].join('\n')
    }
  })
]
