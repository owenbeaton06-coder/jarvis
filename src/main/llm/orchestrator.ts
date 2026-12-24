import type { TurnTrace } from '../brain/runs'
import { randomUUID } from 'node:crypto'
import type { AttachmentView, ChatMessageView, MainEvent, Settings, ToolCallView } from '@shared/types'
import { toolLabel } from '@shared/toolLabels'
import type { Repos } from '../db'
import type { StoredMessage } from '../db/repos/conversations'
import type { ToolRegistry } from '../tools/registry'
import { ProviderError, textOf, type Block, type LLMProvider, type NeutralMessage } from './provider'
import { jarvisSystemPrompt, turnContext } from './prompts/jarvis'
import { describeRequest, validateMessages, validateTools } from './validate'
import { LOAD_TOOLS, TOOL_GROUPS, asGroup, loadToolsSpec, routeGroups, type ToolGroup } from './toolRouter'
import { BRANCHES, BRANCH_IDS } from '@shared/branches'
import { systemOf } from '@shared/systems'
import { summarize } from '../memory/summarizer'
import { extractMemories } from '../memory/extractor'
import { MemoryService } from '../memory/service'

export interface SpeechSink {
  begin(): void
  feed(delta: string): void
  end(): void
  cancel(): void
}

export interface OrchestratorDeps {
  repos: Repos
  /**
   * Recall the user's personal memories into each turn (default true). Off for agents that handle
   * untrusted content (the web operator, the engineering developer): they get only their task.
   */
  recall?: boolean
  /** Semantic tool-group suggestions (added to the keyword routing). */
  semanticGroups?: (text: string) => Promise<ToolGroup[]>
  registry: ToolRegistry
  provider: () => LLMProvider // throws ProviderError('config') when not configured
  settings: () => Settings
  emit: (e: MainEvent) => void
  speech: (voice: boolean) => SpeechSink | null
  /** Refuse up-front when the provider cannot possibly answer (no key, rejected key). */
  gate?: () => { ok: true } | { ok: false; reason: string }
  /** Feed real traffic outcomes back into the provider status. */
  report?: (outcome: { ok: true; latencyMs: number } | { ok: false; error: unknown }) => void
  log?: (msg: string, err?: unknown) => void
  /** Related knowledge-graph facts for the turn (entities, projects, goals… with their trust); never memories, which are recalled separately. */
  knowledge?: (text: string) => Promise<string[]>
  /** Long-term memory (hybrid retrieval). Defaults to a keyword-only service. */
  memory?: MemoryService
  /** The user's timezone when it is not the machine's (the website runs on a server). */
  timezone?: () => string | undefined
  /** Where this conversation is happening, when it is not the Mac app (shapes what JARVIS offers). */
  surface?: string
  /** Tool groups to include on every turn right now (e.g. vision while the camera is open). */
  alwaysGroups?: (text: string) => ToolGroup[]
  /** Desktop Awareness: the active app line (null when off or private). */
  desktop?: () => string | null
  /** Background work: which tools this run may use (a reason string = not allowed). */
  toolFilter?: (name: string) => string | null
  /** Extra system instructions for this orchestrator (e.g. "you are running unattended"). */
  systemExtra?: string
  /** The Brain's execution record: planned and used branches, tool outcomes, turn result. */
  trace?: TurnTrace
  /** Where turns from this orchestrator come from (chat, background, website…), for the record. */
  origin?: string
  /** Availability of the branches planned for this turn (e.g. "Gmail is not connected"), or null. */
  branchNote?: (groups: ReadonlySet<string>) => string | null
  /** Personality: a short tone note for this turn from the situation (no model call), or null. */
  toneNote?: (t: { text: string; groups: ReadonlySet<string>; voice: boolean; conversationId: number; beforeId: number }) => string | null
}

export interface Attachments {
  blocks: Block[]
  views: AttachmentView[]
}

const MAX_STEPS = 12
const WINDOW_TRIGGER = 48 // rows of unsummarized history before folding the oldest into the summary
const WINDOW_KEEP = 20
const SESSION_IDLE_MS = 6 * 60 * 60 * 1000

interface RowMeta {
  kind?: 'tool_results'
  voice?: boolean
  tools?: ToolCallView[]
  citations?: { title: string; url: string }[]
  attachments?: AttachmentView[]
}

