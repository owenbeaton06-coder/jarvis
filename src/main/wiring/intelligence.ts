// Goals, science, chess, hockey, looks and music: what each service is given when JARVIS starts. app.ts decides the order.
import { PerformanceService } from '../performance/service'
import type { MainEvent } from '@shared/types'
import { cpus as osCpus, homedir, loadavg } from 'node:os'
import { ChessService } from '../chess/service'
import { ScienceService } from '../science/service'
import { Tavily } from '../integrations/tavily'
import { join } from 'node:path'
import { app as electronApp, dialog, shell } from 'electron'
import { createHockeyModule } from '../hockey/module'
import { coreAudio, workerExecutor } from '../sonic/service'
import createSonicWorker from '../sonic/sonic.worker?nodeWorker'
import { createSonicModule } from '../sonic/module'
import type { JarvisApp } from '../app'

export function performanceDeps(jarvis: JarvisApp): ConstructorParameters<typeof PerformanceService>[0] {
  const emit = (e: MainEvent): void => jarvis.emit(e)
  return {
    knowledge: (q, max) => jarvis.knowledge?.kg.promptLines(q, 'performance', max) ?? Promise.resolve([]),
    repos: jarvis.repos,
    settings: () => jarvis.settings.performance,
    emit,
    log: jarvis.log,
    calendar: () => jarvis.calendar(),
    complete: (p) => jarvis.provider().complete(p),
    remember: (text) => jarvis.memory.save(text, { category: 'fact', source: 'extracted', importance: 0.5 }),
    notify: (title, body) => jarvis.notifier?.notify(title, body, 'performance'),
    notion: () => {
      const c = jarvis.plugins?.notion()
      return c ? { createPage: async (parent, title, content) => c.createPage(parent, title, content) } : null
    },
    reportExtras: (from, to) => [jarvis.chess?.reportSection(from, to) ?? null]
  }
}

export function chessDeps(jarvis: JarvisApp): ConstructorParameters<typeof ChessService>[0] {
  const emit = (e: MainEvent): void => jarvis.emit(e)
  return {
    db: jarvis.repos.db.$raw,
    emit,
    log: jarvis.log,
    homeDir: homedir(),
    complete: (p) => jarvis.provider().complete(p),
    memory: {
      get: (id) => {
        const m = jarvis.repos.memories.get(id)
        return m ? { id: m.id, content: m.content, status: m.status } : null
      },
      add: async (text, category) => {
        const m = jarvis.repos.memories.add(text, { category, source: 'extracted', importance: 2 })
        void jarvis.memory.index()
        emit({ type: 'data-changed', entity: 'memories' })
        return m.id
      },
      update: (id, text) => {
        jarvis.memory.update(id, { content: text, reason: 'Chess Academy updated this from your training records' }, 'jarvis')
        emit({ type: 'data-changed', entity: 'memories' })
      }
    },
    performance: {
      createGoal: (i) => jarvis.performance.createGoal(i),
      goals: () => jarvis.performance.views({ includeArchived: true }).map((g) => ({ id: g.id, name: g.name, kind: g.kind, status: g.status, targetDate: g.targetDate, progress: g.progress, tags: g.tags, metric: g.metric })),
      setMetric: (id, metric) => void jarvis.performance.updateGoal(id, { metric }, 'user'),
      addTime: (i) => jarvis.performance.addTime({ goalId: i.goalId, start: i.start, minutes: i.minutes, note: i.note, allowOverlap: true })
    },
    notify: (title, body) => jarvis.notifier?.notify(title, body, 'performance')
  }
}

export function scienceDeps(jarvis: JarvisApp): ConstructorParameters<typeof ScienceService>[0] {
  const emit = (e: MainEvent): void => jarvis.emit(e)
  const { paths } = jarvis
  return {
    db: jarvis.repos.db.$raw,
    dataDir: paths.dataDir,
    emit,
    log: jarvis.log,
    notify: (title, body, level) => jarvis.notifier?.notify(title, body, 'science', level),
    memory: {
      get: (id) => {
        const m = jarvis.repos.memories.get(id)
        return m ? { id: m.id, content: m.content, status: m.status } : null
      },
      add: async (text) => {
        const m = jarvis.repos.memories.add(text, { category: 'project', source: 'extracted', importance: 2 })
        void jarvis.memory.index()
        emit({ type: 'data-changed', entity: 'memories' })
        return m.id
      },
      update: (id, text) => {
        jarvis.memory.update(id, { content: text, reason: 'Scientific Intelligence updated this candidate' }, 'jarvis')
        emit({ type: 'data-changed', entity: 'memories' })
      }
    },
    embedder: () => jarvis.memory.embeddingModel(),
    pdfText: async (p) => (await jarvis.native.pdfText(p)).text,
    adsToken: () => jarvis.vault.get('nasa_ads'),
    load: () => loadavg()[0] / Math.max(1, osCpus().length),
    onBattery: () => jarvis.monitor?.latestSnapshot()?.power?.source === 'battery',
    complete: (p) => jarvis.provider().complete(p)
  }
}

