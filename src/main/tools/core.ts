// Memory, tasks and notes: JARVIS's own data, stored in SQLite.
import { z } from 'zod'
import { overviewText, projectOverview } from '../insight/intelligence'
import { defineTool, type Tool } from './registry'
import type { Task } from '@shared/types'

const fmtTask = (t: Task) =>
  `#${t.id} [${t.priority}] ${t.list !== 'Inbox' ? `(${t.list}) ` : ''}${t.title}${t.dueAt ? ` (due ${t.dueAt})` : ''}${t.completedAt ? ` ✓ done ${t.completedAt}` : ''}${t.notes ? ` — ${t.notes}` : ''}`

const isoDate = z
  .string()
  .describe('ISO-8601 date or date-time in the user\'s local time zone, e.g. 2026-11-29T09:00 or 2026-11-29')
  .refine((s) => !Number.isNaN(Date.parse(s)), 'must be a valid ISO-8601 date')

export const coreTools: Tool[] = [
  defineTool({
    name: 'memory_save',
    description:
      'Store a fact about the user in long-term memory: preferences, habits, people, projects, decisions, objectives, workflows or standing instructions. Use when the user says "remember", or shares something clearly worth recalling later. Write it as a standalone third-person statement. Use expires "today" for things that only matter today. Never store passwords, keys or account numbers. Personal details (health, finances, address) go to a review queue for the user to approve.',
    schema: z.object({
      content: z.string().min(3).describe('e.g. "User\'s sister is named Pepper; birthday 12 March."'),
      category: z.enum(['preference', 'habit', 'person', 'project', 'decision', 'objective', 'workflow', 'instruction', 'fact']).default('fact'),
      importance: z.number().int().min(1).max(3).default(2).describe('3 = core/standing instruction or major decision, 2 = normal, 1 = minor'),
      expires: z.string().optional().describe('"today", "week", an ISO date, or omit for permanent'),
      project: z.string().max(80).optional().describe('the project it belongs to, by name (optional; linked automatically when the text names one)')
    }),
    risk: 'safe',
    category: 'memory',
    describe: (i) => ({ title: 'Save memory', detail: i.content }),
    run: async (i, ctx) => {
      if (i.expires && i.expires !== 'today' && i.expires !== 'week' && i.expires !== 'never' && Number.isNaN(Date.parse(i.expires))) return 'Error: expires must be "today", "week", "never" or an ISO date.'
      const project = i.project ? ctx.repos.projects.list().find((p) => p.name.toLowerCase() === i.project!.toLowerCase()) : null
      if (i.project && !project) return `Error: no project named "${i.project}". Projects: ${ctx.repos.projects.list().map((p) => p.name).join(', ') || 'none'}.`
      const r = await ctx.memory.save(i.content, { category: i.category, importance: i.importance, expires: i.expires ?? null, source: 'user', conversationId: ctx.conversationId, projectId: project?.id })
      ctx.emit({ type: 'data-changed', entity: 'memories' })
      switch (r.status) {
        case 'duplicate':
          return { text: `Already remembered (memory #${r.memory.id}: ${r.memory.content}).`, summary: 'Already known' }
        case 'rejected':
          return { text: `Not saved: ${r.reason}`, summary: 'Not saved' }
        case 'pending':
          ctx.emit({ type: 'memory-pending', count: ctx.repos.memories.pending().length })
          return { text: r.conflictsWith ? `Memory #${r.memory.id} contradicts memory #${r.conflictsWith.id} (“${r.conflictsWith.content}”), so it is waiting in Memory → Review for the user to choose. Tell the user.` : `Memory #${r.memory.id} contains ${r.reason} information, so it is waiting for the user's approval in Memory → Review before it is used. Tell the user.`, summary: 'Awaiting your review' }
        default:
          return { text: `Saved as memory #${r.memory.id}${r.memory.expiresAt ? ` (temporary, expires ${r.memory.expiresAt})` : ''}${r.memory.projectId ? ` (project #${r.memory.projectId})` : ''}.${r.superseded ? ` It replaces memory #${r.superseded.id} (“${r.superseded.content}”), which is kept in the history.` : ''}`, summary: r.superseded ? `Updated: ${r.memory.content}` : `Remembered: ${r.memory.content}` }
      }
    }
  }),
  defineTool({
    name: 'memory_search',
    description:
      'Search long-term memory by meaning and keywords, including summaries of earlier conversations (useful for "what did we decide about…", "what was I working on last week"). The most relevant memories are already provided each turn; use this for a deeper or different search.',
    schema: z.object({ query: z.string().min(1), limit: z.number().int().min(1).max(30).default(12) }),
    risk: 'safe',
    category: 'memory',
    describe: (i) => ({ title: 'Search memory', detail: i.query }),
    run: async (i, ctx) => {
      const r = await ctx.memory.recall(i.query, { limit: i.limit, episodes: 4, excludeConversation: ctx.conversationId })
      const lines = [
        ...r.memories.map((m) => `#${m.id} (${m.category}${m.importance === 3 ? ', important' : ''}${m.expiresAt ? `, temporary until ${m.expiresAt}` : ''}${m.verified ? ', confirmed' : ', unconfirmed'}, learned ${m.createdAt.slice(0, 10)}${m.projectId ? `, project ${ctx.repos.projects.get(m.projectId)?.name ?? m.projectId}` : ''}) ${m.content}`),
        ...r.episodes.map((e) => `[conversation ${e.startedAt.slice(0, 10)}] ${e.title}: ${e.summary}`)
      ]
      return lines.length ? lines.join('\n') : 'No matching memories or past conversations.'
    }
  }),
  defineTool({
    name: 'memory_update',
    description: 'Correct or refine an existing memory by id (content, category, importance or expiry) when the user says something has changed.',
    schema: z.object({
      id: z.number().int(),
      content: z.string().min(3).optional(),
      category: z.enum(['preference', 'habit', 'person', 'project', 'decision', 'objective', 'workflow', 'instruction', 'fact']).optional(),
      importance: z.number().int().min(1).max(3).optional(),
      expires: z.string().optional().describe('"today", "week", "never", or an ISO date'),
      reason: z.string().max(200).optional().describe('why it changed, e.g. "user corrected the date"')
    }),
    risk: 'confirm',
    defaultMode: 'auto',
    category: 'memory',
    describe: (i, ctx) => ({ title: 'Update memory', detail: `${ctx.repos.memories.get(i.id)?.content ?? `Memory #${i.id}`}${i.content ? `\n→ ${i.content}` : ''}` }),
    run: async (i, ctx) => {
      if (!ctx.repos.memories.get(i.id)) return `No memory #${i.id}.`
      const { id, ...patch } = i
      const m = ctx.memory.update(id, patch)
      ctx.emit({ type: 'data-changed', entity: 'memories' })
      return m ? `Memory #${m.id} updated: ${m.content}` : `No memory #${id}.`
    }
  }),
  defineTool({
    name: 'memory_forget',
    description: 'Delete a long-term memory by id when the user asks you to forget something or it is wrong.',
    schema: z.object({ id: z.number().int() }),
    risk: 'confirm',
    defaultMode: 'ask',
    category: 'memory',
    describe: (i, ctx) => ({ title: 'Forget memory', detail: ctx.repos.memories.get(i.id)?.content ?? `Memory #${i.id}` }),
    run: async (i, ctx) => {
      const ok = ctx.repos.memories.delete(i.id)
      ctx.emit({ type: 'data-changed', entity: 'memories' })
      return ok ? `Memory #${i.id} deleted.` : `No memory #${i.id}.`
    }
  }),

  defineTool({
    name: 'tasks_list',
    description: "List or search the user's tasks, ordered by priority then due date. Optionally filter to one list, one project, or a search term. With no tasks it also lists the user's projects.",
    schema: z.object({ filter: z.enum(['open', 'done', 'all']).default('open'), list: z.string().optional(), project: z.string().optional(), query: z.string().optional() }),
    risk: 'safe',
    describe: () => ({ title: 'List tasks', detail: '' }),
    run: async (i, ctx) => {
      let t = i.query ? ctx.repos.tasks.search(i.query) : ctx.repos.tasks.list(i.filter, 100)
      if (i.query && i.filter !== 'all') t = t.filter((x) => (i.filter === 'open' ? !x.completedAt : !!x.completedAt))
      if (i.list) t = t.filter((x) => x.list.toLowerCase() === i.list!.toLowerCase())
      const projects = ctx.repos.projects.list()
      if (i.project) {
        const p = ctx.repos.projects.byName(i.project)
        t = p ? t.filter((x) => x.projectId === p.id) : []
      }
      const pname = (id: number | null) => projects.find((p) => p.id === id)?.name
      const projectLine = projects.length ? `\nProjects: ${projects.map((p) => `${p.name} (${p.status}, ${p.openTasks} open)`).join('; ')}` : ''
      return t.length
        ? t.slice(0, 50).map((x) => fmtTask(x) + (x.projectId ? ` · project ${pname(x.projectId)}` : '')).join('\n') + projectLine
        : `No matching tasks. Lists in use: ${ctx.repos.tasks.lists().join(', ') || 'Inbox'}.${projectLine}`
    }
  }),
  defineTool({
    name: 'project_overview',
    description:
      "Everything known about one project: progress, open and recently completed tasks, overdue items, milestones and deadlines, likely blockers, missing information, related decisions from memory, related conversations, notes and research. Use it to answer \"what's left\", \"summarize our progress\" or \"what should I work on next\" — then reason from the data (say so if something is unknown).",
    schema: z.object({ project: z.string().min(1).describe('project name (case-insensitive)') }),
    risk: 'safe',
    describe: (i) => ({ title: 'Project overview', detail: i.project }),
    run: async (i, ctx) => {
      const p = ctx.repos.projects.byName(i.project) ?? ctx.repos.projects.list(true).find((x) => x.name.toLowerCase().includes(i.project.toLowerCase()))
      if (!p) return `No project called “${i.project}”. Projects: ${ctx.repos.projects.list(true).map((x) => x.name).join(', ') || 'none yet'}.`
      return { text: overviewText(projectOverview(ctx.repos, p)), summary: `Overview of ${p.name}` }
    }
  }),
  defineTool({
    name: 'tasks_add',
    description: 'Add a task to the task manager. Use for to-dos; use reminders_create when the user wants a timed notification on their devices.',
    schema: z.object({
      title: z.string().min(1),
      priority: z.enum(['low', 'medium', 'high', 'critical']).default('medium'),
      dueAt: isoDate.optional(),
      notes: z.string().optional(),
      list: z.string().optional().describe('list name, e.g. "Work", "Home"; defaults to Inbox'),
      project: z.string().optional().describe('project name; an existing project is reused, otherwise a new project is created')
    }),
    risk: 'confirm',
    describe: (i) => ({ title: 'Add task', detail: `${i.title} [${i.priority}]${i.dueAt ? ` due ${i.dueAt}` : ''}${i.list ? ` · ${i.list}` : ''}${i.project ? ` · project ${i.project}` : ''}` }),
    run: async (i, ctx) => {
      const project = i.project?.trim() ? (ctx.repos.projects.byName(i.project) ?? ctx.repos.projects.add({ name: i.project })) : null
      const t = ctx.repos.tasks.add({ title: i.title, priority: i.priority, dueAt: i.dueAt ?? null, notes: i.notes ?? null, list: i.list, projectId: project?.id ?? null })
      ctx.emit({ type: 'data-changed', entity: 'tasks' })
      if (project) ctx.emit({ type: 'data-changed', entity: 'projects' })
      return { text: `Added ${fmtTask(t)}`, summary: `Task added: ${t.title}` }
    }
  }),
  defineTool({
    name: 'tasks_update',
    description: 'Change a task\'s title, priority, due date or notes. Pass dueAt as null to clear it.',
    schema: z.object({
      id: z.number().int(),
      title: z.string().optional(),
      priority: z.enum(['low', 'medium', 'high', 'critical']).optional(),
      dueAt: isoDate.nullable().optional(),
      notes: z.string().nullable().optional(),
      list: z.string().optional()
    }),
    risk: 'confirm',
    describe: (i) => ({ title: `Update task #${i.id}`, detail: JSON.stringify(i) }),
    run: async ({ id, ...patch }, ctx) => {
      const t = ctx.repos.tasks.update(id, patch)
      ctx.emit({ type: 'data-changed', entity: 'tasks' })
      return t ? `Updated ${fmtTask(t)}` : `No task #${id}.`
    }
  }),
  defineTool({
    name: 'tasks_complete',
    description: 'Mark a task complete (or reopen it with completed=false). If you only know the title, call tasks_list first to get the id.',
    schema: z.object({ id: z.number().int(), completed: z.boolean().default(true) }),
    risk: 'confirm',
    describe: (i, ctx) => ({ title: i.completed ? 'Complete task' : 'Reopen task', detail: ctx.repos.tasks.get(i.id)?.title ?? `#${i.id}` }),
    run: async (i, ctx) => {
      const t = ctx.repos.tasks.setCompleted(i.id, i.completed)
      ctx.emit({ type: 'data-changed', entity: 'tasks' })
      return t ? { text: `${i.completed ? 'Completed' : 'Reopened'} ${fmtTask(t)}`, summary: `${i.completed ? 'Done' : 'Reopened'}: ${t.title}` } : `No task #${i.id}.`
    }
  }),
  defineTool({
    name: 'tasks_delete',
    description: 'Permanently delete a task. Prefer tasks_complete for finished work.',
    schema: z.object({ id: z.number().int() }),
    risk: 'confirm',
    defaultMode: 'ask',
    describe: (i, ctx) => ({ title: 'Delete task', detail: ctx.repos.tasks.get(i.id)?.title ?? `#${i.id}` }),
    run: async (i, ctx) => {
      const ok = ctx.repos.tasks.delete(i.id)
      ctx.emit({ type: 'data-changed', entity: 'tasks' })
      return ok ? `Task #${i.id} deleted.` : `No task #${i.id}.`
    }
  }),

  defineTool({
    name: 'notes_create',
    description: 'Create a note in JARVIS\'s notebook (markdown body). Good for research summaries, meeting notes, ideas.',
    schema: z.object({ title: z.string().min(1), body: z.string(), tags: z.array(z.string()).default([]), category: z.string().optional().describe('e.g. Research, Meetings, Ideas; defaults to General') }),
    risk: 'confirm',
    describe: (i) => ({ title: 'Create note', detail: `${i.title}${i.category ? ` · ${i.category}` : ''}` }),
    run: async (i, ctx) => {
      const n = ctx.repos.notes.add(i)
      ctx.emit({ type: 'data-changed', entity: 'notes' })
      return { text: `Created note #${n.id} "${n.title}".`, summary: `Note: ${n.title}` }
    }
  }),
  defineTool({
    name: 'notes_search',
    description: 'Full-text search of saved notes. Returns ids, titles and a snippet. Use an empty query to list recent notes.',
    schema: z.object({ query: z.string().default('') }),
    risk: 'safe',
    describe: (i) => ({ title: 'Search notes', detail: i.query }),
    run: async (i, ctx) => {
      const r = i.query ? ctx.repos.notes.search(i.query, 10) : ctx.repos.notes.list(10)
      return r.length ? r.map((n) => `#${n.id} "${n.title}" (${n.category}) [${n.tags.join(', ')}] ${n.body.slice(0, 160).replace(/\s+/g, ' ')}`).join('\n') : 'No notes found.'
    }
  }),
  defineTool({
    name: 'notes_get',
    description: 'Read the full text of a note by id (for summarizing or editing).',
    schema: z.object({ id: z.number().int() }),
    risk: 'safe',
    describe: (i) => ({ title: 'Read note', detail: `#${i.id}` }),
    run: async (i, ctx) => {
      const n = ctx.repos.notes.get(i.id)
      return n ? `# ${n.title}\nTags: ${n.tags.join(', ') || 'none'}\nUpdated: ${n.updatedAt}\n\n${n.body}` : `No note #${i.id}.`
    }
  }),
  defineTool({
    name: 'notes_update',
    description: 'Replace a note\'s title, body or tags. To append, read it first and send the full new body.',
    schema: z.object({ id: z.number().int(), title: z.string().optional(), body: z.string().optional(), tags: z.array(z.string()).optional(), category: z.string().optional() }),
    risk: 'confirm',
    describe: (i, ctx) => ({ title: 'Update note', detail: ctx.repos.notes.get(i.id)?.title ?? `#${i.id}` }),
    run: async ({ id, ...patch }, ctx) => {
      const n = ctx.repos.notes.update(id, patch)
      ctx.emit({ type: 'data-changed', entity: 'notes' })
      return n ? `Updated note #${id}.` : `No note #${id}.`
    }
  }),
  defineTool({
    name: 'notes_delete',
    description: 'Permanently delete a note.',
    schema: z.object({ id: z.number().int() }),
    risk: 'confirm',
    defaultMode: 'ask',
    describe: (i, ctx) => ({ title: 'Delete note', detail: ctx.repos.notes.get(i.id)?.title ?? `#${i.id}` }),
    run: async (i, ctx) => {
      const ok = ctx.repos.notes.delete(i.id)
      ctx.emit({ type: 'data-changed', entity: 'notes' })
      return ok ? `Note #${i.id} deleted.` : `No note #${i.id}.`
    }
  })
]
