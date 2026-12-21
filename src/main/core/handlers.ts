// RPC handlers that work the same wherever JARVIS's core runs: the Mac app and the server's
// per-user workspaces behind the website. Platform-specific methods (voice, files, macOS
// integrations, account sign-in) are added by each host.
import type { Rpc, RpcMethod } from '@shared/api'
import type { Location, MainEvent, Settings, Weather } from '@shared/types'
import { placeKey, savedPlaces } from '@shared/weather'
import type { Repos } from '../db'
import type { IntelService } from '../intel'
import type { ProviderManager } from '../llm/manager'
import type { Orchestrator } from '../llm/orchestrator'
import type { MemoryService } from '../memory/service'
import type { ToolRegistry } from '../tools/registry'
import { fetchWeather, geocode } from '../integrations/weather'
import { memoryUniverse } from '../memory/universe'
import type { PlaceIndex } from '../integrations/places'
import { fetchHeadlines } from '../integrations/news'
import { CommandCentre, type CommandSources } from './command'
import { ContactsService, contactInput } from './contacts'
import { z } from 'zod'
import { knowledgeGraph, profileView, projectOverview, resetProfile, timeline } from './intelligence'

export type Handlers = { [M in RpcMethod]: (...args: Parameters<Rpc[M]>) => ReturnType<Rpc[M]> | Promise<Awaited<ReturnType<Rpc[M]>>> }

export interface Core {
  repos: Repos
  memory: MemoryService
  orchestrator: Orchestrator
  registry: ToolRegistry
  intel: IntelService
  providers: ProviderManager
  settings: () => Settings
  emit: (e: MainEvent) => void
  /** On-device place list (desktop app); without it suggestions come from the online lookup. */
  placeIndex?: PlaceIndex
  /** Mail, calendar, reminders and Notion for the Command Centre (whatever this host can reach). */
  commandSources?: CommandSources
}
const centres = new WeakMap<object, CommandCentre>()
const contactBooks = new WeakMap<object, ContactsService>()
/** The contacts service for a database (created by coreHandlers). */
export const contactBookFor = (repos: Repos): ContactsService | null => contactBooks.get(repos) ?? null

type Entity = Extract<MainEvent, { type: 'data-changed' }>['entity']