export class Orchestrator {
  private active: { controller: AbortController; conversationId: number; speech: SpeechSink | null } | null = null
  private background: Promise<unknown> = Promise.resolve()
  /** User messages are stored strictly in the order they were sent, even when a turn is superseded. */
  private persistChain: Promise<unknown> = Promise.resolve()

  private memory: MemoryService

  constructor(private d: OrchestratorDeps) {
    this.memory = d.memory ?? new MemoryService(d.repos, '', { askBeforeSensitive: () => d.settings().memory.askBeforeSensitive ?? true, log: d.log })
  }

  get busy(): boolean {
    return !!this.active
  }

  resolveConversation(requested?: number): number {
    const { conversations } = this.d.repos
    if (requested && conversations.get(requested)) return requested
    const latest = conversations.latest()
    if (latest && Date.now() - Date.parse(latest.updatedAt) < SESSION_IDLE_MS) return latest.id
    return conversations.create().id
  }

  newConversation(): number {
    this.cancel()
    return this.d.repos.conversations.create().id
  }

  cancel(): void {
    if (!this.active) return
    this.active.controller.abort()
    this.active.speech?.cancel()
    this.active = null
    this.d.emit({ type: 'activity-line', text: null })
    this.d.emit({ type: 'assistant-state', state: 'idle' })
  }

  /**
   * Starts a turn and returns immediately; progress is streamed as MainEvents.
   * Returns blocked=true (and persists nothing) when the provider cannot answer.
   */
  send(text: string, opts: { voice?: boolean; conversationId?: number; attachments?: Attachments } = {}): { conversationId: number; done: Promise<void>; blocked?: string } {
    const gate = this.d.gate?.()
    if (gate && !gate.ok) {
      this.d.emit({ type: 'chat-blocked', reason: gate.reason })
      const conversationId = opts.conversationId ?? this.d.repos.conversations.latest()?.id ?? 0
      if (opts.voice) {
        const s = this.d.speech(true)
        s?.feed("I'm not connected to an AI provider yet. Please add an API key in Settings.")
        s?.end()
      }
      return { conversationId, done: Promise.resolve(), blocked: gate.reason }
    }
    this.cancel() // a new request (e.g. voice barge-in) supersedes the current one
    const conversationId = this.resolveConversation(opts.conversationId)
    // The turn is active from this moment (not only once memory recall has finished), so a message or
    // interruption that arrives while this one is still being prepared cancels it.
    const controller = new AbortController()
    this.active = { controller, conversationId, speech: null }
    const persisted = this.persistChain.then(() => this.persistUser(conversationId, text.trim(), !!opts.voice, opts.attachments))
    this.persistChain = persisted.catch(() => undefined)
    const done = persisted.then(
      // Superseded before it started: the user's message is kept, but no reply is generated or spoken.
      (userRow) => (controller.signal.aborted ? undefined : this.runTurn(conversationId, userRow, !!opts.voice, controller)),
      (err) => {
        if (this.active?.controller === controller) {
          this.active = null
          this.d.emit({ type: 'assistant-state', state: 'idle' })
        }
        throw err
      }
    )
    return { conversationId, done }
  }

  /** Discard the last reply in a conversation and generate a new one for the same request. */
  regenerate(conversationId: number): { done: Promise<void>; blocked?: string } {
    const gate = this.d.gate?.()
    if (gate && !gate.ok) {
      this.d.emit({ type: 'chat-blocked', reason: gate.reason })
      return { done: Promise.resolve(), blocked: gate.reason }
    }
    this.cancel()
    const rows = this.d.repos.conversations.messages(conversationId)
    const lastUser = [...rows].reverse().find((r) => r.role === 'user' && !isToolResultRow(r))
    if (!lastUser) return { done: Promise.resolve() }
    this.d.repos.conversations.deleteAfter(conversationId, lastUser.id)
    this.d.emit({ type: 'data-changed', entity: 'conversations' })
    return { done: this.runTurn(conversationId, lastUser, !!(lastUser.meta && (JSON.parse(lastUser.meta) as RowMeta).voice)) }
  }

