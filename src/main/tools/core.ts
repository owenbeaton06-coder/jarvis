// Memory, tasks and notes: JARVIS's own data, stored in SQLite.
import { z } from 'zod'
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
      'Store a durable fact about the user (preferences, people, projects, routines, standing instructions) in long-term memory. Use when the user says "remember", or when they share something clearly worth recalling in future sessions. Write it as a standalone third-person statement.',
    schema: z.object({
      content: z.string().min(3).describe('e.g. "User\'s sister is named Pepper; birthday 12 March."'),
      category: z.enum(['preference', 'person', 'project', 'routine', 'instruction', 'fact']).default('fact')
    }),
    risk: 'safe',
    describe: (i) => ({ title: 'Save memory', detail: i.content }),
    run: async (i, ctx) => {
      const dupes = ctx.repos.memories.search(i.content, 3).filter((m) => m.content.toLowerCase() === i.content.toLowerCase())
      if (dupes.length) return { text: `Already remembered (memory #${dupes[0].id}).`, summary: 'Already known' }
      const m = ctx.repos.memories.add(i.content, { category: i.category, source: 'user', conversationId: ctx.conversationId })
      ctx.emit({ type: 'data-changed', entity: 'memories' })
      return { text: `Saved as memory #${m.id}.`, summary: `Remembered: ${m.content}` }
    }
  }),
  defineTool({
    name: 'memory_search',
    description: 'Search long-term memory for facts about the user. Relevant memories are already provided each turn; use this for a deeper or different search.',
    schema: z.object({ query: z.string().min(1) }),
    risk: 'safe',
    describe: (i) => ({ title: 'Search memory', detail: i.query }),
    run: async (i, ctx) => {
      const r = ctx.repos.memories.search(i.query, 12)
      return r.length ? r.map((m) => `#${m.id} (${m.category}) ${m.content}`).join('\n') : 'No matching memories.'
    }
  }),
  defineTool({
    name: 'memory_forget',
    description: 'Delete a long-term memory by id when the user asks you to forget something or it is wrong.',
    schema: z.object({ id: z.number().int() }),
    risk: 'confirm',
    defaultMode: 'ask',
    describe: (i, ctx) => ({ title: 'Forget memory', detail: ctx.repos.memories.get(i.id)?.content ?? `Memory #${i.id}` }),
    run: async (i, ctx) => {
      const ok = ctx.repos.memories.delete(i.id)
      ctx.emit({ type: 'data-changed', entity: 'memories' })
      return ok ? `Memory #${i.id} deleted.` : `No memory #${i.id}.`
    }
  }),

  defineTool({
    name: 'tasks_list',
    description: "List or search the user's tasks, ordered by priority then due date. Optionally filter to one list (project) or a search term.",
    schema: z.object({ filter: z.enum(['open', 'done', 'all']).default('open'), list: z.string().optional(), query: z.string().optional() }),
    risk: 'safe',
    describe: () => ({ title: 'List tasks', detail: '' }),
    run: async (i, ctx) => {
      let t = i.query ? ctx.repos.tasks.search(i.query) : ctx.repos.tasks.list(i.filter, 100)
      if (i.query && i.filter !== 'all') t = t.filter((x) => (i.filter === 'open' ? !x.completedAt : !!x.completedAt))
      if (i.list) t = t.filter((x) => x.list.toLowerCase() === i.list!.toLowerCase())
      return t.length ? t.slice(0, 50).map(fmtTask).join('\n') : `No matching tasks. Lists in use: ${ctx.repos.tasks.lists().join(', ') || 'Inbox'}.`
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
      list: z.string().optional().describe('project/list name, e.g. "Work", "Home"; defaults to Inbox')
    }),
    risk: 'confirm',
    describe: (i) => ({ title: 'Add task', detail: `${i.title} [${i.priority}]${i.dueAt ? ` due ${i.dueAt}` : ''}${i.list ? ` · ${i.list}` : ''}` }),
    run: async (i, ctx) => {
      const t = ctx.repos.tasks.add({ title: i.title, priority: i.priority, dueAt: i.dueAt ?? null, notes: i.notes ?? null, list: i.list })
      ctx.emit({ type: 'data-changed', entity: 'tasks' })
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
