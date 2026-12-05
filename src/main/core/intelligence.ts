// The shared intelligence views: one place that reads across conversations, memory, tasks, notes,
// projects and research, so every surface (timeline, profile, knowledge graph, project intelligence,
// and the assistant's own tools) sees the same picture. Connections are only drawn from explicit
// evidence: an assignment, the conversation something was saved in, or a literal mention of a name.
import type { GraphEdge, GraphNode, Memory, MemoryCategory, ProfileView, Project, ProjectOverview, Task, TimelineItem, TimelineQuery } from '@shared/types'
import type { Repos } from '../db'

const localNow = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16)
const clip = (s: string | null | undefined, n = 220) => (s ? (s.length > n ? s.slice(0, n - 1) + '…' : s) : null)

/** Whole-word, case-insensitive mention of a name (short or generic names are ignored). */
export function mentions(text: string | null | undefined, name: string): boolean {
  if (!text || name.trim().length < 3) return false
  const esc = name.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(^|[^\\p{L}\\p{N}])${esc}([^\\p{L}\\p{N}]|$)`, 'iu').test(text)
}

export function timeline(r: Repos, q: TimelineQuery = {}): { items: TimelineItem[]; upcoming: TimelineItem[] } {
  const db = r.db.$raw
  const projects = r.projects.list(true)
  const projectOf = (text: string | null | undefined): number | null => projects.find((p) => mentions(text, p.name))?.id ?? null
  const episodes = new Map(r.episodes.list(2000).map((e) => [e.conversationId, e]))
  const items: TimelineItem[] = []

  // Conversations (with their summaries), optionally matched by message content.
  let matched: Map<number, string> | null = null
  const text = q.q?.trim()
  if (text) {
    matched = new Map()
    const rows = db.prepare("SELECT conversation_id AS c, text FROM messages WHERE text LIKE ? ESCAPE '\\' ORDER BY id DESC LIMIT 400").all(`%${text.replace(/[%_\\]/g, (m) => '\\' + m)}%`) as { c: number; text: string }[]
    for (const row of rows) {
      if (matched.has(row.c)) continue
      const i = row.text.toLowerCase().indexOf(text.toLowerCase())
      matched.set(row.c, (i > 40 ? '…' : '') + row.text.slice(Math.max(0, i - 40), i + 120).replace(/\s+/g, ' ') + '…')
    }
  }
  for (const c of r.conversations.list(2000)) {
    if (c.title.startsWith('Intel: ')) continue
    const ep = episodes.get(c.id)
    items.push({ key: `c${c.id}`, kind: 'conversation', title: ep?.title || c.title, detail: clip(ep?.summary), at: c.updatedAt, ref: { type: 'conversation', id: c.id }, projectId: projectOf(`${c.title} ${ep?.summary ?? ''}`), bookmarked: !!c.bookmarked, snippet: matched?.get(c.id) })
  }
  // Decisions and goals, and things the user explicitly saved.
  for (const m of r.memories.list(5000)) {
    if (m.status !== 'active') continue
    const decision = m.category === 'decision' || m.category === 'objective'
    if (!decision && m.source === 'extracted') continue
    items.push({ key: `m${m.id}`, kind: decision ? 'decision' : 'saved', title: m.content, detail: decision ? (m.category === 'objective' ? 'Goal' : 'Decision') : `Saved · ${m.category}`, at: m.createdAt, ref: { type: 'memory', id: m.id }, projectId: projectOf(m.content) })
  }
  for (const t of r.tasks.list('done', 1000)) items.push({ key: `t${t.id}`, kind: 'task-done', title: t.title, detail: t.list !== 'Inbox' ? t.list : null, at: t.completedAt!, ref: { type: 'task', id: t.id }, projectId: t.projectId })
  for (const p of projects) items.push({ key: `p${p.id}`, kind: 'project', title: p.name, detail: `${p.status} · ${p.openTasks} open, ${p.doneTasks} done`, at: p.updatedAt, ref: { type: 'project', id: p.id }, projectId: p.id })
  for (const rep of r.reports.list(500)) if (rep.status === 'done') items.push({ key: `r${rep.id}`, kind: 'research', title: rep.title, detail: clip(rep.body.replace(/[#*_>`]/g, ''), 180), at: rep.updatedAt, ref: { type: 'report', id: rep.id }, projectId: projectOf(`${rep.title} ${rep.query}`) })
  for (const n of r.notes.list(1000)) items.push({ key: `n${n.id}`, kind: 'note', title: n.title, detail: clip(n.body, 160), at: n.createdAt, ref: { type: 'note', id: n.id }, projectId: n.projectId ?? projectOf(n.title) })

  // Deadlines ahead (and overdue) are shown separately.
  const now = localNow()
  const upcoming: TimelineItem[] = r.tasks
    .list('open', 500)
    .filter((t) => t.dueAt)
    .map((t) => ({ key: `d${t.id}`, kind: 'deadline' as const, title: t.title, detail: t.dueAt! < now ? 'Overdue' : `Due · ${t.priority}`, at: t.dueAt!, ref: { type: 'task' as const, id: t.id }, projectId: t.projectId }))
    .sort((a, b) => a.at.localeCompare(b.at))
    .slice(0, 30)

  const lower = text?.toLowerCase()
  const keep = (i: TimelineItem) =>
    (!q.kinds?.length || q.kinds.includes(i.kind)) &&
    (!q.projectId || i.projectId === q.projectId) &&
    (!q.bookmarkedOnly || i.bookmarked) &&
    (!q.from || i.at >= q.from) &&
    (!q.to || i.at <= q.to + '￿') &&
    (!lower || !!i.snippet || i.title.toLowerCase().includes(lower) || !!i.detail?.toLowerCase().includes(lower))
  return { items: items.filter(keep).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 400), upcoming: upcoming.filter((i) => !q.projectId || i.projectId === q.projectId) }
}

