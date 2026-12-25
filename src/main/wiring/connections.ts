// Notion, plugins, calls and messages, and the web: what each service is given when JARVIS starts. app.ts decides the order.
import { NotionIntel } from '../notion/service'
import { shell } from 'electron'
import { PluginManager } from '../plugins/manager'
import { ElectronProvider } from '../web/electronProvider'
import { Tavily } from '../integrations/tavily'
import { Orchestrator } from '../llm/orchestrator'
import { OPERATOR_PROMPT, WebService } from '../web/service'
import type { MainEvent } from '@shared/types'
import { join } from 'node:path'
import { workerMessages } from '../comms/imessage'
import createMessagesWorker from '../comms/messages.worker?nodeWorker'
import { createCommsModule } from '../comms/module'
import type { JarvisApp } from '../app'

export function notionDeps(jarvis: JarvisApp): ConstructorParameters<typeof NotionIntel>[0] {
  return {
    db: jarvis.repos.db.$raw,
    client: () => jarvis.plugins?.notion() ?? null,
    tokenFrom: () => jarvis.vault.source('notion'),
    model: () => jarvis.memory.embeddingModel(),
    changed: () => jarvis.emit({ type: 'data-changed', entity: 'notion' }),
    synced: (r) => {
      if (!r.fresh.length && !r.updated.length && !r.removed.length) return
      jarvis.knowledge?.nudge(['notion', 'notionlink'])
      if (r.first) return // the first look is not a change
      const data = { added: r.fresh.length, updated: r.updated.length, removed: r.removed.length, pages: [...new Set([...r.fresh, ...r.updated])].slice(0, 5).map((id) => jarvis.notion.item(id)?.title ?? '').filter(Boolean).join(', ') }
      void jarvis.autonomy?.trigger('notion.changed', data)
      void jarvis.workforce?.wf.onEvent('notion.changed', data)
    },
    ai: { info: () => { const c = jarvis.providers.canSend(); return { ready: c.ok, label: c.ok ? `your AI (${jarvis.provider().model})` : '' } }, complete: (p) => jarvis.provider().complete(p) },
    remember: (text) => jarvis.memory.save(text, { category: 'fact', source: 'user', importance: 0.5, approved: true }),
    log: jarvis.log
  }
}

export function pluginsDeps(jarvis: JarvisApp): ConstructorParameters<typeof PluginManager>[0] {
  return {
    notionIntel: () => jarvis.notion,
    notionBase: process.env.JARVIS_USER_DATA ? process.env.JARVIS_NOTION_URL : undefined,
    repos: jarvis.repos,
    vault: jarvis.vault,
    settings: () => jarvis.settings,
    updateSettings: (patch) => {
      jarvis.repos.settings.update(patch)
      jarvis.emit({ type: 'data-changed', entity: 'settings' })
    },
    gmail: jarvis.google,
    calendar: jarvis.googleCalendar,
    native: jarvis.native,
    openExternal: (url) => shell.openExternal(url),
    log: jarvis.log,
    changed: (entity) => jarvis.emit({ type: 'data-changed', entity }),
    requestCalendar: () => jarvis.requestMacAccess('calendar')
  }
}