export function coreHandlers(c: Core) {
  const r = c.repos
  const changed = (entity: Entity) => c.emit({ type: 'data-changed', entity })
  // One Command Centre per database (handlers are rebuilt per call; its caches must survive).
  let cc = centres.get(r)
  if (!cc) centres.set(r, (cc = new CommandCentre(r, c.commandSources ?? {}, changed)))
  const centre = cc
  let cb = contactBooks.get(r)
  if (!cb)
    contactBooks.set(
      r,
      (cb = new ContactsService({
        db: r.db.$raw,
        complete: (p) => c.providers.build().complete(p),
        aiReady: () => c.providers.canSend().ok,
        memories: (q) => r.memories.search(q, 12).filter((m) => m.status === 'active').map((m) => m.content),
        changed: () => changed('contacts')
      }))
    )
  const book = cb
  const cid = z.number().int().positive()
  const weatherCache = new Map<string, { at: number; data: Weather }>()
  const weatherFor = async (loc: Location): Promise<Weather> => {
    const key = placeKey(loc)
    const hit = weatherCache.get(key)
    if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.data
    const data = await fetchWeather(loc)
    weatherCache.set(key, { at: Date.now(), data })
    return data
  }
  let newsCache: { at: number; data: Awaited<ReturnType<typeof fetchHeadlines>> } | null = null
  const h = {
    'settings.get': () => c.settings(),
    'provider.status': () => c.providers.status(),
    'provider.test': () => c.providers.verify(true),
    'provider.models': () => c.providers.listModels(),

    'chat.regenerate': (conversationId) => {
      const { blocked } = c.orchestrator.regenerate(conversationId)
      return blocked ? { blocked } : {}
    },
    'chat.history': (conversationId) => {
      const id = conversationId ?? r.conversations.latest()?.id ?? null
      return { conversationId: id, messages: id ? c.orchestrator.history(id) : [] }
    },
    'chat.new': () => ({ conversationId: c.orchestrator.newConversation() }),
    'chat.conversations': () => r.conversations.list(),
    'chat.renameConversation': (id, title) => {
      r.conversations.update(id, { title: title.trim() || 'Session' })
      changed('conversations')
    },
    'chat.deleteConversation': (id) => {
      r.conversations.delete(id)
      r.episodes.deleteForConversation(id)
      changed('conversations')
    },
    'approval.respond': (id, approved) => c.registry.approvals.respond(id, approved),
    'approval.pending': () => c.registry.approvals.list(),

    'memory.list': () => r.memories.list(),
    'memory.search': async (q) => (q.trim() ? (await c.memory.recall(q, { limit: 50, episodes: 0, touch: false })).memories.map(({ score: _s, ...m }) => m) : r.memories.list()),
    'memory.add': async (content, category, opts) => {
      // Typed into the Memory manager by the user: that is explicit approval.
      const res = await c.memory.save(content, { category: category ?? 'fact', source: 'manual', importance: opts?.importance, expires: opts?.expires ?? null, approved: true })
      changed('memories')
      return res.status === 'rejected' ? { status: 'rejected', reason: res.reason } : { status: res.status === 'duplicate' ? 'duplicate' : 'saved', memory: res.memory }
    },
    'memory.update': (id, patch) => {
      const m = c.memory.update(id, patch)
      changed('memories')
      return m
    },
    'memory.delete': (id) => {
      const ok = r.memories.delete(id)
      changed('memories')
      return ok
    },
    'memory.pending': () => r.memories.pending(),
    'memory.approve': (id, mode) => {
      const m = c.memory.approve(id, mode ?? 'replace')
      changed('memories')
      c.emit({ type: 'memory-pending', count: r.memories.pending().length })
      return m
    },
    'memory.episodes': () => r.episodes.list(200),
    'memory.timeline': (o) => r.memories.timeline({ limit: 300, projectId: o?.projectId }),
    'memory.history': (id) => ({ memory: r.memories.get(id), revisions: r.memories.revisions(id) }),
    'memory.universe': () => memoryUniverse(r),
    'memory.engine': async () => ({ semantic: await c.memory.semanticAvailable(), error: c.memory.embedError, episodes: r.episodes.list(100000).length, pending: r.memories.pending().length }),
    'memory.stats': () => ({ memories: r.memories.count(), messages: r.conversations.messageCount(), conversations: r.conversations.list(10000).length }),

    'contacts.list': (o) => book.list(z.object({ q: z.string().max(200).optional(), category: z.string().max(60).optional(), tag: z.string().max(40).optional(), kind: z.enum(['personal', 'professional']).optional(), favorite: z.boolean().optional(), sort: z.enum(['name', 'recent', 'added', 'birthday', 'company']).optional() }).parse(o ?? {})),
    'contacts.get': (id) => book.get(cid.parse(id)),
    'contacts.create': (i) => book.create(contactInput.parse(i)),
    'contacts.update': (id, p) => book.update(cid.parse(id), contactInput.partial().parse(p ?? {})),
    'contacts.delete': (id) => book.remove(cid.parse(id)),
    'contacts.addInteraction': (i) => book.addInteraction(z.object({ contactId: cid, kind: z.enum(['meeting', 'call', 'message', 'email', 'event', 'other']), occurredAt: z.string().max(40), summary: z.string().max(8000) }).parse(i)),
    'contacts.updateInteraction': (id, p) => book.updateInteraction(cid.parse(id), z.object({ kind: z.enum(['meeting', 'call', 'message', 'email', 'event', 'other']).optional(), occurredAt: z.string().max(40).optional(), summary: z.string().max(8000).optional() }).parse(p ?? {})),
    'contacts.deleteInteraction': (id) => book.deleteInteraction(cid.parse(id)),
    'contacts.dashboard': () => book.dashboard(),
    'contacts.categories': () => book.categories(),
    'contacts.addCategory': (n) => book.addCategory(z.string().max(60).parse(n)),
    'contacts.tags': () => book.tags(),
    'contacts.export': (f) => book.exportAll(z.enum(['vcf', 'csv', 'json']).parse(f)),
    'contacts.importPreview': (t) => book.importPreview(z.string().max(20_000_000).parse(t)),
    'contacts.importCommit': (t, m) => book.importCommit(z.string().max(20_000_000).parse(t), z.enum(['skip', 'merge']).parse(m ?? 'skip')),
    'contacts.summarize': (id, fresh) => book.summarize(cid.parse(id), fresh === true),
    'contacts.extract': (id) => book.extract(cid.parse(id)),
    'contacts.ask': (q) => book.ask(z.string().max(600).parse(q)),
    'command.overview': (o) => centre.overview(o),
    'command.seen': () => centre.seen(),
    'command.recommendation': (id, a, h) => centre.recommendation(id, a, h),
    'command.complete': (id) => centre.complete(id),
    'command.postpone': (id, d) => centre.postpone(id, d),
    'command.setLevel': (id, l) => centre.setLevel(id, l),
    'command.addTask': (t) => centre.addTask(t),
    'command.addProject': (n) => centre.addProject(n),
    'command.note': (w) => centre.note(w),
    'tasks.list': (filter) => r.tasks.list(filter ?? 'open'),
    'tasks.add': (t) => {
      const x = r.tasks.add(t)
      changed('tasks')
      if (t.projectId) changed('projects')
      return x
    },
    'tasks.update': (id, patch) => {
      const x = r.tasks.update(id, patch)
      changed('tasks')
      return x
    },
    'tasks.complete': (id, done) => {
      const x = r.tasks.setCompleted(id, done)
      changed('tasks')
      if (x?.projectId) changed('projects')
      return x
    },
    'tasks.search': (q) => r.tasks.search(q),
    'tasks.lists': () => r.tasks.lists(),
    'tasks.delete': (id) => {
      const ok = r.tasks.delete(id)
      changed('tasks')
      return ok
    },

    'notes.list': () => r.notes.list(),
    'notes.search': (q) => r.notes.search(q, 50),
    'notes.add': (n) => {
      const x = r.notes.add(n)
      changed('notes')
      return x
    },
    'notes.update': (id, patch) => {
      const x = r.notes.update(id, patch)
      changed('notes')
      return x
    },
    'notes.categories': () => r.notes.categories(),
    'notes.delete': (id) => {
      const ok = r.notes.delete(id)
      changed('notes')
      return ok
    },

    'timeline.list': (q) => timeline(r, q ?? {}),
    'chat.bookmark': (id, on) => {
      r.conversations.setBookmark(id, on)
      changed('conversations')
    },
    'profile.get': () => profileView(r, c.settings()),
    'profile.reset': (categories) => {
      const n = resetProfile(r, categories)
      changed('memories')
      return n
    },
    'graph.get': () => knowledgeGraph(r),
    'projects.overview': (id) => {
      const p = r.projects.get(id)
      if (!p) throw new Error('That project no longer exists.')
      return projectOverview(r, p)
    },
    'projects.list': (all) => r.projects.list(!!all),
    'projects.add': (p) => {
      const x = r.projects.add(p)
      changed('projects')
      return x
    },
    'projects.update': (id, patch) => {
      const x = r.projects.update(id, patch)
      changed('projects')
      return x
    },
    'projects.delete': (id) => {
      const ok = r.projects.delete(id)
      changed('projects')
      changed('tasks')
      changed('notes')
      return ok
    },
    'notifications.list': () => r.notifications.list(200),
    'notifications.markRead': (id) => {
      r.notifications.markRead(id ?? undefined)
      changed('notifications')
    },
    'notifications.delete': (id) => {
      const ok = r.notifications.delete(id)
      changed('notifications')
      return ok
    },

    'activity.list': () => r.activity.list(500),
    'intel.list': () => r.reports.list(),
    'intel.delete': (id) => {
      const ok = r.reports.delete(id)
      changed('reports')
      return ok
    },
    'intel.cancel': () => c.intel.cancel(),
    'intel.toNote': (id) => {
      const rep = r.reports.get(id)
      if (!rep) throw new Error('Report not found')
      const sources = rep.citations.map((x, i) => `${i + 1}. [${x.title}](${x.url})`).join('\n')
      const n = r.notes.add({ title: rep.title, body: `${rep.body}${sources ? `\n\n## Sources\n${sources}` : ''}`, tags: ['intel', rep.kind], category: 'Research' })
      changed('notes')
      return n
    },
    'tools.list': () => c.registry.info(),

    'weather.current': async () => {
      const loc = c.settings().location
      return loc ? weatherFor(loc) : null
    },
    // One city failing never hides the others.
    'weather.places': () =>
      Promise.all(
        savedPlaces(c.settings()).map((l) =>
          weatherFor(l).then(
            (weather) => ({ key: placeKey(l), weather, error: null }),
            (e: unknown) => ({ key: placeKey(l), weather: null, error: e instanceof Error ? e.message : String(e) })
          )
        )
      ),
    'weather.suggest': async (q) => {
      const text = String(q).trim().slice(0, 80)
      if (text.length < 2) return []
      return c.placeIndex?.suggest(text, c.settings().location) ?? geocode(text)
    },
    'weather.geocode': (q) => geocode(q),
    'news.headlines': async () => {
      if (newsCache && Date.now() - newsCache.at < 15 * 60 * 1000) return newsCache.data
      const data = await fetchHeadlines(c.settings().newsFeeds)
      newsCache = { at: Date.now(), data }
      return data
    }
  } satisfies Partial<Handlers>
  return h
}
