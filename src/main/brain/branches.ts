// Branch registry service: health of each branch from the real services behind it, live work from
// the Brain's run record, activity/logs/performance from the activity log and the job engine.
// Nothing here is decorative: a branch is ONLINE only when its service has been verified working.
import { formatBytes } from '@shared/archive'
import type { BranchConnection, BranchDetail, BranchEvent, BranchId, BranchPerformance, BranchSummary } from '@shared/branches'
import { BRANCH_IDS, BRANCHES, branchOfTool, deriveState } from '@shared/branches'
import { toolLabel } from '@shared/toolLabels'
import type { CameraPermission, GoogleStatus, IntegrationStatus, ProviderStatus, ServiceStatus, Settings, VisionStatus, VoiceStatus } from '@shared/types'
import type { Repos } from '../db'
import type { FinanceService } from '../finance/service'
import type { ToolRegistry } from '../tools/registry'
import type { BrainRuns } from './runs'

export interface BranchDeps {
  runs: BrainRuns
  repos: Repos
  registry: ToolRegistry
  settings: () => Settings
  provider: () => ProviderStatus
  voice: () => { status: VoiceStatus; services: { tts: ServiceStatus; stt: ServiceStatus } }
  secretConfigured: (name: string) => boolean
  google: () => { gmail: GoogleStatus; calendar: GoogleStatus }
  apple: () => Promise<IntegrationStatus>
  jobs: () => { running: number; paused: boolean; agentRunsToday: number; breakers: { kind: string; openUntil: string }[] }
  finance: FinanceService
  vision: () => Promise<VisionStatus>
  camera: () => { permission: CameraPermission; active: boolean }
  /** Plugins: whether Notion / Canva are linked (cheap, local check). */
  pluginLinked?: (id: 'notion' | 'canva') => boolean
  /** Learn Mode: the open lesson (if any) and the saved-lesson count. */
  visual?: () => { session: string | null; lessons: number }
  /** Archive Centre: library stats and whether the macOS media reader is present. */
  archive?: () => { stats: import('@shared/archive').ArchiveStats; settings: import('@shared/archive').ArchiveSettings; reader: boolean; folders: number; autoFolders: number }
  /** Video Creation Centre: projects, jobs, providers and the renderer. */
  /** Scientific Intelligence: research engine state. */
  engineering?: () => { projects: number; analysed: number; running: number; failed: number; awaiting: number; ai: boolean }
  strategy?: () => { opportunities: number; fresh: number; sources: { name: string; enabled: boolean; lastError: string | null; needs: string | null }[]; lastScan: string | null; scanFailed: boolean }
  science?: () => import('@shared/science/types').ScienceOverview & { calibration: { attempted: number; recovered: number } }
  performance?: () => { active: number; atRisk: number; overdue: number; habits: number; running: boolean; lastReport: string | null; calendar: boolean }
  /** Knowledge Graph 2.0: size, last maintenance, errors and the measured retrieval quality. */
  knowledge?: () => Promise<{ nodes: number; edges: number; lastMaintenance: string | null; errors: string[]; retrievalAt5: number | null; retrievalBaseline: number | null; discoveriesNew: number; pendingExtraction: number; semantic: boolean; aiCalls: number; jobStatus: string | null }>
  /** Hockey Intelligence: database size, last research cycle, source status. */
  /** Sonic Intelligence: library size, open/failed jobs and model status. */
  sonic?: () => { projects: number; sounds: number; compositions: number; openJobs: number; failedJobs: number; models: { id: string; name: string; status: string; configured: boolean; enabled: boolean }[] } | undefined
  hockey?: () => { players: number; profiles: number; prospects: number; lastCycle: string | null; sources: { name: string; status: string; lastError: string | null }[] } | undefined
  /** Agent Workforce: organisation, missions, approvals, today's failures and budget use. */
  workforce?: () => { enabled: boolean; agents: number; activeMissions: number; approvals: number; failedToday: number; lastError: string | null; tokensToday: number; dailyTokens: number; running: number } | undefined
  /** Self-Improvement Intelligence: governance state and lifecycle counts. */
  evolution?: () => { enabled: boolean; paused: boolean; autonomous: boolean; proposals: number; pending: number; experiments: number; lastMonitor: string | null; lastAnalysis: string | null; busy: boolean; lastError: string | null }
  documents?: () => { folders: { path: string; exists: boolean; watch: boolean }[]; open: number; batches: { status: string; organized: number; at: string }[] }
  studio?: () => { projects: number; active: number; failed: number; providers: import('@shared/studio').ProviderInfo[]; renderer: boolean; spend: number; limit: number }
}

interface Health {
  ok: boolean
  degraded?: boolean
  attention?: boolean
  verified?: boolean
  /** Why it is in this state (shown when not processing). */
  why: string
  connections: BranchConnection[]
  facts?: { label: string; value: string }[]
}

const WEEK = 7 * 86400_000
const APPLE_TTL = 5 * 60_000

export class BranchService {
  private apple: { at: number; v: IntegrationStatus } | null = null

  constructor(private d: BranchDeps) {}

  /** Tool names executed by a branch. */
  toolsOf(id: BranchId): string[] {
    return this.toolGroups?.get(id) ?? this.groupTools().get(id) ?? []
  }
  /** The tools of every branch at once (while a list is being made it is worked out only once). */
  private toolGroups: Map<BranchId, string[]> | null = null
  private groupTools(): Map<BranchId, string[]> {
    const g = new Map<BranchId, string[]>()
    for (const t of this.d.registry.info()) { const b = branchOfTool(t.name, t.category); if (b) g.set(b, [...(g.get(b) ?? []), t.name]) }
    return g
  }

