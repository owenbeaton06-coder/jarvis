// Background jobs, agents, self-improvement and the system status: what each service is given when JARVIS starts. app.ts decides the order.
import { BranchService } from '../brain/branches'
import { keeper } from '../brain/keep'
import type { MainEvent, Settings } from '@shared/types'
import { Tavily } from '../integrations/tavily'
import { app as electronApp } from 'electron'
import { createSiiModule } from '../sii/module'
import { backgroundToolFilter } from '../jobs/background'
import { createWorkforceModule } from '../workforce/module'
import createCrunchWorker from '../workforce/crunch.worker?nodeWorker'
import type { JarvisApp } from '../app'
import type { Centre } from '../centre/service'

export function branchesDeps(jarvis: JarvisApp, once: ReturnType<typeof keeper>['keep']): ConstructorParameters<typeof BranchService>[0] {
  return {
    evolution: once('evolution', 10_000, () => jarvis.sii?.branchInfo()),
    hockey: once('hockey', 60_000, () => {
      if (!jarvis.hockey) return undefined
      const r = jarvis.hockey.hockey.researchStatus()
      return { players: r.counts.players, profiles: r.counts.profiles, prospects: r.counts.prospects, lastCycle: r.lastCycle?.at ?? null, sources: r.sources.map((s) => ({ name: s.name, status: s.status, lastError: s.lastError })) }
    }),
    sonic: once('sonic', 60_000, () => (jarvis.sonic ? jarvis.sonic.sonic.status() : undefined)),
    workforce: once('workforce', 10_000, () => {
      if (!jarvis.workforce) return undefined
      const w = jarvis.workforce.wf
      const o = w.overview()
      return { ...w.health(), tokensToday: o.resources.tokensToday, dailyTokens: o.resources.dailyTokens, running: o.counts.tasksRunning }
    }),
    knowledge: once('knowledge', 60_000, async () => {
      if (!jarvis.knowledge) throw new Error('not started')
      const k = await jarvis.knowledge.status()
      return { nodes: k.nodes, edges: k.edges, lastMaintenance: k.lastMaintenance, errors: k.errors, retrievalAt5: k.retrievalAt5, retrievalBaseline: k.retrievalBaseline, discoveriesNew: k.discoveriesNew, pendingExtraction: k.pendingExtraction, semantic: k.semantic, aiCalls: jarvis.settings.memory.graphAiCalls ?? 4, jobStatus: jarvis.repos.jobs.byKey('knowledge:maintain')?.status ?? null }
    }),
    runs: jarvis.brainRuns,
    repos: jarvis.repos,
    registry: jarvis.registry,
    settings: () => jarvis.settings,
    provider: () => jarvis.providers.status(),
    voice: () => ({ status: jarvis.voiceStatus, services: jarvis.voiceServices.status() }),
    secretConfigured: (name) => !!jarvis.vault.status().find((x) => x.name === name)?.configured,
    google: () => ({ gmail: jarvis.google.refreshStatus(), calendar: jarvis.googleCalendar.refreshStatus() }),
    apple: () => jarvis.integrationStatus(),
    pluginLinked: (id) => (id === 'notion' ? !!jarvis.vault.get('notion') : !!jarvis.plugins?.canva.auth.tokens()),
    jobs: () => jarvis.jobs.status(),
    finance: jarvis.finance,
    vision: () => jarvis.vision.status(jarvis.cameraPermission()),
    camera: () => ({ permission: jarvis.cameraPermission(), active: jarvis.visionSession.active }),
    visual: () => ({ session: jarvis.visual.session?.doc.title ?? null, lessons: (jarvis.repos.db.$raw.prepare('SELECT count(*) AS n FROM visual_lessons').get() as { n: number }).n }),
    archive: once('archive', 10_000, () => {
      const f = jarvis.archive.folders()
      return { stats: jarvis.archive.stats(), settings: jarvis.settings.archive, reader: jarvis.native.available, folders: f.length, autoFolders: f.filter((x) => x.auto).length }
    }),
    performance: once('performance', 10_000, () => {
      const o = jarvis.performance.overview()
      return { active: o.counts.active, atRisk: o.counts.atRisk, overdue: o.overdue.length, habits: jarvis.performance.habits().length, running: !!o.timer, lastReport: jarvis.performance.reports()[0]?.periodStart ?? null, calendar: (() => { try { jarvis.calendar(); return true } catch { return false } })() }
    }),
    science: once('science', 60_000, () => ({ ...jarvis.science.overview(), calibration: jarvis.science.calibration() })),
    engineering: once('engineering', 10_000, () => {
      const ts = jarvis.engineering.tasks(undefined, 100)
      return { projects: jarvis.engineering.projects().length, analysed: jarvis.engineering.projects().filter((p) => p.summary).length, running: ts.filter((t) => !['completed', 'failed', 'cancelled', 'awaiting-approval', 'queued'].includes(t.stage)).length, failed: ts.filter((t) => t.stage === 'failed' && Date.now() - Date.parse(t.updatedAt) < 86400000).length, awaiting: ts.filter((t) => t.stage === 'awaiting-approval').length, ai: jarvis.providers.canSend().ok }
    }),
    strategy: once('strategy', 60_000, () => {
      const sc = jarvis.strategy.scans(1)[0]
      const week = new Date(Date.now() - 7 * 86400000).toISOString()
      const opps = jarvis.strategy.opportunities()
      return { opportunities: opps.length, fresh: opps.filter((o) => o.firstSeen >= week).length, sources: jarvis.strategy.sources().map((x) => ({ name: x.name, enabled: x.enabled, lastError: x.lastError, needs: x.needs })), lastScan: sc?.at ?? null, scanFailed: sc?.status === 'failed' }
    }),
    documents: once('documents', 60_000, () => ({ folders: jarvis.documents.folders(), open: jarvis.documents.findings().length, batches: jarvis.documents.batches(20).map((b) => ({ status: b.status, organized: b.report?.organized ?? 0, at: b.createdAt })) })),
    studio: () => {
      const db = jarvis.repos.db.$raw
      const n = (sql: string) => (db.prepare(sql).get() as { n: number }).n
      return {
        projects: n('SELECT count(*) AS n FROM studio_projects WHERE trashed_at IS NULL'),
        active: n(`SELECT count(*) AS n FROM studio_jobs WHERE status IN ('queued','submitting','running','downloading')`),
        failed: n(`SELECT count(*) AS n FROM studio_jobs WHERE status = 'failed' AND updated_at > datetime('now', '-1 day')`),
        providers: jarvis.studio.providerInfo(),
        renderer: jarvis.native.available,
        spend: jarvis.studio.monthSpend(),
        limit: jarvis.settings.studio?.monthlyUsd ?? 25
      }
    }
  }
}