const PROFILE_GROUPS: [MemoryCategory, string][] = [
  ['preference', 'Communication and preferences'],
  ['instruction', 'Standing instructions'],
  ['habit', 'Habits and routines'],
  ['workflow', 'Workflows'],
  ['objective', 'Goals'],
  ['project', 'Projects (from conversation)'],
  ['person', 'People'],
  ['fact', 'Facts about you']
]

export function profileView(r: Repos, settings: { userName: string; profile: ProfileView['profile'] }): ProfileView {
  const all = r.memories.list(5000).filter((m) => m.status === 'active')
  const since = new Date(Date.now() - 90 * 86400000).toISOString()
  const tools = r.db.$raw.prepare("SELECT tool, count(*) AS n FROM activity_log WHERE created_at >= ? AND status = 'ok' GROUP BY tool ORDER BY n DESC LIMIT 12").all(since) as { tool: string; n: number }[]
  return {
    name: settings.userName,
    profile: settings.profile,
    learned: PROFILE_GROUPS.map(([category, label]) => ({ category, label, items: all.filter((m) => m.category === category).sort((a, b) => b.importance - a.importance || b.updatedAt.localeCompare(a.updatedAt)) })),
    toolsUsed: tools.map((t) => ({ tool: t.tool, count: t.n })),
    recentTopics: r.episodes.list(12).map((e) => ({ title: e.title, at: e.updatedAt, conversationId: e.conversationId }))
  }
}

/** Forget what JARVIS learned in the chosen categories (the user confirms in the interface first). */
export function resetProfile(r: Repos, categories: MemoryCategory[]): number {
  let n = 0
  for (const m of r.memories.list(5000)) if (categories.includes(m.category as MemoryCategory) && r.memories.delete(m.id)) n++
  return n
}

