// Composition root: builds every service and exposes the RPC handlers.
import { app, BrowserWindow, dialog, globalShortcut, safeStorage, shell, systemPreferences } from 'electron'
import { existsSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Rpc, RpcMethod } from '@shared/api'
import type { IntegrationStatus, MainEvent, Settings, VoiceStatus } from '@shared/types'
import { createRepos, type Repos } from './db'
import { SecretVault } from './secrets'
import { NativeBridge } from './integrations/native'
import { ApprovalBroker, ToolRegistry } from './tools/registry'
import { coreTools } from './tools/core'
import { infoTools } from './tools/info'
import { desktopTools, expandPath } from './tools/desktop'
import { Orchestrator } from './llm/orchestrator'
import { AnthropicProvider } from './llm/anthropic'
import { OpenAICompatProvider } from './llm/openaiCompat'
import { ProviderError, type LLMProvider } from './llm/provider'
import { SpeechService } from './voice/speech'
import { VoiceController, parseYesNo } from './voice/controller'
import { WakeWordDetector } from './voice/wakeWord'
import { LocalWhisper, OpenAITranscriber, Vad, type SpeechToText } from './voice/stt'
import { listMacVoices } from './voice/tts'
import { systemSnapshot } from './integrations/system'
import { fetchWeather, geocode } from './integrations/weather'
import { fetchHeadlines } from './integrations/news'

type Handlers = { [M in RpcMethod]: (...args: Parameters<Rpc[M]>) => ReturnType<Rpc[M]> | Promise<Awaited<ReturnType<Rpc[M]>>> }

export interface Paths {
  dataDir: string
  models: string
  nativeBin: string
}

export function resolvePaths(): Paths {
  const dataDir = app.getPath('userData')
  mkdirSync(dataDir, { recursive: true })
  const res = app.isPackaged ? process.resourcesPath : join(__dirname, '..', '..', 'resources')
  return { dataDir, models: join(res, 'models'), nativeBin: join(res, 'bin', 'jarvis-native') }
}

export class JarvisApp {
  readonly repos: Repos
  readonly vault: SecretVault
  readonly native: NativeBridge
  readonly registry: ToolRegistry
  readonly orchestrator: Orchestrator
  readonly speech: SpeechService
  private voice: VoiceController | null = null
  private voiceStatus: VoiceStatus = { micOn: false, mode: 'off', wakeWord: 'disabled', stt: 'loading', error: null }
  private stt: SpeechToText | null = null
  private sttKey = ''
  private window: BrowserWindow | null = null
  private grantedPaths = new Set<string>()
  private weatherCache: { at: number; key: string; data: Awaited<ReturnType<typeof fetchWeather>> } | null = null
  private newsCache: { at: number; data: Awaited<ReturnType<typeof fetchHeadlines>> } | null = null
  private lastConversation: number | null = null
  private idleTimer: NodeJS.Timeout | null = null

  constructor(readonly paths: Paths) {
    this.repos = createRepos(join(paths.dataDir, 'jarvis.db'))
    this.vault = new SecretVault(this.repos.db, {
      isAvailable: () => safeStorage.isEncryptionAvailable(),
      encrypt: (s) => safeStorage.encryptString(s),
      decrypt: (b) => safeStorage.decryptString(b)
    })
    this.native = new NativeBridge(paths.nativeBin)
    const emit = (e: MainEvent) => this.emit(e)
    const approvals = new ApprovalBroker(emit)
    this.registry = new ToolRegistry(
      {
        repos: this.repos,
        vault: this.vault,
        native: this.native,
        settings: () => this.settings,
        emit,
        openExternal: (url) => shell.openExternal(url),
        pickFile: () => this.pickFile(),
        trashItem: (p) => shell.trashItem(p),
        grantedPaths: this.grantedPaths,
        homeDir: homedir()
      },
      approvals
    ).register(...coreTools, ...infoTools, ...desktopTools)
    this.speech = new SpeechService(() => this.settings, this.vault, emit, this.log)
    this.orchestrator = new Orchestrator({
      repos: this.repos,
      registry: this.registry,
      provider: () => this.provider(),
      settings: () => this.settings,
      emit: (e) => {
        this.emit(e)
        if (e.type === 'chat-done' || e.type === 'chat-error') this.scheduleIdleExtraction(e.conversationId)
      },
      speech: (voice) => (voice || this.settings.voice.speakResponses ? this.speech.sink() : null),
      log: this.log
    })
  }