export function siiDeps(jarvis: JarvisApp): Parameters<typeof createSiiModule>[0] {
  const emit = (e: MainEvent): void => jarvis.emit(e)
  return {
    db: jarvis.repos.db.$raw,
    jobs: jarvis.jobs,
    emit,
    log: jarvis.log,
    notify: (title, body, level) => jarvis.notifier.notify(title, body, 'job', level),
    branches: () => jarvis.branches.list(),
    branchDetail: (id) => jarvis.branches.detail(id),
    rawProvider: () => jarvis.providers.build(),
    providerFor: (model) => jarvis.providers.buildFor(model),
    currentModel: () => jarvis.providers.current(),
    setModel: (model) => {
      // Only reached through an approved Self-Improvement deployment or rollback.
      jarvis.repos.settings.update({ [jarvis.providers.modelKey()]: model } as Partial<Settings>)
      void jarvis.providers.refresh()
      emit({ type: 'data-changed', entity: 'settings' })
    },
    aiReady: () => jarvis.providers.canSend().ok,
    memory: jarvis.memory,
    memoryList: () => jarvis.repos.memories.list(),
    perf: jarvis.performance,
    engineering: () => jarvis.engineering ?? null,
    tavily: () => {
      const key = jarvis.vault.get('tavily')
      return key ? async (q) => (await new Tavily(key).search(q, { maxResults: 6 })).map((x) => ({ title: x.title, url: x.url, content: x.content, published: x.publishedDate ?? null })) : null
    },
    systemSamples: (sinceMs) => jarvis.monitor.samples(Math.max(0, Date.now() - sinceMs)).map((x) => ({ at: x.t, cpu: x.cpu, mem: x.mem })),
    appMetrics: (() => {
      // Electron reports CPU "since the previous reading" and 0 the first time: prime it now, so each
      // monitoring pass gets the average over its own interval.
      let primed = false
      const read = () => {
        const m = electronApp.getAppMetrics()
        return { cpu: Math.round(m.reduce((a, p) => a + p.cpu.percentCPUUsage, 0) * 10) / 10, memMb: Math.round(m.reduce((a, p) => a + p.memory.workingSetSize, 0) / 1024) }
      }
      try {
        read()
        primed = true
      } catch {
        /* metrics unavailable */
      }
      return () => {
        try {
          const r = read()
          const out = { cpu: primed ? r.cpu : null, memMb: r.memMb }
          primed = true
          return out
        } catch {
          return null
        }
      }
    })(),
    locked: () => jarvis.locked
  }
}