  private async persistUser(conversationId: number, text: string, voice: boolean, att?: Attachments): Promise<StoredMessage> {
    const { repos, emit } = this.d
    const settings = this.d.settings()
    // Volatile context goes in the user turn (kept verbatim) so the system prompt stays a stable prefix.
    let memories: string[] = []
    if (this.d.recall !== false)
      try {
        memories = text ? await this.memory.contextFor(text, conversationId) : []
      } catch (e) {
        this.d.log?.('memory recall failed', e)
        memories = repos.memories.search(text, 6).map((m) => m.content)
      }
    let knowledge: string[] = []
    if (this.d.recall !== false && this.d.knowledge && text)
      try {
        // Bounded: a slow lookup never delays the reply by more than a moment.
        knowledge = await Promise.race([this.d.knowledge(text), new Promise<string[]>((r) => setTimeout(() => r([]), 1500))])
      } catch (e) {
        this.d.log?.('knowledge recall failed', e)
      }
    const tz = settings.location?.timezone ?? this.d.timezone?.() ?? Intl.DateTimeFormat().resolvedOptions().timeZone
    const ctx = turnContext({ now: new Date(), timezone: tz, location: settings.location?.name ?? null, memories, knowledge, voice, surface: this.d.surface, desktop: this.d.desktop?.() ?? null })
    const content: Block[] = [...(att?.blocks ?? []), { type: 'text', text: `${ctx}\n\n${voice ? '[voice] ' : ''}${text || '(see attachments)'}` }]
    const meta: RowMeta = { voice, ...(att?.views.length ? { attachments: att.views } : {}) }
    const row = repos.conversations.addMessage(conversationId, { role: 'user', text, content, meta })
    const conv = repos.conversations.get(conversationId)!
    if (conv.title === 'New session') repos.conversations.update(conversationId, { title: (text || att?.views[0]?.name || 'Session').slice(0, 60) })
    emit({ type: 'chat-user', conversationId, message: { id: row.id, role: 'user', text, tools: [], attachments: meta.attachments, createdAt: row.createdAt } })
    emit({ type: 'data-changed', entity: 'conversations' })
    return row
  }