  get settings(): Settings {
    return this.repos.settings.get()
  }

  log = (msg: string, err?: unknown): void => {
    console.error(`[jarvis] ${msg}`, err instanceof Error ? err.message : (err ?? ''))
  }

  attach(win: BrowserWindow): void {
    this.window = win
  }

  emit(e: MainEvent): void {
    const w = this.window
    if (w && !w.isDestroyed()) w.webContents.send('event', e)
  }

  provider(): LLMProvider {
    const s = this.settings
    if (s.provider === 'anthropic') {
      const key = this.vault.get('anthropic')
      if (!key) throw new ProviderError('No Anthropic API key is configured. Add one in Settings > AI Provider and I will be right with you.', 'config')
      return new AnthropicProvider(key, s.anthropicModel, s.utilityModel, s.effort)
    }
    if (!s.openaiBaseUrl || !s.openaiModel) throw new ProviderError('The OpenAI-compatible provider needs a base URL and model in Settings.', 'config')
    return new OpenAICompatProvider(this.vault.get('openai'), s.openaiBaseUrl, s.openaiModel)
  }

  /** Extract memories once a conversation has been quiet for 3 minutes. */
  private scheduleIdleExtraction(conversationId: number): void {
    this.lastConversation = conversationId
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = setTimeout(() => {
      try {
        void this.orchestrator.maybeExtract(conversationId, this.provider(), true).catch((e) => this.log('memory extraction failed', e))
      } catch {
        /* provider not configured */
      }
    }, 3 * 60 * 1000)
  }

  async shutdown(): Promise<void> {
    if (this.idleTimer) clearTimeout(this.idleTimer)
    if (this.lastConversation) {
      try {
        await Promise.race([this.orchestrator.maybeExtract(this.lastConversation, this.provider(), true), new Promise((r) => setTimeout(r, 8000))])
      } catch {
        /* ignore on exit */
      }
    }
    await this.stt?.release().catch(() => undefined)
    this.repos.db.$raw.close()
  }

  // ---------------- voice ----------------

  private setVoiceStatus(patch: Partial<VoiceStatus>): void {
    this.voiceStatus = { ...this.voiceStatus, ...patch }
    this.emit({ type: 'voice-status', status: this.voiceStatus })
  }

  private async ensureStt(): Promise<SpeechToText> {
    const v = this.settings.voice
    const key = `${v.stt}:${v.whisperModel}`
    if (this.stt && this.sttKey === key) return this.stt
    await this.stt?.release().catch(() => undefined)
    this.stt = null
    if (v.stt === 'openai') {
      const k = this.vault.get('openai')
      if (!k) throw new Error('OpenAI speech recognition is selected but no OpenAI key is configured.')
      this.stt = new OpenAITranscriber(k)
    } else {
      this.setVoiceStatus({ stt: 'loading' })
      this.stt = await LocalWhisper.create(this.paths.models, v.whisperModel)
    }
    this.sttKey = key
    this.setVoiceStatus({ stt: 'ready' })
    return this.stt
  }

  private voiceStarting: Promise<void> | null = null

  /** Idempotent: concurrent calls share one initialization. */
  startVoice(): Promise<void> {
    this.voiceStarting ??= this.startVoiceInner().finally(() => (this.voiceStarting = null))
    return this.voiceStarting
  }