export function knowledgeGraph(r: Repos): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const nodes = new Map<string, GraphNode>()
  const edges: GraphEdge[] = []
  const add = (n: GraphNode) => nodes.set(n.id, n)
  const link = (source: string, target: string, kind: GraphEdge['kind']) => nodes.has(source) && nodes.has(target) && source !== target && edges.push({ source, target, kind })
  const projects = r.projects.list(false)
  for (const p of projects) add({ id: `project:${p.id}`, type: 'project', label: p.name, detail: p.description || null, ref: { type: 'project', id: p.id } })
  const convs = r.conversations.list(150).filter((c) => !c.title.startsWith('Intel: '))
  const episodes = new Map(r.episodes.list(500).map((e) => [e.conversationId, e]))
  for (const c of convs) add({ id: `conversation:${c.id}`, type: 'conversation', label: episodes.get(c.id)?.title || c.title, detail: clip(episodes.get(c.id)?.summary), ref: { type: 'conversation', id: c.id } })
  const tasks = [...r.tasks.list('open', 300), ...r.tasks.list('done', 100)]
  for (const t of tasks) add({ id: `task:${t.id}`, type: 'task', label: t.title, detail: t.completedAt ? 'Done' : t.dueAt ? `Due ${t.dueAt}` : null, ref: { type: 'task', id: t.id } })
  const notes = r.notes.list(300)
  for (const n of notes) add({ id: `note:${n.id}`, type: 'note', label: n.title, detail: clip(n.body, 140), ref: { type: 'note', id: n.id } })
  const memories = r.memories.list(400).filter((m) => m.status === 'active')
  for (const m of memories) add({ id: `memory:${m.id}`, type: m.category === 'person' ? 'person' : 'memory', label: clip(m.content, 60)!, detail: m.content, ref: { type: 'memory', id: m.id } })
  const reports = r.reports.list(100).filter((x) => x.status === 'done')
  for (const x of reports) add({ id: `research:${x.id}`, type: 'research', label: x.title, detail: clip(x.query, 140), ref: { type: 'report', id: x.id } })

  for (const t of tasks) if (t.projectId) link(`task:${t.id}`, `project:${t.projectId}`, 'belongs')
  for (const n of notes) if (n.projectId) link(`note:${n.id}`, `project:${n.projectId}`, 'belongs')
  for (const m of memories) if (m.conversationId) link(`memory:${m.id}`, `conversation:${m.conversationId}`, 'learned-in')
  for (const x of reports) if (x.conversationId) link(`research:${x.id}`, `conversation:${x.conversationId}`, 'from')
  for (const p of projects) {
    for (const m of memories) if (mentions(m.content, p.name)) link(`memory:${m.id}`, `project:${p.id}`, 'mentions')
    for (const c of convs) if (mentions(`${c.title} ${episodes.get(c.id)?.summary ?? ''}`, p.name)) link(`conversation:${c.id}`, `project:${p.id}`, 'mentions')
    for (const x of reports) if (mentions(`${x.title} ${x.query}`, p.name)) link(`research:${x.id}`, `project:${p.id}`, 'mentions')
    for (const n of notes) if (!n.projectId && mentions(`${n.title} ${n.body}`, p.name)) link(`note:${n.id}`, `project:${p.id}`, 'mentions')
  }
  return { nodes: [...nodes.values()], edges }
}

const BLOCKED = /\b(blocked|waiting (?:on|for)|depends on|stuck|need(?:s)? (?:input|approval|access) from)\b/i