  private async runTurn(conversationId: number, userRow: StoredMessage, voice: boolean, controller = new AbortController()): Promise<void> {
    const { emit } = this.d
    const settings = this.d.settings()
    if (controller.signal.aborted) return
    const speech = this.d.speech(voice)
    this.active = { controller, conversationId, speech }
    const messageId = randomUUID()
    const t0 = Date.now()
    emit({ type: 'assistant-state', state: 'processing' })
    emit({ type: 'activity-line', text: 'Thinking' })

    let provider: LLMProvider
    try {
      provider = this.d.provider()
    } catch (err) {
      this.finishWithError(conversationId, messageId, err, speech)
      return
    }

    const history = this.buildHistory(conversationId, userRow.id)
    const turn: NeutralMessage[] = [{ role: 'user', content: JSON.parse(userRow.content) as Block[] }]
    const system = jarvisSystemPrompt(settings) + (this.d.systemExtra ? `\n\n${this.d.systemExtra}` : '')
    // Tool routing: only the groups this request needs (plus load_tools to add more mid-turn).
    const groups = routeGroups(userRow.text, settings.mode, this.recentGroups(conversationId, userRow.id), this.d.alwaysGroups?.(userRow.text) ?? [])
    // Semantic layer (on-device): adds a group the keyword rules missed. Never removes any; best effort.
    if (this.d.semanticGroups && userRow.text.trim()) {
      const extra = await Promise.race([this.d.semanticGroups(userRow.text).catch(() => [] as ToolGroup[]), new Promise<ToolGroup[]>((r) => setTimeout(() => r([]), 400))])
      if (controller.signal.aborted) return
      // Same one-browser rule as the keywords: never offer both browser tool sets.
      for (const x of extra) if (!((x === 'web' && groups.has('browser')) || (x === 'browser' && groups.has('web')))) groups.add(x)
    }
    // The Brain's plan: the branches behind these groups. Their availability goes with this request
    // only (not stored), so the model says "Gmail isn't connected" instead of trying and failing.
    const runId = this.d.trace?.start({ conversationId, groups, origin: this.d.origin ?? (voice ? 'voice' : 'chat') })
    let traceOutcome: { status: 'ok' | 'error' | 'cancelled'; error?: string } | null = null
    const extra = [this.d.branchNote?.(groups), this.d.toneNote?.({ text: userRow.text, groups, voice, conversationId, beforeId: userRow.id })].filter((x): x is string => !!x)
    if (extra.length) turn[0] = { role: 'user', content: [...turn[0].content, ...extra.map((text) => ({ type: 'text' as const, text }))] }
    const toolset = () => {
      const available = this.d.registry.groups(settings.mode).map(asGroup).filter((g): g is ToolGroup => !!g)
      const missing = TOOL_GROUPS.filter((g) => available.includes(g) && !groups.has(g))
      const specs = this.d.registry.specs(settings.mode, groups).filter((t) => !this.d.toolFilter?.(t.name))
      return missing.length ? [...specs, loadToolsSpec(missing)] : specs
    }
    let tools = toolset()
    // Diagnostics: the route, every tool call and its outcome (names and statuses only, never content).
    // BRAIN's routing, recorded per turn: tool groups → the branches that own them → the ten systems.
    const systems = [...new Set(['brain', ...BRANCH_IDS.filter((b) => BRANCHES[b].groups.some((g) => groups.has(g as ToolGroup))).map(systemOf)])]
    this.d.log?.(`turn c${conversationId}: systems=${systems.join(',')} groups=${[...groups].join(',')} tools=${tools.length} provider=${settings.provider}`)
    const view: ChatMessageView = { id: messageId, role: 'assistant', text: '', tools: [], citations: [], createdAt: new Date().toISOString() }
    speech?.begin()
    let firstToken = true

    try {
      for (let step = 0; ; step++) {
        if (step >= MAX_STEPS) {
          const note = `\n\nI've paused after ${MAX_STEPS} steps to avoid running away with this. Shall I continue?`
          view.text += note
          emit({ type: 'chat-delta', conversationId, messageId, text: note })
          this.persist(conversationId, [{ role: 'assistant', content: [{ type: 'text', text: note.trim() }] }])
          break
        }
        if (step > 0 && view.text && !view.text.endsWith('\n')) {
          view.text += '\n\n'
          emit({ type: 'chat-delta', conversationId, messageId, text: '\n\n' })
        }
        // The previous exchange stays with the request when history must be trimmed: a reply such as
        // "all of them" only means something next to the question it answers.
        const request = fitToBudget(system, [...history, ...turn], tools, requestBudget(settings.provider), previousExchangeStart(history))
        const invalid = [...validateTools(tools), ...validateMessages(request)]
        if (invalid.length) {
          this.d.log?.(`turn c${conversationId}: invalid request not sent: ${invalid.join('; ')} :: ${describeRequest(request, tools)}`)
          throw new ProviderError(`JARVIS built an invalid AI request and did not send it (${invalid[0]}). Your message is saved; try again, or start a new session if it repeats.`, 'unknown')
        }
        const result = await provider.run({
          system,
          messages: request,
          tools,
          signal: controller.signal,
          onRetry: (r) => emit({ type: 'activity-line', text: r.delayMs ? `Provider ${r.reason} — retrying in ${(r.delayMs / 1000).toFixed(1)} s` : `Retrying (${r.reason})` }),
          onText: (delta) => {
            // A superseded turn may still deliver buffered chunks: never show or speak them.
            if (controller.signal.aborted) return
            if (firstToken) {
              firstToken = false
              emit({ type: 'activity-line', text: 'Responding' })
            }
            view.text += delta
            emit({ type: 'chat-delta', conversationId, messageId, text: delta })
            speech?.feed(delta)
          }
        }).catch((err: unknown) => {
          // Which request the provider refused, without content: roles, block kinds, tool names.
          this.d.log?.(`turn c${conversationId}: provider rejected step ${step} :: ${describeRequest(request, tools)}`)
          throw err
        })
        if (controller.signal.aborted) return
        if (step === 0) this.d.report?.({ ok: true, latencyMs: Date.now() - t0 })
        turn.push(result.message)
        this.persist(conversationId, [result.message])

        if (result.stopReason === 'refusal') {
          if (!textOf(result.message).trim()) {
            const msg = "I'm afraid that's not something I can help with."
            view.text += msg
            emit({ type: 'chat-delta', conversationId, messageId, text: msg })
            speech?.feed(msg)
          }
          break
        }
        const calls = result.message.content.filter((b): b is Extract<Block, { type: 'tool_use' }> => b.type === 'tool_use')
        if (result.stopReason === 'max_tokens' && calls.length) throw new ProviderError('My response was cut off mid-action; please try a narrower request.', 'unknown')
        if (!calls.length || result.stopReason !== 'tool_use') break

        // Execute tool calls (in parallel), surfacing each in the UI and the activity log.
        emit({ type: 'activity-line', text: calls.filter((c) => c.name !== LOAD_TOOLS).map((c) => toolLabel(c.name)).join(' · ') || 'Loading tools' })
        const results = await Promise.all(
          calls.map(async (c) => {
            if (c.name === LOAD_TOOLS) {
              // Handled here, not by the registry: widen this turn's toolset for the next step.
              const asked = ((c.input as { groups?: unknown }).groups ?? []) as string[]
              const added = asked.map(asGroup).filter((g): g is ToolGroup => !!g && !groups.has(g))
              added.forEach((g) => groups.add(g))
              if (runId) this.d.trace?.groups(runId, added)
              tools = toolset()
              this.d.log?.(`turn c${conversationId}: load_tools ${asked.join(',')} → added ${added.join(',') || 'nothing'}`)
              return { type: 'tool_result' as const, toolUseId: c.id, content: added.length ? `Loaded ${added.join(', ')} tools. They are available now.` : 'Those tools are already loaded.', isError: false }
            }
            const tStart = Date.now()
            const tv: ToolCallView = { id: c.id, name: c.name, input: c.input, status: 'running' }
            view.tools.push(tv)
            emit({ type: 'chat-tool', conversationId, messageId, tool: { ...tv } })
            const refused = this.d.toolFilter?.(c.name)
            const r = refused
              ? { content: `Not allowed here: ${refused}`, isError: true, status: 'error' as const, output: undefined }
              : await this.d.registry.execute(c.name, c.input, {
                  conversationId,
                  signal: controller.signal,
                  onStart: (tool) => {
                    if (tool.risk !== 'safe') emit({ type: 'assistant-state', state: 'executing' })
                  }
                })
            tv.status = r.status === 'ok' ? 'ok' : r.status === 'denied' ? 'denied' : 'error'
            if (runId) this.d.trace?.tool(runId, { name: c.name, category: this.d.registry.get(c.name)?.category, status: tv.status })
            this.d.log?.(`turn c${conversationId}: tool ${c.name} → ${r.status} in ${Date.now() - tStart} ms${r.isError ? ` (${r.content.slice(0, 160).replace(/\s+/g, ' ')})` : ''}`)
            tv.summary = r.output?.summary ?? (r.isError ? r.content.slice(0, 160) : undefined)
            if (r.output?.citations) for (const ct of r.output.citations) if (!view.citations!.some((x) => x.url === ct.url)) view.citations!.push(ct)
            emit({ type: 'chat-tool', conversationId, messageId, tool: { ...tv } })
            return { type: 'tool_result' as const, toolUseId: c.id, content: r.content || '(no output)', isError: r.isError }
          })
        )
        if (controller.signal.aborted) return
        const toolMsg: NeutralMessage = { role: 'user', content: results }
        turn.push(toolMsg)
        this.persist(conversationId, [toolMsg], { kind: 'tool_results', tools: view.tools.filter((t) => calls.some((c) => c.id === t.id)), citations: view.citations })
        emit({ type: 'assistant-state', state: 'processing' })
        emit({ type: 'activity-line', text: 'Analyzing results' })
      }
      // A reply must never claim a change that no tool made in this turn.
      const changed = view.tools.some((t) => t.status === 'ok' && this.d.registry.get(t.name)?.risk !== 'safe')
      if (!changed && claimsChange(view.text)) {
        const note = '\n\n(Correction: nothing was actually changed: no tool that modifies anything ran in this reply.)'
        this.d.log?.(`turn c${conversationId}: reply claimed a change without a successful tool call; flagged`)
        view.text += note
        emit({ type: 'chat-delta', conversationId, messageId, text: note })
        speech?.feed(note)
        this.persist(conversationId, [{ role: 'assistant', content: [{ type: 'text', text: note.trim() }] }])
      }
      this.d.log?.(`turn c${conversationId}: done tools=[${view.tools.map((t) => `${t.name}:${t.status}`).join(' ')}] reply=${view.text.length} chars`)
      speech?.end()
      emit({ type: 'activity-line', text: null })
      emit({ type: 'chat-done', conversationId, messageId, message: { ...view } })
      if (!speech) emit({ type: 'assistant-state', state: 'idle' })
      traceOutcome = { status: 'ok' }
      this.afterTurn(conversationId, provider)
    } catch (err) {
      if (controller.signal.aborted) return
      traceOutcome = { status: 'error', error: err instanceof Error ? err.message : String(err) }
      this.finishWithError(conversationId, messageId, err, speech)
    } finally {
      if (this.active?.controller === controller) this.active = null
      // Anything else (an early return after cancellation) is a cancelled turn.
      if (runId) this.d.trace?.end(runId, traceOutcome ?? { status: 'cancelled' })
    }
  }