  private async startVoiceInner(): Promise<void> {
    if (this.voice) {
      this.voice.start()
      this.setVoiceStatus({ micOn: true, mode: this.voice.mode })
      return
    }
    if (process.platform === 'darwin') {
      const ok = await systemPreferences.askForMediaAccess('microphone')
      if (!ok) {
        this.setVoiceStatus({ micOn: false, error: 'Microphone access is denied. Enable JARVIS (or Electron in development) in System Settings > Privacy & Security > Microphone.' })
        throw new Error('Microphone access denied')
      }
    }
    try {
      const stt = await this.ensureStt()
      const vad = await Vad.create(this.paths.models)
      let wake: WakeWordDetector | null = null
      const wakeModel = join(this.paths.models, 'hey_jarvis_v0.1.onnx')
      if (!existsSync(wakeModel)) this.setVoiceStatus({ wakeWord: 'missing-model' })
      else {
        try {
          wake = await WakeWordDetector.create(this.paths.models)
          this.setVoiceStatus({ wakeWord: this.settings.voice.wakeWordEnabled ? 'ready' : 'disabled' })
        } catch (e) {
          this.log('wake word init failed', e)
          this.setVoiceStatus({ wakeWord: 'error', error: 'Wake-word engine failed to load; push-to-talk still works.' })
        }
      }
      // STT engine can change in Settings; route through a proxy that always uses the current one.
      const sttProxy: SpeechToText = { id: 'proxy', transcribe: async (pcm, o) => (await this.ensureStt()).transcribe(pcm, o), release: async () => undefined }
      void stt
      this.voice = new VoiceController(
        {
          settings: () => this.settings,
          emit: (e) => {
            this.emit(e)
            if (e.type === 'assistant-state' && this.voice) this.setVoiceStatus({ mode: this.voice.mode })
          },
          submit: (text) => {
            const r = this.orchestrator.send(text, { voice: true })
            void r.done.then(() => {
              // turn produced no speech sink? (should not happen for voice) — keep state machine moving
            })
          },
          say: (text) => this.speech.say(text),
          stopSpeaking: () => this.speech.stop(),
          cancelTurn: () => this.orchestrator.cancel(),
          tryApproval: (text) => {
            if (!this.registry.approvals.hasPending) return false
            const yn = parseYesNo(text)
            return yn === null ? false : this.registry.approvals.respondOldest(yn)
          },
          log: this.log
        },
        wake,
        vad,
        sttProxy
      )
      this.voice.start()
      this.setVoiceStatus({ micOn: true, mode: 'standby', error: null })
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      this.setVoiceStatus({ micOn: false, stt: /missing/i.test(msg) ? 'missing-model' : 'error', error: msg })
      throw e
    }
  }

  stopVoice(): void {
    this.voice?.stop()
    this.setVoiceStatus({ micOn: false, mode: 'off' })
  }

  pushToTalk(active: boolean): void {
    if (!this.voice) return
    if (active) this.speech.stop()
    this.voice.pushToTalk(active)
  }

  // ---------------- misc ----------------