export function webDeps(jarvis: JarvisApp): ConstructorParameters<typeof WebService>[0] {
  const emit = (e: MainEvent): void => jarvis.emit(e)
  const { paths } = jarvis
  return {
    db: jarvis.repos.db.$raw,
    provider: new ElectronProvider({
      frame: (frame) => {
        for (const w of [jarvis.window, ...jarvis.webPopouts.values()]) if (w && !w.isDestroyed()) w.webContents.send('event', { type: 'web-frame', frame })
        for (const wc of jarvis.frameSinks) if (!wc.isDestroyed()) wc.send('event', { type: 'web-frame', frame })
      },
      openPopout: (sessionId, title, onClosed) => {
        const w = jarvis.openRoute?.(`web-live/${sessionId}`, { title: `JARVIS browser — ${title}`, width: 1280, height: 860 })
        if (!w) return onClosed()
        jarvis.webPopouts.set(sessionId, w)
        w.on('closed', () => {
          jarvis.webPopouts.delete(sessionId)
          onClosed()
        })
      }
    }),
    emit,
    approvals: jarvis.registry.approvals,
    mode: () => jarvis.settings.browser.mode,
    dataDir: paths.dataDir,
    log: jarvis.log,
    notify: (title, body, level) => jarvis.notifier.notify(title, body, 'web-monitor', level),
    look: async (jpeg, question, signal) => (await jarvis.vision.analyze([{ data: jpeg.toString('base64'), mediaType: 'image/jpeg', label: 'web page screenshot' }], question, signal, 'screen')).answer,
    searchApi: (q, n, signal) => {
      const key = jarvis.vault.get('tavily')
      return key ? new Tavily(key).search(q, { maxResults: n }, signal).then((r) => r.map((x) => ({ title: x.title, url: x.url }))) : null
    },
    compose: (p) => jarvis.provider().complete(p),
    aiReady: () => jarvis.providers.canSend(),
    stockfish: () => {
      const e = jarvis.chess.engine
      if (!e.ready) return null
      return {
        ready: true,
        name: e.status().name ?? 'Stockfish',
        best: async (fen, signal) => {
          const a = await e.analyse(fen, { depth: 12, signal })
          if (!a.bestmove || !a.bestSan) throw new Error('Stockfish returned no move.')
          const sc = a.lines[0]?.score as { cp?: number | null; mate?: number | null } | undefined
          return { uci: a.bestmove, san: a.bestSan, score: sc?.mate != null ? `mate in ${Math.abs(sc.mate)}` : sc?.cp != null ? (sc.cp / 100).toFixed(2) : '?' }
        }
      }
    },
    runAgent: async ({ title, prompt, signal, bind }) => {
      const conversationId = jarvis.repos.conversations.create(title, { origin: 'agent' }).id
      bind(conversationId)
      const allowed = (n: string) => n.startsWith('web_') && !['web_task', 'web_sessions', 'web_monitor', 'web_save'].includes(n)
      const o = new Orchestrator({ repos: jarvis.repos, registry: jarvis.registry, provider: () => jarvis.provider(), settings: () => jarvis.settings, emit: () => undefined, speech: () => null, gate: () => jarvis.providers.canSend(), log: jarvis.log, memory: jarvis.memory, recall: false, toolFilter: (n) => (allowed(n) ? null : 'the web operator may only use the browser tools'), systemExtra: OPERATOR_PROMPT, alwaysGroups: () => ['web'], origin: 'web-operator' })
      signal.addEventListener('abort', () => o.cancel(), { once: true })
      await o.send(prompt, { conversationId }).done
      const last = o.history(conversationId).at(-1)
      return last && last.role === 'assistant' ? last.text : ''
    },
    reports: {
      create: (title, query, body, citations) => {
        const r = jarvis.repos.reports.create({ title, kind: 'web', query })
        jarvis.repos.reports.finish(r.id, { status: 'done', body, citations })
        jarvis.emit({ type: 'data-changed', entity: 'reports' })
        return r.id
      }
    },
    notes: {
      add: (n) => {
        const note = jarvis.repos.notes.add(n)
        jarvis.emit({ type: 'data-changed', entity: 'notes' })
        return note.id
      }
    },
    remember: async (text, explicit) => {
      const r = await jarvis.memory.save(text, { category: 'research', source: explicit ? 'user' : 'extracted', importance: explicit ? 0.6 : 0.4 })
      jarvis.emit({ type: 'data-changed', entity: 'memories' })
      return r.status === 'saved' ? 'Saved to memory.' : r.status === 'duplicate' ? 'Memory already has this.' : r.status === 'pending' ? `Saved for your review in Memory (${r.reason}).` : `Not saved: ${r.reason}`
    },
    chessImport: (pgn) => {
      const r = jarvis.chess.importPgn(pgn, { userName: 'JARVIS' })
      jarvis.emit({ type: 'data-changed', entity: 'chess' })
      return r.imported.length ? `Imported into Chess Academy (game “${r.imported[0].white} – ${r.imported[0].black}”). Open Chess Academy → Library to analyse it.` : `Chess Academy could not import it: ${r.errors.join('; ')}`
    }
  }
}

export function commsDeps(jarvis: JarvisApp): Parameters<typeof createCommsModule>[0] {
  const { paths } = jarvis
  return {
    db: jarvis.repos.db.$raw,
    locked: () => jarvis.locked,
    log: jarvis.log,
    key: () => jarvis.vault.get('bland'),
    blandBase: process.env.JARVIS_USER_DATA ? process.env.JARVIS_BLAND_URL : undefined,
    messagesDb: process.env.JARVIS_USER_DATA ? (process.env.JARVIS_MESSAGES_DB ?? join(paths.dataDir, 'no-messages', 'chat.db')) : undefined,
    // Messages reads run in a worker thread with a time limit: a macOS permission prompt can never freeze JARVIS.
    messagesRunner: workerMessages((data) => createMessagesWorker({ workerData: data }), process.env.JARVIS_USER_DATA ? (process.env.JARVIS_MESSAGES_DB ?? join(paths.dataDir, 'no-messages', 'chat.db')) : undefined),
    // Test profiles never hand calls to the real iPhone.
    openUrl: (url) => (process.env.JARVIS_USER_DATA ? jarvis.log(`test profile: would open ${url}`) : shell.openExternal(url)),
    notify: (title, body) => jarvis.notifier.notify(title, body, 'comms'),
    changed: () => jarvis.emit({ type: 'data-changed', entity: 'comms' }),
    openPrivacy: (pane) => {
      if (process.env.JARVIS_USER_DATA) return
      void shell.openExternal(pane === 'fulldisk' ? 'x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles' : 'x-apple.systempreferences:com.apple.preference.security?Privacy_Automation')
    }
  }
}