  /** Tool groups used in the last few turns, so follow-ups ("and tomorrow?", "send it") keep their tools. */
  private recentGroups(conversationId: number, beforeId: number): ToolGroup[] {
    const rows = this.d.repos.conversations.messages(conversationId).filter((r) => r.id < beforeId && r.meta).slice(-6)
    const out = new Set<ToolGroup>()
    for (const r of rows) {
      const meta = JSON.parse(r.meta!) as RowMeta
      for (const t of meta.tools ?? []) {
        const g = asGroup(this.d.registry.get(t.name)?.category)
        if (g) out.add(g)
      }
    }
    return [...out]
  }

  private finishWithError(conversationId: number, messageId: string, err: unknown, speech: SpeechSink | null): void {
    const msg = err instanceof ProviderError ? err.message : `Something went wrong: ${err instanceof Error ? err.message : String(err)}`
    this.d.log?.('turn failed', err)
    this.d.report?.({ ok: false, error: err })
    this.d.emit({ type: 'activity-line', text: null })
    this.d.emit({ type: 'chat-error', conversationId, messageId, error: msg })
    this.d.emit({ type: 'assistant-state', state: 'error' })
    if (speech) {
      speech.feed(msg)
      speech.end()
    }
    this.active = null
  }

  private persist(conversationId: number, msgs: NeutralMessage[], meta?: RowMeta): void {
    for (const m of msgs) {
      // Provider-specific raw content (thinking blocks) is intentionally not stored.
      this.d.repos.conversations.addMessage(conversationId, { role: m.role, text: textOf(m), content: m.content, meta })
    }
  }