  private async pickFile(): Promise<string | null> {
    const w = this.window
    const opts: Electron.OpenDialogOptions = {
      title: 'Choose a document for JARVIS',
      properties: ['openFile'],
      filters: [{ name: 'Documents', extensions: ['pdf', 'txt', 'md', 'docx', 'doc', 'rtf', 'pages', 'csv', 'json', 'html', 'ts', 'js', 'py', 'swift', '*'] }]
    }
    const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts)
    if (r.canceled || !r.filePaths[0]) return null
    this.grantedPaths.add(r.filePaths[0])
    return r.filePaths[0]
  }

  async integrationStatus(): Promise<IntegrationStatus> {
    let calendar: IntegrationStatus['calendar'] = 'unavailable'
    let reminders: IntegrationStatus['reminders'] = 'unavailable'
    if (this.native.available) {
      try {
        const a = await this.native.access()
        calendar = a.calendar === 'write-only' ? 'denied' : a.calendar
        reminders = a.reminders === 'write-only' ? 'denied' : a.reminders
      } catch {
        /* helper failed */
      }
    }
    const wakeOk = existsSync(join(this.paths.models, 'hey_jarvis_v0.1.onnx')) && existsSync(join(this.paths.models, 'melspectrogram.onnx'))
    const sttOk = existsSync(LocalWhisper.modelPath(this.paths.models, this.settings.voice.whisperModel))
    return { calendar, reminders, wakeWord: wakeOk ? 'ready' : 'missing-model', stt: sttOk ? 'ready' : 'missing-model' }
  }

  applyLoginItem(): void {
    if (process.platform !== 'darwin' || !app.isPackaged) return
    const want = this.settings.launchAtLogin
    if (app.getLoginItemSettings().openAtLogin !== want) app.setLoginItemSettings({ openAtLogin: want })
  }

  private hotkeyHandler: () => void = () => undefined

  registerHotkey(onTrigger: () => void): void {
    this.hotkeyHandler = onTrigger
    globalShortcut.unregisterAll()
    const accel = this.settings.hotkey
    if (!accel) return
    try {
      if (!globalShortcut.register(accel, onTrigger)) this.emit({ type: 'toast', level: 'warn', text: `The shortcut ${accel} is in use by another app.` })
    } catch {
      this.emit({ type: 'toast', level: 'warn', text: `Invalid shortcut: ${accel}` })
    }
  }

  // ---------------- RPC ----------------

  handlers(): Handlers {
    const r = this.repos
    const changed = (entity: Extract<MainEvent, { type: 'data-changed' }>['entity']) => this.emit({ type: 'data-changed', entity })
    return {
      'settings.get': () => this.settings,
      'settings.update': (patch) => {
        const before = this.settings
        const next = r.settings.update(patch)
        if (before.hotkey !== next.hotkey) this.registerHotkey(this.hotkeyHandler)
        if (before.launchAtLogin !== next.launchAtLogin) this.applyLoginItem()
        if (this.voice && before.voice.wakeWordEnabled !== next.voice.wakeWordEnabled) this.setVoiceStatus({ wakeWord: next.voice.wakeWordEnabled ? 'ready' : 'disabled' })
        return next
      },
      'secrets.status': () => this.vault.status(),
      'secrets.set': (name, value) => this.vault.set(name, value),
      'secrets.clear': (name) => this.vault.clear(name),
      'provider.test': async () => {
        try {
          const p = this.provider()
          const reply = await p.complete({ system: 'Reply with exactly: OK', prompt: 'Connection test.', maxTokens: 200 })
          return { ok: true, model: `${p.model} · utility replied "${reply.trim().slice(0, 20)}"` }
        } catch (e) {
          return { ok: false, error: e instanceof Error ? e.message : String(e) }
        }
      },

      'chat.send': (text, opts) => {
        const { conversationId } = this.orchestrator.send(text, { voice: opts?.voice, conversationId: opts?.conversationId })
        return { conversationId }
      },
      'chat.cancel': () => {
        this.orchestrator.cancel()
        this.speech.stop()
      },
      'chat.history': (conversationId) => {
        const id = conversationId ?? r.conversations.latest()?.id ?? null
        return { conversationId: id, messages: id ? this.orchestrator.history(id) : [] }
      },
      'chat.new': () => ({ conversationId: this.orchestrator.newConversation() }),
      'chat.conversations': () => r.conversations.list(),
      'chat.deleteConversation': (id) => {
        r.conversations.delete(id)
        changed('conversations')
      },
      'approval.respond': (id, approved) => this.registry.approvals.respond(id, approved),

      'memory.list': () => r.memories.list(),
      'memory.search': (q) => (q.trim() ? r.memories.search(q, 50) : r.memories.list()),
      'memory.add': (content, category) => {
        const m = r.memories.add(content, { category: category ?? 'fact', source: 'manual' })
        changed('memories')
        return m
      },
      'memory.update': (id, patch) => {
        const m = r.memories.update(id, patch)
        changed('memories')
        return m
      },
      'memory.delete': (id) => {
        const ok = r.memories.delete(id)
        changed('memories')
        return ok
      },
      'memory.stats': () => ({ memories: r.memories.count(), messages: r.conversations.messageCount(), conversations: r.conversations.list(10000).length }),

      'tasks.list': (filter) => r.tasks.list(filter ?? 'open'),
      'tasks.add': (t) => {
        const x = r.tasks.add(t)
        changed('tasks')
        return x
      },
      'tasks.update': (id, patch) => {
        const x = r.tasks.update(id, patch)
        changed('tasks')
        return x
      },
      'tasks.complete': (id, c) => {
        const x = r.tasks.setCompleted(id, c)
        changed('tasks')
        return x
      },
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
      'notes.delete': (id) => {
        const ok = r.notes.delete(id)
        changed('notes')
        return ok
      },

      'activity.list': () => r.activity.list(),
      'tools.list': () => this.registry.info(),

      'system.snapshot': () => systemSnapshot(),
      'weather.current': async () => {
        const loc = this.settings.location
        if (!loc) return null
        const key = `${loc.latitude},${loc.longitude}`
        if (this.weatherCache && this.weatherCache.key === key && Date.now() - this.weatherCache.at < 10 * 60 * 1000) return this.weatherCache.data
        const data = await fetchWeather(loc)
        this.weatherCache = { at: Date.now(), key, data }
        return data
      },
      'weather.geocode': (q) => geocode(q),
      'news.headlines': async () => {
        if (this.newsCache && Date.now() - this.newsCache.at < 15 * 60 * 1000) return this.newsCache.data
        const data = await fetchHeadlines(this.settings.newsFeeds)
        this.newsCache = { at: Date.now(), data }
        return data
      },
      'calendar.upcoming': async (days) => {
        const start = new Date()
        start.setHours(0, 0, 0, 0)
        return this.native.events(start, new Date(start.getTime() + (days ?? 1) * 86400000))
      },
      'reminders.list': () => this.native.reminders(false),
      'integrations.status': () => this.integrationStatus(),
      'integrations.requestCalendarAccess': async () => {
        await this.native.requestAccess()
        changed('calendar')
        return this.integrationStatus()
      },

      'voice.start': () => (process.env.JARVIS_NO_MIC ? Promise.reject(new Error('Microphone disabled for this session (JARVIS_NO_MIC)')) : this.startVoice()),
      'voice.stop': () => this.stopVoice(),
      'voice.audio': (buf) => {
        if (this.voice) void this.voice.push(new Int16Array(buf))
      },
      'voice.pushToTalk': (active) => this.pushToTalk(active),
      'voice.stopSpeaking': () => {
        this.speech.stop()
        this.voice?.playbackFinished()
      },
      'voice.speak': (text) => this.speech.say(text),
      'voice.voices': async () => {
        const all = await listMacVoices()
        const seen = new Set<string>()
        return all.filter((v) => v.locale.startsWith('en') && !seen.has(v.name) && seen.add(v.name))
      },
      'voice.playback': (state, gen) => {
        if (gen !== this.speech.currentGen) return
        if (state === 'started') {
          if (this.voice) this.voice.playbackStarted()
          else this.emit({ type: 'assistant-state', state: 'speaking' })
        } else if (this.voice) this.voice.playbackFinished()
        else this.emit({ type: 'assistant-state', state: 'idle' })
      },
      'voice.status': () => this.voiceStatus,

      'app.pickFolder': async () => {
        const w = this.window
        const opts: Electron.OpenDialogOptions = { properties: ['openDirectory', 'createDirectory'] }
        const res = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts)
        return res.canceled ? null : (res.filePaths[0] ?? null)
      },
      'app.pickFile': () => this.pickFile(),
      'app.openExternal': async (url) => {
        const u = new URL(url)
        if (u.protocol === 'https:' || u.protocol === 'http:') await shell.openExternal(u.toString())
      },
      'app.info': () => ({ version: app.getVersion(), dataDir: this.paths.dataDir, platform: process.platform }),
      'app.grantPath': (p) => {
        // Only called for files the user dropped onto the window (explicit consent).
        const abs = expandPath(p, homedir())
        if (existsSync(abs)) this.grantedPaths.add(abs)
        return abs
      }
    }
  }
}
