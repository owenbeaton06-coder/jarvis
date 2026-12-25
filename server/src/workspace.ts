// A signed-in user's JARVIS on the server: the Mac app's own core (repositories, memory,
// orchestrator, research, and the browser-safe tools) over a SQLite working copy that syncs with
// the hub in-process. The copy is a cache: it can be deleted at any time and is rebuilt from the
// hub on next use. Shell, file, app, system and macOS calendar tools are never registered here.
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { MainEvent, SecretName, SecretStatus, Settings } from '../../src/shared/types'
import { SHARED_SECRETS, SHARED_SETTINGS, SHARED_VOICE, type SharedSecret } from '../../src/shared/sync'
import { createRepos, type Repos } from '../../src/main/db'
import { SecretVault } from '../../src/main/secrets'
import { MemoryService } from '../../src/main/memory/service'
import { ApprovalBroker, ToolRegistry } from '../../src/main/tools/registry'
import { ALL_TOOLS } from '../../src/main/tools'
import { ProviderManager } from '../../src/main/llm/manager'
import { Orchestrator } from '../../src/main/llm/orchestrator'
import { IntelService } from '../../src/main/intel'
import { NativeBridge } from '../../src/main/integrations/native'
import { buildBriefing } from '../../src/main/insight/briefing'
import { SyncEngine } from '../../src/main/sync/engine'
import { coreHandlers, type Handlers } from '../../src/main/core/handlers'
import type { Bus } from './bus'
import type { SecretBox } from './crypto'
import type { Hub } from './hub'
import type { Commerce } from './commerce'
import { DEFAULT_PLANS, type Entitlements } from './plans'
import { MIRRORED_KEYS, REMOTE_TOOLS, mirrorKey, readableFromAnotherDevice } from '../../src/shared/mobile'
import { defineTool, type Tool } from '../../src/main/tools/registry'
import type { MacLinks } from './mac'
import type { PushService } from './push'

/** Tools that act only on the user's own synced data or the public web. */
export const WEB_TOOLS = new Set([
  'memory_save', 'memory_search', 'memory_update', 'memory_forget',
  'tasks_list', 'tasks_add', 'tasks_update', 'tasks_complete', 'tasks_delete', 'project_overview', 'library_search',
  'notes_create', 'notes_search', 'notes_get', 'notes_update', 'notes_delete',
  'web_search', 'web_read', 'news_headlines', 'weather_get', 'daily_briefing'
])

export const SURFACE = 'the JARVIS website (a browser, possibly on another device). Here you can use memory, tasks, notes, projects, web research, news, weather and the briefing. Mac-only abilities (files, apps, shell, scripts, system status, volume and media, macOS Calendar and Reminders, Gmail) are not available on the website: if asked, say so plainly and suggest the Mac app. The mac_* tools ask the user’s own Mac over a secure link and only work while it is online and allows it: report exactly what they return, and never say something happened on the Mac unless the tool said it did.'

const WEB_NATIVE = 'Calendar, reminders and other macOS features are available in the JARVIS Mac app, not on the website.'

export class MacOnlyError extends Error {
  readonly statusCode = 400
  constructor(what: string) {
    super(`${what} is available in the JARVIS Mac app, not on the website.`)
  }
}

/** Requests to the user's Mac. Looking runs directly (the Mac still decides); every action asks the user first. */
function macTools(mac: MacLinks, userId: string): Tool[] {
  return REMOTE_TOOLS.map((t) =>
    defineTool({
      name: `mac_${t.name}`,
      description: `On the user’s Mac (only while it is online): ${t.description}.`,
      schema: t.schema as never,
      risk: t.kind === 'view' ? 'safe' : 'always-confirm',
      category: t.category as never,
      describe: (i: Record<string, unknown>) => ({ title: t.title, detail: Object.entries(i).map(([k, v]) => `${k}: ${String(v)}`).join('\n') || mac.status(userId).name || '' }),
      run: async (i: Record<string, unknown>) => mac.request(userId, t.name, i)
    })
  )
}

export interface WorkspaceDeps {
  mac?: MacLinks
  push?: PushService
  hub: Hub
  bus: Bus
  box: SecretBox
  dataDir: string
  modelsDir: string
  log: (msg: string, err?: unknown) => void
  commerce: Commerce
  /** The operator's own keys, lent to accounts whose plan includes hosted AI (metered). */
  operator: { groq?: string; tavily?: string }
}