  /** History before the current turn: summary + unsummarized rows, made API-valid. */
  buildHistory(conversationId: number, beforeId: number): NeutralMessage[] {
    const conv = this.d.repos.conversations.get(conversationId)!
    const rows = this.d.repos.conversations.messages(conversationId, conv.summarizedThrough).filter((r) => r.id < beforeId)
    const msgs: NeutralMessage[] = rows.map((r) => ({ role: r.role, content: JSON.parse(r.content) as Block[] }))
    const fixed = sanitize(msgs)
    if (conv.summary) {
      const note: Block = { type: 'text', text: `<earlier_conversation_summary>\n${conv.summary}\n</earlier_conversation_summary>` }
      if (fixed[0]?.role === 'user') fixed[0] = { role: 'user', content: [note, ...fixed[0].content] }
      else fixed.unshift({ role: 'user', content: [note] }, { role: 'assistant', content: [{ type: 'text', text: 'Understood.' }] })
    }
    return fixed
  }

  private afterTurn(conversationId: number, provider: LLMProvider): void {
    this.background = this.background
      .then(async () => {
        await this.maybeSummarize(conversationId, provider)
        if (this.d.settings().memory.autoExtract) await this.maybeExtract(conversationId, provider, false)
      })
      .catch((e) => this.d.log?.('background memory work failed', e))
  }

  async maybeSummarize(conversationId: number, provider: LLMProvider): Promise<void> {
    const { conversations } = this.d.repos
    const conv = conversations.get(conversationId)
    if (!conv) return
    const rows = conversations.messages(conversationId, conv.summarizedThrough)
    if (rows.length < WINDOW_TRIGGER) return
    // Cut at a real user message so a tool_use/tool_result pair is never split.
    let cut = rows.length - WINDOW_KEEP
    while (cut > 0 && !(rows[cut].role === 'user' && !isToolResultRow(rows[cut]))) cut--
    if (cut <= 0) return
    const folded = rows.slice(0, cut)
    const summary = await summarize(provider, conv.summary, transcriptOf(folded))
    conversations.update(conversationId, { summary, summarizedThrough: folded[folded.length - 1].id })
  }

  /** Extract durable memories from turns not yet processed. `force` processes even short tails. */
  async maybeExtract(conversationId: number, provider: LLMProvider, force: boolean): Promise<number> {
    const { conversations } = this.d.repos
    const conv = conversations.get(conversationId)
    if (!conv) return 0
    const rows = conversations.messages(conversationId, conv.extractedThrough)
    const userTurns = rows.filter((r) => r.role === 'user' && !isToolResultRow(r)).length
    if (!rows.length || (!force && userTurns < 3)) return 0
    const { added, pending } = await extractMemories(provider, this.memory, this.d.repos, transcriptOf(rows), conversationId)
    conversations.update(conversationId, { extractedThrough: rows[rows.length - 1].id })
    this.d.emit({ type: 'data-changed', entity: 'memories' })
    if (pending) this.d.emit({ type: 'memory-pending', count: this.d.repos.memories.pending().length })
    return added
  }

