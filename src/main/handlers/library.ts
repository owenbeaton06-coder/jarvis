// Files, videos, the visual workspace and the archive index. What the screens can ask for; the work happens in the services on `jarvis`.
import type { MainEvent } from '@shared/types'
import { shell } from 'electron'
import { z } from 'zod'
import type { Handlers } from '../core/handlers'
import type { JarvisApp } from '../app'
import { arcFilter } from './common'

export function libraryHandlers(jarvis: JarvisApp) {
  const changed = (entity: Extract<MainEvent, { type: 'data-changed' }>['entity']) => jarvis.emit({ type: 'data-changed', entity })
  return {
    'library.status': () => jarvis.library.status(),
    'library.reindex': () => jarvis.library.reindex(),
    'library.search': (q) => jarvis.library.search(q, 20),
    'library.duplicates': () => jarvis.library.duplicates(),
    // Only files in the index (which only covers authorized folders) can be opened from here.
    'library.open': async (id) => {
      const f = jarvis.library.file(id)
      if (!f) throw new Error('That file is no longer in the index.')
      const err = await shell.openPath(f.path)
      if (err) throw new Error(err)
    },
    'library.reveal': (id) => {
      const f = jarvis.library.file(id)
      if (!f) throw new Error('That file is no longer in the index.')
      shell.showItemInFolder(f.path)
    },
    // Video Library
    'video.list': () => jarvis.video.cards(),
    'video.detail': (id: number) => jarvis.video.detail(z.number().int().positive().parse(id)),
    'video.apply': (id: number, refresh?: boolean) => jarvis.video.applications(z.number().int().positive().parse(id), z.boolean().optional().parse(refresh) ?? false),
    'video.ask': (id: number, question: string) => jarvis.video.ask(z.number().int().positive().parse(id), z.string().min(2).max(1000).parse(question)),
    'video.watch': async (source: string, question?: string) => {
      const r = await jarvis.video.watch(z.string().min(3).max(2000).parse(source), { question: z.string().max(1000).optional().parse(question) })
      return { id: r.video.id, title: r.video.title, answer: r.answer, reused: r.reused }
    },
    'video.delete': (id: number) => {
      jarvis.video.delete(z.number().int().positive().parse(id))
      changed('notes')
    },
    'video.downloader': () => ({ installed: jarvis.ytdlp.installed() }),
    'arc.overview': () => jarvis.arcIntel.overview(),
    'arc.search': (q, f) => jarvis.arcIntel.search(z.string().min(2).max(300).parse(q), arcFilter.parse(f ?? {})),
    'arc.ask': (q, f) => jarvis.arcIntel.ask(z.string().min(2).max(300).parse(q), arcFilter.parse(f ?? {})),
    'arc.timeline': (f) => jarvis.arcIntel.timeline(arcFilter.parse(f ?? {})),
    'arc.record': (id) => jarvis.arcIntel.record(z.number().int().parse(id)),
    'arc.health': () => jarvis.arcIntel.health(),
    'arc.recovery': () => jarvis.arcIntel.recovery(),
    'arc.restore': (id) => jarvis.arcIntel.restore(z.number().int().parse(id)),
    'arc.purge': (id) => jarvis.arcIntel.purge(z.number().int().parse(id)),
    'arc.retention': (n) => jarvis.arcIntel.setRetention(z.number().int().min(1).max(3650).parse(n)),
    'arc.backup': () => jarvis.arcIntel.backup(),
    'arc.verify': (name) => jarvis.arcIntel.verify(z.string().max(80).parse(name)),
    'visual.session': () => jarvis.visual.session,
    'visual.create': (spec) => jarvis.visual.create(spec),
    'visual.command': (cmd, target) => jarvis.visual.command(cmd, target ?? 'main'),
    'visual.closeCompare': () => jarvis.visual.closeCompare(),
    'visual.close': () => jarvis.visual.close(),
    'visual.save': (title) => jarvis.visual.save(title),
    'visual.lessons': () => jarvis.repos.visual.list(100),
    // Learn Mode history: every lesson JARVIS built (from the activity log, where the full spec is kept), newest first.
    'visual.history': () => {
      const rows = jarvis.repos.db.$raw
        .prepare("SELECT id, tool, args, created_at AS at FROM activity_log WHERE tool IN ('create_visualization', 'compare_models') AND status = 'ok' ORDER BY id DESC LIMIT 60")
        .all() as { id: number; tool: string; args: string; at: string }[]
      return rows.map((r) => {
        let spec: Record<string, unknown> | null = null
        try {
          spec = (JSON.parse(r.args) as { spec?: Record<string, unknown> }).spec ?? null
        } catch {
          /* truncated (very large custom lesson): listed but not reopenable */
        }
        const tpl = typeof spec?.template === 'string' ? spec.template : null
        const title = typeof spec?.title === 'string' ? spec.title : tpl ? tpl.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase()) : 'Visual lesson'
        return { id: r.id, at: r.at, kind: r.tool === 'compare_models' ? ('compare' as const) : ('lesson' as const), title, level: typeof spec?.level === 'string' ? spec.level : null, spec: r.tool === 'create_visualization' ? spec : null }
      })
    },
    'visual.open': (id) => jarvis.visual.open(id),
    'visual.duplicate': (id) => {
      const l = jarvis.repos.visual.duplicate(id)
      if (!l) throw new Error(`There is no saved lesson #${id}.`)
      return { id: l.id, title: l.title, kind: l.kind, createdAt: l.createdAt, updatedAt: l.updatedAt }
    },
    'visual.delete': (id) => jarvis.visual.delete(id)
  } satisfies Partial<Handlers>
}