export class Workspace {
  readonly repos: Repos
  readonly engine: SyncEngine
  private vault: SecretVault
  private memory: MemoryService
  private registry: ToolRegistry
  private providers: ProviderManager
  private orchestrator: Orchestrator
  private intel: IntelService
  private listeners = new Set<(e: MainEvent) => void>()
  private handlers: Partial<Handlers>
  private syncTimer: NodeJS.Timeout | null = null
  private idleTimer: NodeJS.Timeout | null = null
  lastUsed = Date.now()
  timezone: string | undefined
  /** Refreshed from the subscription on every request; the free plan until then. */
  ent: Entitlements = DEFAULT_PLANS.free.entitlements
  email: string | null = null

  constructor(
    readonly userId: string,
    private d: WorkspaceDeps
  ) {
    const dir = join(d.dataDir, 'workspaces')
    mkdirSync(dir, { recursive: true })
    this.repos = createRepos(join(dir, `${userId}.db`))
    const box = d.box
    this.vault = new SecretVault(
      this.repos.db,
      {
        isAvailable: () => true,
        encrypt: (s) => Buffer.from(box.seal(s, `workspace/${userId}`)),
        decrypt: (b) => box.open(b.toString(), `workspace/${userId}`)
      },
      // Never the server's environment; the operator's keys only when the plan includes hosted AI.
      { env: false, fallback: (name) => (this.ent.hostedAi && (name === 'groq' || name === 'tavily') ? (d.operator[name] ?? null) : null) }
    )
    const emit = (e: MainEvent) => this.emit(e)
    const settings = () => this.settings
    this.memory = new MemoryService(this.repos, d.modelsDir, { askBeforeSensitive: () => this.settings.memory.askBeforeSensitive, log: d.log, maxMemories: () => this.ent.memoryLimit })
    const noDesktop = async () => {
      throw new MacOnlyError('That')
    }
    this.registry = new ToolRegistry(
      {
        repos: this.repos,
        vault: this.vault,
        native: new NativeBridge('', WEB_NATIVE),
        settings,
        emit,
        openExternal: noDesktop,
        pickFile: noDesktop,
        trashItem: noDesktop,
        grantedPaths: new Set(),
        homeDir: '/nonexistent',
        memory: this.memory
      },
      new ApprovalBroker(emit)
    ).register(...ALL_TOOLS.filter((t) => WEB_TOOLS.has(t.name)), ...(d.mac ? macTools(d.mac, userId) : []))
    this.providers = new ProviderManager(settings, this.vault, emit)
    const gate = () => (this.settings.provider === 'custom' ? { ok: false as const, reason: 'A custom (self-hosted) AI endpoint only works from the Mac app. Choose Groq, Anthropic or OpenAI in Settings to use JARVIS on the website.' } : this.providers.canSend())
    this.orchestrator = new Orchestrator({
      repos: this.repos,
      registry: this.registry,
      provider: () => this.providers.build(),
      settings,
      emit: (e) => {
        emit(e)
        if (e.type === 'chat-done' || e.type === 'chat-error') this.scheduleExtraction(e.conversationId)
        // The app was closed or suspended before the answer came.
        if (e.type === 'chat-done' && !this.watched && e.message.text) void d.push?.send(userId, { category: 'replies', title: 'JARVIS replied', body: e.message.text.replace(/[#*_`]/g, '').slice(0, 200), url: '/app?open=chat' }).catch((err) => d.log('push failed', err))
      },
      speech: () => null,
      gate,
      report: (o) => (o.ok ? this.providers.reportSuccess(o.latencyMs) : this.providers.failed(o.error)),
      log: d.log,
      memory: this.memory,
      timezone: () => this.timezone,
      surface: SURFACE
    })
    this.intel = new IntelService({ repos: this.repos, registry: this.registry, provider: () => this.providers.build(), settings, emit, gate, log: d.log })
    this.engine = new SyncEngine(
      this.repos.db.$raw,
      {
        push: async (req) => {
          const res = await d.hub.push(userId, req)
          d.bus.publish(userId, { type: 'sync', rev: res.rev }, req.deviceId)
          return res
        },
        pull: (since, limit) => d.hub.pull(userId, since, limit)
      },
      { onApplied: (entities) => this.applied(entities), log: d.log }
    )
    this.handlers = this.buildHandlers()
  }

  get settings(): Settings {
    return this.repos.settings.get()
  }

  async open(): Promise<void> {
    this.repos.reports.failStale()
    await this.engine.sync()
    await this.loadKeys()
    setTimeout(() => void this.memory.index(), 1000)
  }

  /** The account's keys, decrypted into this workspace's (encrypted) vault. */
  async loadKeys(): Promise<void> {
    const keys = await this.d.hub.secrets(this.userId)
    for (const name of SHARED_SECRETS) {
      const v = keys[name]
      if (v && v !== this.vault.local(name)) this.vault.set(name, v)
      else if (!v && this.vault.local(name)) this.vault.clear(name)
    }
    void this.providers.refresh()
  }

  subscribe(fn: (e: MainEvent) => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  get watched(): boolean {
    return this.listeners.size > 0
  }

  private emit(e: MainEvent): void {
    for (const l of this.listeners) l(e)
    if (e.type === 'data-changed' || e.type === 'chat-done' || e.type === 'chat-user' || e.type === 'memory-pending') this.scheduleSync()
  }

  private applied(entities: Set<string>): void {
    const map: Record<string, Extract<MainEvent, { type: 'data-changed' }>['entity']> = {
      project: 'projects', conversation: 'conversations', message: 'conversations', memory: 'memories', episode: 'memories', task: 'tasks', note: 'notes', report: 'reports', notification: 'notifications', activity: 'activity', setting: 'settings'
    }
    for (const e of new Set([...entities].map((x) => map[x]))) for (const l of this.listeners) l({ type: 'data-changed', entity: e })
    if (entities.has('memory') || entities.has('episode')) void this.memory.index()
    if (entities.has('setting')) void this.providers.refresh()
  }

  scheduleSync(): void {
    if (this.syncTimer) clearTimeout(this.syncTimer)
    this.syncTimer = setTimeout(() => void this.engine.sync().catch((e) => this.d.log('workspace sync failed', e)), 300)
  }

  /** Another device pushed: bring this copy up to date now. */
  pullNow(): void {
    void this.engine.sync().catch((e) => this.d.log('workspace sync failed', e))
  }

  private scheduleExtraction(conversationId: number): void {
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = setTimeout(() => {
      try {
        void this.orchestrator.maybeExtract(conversationId, this.providers.build(), true).catch((e) => this.d.log('memory extraction failed', e))
      } catch {
        /* provider not configured */
      }
    }, 3 * 60 * 1000)
  }

  async refreshEntitlements(email: string | null): Promise<void> {
    this.email = email
    const before = this.ent.hostedAi
    this.ent = (await this.d.commerce.entitlements(this.userId, email)).entitlements
    if (before !== this.ent.hostedAi) void this.providers.refresh()
  }

  /** True when the next AI call would use JARVIS's key rather than the user's own. */
  private hosted(): boolean {
    const p = this.settings.provider
    return p === 'groq' && !this.vault.local('groq') && !!this.d.operator.groq && this.ent.hostedAi
  }

  async call(method: string, args: unknown[]): Promise<unknown> {
    this.lastUsed = Date.now()
    const h = (this.handlers as Record<string, ((...a: unknown[]) => unknown) | undefined>)[method]
    if (!h) {
      // The Mac's panels: its last published copy (read-only).
      if (MIRRORED_KEYS.has(mirrorKey(method, args))) {
        const m = await this.d.hub.mirror(this.userId, mirrorKey(method, args))
        if (m) return m.data
        throw new Error('This comes from the JARVIS Mac app: open it on your Mac once and it will show here.')
      }
      // Any other Mac screen: ask the Mac now and keep a copy; when it can't be reached, show the copy.
      if (this.d.mac && readableFromAnotherDevice(method, args)) {
        const key = mirrorKey(method, args)
        try {
          const data = await this.d.mac.read(this.userId, method, args)
          if (JSON.stringify(data ?? null).length < 2_000_000) void this.d.hub.setMirror(this.userId, [{ key, data }]).then(() => this.d.hub.keepMirror(this.userId)).catch(() => undefined)
          return data
        } catch (e) {
          const copy = await this.d.hub.mirror(this.userId, key)
          if (copy) return { __macCopyFrom: copy.at, value: copy.data }
          throw new Error(`This comes from the JARVIS Mac app. ${e instanceof Error ? e.message : ''} Open JARVIS on your Mac, with Settings → Account → Your other devices set to Look only, and it will show here.`.replace(/\s+/g, ' '))
        }
      }
      throw new MacOnlyError(macOnlyLabel(method))
    }
    const out = await h(...args)
    this.scheduleSync()
    return out
  }

  private secretStatus = async (): Promise<SecretStatus[]> => (await this.d.hub.secretStatus(this.userId)).map((s) => ({ name: s.name as SecretName, configured: s.configured, hint: s.hint }))

  private buildHandlers(): Partial<Handlers> {
    const r = this.repos
    const shared = (name: SecretName): SharedSecret => {
      if (!(SHARED_SECRETS as readonly string[]).includes(name)) throw new MacOnlyError('That credential')
      return name as SharedSecret
    }
    const keysChanged = async () => {
      this.d.bus.publish(this.userId, { type: 'secrets' })
      await this.loadKeys()
    }
    return {
      ...coreHandlers({ repos: r, memory: this.memory, orchestrator: this.orchestrator, registry: this.registry, intel: this.intel, providers: this.providers, settings: () => this.settings, emit: (e) => this.emit(e) }),
      'settings.update': (patch) => {
        const before = this.settings
        const next = r.settings.update(sharedPatch(patch))
        if (before.provider !== next.provider || before.groqModel !== next.groqModel || before.anthropicModel !== next.anthropicModel || before.openaiModel !== next.openaiModel) void this.providers.refresh()
        return next
      },
      'secrets.status': () => this.secretStatus(),
      'secrets.set': async (name, value) => {
        await this.d.hub.setSecret(this.userId, shared(name), value)
        await keysChanged()
        return (await this.secretStatus()).find((s) => s.name === name)!
      },
      'secrets.clear': async (name) => {
        await this.d.hub.clearSecret(this.userId, shared(name))
        await keysChanged()
        return (await this.secretStatus()).find((s) => s.name === name)!
      },
      'chat.send': async (text, opts) => {
        if (opts?.attachments?.some((a) => a.kind !== 'image')) throw new MacOnlyError('Attaching documents')
        const images = (opts?.attachments ?? []).filter((a): a is Extract<typeof a, { kind: 'image' }> => a.kind === 'image').slice(0, 4)
        if (images.some((a) => a.data.length > 8_000_000)) throw new Error('That image is too large (max ~6 MB).')
        const attachments = images.length ? { blocks: images.map((a) => ({ type: 'image' as const, mediaType: a.mediaType, data: a.data })), views: images.map((a) => ({ kind: 'image' as const, name: a.name, thumb: a.thumb })) } : undefined
        // Metered before the request: the limit is enforced here on the server, not in the interface.
        if (this.hosted() && this.providers.canSend().ok) await this.d.commerce.consume(this.userId, 'messages', this.ent.dailyMessages)
        const { conversationId, blocked } = this.orchestrator.send(text.slice(0, 20_000), { conversationId: opts?.conversationId, attachments })
        return { conversationId, ...(blocked ? { blocked } : {}) }
      },
      'chat.cancel': () => this.orchestrator.cancel(),
      'intel.run': async (input) => {
        if (input.kind === 'document') throw new MacOnlyError('Document analysis')
        if (this.hosted()) await this.d.commerce.consume(this.userId, 'research', this.ent.dailyResearch)
        return this.intel.start({ kind: input.kind, query: input.query.slice(0, 2000) })
      },
      'briefing.get': () => buildBriefing({ repos: r, native: new NativeBridge('', WEB_NATIVE), settings: this.settings, pendingApprovals: this.registry.approvals.list().length, offMac: WEB_NATIVE }),
      'app.info': () => ({ version: process.env.JARVIS_VERSION ?? '0.1.0', dataDir: '', platform: 'web' }),
      'integrations.status': () => ({ calendar: 'unavailable', reminders: 'unavailable', wakeWord: 'missing-model', stt: 'missing-model' }),
      'voice.status': () => ({ micOn: false, mode: 'off', wakeWord: 'disabled', stt: 'missing-model', error: null }),
      'voice.services': () => {
        const off = { state: 'unconfigured' as const, message: 'Voice is available in the Mac app.', fallback: null, checkedAt: null, latencyMs: null }
        return { tts: { engine: 'none', label: 'Mac app only', ...off }, stt: { engine: 'none', label: 'Mac app only', ...off } }
      },
      'google.status': () => {
        const st = { connected: false, email: null, scopes: [], missingScopes: [], clientConfigured: false, error: null, connecting: false, message: 'Gmail and Google Calendar are connected from the Mac app.' }
        return { gmail: st, calendar: st } as never
      },
      'voice.transcribe': async (audioBase64, mime) => {
        // Speech from the website's microphone: Whisper on Groq, with the user's key (or the plan's
        // hosted key). The audio is not stored anywhere.
        const key = this.vault.get('groq')
        if (!key) throw new Error('Voice on the website needs a GroqCloud key (Settings → AI Providers).')
        if (typeof audioBase64 !== 'string' || audioBase64.length > 4_000_000) throw new Error('That recording is too long (about 2 minutes at most).')
        const type = /^audio\/(webm|ogg|mp4|mpeg|wav|x-m4a)(;.*)?$/.test(mime) ? mime.split(';')[0] : 'audio/webm'
        const ext = { 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/mpeg': 'mp3', 'audio/wav': 'wav' }[type] ?? 'webm'
        const form = new FormData()
        form.append('file', new Blob([Buffer.from(audioBase64, 'base64')], { type }), `speech.${ext}`)
        form.append('model', this.settings.voice.groqSttModel || 'whisper-large-v3-turbo')
        form.append('response_format', 'json')
        form.append('language', 'en')
        const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: form, signal: AbortSignal.timeout(30000) })
        if (res.status === 429) throw new Error('Speech recognition is rate-limited right now. Try again in a moment, or type instead.')
        if (!res.ok) throw new Error(`Speech recognition failed (${res.status}).`)
        const text = String(((await res.json()) as { text?: string }).text ?? '').trim()
        return { text }
      },
      'mirror.at': () => this.d.hub.mirrorAt(this.userId),
      'mac.status': () => this.d.mac?.status(this.userId) ?? { online: false, name: null, access: 'off' },
      // Only looking, from the interface; actions always go through a tool with an approval.
      'mac.view': async (tool) => {
        if (!this.d.mac || REMOTE_TOOLS.find((t) => t.name === tool)?.kind !== 'view') throw new Error('That cannot be viewed from here.')
        return this.d.mac.request(this.userId, tool, {})
      },
      'calendar.upcoming': () => [],
      'reminders.list': () => [],
      'diagnostics.last': () => null
    }
  }

  async close(): Promise<void> {
    if (this.syncTimer) clearTimeout(this.syncTimer)
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.orchestrator.cancel()
    await this.engine.sync().catch(() => undefined)
    this.repos.db.$raw.close()
  }

  destroy(): void {
    if (this.syncTimer) clearTimeout(this.syncTimer)
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.orchestrator.cancel()
    this.repos.db.$raw.close()
    const base = join(this.d.dataDir, 'workspaces', `${this.userId}.db`)
    for (const f of [base, `${base}-wal`, `${base}-shm`]) rmSync(f, { force: true })
  }
}

/** Only the shared preferences can be changed from the website (never permissions, scripts, folders, endpoints). */
export function sharedPatch(patch: Partial<Settings>): Partial<Settings> {
  const out: Record<string, unknown> = {}
  for (const k of SHARED_SETTINGS) if (k in patch) out[k] = (patch as Record<string, unknown>)[k]
  if (patch.voice) {
    const v: Record<string, unknown> = {}
    for (const k of SHARED_VOICE) if (k in patch.voice) v[k] = (patch.voice as Record<string, unknown>)[k]
    if (Object.keys(v).length) out.voice = v
  }
  if (out.provider === 'custom') delete out.provider
  return out as Partial<Settings>
}

function macOnlyLabel(method: string): string {
  const area = method.split('.')[0]
  return (
    { library: 'The Second Brain document index', voice: 'Voice', system: 'System status', calendar: 'The calendar', reminders: 'Reminders', mail: 'Gmail', google: 'Google', app: 'That', integrations: 'macOS integration', diagnostics: 'Diagnostics' }[area] ?? 'That'
  )
}
