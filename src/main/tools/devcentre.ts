// The Development Centre for JARVIS's conversation and voice: see what the engineering agents are doing,
// open the Development Centre, and start an engineering task (Architect plans → you approve the plan in
// the Development Centre → Claude Code implements → diagnostics, tests and review → report). Starting a
// task always asks you first; implementation never starts without your plan approval.
import { basename } from 'node:path'
import { z } from 'zod'
import { defineTool, type Tool, type ToolContext } from './registry'

const dev = (ctx: ToolContext) => {
  if (!ctx.devcentre) throw new Error('The Development Centre runs in the JARVIS Mac app.')
  return ctx.devcentre
}

export const devcentreTools: Tool[] = [
  defineTool({
    name: 'dev_centre',
    description:
      'JARVIS Development Centre (the built-in IDE with Claude Code agents). op "status": projects, running agents, tasks and what needs approval. op "open": show the Development Centre. op "start_task": start an engineering task in a project you opened there (the Architect Agent plans it; nothing is changed until the user approves the plan in the Development Centre).',
    schema: z.object({ op: z.enum(['status', 'open', 'start_task']), objective: z.string().min(3).max(4000).optional(), project: z.string().max(300).optional().describe('Project name or folder; optional when only one project is open'), mode: z.enum(['approval', 'autonomous']).optional() }),
    risk: 'confirm',
    defaultMode: 'ask',
    category: 'engineering',
    describe: (i) => ({ title: i.op === 'start_task' ? 'Start an engineering task' : `Development Centre: ${i.op}`, detail: i.objective ?? i.project ?? '' }),
    run: async (i, ctx) => {
      const d = dev(ctx)
      const projects = d.projects()
      if (i.op === 'open') {
        ctx.emit({ type: 'navigate', target: 'view:dev' })
        return 'Opened the Development Centre.'
      }
      if (i.op === 'status') {
        const lines = projects.map((p) => {
          const tasks = d.tasks(p.root).slice(0, 5)
          return `• ${p.name}${tasks.length ? `\n${tasks.map((t) => `   – #${t.id} ${t.objective.slice(0, 80)}: ${t.stage}`).join('\n')}` : ''}`
        })
        const agents = d.agents.list().filter((a) => ['starting', 'thinking', 'running-tool', 'waiting-approval'].includes(a.status))
        return [`Projects: ${projects.length}`, ...lines, `Agents working: ${agents.length}${agents.length ? ` (${agents.map((a) => `${a.role} in ${basename(a.root)}: ${a.activity}`).join('; ')})` : ''}`, `Waiting for approval: ${agents.filter((a) => a.status === 'waiting-approval').length}`].join('\n')
      }
      if (!i.objective) throw new Error('Say what the task should achieve.')
      const want = i.project?.toLowerCase()
      const p = want ? projects.find((x) => x.name.toLowerCase() === want || x.root.toLowerCase() === want || x.root.toLowerCase().endsWith(`/${want}`)) : projects.length === 1 ? projects[0] : null
      if (!p) throw new Error(projects.length ? `Which project? ${projects.map((x) => x.name).join(', ')}` : 'No project is open in the Development Centre yet.')
      const t = d.createTask(p.root, i.objective, i.mode ?? 'approval')
      ctx.emit({ type: 'navigate', target: 'view:dev' })
      return `Task #${t.id} started in ${p.name}: the Architect Agent is planning it. Approve the plan in the Development Centre (AI Agents) to let Claude Code implement it.`
    }
  })
]