  private listing: Promise<BranchSummary[]> | null = null
  /** Everyone asking at the same moment gets the same answer. */
  list(): Promise<BranchSummary[]> {
    this.listing ??= this.readAll().finally(() => { this.listing = null })
    return this.listing
  }
  private async readAll(): Promise<BranchSummary[]> {
    const out: BranchSummary[] = []
    this.toolGroups = this.groupTools()
    try {
      for (const id of BRANCH_IDS) {
        out.push(await this.summary(id))
        // Let clicks and speech through between two branches.
        await new Promise<void>((r) => setImmediate(r))
      }
    } finally { this.toolGroups = null }
    return out
  }

  async summary(id: BranchId): Promise<BranchSummary> {
    const h = await this.health(id)
    const busy = this.busy(id)
    const m = BRANCHES[id]
    return {
      id,
      name: m.name,
      description: m.description,
      state: deriveState(h, busy),
      activity: busy && h.ok ? this.busyText(id) : h.why,
      lastActivity: this.lastActivity(id),
      connections: { ok: h.connections.filter((c) => c.state === 'connected' || c.state === 'available').length, total: h.connections.length }
    }
  }

  async detail(id: BranchId): Promise<BranchDetail> {
    const s = await this.summary(id)
    const h = await this.health(id)
    const m = BRANCHES[id]
    const caps = this.d.registry
      .info()
      .filter((t) => branchOfTool(t.name, t.category) === id)
      .map((t) => ({ name: t.name, label: toolLabel(t.name), description: t.description, risk: t.risk, mode: t.mode }))
    return {
      ...s,
      responsibilities: m.responsibilities,
      dependencies: m.dependencies,
      settings: m.settings,
      capabilities: caps,
      connectionList: h.connections,
      activityLog: this.events(id, false),
      logs: this.events(id, true),
      performance: this.performance(id),
      facts: h.facts ?? []
    }
  }

  /** A short note for the model about planned branches that cannot work right now (null when all fine). */
  noteFor(groups: ReadonlySet<string>): string | null {
    const notes: string[] = []
    if (groups.has('email')) {
      const g = this.d.google().gmail
      if (!g.connected) notes.push('Gmail is not connected (the user can connect it in Settings → System); do not try email tools, say so.')
    }
    if (groups.has('notion') && this.d.pluginLinked && !this.d.pluginLinked('notion')) notes.push('Notion is not connected (Settings → Plugins & Integrations); say so rather than trying Notion tools.')
    if (groups.has('canva') && this.d.pluginLinked && !this.d.pluginLinked('canva')) notes.push('Canva is not connected (Settings → Plugins & Integrations); say so rather than trying Canva tools.')
    if (groups.has('information') && !this.d.secretConfigured('tavily')) notes.push('Web search is not configured (no Tavily key in Settings → System → Integrations); news and weather still work.')
    if (groups.has('vision')) {
      const v = this.d.camera()
      if (v.permission === 'denied' || v.permission === 'restricted') notes.push('Camera access is denied in macOS privacy settings.')
    }
    return notes.length ? `[Branch status] ${notes.join(' ')}` : null
  }

  private busy(id: BranchId): boolean {
    if (this.d.runs.busy().has(id)) return true
    if (id === 'automation') return this.d.jobs().running > 0
    if (id === 'voice') return ['capturing', 'transcribing', 'responding'].includes(this.d.voice().status.mode)
    if (id === 'spatial') return this.d.camera().active
    if (id === 'learn') return !!this.d.visual?.().session
    if (id === 'archive') {
      const s = this.d.archive?.().stats
      return !!s && s.pending + s.analysing > 0
    }
    if (id === 'studio') return (this.d.studio?.().active ?? 0) > 0
    if (id === 'evolution') return !!this.d.evolution?.().busy
    if (id === 'workforce') return (this.d.workforce?.()?.running ?? 0) > 0
    return false
  }

  private busyText(id: BranchId): string {
    if (id === 'brain') {
      const others = [...this.d.runs.busy()].filter((b) => b !== 'brain').map((b) => BRANCHES[b].name)
      return others.length ? `Coordinating ${others.join(', ')}` : 'Reasoning'
    }
    if (id === 'automation' && this.d.jobs().running) return `${this.d.jobs().running} background job(s) running`
    if (id === 'voice') return { capturing: 'Listening', transcribing: 'Transcribing', responding: 'Speaking' }[this.d.voice().status.mode as 'capturing'] ?? 'Working'
    if (id === 'spatial' && this.d.camera().active) return 'Camera on'
    if (id === 'learn') return `Lesson open: ${this.d.visual?.().session ?? ''}`
    if (id === 'archive') {
      const s = this.d.archive?.().stats
      return s ? `Indexing: ${s.pending} to read, ${s.analysing} to analyse` : 'Indexing'
    }
    if (id === 'studio') return `${this.d.studio?.().active ?? 0} generation/render job(s) running`
    return 'Working on the current request'
  }

  private lastActivity(id: BranchId): string | null {
    const dates = [id === 'voice' ? this.d.runs.lastFrom('voice') : this.d.runs.lastUsed(id), id === 'brain' || id === 'voice' ? null : this.d.repos.activity.lastAt(this.toolsOf(id))]
    if (id === 'automation') dates.push(this.d.repos.jobs.timeline(1)[0]?.at ?? null)
    return dates.filter((x): x is string => !!x).sort().at(-1) ?? null
  }

  private performance(id: BranchId): BranchPerformance | null {
    const since = new Date(Date.now() - WEEK).toISOString()
    if (id === 'brain') return this.d.runs.performance(since)
    // Voice: turns that came in by voice (speech recognition itself runs in the window and is not timed).
    if (id === 'voice') return this.d.runs.performance(since, 'voice')
    const st = this.d.repos.activity.stats(this.toolsOf(id), since)
    const decided = st.ok + st.error
    return { since, requests: st.requests, avgMs: st.avgMs, successRate: decided ? st.ok / decided : null, errorRate: decided ? st.error / decided : null }
  }