export function centreDeps(jarvis: JarvisApp): ConstructorParameters<typeof Centre>[0] {
  const running = <T,>(x: T | undefined | null, name: string): T => { if (!x) throw new Error(`${name} is not running.`); return x }
  return {
    repos: jarvis.repos, perf: jarvis.performance, intel: jarvis.intel, jobs: jarvis.jobs, registry: jarvis.registry, log: jarvis.log,
    wf: () => running(jarvis.workforce, 'The Agent Workforce').wf,
    ops: () => jarvis.operations,
    sii: () => running(jarvis.sii, 'JARVIS Evolution'),
    strategy: () => running(jarvis.strategy, 'Strategic Intelligence'),
    central: (name) => backgroundToolFilter(jarvis.registry.get(name), jarvis.settings, jarvis.settings.autonomy),
    ai: { ready: () => jarvis.providers.canSend().ok, complete: (p) => jarvis.provider().complete(p) },
    known: async (q) => (await jarvis.knowledge?.kg.promptLines(q, 'brain', 8)) ?? [],
    snapshot: () => jarvis.monitor.snapshot(),
    paused: () => jarvis.locked || jarvis.settings.autonomy.paused,
    notify: (title, body, level) => jarvis.notifier?.notify(title, body, 'mission', level),
    changed: () => jarvis.emit({ type: 'data-changed', entity: 'centre' }),
    goalsChanged: () => { jarvis.emit({ type: 'data-changed', entity: 'performance' }); jarvis.emit({ type: 'data-changed', entity: 'tasks' }) }
  }
}

export function workforceDeps(jarvis: JarvisApp): Parameters<typeof createWorkforceModule>[0] {
  const emit = (e: MainEvent): void => jarvis.emit(e)
  return {
    db: jarvis.repos.db.$raw,
    repos: jarvis.repos,
    jobs: jarvis.jobs,
    registry: jarvis.registry,
    // The central rules every agent tool call is held to (autonomy level, your per-tool settings).
    central: (name) => backgroundToolFilter(jarvis.registry.get(name), jarvis.settings, jarvis.settings.autonomy),
    providerFor: (model) => {
      const p = jarvis.providers.buildFor(model)
      return jarvis.sii ? jarvis.sii.instrument(p) : p
    },
    providerModels: () => {
      const s = jarvis.settings
      return s.provider === 'groq' ? { provider: 'groq', main: s.groqModel, utility: s.groqUtilityModel || null } : s.provider === 'anthropic' ? { provider: 'anthropic', main: s.anthropicModel, utility: s.utilityModel || null } : s.provider === 'openai' ? { provider: 'openai', main: s.openaiModel, utility: null } : { provider: s.provider, main: s.customModel, utility: null }
    },
    aiReady: () => jarvis.providers.canSend(),
    load: () => jarvis.centre.pressure(),
    crunchWorker: () => createCrunchWorker({}),
    processes: async () => (await jarvis.monitor.busiest()).slice(0, 6).map((p) => ({ name: p.name, cpu: Math.round(p.cpu), memMb: Math.round(p.memBytes / 1_048_576) })),
    knowledge: (q, branch, max) => jarvis.knowledge?.kg.promptLines(q, branch, max) ?? Promise.resolve([]),
    remember: async (text) => {
      const r = await jarvis.memory.save(text, { category: 'project', source: 'extracted', importance: 2 })
      return 'memory' in r ? r.memory.id : null
    },
    propose: (p) => {
      if (!jarvis.sii) return null
      try {
        const r = jarvis.sii.store.upsertProposal({ title: p.title, description: p.description, problem: p.description, evidence: [{ kind: 'record', ref: 'workforce', summary: p.description, measured: true, at: new Date().toISOString() }], origin: 'measured', kind: p.kind, benefit: 'A more reliable, cheaper Agent Workforce', complexity: 'low', level: p.level, cost: 'None (configuration)', successCriteria: [], capabilityId: 'workforce', priority: 2, dedupeKey: `workforce:${p.title}`, status: 'proposed' })
        return r.proposal.id
      } catch (e) {
        jarvis.log('workforce proposal failed', e)
        return null
      }
    },
    notify: (title, body, level) => jarvis.notifier.notify(title, body, 'workforce', level),
    emit,
    log: jarvis.log
  }
}