  history(conversationId: number): ChatMessageView[] {
    return toViews(this.d.repos.conversations.messages(conversationId))
  }

  flushBackground(): Promise<unknown> {
    return this.background
  }
}

const isToolResultRow = (r: StoredMessage) => (r.meta ? (JSON.parse(r.meta) as RowMeta).kind === 'tool_results' : false)

function transcriptOf(rows: StoredMessage[]): string {
  return rows
    .map((r) => {
      if (isToolResultRow(r)) {
        const meta = JSON.parse(r.meta!) as RowMeta
        return `[tools: ${(meta.tools ?? []).map((t) => `${t.name}→${t.status}${t.summary ? ` (${t.summary})` : ''}`).join(', ')}]`
      }
      const blocks = JSON.parse(r.content) as Block[]
      const calls = blocks.filter((b) => b.type === 'tool_use').map((b) => (b as { name: string }).name)
      return `${r.role === 'user' ? 'USER' : 'JARVIS'}: ${r.text}${calls.length ? ` [calls ${calls.join(', ')}]` : ''}`
    })
    .join('\n')
}

/**
 * Make stored history valid for any provider: every tool_use is followed by a matching
 * tool_result (turns interrupted mid-tool get a synthetic "interrupted" result), roles alternate.
 */
/** Approximate tokens for budgeting (no tokenizer needed: ~3.5 characters per token for this content). */
const estimate = (x: unknown) => Math.ceil(JSON.stringify(x).length / 3.5)

/**
 * Per-request token budget. Groq's free tier allows 8,000 tokens per minute *in total*, so a single
 * request must stay well below that; other providers have far larger limits.
 */
export function requestBudget(provider: string): number {
  return provider === 'groq' ? 5500 : Number.POSITIVE_INFINITY
}

/**
 * Fit a request into the budget without touching what is stored: trim older tool results first
 * (the model has already used them), then the oldest history. The latest message is never cut.
 */
/** Index of the last user message with text in the history (the previous exchange's start). */
export function previousExchangeStart(history: NeutralMessage[]): number {
  for (let i = history.length - 1; i >= 0; i--) if (history[i].role === 'user' && history[i].content.some((b) => b.type === 'text')) return i
  return history.length
}

export function fitToBudget(system: string, messages: NeutralMessage[], tools: unknown, budget: number, protectFrom = Math.max(0, messages.length - 1)): NeutralMessage[] {
  const fixed = estimate(system) + estimate(tools)
  if (fixed + estimate(messages) <= budget) return messages
  const out: NeutralMessage[] = messages.map((m) => ({ ...m, content: m.content.map((b) => ({ ...b })) }))
  const total = () => fixed + estimate(out)
  // 1. Shorten tool results, oldest first; the newest keeps more.
  const results = out.flatMap((m, i) => m.content.map((b, j) => ({ i, j, b }))).filter((x) => x.b.type === 'tool_result')
  const trim = (keepLast: number, keepOther: number) => {
    for (const [k, { b }] of results.entries()) {
      if (total() <= budget) break
      const r = b as Extract<Block, { type: 'tool_result' }>
      const keep = k === results.length - 1 ? keepLast : keepOther
      if (r.content.length > keep) r.content = `${r.content.slice(0, keep)}\n…(trimmed to stay within the AI provider's per-minute limit)`
    }
  }
  trim(2500, 500)
  // 2. Drop the oldest history (summaries cover it). Never drop the current turn (from protectFrom on):
  //    losing the user's request makes the model answer a tool result with a bare greeting.
  let keepFrom = protectFrom
  while (total() > budget && keepFrom > 0) {
    out.shift()
    keepFrom--
  }
  // 3. Still over: squeeze this turn's tool results harder. The request itself is always sent whole.
  if (total() > budget) trim(1200, 200)
  return sanitize(out, true)
}

/** Repairs stored history into a valid alternating sequence. forRequest: the list is an outgoing request
 *  whose last message is the user's (request or tool results); it must not be closed with a placeholder
 *  assistant reply, or the model sees "(no response)" instead of the question and answers with a greeting. */