export function projectOverview(r: Repos, project: Project): ProjectOverview {
  const now = localNow()
  const all = r.tasks.list('all', 2000).filter((t) => t.projectId === project.id)
  const open = all.filter((t) => !t.completedAt).sort((a, b) => (a.dueAt ?? '9').localeCompare(b.dueAt ?? '9'))
  const done = all.filter((t) => t.completedAt).sort((a, b) => b.completedAt!.localeCompare(a.completedAt!))
  const overdue = open.filter((t) => t.dueAt && t.dueAt < now)
  const upcoming = [
    ...open.filter((t) => t.dueAt && t.dueAt >= now).map((t) => ({ title: t.title, dueAt: t.dueAt!, kind: 'task' as const })),
    ...project.milestones.filter((m) => !m.done && m.dueAt).map((m) => ({ title: m.title, dueAt: m.dueAt!, kind: 'milestone' as const })),
    ...(project.dueAt ? [{ title: `${project.name} due`, dueAt: project.dueAt, kind: 'project' as const }] : [])
  ].sort((a, b) => a.dueAt.localeCompare(b.dueAt))
  const blockers = [
    ...open.filter((t) => BLOCKED.test(`${t.title} ${t.notes ?? ''}`)).map((t) => ({ title: t.title, reason: 'Marked as blocked or waiting' })),
    ...overdue.map((t) => ({ title: t.title, reason: `Overdue since ${t.dueAt}` }))
  ]
  const missing: string[] = []
  if (!project.description.trim()) missing.push('No description of what the project is for')
  if (!project.dueAt && !project.milestones.length) missing.push('No deadline or milestones')
  const undated = open.filter((t) => !t.dueAt).length
  if (undated) missing.push(`${undated} open task${undated === 1 ? ' has' : 's have'} no due date`)
  if (!all.length) missing.push('No tasks yet')
  const memories = r.memories.list(5000).filter((m: Memory) => m.status === 'active' && mentions(m.content, project.name))
  const episodes = r.episodes.list(1000).filter((e) => mentions(`${e.title} ${e.summary}`, project.name))
  return {
    project,
    progress: { done: done.length, open: open.length, percent: all.length ? Math.round((done.length / all.length) * 100) : null },
    open,
    recentlyDone: done.slice(0, 10),
    overdue,
    upcoming: upcoming.slice(0, 15),
    blockers,
    missing,
    notes: r.notes.list(1000).filter((n) => n.projectId === project.id || mentions(n.title, project.name)).map((n) => ({ id: n.id, title: n.title })),
    decisions: memories.map((m) => ({ id: m.id, content: m.content, createdAt: m.createdAt })),
    conversations: episodes.map((e) => ({ id: e.conversationId, title: e.title, at: e.updatedAt })),
    research: r.reports.list(500).filter((x) => x.status === 'done' && mentions(`${x.title} ${x.query}`, project.name)).map((x) => ({ id: x.id, title: x.title }))
  }
}

/** Plain-text form for the assistant (project_overview tool). */
export function overviewText(o: ProjectOverview): string {
  const t = (x: Task) => `- ${x.title}${x.dueAt ? ` (due ${x.dueAt})` : ''}${x.priority !== 'medium' ? ` [${x.priority}]` : ''}`
  const lines = [
    `Project: ${o.project.name} (${o.project.status})${o.project.dueAt ? ` · due ${o.project.dueAt}` : ''}`,
    o.project.description ? `Purpose: ${o.project.description}` : '',
    `Progress: ${o.progress.done} done, ${o.progress.open} open${o.progress.percent !== null ? ` (${o.progress.percent}%)` : ''}`,
    o.project.milestones.length ? `Milestones:\n${o.project.milestones.map((m) => `- [${m.done ? 'x' : ' '}] ${m.title}${m.dueAt ? ` (due ${m.dueAt})` : ''}`).join('\n')}` : '',
    o.open.length ? `Open tasks:\n${o.open.map(t).join('\n')}` : 'Open tasks: none',
    o.recentlyDone.length ? `Recently completed:\n${o.recentlyDone.slice(0, 6).map((x) => `- ${x.title} (${x.completedAt?.slice(0, 10)})`).join('\n')}` : '',
    o.blockers.length ? `Possible blockers:\n${o.blockers.map((b) => `- ${b.title}: ${b.reason}`).join('\n')}` : '',
    o.upcoming.length ? `Upcoming:\n${o.upcoming.map((u) => `- ${u.dueAt}: ${u.title} (${u.kind})`).join('\n')}` : '',
    o.missing.length ? `Missing information:\n${o.missing.map((m) => `- ${m}`).join('\n')}` : '',
    o.decisions.length ? `Relevant decisions and notes from memory:\n${o.decisions.slice(0, 10).map((d) => `- ${d.content}`).join('\n')}` : '',
    o.conversations.length ? `Related conversations:\n${o.conversations.slice(0, 6).map((c) => `- ${c.title} (${c.at.slice(0, 10)})`).join('\n')}` : '',
    o.notes.length ? `Notes: ${o.notes.map((n) => n.title).join('; ')}` : '',
    o.research.length ? `Research: ${o.research.map((x) => x.title).join('; ')}` : ''
  ]
  return lines.filter(Boolean).join('\n\n')
}
