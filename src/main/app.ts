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
import { ALL_TOOLS } from './tools'
import { expandPath } from './tools/desktop'
import { MemoryService } from './memory/service'
import { Orchestrator } from './llm/orchestrator'
import { ProviderManager } from './llm/manager'
import { type LLMProvider } from './llm/provider'
import type { Attachments } from './llm/orchestrator'
import type { OutgoingAttachment } from '@shared/types'
import { readDocument } from './tools/desktop'
import { IntelService } from './intel'
import { Notifier } from './notifier'
import { buildBriefing } from './briefing'
import { diagnoseFish, diagnoseGroq, type ExtraCheck } from './diagnostics'
import { CALENDAR_SERVICE, GMAIL_SERVICE, GOOGLE_ENDPOINTS, GoogleAuth } from './integrations/google/oauth'
import { calendarSource } from './integrations/calendarSource'
import { GmailClient } from './integrations/google/gmail'
import type { DiagnosticsResult } from '@shared/api'
import { writeFileSync } from 'node:fs'
import { basename } from 'node:path'
import { SpeechService } from './voice/speech'
import { VoiceController, parseYesNo } from './voice/controller'
import { WakeWordDetector } from './voice/wakeWord'
import { LocalWhisper, Vad, type SpeechToText } from './voice/stt'
import { VoiceServices } from './voice/services'
import { FishAudioClient, FishAudioSpeech, isFishSampleUrl } from './voice/fish'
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
  readonly voiceServices: VoiceServices
  readonly providers: ProviderManager
  readonly google: GoogleAuth
  readonly googleCalendar: GoogleAuth
  readonly intel: IntelService
  readonly notifier: Notifier
  readonly memory: MemoryService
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
    this.memory = new MemoryService(this.repos, paths.models, { askBeforeSensitive: () => this.settings.memory.askBeforeSensitive, log: this.log })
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
        homeDir: homedir(),
        gmail: () => this.gmail(),
        calendar: () => this.calendar(),
        memory: this.memory
      },
      approvals
    ).register(...ALL_TOOLS)
    // Gmail and Google Calendar are separate grants with separate tokens and status.
    const clientId = () => this.settings.google.clientId
    const browser = (url: string) => shell.openExternal(url)
    this.google = new GoogleAuth(this.vault, clientId, browser, (status) => this.emit({ type: 'google-status', status }), GOOGLE_ENDPOINTS, GMAIL_SERVICE, () => this.googleCalendar?.getStatus().connected ?? false)
    this.googleCalendar = new GoogleAuth(this.vault, clientId, browser, (status) => this.emit({ type: 'google-calendar-status', status }), GOOGLE_ENDPOINTS, CALENDAR_SERVICE, () => this.google.getStatus().connected)
    this.voiceServices = new VoiceServices(() => this.settings, this.vault, emit, () => this.ensureStt(), this.log)
    this.speech = new SpeechService(this.voiceServices, emit, this.log)
    this.providers = new ProviderManager(() => this.settings, this.vault, emit)
    this.orchestrator = new Orchestrator({
      repos: this.repos,
      registry: this.registry,
      provider: () => this.provider(),
      settings: () => this.settings,
      emit: (e) => {
        this.emit(e)
        if (e.type === 'chat-done' || e.type === 'chat-error') this.scheduleIdleExtraction(e.conversationId)
        if (e.type === 'chat-done' && e.message.text) this.notifier.reply(e.message.text)
      },
      speech: (voice) => {
        const v = this.settings.voice
        if (!v.autoSpeak) return null
        return voice || v.speakResponses || this.settings.mode === 'voice' ? this.speech.sink() : null
      },
      gate: () => this.providers.canSend(),
      report: (o) => (o.ok ? this.providers.reportSuccess(o.latencyMs) : this.providers.failed(o.error)),
      log: this.log,
      memory: this.memory
    })
    this.intel = new IntelService({
      repos: this.repos,
      registry: this.registry,
      provider: () => this.provider(),
      settings: () => this.settings,
      emit,
      gate: () => this.providers.canSend(),
      log: this.log
    })
    this.notifier = new Notifier({
      repos: this.repos,
      native: this.native,
      settings: () => this.settings,
      show: () => this.window?.show(),
      windowVisible: () => !!this.window && this.window.isVisible() && this.window.isFocused()
    })
    this.migrateToGroqFish()
    this.repos.reports.failStale()
    const pruned = this.repos.conversations.prune(this.settings.memory.retentionDays)
    if (pruned) this.log(`retention: removed ${pruned} old conversation(s)`)
    const expired = this.repos.memories.pruneExpired()
    if (expired) this.log(`memory: forgot ${expired} expired temporary memor${expired === 1 ? 'y' : 'ies'}`)
    // Embed memories saved before semantic search existed (background; never blocks startup).
    setTimeout(() => void this.memory.index(), 4000)
  }

  /**
   * One-time move to the GroqCloud + Fish Audio defaults. Only defaults the user never acted on
   * are changed: a provider whose key was never saved, the old macOS-voice and on-device STT defaults.
   */
  private migrateToGroqFish(): void {
    const db = this.repos.db.$raw
    if (db.prepare("SELECT 1 FROM settings WHERE key = 'migration.groq-fish'").get()) return
    const s = this.settings
    const patch: Partial<Settings> = {}
    const hasKey = (n: 'anthropic' | 'openai' | 'custom') => !!this.vault.status().find((x) => x.name === n)?.configured
    if ((s.provider === 'anthropic' && !hasKey('anthropic')) || (s.provider === 'openai' && !hasKey('openai'))) patch.provider = 'groq'
    const voice = { ...s.voice }
    if (voice.tts === 'macsay') voice.tts = 'fishaudio'
    if (voice.stt === 'local') voice.stt = 'groq'
    if (voice.tts !== s.voice.tts || voice.stt !== s.voice.stt) patch.voice = voice
    if (Object.keys(patch).length) this.repos.settings.update(patch)
    db.prepare("INSERT INTO settings (key, value) VALUES ('migration.groq-fish', ?)").run(new Date().toISOString())
  }

  /** Run the provider audit; results (without keys or audio) are persisted for the diagnostics screen. */
  async runDiagnostics(): Promise<DiagnosticsResult> {
    const s = this.settings
    // JARVIS's own code paths, exercised with the real provider after the raw HTTP checks.
    const groqExtra: ExtraCheck[] =
      s.provider === 'groq'
        ? [
            [
              'JARVIS connection check (provider.ping)',
              async () => {
                const t0 = Date.now()
                await this.providers.build().ping()
                return { ok: true, ms: Date.now() - t0, detail: 'The check JARVIS uses for its status passed.' }
              }
            ],
            [
              `JARVIS streaming turn with ${this.registry.specs(s.mode).length} tools`,
              async () => {
                const t0 = Date.now()
                let text = ''
                const r = await this.providers.build().run({ system: 'You are a status check. Reply with one short sentence.', messages: [{ role: 'user', content: [{ type: 'text', text: 'Say: systems nominal.' }] }], tools: this.registry.specs(s.mode), onText: (d) => (text += d) })
                return { ok: !!text.trim() || r.stopReason === 'tool_use', ms: Date.now() - t0, detail: text.trim() ? `Streamed: “${text.trim().slice(0, 60)}”` : `Stopped with ${r.stopReason}` }
              }
            ]
          ]
        : []
    const fishExtra: ExtraCheck[] =
      s.voice.tts === 'fishaudio' && this.vault.get('fishaudio')
        ? [
            [
              'JARVIS speech engine (FishAudioSpeech.synthesize)',
              async () => {
                const engine = new FishAudioSpeech(this.vault.get('fishaudio')!, s.voice.fish)
                const clip = await engine.synthesize('Diagnostics complete.')
                return { ok: clip.audio.length > 1000, ms: engine.lastTtfbMs ?? undefined, detail: `${(clip.audio.length / 1024).toFixed(1)} KB ${clip.mime} · first audio after ${engine.lastTtfbMs} ms` }
              }
            ]
          ]
        : []
    const [groq, fish] = await Promise.all([diagnoseGroq(this.vault, s, groqExtra), diagnoseFish(this.vault, s, fishExtra)])
    const prev = this.lastDiagnostics()
    const result: DiagnosticsResult = {
      groq,
      fish: fish.diag,
      lastSuccess: { groq: groq.ok ? groq.ranAt : (prev?.lastSuccess.groq ?? null), fish: fish.diag.ok ? fish.diag.ranAt : (prev?.lastSuccess.fish ?? null) }
    }
    this.saveDiagnostics(result)
    // A passing audit is also a real, successful request: let the live statuses reflect it.
    if (groq.ok && s.provider === 'groq') void this.providers.verify(false)
    if (fish.diag.ok && s.voice.tts === 'fishaudio') void this.voiceServices.verifyTts()
    if (groq.ok && s.voice.stt === 'groq') void this.voiceServices.verifyStt()
    return { ...result, fishClip: fish.clip }
  }

  private saveDiagnostics(r: DiagnosticsResult): void {
    const { fishClip: _drop, ...clean } = r
    this.repos.db.$raw.prepare("INSERT INTO settings (key, value) VALUES ('diagnostics.last', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(clean))
  }

  lastDiagnostics(): DiagnosticsResult | null {
    const row = this.repos.db.$raw.prepare("SELECT value FROM settings WHERE key = 'diagnostics.last'").get() as { value: string } | undefined
    return row ? (JSON.parse(row.value) as DiagnosticsResult) : null
  }

  /**
   * CLI: `JARVIS --ask "<question>"` runs one real turn (on its own, temporary conversation) and
   * writes the reply plus every tool call and result status to ask.json. Used to verify fixes end to end.
   */
  async askToFile(prompt: string, opts: { extract?: boolean } = {}): Promise<string> {
    const events: MainEvent[] = []
    const o = new Orchestrator({
      repos: this.repos,
      registry: this.registry,
      provider: () => this.provider(),
      settings: () => this.settings,
      emit: (e) => events.push(e),
      speech: () => null,
      gate: () => this.providers.canSend(),
      log: this.log,
      memory: this.memory
    })
    const conversationId = this.repos.conversations.create('Diagnostics: ask').id
    const t0 = Date.now()
    const { done, blocked } = o.send(prompt, { conversationId })
    await done
    const final = events.filter((e) => e.type === 'chat-done' || e.type === 'chat-error').at(-1)
    const tools = new Map<string, { name: string; input: unknown; status: string; summary?: string }>()
    for (const e of events) if (e.type === 'chat-tool') tools.set(e.tool.id, { name: e.tool.name, input: e.tool.input, status: e.tool.status, summary: e.tool.summary })
    const report = {
      prompt,
      provider: this.providers.status(),
      ms: Date.now() - t0,
      blocked: blocked ?? null,
      error: final?.type === 'chat-error' ? final.error : null,
      reply: final?.type === 'chat-done' ? final.message.text : null,
      citations: final?.type === 'chat-done' ? final.message.citations : [],
      tools: [...tools.values()],
      retries: events.filter((e) => e.type === 'activity-line' && e.text && /retry/i.test(e.text)).map((e) => (e as { text: string }).text),
      memory: null as null | { extracted: { content: string; category: string; importance: number; status: string; temporary: boolean }[]; episode: { title: string; summary: string } | null; error?: string }
    }
    if (opts.extract && final?.type === 'chat-done') {
      // Diagnostic: run the real extraction + episode pipeline on this turn, report it, then remove it.
      try {
        await o.maybeExtract(conversationId, this.provider(), true)
        const mine = this.repos.memories.list().filter((m) => m.conversationId === conversationId && m.source === 'extracted')
        const ep = this.repos.episodes.list(1000).find((e) => e.conversationId === conversationId) ?? null
        report.memory = { extracted: mine.map((m) => ({ content: m.content, category: m.category, importance: m.importance, status: m.status, temporary: !!m.expiresAt })), episode: ep && { title: ep.title, summary: ep.summary } }
        for (const m of mine) this.repos.memories.delete(m.id)
      } catch (e) {
        report.memory = { extracted: [], episode: null, error: e instanceof Error ? e.message : String(e) }
      }
    }
    this.repos.episodes.deleteForConversation(conversationId)
    this.repos.conversations.delete(conversationId) // don't leave test turns in the user's history
    const file = join(this.paths.dataDir, 'ask.json')
    writeFileSync(file, JSON.stringify(report, null, 2))
    return file
  }

  /** CLI: `JARVIS --diagnose` writes a key-free report to the data folder. */
  async diagnoseToFile(): Promise<string> {
    const r = await this.runDiagnostics()
    const { fishClip: _c, ...clean } = r
    const file = join(this.paths.dataDir, 'diagnostics.json')
    // Include the live statuses the interface shows (non-sensitive), so the report proves they agree.
    await new Promise((res) => setTimeout(res, 1500))
    writeFileSync(file, JSON.stringify({ ...clean, liveStatus: { ai: this.providers.status(), ...this.voiceServices.status() } }, null, 2))
    return file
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

  calendar() {
    return calendarSource(this.settings, this.native, this.googleCalendar)
  }

  gmail(): GmailClient {
    if (!this.google.getStatus().connected) throw new Error('Gmail is not connected. Connect your Google account in Settings → System → Google, then try again.')
    return new GmailClient((force) => this.google.accessToken(force))
  }

  provider(): LLMProvider {
    return this.providers.build()
  }

  /** Turn renderer attachments into model content: images as vision input, documents as extracted text. */
  private async resolveAttachments(list: OutgoingAttachment[] | undefined): Promise<Attachments | undefined> {
    if (!list?.length) return undefined
    const out: Attachments = { blocks: [], views: [] }
    for (const a of list.slice(0, 8)) {
      if (a.kind === 'image') {
        if (a.data.length > 8_000_000) throw new Error(`${a.name} is too large (max ~6 MB after scaling).`)
        out.blocks.push({ type: 'image', mediaType: a.mediaType, data: a.data })
        out.views.push({ kind: 'image', name: a.name, thumb: a.thumb })
      } else {
        // The user explicitly attached this file, which grants read access to it.
        this.grantedPaths.add(a.path)
        const { text, kind } = await readDocument(a.path, { native: this.native })
        const body = text.length > 180_000 ? text.slice(0, 180_000) + '\n…(truncated)' : text
        out.blocks.push({ type: 'text', text: `<document name="${basename(a.path)}" type="${kind}" path="${a.path}">\n${body}\n</document>` })
        out.views.push({ kind: 'document', name: a.name || basename(a.path), chars: text.length })
      }
    }
    return out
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
    this.notifier.stop()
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

  /** The on-device Whisper model (wake verification, and fallback for cloud transcription). */
  private async ensureStt(): Promise<SpeechToText> {
    const key = this.settings.voice.whisperModel
    if (this.stt && this.sttKey === key) return this.stt
    const loading = (async () => {
      await this.stt?.release().catch(() => undefined)
      this.stt = null
      this.setVoiceStatus({ stt: 'loading' })
      // Fall back to a smaller model if the chosen one isn't downloaded.
      const order = [key, 'small.en', 'base.en'].filter((m, i, a) => a.indexOf(m) === i)
      const model = order.find((m) => existsSync(LocalWhisper.modelPath(this.paths.models, m)))
      if (!model) throw new Error('No Whisper model found. Run "npm run models".')
      this.stt = await LocalWhisper.create(this.paths.models, model)
      this.sttKey = key
      this.setVoiceStatus({ stt: 'ready' })
      return this.stt
    })()
    this.sttLoading = loading.finally(() => (this.sttLoading = null))
    return loading
  }
  private sttLoading: Promise<SpeechToText> | null = null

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
      // Commands go to the configured engine (Groq by default) with on-device fallback;
      // wake-word verification always runs on-device (private, no network round trip).
      const localProxy: SpeechToText = { id: 'local', transcribe: async (pcm, o) => (await (this.sttLoading ?? this.ensureStt())).transcribe(pcm, o), release: async () => undefined }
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
            // With automatic speech off there is no playback to wait for: return to listening.
            void r.done.then(() => {
              if (!this.settings.voice.autoSpeak || r.blocked) this.voice?.turnEndedSilently()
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
        this.voiceServices.transcriber(),
        localProxy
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
        if (before.provider !== next.provider || before.groqModel !== next.groqModel || before.groqUtilityModel !== next.groqUtilityModel || before.anthropicModel !== next.anthropicModel || before.openaiModel !== next.openaiModel || before.customModel !== next.customModel || before.customBaseUrl !== next.customBaseUrl)
          void this.providers.refresh()
        if (before.hotkey !== next.hotkey) this.registerHotkey(this.hotkeyHandler)
        if (before.launchAtLogin !== next.launchAtLogin) this.applyLoginItem()
        if (this.voice && before.voice.wakeWordEnabled !== next.voice.wakeWordEnabled) this.setVoiceStatus({ wakeWord: next.voice.wakeWordEnabled ? 'ready' : 'disabled' })
        if (before.memory.retentionDays !== next.memory.retentionDays && r.conversations.prune(next.memory.retentionDays)) changed('conversations')
        // VOICE mode means a hands-free conversation: make sure the microphone is live.
        if (before.mode !== next.mode && next.mode === 'voice' && !process.env.JARVIS_NO_MIC) void this.startVoice().catch(() => undefined)
        return next
      },
      'secrets.status': () => this.vault.status(),
      'secrets.set': (name, value) => {
        const st = this.vault.set(name, value)
        void this.providers.refresh()
        if (name === 'fishaudio' && this.settings.voice.tts === 'fishaudio') void this.voiceServices.verifyTts()
        if (name === 'groq' && this.settings.voice.stt === 'groq') void this.voiceServices.verifyStt()
        return st
      },
      'secrets.clear': (name) => {
        const st = this.vault.clear(name)
        void this.providers.refresh()
        return st
      },
      'provider.status': () => this.providers.status(),
      'provider.test': () => this.providers.verify(true),
      'provider.models': () => this.providers.listModels(),

      'chat.send': async (text, opts) => {
        const attachments = await this.resolveAttachments(opts?.attachments)
        const { conversationId, blocked } = this.orchestrator.send(text, { voice: opts?.voice, conversationId: opts?.conversationId, attachments })
        return { conversationId, ...(blocked ? { blocked } : {}) }
      },
      'chat.regenerate': (conversationId) => {
        const { blocked } = this.orchestrator.regenerate(conversationId)
        return blocked ? { blocked } : {}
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
      'chat.renameConversation': (id, title) => {
        r.conversations.update(id, { title: title.trim() || 'Session' })
        changed('conversations')
      },
      'chat.deleteConversation': (id) => {
        r.conversations.delete(id)
        r.episodes.deleteForConversation(id)
        changed('conversations')
      },
      'approval.respond': (id, approved) => this.registry.approvals.respond(id, approved),

      'memory.list': () => r.memories.list(),
      'memory.search': async (q) => (q.trim() ? (await this.memory.recall(q, { limit: 50, episodes: 0, touch: false })).memories.map(({ score: _s, ...m }) => m) : r.memories.list()),
      'memory.add': async (content, category, opts) => {
        // Typed into the Memory manager by the user: that is explicit approval.
        const res = await this.memory.save(content, { category: category ?? 'fact', source: 'manual', importance: opts?.importance, expires: opts?.expires ?? null, approved: true })
        changed('memories')
        return res.status === 'rejected' ? { status: 'rejected', reason: res.reason } : { status: res.status === 'duplicate' ? 'duplicate' : 'saved', memory: res.memory }
      },
      'memory.update': (id, patch) => {
        const m = this.memory.update(id, patch)
        changed('memories')
        return m
      },
      'memory.delete': (id) => {
        const ok = r.memories.delete(id)
        changed('memories')
        return ok
      },
      'memory.pending': () => r.memories.pending(),
      'memory.approve': (id) => {
        const m = r.memories.approve(id)
        changed('memories')
        this.emit({ type: 'memory-pending', count: r.memories.pending().length })
        return m
      },
      'memory.episodes': () => r.episodes.list(200),
      'memory.engine': async () => ({ semantic: await this.memory.semanticAvailable(), error: this.memory.embedError, episodes: r.episodes.list(100000).length, pending: r.memories.pending().length }),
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

      'activity.list': () => r.activity.list(500),
      'diagnostics.run': () => this.runDiagnostics(),
      'diagnostics.last': () => this.lastDiagnostics(),
      'diagnostics.recordPlayback': (pb) => {
        const last = this.lastDiagnostics()
        if (!last) return null
        const next = { ...last, playback: { ...pb, error: pb.error ? pb.error.slice(0, 300) : null, at: new Date().toISOString() } }
        this.saveDiagnostics(next)
        return next
      },
      'briefing.get': async () => {
        const b = await buildBriefing({ repos: r, native: this.native, settings: this.settings, pendingApprovals: this.registry.approvals.list().length, calendar: () => this.calendar() })
        if (this.google.getStatus().connected) {
          const o = await this.gmail().overview().catch(() => null)
          if (o && o.unreadInbox) b.notifications.data!.unshift({ level: o.importantUnread ? 'warn' : 'info', text: `${o.unreadInbox} unread email${o.unreadInbox > 1 ? 's' : ''}${o.importantUnread ? ` (${o.importantUnread} important)` : ''}` })
        }
        return b
      },
      'google.status': () => ({ gmail: this.google.refreshStatus(), calendar: this.googleCalendar.refreshStatus() }),
      'google.setClient': (clientId, clientSecret) => {
        r.settings.update({ google: { clientId: clientId.trim() } })
        if (clientSecret.trim()) this.vault.set('google_client_secret', clientSecret.trim())
        return { gmail: this.google.refreshStatus(), calendar: this.googleCalendar.refreshStatus() }
      },
      'google.connect': async (service) => {
        const st = await (service === 'calendar' ? this.googleCalendar : this.google).connect()
        changed(service === 'calendar' ? 'calendar' : 'mail')
        return st
      },
      'google.cancel': (service) => (service === 'calendar' ? this.googleCalendar : this.google).cancel(),
      'google.disconnect': async (service) => {
        const st = await (service === 'calendar' ? this.googleCalendar : this.google).disconnect()
        changed(service === 'calendar' ? 'calendar' : 'mail')
        return st
      },
      'mail.overview': () => this.gmail().overview(),
      'mail.priority': (days) => this.gmail().priority({ days: days ?? 3, people: r.memories.retrievable().filter((m) => m.category === 'person').map((m) => m.content) }),
      'mail.search': (q, max, pageToken) => this.gmail().search(q, max ?? 25, pageToken),
      'mail.message': (id) => this.gmail().message(id),
      'mail.thread': (id) => this.gmail().thread(id),
      'mail.drafts': () => this.gmail().drafts(30),
      'mail.createDraft': async (d) => {
        const g = this.gmail()
        const replyTo = d.replyToId ? await g.message(d.replyToId) : undefined
        const out = await g.createDraft({ to: d.to, cc: d.cc, subject: d.subject, body: d.body, replyTo })
        r.activity.log({ tool: 'gmail_create_draft', args: { source: 'interface', reply: !!replyTo }, status: 'ok', approvedBy: 'user', result: 'Draft created (not sent)' })
        changed('mail')
        return out
      },
      'mail.updateDraft': async (id, d) => {
        const out = await this.gmail().updateDraft(id, d)
        changed('mail')
        return out
      },
      'mail.deleteDraft': async (id) => {
        await this.gmail().deleteDraft(id)
        r.activity.log({ tool: 'gmail_delete_draft', args: { source: 'interface' }, status: 'ok', approvedBy: 'user', result: 'Draft discarded' })
        changed('mail')
      },
      /** Sending from the interface: the renderer shows a confirmation dialog with the full draft first. */
      'mail.sendDraft': async (id) => {
        const res = await this.gmail().sendDraft(id)
        r.activity.log({ tool: 'gmail_send_draft', args: { source: 'interface' }, status: 'ok', approvedBy: 'user', result: 'Email sent (confirmed in interface)' })
        changed('mail')
        changed('activity')
        return res
      },
      'intel.run': async (input) => {
        const attachments = input.kind === 'document' && input.path ? await this.resolveAttachments([{ kind: 'document', name: basename(input.path), path: input.path }]) : undefined
        if (input.kind === 'document' && !attachments) throw new Error('Choose a document to analyze.')
        return this.intel.start({ kind: input.kind, query: input.query, attachments, title: input.kind === 'document' && input.path ? `Analysis: ${basename(input.path)}` : undefined })
      },
      'intel.list': () => r.reports.list(),
      'intel.delete': (id) => {
        const ok = r.reports.delete(id)
        changed('reports')
        return ok
      },
      'intel.cancel': () => this.intel.cancel(),
      'intel.toNote': (id) => {
        const rep = r.reports.get(id)
        if (!rep) throw new Error('Report not found')
        const sources = rep.citations.map((c, i) => `${i + 1}. [${c.title}](${c.url})`).join('\n')
        const n = r.notes.add({ title: rep.title, body: `${rep.body}${sources ? `\n\n## Sources\n${sources}` : ''}`, tags: ['intel', rep.kind], category: 'Research' })
        changed('notes')
        return n
      },
      'tools.list': () => this.registry.info(),

      'system.snapshot': () => systemSnapshot(this.native),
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
        return this.calendar().events(start, new Date(start.getTime() + (days ?? 1) * 86400000))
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
      'voice.services': () => this.voiceServices.status(),
      'voice.testTts': async () => {
        const st = await this.voiceServices.verifyTts()
        // Audible confirmation through the real pipeline (uses the fallback voice if the test failed).
        this.speech.say(st.state === 'online' ? 'Voice systems online. All circuits are, I am pleased to report, behaving themselves.' : 'Voice test failed. I am using the on-device voice for now.')
        return st
      },
      'voice.testStt': () => this.voiceServices.verifyStt(),
      'voice.fishVoices': (q) => new FishAudioClient(this.vault.get('fishaudio')).voices(q),
      'voice.previewSample': async (url, title) => {
        if (!isFishSampleUrl(url)) throw new Error('Only Fish Audio sample URLs can be previewed.')
        const res = await fetch(url, { signal: AbortSignal.timeout(20000) })
        if (!res.ok) throw new Error(`Could not load the sample (${res.status}).`)
        this.speech.playClip(Buffer.from(await res.arrayBuffer()), 'audio/mpeg', title)
      },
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
      'voice.micPermission': () => (process.platform === 'darwin' ? systemPreferences.getMediaAccessStatus('microphone') : 'granted'),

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
      'app.openPrivacy': async (pane) => {
        const anchor = { microphone: 'Privacy_Microphone', calendars: 'Privacy_Calendars', reminders: 'Privacy_Reminders', automation: 'Privacy_Automation' }[pane]
        await shell.openExternal(`x-apple.systempreferences:com.apple.preference.security?${anchor}`)
      },
      'app.grantPath': (p) => {
        // Only called for files the user dropped onto the window (explicit consent).
        const abs = expandPath(p, homedir())
        if (existsSync(abs)) this.grantedPaths.add(abs)
        return abs
      }
    }
  }
}