export function sanitize(msgs: NeutralMessage[], forRequest = false): NeutralMessage[] {
  const out: NeutralMessage[] = []
  for (let i = 0; i < msgs.length; i++) {
    const m = msgs[i]
    if (m.role === 'user' && m.content.every((b) => b.type === 'tool_result')) {
      const prev = out[out.length - 1]
      const ids = new Set(prev?.role === 'assistant' ? prev.content.filter((b) => b.type === 'tool_use').map((b) => (b as { id: string }).id) : [])
      const kept = m.content.filter((b) => b.type === 'tool_result' && ids.has(b.toolUseId))
      if (!kept.length) continue
      out.push({ role: 'user', content: kept })
      continue
    }
    const prev = out[out.length - 1]
    if (prev?.role === 'assistant') {
      const pending = prev.content.filter((b): b is Extract<Block, { type: 'tool_use' }> => b.type === 'tool_use')
      if (pending.length) out.push({ role: 'user', content: pending.map((p) => ({ type: 'tool_result', toolUseId: p.id, content: 'Interrupted before completion.', isError: true })) })
    }
    const last = out[out.length - 1]
    if (last && last.role === m.role) {
      // merge consecutive same-role rows (tool results first, then the new user text)
      out[out.length - 1] = { role: m.role, content: [...last.content, ...m.content] }
      continue
    }
    if (m.content.length) out.push(m)
  }
  if (forRequest) {
    // History trimmed mid-exchange: the request must start with a user message that is not a tool
    // result. Dropping a leading assistant also drops the results that answered its calls (an
    // orphaned result has no tool name, which Groq's Harmony renderer rejects: "Tools should have a name!").
    while (out.length > 1 && (out[0].role === 'assistant' || out[0].content.every((b) => b.type === 'tool_result'))) out.shift()
    // A user message can still lead with orphaned results merged before its text.
    if (out[0]?.role === 'user') out[0] = { ...out[0], content: out[0].content.filter((b) => b.type !== 'tool_result') }
    return out
  }
  const tail = out[out.length - 1]
  if (tail?.role === 'assistant' && tail.content.some((b) => b.type === 'tool_use')) {
    out.push({ role: 'user', content: tail.content.filter((b) => b.type === 'tool_use').map((b) => ({ type: 'tool_result' as const, toolUseId: (b as { id: string }).id, content: 'Interrupted before completion.', isError: true })) })
    out.push({ role: 'assistant', content: [{ type: 'text', text: '(interrupted)' }] })
  }
  if (out[out.length - 1]?.role === 'user') out.push({ role: 'assistant', content: [{ type: 'text', text: '(no response)' }] })
  return out
}

/** Merge stored rows into UI bubbles: one user bubble, then one assistant bubble per turn. */
export function toViews(rows: StoredMessage[]): ChatMessageView[] {
  const out: ChatMessageView[] = []
  let cur: ChatMessageView | null = null
  for (const r of rows) {
    const meta: RowMeta = r.meta ? JSON.parse(r.meta) : {}
    if (r.role === 'user' && meta.kind !== 'tool_results') {
      cur = null
      out.push({ id: r.id, role: 'user', text: r.text, tools: [], attachments: meta.attachments, createdAt: r.createdAt })
      continue
    }
    if (!cur) {
      cur = { id: r.id, role: 'assistant', text: '', tools: [], citations: [], createdAt: r.createdAt }
      out.push(cur)
    }
    if (meta.kind === 'tool_results') {
      for (const t of meta.tools ?? []) cur.tools.push(t)
      for (const c of meta.citations ?? []) if (!cur.citations!.some((x) => x.url === c.url)) cur.citations!.push(c)
    } else if (r.text) cur.text += (cur.text ? '\n\n' : '') + r.text
  }
  return out
}

/** "I've deleted…", "has now been removed", "is now cancelled", "successfully sent"… */
const CLAIM_RE = /\b(?:(?:i(?:'|’)ve|i have)\s+(?:now\s+|just\s+)?|(?:has|have)\s+(?:now\s+|just\s+)?been\s+|(?:is|are)\s+now\s+|successfully\s+)(?:deleted|removed|cancell?ed|sent|created|added|moved|rescheduled|updated|scheduled|archived|turned (?:on|off))\b/i
export function claimsChange(text: string): boolean {
  return CLAIM_RE.test(text)
}