export function hockeyDeps(jarvis: JarvisApp): Parameters<typeof createHockeyModule>[0] {
  const { paths } = jarvis
  return {
    db: jarvis.repos.db.$raw,
    jobs: jarvis.jobs,
    locked: () => jarvis.locked,
    log: jarvis.log,
    researchAvailable: () => !!jarvis.vault.get('tavily'),
    research: async (query, o) => {
      const key = jarvis.vault.get('tavily')
      if (!key) return []
      const r = await new Tavily(key).search(query, o?.news ? { topic: 'news', maxResults: 8, startDate: new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10) } : { maxResults: 6 })
      return r.map((x) => ({ title: x.title, url: x.url, content: x.content, published: x.publishedDate ?? null }))
    },
    complete: (p) => jarvis.provider().complete(p),
    aiReady: () => jarvis.providers.canSend().ok,
    notify: (title, body) => jarvis.notifier.notify(title, body, 'hockey'),
    changed: () => jarvis.emit({ type: 'data-changed', entity: 'hockey' }),
    secret: (name) => jarvis.vault.get(name as never),
    askVideo: (videoId, question) => jarvis.video.ask(videoId, question),
    assetsDir: join(paths.dataDir, 'hockey', 'assets'),
    videoDir: join(paths.dataDir, 'hockey', 'video'),
    videoNative: () => (jarvis.native.available ? jarvis.native.hockeyVideo() : null),
    pickVideo: async () => {
      // Isolated test profiles only: a fixed file instead of the open dialog.
      if (process.env.JARVIS_USER_DATA && process.env.JARVIS_TEST_PICK_VIDEO) return process.env.JARVIS_TEST_PICK_VIDEO
      const w = jarvis.window
      const opts: Electron.OpenDialogOptions = { title: 'Upload hockey footage', properties: ['openFile'], filters: [{ name: 'Video (MP4, MOV, M4V)', extensions: ['mp4', 'mov', 'm4v'] }] }
      const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts)
      return r.canceled ? null : (r.filePaths[0] ?? null)
    },
    setSecret: (name, value) => {
      if (value) jarvis.vault.set(name, value)
      else jarvis.vault.clear(name)
    },
    modelLabel: () => {
      const p = jarvis.provider()
      return `${p.id} (utility model)`
    }
  }
}

export function sonicDeps(jarvis: JarvisApp): Parameters<typeof createSonicModule>[0] {
  const { paths } = jarvis
  return {
    db: jarvis.repos.db.$raw,
    dir: join(paths.dataDir, 'sonic'),
    // Exports go to ~/Music/JARVIS (isolated test profiles keep them inside the profile).
    exportDir: process.env.JARVIS_USER_DATA ? join(paths.dataDir, 'exports') : join(electronApp.getPath('music'), 'JARVIS'),
    // Heavy audio work runs in a worker thread per job (cancelling terminates it).
    exec: workerExecutor(() => createSonicWorker({})),
    locked: () => jarvis.locked,
    log: jarvis.log,
    changed: () => jarvis.emit({ type: 'data-changed', entity: 'sonic' }),
    key: (name) => (name === 'elevenlabs' ? jarvis.vault.get('elevenlabs') : null),
    decode: process.platform === 'darwin' ? coreAudio.decode : null,
    encodeAac: process.platform === 'darwin' ? coreAudio.encodeAac : null,
    elevenBase: process.env.JARVIS_USER_DATA ? process.env.JARVIS_ELEVENLABS_URL : undefined,
    ai: { ready: () => jarvis.providers.canSend().ok, complete: (p) => jarvis.provider().complete(p), label: () => `${jarvis.provider().id} (utility model)` },
    pickFile: async () => {
      // Isolated test profiles only: a fixed file instead of the open dialog.
      if (process.env.JARVIS_USER_DATA && process.env.JARVIS_TEST_PICK_AUDIO) return process.env.JARVIS_TEST_PICK_AUDIO
      const w = jarvis.window
      const opts: Electron.OpenDialogOptions = { title: 'Add a sound or MIDI file', properties: ['openFile'], filters: [{ name: 'Audio or MIDI', extensions: ['wav', 'mp3', 'flac', 'm4a', 'aac', 'aif', 'aiff', 'caf', 'mid', 'midi'] }] }
      const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts)
      return r.canceled ? null : (r.filePaths[0] ?? null)
    },
    pickFolder: async () => {
      if (process.env.JARVIS_USER_DATA && process.env.JARVIS_TEST_EXPORT_DIR) return process.env.JARVIS_TEST_EXPORT_DIR
      const w = jarvis.window
      const opts: Electron.OpenDialogOptions = { title: 'Export to folder', properties: ['openDirectory', 'createDirectory'] }
      const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts)
      return r.canceled ? null : (r.filePaths[0] ?? null)
    },
    // Test profiles never open Finder windows.
    reveal: (p) => {
      if (!process.env.JARVIS_USER_DATA) shell.showItemInFolder(p)
    }
  }
}