  private events(id: BranchId, errorsOnly: boolean): BranchEvent[] {
    const out: BranchEvent[] = []
    if (id === 'brain' || id === 'voice') {
      for (const r of this.d.runs.recent(40, { errorsOnly })) {
        if (id === 'voice' && r.origin !== 'voice') continue
        const used = r.used.filter((b) => b !== 'brain').map((b) => BRANCHES[b].name)
        out.push({ at: r.startedAt, title: `${r.origin === 'voice' ? 'Voice' : r.origin === 'background' ? 'Background' : r.origin === 'diagnostics' ? 'Diagnostic' : 'Chat'} request → ${used.length ? used.join(' + ') : 'Brain only'}`, status: r.status, detail: r.error ?? (r.tools ? `${r.tools} tool call(s)${r.toolErrors ? `, ${r.toolErrors} failed` : ''}` : null), ms: r.ms })
      }
    } else {
      for (const a of this.d.repos.activity.forTools(this.toolsOf(id), { limit: 40, errorsOnly })) out.push({ at: a.createdAt, title: toolLabel(a.tool), status: a.status, detail: a.result ? a.result.slice(0, 200) : null, ms: a.durationMs })
    }
    if (id === 'automation') {
      for (const e of this.d.repos.jobs.timeline(40)) {
        if (errorsOnly && e.status !== 'failed') continue
        out.push({ at: e.at, title: `Job: ${e.title}`, status: e.status === 'failed' ? 'error' : e.status === 'completed' ? 'ok' : e.status === 'cancelled' ? 'cancelled' : e.status === 'running' ? 'running' : 'info', detail: e.message, ms: null })
      }
    }
    return out.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 50)
  }

  private async appleStatus(): Promise<IntegrationStatus | null> {
    if (this.apple && Date.now() - this.apple.at < APPLE_TTL) return this.apple.v
    try {
      const v = await this.d.apple()
      this.apple = { at: Date.now(), v }
      return v
    } catch {
      return null
    }
  }

  private async health(id: BranchId): Promise<Health> {
    const p = this.d.provider()
    const aiConn: BranchConnection = {
      name: `AI provider (${p.provider} · ${p.model})`,
      state: p.state === 'online' ? 'connected' : p.state === 'unconfigured' ? 'not-configured' : p.state === 'error' || p.state === 'offline' ? 'error' : 'available',
      detail: p.message ?? (p.state === 'online' ? `working${p.latencyMs ? ` · ${p.latencyMs} ms to first token` : ''}` : p.state === 'untested' ? 'not used since JARVIS started' : p.state),
      settings: 'providers'
    }
    const aiDown = p.state === 'unconfigured' || p.state === 'offline'
    switch (id) {
      case 'brain': {
        const n = this.d.registry.info().filter((t) => t.mode !== 'deny').length
        return {
          ok: !aiDown,
          degraded: p.state === 'error',
          verified: p.state === 'online',
          why: aiDown ? (p.message ?? 'No AI provider available') : p.state === 'error' ? (p.message ?? 'AI provider errors') : p.state === 'online' ? 'Ready' : 'Ready (AI provider not used since launch)',
          connections: [aiConn, { name: 'Tool registry', state: 'connected', detail: `${n} tools enabled; approvals and permissions enforced centrally`, settings: 'system' }],
          facts: [
            { label: 'Model', value: p.model },
            { label: 'Background autonomy', value: AUTONOMY[this.d.settings().autonomy.level] }
          ]
        }
      }
      case 'finance': {
        const raw = this.d.finance.ledger.raw
        const accounts = (raw.prepare('SELECT count(*) AS n FROM fin_accounts WHERE archived = 0').get() as { n: number }).n
        const drafts = (raw.prepare('SELECT count(*) AS n FROM fin_transactions WHERE verified = 0').get() as { n: number }).n
        const reviews = (raw.prepare("SELECT count(*) AS n FROM fin_imports WHERE status = 'review'").get() as { n: number }).n
        const tx = (raw.prepare('SELECT count(*) AS n, max(posted_at) AS last FROM fin_transactions').get() as { n: number; last: string | null })
        const snap = this.d.repos.jobs.byKey('system:finance-snapshot')
        const attention = drafts > 0 || reviews > 0
        return {
          ok: true,
          attention,
          verified: accounts > 0,
          why: attention ? [drafts ? `${drafts} draft transaction(s) to confirm` : '', reviews ? `${reviews} import(s) waiting for review` : ''].filter(Boolean).join(' · ') : accounts ? `${accounts} account(s), ${tx.n} transaction(s)` : 'No accounts yet',
          connections: [
            { name: 'Local ledger', state: 'connected', detail: `${accounts} account(s), ${tx.n} transaction(s)${tx.last ? `, latest ${tx.last}` : ''}` },
            { name: 'Manual entry', state: 'available', detail: 'Accounts, balances, transactions, holdings' },
            { name: 'CSV import', state: 'available', detail: 'Staged and reviewed before anything is recorded' },
            { name: 'Daily net-worth snapshot', state: snap && snap.status !== 'failed' ? 'connected' : snap ? 'error' : 'off', detail: snap ? `${snap.status}${snap.runAt ? ` · next ${snap.runAt.slice(0, 16).replace('T', ' ')} UTC` : ''}${snap.lastError ? ` · ${snap.lastError}` : ''}` : 'not scheduled' },
            { name: 'Bank connection (Plaid / Flinks)', state: 'not-configured', detail: 'No provider account or credentials; manual and CSV data only' },
            { name: 'Market data', state: 'not-configured', detail: 'No licensed quote provider; prices are the ones you record' },
            { name: 'Exchange rates', state: 'available', detail: 'Dated rates you record (Bank of Canada feed not connected)' }
          ],
          facts: [
            { label: 'Accounts', value: String(accounts) },
            { label: 'Transactions', value: String(tx.n) },
            { label: 'Autonomy', value: 'Recommendation-only (no tool can move money)' }
          ]
        }
      }
      case 'voice': {
        const { status: v, services } = this.d.voice()
        const err = v.error ?? (v.stt === 'error' ? 'Speech recognition failed to load' : v.wakeWord === 'error' ? 'Wake word failed to load' : null)
        const ttsFallback = services.tts.fallback
        // The reason it is degraded comes first, so the card explains its own state.
        const problem = v.stt === 'missing-model' ? 'Speech recognition model missing' : v.wakeWord === 'missing-model' ? 'Wake-word model missing' : ttsFallback ? `Speaking with ${ttsFallback} (${services.tts.label}: ${services.tts.message ?? 'unavailable'})` : services.tts.state === 'error' ? `${services.tts.label}: ${services.tts.message ?? 'error'}` : null
        return {
          ok: true,
          attention: !!err,
          degraded: !err && !!problem,
          verified: v.micOn && v.stt === 'ready',
          why: err ?? problem ?? (!v.micOn ? 'Microphone off' : v.stt === 'loading' ? 'Loading speech recognition' : v.wakeWord === 'ready' ? 'Listening for “Hey JARVIS”' : 'Ready (wake word off)'),
          connections: [
            { name: 'Microphone', state: v.micOn ? 'connected' : 'off', detail: v.micOn ? 'on, processed on this Mac' : 'off', settings: 'voice' },
            { name: 'Wake word', state: v.wakeWord === 'ready' ? 'connected' : v.wakeWord === 'disabled' ? 'off' : 'error', detail: v.wakeWord, settings: 'voice' },
            { name: 'Speech recognition (Whisper, on-device)', state: v.stt === 'ready' ? 'connected' : v.stt === 'loading' ? 'available' : 'error', detail: services.stt.message ?? v.stt, settings: 'voice' },
            { name: `Speech output (${services.tts.label})`, state: services.tts.state === 'online' ? 'connected' : services.tts.state === 'error' || services.tts.state === 'offline' ? 'error' : services.tts.state === 'unconfigured' ? 'not-configured' : 'available', detail: services.tts.message ?? (ttsFallback ? `using ${ttsFallback}` : services.tts.state), settings: 'voice' }
          ]
        }
      }
      case 'intelligence': {
        const tavily = this.d.secretConfigured('tavily')
        return {
          ok: !aiDown,
          degraded: !tavily || p.state === 'error',
          verified: tavily && p.state === 'online',
          why: aiDown ? 'Needs the AI provider' : !tavily ? 'Web search key missing (news and weather still work)' : 'Ready',
          connections: [
            { name: 'Tavily web search', state: tavily ? 'connected' : 'not-configured', detail: tavily ? 'key stored in the Keychain' : 'add a key in Settings → System → Integrations', settings: 'system' },
            { name: 'Weather (Open-Meteo)', state: this.d.settings().location ? 'available' : 'not-configured', detail: this.d.settings().location?.name ?? 'set a location in Settings', settings: 'system' },
            { name: 'News feeds (RSS)', state: 'available', detail: `${this.d.settings().newsFeeds.length} feed(s)` },
            aiConn
          ]
        }
      }
      case 'memory': {
        const total = this.d.repos.memories.count()
        const pending = this.d.repos.memories.pending().length
        const kg = await this.d.knowledge?.().catch(() => null)
        // The graph is maintained every 30 minutes; over 2 hours without a pass means the job is not running.
        const kgStale = !!kg && (!kg.lastMaintenance || Date.now() - Date.parse(kg.lastMaintenance) > 2 * 3600_000)
        const kgDegraded = !!kg && (kg.errors.length > 0 || kgStale || !kg.semantic)
        const pct = (x: number | null): string => (x === null ? 'not measured yet' : `${Math.round(x * 100)}%`)
        const kgConn: BranchConnection[] = kg
          ? [
              {
                name: 'Knowledge Graph 2.0',
                state: kgDegraded ? 'error' : 'connected',
                detail: `${kg.nodes} items · ${kg.edges} links · ${kg.lastMaintenance ? `updated ${new Date(kg.lastMaintenance).toLocaleString()}` : 'not built yet'}${kgStale && kg.lastMaintenance ? ' (overdue)' : ''}${kg.errors.length ? ` · ${kg.errors.length} issue(s): ${kg.errors[0].slice(0, 120)}` : ''}${kg.semantic ? '' : ' · on-device embeddings unavailable'}`
              },
              { name: 'Graph AI extraction', state: kg.aiCalls === 0 ? 'off' : aiDown ? 'error' : 'available', detail: kg.aiCalls === 0 ? 'off (Settings → Memory)' : `${kg.aiCalls} call(s) per update · ${kg.pendingExtraction} record(s) waiting`, settings: 'memory' }
            ]
          : []
        return {
          ok: true,
          attention: pending > 0,
          degraded: kgDegraded,
          verified: true,
          why: pending ? `${pending} memory item(s) waiting for your review` : kgDegraded ? `Knowledge graph: ${kg!.errors[0]?.slice(0, 100) ?? (kgStale ? 'maintenance overdue' : 'semantic search unavailable')}` : `${total} memories`,
          connections: [
            ...kgConn,
            { name: 'Local database', state: 'connected', detail: `${total} memories` },
            { name: 'Conflict and extraction checks (AI utility model)', state: aiDown ? 'error' : 'available', detail: aiDown ? 'AI provider unavailable: new memories are saved without conflict checks' : 'compares new memories with similar ones' },
            { name: 'Automatic extraction', state: this.d.settings().memory.autoExtract ? 'connected' : 'off', detail: this.d.settings().memory.autoExtract ? 'learns from conversations when idle' : 'off', settings: 'memory' }
          ],
          facts: [
            { label: 'Waiting for review', value: String(pending) },
            ...(kg
              ? [
                  { label: 'Graph items / links', value: `${kg.nodes} / ${kg.edges}` },
                  { label: 'Graph retrieval@5 (vs similarity only)', value: `${pct(kg.retrievalAt5)} vs ${pct(kg.retrievalBaseline)}` },
                  { label: 'New discoveries', value: String(kg.discoveriesNew) },
                  { label: 'Maintenance job', value: kg.jobStatus ?? 'not scheduled' }
                ]
              : [])
          ]
        }
      }
      case 'spatial': {
        const v = { ...(await this.d.vision()), active: this.d.camera().active }
        const denied = v.permission === 'denied' || v.permission === 'restricted'
        return {
          ok: true,
          degraded: denied || !v.model,
          verified: !!v.model && v.permission === 'granted',
          why: denied ? 'Camera access denied in macOS privacy settings' : !v.model ? (v.reason ?? 'No vision-capable model') : v.permission === 'granted' ? 'Ready' : 'Ready (camera not yet used)',
          connections: [
            { name: 'Camera', state: v.permission === 'granted' ? 'connected' : denied ? 'error' : 'available', detail: v.active ? 'ON (indicator visible)' : `permission: ${v.permission}` },
            { name: 'Vision model', state: v.model ? 'connected' : 'not-configured', detail: v.model ? `${v.provider} · ${v.model}` : (v.reason ?? 'none'), settings: 'providers' },
            { name: 'Screen awareness', state: this.d.settings().awareness.mode === 'off' ? 'off' : 'connected', detail: this.d.settings().awareness.mode, settings: 'companion' }
          ],
          facts: [{ label: 'Frames analysed this session', value: String(v.framesSent) }]
        }
      }
      case 'automation': {
        const js = this.d.jobs()
        const a = this.d.settings().autonomy
        const waiting = this.d.repos.jobs.list({ statuses: ['awaiting_approval'], limit: 50 }).length
        const open = this.d.repos.jobs.list({ statuses: ['scheduled', 'queued', 'running', 'waiting_external', 'waiting_mac'], limit: 200 }).length
        return {
          ok: true,
          attention: waiting > 0,
          degraded: js.paused || js.breakers.length > 0,
          verified: true,
          why: waiting ? `${waiting} job(s) waiting for your approval` : js.paused ? 'Paused by you' : js.breakers.length ? `Paused after repeated failures: ${js.breakers.map((b) => b.kind).join(', ')}` : `${open} scheduled job(s)`,
          connections: [
            { name: 'Job engine', state: js.paused ? 'off' : 'connected', detail: js.paused ? 'paused' : `${open} scheduled · ${js.running} running` },
            { name: 'Background AI (utility model)', state: aiDown ? 'error' : 'available', detail: `${js.agentRunsToday} of ${a.dailyAgentRuns} runs used today` },
            aiConn
          ],
          facts: [
            { label: 'Autonomy', value: AUTONOMY[a.level] },
            { label: 'Concurrency', value: String(a.concurrency) }
          ]
        }
      }
      case 'learn': {
        const vs = this.d.visual?.() ?? { session: null, lessons: 0 }
        return {
          ok: true,
          degraded: aiDown,
          verified: true,
          why: vs.session ? `Lesson open: ${vs.session}` : `${vs.lessons} saved lesson(s)${aiDown ? ' · new lessons need the AI provider' : ''}`,
          connections: [
            { name: 'Visual Intelligence Engine', state: 'connected', detail: 'renders on this Mac (WebGL); built-in models work offline' },
            { name: 'Lesson library', state: 'connected', detail: `${vs.lessons} saved lesson(s)` },
            aiConn
          ],
          facts: [{ label: 'Saved lessons', value: String(vs.lessons) }]
        }
      }
      case 'archive': {
        const a = this.d.archive?.()
        if (!a) return { ok: false, why: 'The Archive runs in the JARVIS Mac app.', connections: [] }
        const s = a.stats
        const job = this.d.repos.jobs.byKey('system:archive-scan')
        const cloud = a.settings.analysis.cloud
        const denied = (Object.entries(a.settings.access) as [string, boolean][]).filter(([, v]) => !v).map(([k]) => k)
        return {
          ok: true,
          degraded: !a.reader,
          verified: s.total > 0,
          why: !a.reader ? 'The macOS media reader is missing: no thumbnails or metadata for new items' : s.total ? `${s.total} item(s) · ${formatBytes(s.bytes)}` : 'Empty: add photos and videos in the Archive',
          connections: [
            { name: 'Local media storage', state: 'connected', detail: `${s.total} item(s), ${formatBytes(s.bytes)} in ${s.storageDir}` },
            { name: 'macOS media reader (metadata, thumbnails)', state: a.reader ? 'connected' : 'error', detail: a.reader ? 'ImageIO + AVFoundation via jarvis-native' : 'jarvis-native not found' },
            { name: 'On-device analysis (labels, faces, text)', state: a.settings.analysis.onDevice ? 'connected' : 'off', detail: a.settings.analysis.onDevice ? `macOS Vision, on this Mac${a.settings.analysis.ocr ? ', with text recognition' : ''}` : 'off (Archive settings)', settings: 'archive' },
            { name: 'AI descriptions', state: cloud === 'off' ? 'off' : 'available', detail: cloud === 'off' ? 'off: no media leaves this Mac' : `${cloud === 'auto' ? 'automatic' : 'on request'}; sends one image at a time to your AI provider`, settings: 'archive' },
            { name: 'Authorized folders', state: a.folders ? 'connected' : 'off', detail: a.folders ? `${a.folders} folder(s), ${a.autoFolders} importing automatically` : 'none: imports only what you add' },
            { name: 'Archive indexing job', state: job && job.status !== 'failed' ? 'connected' : job ? 'error' : 'off', detail: job ? `${job.status}${job.lastError ? ` · ${job.lastError}` : ''}` : 'not scheduled' },
            { name: 'Branch access', state: denied.length ? 'available' : 'connected', detail: denied.length ? `blocked: ${denied.join(', ')}` : 'chat, Intelligence, Finance and Memory may read it', settings: 'archive' }
          ],
          facts: [
            { label: 'Photos', value: String(s.photos) },
            { label: 'Videos', value: String(s.videos) },
            { label: 'Screenshots', value: String(s.screenshots) },
            { label: 'Storage', value: formatBytes(s.bytes) }
          ]
        }
      }
      case 'performance': {
        const pf = this.d.performance?.()
        if (!pf) return { ok: false, why: 'Performance Intelligence runs in the JARVIS Mac app.', connections: [] }
        const job = this.d.repos.jobs.byKey('system:performance-daily')
        return {
          ok: true,
          attention: pf.atRisk + pf.overdue > 0,
          degraded: aiDown,
          verified: pf.active > 0,
          why: !pf.active ? 'No active goals yet' : pf.atRisk + pf.overdue ? `${pf.atRisk} goal(s) at risk, ${pf.overdue} overdue milestone(s)` : `${pf.active} active goal(s)${pf.running ? ' · timer running' : ''}`,
          connections: [
            { name: 'JARVIS Tasks', state: 'connected', detail: 'goal tasks are ordinary JARVIS tasks' },
            { name: 'Calendar', state: pf.calendar ? 'connected' : 'not-configured', detail: pf.calendar ? 'deadline conflicts, free time, work blocks (with approval)' : 'not connected: conflict and free-time analysis unavailable', settings: 'plugins' },
            aiConn,
            { name: 'Daily check & reports', state: job && job.status !== 'failed' ? 'connected' : job ? 'error' : 'off', detail: job ? `${job.status}${pf.lastReport ? ` · last report ${pf.lastReport}` : ''}` : 'not scheduled' }
          ],
          facts: [
            { label: 'Active goals', value: String(pf.active) },
            { label: 'Habits', value: String(pf.habits) },
            { label: 'At risk', value: String(pf.atRisk) }
          ]
        }
      }
      case 'engineering': {
        const e = this.d.engineering?.()
        if (!e) return { ok: false, why: 'Software Engineering Intelligence runs in the JARVIS Mac app.', connections: [] }
        return {
          ok: true,
          busy: e.running > 0,
          attention: e.failed > 0 || e.awaiting > 0,
          verified: e.analysed > 0,
          why: e.projects ? `${e.projects} repositor${e.projects === 1 ? 'y' : 'ies'} · ${e.running} task(s) running · ${e.awaiting} awaiting your review` : 'No repository connected yet',
          connections: [
            { name: 'git', state: 'connected', detail: 'Isolated worktrees and branches' },
            { name: 'macOS sandbox', state: 'connected', detail: 'Repository code runs without network or access to your secrets' },
            { name: 'AI developer', state: e.ai ? 'connected' : 'not-configured', detail: e.ai ? 'Development, AI review and root-cause analysis' : 'Needs an AI provider for development; analysis, tests and review work without one' }
          ],
          facts: [
            { label: 'Repositories', value: String(e.projects) },
            { label: 'Running', value: String(e.running) },
            { label: 'Awaiting review', value: String(e.awaiting) }
          ]
        } as never
      }
      case 'strategy': {
        const st = this.d.strategy?.()
        if (!st) return { ok: false, why: 'Strategic Intelligence runs in the JARVIS Mac app.', connections: [] }
        return {
          ok: true,
          degraded: st.sources.some((x) => x.enabled && x.lastError),
          attention: st.scanFailed,
          verified: !!st.lastScan,
          why: st.lastScan ? `${st.opportunities} open opportunit${st.opportunities === 1 ? 'y' : 'ies'} · ${st.fresh} new this week · last scan ${st.lastScan.slice(0, 16).replace('T', ' ')}` : 'No discovery scan yet',
          connections: st.sources.map((x) => ({ name: x.name, state: x.needs ? 'not-configured' : !x.enabled ? 'off' : x.lastError ? 'error' : 'connected', detail: x.needs ?? x.lastError ?? '' })),
          facts: [
            { label: 'Open opportunities', value: String(st.opportunities) },
            { label: 'New this week', value: String(st.fresh) }
          ]
        } as never
      }
      case 'science': {
        const o = this.d.science?.()
        if (!o) return { ok: false, why: 'Scientific Intelligence runs in the JARVIS Mac app.', connections: [] }
        const own = o.candidates.potential_candidate + o.candidates.needs_investigation + o.candidates.independently_supported
        const errs = o.sources.filter((x) => x.status === 'error')
        return {
          ok: true,
          degraded: errs.length > 0,
          attention: o.queue.failed > 0,
          verified: o.observations.analysed > 0 || o.history.papersIndexed > 0,
          why: !o.settings.enabled ? 'Research engine off — start it in Planet Discovery' : o.pausedReason ?? `${o.history.monthsDone}/${o.history.monthsTotal} months of literature · ${o.observations.analysed} light curves analysed · ${own} candidate(s)`,
          connections: o.sources.map((x) => ({ name: x.name, state: x.status === 'ok' ? 'connected' : x.status === 'error' ? 'error' : x.status === 'unconfigured' ? 'not-configured' : 'off', detail: x.detail })),
          facts: [
            { label: 'Papers indexed', value: String(o.history.papersIndexed) },
            { label: 'Light curves analysed', value: String(o.observations.analysed) },
            { label: 'JARVIS candidates', value: String(own) },
            { label: 'Calibration', value: `${o.calibration.recovered}/${o.calibration.attempted} known planets recovered` }
          ]
        }
      }
      case 'documents': {
        const d = this.d.documents?.()
        if (!d) return { ok: false, why: 'Document Centre runs in the JARVIS Mac app.', connections: [] }
        const job = this.d.repos.jobs.byKey('system:documents-monitor')
        const missing = d.folders.filter((f) => !f.exists)
        return {
          ok: true,
          attention: d.open > 0,
          degraded: missing.length > 0,
          verified: d.batches.some((b) => b.status === 'done'),
          why: !d.folders.length ? 'No folders authorized yet' : d.open ? `${d.open} organization suggestion(s) to review` : `${d.folders.length} folder(s) authorized`,
          connections: [
            { name: 'Authorized folders', state: d.folders.length ? (missing.length ? 'error' : 'connected') : 'not-configured', detail: d.folders.length ? d.folders.map((f) => `${f.path.replace(/^\/Users\/[^/]+/, '~')}${f.watch ? ' (watched)' : ''}${f.exists ? '' : ' — missing'}`).join(', ') : 'add folders in Document Centre' },
            aiConn,
            { name: 'Monitoring job', state: job && job.status !== 'failed' ? 'connected' : job ? 'error' : 'off', detail: job ? `${job.status}${job.lastError ? ` · ${job.lastError}` : ''}` : 'not scheduled' }
          ],
          facts: [
            { label: 'Folders', value: String(d.folders.length) },
            { label: 'Open suggestions', value: String(d.open) },
            { label: 'Batches', value: String(d.batches.length) }
          ]
        }
      }
      case 'studio': {
        const s = this.d.studio?.()
        if (!s) return { ok: false, why: 'The Video Creation Centre runs in the JARVIS Mac app.', connections: [] }
        const paid = s.providers.filter((p) => !p.local)
        const ready = paid.filter((p) => p.configured && p.enabled)
        return {
          ok: s.renderer,
          degraded: !s.renderer || aiDown,
          attention: s.failed > 0,
          verified: s.projects > 0,
          why: !s.renderer ? 'The native renderer is missing' : s.failed ? `${s.failed} failed job(s) to review` : `${s.projects} project(s) · ${ready.length ? `${ready.map((p) => p.name).join(', ')} ready` : 'no generation provider set up (editing and rendering work)'}`,
          connections: [
            aiConn,
            { name: 'Native renderer (AVFoundation)', state: s.renderer ? 'connected' : 'error', detail: s.renderer ? 'H.264 MP4, multitrack, transitions, text, audio mix' : 'jarvis-native not found' },
            ...s.providers.map((p) => ({ name: p.name, state: (p.local ? (p.configured ? 'connected' : 'off') : !p.configured ? 'not-configured' : !p.enabled ? 'off' : p.lastTest && !p.lastTest.ok ? 'error' : 'connected') as 'connected', detail: p.status, settings: p.local ? undefined : 'plugins' })),
            { name: 'Monthly budget', state: s.spend >= s.limit ? 'error' : 'available', detail: `$${s.spend.toFixed(2)} of $${s.limit.toFixed(2)} (estimated)` }
          ],
          facts: [
            { label: 'Projects', value: String(s.projects) },
            { label: 'Jobs running', value: String(s.active) },
            { label: 'Spend this month', value: `$${s.spend.toFixed(2)}` }
          ]
        }
      }
      case 'sonic': {
        const so = this.d.sonic?.()
        if (!so) return { ok: false, why: 'Sonic Intelligence runs in the JARVIS Mac app.', connections: [] }
        return {
          ok: true,
          degraded: so.failedJobs > 0,
          verified: true,
          why: so.failedJobs ? `${so.failedJobs} audio job(s) failed in the last day` : `${so.compositions} composition(s) · ${so.sounds} sound(s)`,
          connections: so.models.filter((m) => m.status === 'ready').map((m) => ({ name: m.name, state: !m.enabled ? 'available' : m.configured ? 'connected' : 'not-configured', detail: !m.enabled ? 'turned off' : m.configured ? 'ready' : 'needs a key' })),
          facts: [
            { label: 'Projects', value: String(so.projects) },
            { label: 'Sounds', value: String(so.sounds) },
            { label: 'Compositions', value: String(so.compositions) },
            { label: 'Jobs running', value: String(so.openJobs) }
          ]
        }
      }
      case 'hockey': {
        const hk = this.d.hockey?.()
        if (!hk) return { ok: false, why: 'Hockey Intelligence runs in the JARVIS Mac app.', connections: [] }
        const nhl = hk.sources.find((s) => s.name.startsWith('NHL'))
        const stale = !hk.lastCycle || Date.now() - Date.parse(hk.lastCycle) > 12 * 3600_000
        return {
          ok: true,
          degraded: nhl?.status === 'error' || stale,
          verified: !!hk.lastCycle && nhl?.status === 'ok',
          why: nhl?.status === 'error' ? `NHL data unavailable: ${nhl.lastError ?? 'error'}` : stale ? (hk.lastCycle ? 'Research job overdue' : 'Not updated yet') : `${hk.players} players · ${hk.prospects} prospects`,
          connections: hk.sources.map((s) => ({ name: s.name, state: s.status === 'ok' ? 'connected' : s.status === 'error' ? 'error' : s.status === 'not configured' ? 'not-configured' : 'available', detail: s.status === 'error' ? (s.lastError ?? 'error') : s.status })),
          facts: [
            { label: 'Players', value: String(hk.players) },
            { label: 'Full profiles', value: String(hk.profiles) },
            { label: 'Prospects', value: String(hk.prospects) },
            { label: 'Last research', value: hk.lastCycle ? new Date(hk.lastCycle).toLocaleString() : 'never' }
          ]
        }
      }
      case 'workforce': {
        const w = this.d.workforce?.()
        if (!w) return { ok: false, why: 'Agent Workforce runs in the JARVIS Mac app.', connections: [] }
        const budgetOut = w.tokensToday >= w.dailyTokens
        return {
          ok: w.enabled && !aiDown,
          attention: w.approvals > 0,
          degraded: w.failedToday > 0 || budgetOut,
          verified: w.agents > 0,
          why: !w.enabled ? 'Switched off in Agent Workforce settings' : aiDown ? 'No AI provider: agents cannot work' : w.approvals ? `${w.approvals} action(s) waiting for your approval` : budgetOut ? 'Daily token budget used up' : w.failedToday ? `${w.failedToday} mission(s) failed today${w.lastError ? `: ${w.lastError.slice(0, 120)}` : ''}` : w.activeMissions ? `${w.activeMissions} mission(s) in progress · ${w.running} agent task(s) running` : `${w.agents} agents ready`,
          connections: [aiConn, { name: 'Job engine (durable missions)', state: 'connected', detail: `${w.running} task(s) running` }, { name: 'Daily token budget', state: budgetOut ? 'error' : 'connected', detail: `${w.tokensToday.toLocaleString()} of ${w.dailyTokens.toLocaleString()} tokens used today` }],
          facts: [
            { label: 'Agents', value: String(w.agents) },
            { label: 'Missions in progress', value: String(w.activeMissions) },
            { label: 'Approvals waiting', value: String(w.approvals) },
            { label: 'Failed today', value: String(w.failedToday) }
          ]
        }
      }
      case 'evolution': {
        const ev = this.d.evolution?.()
        if (!ev) return { ok: false, why: 'Self-Improvement Intelligence runs in the JARVIS Mac app.', connections: [] }
        return {
          ok: ev.enabled,
          attention: ev.pending > 0,
          degraded: !!ev.lastError,
          verified: !!ev.lastMonitor,
          why: !ev.enabled ? 'Turned off in Evolution Centre settings' : ev.paused ? 'Emergency pause is on' : ev.pending ? `${ev.pending} approval(s) waiting for you` : ev.lastMonitor ? `Monitoring · ${ev.proposals} active proposal(s) · last pass ${ev.lastMonitor.slice(0, 16).replace('T', ' ')}` : 'No monitoring pass yet',
          connections: [aiConn, { name: 'Software Engineering Intelligence', state: 'connected', detail: 'Code changes run in isolated branches; merges need your approval' }, { name: 'Technology discovery (Tavily)', state: this.d.secretConfigured('tavily') ? 'connected' : 'not-configured', detail: this.d.secretConfigured('tavily') ? 'Search available' : 'Add a Tavily key to research new technology', settings: 'providers' }],
          facts: [
            { label: 'Active proposals', value: String(ev.proposals) },
            { label: 'Pending approvals', value: String(ev.pending) },
            { label: 'Experiments running', value: String(ev.experiments) },
            { label: 'Autonomous operations', value: ev.paused ? 'Paused' : ev.autonomous ? 'On' : 'Off' }
          ]
        }
      }
      case 'integrations': {
        const g = this.d.google()
        const ap = await this.appleStatus()
        const gconn = (s: GoogleStatus, name: string): BranchConnection => ({ name, state: s.connected ? (s.state === 'error' ? 'error' : 'connected') : s.clientConfigured ? 'available' : 'not-configured', detail: s.message ?? (s.connected ? (s.email ?? 'connected') : 'not connected'), settings: 'system' })
        const conns: BranchConnection[] = [
          gconn(g.gmail, 'Gmail'),
          gconn(g.calendar, 'Google Calendar'),
          { name: 'Apple Calendar & Reminders', state: !ap ? 'available' : ap.calendar === 'granted' ? (ap.calendarCheck?.ok === false ? 'error' : 'connected') : ap.calendar === 'denied' ? 'error' : 'available', detail: !ap ? 'not checked' : `calendar ${ap.calendar}, reminders ${ap.reminders}${ap.calendarCheck?.error ? ` · ${ap.calendarCheck.error}` : ''}`, settings: 'system' },
          { name: 'Safari', state: 'available', detail: 'used on request; macOS asks for Automation permission the first time' },
          { name: 'Mac apps and settings', state: 'available', detail: 'on-device helper' },
          { name: 'Notion', state: this.d.pluginLinked?.('notion') ? 'connected' : 'not-configured', detail: this.d.pluginLinked?.('notion') ? 'integration token stored; test it in Settings → Plugins' : 'not connected (Settings → Plugins & Integrations)', settings: 'plugins' },
          { name: 'Canva', state: this.d.pluginLinked?.('canva') ? 'connected' : 'not-configured', detail: this.d.pluginLinked?.('canva') ? 'signed in' : 'not connected (Settings → Plugins & Integrations)', settings: 'plugins' }
        ]
        const errors = conns.filter((c) => c.state === 'error')
        const connected = conns.filter((c) => c.state === 'connected').length
        return {
          ok: true,
          degraded: errors.length > 0,
          verified: connected > 0,
          why: errors.length ? `Problem: ${errors.map((e) => e.name).join(', ')}` : `${connected} connected`,
          connections: conns
        }
      }
    }
  }
}

const AUTONOMY: Record<1 | 2 | 3 | 4, string> = {
  1: 'Recommend (observe and suggest)',
  2: 'Approval required (prepare drafts, you confirm)',
  3: 'Authorized automation (JARVIS’s own records)',
  4: 'Authorized automation + follow-up jobs'
}
