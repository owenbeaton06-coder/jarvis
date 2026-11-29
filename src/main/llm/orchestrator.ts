import { randomUUID } from 'node:crypto'
import type { ChatMessageView, MainEvent, Settings, ToolCallView } from '@shared/types'
import type { Repos } from '../db'
import type { StoredMessage } from '../db/repos/conversations'
import type { ToolRegistry } from '../tools/registry'
import { ProviderError, textOf, type Block, type LLMProvider, type NeutralMessage } from './provider'
import { jarvisSystemPrompt, turnContext } from './prompts/jarvis'
import { summarize } from '../memory/summarizer'
import { extractMemories } from '../memory/extractor'

export interface SpeechSink {
  begin(): void
  feed(delta: string): void
  end(): void
  cancel(): void
}

export interface OrchestratorDeps {
  repos: Repos
  registry: ToolRegistry
  provider: () => LLMProvider // throws ProviderError('config') when not configured
  settings: () => Settings
  emit: (e: MainEvent) => void
  speech: (voice: boolean) => SpeechSink | null
  log?: (msg: string, err?: unknown) => void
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
}

export class Orchestrator {
  private active: { controller: AbortController; conversationId: number; speech: SpeechSink | null } | null = null
  private background: Promise<unknown> = Promise.resolve()

  constructor(private d: OrchestratorDeps) {}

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
    this.d.emit({ type: 'assistant-state', state: 'idle' })
  }

  /** Starts a turn and returns immediately; progress is streamed as MainEvents. */
  send(text: string, opts: { voice?: boolean; conversationId?: number } = {}): { conversationId: number; done: Promise<void> } {
    this.cancel() // a new request (e.g. voice barge-in) supersedes the current one
    const conversationId = this.resolveConversation(opts.conversationId)
    const done = this.runTurn(conversationId, text.trim(), !!opts.voice)
    return { conversationId, done }
  }

  private async runTurn(conversationId: number, text: string, voice: boolean): Promise<void> {
    const { repos, emit } = this.d
    const settings = this.d.settings()
    const controller = new AbortController()
    const speech = this.d.speech(voice)
    this.active = { controller, conversationId, speech }
    const messageId = randomUUID()

    // 1. Persist the user turn with its volatile context (kept verbatim for a stable prefix).
    const memories = repos.memories.search(text, 6).map((m) => m.content)
    const tz = settings.location?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
    const ctx = turnContext({ now: new Date(), timezone: tz, location: settings.location?.name ?? null, memories, voice })
    const userContent: Block[] = [{ type: 'text', text: `${ctx}\n\n${voice ? '[voice] ' : ''}${text}` }]
    const userRow = repos.conversations.addMessage(conversationId, { role: 'user', text, content: userContent, meta: { voice } satisfies RowMeta })
    const conv = repos.conversations.get(conversationId)!
    if (conv.title === 'New session') repos.conversations.update(conversationId, { title: text.slice(0, 60) || 'Session' })
    emit({ type: 'chat-user', conversationId, message: { id: userRow.id, role: 'user', text, tools: [], createdAt: userRow.createdAt } })
    emit({ type: 'data-changed', entity: 'conversations' })
    emit({ type: 'assistant-state', state: 'processing' })

    let provider: LLMProvider
    try {
      provider = this.d.provider()
    } catch (err) {
      this.finishWithError(conversationId, messageId, err, speech)
      return
    }

    const history = this.buildHistory(conversationId, userRow.id)
    const turn: NeutralMessage[] = [{ role: 'user', content: userContent }]
    const system = jarvisSystemPrompt(settings.userName)
    const view: ChatMessageView = { id: messageId, role: 'assistant', text: '', tools: [], citations: [], createdAt: new Date().toISOString() }
    speech?.begin()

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
        const result = await provider.run({
          system,
          messages: [...history, ...turn],
          tools: this.d.registry.specs(),
          signal: controller.signal,
          onText: (delta) => {
            view.text += delta
            emit({ type: 'chat-delta', conversationId, messageId, text: delta })
            speech?.feed(delta)
          }
        })
        if (controller.signal.aborted) return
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

        // 2. Execute tool calls (in parallel), surfacing each in the UI and activity log.
        const results = await Promise.all(
          calls.map(async (c) => {
            const tv: ToolCallView = { id: c.id, name: c.name, input: c.input, status: 'running' }
            view.tools.push(tv)
            emit({ type: 'chat-tool', conversationId, messageId, tool: { ...tv } })
            const r = await this.d.registry.execute(c.name, c.input, { conversationId, signal: controller.signal })
            tv.status = r.status === 'ok' ? 'ok' : r.status === 'denied' ? 'denied' : 'error'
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
      }
      speech?.end()
      emit({ type: 'chat-done', conversationId, messageId, message: { ...view } })
      if (!speech) emit({ type: 'assistant-state', state: 'idle' })
      this.afterTurn(conversationId, provider)
    } catch (err) {
      if (controller.signal.aborted) return
      this.finishWithError(conversationId, messageId, err, speech)
    } finally {
      if (this.active?.controller === controller) this.active = null
    }
  }

  private finishWithError(conversationId: number, messageId: string, err: unknown, speech: SpeechSink | null): void {
    const msg = err instanceof ProviderError ? err.message : `Something went wrong: ${err instanceof Error ? err.message : String(err)}`
    this.d.log?.('turn failed', err)
    this.d.emit({ type: 'chat-error', conversationId, messageId, error: msg })
    if (speech) {
      speech.feed(msg)
      speech.end()
    } else this.d.emit({ type: 'assistant-state', state: 'idle' })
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
        await this.maybeExtract(conversationId, provider, false)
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
    const { conversations, memories } = this.d.repos
    const conv = conversations.get(conversationId)
    if (!conv) return 0
    const rows = conversations.messages(conversationId, conv.extractedThrough)
    const userTurns = rows.filter((r) => r.role === 'user' && !isToolResultRow(r)).length
    if (!rows.length || (!force && userTurns < 3)) return 0
    const added = await extractMemories(provider, memories, transcriptOf(rows), conversationId)
    conversations.update(conversationId, { extractedThrough: rows[rows.length - 1].id })
    if (added) this.d.emit({ type: 'data-changed', entity: 'memories' })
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
export function sanitize(msgs: NeutralMessage[]): NeutralMessage[] {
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
      if (m.role === 'assistant') {
        // two assistant rows in a row: merge text
        out[out.length - 1] = { role: 'assistant', content: [...last.content, ...m.content] }
        continue
      }
      // two user rows in a row (e.g. tool results then a new message): merge, results first
      out[out.length - 1] = { role: 'user', content: [...last.content, ...m.content] }
      continue
    }
    if (m.content.length) out.push(m)
  }
  const tail = out[out.length - 1]
  if (tail?.role === 'assistant' && tail.content.some((b) => b.type === 'tool_use')) {
    out.push({ role: 'user', content: tail.content.filter((b) => b.type === 'tool_use').map((b) => ({ type: 'tool_result' as const, toolUseId: (b as { id: string }).id, content: 'Interrupted before completion.', isError: true })) })
    out.push({ role: 'assistant', content: [{ type: 'text', text: '(interrupted)' }] })
  }
  if (tail?.role === 'user') out.push({ role: 'assistant', content: [{ type: 'text', text: '(no response)' }] })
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
      out.push({ id: r.id, role: 'user', text: r.text, tools: [], createdAt: r.createdAt })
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
